// Önizleme için sunucunun bellek içi taklidi. Uygulama kodu aynen çalışır, yalnızca `fetch` buraya gelir.
import { keccak256, parseTransaction, recoverTransactionAddress } from "viem";
import { b64, newId } from "../src/crypto";

interface Box {
  vault?: Uint8Array;
  version: number;
  inbox: { id: number; d: string }[];
}
const boxes = new Map<string, Box>();
const blobs = new Map<string, Uint8Array>();
const phones = new Map<string, { mb: string; backup: string; card: unknown }>();
const tickets = new Map<string, string>();
const balances = new Map<string, bigint>();
const mined = new Map<string, number>();
const nonces = new Map<string, number>();
const START = 1_250_000_000_000_000_000n;
let seq = 0;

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
  const route = `${init.method ?? "GET"} ${path.replace(/^(\/api\/(?:send|blob|rpc))\/.+$/, "$1/:id")}`;

  switch (route) {
    case "PUT /api/mailbox":
      if (!box) boxes.set(mb, { version: 0, inbox: [] });
      return ok();
    case "GET /api/vault":
      return box?.vault ? new Response(box.vault as BodyInit, { headers: { "x-version": String(box.version) } }) : fail(404, "Hesap bulunamadı.");
    case "PUT /api/vault":
      if (!box) return fail(404, "Hesap bulunamadı.");
      if (Number(h.get("x-base")) !== box.version) return fail(409, "Kasa değişti.");
      box.vault = body as Uint8Array;
      return ok({ version: ++box.version });
    case "GET /api/inbox":
      return box ? ok({ version: box.version, items: box.inbox, more: false }) : fail(404, "Hesap bulunamadı.");
    case "POST /api/ack": {
      const ids = JSON.parse(text()) as number[];
      if (box) box.inbox = box.inbox.filter((e) => !ids.includes(e.id));
      return ok();
    }
    case "POST /api/send/:id": {
      const to = boxes.get(id);
      if (!to) return fail(404, "Alıcı bulunamadı.");
      to.inbox.push({ id: ++seq, d: b64(body as Uint8Array) });
      return ok();
    }
    case "POST /api/blob": {
      const blob = newId();
      blobs.set(blob, body as Uint8Array);
      return ok({ id: blob });
    }
    case "GET /api/blob/:id":
      return blobs.has(id) ? new Response(blobs.get(id) as BodyInit) : fail(404, "Görsel artık yok.");
    case "DELETE /api/blob/:id":
      blobs.delete(id);
      return ok();
    case "PUT /api/blob/:id":
      return ok();
    case "DELETE /api/account":
      boxes.delete(mb);
      for (const [p, v] of phones) if (v.mb === mb) phones.delete(p);
      return ok();
    case "POST /api/phone/start":
      return ok();
    case "POST /api/phone/verify": {
      const { phone, code } = JSON.parse(text());
      if (code !== "123456") return fail(400, "Kod yanlış. Önizlemede kod 123456.");
      const ticket = newId();
      tickets.set(ticket, phone);
      return ok({ ticket, backup: phones.get(phone)?.backup ?? null });
    }
    case "PUT /api/phone": {
      const { ticket, backup } = JSON.parse(text());
      for (const [p, v] of phones) if (v.mb === mb) phones.delete(p);
      phones.set(tickets.get(ticket) ?? "", { mb, backup, card: null });
      if (!box) boxes.set(mb, { version: 0, inbox: [] });
      return ok();
    }
    case "PUT /api/phone/backup":
    case "PUT /api/phone/card":
      for (const v of phones.values()) if (v.mb === mb) Object.assign(v, JSON.parse(text()));
      return ok();
    case "POST /api/phone/find": {
      const card = phones.get(JSON.parse(text()).phone)?.card;
      return card ? ok({ card }) : fail(404, "Bu numarayla bulunabilen biri yok.");
    }
    case "GET /api/chains":
      return ok([11155111]);
    case "POST /api/rpc/:id":
      return rpc(JSON.parse(text()));
  }
  return fail(404, "Böyle bir uç yok.");
}

async function rpc({ method, params }: { method: string; params: any[] }): Promise<Response> {
  const hex = (n: bigint | number) => `0x${n.toString(16)}`;
  const who = String(params[0]).toLowerCase();
  switch (method) {
    case "eth_chainId":
      return ok({ result: hex(11155111) });
    case "eth_getBalance":
      return ok({ result: hex(balances.get(who) ?? START) });
    case "eth_getTransactionCount":
      return ok({ result: hex(nonces.get(who) ?? 0) });
    case "eth_getBlockByNumber":
      return ok({ result: { baseFeePerGas: hex(2_000_000_000) } });
    case "eth_maxPriorityFeePerGas":
      return ok({ result: hex(1_000_000_000) });
    case "eth_estimateGas":
      return ok({ result: hex(21000) });
    case "eth_sendRawTransaction": {
      const raw = params[0];
      const from = (await recoverTransactionAddress({ serializedTransaction: raw })).toLowerCase();
      balances.set(from, (balances.get(from) ?? START) - (parseTransaction(raw).value ?? 0n) - 21000n * 3_000_000_000n);
      nonces.set(from, (nonces.get(from) ?? 0) + 1);
      mined.set(keccak256(raw), Date.now() + 6000);
      return ok({ result: keccak256(raw) });
    }
    case "eth_getTransactionReceipt": {
      const at = mined.get(params[0]);
      return ok({ result: at && at < Date.now() ? { status: "0x1" } : null });
    }
  }
  return fail(400, "Geçersiz istek.");
}
