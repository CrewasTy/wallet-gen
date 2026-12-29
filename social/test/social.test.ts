// Takip, profil sayfası, beğeni, yorum, yeniden paylaşım ve haberleri.
import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, fetchPage, fetchTalk } from "../src/client";
import { b64, createPhrase, decodeInvite, decodeProfile, deriveKeys, encodeProfile, lock, newId, passOf, random, sha256, signText, unb64, utf8 } from "../src/crypto";
import * as F from "../src/follow";
import * as G from "../src/groups";
import * as Page from "../src/page";
import * as P from "../src/posts";
import { removePage } from "../src/remove";
import { startServer } from "../src/server";
import * as S from "../src/state";
import * as T from "../src/talk";
import { breakUp, dms, settle, texts, world } from "./world";

const { srv, user, invite, follow, befriend, forge, dump } = await world();
afterAll(() => srv.stop());

const post = (c: Client, text: string, o: Partial<P.Draft> = {}) => c.mutate((s, k) => P.addPost(s, k, { text, days: 7, ...o }));
const refOf = (c: Client, who: Client) => Page.pageOf(c.state, c.keys, who.keys.id)!;
const at = (c: Client, id: string) => S.get(c.state.posts, id)!;
const news = (c: Client, ...kinds: T.Kind[]) => T.newsList(c.state).filter(([, n]) => kinds.includes(n.t)).map(([, n]) => `${n.name}: ${n.t}${n.text ? ` ${n.text}` : ""}`).reverse();
const contact = (c: Client, who: Client) => S.get(c.state.contacts, who.keys.id);
const open = (c: Client) => c.mutate((s) => F.setOpen(s, true));
const link = (c: Client) => `https://x.test/#profil=${encodeProfile(c.keys.id, Page.myPage(c.state, c.keys))}`;

test("takip tek yönlüdür: takipçi paylaşımları görür, karşılıklı olmadan mesajlaşılmaz", async () => {
  const [ada, bora] = [await user("Ada", { showPhone: true }), await user("Bora")];
  await follow(ada, bora);
  expect([contact(ada, bora)!.fan, contact(ada, bora)!.follow]).toEqual(["on", undefined]);
  expect([contact(bora, ada)!.fan, contact(bora, ada)!.follow]).toEqual([undefined, "on"]);
  await post(ada, "takipçilere");
  await post(bora, "Ada görmez");
  await settle(ada, bora);
  expect([texts(ada), texts(bora)]).toEqual([["takipçilere"], ["Ada görmez", "takipçilere"]]);
  await ada.mutate((s) => S.sendDm(s, bora.keys.id, "olmaz"));
  await forge(bora, ada, "dm", { text: "zorla", days: 7 });
  await settle(ada, bora);
  expect([dms(ada), dms(bora)]).toEqual([[], []]);
  // Takipçi numarayı ve ana teslim anahtarını bilmez
  expect(contact(bora, ada)).toMatchObject({ phone: undefined, bell: undefined, token: ada.state.door.v });
  expect(contact(ada, bora)!.token).toBe(bora.state.token.v);

  await ada.mutate((s, k) => F.follow(s, k, S.cardOf(s, bora.keys.id)!));
  await settle(ada, bora);
  expect(contact(bora, ada)!.fan).toBe("asked");
  await bora.mutate((s) => F.approve(s, ada.keys.id));
  await settle(bora, ada);
  await ada.mutate((s) => S.sendDm(s, bora.keys.id, "artık olur"));
  await settle(ada, bora);
  expect(dms(bora)).toEqual(["artık olur"]);
  expect(contact(bora, ada)).toMatchObject({ phone: ada.state.me.phone, token: ada.state.token.v });
  expect([news(ada, "yes"), news(bora, "yes")]).toEqual([["Bora: yes"], ["Ada: yes"]]);
});

test("istek: reddedilen haber almaz, geri çekilen kapanır, bekletilen yeniden gönderilemez", async () => {
  const [ada, bora] = [await user("Ada"), await user("Bora")];
  const ask = () => bora.mutate((s, k) => F.follow(s, k, decodeInvite(invite(ada))));
  await ask();
  await settle(bora, ada);
  await ada.mutate((s) => F.dropFan(s, bora.keys.id));
  await settle(ada, bora);
  expect(contact(ada, bora)).toBeUndefined();
  expect(contact(bora, ada)!.follow).toBe("asked");
  await expect(ask()).rejects.toThrow("bekleniyor");
  await bora.mutate((s) => F.unfollow(s, ada.keys.id));
  await ask();
  await settle(bora, ada);
  expect(contact(ada, bora)!.fan).toBe("asked");
  await bora.mutate((s) => F.unfollow(s, ada.keys.id));
  await settle(bora, ada);
  expect(contact(ada, bora)).toBeUndefined();
  // İstekleri kapatan yalnızca kendi takip ettiğinden istek alır
  await ada.setPrivacy({ requests: false });
  await ask();
  await settle(bora, ada);
  expect(contact(ada, bora)).toBeUndefined();
  await bora.mutate((s) => F.unfollow(s, ada.keys.id));
  await follow(bora, ada);
  await ask();
  await settle(bora, ada);
  expect(contact(ada, bora)).toMatchObject({ fan: "asked", follow: "on" });
});

