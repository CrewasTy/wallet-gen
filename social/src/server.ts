// Kör posta kutusu ve telefon rehberi. İçerik, isim, arkadaş listesi ya da gönderen bilgisi buraya hiç ulaşmaz.
// Telefon numarasının kendisi değil, sunucu anahtarıyla alınmış özeti saklanır.
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { readdir } from "node:fs/promises";
import { Database } from "bun:sqlite";
import { type Config, MAX_SAYS, MAX_TALKS, contactUrl } from "./config";
import { netsFromEnv, nodeRequest } from "./nodes";
import { isPushService, makePusher, newPushKey } from "./push";
import { BOX_KEY, authMessage, b64, fromUtf8, isCard, lock, newId, normalizePhone, random, sha256, unb64, unlock, utf8, verifyDetached } from "./crypto";

const DAY = 86_400_000;
const ENVELOPE_DAYS = 30;
const IDLE_DAYS = 365;
const LOCKER_DAYS = 2 * 365;
const TOKEN_GRACE_DAYS = 30;
const MAX_ENVELOPE = 80 * 1024;
const MAX_VAULT = 32 * 1024 * 1024 + 64;
const MAX_BLOB = 1024 * 1024 + 64;
const MAX_INBOX_BYTES = 32 * 1024 * 1024;
/** Bağlantıyı bulan yabancılar kutuyu doldurup arkadaşların mesajını engelleyemesin. */
const MAX_DOOR_BYTES = 4 * 1024 * 1024;
const MAX_PAGE = 1536 * 1024;
const MAX_SAY = 8 * 1024;
/** Silinenlerin yeri de sayılınca bir yorum kutusunda en çok bu kadar satır olur. */
const MAX_ROWS = 20 * MAX_SAYS;
const MAX_LIKES = 20_000;
const MAX_BLOB_BYTES = Number(process.env.MAX_BLOB_BYTES ?? 5 * 1024 ** 3);
const SKEW = 5 * 60_000;
const CODE_TTL = 5 * 60_000;
const CODE_WAIT = 60_000;
const CODES_PER_DAY = 5;
const CODE_TRIES = 5;
const TICKET_TTL = 30 * 60_000;
const FINDS_PER_DAY = 30;
const NEVER = 9_999_999;
/** Bildirim biraz bekler: kişi o sırada uygulamadaysa hiç gitmez. */
const RING_DELAY = 8000;
/** Kutusuna bakmayan kişiye bu süre içinde ikinci bildirim gitmez. */
const RING_EVERY = 10 * 60_000;
const MAX_DEVICES = 10;

/** Bir IP'nin dakikalık payı. Yoklama ve okuma 1 sayılır: aynı ev, okul ya da operatör adresinden çok kişi girebilir. */
const SHARE = 3000;
/** Yazan ve yer kaplayan işler paydan daha çok alır; dakikada en çok SHARE / bedel kez yapılabilir. */
const COST: Record<string, number> = { "POST /api/send/:id": 5, "PUT /api/talk/:id": 5, "POST /api/talk/:id": 50, "POST /api/blob": 50 };
/** Toplu hesap ve SMS üretimini yavaşlatır. */
const COST_ACCOUNT = 300;
const COST_PAGE = 150;
const SCHEMA = 4;
/** Teslim izninin türü: arkadaşınki, zili çalan, bağlantılarda duran. */
const MAIN = 0;
const BELL = 1;
const DOOR = 2;

export type SendSms = (phone: string, text: string) => Promise<void> | void;

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self' data:; img-src 'self' blob:; connect-src 'self'; " +
    "manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "strict-transport-security": "max-age=31536000",
};

export interface ServerOptions {
  port?: number;
  hostname?: string;
  db?: string;
  /** Yalnızca güvenilir bir ters vekil arkasında aç: IP'yi X-Forwarded-For'un son değerinden okur. */
  trustProxy?: boolean;
  /** IP başına dakikalık pay (bkz. SHARE). */
  rateLimit?: number;
  web?: boolean;
  /** Ağ -> düğüm adresi (bkz. nodes.ts). İstekler buradan geçer; düğüm kullanıcının IP'sini görmez. */
  nets?: Record<string, string>;
  /** Verilmezse telefonla giriş kapalıdır. */
  sendSms?: SendSms;
  /** Gerçek kripto parayla grup ücreti. Bazı ülkelerde yasak olduğu için kapalı gelir. */
  cryptoFees?: boolean;
  operator?: string;
  /** E-posta ya da https adresi. Bildirim servisleri de istediği için verilmezse bildirim kapalıdır. */
  contact?: string;
  ringDelay?: number;
  isPushService?: (address: string) => boolean;
  /** Telefon özetlerinin anahtarı. Verilmezse üretilip veritabanında saklanır. */
  pepper?: string;
}

