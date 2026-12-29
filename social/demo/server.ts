// Önizleme için sunucunun bellek içi taklidi. Uygulama kodu aynen çalışır, yalnızca `fetch` buraya gelir.
// Örneklerin dışında açılan hesapların kaydı tarayıcıda da tutulur; sayfa yenilenince giriş yapılabilir.
import type { ServerView } from "../src/client";
import type { Config } from "../src/config";
import { b64, newId, sha256, unb64, utf8 } from "../src/crypto";
import { DAY } from "../src/state";
import { save, saved } from "./keep";
import { DEMO_NETS, demoNode } from "./nodes";

interface Box {
  key: Uint8Array;
  vault?: Uint8Array;
  version: number;
  inbox: { id: number; d: string }[];
}
const boxes = new Map<string, Box>();
const blobs = new Map<string, { d: Uint8Array; exp: number }>();
/** Anahtarı numaranın özetidir. */
const phones = new Map<string, { mb: string; backup: string; card: unknown }>();
const tickets = new Map<string, string>();
const lockers = new Map<string, Uint8Array>();
const pages = new Map<string, { rev: number; pass: string; data: Uint8Array }>();
interface Talk {
  page: string;
  exp: number;
  closed: boolean;
  v: number;
  likes: Set<string>;
  /** Silinen yorumun yeri boş kalır. */
  says: { id: string; del: string; d?: string }[];
}
const talks = new Map<string, Talk>();
let seq = Date.now();

const shelves = { box: boxes, blob: blobs, phone: phones, locker: lockers, page: pages, talk: talks } as Record<string, Map<string, unknown>>;
const hashOf = (secret: string | null) => b64(sha256(utf8(secret ?? "")));
const until = (days: number) => (days ? Date.now() + days * DAY : Infinity);
const expiry = (h: Headers) => until(Number(h.get("x-days")));
/** Örnek hesapların kutuları ve sayfaları. Örnekler kurulurken boştur ve hiçbir şey saklanmaz. */
let samples: Set<string> | undefined;

/** Kaydın son hâlini tarayıcıya yazar. */
function keep(shelf: "box" | "blob" | "phone" | "locker" | "page" | "talk", id: string, owner = "") {
  if (samples && !samples.has(owner)) void save(`${shelf}.${id}`, shelves[shelf]!.get(id)).catch(() => {});
}

/** Örnekler kurulunca çağrılır: bu tarayıcıda açılmış hesapları getirir, bundan sonrakileri de saklar. Saklanamıyorsa false döner. */
export async function remember(): Promise<boolean> {
  samples = new Set([...boxes.keys(), ...pages.keys()]);
  const old = await saved().catch(() => null);
  for (const [key, v] of old ?? []) {
    const [shelf = "", id = ""] = key.split(".");
    const { exp = Infinity } = v as { exp?: number };
    if (exp < Date.now()) void save(key).catch(() => {});
    else if (!shelves[shelf]?.has(id)) shelves[shelf]?.set(id, v);
  }
  return !!old;
}

function unbind(mb: string) {
  for (const [hash, v] of phones) {
    if (v.mb !== mb) continue;
    phones.delete(hash);
    keep("phone", hash, mb);
  }
}

/** Listede kalmayan yorum kutularını siler. */
function dropTalks(page: string, kept = new Set<string>()) {
  for (const [id, t] of talks) {
    if (t.page !== page || kept.has(id)) continue;
    talks.delete(id);
    keep("talk", id, page);
  }
}
/** Kutudaki değişikliği duyurur ve saklar. */
function touch(id: string, t: Talk) {
  t.v++;
  keep("talk", id, t.page);
}
/** Örnek sayfaları kalabalık gösterir: bu paylaşımı `n` kişi daha beğenmiş olur. */
export function cheer(id: string, n: number) {
  const t = talks.get(id)!;
  for (let i = 0; i < n; i++) t.likes.add(`${id}.${i}`);
  t.v++;
}

const ok = (v: unknown = { ok: true }) => Response.json(v);
const fail = (status: number, error: string) => Response.json({ error }, { status });

