// Tüm şifreleme burada. Sunucu bu dosyadan yalnızca `authMessage` ve `sha256` yardımcılarını kullanır.
import nacl from "tweetnacl";
import { ed25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 as sha256raw, sha512 } from "@noble/hashes/sha2.js";
import { scryptAsync } from "@noble/hashes/scrypt.js";
import { ml_kem768_x25519 as kem } from "@noble/post-quantum/hybrid.js";
import { generateMnemonic, mnemonicToEntropy, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });

export const utf8 = (s: string) => enc.encode(s);
export const fromUtf8 = (b: Uint8Array) => dec.decode(b);
export const sha256 = (b: Uint8Array) => sha256raw(b);
export const random = (n: number) => nacl.randomBytes(n);

export function b64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function unb64(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error("geçersiz base64url");
  const raw = atob(s.replaceAll("-", "+").replaceAll("_", "/"));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export const newId = () => b64(random(16));

/* ---------- Kimlik ---------- */

/** Ed25519 imza çifti; gizli anahtar 32 baytlık tohumun kendisidir. */
export interface Pair {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
}
const pairOf = (seed: Uint8Array): Pair => ({ publicKey: ed25519.getPublicKey(seed), secretKey: seed });

export interface Keys {
  /** Sosyal kimlik. Sunucu bunu hiçbir zaman görmez. */
  sign: Pair;
  /** Zarfların kilitlendiği anahtar: X25519 ile ML-KEM-768 birlikte (X-Wing). İkisi de kırılmadan zarf açılmaz. */
  box: { publicKey: Uint8Array; secretKey: Uint8Array };
  /** Sunucudaki posta kutusunun sahibi olduğunu kanıtlar; sosyal kimlikten bağımsızdır. */
  mailbox: Pair;
  /** Profil sayfasının sahibi olduğunu kanıtlar; posta kutusuna ve sosyal kimliğe bağlanamaz. */
  page: Pair;
  vault: Uint8Array;
  /** Sosyal kimliğin metin hali (imza anahtarı). */
  id: string;
}

export type WordCount = 12 | 15;
export const createPhrase = (words: WordCount = 15) => generateMnemonic(wordlist, words === 12 ? 128 : 160);
export const normalizePhrase = (p: string) => p.normalize("NFKD").trim().toLowerCase().split(/\s+/).join(" ");
export const isPhrase = (p: string) => validateMnemonic(normalizePhrase(p), wordlist);

export function deriveKeys(phrase: string): Keys {
  const entropy = mnemonicToEntropy(normalizePhrase(phrase), wordlist);
  const sub = (label: string) => hkdf(sha512, entropy, utf8("perde-v1"), utf8(label), 32);
  const sign = pairOf(sub("sign"));
  return {
    sign,
    box: kem.keygen(sub("kem")),
    mailbox: pairOf(sub("mailbox")),
    page: pairOf(sub("page")),
    vault: sub("vault"),
    id: b64(sign.publicKey),
  };
}

/** Cüzdan kelimelerinden türeyen giriş anahtarı. Tek yönlüdür: bundan cüzdana geri dönülemez. */
export interface Locker {
  sign: Pair;
  key: Uint8Array;
}
export const lockerSeed = (words: string) => b64(hkdf(sha512, mnemonicToEntropy(normalizePhrase(words), wordlist), utf8("perde-login-v1"), utf8("seed"), 32));
export function openLocker(seed: string): Locker {
  const sub = (label: string) => hkdf(sha512, unb64(seed), utf8("perde-login-v1"), utf8(label), 32);
  return { sign: pairOf(sub("sign")), key: sub("key") };
}

/** Numarayı +905321234567 biçimine getirir. Ülke kodu yazılmamış Türkiye cep numaralarını da tanır. */
export function normalizePhone(raw: string): string {
  let p = raw.replace(/[\s().-]/g, "");
  if (p.startsWith("00")) p = `+${p.slice(2)}`;
  else if (/^05\d{9}$/.test(p)) p = `+9${p}`;
  else if (/^5\d{9}$/.test(p)) p = `+90${p}`;
  if (!/^\+[1-9]\d{7,14}$/.test(p)) throw new Error("Telefon numarası geçersiz. Ülke koduyla yaz, örneğin +90 532 123 45 67.");
  return p;
}

/* ---------- Dolgu: gerçek uzunluğu gizler ---------- */

const BUCKETS = [1, 4, 16, 64, 256, 1024, 2048, 4096, 8192, 16384, 32768].map((k) => k * 1024);

export function pad(data: Uint8Array): Uint8Array {
  const size = BUCKETS.find((b) => b >= data.length + 4);
  if (!size) throw new Error("içerik çok büyük");
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, data.length);
  out.set(data, 4);
  return out;
}

