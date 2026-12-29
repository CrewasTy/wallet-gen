// İş vitrini ve anlaşmalar. Vitrin yalnızca takipçilere ve seçilen gruplara gider; sunucu ne satıldığını, kimin kiminle çalıştığını bilmez.
// Para uygulamadan geçmez: ödeme taraflar arasında yapılır, burada yalnızca iki tarafta da duran kaydı tutulur.
import { type Card, type Keys, type Message, b64, bare, newId, signDetached, unb64, utf8, verifyDetached } from "./crypto";
import { fans } from "./follow";
import { memberOf, nameIn } from "./groups";
import { type ImageRef, MAX_TEXT, type State, cardOf, clean, compose, get, imageFrom, live, queue, tick, tomb, unqueue } from "./state";

export const MAX_TITLE = 80;
export const MAX_WORK = 1000;
export const MAX_PRICE = 60;
/** Bir kişinin vitrinine sığan iş. */
export const MAX_JOBS = 20;
/** Aynı kişiden aynı anda açık olabilecek istek. */
const MAX_OPEN = 5;
const MAX_REFS = 10;

/** Müşterinin imzaladığı referans: satan kişi metni değiştiremez, uyduramaz. */
export interface Ref {
  by: string;
  at: number;
  title: string;
  text: string;
  sig: string;
}
export interface Job {
  u: number;
  del?: true;
  from: string;
  ts: number;
  rev: number;
  title: string;
  text: string;
  price: string;
  /** Kaç günde teslim; 0: konuşulur. */
  days: number;
  img?: ImageRef;
  /** Bütün takipçiler görür. */
  fans: boolean;
  groups: string[];
  refs: Ref[];
  /** Yalnızca kendi işlerimizde: kime hangi hali gitti. */
  sent?: Record<string, string>;
}
export interface Order {
  u: number;
  del?: true;
  ts: number;
  job: string;
  title: string;
  peer: string;
  name: string;
  /** Takip ya da ortak grup biterse de iş tamamlanabilsin diye. */
  card: Card;
  selling: boolean;
}
export type Plan = "after" | "half" | "before";
export interface Terms {
  work: string;
  price: string;
  /** yyyy-aa-gg; boşsa tarih konuşulmadı. */
  due: string;
  plan: Plan;
  /** Ücretsiz düzeltme hakkı. */
  fixes: number;
  /** Nereye ödeneceği. */
  how: string;
}
export type StepKind = "ask" | "say" | "offer" | "yes" | "no" | "paid" | "got" | "give" | "fix" | "done" | "end" | "ref";
/** İşin defterindeki bir satır. Durum ayrıca saklanmaz, satırlardan hesaplanır; böylece iki tarafta hep aynı çıkar. */
export interface Step {
  u: number;
  del?: true;
  order: string;
  mine: boolean;
  ts: number;
  t: StepKind;
  text: string;
  img?: ImageRef;
  re?: string;
  terms?: Terms;
  ref?: Ref;
  /** Satanın vitrininde gösterdiği referans. */
  shown?: boolean;
}
type Entry = [string, Step];

const SELLER = new Set<StepKind>(["offer", "got", "give"]);
const BUYER = new Set<StepKind>(["yes", "no", "paid", "fix", "done", "ref"]);
/** Bir adımı yanıtlayan adımlar. */
const ANSWERS: Partial<Record<StepKind, StepKind>> = { yes: "offer", no: "offer", got: "paid", fix: "give", done: "give" };

/* ---------- Vitrin ---------- */

/** Başkasının işini görebiliyor muyuz: onu takip ediyorsak ya da işin gösterildiği ortak bir grubumuz varsa. */
export const canSee = (s: State, j: Job) =>
  (j.fans && get(s.contacts, j.from)?.follow === "on") || j.groups.some((g) => memberOf(s, g, j.from));
export const ownJobs = (s: State) => live(s.jobs).filter(([, j]) => j.sent).sort((a, b) => b[1].ts - a[1].ts);
export const shelf = (s: State) => live(s.jobs).filter(([, j]) => !j.sent && canSee(s, j)).sort((a, b) => b[1].ts - a[1].ts);

