// Özel gruplar. Üyelik kararını grubun sahibinin uygulaması verir; sunucu grubun varlığını bile bilmez.
import { type Card, type Keys, type Message, b64, bare, decodeInvite, encodeInvite, fromUtf8, isCard, isToken, newId, unb64, utf8 } from "./crypto";
import { ebruFor, isCover } from "./look";
import {
  DAY, type ImageRef, MAX_NAME, MAX_POST, type State, bgFrom, cardOf, clean, dropOrphans, expireAt, get, imageFrom, live, myCard, queue, tick, tomb, unqueue, validExp,
} from "./state";
import type { Price } from "./wallet";

export const MAX_MEMBERS = 100;
export const MAX_ABOUT = 300;
export const MAX_NOTE = 120;
/** Aynı kişiden gelip listede duran davet ve kapanmış grup. */
const MAX_INVITES = 20;
/** Onay bekleyen katılım isteği, grup başına. */
const MAX_WAITING = 200;
/** Üyelerin ad değişiklikleri toplanıp en çok bu sıklıkla duyurulur. */
const LATE = 60_000;

/** free: isteyen girer. invite: sahibi davet eder ya da onaylar. fee: havale ya da elden ödenir, sahibi onaylar. paid: kriptoyla ödenir, zincirden doğrulanır. */
export type Rule = { kind: "free" } | { kind: "invite" } | { kind: "fee"; price: string; how: string } | { kind: "paid"; price: Price };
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
  /** `boya.tohum`, "perde" ya da "photo". */
  cover: string;
  photo?: ImageRef;
  /** Yalnızca sahibi paylaşır. Üyeler birbirini görmez, yanıtları yalnızca ona gider. */
  solo?: boolean;
  /** Sahibinin başa sabitlediği paylaşımı. */
  pin?: string;
  /** Üye sayısı. `solo` grupta üyenin elindeki liste yalnızca sahibi ve kendisidir. */
  total: number;
  members: Member[];
  /** Yalnızca sahibinde: üyelere henüz duyurulmamış ilk değişikliğin zamanı. */
  late?: number;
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
  /** Elden ya da havaleyle ödeyenin yazdığı not. */
  note?: string;
}
/** Üyenin gruba kendi bakışı; kimseye gönderilmez. */
export interface Pref {
  u: number;
  del?: true;
  star?: boolean;
  /** Paylaşımları akışta görünmez. */
  quiet?: boolean;
}

const ID = /^[A-Za-z0-9_-]{22}$/;

/** Üyesi (ya da sahibi) olduğumuz grup. */
export function memberOf(s: State, id: string, person: string): Group | undefined {
  const g = get(s.groups, id);
  return g && (g.status === "owner" || g.status === "member") && g.members.some((m) => m.sign === person) ? g : undefined;
}
/** Arkadaş olmasak da yazışabildiğimiz kişiler: ortak grup üyeleri ve birlikte iş yaptıklarımız. */
export function peersOf(s: State): Map<string, Member> {
  const out = new Map<string, Member>();
  for (const [, o] of live(s.orders)) out.set(o.peer, { ...o.card, name: o.name });
  for (const [, g] of live(s.groups)) if (g.status === "owner" || g.status === "member") for (const m of g.members) out.set(m.sign, m);
  return out;
}
export const nameIn = (s: State, group: string, person: string) => get(s.groups, group)?.members.find((m) => m.sign === person)?.name;

/* ---------- Bağlantı ---------- */

/** Bağlantı her zaman sahibine götürür; üye de paylaşabilir. */
export function groupLink(s: State, k: Keys, id: string) {
  const g = s.groups[id]!;
  const card = g.status === "owner" ? myCard(s, k) : (cardOf(s, g.owner) ?? g.card);
  return b64(utf8(JSON.stringify({ v: 1, g: id, n: g.name, c: encodeInvite(card) })));
}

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

