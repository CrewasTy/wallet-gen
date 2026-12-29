// Kurulumsuz önizleme: üç örnek arkadaş, bellek içi sunucu ve gerçek uygulama arayüzü.
import { render } from "preact";
import { Client } from "../src/client";
import { createPhrase, deviceBox, lockWithPassword } from "../src/crypto";
import * as G from "../src/groups";
import * as S from "../src/state";
import { addressesOf, storeWallet } from "../src/wallet";
import { start } from "../src/web/app";
import { saveDevice } from "../src/web/gate";
import { isMined } from "./nodes";
import { demoFetch } from "./server";

const PASSWORD = "perde-demo";
const PHONE = "+90 555 000 00 00";
globalThis.fetch = demoFetch as typeof fetch;

const mem = new Map<string, string>();
Object.defineProperty(window, "localStorage", {
  value: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  },
});

const realNow = Date.now.bind(Date);
/** Örnek içeriği geçmişte yazılmış gibi gösterir; olaylar eskiden yeniye işlenir. */
const at = (minutesAgo: number) => (Date.now = () => realNow() - minutesAgo * 60_000);

async function person(name: string, phone?: string) {
  const phrase = createPhrase(15);
  const [ticket, backup] = phone ? [await Client.confirmCode(phone, "123456"), await lockWithPassword(phrase, PASSWORD)] : [null, ""];
  const c = await Client.create(phrase, name, ticket, backup, { lastSeen: true, readReceipts: true });
  c.jitter = 0;
  return c;
}
async function link(a: Client, b: Client) {
  const card = S.myCard(b.state, b.keys);
  await a.mutate((s, k) => S.addByInvite(s, k, card));
  await a.flush();
  await b.sync();
  await b.mutate((s, k) => S.accept(s, k, a.keys.id));
  await b.flush();
  await a.sync();
}
const say = async (from: Client, to: Client, text: string, img?: S.ImageRef, once = false) => {
  await from.mutate((s) => S.sendDm(s, to.keys.id, text, img, once));
  await from.flush();
  await to.sync();
};

function picture(): Promise<Uint8Array> {
  const c = document.createElement("canvas");
  c.width = 1200;
  c.height = 720;
  const x = c.getContext("2d")!;
  const sky = x.createLinearGradient(0, 0, 0, 470);
  sky.addColorStop(0, "#3d3a6b");
  sky.addColorStop(0.55, "#c9627a");
  sky.addColorStop(1, "#f7bd7f");
  x.fillStyle = sky;
  x.fillRect(0, 0, 1200, 470);
  x.fillStyle = "#ffe7b8";
  x.beginPath();
  x.arc(790, 452, 74, 0, 7);
  x.fill();
  x.fillStyle = "#54406c";
  x.beginPath();
  x.moveTo(0, 470);
  for (const [px, py] of [[0, 400], [170, 335], [330, 410], [470, 372], [640, 470]] as const) x.lineTo(px, py);
  x.fill();
  const sea = x.createLinearGradient(0, 470, 0, 720);
  sea.addColorStop(0, "#a85f7d");
  sea.addColorStop(1, "#2a2b52");
  x.fillStyle = sea;
  x.fillRect(0, 470, 1200, 250);
  x.fillStyle = "rgb(255 226 176 / 0.6)";
  for (let i = 0; i < 13; i++) x.fillRect(790 - (120 - i * 7) / 2 + (i % 3) * 14 - 14, 482 + i * 17, 120 - i * 7, 5);
  x.fillStyle = "#241f3d";
  x.beginPath();
  x.moveTo(330, 560);
  x.lineTo(470, 560);
  x.lineTo(445, 592);
  x.lineTo(352, 592);
  x.fill();
  x.fillRect(397, 440, 5, 122);
  x.beginPath();
  x.moveTo(406, 446);
  x.lineTo(406, 548);
  x.lineTo(462, 548);
  x.fill();
  return new Promise((r) => c.toBlob(async (b) => r(new Uint8Array(await b!.arrayBuffer())), "image/jpeg", 0.88));
}

