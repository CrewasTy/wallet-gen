// Takip. İki yönü ayrı ayrı istenir, onaylanır ve bitirilir; karşılıklı takip arkadaşlıktır. Kimin kimi takip ettiğini yalnızca iki tarafın uygulaması bilir.
// Hakkımızda ne bilmesi gerekiyorsa karşı tarafa tek bir mesajla (`me`) söylenir; bir şey değişince yenisi gider.
import { type Card, type Keys, type Message, b64, bare, isCard, isPageRef, isToken, newId, random } from "./crypto";
import { cutTies, peersOf, renewDoors } from "./groups";
import { endOrders } from "./jobs";
import { type PageData, myPage } from "./page";
import { type Contact, MAX_NAME, type State, cardOf, clean, dropOrphans, get, imageFrom, live, myDoor, queue, tick, tomb } from "./state";
import { addNews } from "./talk";
import { lookOf } from "./text";

/** Paylaşım her takipçiye ayrı ayrı mühürlenip gittiği için sınırlıdır. */
export const MAX_FANS = 1000;
/** Onay bekleyen istek en çok bu kadar birikir. */
const MAX_REQUESTS = 200;

export const isFriend = (c?: Contact): c is Contact & { follow: "on"; fan: "on" } => c?.follow === "on" && c.fan === "on";
export const friends = (s: State) => live(s.contacts).filter(([, c]) => isFriend(c));
/** Bizi takip edenler. */
export const fans = (s: State) => live(s.contacts).filter(([, c]) => c.fan === "on");
/** Takip ettiklerimiz. */
export const follows = (s: State) => live(s.contacts).filter(([, c]) => c.follow === "on");
/** Onayımızı bekleyenler. */
export const asking = (s: State) => live(s.contacts).filter(([, c]) => c.fan === "asked");

/** Takip etmediğimiz biri tanıdığımızın adını kullanıyorsa o tanıdık; taklit hesaplara karşı uyarmak için. Takipçilerimizi yalnızca takip ettiklerimizle karşılaştırırız. */
export function namesake(s: State, id: string, name: string): Contact | undefined {
  const own = get(s.contacts, id);
  if (own?.follow === "on") return undefined;
  const look = lookOf(name);
  return live(s.contacts).find(([x, c]) => x !== id && (c.follow === "on" || (c.fan === "on" && own?.fan !== "on")) && lookOf(c.name) === look)?.[1];
}

/** Kaydı değiştirir. İki cihaz birleşirken her yön kendi zamanıyla karşılaştırılır (bkz. state.ts `mergeContact`). */
function put(s: State, id: string, patch: Partial<Contact>, now = tick()): Contact {
  const old = Object.hasOwn(s.contacts, id) ? s.contacts[id]! : undefined;
  const u = Math.max(now, (old?.u ?? 0) + 1);
  return (s.contacts[id] = {
    followTs: 0, fanTs: 0, infoTs: 0, ...old, ...patch, u, del: undefined, ...("follow" in patch && { followU: u }), ...("fan" in patch && { fanU: u }),
  } as Contact);
}

/* ---------- Bizim yaptıklarımız ---------- */

const ask = (s: State, k: Keys, to: Card, inv: string) =>
  queue(s, to, "request", { card: { ...myDoor(s, k), token: tokenFor(s, to.sign) }, name: s.me.name, inv, fan: get(s.contacts, to.sign)?.fan === "on" });

/** Takip isteği gönderir. `welcome`: o da bizi onay beklemeden takip edebilsin. `open`: görüntülenen açık profil; onayı beklenmez. */
export function follow(s: State, k: Keys, card: Card, { welcome = false, open }: { welcome?: boolean; open?: PageData } = {}) {
  const id = card.sign;
  if (id === k.id) throw new Error("Bu senin kendi bağlantın.");
  if (get(s.blocked, id)) throw new Error("Bu kişiyi engelledin. Takip etmek için önce engelini kaldır.");
  const old = get(s.contacts, id);
  if (old?.follow === "asked") throw new Error("İsteğin gitti, yanıtı bekleniyor.");
  if (old?.follow === "on") throw new Error(`${old.name} zaten takip ettiğin biri.`);
  if (follows(s).length >= MAX_FANS) throw new Error(`En çok ${MAX_FANS} kişiyi takip edebilirsin.`);
  const known = cardOf(s, id);
  const reqId = ask(s, k, known ?? card, card.token);
  put(s, id, {
    ...(!old && { ...bare(known ?? card), name: "" }), reqId, follow: "asked", welcome: welcome || undefined,
    ...(open && { follow: "on", followTs: open.at, name: open.name, photo: open.photo, page: open.ref, open: true, fresh: true }),
  });
  if (open) tellMe(s, id);
}

