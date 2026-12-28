// Hesabın tüm durumu: cihazda bellekte, sunucuda yalnızca şifreli kasa olarak durur.
// Her kayıt "son yazan kazanır" ile birleşir; böylece aynı hesap birden çok cihazda çalışır.
import { type Card, type Keys, type Message, b64, isCard, isToken, newId, random } from "./crypto";

export const DAY = 86_400_000;
export const MAX_DAYS = 30;
export const MAX_POST = 2000;
export const MAX_TEXT = 4000;
export const MAX_NAME = 40;
const TOMB_DAYS = 90;
const OUTBOX_DAYS = 14;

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
  del?: string;
}
export interface Post extends Rec {
  from: string;
  ts: number;
  text: string;
  exp: number;
  img?: ImageRef;
  /** Yalnızca kendi paylaşımlarımızda. */
  to?: string[];
  audience?: string;
}
export interface Reply extends Rec {
  post: string;
  peer: string;
  mine: boolean;
  ts: number;
  text: string;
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
}
export interface OutItem extends Rec {
  card: Card;
  msg: Pick<Message, "id" | "t" | "ts" | "b">;
}

export interface State {
  v: 1;
  me: { u: number; name: string };
  token: { u: number; v: string };
  contacts: Record<string, Contact>;
  circles: Record<string, Circle>;
  posts: Record<string, Post>;
  replies: Record<string, Reply>;
  reacts: Record<string, React>;
  dms: Record<string, Dm>;
  reads: Record<string, { u: number }>;
  ttl: Record<string, { u: number; days: number }>;
  outbox: Record<string, OutItem>;
}

const MAPS = ["contacts", "circles", "posts", "replies", "reacts", "dms", "reads", "ttl", "outbox"] as const;

export const newState = (name: string, now = Date.now()): State => ({
  v: 1,
  me: { u: now, name },
  token: { u: now, v: b64(random(16)) },
  contacts: {}, circles: {}, posts: {}, replies: {}, reacts: {}, dms: {}, reads: {}, ttl: {}, outbox: {},
});

export const live = <T extends { u: number }>(map: Record<string, T>): [string, T][] =>
  Object.entries(map).filter(([, r]) => !(r as Rec).del);
export const get = <T extends Rec>(map: Record<string, T>, id: string): T | undefined => {
  const r = Object.hasOwn(map, id) ? map[id] : undefined;
  return r && !r.del ? r : undefined;
};
const tomb = (map: Record<string, any>, id: string, now: number, extra = {}) => {
  map[id] = { u: Math.max(now, (map[id]?.u ?? 0) + 1), del: true, ...extra };
};

export const myCard = (s: State, k: Keys): Card => ({
  sign: k.id,
  box: b64(k.box.publicKey),
  mb: b64(k.mailbox.publicKey),
  token: s.token.v,
});

export function merge(a: State, b: State): State {
  const out: any = {
    v: 1,
    me: b.me.u > a.me.u ? b.me : a.me,
    token: b.token.u > a.token.u ? b.token : a.token,
  };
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
  let changed = false;
  const kill = (map: Record<string, any>, id: string) => {
    tomb(map, id, now);
    changed = true;
  };
  for (const [id, p] of live(s.posts)) if (p.exp <= now) kill(s.posts, id);
  for (const [id, d] of live(s.dms)) if (d.exp <= now) kill(s.dms, id);
  for (const m of ["replies", "reacts"] as const)
    for (const [id, r] of live<Reply | React>(s[m])) if (!get(s.posts, r.post)) kill(s[m], id);
  for (const [id, o] of live(s.outbox)) if (o.u < now - OUTBOX_DAYS * DAY) kill(s.outbox, id);
  for (const m of MAPS)
    for (const [id, r] of Object.entries(s[m]))
      if ((r as Rec).del && r.u < now - (m === "outbox" ? OUTBOX_DAYS : TOMB_DAYS) * DAY) {
        delete s[m][id];
        changed = true;
      }
  return changed;
}

/* ---------- Yerel işlemler ---------- */

let lastTs = 0;
/** Aynı milisaniyedeki mesajlar da sıralı kalsın. */
const tick = () => (lastTs = Math.max(Date.now(), lastTs + 1));

export function queue(s: State, card: Card, t: string, b: unknown, id = newId()): string {
  const ts = tick();
  const { sign, box, mb, token } = card;
  s.outbox[newId()] = { u: ts, card: { sign, box, mb, token }, msg: { id, t, ts, b } };
  return id;
}

