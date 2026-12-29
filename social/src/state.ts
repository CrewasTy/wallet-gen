// Hesabın tüm durumu: cihazda bellekte, sunucuda yalnızca şifreli kasa olarak durur.
// Her kayıt "son yazan kazanır" ile birleşir; böylece aynı hesap birden çok cihazda çalışır.
import { type Group, type Join, type Pref, announceLate, applyGroup, cutTies, infoFor, memberOf, peersOf } from "./groups";
import { type Job, type Order, type Step, applyJob, canSee, endOrders, jobFor } from "./jobs";
import { type Card, type Keys, type Message, b64, bare, boxPrint, isCard, isToken, newId, random } from "./crypto";
import { DEFAULT_LOOK, type Look, ebruOf } from "./look";
import { cleanLinks, hasSecretWords, plainName } from "./text";

export const DAY = 86_400_000;
const HOUR = 3_600_000;
/** İçeriğin ömrü, gün olarak. 0: kullanıcı silene kadar durur. */
export const FOREVER = 0;
const MAX_DAYS = 3650;
/** Kasa bu boyutu aşarsa `serialize` yer açar. */
const MAX_STATE = 30 * 1024 * 1024;
const validDays = (d: unknown): d is number => typeof d === "number" && d >= 0 && d <= MAX_DAYS;
const expiry = (from: number, days: number) => (days === FOREVER ? 0 : from + days * DAY);
const expired = (exp: number, now: number) => exp !== 0 && exp <= now;
export const validExp = (e: unknown, now: number): e is number =>
  typeof e === "number" && Number.isFinite(e) && e >= 0 && !expired(e, now);
export const MAX_POST = 2000;
export const MAX_TEXT = 4000;
export const MAX_NAME = 40;
const TOMB_DAYS = 90;
const OUTBOX_DAYS = 14;
/** Gönderilmiş kaydın izi. Öbür cihaz bu sürede eşitlenmezse mesaj bir kez daha gider; alıcı yineleneni yok sayar. */
const SENT_DAYS = 2;
/** Yanıt bekleyen arkadaşlık isteği en çok bu kadar birikir. */
const MAX_REQUESTS = 200;
/** Sunucu zarfı 30 gün tutar; bundan eskisi ancak yeniden oynatılmış olabilir. */
const STALE_DAYS = 60;

interface Rec {
  u: number;
  del?: true;
}
export interface Contact extends Rec, Card {
  name: string;
  status: "pending" | "incoming" | "active";
  reqId: string;
  /** Karşı tarafın saatine göre ilişkinin başladığı an; eski zarfların yeniden oynatılmasını engeller. */
  epoch: number;
  tokenTs: number;
  nameTs: number;
  /** Yalnızca karşı taraf numarasını arkadaşlarına açtıysa. */
  phone?: string;
  /** Bildirim açtıysa zilinin anahtarı: kişisel bir şey gönderirken teslim anahtarı yerine kullanılır. */
  bell?: string;
  verified?: boolean;
}
export interface Circle extends Rec {
  name: string;
  members: string[];
}
export interface ImageRef {
  id: string;
  key: string;
  w: number;
  h: number;
  /** Sunucudaki kopyayı silme anahtarı. */
  del?: string;
}
export interface Post extends Rec {
  from: string;
  ts: number;
  text: string;
  exp: number;
  /** Süreyi son değiştiren mesajın zamanı; eskisi yeniden oynatılıp süreyi uzatamasın. */
  et?: number;
  img?: ImageRef;
  /** Yazı karesinin zemini (bkz. look.ts). Yoksa paylaşanın rengi kullanılır. */
  bg?: string;
  /** Yalnızca kendi paylaşımlarımızda. */
  to?: string[];
  audience?: string;
  group?: string;
}
export interface Reply extends Rec {
  post: string;
  peer: string;
  mine: boolean;
  ts: number;
  text: string;
  /** Grup yanıtları tüm üyelere açıktır; diğerleri yalnızca iki kişi arasındadır. */
  group?: string;
}
export interface React extends Rec {
  post: string;
  from: string;
  on: boolean;
}
export interface Dm extends Rec {
  peer: string;
  mine: boolean;
  ts: number;
  text: string;
  exp: number;
  img?: ImageRef;
  /** Fotoğraf bir kez açılır; açılınca iki taraftan ve sunucudan silinir. */
  once?: true;
  opened?: true;
}
export interface Report extends Rec {
  group: string;
  post: string;
  from: string;
  why: string;
}
export interface OutItem extends Rec {
  card: Card;
  msg: Pick<Message, "id" | "t" | "ts" | "b">;
}

export interface Privacy {
  u: number;
  /** Numaramı bilen beni bulabilsin mi. */
  findable: boolean;
  /** Arkadaşlarım numaramı görsün mü. */
  showPhone: boolean;
  /** Karşılıklıdır: kapalıysa başkalarınınki de görünmez. */
  lastSeen: boolean;
  readReceipts: boolean;
  /** Yeni arkadaşlık isteği alınsın mı. */
  requests: boolean;
  lockMinutes: number;
  postDays: number;
  dmDays: number;
}
export const DEFAULT_PRIVACY: Privacy = {
  u: 0, findable: false, showPhone: false, lastSeen: false, readReceipts: false, requests: true,
  lockMinutes: 10, postDays: 7, dmDays: 30,
};

