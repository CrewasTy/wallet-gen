// Çok paralı cüzdan. Anahtar yalnızca bu cihazda, parolayla şifreli durur; sunucuya ya da kasaya hiç yazılmaz.
import { HDKey } from "@scure/bip32";
import { mnemonicToSeedSync } from "@scure/bip39";
import { bytesToHex } from "viem";
import { privateKeyToAddress, publicKeyToAddress } from "viem/accounts";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { btc, btcAddress, btcFromPublic } from "./chains/btc";
import { type AddressKey, type Addresses, type Asset, ASSETS, type ChainAdapter, type Kind, type Prepared, RpcError, caller, parseAmount } from "./chains/common";
import { eth } from "./chains/eth";
import { tron, tronAddress, tronFromPublic } from "./chains/tron";
import {
  fromUtf8, isPhrase, lock, lockWithPassword, normalizePhrase, sha256, unb64, b64, unlock,
  unlockWithPassword, utf8,
} from "./crypto";

import { exact } from "./chains/common";
export { type Asset, exact, nativeOf, parseAmount, show } from "./chains/common";

/** Fiyat ya da ödeme hedefi. */
export interface Price {
  asset: string;
  amount: string;
  address: string;
}
export const assetById = (id: string) => ASSETS.find((a) => a.id === id);
export const priceText = (p: Price) => {
  const a = assetById(p.asset);
  return a ? `${exact(BigInt(p.amount), a.decimals)} ${a.symbol}${a.net.test ? " (test)" : ""}` : "bilinmeyen para";
};

/* Ödeyen kişi, ödeyen adresin sahibi olduğunu imzayla kanıtlar: işlemler herkese açık olduğundan
   başkasının işlem kodunu kopyalamak yetmemeli. */
const proofHash = (text: string) => sha256(utf8(`perde-pay-v1\n${text}`));
function provenAddress(a: Asset, text: string, sig: string): string {
  const pub = secp256k1.recoverPublicKey(unb64(sig), proofHash(text), { prehash: false });
  const point = secp256k1.Point.fromBytes(pub);
  if (a.net.kind === "btc") return btcFromPublic(point.toBytes(true), a.net.test);
  return a.net.kind === "trx" ? tronFromPublic(point.toBytes(false)) : publicKeyToAddress(bytesToHex(point.toBytes(false)));
}

export interface SentTx {
  hash: string;
  asset: string;
  to: string;
  value: string;
  ts: number;
  status: "pending" | "ok" | "failed";
}
export interface WalletView {
  addresses: Addresses;
  txs: SentTx[];
}
export interface Draft {
  asset: Asset;
  from: string;
  to: string;
  value: bigint;
  prepared: Prepared;
}

/* ---------- Cihazda saklama ---------- */

const STORE = "perde.wallet";
interface Stored {
  /** Kelimeler, kullanıcının parolasıyla şifreli. */
  key: string;
  /** Adres ve işlem geçmişi, hesabın kasa anahtarıyla şifreli; giriş yapılmadan okunamaz. */
  view: string;
}
const read = (): Stored | null => JSON.parse(localStorage.getItem(STORE) ?? "null");
export const hasWallet = () => localStorage.getItem(STORE) !== null;
export const removeWallet = () => localStorage.removeItem(STORE);

export function loadView(vault: Uint8Array): WalletView | null {
  const s = read();
  if (!s) return null;
  try {
    const view = JSON.parse(fromUtf8(unlock(unb64(s.view), vault)));
    return view.addresses ? view : null; // eski sürümün kaydı: parolayla yenilenir
  } catch {
    return null;
  }
}
export function saveView(vault: Uint8Array, view: WalletView) {
  const s = read();
  if (s) localStorage.setItem(STORE, JSON.stringify({ ...s, view: b64(lock(utf8(JSON.stringify(view)), vault)) }));
}

/** İşlemi, deponun son halinin üzerine ekler ya da günceller. */
export function addTx(vault: Uint8Array, tx: SentTx): WalletView | null {
  const now = loadView(vault);
  if (!now) return null;
  const next = { ...now, txs: [tx, ...now.txs.filter((x) => x.hash !== tx.hash)].sort((a, b) => b.ts - a.ts).slice(0, 100) };
  saveView(vault, next);
  return next;
}

/** BIP-44/84 yolları; aynı kelimeler MetaMask, TronLink ve Bitcoin cüzdanlarında aynı adresleri açar. */
const PATHS: Record<AddressKey, string> = {
  eth: "m/44'/60'/0'/0/0", btc: "m/84'/0'/0'/0/0", btcTest: "m/84'/1'/0'/0/0", trx: "m/44'/195'/0'/0/0",
};
function deriveKeys(phrase: string): Record<AddressKey, Uint8Array> {
  const root = HDKey.fromMasterSeed(mnemonicToSeedSync(normalizePhrase(phrase)));
  return Object.fromEntries(Object.entries(PATHS).map(([k, path]) => [k, root.derive(path).privateKey!])) as Record<AddressKey, Uint8Array>;
}
export function addressesOf(phrase: string): Addresses {
  const k = deriveKeys(phrase);
  return { eth: privateKeyToAddress(bytesToHex(k.eth)), btc: btcAddress(k.btc, false), btcTest: btcAddress(k.btcTest, true), trx: tronAddress(k.trx) };
}

