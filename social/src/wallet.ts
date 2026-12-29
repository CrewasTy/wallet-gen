// Ethereum cüzdanı. Anahtar yalnızca bu cihazda, parolayla şifreli durur; sunucuya ya da kasaya hiç yazılmaz.
import { formatEther, isAddress, keccak256, parseEther } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import {
  type WordCount, createPhrase, fromUtf8, isPhrase, lock, lockWithPassword, normalizePhrase, unb64, b64, unlock,
  unlockWithPassword, utf8,
} from "./crypto";

export interface Chain {
  id: number;
  name: string;
  symbol: string;
  explorer?: string;
  test: boolean;
}
/** Zincir kimlikleri istemcide sabittir: sunucu imzayı başka bir ağa kaydıramaz. */
export const CHAINS: Chain[] = [
  { id: 11155111, name: "Sepolia (test)", symbol: "SepoliaETH", explorer: "https://sepolia.etherscan.io", test: true },
  { id: 1, name: "Ethereum", symbol: "ETH", explorer: "https://etherscan.io", test: false },
  { id: 1337, name: "Yerel ağ (test)", symbol: "ETH", test: true },
];

export interface SentTx {
  hash: string;
  chain: number;
  to: string;
  value: string;
  ts: number;
  status: "pending" | "ok" | "failed";
}
export interface WalletView {
  address: `0x${string}`;
  txs: SentTx[];
}
export interface Draft {
  chain: Chain;
  to: `0x${string}`;
  value: bigint;
  nonce: number;
  gas: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  /** En kötü durumda ödenecek ağ ücreti. */
  maxFee: bigint;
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
    return JSON.parse(fromUtf8(unlock(unb64(s.view), vault)));
  } catch {
    return null;
  }
}
export function saveView(vault: Uint8Array, view: WalletView) {
  const s = read();
  if (s) localStorage.setItem(STORE, JSON.stringify({ ...s, view: b64(lock(utf8(JSON.stringify(view)), vault)) }));
}

export const newWalletPhrase = (words: WordCount) => createPhrase(words);
export const addressOf = (phrase: string) => mnemonicToAccount(normalizePhrase(phrase)).address;