export interface State {
  v: 1;
  me: { u: number; name: string; phone: string };
  privacy: Privacy;
  token: { u: number; v: string };
  /** Bildirim açıkken arkadaşlara verilen zil anahtarı. `asked`: önerimiz yanıtlandı, bir daha sorulmaz. */
  bell: { u: number; v: string; asked?: true };
  contacts: Record<string, Contact>;
  circles: Record<string, Circle>;
  posts: Record<string, Post>;
  replies: Record<string, Reply>;
  reacts: Record<string, React>;
  dms: Record<string, Dm>;
  reads: Record<string, { u: number }>;
  ttl: Record<string, { u: number; days: number }>;
  /** Kişinin son görülme anı. */
  seen: Record<string, { u: number }>;
  /** Kişinin okuduğu son mesajımızın zamanı. */
  readBy: Record<string, { u: number; ts: number }>;
  outbox: Record<string, OutItem>;
  groups: Record<string, Group>;
  /** Sahibi olduğumuz gruplara katılım istekleri; anahtar `grup.kişi`. */
  joins: Record<string, Join>;
  /** Arkadaş olmayan grup üyelerinin yenilenmiş teslim anahtarları. */
  peers: Record<string, { u: number; token: string }>;
  /** Bir ödemenin iki kez kullanılmasını engeller. */
  paid: Record<string, { u: number; group: string; from: string; asset: string; amount: string }>;
  /** Cüzdanla giriş bağlıysa anahtarı. */
  locker: { u: number; seed: string };
  look: Look;
  blocked: Record<string, { u: number; del?: true; name: string }>;
  /** Sahibi olduğumuz gruplarda bildirilen paylaşımlar; anahtar `paylaşım.bildiren`. */
  reports: Record<string, Report>;
  prefs: Record<string, Pref>;
  jobs: Record<string, Job>;
  orders: Record<string, Order>;
  steps: Record<string, Step>;
}

const SINGLES = ["me", "privacy", "locker", "token", "bell", "look"] as const;
const MAPS = [
  "contacts", "circles", "posts", "replies", "reacts", "dms", "reads", "ttl", "seen", "readBy", "groups", "joins", "peers", "paid", "blocked", "reports", "prefs", "jobs", "orders", "steps", "outbox",
] as const;

export const newState = (name: string, phone = "", now = Date.now()): State => ({
  v: 1,
  me: { u: now, name, phone },
  privacy: { ...DEFAULT_PRIVACY },
  token: { u: now, v: b64(random(16)) },
  bell: { u: now, v: "" },
  contacts: {}, circles: {}, posts: {}, replies: {}, reacts: {}, dms: {}, reads: {}, ttl: {}, seen: {}, readBy: {}, outbox: {}, groups: {}, joins: {}, peers: {}, paid: {},
  blocked: {}, reports: {}, prefs: {}, jobs: {}, orders: {}, steps: {},
  locker: { u: now, seed: "" },
  look: { ...DEFAULT_LOOK },
});

/** Eski sürümde kaydedilmiş kasalardaki eksik alanları tamamlar. */
export const upgrade = (s: State): State => {
  const base = newState(s.me.name, "", 0);
  return { ...base, ...s, me: { ...base.me, ...s.me }, privacy: { ...base.privacy, ...s.privacy } };
};

export const live = <T extends { u: number }>(map: Record<string, T>): [string, T][] =>
  Object.entries(map).filter(([, r]) => !(r as Rec).del);
export const get = <T extends Rec>(map: Record<string, T>, id: string): T | undefined => {
  const r = Object.hasOwn(map, id) ? map[id] : undefined;
  return r && !r.del ? r : undefined;
};
export const tomb = (map: Record<string, any>, id: string, now: number, extra = {}) => {
  map[id] = { u: Math.max(now, (map[id]?.u ?? 0) + 1), del: true, ...extra };
};

export const myCard = (s: State, k: Keys): Card => ({
  sign: k.id,
  box: boxPrint(k.box.publicKey),
  mb: b64(k.mailbox.publicKey),
  token: s.token.v,
});

export function merge(a: State, b: State): State {
  const out: any = { v: 1 };
  for (const key of SINGLES) out[key] = b[key].u > a[key].u ? b[key] : a[key];
  for (const m of MAPS) {
    const res: Record<string, any> = { ...a[m] };
    for (const [id, r] of Object.entries(b[m])) if (!res[id] || r.u > res[id].u) res[id] = r;
    out[m] = res;
  }
  // Bir cihaz kişiyi düzenlerken diğeri yeni anahtar almış olabilir: en yeni teslim anahtarını koru.
  for (const [id, c] of live((out as State).contacts)) {
    for (const o of [a.contacts[id], b.contacts[id]])
      if (o && !o.del && o.tokenTs > c.tokenTs) out.contacts[id] = { ...out.contacts[id], token: o.token, tokenTs: o.tokenTs };
  }
  return out;
}

