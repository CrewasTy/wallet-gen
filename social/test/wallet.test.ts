import { expect, test } from "bun:test";
import { hex } from "@scure/base";
import { RawTx } from "@scure/btc-signer";
import { ASSETS, exact, parseAmount, show } from "../src/chains/common";
import { decodeTron, encodeTron, signTron } from "../src/chains/tron";
import { netsFromEnv } from "../src/nodes";
import { startServer } from "../src/server";
import * as W from "../src/wallet";

const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k),
};
// Herkesçe bilinen test ifadeleri
const HARDHAT = "test test test test test test test test test test test junk";
const ABANDON = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const vault = new Uint8Array(32).fill(9);
const PASS = "uzun parola";
const coin = (id: string) => ASSETS.find((a) => a.id === id)!;

/** Sunucunun arkasına sahte düğüm koyar. */
async function withNode<T>(net: string, reply: (path: string, body: any) => unknown, fn: (net: W.WalletNet, url: string) => Promise<T>) {
  const node = Bun.serve({ port: 0, async fetch(r) {
    const text = await r.text();
    const out = reply(new URL(r.url).pathname, text && text[0] === "{" ? JSON.parse(text) : text);
    return out instanceof Response ? out : Response.json(out);
  } });
  const s = await startServer({ web: false, nets: { [net]: `http://127.0.0.1:${node.port}` } });
  try {
    return await fn(new W.WalletNet(s.url), s.url);
  } finally {
    s.stop();
    node.stop(true);
  }
}

test("adresler diğer cüzdanlarla aynı", () => {
  expect(W.addressesOf(HARDHAT).eth).toBe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
  const a = W.addressesOf(ABANDON);
  expect(a.btc).toBe("bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu"); // BIP-84 belgesindeki örnek
  expect(a.trx).toBe("TUEZSdKsoDHQMeZwihtdoBiN46zxhGWYdH"); // TronWeb çıktısı
  expect(a.btcTest).toStartWith("tb1q");
  for (const x of ASSETS) if (x.token && x.net.kind === "trx") expect(decodeTron(x.token)).toHaveLength(21);
});

test("Tron işlemi TronWeb ile bayt bayt aynı", () => {
  const base = {
    from: W.addressesOf(ABANDON).trx, to: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t", timestamp: 1700000000000, expiration: 1700000300000,
    block: { number: 0x345678, id: "0000000000345678" + "8899aabbccddeeff" + "00".repeat(16) },
  };
  const id = (raw: Uint8Array) => signTron(raw, new Uint8Array(32).fill(1)).hash;
  const trx = encodeTron({ ...base, value: 1234567n, feeLimit: 0n });
  expect(hex.encode(trx)).toBe("0a02567822088899aabbccddeeff40e0f7a7ffbc315a67080112630a2d747970652e676f6f676c65617069732e636f6d2f70726f746f636f6c2e5472616e73666572436f6e747261637412320a1541c8599111f29c1e1e061265b4af93ea1f274ad78a121541a614f803b6fd780986a42c78ec9c7f77e6ded13c1887ad4b7080d095ffbc31");
  expect(id(trx)).toBe("3a8bd78c4e5a06cbc9a8b55e78815ce60c135284dc9a8729ae971169415c3955");
  const usdt = encodeTron({ ...base, value: 2500000n, token: "TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf", feeLimit: 30000000n });
  expect(id(usdt)).toBe("8216658b821a1ada93d279268139bec54cf38cc3829bc0dce29f336ab35b31c1");
});

test("tutarlar yuvarlanmadan okunur ve yazılır", () => {
  expect(parseAmount("0,25", 6)).toBe(250000n);
  expect(parseAmount("1.5", 18)).toBe(1500000000000000000n);
  for (const bad of ["", "0", "-1", "1e3", "1,2,3", "0,0000001"]) expect(() => parseAmount(bad, 6)).toThrow();
  expect(exact(1n, 18)).toBe("0,000000000000000001");
  expect(exact(120000000n, 8)).toBe("1,2");
  expect(show(1n, 18)).toBe("<0,000001");
  expect(show(0n, 6)).toBe("0");
});

