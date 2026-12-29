// Uygulaması değiştirilmiş, kötü niyetli bir arkadaş ya da grup üyesi ne yollarsa yollasın hesap çalışmaya devam eder.
import { afterAll, expect, test } from "bun:test";
import { type Message, b64, createPhrase, deriveKeys, newId, random } from "../src/crypto";
import { exportData } from "../src/export";
import * as G from "../src/groups";
import * as J from "../src/jobs";
import * as F from "../src/follow";
import * as P from "../src/posts";
import * as S from "../src/state";
import { priceText } from "../src/wallet";
import { breakUp, settle, texts, world } from "./world";

const { srv, user, befriend, forge } = await world();
afterAll(() => srv.stop());

/* Sunucusuz denemeler: hazır bir hesap ve uydurma kişiler. */
const k = deriveKeys(createPhrase());
const person = (name: string) => ({ sign: b64(random(32)), box: b64(random(32)), mb: b64(random(32)), token: b64(random(16)), name });
const friend = (s: S.State, name: string) => {
  const p = person(name);
  s.contacts[p.sign] = { ...p, u: 1, follow: "on", fan: "on", reqId: newId(), askId: newId(), followTs: 0, fanTs: 0, infoTs: 0 };
  return p;
};
const from = (sign: string) => (t: string, b: unknown, ts = Date.now()): Message => ({ id: newId(), t, ts, from: sign, to: k.id, b: b as Message["b"] });
const size = (s: S.State) => JSON.stringify(s).length;

test("kalabalık gruba topluca katılım hesabı doldurmaz; üye başına tek ve en yeni bilgi gider", () => {
  const s = S.newState("Sahip");
  const g = G.createGroup(s, k, { name: "Mahalle", about: "", rule: { kind: "free" } });
  s.groups[g]!.members.push(...Array.from({ length: 79 }, (_, i) => person(`Üye ${i}`)));
  for (let i = 0; i < 25; i++) {
    const { name, ...card } = person(`Yeni ${i}`);
    S.apply(s, k, from(card.sign)("gjoin", { g, card, name }));
  }
  const infos = () => S.live(s.outbox).filter(([, o]) => o.msg.t === "ginfo").map(([, o]) => o);
  expect(s.groups[g]!.members).toHaveLength(G.MAX_MEMBERS);
  expect(infos()).toHaveLength(G.MAX_MEMBERS - 1);
  expect(size(s)).toBeLessThan(120_000);
  const [first] = infos();
  expect(S.fill(s, k, first!)!.b).toMatchObject({ g, total: 100, rev: s.groups[g]!.rev });
  // Çıkarılana bekleyen bilgi gitmez
  G.removeMember(s, k, g, first!.card.sign);
  expect(S.fill(s, k, first!)).toBeUndefined();
  // Adını durmadan değiştiren üye en çok dakikada bir duyuru yaptırır
  s.outbox = {};
  const noisy = s.groups[g]!.members[5]!.sign;
  for (let i = 0; i < 50; i++) S.apply(s, k, from(noisy)("gname", { g, name: `Ad ${i}` }));
  expect(infos()).toHaveLength(0);
  S.prune(s, Date.now() + 61_000);
  expect(infos()).toHaveLength(98);
  expect((S.fill(s, k, infos()[0]!)!.b as any).members[5].name).toBe("Ad 49");
});