/** Süresi dolanları siler. Bir şey değiştiyse true döner. */
export function prune(s: State, now = Date.now()): boolean {
  let changed = dropOrphans(s);
  const kill = (map: Record<string, any>, id: string) => {
    tomb(map, id, now);
    changed = true;
  };
  if (announceLate(s, now)) changed = true;
  for (const [id, p] of live(s.posts)) if (expired(p.exp, now)) kill(s.posts, id);
  for (const [id, d] of live(s.dms)) if (expired(d.exp, now)) kill(s.dms, id);
  for (const m of ["replies", "reacts", "reports"] as const)
    for (const [id, r] of live<Reply | React | Report>(s[m])) if (!get(s.posts, r.post)) kill(s[m], id);
  for (const [id, j] of live(s.jobs)) if (!j.sent && !canSee(s, j)) kill(s.jobs, id);
  for (const [id, x] of live(s.steps)) if (!get(s.orders, x.order)) kill(s.steps, id);
  for (const [id, o] of live(s.outbox)) if (o.u < now - OUTBOX_DAYS * DAY) kill(s.outbox, id);
  for (const m of MAPS)
    for (const [id, r] of Object.entries(s[m]))
      if ((r as Rec).del && r.u < now - (m === "outbox" ? SENT_DAYS : TOMB_DAYS) * DAY) {
        delete s[m][id];
        changed = true;
      }
  return changed;
}

/** Bağımız kalmayan kişiden ya da çıktığımız gruptan kalanları siler. İz bırakmaz, çünkü her cihaz aynı kuralla aynı sonuca varır;
    böylece mesaj yağdıran biri engellenince geriye yer tutan bir şey kalmaz. */
export function dropOrphans(s: State): boolean {
  const known = new Map<string, boolean>();
  const tied = (person: string, group?: string) => {
    const key = `${group}.${person}`;
    let ok = known.get(key);
    if (ok === undefined) {
      const g = group ? get(s.groups, group) : undefined;
      const inside = g?.status === "owner" || g?.status === "member";
      // `solo` grupta üye öbür üyeleri görmez; onların önceki paylaşımları durur.
      ok = !get(s.blocked, person) && (group ? inside && ((g!.solo && g!.status === "member") || g!.members.some((m) => m.sign === person)) : !!get(s.contacts, person));
      known.set(key, ok);
    }
    return ok;
  };
  let changed = false;
  const sweep = <T extends Rec>(map: Record<string, T>, keep: (r: T) => boolean) => {
    for (const [id, r] of live(map))
      if (!keep(r)) {
        delete map[id];
        changed = true;
      }
  };
  sweep(s.posts, (p) => (p.to && !p.group) || tied(p.from, p.group));
  sweep(s.dms, (d) => tied(d.peer));
  sweep(s.replies, (r) => tied(r.peer, r.group));
  return changed;
}

/** Yer açmak için vazgeçilebilecek bir parça. */
interface Piece {
  /** Kimin yığınında: arkadaş, grup ya da arkadaş olmayan herkes. Silinmiş kayıtların izleri ayrı bir yığındır. */
  pile: string;
  /** Aynı yığında önce küçük olanlar gider: 0 içerik, 1 davet, vitrin ve bitmiş iş, 2 süren iş ve bekleyen gönderi. */
  rank: number;
  ts: number;
  size: number;
  drop: () => void;
}
function pieces(s: State): Piece[] {
  const out: Piece[] = [];
  const now = tick();
  const pileOf = (person: string) => (get(s.contacts, person) ? person : "*");
  const add = (map: Record<string, any>, id: string, pile: string, rank: number, ts: number, extra = 0) =>
    out.push({ pile, rank, ts, size: JSON.stringify(map[id]).length + extra, drop: () => tomb(map, id, now) });
  for (const [id, p] of live(s.posts)) if (!p.to) add(s.posts, id, p.group ?? pileOf(p.from), 0, p.ts);
  for (const [id, d] of live(s.dms)) if (!d.mine) add(s.dms, id, pileOf(d.peer), 0, d.ts);
  for (const [id, r] of live(s.replies)) if (!r.mine) add(s.replies, id, r.group ?? pileOf(r.peer), 0, r.ts);
  const weight = new Map<string, number>();
  const closed = new Set<string>();
  for (const [id, x] of live(s.steps)) {
    const o = get(s.orders, x.order);
    if (o && !x.mine && x.t === "say") add(s.steps, id, pileOf(o.peer), 0, x.ts);
    else weight.set(x.order, (weight.get(x.order) ?? 0) + JSON.stringify(x).length);
    if (x.t === "end" || x.t === "done") closed.add(x.order);
  }
  for (const [id, o] of live(s.orders)) add(s.orders, id, pileOf(o.peer), closed.has(id) ? 1 : 2, o.ts, weight.get(id));
  for (const [id, j] of live(s.jobs)) if (!j.sent) add(s.jobs, id, pileOf(j.from), 1, j.ts);
  for (const [id, g] of live(s.groups)) if (g.status === "invited" || g.status === "closed") add(s.groups, id, pileOf(g.owner), 1, g.u);
  for (const [id, o] of live(s.outbox)) add(s.outbox, id, pileOf(o.card.sign), 2, o.u);
  for (const m of ["posts", "dms", "replies", "reacts", "steps", "orders", "jobs", "groups", "joins", "reports", "outbox"] as const)
    for (const [id, r] of Object.entries<Rec>(s[m])) if (r.del) out.push({ pile: "", rank: 0, ts: r.u, size: 60, drop: () => void delete s[m][id] });
  return out;
}

