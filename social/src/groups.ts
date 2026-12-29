// Özel gruplar. Üyelik kararını grubun sahibinin uygulaması verir; sunucu grubun varlığını bile bilmez.
import { type Card, type Keys, type Message, b64, decodeInvite, encodeInvite, fromUtf8, isCard, isToken, newId, unb64, utf8 } from "./crypto";
import {
  DAY, MAX_NAME, MAX_POST, type State, bgFrom, cardOf, clean, get, imageFrom, live, myCard, queue, tick, tomb, validExp,
} from "./state";
import type { Price } from "./wallet";

export const MAX_MEMBERS = 100;
export const MAX_ABOUT = 300;

/** free: isteyen girer. paid: ödeyen girer. invite: sahibi davet eder ya da onaylar. */
export type Rule = { kind: "free" } | { kind: "invite" } | { kind: "paid"; price: Price };
export interface Member extends Card {
  name: string;
}
export interface Group {
  u: number;
  del?: true;
  name: string;
  about: string;
  owner: string;
  /** Sahibinin kartı; üyeliğe girmeden önce ona ulaşmak için. */
  card: Card;
  rule: Rule;
  rev: number;
  members: Member[];
  status: "owner" | "member" | "invited" | "asked" | "offer" | "paying" | "closed";
  reason?: string;
}
export interface Join {
  u: number;
  del?: true;
  card: Card;
  name: string;
  status: "invited" | "wait" | "offered" | "check";
  price?: Price;
  pay?: { hash: string; sig: string };
}

const ID = /^[A-Za-z0-9_-]{22}$/;

/** Üyesi (ya da sahibi) olduğumuz grup. */
export function memberOf(s: State, id: string, person: string): Group | undefined {
  const g = get(s.groups, id);
  return g && (g.status === "owner" || g.status === "member") && g.members.some((m) => m.sign === person) ? g : undefined;
}
export function peersOf(s: State): Map<string, Member> {
  const out = new Map<string, Member>();
  for (const [, g] of live(s.groups)) if (g.status === "owner" || g.status === "member") for (const m of g.members) out.set(m.sign, m);
  return out;
}
export const nameIn = (s: State, group: string, person: string) => get(s.groups, group)?.members.find((m) => m.sign === person)?.name;

/* ---------- Bağlantı ---------- */

export const groupLink = (s: State, k: Keys, id: string) =>
  b64(utf8(JSON.stringify({ v: 1, g: id, n: s.groups[id]!.name, c: encodeInvite(myCard(s, k)) })));

export function decodeGroupLink(text: string): { id: string; name: string; card: Card } {
  try {
    const { v, g, n, c } = JSON.parse(fromUtf8(unb64((text.split("#grup=").pop() ?? "").trim())));
    if (v !== 1 || !ID.test(g)) throw new Error();
    return { id: g, name: clean(n, MAX_NAME) || "Grup", card: decodeInvite(c) };
  } catch {
    throw new Error("Grup bağlantısı eksik ya da hatalı.");
  }
}

/* ---------- Sahibin işlemleri ---------- */

function checkRule(rule: Rule) {
  if (rule.kind === "paid" && !(BigInt(rule.price.amount) > 0n && rule.price.address)) throw new Error("Giriş ücretini yaz.");
}

export function createGroup(s: State, k: Keys, o: { name: string; about: string; rule: Rule }): string {
  const name = clean(o.name, MAX_NAME);
  if (!name) throw new Error("Gruba bir ad ver.");
  checkRule(o.rule);
  const id = newId();
  const card = myCard(s, k);
  s.groups[id] = {
    u: tick(), name, about: clean(o.about, MAX_ABOUT), owner: k.id, card, rule: o.rule, rev: 1, status: "owner", members: [{ ...card, name: s.me.name }],
  };
  return id;
}

const owned = (s: State, id: string) => {
  const g = get(s.groups, id);
  return g?.status === "owner" ? g : undefined;
};

