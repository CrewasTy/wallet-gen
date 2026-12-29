// Zincirlerin ortak türleri ve sunucu üzerinden düğüme erişim.
export type NetId = "eth" | "eth-sepolia" | "eth-local" | "btc" | "btc-test" | "trx" | "trx-nile";
export type Kind = "eth" | "btc" | "trx";
/** Bitcoin test ağının adresi farklıdır; Ethereum ve Tron'da test ve ana ağ aynı adresi kullanır. */
export type AddressKey = "eth" | "btc" | "btcTest" | "trx";
export type Addresses = Record<AddressKey, string>;

export interface Net {
  id: NetId;
  kind: Kind;
  name: string;
  test: boolean;
  address: AddressKey;
  chainId?: number;
  explorer?: string;
}
export interface Asset {
  id: string;
  net: Net;
  name: string;
  symbol: string;
  decimals: number;
  /** Token sözleşmesi; yoksa ağın kendi parasıdır. */
  token?: string;
}

/** Ağ bilgileri istemcide sabittir: sunucu imzayı başka bir ağa ya da sahte bir tokene kaydıramaz. */
const NETS: Record<NetId, Net> = {
  btc: { id: "btc", kind: "btc", name: "Bitcoin", test: false, address: "btc", explorer: "https://mempool.space/tx/" },
  eth: { id: "eth", kind: "eth", name: "Ethereum", test: false, address: "eth", chainId: 1, explorer: "https://etherscan.io/tx/" },
  trx: { id: "trx", kind: "trx", name: "Tron", test: false, address: "trx", explorer: "https://tronscan.org/#/transaction/" },
  "btc-test": { id: "btc-test", kind: "btc", name: "Bitcoin testnet3", test: true, address: "btcTest", explorer: "https://blockstream.info/testnet/tx/" },
  "eth-sepolia": { id: "eth-sepolia", kind: "eth", name: "Ethereum Sepolia", test: true, address: "eth", chainId: 11155111, explorer: "https://sepolia.etherscan.io/tx/" },
  "trx-nile": { id: "trx-nile", kind: "trx", name: "Tron Nile", test: true, address: "trx", explorer: "https://nile.tronscan.org/#/transaction/" },
  "eth-local": { id: "eth-local", kind: "eth", name: "Yerel Ethereum", test: true, address: "eth", chainId: 1337 },
};
const asset = (net: NetId, symbol: string, name: string, decimals: number, token?: string): Asset =>
  ({ id: `${net}/${symbol}`, net: NETS[net], symbol, name, decimals, token });

export const ASSETS: Asset[] = [
  asset("btc", "BTC", "Bitcoin", 8),
  asset("eth", "ETH", "Ether", 18),
  asset("trx", "TRX", "Tron", 6),
  asset("trx", "USDT", "Tether dolar", 6, "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"),
  asset("eth", "USDT", "Tether dolar", 6, "0xdAC17F958D2ee523a2206206994597C13D831ec7"),
  asset("eth", "USDC", "USD Coin", 6, "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"),
  asset("btc-test", "BTC", "Bitcoin", 8),
  asset("eth-sepolia", "ETH", "Ether", 18),
  asset("trx-nile", "TRX", "Tron", 6),
  asset("trx-nile", "USDT", "Tether dolar", 6, "TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf"),
  asset("eth-sepolia", "USDC", "USD Coin", 6, "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238"),
  asset("eth-local", "ETH", "Ether", 18),
  // `ganache --wallet.deterministic` ilk hesabının ilk kurduğu sözleşme
  asset("eth-local", "USDT", "Tether dolar", 6, "0xe78A0F7E598Cc8b0Bb87894B0F60dD2a88d6a8Ab"),
];
export const nativeOf = (a: Asset): Asset => ASSETS.find((x) => x.net.id === a.net.id && !x.token)!;