/** Kasayı metne çevirir. Sınırı aşıyorsa en çok yer kaplayan kişi ya da gruptan gelenlerin en eskilerinden vazgeçer;
    böylece biri seni mesaja boğarak hesabını kilitleyemez, başkalarının yazdıklarını da sildiremez. */
export function serialize(s: State, max = MAX_STATE): string {
  let json = JSON.stringify(s);
  // UTF-8'de bir karakter en çok 3 bayttır; kısa metinde ayrıca saymaya gerek yok.
  const size = () => (json.length * 3 <= max ? 0 : new TextEncoder().encode(json).length);
  while (size() > max) {
    const piles = new Map<string, { size: number; list: Piece[] }>();
    for (const p of pieces(s)) {
      const pile = piles.get(p.pile) ?? { size: 0, list: [] };
      pile.size += p.size;
      pile.list.push(p);
      piles.set(p.pile, pile);
    }
    const [top] = [...piles.values()].sort((a, b) => b.size - a.size);
    if (!top) throw new Error("Hesap alanın doldu. Yer açmak için eski paylaşımlarını sil.");
    const list = top.list.sort((a, b) => a.rank - b.rank || a.ts - b.ts).filter((p, _, all) => p.rank === all[0]!.rank);
    for (const p of list.slice(0, Math.ceil(list.length / 5))) p.drop();
    prune(s);
    json = JSON.stringify(s);
  }
  return json;
}

/* ---------- Yerel işlemler ---------- */

let lastTs = 0;
/** Aynı milisaniyedeki mesajlar da sıralı kalsın. */
export const tick = () => (lastTs = Math.max(Date.now(), lastTs + 1));

/** Gönderilecekler kutusuna koyar; sıra `msg.ts`e göredir. Aynı `slot`ta bekleyen varsa yerini alır ve onun sırasında kalır. */
export function queue(s: State, card: Card, t: string, b: unknown, id = newId(), slot = newId()): string {
  const now = tick();
  const ts = get(s.outbox, slot)?.msg.ts ?? now;
  s.outbox[slot] = { u: Math.max(now, (s.outbox[slot]?.u ?? 0) + 1), card: bare(card), msg: { id, t, ts, b } };
  return id;
}
/** Henüz gitmemiş gönderiyi geri çeker. */
export const unqueue = (s: State, slot: string) => {
  if (get(s.outbox, slot)) tomb(s.outbox, slot, tick());
};

/** Grup ve vitrin bilgisi gönderilirken son haliyle doldurulur: beklerken kutuda yer kaplamaz, eskisi gitmez. Artık gerekmiyorsa undefined. */
export function fill(s: State, k: Keys, { card, msg }: OutItem): OutItem["msg"] | undefined {
  const { g, j } = msg.b as { g: string; j: string };
  const b = msg.t === "ginfo" ? infoFor(s, g, card.sign) : msg.t === "job" ? jobFor(s, k, j, card.sign) : msg.b;
  return b && { ...msg, b };
}

/** Kişinin bilinen en yeni teslim bilgisi: arkadaş, ortak grup üyesi ya da birlikte iş yaptığımız biri. */
export function cardOf(s: State, id: string): Card | undefined {
  const c = get(s.contacts, id);
  if (c) return c;
  const m = peersOf(s).get(id);
  return m && { ...m, token: get(s.peers, id)?.token ?? m.token };
}

export const setLocker = (s: State, seed: string) => void (s.locker = { u: tick(), seed });

export const friends = (s: State) => live(s.contacts).filter(([, c]) => c.status === "active");

/** Arkadaşlara gösterilen bilgiler. Numara yalnızca izin verildiyse eklenir. */
const profile = (s: State) => ({ name: s.me.name, phone: s.privacy.showPhone ? s.me.phone : "", bell: s.bell.v });
const sharedPhone = (v: unknown) => (typeof v === "string" && /^\+[1-9]\d{7,14}$/.test(v) ? v : undefined);
const sharedBell = (v: unknown) => (isToken(v) ? v : undefined);

/** Bildirimleri açar ya da kapatır; zil anahtarı yalnızca arkadaşlara gider. */
export function setBell(s: State, on: boolean) {
  s.bell = { u: tick(), v: on ? b64(random(16)) : "", asked: true };
  broadcast(s, "profile", profile(s));
}
export const skipBell = (s: State) => void (s.bell = { ...s.bell, u: tick(), asked: true });

/** Zili çalacak kadar kişisel bir şeyse alıcının zil anahtarı: mesaj, yanıt, davet, katılım isteği, iş. Paylaşım ve beğeni çalmaz. */
export function bellFor(s: State, { card, msg }: OutItem): string | undefined {
  const c = get(s.contacts, card.sign);
  if (c?.status !== "active") return;
  const post = msg.t === "reply" ? get(s.posts, (msg.b as { post: string }).post) : undefined;
  return ["dm", "ginvite", "gjoin", "gpay", "jask", "jstep"].includes(msg.t) || (post && (!post.group || post.from === card.sign)) ? c.bell : undefined;
}

export const clean = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Gönderilecek metin: bağlantılardaki izleme kodları atılır, cüzdan ve kurtarma kelimeleri durdurulur. */
export function compose(raw: string, max: number): string {
  const text = clean(cleanLinks(raw), max);
  if (hasSecretWords(text))
    throw new Error("Bu metin cüzdan ya da kurtarma kelimelerine benziyor, bu yüzden göndermedik. Bu kelimeleri senden isteyen herkes dolandırıcıdır.");
  return text;
}