export async function startServer(o: ServerOptions = {}) {
  const db = new Database(o.db ?? ":memory:", { create: true, strict: true });
  const { user_version } = db.query<{ user_version: number }, []>("PRAGMA user_version").get()!;
  if (user_version !== SCHEMA && db.query("SELECT 1 FROM sqlite_master").get()) {
    if (user_version !== 3) throw new Error("Veritabanı eski bir deneme sürümünden kalma. Dosyayı sil ya da DB ile başka bir ad ver.");
    db.exec("ALTER TABLE token RENAME COLUMN bell TO kind; ALTER TABLE envelope ADD COLUMN door INTEGER NOT NULL DEFAULT 0;");
  }
  db.exec(`
    PRAGMA user_version = ${SCHEMA};
    PRAGMA journal_mode = WAL;
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS mailbox (id TEXT PRIMARY KEY, day INTEGER NOT NULL, key BLOB);
    CREATE TABLE IF NOT EXISTS token (mb TEXT NOT NULL, hash TEXT NOT NULL, exp INTEGER, kind INTEGER NOT NULL DEFAULT ${MAIN}, PRIMARY KEY (mb, hash));
    CREATE TABLE IF NOT EXISTS vault (mb TEXT PRIMARY KEY, version INTEGER NOT NULL, data BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS envelope (id INTEGER PRIMARY KEY AUTOINCREMENT, mb TEXT NOT NULL, day INTEGER NOT NULL, data BLOB NOT NULL, door INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS envelope_mb ON envelope (mb, id);
    CREATE TABLE IF NOT EXISTS blob (id TEXT PRIMARY KEY, exp INTEGER NOT NULL, del TEXT NOT NULL, data BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS phone (hash TEXT PRIMARY KEY, mb TEXT NOT NULL UNIQUE, backup TEXT NOT NULL, card TEXT);
    CREATE TABLE IF NOT EXISTS locker (id TEXT PRIMARY KEY, day INTEGER NOT NULL, data BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS push (id TEXT PRIMARY KEY, mb TEXT NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS page (id TEXT PRIMARY KEY, day INTEGER NOT NULL, rev INTEGER NOT NULL, pass TEXT NOT NULL, data BLOB);
    CREATE TABLE IF NOT EXISTS talk (id TEXT PRIMARY KEY, page TEXT NOT NULL, exp INTEGER NOT NULL, closed INTEGER NOT NULL, v INTEGER NOT NULL DEFAULT 1);
    CREATE INDEX IF NOT EXISTS talk_page ON talk (page);
    CREATE TABLE IF NOT EXISTS say (n INTEGER PRIMARY KEY AUTOINCREMENT, talk TEXT NOT NULL, id TEXT NOT NULL, del TEXT NOT NULL, data BLOB, UNIQUE (talk, id));
    CREATE TABLE IF NOT EXISTS likes (talk TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (talk, id)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  db.query("INSERT OR IGNORE INTO meta (key, value) VALUES ('pepper', ?)").run(b64(random(32)));
  const pepper = o.pepper || db.query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'pepper'").get()!.value;
  const phoneHash = (phone: string) => createHmac("sha256", pepper).update(phone).digest("base64url");
  // Parolayla kilitli yedekler ayrıca sunucu anahtarıyla sarılır: veritabanı çalınsa da parola denenemez.
  const backupKey = new Uint8Array(createHmac("sha256", pepper).update("backup").digest());
  const wrap = (backup: string) => b64(lock(utf8(backup), backupKey));
  const unwrap = (data: string) => fromUtf8(unlock(unb64(data), backupKey));

  const contact = contactUrl(o.contact ?? "");
  if (contact) db.query("INSERT OR IGNORE INTO meta (key, value) VALUES ('push', ?)").run(JSON.stringify(await newPushKey()));
  const push = contact ? await makePusher(JSON.parse(db.query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'push'").get()!.value), contact) : undefined;
  // Kimin zilinin çalacağı ve ne zaman çaldığı yalnızca bellekte durur.
  const bells = new Map<string, ReturnType<typeof setTimeout>>();
  const rung = new Map<string, number>();
  const ringSoon = (mb: string) => {
    if (!push || bells.has(mb) || Date.now() - (rung.get(mb) ?? 0) < RING_EVERY) return;
    if (!db.query("SELECT 1 FROM push WHERE mb = ?").get(mb)) return;
    bells.set(mb, setTimeout(async () => {
      bells.delete(mb);
      rung.set(mb, Date.now());
      const devices = db.query<{ id: string; data: string }, [string]>("SELECT id, data FROM push WHERE mb = ?").all(mb);
      for (const { id, data } of devices)
        if (!(await push.ring(unwrap(data)).catch(() => true))) db.query("DELETE FROM push WHERE id = ?").run(id);
    }, (o.ringDelay ?? RING_DELAY) * (1 + Math.random() / 2)));
  };
  const hush = (mb: string) => {
    clearTimeout(bells.get(mb));
    bells.delete(mb);
    rung.delete(mb);
  };

  // Onay kodları yalnızca bellekte durur.
  const codes = new Map<string, { code: string; exp: number; tries: number; sent: number }>();
  const tickets = new Map<string, { hash: string; exp: number }>();
  let daily = new Map<string, number>();
  const quota = (key: string, max: number, message: string) => {
    const n = (daily.get(key) ?? 0) + 1;
    if (n > max) throw new HttpError(429, message);
    daily.set(key, n);
  };
  // Zaman bilgisi kasıtlı olarak gün hassasiyetinde tutulur.
  const today = () => Math.floor(Date.now() / DAY);

  const sweep = db.transaction(() => {
    const d = today();
    db.query("DELETE FROM envelope WHERE day < ?").run(d - ENVELOPE_DAYS);
    db.query("DELETE FROM blob WHERE exp < ?").run(d);
    db.query("DELETE FROM token WHERE exp < ?").run(d);
    db.query("DELETE FROM locker WHERE day < ?").run(d - LOCKER_DAYS);
    // İşletenin kaldırdığı sayfanın izi (data NULL) kalır; aynı adrese yeniden konamasın.
    for (const { id } of db.query<{ id: string }, [number]>("SELECT id FROM page WHERE day < ? AND data IS NOT NULL").all(d - IDLE_DAYS)) dropPage(id);
    for (const { id } of db.query<{ id: string }, [number]>("SELECT id FROM talk WHERE exp < ?").all(d)) dropTalk(id);
    for (const { id } of db.query<{ id: string }, [number]>("SELECT id FROM mailbox WHERE day < ?").all(d - IDLE_DAYS)) drop(id);
  });
  const drop = (id: string) => {
    db.query("DELETE FROM phone WHERE mb = ?").run(id);
    db.query("DELETE FROM envelope WHERE mb = ?").run(id);
    db.query("DELETE FROM vault WHERE mb = ?").run(id);
    db.query("DELETE FROM token WHERE mb = ?").run(id);
    db.query("DELETE FROM push WHERE mb = ?").run(id);
    db.query("DELETE FROM mailbox WHERE id = ?").run(id);
  };
  const dropTalk = (id: string) => {
    db.query("DELETE FROM say WHERE talk = ?").run(id);
    db.query("DELETE FROM likes WHERE talk = ?").run(id);
    db.query("DELETE FROM talk WHERE id = ?").run(id);
  };
  const dropPage = (id: string) => {
    for (const t of db.query<{ id: string }, [string]>("SELECT id FROM talk WHERE page = ?").all(id)) dropTalk(t.id);
    db.query("DELETE FROM page WHERE id = ? AND data IS NOT NULL").run(id);
  };
  sweep();

  /* IP'ler yalnızca bellekte, her dakika değişen tuzla özetlenmiş halde sayılır. */
  const limit = o.rateLimit ?? SHARE;
  let hits = new Map<string, number>();
  let salt = random(16);
  let nonces = new Set<string>();
  let oldNonces = new Set<string>();
  const timers = [
    setInterval(() => ((hits = new Map()), (salt = random(16))), 60_000),
    setInterval(() => ((oldNonces = nonces), (nonces = new Set())), 2 * SKEW),
    setInterval(sweep, 3_600_000),
    setInterval(() => (daily = new Map()), DAY),
    setInterval(() => {
      const now = Date.now();
      for (const m of [codes, tickets]) for (const [k, v] of m) if (v.exp < now) m.delete(k);
      for (const [mb, at] of rung) if (now - at > RING_EVERY) rung.delete(mb);
    }, 60_000),
  ];
  const throttle = (req: Request, ip: string, cost: number) => {
    const addr = (o.trustProxy && req.headers.get("x-forwarded-for")?.split(",").pop()?.trim()) || ip;
    const key = b64(sha256(new Uint8Array([...salt, ...utf8(addr)])));
    const n = (hits.get(key) ?? 0) + cost;
    hits.set(key, n);
    if (n > limit) throw new HttpError(429, "Çok fazla istek. Bir dakika sonra yeniden dene.");
  };

  const readBody = async (req: Request, max: number) => {
    if (Number(req.headers.get("content-length") ?? 0) > max) throw new HttpError(413, "İçerik çok büyük.");
    const body = new Uint8Array(await req.arrayBuffer());
    if (body.length > max) throw new HttpError(413, "İçerik çok büyük.");
    return body;
  };

  const json = (body: Uint8Array): Record<string, unknown> => {
    try {
      const v = JSON.parse(new TextDecoder().decode(body));
      if (v && typeof v === "object") return v;
    } catch {}
    throw new HttpError(400, "Geçersiz istek.");
  };
  const hashOf = (secret: string | null) => b64(sha256(utf8(secret ?? "")));
  const isHash = (v: unknown): v is string => typeof v === "string" && /^[\w-]{43}$/.test(v);
  const isId = (v: unknown): v is string => typeof v === "string" && /^[\w-]{22}$/.test(v);
  /** Görsel, sayfa ve yorumların ortak alanı. Her eklemede bütün tablo taranmasın diye üstüne eklenir, sınıra gelince yeniden ölçülür. */
  const measure = () => db.query<{ n: number }, []>(
    "SELECT (SELECT COALESCE(SUM(LENGTH(data)), 0) FROM blob) + (SELECT COALESCE(SUM(LENGTH(data)), 0) FROM page) + (SELECT COALESCE(SUM(LENGTH(data)), 0) FROM say) n",
  ).get()!.n;
  let used = measure();
  const makeRoom = (bytes: number) => {
    if (used + bytes > MAX_BLOB_BYTES) used = measure();
    if (used + bytes > MAX_BLOB_BYTES) throw new HttpError(507, "Sunucunun alanı dolu.");
    used += bytes;
  };
  const phoneOf = (v: unknown) => {
    try {
      return normalizePhone(String(v));
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
  };
  const backupOf = (v: unknown) => {
    if (typeof v !== "string" || !/^[\w-]{22}\.[\w-]{100,3000}$/.test(v)) throw new HttpError(400, "Geçersiz istek.");
    return v;
  };

  /** İsteğin posta kutusu sahibinden geldiğini doğrular. */
  const auth = (req: Request, path: string, body: Uint8Array): string => {
    const h = (n: string) => req.headers.get(n) ?? "";
    const [key, ts, nonce, sig] = [h("x-key"), h("x-ts"), h("x-nonce"), h("x-sig")];
    let ok = false;
    try {
      ok = verifyDetached(authMessage(req.method, path, ts, nonce, body), unb64(sig), unb64(key));
    } catch {}
    // Aynı anahtarın farklı base64 yazılışları ayrı hesap sayılmasın.
    if (!ok || b64(unb64(key)) !== key) throw new HttpError(401, "Yetkisiz.");
    if (!(Math.abs(Date.now() - Number(ts)) < SKEW)) throw new HttpError(401, "Cihazının saati yanlış görünüyor. Saati düzeltip yeniden dene.");
    const seen = `${key}.${nonce}`;
    if (nonces.has(seen) || oldNonces.has(seen)) throw new HttpError(401, "Yetkisiz.");
    nonces.add(seen);
    return key;
  };
  const known = (id: string) => {
    if (!db.query("UPDATE mailbox SET day = ? WHERE id = ?").run(today(), id).changes) throw new HttpError(404, "Hesap bulunamadı.");
  };

  /** Paylaşımın yorum kutusu. Geçiş, ait olduğu profil sayfasınınkiyle tutmalıdır; böylece çıkarılan takipçiye hepsi birden kapanır. */
  const talkOf = (req: Request, id: string) => {
    const t = db.query<{ page: string; closed: number; v: number; pass: string | null }, [string, number]>(
      "SELECT t.page, t.closed, t.v, p.pass FROM talk t LEFT JOIN page p ON p.id = t.page WHERE t.id = ? AND t.exp >= ?",
    ).get(id, today());
    if (!t) throw new HttpError(404, "Bu paylaşım artık yok.");
    if (t.pass !== hashOf(req.headers.get("x-pass"))) throw new HttpError(403, "Bu paylaşım sana kapalı.");
    return t;
  };
  const touch = (talk: string) => db.query("UPDATE talk SET v = v + 1 WHERE id = ?").run(talk);

  const api = async (req: Request, path: string, ip: string): Promise<Response> => {
    const route = `${req.method} ${path.replace(/^(\/api\/(?:send|blob|net|key|page|talk))\/[A-Za-z0-9_-]+$/, "$1/:id")}`;
    const id = path.split("/")[3] ?? "";
    throttle(req, ip, COST[route] ?? 1);

    switch (route) {
      /* --- Kimliksiz uçlar: kim olduğu bilinmeden çalışır --- */
      case "POST /api/send/:id": {
        if (!db.query("SELECT 1 FROM mailbox WHERE id = ?").get(id)) throw new HttpError(404, "Alıcı bulunamadı.");
        const token = db.query<{ kind: number }, [string, string, number]>("SELECT kind FROM token WHERE mb = ? AND hash = ? AND (exp IS NULL OR exp >= ?)")
          .get(id, hashOf(req.headers.get("x-token")), today());
        if (!token) throw new HttpError(403, "Bu kişiye teslim izni yok.");
        const data = await readBody(req, MAX_ENVELOPE);
        if (data.length < 1024) throw new HttpError(400, "Geçersiz zarf.");
        const door = Number(token.kind === DOOR);
        const waiting = db.query<{ n: number }, [string, number]>("SELECT COALESCE(SUM(LENGTH(data)), 0) n FROM envelope WHERE mb = ? AND door = ?").get(id, door)!.n;
        if (waiting + data.length > (door ? MAX_DOOR_BYTES : MAX_INBOX_BYTES)) throw new HttpError(507, "Alıcının kutusu dolu.");
        db.query("INSERT INTO envelope (mb, day, data, door) VALUES (?, ?, ?, ?)").run(id, today(), data, door);
        if (token.kind === BELL) ringSoon(id);
        return Response.json({ ok: true });
      }
      case "GET /api/key/:id": {
        const row = db.query<{ key: Uint8Array | null }, [string]>("SELECT key FROM mailbox WHERE id = ?").get(id);
        if (!row?.key) throw new HttpError(404, "Alıcı bulunamadı.");
        return new Response(row.key as BodyInit, { headers: { "content-type": "application/octet-stream" } });
      }
      case "POST /api/blob": {
        const days = Number(req.headers.get("x-days"));
        const del = req.headers.get("x-delete-hash") ?? "";
        if (!Number.isInteger(days) || days < 0 || days > 3650 || !/^[\w-]{43}$/.test(del)) throw new HttpError(400, "Geçersiz istek.");
        const data = await readBody(req, MAX_BLOB);
        makeRoom(data.length);
        const blob = newId();
        db.query("INSERT INTO blob (id, exp, del, data) VALUES (?, ?, ?, ?)").run(blob, days ? today() + days : NEVER, del, data);
        return Response.json({ id: blob });
      }
      case "GET /api/blob/:id": {
        const row = db.query<{ data: Uint8Array }, [string]>("SELECT data FROM blob WHERE id = ?").get(id);
        if (!row) throw new HttpError(404, "Görsel artık yok.");
        return new Response(row.data as BodyInit, { headers: { "content-type": "application/octet-stream" } });
      }
      case "DELETE /api/blob/:id":
        db.query("DELETE FROM blob WHERE id = ? AND del = ?").run(id, hashOf(req.headers.get("x-delete")));
        return Response.json({ ok: true });

      case "PUT /api/blob/:id": {
        const days = Number(req.headers.get("x-days"));
        if (!Number.isInteger(days) || days < 0 || days > 3650) throw new HttpError(400, "Geçersiz istek.");
        const { changes } = db.query("UPDATE blob SET exp = ? WHERE id = ? AND del = ?")
          .run(days ? today() + days : NEVER, id, hashOf(req.headers.get("x-delete")));
        if (!changes) throw new HttpError(404, "Görsel artık yok.");
        return Response.json({ ok: true });
      }

      /* --- Profil sayfası, beğeni ve yorum: geçişi bilen herkes, kim olduğunu söylemeden --- */
      case "GET /api/page/:id": {
        const row = db.query<{ pass: string; data: Uint8Array | null }, [string]>("SELECT pass, data FROM page WHERE id = ?").get(id);
        if (!row?.data) throw new HttpError(404, "Bu profil artık yok.");
        if (row.pass !== hashOf(req.headers.get("x-pass"))) throw new HttpError(403, "Bu profil sana kapalı.");
        return new Response(row.data as BodyInit, { headers: { "content-type": "application/octet-stream" } });
      }
      case "GET /api/talk/:id": {
        const { v, closed } = talkOf(req, id);
        if (Number(req.headers.get("x-v")) === v) return Response.json({ v });
        const tail = Math.min(Math.max(Math.trunc(Number(req.headers.get("x-tail") ?? MAX_SAYS)) || 0, 0), MAX_SAYS);
        const says = db.query<{ id: string; data: Uint8Array }, [string, number]>("SELECT id, data FROM say WHERE talk = ? AND data IS NOT NULL ORDER BY n DESC LIMIT ?").all(id, tail);
        const count = (sql: string, ...args: string[]) => db.query<{ n: number }, string[]>(sql).get(...args)!.n;
        return Response.json({
          v, closed: closed === 1,
          likes: count("SELECT COUNT(*) n FROM likes WHERE talk = ?", id),
          liked: count("SELECT COUNT(*) n FROM likes WHERE talk = ? AND id = ?", id, req.headers.get("x-like") ?? "") > 0,
          count: count("SELECT COUNT(*) n FROM say WHERE talk = ? AND data IS NOT NULL", id),
          says: says.reverse().map((r) => ({ id: r.id, d: b64(r.data) })),
        });
      }
      case "POST /api/talk/:id": {
        const { closed } = talkOf(req, id);
        const [say, del] = [req.headers.get("x-id"), req.headers.get("x-delete-hash")];
        const data = await readBody(req, MAX_SAY);
        if (!isId(say) || !isHash(del) || data.length < 100) throw new HttpError(400, "Geçersiz istek.");
        if (closed) throw new HttpError(403, "Bu paylaşım yoruma kapalı.");
        const { n, rows } = db.query<{ n: number; rows: number }, [string]>("SELECT COUNT(data) n, COUNT(*) rows FROM say WHERE talk = ?").get(id)!;
        if (n >= MAX_SAYS || rows >= MAX_ROWS) throw new HttpError(507, "Bu paylaşım yorum sınırına ulaştı.");
        makeRoom(data.length);
        // Silinen yorumun yeri boş kalır; aynı yorum başkası eliyle geri konamaz.
        if (!db.query("INSERT OR IGNORE INTO say (talk, id, del, data) VALUES (?, ?, ?, ?)").run(id, say, del, data).changes) throw new HttpError(409, "Bu yorum zaten var.");
        touch(id);
        return Response.json({ ok: true });
      }
      /* Beğeni yalnızca bir işarettir; kimin koyduğunu ne sunucu ne öbür takipçiler bilir. Aynı kişi ikinci kez koyamaz. */
      case "PUT /api/talk/:id": {
        talkOf(req, id);
        const like = req.headers.get("x-like");
        if (!isHash(like)) throw new HttpError(400, "Geçersiz istek.");
        if (db.query<{ n: number }, [string]>("SELECT COUNT(*) n FROM likes WHERE talk = ?").get(id)!.n >= MAX_LIKES) throw new HttpError(507, "Bu paylaşım beğeni sınırına ulaştı.");
        if (db.query("INSERT OR IGNORE INTO likes (talk, id) VALUES (?, ?)").run(id, like).changes) touch(id);
        return Response.json({ ok: true });
      }
      // Geri alma kodu yeter; takipten çıkan da beğenisini ve yorumunu silebilir.
      case "DELETE /api/talk/:id":
        if (db.query("DELETE FROM likes WHERE talk = ? AND id = ?").run(id, hashOf(req.headers.get("x-delete"))).changes) touch(id);
        return Response.json({ ok: true });
      /* Yorumları yazan koduyla, paylaşan imzasıyla siler. */
      case "POST /api/unsay": {
        const body = await readBody(req, 64 * 1024);
        const { talk, ids, del } = json(body);
        if (!isId(talk) || !Array.isArray(ids) || ids.length > MAX_SAYS || !ids.every(isId)) throw new HttpError(400, "Geçersiz istek.");
        const by = typeof del === "string" ? "del = ?" : "talk IN (SELECT id FROM talk WHERE page = ?)";
        const proof = typeof del === "string" ? hashOf(del) : auth(req, path, body);
        const drop = db.query(`UPDATE say SET data = NULL WHERE talk = ? AND id = ? AND data IS NOT NULL AND ${by}`);
        let gone = 0;
        db.transaction(() => {
          for (const x of ids) gone += drop.run(talk, x, proof).changes;
        })();
        if (!gone) throw new HttpError(404, "Bu yorum artık yok.");
        touch(talk);
        return Response.json({ ok: true });
      }

      /* --- Cüzdan ağı --- */
      case "GET /api/config":
        return Response.json({
          sms: !!o.sendSms, nets: Object.keys(o.nets ?? {}), cryptoFees: o.cryptoFees === true,
          push: push?.key ?? "", operator: o.operator ?? "", contact: o.contact ?? "",
        } satisfies Config);
      case "POST /api/net/:id": {
        const url = Object.hasOwn(o.nets ?? {}, id) ? o.nets![id] : undefined;
        if (!url) throw new HttpError(404, "Bu ağ sunucuda açık değil.");
        const { method, params } = json(await readBody(req, 256 * 1024));
        const call = Array.isArray(params) ? nodeRequest(id, url, String(method), params) : null;
        if (!call) throw new HttpError(400, "Geçersiz istek.");
        try {
          return Response.json(await call());
        } catch {
          throw new HttpError(502, "Ağa ulaşılamadı.");
        }
      }

      /* --- Telefon onayı --- */
      case "POST /api/phone/start": {
        const phone = phoneOf(json(await readBody(req, 1024)).phone);
        if (!o.sendSms) throw new HttpError(503, "Bu sunucuda SMS gönderimi ayarlı değil.");
        throttle(req, ip, COST_ACCOUNT);
        const hash = phoneHash(phone);
        const last = codes.get(hash);
        if (last && Date.now() - last.sent < CODE_WAIT) throw new HttpError(429, "Yeni kod istemeden önce bir dakika bekle.");
        quota(`sms.${hash}`, CODES_PER_DAY, "Bu numara için bugünlük kod sınırına ulaşıldı.");
        const code = String(randomInt(1_000_000)).padStart(6, "0");
        const now = Date.now();
        codes.set(hash, { code, exp: now + CODE_TTL, tries: 0, sent: now });
        try {
          await o.sendSms(phone, `Perde onay kodun: ${code}. Bu kodu kimseyle paylaşma.`);
        } catch {
          codes.delete(hash);
          throw new HttpError(502, "SMS gönderilemedi. Biraz sonra yeniden dene.");
        }
        return Response.json({ ok: true });
      }
      case "POST /api/phone/verify": {
        const b = json(await readBody(req, 1024));
        const hash = phoneHash(phoneOf(b.phone));
        const c = codes.get(hash);
        if (!c || c.exp < Date.now() || c.tries >= CODE_TRIES) throw new HttpError(400, "Kodun süresi doldu. Yeni kod iste.");
        c.tries++;
        const given = new TextEncoder().encode(String(b.code));
        const real = new TextEncoder().encode(c.code);
        if (given.length !== real.length || !timingSafeEqual(given, real)) throw new HttpError(400, "Kod yanlış.");
        codes.delete(hash);
        const ticket = b64(random(32));
        tickets.set(ticket, { hash, exp: Date.now() + TICKET_TTL });
        const row = db.query<{ backup: string }, [string]>("SELECT backup FROM phone WHERE hash = ?").get(hash);
        return Response.json({ ticket, backup: row ? unwrap(row.backup) : null });
      }

      /* --- Kutu sahibinin uçları --- */
      case "PUT /api/phone": {
        const body = await readBody(req, 8192);
        const mb = auth(req, path, body);
        const b = json(body);
        const backup = backupOf(b.backup);
        const t = tickets.get(String(b.ticket));
        if (!t || t.exp < Date.now()) throw new HttpError(403, "Telefon onayının süresi doldu. Numaranı yeniden onayla.");
        tickets.delete(String(b.ticket));
        db.transaction(() => {
          // Numara başka hesaptaysa bağ kopar; o hesabın içeriğine erişim vermez.
          db.query("DELETE FROM phone WHERE hash = ? OR mb = ?").run(t.hash, mb);
          db.query("INSERT INTO phone (hash, mb, backup, card) VALUES (?, ?, ?, NULL)").run(t.hash, mb, wrap(backup));
          db.query("INSERT INTO mailbox (id, day) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET day = excluded.day").run(mb, today());
        })();
        return Response.json({ ok: true });
      }
      case "DELETE /api/phone":
        db.query("DELETE FROM phone WHERE mb = ?").run(auth(req, path, new Uint8Array()));
        return Response.json({ ok: true });

      /* --- Profil sayfasının sahibi: sayfanın kendi anahtarıyla imzalar. Hangi hesaba ait olduğu bilinmez. --- */
      case "PUT /api/page": {
        const body = await readBody(req, MAX_PAGE);
        const page = auth(req, path, body);
        const { rev, pass, data, talks } = json(body);
        const isTalk = (t: unknown) => Array.isArray(t) && isId(t[0]) && Number.isInteger(t[1]) && t[1] >= 0 && (t[2] === 0 || t[2] === 1);
        if (!Number.isInteger(rev) || !isHash(pass) || typeof data !== "string" || !/^[\w-]{100,}$/.test(data) || !Array.isArray(talks) || talks.length > MAX_TALKS || !talks.every(isTalk))
          throw new HttpError(400, "Geçersiz istek.");
        const old = db.query<{ rev: number; gone: number }, [string]>("SELECT rev, data IS NULL gone FROM page WHERE id = ?").get(page);
        if (old?.gone) throw new HttpError(403, "Profil sayfan kurallara aykırı bulunduğu için kaldırıldı.");
        // Geride kalmış bir cihaz yeni sayfanın üstüne eskisini yazmasın.
        if (old && old.rev > (rev as number)) throw new HttpError(409, "Profil başka bir cihazda değişti.");
        if (!old) throttle(req, ip, COST_PAGE);
        const bytes = unb64(data);
        makeRoom(bytes.length);
        db.transaction(() => {
          db.query("INSERT INTO page (id, day, rev, pass, data) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET day = excluded.day, rev = excluded.rev, pass = excluded.pass, data = excluded.data")
            .run(page, today(), rev as number, pass, bytes);
          // Yorum kutuları sayfadaki listeyi izler: silinen paylaşımın yorumları da o anda silinir.
          const kept = new Set((talks as [string][]).map(([t]) => t));
          for (const t of db.query<{ id: string }, [string]>("SELECT id FROM talk WHERE page = ?").all(page)) if (!kept.has(t.id)) dropTalk(t.id);
          for (const [t, exp, closed] of talks as [string, number, number][]) {
            const now = db.query<{ page: string; exp: number; closed: number }, [string]>("SELECT page, exp, closed FROM talk WHERE id = ?").get(t);
            const until = exp || NEVER;
            if (!now) db.query("INSERT INTO talk (id, page, exp, closed) VALUES (?, ?, ?, ?)").run(t, page, until, closed);
            else if (now.page === page && (now.exp !== until || now.closed !== closed)) db.query("UPDATE talk SET exp = ?, closed = ?, v = v + 1 WHERE id = ?").run(until, closed, t);
          }
        })();
        return Response.json({ ok: true });
      }
      case "DELETE /api/page":
        db.transaction(dropPage)(auth(req, path, new Uint8Array()));
        return Response.json({ ok: true });

      /* --- Cüzdanla giriş: kelimelerden türeyen anahtarla açılan kasa. Hangi hesaba ait olduğu bilinmez. --- */
      case "GET /api/locker": {
        const row = db.query<{ data: Uint8Array }, [number, string]>("UPDATE locker SET day = ? WHERE id = ? RETURNING data").get(today(), auth(req, path, new Uint8Array()));
        if (!row) throw new HttpError(404, "Bu cüzdana bağlı hesap yok.");
        return new Response(row.data as BodyInit, { headers: { "content-type": "application/octet-stream" } });
      }
      case "PUT /api/locker": {
        const body = await readBody(req, 2048);
        const key = auth(req, path, body);
        throttle(req, ip, COST_PAGE);
        db.query("INSERT INTO locker (id, day, data) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET day = excluded.day, data = excluded.data").run(key, today(), body);
        return Response.json({ ok: true });
      }
      case "DELETE /api/locker":
        db.query("DELETE FROM locker WHERE id = ?").run(auth(req, path, new Uint8Array()));
        return Response.json({ ok: true });

      case "PUT /api/phone/backup": {
        const body = await readBody(req, 8192);
        const mb = auth(req, path, body);
        if (!db.query("UPDATE phone SET backup = ? WHERE mb = ?").run(wrap(backupOf(json(body).backup)), mb).changes)
          throw new HttpError(409, "Numaran bu hesaba bağlı değil. Önce numaranı onayla.");
        return Response.json({ ok: true });
      }
      case "PUT /api/phone/card": {
        const body = await readBody(req, 2048);
        const mb = auth(req, path, body);
        const { card } = json(body);
        if (card !== null && (!isCard(card) || card.mb !== mb)) throw new HttpError(400, "Geçersiz istek.");
        const value = isCard(card) ? JSON.stringify({ sign: card.sign, box: card.box, mb: card.mb, token: card.token }) : null;
        db.query("UPDATE phone SET card = ? WHERE mb = ?").run(value, mb);
        return Response.json({ ok: true });
      }
      case "POST /api/phone/find": {
        const body = await readBody(req, 1024);
        const mb = auth(req, path, body);
        const phone = phoneOf(json(body).phone);
        // Rehber taramasını önlemek için yalnızca numarası onaylı hesaplar, günde sınırlı sayıda arayabilir.
        if (!db.query("SELECT 1 FROM phone WHERE mb = ?").get(mb)) throw new HttpError(403, "Önce kendi numaranı onayla.");
        quota(`find.${mb}`, FINDS_PER_DAY, "Bugünlük arama sınırına ulaştın.");
        const row = db.query<{ card: string | null }, [string]>("SELECT card FROM phone WHERE hash = ?").get(phoneHash(phone));
        // Kayıtsız numara ile gizlenmiş numara aynı yanıtı alır.
        if (!row?.card) throw new HttpError(404, "Bu numarayla bulunabilen biri yok.");
        return Response.json({ card: JSON.parse(row.card) });
      }
      /* Bu hesap hakkında tutulan her şey; "Gizlilik raporu" sayfasında gösterilir. */
      case "GET /api/me": {
        const mb = auth(req, path, new Uint8Array());
        known(mb);
        const vault = db.query<{ size: number; sample: Uint8Array }, [string]>("SELECT LENGTH(data) size, SUBSTR(data, 1, 48) sample FROM vault WHERE mb = ?").get(mb);
        const inbox = db.query<{ count: number; size: number }, [string]>("SELECT COUNT(*) count, COALESCE(SUM(LENGTH(data)), 0) size FROM envelope WHERE mb = ?").get(mb);
        const phone = db.query<{ hash: string; card: string | null }, [string]>("SELECT hash, card FROM phone WHERE mb = ?").get(mb);
        const devices = db.query<{ n: number }, [string]>("SELECT COUNT(*) n FROM push WHERE mb = ?").get(mb)!.n;
        return Response.json({
          day: today(), inbox, devices, vault: { size: vault?.size ?? 0, sample: vault ? b64(vault.sample) : "" },
          phone: phone && { hash: phone.hash, listed: phone.card !== null },
        });
      }
      case "PUT /api/mailbox": {
        const body = await readBody(req, 4096);
        const mb = auth(req, path, body);
        const { tokenHash: hash, doorHash: door, bellHash: bell = null, key } = json(body);
        if (!isHash(hash) || !isHash(door) || (bell !== null && !isHash(bell)) || typeof key !== "string" || !/^[\w-]+$/.test(key)) throw new HttpError(400, "Geçersiz istek.");
        const box = unb64(key);
        if (box.length !== BOX_KEY) throw new HttpError(400, "Geçersiz istek.");
        // Numarasız hesap da açılabilir; toplu üretimi yavaşlatmak için pahalı sayılır.
        if (!db.query("SELECT 1 FROM mailbox WHERE id = ?").get(mb)) throttle(req, ip, COST_ACCOUNT);
        db.transaction(() => {
          db.query("INSERT INTO mailbox (id, day, key) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET day = excluded.day, key = excluded.key").run(mb, today(), box);
          // Eski anahtar kısa süre daha geçerli kalır: iki arkadaş aynı anda yenilerse birbirine ulaşabilsin.
          db.query(`UPDATE token SET exp = ? WHERE mb = ? AND exp IS NULL AND hash <> ? AND kind = ${MAIN}`).run(today() + TOKEN_GRACE_DAYS, mb, hash);
          db.query("INSERT INTO token (mb, hash, exp) VALUES (?, ?, NULL) ON CONFLICT DO UPDATE SET exp = NULL").run(mb, hash);
          // Zilin ve kapının eskisi hemen geçersizdir: çıkarılan arkadaş bildirim gönderemesin, yenilenen bağlantı çalışmasın.
          db.query(`DELETE FROM token WHERE mb = ? AND kind <> ${MAIN}`).run(mb);
          for (const [h, kind] of [[bell, BELL], [door, DOOR]] as const)
            if (h) db.query("INSERT OR IGNORE INTO token (mb, hash, exp, kind) VALUES (?, ?, NULL, ?)").run(mb, h, kind);
        })();
        return Response.json({ ok: true });
      }
      case "PUT /api/push": {
        const body = await readBody(req, 4096);
        const mb = auth(req, path, body);
        known(mb);
        const { address, on } = json(body);
        if (!push) throw new HttpError(503, "Bu sunucu bildirim göndermiyor.");
        if (typeof address !== "string" || !(o.isPushService ?? isPushService)(address)) throw new HttpError(400, "Bu tarayıcının bildirim servisi desteklenmiyor.");
        const device = createHmac("sha256", pepper).update(address).digest("base64url");
        if (on === true) db.query("INSERT OR REPLACE INTO push (id, mb, data) VALUES (?, ?, ?)").run(device, mb, wrap(address));
        else db.query("DELETE FROM push WHERE id = ? AND mb = ?").run(device, mb);
        db.query("DELETE FROM push WHERE mb = ?1 AND id NOT IN (SELECT id FROM push WHERE mb = ?1 ORDER BY rowid DESC LIMIT ?2)").run(mb, MAX_DEVICES);
        return Response.json({ devices: db.query<{ n: number }, [string]>("SELECT COUNT(*) n FROM push WHERE mb = ?").get(mb)!.n });
      }
      case "GET /api/vault": {
        const mb = auth(req, path, new Uint8Array());
        const row = db.query<{ version: number; data: Uint8Array }, [string]>("SELECT version, data FROM vault WHERE mb = ?").get(mb);
        if (!row) throw new HttpError(404, "Hesap bulunamadı.");
        return new Response(row.data as BodyInit, {
          headers: { "content-type": "application/octet-stream", "x-version": String(row.version) },
        });
      }
      case "PUT /api/vault": {
        const body = await readBody(req, MAX_VAULT);
        const mb = auth(req, path, body);
        known(mb);
        const base = Number(req.headers.get("x-base"));
        const cur = db.query<{ version: number }, [string]>("SELECT version FROM vault WHERE mb = ?").get(mb)?.version ?? 0;
        if (cur !== base) throw new HttpError(409, "Kasa başka bir cihazda değişti.");
        db.query("INSERT INTO vault (mb, version, data) VALUES (?, ?, ?) ON CONFLICT (mb) DO UPDATE SET version = excluded.version, data = excluded.data")
          .run(mb, cur + 1, body);
        return Response.json({ version: cur + 1 });
      }
      case "GET /api/inbox": {
        const mb = auth(req, path, new Uint8Array());
        known(mb);
        if (!req.headers.has("x-away")) hush(mb);
        const after = Number(req.headers.get("x-after")) || 0;
        const rows = db.query<{ id: number; data: Uint8Array }, [string, number]>("SELECT id, data FROM envelope WHERE mb = ? AND id > ? ORDER BY id LIMIT 101").all(mb, after);
        const version = db.query<{ version: number }, [string]>("SELECT version FROM vault WHERE mb = ?").get(mb)?.version ?? 0;
        return Response.json({ version, more: rows.length > 100, items: rows.slice(0, 100).map((r) => ({ id: r.id, d: b64(r.data) })) });
      }
      case "POST /api/ack": {
        const body = await readBody(req, 16 * 1024);
        const mb = auth(req, path, body);
        let ids: unknown;
        try {
          ids = JSON.parse(new TextDecoder().decode(body));
        } catch {}
        if (!Array.isArray(ids) || !ids.every(Number.isInteger)) throw new HttpError(400, "Geçersiz istek.");
        const q = db.query("DELETE FROM envelope WHERE id = ? AND mb = ?");
        db.transaction(() => ids.forEach((i) => q.run(i, mb)))();
        return Response.json({ ok: true });
      }
      case "DELETE /api/account":
        db.transaction(drop)(auth(req, path, new Uint8Array()));
        return Response.json({ ok: true });
    }
    throw new HttpError(404, "Böyle bir uç yok.");
  };

  const files = o.web === false ? new Map<string, WebFile>() : await buildWeb();

  const server = Bun.serve({
    port: o.port ?? 0,
    hostname: o.hostname ?? "127.0.0.1",
    maxRequestBodySize: MAX_VAULT + 1024,
    async fetch(req, srv) {
      const path = new URL(req.url).pathname;
      let res: Response;
      if (path.startsWith("/api/")) {
        try {
          res = await api(req, path, srv.requestIP(req)?.address ?? "");
        } catch (e) {
          // Kasıtlı olarak yol, IP ya da kimlik loglanmaz.
          if (!(e instanceof HttpError)) console.error("beklenmeyen hata:", (e as Error).message);
          const err = e instanceof HttpError ? e : new HttpError(500, "Beklenmeyen bir sunucu hatası oluştu.");
          res = Response.json({ error: err.message }, { status: err.status });
        }
        res.headers.set("cache-control", "no-store");
      } else {
        const file = files.get(path === "/" ? "/index.html" : path);
        res = file ? new Response(file.body) : new Response("Bulunamadı", { status: 404 });
        res.headers.set("cache-control", file?.cache ?? "no-cache");
      }
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.headers.set(k, v);
      return res;
    },
  });

  return {
    url: `http://${server.hostname}:${server.port}`,
    db,
    sweep,
    stop() {
      timers.forEach(clearInterval);
      bells.forEach(clearTimeout);
      server.stop(true);
      db.close();
    },
  };
}