export interface GroupDraft {
  name: string;
  about: string;
  rule: Rule;
  cover?: string;
  photo?: ImageRef;
  solo?: boolean;
}
function draftOf(o: GroupDraft) {
  const name = clean(o.name, MAX_NAME);
  if (!name) throw new Error("Gruba bir ad ver.");
  if (o.rule.kind === "paid" && !(BigInt(o.rule.price.amount) > 0n && o.rule.price.address)) throw new Error("Giriş ücretini yaz.");
  if (o.rule.kind === "fee" && !isRule(o.rule)) throw new Error("Giriş ücretini ve nasıl ödeneceğini yaz.");
  return { name, about: clean(o.about, MAX_ABOUT), rule: o.rule, photo: o.cover === "photo" ? o.photo : undefined, solo: o.solo || undefined };
}

export function createGroup(s: State, k: Keys, o: GroupDraft): string {
  const draft = draftOf(o);
  const id = newId();
  const card = myCard(s, k);
  s.groups[id] = { u: tick(), ...draft, cover: coverFrom(o, id), owner: k.id, card, rev: 1, total: 1, status: "owner", members: [{ ...card, name: s.me.name }] };
  return id;
}

const owned = (s: State, id: string) => {
  const g = get(s.groups, id);
  return g?.status === "owner" ? g : undefined;
};

/** Grubu değiştirir ve son halini tüm üyelere yollar. */
function publish(s: State, k: Keys, id: string, patch: Partial<Group>) {
  const old = s.groups[id]!;
  const members = (patch.members ?? old.members).map((m) => {
    if (m.sign === k.id) return { ...myCard(s, k), name: s.me.name };
    return { ...bare(cardOf(s, m.sign) ?? m), name: m.name };
  });
  s.groups[id] = { ...old, ...patch, members, total: members.length, u: tick(), rev: old.rev + 1, late: undefined };
  tellAll(s, id);
}
/** Kutuya yalnızca kime haber verileceği yazılır; kalabalık grupta her üyeye ayrı liste biriktirmek hesabı doldururdu. */
const slotOf = (id: string, person: string) => `${id}.${person}`;
const tell = (s: State, id: string, to: Card) => queue(s, to, "ginfo", { g: id }, newId(), slotOf(id, to.sign));
const tellAll = (s: State, id: string) => {
  const g = s.groups[id]!;
  for (const m of g.members) if (m.sign !== g.owner) tell(s, id, m);
};
/** Üyeye giden grup bilgisi (bkz. state.ts `fill`). */
export function infoFor(s: State, id: string, person: string) {
  const g = owned(s, id);
  const m = g?.members.find((x) => x.sign === person);
  if (!g || !m) return undefined;
  const { rev, rule, solo, pin, total, members } = g;
  return { g: id, rev, ...face(g), rule, solo, pin, total, members: solo ? [members[0], m] : members };
}

/** Bir üyenin kendi değişikliği. Hemen duyurulmaz; yoksa adını durmadan değiştiren biri sahibine herkese gönderim yaptırırdı. */
function amend(s: State, id: string, person: string, patch: Partial<Member>, now: number) {
  const g = s.groups[id]!;
  s.groups[id] = { ...g, u: tick(), rev: g.rev + 1, late: g.late ?? now, members: g.members.map((m) => (m.sign === person ? { ...m, ...patch } : m)) };
}
/** Bekleyen üye değişikliklerini topluca duyurur. */
export function announceLate(s: State, now: number): boolean {
  const due = live(s.groups).filter(([, g]) => g.status === "owner" && g.late && g.late < now - LATE);
  for (const [id, g] of due) {
    s.groups[id] = { ...g, u: tick(), late: undefined };
    tellAll(s, id);
  }
  return due.length > 0;
}