/** Grubun son halini tüm üyelere yollar. */
function publish(s: State, k: Keys, id: string, patch: Partial<Group>) {
  const old = s.groups[id]!;
  const members = (patch.members ?? old.members).map((m) => {
    if (m.sign === k.id) return { ...myCard(s, k), name: s.me.name };
    const { sign, box, mb, token } = cardOf(s, m.sign) ?? m;
    return { sign, box, mb, token, name: m.name };
  });
  const g: Group = { ...old, ...patch, members, u: tick(), rev: old.rev + 1 };
  s.groups[id] = g;
  const info = { g: id, rev: g.rev, name: g.name, about: g.about, rule: g.rule, members };
  for (const m of members) if (m.sign !== k.id) queue(s, m, "ginfo", info);
}

export function editGroup(s: State, k: Keys, id: string, o: { name: string; about: string; rule: Rule }) {
  const name = clean(o.name, MAX_NAME);
  if (!owned(s, id) || !name) throw new Error("Gruba bir ad ver.");
  checkRule(o.rule);
  publish(s, k, id, { name, about: clean(o.about, MAX_ABOUT), rule: o.rule });
}

export function inviteToGroup(s: State, k: Keys, id: string, friend: string) {
  const g = owned(s, id);
  const c = get(s.contacts, friend);
  if (!g || c?.status !== "active" || g.members.some((m) => m.sign === friend)) return;
  const { sign, box, mb, token, name } = c;
  s.joins[`${id}.${friend}`] = { u: tick(), card: { sign, box, mb, token }, name, status: "invited" };
  queue(s, c, "ginvite", { g: id, name: g.name, about: g.about });
}

function admit(s: State, k: Keys, id: string, person: string) {
  const g = owned(s, id);
  const j = get(s.joins, `${id}.${person}`);
  if (!g || !j) return;
  tomb(s.joins, `${id}.${person}`, tick());
  publish(s, k, id, { members: [...g.members.filter((m) => m.sign !== person), { ...j.card, name: j.name }] });
}
export const approveJoin = admit;

export function rejectJoin(s: State, id: string, person: string, reason = "denied") {
  const j = get(s.joins, `${id}.${person}`);
  if (!j) return;
  tomb(s.joins, `${id}.${person}`, tick());
  queue(s, j.card, "gno", { g: id, reason });
}

function dropGroupContent(s: State, id: string, person?: string) {
  const now = tick();
  for (const [pid, p] of live(s.posts)) if (p.group === id && (!person || p.from === person)) tomb(s.posts, pid, now);
  for (const [rid, r] of live(s.replies)) if (person && r.group === id && r.peer === person) tomb(s.replies, rid, now);
}

export function removeMember(s: State, k: Keys, id: string, person: string) {
  const g = owned(s, id);
  const m = g?.members.find((x) => x.sign === person);
  if (!g || !m || person === k.id) return;
  queue(s, cardOf(s, person) ?? m, "gno", { g: id, reason: "removed" });
  publish(s, k, id, { members: g.members.filter((x) => x.sign !== person) });
  dropGroupContent(s, id, person);
}

/** Üye ayrılır; sahibi ayrılırsa grup herkes için kapanır. */
export function leaveGroup(s: State, k: Keys, id: string) {
  const g = get(s.groups, id);
  if (!g) return;
  if (g.status === "owner") {
    for (const m of g.members) if (m.sign !== k.id) queue(s, cardOf(s, m.sign) ?? m, "gno", { g: id, reason: "gone" });
    for (const [key, j] of live(s.joins)) if (key.startsWith(`${id}.`)) queue(s, j.card, "gno", { g: id, reason: "gone" }), tomb(s.joins, key, tick());
  } else if (g.status !== "closed") queue(s, cardOf(s, g.owner) ?? g.card, "gleave", { g: id });
  dropGroupContent(s, id);
  tomb(s.groups, id, tick());
}