test("aynı anda katılan herkes sabit paylaşımı alır; çıkarılıp geri alınan üye kalır", async () => {
  const [a, b, c, d] = await Promise.all(["Ada", "Bora", "Cem", "Defne"].map((n) => user(n)));
  const g = await a!.mutate((s, key) => G.createGroup(s, key, { name: "Kulüp", about: "", rule: { kind: "free" } }));
  const post = await a!.mutate((s, key) => P.addPost(s, key, { text: "kurallar", days: 0, group: g }));
  await a!.mutate((s, key) => G.pinPost(s, key, post, true));
  const link = G.decodeGroupLink(G.groupLink(a!.state, a!.keys, g));
  for (const x of [b!, c!, d!]) {
    await x.mutate((s, key) => G.askToJoin(s, key, link));
    await x.flush();
  }
  await settle(a!, b!, c!, d!);
  for (const x of [b!, c!, d!]) expect([x.state.groups[g]!.status, x.state.groups[g]!.total, ...texts(x)]).toEqual(["member", 4, "kurallar"]);

  // Sahibi bağlantısızken adı değiştirip Bora'yı çıkardı; haberi olmayan Bora ayrılıp yeniden katıldı. Son hali üyelik olmalı
  a!.flush = async () => {};
  await a!.mutate((s, key) => G.editGroup(s, key, g, { name: "Yeni ad", about: "", rule: { kind: "free" } }));
  await a!.mutate((s, key) => G.removeMember(s, key, g, b!.keys.id));
  await b!.mutate((s, key) => G.leaveGroup(s, key, g));
  await b!.mutate((s, key) => G.askToJoin(s, key, link));
  await b!.flush();
  await a!.sync();
  delete (a as Partial<typeof a>)!.flush;
  await settle(a!, b!);
  expect(b!.state.groups[g]).toMatchObject({ status: "member", name: "Yeni ad" });
  expect(texts(b!)).toEqual(["kurallar"]);
});

test("istek yağmuru birikmez, dolu gruba onayla da girilmez", () => {
  const s = S.newState("Sahip");
  const g = G.createGroup(s, k, { name: "Kulüp", about: "", rule: { kind: "invite" } });
  for (let i = 0; i < 230; i++) {
    const { name, ...card } = person(`Yabancı ${i}`);
    S.apply(s, k, from(card.sign)("gjoin", { g, card, name }));
    S.apply(s, k, from(card.sign)("request", { card, name, inv: s.token.v }));
  }
  expect(S.live(s.joins)).toHaveLength(200);
  expect(S.live(s.contacts)).toHaveLength(200);
  expect(S.live(s.outbox).filter(([, o]) => o.msg.t === "gno")).toHaveLength(30);
  const waiting = S.live(s.joins).map(([, j]) => j.card.sign);
  for (const p of waiting.slice(0, G.MAX_MEMBERS - 1)) G.approveJoin(s, k, g, p);
  expect(() => G.approveJoin(s, k, g, waiting.at(-1)!)).toThrow("dolu");
  expect(s.groups[g]!.members).toHaveLength(G.MAX_MEMBERS);
});

test("silinmiş kayıtların izleri hesabı doldurursa içerik değil, eski izler gider", () => {
  const s = S.newState("Ada");
  const good = friend(s, "Bora");
  S.apply(s, k, from(good.sign)("dm", { text: "kalsın", days: 0 }));
  for (let i = 0; i < 5000; i++) S.tomb(s.dms, newId(), Date.now());
  expect(S.serialize(s, 100_000).length).toBeLessThanOrEqual(100_000);
  expect(S.live(s.dms)).toHaveLength(1);
});