/** Grubun dışarıdan görünen yüzü. */
const face = (g: Group) => ({ name: g.name, about: g.about, cover: g.cover, photo: imageFrom(g.photo) });
const faceFrom = (b: any, id: string) => ({ name: clean(b.name, MAX_NAME) || "Grup", about: clean(b.about, MAX_ABOUT), cover: coverFrom(b, id), photo: imageFrom(b.photo) });
/** Fotoğrafsız fotoğraf kapağı ya da bilinmeyen değer yerine gruba özgü ebru. */
const coverFrom = (o: { cover?: unknown; photo?: unknown }, id: string) => (isCover(o.cover) && (o.cover !== "photo" || o.photo) ? o.cover : ebruFor(id));

export function editGroup(s: State, k: Keys, id: string, o: GroupDraft) {
  const g = owned(s, id);
  if (!g) throw new Error("Bu grubun sahibi değilsin.");
  if (g.solo && !o.solo) throw new Error("Üyeler birbirini görmeyeceklerini bilerek girdi. Bu seçim geri alınamaz.");
  publish(s, k, id, { ...draftOf(o), cover: coverFrom(o, id) });
}

/** Sahibi kendi paylaşımını başa sabitler; sonradan katılanlar da onu görür. */
export function pinPost(s: State, k: Keys, post: string, on: boolean) {
  const p = get(s.posts, post);
  if (p?.group && p.from === k.id && owned(s, p.group)) publish(s, k, p.group, { pin: on ? post : undefined });
}

export function inviteToGroup(s: State, k: Keys, id: string, friend: string) {
  const g = owned(s, id);
  const c = get(s.contacts, friend);
  if (!g || c?.status !== "active" || g.members.some((m) => m.sign === friend)) return;
  s.joins[`${id}.${friend}`] = { u: tick(), card: bare(c), name: c.name, status: "invited" };
  queue(s, c, "ginvite", { g: id, ...face(g) });
}

function admit(s: State, k: Keys, id: string, person: string) {
  const g = owned(s, id);
  const j = get(s.joins, `${id}.${person}`);
  if (!g || !j) return;
  tomb(s.joins, `${id}.${person}`, tick());
  publish(s, k, id, { members: [...g.members.filter((m) => m.sign !== person), { ...j.card, name: j.name }] });
  const p = g.pin ? get(s.posts, g.pin) : undefined;
  if (!p) return;
  s.posts[g.pin!] = { ...p, u: tick(), to: [...(p.to ?? []), person] };
  queue(s, j.card, "post", { text: p.text, exp: p.exp, img: imageFrom(p.img), bg: p.bg, group: id, at: p.ts }, g.pin);
}
export function approveJoin(s: State, k: Keys, id: string, person: string) {
  if ((owned(s, id)?.members.length ?? 0) >= MAX_MEMBERS) throw new Error(`Grup dolu: en çok ${MAX_MEMBERS} kişi olabilir.`);
  admit(s, k, id, person);
}

export function rejectJoin(s: State, id: string, person: string, reason = "denied") {
  const j = get(s.joins, `${id}.${person}`);
  if (!j) return;
  tomb(s.joins, `${id}.${person}`, tick());
  queue(s, j.card, "gno", { g: id, reason });
}

export function removeMember(s: State, k: Keys, id: string, person: string) {
  const g = owned(s, id);
  const m = g?.members.find((x) => x.sign === person);
  if (!g || !m || person === k.id) return;
  unqueue(s, slotOf(id, person));
  queue(s, cardOf(s, person) ?? m, "gno", { g: id, reason: "removed" });
  publish(s, k, id, { members: g.members.filter((x) => x.sign !== person) });
  dropOrphans(s);
}

/** Üye ayrılır; sahibi ayrılırsa grup herkes için kapanır. */
export function leaveGroup(s: State, k: Keys, id: string) {
  const g = get(s.groups, id);
  if (!g) return;
  if (g.status === "owner") {
    for (const m of g.members) if (m.sign !== k.id) queue(s, cardOf(s, m.sign) ?? m, "gno", { g: id, reason: "gone" });
    for (const [key, j] of live(s.joins)) if (key.startsWith(`${id}.`)) queue(s, j.card, "gno", { g: id, reason: "gone" }), tomb(s.joins, key, tick());
  } else if (g.status !== "closed") queue(s, cardOf(s, g.owner) ?? g.card, "gleave", { g: id });
  tomb(s.groups, id, tick());
  dropOrphans(s);
}

