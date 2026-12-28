import { afterAll, beforeAll, expect, test } from "bun:test";
import { Client } from "../src/client";
import {
  createPhrase, decodeInvite, deriveKeys, encodeInvite, isPhrase, lock, lockWithPassword, openSeal, safetyNumber,
  seal, unlock, unlockWithPassword, utf8, newId,
} from "../src/crypto";
import * as S from "../src/state";
import { startServer } from "../src/server";

let srv: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => {
  srv = await startServer({ web: false, rateLimit: 1e9 });
});
afterAll(() => srv.stop());

const user = async (name: string) => {
  const c = await Client.create(createPhrase(), name, srv.url);
  c.jitter = 0;
  return c;
};
const invite = (c: Client) => encodeInvite(S.myCard(c.state, c.keys));
const befriend = async (a: Client, b: Client) => {
  await b.mutate((s, k) => S.addByInvite(s, k, decodeInvite(invite(a))));
  await b.flush();
  await a.sync();
  await a.mutate((s, k) => S.accept(s, k, b.keys.id));
  await a.flush();
  await b.sync();
};
const settle = async (...cs: Client[]) => {
  for (let i = 0; i < 3; i++) for (const c of cs) await c.sync();
};
const texts = (c: Client) => S.live(c.state.posts).map(([, p]) => p.text).sort();
const dms = (c: Client) => S.live(c.state.dms).map(([, d]) => d.text).sort();

test("kripto: türetme, parola, davet, güvenlik numarası", async () => {
  const p = createPhrase();
  expect(isPhrase(p)).toBe(true);
  expect(deriveKeys(`  ${p.toUpperCase()} `).id).toBe(deriveKeys(p).id);
  const box = await lockWithPassword(p, "parola");
  expect(await unlockWithPassword(box, "parola")).toBe(p);
  expect(unlockWithPassword(box, "yanlış")).rejects.toThrow();
  const k = deriveKeys(p);
  const card = S.myCard(S.newState("a"), k);
  const code = encodeInvite(card);
  expect(decodeInvite(`https://x.test/#ekle=${code}`)).toEqual(card);
  expect(() => decodeInvite((code[0] === "A" ? "B" : "A") + code.slice(1))).toThrow();
  expect(() => decodeInvite(code.slice(0, -3))).toThrow();
  const other = S.myCard(S.newState("b"), deriveKeys(createPhrase()));
  expect(safetyNumber(card, other)).toBe(safetyNumber(other, card));
  expect(safetyNumber(card, other)).toMatch(/^(\d{5} ){7}\d{5}$/);
  const l = lock(utf8("x"), k.vault);
  l[l.length - 1]! ^= 1;
  expect(() => unlock(l, k.vault)).toThrow();
});

test("zarf: yalnızca alıcı açar, boyut içerik uzunluğunu sızdırmaz, başkasına iletilemez", () => {
  const [a, b, c] = [1, 2, 3].map(() => deriveKeys(createPhrase()));
  const card = (k: any) => S.myCard(S.newState(""), k);
  const msg = (text: string) => ({ id: newId(), t: "dm", ts: 1, b: { text } });
  const env = seal(a!, card(b), msg("merhaba"));
  expect(openSeal(b!, env)?.b.text).toBe("merhaba");
  expect(openSeal(c!, env)).toBeNull();
  expect(seal(a!, card(b), msg("a".repeat(300))).length).toBe(env.length);
  // b kutusuna c için imzalanmış mesaj: imza geçerli olsa da reddedilir
  expect(openSeal(b!, seal(a!, { sign: c!.id, box: card(b).box }, msg("x")))).toBeNull();
});

test("arkadaşlık, paylaşım, beğeni, yanıt ve mesaj akışı", async () => {
  const [a, b, c] = [await user("Ada"), await user("Bora"), await user("Cem")];
  await befriend(a, b);
  await befriend(a, c);
  expect(S.friends(b.state)[0]![1].name).toBe("Ada");

  await a.mutate((s) => S.saveCircle(s, "yakin", "Yakınlar", [b.keys.id]));
  const id = await a.mutate((s, k) => S.addPost(s, k, { text: "sadece yakınlara", circle: "yakin", days: 7 }));
  await a.mutate((s, k) => S.addPost(s, k, { text: "herkese", days: 1 }));
  await settle(a, b, c);
  expect(texts(b)).toEqual(["herkese", "sadece yakınlara"]);
  expect(texts(c)).toEqual(["herkese"]);

  await b.mutate((s, k) => S.toggleReact(s, k, id));
  await b.mutate((s) => S.addReply(s, id, a.keys.id, "güzel"));
  await b.mutate((s) => S.sendDm(s, a.keys.id, "selam"));
  await settle(a, b, c);
  expect(S.live(a.state.reacts)).toHaveLength(1);
  expect(S.live(a.state.replies)[0]![1].text).toBe("güzel");
  expect(dms(a)).toEqual(["selam"]);
  expect(S.unread(a.state, b.keys.id)).toBe(1);
  expect(S.live(c.state.replies)).toHaveLength(0);

  await a.mutate((s, k) => S.deletePost(s, k, id));
  await settle(a, b);
  expect(texts(b)).toEqual(["herkese"]);
  expect(S.live(b.state.replies)).toHaveLength(0);
});

