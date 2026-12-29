// Kötü niyetli bir arkadaş ya da grup sahibi bozuk veri yağdırsa da hesap çalışmaya devam eder.
import { afterAll, expect, test } from "bun:test";
import { type Message, b64 } from "../src/crypto";
import { exportData } from "../src/export";
import * as G from "../src/groups";
import * as J from "../src/jobs";
import * as S from "../src/state";
import { priceText } from "../src/wallet";
import { settle, world } from "./world";

const { srv, user, befriend } = await world();
afterAll(() => srv.stop());

/** Tekrarlanabilir rastgelelik: hata çıkarsa aynı tohumla yeniden görülür. */
const dice = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};

/** Her mesaj türünün okunan alanları. */
const KINDS: Record<string, string> = {
  request: "card name inv", accept: "re token name phone bell", token: "token bell", bye: "", profile: "name phone bell",
  post: "text exp img bg group at", delete: "id", expire: "id exp", seen: "on", read: "id", react: "post on", reply: "post text",
  dm: "text days img once", undm: "id", opened: "id", ginvite: "g name about cover photo", gjoin: "g card name", gpay: "g note hash sig",
  gleave: "g", gname: "g name", greport: "g post why", ginfo: "g rev name about cover photo rule solo pin total members",
  goffer: "g name about cover photo rule", gno: "g reason", job: "j rev title text price days img friends groups refs", jobdel: "j g",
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
  const work = { title: "İş", text: "", price: "1 TL", days: 1, friends: true, groups: [mine, theirs] };
  const [sells, buys] = [await a.mutate((s, k) => J.saveJob(s, k, work)), await b.mutate((s, k) => J.saveJob(s, k, work))];
  await a.mutate((s, k) => S.addPost(s, k, { text: "arkadaşlara", days: 0 }));
  await a.mutate((s, k) => S.addPost(s, k, { text: "gruba", days: 0, group: mine }));
  await b.mutate((s, k) => S.addPost(s, k, { text: "onun grubuna", days: 0, group: theirs }));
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
    if (r() < 0.1) s.contacts[them]!.status = pick(["pending", "incoming"]);
    const ids = [s.posts, s.dms, s.groups, s.jobs, s.orders, s.steps, s.replies].flatMap((m) => Object.keys(m));
    const fine: Record<string, () => unknown> = {
      g: () => pick([mine, theirs, paid, other]), id: () => pick(ids), post: () => pick(Object.keys(s.posts)), group: () => pick([mine, theirs, undefined]), j: () => pick([sells, buys]),
      o: () => pick(Object.keys(s.orders)), re: () => pick([...ids, s.contacts[them]!.reqId]), t: () => pick(["offer", "yes", "no", "paid", "got", "give", "fix", "done", "say", "end", "ref"]),
      rev: () => Math.floor(r() * 1e6), rule: () => pick([{ kind: "free" }, { kind: "fee", price: "5", how: "x" }, { kind: "paid", price: { asset: "yok", amount: "5", address: "x" } }]),
      members: () => members, total: () => 2, solo: () => false, card: () => card, exp: () => 0, days: () => 7, at: () => Date.now(), terms: () => terms, groups: () => [mine, theirs], refs: () => [],
      friends: () => true, on: () => true, once: () => true, token: () => card.token, bell: () => card.token, inv: () => s.token.v, cover: () => "ebru:gul:1", hash: () => "a".repeat(64), sig: () => "A".repeat(86),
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
      JSON.parse(S.serialize(S.merge(s, JSON.parse(start))));
    } catch (e) {
      errors.add(`ekran: ${e}`);
    }
  }
  // Her tür en az bir kez gerçekten işlenmiş olmalı; yoksa bu test bir şey ölçmüyordur.
  expect(Object.keys(KINDS).filter((t) => !seen.has(t))).toEqual(["bilinmeyen", "__proto__x"]);
  expect([...errors]).toEqual([]);
});