const refText = (seller: string, r: Pick<Ref, "at" | "title" | "text">) => utf8(JSON.stringify(["perde-referans-v1", seller, r.at, r.title, r.text]));
function refFrom(v: any, seller: string, by = v?.by): Ref | undefined {
  try {
    const r: Ref = { by, at: Number(v.at), title: clean(v.title, MAX_TITLE), text: clean(v.text, MAX_WORK), sig: v.sig };
    return r.text && by !== seller && verifyDetached(refText(seller, r), unb64(r.sig), unb64(by)) ? r : undefined;
  } catch {
    return undefined;
  }
}
const shownRefs = (s: State) =>
  live(s.steps).filter(([, x]) => x.shown && x.ref).sort((a, b) => b[1].ts - a[1].ts).slice(0, MAX_REFS).map(([, x]) => x.ref!);

export type JobDraft = Pick<Job, "title" | "text" | "price" | "days" | "img" | "fans" | "groups">;
export function saveJob(s: State, k: Keys, o: JobDraft, id = newId()): string {
  const old = get(s.jobs, id);
  const [title, text, price] = [compose(o.title, MAX_TITLE), compose(o.text, MAX_WORK), compose(o.price, MAX_PRICE)];
  if (!title || !price) throw new Error("İşe bir ad ve ücret yaz.");
  if (!o.fans && !o.groups.length) throw new Error("Kimlerin göreceğini seç.");
  if (!old && ownJobs(s).length >= MAX_JOBS) throw new Error(`Vitrine en çok ${MAX_JOBS} iş konabilir.`);
  const u = tick();
  s.jobs[id] = {
    u, from: k.id, ts: old?.ts ?? u, rev: (old?.rev ?? 0) + 1, title, text, price, days: o.days, img: o.img, fans: o.fans, groups: o.groups, refs: shownRefs(s), sent: old?.sent ?? {},
  };
  return id;
}

export function dropJob(s: State, id: string) {
  for (const p of Object.keys(get(s.jobs, id)?.sent ?? {})) {
    const card = cardOf(s, p);
    if (card) queue(s, card, "jobdel", { j: id });
  }
  tomb(s.jobs, id, tick());
}

/** Grubun sahibi, kurallara uymayan işi grubundan kaldırır. */
export function dropFromGroup(s: State, k: Keys, id: string, group: string) {
  const g = memberOf(s, group, k.id);
  const j = get(s.jobs, id);
  if (g?.status !== "owner" || !j) return;
  for (const m of g.members) if (m.sign !== k.id) queue(s, cardOf(s, m.sign)!, "jobdel", { j: id, g: group });
  leaveShelf(s, id, group, tick());
}
function leaveShelf(s: State, id: string, group: string, now: number) {
  const j = get(s.jobs, id)!;
  s.jobs[id] = { ...j, u: Math.max(now, j.u + 1), groups: j.groups.filter((g) => g !== group) };
}

/** İşi görmesi gerekenler ve onu hangi ortak gruplardan gördükleri. */
function reach(s: State, k: Keys, j: Job) {
  const out = new Map<string, string[]>();
  if (j.fans) for (const [id] of fans(s)) out.set(id, []);
  for (const g of j.groups)
    for (const m of memberOf(s, g, k.id)?.members ?? []) if (m.sign !== k.id && !get(s.blocked, m.sign)) out.set(m.sign, [...(out.get(m.sign) ?? []), g]);
  return out;
}

const slotOf = (id: string, person: string) => `${id}.${person}`;
const asFan = (s: State, j: Job, p: string) => j.fans && get(s.contacts, p)?.fan === "on";

/** Kişiye giden iş bilgisi (bkz. state.ts `fill`). Yalnızca kendisinin de üyesi olduğu gruplar söylenir. */
export function jobFor(s: State, k: Keys, id: string, person: string) {
  const j = get(s.jobs, id);
  const groups = j?.sent && reach(s, k, j).get(person);
  if (!j || !groups) return undefined;
  const { rev, title, text, price, days, refs } = j;
  return { j: id, rev, title, text, price, days, img: imageFrom(j.img), fans: asFan(s, j, person), groups, refs };
}

