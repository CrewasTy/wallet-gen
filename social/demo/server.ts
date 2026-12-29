// Önizleme için sunucunun bellek içi taklidi. Uygulama kodu aynen çalışır, yalnızca `fetch` buraya gelir.
// Örneklerin dışında açılan hesapların kaydı tarayıcıda da tutulur; sayfa yenilenince giriş yapılabilir.
import type { ServerView } from "../src/client";
import type { Config } from "../src/config";
import { b64, newId, sha256, unb64, utf8 } from "../src/crypto";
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
let seq = Date.now();

const shelves = { box: boxes, blob: blobs, phone: phones, locker: lockers } as Record<string, Map<string, unknown>>;
const hashOf = (phone: string) => b64(sha256(utf8(phone)));
const expiry = (h: Headers) => Date.now() + Number(h.get("x-days")) * 86_400_000;
/** Örnek hesapların kutuları. Örnekler kurulurken boştur ve hiçbir şey saklanmaz. */
let samples: Set<string> | undefined;

/** Kaydın son hâlini tarayıcıya yazar. */
function keep(shelf: "box" | "blob" | "phone" | "locker", id: string, owner = "") {
  if (samples && !samples.has(owner)) void save(`${shelf}.${id}`, shelves[shelf]!.get(id)).catch(() => {});
}

/** Örnekler kurulunca çağrılır: bu tarayıcıda açılmış hesapları getirir, bundan sonrakileri de saklar. Saklanamıyorsa false döner. */
export async function remember(): Promise<boolean> {
  samples = new Set(boxes.keys());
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
  const route = `${init.method ?? "GET"} ${path.replace(/^(\/api\/(?:send|blob|net|key))\/.+$/, "$1/:id")}`;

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