test("gizli profil: sayfasını yalnızca takipçi okur; çıkarılana paylaşımlar ve yorumlar kapanır", async () => {
  const [ada, bora, cem] = [await user("Ada"), await user("Bora"), await user("Cem")];
  await follow(ada, bora);
  await follow(ada, cem);
  await ada.mutate((s) => S.saveCircle(s, "yakin", "Yakınlar", [cem.keys.id]));
  await ada.mutate((s) => S.setFace(s, { bio: "Kahve ve kitap", cover: "gul.7" }));
  const id = await post(ada, "profilde");
  const close = await post(ada, "çembere", { circle: "yakin" });
  await settle(ada, bora, cem);
  const page = await bora.page(ada.keys.id);
  expect(page).toMatchObject({ name: "Ada", bio: "Kahve ve kitap", cover: "gul.7", open: false, card: undefined, fans: { n: 2, list: undefined }, follows: { n: 0 } });
  // Çember paylaşımı sayfada görünmez, yorumu yine de çalışır
  expect(page.posts.map(([, p]) => p.text)).toEqual(["profilde"]);
  await cem.say(close, at(cem, close), refOf(cem, ada), "bize özel");
  expect((await cem.talk(close, at(cem, close), refOf(cem, ada), 5)).says).toMatchObject([{ name: "Cem", text: "bize özel" }]);
  await expect(cem.page(bora.keys.id)).rejects.toThrow("kapalı");

  const [old, copy] = [refOf(bora, ada), at(bora, id)];
  await ada.mutate((s) => F.dropFan(s, bora.keys.id));
  await settle(ada, bora, cem);
  expect([texts(bora), texts(cem)]).toEqual([[], ["profilde", "çembere"]]);
  expect(contact(bora, ada)).toBeUndefined();
  await expect(fetchPage(ada.keys.id, old, srv.url)).rejects.toThrow("kapalı");
  await expect(fetchTalk(id, copy, old, 5, { origin: srv.url })).rejects.toThrow("kapalı");
  expect((await cem.page(ada.keys.id)).posts).toHaveLength(1);
  // Sunucu sayfanın içinde ne olduğunu göremez
  for (const secret of ["Kahve ve kitap", "profilde", "bize özel", ada.state.page.key]) expect(dump()).not.toContain(secret);
});

test("açık profil: bağlantıyı bilen hesapsız okur, takip onay beklemez; gizlenince eski bağlantı ölür", async () => {
  const [ada, bora, cem] = [await user("Ada"), await user("Bora"), await user("Cem")];
  await bora.mutate((s, k) => F.follow(s, k, decodeInvite(invite(ada))));
  await settle(bora, ada);
  for (const text of ["bir", "iki", "üç"]) await post(ada, text);
  await open(ada);
  // Açınca bekleyen istek kendiliğinden onaylanır
  await settle(ada, bora);
  expect(contact(ada, bora)!.fan).toBe("on");
  expect(texts(bora)).toEqual(["bir", "iki", "üç"]);

  const { sign, page: ref } = decodeProfile(link(ada));
  const page = await fetchPage(sign, ref, srv.url);
  expect(page).toMatchObject({ open: true, card: S.myDoor(ada.state, ada.keys), fans: { n: 1 } });
  await cem.mutate((s, k) => F.follow(s, k, page.card!, { open: page }));
  expect(contact(cem, ada)).toMatchObject({ follow: "on", name: "Ada" });
  await settle(cem, ada);
  expect(texts(cem)).toEqual(["bir", "iki", "üç"]);
  expect(news(ada, "fan")).toEqual(["Cem: fan"]);
  await post(ada, "dört");
  await settle(ada, cem);
  expect(texts(cem)).toContain("dört");

  await ada.mutate((s) => F.setOpen(s, false));
  await settle(ada, bora, cem);
  await expect(fetchPage(sign, ref, srv.url)).rejects.toThrow("kapalı");
  expect(await cem.page(ada.keys.id)).toMatchObject({ open: false, fans: { n: 2 } });
  expect(contact(cem, ada)!.follow).toBe("on");
});

test("sayfa imzalıdır: başkasının sayfası ya da değiştirilmiş bağlantı açılmaz, sahibi olmayan yazamaz", async () => {
  const [ada, bora] = [await user("Ada"), await user("Bora")];
  await open(ada);
  await open(bora);
  const mine = Page.myPage(ada.state, ada.keys);
  await expect(fetchPage(bora.keys.id, mine, srv.url)).rejects.toThrow("imzası");
  const code = link(ada);
  expect(decodeProfile(code)).toEqual({ sign: ada.keys.id, page: mine });
  expect(() => decodeProfile(code.slice(0, -2))).toThrow("eksik");
  expect(() => decodeProfile(`#profil=${invite(ada)}`)).toThrow("eksik");
  // Anahtarı bilen ama sahibi olmayan biri içeriği değiştiremez: imza tutmaz
  const text = Page.buildPage(bora.state, bora.keys).text.replace(Page.myPage(bora.state, bora.keys).id, mine.id);
  expect(() => Page.openPage(mine, ada.keys.id, Page.sealPage(bora.keys, mine, text))).toThrow("imzası");
  expect(() => Page.openPage(mine, bora.keys.id, Page.sealPage(bora.keys, mine, Page.buildPage(bora.state, bora.keys).text))).toThrow("başka birine");
  const res = await fetch(`${srv.url}/api/page`, { method: "PUT", body: "{}" });
  expect(res.status).toBe(401);
});