/** Aynı adı kullanan başka bir arkadaş varsa döner; taklit hesaplara karşı uyarmak için. */
export const namesake = (s: State, id: string, name: string) => friends(s).find(([f, c]) => f !== id && plainName(c.name) === plainName(name))?.[1];

export function addByInvite(s: State, k: Keys, card: Card): "requested" | "accepted" {
  if (card.sign === k.id) throw new Error("Bu senin kendi davet kodun.");
  const c = get(s.contacts, card.sign);
  if (c?.status === "active") throw new Error(`${c.name} zaten arkadaşın.`);
  if (c?.status === "incoming") {
    accept(s, k, card.sign);
    return "accepted";
  }
  const reqId = queue(s, card, "request", { card: myCard(s, k), name: s.me.name, inv: card.token });
  s.contacts[card.sign] = {
    ...card, u: tick(), name: "", status: "pending", reqId,
    epoch: s.contacts[card.sign]?.epoch ?? 0, tokenTs: 0, nameTs: 0,
  };
  return "requested";
}

export function accept(s: State, k: Keys, id: string) {
  const c = get(s.contacts, id);
  if (c?.status !== "incoming") return;
  s.contacts[id] = { ...c, u: tick(), status: "active" };
  queue(s, c, "accept", { re: c.reqId, ...profile(s), token: s.token.v });
}

export const rotateToken = (s: State) => rotate(s);
function rotate(s: State, except?: string) {
  s.token = { u: tick(), v: b64(random(16)) };
  if (s.bell.v) s.bell = { ...s.bell, u: tick(), v: b64(random(16)) };
  for (const [, c] of live(s.contacts)) if (c.status !== "incoming") queue(s, c, "token", { token: s.token.v, ...(c.status === "active" && { bell: s.bell.v }) });
  // Çıkarılan kişiyle iş sürüyorsa o iş için ulaşabilsin.
  const busy = live(s.orders).some(([, o]) => o.peer === except);
  for (const id of peersOf(s).keys()) if ((id !== except || busy) && !get(s.contacts, id)) queue(s, cardOf(s, id)!, "token", { token: s.token.v });
}

function forget(s: State, id: string, now: number) {
  // Ortak grup ya da süren iş varsa arkadaşlık bitse de ona ulaşabilelim.
  const c = get(s.contacts, id);
  if (c && c.tokenTs > (s.peers[id]?.u ?? 0) && peersOf(s).has(id)) s.peers[id] = { u: c.tokenTs, token: c.token };
  tomb(s.contacts, id, now, { epoch: s.contacts[id]?.epoch ?? 0 });
  for (const [cid, c] of live(s.circles))
    if (c.members.includes(id)) s.circles[cid] = { ...c, u: now, members: c.members.filter((m) => m !== id) };
  dropOrphans(s);
  for (const [rid, r] of live(s.reacts)) if (r.from === id) tomb(s.reacts, rid, now);
  for (const [oid, o] of live(s.outbox)) if (o.card.sign === id) tomb(s.outbox, oid, now);
}

/** Arkadaşı çıkarır (ya da isteği reddeder) ve teslim anahtarını yeniler. */
export function removeContact(s: State, id: string) {
  const c = get(s.contacts, id);
  if (!c) return;
  if (c.status === "active") {
    // Bizden ona gitmiş paylaşımların kopyaları da silinsin.
    forget(s, id, tick());
    queue(s, c, "bye", {});
    rotate(s, id);
  } else {
    forget(s, id, tick());
    // Geri çekilen istek karşı tarafta da kapansın. Reddedilen isteğin sahibine ise haber verilmez.
    if (c.status === "pending") queue(s, c, "bye", {});
  }
}

/** Çıkarır ve engeller: kurduğu gruplardan ayrılırız, bizimkilerden çıkarılır, ondan gelen hiçbir şey işlenmez. */
export function block(s: State, k: Keys, id: string, name: string) {
  if (id === k.id) return;
  removeContact(s, id);
  endOrders(s, k, id);
  cutTies(s, k, id);
  s.blocked[id] = { u: tick(), name };
}
export const unblock = (s: State, id: string) => tomb(s.blocked, id, tick());

export const setLook = (s: State, patch: Partial<Omit<Look, "u">>) => void (s.look = { ...s.look, ...patch, u: tick() });

export function addPost(s: State, k: Keys, o: { text: string; circle?: string; group?: string; days: number; img?: ImageRef; bg?: string }): string {
  const text = compose(o.text, MAX_POST);
  if (!text && !o.img) throw new Error("Paylaşım boş olamaz.");
  const circle = o.circle ? get(s.circles, o.circle) : undefined;
  // Seçilen çember silinmişse sessizce herkese gitmesin.
  if (o.circle && !circle) throw new Error("Seçtiğin çember artık yok.");
  const group = o.group ? memberOf(s, o.group, k.id) : undefined;
  if (o.group && !group) throw new Error("Bu grubun üyesi değilsin.");
  if (group?.solo && group.status !== "owner") throw new Error("Bu grupta yalnızca sahibi paylaşır.");
  const to = group
    ? group.members.filter((m) => m.sign !== k.id && !get(s.blocked, m.sign)).map((m) => m.sign)
    : friends(s).filter(([id]) => !circle || circle.members.includes(id)).map(([id]) => id);
  const id = newId();
  const ts = tick();
  if (!validDays(o.days)) throw new Error("Geçersiz süre.");
  const exp = expiry(ts, o.days);
  const bg = o.img ? undefined : bgFrom(o.bg);
  s.posts[id] = { u: ts, from: k.id, ts, text, exp, img: o.img, bg, to, audience: group?.name ?? circle?.name, group: o.group };
  for (const f of to) queue(s, cardOf(s, f)!, "post", { text, exp, img: imageFrom(o.img), bg, group: o.group }, id);
  return id;
}

