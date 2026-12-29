// İçeriksiz bildirim: tarayıcının bildirim servisine yalnızca "bu cihazı uyandır" denir. Kimden ne geldiği yazılmaz.
import { b64, unb64, utf8 } from "./crypto";

const EC = { name: "ECDSA", namedCurve: "P-256" } as const;
const SERVICES = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;
/** Yalnızca tarayıcıların kendi servisleri kabul edilir; yoksa sunucuya istenen adrese istek attırılabilirdi. */
export const isPushService = (address: string) => {
  try {
    const u = new URL(address);
    return u.protocol === "https:" && !u.port && !u.username && SERVICES.test(u.hostname);
  } catch {
    return false;
  }
};

export const newPushKey = async (): Promise<JsonWebKey> =>
  crypto.subtle.exportKey("jwk", (await crypto.subtle.generateKey(EC, true, ["sign", "verify"])).privateKey);

export interface Pusher {
  /** Tarayıcıların aboneliği bu sunucuya bağladığı açık anahtar. */
  key: string;
  /** Adres artık geçersizse false döner. */
  ring(address: string): Promise<boolean>;
}

/** `contact`: bildirim servisinin sunucuyu işletene ulaşabileceği `mailto:` ya da `https:` adresi. */
export async function makePusher(jwk: JsonWebKey, contact: string): Promise<Pusher> {
  const secret = await crypto.subtle.importKey("jwk", jwk, EC, false, ["sign"]);
  const key = b64(new Uint8Array([4, ...unb64(jwk.x!), ...unb64(jwk.y!)]));
  const part = (o: unknown) => b64(utf8(JSON.stringify(o)));
  return {
    key,
    async ring(address) {
      const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
      const claims = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(address).origin, exp, sub: contact })}`;
      const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, secret, utf8(claims) as BufferSource);
      const res = await fetch(address, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
        headers: { authorization: `vapid t=${claims}.${b64(new Uint8Array(sig))}, k=${key}`, ttl: "86400", urgency: "high", topic: "perde" },
      });
      await res.body?.cancel();
      return res.status !== 404 && res.status !== 410;
    },
  };
}