/** Engellenen kişiyle ortak grup bağlarını koparır. */
export function cutTies(s: State, k: Keys, person: string) {
  for (const [id, g] of live(s.groups)) {
    if (g.owner === person) leaveGroup(s, k, id);
    else if (g.status === "owner") rejectJoin(s, id, person), removeMember(s, k, id, person);
    dropGroupContent(s, id, person);
  }
}

/** Paylaşımı grubun sahibine bildirir. */
export function reportPost(s: State, postId: string, why: string) {
  const p = get(s.posts, postId);
  const g = p?.group ? get(s.groups, p.group) : undefined;
  if (g?.status === "member") queue(s, cardOf(s, g.owner) ?? g.card, "greport", { g: p!.group, post: postId, why: clean(why, MAX_ABOUT) });
}
export const closeReports = (s: State, postId: string) => {
  for (const [key, r] of live(s.reports)) if (r.post === postId) tomb(s.reports, key, tick());
};

/** Hesap silinirken. */
export const leaveAll = (s: State) => {
  for (const [id, g] of live(s.groups)) leaveGroup(s, { id: g.status === "owner" ? g.owner : "" } as Keys, id);
};

/* ---------- Ödeme ---------- */

export const payText = (group: string, person: string, hash: string) => `${group}\n${person}\n${hash}`;

export interface PaymentCheck {
  key: string;
  price: Price;
  hash: string;
  sig: string;
  text: string;
  expired: boolean;
}
export const paymentsToCheck = (s: State): PaymentCheck[] =>
  live(s.joins).flatMap(([key, j]) =>
    j.status === "check" && j.pay && j.price
      ? [{ key, price: j.price, ...j.pay, text: payText(key.split(".")[0]!, j.card.sign, j.pay.hash), expired: j.u < Date.now() - 2 * DAY }]
      : [],
  );

export function applyVerdict(s: State, k: Keys, key: string, ok: boolean) {
  const [id, person] = key.split(".") as [string, string];
  const j = get(s.joins, key);
  if (j?.status !== "check" || !j.pay || !j.price) return;
  if (!ok || get(s.paid, j.pay.hash)) return rejectJoin(s, id, person, "pay");
  s.paid[j.pay.hash] = { u: tick(), group: id, from: person, asset: j.price.asset, amount: j.price.amount };
  admit(s, k, id, person);
}

/** Gruptan kazanılan toplam, para birimine göre. */
export function earnings(s: State, id: string): [string, bigint][] {
  const sum = new Map<string, bigint>();
  for (const [, p] of live(s.paid)) if (p.group === id) sum.set(p.asset, (sum.get(p.asset) ?? 0n) + BigInt(p.amount));
  return [...sum];
}

/* ---------- Katılanın işlemleri ---------- */

export function askToJoin(s: State, k: Keys, target: { id: string; name: string; card: Card }) {
  const old = get(s.groups, target.id);
  if (target.card.sign === k.id) throw new Error("Bu senin kendi grubun.");
  if (old?.status === "member") throw new Error("Bu gruba zaten üyesin.");
  if (old?.status === "paying") throw new Error("Ödemen kontrol ediliyor. Lütfen bekle.");
  s.groups[target.id] = {
    u: tick(), name: target.name, about: old?.about ?? "", owner: target.card.sign, card: target.card, rule: { kind: "free" }, rev: 0, members: [], status: "asked",
  };
  queue(s, cardOf(s, target.card.sign) ?? target.card, "gjoin", { g: target.id, card: myCard(s, k), name: s.me.name });
}
export function answerInvite(s: State, k: Keys, id: string) {
  const g = get(s.groups, id);
  if (g?.status === "invited") askToJoin(s, k, { id, name: g.name, card: cardOf(s, g.owner) ?? g.card });
}

