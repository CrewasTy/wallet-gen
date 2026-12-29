// Tüm şifreleme burada. Sunucu bu dosyadan yalnızca `authMessage` ve `sha256` yardımcılarını kullanır.
import nacl from "tweetnacl";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 as sha256raw, sha512 } from "@noble/hashes/sha2.js";
import { scryptAsync } from "@noble/hashes/scrypt.js";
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

export interface Keys {
  /** Sosyal kimlik. Sunucu bunu hiçbir zaman görmez. */
  sign: nacl.SignKeyPair;
  box: nacl.BoxKeyPair;
  /** Sunucudaki posta kutusunun sahibi olduğunu kanıtlar; sosyal kimlikten bağımsızdır. */
  mailbox: nacl.SignKeyPair;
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
  const sign = nacl.sign.keyPair.fromSeed(sub("sign"));
  return {
    sign,
    box: nacl.box.keyPair.fromSecretKey(sub("box")),
    mailbox: nacl.sign.keyPair.fromSeed(sub("mailbox")),
    vault: sub("vault"),
    id: b64(sign.publicKey),
  };
}

/** Cüzdan kelimelerinden türeyen giriş anahtarı. Tek yönlüdür: bundan cüzdana geri dönülemez. */
export interface Locker {
  sign: nacl.SignKeyPair;
  key: Uint8Array;
}
export const lockerSeed = (words: string) => b64(hkdf(sha512, mnemonicToEntropy(normalizePhrase(words), wordlist), utf8("perde-login-v1"), utf8("seed"), 32));
export function openLocker(seed: string): Locker {
  const sub = (label: string) => hkdf(sha512, unb64(seed), utf8("perde-login-v1"), utf8(label), 32);
  return { sign: nacl.sign.keyPair.fromSeed(sub("sign")), key: sub("key") };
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

/* ---------- Kart ve davet kodu ---------- */

export interface Card {
  sign: string;
  box: string;
  mb: string;
  /** Posta kutusuna bırakma izni. Yalnızca davet edilenler ve arkadaşlar bilir. */
  token: string;
}

export function encodeInvite(c: Card): string {
  const body = concat(new Uint8Array([1]), unb64(c.sign), unb64(c.box), unb64(c.mb), unb64(c.token));
  return b64(concat(body, sha256(body).subarray(0, 4)));
}

/** Kodu ya da `...#ekle=KOD` bağlantısını kabul eder. */
export function decodeInvite(text: string): Card {
  const code = (text.split("#ekle=").pop() ?? "").replace(/\s+/g, "");
  let raw: Uint8Array;
  try {
    raw = unb64(code);
  } catch {
    throw new Error("Davet kodu okunamadı.");
  }
  const body = raw.subarray(0, 113);
  if (raw.length !== 117 || raw[0] !== 1 || b64(sha256(body).subarray(0, 4)) !== b64(raw.subarray(113)))
    throw new Error("Davet kodu eksik ya da hatalı. Tamamını kopyaladığından emin ol.");
  return {
    sign: b64(body.slice(1, 33)),
    box: b64(body.slice(33, 65)),
    mb: b64(body.slice(65, 97)),
    token: b64(body.slice(97, 113)),
  };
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

export function seal(keys: Keys, to: Pick<Card, "sign" | "box">, msg: Pick<Message, "id" | "t" | "ts" | "b">): Uint8Array {
  const m = JSON.stringify({ ...msg, from: keys.id, to: to.sign });
  const s = b64(nacl.sign.detached(utf8(SIG + m), keys.sign.secretKey));
  const eph = nacl.box.keyPair();
  const nonce = random(24);
  const ct = nacl.box(pad(utf8(JSON.stringify({ m, s }))), nonce, unb64(to.box), eph.secretKey);
  return concat(eph.publicKey, nonce, ct);
}

/** Geçersiz, başkasına yazılmış ya da imzası tutmayan zarf için null döner. */
export function openSeal(keys: Keys, env: Uint8Array): Message | null {
  try {
    const plain = nacl.box.open(env.subarray(56), env.subarray(32, 56), env.subarray(0, 32), keys.box.secretKey);
    if (!plain) return null;
    const { m, s } = JSON.parse(fromUtf8(unpad(plain)));
    const msg = JSON.parse(m) as Message;
    if (msg.to !== keys.id) return null; // başkasına yazılmış mesaj bize iletilmiş
    if (!nacl.sign.detached.verify(utf8(SIG + m), unb64(s), unb64(msg.from))) return null;
    if (!/^[A-Za-z0-9_-]{22}$/.test(msg.id) || typeof msg.ts !== "number" || !Number.isFinite(msg.ts)) return null;
    if (typeof msg.t !== "string" || typeof msg.b !== "object" || msg.b === null) return null;
    return msg;
  } catch {
    return null;
  }
}

/* ---------- Sunucu istek imzası ---------- */

export const authMessage = (method: string, path: string, ts: string, nonce: string, body: Uint8Array) =>
  utf8(["perde-auth-v1", method, path, ts, nonce, b64(sha256(body))].join("\n"));

export const signDetached = (msg: Uint8Array, secret: Uint8Array) => nacl.sign.detached(msg, secret);
export const verifyDetached = (msg: Uint8Array, sig: Uint8Array, pub: Uint8Array) =>
  sig.length === 64 && pub.length === 32 && nacl.sign.detached.verify(msg, sig, pub);
