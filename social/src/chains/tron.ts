import { createBase58check, hex } from "@scure/base";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { concat, sha256, utf8 } from "../crypto";
import { type Asset, type Call, type ChainAdapter, RpcError, requireFunds } from "./common";

const b58 = createBase58check(sha256);
export const decodeTron = (address: string): Uint8Array => {
  const raw = b58.decode(address);
  if (raw.length !== 21 || raw[0] !== 0x41) throw new Error("geçersiz Tron adresi");
  return raw;
};
const fromHash = (h20: Uint8Array) => b58.encode(concat(new Uint8Array([0x41]), h20));
export const tronFromPublic = (uncompressed: Uint8Array) => fromHash(keccak_256(uncompressed.subarray(1)).subarray(12));
export const tronAddress = (key: Uint8Array) => tronFromPublic(secp256k1.getPublicKey(key, false));

/* İşlemi düğüme kurdurup körlemesine imzalamak yerine burada kurarız: kötü niyetli bir düğüm alıcıyı değiştiremez. */

function varint(n: bigint): Uint8Array {
  const out: number[] = [];
  do {
    out.push(Number(n & 127n) | (n > 127n ? 128 : 0));
    n >>= 7n;
  } while (n > 0n);
  return new Uint8Array(out);
}
const num = (field: number, v: bigint) => (v === 0n ? new Uint8Array() : concat(varint(BigInt(field << 3)), varint(v)));
const bytes = (field: number, v: Uint8Array) => concat(varint(BigInt((field << 3) | 2)), varint(BigInt(v.length)), v);

export interface TronTx {
  from: string;
  to: string;
  value: bigint;
  token?: string;
  block: { id: string; number: number };
  timestamp: number;
  expiration: number;
  feeLimit: bigint;
}
const word = (b: Uint8Array) => hex.encode(b).padStart(64, "0");
const transferArgs = (to: string, value: bigint) => word(decodeTron(to).subarray(1)) + value.toString(16).padStart(64, "0");

export function encodeTron(t: TronTx): Uint8Array {
  const [type, name, body] = t.token
    ? [31n, "TriggerSmartContract", concat(bytes(1, decodeTron(t.from)), bytes(2, decodeTron(t.token)), bytes(4, hex.decode(`a9059cbb${transferArgs(t.to, t.value)}`)))] as const
    : [1n, "TransferContract", concat(bytes(1, decodeTron(t.from)), bytes(2, decodeTron(t.to)), num(3, t.value))] as const;
  const any = concat(bytes(1, utf8(`type.googleapis.com/protocol.${name}`)), bytes(2, body));
  const height = hex.decode(t.block.number.toString(16).padStart(16, "0"));
  return concat(
    bytes(1, height.subarray(6, 8)), bytes(4, hex.decode(t.block.id).subarray(8, 16)), num(8, BigInt(t.expiration)),
    bytes(11, concat(num(1, type), bytes(2, any))), num(14, BigInt(t.timestamp)), num(18, t.feeLimit),
  );
}

export function signTron(raw: Uint8Array, key: Uint8Array) {
  const id = sha256(raw);
  const s = secp256k1.sign(id, key, { prehash: false, format: "recovered" }); // [kurtarma, r, s]
  const signature = concat(s.subarray(1), new Uint8Array([27 + s[0]!]));
  return { hash: hex.encode(id), raw: hex.encode(concat(bytes(1, raw), bytes(2, signature))) };
}

const account = (call: Call, address: string) => call<{ address?: string; balance?: number }>("wallet/getaccount", { address, visible: true });
const constant = (call: Call, a: Asset, from: string, selector: string, parameter: string) =>
  call<{ result?: { result?: boolean; message?: string }; energy_used?: number; constant_result?: string[] }>("wallet/triggerconstantcontract", {
    owner_address: from, contract_address: a.token, function_selector: selector, parameter, visible: true,
  });
const native = async (call: Call, address: string) => BigInt((await account(call, address)).balance ?? 0);
const balance = async (call: Call, a: Asset, address: string) => {
  if (!a.token) return native(call, address);
  const r = (await constant(call, a, address, "balanceOf(address)", word(decodeTron(address).subarray(1)))).constant_result?.[0];
  if (!r || !/^[0-9a-f]{64}$/i.test(r)) throw new Error("Token sözleşmesi yanıt vermedi.");
  return BigInt(`0x${r}`);
};