test("anahtar parolayla kilitli, parola değişince kilit de değişir", async () => {
  const view = await W.storeWallet(HARDHAT, PASS, vault);
  const dump = [...mem.values()].join();
  expect(dump).not.toContain("junk");
  expect(dump).not.toContain(view.addresses.eth);
  expect(W.loadView(vault)).toEqual(view);
  await expect(W.openWallet("yanlış")).rejects.toThrow("yanlış");
  (await W.relockWallet(PASS, "yeni parola 1"))();
  expect(await W.openWallet("yeni parola 1")).toBe(HARDHAT);
  await expect(W.storeWallet("test test", PASS, vault)).rejects.toThrow("geçerli");
});

test("ağ ayarı: gerçek ağlar yalnızca açıkça verilirse açılır", () => {
  expect(Object.keys(netsFromEnv({})).sort()).toEqual(["btc-test", "eth-sepolia", "trx-nile"]);
  expect(Object.keys(netsFromEnv({ BTC_TESTNET_URL: "", BTC_MAINNET_URL: "https://x/" })).sort()).toEqual(["btc", "eth-sepolia", "trx-nile"]);
});

test("Ethereum: ücret, bakiye ve yanlış ağ kontrolleri; yalnızca izinli çağrılar", async () => {
  const view = await W.storeWallet(HARDHAT, PASS, vault);
  const calls: string[] = [];
  const reply: Record<string, unknown> = {
    eth_chainId: "0x539", eth_getBalance: "0xde0b6b3a7640000", eth_getTransactionCount: "0x0", eth_maxPriorityFeePerGas: "0x3b9aca00",
    eth_getBlockByNumber: { baseFeePerGas: "0x3b9aca00" }, eth_estimateGas: "0x5208",
  };
  await withNode("eth-local", (_p, q) => (calls.push(q.method), q.method in reply ? { result: reply[q.method] } : { error: { message: "nonce too low" } }), async (net, url) => {
    const a = coin("eth-local/ETH");
    const to = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
    await expect(net.prepare(a, view, to.replace("7099", "7098"), "1")).rejects.toThrow("geçerli");
    await expect(net.prepare(a, view, view.addresses.eth, "1")).rejects.toThrow("kendi");
    await expect(net.prepare(coin("eth-local/USDT"), view, coin("eth-local/USDT").token!, "1")).rejects.toThrow("sözleşme");
    await expect(net.prepare(a, view, to, "1")).rejects.toThrow("ücret");
    await expect(net.prepare(a, view, to, "2")).rejects.toThrow("yetersiz");
    const d = await net.prepare(a, view, to, "0,25");
    const log: string[] = [];
    await expect(net.send(d, PASS, (t) => log.push(t.status))).rejects.toThrow("nonce too low");
    expect(log).toEqual(["pending", "failed"]);
    reply.eth_chainId = "0x1";
    await expect(net.prepare(a, view, to, "0,25")).rejects.toThrow("yanlış ağa");
    const post = (path: string, body: unknown) => fetch(url + path, { method: "POST", body: JSON.stringify(body) }).then((r) => r.status);
    expect(await post("/api/net/eth-local", { method: "eth_accounts", params: [] })).toBe(400);
    expect(await post("/api/net/eth", { method: "eth_chainId", params: [] })).toBe(404);
    expect(calls).not.toContain("eth_accounts");
  });
});