const tellAudience = (s: State, p: Post, t: string, b: unknown) => {
  // Gruba sonradan katılanlar eski paylaşımları almaz; yalnızca gönderilenlere haber verilir.
  for (const f of p.to ?? []) {
    const c = cardOf(s, f);
    if (c) queue(s, c, t, b);
  }
};

/** Başkasının paylaşımı yalnızca bizden kalkar; kendi paylaşımımız ya da kendi grubumuzdaki, istenirse herkesten. */
export function deletePost(s: State, k: Keys, id: string, everyone: boolean) {
  const p = get(s.posts, id);
  if (!p) return;
  tomb(s.posts, id, tick());
  if (everyone && p.from === k.id) tellAudience(s, p, "delete", { id });
  else if (everyone && p.group && get(s.groups, p.group)?.status === "owner") tellGroup(s, k, p.group, "delete", { id });
}

/** Paylaşımın kalan ömrünü şu andan başlayarak değiştirir. */
export function setPostDays(s: State, k: Keys, id: string, days: number) {
  const p = get(s.posts, id);
  if (!p || p.from !== k.id || !validDays(days)) return;
  const u = tick();
  const exp = expiry(u, days);
  s.posts[id] = { ...p, u, exp };
  tellAudience(s, p, "expire", { id, exp });
}

export function toggleReact(s: State, k: Keys, postId: string) {
  const p = get(s.posts, postId);
  const c = p && cardOf(s, p.from);
  if (!p || (!p.group && !c)) return;
  const key = `${postId}.${k.id}`;
  const on = !get(s.reacts, key)?.on;
  s.reacts[key] = { u: tick(), post: postId, from: k.id, on };
  if (p.group) tellGroup(s, k, p.group, "react", { post: postId, on });
  else queue(s, c!, "react", { post: postId, on });
}

const tellGroup = (s: State, k: Keys, group: string, t: string, b: unknown, id = newId()) => {
  for (const m of memberOf(s, group, k.id)?.members ?? []) if (m.sign !== k.id && !get(s.blocked, m.sign)) queue(s, cardOf(s, m.sign)!, t, b, id);
};

export function addGroupReply(s: State, k: Keys, postId: string, raw: string) {
  const text = compose(raw, MAX_POST);
  const p = get(s.posts, postId);
  if (!text || !p?.group || !memberOf(s, p.group, k.id)) return;
  const id = newId();
  tellGroup(s, k, p.group, "reply", { post: postId, text }, id);
  const ts = tick();
  s.replies[id] = { u: ts, post: postId, peer: k.id, mine: true, ts, text, group: p.group };
}

/** Yanıtlar yalnızca paylaşan ile yanıtlayan arasındadır. */
export function addReply(s: State, postId: string, peer: string, raw: string) {
  const text = compose(raw, MAX_POST);
  const c = get(s.contacts, peer);
  if (!text || !c || !get(s.posts, postId)) return;
  const id = queue(s, c, "reply", { post: postId, text });
  const ts = tick();
  s.replies[id] = { u: ts, post: postId, peer, mine: true, ts, text };
}

export const dmDaysFor = (s: State, peer: string) => s.ttl[peer]?.days ?? s.privacy.dmDays;

export function sendDm(s: State, peer: string, raw: string, img?: ImageRef, once = false) {
  const text = compose(raw, MAX_TEXT);
  const c = get(s.contacts, peer);
  if ((!text && !img) || c?.status !== "active") return;
  const days = dmDaysFor(s, peer);
  const only = once && img ? { once: true as const } : {};
  // Bir kez açılan fotoğrafta silme anahtarı alıcıya da gider: açtığı an sunucudaki kopyayı o siler.
  const id = queue(s, c, "dm", { text, days, img: only.once ? img : imageFrom(img), ...only });
  const ts = tick();
  s.dms[id] = { u: ts, peer, mine: true, ts, text, exp: expiry(ts, days), img, ...only };
}

export function deleteDm(s: State, id: string, everyone: boolean) {
  const d = get(s.dms, id);
  if (!d) return;
  tomb(s.dms, id, tick());
  const c = get(s.contacts, d.peer);
  if (everyone && d.mine && c?.status === "active") queue(s, c, "undm", { id });
}

/** Bir kez açılan fotoğrafı açılmış sayar: bizdeki bağlantısı silinir, gönderene haber gider. */
export function markOpened(s: State, id: string) {
  const d = get(s.dms, id);
  if (!d?.once || d.mine || !d.img) return;
  s.dms[id] = { ...d, u: tick(), img: undefined, opened: true };
  const c = get(s.contacts, d.peer);
  if (c?.status === "active") queue(s, c, "opened", { id });
}