test("mesaj yağdıran hesabı kilitleyemez, başkalarının yazdıklarını sildiremez; engelleyince yükü kalkar", () => {
  const s = S.newState("Ada");
  const [good, bad] = [friend(s, "Bora"), friend(s, "Mal")];
  const post = P.addPost(s, k, { text: "benim", days: 0 });
  const job = J.saveJob(s, k, { title: "İş", text: "", price: "1 TL", days: 1, fans: true, groups: [] });
  J.spread(s, k);
  S.apply(s, k, from(good.sign)("dm", { text: "eski ama değerli", days: 0 }, Date.now() - S.DAY));
  const evil = from(bad.sign);
  for (let i = 0; i < 300; i++) {
    S.apply(s, k, evil("dm", { text: "x".repeat(900), days: 0 }));
    S.apply(s, k, evil("reply", { post, text: "x".repeat(900) }));
    S.apply(s, k, evil("ginvite", { g: newId(), name: "x", about: "x".repeat(300) }));
    const ask = evil("jask", { j: job, text: "x".repeat(900) });
    S.apply(s, k, ask);
    for (const t of ["paid", "fix", "end"]) S.apply(s, k, evil("jstep", { o: ask.id, t, text: "x".repeat(900) }));
  }
  expect(S.live(s.groups).length).toBeLessThanOrEqual(20);
  const before = size(s);
  expect(before).toBeGreaterThan(1_000_000);
  expect(S.serialize(s, 100_000).length).toBeLessThanOrEqual(100_000);
  expect(S.live(s.dms).some(([, d]) => d.text === "eski ama değerli")).toBe(true);
  expect(S.get(s.posts, post) && S.get(s.jobs, job)).toBeDefined();
  // Sınıra gelmeden engellenirse ondan geriye mesaj da silinme izi de kalmaz
  for (let i = 0; i < 300; i++) S.apply(s, k, evil("dm", { text: "x".repeat(900), days: 0 }));
  const flooded = Object.keys(s.dms).length;
  F.block(s, k, bad.sign, "Mal");
  expect(flooded - Object.keys(s.dms).length).toBeGreaterThanOrEqual(300);
  S.apply(s, k, evil("dm", { text: "yine ben", days: 0 }));
  expect(S.live(s.dms)).toHaveLength(1);
});

test("izinsiz ya da yeniden oynatılan mesajlar işlemez", async () => {
  const [a, b] = [await user("Ada"), await user("Bora")];
  await befriend(a, b);
  const g = await b.mutate((s, key) => G.createGroup(s, key, { name: "Kulüp", about: "", rule: { kind: "invite" } }));
  await b.mutate((s, key) => G.inviteToGroup(s, g, a.keys.id));
  await settle(b, a);
  // Davet kabul edilmeden üye yapılamaz
  const info = { g, rev: 9, name: "Zorla", rule: { kind: "free" }, total: 2, members: [{ ...S.myCard(b.state, b.keys), name: "Bora" }, { ...S.myCard(a.state, a.keys), name: "Ada" }] };
  await forge(b, a, "ginfo", info);
  await settle(a);
  expect(a.state.groups[g]!.status).toBe("invited");
  await a.mutate((s, key) => G.answerInvite(s, key, g));
  await settle(b, a);
  expect(a.state.groups[g]!.status).toBe("member");

  // Kısaltılmış süre, eski mesaj yeniden oynatılarak uzatılamaz
  const id = await b.mutate((s, key) => P.addPost(s, key, { text: "bir günlük", days: 7 }));
  const old = Date.now();
  await b.mutate((s, key) => P.setPostDays(s, key, id, 1));
  await settle(b, a);
  await forge(b, a, "expire", { id, exp: 0 }, { ts: old });
  await settle(a);
  expect(S.get(a.state.posts, id)!.exp).toBe(S.get(b.state.posts, id)!.exp);

  // Arkadaşlık bitip yeniden kurulunca öncekinin zarfları işlemez
  await a.mutate((s) => breakUp(s, b.keys.id));
  await settle(a, b);
  await befriend(a, b);
  a.state.contacts[b.keys.id]!.followTs = Date.now() + 2 * 3_600_000;
  await forge(b, a, "dm", { text: "eski", days: 7 });
  await settle(a);
  expect(S.live(a.state.dms)).toEqual([]);
});