test("sunucu veritabanında ne içerik ne sosyal kimlik ne isim bulunur", async () => {
  const [a, b] = [await user("GizliAda"), await user("GizliBora")];
  await befriend(a, b);
  await a.mutate((s) => S.sendDm(s, b.keys.id, "COKGIZLI"));
  await a.flush();
  const dump = ["mailbox", "token", "vault", "envelope", "blob"]
    .flatMap((t) => srv.db.query(`SELECT * FROM ${t}`).all() as any[])
    .map((r) => Object.values(r).map((v) => (v instanceof Uint8Array ? Buffer.from(v).toString("latin1") : String(v))).join("|"))
    .join("\n");
  expect(dump).toContain(S.myCard(a.state, a.keys).mb); // döküm gerçekten dolu
  for (const secret of ["GizliAda", "GizliBora", "COKGIZLI", a.keys.id, b.keys.id, a.state.token.v]) expect(dump).not.toContain(secret);
});

test("çıkarılan kişi bir daha ulaşamaz, kalan arkadaşlar etkilenmez", async () => {
  const [a, b, c] = [await user("A"), await user("B"), await user("C")];
  await befriend(a, b);
  await befriend(a, c);
  await a.mutate((s, k) => S.addPost(s, k, { text: "eski", days: 7 }));
  await settle(a, b, c);
  const old = structuredClone(b.state);
  await a.mutate((s) => S.removeContact(s, b.keys.id));
  await settle(a, b, c);
  expect(S.friends(b.state)).toHaveLength(0);
  expect(texts(b)).toEqual([]);
  // Hileli istemci: eski durumu geri yükleyip yine de yazar
  await b.mutate((s) => {
    Object.assign(s, old, { reads: {} });
    S.sendDm(s, a.keys.id, "rahatsız");
    s.contacts = {};
    S.addByInvite(s, b.keys, old.contacts[a.keys.id]!);
  });
  await c.mutate((s) => S.sendDm(s, a.keys.id, "ben buradayım"));
  await settle(b, c, a);
  expect(dms(a)).toEqual(["ben buradayım"]);
  expect(S.get(a.state.contacts, b.keys.id)).toBeUndefined();
});

test("iki arkadaş aynı anda anahtar yenilerse bağlantı kopmaz", async () => {
  const [a, b] = [await user("A"), await user("B")];
  await befriend(a, b);
  await Promise.all([a.mutate(S.rotateToken), b.mutate(S.rotateToken)]);
  await settle(a, b);
  await a.mutate((s) => S.sendDm(s, b.keys.id, "1"));
  await b.mutate((s) => S.sendDm(s, a.keys.id, "2"));
  await settle(a, b);
  expect(dms(a)).toEqual(["1", "2"]);
  expect(dms(b)).toEqual(["1", "2"]);
  expect(a.state.contacts[b.keys.id]!.token).toBe(b.state.token.v);
});

test("aynı hesap iki cihazda: eşzamanlı değişiklikler birleşir", async () => {
  const [a, b] = [await user("A"), await user("B")];
  await befriend(a, b);
  const a2 = await Client.open(a.phrase, srv.url);
  a2.jitter = 0;
  await Promise.all([
    a.mutate((s, k) => S.addPost(s, k, { text: "telefon", days: 1 })),
    a2.mutate((s, k) => S.addPost(s, k, { text: "bilgisayar", days: 1 })),
  ]);
  await b.mutate((s) => S.sendDm(s, a.keys.id, "ikinize"));
  await settle(b, a, a2, b);
  for (const c of [a, a2, b]) expect(texts(c)).toEqual(["bilgisayar", "telefon"]);
  expect(dms(a2)).toEqual(["ikinize"]);
  expect(dms(a)).toEqual(["ikinize"]);
});