test("beğeni ve yorum: sayıyı herkes, beğenenin adını yalnızca paylaşan görür", async () => {
  const [ada, bora, cem] = [await user("Ada"), await user("Bora"), await user("Cem")];
  await befriend(ada, bora);
  await follow(ada, cem);
  const id = await post(ada, "merhaba");
  await settle(ada, bora, cem);
  const [forBora, forCem, own] = [refOf(bora, ada), refOf(cem, ada), refOf(ada, ada)];
  await bora.like(id, at(bora, id), forBora);
  await cem.like(id, at(cem, id), forCem);
  await cem.say(id, at(cem, id), forCem, "çok iyi");
  await settle(bora, cem, ada);
  const seen = await bora.talk(id, at(bora, id), forBora, 10);
  expect(seen).toMatchObject({ likes: 2, liked: true, count: 1, closed: false, says: [{ name: "Cem", text: "çok iyi" }] });
  expect(news(ada, "like", "say")).toEqual(["Bora: like", "Cem: like", "Cem: say çok iyi"]);
  expect(JSON.stringify(bora.state)).not.toContain(cem.keys.id);

  // Yanıt, yanıtlanana haber verir; yanıta yanıt aynı başlıkta kalır
  const first = seen.says[0]!;
  await ada.say(id, at(ada, id), own, "teşekkürler", first);
  await settle(ada, cem);
  expect(news(cem, "answer")).toEqual(["Ada: answer teşekkürler"]);
  const { says } = await cem.talk(id, at(cem, id), forCem, 10);
  await cem.say(id, at(cem, id), forCem, "ne demek", says[1]);
  expect((await ada.talk(id, at(ada, id), own, 10)).says.map((x) => x.re)).toEqual([undefined, first.id, first.id]);

  // Beğeni geri alınır, haber de kalkar; yorumu yazan ve paylaşan siler, başkası silemez
  await bora.like(id, at(bora, id), forBora);
  await settle(bora, ada);
  expect(news(ada, "like")).toEqual(["Cem: like"]);
  await bora.unsay(id, at(bora, id), first).catch(() => {});
  expect((await bora.talk(id, at(bora, id), forBora, 10)).count).toBe(3);
  await cem.unsay(id, at(cem, id), first);
  await ada.unsay(id, at(ada, id), says[1]!);
  await settle(cem, ada);
  expect((await bora.talk(id, at(bora, id), forBora, 10))).toMatchObject({ likes: 1, liked: false, count: 1, says: [{ text: "ne demek" }] });
  expect(news(ada, "say")).toEqual(["Cem: say ne demek"]);
  // Sunucuda beğenenin ve yazanın kimliğinden iz yok
  for (const secret of ["çok iyi", "ne demek", cem.keys.id, bora.keys.id]) expect(dump()).not.toContain(secret);
});

test("uydurma yorum gösterilmez; kapatılan yorum kutusuna yazılamaz; engellenenin yorumu silinir", async () => {
  const [ada, bora, cem] = [await user("Ada"), await user("Bora"), await user("Cem")];
  await follow(ada, bora);
  await follow(ada, cem);
  const [id, other] = [await post(ada, "bir"), await post(ada, "iki")];
  await settle(ada, bora, cem);
  const ref = refOf(bora, ada);
  const p = at(bora, id);
  await cem.say(id, p, ref, "gerçek");
  const put = async (say: string, data: Uint8Array, talk = id) =>
    (await fetch(`${srv.url}/api/talk/${talk}`, { method: "POST", body: data as BodyInit, headers: { "x-pass": passOf(ref), "x-id": say, "x-delete-hash": "A".repeat(43) } })).status;
  const fake = (say: string, by: Client, from: string, about = id) => {
    const m = JSON.stringify({ id: say, post: about, from, name: "Cem", ts: Date.now(), text: "sahte" });
    return lock(utf8(JSON.stringify({ m, s: signText(by.keys, "say", m) })), unb64(p.tk!));
  };
  // Cem'in adına, başka paylaşımdan, başka kimlikle ve çöp olarak
  const [x, y, z, q] = [newId(), newId(), newId(), newId()];
  expect(await put(x, fake(x, bora, cem.keys.id))).toBe(200);
  expect(await put(y, fake(y, cem, cem.keys.id, other))).toBe(200);
  expect(await put(z, fake(y, cem, cem.keys.id))).toBe(200);
  expect(await put(q, random(1100))).toBe(200);
  expect(await put(newId(), random(9000))).toBe(413);
  expect(await put(x, fake(x, bora, bora.keys.id))).toBe(409);
  expect((await bora.talk(id, p, ref, 50)).says.map((s) => s.text)).toEqual(["gerçek"]);
  // Kutu çöple doldurulursa paylaşanın uygulaması temizler, yazılacak yer yine açılır
  const fill = srv.db.query("INSERT INTO say (talk, id, del, data) VALUES (?, ?, 'x', ?)");
  for (let i = 5; i < 1000; i++) fill.run(id, newId(), random(200));
  await expect(bora.say(id, p, ref, "sığmadı")).rejects.toThrow("sınırına");
  expect((await ada.talk(id, at(ada, id), refOf(ada, ada), 2)).count).toBe(1000);
  for (let i = 0; i < 100 && ada.talks.get(id)!.count > 1; i++) await Bun.sleep(10);
  expect(ada.talks.get(id)).toMatchObject({ count: 1, junk: [], says: [{ text: "gerçek" }] });
  await bora.say(id, p, ref, "sığdı");
  expect((await cem.talk(id, at(cem, id), ref, 50)).says.map((s) => s.text)).toEqual(["gerçek", "sığdı"]);
  // Paylaşan olmayan toplu silemez
  const [first] = (await cem.talk(id, at(cem, id), ref, 50)).says;
  await bora.unsay(id, p, first!);
  expect((await cem.talk(id, at(cem, id), ref, 50)).count).toBe(2);

  await ada.mutate((s) => P.setMute(s, id, true));
  await expect(bora.say(id, p, ref, "geç kaldım")).rejects.toThrow("kapalı");
  expect((await bora.talk(id, p, ref, 5)).closed).toBe(true);
  await ada.setPrivacy({ comments: false });
  await expect(bora.say(other, at(bora, other), ref, "burası da")).rejects.toThrow("kapalı");
  await ada.setPrivacy({ comments: true });
  await bora.say(other, at(bora, other), ref, "açıldı");

  // Profil açık olmadığı için engellenen artık yazamaz; yazdıkları paylaşanın uygulamasınca silinir
  await ada.mutate((s, k) => F.block(s, k, bora.keys.id, "Bora"));
  expect((await ada.talk(other, at(ada, other), refOf(ada, ada), 5)).says).toEqual([]);
  await Bun.sleep(50);
  await settle(ada, cem);
  expect((await cem.talk(other, at(cem, other), refOf(cem, ada), 5)).count).toBe(0);
  await expect(bora.say(other, at(bora, id) ?? p, ref, "yine ben")).rejects.toThrow("kapalı");
});

