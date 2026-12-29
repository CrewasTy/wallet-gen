import { bytesToHex, getAddress, isAddress, keccak256 } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { type Asset, type Call, type ChainAdapter, requireFunds } from "./common";

type Hex = `0x${string}`;
const word = (v: string | bigint) => (typeof v === "string" ? v.slice(2).toLowerCase() : v.toString(16)).padStart(64, "0");
const hex = (n: bigint): Hex => `0x${n.toString(16)}`;
/** ERC-20 Transfer(address,address,uint256) olayı */
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
/** ERC-20 transfer(address,uint256) */
const transferData = (to: string, value: bigint): Hex => `0xa9059cbb${word(to)}${word(value)}`;

const native = async (call: Call, address: string) => BigInt(await call<string>("eth_getBalance", address, "latest"));
const balance = async (call: Call, a: Asset, address: string) => {
  if (!a.token) return native(call, address);
  const r = await call<string>("eth_call", { to: a.token, data: `0x70a08231${word(address)}` }, "latest");
  if (!/^0x[0-9a-f]{64}$/i.test(r)) throw new Error("Token sözleşmesi yanıt vermedi.");
  return BigInt(r);
};

export const eth: ChainAdapter = {
  isAddress: (_net, address) => isAddress(address),
  balance,
  async prepare(call, a, from, to, value) {
    const [id, funds, coins, nonce, block, tip] = await Promise.all([
      call<string>("eth_chainId"), balance(call, a, from), native(call, from),
      call<string>("eth_getTransactionCount", from, "pending"),
      call<{ baseFeePerGas?: string }>("eth_getBlockByNumber", "latest", false),
      call<string>("eth_maxPriorityFeePerGas").catch(() => "0x3b9aca00"),
    ]);
    if (Number(id) !== a.net.chainId) throw new Error("Sunucu yanlış ağa bağlı. İşlem durduruldu.");
    if (!block.baseFeePerGas) throw new Error("Bu ağ desteklenmiyor.");
    requireFunds(a, value, funds, 0n, coins);
    const tx = a.token
      ? { to: a.token as Hex, value: 0n, data: transferData(to, value) }
      : { to: to as Hex, value, data: undefined };
    const estimate = BigInt(await call<string>("eth_estimateGas", { from, to: tx.to, value: hex(tx.value), ...(tx.data && { data: tx.data }) }));
    const gas = estimate === 21000n ? estimate : (estimate * 12n) / 10n;
    const maxPriorityFeePerGas = BigInt(tip);
    const maxFeePerGas = BigInt(block.baseFeePerGas) * 2n + maxPriorityFeePerGas;
    const maxFee = gas * maxFeePerGas;
    requireFunds(a, value, funds, maxFee, coins);
    return {
      maxFee,
      async sign(key) {
        const account = privateKeyToAccount(bytesToHex(key));
        if (account.address !== from) throw new Error("Cüzdan anahtarı adresle eşleşmiyor.");
        const raw = await account.signTransaction({
          type: "eip1559", chainId: a.net.chainId!, nonce: Number(nonce), gas, maxFeePerGas, maxPriorityFeePerGas, ...tx,
        });
        return { hash: keccak256(raw), raw };
      },
    };
  },
  broadcast: async (call, raw) => void (await call("eth_sendRawTransaction", raw)),
  async payment(call, a, hash, to) {
    type Log = { address: string; topics: string[]; data: string };
    const r = await call<{ status: string; logs: Log[] } | null>("eth_getTransactionReceipt", hash);
    if (!r) return null;
    if (r.status !== "0x1") return "failed";
    if (a.token) {
      const log = r.logs.find((l) => l.address.toLowerCase() === a.token!.toLowerCase() && l.topics[0] === TRANSFER && l.topics[2]?.slice(-40) === to.slice(2).toLowerCase());
      return log ? { from: getAddress(`0x${log.topics[1]!.slice(-40)}`), value: BigInt(log.data) } : "failed";
    }
    const tx = await call<{ from: string; to: string | null; value: string } | null>("eth_getTransactionByHash", hash);
    return tx?.to?.toLowerCase() === to.toLowerCase() ? { from: getAddress(tx.from), value: BigInt(tx.value) } : "failed";
  },
  async status(call, hash) {
    const r = await call<{ status: string } | null>("eth_getTransactionReceipt", hash);
    return r && (r.status === "0x1" ? "ok" : "failed");
  },
};