async function seed() {
  at(60 * 50);
  const [me, deniz, cem, ece] = await Promise.all([person("Sen", PHONE), person("Deniz"), person("Cem"), person("Ece")]);
  for (const f of [deniz, cem, ece]) await link(me, f);
  await me.mutate((s) => {
    S.setLook(s, { wall: "deniz.7", level: 2 });
    S.saveCircle(s, "yakinlar", "Yakınlar", [deniz.keys.id, ece.keys.id]);
    S.setVerified(s, deniz.keys.id, true);
  });

  at(60 * 27);
  await cem.mutate((s, k) => S.addPost(s, k, { text: "Taşınma bitti! Kutuların yarısı hâlâ kapalı ama kahve makinesi çalışıyor, gerisi önemsiz.", days: S.FOREVER }));
  await cem.flush();
  await me.sync();
  await me.mutate((s, k) => S.toggleReact(s, k, S.live(s.posts)[0]![0]));

  at(60 * 5);
  const mine = await me.mutate((s, k) => S.addPost(s, k, { text: "Cumartesi kahvaltısı bizde. Peynir getiren baş köşeye oturur.", circle: "yakinlar", days: 7, bg: "safran.12" }));
  await me.flush();
  at(60 * 4);
  for (const f of [deniz, ece]) {
    await f.sync();
    await f.mutate((s, k) => S.toggleReact(s, k, mine));
  }
  await ece.mutate((s) => S.addReply(s, mine, me.keys.id, "Ezine benden, saat kaçta?"));
  await Promise.all([deniz.flush(), ece.flush()]);
  await me.sync();

  at(70);
  const sunset = await picture();
  const img = await deniz.uploadImage(sunset, 1200, 720, 1);
  await deniz.mutate((s, k) => S.addPost(s, k, { text: "Bu akşam deniz çarşaf gibiydi.", days: 1, img }));
  await deniz.flush();
  await me.sync();

  // Gruplar: biri bizim (davetli), biri ücretsiz üyelik, biri ücretli
  const [selin, onur] = await Promise.all([person("Selin"), person("Onur")]);
  const join = async (c: Client, owner: Client, id: string) => {
    const target = G.decodeGroupLink(G.groupLink(owner.state, owner.keys, id));
    await c.mutate((s, k) => G.askToJoin(s, k, target));
    await c.flush();
    await owner.sync();
    await owner.flush();
    await c.sync();
  };
  at(60 * 20);
  const mutfak = await me.mutate((s, k) => G.createGroup(s, k, { name: "Mahalle mutfağı", about: "Tarifler, pazar haberleri ve ortak sofralar.", rule: { kind: "invite" } }));
  await me.mutate((s, k) => (G.inviteToGroup(s, k, mutfak, deniz.keys.id), G.inviteToGroup(s, k, mutfak, ece.keys.id)));
  await me.flush();
  for (const f of [deniz, ece]) {
    await f.sync();
    await f.mutate((s, k) => G.answerInvite(s, k, mutfak));
    await f.flush();
    await me.sync();
  }
  await me.flush();
  await Promise.all([deniz.sync(), ece.sync()]);
  const film = await cem.mutate((s, k) => G.createGroup(s, k, { name: "Perşembe filmleri", about: "Her hafta bir film, spoiler serbest.", rule: { kind: "free" } }));
  for (const f of [me, selin]) await join(f, cem, film);
  const atolye = await ece.mutate((s, k) => G.createGroup(s, k, {
    name: "Ece'nin seramik atölyesi", about: "Haftalık ders videoları, sır tarifleri ve sorularınıza yanıtlar.",
    rule: { kind: "paid", price: { asset: "trx-nile/USDT", amount: "5000000", address: addressesOf(createPhrase()).trx } },
  }));
  await join(me, ece, atolye);
  await ece.mutate((s, k) => S.addPost(s, k, { text: "Hoş geldiniz! İlk ders: kili hava kabarcığı kalmayacak şekilde yoğurmak.", group: atolye, days: S.FOREVER }));

  at(60 * 3);
  await selin.sync();
  await selin.mutate((s, k) => S.addPost(s, k, { text: "Bu hafta Yeşilçam'dan bir şey seçelim mi?", group: film, days: 7, bg: "gece.21" }));
  await selin.flush();
  await Promise.all([me.sync(), cem.sync()]);
  at(95);
  await ece.mutate((s, k) => S.addPost(s, k, { text: "Pazarda enginar bollaşmış, tanesi uygun. Akşama zeytinyağlı yapıyorum.", group: mutfak, days: 7, bg: "zumrut.5" }));
  await ece.flush();
  await Promise.all([me.sync(), deniz.sync()]);
  await deniz.mutate((s, k) => {
    const id = S.live(s.posts).find(([, p]) => p.group === mutfak)![0];
    S.addGroupReply(s, k, id, "Bana da bir tabak ayır!");
    S.toggleReact(s, k, id);
  });
  await deniz.flush();
  at(42);
  await say(me, deniz, "Fotoğraf çok güzel, neresi orası?");
  at(38);
  await say(deniz, me, "Bizim koy! Yarın akşam yine gideceğiz, gelsene.");
  await say(deniz, me, "", await deniz.uploadImage(sunset, 1200, 720, 30));
  at(20);
  await join(onur, me, mutfak);
  at(12);
  await say(cem, me, "Yeni eve ne zaman geliyorsun?");
  await say(cem, me, "", await cem.uploadImage(sunset, 1200, 720, 30), true);
  at(3);
  // İki istek: biri gerçek, biri arkadaşının adını kullanan yabancı
  const guests = await Promise.all([person("Mert"), person("Deniz")]);
  for (const g of guests) {
    await g.mutate((s, k) => S.addByInvite(s, k, S.myCard(me.state, me.keys)));
    await g.flush();
  }
  await me.sync();
  Date.now = realNow;
  return { me, friends: [deniz, cem, ece, selin, ...guests] };
}

