// Profil sayfası. Sunucuda şifreli durur, anahtarını bilen okur: gizli profilde yalnızca takipçiler, açık profilde bağlantıyı bilen herkes.
// İçeriği sahibinin imzasını taşır; sunucu ya da bağlantıyı yayan biri değiştiremez.
import { MAX_TALKS } from "./config";
import { type Card, type Keys, type PageRef, b64, bare, fromUtf8, isCard, isPageRef, isSecret, isSigned, lock, pageLock, signText, unlock, utf8 } from "./crypto";
import { fans, follows } from "./follow";
import { ebruFor, isCover } from "./look";
import { type Post, postBody, postFrom } from "./posts";
import { type Contact, DAY, type ImageRef, MAX_NAME, type State, clean, get, imageFrom, live, myDoor } from "./state";

export const MAX_BIO = 160;
/** Sayfaya sığan en yeni paylaşımlar ve listedeki kişiler. */
const MAX_POSTS = 300;
const MAX_LISTED = 200;
const MAX_BYTES = 1_000_000;
const ID = /^[\w-]{22}$/;

/** Takipçi ve takip listesini kim görür: profilimi gören herkes, yalnızca sayısını, yalnızca ben. */
export type Show = "all" | "count" | "me";
/** Listede adının görünmesine izin vermiş kişi. */
export interface Person {
  id: string;
  name: string;
  photo?: ImageRef;
  page?: PageRef;
}
export interface Crowd {
  n: number;
  list?: Person[];
}
export interface PageData {
  ref: PageRef;
  from: string;
  at: number;
  open: boolean;
  /** Yalnızca açık profilde: takip isteği ve yorum haberi için. */
  card?: Card;
  name: string;
  bio: string;
  cover: string;
  back?: ImageRef;
  photo?: ImageRef;
  /** Gizlendiyse yoktur. */
  fans?: Crowd;
  follows?: Crowd;
  posts: [string, Post][];
}

export const myPage = (s: State, k: Keys): PageRef => ({ id: b64(k.page.publicKey), key: s.page.key });

/** Kişinin sayfasına nasıl ulaşacağımız: kendimiz ya da tanıdığımız biri. */
export const pageOf = (s: State, k: Keys, id: string): PageRef | undefined => (id === k.id ? myPage(s, k) : get(s.contacts, id)?.page);

/** [paylaşım, bittiği gün (0: süresiz), yoruma kapalı mı]. Sunucu yorum kutularını bu listeye göre açar ve siler. */
export type TalkRow = [string, number, 0 | 1];

/** Sayfanın son hâli, düz metin olarak. Çember paylaşımı sayfada görünmez, yalnızca yorum kutusu vardır. */
export function buildPage(s: State, k: Keys): { text: string; talks: TalkRow[] } {
  const { privacy, face } = s;
  const own = live(s.posts).filter(([, p]) => p.mine && p.tk).sort((a, b) => b[1].ts - a[1].ts);
  const body = {
    page: b64(k.page.publicKey), from: k.id, open: privacy.open, card: privacy.open ? myDoor(s, k) : undefined, name: s.me.name, bio: face.bio,
    cover: face.cover, back: face.cover === "photo" ? imageFrom(face.back) : undefined, photo: imageFrom(face.photo), fans: crowd(fans(s), privacy.fans), follows: crowd(follows(s), privacy.follows),
  };
  const head = JSON.stringify(body).slice(0, -1);
  const posts: string[] = [];
  let room = MAX_BYTES - utf8(head).length;
  for (const [id, p] of own) {
    if (p.to) continue;
    const text = JSON.stringify({ id, ...postBody(s, id) });
    room -= utf8(text).length + 1;
    if (room < 0 || posts.length >= MAX_POSTS) break;
    posts.push(text);
  }
  return {
    text: `${head},"posts":[${posts.join()}]}`,
    talks: own.slice(0, MAX_TALKS).map(([id, p]) => [id, p.exp ? Math.ceil(p.exp / DAY) : 0, p.mute || !privacy.comments ? 1 : 0]),
  };
}
const crowd = (list: [string, Contact][], show: Show): Crowd | undefined =>
  show === "me" ? undefined : {
    n: list.length,
    list: show === "count" ? undefined : list.filter(([, c]) => c.show).slice(0, MAX_LISTED).map(([id, c]) => ({ id, name: c.name, photo: imageFrom(c.photo), page: c.open ? c.page : undefined })),
  };

export function sealPage(k: Keys, ref: PageRef, text: string): Uint8Array {
  const m = `{"at":${Date.now()},${text.slice(1)}`;
  return lock(utf8(JSON.stringify({ m, s: signText(k, "page", m) })), pageLock(ref));
}
/** Sayfayı açar; `from` kişisinin imzasını taşımıyorsa hata verir. */
export function openPage(ref: PageRef, from: string, data: Uint8Array, now = Date.now()): PageData {
  const { m, s } = JSON.parse(fromUtf8(unlock(data, pageLock(ref))));
  if (!isSigned(from, "page", m, s)) throw new Error("Profilin imzası tutmuyor.");
  const b = JSON.parse(m);
  if (b.page !== ref.id || b.from !== from) throw new Error("Bu profil başka birine ait.");
  return readPage(ref, b, now);
}
export function readPage(ref: PageRef, b: any, now = Date.now()): PageData {
  const posts = new Map<string, Post>();
  for (const x of Array.isArray(b.posts) ? b.posts.slice(0, MAX_POSTS) : []) {
    const p = ID.test(x?.id) ? postFrom(b.from, x, now, now) : undefined;
    if (p) posts.set(x.id, p);
  }
  const open = b.open === true;
  return {
    ref: { id: ref.id, key: ref.key }, from: b.from, at: Number.isFinite(b.at) ? Math.min(b.at, now) : now, open, card: open && isCard(b.card) && b.card.sign === b.from ? bare(b.card) : undefined,
    name: clean(b.name, MAX_NAME) || "İsimsiz", bio: clean(b.bio, MAX_BIO), cover: isCover(b.cover) ? b.cover : ebruFor(b.from),
    back: imageFrom(b.back), photo: imageFrom(b.photo), fans: crowdFrom(b.fans), follows: crowdFrom(b.follows), posts: [...posts].sort((x, y) => y[1].ts - x[1].ts),
  };
}
const crowdFrom = (v: any): Crowd | undefined =>
  Number.isInteger(v?.n) && v.n >= 0
    ? {
        n: v.n,
        list: Array.isArray(v.list)
          ? v.list.slice(0, MAX_LISTED).filter((p: any) => isSecret(p?.id))
              .map((p: any) => ({ id: p.id, name: clean(p.name, MAX_NAME) || "İsimsiz", photo: imageFrom(p.photo), page: isPageRef(p.page) ? { id: p.page.id, key: p.page.key } : undefined }))
          : undefined,
      }
    : undefined;
/** Profilimizin başkasına nasıl göründüğü. */
export const seenByOthers = (s: State, k: Keys): PageData => readPage(myPage(s, k), JSON.parse(buildPage(s, k).text));