test("yeniden paylaşım: izinle, imzalı ve aslına bağlı", async () => {
  const [ada, bora, cem, dila] = [await user("Ada"), await user("Bora"), await user("Cem"), await user("Dila")];
  await follow(ada, bora);
  await follow(bora, cem);
  await follow(cem, dila);
  const closed = await post(ada, "yalnızca size");
  await ada.setPrivacy({ reshare: true });
  const id = await post(ada, "yayılsın", { bg: "nar.3" });
  await settle(ada, bora);
  expect([P.canShare(bora.state, at(bora, closed)), P.canShare(bora.state, at(bora, id))]).toEqual([false, true]);
  expect(() => P.originalOf(closed, at(bora, closed))).toThrow("paylaşılamıyor");
  await bora.share({ text: "", days: 30, of: P.originalOf(id, at(bora, id)) });
  await bora.share({ text: "bence de", days: 30, of: P.originalOf(id, at(bora, id)) });
  await settle(bora, ada, cem);
  expect(news(ada, "share")).toEqual(["Bora: share"]);
  const got = S.live(cem.state.posts).sort((a, b) => a[1].ts - b[1].ts);
  expect(got.map(([, p]) => [p.from, p.text, p.of!.name, p.of!.text, p.of!.bg])).toEqual([[bora.keys.id, "", "Ada", "yayılsın", "nar.3"], [bora.keys.id, "bence de", "Ada", "yayılsın", "nar.3"]]);
  expect(got[0]![1].exp).toBe(at(ada, id).exp); // aslından uzun yaşamaz
  // Aslının sahibine ulaşamayan yeniden paylaşamaz; yoksa Ada silince onunki kalırdı
  expect(P.canShare(cem.state, got[0]![1])).toBe(false);

  // Yeniden paylaşan sözü, adı ve süreyi değiştiremez
  const of = got[0]![1].of!;
  for (const lie of [{ text: "bunu demedim" }, { name: "Başkası" }, { exp: 0 }, { from: bora.keys.id }, { img: { id: newId(), key: b64(random(32)), w: 9, h: 9 } }])
    await forge(bora, cem, "post", { text: "bak ne demiş", exp: 0, of: { ...of, ...lie } });
  await settle(cem);
  expect(S.live(cem.state.posts)).toHaveLength(2);

  // Süre kısalınca da silinince de yeniden paylaşımlar aslına uyar
  await ada.mutate((s, k) => P.setPostDays(s, k, id, 1));
  await settle(ada, bora, cem);
  expect(S.live(cem.state.posts).map(([, p]) => p.exp)).toEqual([at(ada, id).exp, at(ada, id).exp]);
  await ada.mutate((s, k) => P.deletePost(s, k, id));
  await settle(ada, bora, cem);
  expect([texts(bora), texts(cem)]).toEqual([["yalnızca size"], []]);
});

