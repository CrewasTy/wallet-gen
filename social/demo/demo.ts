// Kurulumsuz önizleme: üç örnek arkadaş, bellek içi sunucu ve gerçek uygulama arayüzü.
import { entropyToMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { render } from "preact";
import { Client } from "../src/client";
import { createPhrase, deviceBox, lockWithPassword, sha256, utf8 } from "../src/crypto";
import * as G from "../src/groups";
import * as J from "../src/jobs";
import * as S from "../src/state";
import { addressesOf, storeWallet } from "../src/wallet";
import { start } from "../src/web/app";
import { saveDevice } from "../src/web/gate";
import { isMined } from "./nodes";
import { demoFetch, remember } from "./server";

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

/** Örnek hesap her açılışta aynı kimlikle kurulur; ona bağlanan cüzdan yenileyince de aynı hesabı açar. */
const ME = entropyToMnemonic(sha256(utf8("Perde önizlemesi")).slice(0, 20), wordlist);

async function person(name: string, phone?: string) {
  const phrase = phone ? ME : createPhrase(15);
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

function paint(w: number, h: number, draw: (x: CanvasRenderingContext2D) => void): Promise<Uint8Array> {
  const c = Object.assign(document.createElement("canvas"), { width: w, height: h });
  draw(c.getContext("2d")!);
  return new Promise((r) => c.toBlob(async (b) => r(new Uint8Array(await b!.arrayBuffer())), "image/jpeg", 0.88));
}
const sunset = () => paint(1200, 720, (x) => {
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
});
/** Rafta üç fincan. */
const cups = () => paint(1000, 1000, (x) => {
  x.fillStyle = "#d8cbb9";
  x.fillRect(0, 0, 1000, 1000);
  x.fillStyle = "#c9b9a3";
  x.fillRect(0, 760, 1000, 240);
  x.fillStyle = "#7d5434";
  x.fillRect(0, 712, 1000, 48);
  for (const [cx, w, h, clay, glaze] of [[210, 210, 210, "#b06a45", "#2c5775"], [505, 270, 280, "#a75c3a", "#efe3cf"], [800, 200, 180, "#b5714c", "#8c3d2c"]] as const) {
    const top = 712 - h;
    x.lineWidth = 26;
    x.strokeStyle = glaze;
    x.beginPath();
    x.ellipse(cx + w / 2, top + h * 0.42, w * 0.2, h * 0.24, 0, 0, 7);
    x.stroke();
    const cup = new Path2D(`M${cx - w / 2} ${top}h${w}l${-w * 0.09} ${h * 0.72}q${-w * 0.06} ${h * 0.28} ${-w * 0.24} ${h * 0.28}h${-w * 0.34}q${-w * 0.18} 0 ${-w * 0.24} ${-h * 0.28}z`);
    x.fillStyle = clay;
    x.fill(cup);
    x.save();
    x.clip(cup);
    x.fillStyle = glaze;
    x.beginPath();
    x.moveTo(cx - w, top - 5);
    for (let i = 0; i <= 8; i++) x.quadraticCurveTo(cx - w / 2 + (i - 0.5) * (w / 8), top + h * (i % 2 ? 0.86 : 0.58), cx - w / 2 + i * (w / 8), top + h * 0.66);
    x.lineTo(cx + w, top - 5);
    x.fill();
    x.restore();
    x.fillStyle = "rgb(0 0 0 / 0.28)";
    x.beginPath();
    x.ellipse(cx, top, w / 2, h * 0.07, 0, 0, 7);
    x.fill();
  }
});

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

  const [sea, clay] = await Promise.all([sunset(), cups()]);
  // Gruplar: biri bizim, biri üyesi olduğumuz, biri havaleyle biri kriptoyla ücretli, birine davetliyiz
  const [selin, onur, kaan] = await Promise.all([person("Selin"), person("Onur"), person("Kaan")]);
  const join = async (c: Client, owner: Client, id: string) => {
    const target = G.decodeGroupLink(G.groupLink(owner.state, owner.keys, id));
    await c.mutate((s, k) => G.askToJoin(s, k, target));
    await c.flush();
    await owner.sync();
    await owner.flush();
    await c.sync();
  };
  at(60 * 20);
  const mutfak = await me.mutate((s, k) => G.createGroup(s, k, { name: "Mahalle mutfağı", about: "Tarifler, pazar haberleri ve ortak sofralar.", rule: { kind: "invite" }, cover: "safran.41" }));
  await me.mutate((s, k) => (G.inviteToGroup(s, k, mutfak, deniz.keys.id), G.inviteToGroup(s, k, mutfak, ece.keys.id)));
  await me.flush();
  for (const f of [deniz, ece]) {
    await f.sync();
    await f.mutate((s, k) => G.answerInvite(s, k, mutfak));
    await f.flush();
    await me.sync();
  }
  const rules = await me.mutate((s, k) => S.addPost(s, k, { text: "Sofranın kuralı: tarifini yaz, fazlasını komşuna ver, reklam yapma.", group: mutfak, days: S.FOREVER, bg: "kum.18" }));
  await me.mutate((s, k) => G.pinPost(s, k, rules, true));
  await me.flush();
  await Promise.all([deniz.sync(), ece.sync()]);
  const film = await cem.mutate((s, k) => G.createGroup(s, k, { name: "Perşembe filmleri", about: "Her hafta bir film, spoiler serbest.", rule: { kind: "free" }, cover: "gece.21" }));
  for (const f of [me, selin]) await join(f, cem, film);
  const shelf = await ece.uploadImage(clay, 1000, 1000, 0);
  const atolye = await ece.mutate((s, k) => G.createGroup(s, k, {
    name: "Ece'nin seramik atölyesi", about: "Haftalık dersler, sır tarifleri ve sorularına yanıt. Yalnızca Ece paylaşır.",
    rule: { kind: "fee", price: "250 TL", how: "TR00 0000 0000 0000 0000 0000 00\nEce (örnek hesap)" }, cover: "photo", photo: shelf, solo: true,
  }));
  const ders = await ece.mutate((s, k) => S.addPost(s, k, { text: "Hoş geldiniz! İlk ders: kili hava kabarcığı kalmayacak şekilde yoğurmak.", group: atolye, days: S.FOREVER }));
  await ece.mutate((s, k) => G.pinPost(s, k, ders, true));
  const yuruyus = await deniz.mutate((s, k) => G.createGroup(s, k, {
    name: "Fotoğraf yürüyüşü", about: "Ayda bir rota, herkesin karesi burada.", cover: "deniz.7",
    rule: { kind: "paid", price: { asset: "trx-nile/USDT", amount: "5000000", address: addressesOf(createPhrase()).trx } },
  }));
  for (const [owner, id] of [[ece, atolye], [deniz, yuruyus]] as const) await join(me, owner, id);
  const kitaplik = await cem.mutate((s, k) => G.createGroup(s, k, { name: "Komşu kitaplığı", about: "Okuduğunu bırak, istediğini al.", rule: { kind: "invite" }, cover: "zumrut.5" }));
  await cem.mutate((s, k) => G.inviteToGroup(s, k, kitaplik, me.keys.id));
  await cem.flush();

  // Vitrin: arkadaşların ve ortak grubun işleri
  const [foto, fincan] = [await deniz.uploadImage(sea, 1200, 720, 0), await ece.uploadImage(clay, 1000, 1000, 0)];
  await deniz.mutate((s, k) => J.saveJob(s, k, { title: "Düğün ve kutlama fotoğrafı", text: "Dört saat çekim, 80 düzenlenmiş kare. Fotoğrafları kimseye göstermem, senden izinsiz paylaşmam.", price: "6.000 TL", days: 14, friends: true, groups: [], img: foto }));
  await ece.mutate((s, k) => J.saveJob(s, k, { title: "El yapımı kahve fincanı", text: "Rengi sen seç, altına adını yazayım. Kargo dahil.", price: "tanesi 350 TL", days: 7, friends: true, groups: [], img: fincan }));
  await cem.mutate((s, k) => J.saveJob(s, k, { title: "Kamyonetle taşıma", text: "Şehir içi, iki kişiyiz. Kutuyu sen yap, gerisi bizde.", price: "yarım gün 1.800 TL", days: 0, friends: true, groups: [] }));
  await selin.mutate((s, k) => J.saveJob(s, k, { title: "Kısa film kurgusu", text: "On dakikaya kadar. Ses ve renk düzeltme dahil.", price: "2.500 TL", days: 7, friends: false, groups: [film] }));
  await me.mutate((s, k) => J.saveJob(s, k, { title: "Tek sayfalık web sitesi", text: "Dükkânın, dersin ya da atölyen için. Yazıları sen ver, gerisini ben kurarım.", price: "4.000 TL", days: 14, friends: true, groups: [mutfak] }));
  await Promise.all([deniz, ece, cem, selin, me].map((c) => c.flush()));
  await Promise.all([me, cem, deniz, ece].map((c) => c.sync()));
  const step = async (from: Client, to: Client, order: string, t: J.StepKind, o?: Parameters<typeof J.addStep>[4]) => {
    const id = await from.mutate((s, k) => J.addStep(s, k, order, t, o));
    await from.flush();
    await to.sync();
    return id;
  };
  const askFor = async (from: Client, to: Client, title: string, text: string) => {
    const order = await from.mutate((s) => J.askFor(s, J.shelf(s).find(([, j]) => j.title.startsWith(title))![0], text));
    await from.flush();
    await to.sync();
    return order;
  };
  /** Bitmiş ve referans yazılmış bir iş. */
  const past = async (buyer: Client, seller: Client, title: string, terms: J.Terms, text: string) => {
    const order = await askFor(buyer, seller, title, "Merhaba, müsait misin?");
    await step(buyer, seller, order, "yes", { re: await step(seller, buyer, order, "offer", { terms }) });
    await step(buyer, seller, order, "done", { re: await step(seller, buyer, order, "give") });
    const ref = await step(buyer, seller, order, "ref", { text });
    await seller.mutate((s) => J.showRef(s, ref, true));
    await seller.flush();
  };
  await link(cem, deniz);
  await deniz.flush();
  await cem.sync();
  await past(cem, deniz, "Düğün", { work: "Nikâh çekimi, dört saat", price: "6.000 TL", due: "", plan: "half", fixes: 1, how: "" }, "Annemin ağladığı anı yakalamış. Teslimi de söylediği günden önce yaptı.");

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

  at(60 * 3);
  await selin.sync();
  await selin.mutate((s, k) => S.addPost(s, k, { text: "Bu hafta Yeşilçam'dan bir şey seçelim mi?", group: film, days: 7, bg: "gece.21" }));
  await selin.flush();
  await Promise.all([me.sync(), cem.sync()]);
  at(95);
  await ece.mutate((s, k) => S.addPost(s, k, { text: "Pazarda enginar bollaşmış, tanesi uygun. Akşama zeytinyağlı yapıyorum.", group: mutfak, days: 7, bg: "zumrut.5" }));
  await join(kaan, me, mutfak);
  await me.mutate((s, k) => G.approveJoin(s, k, mutfak, kaan.keys.id));
  await me.flush();
  await Promise.all([kaan, ece].map((c) => c.sync()));
  await kaan.mutate((s, k) => S.addPost(s, k, { text: "Evden çıkmadan günde 5.000 TL kazan! Önce 500 TL gönder, gerisini anlatırım.", group: mutfak, days: 7 }));
  await kaan.flush();
  await ece.sync();
  await ece.mutate((s) => G.reportPost(s, S.live(s.posts).find(([, p]) => p.from === kaan.keys.id)![0], "Dolandırıcılık gibi duruyor."));
  await ece.flush();
  await Promise.all([me.sync(), deniz.sync()]);
  await deniz.mutate((s, k) => {
    const id = S.live(s.posts).find(([, p]) => p.group === mutfak && p.from === ece.keys.id)![0];
    S.addGroupReply(s, k, id, "Bana da bir tabak ayır!");
    S.toggleReact(s, k, id);
  });
  await deniz.flush();
  at(70);
  const img = await deniz.uploadImage(sea, 1200, 720, 1);
  await deniz.mutate((s, k) => S.addPost(s, k, { text: "Bu akşam deniz çarşaf gibiydi.", days: 1, img }));
  await deniz.flush();
  await me.sync();

  at(42);
  await say(me, deniz, "Fotoğraf çok güzel, neresi orası?");
  at(38);
  await say(deniz, me, "Bizim koy! Yarın akşam yine gideceğiz, gelsene.");
  await say(deniz, me, "", await deniz.uploadImage(sea, 1200, 720, 30));
  at(33);
  const fincanlar = await askFor(me, ece, "El yapımı", "Anneme hediye, iki tane istiyorum. Mavi olabilir mi?");
  await step(ece, me, fincanlar, "say", { text: "Olur, mavi sırrım bu hafta fırına giriyor." });
  await step(ece, me, fincanlar, "offer", { terms: {
    work: "İki kahve fincanı, mavi sır. Altlarına “Annem” yazılacak. Kargo dahil.", price: "700 TL", due: new Date(realNow() + 9 * 864e5).toISOString().slice(0, 10),
    plan: "after", fixes: 1, how: "TR00 0000 0000 0000 0000 0000 00 Ece (örnek hesap)",
  } });
  await askFor(cem, me, "Tek sayfalık", "Nakliye işim için bir sayfa lazım. Telefon ve fiyatlar görünse yeter.");
  at(20);
  await join(onur, me, mutfak);
  at(12);
  await say(cem, me, "Yeni eve ne zaman geliyorsun?");
  await say(cem, me, "", await cem.uploadImage(sea, 1200, 720, 30), true);
  at(3);
  // İki istek: biri gerçek, biri arkadaşının adını kullanan yabancı
  const guests = await Promise.all([person("Mert"), person("Deniz")]);
  for (const g of guests) {
    await g.mutate((s, k) => S.addByInvite(s, k, S.myCard(me.state, me.keys)));
    await g.flush();
  }
  await me.sync();
  Date.now = realNow;
  return { me, friends: [deniz, cem, ece, selin, kaan, ...guests] };
}

/** Süren işte örnek arkadaşın sıradaki adımı. */
function answerOrder(c: Client, id: string, o: J.Order) {
  const d = J.dealOf(c.state, id);
  const step = (t: J.StepKind, x?: Parameters<typeof J.addStep>[4]) => c.mutate((s, k) => J.addStep(s, k, id, t, x));
  if (o.selling) {
    if (d.paid) return step("got", { re: d.paid[0] });
    if (d.stage === "asked") {
      const job = S.get(c.state.jobs, o.job);
      return step("offer", { terms: { work: job?.text ?? o.title, price: job?.price ?? "Konuşuruz", due: "", plan: "after", fixes: 1, how: "TR00 0000 0000 0000 0000 0000 00 (örnek hesap)" } });
    }
    if (d.stage === "working") return step("give", { text: "Hazır! Bir bak, eksik varsa düzeltirim." });
    return undefined;
  }
  if (d.stage === "offered") return step("yes", { re: d.offer![0] });
  if (d.stage === "given") return step("done", { re: d.give![0] });
  if (d.stage === "done" && !d.ref) return step("ref", { text: "Hızlı ve temiz iş çıkardı, yine gelirim." });
  return undefined;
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
      for (const [id, o] of S.live(f.state.orders)) if (o.peer === me.keys.id) await answerOrder(f, id, o)?.catch(() => {});
      for (const [id, j] of S.live(f.state.joins)) if (j.status === "wait" && j.note) await f.mutate((s, k) => G.approveJoin(s, k, id.split(".")[0]!, j.card.sign)).catch(() => {});
      await f.checkPayments(async (_price, hash) => isMined(hash) || null).catch(() => {});
      await f.active().catch(() => {});
    }
    setTimeout(loop, 2500);
  };
  void loop();
}

