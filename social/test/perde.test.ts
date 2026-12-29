import { afterAll, expect, test } from "bun:test";
import { Client } from "../src/client";
import {
  createPhrase, decodeInvite, deriveKeys, encodeInvite, isPhrase, isSigned, lock, lockWithPassword, newId, openSeal, safetyNumber, seal, signText, unlock, unlockWithPassword, utf8,
} from "../src/crypto";
import * as G from "../src/groups";
import { startServer } from "../src/server";
import * as F from "../src/follow";
import { myPage } from "../src/page";
import * as P from "../src/posts";
import * as S from "../src/state";
import { newsList } from "../src/talk";
import { PASS, breakUp, dms, settle, texts, world } from "./world";

const { srv, sms, nextPhone, confirm, backupOf, user, invite, befriend, dump } = await world();
afterAll(() => srv.stop());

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

test("kimlik ve imza değişmez: aynı kelimeler her sürümde aynı hesabı açar", () => {
  const k = deriveKeys("abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about");
  expect(k.id).toBe("wj2BqxpGTV1nxy6QEotmqEbw4qsr8ZmIiAQ2O5P2u0w");
  const sig = "NX7ZM7AcbL_hkAOPDfKhMqLgjQgKkkx4iVincFtHVqa0HwS2rE59CLWJyLimo6wHMBqg3qCZVChnASx5OwvhDw";
  expect(signText(k, "post", "Merhaba")).toBe(sig);
  expect(isSigned(k.id, "post", "Merhaba", sig)).toBe(true);
  for (const [text, s, by] of [["merhaba", sig, k.id], ["Merhaba", sig.slice(4), k.id], ["Merhaba", sig, "AAAA"], ["Merhaba", undefined, k.id]] as const) expect(isSigned(by, "post", text, s)).toBe(false);
  expect(isSigned(k.id, "say", "Merhaba", sig)).toBe(false);
});

test("zarf: yalnızca alıcı açar, boyut içerik uzunluğunu sızdırmaz, başkasına iletilemez", () => {
  const [a, b, c] = [1, 2, 3].map(() => deriveKeys(createPhrase()));
  const card = (k: any) => S.myCard(S.newState(""), k);
  const msg = (text: string) => ({ id: newId(), t: "dm", ts: 1, b: { text } });
  const put = (to: any, text: string) => seal(a!, card(to), to.box.publicKey, msg(text));
  const env = put(b, "merhaba");
  expect(openSeal(b!, env)?.b.text).toBe("merhaba");
  expect(openSeal(c!, env)).toBeNull();
  expect(put(b, "a".repeat(300)).length).toBe(env.length);
  // Özeti karttakiyle tutmayan anahtara mesaj kilitlenmez
  expect(() => seal(a!, card(b), c!.box.publicKey, msg("x"))).toThrow("doğrulanamadı");
  // b kutusuna c için imzalanmış mesaj: imza geçerli olsa da reddedilir
  expect(openSeal(b!, seal(a!, { sign: c!.id, box: card(b).box }, b!.box.publicKey, msg("x")))).toBeNull();
});