test("açık profilden yeniden paylaşan, takipçi olmasa da silinince haber alır", async () => {
  const [ada, bora, cem] = [await user("Ada"), await user("Bora"), await user("Cem")];
  await follow(bora, cem);
  await open(ada);
  const img = await ada.uploadImage(new Uint8Array(4000).fill(5), 20, 20, 7);
  const id = await post(ada, "herkese", { img });
  const page = await bora.page(ada.keys.id, Page.myPage(ada.state, ada.keys));
  const [, found] = page.posts[0]!;
  await bora.like(id, found, page.ref, page.card);
  await bora.say(id, found, page.ref, "tanışalım", undefined, page.card);
  await bora.share({ text: "", days: 7, of: P.originalOf(id, found, page.ref) });
  await settle(bora, ada, cem);
  expect(news(ada, "like", "say", "share")).toEqual(["Bora: like", "Bora: say tanışalım", "Bora: share"]);
  expect(contact(ada, bora)).toBeUndefined();
  const [, copy] = S.live(cem.state.posts)[0]!;
  expect(copy.of!.img!.del).toBeUndefined();
  expect(P.canShare(cem.state, copy)).toBe(true);
  await cem.share({ text: "ben de", days: 7, of: P.originalOf("", copy) });
  await settle(cem, ada);
  await ada.mutate((s, k) => P.deletePost(s, k, id));
  await settle(ada, bora, cem);
  expect([texts(bora), texts(cem)]).toEqual([[], []]);
});

test("takipçi listesi: varsayılan yalnızca sayı, adı yalnızca izin verenin görünür", async () => {
  const [ada, bora, cem, dila] = [await user("Ada"), await user("Bora"), await user("Cem", { listed: true }), await user("Dila")];
  for (const x of [bora, cem, dila]) await follow(ada, x);
  await open(dila);
  await settle(dila, ada);
  const fans = async () => (await bora.page(ada.keys.id)).fans;
  expect(await fans()).toEqual({ n: 3, list: undefined });
  await ada.setPrivacy({ fans: "all" });
  expect((await fans())!.list!.map((p) => [p.name, !!p.page]).sort()).toEqual([["Cem", false], ["Dila", true]]);
  await ada.setPrivacy({ fans: "me", follows: "me" });
  expect(await bora.page(ada.keys.id)).toMatchObject({ fans: undefined, follows: undefined });
  expect(Page.seenByOthers(ada.state, ada.keys).fans).toBeUndefined();
});

test("haberler yalnızca paylaşımı görebilenden gelir ve sınırlıdır", async () => {
  const [ada, bora, cem] = [await user("Ada"), await user("Bora"), await user("Cem")];
  await follow(ada, bora);
  const id = await post(ada, "sır");
  await ada.mutate((s) => S.saveCircle(s, "c", "Çember", []));
  const secret = await post(ada, "kimseye", { circle: "c" });
  await settle(ada, bora);
  for (const [who, about] of [[cem, id], [bora, secret], [bora, newId()]] as const) await forge(who, ada, "note", { k: "say", on: true, post: about, id: newId(), text: "spam", name: "X" });
  await forge(bora, ada, "note", { k: "answer", on: true, post: id, re: newId(), id: newId(), text: "spam", name: "X" });
  await ada.sync();
  expect(T.newsList(ada.state)).toEqual([]);
  for (let i = 0; i < 520; i++) S.apply(ada.state, ada.keys, { id: newId(), t: "note", ts: Date.now() + i - 1000, from: bora.keys.id, to: ada.keys.id, b: { k: "say", on: true, post: id, id: newId(), text: "x".repeat(900), name: "X" } });
  S.prune(ada.state);
  expect(T.newsList(ada.state)).toHaveLength(500);
  expect(T.newsList(ada.state)[0]![1]).toMatchObject({ name: "Bora", text: "x".repeat(140) });
  S.prune(ada.state, Date.now() + 61 * S.DAY);
  expect(T.newsList(ada.state)).toEqual([]);
});

test("iki cihaz: çıkarılan takipçi öbür cihazın eski kaydıyla geri gelmez, onay ve haber birlikte korunur", async () => {
  const [ada, bora] = [await user("Ada"), await user("Bora")];
  await befriend(ada, bora);
  const tablet = await Client.open(ada.phrase, srv.url);
  tablet.jitter = 0;
  await bora.mutate((s) => S.rename(s, "Bora Can"));
  await bora.flush();
  // Telefonda takipçiden çıkarılırken tablet aynı kişinin yeni adını öğreniyor
  await Promise.all([ada.mutate((s) => F.dropFan(s, bora.keys.id)), tablet.sync()]);
  await settle(ada, tablet, bora, ada, tablet);
  for (const c of [ada, tablet]) expect(contact(c, bora)).toMatchObject({ name: "Bora Can", follow: "on", fan: undefined });
  expect(contact(bora, ada)).toMatchObject({ follow: undefined, fan: "on" });
  expect(ada.state.page.key).toBe(tablet.state.page.key);

  const cem = await user("Cem");
  await cem.mutate((s, k) => F.follow(s, k, decodeInvite(invite(ada)), { welcome: true }));
  await settle(cem, ada, tablet);
  const [x, y] = [structuredClone(ada.state), structuredClone(ada.state)];
  F.approve(x, cem.keys.id);
  F.follow(y, ada.keys, S.cardOf(y, cem.keys.id)!);
  for (const m of [S.merge(x, y), S.merge(y, x)]) expect(m.contacts[cem.keys.id]).toMatchObject({ fan: "on", follow: "asked", reqId: y.contacts[cem.keys.id]!.reqId });
  F.dropFan(x, cem.keys.id);
  for (const m of [S.merge(x, y), S.merge(y, x)]) expect(m.contacts[cem.keys.id]).toMatchObject({ fan: undefined, follow: "asked" });
  F.unfollow(y, cem.keys.id);
  for (const m of [S.merge(x, y), S.merge(y, x)]) expect(S.get(m.contacts, cem.keys.id)).toBeUndefined();
});