// Yeni sürüm yayımlanınca açık sayfa yeniden yüklenir; örnek hesapta gezen orada kalsın.
let touring = false;
const hot = (window as { claude?: { hot?: { snapshot(f: () => unknown): void; ready(f: (d: { touring?: boolean }) => void): void } } }).claude?.hot;
hot?.snapshot(() => ({ touring }));
const before = new Promise<{ touring?: boolean }>((r) => (hot ? hot.ready(r) : r({})));

const { me, friends } = await seed();
const kept = await remember();
const box = await lockWithPassword(me.phrase, PASSWORD);
const root = document.getElementById("app")!;
root.replaceChildren();
start();
const enter = document.getElementById("demo-enter") as HTMLButtonElement;
const note = document.querySelector<HTMLElement>(".demo-note")!;
new ResizeObserver(() => document.documentElement.style.setProperty("--above", `${note.offsetHeight}px`)).observe(note);
if (kept) document.getElementById("demo-fate")!.textContent = "Örnekler uydurmadır, yenileyince sıfırlanır. Kendi açtığın hesap bu tarayıcıda kalır.";
// Bir hesap açıkken notun yalnızca giriş bilgisi kalır.
new MutationObserver(() => {
  const inside = !!root.querySelector(".shell");
  note.classList.toggle("in", inside);
  touring &&= inside;
}).observe(root, { childList: true });
enter.disabled = false;
enter.onclick = async () => {
  enter.disabled = true;
  saveDevice(deviceBox(box));
  await storeWallet(createPhrase(15), PASSWORD, me.keys.vault);
  render(null, root);
  start(me);
  touring = true;
  enter.remove();
};
void before.then((d) => d?.touring && enter.click());
liven(friends);