/** Engellenen kişiyle ortak grup bağlarını koparır. */
export function cutTies(s: State, k: Keys, person: string) {
  for (const [id, g] of live(s.groups)) {
    if (g.owner === person) leaveGroup(s, k, id);
    else if (g.status === "owner") rejectJoin(s, id, person), removeMember(s, k, id, person);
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
    u: tick(), name: target.name, about: old?.about ?? "", cover: old?.cover ?? ebruFor(target.id), photo: old?.photo, owner: target.card.sign, card: target.card,
    rule: { kind: "free" }, rev: 0, total: 0, members: [], status: "asked",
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
/** Havale ya da elden ödediğini sahibine bildirir; girişe o karar verir. */
export function tellPaid(s: State, id: string, note: string) {
  const g = get(s.groups, id);
  if (g?.status !== "offer" || g.rule.kind !== "fee") return;
  s.groups[id] = { ...g, u: tick(), status: "paying" };
  queue(s, cardOf(s, g.owner) ?? g.card, "gpay", { g: id, note: clean(note, MAX_NOTE) });
}
export function undoPaid(s: State, id: string) {
  const g = get(s.groups, id);
  if (g?.status === "paying") s.groups[id] = { ...g, u: tick(), status: "offer" };
}

/* ---------- Gelen mesajlar ---------- */

const isText = (v: unknown, max: number) => typeof v === "string" && v.trim().length > 0 && v.length <= max;
const isRule = (r: any): r is Rule =>
  r?.kind === "free" || r?.kind === "invite" || (r?.kind === "fee" && isText(r.price, 60) && isText(r.how, MAX_ABOUT)) ||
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
      const g = get(s.groups, gid)!;
      const text = clean(b.text, MAX_POST);
      const img = imageFrom(b.img);
      if (Object.hasOwn(s.posts, m.id) || (!text && !img) || !validExp(b.exp, now) || (g.solo && from !== g.owner)) return true;
      // Sonradan katılana gönderilen sabit paylaşım ilk günkü tarihiyle durur.
      s.posts[m.id] = { u: now, from, ts: typeof b.at === "number" ? Math.max(0, Math.min(b.at, ts)) : ts, text, img, bg: bgFrom(b.bg), exp: b.exp, group: gid };
    } else if (m.t === "delete") {
      // Grubun sahibi kurallara uymayan paylaşımı da kaldırabilir.
      if (target!.from === from || get(s.groups, gid)?.owner === from) tomb(s.posts, about, now);
    } else if (m.t === "expire") {
      if (target!.from === from) expireAt(s, about, b.exp, m.ts, now);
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
    const idle = live(s.groups).filter(([gid, x]) => gid !== id && x.owner === from && (x.status === "invited" || x.status === "closed")).length;
    if (c?.status !== "active" || (g && g.status !== "closed") || idle >= MAX_INVITES) return true;
    s.groups[id] = { u: now, ...faceFrom(b, id), owner: from, card: bare(c), rule: { kind: "invite" }, rev: 0, total: 0, members: [], status: "invited" };
    return true;
  }

  /* Sahibine gelenler */
  if (g?.status === "owner") {
    const j = get(s.joins, key);
    if (m.t === "gjoin") {
      if (!isCard(b.card) || b.card.sign !== from || (s.joins[key]?.u ?? 0) >= m.ts && j?.status !== "invited") return true;
      const card = bare(b.card);
      const name = clean(b.name, MAX_NAME) || "İsimsiz";
      const old = g.members.find((x) => x.sign === from);
      if (old) {
        // Kaydını kaybetmiş üye: grup ona yeniden anlatılır, yeni teslim anahtarını öbürleri topluca öğrenir.
        if (old.token !== card.token && (s.peers[from]?.u ?? 0) < m.ts) {
          s.peers[from] = { u: m.ts, token: card.token };
          amend(s, id, from, { token: card.token }, now);
        }
        tell(s, id, card);
      } else if (g.members.length >= MAX_MEMBERS || (!j && live(s.joins).filter(([x]) => x.startsWith(`${id}.`)).length >= MAX_WAITING))
        queue(s, card, "gno", { g: id, reason: "full" }, newId(), `${key}.no`);
      else if (j?.status === "check") return true;
      else {
        const { rule } = g;
        const open = j?.status === "invited" || rule.kind === "free";
        const costs = !open && (rule.kind === "paid" || rule.kind === "fee");
        s.joins[key] = { u: Math.max(now, (s.joins[key]?.u ?? 0) + 1), card, name, status: costs ? "offered" : "wait", price: rule.kind === "paid" ? rule.price : undefined };
        if (open) admit(s, k, id, from);
        else if (costs) queue(s, card, "goffer", { g: id, ...face(g), rule }, newId(), `${key}.offer`);
      }
    } else if (m.t === "gpay") {
      if (j?.status === "offered" && g.rule.kind === "fee") s.joins[key] = { ...j, u: now, status: "wait", note: clean(b.note, MAX_NOTE) || "Not yazmadı" };
      else if (j?.status === "offered" && typeof b.hash === "string" && /^(0x)?[0-9a-f]{64}$/.test(b.hash) && /^[A-Za-z0-9_-]{80,100}$/.test(b.sig))
        s.joins[key] = { ...j, u: now, status: "check", pay: { hash: b.hash, sig: b.sig } };
    } else if (m.t === "gleave") {
      if (j) tomb(s.joins, key, now);
      if (g.members.some((x) => x.sign === from)) publish(s, k, id, { members: g.members.filter((x) => x.sign !== from) });
    } else if (m.t === "gname") {
      const name = clean(b.name, MAX_NAME);
      const old = g.members.find((x) => x.sign === from);
      if (name && old && old.name !== name) amend(s, id, from, { name }, now);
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
    // Daveti kabul etmeden kimse üye yapılamaz.
    if (!["asked", "offer", "paying", "member"].includes(g.status)) return true;
    if (!Number.isInteger(b.rev) || b.rev <= g.rev || !isRule(b.rule) || !Array.isArray(b.members) || b.members.length > MAX_MEMBERS * 2) return true;
    const members = (b.members as any[]).filter(isCard).map((x: any) => ({ sign: x.sign, box: x.box, mb: x.mb, token: x.token, name: clean(x.name, MAX_NAME) || "İsimsiz" }));
    if (!members.some((x) => x.sign === k.id)) return true;
    s.groups[id] = {
      ...g, u, rev: b.rev, ...faceFrom(b, id), rule: b.rule, solo: b.solo === true, pin: typeof b.pin === "string" ? b.pin : undefined,
      total: Number.isInteger(b.total) && b.total > 0 ? b.total : members.length, members, status: "member", reason: undefined,
    };
    dropOrphans(s);
  } else if (m.t === "goffer") {
    if (g.status === "asked" && isRule(b.rule) && (b.rule.kind === "paid" || b.rule.kind === "fee")) s.groups[id] = { ...g, u, ...faceFrom(b, id), rule: b.rule, status: "offer" };
  } else if (m.t === "gno") {
    // Yeni istekten önce yola çıkmış "çıkarıldın" bilgisi isteği kapatmasın.
    if (g.status === "asked" && b.reason === "removed") return true;
    s.groups[id] = { ...g, u, members: [], status: "closed", reason: clean(b.reason, 20) };
    dropOrphans(s);
  }
  return true;
}