test("kaçan anahtar kendiliğinden düzelir; hesabını sıfırlayan yeniden tanışır", async () => {
  const [ada, bora] = [await user("Ada"), await user("Bora")];
  await befriend(ada, bora);
  contact(bora, ada)!.page!.key = b64(random(32));
  await expect(bora.page(ada.keys.id)).rejects.toThrow("kapalı");
  await expect(bora.page(ada.keys.id)).rejects.toThrow("kapalı"); // ikinci kez sormaz
  expect(Object.keys(bora.state.outbox).filter((x) => x.startsWith("hi."))).toHaveLength(1);
  await settle(bora, ada, bora);
  expect((await bora.page(ada.keys.id)).name).toBe("Ada");

  // Bora'nın kasası silinmiş: aynı kelimelerle boş başlar ve Ada'yı yeniden takip eder
  const again = await Client.create(bora.phrase, "Bora", null, "", {}, srv.url).catch((e) => e);
  expect(again).toBeInstanceOf(Client);
  again.jitter = 0;
  again.state = S.newState("Bora");
  await again.mutate((s: S.State, k: typeof ada.keys) => F.follow(s, k, decodeInvite(invite(ada)), { welcome: true }));
  await settle(again, ada, again, ada, again);
  expect(contact(again, ada)).toMatchObject({ follow: "on", fan: "on" });
  expect(contact(ada, again)).toMatchObject({ follow: "on", fan: "on" });
  expect(S.live(ada.state.outbox)).toHaveLength(0);
});

test("eski arkadaşlık hesabı takibe geçer: arkadaşlar karşılıklı takipte kalır, iki cihaz aynı anahtara varır", async () => {
  const [ada, bora] = [await user("Ada"), await user("Bora")];
  const old = (me: Client, peer: Client, status: string) => {
    const { door, page, face, news: _, said, ...s } = structuredClone(me.state) as any;
    for (const x of ["open", "fans", "follows", "listed", "reshare", "comments"]) delete s.privacy[x];
    s.contacts[peer.keys.id] = { ...S.myCard(peer.state, peer.keys), u: 5, name: peer.state.me.name, status, reqId: "r".repeat(22), epoch: 3, tokenTs: 4, nameTs: 6, verified: true };
    s.contacts.x = { u: 9, del: true, epoch: 7 };
    s.posts.p = { u: 1, from: me.keys.id, ts: Date.now(), text: "eski", exp: 0, to: [peer.keys.id] };
    s.replies.r = { u: 1, post: "p", peer: peer.keys.id, mine: false, ts: 1, text: "eski yanıt" };
    s.jobs.j = { u: 1, from: me.keys.id, friends: true, groups: [], sent: {} };
    return s as S.State;
  };
  const [one, two] = [S.upgrade(old(ada, bora, "active")), S.upgrade(old(ada, bora, "active"))];
  expect([one.door, one.page, one.face]).toEqual([two.door, two.page, two.face]);
  expect(one.contacts[bora.keys.id]).toMatchObject({ follow: "on", fan: "on", followTs: 3, infoTs: 6, askId: "r".repeat(22) });
  expect(one.contacts[bora.keys.id]).not.toHaveProperty("status");
  expect(one.prefs[bora.keys.id]!.verified).toBe(true);
  expect([one.posts.p!.mine, S.live(one.replies).length, one.jobs.j!.fans, one.privacy.fans]).toEqual([true, 0, true, "count"]);
  expect(S.upgrade(structuredClone(one))).toEqual(one);
  expect(S.upgrade(old(ada, bora, "pending")).contacts[bora.keys.id]).toMatchObject({ follow: "asked", fan: undefined, welcome: true });
  expect(S.upgrade(old(ada, bora, "incoming")).contacts[bora.keys.id]).toMatchObject({ follow: undefined, fan: "asked" });

  // Geçişten sonra iki taraf da birbirinin sayfasını açar ve yazışır
  await ada.mutate(() => {});
  ada.state = one;
  bora.state = S.upgrade(old(bora, ada, "active"));
  for (const c of [ada, bora]) await c.mutate((s) => void delete s.jobs.j);
  await settle(ada, bora);
  expect((await bora.page(ada.keys.id)).name).toBe("Ada");
  await bora.mutate((s) => S.sendDm(s, ada.keys.id, "hâlâ buradayız"));
  await settle(bora, ada);
  expect(dms(ada)).toEqual(["hâlâ buradayız"]);
});

