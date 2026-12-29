// Bildirim: içeriksiz, yalnızca arkadaştan gelen kişisel şeyler için ve yalnızca uygulamaya bakmayan kişiye.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { contactUrl } from "../src/config";
import { fromUtf8, unb64, utf8 } from "../src/crypto";
import { askToJoin, createGroup, decodeGroupLink, groupLink, inviteToGroup } from "../src/groups";
import { isPushService } from "../src/push";
import * as P from "../src/posts";
import * as S from "../src/state";
import { breakUp, settle, world } from "./world";

const DELAY = 60;
const rings: { path: string; headers: Headers; body: string }[] = [];
let answer = 201;
const service = Bun.serve({
  port: 0,
  async fetch(req) {
    rings.push({ path: new URL(req.url).pathname, headers: req.headers, body: await req.text() });
    return new Response(null, { status: answer });
  },
});
const base = `http://localhost:${service.port}`;
const w = await world({ contact: "deneme@example.com", ringDelay: DELAY, isPushService: (a) => a.startsWith(base) });
const { srv, user, befriend, dump } = w;
afterAll(() => {
  srv.stop();
  service.stop(true);
});
beforeEach(() => {
  rings.length = 0;
  answer = 201;
});
const wait = () => Bun.sleep(DELAY * 3);
const pair = async (path = `/${crypto.randomUUID()}`) => {
  const [a, b] = [await user("A"), await user("B")];
  await befriend(a, b);
  await b.setAlerts(base + path, true);
  await b.flush();
  await a.sync();
  return { a, b, path };
};
const dm = async (from: Awaited<ReturnType<typeof user>>, to: Awaited<ReturnType<typeof user>>, text = "selam") => {
  await from.mutate((s) => S.sendDm(s, to.keys.id, text));
  await from.flush();
};

test("kapalıyken gelen mesaj içeriksiz ve bir kez haber verir", async () => {
  const { a, b, path } = await pair();
  for (const text of ["gizli buluşma", "ikinci", "üçüncü"]) await dm(a, b, text);
  await wait();
  expect(rings.map((r) => [r.path, r.body])).toEqual([[path, ""]]);
  const { headers } = rings[0]!;
  expect(headers.get("ttl")).toBe("86400");
  expect(headers.get("content-length")).toBe("0");
  // İmza, tarayıcının aboneliği bağladığı anahtarla doğrulanır.
  const { push } = (await (await fetch(`${srv.url}/api/config`)).json()) as { push: string };
  const [, t, k] = headers.get("authorization")!.match(/^vapid t=([\w.-]+), k=([\w-]+)$/)!;
  expect(k).toBe(push);
  const [head, claims, sig] = t!.split(".") as [string, string, string];
  const key = await crypto.subtle.importKey("raw", unb64(push) as BufferSource, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, unb64(sig) as BufferSource, utf8(`${head}.${claims}`) as BufferSource)).toBe(true);
  const { aud, sub, exp } = JSON.parse(fromUtf8(unb64(claims)));
  expect([aud, sub]).toEqual([base, "mailto:deneme@example.com"]);
  expect(exp - Date.now() / 1000).toBeLessThan(86_400);
  // Uygulamaya bakınca yeniden haber verilebilir.
  await b.sync();
  await dm(a, b);
  await wait();
  expect(rings).toHaveLength(2);
});

test("uygulamaya bakan kişiye bildirim gitmez; arka planda duran cihaz engellemez", async () => {
  const { a, b } = await pair();
  await dm(a, b);
  await b.sync();
  await wait();
  expect(rings).toHaveLength(0);
  await dm(a, b);
  await b.sync(false);
  await wait();
  expect(rings).toHaveLength(1);
});

test("yalnızca kişisel şeyler: paylaşım ve beğeni çalmaz; yorum, davet ve katılım isteği çalar", async () => {
  const { a, b } = await pair();
  const own = await b.mutate((s, k) => P.addPost(s, k, { text: "B'nin paylaşımı", days: 7 }));
  await settle(b, a);
  await a.mutate((s, k) => P.addPost(s, k, { text: "herkese", days: 7 }));
  const [post, page] = [S.get(a.state.posts, own)!, a.state.contacts[b.keys.id]!.page!];
  await a.like(own, post, page);
  await a.flush();
  await wait();
  expect(rings).toHaveLength(0);
  await a.say(own, post, page, "çok güzel");
  await a.flush();
  await wait();
  expect(rings).toHaveLength(1);
  await b.sync();
  const group = (c: typeof a) => c.mutate((s, k) => createGroup(s, k, { name: "Grup", about: "", rule: { kind: "invite" } }));
  const theirs = await group(a);
  await a.mutate((s, k) => inviteToGroup(s, theirs, b.keys.id));
  await a.flush();
  await wait();
  expect(rings).toHaveLength(2);
  await b.sync();
  const mine = await group(b);
  const link = groupLink(b.state, b.keys, mine);
  await a.mutate((s, k) => askToJoin(s, k, decodeGroupLink(link)));
  await a.flush();
  await wait();
  expect(rings).toHaveLength(3);
});