export const friends = (s: State) => live(s.contacts).filter(([, c]) => c.status === "active");

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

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
  queue(s, c, "accept", { re: c.reqId, name: s.me.name, token: s.token.v });
}

export function rotateToken(s: State) {
  s.token = { u: tick(), v: b64(random(16)) };
  for (const [, c] of live(s.contacts)) if (c.status !== "incoming") queue(s, c, "token", { token: s.token.v });
}

function forget(s: State, id: string, now: number) {
  tomb(s.contacts, id, now, { epoch: s.contacts[id]?.epoch ?? 0 });
  for (const [cid, c] of live(s.circles))
    if (c.members.includes(id)) s.circles[cid] = { ...c, u: now, members: c.members.filter((m) => m !== id) };
  for (const [pid, p] of live(s.posts)) if (p.from === id) tomb(s.posts, pid, now);
  for (const [did, d] of live(s.dms)) if (d.peer === id) tomb(s.dms, did, now);
  for (const [rid, r] of live(s.replies)) if (r.peer === id) tomb(s.replies, rid, now);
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
    rotateToken(s);
  } else {
    forget(s, id, tick());
    // Geri çekilen istek karşı tarafta da kapansın. Reddedilen isteğin sahibine ise haber verilmez.
    if (c.status === "pending") queue(s, c, "bye", {});
  }
}

export function addPost(s: State, k: Keys, o: { text: string; circle?: string; days: number; img?: ImageRef }): string {
  const text = clean(o.text, MAX_POST);
  if (!text && !o.img) throw new Error("Paylaşım boş olamaz.");
  const circle = o.circle ? get(s.circles, o.circle) : undefined;
  // Seçilen çember silinmişse sessizce herkese gitmesin.
  if (o.circle && !circle) throw new Error("Seçtiğin çember artık yok.");
  const to = friends(s).filter(([id]) => !circle || circle.members.includes(id));
  const id = newId();
  const ts = tick();
  const exp = ts + Math.min(o.days, MAX_DAYS) * DAY;
  const img = o.img && { id: o.img.id, key: o.img.key, w: o.img.w, h: o.img.h };
  s.posts[id] = { u: ts, from: k.id, ts, text, exp, img: o.img, to: to.map(([f]) => f), audience: circle?.name };
  for (const [, c] of to) queue(s, c, "post", { text, exp, img }, id);
  return id;
}

export function deletePost(s: State, k: Keys, id: string) {
  const p = get(s.posts, id);
  if (!p || p.from !== k.id) return;
  tomb(s.posts, id, tick());
  for (const f of p.to ?? []) {
    const c = get(s.contacts, f);
    if (c) queue(s, c, "delete", { id });
  }
}

export function toggleReact(s: State, k: Keys, postId: string) {
  const p = get(s.posts, postId);
  const c = p && get(s.contacts, p.from);
  if (!c) return;
  const key = `${postId}.${k.id}`;
  const on = !get(s.reacts, key)?.on;
  s.reacts[key] = { u: tick(), post: postId, from: k.id, on };
  queue(s, c, "react", { post: postId, on });
}

/** Yanıtlar yalnızca paylaşan ile yanıtlayan arasındadır. */
export function addReply(s: State, postId: string, peer: string, raw: string) {
  const text = clean(raw, MAX_POST);
  const c = get(s.contacts, peer);
  if (!text || !c || !get(s.posts, postId)) return;
  const id = queue(s, c, "reply", { post: postId, text });
  const ts = tick();
  s.replies[id] = { u: ts, post: postId, peer, mine: true, ts, text };
}

export function sendDm(s: State, peer: string, raw: string) {
  const text = clean(raw, MAX_TEXT);
  const c = get(s.contacts, peer);
  if (!text || c?.status !== "active") return;
  const days = s.ttl[peer]?.days ?? MAX_DAYS;
  const id = queue(s, c, "dm", { text, days });
  const ts = tick();
  s.dms[id] = { u: ts, peer, mine: true, ts, text, exp: ts + days * DAY };
}

export function rename(s: State, raw: string) {
  const name = clean(raw, MAX_NAME);
  if (!name || name === s.me.name) return;
  s.me = { u: tick(), name };
  for (const [, c] of friends(s)) queue(s, c, "profile", { name });
}

