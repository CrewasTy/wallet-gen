// Paylaşımların altındaki beğeni ve yorumlar, bir de bunların haberleri.
// Yorum, paylaşımı görebilen herkese açıktır: paylaşımın kendi anahtarıyla şifrelenir ve yazanın imzasını taşır.
// Beğeninin sayısını herkes, kimden geldiğini yalnızca paylaşan görür; haberi ona mühürlü zarfla gider.
import { type Card, type Keys, type Message, type PageRef, bare, fromUtf8, isCard, isPageRef, isSecret, isSigned, lock, newId, signText, unb64, unlock, utf8 } from "./crypto";
import { peersOf } from "./groups";
import { myPage } from "./page";
import { DAY, MAX_NAME, type Rec, type State, clean, compose, get, live, myDoor, queue, tick, tomb } from "./state";

export const MAX_SAY = 600;
const MAX_NEWS = 500;
const NEWS_DAYS = 60;
/** Süresiz paylaşımlara yazılanların bizdeki kaydı bu kadar durur. */
const SAID_DAYS = 365;
const PREVIEW = 140;
const ID = /^[\w-]{22}$/;

export interface Say {
  id: string;
  from: string;
  name: string;
  ts: number;
  text: string;
  /** Yanıtlanan yorum. */
  re?: string;
  /** Yazanın profili herkese açıksa. */
  page?: PageRef;
}
/** Kendi yorumlarımızın kaydı: sonradan silebilmek ve yanıtlarını tanımak için. */
export interface Said extends Rec {
  post: string;
  /** Paylaşımın sahibi. */
  by: string;
  ts: number;
  exp: number;
  text: string;
}

/** Yorumu paylaşımın anahtarıyla kilitler. `sealSay` yazılanı ayrıca bizde de saklar. */
export function sealSay(s: State, k: Keys, post: string, p: { from: string; tk?: string; exp: number }, raw: string, re?: string): { say: Say; data: Uint8Array } {
  const text = compose(raw, MAX_SAY);
  if (!text || !p.tk) throw new Error("Bir şeyler yaz.");
  const say: Say = { id: newId(), from: k.id, name: s.me.name, ts: tick(), text, re, page: s.privacy.open ? myPage(s, k) : undefined };
  const m = JSON.stringify({ ...say, post });
  return { say, data: lock(utf8(JSON.stringify({ m, s: signText(k, "say", m) })), unb64(p.tk)) };
}
/** İmzası tutmayan, başka bir paylaşıma ya da başka bir sıraya ait olan yorum için undefined döner. */
export function openSay(post: string, tk: string, id: string, data: Uint8Array): Say | undefined {
  try {
    const { m, s } = JSON.parse(fromUtf8(unlock(data, unb64(tk))));
    const b = JSON.parse(m);
    const text = clean(b.text, MAX_SAY);
    if (b.post !== post || b.id !== id || !text || !isSecret(b.from) || !Number.isFinite(b.ts) || !isSigned(b.from, "say", m, s)) return undefined;
    return {
      id, from: b.from, name: clean(b.name, MAX_NAME) || "İsimsiz", ts: Math.min(b.ts, Date.now()), text,
      re: typeof b.re === "string" ? b.re : undefined, page: isPageRef(b.page) ? { id: b.page.id, key: b.page.key } : undefined,
    };
  } catch {
    return undefined;
  }
}

/* ---------- Haberler ---------- */

/** fan: seni takip etti. yes: isteğini onayladı. like, say, share: paylaşımını beğendi, yorumladı, yeniden paylaştı. answer: yorumunu yanıtladı. */
export type Kind = "fan" | "yes" | "like" | "say" | "share" | "answer";
export interface News extends Rec {
  t: Kind;
  from: string;
  name: string;
  ts: number;
  post?: string;
  /** `answer`da paylaşımın sahibi. */
  by?: string;
  text?: string;
  /** Yeniden paylaşanın kartı: paylaşımı silersek ona da haber verebilmek için. */
  card?: Card;
}

export const newsList = (s: State) => live(s.news).sort((a, b) => b[1].ts - a[1].ts);
/** Görülmemiş haberler. Onay bekleyen istekler ayrıca sayılır. */
export const freshNews = (s: State) => live(s.news).filter(([, n]) => n.u > (s.reads.news?.u ?? 0)).length;
/** Paylaşımımızı beğenenler ya da yeniden paylaşanlar. */
export const newsOf = (s: State, post: string, t: Kind) => newsList(s).filter(([, n]) => n.post === post && n.t === t);

export function addNews(s: State, key: string, n: Omit<News, "u" | "del">, now: number) {
  s.news[key] = { u: Math.max(now, (s.news[key]?.u ?? 0) + 1), ...n };
}