/** Düğümün isteği açıkça reddettiği hata; bağlantı kopmasından ayrı tutulur. */
export class RpcError extends Error {}

export type Call = <T>(method: string, ...params: unknown[]) => Promise<T>;

/** İstek kimliksizdir: sunucuya hangi hesabın hangi adrese baktığı söylenmez. */
export const caller = (net: Net, origin = ""): Call => async <T>(method: string, ...params: unknown[]) => {
  const res = await fetch(`${origin}/api/net/${net.id}`, {
    method: "POST", body: JSON.stringify({ method, params }), cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
  });
  const body = (await res.json().catch(() => null)) as { result?: T; rpcError?: string; error?: string } | null;
  if (body?.rpcError) throw new RpcError(body.rpcError);
  if (!res.ok || !body || body.result === undefined) throw new Error(body?.error ?? "Ağa ulaşılamadı.");
  return body.result;
};

export interface Signed {
  hash: string;
  raw: string;
}
export interface Prepared {
  /** Ağın kendi parasıyla, en kötü durumda ödenecek ücret. */
  maxFee: bigint;
  sign(key: Uint8Array): Signed | Promise<Signed>;
}
export interface ChainAdapter {
  isAddress(net: Net, address: string): boolean;
  balance(call: Call, asset: Asset, address: string): Promise<bigint>;
  /** `ownTxs`: bu cüzdandan çıkmış işlemler. */
  prepare(call: Call, asset: Asset, from: string, to: string, value: bigint, ownTxs: string[]): Promise<Prepared>;
  broadcast(call: Call, raw: string): Promise<void>;
  /** `to` adresine giden ödemenin göndereni ve tutarı; işlem henüz kesinleşmediyse null. */
  payment(call: Call, asset: Asset, hash: string, to: string): Promise<{ from: string; value: bigint } | "failed" | null>;
  /** Bekliyorsa null. */
  status(call: Call, hash: string, sentAt: number): Promise<"ok" | "failed" | null>;
}

export function parseAmount(raw: string, decimals: number): bigint {
  const m = raw.trim().replace(",", ".").match(/^(\d{1,30})(?:\.(\d+))?$/);
  if (!m) throw new Error("Tutarı sayı olarak yaz, örneğin 0,01.");
  const frac = m[2] ?? "";
  if (frac.length > decimals) throw new Error(`Virgülden sonra en fazla ${decimals} basamak yazabilirsin.`);
  const value = BigInt(m[1]! + frac.padEnd(decimals, "0"));
  if (value <= 0n) throw new Error("Tutar sıfırdan büyük olmalı.");
  return value;
}

/** Tutarın tamamı, yuvarlamadan. Onay ekranında bu kullanılır. */
export function exact(v: bigint, decimals: number): string {
  const s = v.toString().padStart(decimals + 1, "0");
  const frac = s.slice(-decimals).replace(/0+$/, "");
  return s.slice(0, -decimals) + (frac && `,${frac}`);
}

/** Listeler için kısa gösterim. */
export function show(v: bigint, decimals: number): string {
  const keep = decimals === 8 ? 8 : 6;
  const [int = "0", frac = ""] = exact(v, decimals).split(",");
  const cut = frac.slice(0, keep).replace(/0+$/, "");
  if (int === "0" && !cut && v > 0n) return "<0,000001";
  return cut ? `${int},${cut}` : int;
}

export function requireFunds(a: Asset, value: bigint, balance: bigint, fee: bigint, native: bigint) {
  const n = nativeOf(a);
  if (balance < value) throw new Error(`Bakiyen yetersiz: ${show(balance, a.decimals)} ${a.symbol}.`);
  if (native < fee + (a.token ? 0n : value))
    throw new Error(`Ağ ücretine bakiyen yetmiyor. Ücret en fazla ${show(fee, n.decimals)} ${n.symbol}${a.token ? `; ${a.symbol} gönderirken de ${n.symbol} ile ödenir` : ""}.`);
}
