// Paylaşımlar: takipçilere, bir çembere ya da bir gruba gider; her alıcıya ayrı zarfla.
// Gruptaki beğeni ve yanıtlar da zarfla üyelere gider. Öbür paylaşımlarınki profil sayfasına bağlı yorum kutusunda durur (bkz. talk.ts).
import { type Card, type Keys, type Message, type PageRef, b64, isPageRef, isSecret, isSigned, newId, random, signText } from "./crypto";
import { fans } from "./follow";
import { type Group, memberOf } from "./groups";
import {
  type ImageRef, MAX_NAME, MAX_POST, type Rec, type State, bgFrom, cardOf, clean, compose, expiry, get, imageFrom, live, queue, tick, tomb, validDays, validExp,
} from "./state";
import { newsOf } from "./talk";

/** Alıcının saati geride kalmış olabilir; takipten hemen önceki paylaşım bu kadar hoş görülür. */
const HOUR = 3_600_000;
/** Yeni takip edilenin sayfasından akışa alınan son paylaşımlar. */
const TAKE = 10;
const TAKE_DAYS = 14;
const ID = /^[\w-]{22}$/;

/** Yeniden paylaşılan içerik, asıl sahibinin imzasıyla. Yeniden paylaşan sözünü, adını, süresini değiştiremez. */
export interface Original {
  id: string;
  from: string;
  name: string;
  ts: number;
  exp: number;
  text: string;
  img?: ImageRef;
  bg?: string;
  sig: string;
  /** Sahibinin profili herkese açıksa. */
  page?: PageRef;
}
export interface Post extends Rec {
  from: string;
  mine?: true;
  ts: number;
  text: string;
  exp: number;
  /** Süreyi son değiştiren mesajın zamanı; eskisi yeniden oynatılıp süreyi uzatamasın. */
  et?: number;
  img?: ImageRef;
  /** Yazı karesinin zemini (bkz. look.ts). Yoksa paylaşanın rengi kullanılır. */
  bg?: string;
  /** Yalnızca kendi çember ve grup paylaşımlarımızda. Yoksa bütün takipçilere açıktır. */
  to?: string[];
  audience?: string;
  group?: string;
  /** Yorumların kilidi. Grup paylaşımında yoktur. */
  tk?: string;
  /** Yalnızca kendi paylaşımımızda: yoruma kapattık. */
  mute?: true;
  /** İçeriğin imzası ve imzadaki ad. Yalnızca yeniden paylaşılmasına izin verilende bulunur. */
  sig?: string;
  name?: string;
  of?: Original;
}
/** Grup paylaşımına yanıt; bütün üyeler görür. */
export interface Reply extends Rec {
  post: string;
  peer: string;
  mine: boolean;
  ts: number;
  text: string;
  group?: string;
}
/** Grup paylaşımındaki beğeniler ve öbür paylaşımlardaki kendi beğenimiz. */
export interface React extends Rec {
  post: string;
  from: string;
  on: boolean;
}

/* ---------- Paylaşmak ---------- */

const signedText = (id: string, p: Pick<Original, "ts" | "exp" | "text" | "img" | "bg"> & { name?: string }) =>
  JSON.stringify([id, p.name, p.ts, p.exp, p.text, p.img ? [p.img.id, p.img.key, p.img.w, p.img.h] : 0, p.bg ?? ""]);