/** Vitrinin son halini ulaşmamış olanlara yollar. Her kayıttan önce çalışır; yeni takipçi ve üyelere de böyle gider. */
export function spread(s: State, k: Keys) {
  for (const [id, j] of ownJobs(s)) {
    const to = reach(s, k, j);
    const sent: Record<string, string> = {};
    let changed = false;
    for (const [p, groups] of to) {
      sent[p] = [j.rev, asFan(s, j, p), ...groups].join();
      if (sent[p] === j.sent![p]) continue;
      changed = true;
      queue(s, cardOf(s, p)!, "job", { j: id }, newId(), slotOf(id, p));
    }
    for (const p of Object.keys(j.sent!)) {
      if (to.has(p)) continue;
      changed = true;
      unqueue(s, slotOf(id, p));
      const card = cardOf(s, p);
      if (card) queue(s, card, "jobdel", { j: id });
    }
    if (changed) s.jobs[id] = { ...j, u: tick(), sent };
  }
}

/* ---------- Anlaşma ---------- */

export type Stage = "asked" | "offered" | "working" | "given" | "done" | "ended";
export interface Deal {
  stage: Stage;
  steps: Entry[];
  /** Reddedilmemiş son teklif. */
  offer?: Entry;
  /** Kabul edilmiş son teklif. */
  agreed?: Entry;
  give?: Entry;
  /** Satanın henüz onaylamadığı ödeme bildirimi. */
  paid?: Entry;
  ref?: Entry;
}
export function dealOf(s: State, order: string): Deal {
  const steps = live(s.steps).filter(([, x]) => x.order === order).sort((a, b) => a[1].ts - b[1].ts);
  const last = (t: StepKind, ok = (_id: string) => true) => steps.findLast(([id, x]) => x.t === t && ok(id));
  const has = (id: string, t: StepKind) => steps.some(([, x]) => x.t === t && x.re === id);
  const offer = last("offer", (id) => !has(id, "no"));
  const agreed = last("offer", (id) => has(id, "yes"));
  const give = last("give");
  const stage = last("done") ? "done" : last("end") ? "ended"
    : offer && offer[0] !== agreed?.[0] ? "offered"
    : !agreed ? "asked"
    : give && !has(give[0], "fix") ? "given" : "working";
  return { stage, steps, offer, agreed, give, paid: steps.find(([id, x]) => x.t === "paid" && !has(id, "got")), ref: last("ref") };
}
/** Sıra bizde mi. */
export const myTurn = (o: Order, d: Deal) => (o.selling ? d.stage === "asked" || d.stage === "working" || !!d.paid : d.stage === "offered" || d.stage === "given");
export const isOpen = (d: Deal) => d.stage !== "done" && d.stage !== "ended";
export const freshSteps = (s: State, order: string) =>
  live(s.steps).filter(([, x]) => x.order === order && !x.mine && x.u > (s.reads[order]?.u ?? 0)).length;
/** Karşı taraftan yeni bir şey gelen işler. */
export const waitingOrders = (s: State) => live(s.orders).filter(([id]) => freshSteps(s, id) > 0).length;

const nameFor = (s: State, person: string) =>
  get(s.contacts, person)?.name || live(s.groups).map(([g]) => nameIn(s, g, person)).find(Boolean) || "İsimsiz";
const openWith = (s: State, peer: string) => live(s.orders).filter(([id, o]) => o.peer === peer && isOpen(dealOf(s, id)));

export function askFor(s: State, job: string, raw: string): string {
  const j = get(s.jobs, job);
  if (!j || j.sent || !canSee(s, j)) throw new Error("Bu iş artık vitrinde değil.");
  const text = compose(raw, MAX_WORK);
  if (!text) throw new Error("Ne istediğini kısaca yaz.");
  if (openWith(s, j.from).length >= MAX_OPEN) throw new Error(`Aynı kişiden aynı anda en çok ${MAX_OPEN} iş isteyebilirsin.`);
  const card = bare(cardOf(s, j.from)!);
  const id = queue(s, card, "jask", { j: job, text });
  const ts = tick();
  s.orders[id] = { u: ts, ts, job, title: j.title, peer: j.from, name: nameFor(s, j.from), card, selling: false };
  s.steps[id] = { u: ts, ts, order: id, mine: true, t: "ask", text };
  return id;
}