test("çıkarılan arkadaş çaldıramaz; kapatınca adres silinir ve arkadaşlardaki zil kalkar", async () => {
  const { a, b, path } = await pair();
  const c = await user("C");
  await befriend(c, b);
  await c.sync();
  const stolen = S.get(a.state.contacts, b.keys.id)!;
  expect(stolen.bell).toBeDefined();
  expect(S.get(c.state.contacts, b.keys.id)!.bell).toBe(stolen.bell);
  await b.mutate((s) => breakUp(s, a.keys.id));
  await b.flush();
  const res = await fetch(`${srv.url}/api/send/${stolen.mb}`, { method: "POST", headers: { "x-token": stolen.bell! }, body: new Uint8Array(2048) });
  expect(res.status).toBe(403);
  // C yeni zili henüz almamışken de mesajı ulaşır, yalnızca sessizce.
  await dm(c, b, "eski zille");
  await wait();
  expect(rings).toHaveLength(0);
  await settle(b, c);
  expect(S.live(b.state.dms).map(([, d]) => d.text)).toEqual(["eski zille"]);
  await dm(c, b);
  await wait();
  expect(rings).toHaveLength(1);

  expect((await b.serverView()).devices).toBe(1);
  expect(dump()).not.toContain(path);
  await b.setAlerts(base + path, false);
  expect((await b.serverView()).devices).toBe(0);
  await settle(b, c);
  expect(S.get(c.state.contacts, b.keys.id)!.bell).toBeUndefined();
  await dm(c, b);
  await wait();
  expect(rings).toHaveLength(1);
});

test("geçersizleşen adres silinir; hiç cihaz kalmayınca zil kapanır, adres tazelenince sürer", async () => {
  const { a, b, path } = await pair();
  answer = 410;
  await dm(a, b);
  await wait();
  expect((await b.serverView()).devices).toBe(0);
  await b.renewAlerts(base + path);
  expect((await b.serverView()).devices).toBe(1);
  await b.sync();
  await dm(a, b, "yine");
  await wait();
  await b.renewAlerts();
  expect(b.state.bell.v).toBe("");
  await settle(b, a);
  expect(S.get(a.state.contacts, b.keys.id)!.bell).toBeUndefined();
});

test("hesap silinince cihaz adresi de silinir; en çok on cihaz tutulur", async () => {
  const { b } = await pair();
  for (let i = 0; i < 12; i++) await b.setAlerts(`${base}/cihaz-${i}`, true);
  expect((await b.serverView()).devices).toBe(10);
  await b.deleteAccount();
  expect(srv.db.query("SELECT COUNT(*) n FROM push WHERE mb = ?").get(b.keys.mailbox.publicKey.toBase64({ alphabet: "base64url", omitPadding: true }))).toEqual({ n: 0 });
});

test("bildirim yalnızca tarayıcıların servislerine gider; iletişim adresi yoksa kapalıdır", async () => {
  for (const ok of ["https://fcm.googleapis.com/fcm/send/x", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://web.push.apple.com/x", "https://wns2-par02p.notify.windows.com/w/?token=x"])
    expect(isPushService(ok)).toBe(true);
  for (const bad of ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com.example.com/x", "https://example.com/fcm.googleapis.com", "https://fcm.googleapis.com:8443/x", "https://x@fcm.googleapis.com/x", "https://127.0.0.1/x", "https://evilfcm.googleapis.com/x", "file:///etc/passwd", "x"])
    expect(isPushService(bad)).toBe(false);
  expect(["deneme@example.com", "https://example.com/iletisim", "Deneme", "javascript:alert(1)", "a b@example.com", ""].map(contactUrl))
    .toEqual(["mailto:deneme@example.com", "https://example.com/iletisim", "", "", "", ""]);
  const quiet = await world();
  try {
    expect(((await (await fetch(`${quiet.srv.url}/api/config`)).json()) as { push: string }).push).toBe("");
    const u = await quiet.user("U");
    expect(u.setAlerts("https://fcm.googleapis.com/fcm/send/x", true)).rejects.toThrow("bildirim göndermiyor");
  } finally {
    quiet.srv.stop();
  }
  const u = await user("U");
  expect(u.setAlerts("https://example.com/x", true)).rejects.toThrow("desteklenmiyor");
});