/** Takip isteğini onaylar. */
export function approve(s: State, id: string) {
  if (get(s.contacts, id)?.fan !== "asked") return;
  if (fans(s).length >= MAX_FANS) throw new Error(`En çok ${MAX_FANS} takipçin olabilir.`);
  put(s, id, { fan: "on" });
  tellMe(s, id);
}

/** Takibi bırakır ya da yanıt bekleyen isteği geri çeker. */
export const unfollow = (s: State, id: string) => part(s, id, { follow: true });
/** Takipçiyi çıkarır ya da isteğini reddeder. */
export const dropFan = (s: State, id: string) => part(s, id, { fan: true });

/** Çıkarır ve engeller: kurduğu gruplardan ayrılırız, bizimkilerden çıkarılır, ondan gelen hiçbir şey işlenmez. */
export function block(s: State, k: Keys, id: string, name: string) {
  if (id === k.id) return;
  part(s, id, { follow: true, fan: true });
  endOrders(s, k, id);
  cutTies(s, k, id);
  s.blocked[id] = { u: tick(), name };
}
export const unblock = (s: State, id: string) => tomb(s.blocked, id, tick());

/* ---------- Hakkımızda bilmesi gerekenler ---------- */

/** Gönderilirken son hâliyle doldurulur (bkz. state.ts `fill`); aynı kişiye bekleyen ikinci bir kayıt birikmez. */
export const tellMe = (s: State, id: string) => void queue(s, s.contacts[id]!, "me", { me: id }, newId(), `me.${id}`);
/** Bizi tanıyan herkes: takipçiler, takip ettiklerimiz ve isteğimizi bekletenler. */
export const tellAll = (s: State) => {
  for (const [id, c] of live(s.contacts)) if (c.follow || c.fan === "on") tellMe(s, id);
};
export const tellFriends = (s: State) => {
  for (const [id] of friends(s)) tellMe(s, id);
};

/** Verdiğimiz teslim anahtarı: takip ettiklerimiz ve ortak grup üyeleri ana anahtarı, geri kalan herkes yalnızca bağlantılardaki kapı anahtarını bilir. */
const tokenFor = (s: State, id: string) => (get(s.contacts, id)?.follow === "on" || peersOf(s).has(id) ? s.token.v : s.door.v);

/** Kişinin hakkımızda bilebilecekleri. Sayfamızın anahtarı takipçilerimizde, numaramız ve zilimiz yalnızca arkadaşlarımızdadır. */
export function meFor(s: State, k: Keys, id: string) {
  const c = get(s.contacts, id);
  if (!c) return undefined;
  const { open, listed, showPhone } = s.privacy;
  const close = c.fan === "on" || c.follow === "on";
  return {
    at: tick(), re: c.askId, fan: c.fan === "on", fol: !!c.follow, name: s.me.name, photo: close ? imageFrom(s.face.photo) : undefined,
    token: tokenFor(s, id), page: c.fan === "on" || open ? myPage(s, k) : undefined, open, show: open || listed,
    ...(isFriend(c) && { phone: showPhone ? s.me.phone : "", bell: s.bell.v }),
  };
}

/* ---------- Anahtarların yenilenmesi ---------- */

const fresh = (bytes: number) => ({ u: tick(), v: b64(random(bytes)) });