export function addStep(s: State, k: Keys, order: string, t: StepKind, o: { text?: string; img?: ImageRef; re?: string; terms?: Terms } = {}): string {
  const x = get(s.orders, order);
  if (!x) throw new Error("Bu iş artık listende değil.");
  if ((x.selling ? BUYER : SELLER).has(t) || (dealOf(s, order).stage === "ended" && t !== "end")) throw new Error("Bu iş kapandı ya da bu adım sana ait değil.");
  const text = compose(o.text ?? "", MAX_TEXT);
  if (t === "say" && !text && !o.img) throw new Error("Boş mesaj gönderilemez.");
  const terms = t === "offer" ? termsFrom(o.terms) : undefined;
  if (t === "offer" && !terms) throw new Error("Yapılacak işi ve ücreti yaz.");
  let ref: Ref | undefined;
  if (t === "ref") {
    if (!text) throw new Error("Birkaç kelime yaz.");
    const body = { at: Date.now(), title: x.title, text: clean(text, MAX_WORK) };
    ref = { by: k.id, ...body, sig: b64(signDetached(refText(x.peer, body), k.sign.secretKey)) };
  }
  const id = queue(s, cardOf(s, x.peer) ?? x.card, "jstep", { o: order, t, text, img: imageFrom(o.img), re: o.re, terms, ref });
  const ts = tick();
  s.steps[id] = { u: ts, ts, order, mine: true, t, text, img: o.img, re: o.re, terms, ref };
  return id;
}

/** Kaydı bizden siler; iş sürüyorsa önce karşı tarafa iptal edildiği yazılır. */
export function dropOrder(s: State, k: Keys, id: string) {
  if (!get(s.orders, id)) return;
  if (isOpen(dealOf(s, id))) addStep(s, k, id, "end");
  tomb(s.orders, id, tick());
  for (const [sid, x] of live(s.steps)) if (x.order === id) tomb(s.steps, sid, tick());
}
/** Engellenen kişiyle ya da hesap silinirken açık işleri kapatır. */
export function endOrders(s: State, k: Keys, person?: string) {
  for (const [id, o] of live(s.orders)) if (!person || o.peer === person) dropOrder(s, k, id);
}

export function showRef(s: State, step: string, shown: boolean) {
  const x = get(s.steps, step);
  if (!x?.ref || x.mine) return;
  s.steps[step] = { ...x, u: tick(), shown };
  const refs = shownRefs(s);
  for (const [id, j] of ownJobs(s)) s.jobs[id] = { ...j, u: tick(), rev: j.rev + 1, refs };
}

/* ---------- Gelen mesajlar ---------- */

const ID = /^[A-Za-z0-9_-]{22}$/;
function termsFrom(v: any): Terms | undefined {
  const [work, price] = [clean(v?.work, MAX_WORK), clean(v?.price, MAX_PRICE)];
  if (!work || !price) return undefined;
  return {
    work, price, how: clean(v.how, 200),
    due: /^\d{4}-\d{2}-\d{2}$/.test(v.due) && !Number.isNaN(Date.parse(v.due)) ? v.due : "",
    plan: v.plan === "half" || v.plan === "before" ? v.plan : "after",
    fixes: Number.isInteger(v.fixes) && v.fixes >= 0 && v.fixes <= 9 ? v.fixes : 0,
  };
}