export function unpad(data: Uint8Array): Uint8Array {
  if (data.length < 4) throw new Error("bozuk dolgu");
  const len = new DataView(data.buffer, data.byteOffset).getUint32(0);
  if (len > data.length - 4) throw new Error("bozuk dolgu");
  return data.slice(4, 4 + len);
}

/* ---------- Simetrik şifreleme (kasa, görsel) ---------- */

export function lock(data: Uint8Array, key: Uint8Array): Uint8Array {
  const nonce = random(24);
  return concat(nonce, nacl.secretbox(pad(data), nonce, key));
}

export function unlock(data: Uint8Array, key: Uint8Array): Uint8Array {
  const open = nacl.secretbox.open(data.subarray(24), data.subarray(0, 24), key);
  if (!open) throw new Error("şifre çözülemedi");
  return unpad(open);
}

/** Kurtarma ifadesini cihazda parolayla saklamak için. */
export async function lockWithPassword(text: string, password: string): Promise<string> {
  const salt = random(16);
  return `${b64(salt)}.${b64(lock(utf8(text), await stretch(password, salt)))}`;
}

export async function unlockWithPassword(blob: string, password: string): Promise<string> {
  const [salt, data] = blob.split(".");
  if (!salt || !data) throw new Error("bozuk kayıt");
  return fromUtf8(unlock(unb64(data), await stretch(password, unb64(salt))));
}

const stretch = (password: string, salt: Uint8Array) =>
  scryptAsync(utf8(password.normalize("NFKC")), salt, { N: 2 ** 16, r: 8, p: 1, dkLen: 32 });

/* ---------- Cihaz kaydı ---------- */

// Biçimi `tuz.asıl.yedek`. İkinci bölme panik parolasınındır; parola belirlenmemişse rastgele baytlarla doludur.
// İki durum aynı göründüğü için kayda bakan biri panik parolası olup olmadığını anlayamaz.
const PANIC = "panik\n";
const slot = (text: string, key: Uint8Array) => b64(lock(utf8(text), key));
const peek = (data: string, key: Uint8Array) => {
  try {
    return fromUtf8(unlock(unb64(data), key));
  } catch {
    return null;
  }
};

/** `lockWithPassword` çıktısını cihazda saklanacak kayda çevirir. */
export const deviceBox = (locked: string) => `${locked}.${b64(random(unb64(locked.split(".")[1]!).length))}`;

export interface Opened {
  phrase: string;
  /** Panik parolası girildiyse: gösterilecek ad. Kelimeler ve kayıt yeni, boş bir hesabındır. */
  decoy?: { name: string; box: string };
}
export async function openDevice(box: string, password: string): Promise<Opened> {
  const [salt, main, spare] = box.split(".") as [string, string, string];
  const key = await stretch(password, unb64(salt));
  const phrase = peek(main, key);
  const panic = peek(spare, key);
  if (panic?.startsWith(PANIC)) {
    const fresh = createPhrase();
    return { phrase: fresh, decoy: { name: panic.slice(PANIC.length), box: deviceBox(`${salt}.${slot(fresh, key)}`) } };
  }
  if (phrase === null) throw new Error("Parola yanlış.");
  return { phrase };
}

/** Panik parolasını belirler. `name`, açılacak boş hesabın adıdır. */
export async function setPanic(box: string, password: string, name: string): Promise<string> {
  const [salt, main] = box.split(".") as [string, string];
  const key = await stretch(password, unb64(salt));
  if (peek(main, key) !== null) throw new Error("Panik parolası asıl parolandan farklı olmalı.");
  return `${salt}.${main}.${slot(PANIC + name, key)}`;
}

export const clearPanic = (box: string) => deviceBox(box.split(".").slice(0, 2).join("."));

/** Asıl parolayı değiştirir, panik parolasını korur. */
export async function changeDevice(box: string, phrase: string, password: string): Promise<string> {
  const [salt, , spare] = box.split(".") as [string, string, string];
  const key = await stretch(password, unb64(salt));
  if (peek(spare, key) !== null) throw new Error("Bu, panik parolan. Asıl parolan farklı olmalı.");
  return `${salt}.${slot(phrase, key)}.${spare}`;
}