/** Ana teslim anahtarı ve zil: takibi bıraktığımız kişi artık kutumuza ulaşamasın. */
function rotateToken(s: State) {
  s.token = fresh(16);
  if (s.bell.v) s.bell = { ...s.bell, ...fresh(16) };
  tellToken(s);
}
/** Ana teslim anahtarını bilmesi gerekenler: takip ettiklerimiz ve ortak grup üyeleri. */
function tellToken(s: State) {
  for (const id of new Set([...follows(s).map(([f]) => f), ...peersOf(s).keys()])) {
    if (get(s.contacts, id)) tellMe(s, id);
    else queue(s, cardOf(s, id)!, "token", { token: s.token.v });
  }
}
/** Profil sayfasının anahtarı: çıkarılan takipçiye paylaşımlar, yorumlar ve listeler kapanır. */
function rotatePage(s: State) {
  s.page = { u: tick(), key: b64(random(32)) };
  for (const [id] of fans(s)) tellMe(s, id);
}
/** Davet, grup ve açık profil bağlantılarını yeniler; dağıtılmış olanlar geçmez olur. */
export function renewLinks(s: State) {
  s.door = fresh(16);
  if (s.privacy.open) rotatePage(s);
  renewDoors(s);
  tellAll(s);
  tellToken(s);
}

/** Profili açar ya da gizler. Açılınca bekleyen istekler onaylanır; gizlenince dağıtılmış profil bağlantısı ölür. */
export function setOpen(s: State, open: boolean) {
  if (!open) rotatePage(s);
  s.privacy = { ...s.privacy, u: tick(), open, reshare: open };
  if (open) for (const [id] of asking(s).slice(0, MAX_FANS - fans(s).length)) put(s, id, { fan: "on" });
  tellAll(s);
}

/* ---------- Bitiş ---------- */

function part(s: State, id: string, ends: { follow?: boolean; fan?: boolean }) {
  const c = get(s.contacts, id);
  const [follow, fan] = [!!ends.follow && !!c?.follow, !!ends.fan && !!c?.fan];
  if (!c || (!follow && !fan)) return;
  cut(s, id, follow, fan, tick());
  // Reddedilen isteğin sahibine haber verilmez.
  if (follow || c.fan === "on") {
    if (get(s.contacts, id)) tellMe(s, id);
    else queue(s, c, "bye", { re: c.askId });
  }
  if (follow && c.follow === "on") rotateToken(s);
  else if (isFriend(c) && s.bell.v) {
    s.bell = { ...s.bell, ...fresh(16) };
    tellFriends(s);
  }
  if (fan && c.fan === "on" && !s.privacy.open) rotatePage(s);
}

/** Biten yönleri siler; ikisi de bittiyse geriye yalnızca eski zarfları tanıyan izler kalır. */
function cut(s: State, id: string, follow: boolean, fan: boolean, now: number, at?: number) {
  const c = get(s.contacts, id)!;
  const next = put(s, id, {
    phone: undefined, bell: undefined, welcome: undefined,
    ...(follow && { follow: undefined, fresh: undefined, followTs: at ?? c.followTs }),
    ...(fan && { fan: undefined, fanTs: at ?? c.fanTs }),
  }, now);
  const over = !next.follow && !next.fan;
  // Henüz gitmemiş istek, ardından gidecek "bıraktım" bilgisinden sonra ulaşmasın.
  for (const [slot, o] of live(s.outbox)) if (o.card.sign === id && (over || (follow && o.msg.t === "request"))) tomb(s.outbox, slot, now);
  if (over) {
    // Ortak grup ya da süren iş varsa ona yine ulaşabilelim.
    if (peersOf(s).has(id) && c.infoTs > (s.peers[id]?.u ?? 0)) s.peers[id] = { u: c.infoTs, token: c.token };
    const { followTs, fanTs, infoTs, followU, fanU } = next;
    tomb(s.contacts, id, now, { followTs, fanTs, infoTs, followU, fanU });
  }
  if (fan)
    for (const [cid, x] of live(s.circles)) if (x.members.includes(id)) s.circles[cid] = { ...x, u: Math.max(now, x.u + 1), members: x.members.filter((m) => m !== id) };
  dropOrphans(s);
}

/** Karşı tarafın bildirdiği duruma uyar. `re`: onun gördüğü son isteğimiz; yeni isteğimizi görmeden söylediği şey bizi çıkarmaz.
    Yanıt bekleyen istek yalnızca onayla biter; reddedildiği bize söylenmez. */
function settle(s: State, id: string, { fan, fol, re }: { fan: boolean; fol: boolean; re: unknown }, at: number, now: number) {
  const c = get(s.contacts, id)!;
  const [lost, left] = [c.follow === "on" && !fan && re === c.reqId, !!c.fan && !fol && at > c.fanTs];
  if (lost || left) cut(s, id, lost, left, now, at);
}