/** İşlerle ilgili mesajı uygular; ilgisizse false döner. */
export function applyJob(s: State, k: Keys, m: Message, now: number): boolean {
  if (!["job", "jobdel", "jask", "jstep"].includes(m.t)) return false;
  const { from, b } = m;
  const ts = Math.min(m.ts, now);
  const known = cardOf(s, from);

  if (m.t === "job" || m.t === "jobdel") {
    const old = typeof b.j === "string" && ID.test(b.j) ? s.jobs[b.j] : undefined;
    if (m.t === "jobdel") {
      if (!old || old.del) return true;
      if (typeof b.g === "string" && get(s.groups, b.g)?.owner === from) leaveShelf(s, b.j, b.g, now);
      else if (old.from === from) tomb(s.jobs, b.j, now);
      return true;
    }
    if (typeof b.j !== "string" || !ID.test(b.j) || !known || !Number.isInteger(b.rev) || (old && !old.del && (old.from !== from || old.rev > b.rev))) return true;
    const [title, price] = [clean(b.title, MAX_TITLE), clean(b.price, MAX_PRICE)];
    const groups = Array.isArray(b.groups) ? b.groups.filter((g: unknown) => typeof g === "string" && ID.test(g)).slice(0, 50) : [];
    const job: Job = {
      u: Math.max(now, (old?.u ?? 0) + 1), from, ts: old?.ts ?? ts, rev: b.rev, title, price, text: clean(b.text, MAX_WORK),
      days: Number.isInteger(b.days) && b.days >= 0 && b.days <= 365 ? b.days : 0, img: imageFrom(b.img), fans: b.fans === true, groups,
      refs: (Array.isArray(b.refs) ? b.refs.slice(0, MAX_REFS) : []).map((r: unknown) => refFrom(r, from)).filter(Boolean) as Ref[],
    };
    const count = live(s.jobs).filter(([id, j]) => j.from === from && id !== b.j).length;
    if (title && price && canSee(s, job) && count < MAX_JOBS) s.jobs[b.j] = job;
    return true;
  }

  if (m.t === "jask") {
    if (Object.hasOwn(s.orders, m.id) || !known) return true;
    const j = typeof b.j === "string" ? get(s.jobs, b.j) : undefined;
    const text = clean(b.text, MAX_WORK);
    // Bekletmemek için: iş kalktıysa ya da çok istek varsa kendiliğinden yanıtlanır.
    const no = (why: string) => void queue(s, known, "jstep", { o: m.id, t: "end", text: why });
    if (!text) return true;
    if (!j?.sent || !reach(s, k, j).has(from)) return no("Bu iş artık vitrinde değil."), true;
    if (openWith(s, from).length >= MAX_OPEN) return no(`Aynı anda en çok ${MAX_OPEN} iş isteği açık olabilir.`), true;
    s.orders[m.id] = { u: now, ts, job: b.j, title: j.title, peer: from, name: nameFor(s, from), card: bare(known), selling: true };
    s.steps[m.id] = { u: now, ts, order: m.id, mine: false, t: "ask", text };
    return true;
  }

  const o = typeof b.o === "string" ? get(s.orders, b.o) : undefined;
  const t = b.t as StepKind;
  if (!o || o.peer !== from || Object.hasOwn(s.steps, m.id)) return true;
  if (!(t === "say" || t === "end" || (o.selling ? BUYER : SELLER).has(t))) return true;
  const d = dealOf(s, b.o);
  const target = ANSWERS[t] ? d.steps.find(([id, x]) => id === b.re && x.t === ANSWERS[t]) : undefined;
  const text = clean(b.text, MAX_TEXT);
  const img = imageFrom(b.img);
  const terms = t === "offer" ? termsFrom(b.terms) : undefined;
  const ref = t === "ref" ? refFrom(b.ref, k.id, from) : undefined;
  // Kapanan işte yazışma sürdürülemez; öbür adımlar iki tarafta aynı sonucu versin diye yine de kaydedilir.
  if ((ANSWERS[t] && !target) || (t === "say" && ((!text && !img) || d.stage === "ended")) || (t === "offer" && !terms) || (t === "ref" && (!ref || d.ref))) return true;
  s.steps[m.id] = { u: now, ts: Math.max(ts, (target?.[1].ts ?? 0) + 1), order: b.o, mine: false, t, text, img, re: target?.[0], terms, ref };
  return true;
}
