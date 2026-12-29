import { hex } from "@scure/base";
import { Address, NETWORK, OutScript, TEST_NETWORK, p2wpkh, selectUTXO } from "@scure/btc-signer";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { type Call, type ChainAdapter, type Net, requireFunds } from "./common";

interface Utxo {
  txid: string;
  vout: number;
  value: number;
  status: { confirmed: boolean };
}
interface Stats {
  funded_txo_sum: number;
  spent_txo_sum: number;
}
/** Bunun üstündeki ücret oranı (sat/vB) hatalı ya da kötü niyetli bir düğüme işaret eder. */
const MAX_RATE = 500;
const network = (net: Net) => (net.test ? TEST_NETWORK : NETWORK);
export const btcFromPublic = (compressed: Uint8Array, test: boolean) => p2wpkh(compressed, test ? TEST_NETWORK : NETWORK).address!;
export const btcAddress = (key: Uint8Array, test: boolean) => btcFromPublic(secp256k1.getPublicKey(key, true), test);

const balance = async (call: Call, address: string) => {
  const r = await call<{ chain_stats: Stats; mempool_stats: Stats }>("address", address);
  return [r.chain_stats, r.mempool_stats].reduce((n, s) => n + BigInt(s.funded_txo_sum) - BigInt(s.spent_txo_sum), 0n);
};

export const btc: ChainAdapter = {
  isAddress(net, address) {
    try {
      OutScript.encode(Address(network(net)).decode(address));
      return true;
    } catch {
      return false;
    }
  },
  balance: (call, _a, address) => balance(call, address),
  async prepare(call, a, from, to, value, ownTxs) {
    const net = network(a.net);
    const [utxos, fees] = await Promise.all([call<Utxo[]>("utxo", from), call<Record<string, number>>("fees")]);
    const rate = Math.max(1, Math.ceil(fees["6"] ?? fees["3"] ?? 0));
    if (!(rate <= MAX_RATE)) throw new Error("Ağ ücreti olağandışı yüksek. Daha sonra yeniden dene.");
    // Başkasından gelen onaysız para harcanmaz; kendi işlemimizin para üstü harcanabilir.
    const usable = utxos.filter((u) => u.status.confirmed || ownTxs.includes(u.txid));
    const sum = (l: Utxo[]) => l.reduce((n, u) => n + BigInt(u.value), 0n);
    if (sum(usable) < value && sum(utxos) >= value) throw new Error("Gelen paran henüz onaylanmadı. Onaylanınca yeniden dene.");
    requireFunds(a, value, sum(usable), 0n, sum(usable));
    if (value < 546n) throw new Error("Bitcoin ağında en az 0,00000546 BTC gönderilebilir.");
    const script = OutScript.encode(Address(net).decode(from));
    const picked = selectUTXO(
      usable.map((u) => ({ txid: hex.decode(u.txid), index: u.vout, witnessUtxo: { script, amount: BigInt(u.value) } })),
      [{ address: to, amount: value }], "default",
      { changeAddress: from, feePerByte: BigInt(rate), bip69: true, createTx: true, network: net },
    );
    if (!picked?.tx) throw new Error("Bakiyen tutara yetiyor ama ağ ücretine yetmiyor.");
    const tx = picked.tx;
    return {
      maxFee: tx.fee,
      sign(key) {
        if (btcAddress(key, a.net.test) !== from) throw new Error("Cüzdan anahtarı adresle eşleşmiyor.");
        const copy = tx.clone();
        copy.sign(key);
        copy.finalize();
        return { hash: copy.id, raw: copy.hex };
      },
    };
  },
  broadcast: async (call, raw) => void (await call("broadcast", raw)),
  async payment(call, _a, hash, to) {
    type Out = { scriptpubkey_address?: string; value: number };
    const tx = await call<{ status: { confirmed: boolean }; vin: { prevout: Out | null }[]; vout: Out[] } | null>("details", hash);
    if (!tx?.status.confirmed) return null;
    const value = tx.vout.filter((o) => o.scriptpubkey_address === to).reduce((n, o) => n + BigInt(o.value), 0n);
    return { from: tx.vin[0]?.prevout?.scriptpubkey_address ?? "", value };
  },
  async status(call, hash) {
    const r = await call<{ confirmed: boolean } | null>("tx", hash);
    return r?.confirmed ? "ok" : null;
  },
};
