// Hesabın tüm durumu: cihazda bellekte, sunucuda yalnızca şifreli kasa olarak durur.
// Her kayıt "son yazan kazanır" ile birleşir; böylece aynı hesap birden çok cihazda çalışır.
import { type Card, type Keys, type Message, type PageRef, b64, bare, boxPrint, newId, random, sha256, utf8 } from "./crypto";
import { applyFollow, friends, isFriend, meFor, tellAll, tellFriends, tellMe } from "./follow";
import { type Group, type Join, type Pref, announceLate, applyGroup, infoFor, peersOf } from "./groups";
import { type Job, type Order, type Step, applyJob, canSee, jobFor } from "./jobs";
import { DEFAULT_LOOK, type Look, ebruFor, ebruOf } from "./look";
import type { Show } from "./page";
import { type Post, type React, type Reply, applyPost, expiryBody, postBody } from "./posts";
import { type News, type Said, applyNote, pruneNews, rings } from "./talk";
import { cleanLinks, hasSecretWords } from "./text";

export const DAY = 86_400_000;
/** İçeriğin ömrü, gün olarak. 0: kullanıcı silene kadar durur. */
export const FOREVER = 0;
const MAX_DAYS = 3650;
/** Kasa bu boyutu aşarsa `serialize` yer açar. */
const MAX_STATE = 30 * 1024 * 1024;
export const validDays = (d: unknown): d is number => typeof d === "number" && d >= 0 && d <= MAX_DAYS;
export const expiry = (from: number, days: number) => (days === FOREVER ? 0 : from + days * DAY);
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
/** Sunucu zarfı 30 gün tutar; bundan eskisi ancak yeniden oynatılmış olabilir. */
const STALE_DAYS = 60;

export interface Rec {
  u: number;
  del?: true;
}
/** Takip ettiğimiz ya da bizi takip eden kişi. İki yön birbirinden bağımsızdır (bkz. follow.ts). */
export interface Contact extends Rec, Card {
  name: string;
  photo?: ImageRef;
  /** Biz onu: isteğimiz yanıt bekliyor ya da takip ediyoruz. */
  follow?: "asked" | "on";
  /** O bizi: onayımızı bekliyor ya da takip ediyor. */
  fan?: "asked" | "on";
  /** Son takip isteğimiz ve onunki. */
  reqId?: string;
  askId?: string;
  /** Karşı tarafın saatine göre: takibin başladığı, isteğinin yazıldığı ve hakkındaki son bilginin yazıldığı an. Eski zarflar yeniden oynatılamaz. */
  followTs: number;
  fanTs: number;
  infoTs: number;
  /** Bizim saatimize göre iki yönün son değiştiği an. */
  followU?: number;
  fanU?: number;
  /** Bizi takip etmek isterse onay beklemez. */
  welcome?: true;
  /** Yeni takip ettik; son paylaşımları sayfasından alınacak. */
  fresh?: true;
  page?: PageRef;
  /** Profili herkese açık. */
  open?: true;
  /** Adının takip listelerinde görünmesine izin veriyor. */
  show?: true;
  /** Yalnızca arkadaşsak ve numarasını açtıysa. */
  phone?: string;
  /** Bildirim açtıysa zilinin anahtarı: kişisel bir şey gönderirken teslim anahtarı yerine kullanılır. */
  bell?: string;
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
  /** Yeni takip isteği alınsın mı. */
  requests: boolean;
  /** Profilim herkese açık mı: bağlantıyı bilen görür, onaysız takip eder. */
  open: boolean;
  fans: Show;
  follows: Show;
  /** Takip ettiklerimin ve takipçilerimin listelerinde adım görünsün mü. */
  listed: boolean;
  /** Yeni paylaşımlarım yeniden paylaşılabilsin mi. */
  reshare: boolean;
  comments: boolean;
  lockMinutes: number;
  postDays: number;
  dmDays: number;
}
export const DEFAULT_PRIVACY: Privacy = {
  u: 0, findable: false, showPhone: false, lastSeen: false, readReceipts: false, requests: true,
  open: false, fans: "count", follows: "count", listed: false, reshare: false, comments: true,
  lockMinutes: 10, postDays: 7, dmDays: 30,
};
/** Profilimin görünen yüzü; adım `me` içindedir. */
export interface Face {
  u: number;
  bio: string;
  /** `boya.tohum`, "perde" ya da "photo". */
  cover: string;
  back?: ImageRef;
  photo?: ImageRef;
}