export const setTtl = (s: State, peer: string, days: number) => void (s.ttl[peer] = { u: tick(), days });
export const markRead = (s: State, peer: string) => void (s.reads[peer] = { u: tick() });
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
  if (from === k.id) return;
  const ts = Math.min(m.ts, now);
  const old = Object.hasOwn(s.contacts, from) ? s.contacts[from] : undefined;
  const c = old && !old.del ? old : undefined;

  if (m.t === "request") {
    if (!isCard(b.card) || b.card.sign !== from || (old && old.epoch >= m.ts)) return;
    // İptal edilmiş bir davetle gelen istekler görünmez.
    if (!c && b.inv !== s.token.v) return;
    const { sign, box, mb, token } = b.card as Card;
    if (c && c.box !== box) return;
    s.contacts[from] = {
      u: Math.max(now, (old?.u ?? 0) + 1),
      sign, box, mb, token,
      name: clean(b.name, MAX_NAME) || "İsimsiz",
      status: c && c.status !== "incoming" ? "active" : "incoming",
      reqId: m.id, epoch: m.ts, tokenTs: m.ts, nameTs: m.ts,
      verified: c?.verified,
    };
    // Zaten arkadaşsak karşı taraf hesabını sıfırlamış olabilir; bekletmeden onayla.
    if (c?.status === "active") queue(s, s.contacts[from]!, "accept", { re: m.id, name: s.me.name, token: s.token.v });
    return;
  }

  if (!c) return;
  const put = (patch: Partial<Contact>) => void (s.contacts[from] = { ...c, ...patch, u: Math.max(now, c.u + 1) });

  if (m.t === "accept") {
    if (c.status !== "pending" || b.re !== c.reqId || !isToken(b.token)) return;
    return put({
      status: "active", name: clean(b.name, MAX_NAME) || "İsimsiz",
      token: b.token, epoch: m.ts, tokenTs: m.ts, nameTs: m.ts,
    });
  }
  if (m.t === "token") {
    if (isToken(b.token) && m.ts > c.tokenTs) put({ token: b.token, tokenTs: m.ts });
    return;
  }

  if (m.t === "bye") {
    if (c.status !== "pending" && m.ts > c.epoch) forget(s, from, now);
    return;
  }

  if (c.status !== "active") return;
  switch (m.t) {
    case "profile": {
      const name = clean(b.name, MAX_NAME);
      if (name && m.ts > c.nameTs) put({ name, nameTs: m.ts });
      return;
    }
    case "post": {
      const text = clean(b.text, MAX_POST);
      const img = isImage(b.img) ? { id: b.img.id, key: b.img.key, w: b.img.w, h: b.img.h } : undefined;
      if (Object.hasOwn(s.posts, m.id) || (!text && !img) || !(b.exp > now)) return;
      s.posts[m.id] = { u: now, from, ts, text, img, exp: Math.min(b.exp, now + MAX_DAYS * DAY) };
      return;
    }
    case "delete":
      if (typeof b.id === "string" && get(s.posts, b.id)?.from === from) tomb(s.posts, b.id, now);
      return;
    case "react": {
      if (typeof b.post !== "string" || get(s.posts, b.post)?.from !== k.id) return;
      const key = `${b.post}.${from}`;
      if ((s.reacts[key]?.u ?? 0) < m.ts) s.reacts[key] = { u: m.ts, post: b.post, from, on: b.on === true };
      return;
    }
    case "reply": {
      const p = typeof b.post === "string" ? get(s.posts, b.post) : undefined;
      const text = clean(b.text, MAX_POST);
      const allowed = p && (p.from === from || (p.from === k.id && p.to?.includes(from)));
      if (!allowed || !text || Object.hasOwn(s.replies, m.id)) return;
      s.replies[m.id] = { u: now, post: b.post, peer: from, mine: false, ts, text };
      return;
    }
    case "dm": {
      const text = clean(b.text, MAX_TEXT);
      const days = typeof b.days === "number" && b.days > 0 ? Math.min(b.days, MAX_DAYS) : MAX_DAYS;
      if (!text || Object.hasOwn(s.dms, m.id) || ts + days * DAY <= now) return;
      s.dms[m.id] = { u: now, peer: from, mine: false, ts, text, exp: ts + days * DAY };
      return;
    }
  }
}

const isImage = (i: any): i is ImageRef =>
  !!i && /^[A-Za-z0-9_-]{22}$/.test(i.id) && /^[A-Za-z0-9_-]{43}$/.test(i.key) &&
  [i.w, i.h].every((n) => Number.isInteger(n) && n > 0 && n <= 4096);

export const unread = (s: State, peer: string) =>
  live(s.dms).filter(([, d]) => d.peer === peer && !d.mine && d.u > (s.reads[peer]?.u ?? 0)).length;