const ANSWERS = ["Süper, haberleşiriz!", "Bence de.", "Akşam ararım, uzun hikâye.", "Tamamdır."];

/** Örnek arkadaşlar yazılanı okur, yanıtlar ve yeni paylaşımları beğenir. */
function liven(friends: Client[]) {
  let n = 0;
  const seen = new Set(friends.flatMap((f) => [...Object.keys(f.state.dms), ...Object.keys(f.state.posts)]));
  const loop = async () => {
    for (const f of friends) {
      await f.sync().catch(() => {});
      for (const [id, d] of S.live(f.state.dms)) {
        if (d.mine || seen.has(id)) continue;
        seen.add(id);
        await f.mutate((s) => S.markRead(s, d.peer));
        await f.mutate((s) => S.sendDm(s, d.peer, ANSWERS[n++ % ANSWERS.length]!));
      }
      for (const [id, p] of S.live(f.state.posts)) {
        if (p.from === f.keys.id || seen.has(id)) continue;
        seen.add(id);
        await f.mutate((s, k) => S.toggleReact(s, k, id));
      }
      await f.checkPayments(async (_price, hash) => isMined(hash) || null).catch(() => {});
      await f.active().catch(() => {});
    }
    setTimeout(loop, 2500);
  };
  void loop();
}

const { me, friends } = await seed();
const box = await lockWithPassword(me.phrase, PASSWORD);
const root = document.getElementById("app")!;
root.replaceChildren();
start();
const enter = document.getElementById("demo-enter") as HTMLButtonElement;
const note = document.querySelector<HTMLElement>(".demo-note")!;
new ResizeObserver(() => document.documentElement.style.setProperty("--above", `${note.offsetHeight}px`)).observe(note);
enter.disabled = false;
enter.onclick = async () => {
  enter.disabled = true;
  saveDevice(deviceBox(box));
  await storeWallet(createPhrase(15), PASSWORD, me.keys.vault);
  render(null, root);
  start(me);
  enter.remove();
  document.getElementById("demo-more")!.remove();
};
liven(friends);