export async function storeWallet(rawPhrase: string, password: string, vault: Uint8Array): Promise<WalletView> {
  if (!isPhrase(rawPhrase)) throw new Error("Bu kelimeler geçerli bir cüzdan ifadesi değil. Yazımı ve sırayı kontrol et.");
  const phrase = normalizePhrase(rawPhrase);
  const view: WalletView = { addresses: addressesOf(phrase), txs: [] };
  const key = await lockWithPassword(phrase, password);
  localStorage.setItem(STORE, JSON.stringify({ key, view: b64(lock(utf8(JSON.stringify(view)), vault)) }));
  return view;
}

export const openWallet = (password: string): Promise<string> =>
  unlockWithPassword(read()?.key ?? "", password).catch(() => {
    throw new Error("Parola yanlış.");
  });

/** Hesap parolası değişince cüzdanın kilidi de değişir. Yeni kaydı döner; çağıran yazar. */
export async function relockWallet(oldPassword: string, newPassword: string): Promise<() => void> {
  const s = read();
  if (!s) return () => {};
  const key = await lockWithPassword(await openWallet(oldPassword), newPassword);
  return () => localStorage.setItem(STORE, JSON.stringify({ ...s, key }));
}

/* ---------- Ağ ---------- */

const ADAPTERS: Record<Kind, ChainAdapter> = { eth, btc, trx: tron };

export interface PayProof {
  text: (hash: string) => string;
  signed: (hash: string, sig: string) => Promise<void>;
  rejected: () => Promise<void>;
}

export class WalletNet {
  constructor(private readonly origin = "") {}
  private call = (a: Asset) => caller(a.net, this.origin);

  /** Bu sunucunun bağlandığı ağlardaki paralar. */
  async assets(): Promise<Asset[]> {
    const res = await fetch(`${this.origin}/api/nets`, { cache: "no-store", credentials: "omit" });
    if (!res.ok) throw new Error("Ağ listesi alınamadı.");
    const ids = (await res.json()) as string[];
    return ASSETS.filter((a) => ids.includes(a.net.id));
  }

  balance = (a: Asset, view: WalletView) => ADAPTERS[a.net.kind].balance(this.call(a), a, view.addresses[a.net.address]);

  async prepare(a: Asset, view: WalletView, rawTo: string, rawAmount: string): Promise<Draft> {
    const to = rawTo.trim();
    const from = view.addresses[a.net.address];
    const adapter = ADAPTERS[a.net.kind];
    if (!adapter.isAddress(a.net, to)) throw new Error(`Bu geçerli bir ${a.net.name} adresi değil. Ağı ve adresi kontrol et.`);
    if (to.toLowerCase() === from.toLowerCase()) throw new Error("Bu senin kendi adresin.");
    if (a.token && to.toLowerCase() === a.token.toLowerCase()) throw new Error("Bu, paranın sözleşme adresi. Buraya gönderilen para kaybolur.");
    const value = parseAmount(rawAmount, a.decimals);
    const own = view.txs.filter((t) => t.status !== "failed").map((t) => t.hash);
    return { asset: a, from, to, value, prepared: await adapter.prepare(this.call(a), a, from, to, value, own) };
  }

  /** İmzalar ve yayınlar. `record`, yayından önce çağrılır: bağlantı koparsa işlem kaybolmuş görünmesin. */
  async send(d: Draft, password: string, record: (tx: SentTx) => void, proof?: PayProof): Promise<SentTx> {
    const { net } = d.asset;
    const key = deriveKeys(await openWallet(password))[net.address];
    const { hash, raw } = await d.prepared.sign(key);
    // Kanıt yayından önce kaydedilir; para gidip de karşılığının kaybolması engellenir.
    if (proof) await proof.signed(hash, b64(secp256k1.sign(proofHash(proof.text(hash)), key, { prehash: false, format: "recovered" })));
    const tx: SentTx = { hash, asset: d.asset.id, to: d.to, value: d.value.toString(), ts: Date.now(), status: "pending" };
    record(tx);
    try {
      await ADAPTERS[net.kind].broadcast(this.call(d.asset), raw);
    } catch (e) {
      if (!(e instanceof RpcError)) throw new Error("Bağlantı koptu. İşlem gitmiş olabilir; yeniden göndermeden önce listeden durumunu izle.");
      record({ ...tx, status: "failed" });
      await proof?.rejected();
      throw new Error(`Ağ işlemi reddetti: ${e.message}`);
    }
    return tx;
  }

  /** Ödeme zincirde kesinleşmiş, doğru adrese, yeterli tutarda ve kanıtı sunan kişiden mi? Beklemedeyse null. */
  async verify(p: Price, hash: string, text: string, sig: string): Promise<boolean | null> {
    const a = assetById(p.asset);
    if (!a) return false;
    const r = await ADAPTERS[a.net.kind].payment(this.call(a), a, hash, p.address);
    if (r === null) return null;
    if (r === "failed" || r.value < BigInt(p.amount)) return false;
    try {
      return provenAddress(a, text, sig).toLowerCase() === r.from.toLowerCase();
    } catch {
      return false;
    }
  }

  /** Bekleyen işlemin sonucu; henüz bloğa girmediyse null. */
  async status(tx: SentTx): Promise<"ok" | "failed" | null> {
    const a = ASSETS.find((x) => x.id === tx.asset);
    return a ? ADAPTERS[a.net.kind].status(this.call(a), tx.hash, tx.ts) : null;
  }
}