export function rename(s: State, raw: string) {
  const name = clean(raw, MAX_NAME);
  if (!name || name === s.me.name) return;
  s.me = { ...s.me, u: tick(), name };
  broadcast(s, "profile", profile(s));
  for (const [id, g] of live(s.groups)) if (g.status === "member") queue(s, cardOf(s, g.owner) ?? g.card, "gname", { g: id, name });
}

const broadcast = (s: State, t: string, b: unknown) => {
  for (const [, c] of friends(s)) queue(s, c, t, b);
};

export function setPhone(s: State, phone: string) {
  s.me = { ...s.me, u: tick(), phone };
  if (s.privacy.showPhone) broadcast(s, "profile", profile(s));
}

export function setPrivacy(s: State, patch: Partial<Omit<Privacy, "u">>) {
  const old = s.privacy;
  s.privacy = { ...old, ...patch, u: tick() };
  if (s.privacy.showPhone !== old.showPhone) broadcast(s, "profile", profile(s));
  // Kapatınca arkadaşlardaki son bilgi de silinsin.
  if (old.lastSeen && !s.privacy.lastSeen) broadcast(s, "seen", { on: false });
}

export function announceSeen(s: State) {
  if (s.privacy.lastSeen) broadcast(s, "seen", { on: true });
}

export const setTtl = (s: State, peer: string, days: number) => void (s.ttl[peer] = { u: tick(), days });
export function markRead(s: State, peer: string) {
  const last = live(s.dms).filter(([, d]) => d.peer === peer && !d.mine).sort((a, b) => b[1].u - a[1].u)[0];
  s.reads[peer] = { u: tick() };
  const c = get(s.contacts, peer);
  if (last && c?.status === "active" && s.privacy.readReceipts) queue(s, c, "read", { id: last[0] });
}
/** Grubu son açtığımızdan beri gelen paylaşımlar. */
export const freshIn = (s: State, k: Keys, group: string) =>
  live(s.posts).filter(([, p]) => p.group === group && p.from !== k.id && p.u > (s.reads[group]?.u ?? 0)).length;
/** Grup ya da iş sayfası açıldı. Kimseye bildirilmez. */
export const markSeen = (s: State, id: string) => void (s.reads[id] = { u: tick() });
export const setPref = (s: State, group: string, patch: Partial<Pref>) => void (s.prefs[group] = { ...get(s.prefs, group), ...patch, u: tick() });
export const setVerified = (s: State, id: string, verified: boolean) => {
  const c = get(s.contacts, id);
  if (c) s.contacts[id] = { ...c, u: tick(), verified };
};
export const saveCircle = (s: State, id: string, name: string, members: string[]) => {
  const n = clean(name, MAX_NAME);
  if (!n) throw new Error("Çembere bir ad ver.");
  s.circles[id] = { u: tick(), name: n, members };
};
export const deleteCircle = (s: State, id: string) => tomb(s.circles, id, tick());

/* ---------- Gelen mesajlar ---------- */