test("grup üyesi: kapı anahtarı yenilense de ulaşır, reddedilen takip isteği grubu bozmaz", async () => {
  const [ada, bora, cem] = [await user("Ada"), await user("Bora"), await user("Cem")];
  const g = await ada.mutate((s, k) => G.createGroup(s, k, { name: "Kulüp", about: "", rule: { kind: "free" } }));
  const enter = async (c: Client, by: Client) => {
    await c.mutate((s, k) => G.askToJoin(s, k, G.decodeGroupLink(G.groupLink(by.state, by.keys, g))));
    await settle(c, ada, bora);
  };
  await enter(bora, ada);
  // Üyenin paylaştığı bağlantı sahibinin ana anahtarını sızdırmaz
  expect(G.decodeGroupLink(G.groupLink(bora.state, bora.keys, g)).card.token).toBe(ada.state.door.v);
  await enter(cem, bora);
  expect(cem.state.groups[g]!.status).toBe("member");

  await bora.mutate((s, k) => F.follow(s, k, S.cardOf(s, cem.keys.id)!)); // bağlantısız istek: ortak grup yeter
  await settle(bora, cem);
  expect(contact(cem, bora)!.fan).toBe("asked");
  await cem.mutate((s) => F.dropFan(s, bora.keys.id));
  const x = await user("X");
  await follow(x, bora);
  await bora.mutate((s) => (F.renewLinks(s), F.unfollow(s, x.keys.id)));
  await settle(bora, cem, ada, bora);
  srv.db.query("DELETE FROM token WHERE exp IS NOT NULL").run(); // eski anahtarların süresi dolmuş
  for (const c of [ada, cem]) await post(c, `${c.state.me.name} yazdı`, { group: g });
  await settle(ada, cem, bora);
  expect(texts(bora)).toEqual(["Ada yazdı", "Cem yazdı"]);
});

test("yabancıların bıraktığı arkadaşların yerini doldurmaz; yenilenen bağlantı hemen kapanır", async () => {
  const [ada, bora] = [await user("Ada"), await user("Bora")];
  await befriend(ada, bora);
  const card = decodeInvite(invite(ada));
  const drop = (token: string, size = 80_000) => fetch(`${srv.url}/api/send/${card.mb}`, { method: "POST", headers: { "x-token": token }, body: new Uint8Array(size) }).then((r) => r.status);
  let last = 200;
  for (let i = 0; i < 60 && last === 200; i++) last = await drop(card.token);
  expect(last).toBe(507);
  await bora.mutate((s) => S.sendDm(s, ada.keys.id, "yine de ulaşır"));
  await bora.flush();
  await ada.sync();
  expect(dms(ada)).toEqual(["yine de ulaşır"]);
  await ada.mutate(F.renewLinks);
  expect(await drop(card.token, 2000)).toBe(403);
});

test("sunucu: sayfa sırası geriye gitmez, kaldırılan profil geri konamaz, silinen paylaşımın yorumları gider", async () => {
  const [ada, bora] = [await user("Ada"), await user("Bora")];
  await follow(ada, bora);
  const id = await post(ada, "yorumlu");
  await settle(ada, bora);
  await bora.say(id, at(bora, id), refOf(bora, ada), "iz");
  const rows = (sql: string) => srv.db.query(sql).all(id).length;
  expect(rows("SELECT 1 FROM say WHERE talk = ?")).toBe(1);
  await ada.mutate((s, k) => P.deletePost(s, k, id));
  expect(rows("SELECT 1 FROM say WHERE talk = ?") + rows("SELECT 1 FROM talk WHERE id = ?")).toBe(0);

  // Süresi dolan paylaşımın kutusu, sahibi hiç girmese de silinir
  const day = await post(ada, "bir günlük", { days: 1 });
  srv.db.query("UPDATE talk SET exp = exp - 3 WHERE id = ?").run(day);
  srv.sweep();
  expect(srv.db.query("SELECT 1 FROM talk WHERE id = ?").all(day)).toHaveLength(0);

  const page = Page.myPage(ada.state, ada.keys).id;
  srv.db.query("UPDATE page SET rev = 1000000 WHERE id = ?").run(page);
  const before = srv.db.query<{ data: Uint8Array }, [string]>("SELECT data FROM page WHERE id = ?").get(page)!.data;
  await post(ada, "geride kalan cihaz");
  expect(srv.db.query<{ data: Uint8Array }, [string]>("SELECT data FROM page WHERE id = ?").get(page)!.data).toEqual(before);
  srv.db.query("UPDATE page SET rev = 1 WHERE id = ?").run(page);
  await ada.sync();
  expect((await bora.page(ada.keys.id)).posts.map(([, p]) => p.text)).toContain("geride kalan cihaz");

  await open(ada);
  expect(removePage(srv.db, link(ada))).toBe(true);
  expect(removePage(srv.db, link(ada))).toBe(false);
  await post(ada, "yeniden");
  expect(ada.pageError).toContain("kaldırıldı");
  await expect(fetchPage(ada.keys.id, Page.myPage(ada.state, ada.keys), srv.url)).rejects.toThrow("artık yok");
  // Bir yıl açılmayan sayfa silinir
  const other = Page.myPage(bora.state, bora.keys).id;
  srv.db.query("UPDATE page SET day = day - 366 WHERE id IN (?, ?)").run(other, page);
  srv.sweep();
  expect(srv.db.query("SELECT id FROM page WHERE id IN (?, ?)").all(other, page)).toEqual([{ id: page }]);
});

