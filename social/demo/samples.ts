// Örnek hesaplar: birbirini takip eden birkaç komşu, bir kitapçı, iki yabancı. Olaylar eskiden yeniye, gerçek uygulama koduyla işlenir.
import { entropyToMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { Client } from "../src/client";
import { b64, createPhrase, lockWithPassword, random, sha256, utf8 } from "../src/crypto";
import * as F from "../src/follow";
import * as G from "../src/groups";
import * as J from "../src/jobs";
import * as P from "../src/posts";
import * as S from "../src/state";
import { addressesOf } from "../src/wallet";
import { FACE, type Picture, breakfast, cat, cups, face, paint, shelf, sunset } from "./pictures";
import { cheer } from "./server";

export const PASSWORD = "perde-demo";
const PHONE = "+90 555 000 00 00";
const IBAN = "TR00 0000 0000 0000 0000 0000 00";
const HOUR = 60;
const DAY = 24 * HOUR;

const realNow = Date.now.bind(Date);
/** Sonrakiler bu kadar dakika önce olmuş gibi işlenir. */
const at = (minutesAgo: number) => (Date.now = () => realNow() - minutesAgo * 60_000);

/** Örnek hesap her açılışta aynı kimlikle kurulur; ona bağlanan cüzdan yenileyince de aynı hesabı açar. */
const ME = entropyToMnemonic(sha256(utf8("Perde önizlemesi")).slice(0, 20), wordlist);

async function person(name: string, privacy: Partial<S.Privacy> = {}, backup = "") {
  const ticket = backup ? await Client.confirmCode(PHONE, "123456") : null;
  const c = await Client.create(backup ? ME : createPhrase(15), name, ticket, backup, { lastSeen: true, readReceipts: true, ...privacy });
  c.jitter = 0;
  return c;
}
const PUBLIC = { open: true, reshare: true, fans: "all", follows: "all" } as const;

/** Profilin yüzü. `back` verilirse kapak o fotoğraftır; `photo` resimden kesilen karedir. */
async function dress(c: Client, bio: string, cover: string, { photo, back }: { photo?: [Picture, number, number, number]; back?: Picture } = {}) {
  if (photo) await c.setFacePhoto("photo", await face(...photo), FACE, FACE);
  if (back) await c.setFacePhoto("back", await paint(back), back.w, back.h);
  await c.mutate((s) => S.setFace(s, { bio, ...(!back && { cover }) }));
}
const send = async (from: Client, ...to: Client[]) => {
  await from.flush();
  await Promise.all(to.map((c) => c.sync()));
};
/** a, b'yi takip eder. `both`: b de onu; ikisi arkadaş olur. */
async function follow(a: Client, b: Client, both = false) {
  await a.mutate((s, k) => F.follow(s, k, S.myDoor(b.state, b.keys), { welcome: both }));
  await send(a, b);
  await b.mutate((s, k) => {
    F.approve(s, a.keys.id);
    if (both) F.follow(s, k, S.cardOf(s, a.keys.id)!);
  });
  await send(b, a);
  if (both) await b.sync();
}

const share = async (c: Client, o: Partial<P.Draft>, ...readers: Client[]) => {
  const id = await c.mutate((s, k) => P.addPost(s, k, { text: "", days: S.FOREVER, ...o }));
  await send(c, ...readers);
  return id;
};
const picture = async (c: Client, p: Picture, days = 0) => c.uploadImage(await paint(p), p.w, p.h, days);
/** Paylaşımı görenin elindeki hâli ve yorumlarının yeri. */
const seen = (c: Client, id: string) => {
  const p = S.get(c.state.posts, id)!;
  return [id, p, c.refOf(p.from)!] as const;
};
const like = (id: string, ...people: Client[]) => Promise.all(people.map(async (c) => (await c.like(...seen(c, id)), await c.flush())));
/** Yorum yazar. `to`: yanıtladığı yorumun başı. */
async function comment(c: Client, id: string, text: string, to?: string) {
  const re = to ? (await c.talk(...seen(c, id), 50)).says.find((x) => x.text.startsWith(to)) : undefined;
  await c.say(...seen(c, id), text, re);
  await c.flush();
}
/** Gördüğü paylaşımı kendi takipçilerine taşır. */
async function repost(c: Client, id: string, text: string, ...readers: Client[]) {
  const [, p] = seen(c, id);
  const from = S.get(c.state.contacts, p.from);
  await c.share({ text, days: S.FOREVER, of: P.originalOf(id, p, from?.open && from.page) });
  await send(c, ...readers);
}
/** Kitapçı gibi kalabalık bir profil: adı görünmeyen takipçiler. */
const crowd = (c: Client, n: number) => c.mutate((s) => {
  for (let i = 0; i < n; i++) {
    const id = b64(random(32));
    s.contacts[id] = { u: S.tick(), sign: id, box: id, mb: id, token: s.door.v, name: "Okur", fan: "on", followTs: 0, fanTs: 0, infoTs: 0 };
  }
});

const write = async (from: Client, to: Client, text: string, img?: S.ImageRef, once = false) => {
  await from.mutate((s) => S.sendDm(s, to.keys.id, text, img, once));
  await send(from, to);
};
const join = async (c: Client, owner: Client, id: string) => {
  const target = G.decodeGroupLink(G.groupLink(owner.state, owner.keys, id));
  await c.mutate((s, k) => G.askToJoin(s, k, target));
  await send(c, owner);
  await send(owner, c);
};
const step = async (from: Client, to: Client, order: string, t: J.StepKind, o?: Parameters<typeof J.addStep>[4]) => {
  const id = await from.mutate((s, k) => J.addStep(s, k, order, t, o));
  await send(from, to);
  return id;
};
const askFor = async (from: Client, to: Client, title: string, text: string) => {
  const order = await from.mutate((s) => J.askFor(s, J.shelf(s).find(([, j]) => j.title.startsWith(title))![0], text));
  await send(from, to);
  return order;
};
/** Bitmiş ve referans yazılmış bir iş. */
async function past(buyer: Client, seller: Client, title: string, terms: J.Terms, text: string) {
  const order = await askFor(buyer, seller, title, "Merhaba, müsait misin?");
  await step(buyer, seller, order, "yes", { re: await step(seller, buyer, order, "offer", { terms }) });
  await step(buyer, seller, order, "done", { re: await step(seller, buyer, order, "give") });
  const ref = await step(buyer, seller, order, "ref", { text });
  await seller.mutate((s) => J.showRef(s, ref, true));
}

/** `backup`: örnek hesabın parolayla kilitli hâli. */
export async function seed() {
  const backup = await lockWithPassword(ME, PASSWORD);
  // Kitapçı: herkese açık profil
  at(12 * DAY);
  const ada = await person("Ada Kitabevi", PUBLIC);
  await dress(ada, "Mahallenin kitapçısı. Kapıda kedi var, alerjin varsa söyle.", "", { photo: [cat, 190, 390, 330], back: shelf });
  await share(ada, { text: "Kapıyı açık bıraktık, kitaplar hava alsın.", bg: "kum.18" });
  at(9 * DAY);
  const raf = await share(ada, { text: "Yeni raf geldi. Şiirler nihayet göz hizasında.", img: await picture(ada, shelf) });
  at(6 * DAY);
  const yarim = await share(ada, { text: "Bir kitabı yarım bırakmak ayıp değil. Getir, değiştirelim.", bg: "zumrut.5" });
  at(4 * DAY);
  const kedi = await share(ada, { text: "Kasadaki görevli bugün de ilgisiz.", img: await picture(ada, cat) });

  at(50 * HOUR);
  const [me, deniz, cem, ece, selin, onur, kaan] = await Promise.all([
    person("Umut", { reshare: true, listed: true }, backup), person("Deniz", { listed: true, reshare: true }), person("Cem"), person("Ece", PUBLIC), person("Selin", { listed: true }), person("Onur"), person("Kaan"),
  ]);
  await Promise.all([
    dress(me, "Dükkânlara küçük web siteleri yaparım.\nCumartesileri kahvaltı bizde.", "gul.12"),
    dress(deniz, "Denizi, ışığı ve geç kalan vapurları çekerim.", "", { photo: [sunset, 560, 412, 400], back: sunset }),
    dress(cem, "Kamyonetim var, sırtım sağlam.", "nar.27"),
    dress(ece, "Seramik. Fırın salı ve cuma yanar.", "safran.9", { photo: [cups, 330, 350, 350] }),
    dress(selin, "Günde bir film, bazen iki.", "gece.44"),
  ]);
  for (const f of [ece, cem, deniz]) await follow(f, me, true);
  await follow(cem, deniz, true);
  await follow(ece, deniz, true);
  for (const f of [ece, deniz, selin]) await follow(f, ada);
  await follow(selin, ece);
  await me.mutate((s) => {
    S.setLook(s, { wall: "deniz.7", level: 2 });
    S.saveCircle(s, "yakinlar", "Yakınlar", [deniz.keys.id, ece.keys.id]);
    S.setPref(s, deniz.keys.id, { verified: true });
  });
  await Promise.all([like(kedi, ece, deniz, selin), like(raf, ece, deniz), comment(ece, kedi, "Bana bakmadı bile, yine de sevdim.")]);
  await comment(ada, kedi, "Mama saatinde gel, herkesi tanır.", "Bana");

  at(45 * HOUR);
  const dolap = await share(cem, { text: "“Bu dolap o merdivene sığmaz” dediler. Sığdı.", bg: "nar.61" }, me, deniz);
  await like(dolap, me, deniz);
  at(44 * HOUR);
  const sofra = await share(me, { text: "Geçen cumartesi. Reçel annemden, bulaşık bende kaldı.", img: await picture(me, breakfast) }, deniz, cem, ece);
  await Promise.all([like(sofra, deniz, cem, ece), comment(ece, sofra, "Reçel neyliydi?"), comment(deniz, sofra, "Bana haber verilmemiş, not ettim.")]);
  await comment(me, sofra, "Vişne. Bir kavanoz ayırdım sana.", "Reçel");
  at(40 * HOUR);
  await repost(ece, kedi, "Geçen hafta kucağımda uyudu, hâlâ anlatıyorum.", me, deniz, selin);
  await share(ece, { text: "Salı fırınında iki kişilik yer var. Çamuru getir, gerisi bende.", bg: "kum.52" }, me, deniz, selin);
  at(36 * HOUR);
  const page = await me.page(ada.keys.id, S.get(ece.state.contacts, ada.keys.id)!.page);
  await me.share({ text: "Üç kitap götürüyorum.", days: S.FOREVER, of: P.originalOf(yarim, page.posts.find(([id]) => id === yarim)![1], page.ref) });
  await send(me, deniz, cem, ece);
  at(34 * HOUR);
  const vapur = await share(deniz, { text: "6.40 vapuru bugün de bensiz kalktı.", bg: "deniz.3" }, me, cem, ece);
  await Promise.all([like(vapur, me, cem, ece), comment(cem, vapur, "Bir gün de sen onu beklet.")]);
  at(30 * HOUR);
  const site = await share(me, { text: "Mahalledeki dükkânlara tek sayfalık site yapıyorum. İlk üçü kahve karşılığı.", bg: "gece.21" }, deniz, cem, ece);
  await like(site, deniz, ece);
  await repost(cem, site, "Bana da lazım, sıraya girdim.", me, deniz);

  at(27 * HOUR);
  const tasindik = await share(cem, { text: "Taşınma bitti! Kutuların yarısı hâlâ kapalı ama kahve makinesi çalışıyor, gerisi önemsiz." }, me, deniz);
  await Promise.all([like(tasindik, me, deniz), comment(deniz, tasindik, "Güle güle otur! Kahveye geliyoruz.")]);
  await me.sync();
  await me.mutate((s) => S.markSeen(s, "news"));

  // Gruplar: biri bizim, biri üyesi olduğumuz, biri havaleyle biri kriptoyla ücretli, birine davetliyiz
  at(20 * HOUR);
  const mutfak = await me.mutate((s, k) => G.createGroup(s, k, { name: "Mahalle mutfağı", about: "Tarifler, pazar haberleri ve ortak sofralar.", rule: { kind: "invite" }, cover: "safran.41" }));
  await me.mutate((s) => (G.inviteToGroup(s, mutfak, deniz.keys.id), G.inviteToGroup(s, mutfak, ece.keys.id)));
  await send(me, deniz, ece);
  for (const f of [deniz, ece]) {
    await f.mutate((s, k) => G.answerInvite(s, k, mutfak));
    await send(f, me);
  }
  const rules = await share(me, { text: "Sofranın kuralı: tarifini yaz, fazlasını komşuna ver, reklam yapma.", group: mutfak, bg: "kum.18" });
  await me.mutate((s, k) => G.pinPost(s, k, rules, true));
  await send(me, deniz, ece);
  const film = await cem.mutate((s, k) => G.createGroup(s, k, { name: "Perşembe filmleri", about: "Her hafta bir film, spoiler serbest.", rule: { kind: "free" }, cover: "gece.21" }));
  for (const f of [me, selin]) await join(f, cem, film);
  const raflar = await picture(ece, cups);
  const atolye = await ece.mutate((s, k) => G.createGroup(s, k, {
    name: "Ece'nin seramik atölyesi", about: "Haftalık dersler, sır tarifleri ve sorularına yanıt. Yalnızca Ece paylaşır.",
    rule: { kind: "fee", price: "250 TL", how: `${IBAN}\nEce (örnek hesap)` }, cover: "photo", photo: raflar, solo: true,
  }));
  const ders = await share(ece, { text: "Hoş geldiniz! İlk ders: kili hava kabarcığı kalmayacak şekilde yoğurmak.", group: atolye });
  await ece.mutate((s, k) => G.pinPost(s, k, ders, true));
  const yuruyus = await deniz.mutate((s, k) => G.createGroup(s, k, {
    name: "Fotoğraf yürüyüşü", about: "Ayda bir rota, herkesin karesi burada.", cover: "deniz.7",
    rule: { kind: "paid", price: { asset: "trx-nile/USDT", amount: "5000000", address: addressesOf(createPhrase()).trx } },
  }));
  for (const [owner, id] of [[ece, atolye], [deniz, yuruyus]] as const) await join(me, owner, id);
  const kitaplik = await cem.mutate((s, k) => G.createGroup(s, k, { name: "Komşu kitaplığı", about: "Okuduğunu bırak, istediğini al.", rule: { kind: "invite" }, cover: "zumrut.5" }));
  await cem.mutate((s) => G.inviteToGroup(s, kitaplik, me.keys.id));

  // Vitrin: takip edilenlerin ve ortak grubun işleri
  const [foto, fincan] = [await picture(deniz, sunset), await picture(ece, cups)];
  await deniz.mutate((s, k) => J.saveJob(s, k, { title: "Düğün ve kutlama fotoğrafı", text: "Dört saat çekim, 80 düzenlenmiş kare. Fotoğrafları kimseye göstermem, senden izinsiz paylaşmam.", price: "6.000 TL", days: 14, fans: true, groups: [], img: foto }));
  await ece.mutate((s, k) => J.saveJob(s, k, { title: "El yapımı kahve fincanı", text: "Rengi sen seç, altına adını yazayım. Kargo dahil.", price: "tanesi 350 TL", days: 7, fans: true, groups: [], img: fincan }));
  await cem.mutate((s, k) => J.saveJob(s, k, { title: "Kamyonetle taşıma", text: "Şehir içi, iki kişiyiz. Kutuyu sen yap, gerisi bizde.", price: "yarım gün 1.800 TL", days: 0, fans: true, groups: [] }));
  await selin.mutate((s, k) => J.saveJob(s, k, { title: "Kısa film kurgusu", text: "On dakikaya kadar. Ses ve renk düzeltme dahil.", price: "2.500 TL", days: 7, fans: false, groups: [film] }));
  await me.mutate((s, k) => J.saveJob(s, k, { title: "Tek sayfalık web sitesi", text: "Dükkânın, dersin ya da atölyen için. Yazıları sen ver, gerisini ben kurarım.", price: "4.000 TL", days: 14, fans: true, groups: [mutfak] }));
  await Promise.all([deniz, ece, cem, selin, me].map((c) => c.flush()));
  await Promise.all([me, cem, deniz, ece].map((c) => c.sync()));
  await past(cem, deniz, "Düğün", { work: "Nikâh çekimi, dört saat", price: "6.000 TL", due: "", plan: "half", fixes: 1, how: "" }, "Annemin ağladığı anı yakalamış. Teslimi de söylediği günden önce yaptı.");
  await deniz.flush();

  // Gruba giren dolandırıcı; Ece grubun sahibine bildirir
  at(19 * HOUR);
  await join(kaan, me, mutfak);
  await me.mutate((s, k) => G.approveJoin(s, k, mutfak, kaan.keys.id));
  await send(me, kaan, ece);
  const tuzak = await share(kaan, { text: "Evden çıkmadan günde 5.000 TL kazan! Önce 500 TL gönder, gerisini anlatırım.", group: mutfak, days: 7 }, ece);
  await ece.mutate((s) => G.reportPost(s, tuzak, "Dolandırıcılık gibi duruyor."));
  await send(ece, me, deniz);
  at(16 * HOUR);
  await repost(deniz, raf, "", me, cem, ece);
  at(8 * HOUR);
  const masal = await share(ada, { text: "Cumartesi 15.00'te çocuklara masal saati. Giriş ücretsiz, minder bizden.", bg: "gul.33" }, ece, deniz, selin);
  await like(masal, ece, deniz, selin);
  await repost(ece, masal, "Minderleri ben diktim, oturması serbest.", me, deniz, selin);

  at(5 * HOUR);
  const davet = await share(me, { text: "Cumartesi kahvaltısı bizde. Peynir getiren baş köşeye oturur.", circle: "yakinlar", days: 7, bg: "safran.12" }, deniz, ece);
  at(4 * HOUR);
  await like(davet, deniz, ece);
  await comment(ece, davet, "Ezine benden, saat kaçta?");
  await comment(deniz, davet, "Ben iştahımı getiriyorum.");
  await me.sync();
  await comment(me, davet, "On gibi bekliyorum.", "Ezine");

  at(3 * HOUR);
  await selin.sync();
  await share(selin, { text: "Bu hafta Yeşilçam'dan bir şey seçelim mi?", group: film, days: 7, bg: "gece.21" }, me, cem);

  at(100);
  const firin = await share(ece, { text: "Fırından yeni çıktı. Soldaki mavi, sağdaki bakır kırmızısı.", img: await picture(ece, cups) }, me, deniz, selin);
  await like(firin, deniz, selin);
  await comment(selin, firin, "Ortadaki bana göz kırptı.");
  await comment(me, firin, "Mavi tam annemlik.");
  await ece.sync();
  await comment(ece, firin, "Ayırdım bile, kimseye söyleme.", "Mavi");

  at(95);
  const enginar = await share(ece, { text: "Pazarda enginar bollaşmış, tanesi uygun. Akşama zeytinyağlı yapıyorum.", group: mutfak, days: 7, bg: "zumrut.5" }, me, deniz);
  await deniz.mutate((s, k) => (P.addReply(s, k, enginar, "Bana da bir tabak ayır!"), P.toggleReact(s, k, enginar)));
  await deniz.flush();

  at(70);
  const aksam = await share(deniz, { text: "Bu akşam deniz çarşaf gibiydi.", days: 1, img: await picture(deniz, sunset, 1) }, me, cem, ece);
  await Promise.all([like(aksam, cem, ece), comment(cem, aksam, "Yelkenlideki kim?")]);
  await comment(deniz, aksam, "Selam verdi, adını söylemedi.", "Yelkenlideki");
  at(64);
  await comment(ece, aksam, "Bu pembenin sırrını çıkaracağım.");
  at(55);
  await follow(selin, me);

  at(42);
  await write(me, deniz, "Fotoğraf çok güzel, neresi orası?");
  at(38);
  await write(deniz, me, "Bizim koy! Yarın akşam yine gideceğiz, gelsene.");
  await write(deniz, me, "", await picture(deniz, sunset, 30));
  at(33);
  const fincanlar = await askFor(me, ece, "El yapımı", "Anneme hediye, iki tane istiyorum. Mavi olabilir mi?");
  await step(ece, me, fincanlar, "say", { text: "Olur, mavi sırrım bu hafta fırına giriyor." });
  await step(ece, me, fincanlar, "offer", { terms: {
    work: "İki kahve fincanı, mavi sır. Altlarına “Annem” yazılacak. Kargo dahil.", price: "700 TL", due: new Date(realNow() + 9 * S.DAY).toISOString().slice(0, 10),
    plan: "after", fixes: 1, how: `${IBAN} Ece (örnek hesap)`,
  } });
  await askFor(cem, me, "Tek sayfalık", "Nakliye işim için bir sayfa lazım. Telefon ve fiyatlar görünse yeter.");
  at(20);
  await join(onur, me, mutfak);
  at(12);
  await write(cem, me, "Yeni eve ne zaman geliyorsun?");
  await write(cem, me, "", await picture(cem, sunset, 30), true);

  // İki istek: biri gerçek, biri arkadaşının adını kullanan yabancı
  at(3);
  const guests = await Promise.all([person("Mert"), person("Deniz")]);
  for (const g of guests) {
    await g.mutate((s, k) => F.follow(s, k, S.myDoor(me.state, me.keys), { welcome: true }));
    await g.flush();
  }
  await Promise.all([crowd(ada, 212), crowd(ece, 34)]);
  for (const [id, n] of [[masal, 41], [kedi, 96], [raf, 58], [yarim, 73], [firin, 27]] as const) cheer(id, n);
  const friends = [deniz, cem, ece, selin, ada, kaan, onur, ...guests];
  await Promise.all([me, ...friends].map((c) => c.sync()));
  Date.now = realNow;
  return { me, backup, friends };
}

/** Süren işte örnek arkadaşın sıradaki adımı. */
export function answerOrder(c: Client, id: string, o: J.Order) {
  const d = J.dealOf(c.state, id);
  const step = (t: J.StepKind, x?: Parameters<typeof J.addStep>[4]) => c.mutate((s, k) => J.addStep(s, k, id, t, x));
  if (o.selling) {
    if (d.paid) return step("got", { re: d.paid[0] });
    if (d.stage === "asked") {
      const job = S.get(c.state.jobs, o.job);
      return step("offer", { terms: { work: job?.text ?? o.title, price: job?.price ?? "Konuşuruz", due: "", plan: "after", fixes: 1, how: `${IBAN} (örnek hesap)` } });
    }
    if (d.stage === "working") return step("give", { text: "Hazır! Bir bak, eksik varsa düzeltirim." });
    return undefined;
  }
  if (d.stage === "offered") return step("yes", { re: d.offer![0] });
  if (d.stage === "given") return step("done", { re: d.give![0] });
  if (d.stage === "done" && !d.ref) return step("ref", { text: "Hızlı ve temiz iş çıkardı, yine gelirim." });
  return undefined;
}