test("birikenler tek kayıtla alınır; gönderim sürerken yapılan değişiklik de ulaşır", async () => {
  const [a, b] = [await user("Ada"), await user("Bora")];
  await befriend(a, b);
  const mb = b64(a.keys.mailbox.publicKey);
  const version = () => srv.db.query<{ version: number }, [string]>("SELECT version FROM vault WHERE mb = ?").get(mb)!.version;
  for (let i = 0; i < 230; i++) await forge(b, a, "dm", { text: `m${i}`, days: 7 });
  const before = version();
  await a.sync();
  expect(S.live(a.state.dms)).toHaveLength(230);
  expect(version()).toBe(before + 1);
  expect(srv.db.query("SELECT 1 FROM envelope WHERE mb = ?").all(mb)).toHaveLength(0);

  const rule = { kind: "invite" as const };
  const g = await a.mutate((s, key) => G.createGroup(s, key, { name: "Sıfır", about: "", rule }));
  await a.mutate((s, key) => G.inviteToGroup(s, g, b.keys.id));
  await settle(a, b);
  await b.mutate((s, key) => G.answerInvite(s, key, g));
  await settle(b, a, b);
  a.jitter = 60;
  for (const name of ["Bir", "İki", "Üç"]) {
    await a.mutate((s, key) => G.editGroup(s, key, g, { name, about: "", rule }));
    await Bun.sleep(4);
  }
  await a.flush();
  await settle(b);
  expect(b.state.groups[g]!.name).toBe("Üç");
  expect(S.live(a.state.outbox)).toEqual([]);

  // Gönderilenler "bitti" diye kaydedilirken araya giren değişiklik de kaybolmaz
  const edit = (name: string) => G.editGroup(a.state, a.keys, g, { name, about: "", rule });
  const hook = a as unknown as { exclusive?: (fn: () => Promise<void>) => Promise<void> };
  const real = hook.exclusive!.bind(a);
  hook.exclusive = (fn) => (delete hook.exclusive, edit("Beş"), real(fn));
  edit("Dört");
  await a.flush();
  await a.flush();
  await settle(b);
  expect(b.state.groups[g]!.name).toBe("Beş");
});

/** Tekrarlanabilir rastgelelik: hata çıkarsa aynı tohumla yeniden görülür. */
const dice = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};

/** Her mesaj türünün okunan alanları. */
const KINDS: Record<string, string> = {
  request: "card name inv fan", me: "at re fan fol name photo token page open show phone bell", token: "token", bye: "re", hi: "",
  note: "k on post id re text name card", post: "text exp img bg group at tk sig name of", delete: "id", expire: "id exp sig", seen: "on", read: "id", react: "post on", reply: "post text",
  dm: "text days img once", undm: "id", opened: "id", ginvite: "g name about cover photo", gjoin: "g card name", gpay: "g note hash sig",
  gleave: "g", gname: "g name", greport: "g post why", ginfo: "g rev name about cover photo rule solo pin total members",
  goffer: "g name about cover photo rule", gno: "g reason", job: "j rev title text price days img fans groups refs", jobdel: "j g",
  jask: "j text", jstep: "o t text img re terms ref", bilinmeyen: "g id", __proto__x: "id",
};