test("hesap silinince sayfa, yorumlar ve takip iki tarafta da kalkar", async () => {
  const [ada, bora] = [await user("Ada"), await user("Bora")];
  await befriend(ada, bora);
  const id = await post(ada, "kalan");
  await settle(ada, bora);
  await bora.say(id, at(bora, id), refOf(bora, ada), "gidecek");
  const mine = await post(bora, "gidecek paylaşım");
  await settle(bora, ada);
  const [ref, copy] = [refOf(ada, bora), at(ada, mine)];
  await bora.deleteAccount();
  await settle(ada);
  expect((await ada.talk(id, at(ada, id), refOf(ada, ada), 5)).count).toBe(0);
  expect([S.live(ada.state.contacts).length, texts(ada)]).toEqual([0, ["kalan"]]);
  await expect(fetchPage(bora.keys.id, ref, srv.url)).rejects.toThrow("artık yok");
  await expect(fetchTalk(mine, copy, ref, 5, { origin: srv.url })).rejects.toThrow("artık yok");
});

test("çok paylaşımlı sayfa sınırda kalır; bozuk sayfa uygulamayı bozmaz", async () => {
  const ada = await user("Ada");
  const s = structuredClone(ada.state);
  for (let i = 0; i < 700; i++) P.addPost(s, ada.keys, { text: `${i} `.padEnd(1900, "ş"), days: 0 });
  const { text, talks } = Page.buildPage(s, ada.keys);
  const ref = Page.myPage(s, ada.keys);
  const data = Page.sealPage(ada.keys, ref, text);
  expect(data.length).toBeLessThan(1_100_000);
  expect(talks).toHaveLength(700);
  const { posts } = Page.openPage(ref, ada.keys.id, data);
  expect(posts.length).toBeGreaterThan(200);
  expect(posts[0]![1].text.startsWith("699 ")).toBe(true);

  // Sunucu en kalabalık sayfayı da kabul eder
  for (let i = 0; i < 2600; i++) P.addPost(s, ada.keys, { text: `kısa ${i}`, days: 0 });
  ada.state = s;
  await ada.mutate(() => {});
  expect(srv.db.query("SELECT COUNT(*) n FROM talk WHERE page = ?").get(ref.id)).toEqual({ n: 3000 });

  const junk = [null, 5, "x", [], {}, { n: -1 }, { n: 2, list: [null, { id: 5 }, { id: "__proto__", name: 3 }] }, "a".repeat(9000)];
  for (const field of ["open", "card", "name", "bio", "cover", "back", "photo", "fans", "follows", "posts", "at"])
    for (const v of junk) {
      const page = Page.readPage(ref, { ...JSON.parse(text), posts: [], from: ada.keys.id, [field]: v });
      expect([typeof page.name, typeof page.bio, page.name.length <= S.MAX_NAME, page.bio.length <= Page.MAX_BIO, Array.isArray(page.posts)]).toEqual(["string", "string", true, true, true]);
    }
  for (const v of junk) expect(Page.readPage(ref, { from: ada.keys.id, posts: [v, { id: newId(), exp: 0, text: v }] }).posts.length).toBeLessThanOrEqual(1);
});

test("eski sunucu veritabanı kayıpsız açılır: teslim anahtarları ve zil çalışmaya devam eder", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "perde-")), "eski.sqlite");
  const old = new Database(path, { create: true, strict: true });
  old.exec(`PRAGMA user_version = 3;
    CREATE TABLE mailbox (id TEXT PRIMARY KEY, day INTEGER NOT NULL, key BLOB);
    CREATE TABLE token (mb TEXT NOT NULL, hash TEXT NOT NULL, exp INTEGER, bell INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (mb, hash));
    CREATE TABLE envelope (id INTEGER PRIMARY KEY AUTOINCREMENT, mb TEXT NOT NULL, day INTEGER NOT NULL, data BLOB NOT NULL);`);
  const k = deriveKeys(createPhrase());
  const [mb, token, bell] = [b64(k.mailbox.publicKey), newId(), newId()];
  const day = Math.floor(Date.now() / S.DAY);
  const hash = (x: string) => b64(sha256(utf8(x)));
  old.query("INSERT INTO mailbox VALUES (?, ?, ?)").run(mb, day, k.box.publicKey);
  for (const [x, kind] of [[token, 0], [bell, 1]] as const) old.query("INSERT INTO token VALUES (?, ?, NULL, ?)").run(mb, hash(x), kind);
  old.query("INSERT INTO envelope (mb, day, data) VALUES (?, ?, ?)").run(mb, day, random(2000));
  old.close();
  for (let i = 0; i < 2; i++) {
    const next = await startServer({ db: path, web: false });
    for (const x of [token, bell]) expect((await fetch(`${next.url}/api/send/${mb}`, { method: "POST", headers: { "x-token": x }, body: random(2000) as BodyInit })).status).toBe(200);
    expect(next.db.query("SELECT COUNT(*) n FROM envelope WHERE door = 0").get()).toEqual({ n: 3 + 2 * i });
    next.stop();
  }
  const older = new Database(path);
  older.exec("PRAGMA user_version = 2");
  older.close();
  await expect(startServer({ db: path, web: false })).rejects.toThrow("eski bir deneme");
});
