// Cüzdan isteklerini blok zinciri düğümlerine aktarır. Yalnızca burada sayılan çağrılar geçer.
type Reply = { result: unknown } | { rpcError: string };

const ETH = new Set([
  "eth_chainId", "eth_getBalance", "eth_getTransactionCount", "eth_getBlockByNumber", "eth_maxPriorityFeePerGas",
  "eth_estimateGas", "eth_sendRawTransaction", "eth_getTransactionReceipt", "eth_getTransactionByHash", "eth_call",
]);
const TRON = new Set([
  "wallet/getaccount", "wallet/triggerconstantcontract", "wallet/getchainparameters", "wallet/getnowblock",
  "wallet/broadcasthex", "wallet/gettransactioninfobyid", "wallet/gettransactionbyid",
]);

const http = (url: string, init: RequestInit = {}) => fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
const post = (url: string, body: unknown, headers = {}) =>
  http(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const must = (r: Response) => {
  if (!r.ok) throw new Error(`düğüm ${r.status} döndü`);
  return r;
};

/** İzin verilmeyen istek için null döner. */
export function nodeRequest(net: string, url: string, method: string, params: unknown[]): (() => Promise<Reply>) | null {
  if (net.startsWith("eth")) {
    if (!ETH.has(method)) return null;
    return async () => {
      const r = (await (await post(url, { jsonrpc: "2.0", id: 1, method, params })).json()) as { result?: unknown; error?: { message?: string } };
      if (r.error) return { rpcError: String(r.error.message ?? "bilinmeyen hata").slice(0, 300) };
      return { result: r.result };
    };
  }
  if (net.startsWith("trx")) {
    if (!TRON.has(method)) return null;
    const key = process.env.TRON_API_KEY;
    return async () => ({ result: await must(await post(`${url}/${method}`, params[0] ?? {}, key ? { "tron-pro-api-key": key } : {})).json() });
  }
  // Bitcoin: Esplora arayüzü (blockstream.info, mempool.space ya da kendi sunucun)
  const arg = String(params[0] ?? "");
  const address = /^[a-zA-Z0-9]{20,90}$/.test(arg);
  const txid = /^[0-9a-f]{64}$/.test(arg);
  const get = (path: string) => async () => ({ result: await must(await http(url + path)).json() });
  if (method === "address" && address) return get(`/address/${arg}`);
  if (method === "utxo" && address) return get(`/address/${arg}/utxo`);
  if (method === "fees") return get("/fee-estimates");
  if ((method === "tx" || method === "details") && txid)
    return async () => {
      const r = await http(`${url}/tx/${arg}${method === "tx" ? "/status" : ""}`);
      return { result: r.status === 404 ? null : await must(r).json() };
    };
  if (method === "broadcast" && /^[0-9a-f]{100,200000}$/.test(arg))
    return async () => {
      const r = await http(`${url}/tx`, { method: "POST", body: arg });
      const text = (await r.text()).slice(0, 300);
      if (r.status === 400) return { rpcError: text };
      must(r);
      return { result: text };
    };
  return null;
}

/** Test ağları açık gelir; gerçek ağlar yalnızca adresi verilirse açılır. Boş değer ağı kapatır. */
export const netsFromEnv = (env: Record<string, string | undefined>): Record<string, string> =>
  Object.fromEntries(
    Object.entries({
      "btc-test": env.BTC_TESTNET_URL ?? "https://blockstream.info/testnet/api",
      "eth-sepolia": env.ETH_SEPOLIA_URL ?? "https://ethereum-sepolia-rpc.publicnode.com",
      "trx-nile": env.TRON_NILE_URL ?? "https://nile.trongrid.io",
      "eth-local": env.ETH_LOCAL_URL,
      btc: env.BTC_MAINNET_URL,
      eth: env.ETH_MAINNET_URL,
      trx: env.TRON_MAINNET_URL,
    })
      .filter((e): e is [string, string] => !!e[1])
      .map(([k, v]) => [k, v.replace(/\/+$/, "")]),
  );