test("arkadaşlık, paylaşım, beğeni, yanıt ve mesaj akışı", async () => {
  const [a, b, c] = [await user("Ada"), await user("Bora"), await user("Cem")];
  await befriend(a, b);
  await befriend(a, c);
  expect(F.friends(b.state)[0]![1].name).toBe("Ada");

  await a.mutate((s) => S.saveCircle(s, "yakin", "Yakınlar", [b.keys.id]));
  const id = await a.mutate((s, k) => P.addPost(s, k, { text: "sadece yakınlara", circle: "yakin", days: 7 }));
  await a.mutate((s, k) => P.addPost(s, k, { text: "herkese", days: 1 }));
  await settle(a, b, c);
  expect(texts(b)).toEqual(["herkese", "sadece yakınlara"]);
  expect(texts(c)).toEqual(["herkese"]);

  const [post, page] = [S.get(b.state.posts, id)!, b.state.contacts[a.keys.id]!.page!];
  await b.like(id, post, page);
  await b.say(id, post, page, "güzel");
  await b.mutate((s) => S.sendDm(s, a.keys.id, "selam"));
  await settle(a, b, c);
  expect(await a.talk(id, S.get(a.state.posts, id)!, myPage(a.state, a.keys), 10)).toMatchObject({ likes: 1, liked: false, count: 1, says: [{ name: "Bora", text: "güzel" }] });
  expect(newsList(a.state).map(([, n]) => [n.t, n.name]).sort()).toEqual([["like", "Bora"], ["say", "Bora"], ["yes", "Bora"], ["yes", "Cem"]]);
  expect(dms(a)).toEqual(["selam"]);
  expect(S.unread(a.state, b.keys.id)).toBe(1);

  await a.mutate((s, k) => P.deletePost(s, k, id));
  await settle(a, b);
  expect(texts(b)).toEqual(["herkese"]);
  await expect(b.talk(id, post, page, 10)).rejects.toThrow("artık yok");
});

test("sunucu veritabanında ne içerik ne sosyal kimlik ne isim bulunur", async () => {
  const [a, b] = [await user("GizliAda"), await user("GizliBora")];
  await befriend(a, b);
  await a.mutate((s) => S.sendDm(s, b.keys.id, "COKGIZLI"));
  await a.flush();
  const all = dump();
  expect(all).toContain(S.myCard(a.state, a.keys).mb); // döküm gerçekten dolu
  for (const secret of ["GizliAda", "GizliBora", "COKGIZLI", a.keys.id, b.keys.id, a.state.token.v, a.state.me.phone, a.state.me.phone.slice(1)]) expect(all).not.toContain(secret);
});

test("çıkarılan kişi bir daha ulaşamaz, kalan arkadaşlar etkilenmez", async () => {
  const [a, b, c] = [await user("A"), await user("B"), await user("C")];
  await befriend(a, b);
  await befriend(a, c);
  await a.mutate((s, k) => P.addPost(s, k, { text: "eski", days: 7 }));
  await settle(a, b, c);
  const old = structuredClone(b.state);
  await a.mutate((s) => breakUp(s, b.keys.id));
  await settle(a, b, c);
  expect(F.friends(b.state)).toHaveLength(0);
  expect(texts(b)).toEqual([]);
  // Hileli istemci: eski durumu geri yükleyip yine de yazar
  await b.mutate((s) => {
    Object.assign(s, old, { reads: {} });
    S.sendDm(s, a.keys.id, "rahatsız");
    s.contacts = {};
    F.follow(s, b.keys, old.contacts[a.keys.id]!);
  });
  await c.mutate((s) => S.sendDm(s, a.keys.id, "ben buradayım"));
  await settle(b, c, a);
  expect(dms(a)).toEqual(["ben buradayım"]);
  expect(S.get(a.state.contacts, b.keys.id)).toBeUndefined();
});

test("iki arkadaş aynı anda anahtar yenilerse bağlantı kopmaz", async () => {
  const [a, b, c] = [await user("A"), await user("B"), await user("C")];
  for (const [x, y] of [[a, b], [c, a], [c, b]] as const) await befriend(x, y);
  const old = [a, b].map((x) => x.state.token.v);
  await Promise.all([a, b].map((x) => x.mutate((s) => (F.renewLinks(s), breakUp(s, c.keys.id)))));
  expect([a, b].map((x) => x.state.token.v)).not.toEqual(old);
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
    a.mutate((s, k) => P.addPost(s, k, { text: "telefon", days: 1 })),
    a2.mutate((s, k) => P.addPost(s, k, { text: "bilgisayar", days: 1 })),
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
  await a.mutate(F.renewLinks);
  await b.mutate((s, k) => F.follow(s, k, old));
  await settle(b, a);
  expect(S.live(a.state.contacts)).toHaveLength(0);

  await c.mutate((s, k) => F.follow(s, k, decodeInvite(invite(a))));
  await settle(c, a);
  expect(S.get(a.state.contacts, c.keys.id)?.fan).toBe("asked");
  await c.mutate((s) => breakUp(s, a.keys.id));
  await settle(c, a);
  expect(S.live(a.state.contacts)).toHaveLength(0);
});