test("bozuk mesajlar hesabı ve ekranda gösterilenleri bozmaz", async () => {
  const [a, b] = [await user("Ada"), await user("Bora")];
  await befriend(a, b);
  const rule = { kind: "free" as const };
  const mine = await a.mutate((s, k) => G.createGroup(s, k, { name: "Benim", about: "", rule }));
  const theirs = await b.mutate((s, k) => G.createGroup(s, k, { name: "Onun", about: "", rule }));
  await b.mutate((s, k) => G.askToJoin(s, k, G.decodeGroupLink(G.groupLink(a.state, a.keys, mine))));
  await a.mutate((s, k) => G.askToJoin(s, k, G.decodeGroupLink(G.groupLink(b.state, b.keys, theirs))));
  await settle(a, b);
  const them = b.keys.id;
  const work = { title: "İş", text: "", price: "1 TL", days: 1, fans: true, groups: [mine, theirs] };
  const [sells, buys] = [await a.mutate((s, k) => J.saveJob(s, k, work)), await b.mutate((s, k) => J.saveJob(s, k, work))];
  await a.mutate((s, k) => P.addPost(s, k, { text: "arkadaşlara", days: 0 }));
  await a.mutate((s, k) => P.addPost(s, k, { text: "gruba", days: 0, group: mine }));
  await b.mutate((s, k) => P.addPost(s, k, { text: "onun grubuna", days: 0, group: theirs }));
  await a.mutate((s) => S.sendDm(s, b.keys.id, "selam"));
  await settle(a, b);
  await a.mutate((s) => J.askFor(s, buys, "isterim"));
  await b.mutate((s) => J.askFor(s, sells, "ben de"));
  await settle(a, b);
  // Yarım kalmış haller: yanıt bekleyen istek, ödeme bekleyen grup, bir kez açılan fotoğraf
  const paid = await a.mutate((s, k) => G.createGroup(s, k, { name: "Ücretli", about: "", rule: { kind: "fee", price: "5 TL", how: "elden" } }));
  await b.mutate((s, k) => G.askToJoin(s, k, G.decodeGroupLink(G.groupLink(a.state, a.keys, paid))));
  const photo = { id: "A".repeat(22), key: "A".repeat(43), w: 10, h: 10, del: "A".repeat(22) };
  await a.mutate((s) => S.sendDm(s, them, "", photo, true));
  await b.mutate((s) => S.sendDm(s, a.keys.id, "", photo, true));
  await settle(a, b);
  const other = await b.mutate((s, k) => G.createGroup(s, k, { name: "Üçüncü", about: "", rule }));
  await a.mutate((s, k) => G.askToJoin(s, k, G.decodeGroupLink(G.groupLink(b.state, b.keys, other))));
  expect(S.live(a.state.orders)).toHaveLength(2);
  expect(a.state.groups[theirs]!.status).toBe("member");

  const start = JSON.stringify(a.state);
  const terms = { work: "x", price: "1", due: "2027-01-01", plan: "after", fixes: 1, how: "" };
  const card = S.myCard(b.state, b.keys);
  const members = [{ ...S.myCard(a.state, a.keys), name: "Ada" }, { ...card, name: "Bora" }];
  const errors = new Set<string>();
  const seen = new Set<string>();
  for (let seed = 1; seed <= 4000; seed++) {
    const r = dice(seed);
    const pick = <T>(list: readonly T[]) => list[Math.floor(r() * list.length)]!;
    const s: S.State = JSON.parse(start);
    if (r() < 0.2) Object.assign(s.contacts[them]!, { follow: pick(["asked", "on", undefined]), fan: pick(["asked", "on"]) });
    const ids = [s.posts, s.dms, s.groups, s.jobs, s.orders, s.steps, s.replies].flatMap((m) => Object.keys(m));
    const fine: Record<string, () => unknown> = {
      g: () => pick([mine, theirs, paid, other]), id: () => pick(ids), post: () => pick(Object.keys(s.posts)), group: () => pick([mine, theirs, undefined]), j: () => pick([sells, buys]),
      o: () => pick(Object.keys(s.orders)), re: () => pick([...ids, s.contacts[them]!.reqId]), t: () => pick(["offer", "yes", "no", "paid", "got", "give", "fix", "done", "say", "end", "ref"]),
      rev: () => Math.floor(r() * 1e6), rule: () => pick([{ kind: "free" }, { kind: "fee", price: "5", how: "x" }, { kind: "paid", price: { asset: "yok", amount: "5", address: "x" } }]),
      members: () => members, total: () => 2, solo: () => false, card: () => card, exp: () => 0, days: () => 7, at: () => Date.now(), terms: () => terms, groups: () => [mine, theirs], refs: () => [],
      fans: () => true, fan: () => r() < 0.8, fol: () => r() < 0.8, k: () => pick(["like", "say", "share", "answer"]), page: () => ({ id: card.sign, key: card.box }), tk: () => card.box, on: () => true, once: () => true, token: () => card.token, bell: () => card.token, inv: () => s.token.v, cover: () => "ebru:gul:1", hash: () => "a".repeat(64), sig: () => "A".repeat(86),
    };
    const junk = (depth = 0): unknown => pick<() => unknown>([
      () => pick(["", " ", "x", "9999-99-99", "photo", "__proto__", "constructor", "\u202e\u0000", "🙂".repeat(50), "a".repeat(9000)]),
      () => pick([0, -1, 1.5, 1e300, -1e300, Date.now() + 1e7]), () => pick([true, false, null, undefined]), () => pick(ids),
      () => ({ toString: 1, valueOf: 1 }), () => ({ kind: "paid", price: junk(depth + 1) }), () => ({ ...terms, due: junk(depth + 1), fixes: junk(depth + 1) }),
      () => ({ id: "A".repeat(22), key: "A".repeat(43), w: pick([1, 4096, 1e9]), h: 1 }), () => ({ by: junk(depth + 1), at: 1e300, title: "t", text: "x", sig: "A".repeat(86) }),
      () => (depth > 2 ? null : Array.from({ length: 1 + Math.floor(r() * 3) }, () => junk(depth + 1))), () => ({ ...card, sign: junk(depth + 1) }),
    ])();
    for (let i = 0; i < 8; i++) {
      const t = pick(Object.keys(KINDS));
      const b = Object.fromEntries(KINDS[t]!.split(" ").filter(Boolean).map((f) => [f, r() < 0.75 ? (fine[f] ?? (() => "metin"))() : junk()]));
      const m: Message = { id: r() < 0.95 ? b64(Uint8Array.from({ length: 16 }, () => Math.floor(r() * 256))) : pick(ids), t, ts: Date.now() + Math.floor((r() - 0.5) * 1e9), from: them, to: a.keys.id, b };
      const before = JSON.stringify(s);
      try {
        S.apply(s, a.keys, JSON.parse(JSON.stringify(m)));
      } catch (e) {
        errors.add(`${t}: ${e}`);
      }
      if (JSON.stringify(s) !== before) seen.add(t);
    }
    // Ekranların kullandığı hesaplar
    try {
      for (const [id, o] of S.live(s.orders)) void J.myTurn(o, J.dealOf(s, id));
      for (const [id, g] of S.live(s.groups)) void (g.rule.kind === "paid" ? priceText(g.rule.price) : G.memberOf(s, id, a.keys.id));
      void [J.waitingOrders(s), J.shelf(s), J.ownJobs(s), S.freshIn(s, a.keys, mine), S.unread(s, them)];
      exportData(s, a.keys.id);
      S.prune(s);
      JSON.parse(S.serialize(S.merge(s, JSON.parse(start)), seed % 2 ? undefined : 12_000));
    } catch (e) {
      errors.add(`ekran: ${e}`);
    }
  }
  // Her tür en az bir kez gerçekten işlenmiş olmalı; yoksa bu test bir şey ölçmüyordur.
  expect(Object.keys(KINDS).filter((t) => !seen.has(t))).toEqual(["bilinmeyen", "__proto__x"]);
  expect([...errors]).toEqual([]);
});

test("bir adres sunucuyu tüketemez: okumaya yer çok, hesap açmaya azdır; başka adres etkilenmez", async () => {
  const w = await world({ rateLimit: undefined, trustProxy: true });
  let opened = 0;
  while (opened < 20 && (await w.user(`Kişi ${opened}`).then(() => true, () => false))) opened++;
  expect(opened).toBeGreaterThan(3);
  expect(opened).toBeLessThan(10);
  const read = async (ip: string) => (await fetch(`${w.srv.url}/api/config`, { headers: { "x-forwarded-for": ip } })).status;
  for (let i = 0; i < 15; i++) expect(new Set(await Promise.all(Array.from({ length: 200 }, () => read("10.0.0.1"))))).toEqual(new Set([200]));
  expect(await read("10.0.0.1")).toBe(429);
  expect(await read("10.0.0.2")).toBe(200);
  await w.srv.stop();
});