interface WebFile { body: Blob; cache: string }

async function buildWeb() {
  const out = await Bun.build({
    entrypoints: [`${import.meta.dir}/web/index.html`],
    target: "browser",
    minify: true,
    publicPath: "/",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  if (!out.success) throw new AggregateError(out.logs, "Arayüz derlenemedi");
  // Derlenen dosyaların adında özet vardır, içerik değişince adı da değişir.
  const files = new Map<string, WebFile>(out.outputs.map((f) => [`/${f.path.replace(/^\.?\//, "")}`, { body: f, cache: "public, max-age=31536000, immutable" }]));
  // Ana ekrana eklenince kullanılan tanım ve simgeler sabit adlarla sunulur.
  const pwa = `${import.meta.dir}/web/pwa`;
  for (const name of await readdir(pwa)) files.set(`/${name}`, { body: Bun.file(`${pwa}/${name}`), cache: "public, max-age=86400" });
  const page = await files.get("/index.html")!.body.text();
  const links = '<link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/icon-180.png"></head>';
  files.set("/index.html", { body: new Blob([page.replace("</head>", links)], { type: "text/html;charset=utf-8" }), cache: "no-cache" });
  return files;
}

/** SMS sağlayıcısına (ya da ona çeviren küçük bir köprüye) JSON gönderir. */
export const webhookSms = (url: string, token = ""): SendSms => async (to, text) => {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
    body: JSON.stringify({ to, text }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`SMS köprüsü ${res.status} döndü`);
};

if (import.meta.main) {
  process.umask(0o077); // veritabanını yalnızca bu kullanıcı okuyabilsin
  const { SMS_WEBHOOK_URL, SMS_WEBHOOK_TOKEN, SMS_DEV } = process.env;
  const sendSms = SMS_WEBHOOK_URL
    ? webhookSms(SMS_WEBHOOK_URL, SMS_WEBHOOK_TOKEN)
    : SMS_DEV === "1"
      ? (to: string, text: string) => console.log(`[geliştirme SMS'i] ${to}: ${text}`)
      : undefined;
  if (!sendSms) console.warn("Uyarı: SMS ayarlı değil, telefonla kayıt kapalı; yalnızca kelimelerle hesap açılabilir. SMS_WEBHOOK_URL ver ya da denemek için `bun dev` kullan.");
  if (!contactUrl(process.env.OPERATOR_CONTACT ?? "")) console.warn("Uyarı: OPERATOR_CONTACT e-posta ya da https adresi değil, bildirimler kapalı.");
  const s = await startServer({
    port: Number(process.env.PORT ?? 3000),
    hostname: process.env.HOST ?? "127.0.0.1",
    db: process.env.DB ?? "perde.sqlite",
    sendSms,
    pepper: process.env.PHONE_PEPPER,
    nets: netsFromEnv(process.env),
    cryptoFees: process.env.CRYPTO_FEES === "1",
    operator: process.env.OPERATOR_NAME,
    contact: process.env.OPERATOR_CONTACT,
    trustProxy: process.env.TRUST_PROXY === "1",
  });
  console.log(`Perde çalışıyor: ${s.url}`);
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    process.on(signal, () => {
      s.stop();
      process.exit(0);
    });
}