test("süre: dolan silinir, silinene kadar olan durur, sonradan değişebilir", async () => {
  const [a, b] = [await user("A"), await user("B")];
  await befriend(a, b);
  const now = Date.now();
  const m = (t: string, body: any) => ({ id: newId(), t, ts: now, from: b.keys.id, to: a.keys.id, b: body });
  S.apply(a.state, a.keys, m("post", { text: "bozuk", exp: "yarın" }));
  S.apply(a.state, a.keys, { ...m("post", { text: "eski zarf", exp: 0 }), ts: now - 61 * S.DAY });
  S.apply(a.state, a.keys, m("dm", { text: "x", days: 1 }));
  const kept = await b.mutate((s, k) => P.addPost(s, k, { text: "kalıcı", days: S.FOREVER }));
  await b.mutate((s, k) => P.addPost(s, k, { text: "saatlik", days: 1 / 24 }));
  await settle(b, a);
  expect(texts(a)).toEqual(["kalıcı", "saatlik"]);
  S.prune(a.state, now + 2 * 3_600_000);
  expect(texts(a)).toEqual(["kalıcı"]);
  S.prune(a.state, now + 2 * S.DAY);
  expect(dms(a)).toEqual([]);
  const later = structuredClone(a.state);
  S.prune(later, now + 5000 * S.DAY);
  expect(S.live(later.posts)).toHaveLength(1);
  // Sonradan süre verilir; yalnızca sahibi değiştirebilir
  await a.mutate((s, k) => P.setPostDays(s, k, kept, 1));
  expect(a.state.posts[kept]!.exp).toBe(0);
  await b.mutate((s, k) => P.setPostDays(s, k, kept, 1));
  await settle(b, a);
  expect(a.state.posts[kept]!.exp).toBe(b.state.posts[kept]!.exp);
  expect(a.state.posts[kept]!.exp).toBeGreaterThan(now);
  // Alan yalnızca kendinden siler, paylaşan herkesten
  const copy = structuredClone(a.state.posts[kept]!);
  await a.mutate((s, k) => P.deletePost(s, k, kept));
  await settle(a, b);
  expect([texts(a), texts(b)]).toEqual([[], ["kalıcı", "saatlik"]]);
  a.state.posts[kept] = copy;
  await b.mutate((s, k) => P.deletePost(s, k, kept));
  await settle(b, a);
  expect([texts(a), texts(b)]).toEqual([[], ["saatlik"]]);
});