/* ---------- Kart ve davet kodu ---------- */

export interface Card {
  sign: string;
  /** Şifreleme anahtarının özeti. Anahtarın kendisi sunucudan alınır, bu özetle doğrulanır. */
  box: string;
  mb: string;
  /** Posta kutusuna bırakma izni. Yalnızca davet edilenler ve arkadaşlar bilir. */
  token: string;
}

/** Yalnızca kart alanları; kişi ya da üye kaydındaki ad ve benzeri dışarıda kalır. */
export const bare = ({ sign, box, mb, token }: Card): Card => ({ sign, box, mb, token });

/** Bağlantılardaki kod: tür, sabit uzunlukta alanlar ve yazım denetimi. */
function pack(kind: number, ...parts: string[]): string {
  const body = concat(new Uint8Array([kind]), ...parts.map(unb64));
  return b64(concat(body, sha256(body).subarray(0, 4)));
}
function unpack(text: string, tag: string, kind: number, sizes: number[]): string[] | undefined {
  try {
    const raw = unb64((text.split(`#${tag}=`).pop() ?? "").replace(/\s+/g, ""));
    const body = raw.subarray(0, -4);
    if (raw[0] !== kind || body.length !== sizes.reduce((n, x) => n + x, 1) || b64(sha256(body).subarray(0, 4)) !== b64(raw.subarray(-4))) return undefined;
    let at = 1;
    return sizes.map((n) => b64(raw.slice(at, (at += n))));
  } catch {
    return undefined;
  }
}

export const encodeInvite = (c: Card) => pack(1, c.sign, c.box, c.mb, c.token);

/** Kodu ya da `...#ekle=KOD` bağlantısını kabul eder. */
export function decodeInvite(text: string): Card {
  const [sign, box, mb, token] = unpack(text, "ekle", 1, [32, 32, 32, 16]) ?? [];
  if (!token) throw new Error("Davet kodu eksik ya da hatalı. Tamamını kopyaladığından emin ol.");
  return { sign: sign!, box: box!, mb: mb!, token };
}

/** Sunucudaki şifreli profil sayfasının adresi ve anahtarı. Anahtarı bilen okur. */
export interface PageRef {
  id: string;
  key: string;
}

/** Açık profilin bağlantısı. Kod adresin # sonrasında durduğu için sunucuya gitmez. */
export const encodeProfile = (sign: string, p: PageRef) => pack(2, sign, p.id, p.key);
export function decodeProfile(text: string): { sign: string; page: PageRef } {
  const [sign, id, key] = unpack(text, "profil", 2, [32, 32, 32]) ?? [];
  if (!key) throw new Error("Profil bağlantısı eksik ya da hatalı. Tamamını kopyaladığından emin ol.");
  return { sign: sign!, page: { id: id!, key } };
}

const isKey = (v: unknown, bytes: number) => {
  try {
    return typeof v === "string" && unb64(v).length === bytes;
  } catch {
    return false;
  }
};
export const isCard = (c: any): c is Card =>
  !!c && isKey(c.sign, 32) && isKey(c.box, 32) && isKey(c.mb, 32) && isKey(c.token, 16);
export const isToken = (t: unknown): t is string => isKey(t, 16);
export const isSecret = (t: unknown): t is string => isKey(t, 32);
export const isPageRef = (p: any): p is PageRef => !!p && isKey(p.id, 32) && isKey(p.key, 32);

/** İki tarafta da aynı çıkan 40 haneli güvenlik numarası. */
export function safetyNumber(a: Pick<Card, "sign" | "box">, b: Pick<Card, "sign" | "box">): string {
  const parts = [a, b].map((c) => c.sign + c.box).sort();
  const h = sha512(utf8(`perde-safety-v1\n${parts.join("\n")}`));
  const groups: string[] = [];
  for (let i = 0; i < 8; i++) {
    let n = 0;
    for (let j = 0; j < 5; j++) n = n * 256 + h[i * 5 + j]!;
    groups.push(String(n % 100000).padStart(5, "0"));
  }
  return groups.join(" ");
}

/* ---------- Mühürlü zarf: sunucu göndereni göremez ---------- */

export interface Message {
  id: string;
  t: string;
  ts: number;
  from: string;
  to: string;
  b: any;
}

