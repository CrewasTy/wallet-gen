// Kör posta kutusu. İçerik, isim, arkadaş listesi ya da gönderen bilgisi buraya hiç ulaşmaz.
import { Database } from "bun:sqlite";
import { authMessage, b64, newId, random, sha256, unb64, utf8, verifyDetached } from "./crypto";

const DAY = 86_400_000;
const ENVELOPE_DAYS = 30;
const IDLE_DAYS = 365;
const TOKEN_GRACE_DAYS = 30;
const MAX_ENVELOPE = 80 * 1024;
const MAX_VAULT = 8 * 1024 * 1024 + 64;
const MAX_BLOB = 1024 * 1024 + 64;
const MAX_INBOX_BYTES = 32 * 1024 * 1024;
const MAX_BLOB_BYTES = Number(process.env.MAX_BLOB_BYTES ?? 5 * 1024 ** 3);
const SKEW = 5 * 60_000;

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self' data:; img-src 'self' blob:; connect-src 'self'; " +
    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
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
  /** IP başına dakikalık istek sınırı. */
  rateLimit?: number;
  web?: boolean;
}

export async function startServer(o: ServerOptions = {}) {
  const db = new Database(o.db ?? ":memory:", { create: true, strict: true });
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS mailbox (id TEXT PRIMARY KEY, day INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS token (mb TEXT NOT NULL, hash TEXT NOT NULL, exp INTEGER, PRIMARY KEY (mb, hash));
    CREATE TABLE IF NOT EXISTS vault (mb TEXT PRIMARY KEY, version INTEGER NOT NULL, data BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS envelope (id INTEGER PRIMARY KEY AUTOINCREMENT, mb TEXT NOT NULL, day INTEGER NOT NULL, data BLOB NOT NULL);
    CREATE INDEX IF NOT EXISTS envelope_mb ON envelope (mb, id);
    CREATE TABLE IF NOT EXISTS blob (id TEXT PRIMARY KEY, exp INTEGER NOT NULL, del TEXT NOT NULL, data BLOB NOT NULL);
  `);
  // Zaman bilgisi kasıtlı olarak gün hassasiyetinde tutulur.
  const today = () => Math.floor(Date.now() / DAY);

  const sweep = db.transaction(() => {
    const d = today();
    db.query("DELETE FROM envelope WHERE day < ?").run(d - ENVELOPE_DAYS);
    db.query("DELETE FROM blob WHERE exp < ?").run(d);
    db.query("DELETE FROM token WHERE exp < ?").run(d);
    for (const { id } of db.query<{ id: string }, [number]>("SELECT id FROM mailbox WHERE day < ?").all(d - IDLE_DAYS)) drop(id);
  });
  const drop = (id: string) => {
    db.query("DELETE FROM envelope WHERE mb = ?").run(id);
    db.query("DELETE FROM vault WHERE mb = ?").run(id);
    db.query("DELETE FROM token WHERE mb = ?").run(id);
    db.query("DELETE FROM mailbox WHERE id = ?").run(id);
  };
  sweep();

  /* IP'ler yalnızca bellekte, her dakika değişen tuzla özetlenmiş halde sayılır. */
  const limit = o.rateLimit ?? 600;
  let hits = new Map<string, number>();
  let salt = random(16);
  let nonces = new Set<string>();
  let oldNonces = new Set<string>();
  const timers = [
    setInterval(() => ((hits = new Map()), (salt = random(16))), 60_000),
    setInterval(() => ((oldNonces = nonces), (nonces = new Set())), 2 * SKEW),
    setInterval(sweep, 3_600_000),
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

  const api = async (req: Request, path: string, ip: string): Promise<Response> => {
    const route = `${req.method} ${path.replace(/^(\/api\/(?:send|blob))\/[A-Za-z0-9_-]+$/, "$1/:id")}`;
    const id = path.split("/")[3] ?? "";
    throttle(req, ip, route === "POST /api/blob" ? 10 : 1);

    switch (route) {
      /* --- Kimliksiz uçlar: kim olduğu bilinmeden çalışır --- */
      case "POST /api/send/:id": {
        const hash = b64(sha256(utf8(req.headers.get("x-token") ?? "")));
        if (!db.query("SELECT 1 FROM mailbox WHERE id = ?").get(id)) throw new HttpError(404, "Alıcı bulunamadı.");
        if (!db.query("SELECT 1 FROM token WHERE mb = ? AND hash = ? AND (exp IS NULL OR exp >= ?)").get(id, hash, today()))
          throw new HttpError(403, "Bu kişiye teslim izni yok.");
        const data = await readBody(req, MAX_ENVELOPE);
        if (data.length < 1024) throw new HttpError(400, "Geçersiz zarf.");
        const used = db.query<{ n: number }, [string]>("SELECT COALESCE(SUM(LENGTH(data)), 0) n FROM envelope WHERE mb = ?").get(id)!.n;
        if (used + data.length > MAX_INBOX_BYTES) throw new HttpError(507, "Alıcının kutusu dolu.");
        db.query("INSERT INTO envelope (mb, day, data) VALUES (?, ?, ?)").run(id, today(), data);
        return Response.json({ ok: true });
      }
      case "POST /api/blob": {
        const days = Number(req.headers.get("x-days"));
        const del = req.headers.get("x-delete-hash") ?? "";
        if (!Number.isInteger(days) || days < 1 || days > 30 || !/^[\w-]{43}$/.test(del)) throw new HttpError(400, "Geçersiz istek.");
        const data = await readBody(req, MAX_BLOB);
        const used = db.query<{ n: number }, []>("SELECT COALESCE(SUM(LENGTH(data)), 0) n FROM blob").get()!.n;
        if (used + data.length > MAX_BLOB_BYTES) throw new HttpError(507, "Sunucunun görsel alanı dolu.");
        const blob = newId();
        db.query("INSERT INTO blob (id, exp, del, data) VALUES (?, ?, ?, ?)").run(blob, today() + days, del, data);
        return Response.json({ id: blob });
      }
      case "GET /api/blob/:id": {
        const row = db.query<{ data: Uint8Array }, [string]>("SELECT data FROM blob WHERE id = ?").get(id);
        if (!row) throw new HttpError(404, "Görsel artık yok.");
        return new Response(row.data as BodyInit, { headers: { "content-type": "application/octet-stream" } });
      }
      case "DELETE /api/blob/:id":
        db.query("DELETE FROM blob WHERE id = ? AND del = ?").run(id, b64(sha256(utf8(req.headers.get("x-delete") ?? ""))));
        return Response.json({ ok: true });

      /* --- Kutu sahibinin uçları --- */
      case "PUT /api/mailbox": {
        const body = await readBody(req, 1024);
        const mb = auth(req, path, body);
        let hash: unknown;
        try {
          hash = JSON.parse(new TextDecoder().decode(body)).tokenHash;
        } catch {}
        if (typeof hash !== "string" || !/^[\w-]{43}$/.test(hash)) throw new HttpError(400, "Geçersiz istek.");
        // Yeni hesap açmak pahalı sayılır; toplu hesap üretimini yavaşlatır.
        if (!db.query("SELECT 1 FROM mailbox WHERE id = ?").get(mb)) throttle(req, ip, 30);
        db.transaction(() => {
          db.query("INSERT INTO mailbox (id, day) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET day = excluded.day").run(mb, today());
          // Eski anahtar kısa süre daha geçerli kalır: iki arkadaş aynı anda yenilerse birbirine ulaşabilsin.
          db.query("UPDATE token SET exp = ? WHERE mb = ? AND exp IS NULL AND hash <> ?").run(today() + TOKEN_GRACE_DAYS, mb, hash);
          db.query("INSERT INTO token (mb, hash, exp) VALUES (?, ?, NULL) ON CONFLICT DO UPDATE SET exp = NULL").run(mb, hash);
        })();
        return Response.json({ ok: true });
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
        const rows = db.query<{ id: number; data: Uint8Array }, [string]>("SELECT id, data FROM envelope WHERE mb = ? ORDER BY id LIMIT 101").all(mb);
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

  const files = o.web === false ? new Map<string, Blob>() : await buildWeb();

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
        res = file ? new Response(file) : new Response("Bulunamadı", { status: 404 });
        res.headers.set("cache-control", file && path !== "/" ? "public, max-age=31536000, immutable" : "no-cache");
      }
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.headers.set(k, v);
      return res;
    },
  });

  return {
    url: `http://${server.hostname}:${server.port}`,
    db,
    stop() {
      timers.forEach(clearInterval);
      server.stop(true);
      db.close();
    },
  };
}

async function buildWeb() {
  const out = await Bun.build({
    entrypoints: [`${import.meta.dir}/web/index.html`],
    target: "browser",
    minify: true,
    publicPath: "/",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  if (!out.success) throw new AggregateError(out.logs, "Arayüz derlenemedi");
  return new Map(out.outputs.map((f) => [`/${f.path.replace(/^\.?\//, "")}`, f as Blob]));
}

if (import.meta.main) {
  const s = await startServer({
    port: Number(process.env.PORT ?? 3000),
    hostname: process.env.HOST ?? "127.0.0.1",
    db: process.env.DB ?? "perde.sqlite",
    trustProxy: process.env.TRUST_PROXY === "1",
  });
  console.log(`Perde çalışıyor: ${s.url}`);
}