export async function storeWallet(rawPhrase: string, password: string, vault: Uint8Array): Promise<WalletView> {
  if (!isPhrase(rawPhrase)) throw new Error("Bu kelimeler geçerli bir cüzdan ifadesi değil. Yazımı ve sırayı kontrol et.");
  const phrase = normalizePhrase(rawPhrase);
  const view: WalletView = { address: addressOf(phrase), txs: [] };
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

export class RpcError extends Error {}

export class ChainClient {
  constructor(private readonly origin = "") {}

  /** Bu sunucunun bağlandığı ağlar. */
  async chains(): Promise<Chain[]> {
    const res = await fetch(`${this.origin}/api/chains`, { cache: "no-store", credentials: "omit" });
    if (!res.ok) throw new Error("Ağ listesi alınamadı.");
    const ids = (await res.json()) as number[];
    return CHAINS.filter((c) => ids.includes(c.id));
  }

  private async rpc<T>(chain: Chain, method: string, params: unknown[]): Promise<T> {
    // İstek kimliksizdir: sunucuya hangi hesabın hangi adrese baktığı söylenmez.
    const res = await fetch(`${this.origin}/api/rpc/${chain.id}`, {
      method: "POST", body: JSON.stringify({ method, params }), cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
    });
    const body = (await res.json().catch(() => null)) as { result?: T; rpcError?: string; error?: string } | null;
    if (body?.rpcError) throw new RpcError(body.rpcError);
    if (!res.ok || !body || body.result === undefined) throw new Error(body?.error ?? "Ağa ulaşılamadı.");
    return body.result;
  }

  balance = async (chain: Chain, address: string) => BigInt(await this.rpc<string>(chain, "eth_getBalance", [address, "latest"]));

  async prepare(chain: Chain, from: string, rawTo: string, rawAmount: string): Promise<Draft> {
    const to = rawTo.trim();
    if (!isAddress(to)) throw new Error("Alıcı adresi geçersiz. Adresi eksiksiz kopyaladığından emin ol.");
    if (to.toLowerCase() === from.toLowerCase()) throw new Error("Bu senin kendi adresin.");
    const amount = rawAmount.trim().replace(",", ".");
    if (!/^\d+(\.\d{1,18})?$/.test(amount)) throw new Error("Tutarı sayı olarak yaz, örneğin 0,01.");
    const value = parseEther(amount);
    if (value <= 0n) throw new Error("Tutar sıfırdan büyük olmalı.");

    const [id, balance, nonce, block, tip] = await Promise.all([
      this.rpc<string>(chain, "eth_chainId", []),
      this.balance(chain, from),
      this.rpc<string>(chain, "eth_getTransactionCount", [from, "pending"]),
      this.rpc<{ baseFeePerGas?: string }>(chain, "eth_getBlockByNumber", ["latest", false]),
      this.rpc<string>(chain, "eth_maxPriorityFeePerGas", []).catch(() => "0x3b9aca00"),
    ]);
    if (Number(id) !== chain.id) throw new Error("Sunucu yanlış ağa bağlı. İşlem durduruldu.");
    if (!block.baseFeePerGas) throw new Error("Bu ağ desteklenmiyor.");
    if (balance < value) throw new Error(`Bakiyen yetersiz: ${show(balance)} ${chain.symbol}.`);
    const hex = (n: bigint) => `0x${n.toString(16)}`;
    const estimate = BigInt(await this.rpc<string>(chain, "eth_estimateGas", [{ from, to, value: hex(value) }]));
    const gas = estimate === 21000n ? estimate : (estimate * 12n) / 10n;
    const maxPriorityFeePerGas = BigInt(tip);
    const maxFeePerGas = BigInt(block.baseFeePerGas) * 2n + maxPriorityFeePerGas;
    const maxFee = gas * maxFeePerGas;
    if (balance < value + maxFee) throw new Error(`Bakiyen tutara yetiyor ama ağ ücretine yetmiyor. Ücret en fazla ${show(maxFee)} ${chain.symbol}.`);
    return { chain, to, value, nonce: Number(nonce), gas, maxFeePerGas, maxPriorityFeePerGas, maxFee };
  }

  /** İmzalar ve yayınlar. `record`, yayından önce çağrılır: bağlantı koparsa işlem kaybolmuş görünmesin. */
  async send(d: Draft, from: string, password: string, record: (tx: SentTx) => void): Promise<SentTx> {
    const account = mnemonicToAccount(await openWallet(password));
    if (account.address !== from) throw new Error("Cüzdan anahtarı adresle eşleşmiyor.");
    const raw = await account.signTransaction({
      type: "eip1559", chainId: d.chain.id, to: d.to, value: d.value, nonce: d.nonce, gas: d.gas,
      maxFeePerGas: d.maxFeePerGas, maxPriorityFeePerGas: d.maxPriorityFeePerGas,
    });
    const tx: SentTx = { hash: keccak256(raw), chain: d.chain.id, to: d.to, value: d.value.toString(), ts: Date.now(), status: "pending" };
    record(tx);
    try {
      await this.rpc(d.chain, "eth_sendRawTransaction", [raw]);
    } catch (e) {
      if (!(e instanceof RpcError)) throw new Error("Bağlantı koptu. İşlem gitmiş olabilir; yeniden göndermeden önce listeden durumunu izle.");
      record({ ...tx, status: "failed" });
      throw new Error(`Ağ işlemi reddetti: ${e.message}`);
    }
    return tx;
  }

  /** Bekleyen işlemin sonucu; henüz bloğa girmediyse null. */
  async status(tx: SentTx): Promise<"ok" | "failed" | null> {
    const chain = CHAINS.find((c) => c.id === tx.chain);
    if (!chain) return null;
    const r = await this.rpc<{ status: string } | null>(chain, "eth_getTransactionReceipt", [tx.hash]);
    return r && (r.status === "0x1" ? "ok" : "failed");
  }
}

export function show(wei: bigint): string {
  const [int = "0", frac = ""] = formatEther(wei).split(".");
  const cut = frac.slice(0, 6).replace(/0+$/, "");
  if (int === "0" && !cut && wei > 0n) return "<0,000001";
  return cut ? `${int},${cut}` : int;
}