export async function demoFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const path = String(input);
  const h = new Headers(init.headers);
  const body = init.body as Uint8Array | string | undefined;
  const text = () => (typeof body === "string" ? body : new TextDecoder().decode(body));
  const mb = h.get("x-key") ?? "";
  const id = path.split("/")[3] ?? "";
  const box = boxes.get(mb);
  const route = `${init.method ?? "GET"} ${path.replace(/^(\/api\/(?:send|blob|net|key|page|talk))\/.+$/, "$1/:id")}`;

  switch (route) {
    case "PUT /api/mailbox":
      boxes.set(mb, { version: 0, inbox: [], ...box, key: unb64(JSON.parse(text()).key) });
      keep("box", mb, mb);
      return ok();
    case "GET /api/key/:id": {
      const to = boxes.get(id);
      return to ? new Response(to.key as BodyInit) : fail(404, "Alıcı bulunamadı.");
    }
    case "GET /api/me": {
      const mine = [...phones].find(([, v]) => v.mb === mb);
      return box ? ok({
        day: Math.floor(Date.now() / 86_400_000), vault: { size: box.vault!.length, sample: b64(box.vault!.slice(0, 48)) },
        inbox: { count: box.inbox.length, size: box.inbox.reduce((n, e) => n + unb64(e.d).length, 0) },
        phone: mine ? { hash: mine[0], listed: !!mine[1].card } : null, devices: 0,
      } satisfies ServerView) : fail(404, "Hesap bulunamadı.");
    }
    case "GET /api/vault":
      return box?.vault ? new Response(box.vault as BodyInit, { headers: { "x-version": String(box.version) } }) : fail(404, "Hesap bulunamadı.");
    case "PUT /api/vault":
      if (!box) return fail(404, "Hesap bulunamadı.");
      if (Number(h.get("x-base")) !== box.version) return fail(409, "Kasa değişti.");
      box.vault = body as Uint8Array;
      box.version++;
      keep("box", mb, mb);
      return ok({ version: box.version });
    case "GET /api/inbox":
      return box ? ok({ version: box.version, items: box.inbox, more: false }) : fail(404, "Hesap bulunamadı.");
    case "POST /api/ack": {
      const ids = JSON.parse(text()) as number[];
      if (box) box.inbox = box.inbox.filter((e) => !ids.includes(e.id));
      keep("box", mb, mb);
      return ok();
    }
    case "POST /api/send/:id": {
      const to = boxes.get(id);
      if (!to) return fail(404, "Alıcı bulunamadı.");
      to.inbox.push({ id: ++seq, d: b64(body as Uint8Array) });
      keep("box", id, id);
      return ok();
    }
    case "POST /api/blob": {
      const blob = newId();
      blobs.set(blob, { d: body as Uint8Array, exp: expiry(h) });
      keep("blob", blob);
      return ok({ id: blob });
    }
    case "GET /api/blob/:id":
      return blobs.has(id) ? new Response(blobs.get(id)!.d as BodyInit) : fail(404, "Görsel artık yok.");
    case "DELETE /api/blob/:id":
      blobs.delete(id);
      keep("blob", id);
      return ok();
    case "PUT /api/blob/:id":
      if (blobs.has(id)) blobs.get(id)!.exp = expiry(h);
      keep("blob", id);
      return ok();
    case "DELETE /api/account":
      boxes.delete(mb);
      keep("box", mb, mb);
      unbind(mb);
      return ok();
    case "POST /api/phone/start":
      return ok();
    case "POST /api/phone/verify": {
      const { phone, code } = JSON.parse(text());
      if (code !== "123456") return fail(400, "Kod yanlış. Önizlemede kod 123456.");
      const ticket = newId();
      tickets.set(ticket, hashOf(phone));
      return ok({ ticket, backup: phones.get(hashOf(phone))?.backup ?? null });
    }
    case "PUT /api/phone": {
      const { ticket, backup } = JSON.parse(text());
      const hash = tickets.get(ticket);
      if (!hash) return fail(403, "Telefon onayının süresi doldu. Numaranı yeniden onayla.");
      unbind(mb);
      phones.set(hash, { mb, backup, card: null });
      keep("phone", hash, mb);
      return ok();
    }
    case "PUT /api/phone/backup":
    case "PUT /api/phone/card":
      for (const [hash, v] of phones) {
        if (v.mb !== mb) continue;
        Object.assign(v, JSON.parse(text()));
        keep("phone", hash, mb);
      }
      return ok();
    case "POST /api/phone/find": {
      const card = phones.get(hashOf(JSON.parse(text()).phone))?.card;
      return card ? ok({ card }) : fail(404, "Bu numarayla bulunabilen biri yok.");
    }
    case "DELETE /api/phone":
      unbind(mb);
      return ok();
    case "GET /api/page/:id": {
      const page = pages.get(id);
      return !page ? fail(404, "Bu profil artık yok.") : page.pass !== hashOf(h.get("x-pass")) ? fail(403, "Bu profil sana kapalı.") : new Response(page.data as BodyInit);
    }
    case "PUT /api/page": {
      const { rev, pass, data, talks: rows } = JSON.parse(text()) as { rev: number; pass: string; data: string; talks: [string, number, number][] };
      if ((pages.get(mb)?.rev ?? 0) > rev) return fail(409, "Profil başka bir cihazda değişti.");
      pages.set(mb, { rev, pass, data: unb64(data) });
      keep("page", mb, mb);
      dropTalks(mb, new Set(rows.map(([t]) => t)));
      for (const [t, day, mute] of rows) {
        const [exp, closed, old] = [day ? day * DAY : Infinity, mute === 1, talks.get(t)];
        if (old?.exp === exp && old.closed === closed) continue;
        const next = { page: mb, v: 0, likes: new Set<string>(), says: [], ...old, exp, closed };
        talks.set(t, next);
        touch(t, next);
      }
      return ok();
    }
    case "DELETE /api/page":
      pages.delete(mb);
      keep("page", mb, mb);
      dropTalks(mb);
      return ok();
    case "DELETE /api/talk/:id": {
      const t = talks.get(id);
      if (t?.likes.delete(hashOf(h.get("x-delete")))) touch(id, t);
      return ok();
    }
    case "GET /api/talk/:id":
    case "POST /api/talk/:id":
    case "PUT /api/talk/:id": {
      const t = talks.get(id);
      if (!t || t.exp < Date.now()) return fail(404, "Bu paylaşım artık yok.");
      if (pages.get(t.page)?.pass !== hashOf(h.get("x-pass"))) return fail(403, "Bu paylaşım sana kapalı.");
      if (init.method === "PUT") t.likes.add(h.get("x-like")!);
      else if (init.method === "POST") {
        if (t.closed) return fail(403, "Bu paylaşım yoruma kapalı.");
        t.says.push({ id: h.get("x-id")!, del: h.get("x-delete-hash")!, d: b64(body as Uint8Array) });
      } else {
        const { v, closed, likes } = t;
        const says = t.says.flatMap(({ id, d }) => (d ? { id, d } : []));
        const tail = Number(h.get("x-tail"));
        return ok(Number(h.get("x-v")) === v ? { v } : { v, closed, likes: likes.size, liked: likes.has(h.get("x-like") ?? ""), count: says.length, says: tail ? says.slice(-tail) : [] });
      }
      touch(id, t);
      return ok();
    }
    case "POST /api/unsay": {
      const { talk, ids, del } = JSON.parse(text()) as { talk: string; ids: string[]; del?: string };
      const t = talks.get(talk);
      const gone = t?.says.filter((y) => y.d && ids.includes(y.id) && (del ? y.del === hashOf(del) : t.page === mb)) ?? [];
      if (!t || !gone.length) return fail(404, "Bu yorum artık yok.");
      for (const x of gone) delete x.d;
      touch(talk, t);
      return ok();
    }
    case "GET /api/locker":
      return lockers.has(mb) ? new Response(lockers.get(mb) as BodyInit) : fail(404, "Bu cüzdana bağlı hesap yok.");
    case "PUT /api/locker":
      lockers.set(mb, body as Uint8Array);
      keep("locker", mb);
      return ok();
    case "DELETE /api/locker":
      lockers.delete(mb);
      keep("locker", mb);
      return ok();
    case "GET /api/config":
      return ok({ sms: true, nets: DEMO_NETS, cryptoFees: false, push: "", operator: "Perde önizlemesi", contact: "" } satisfies Config);
    case "POST /api/net/:id": {
      const { method, params } = JSON.parse(text());
      const result = await demoNode(id, method, params);
      return result === undefined ? fail(400, "Geçersiz istek.") : ok({ result });
    }
  }
  return fail(404, "Böyle bir uç yok.");
}