export interface Draft {
  text: string;
  circle?: string;
  group?: string;
  days: number;
  img?: ImageRef;
  bg?: string;
  of?: Original;
}
export function addPost(s: State, k: Keys, o: Draft): string {
  const text = compose(o.text, MAX_POST);
  if (!text && !o.img && !o.of) throw new Error("Paylaşım boş olamaz.");
  const circle = o.circle ? get(s.circles, o.circle) : undefined;
  // Seçilen çember silinmişse sessizce herkese gitmesin.
  if (o.circle && !circle) throw new Error("Seçtiğin çember artık yok.");
  const group = o.group ? memberOf(s, o.group, k.id) : undefined;
  if (o.group && !group) throw new Error("Bu grubun üyesi değilsin.");
  if (group?.solo && group.status !== "owner") throw new Error("Bu grupta yalnızca sahibi paylaşır.");
  if (!validDays(o.days)) throw new Error("Geçersiz süre.");
  const to = group
    ? group.members.filter((m) => m.sign !== k.id && !get(s.blocked, m.sign)).map((m) => m.sign)
    : circle && fans(s).filter(([id]) => circle.members.includes(id)).map(([id]) => id);
  const id = newId();
  const ts = tick();
  const p: Post = {
    u: ts, from: k.id, mine: true, ts, text, exp: sooner(expiry(ts, o.days), o.of?.exp ?? 0), img: o.img, bg: o.img ? undefined : bgFrom(o.bg),
    to, audience: group?.name ?? circle?.name, group: o.group, tk: group ? undefined : b64(random(32)), of: o.of,
  };
  s.posts[id] = to || o.of || !s.privacy.reshare ? p : signed(k, id, { ...p, name: s.me.name });
  for (const c of audience(s, p)) queue(s, c, "post", { p: id }, id);
  return id;
}
const signed = (k: Keys, id: string, p: Post): Post => ({ ...p, sig: signText(k, "post", signedText(id, p)) });
/** Yeniden paylaşım aslından uzun yaşamaz. 0: süresiz. */
const sooner = (a: number, b: number) => (a && b ? Math.min(a, b) : a || b);

/** Sahibi izin verdiyse yeniden paylaşılabilir. Başkasının yeniden paylaştığında ayrıca aslının sahibine ulaşabilmeliyiz: silerse bizdeki de silinsin. */
export const canShare = (s: State, p: Post) => (p.of ? !!p.of.page || get(s.contacts, p.of.from)?.follow === "on" : !p.group && !!p.sig && !!p.name);
/** Yeniden paylaşılacak içerik; yeniden paylaşımda aslıdır. */
export function originalOf(id: string, p: Post, page?: PageRef): Original {
  if (p.of) return p.of;
  if (!p.name || !isSigned(p.from, "post", signedText(id, p), p.sig)) throw new Error("Bu paylaşım yeniden paylaşılamıyor.");
  return { id, from: p.from, name: p.name, ts: p.ts, exp: p.exp, text: p.text, img: imageFrom(p.img), bg: p.bg, sig: p.sig!, page };
}

/** Gönderilirken son hâliyle doldurulur (bkz. state.ts `fill`). Profil sayfasına da aynı biçimde yazılır. */
export function postBody(s: State, id: string) {
  const p = get(s.posts, id);
  if (!p?.mine) return undefined;
  const { ts, text, exp, bg, group, tk, sig, name, of } = p;
  return { at: ts, text, exp, img: imageFrom(p.img), bg, group, tk, sig, name, of };
}
/** Zarfla ya da profil sayfasıyla gelen paylaşımı doğrular. */
export function postFrom(from: string, b: any, sent: number, now: number): Post | undefined {
  const text = clean(b.text, MAX_POST);
  const img = imageFrom(b.img);
  const of = b.of === undefined ? undefined : originalFrom(b.of, now);
  if ((!text && !img && !of) || (b.of !== undefined && !of) || !validExp(b.exp, now)) return undefined;
  return {
    u: now, from, ts: Number.isFinite(b.at) ? Math.max(0, Math.min(b.at, sent)) : sent, text, img, bg: bgFrom(b.bg), exp: of ? sooner(b.exp, of.exp) : b.exp,
    tk: isSecret(b.tk) ? b.tk : undefined, of, ...(!of && typeof b.sig === "string" && b.sig.length < 100 && { sig: b.sig, name: clean(b.name, MAX_NAME) || undefined }),
  };
}
function originalFrom(v: any, now: number): Original | undefined {
  if (!v || !ID.test(v.id) || !isSecret(v.from) || !Number.isFinite(v.ts) || !validExp(v.exp, now)) return undefined;
  const o: Original = {
    id: v.id, from: v.from, name: clean(v.name, MAX_NAME), ts: Math.min(v.ts, now), exp: v.exp, text: clean(v.text, MAX_POST), img: imageFrom(v.img), bg: bgFrom(v.bg), sig: v.sig,
    page: isPageRef(v.page) ? { id: v.page.id, key: v.page.key } : undefined,
  };
  return o.name && (o.text || o.img) && isSigned(o.from, "post", signedText(o.id, o), o.sig) ? o : undefined;
}