test("Bitcoin: onaysız yabancı para harcanmaz, para üstü bize döner, yol kaçışı engellenir", async () => {
  const view = await W.storeWallet(ABANDON, PASS, vault);
  const me = view.addresses.btcTest;
  const to = W.addressesOf(HARDHAT).btcTest;
  let sent = "";
  const utxo = (n: number, value: number, confirmed: boolean) => ({ txid: String(n).repeat(64), vout: 0, value, status: { confirmed } });
  let utxos = [utxo(1, 60_000, true), utxo(2, 90_000, false)];
  await withNode("btc-test", (p, body) => {
    if (p.endsWith("/utxo")) return utxos;
    if (p === "/fee-estimates") return { "6": 4.2 };
    if (p === "/tx") return (sent = body), new Response("tamam");
    if (p.startsWith("/address/")) return { chain_stats: { funded_txo_sum: 60_000, spent_txo_sum: 0 }, mempool_stats: { funded_txo_sum: 90_000, spent_txo_sum: 0 } };
    if (p.endsWith("/status")) return new Response("yok", { status: 404 });
  }, async (net, url) => {
    const a = coin("btc-test/BTC");
    expect(await net.balance(a, view)).toBe(150_000n);
    await expect(net.prepare(a, view, "bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu", "0,0001")).rejects.toThrow("geçerli"); // gerçek ağ adresi
    await expect(net.prepare(a, view, to, "0,001")).rejects.toThrow("onaylanmadı");
    await expect(net.prepare(a, view, to, "0,0006")).rejects.toThrow("ücret");
    const d = await net.prepare(a, view, to, "0,0004");
    const tx = await net.send(d, PASS, () => {});
    const raw = RawTx.decode(hex.decode(sent));
    expect(raw.inputs).toHaveLength(1);
    const amounts = raw.outputs.map((o) => o.amount);
    expect(amounts).toContain(40_000n);
    const fee = 60_000n - amounts.reduce((x, y) => x + y, 0n);
    expect(fee).toBe(d.prepared.maxFee);
    expect(fee).toBeLessThan(1000n);
    expect(await net.status(tx)).toBeNull();
    utxos = [{ ...utxo(3, 90_000, false), txid: tx.hash }];
    await net.prepare(a, { ...view, txs: [tx] }, to, "0,0005"); // kendi para üstümüz harcanabilir
    const r = await fetch(`${url}/api/net/btc-test`, { method: "POST", body: JSON.stringify({ method: "address", params: ["../../x"] }) });
    expect(r.status).toBe(400);
  });
  expect(me).not.toBe(to);
});

test("Tron: TRX ve USDT gönderimi, ücretler ve ödeme kanıtı", async () => {
  const view = await W.storeWallet(ABANDON, PASS, vault);
  const me = view.addresses.trx;
  const to = W.addressesOf(HARDHAT).trx;
  let trx = 50_000_000;
  let payer = me;
  let mined = false;
  const usdt = coin("trx-nile/USDT");
  await withNode("trx-nile", (p, b) => {
    if (p.endsWith("getaccount")) return b.address === me ? { address: me, balance: trx } : {};
    if (p.endsWith("getchainparameters")) return { chainParameter: [{ key: "getTransactionFee", value: 1000 }, { key: "getEnergyFee", value: 210 }] };
    if (p.endsWith("triggerconstantcontract")) return { result: { result: true }, energy_used: 65000, constant_result: [(9_000_000).toString(16).padStart(64, "0")] };
    if (p.endsWith("getnowblock")) return { blockID: "00".repeat(32), block_header: { raw_data: { number: 77, timestamp: Date.now() } } };
    if (p.endsWith("broadcasthex")) return { result: true };
    if (p.endsWith("gettransactioninfobyid")) return mined ? { id: b.value, receipt: { result: "SUCCESS" } } : {};
    if (p.endsWith("gettransactionbyid"))
      return { raw_data: { contract: [{ type: "TriggerSmartContract", parameter: { value: { owner_address: payer, contract_address: usdt.token, data: `a9059cbb${hex.encode(decodeTron(to).subarray(1)).padStart(64, "0")}${(5_000_000).toString(16).padStart(64, "0")}` } } }] } };
  }, async (net) => {
    expect((await net.prepare(coin("trx-nile/TRX"), view, to, "10")).prepared.maxFee).toBe(1_400_000n); // yeni hesap ücreti dahil
    const d = await net.prepare(usdt, view, to, "5");
    expect(d.prepared.maxFee).toBe(16_780_000n);
    trx = 1_000_000;
    await expect(net.prepare(usdt, view, to, "5")).rejects.toThrow("TRX ile ödenir");
    let sig = "";
    const text = (h: string) => `grup\nkişi\n${h}`;
    const tx = await net.send(d, PASS, () => {}, { text, signed: async (_h, x) => void (sig = x), rejected: async () => {} });
    const price = { asset: usdt.id, amount: "5000000", address: to };
    expect(await net.verify(price, tx.hash, text(tx.hash), sig)).toBeNull();
    mined = true;
    expect(await net.verify(price, tx.hash, text(tx.hash), sig)).toBe(true);
    expect(await net.verify({ ...price, amount: "5000001" }, tx.hash, text(tx.hash), sig)).toBe(false);
    expect(await net.verify(price, tx.hash, "başka kişi", sig)).toBe(false); // başkasının işlemini sahiplenme
    payer = to;
    expect(await net.verify(price, tx.hash, text(tx.hash), sig)).toBe(false);
  });
});