const LIFETIME = 5 * 60_000;
/** Sunucu ne derse desin sözleşme ücreti 100 TRX'i aşamaz. */
const FEE_CAP = 100_000_000n;

export const tron: ChainAdapter = {
  isAddress(_net, address) {
    try {
      return decodeTron(address).length === 21;
    } catch {
      return false;
    }
  },
  balance,
  async prepare(call, a, from, to, value) {
    const [funds, coins, target, params] = await Promise.all([
      balance(call, a, from), native(call, from), account(call, to),
      call<{ chainParameter: { key: string; value?: number }[] }>("wallet/getchainparameters", {}),
    ]);
    requireFunds(a, value, funds, 0n, coins);
    const price = (key: string, fallback: number) => BigInt(params.chainParameter.find((p) => p.key === key)?.value ?? fallback);
    // Günlük bedava bant genişliği düşülmez; gösterilen ücret en kötü durumdur.
    let maxFee = price("getTransactionFee", 1000) * (a.token ? 400n : 300n);
    let feeLimit = 0n;
    if (a.token) {
      const sim = await constant(call, a, from, "transfer(address,uint256)", transferArgs(to, value));
      if (!sim.result?.result || !sim.energy_used) throw new Error("Token sözleşmesi bu işlemi kabul etmiyor.");
      feeLimit = (BigInt(sim.energy_used) * price("getEnergyFee", 420) * 12n) / 10n;
      if (feeLimit > FEE_CAP) throw new Error("Ağ ücreti olağandışı yüksek. Daha sonra yeniden dene.");
      maxFee += feeLimit;
    } else if (!target.address) {
      // Hiç kullanılmamış adresi etkinleştirme ücreti
      maxFee += price("getCreateNewAccountFeeInSystemContract", 1_000_000) + price("getCreateAccountFee", 100_000);
    }
    requireFunds(a, value, funds, maxFee, coins);
    return {
      maxFee,
      async sign(key) {
        if (tronAddress(key) !== from) throw new Error("Cüzdan anahtarı adresle eşleşmiyor.");
        // Blok bilgisi onay ekranında beklerken eskimesin diye imza anında alınır.
        const b = await call<{ blockID: string; block_header: { raw_data: { number: number; timestamp: number } } }>("wallet/getnowblock", {});
        const { number, timestamp } = b.block_header.raw_data;
        return signTron(encodeTron({ from, to, value, token: a.token, block: { id: b.blockID, number }, timestamp, expiration: timestamp + LIFETIME, feeLimit }), key);
      },
    };
  },
  async broadcast(call, raw) {
    const r = await call<{ result?: boolean; code?: string }>("wallet/broadcasthex", { transaction: raw });
    if (!r.result && r.code !== "DUP_TRANSACTION_ERROR") throw new RpcError(r.code ?? "bilinmeyen hata");
  },
  async payment(call, a, hash, to) {
    const state = await tron.status(call, hash, Date.now());
    if (state !== "ok") return state;
    type Value = { owner_address: string; to_address?: string; amount?: number; contract_address?: string; data?: string };
    const tx = await call<{ raw_data?: { contract: { type: string; parameter: { value: Value } }[] } }>("wallet/gettransactionbyid", { value: hash, visible: true });
    const c = tx.raw_data?.contract[0];
    const v = c?.parameter.value;
    if (!c || !v) return null;
    if (!a.token) return c.type === "TransferContract" && v.to_address === to ? { from: v.owner_address, value: BigInt(v.amount ?? 0) } : "failed";
    const m = v.data?.match(/^a9059cbb([0-9a-f]{64})([0-9a-f]{64})$/i);
    if (c.type !== "TriggerSmartContract" || v.contract_address !== a.token || !m || fromHash(hex.decode(m[1]!.slice(24).toLowerCase())) !== to) return "failed";
    return { from: v.owner_address, value: BigInt(`0x${m[2]}`) };
  },
  async status(call, hash, sentAt) {
    const r = await call<{ id?: string; result?: string; receipt?: { result?: string } }>("wallet/gettransactioninfobyid", { value: hash });
    // Süresi dolan işlem artık bloğa giremez.
    if (!r.id) return Date.now() - sentAt > 3 * LIFETIME ? "failed" : null;
    return r.result === "FAILED" || (r.receipt?.result && r.receipt.result !== "SUCCESS") ? "failed" : "ok";
  },
};