/** Ödeme imzalandı, yayınlanmak üzere: sahibine bildir. */
export function markPaid(s: State, id: string, hash: string, sig: string) {
  const g = get(s.groups, id);
  if (g?.status !== "offer") throw new Error("Bu grubun teklifi artık geçerli değil.");
  s.groups[id] = { ...g, u: tick(), status: "paying" };
  queue(s, cardOf(s, g.owner) ?? g.card, "gpay", { g: id, hash, sig });
}
export function undoPaid(s: State, id: string) {
  const g = get(s.groups, id);
  if (g?.status === "paying") s.groups[id] = { ...g, u: tick(), status: "offer" };
}

/* ---------- Gelen mesajlar ---------- */

const isRule = (r: any): r is Rule =>
  r?.kind === "free" || r?.kind === "invite" ||
  (r?.kind === "paid" && [r.price?.asset, r.price?.amount, r.price?.address].every((x) => typeof x === "string" && x.length < 120) && /^\d{1,40}$/.test(r.price.amount));

/** Grupla ilgili mesajı işler; ilgisizse false döner. */
export function applyGroup(s: State, k: Keys, m: Message, now: number): boolean {
  const { from, b } = m;
  const ts = Math.min(m.ts, now);

  if (m.t === "token") {
    if (!get(s.contacts, from) && peersOf(s).has(from) && isToken(b.token) && (s.peers[from]?.u ?? 0) < m.ts) s.peers[from] = { u: m.ts, token: b.token };
    return false;
  }

  // Grup içeriği: hem gönderen hem biz üye olmalıyız.
  const about = typeof b.post === "string" ? b.post : typeof b.id === "string" ? b.id : "";
  const target = get(s.posts, about);
  const gid = m.t === "post" ? b.group : target?.group;
  if (["post", "delete", "expire", "react", "reply"].includes(m.t) && typeof gid === "string") {
    if (!ID.test(gid) || !memberOf(s, gid, k.id) || !memberOf(s, gid, from)) return true;
    if (m.t === "post") {
      const text = clean(b.text, MAX_POST);
      const img = imageFrom(b.img);
      if (!Object.hasOwn(s.posts, m.id) && (text || img) && validExp(b.exp, now)) s.posts[m.id] = { u: now, from, ts, text, img, bg: bgFrom(b.bg), exp: b.exp, group: gid };
    } else if (m.t === "delete") {
      // Grubun sahibi kurallara uymayan paylaşımı da kaldırabilir.
      if (target!.from === from || get(s.groups, gid)?.owner === from) tomb(s.posts, about, now);
    } else if (m.t === "expire") {
      if (target!.from === from && validExp(b.exp, now)) s.posts[about] = { ...target!, u: Math.max(now, target!.u + 1), exp: b.exp };
    } else if (m.t === "react") {
      const key = `${about}.${from}`;
      if ((s.reacts[key]?.u ?? 0) < m.ts) s.reacts[key] = { u: m.ts, post: about, from, on: b.on === true };
    } else {
      const text = clean(b.text, MAX_POST);
      if (text && !Object.hasOwn(s.replies, m.id)) s.replies[m.id] = { u: now, post: about, peer: from, mine: false, ts, text, group: gid };
    }
    return true;
  }

  if (!["ginvite", "gjoin", "gpay", "gleave", "gname", "greport", "ginfo", "goffer", "gno"].includes(m.t)) return false;
  const id = b.g;
  if (typeof id !== "string" || !ID.test(id)) return true;
  const g = get(s.groups, id);
  const key = `${id}.${from}`;

  if (m.t === "ginvite") {
    const c = get(s.contacts, from);
    if (c?.status !== "active" || (g && g.status !== "closed")) return true;
    const { sign, box, mb, token } = c;
    s.groups[id] = {
      u: now, name: clean(b.name, MAX_NAME) || "Grup", about: clean(b.about, MAX_ABOUT), owner: from, card: { sign, box, mb, token }, rule: { kind: "invite" }, rev: 0, members: [], status: "invited",
    };
    return true;
  }

  /* Sahibine gelenler */
  if (g?.status === "owner") {
    const j = get(s.joins, key);
    if (m.t === "gjoin") {
      if (!isCard(b.card) || b.card.sign !== from || (s.joins[key]?.u ?? 0) >= m.ts && j?.status !== "invited") return true;
      const { sign, box, mb, token } = b.card;
      const card = { sign, box, mb, token };
      const name = clean(b.name, MAX_NAME) || "İsimsiz";
      if (g.members.some((x) => x.sign === from)) publish(s, k, id, {}); // kaydını kaybetmiş üye
      else if (g.members.length >= MAX_MEMBERS) queue(s, card, "gno", { g: id, reason: "full" });
      else if (j?.status === "check") return true;
      else {
        const status = j?.status === "invited" || g.rule.kind === "free" ? "wait" : g.rule.kind === "paid" ? "offered" : "wait";
        s.joins[key] = { u: Math.max(now, (s.joins[key]?.u ?? 0) + 1), card, name, status, price: g.rule.kind === "paid" ? g.rule.price : undefined };
        if (j?.status === "invited" || g.rule.kind === "free") admit(s, k, id, from);
        else if (g.rule.kind === "paid") queue(s, card, "goffer", { g: id, name: g.name, about: g.about, rule: g.rule });
      }
    } else if (m.t === "gpay") {
      if (j?.status === "offered" && typeof b.hash === "string" && /^(0x)?[0-9a-f]{64}$/.test(b.hash) && /^[A-Za-z0-9_-]{80,100}$/.test(b.sig))
        s.joins[key] = { ...j, u: now, status: "check", pay: { hash: b.hash, sig: b.sig } };
    } else if (m.t === "gleave") {
      if (j) tomb(s.joins, key, now);
      if (g.members.some((x) => x.sign === from)) publish(s, k, id, { members: g.members.filter((x) => x.sign !== from) });
    } else if (m.t === "gname") {
      const name = clean(b.name, MAX_NAME);
      if (name && g.members.some((x) => x.sign === from)) publish(s, k, id, { members: g.members.map((x) => (x.sign === from ? { ...x, name } : x)) });
    } else if (m.t === "greport") {
      const p = typeof b.post === "string" ? get(s.posts, b.post) : undefined;
      if (p?.group === id && g.members.some((x) => x.sign === from)) s.reports[`${b.post}.${from}`] = { u: now, group: id, post: b.post, from, why: clean(b.why, MAX_ABOUT) };
    }
    return true;
  }

  /* Sahibinden gelenler */
  if (!g || from !== g.owner) return true;
  const u = Math.max(now, g.u + 1);
  if (m.t === "ginfo") {
    if (!Number.isInteger(b.rev) || b.rev <= g.rev || !isRule(b.rule) || !Array.isArray(b.members) || b.members.length > MAX_MEMBERS * 2) return true;
    const members = (b.members as any[]).filter(isCard).map((x: any) => ({ sign: x.sign, box: x.box, mb: x.mb, token: x.token, name: clean(x.name, MAX_NAME) || "İsimsiz" }));
    if (!members.some((x) => x.sign === k.id)) return true;
    for (const old of g.members) if (!members.some((x) => x.sign === old.sign)) dropGroupContent(s, id, old.sign);
    s.groups[id] = { ...g, u, rev: b.rev, name: clean(b.name, MAX_NAME) || g.name, about: clean(b.about, MAX_ABOUT), rule: b.rule, members, status: "member", reason: undefined };
  } else if (m.t === "goffer") {
    if (g.status === "asked" && isRule(b.rule) && b.rule.kind === "paid")
      s.groups[id] = { ...g, u, name: clean(b.name, MAX_NAME) || g.name, about: clean(b.about, MAX_ABOUT), rule: b.rule, status: "offer" };
  } else if (m.t === "gno") {
    dropGroupContent(s, id);
    s.groups[id] = { ...g, u, members: [], status: "closed", reason: String(b.reason).slice(0, 20) };
  }
  return true;
}