/* ---------- Yönetmek ---------- */

/** Paylaşımı görenler. Gruba ya da çembere sonradan katılanlar eski paylaşımları almaz. */
const audience = (s: State, p: Post): Card[] => (p.to ? p.to.flatMap((id) => cardOf(s, id) ?? []) : fans(s).map(([, c]) => c));
/** Görenlere ve yeniden paylaşanlara haber verir. */
function tellViewers(s: State, id: string, p: Post, t: string, b: unknown) {
  const cards = new Map(audience(s, p).map((c) => [c.sign, c]));
  for (const [, n] of newsOf(s, id, "share")) if (!cards.has(n.from) && n.card) cards.set(n.from, cardOf(s, n.from) ?? n.card);
  for (const c of cards.values()) queue(s, c, t, b, newId(), `${t}.${id}.${c.sign}`);
}

/** Kendi paylaşımımız herkesten, grubumuzdaki istenirse (`everyone`) gruptan, başkasınınki yalnızca bizden kalkar. */
export function deletePost(s: State, k: Keys, id: string, everyone = false) {
  const p = get(s.posts, id);
  if (!p) return;
  if (p.mine) tellViewers(s, id, p, "delete", { id });
  else if (everyone && p.group && get(s.groups, p.group)?.status === "owner") tellGroup(s, k, p.group, "delete", { id });
  tomb(s.posts, id, tick());
}

/** Paylaşımın kalan ömrünü şu andan başlayarak değiştirir. */
export function setPostDays(s: State, k: Keys, id: string, days: number) {
  const p = get(s.posts, id);
  if (!p?.mine || !validDays(days)) return;
  const u = Math.max(tick(), p.u + 1);
  setExp(s, k, id, sooner(expiry(u, days), p.of?.exp ?? 0));
}
function setExp(s: State, k: Keys, id: string, exp: number) {
  const p = s.posts[id]!;
  const next = { ...p, u: Math.max(tick(), p.u + 1), exp };
  s.posts[id] = p.sig ? signed(k, id, next) : next;
  tellViewers(s, id, next, "expire", { p: id });
}
/** Süre değişikliği de gönderilirken doldurulur; imza süreyi de kapsadığı için yenisi birlikte gider. */
export function expiryBody(s: State, id: string) {
  const p = get(s.posts, id);
  return p?.mine ? { id, exp: p.exp, sig: p.sig } : undefined;
}
export function setMute(s: State, id: string, mute: boolean) {
  const p = get(s.posts, id);
  if (p?.mine) s.posts[id] = { ...p, u: Math.max(tick(), p.u + 1), mute: mute || undefined };
}

/* ---------- Beğeni ve grup yanıtları ---------- */

export const likes = (s: State, id: string) => live(s.reacts).filter(([, r]) => r.post === id && r.on).map(([, r]) => r.from);
export const iLike = (s: State, k: Keys, id: string) => get(s.reacts, `${id}.${k.id}`)?.on === true;

/** Beğeniyi değiştirir, yeni hâlini döner. Gruptaysa üyelere de haber verir. */
export function toggleReact(s: State, k: Keys, id: string): boolean {
  const on = !iLike(s, k, id);
  const key = `${id}.${k.id}`;
  s.reacts[key] = { u: Math.max(tick(), (s.reacts[key]?.u ?? 0) + 1), post: id, from: k.id, on };
  const group = get(s.posts, id)?.group;
  if (group) tellGroup(s, k, group, "react", { post: id, on });
  return on;
}

const tellGroup = (s: State, k: Keys, group: string, t: string, b: unknown, id = newId()) => {
  for (const m of memberOf(s, group, k.id)?.members ?? []) if (m.sign !== k.id && !get(s.blocked, m.sign)) queue(s, cardOf(s, m.sign)!, t, b, id);
};

