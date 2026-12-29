// Testlerin ortak sahnesi: bellek içi sunucu ve hızlı hesap açma.
import { Client } from "../src/client";
import { type Message, createPhrase, decodeInvite, encodeInvite, lockWithPassword, newId, seal } from "../src/crypto";
import { type ServerOptions, startServer } from "../src/server";
import * as S from "../src/state";

export const PASS = "uzun parola";

export async function world(o: ServerOptions = {}) {
  const sms = new Map<string, string>();
  const srv = await startServer({ web: false, rateLimit: 1e9, sendSms: (to, text) => void sms.set(to, text.match(/\d{6}/)![0]), ...o });
  let serial = 0;
  const nextPhone = () => `+90532${String(++serial).padStart(7, "0")}`;
  const confirm = async (phone: string) => {
    await Client.requestCode(phone, srv.url);
    return Client.confirmCode(phone, sms.get(phone)!, srv.url);
  };
  // scrypt yavaş olduğu için ortak bir yedek kullanılır; gerçek yedek telefon testinde denenir.
  let shared: Promise<string> | undefined;
  const backupOf = (phrase: string) => (shared ??= lockWithPassword(phrase, PASS));
  const user = async (name: string, privacy: Partial<S.Privacy> = {}, phone = nextPhone()) => {
    const phrase = createPhrase();
    const c = await Client.create(phrase, name, await confirm(phone), await backupOf(phrase), privacy, srv.url);
    c.jitter = 0;
    return c;
  };
  const invite = (c: Client) => encodeInvite(S.myCard(c.state, c.keys));
  const befriend = async (a: Client, b: Client) => {
    await b.mutate((s, k) => S.addByInvite(s, k, decodeInvite(invite(a))));
    await b.flush();
    await a.sync();
    await a.mutate((s, k) => S.accept(s, k, b.keys.id));
    await a.flush();
    await b.sync();
  };
  /** Uygulamanın kurallarını atlayan gönderim: karşı tarafın uygulaması değiştirilmiş gibi. Aynı `m` verilirse zarf yeniden oynatılır. */
  const forge = async (from: Client, to: Client, t: string, b: unknown, m: Partial<Message> = {}) => {
    const card = S.myCard(to.state, to.keys);
    const body = seal(from.keys, card, to.keys.box.publicKey, { id: newId(), t, ts: Date.now(), b, ...m });
    const res = await fetch(`${srv.url}/api/send/${card.mb}`, { method: "POST", body: body as BodyInit, headers: { "x-token": card.token } });
    if (!res.ok) throw new Error(await res.text());
  };
  /** Sunucudaki her satırın metin dökümü. */
  const dump = () =>
    srv.db.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'").all()
      .flatMap(({ name }) => srv.db.query(`SELECT * FROM ${name}`).all() as Record<string, unknown>[])
      .map((r) => Object.values(r).map((v) => (v instanceof Uint8Array ? Buffer.from(v).toString("latin1") : String(v))).join("|"))
      .join("\n");
  return { srv, sms, nextPhone, confirm, backupOf, user, invite, befriend, forge, dump };
}

export const settle = async (...cs: Client[]) => {
  for (let i = 0; i < 3; i++) for (const c of cs) await c.sync();
};
export const texts = (c: Client) => S.live(c.state.posts).map(([, p]) => p.text).sort();
export const dms = (c: Client) => S.live(c.state.dms).map(([, d]) => d.text).sort();