export interface State {
  v: 1;
  me: { u: number; name: string; phone: string };
  privacy: Privacy;
  face: Face;
  /** Ana teslim anahtarı: takip ettiklerimizde ve ortak grup üyelerinde. */
  token: { u: number; v: string };
  /** Bağlantılarda duran teslim anahtarı; yabancıların bırakabildiği ayrıca sınırlıdır. */
  door: { u: number; v: string };
  /** Profil sayfasının anahtarı. */
  page: { u: number; key: string };
  /** Bildirim açıkken arkadaşlara verilen zil anahtarı. `asked`: önerimiz yanıtlandı, bir daha sorulmaz. */
  bell: { u: number; v: string; asked?: true };
  contacts: Record<string, Contact>;
  circles: Record<string, Circle>;
  posts: Record<string, Post>;
  replies: Record<string, Reply>;
  reacts: Record<string, React>;
  news: Record<string, News>;
  said: Record<string, Said>;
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

const SINGLES = ["me", "privacy", "face", "locker", "token", "door", "page", "bell", "look"] as const;
const MAPS = [
  "contacts", "circles", "posts", "replies", "reacts", "news", "said", "dms", "reads", "ttl", "seen", "readBy", "groups", "joins", "peers", "paid", "blocked", "reports", "prefs", "jobs", "orders", "steps", "outbox",
] as const;

export const newState = (name: string, phone = "", now = Date.now()): State => ({
  v: 1,
  me: { u: now, name, phone },
  privacy: { ...DEFAULT_PRIVACY },
  face: { u: now, bio: "", cover: ebruFor(newId()) },
  token: { u: now, v: b64(random(16)) },
  door: { u: now, v: b64(random(16)) },
  page: { u: now, key: b64(random(32)) },
  bell: { u: now, v: "" },
  contacts: {}, circles: {}, posts: {}, replies: {}, reacts: {}, news: {}, said: {}, dms: {}, reads: {}, ttl: {}, seen: {}, readBy: {}, outbox: {}, groups: {}, joins: {}, peers: {}, paid: {},
  blocked: {}, reports: {}, prefs: {}, jobs: {}, orders: {}, steps: {},
  locker: { u: now, seed: "" },
  look: { ...DEFAULT_LOOK },
});

/** Eski sürümde kaydedilmiş kasalardaki eksik alanları tamamlar. */
export const upgrade = (s: State): State => {
  const base = newState(s.me.name, "", 0);
  const out: State = { ...base, ...s, me: { ...base.me, ...s.me }, privacy: { ...base.privacy, ...s.privacy } };
  if (!s.door) fromFriends(out);
  return out;
};
/** Arkadaşlıktan takibe geçiş. İki cihaz ayrı ayrı yapsa da aynı sonuca varsın diye anahtarlar eskisinden türer. */
function fromFriends(s: State) {
  const from = (what: string) => sha256(utf8(`perde-${what}\n${s.token.v}`));
  s.door = { u: s.token.u, v: b64(from("door").subarray(0, 16)) };
  s.page = { u: s.token.u, key: b64(from("page")) };
  s.face = { u: 0, bio: "", cover: ebruFor(s.token.v) };
  for (const [id, old] of Object.entries(s.contacts) as [string, any][]) {
    const { status, epoch = 0, tokenTs = 0, nameTs = 0, verified, ...c } = old;
    const times = { followTs: epoch, fanTs: epoch, infoTs: Math.max(tokenTs, nameTs) };
    if (c.del) s.contacts[id] = { ...c, ...times };
    else
      s.contacts[id] = {
        ...c, ...times, askId: c.reqId, followU: c.u, fanU: c.u, follow: status === "active" ? "on" : status === "pending" ? "asked" : undefined,
        fan: status === "active" ? "on" : status === "incoming" ? "asked" : undefined, welcome: status === "pending" || undefined,
      };
    if (verified) s.prefs[id] = { ...s.prefs[id], u: c.u, verified: true };
    if (status === "active") tellMe(s, id);
  }
  for (const p of Object.values(s.posts)) if (p.to) p.mine = true;
  for (const [id, r] of Object.entries(s.replies)) if (!r.group && !r.del) delete s.replies[id];
  for (const [id, r] of Object.entries(s.reacts)) if (!r.del && !get(s.posts, r.post)?.group) delete s.reacts[id];
  for (const j of Object.values(s.jobs) as any[]) if (!j.del) j.fans ??= j.friends;
}

export const live = <T extends { u: number }>(map: Record<string, T>): [string, T][] =>
  Object.entries(map).filter(([, r]) => !(r as Rec).del);
export const get = <T extends Rec>(map: Record<string, T>, id: string): T | undefined => {
  const r = Object.hasOwn(map, id) ? map[id] : undefined;
  return r && !r.del ? r : undefined;
};
export const tomb = (map: Record<string, any>, id: string, now: number, extra = {}) => {
  map[id] = { u: Math.max(now, (map[id]?.u ?? 0) + 1), del: true, ...extra };
};

/** Grup üyelerine verdiğimiz kart; ana teslim anahtarını taşır. */
export const myCard = (s: State, k: Keys): Card => ({ ...myDoor(s, k), token: s.token.v });
/** Bağlantılarda, rehberde ve açık profilde duran kart. */
export const myDoor = (s: State, k: Keys): Card => ({ sign: k.id, box: boxPrint(k.box.publicKey), mb: b64(k.mailbox.publicKey), token: s.door.v });

export function merge(a: State, b: State): State {
  const out: any = { v: 1 };
  for (const key of SINGLES) out[key] = b[key].u > a[key].u ? b[key] : a[key];
  for (const m of MAPS) {
    const res: Record<string, any> = { ...a[m] };
    for (const [id, r] of Object.entries(b[m])) if (!res[id] || r.u > res[id].u) res[id] = r;
    out[m] = res;
  }
  for (const id of Object.keys(out.contacts)) if (a.contacts[id] && b.contacts[id]) out.contacts[id] = mergeContact(a.contacts[id]!, b.contacts[id]!);
  return out;
}

const FOLLOW = ["follow", "followU", "followTs", "reqId", "welcome", "fresh"] as const;
const FAN = ["fan", "fanU", "fanTs", "askId"] as const;
/** Bir cihaz isteği onaylarken öbürü aynı kişiden haber almış olabilir: takip, takipçilik ve kişi bilgisi ayrı ayrı, en yeni hâliyle alınır.
    Çıkarılan takipçi böylece öbür cihazdaki eski kayıtla geri gelmez. */
function mergeContact(a: Contact, b: Contact): Contact {
  const [old, top] = a.u > b.u ? [b, a] : [a, b];
  if (old.del && top.del) return top;
  const newer = (at: "followU" | "fanU") => ((old[at] ?? 0) > (top[at] ?? 0) ? old : top);
  const pick = (from: Contact, keys: readonly (keyof Contact)[]) => Object.fromEntries(keys.map((x) => [x, from[x]]));
  const info = top.del || (!old.del && old.infoTs > top.infoTs) ? old : top;
  const out = { ...info, u: top.u, ...pick(newer("followU"), FOLLOW), ...pick(newer("fanU"), FAN) } as Contact;
  if (out.follow || out.fan) return out;
  const { followTs, fanTs, infoTs, followU, fanU } = out;
  return { u: top.u, del: true, followTs, fanTs, infoTs, followU, fanU } as Contact;
}

/** Süresi dolanları siler. Bir şey değiştiyse true döner. */
export function prune(s: State, now = Date.now()): boolean {
  const orphans = dropOrphans(s);
  let changed = pruneNews(s, now) || orphans;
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
  const inside = (group: string, person: string) => {
    const key = `${group}.${person}`;
    let ok = known.get(key);
    if (ok === undefined) {
      const g = get(s.groups, group);
      // `solo` grupta üye öbür üyeleri görmez; onların önceki paylaşımları durur.
      ok = !get(s.blocked, person) && (g?.status === "owner" || g?.status === "member") && ((!!g.solo && g.status === "member") || g.members.some((m) => m.sign === person));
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
  sweep(s.posts, (p) => (p.group ? inside(p.group, p.from) : p.mine || get(s.contacts, p.from)?.follow === "on"));
  // Biri takibi bırakınca eski yazışma iki tarafta da durur; ikisi de bırakınca silinir.
  sweep(s.dms, (d) => {
    const c = get(s.contacts, d.peer);
    return c?.follow === "on" || c?.fan === "on";
  });
  sweep(s.replies, (r) => !!r.group && inside(r.group, r.peer));
  return changed;
}

/** Yer açmak için vazgeçilebilecek bir parça. */
interface Piece {
  /** Kimin yığınında: tanıdığımız kişi, grup ya da geri kalan herkes. Silinmiş kayıtların izleri ayrı bir yığındır. */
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
  for (const [id, p] of live(s.posts)) if (!p.mine) add(s.posts, id, p.group ?? pileOf(p.from), 0, p.ts);
  for (const [id, d] of live(s.dms)) if (!d.mine) add(s.dms, id, pileOf(d.peer), 0, d.ts);
  for (const [id, n] of live(s.news)) add(s.news, id, pileOf(n.from), 0, n.ts);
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
  for (const m of ["posts", "dms", "replies", "reacts", "news", "steps", "orders", "jobs", "groups", "joins", "reports", "outbox"] as const)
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

/** Gönderilirken son hâliyle doldurulanlar: beklerken kutuda yer kaplamaz, eskisi gitmez. Artık gerekmiyorsa undefined. */
export function fill(s: State, k: Keys, { card, msg }: OutItem): OutItem["msg"] | undefined {
  const { g, j, p, me } = msg.b as { g: string; j: string; p: string; me: string };
  const b = msg.t === "ginfo" ? infoFor(s, g, card.sign) : msg.t === "job" ? jobFor(s, k, j, card.sign) : msg.t === "me" ? meFor(s, k, me)
    : msg.t === "post" ? postBody(s, p) : msg.t === "expire" ? expiryBody(s, p) : msg.b;
  return b && { ...msg, b };
}

/** Kişinin bilinen en yeni teslim bilgisi: tanıdığımız biri, ortak grup üyesi ya da birlikte iş yaptığımız kişi. */
export function cardOf(s: State, id: string): Card | undefined {
  const c = get(s.contacts, id);
  if (c) return c;
  const m = peersOf(s).get(id);
  return m && { ...m, token: get(s.peers, id)?.token ?? m.token };
}

export const setLocker = (s: State, seed: string) => void (s.locker = { u: tick(), seed });

/** Bildirimleri açar ya da kapatır; zil anahtarı yalnızca arkadaşlara gider. */
export function setBell(s: State, on: boolean) {
  s.bell = { u: tick(), v: on ? b64(random(16)) : "", asked: true };
  tellFriends(s);
}
export const skipBell = (s: State) => void (s.bell = { ...s.bell, u: tick(), asked: true });

/** Zili çalacak kadar kişisel bir şeyse alıcının zil anahtarı: mesaj, yorum, yanıt, davet, katılım isteği, iş. Paylaşım ve beğeni çalmaz. */
export function bellFor(s: State, { card, msg }: OutItem): string | undefined {
  const c = get(s.contacts, card.sign);
  if (!isFriend(c)) return;
  const post = msg.t === "reply" ? get(s.posts, (msg.b as { post: string }).post) : undefined;
  return ["dm", "ginvite", "gjoin", "gpay", "jask", "jstep"].includes(msg.t) || (msg.t === "note" && rings(msg.b)) || post?.from === card.sign ? c.bell : undefined;
}

/** Yazının yönünü çeviren karakterler ve harf sayılan boşluklar: bir adı ya da cümleyi olduğundan başka gösterirler. */
const TRICKS = /(?![\n\t])\p{Cc}|[\u202a-\u202e\u2066-\u2069\u115f\u1160\u3164\uffa0\u2800]/gu;
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;
/** Yazılan ya da başkasından gelen metnin saklanan hâli; görünen bir şey yoksa boştur. */
export const clean = (v: unknown, max: number) => {
  const text = typeof v === "string" ? v.replace(TRICKS, "").trim().slice(0, max).trimEnd() : "";
  return VISIBLE.test(text) ? text : "";
};

/** Gönderilecek metin: bağlantılardaki izleme kodları atılır, cüzdan ve kurtarma kelimeleri durdurulur. */
export function compose(raw: string, max: number): string {
  const text = clean(cleanLinks(raw), max);
  if (hasSecretWords(text))
    throw new Error("Bu metin cüzdan ya da kurtarma kelimelerine benziyor, bu yüzden göndermedik. Bu kelimeleri senden isteyen herkes dolandırıcıdır.");
  return text;
}

export const setLook = (s: State, patch: Partial<Omit<Look, "u">>) => void (s.look = { ...s.look, ...patch, u: tick() });

export const dmDaysFor = (s: State, peer: string) => s.ttl[peer]?.days ?? s.privacy.dmDays;

export function sendDm(s: State, peer: string, raw: string, img?: ImageRef, once = false) {
  const text = compose(raw, MAX_TEXT);
  const c = get(s.contacts, peer);
  if ((!text && !img) || !isFriend(c)) return;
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
  if (everyone && d.mine && isFriend(c)) queue(s, c, "undm", { id });
}

/** Bir kez açılan fotoğrafı açılmış sayar: bizdeki bağlantısı silinir, gönderene haber gider. */
export function markOpened(s: State, id: string) {
  const d = get(s.dms, id);
  if (!d?.once || d.mine || !d.img) return;
  s.dms[id] = { ...d, u: tick(), img: undefined, opened: true };
  const c = get(s.contacts, d.peer);
  if (isFriend(c)) queue(s, c, "opened", { id });
}

export function rename(s: State, raw: string) {
  const name = clean(raw, MAX_NAME);
  if (!name || name === s.me.name) return;
  s.me = { ...s.me, u: tick(), name };
  tellAll(s);
  for (const [id, g] of live(s.groups)) if (g.status === "member") queue(s, cardOf(s, g.owner) ?? g.card, "gname", { g: id, name });
}

/** Profilin yazısı ve görselleri. Fotoğraf takipçilere ve takip ettiklerimize gider, gerisi yalnızca profil sayfasındadır. */
export function setFace(s: State, patch: Partial<Omit<Face, "u">>) {
  const old = s.face.photo?.id;
  s.face = { ...s.face, ...patch, u: tick() };
  if (s.face.photo?.id !== old) tellAll(s);
}

const broadcast = (s: State, t: string, b: unknown) => {
  for (const [, c] of friends(s)) queue(s, c, t, b);
};

export function setPhone(s: State, phone: string) {
  s.me = { ...s.me, u: tick(), phone };
  if (s.privacy.showPhone) tellFriends(s);
}

/** Profili açıp gizlemek ayrı bir iştir (bkz. follow.ts `setOpen`). */
export function setPrivacy(s: State, patch: Partial<Omit<Privacy, "u" | "open">>) {
  const old = s.privacy;
  s.privacy = { ...old, ...patch, u: tick() };
  if (s.privacy.showPhone !== old.showPhone) tellFriends(s);
  if (s.privacy.listed !== old.listed) tellAll(s);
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
  if (last && isFriend(c) && s.privacy.readReceipts) queue(s, c, "read", { id: last[0] });
}
/** Grubu son açtığımızdan beri gelen paylaşımlar. */
export const freshIn = (s: State, k: Keys, group: string) =>
  live(s.posts).filter(([, p]) => p.group === group && p.from !== k.id && p.u > (s.reads[group]?.u ?? 0)).length;
/** Grup, iş ya da hareketler sayfası açıldı. Kimseye bildirilmez. */
export const markSeen = (s: State, id: string) => void (s.reads[id] = { u: tick() });
/** Kişiye ya da gruba kendi bakışımız; kimseye bildirilmez. */
export const setPref = (s: State, id: string, patch: Partial<Pref>) => void (s.prefs[id] = { ...get(s.prefs, id), ...patch, u: tick() });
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
  if (applyFollow(s, k, m, now) || applyPost(s, k, m, now) || applyNote(s, m, now) || applyGroup(s, k, m, now) || applyJob(s, k, m, now)) return;

  // Geri kalanı yalnızca arkadaşlar arasındadır. Önceki arkadaşlıktan kalan zarflar yeniden oynatılamaz; pay, saat farkı içindir.
  const c = get(s.contacts, from);
  if (!isFriend(c) || m.ts < Math.max(c.followTs, c.fanTs) - 3_600_000) return;
  const ts = Math.min(m.ts, now);
  switch (m.t) {
    case "seen":
      if ((s.seen[from]?.u ?? 0) < ts) s.seen[from] = b.on === true ? { u: ts } : ({ u: ts, del: true } as Rec);
      return;
    case "read": {
      const d = typeof b.id === "string" ? get(s.dms, b.id) : undefined;
      if (d?.mine && d.peer === from && (s.readBy[from]?.ts ?? 0) < d.ts) s.readBy[from] = { u: now, ts: d.ts };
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

/** Gelen görsel bilgisini doğrular; silme anahtarını dışarıda bırakır. */
export const imageFrom = (i: any): ImageRef | undefined =>
  i && /^[A-Za-z0-9_-]{22}$/.test(i.id) && /^[A-Za-z0-9_-]{43}$/.test(i.key) && [i.w, i.h].every((n) => Number.isInteger(n) && n > 0 && n <= 4096)
    ? { id: i.id, key: i.key, w: i.w, h: i.h }
    : undefined;
export const bgFrom = (v: unknown) => (ebruOf(v) ? (v as string) : undefined);

export const unread = (s: State, peer: string) =>
  live(s.dms).filter(([, d]) => d.peer === peer && !d.mine && d.u > (s.reads[peer]?.u ?? 0)).length;