test("davet yenilenince eski davet, reddedilince eski istek işlemez; geri çekilen istek kapanır", async () => {
  const [a, b, c] = [await user("A"), await user("B"), await user("C")];
  const old = decodeInvite(invite(a));
  await a.mutate(S.rotateToken);
  await b.mutate((s, k) => S.addByInvite(s, k, old));
  await settle(b, a);
  expect(S.live(a.state.contacts)).toHaveLength(0);

  await c.mutate((s, k) => S.addByInvite(s, k, decodeInvite(invite(a))));
  await settle(c, a);
  expect(S.get(a.state.contacts, c.keys.id)?.status).toBe("incoming");
  await c.mutate((s) => S.removeContact(s, a.keys.id));
  await settle(c, a);
  expect(S.live(a.state.contacts)).toHaveLength(0);
});

test("süresi dolan içerik silinir, 30 günden uzun süre kabul edilmez", async () => {
  const [a, b] = [await user("A"), await user("B")];
  await befriend(a, b);
  const now = Date.now();
  const m = (t: string, body: any) => ({ id: newId(), t, ts: now, from: b.keys.id, to: a.keys.id, b: body });
  S.apply(a.state, a.keys, m("post", { text: "sonsuz", exp: now + 1000 * S.DAY }));
  S.apply(a.state, a.keys, m("dm", { text: "x", days: 1 }));
  expect(S.live(a.state.posts)[0]![1].exp).toBeLessThanOrEqual(Date.now() + 30 * S.DAY);
  S.prune(a.state, now + 2 * S.DAY);
  expect(dms(a)).toEqual([]);
  S.prune(a.state, now + 31 * S.DAY);
  expect(texts(a)).toEqual([]);
});

test("yetki: başkasının paylaşımı silinemez, arkadaş olmayan yazamaz", async () => {
  const [a, b, c] = [await user("A"), await user("B"), await user("C")];
  await befriend(a, b);
  await befriend(a, c);
  await b.mutate((s, k) => S.addPost(s, k, { text: "b'nin", days: 1 }));
  await settle(b, a);
  const id = S.live(a.state.posts)[0]![0];
  const now = Date.now();
  S.apply(a.state, a.keys, { id: newId(), t: "delete", ts: now, from: c.keys.id, to: a.keys.id, b: { id } });
  expect(texts(a)).toEqual(["b'nin"]);
  const x = deriveKeys(createPhrase());
  S.apply(a.state, a.keys, { id: newId(), t: "dm", ts: now, from: x.id, to: a.keys.id, b: { text: "spam", days: 1 } });
  S.apply(a.state, a.keys, { id: newId(), t: "dm", ts: now, from: "__proto__", to: a.keys.id, b: { text: "spam", days: 1 } });
  expect(dms(a)).toEqual([]);
});

test("sunucu: imzasız, tekrar oynatılan ve anahtarsız istekler reddedilir", async () => {
  const a = await user("A");
  const mb = S.myCard(a.state, a.keys).mb;
  expect((await fetch(`${srv.url}/api/vault`)).status).toBe(401);
  const send = (token: string, size = 2000) =>
    fetch(`${srv.url}/api/send/${mb}`, { method: "POST", headers: { "x-token": token }, body: new Uint8Array(size) });
  expect((await send("yanlis")).status).toBe(403);
  expect((await send(a.state.token.v)).status).toBe(200);
  expect((await send(a.state.token.v, 200_000)).status).toBe(413);
  await a.sync(); // çöp zarf istemciyi bozmaz
  const real = globalThis.fetch;
  let captured: [any, any] | undefined;
  globalThis.fetch = ((u: any, i: any) => ((captured = [u, i]), real(u, i))) as typeof fetch;
  await a.sync();
  globalThis.fetch = real;
  expect((await real(...captured!)).status).toBe(401);
});

test("görsel şifreli gider gelir; hesap silme her şeyi kaldırır", async () => {
  const [a, b] = [await user("A"), await user("B")];
  await befriend(a, b);
  const bytes = new Uint8Array(5000).fill(7);
  const img = await a.uploadImage(bytes, 10, 10, 7);
  await a.mutate((s, k) => S.addPost(s, k, { text: "", days: 7, img }));
  await settle(a, b);
  const got = S.live(b.state.posts)[0]![1].img!;
  expect(got.del).toBeUndefined();
  expect(await b.fetchImage(got)).toEqual(bytes);
  await a.deleteAccount();
  await b.sync();
  expect(b.fetchImage(got)).rejects.toThrow();
  expect(S.friends(b.state)).toHaveLength(0);
  expect(Client.open(a.phrase, srv.url)).rejects.toThrow("bulunamadı");
});