/* ---------- Gelen mesajlar ---------- */

const sharedPhone = (v: unknown) => (typeof v === "string" && /^\+[1-9]\d{7,14}$/.test(v) ? v : undefined);

/** Takiple ilgili mesajı işler; ilgisizse false döner. */
export function applyFollow(s: State, k: Keys, m: Message, now: number): boolean {
  const { from, b } = m;
  const old = Object.hasOwn(s.contacts, from) ? s.contacts[from] : undefined;
  const c = old && !old.del ? old : undefined;

  if (m.t === "request") {
    if (!isCard(b.card) || b.card.sign !== from || m.ts <= (old?.fanTs ?? 0) || (c && c.box !== b.card.box)) return true;
    const { open, requests } = s.privacy;
    if (!c?.fan) {
      // Yenilenmiş bir bağlantıyla gelen istek görünmez; takip ettiğimiz kişi ve ortak grup üyesi bağlantısız da isteyebilir.
      const invited = !!c?.follow || ((open || requests) && ([s.door.v, s.token.v].includes(b.inv) || peersOf(s).has(from)));
      if (!invited || asking(s).length >= MAX_REQUESTS) return true;
    }
    const already = c?.fan === "on";
    const yes = already || ((open || c?.welcome === true) && fans(s).length < MAX_FANS);
    const name = clean(b.name, MAX_NAME) || "İsimsiz";
    put(s, from, { ...bare(b.card), name, fan: yes ? "on" : "asked", welcome: undefined, askId: m.id, fanTs: m.ts, infoTs: Math.max(m.ts, old?.infoTs ?? 0) }, now);
    if (yes) tellMe(s, from);
    if (yes && !already) addNews(s, `fan.${from}`, { t: "fan", from, name, ts: Math.min(m.ts, now) }, now);
    // Bizi takipçisi olarak tanımıyorsa hesabını sıfırlamıştır; isteğimizi yeniden göndeririz.
    if (c?.follow === "on" && b.fan !== true) put(s, from, { follow: "asked", reqId: ask(s, k, b.card, b.card.token) }, now);
    return true;
  }

  if (m.t === "token") {
    if (!isToken(b.token)) return true;
    if (c) m.ts > c.infoTs && put(s, from, { token: b.token, infoTs: m.ts }, now);
    else if (peersOf(s).has(from) && (s.peers[from]?.u ?? 0) < m.ts) s.peers[from] = { u: m.ts, token: b.token };
    return true;
  }

  if (m.t === "bye") {
    if (c) settle(s, from, { fan: false, fol: false, re: b.re }, m.ts, now);
    return true;
  }

  // Sayfamızı açamıyor: anahtarı kaçırmış olabilir.
  if (m.t === "hi") {
    if (c) tellMe(s, from);
    return true;
  }

  if (m.t !== "me") return false;
  const at = typeof b.at === "number" && Number.isFinite(b.at) ? b.at : m.ts;
  if (!c) {
    // İsteğini reddettiğimiz grup üyesi bize hâlâ kişi gibi yazar.
    if (isToken(b.token) && peersOf(s).has(from) && (s.peers[from]?.u ?? 0) < at) s.peers[from] = { u: at, token: b.token };
    return true;
  }
  if (at <= c.infoTs) return true;
  const yes = c.follow === "asked" && b.fan === true && b.re === c.reqId;
  const name = clean(b.name, MAX_NAME) || c.name || "İsimsiz";
  put(s, from, {
    infoTs: at, name, photo: imageFrom(b.photo), token: isToken(b.token) ? b.token : c.token, page: isPageRef(b.page) ? { id: b.page.id, key: b.page.key } : undefined,
    open: b.open === true || undefined, show: b.show === true || undefined, phone: sharedPhone(b.phone), bell: isToken(b.bell) ? b.bell : undefined,
    ...(yes && { follow: "on", followTs: at, fresh: true }),
  }, now);
  if (yes) {
    tellMe(s, from);
    addNews(s, `yes.${from}`, { t: "yes", from, name, ts: Math.min(at, now) }, now);
  }
  settle(s, from, { fan: b.fan === true, fol: b.fol === true, re: b.re }, at, now);
  return true;
}