const SIG = "perde-msg-v1\n";
export const BOX_KEY = kem.lengths.publicKey!;
const HEAD = kem.lengths.cipherText!;
/** Her zarfın anahtarı yalnızca bir kez kullanıldığı için sabit olabilir. */
const NONCE = new Uint8Array(24);

export const boxPrint = (key: Uint8Array) => b64(sha256(key));

/** `boxKey`: alıcının tam şifreleme anahtarı; özeti `to.box` ile tutmalıdır. */
export function seal(keys: Keys, to: Pick<Card, "sign" | "box">, boxKey: Uint8Array, msg: Pick<Message, "id" | "t" | "ts" | "b">): Uint8Array {
  if (boxPrint(boxKey) !== to.box) throw new Error("Alıcının anahtarı doğrulanamadı.");
  const m = JSON.stringify({ ...msg, from: keys.id, to: to.sign });
  const s = b64(signDetached(utf8(SIG + m), keys.sign.secretKey));
  const { cipherText, sharedSecret } = kem.encapsulate(boxKey);
  return concat(cipherText, nacl.secretbox(pad(utf8(JSON.stringify({ m, s }))), NONCE, sharedSecret));
}

/** Geçersiz, başkasına yazılmış ya da imzası tutmayan zarf için null döner. */
export function openSeal(keys: Keys, env: Uint8Array): Message | null {
  try {
    const plain = nacl.secretbox.open(env.subarray(HEAD), NONCE, kem.decapsulate(env.subarray(0, HEAD), keys.box.secretKey));
    if (!plain) return null;
    const { m, s } = JSON.parse(fromUtf8(unpad(plain)));
    const msg = JSON.parse(m) as Message;
    if (msg.to !== keys.id) return null; // başkasına yazılmış mesaj bize iletilmiş
    if (!verifyDetached(utf8(SIG + m), unb64(s), unb64(msg.from))) return null;
    if (!/^[A-Za-z0-9_-]{22}$/.test(msg.id) || typeof msg.ts !== "number" || !Number.isFinite(msg.ts)) return null;
    if (typeof msg.t !== "string" || typeof msg.b !== "object" || msg.b === null) return null;
    return msg;
  } catch {
    return null;
  }
}

/* ---------- Profil sayfası ve yorumlar ---------- */

const ofPage = (key: string, what: string, bytes: number) => hkdf(sha512, unb64(key), utf8("perde-page-v1"), utf8(what), bytes);
export const pageLock = (p: PageRef) => ofPage(p.key, "lock", 32);
/** Sayfayı ve altındaki yorumları isterken gösterilen geçiş. Takipçi çıkarılınca anahtarla birlikte değişir. */
export const passOf = (p: PageRef) => b64(ofPage(p.key, "pass", 16));

/** Beğeniyi ya da yorumu geri alma kodu. Kasadan türer: saklamak gerekmez, her cihazda aynı çıkar. */
export const markOf = (k: Keys, what: "like" | "say", id: string) => b64(hkdf(sha512, k.vault, utf8("perde-mark-v1"), utf8(`${what}\n${id}`), 16));

/** İmzanın ne için atıldığı imzaya girer; biri öbürünün yerine kullanılamaz. */
type Purpose = "post" | "page" | "say";
const purpose = (what: Purpose, text: string) => utf8(`perde-${what}-v1\n${text}`);
export const signText = (k: Keys, what: Purpose, text: string) => b64(signDetached(purpose(what, text), k.sign.secretKey));
export function isSigned(by: string, what: Purpose, text: string, sig: unknown): boolean {
  try {
    return verifyDetached(purpose(what, text), unb64(sig as string), unb64(by));
  } catch {
    return false;
  }
}

/* ---------- İmza ---------- */

export const signDetached = (msg: Uint8Array, secret: Uint8Array) => ed25519.sign(msg, secret);
/** RFC 8032'nin katı denetimi; biçimi bozuk anahtar ve imza da geçersizdir. */
export function verifyDetached(msg: Uint8Array, sig: Uint8Array, pub: Uint8Array): boolean {
  try {
    return ed25519.verify(sig, msg, pub, { zip215: false });
  } catch {
    return false;
  }
}

/* ---------- Sunucu istek imzası ---------- */

export const authMessage = (method: string, path: string, ts: string, nonce: string, body: Uint8Array) =>
  utf8(["perde-auth-v1", method, path, ts, nonce, b64(sha256(body))].join("\n"));