export function addReply(s: State, k: Keys, post: string, raw: string) {
  const text = compose(raw, MAX_POST);
  const p = get(s.posts, post);
  if (!text || !p?.group || !memberOf(s, p.group, k.id)) return;
  const id = newId();
  tellGroup(s, k, p.group, "reply", { post, text }, id);
  const ts = tick();
  s.replies[id] = { u: ts, post, peer: k.id, mine: true, ts, text, group: p.group };
}

/* ---------- Gelenler ---------- */

/** Paylaşımla ilgili mesajı işler; ilgisizse false döner. Grup içeriğinde hem gönderen hem biz üye olmalıyız. */
export function applyPost(s: State, k: Keys, m: Message, now: number): boolean {
  if (!["post", "delete", "expire", "react", "reply"].includes(m.t)) return false;
  const { from, b } = m;
  const sent = Math.min(m.ts, now);
  const about = typeof b.post === "string" ? b.post : typeof b.id === "string" ? b.id : "";
  const target = get(s.posts, about);
  const group: unknown = m.t === "post" ? b.group : target?.group;
  const g = typeof group === "string" ? within(s, k, group, from) : undefined;
  const c = get(s.contacts, from);

  if (m.t === "post") {
    // Önceki takipten kalan zarflar yeniden oynatılamaz.
    if (group === undefined ? c?.follow !== "on" || m.ts < c.followTs - HOUR : !g || (g.solo && from !== g.owner)) return true;
    const p = Object.hasOwn(s.posts, m.id) ? undefined : postFrom(from, b, sent, now);
    if (p) s.posts[m.id] = group === undefined ? p : { ...p, group: group as string, tk: undefined };
    return true;
  }
  if (m.t === "delete" || m.t === "expire") {
    // Aslının sahibi silince ya da süresini kısaltınca bizim yeniden paylaşımımız da ona uyar.
    for (const [id, p] of live(s.posts)) {
      if (!p.mine || !p.of || p.of.id !== about || p.of.from !== from) continue;
      if (m.t === "delete") deletePost(s, k, id);
      else if (validExp(b.exp, now)) takeExpiry(s, k, id, p, p.of, b);
    }
    if (!target || (target.group && !g)) return true;
    if (m.t === "delete") {
      // Grubun sahibi kurallara uymayan paylaşımı da kaldırabilir.
      if (target.from === from || g?.owner === from) tomb(s.posts, about, now);
    } else if (target.from === from && validExp(b.exp, now) && m.ts > (target.et ?? 0))
      s.posts[about] = { ...target, u: Math.max(now, target.u + 1), exp: b.exp, et: m.ts, sig: target.sig && typeof b.sig === "string" ? b.sig : undefined };
    return true;
  }
  if (!target || !g) return true;
  if (m.t === "react") {
    const key = `${about}.${from}`;
    if ((s.reacts[key]?.u ?? 0) < m.ts) s.reacts[key] = { u: m.ts, post: about, from, on: b.on === true };
  } else {
    const text = clean(b.text, MAX_POST);
    if (text && !Object.hasOwn(s.replies, m.id)) s.replies[m.id] = { u: now, post: about, peer: from, mine: false, ts: sent, text, group: target.group };
  }
  return true;
}
const within = (s: State, k: Keys, id: string, from: string): Group | undefined => (ID.test(id) && memberOf(s, id, k.id) ? memberOf(s, id, from) : undefined);

/** Aslının yeni süresi, imzası tutuyorsa. */
function takeExpiry(s: State, k: Keys, id: string, p: Post, old: Original, b: any) {
  const of = { ...old, exp: b.exp, sig: b.sig };
  if (of.exp === old.exp || !isSigned(of.from, "post", signedText(of.id, of), of.sig)) return;
  s.posts[id] = { ...p, of };
  if (of.exp && (!p.exp || p.exp > of.exp)) setExp(s, k, id, of.exp);
}

/** Yeni takip edilenin sayfasındaki son paylaşımları akışa alır. */
export function takePosts(s: State, from: string, posts: [string, Post][], now = Date.now()) {
  const recent = posts.filter(([, p]) => p.ts > now - TAKE_DAYS * 24 * HOUR).slice(0, TAKE);
  for (const [id, p] of recent) if (p.from === from && !Object.hasOwn(s.posts, id)) s.posts[id] = { ...p, u: now };
}
