// Önizlemenin uydurma blok zinciri düğümleri: bakiyeler bellekte durur, işlemler birkaç saniyede kesinleşir.
import { hex } from "@scure/base";
import { Address, OutScript, RawTx, TEST_NETWORK } from "@scure/btc-signer";
import { keccak256, parseTransaction, recoverTransactionAddress } from "viem";
import { sha256 } from "../src/crypto";

export const DEMO_NETS = ["btc-test", "eth-sepolia", "trx-nile"];
const CONFIRM_MS = 6000;
const mined = new Map<string, number>();
export const isMined = (hash: string) => (mined.get(hash) ?? Infinity) < Date.now();
const mine = (hash: string) => (mined.set(hash, Date.now() + CONFIRM_MS), hash);
const quantity = (n: bigint | number) => `0x${n.toString(16)}`;
const word = (n: bigint) => n.toString(16).padStart(64, "0");
/** transfer(adres, tutar) çağrısındaki tutar */
const tokenValue = (data: string) => BigInt(`0x${data.match(/a9059cbb[0-9a-f]{64}([0-9a-f]{64})/)?.[1] ?? 0}`);

const eth = { coin: 1_250_000_000_000_000_000n, usdc: 180_000_000n, nonce: 0 };
const trx = { coin: 640_000_000n, usdt: 245_500_000n };
/** Demo cüzdanının BTC betiği; para üstünü tanımak için. */
let script = "";
let utxos = [{ txid: "5e".repeat(32), vout: 0, value: 1_840_000, status: { confirmed: true } }];

/** Tron kaydının ilk alanı olan raw_data'yı ayırır. */
function tronRaw(tx: Uint8Array): Uint8Array {
  let size = 0;
  let i = 1;
  for (let shift = 0; ; shift += 7) {
    const b = tx[i++]!;
    size |= (b & 127) << shift;
    if (b < 128) break;
  }
  return tx.subarray(i, i + size);
}
function tronAmount(raw: string): bigint {
  const tail = raw.match(/1541[0-9a-f]{40}121541[0-9a-f]{40}18((?:[89a-f][0-9a-f])*[0-7][0-9a-f])/)?.[1] ?? "00";
  return [...hex.decode(tail)].reduce((n, b, i) => n | (BigInt(b & 127) << BigInt(7 * i)), 0n);
}

export async function demoNode(net: string, method: string, params: any[]): Promise<unknown> {
  const p = params[0];
  if (net === "eth-sepolia")
    switch (method) {
      case "eth_chainId": return quantity(11155111);
      case "eth_getBalance": return quantity(eth.coin);
      case "eth_call": return `0x${word(eth.usdc)}`;
      case "eth_getTransactionCount": return quantity(eth.nonce);
      case "eth_getBlockByNumber": return { baseFeePerGas: quantity(2_000_000_000) };
      case "eth_maxPriorityFeePerGas": return quantity(1_000_000_000);
      case "eth_estimateGas": return quantity(p.data ? 52_000 : 21_000);
      case "eth_getTransactionReceipt": return isMined(p) ? { status: "0x1", logs: [] } : null;
      case "eth_sendRawTransaction": {
        await recoverTransactionAddress({ serializedTransaction: p });
        const tx = parseTransaction(p);
        eth.coin -= (tx.value ?? 0n) + 21_000n * 3_000_000_000n;
        eth.usdc -= tokenValue(tx.data ?? "");
        eth.nonce++;
        return mine(keccak256(p));
      }
    }
  if (net === "btc-test")
    switch (method) {
      case "address": return { chain_stats: { funded_txo_sum: utxos.reduce((n, u) => n + u.value, 0), spent_txo_sum: 0 }, mempool_stats: { funded_txo_sum: 0, spent_txo_sum: 0 } };
      case "utxo":
        script = hex.encode(OutScript.encode(Address(TEST_NETWORK).decode(p)));
        return utxos;
      case "fees": return { "6": 3 };
      case "tx": return { confirmed: isMined(p) };
      case "broadcast": {
        const tx = RawTx.decode(hex.decode(p));
        const id = hex.encode(sha256(sha256(RawTx.encode({ ...tx, segwitFlag: false, witnesses: undefined }))).reverse());
        const spent = new Set(tx.inputs.map((i) => hex.encode(i.txid)));
        utxos = [
          ...utxos.filter((u) => !spent.has(u.txid)),
          ...tx.outputs.flatMap((o, vout) => (hex.encode(o.script) === script ? [{ txid: id, vout, value: Number(o.amount), status: { confirmed: true } }] : [])),
        ];
        return mine(id);
      }
    }
  if (net === "trx-nile")
    switch (method) {
      case "wallet/getaccount": return { address: p.address, balance: Number(trx.coin) };
      case "wallet/triggerconstantcontract": return { result: { result: true }, energy_used: 29_000, constant_result: [word(trx.usdt)] };
      case "wallet/getchainparameters": return { chainParameter: [{ key: "getTransactionFee", value: 1000 }, { key: "getEnergyFee", value: 210 }] };
      case "wallet/getnowblock": return { blockID: "00".repeat(32), block_header: { raw_data: { number: 51_000_000, timestamp: Date.now() } } };
      case "wallet/gettransactioninfobyid": return isMined(p.value) ? { id: p.value, receipt: { result: "SUCCESS" } } : {};
      case "wallet/broadcasthex": {
        const raw = tronRaw(hex.decode(p.transaction));
        const token = tokenValue(hex.encode(raw));
        trx.usdt -= token;
        trx.coin -= token ? 6_400_000n : tronAmount(hex.encode(raw)) + 300_000n;
        mine(hex.encode(sha256(raw)));
        return { result: true };
      }
    }
  return undefined;
}