/** Eskiyenleri siler. İz bırakmaz, çünkü her cihaz aynı kuralla aynı sonuca varır. */
export function pruneNews(s: State, now: number): boolean {
  let changed = false;
  const drop = (map: Record<string, unknown>, id: string) => {
    delete map[id];
    changed = true;
  };
  const own = (n: News) => n.t === "like" || n.t === "say" || n.t === "share";
  newsList(s).forEach(([id, n], i) => {
    if (i >= MAX_NEWS || n.ts < now - NEWS_DAYS * DAY || (own(n) && !get(s.posts, n.post!)) || get(s.blocked, n.from)) drop(s.news, id);
  });
  for (const [id, x] of live(s.said)) if (x.exp ? x.exp <= now : x.ts < now - SAID_DAYS * DAY) drop(s.said, id);
  return changed;
}

/* ---------- Haber vermek ---------- */

type Note = { k: Exclude<Kind, "fan" | "yes">; on: boolean; post: string; id?: string; text?: string; re?: string };
/** Beğeni ve yorum gibi haberler. Aynı `slot`ta bekleyenin yerini alır: art arda basılan beğeni tek haber olur. */
const note = (s: State, card: Card, n: Note, slot: string, extra = {}) => void queue(s, card, "note", { ...n, name: s.me.name, ...extra }, newId(), slot);

export const tellLike = (s: State, card: Card, post: string, on: boolean) => note(s, card, { k: "like", on, post }, `like.${post}`);
export const tellShare = (s: State, k: Keys, card: Card, post: string) => note(s, card, { k: "share", on: true, post }, `share.${post}`, { card: myDoor(s, k) });

/** Yazdığımız yorumu paylaşana, yanıtsa yanıtladığımız kişiye de haber verir. `re`: yanıtlanan yorum. */
export function tellSay(s: State, k: Keys, post: { id: string; from: string; exp: number }, say: Say, re?: string, author?: Card, target?: Card) {
  s.said[say.id] = { u: tick(), post: post.id, by: post.from, ts: say.ts, exp: post.exp, text: say.text };
  const n = { on: true, post: post.id, id: say.id, text: say.text.slice(0, PREVIEW) };
  if (author && author.sign !== k.id) note(s, author, { k: "say", ...n }, `say.${say.id}`);
  if (target && target.sign !== k.id && target.sign !== author?.sign) note(s, target, { k: "answer", ...n, re }, `answer.${say.id}`);
}
/** Yorumumuzu geri çektik. */
export function tellUnsay(s: State, id: string, author?: Card) {
  const x = get(s.said, id);
  if (!x) return;
  tomb(s.said, id, tick());
  if (author) note(s, author, { k: "say", on: false, post: x.post, id }, `say.${id}`);
}

/** Gelen haberi işler; ilgisizse false döner. */
export function applyNote(s: State, m: Message, now: number): boolean {
  if (m.t !== "note") return false;
  const { from, b } = m;
  if (typeof b.post !== "string" || !ID.test(b.post)) return true;
  const c = get(s.contacts, from);
  const p = get(s.posts, b.post);
  const said = b.k === "answer" && typeof b.re === "string" ? get(s.said, b.re) : undefined;
  // Yalnızca o paylaşımı görebilen biri: takipçi, çemberdeki kişi ya da profil açıksa herkes.
  const sees = p?.mine && !p.group && (p.to ? p.to.includes(from) : c?.fan === "on" || s.privacy.open);
  const heard = said && said.post === b.post && (!!c || said.by === from || s.privacy.open || peersOf(s).has(from));
  if (b.k === "answer" ? !heard : !sees || !["like", "say", "share"].includes(b.k)) return true;
  if ((b.k === "say" || b.k === "answer") && (typeof b.id !== "string" || !ID.test(b.id))) return true;
  const key = b.k === "say" || b.k === "answer" ? `say.${b.id}` : `${b.k}.${b.post}.${from}`;
  const old = Object.hasOwn(s.news, key) ? s.news[key] : undefined;
  if (old && (old.ts >= m.ts || (!old.del && old.from !== from))) return true;
  if (b.on !== true) {
    if (old) tomb(s.news, key, now, { ts: m.ts });
    return true;
  }
  const name = clean(c?.name || b.name, MAX_NAME) || "İsimsiz";
  addNews(s, key, {
    t: b.k, from, name, ts: Math.min(m.ts, now), post: b.post, text: clean(b.text, PREVIEW) || undefined,
    by: said?.by, card: b.k === "share" && isCard(b.card) && b.card.sign === from ? bare(b.card) : undefined,
  }, now);
  return true;
}

/** Yorumlar ve yanıtlar arkadaşın zilini çalar; beğeni ve yeniden paylaşım çalmaz. */
export const rings = (b: any) => b.on === true && (b.k === "say" || b.k === "answer");