/** İmzası doğrulanmış bir mesajı uygular. Tanınmayan ya da izinsiz olan her şey yok sayılır. */
export function apply(s: State, k: Keys, m: Message, now = Date.now()): void {
  const { from, b } = m;
  if (from === k.id || m.ts < now - STALE_DAYS * DAY || get(s.blocked, from)) return;
  const ts = Math.min(m.ts, now);
  const old = Object.hasOwn(s.contacts, from) ? s.contacts[from] : undefined;
  const c = old && !old.del ? old : undefined;

  if (m.t === "request") {
    if (!isCard(b.card) || b.card.sign !== from || (old && old.epoch >= m.ts)) return;
    // İptal edilmiş bir davetle gelen istekler görünmez.
    if (!c && (b.inv !== s.token.v || !s.privacy.requests || live(s.contacts).filter(([, x]) => x.status === "incoming").length >= MAX_REQUESTS)) return;
    if (c && c.box !== b.card.box) return;
    s.contacts[from] = {
      u: Math.max(now, (old?.u ?? 0) + 1),
      ...bare(b.card),
      name: clean(b.name, MAX_NAME) || "İsimsiz",
      status: c && c.status !== "incoming" ? "active" : "incoming",
      reqId: m.id, epoch: m.ts, tokenTs: m.ts, nameTs: m.ts,
      verified: c?.verified,
    };
    if (c?.status === "pending") queue(s, s.contacts[from]!, "profile", profile(s));
    // Zaten arkadaşsak karşı taraf hesabını sıfırlamış olabilir; bekletmeden onayla.
    if (c?.status === "active") queue(s, s.contacts[from]!, "accept", { re: m.id, ...profile(s), token: s.token.v });
    return;
  }

  if (applyGroup(s, k, m, now) || applyJob(s, k, m, now) || !c) return;
  const put = (patch: Partial<Contact>) => void (s.contacts[from] = { ...c, ...patch, u: Math.max(now, c.u + 1) });

  if (m.t === "accept") {
    if (c.status !== "pending" || b.re !== c.reqId || !isToken(b.token)) return;
    put({
      phone: sharedPhone(b.phone), bell: sharedBell(b.bell), status: "active", name: clean(b.name, MAX_NAME) || "İsimsiz",
      token: b.token, epoch: m.ts, tokenTs: m.ts, nameTs: m.ts,
    });
    if (s.privacy.showPhone || s.bell.v) queue(s, s.contacts[from]!, "profile", profile(s));
    return;
  }
  if (m.t === "token") {
    if (isToken(b.token) && m.ts > c.tokenTs) put({ token: b.token, tokenTs: m.ts, bell: sharedBell(b.bell) });
    return;
  }

  if (m.t === "bye") {
    if (c.status !== "pending" && m.ts > c.epoch) forget(s, from, now);
    return;
  }

  // Önceki arkadaşlıktan kalan zarflar yeniden oynatılamaz; pay, karşı tarafın iki cihazı arasındaki saat farkı içindir.
  if (c.status !== "active" || m.ts < c.epoch - HOUR) return;
  switch (m.t) {
    case "profile": {
      const name = clean(b.name, MAX_NAME);
      if (name && m.ts > c.nameTs) put({ name, phone: sharedPhone(b.phone), bell: sharedBell(b.bell), nameTs: m.ts });
      return;
    }
    case "post": {
      const text = clean(b.text, MAX_POST);
      const img = imageFrom(b.img);
      if (Object.hasOwn(s.posts, m.id) || (!text && !img) || !validExp(b.exp, now)) return;
      // Grup alanı buraya ulaştıysa o grubun üyesi değiliz.
      if (b.group === undefined) s.posts[m.id] = { u: now, from, ts, text, img, bg: bgFrom(b.bg), exp: b.exp };
      return;
    }
    case "delete":
      if (typeof b.id === "string" && get(s.posts, b.id)?.from === from) tomb(s.posts, b.id, now);
      return;
    case "expire": {
      const p = typeof b.id === "string" ? get(s.posts, b.id) : undefined;
      if (p?.from === from) expireAt(s, b.id, b.exp, m.ts, now);
      return;
    }
    case "seen":
      if ((s.seen[from]?.u ?? 0) < ts) s.seen[from] = b.on === true ? { u: ts } : ({ u: ts, del: true } as Rec);
      return;
    case "read": {
      const d = typeof b.id === "string" ? get(s.dms, b.id) : undefined;
      if (d?.mine && d.peer === from && (s.readBy[from]?.ts ?? 0) < d.ts) s.readBy[from] = { u: now, ts: d.ts };
      return;
    }
    case "react": {
      if (typeof b.post !== "string" || get(s.posts, b.post)?.from !== k.id || get(s.posts, b.post)?.group) return;
      const key = `${b.post}.${from}`;
      if ((s.reacts[key]?.u ?? 0) < m.ts) s.reacts[key] = { u: m.ts, post: b.post, from, on: b.on === true };
      return;
    }
    case "reply": {
      const p = typeof b.post === "string" ? get(s.posts, b.post) : undefined;
      const text = clean(b.text, MAX_POST);
      const allowed = p && !p.group && (p.from === from || (p.from === k.id && p.to?.includes(from)));
      if (!allowed || !text || Object.hasOwn(s.replies, m.id)) return;
      s.replies[m.id] = { u: now, post: b.post, peer: from, mine: false, ts, text };
      return;
    }
    case "dm": {
      const text = clean(b.text, MAX_TEXT);
      const img = imageFrom(b.img);
      if ((!text && !img) || !validDays(b.days) || Object.hasOwn(s.dms, m.id)) return;
      const exp = expiry(ts, b.days);
      if (expired(exp, now)) return;
      const only = img && b.once === true ? { once: true as const } : {};
      if (img && only.once && /^[\w-]{22}$/.test(b.img.del)) img.del = b.img.del;
      s.dms[m.id] = { u: now, peer: from, mine: false, ts, text, exp, img, ...only };
      return;
    }
    case "undm":
    case "opened": {
      const d = typeof b.id === "string" ? get(s.dms, b.id) : undefined;
      if (d?.peer !== from) return;
      if (m.t === "undm" && !d.mine) tomb(s.dms, b.id, now);
      if (m.t === "opened" && d.mine && d.once) s.dms[b.id] = { ...d, u: Math.max(now, d.u + 1), img: undefined, opened: true };
      return;
    }
  }
}

/** Paylaşanın süreyi değiştiren mesajı. */
export function expireAt(s: State, id: string, exp: unknown, ts: number, now: number) {
  const p = s.posts[id]!;
  if (validExp(exp, now) && ts > (p.et ?? 0)) s.posts[id] = { ...p, u: Math.max(now, p.u + 1), exp, et: ts };
}

/** Gelen görsel bilgisini doğrular; silme anahtarını dışarıda bırakır. */
export const imageFrom = (i: any): ImageRef | undefined =>
  i && /^[A-Za-z0-9_-]{22}$/.test(i.id) && /^[A-Za-z0-9_-]{43}$/.test(i.key) && [i.w, i.h].every((n) => Number.isInteger(n) && n > 0 && n <= 4096)
    ? { id: i.id, key: i.key, w: i.w, h: i.h }
    : undefined;
export const bgFrom = (v: unknown) => (ebruOf(v) ? (v as string) : undefined);

export const unread = (s: State, peer: string) =>
  live(s.dms).filter(([, d]) => d.peer === peer && !d.mine && d.u > (s.reads[peer]?.u ?? 0)).length;