test("yetki: başkasının paylaşımı silinemez, arkadaş olmayan yazamaz", async () => {
  const [a, b, c] = [await user("A"), await user("B"), await user("C")];
  await befriend(a, b);
  await befriend(a, c);
  await b.mutate((s, k) => P.addPost(s, k, { text: "b'nin", days: 1 }));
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

test("sunucu ayarları ve uygulama dosyaları", async () => {
  const closed = await startServer({ operator: "Deneme", contact: "deneme@example.com" });
  try {
    expect(await (await fetch(`${closed.url}/api/config`)).json()).toEqual({ sms: false, nets: [], cryptoFees: false, push: expect.stringMatching(/^[\w-]{87}$/), operator: "Deneme", contact: "deneme@example.com" });
    const page = await fetch(closed.url);
    const html = await page.text();
    expect(page.headers.get("cache-control")).toBe("no-cache");
    expect(page.headers.get("content-security-policy")).toContain("default-src 'none'");
    // Özetli dosyalar kalıcı, adı değişmeyenler günlük önbelleğe girer.
    const cache = async (path: string) => {
      const res = await fetch(closed.url + path);
      expect(res.status).toBe(200);
      return res.headers.get("cache-control");
    };
    for (const [, path] of html.matchAll(/(?:src|href)="(\/[^"]+-[a-z0-9]{8}\.\w+)"/g)) expect(await cache(path!)).toContain("immutable");
    const manifest = (await (await fetch(`${closed.url}/manifest.webmanifest`)).json()) as { icons: { src: string }[] };
    expect(html).toContain('rel="manifest" href="/manifest.webmanifest"');
    for (const path of ["/manifest.webmanifest", "/icon-180.png", "/sw.js", "/badge.png", ...manifest.icons.map((i) => i.src)]) expect(await cache(path)).toBe("public, max-age=86400");
    expect((await fetch(`${closed.url}/server.ts`)).status).toBe(404);
  } finally {
    closed.stop();
  }
});

test("görsel şifreli gider gelir; hesap silme her şeyi kaldırır", async () => {
  const [a, b] = [await user("A"), await user("B")];
  await befriend(a, b);
  const bytes = new Uint8Array(5000).fill(7);
  const img = await a.uploadImage(bytes, 10, 10, 7);
  await a.mutate((s, k) => P.addPost(s, k, { text: "", days: 7, img }));
  await settle(a, b);
  const got = S.live(b.state.posts)[0]![1].img!;
  expect(got.del).toBeUndefined();
  expect(await b.fetchImage(got)).toEqual(bytes);
  await a.deleteAccount();
  await b.sync();
  expect(b.fetchImage(got)).rejects.toThrow();
  expect(F.friends(b.state)).toHaveLength(0);
  expect(Client.open(a.phrase, srv.url)).rejects.toThrow("bulunamadı");
});

test("telefon: kod zorunlu, tek kullanımlık; yeni cihazda numara ve parola ile giriş", async () => {
  const phone = nextPhone();
  const phrase = createPhrase();
  const fake = { phone, ticket: "yok", backup: null };
  const backup = await lockWithPassword(phrase, PASS);
  expect(Client.create(phrase, "X", fake, backup, {}, srv.url)).rejects.toThrow("onay");
  expect(Client.confirmCode(phone, "123456", srv.url)).rejects.toThrow("süresi");
  const t = await confirm(phone);
  expect(t.backup).toBeNull();
  expect(Client.requestCode("123", srv.url)).rejects.toThrow("geçersiz");
  const a = await Client.create(phrase, "Ada", t, backup, {}, srv.url);
  expect(Client.create(createPhrase(), "Y", t, backup, {}, srv.url)).rejects.toThrow("onay");
  const again = await confirm(phone);
  const a2 = await Client.open(await unlockWithPassword(again.backup!, PASS), srv.url);
  expect(a2.state.me).toMatchObject({ name: "Ada", phone });
  await a.changePassword("yepyeni parola");
  const third = await confirm(phone);
  expect(await unlockWithPassword(third.backup!, "yepyeni parola")).toBe(phrase);
  // Numara yeni hesaba geçerse eski hesap yaşar ama artık numarayla açılmaz
  const c = await user("Yeni", {}, phone);
  await a.sync();
  expect(a.changePassword("baska parola")).rejects.toThrow("bağlı değil");
  expect(c.state.contacts).toEqual({});
});

test("telefon: hatalı kod denemesi ve art arda istek sınırlanır, SMS yoksa kayıt kapalıdır", async () => {
  const phone = nextPhone();
  await Client.requestCode(phone, srv.url);
  expect(Client.requestCode(phone, srv.url)).rejects.toThrow("bir dakika");
  const good = sms.get(phone)!;
  const bad = good === "000000" ? "000001" : "000000";
  for (let i = 0; i < 5; i++) await expect(Client.confirmCode(phone, bad, srv.url)).rejects.toThrow("yanlış");
  await expect(Client.confirmCode(phone, good, srv.url)).rejects.toThrow("süresi");
  const off = await startServer({ web: false });
  await expect(Client.requestCode(phone, off.url)).rejects.toThrow("ayarlı değil");
  off.stop();
});

test("gizlilik: numarayla bulunma ve numarayı gösterme", async () => {
  const [a, b] = [await user("A"), await user("B")];
  await expect(b.findByPhone(a.state.me.phone)).rejects.toThrow("bulunabilen");
  await a.setPrivacy({ findable: true });
  await a.mutate(F.renewLinks); // rehberdeki kart yenilenen anahtarı izler
  const card = await b.findByPhone(a.state.me.phone);
  await b.mutate((s, k) => F.follow(s, k, card, { welcome: true }));
  await settle(b, a);
  await a.mutate((s, k) => (F.approve(s, b.keys.id), F.follow(s, k, S.cardOf(s, b.keys.id)!)));
  await settle(a, b);
  expect(b.state.contacts[a.keys.id]!.phone).toBeUndefined();
  await a.setPrivacy({ showPhone: true });
  await settle(a, b);
  expect(b.state.contacts[a.keys.id]!.phone).toBe(a.state.me.phone);
  await a.setPrivacy({ showPhone: false, findable: false });
  await settle(a, b);
  expect(b.state.contacts[a.keys.id]!.phone).toBeUndefined();
  await expect(b.findByPhone(a.state.me.phone)).rejects.toThrow("bulunabilen");
});

test("gizlilik: son görülme, okundu bilgisi ve istek kapatma", async () => {
  const [a, b, c] = [await user("A"), await user("B"), await user("C")];
  await befriend(a, b);
  await a.active();
  await a.mutate((s) => S.sendDm(s, b.keys.id, "merhaba"));
  await settle(a, b);
  await b.mutate((s) => S.markRead(s, a.keys.id));
  await settle(b, a);
  expect(S.live(b.state.seen)).toHaveLength(0);
  expect(a.state.readBy).toEqual({});

  await a.setPrivacy({ lastSeen: true });
  await b.setPrivacy({ readReceipts: true });
  await a.active();
  await b.mutate((s) => S.markRead(s, a.keys.id));
  await settle(a, b);
  expect(S.live(b.state.seen)).toHaveLength(1);
  expect(a.state.readBy[b.keys.id]!.ts).toBe(S.live(a.state.dms)[0]![1].ts);
  await a.setPrivacy({ lastSeen: false, requests: false });
  await settle(a, b);
  expect(S.live(b.state.seen)).toHaveLength(0);

  await c.mutate((s, k) => F.follow(s, k, decodeInvite(invite(a))));
  await settle(c, a);
  expect(S.get(a.state.contacts, c.keys.id)).toBeUndefined();
});

test("kasa dolunca en çok yer kaplayanın en eskileri gider; kendi içeriğin ve başkaları kalır", () => {
  const s = S.newState("A");
  const card = { sign: "", box: "b", mb: "m", token: "t" };
  for (const id of ["gevezeler", "sessiz"]) s.contacts[id] = { ...card, sign: id, u: 1, name: id, follow: "on", fan: "on", followTs: 0, fanTs: 0, infoTs: 0 };
  const post = (from: string, ts: number, mine?: true) => ({ u: ts, from, ts, text: "x".repeat(2000), exp: 0, mine });
  for (let i = 0; i < 50; i++) s.posts[`o${i}`] = post("gevezeler", i + 10);
  s.posts.mine = post("ben", 0, true);
  s.posts.quiet = post("sessiz", 1);
  expect(S.serialize(s, 60_000).length).toBeLessThanOrEqual(60_000);
  for (const id of ["mine", "quiet", "o49"]) expect(S.get(s.posts, id)).toBeDefined();
  expect(S.get(s.posts, "o0")).toBeUndefined();
  // Yalnızca kendi içeriğimiz kaldıysa silinmez, söylenir
  expect(() => S.serialize(s, 1500)).toThrow("doldu");
  expect(S.get(s.posts, "mine")).toBeDefined();
});

test("numarasız hesap: 12 ya da 15 kelime, sonradan numara eklenebilir", async () => {
  for (const n of [12, 15] as const) {
    const phrase = createPhrase(n);
    expect(phrase.split(" ")).toHaveLength(n);
    const c = await Client.create(phrase, "Numarasız", null, "", {}, srv.url);
    expect((await Client.open(phrase, srv.url)).state.me).toMatchObject({ name: "Numarasız", phone: "" });
    await c.changePassword("baska parola 1");
    await expect(c.findByPhone("+905320000001")).rejects.toThrow("kendi numaranı");
    const phone = nextPhone();
    await c.changePhone(await confirm(phone), await backupOf(phrase));
    expect((await confirm(phone)).backup).not.toBeNull();
  }
});


test("cüzdanla giriş: bağlama, giriş, ayırma; son giriş yolu kaldırılamaz", async () => {
  const words = createPhrase(12);
  expect(await Client.phraseByWallet(words, srv.url)).toBeNull();
  const a = await Client.create(createPhrase(), "Cüzdanlı", null, "", {}, srv.url);
  await a.linkWallet(words);
  expect(await Client.phraseByWallet(words, srv.url)).toBe(a.phrase);
  const b = await user("Başka");
  await expect(b.linkWallet(words)).rejects.toThrow("başka bir hesaba");
  await expect(a.unlinkWallet()).rejects.toThrow("telefon");
  await a.changePhone(await confirm(nextPhone()), await backupOf(a.phrase));
  await a.unlinkWallet();
  expect(await Client.phraseByWallet(words, srv.url)).toBeNull();
  await expect(a.unlinkPhone()).rejects.toThrow("cüzdanını");
  await a.linkWallet(words);
  await a.unlinkPhone();
  expect(a.state.me.phone).toBe("");
  await a.deleteAccount();
  expect(await Client.phraseByWallet(words, srv.url)).toBeNull();
  expect(dump()).not.toContain(words);
});

const make = (c: Client, rule: G.Rule, name = "Kulüp") => c.mutate((s, k) => G.createGroup(s, k, { name, about: "", rule }));
const linkOf = (c: Client, id: string) => G.decodeGroupLink(`https://x/#grup=${G.groupLink(c.state, c.keys, id)}`);
const ask = async (c: Client, t: ReturnType<typeof linkOf>) => c.mutate((s, k) => G.askToJoin(s, k, t));

test("ücretsiz grup: arkadaş olmayanlar katılır, paylaşır, yanıtlar; çıkarılan göremez", async () => {
  const [a, b, c, d] = [await user("Ada"), await user("Bora"), await user("Cem"), await user("Dış")];
  const id = await make(a, { kind: "free" });
  await ask(b, linkOf(a, id));
  await ask(c, linkOf(a, id));
  await settle(b, c, a);
  expect(b.state.groups[id]!.status).toBe("member");
  expect(b.state.groups[id]!.members.map((m) => m.name).sort()).toEqual(["Ada", "Bora", "Cem"]);

  const post = await b.mutate((s, k) => P.addPost(s, k, { text: "gruba", group: id, days: 7 }));
  await settle(a, b, c, d);
  expect(texts(c)).toEqual(["gruba"]); // b ile c arkadaş değil
  await c.mutate((s, k) => P.addReply(s, k, post, "selam"));
  await c.mutate((s, k) => P.toggleReact(s, k, post));
  await settle(a, b, c);
  for (const x of [a, b]) {
    expect(S.live(x.state.replies).map(([, r]) => r.text)).toEqual(["selam"]);
    expect(S.live(x.state.reacts)).toHaveLength(1);
  }
  // Teslim anahtarı yenilense de grup çalışır
  await c.mutate((s) => F.renewLinks(s));
  await settle(a, b, c);
  expect(S.cardOf(b.state, c.keys.id)!.token).toBe(c.state.token.v);
  // Ad değişikliği hemen değil, topluca duyurulur
  await c.mutate((s) => S.rename(s, "Cemal"));
  await settle(a, b);
  expect(G.nameIn(a.state, id, c.keys.id)).toBe("Cemal");
  expect(G.nameIn(b.state, id, c.keys.id)).toBe("Cem");
  await c.mutate((s) => S.rename(s, "Cemil"));
  await settle(a);
  await a.mutate((s) => S.prune(s, Date.now() + 61_000));
  await settle(a, b, c);
  expect(G.nameIn(b.state, id, c.keys.id)).toBe("Cemil");

  const before = structuredClone(b.state.groups);
  await a.mutate((s, k) => G.removeMember(s, k, id, b.keys.id));
  await settle(a, b, c);
  expect(b.state.groups[id]!.status).toBe("closed");
  expect(texts(b)).toEqual([]);
  expect(texts(c)).toEqual([]);
  // Hileli istemci eski üyelikle yazarsa kimse görmez
  b.state.groups = before;
  await b.mutate((s, k) => P.addPost(s, k, { text: "sızdım", group: id, days: 7 }));
  await a.mutate((s, k) => P.addPost(s, k, { text: "yalnızca üyeler", group: id, days: 7 }));
  await settle(a, b, c);
  expect(texts(c)).toEqual(["yalnızca üyeler"]);
  expect(texts(b)).not.toContain("yalnızca üyeler");
  await a.mutate((s, k) => G.leaveGroup(s, k, id));
  await settle(a, c);
  expect(c.state.groups[id]!.reason).toBe("gone");
});

test("davetli grup: davet edilen hemen girer, bağlantıyla gelen onay bekler", async () => {
  const [a, b, c, d] = [await user("Ada"), await user("Bora"), await user("Cem"), await user("Dış")];
  await befriend(a, b);
  const id = await make(a, { kind: "invite" });
  await a.mutate((s, k) => G.inviteToGroup(s, id, b.keys.id));
  await ask(c, linkOf(a, id));
  await ask(d, linkOf(a, id));
  await settle(c, d, a, b);
  expect(b.state.groups[id]!.status).toBe("invited");
  expect(c.state.groups[id]!.status).toBe("asked");
  await b.mutate((s, k) => G.answerInvite(s, k, id));
  await a.mutate((s, k) => (G.approveJoin(s, k, id, c.keys.id), G.rejectJoin(s, id, d.keys.id)));
  await settle(b, a, b, c, d);
  expect([b, c, d].map((x) => x.state.groups[id]!.status)).toEqual(["member", "member", "closed"]);
  // Üye olmayan, sahte üyelik listesi yayınlayamaz
  const now = Date.now();
  S.apply(b.state, b.keys, { id: newId(), t: "ginfo", ts: now, from: c.keys.id, to: b.keys.id, b: { g: id, rev: 99, name: "çalıntı", rule: { kind: "free" }, members: [] } });
  expect(b.state.groups[id]!.name).toBe("Kulüp");
});

test("ücretli grup: ödemeden girilmez, aynı ödeme iki kez kullanılamaz", async () => {
  const [a, b, c] = [await user("Ada"), await user("Bora"), await user("Cem")];
  const price = { asset: "trx-nile/USDT", amount: "5000000", address: "T..." };
  const id = await make(a, { kind: "paid", price });
  await ask(b, linkOf(a, id));
  await ask(c, linkOf(a, id));
  await settle(b, c, a);
  expect(b.state.groups[id]!).toMatchObject({ status: "offer", rule: { kind: "paid", price } });
  expect(a.state.groups[id]!.members).toHaveLength(1);
  const hash = "ab".repeat(32);
  const sig = "x".repeat(87);
  await b.mutate((s) => G.markPaid(s, id, hash, sig));
  await settle(b, a);
  await a.checkPayments(async () => null); // zincirde henüz yok
  expect(a.state.groups[id]!.members).toHaveLength(1);
  const seen: unknown[] = [];
  await a.checkPayments(async (...args) => (seen.push(args), true));
  expect(seen).toEqual([[price, hash, G.payText(id, b.keys.id, hash), sig]]);
  await settle(a, b);
  expect(b.state.groups[id]!.status).toBe("member");
  expect(G.earnings(a.state, id)).toEqual([["trx-nile/USDT", 5000000n]]);
  await c.mutate((s) => G.markPaid(s, id, hash, sig));
  await settle(c, a);
  await a.checkPayments(async () => true);
  await settle(a, c);
  expect(c.state.groups[id]!).toMatchObject({ status: "closed", reason: "pay" });
});
