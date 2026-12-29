import { afterAll, expect, test } from "bun:test";
import type { Client } from "../src/client";
import { b64, signDetached, utf8 } from "../src/crypto";
import { exportData } from "../src/export";
import * as G from "../src/groups";
import * as J from "../src/jobs";
import * as F from "../src/follow";
import * as P from "../src/posts";
import * as S from "../src/state";
import { breakUp, settle, texts, world } from "./world";

const { srv, user, befriend, forge, dump } = await world();
afterAll(() => srv.stop());

const DRAFT: J.JobDraft = { title: "Logo tasarımı", text: "Üç taslak, iki düzeltme.", price: "3.000 TL", days: 7, fans: true, groups: [] };
const TERMS: J.Terms = { work: "Kahve dükkânı logosu", price: "3.000 TL", due: "2027-01-14", plan: "half", fixes: 2, how: "TR00 0000 Ada" };
const put = (c: Client, o: Partial<J.JobDraft> = {}, id?: string) => c.mutate((s, k) => J.saveJob(s, k, { ...DRAFT, ...o }, id));
const seen = (c: Client) => J.shelf(c.state).map(([, j]) => j.title).sort();
const step = (c: Client, order: string, t: J.StepKind, o?: Parameters<typeof J.addStep>[4]) => c.mutate((s, k) => J.addStep(s, k, order, t, o));
const stage = (c: Client, order: string) => J.dealOf(c.state, order).stage;
const group = async (owner: Client, o: Partial<G.GroupDraft>, ...members: Client[]) => {
  const id = await owner.mutate((s, k) => G.createGroup(s, k, { name: "Mahalle", about: "", rule: { kind: "free" }, ...o }));
  for (const m of members) await enter(owner, id, m);
  return id;
};
const enter = async (owner: Client, id: string, m: Client) => {
  const target = G.decodeGroupLink(G.groupLink(owner.state, owner.keys, id));
  await m.mutate((s, k) => G.askToJoin(s, k, target));
  await settle(m, owner);
};

test("vitrin yalnızca seçilenlere gider, yeni gelene ve çıkana göre güncellenir", async () => {
  const [ada, bora, cem, dila] = await Promise.all([user("Ada"), user("Bora"), user("Cem"), user("Dila")]);
  await befriend(ada, bora);
  const g = await group(ada, {}, cem);
  const logo = await put(ada);
  const site = await put(ada, { title: "Site kurulumu", fans: false, groups: [g] });
  await settle(ada, bora, cem);
  expect(seen(bora)).toEqual(["Logo tasarımı"]);
  expect(seen(cem)).toEqual(["Site kurulumu"]);

  // Sonradan gelen arkadaş ve üye de görür
  await befriend(ada, dila);
  await settle(ada, dila);
  expect(seen(dila)).toEqual(["Logo tasarımı"]);
  await enter(ada, g, dila);
  await settle(ada, dila);
  expect(seen(dila)).toEqual(["Logo tasarımı", "Site kurulumu"]);

  // Düzenleme, kişileri daraltma ve kaldırma karşıya yansır
  await put(ada, { title: "Logo ve kartvizit" }, logo);
  await put(ada, { title: "Site kurulumu", fans: true }, site);
  await settle(ada, bora, cem, dila);
  expect(seen(bora)).toEqual(["Logo ve kartvizit", "Site kurulumu"]);
  expect(seen(cem)).toEqual([]);
  await ada.mutate((s) => J.dropJob(s, logo));
  await settle(ada, bora);
  expect(seen(bora)).toEqual(["Site kurulumu"]);

  // Arkadaşlık bitince vitrin de kapanır
  await bora.mutate((s) => breakUp(s, ada.keys.id));
  expect(seen(bora)).toEqual([]);
  await settle(bora, ada);
  expect(S.live(bora.state.jobs)).toHaveLength(0);
  expect(dump()).not.toContain("Site kurulumu");
  await expect(put(ada, { fans: false })).rejects.toThrow("Kimlerin");
  await expect(put(ada, { price: " " })).rejects.toThrow("ücret");
});

test("bağlantı yokken değiştirilen vitrin herkese son haliyle ulaşır", async () => {
  const [ada, bora, cem] = await Promise.all([user("Ada"), user("Bora"), user("Cem")]);
  await befriend(ada, bora);
  const g = await group(ada, {}, cem);
  await settle(ada, bora, cem);
  ada.flush = async () => {};
  const job = await put(ada);
  await put(ada, { fans: false, groups: [g] }, job);
  await put(ada, { title: "Son hali" }, job);
  delete (ada as Partial<Client>).flush;
  await settle(ada, bora, cem);
  expect([seen(bora), seen(cem)]).toEqual([["Son hali"], []]);
});

test("iş baştan sona: teklif, değişiklik, ödeme, düzeltme, onay ve referans iki tarafta aynı", async () => {
  const [ada, bora, cem] = await Promise.all([user("Ada"), user("Bora"), user("Cem")]);
  for (const f of [bora, cem]) await befriend(ada, f);
  await befriend(bora, cem);
  const job = await put(ada);
  await settle(ada, bora, cem);
  const o = await bora.mutate((s) => J.askFor(s, job, "Dükkânım için logo lazım."));
  const both = async (want: J.Stage) => {
    await settle(bora, ada);
    expect([stage(ada, o), stage(bora, o)]).toEqual([want, want]);
    expect(J.dealOf(ada.state, o).steps.map(([id, x]) => [id, x.t])).toEqual(J.dealOf(bora.state, o).steps.map(([id, x]) => [id, x.t]));
  };
  await both("asked");
  expect(J.freshSteps(ada.state, o)).toBe(1);
  await ada.mutate((s) => S.markSeen(s, o));
  expect(J.waitingOrders(ada.state)).toBe(0);
  expect(ada.state.orders[o]).toMatchObject({ selling: true, name: "Bora", title: "Logo tasarımı" });

  // Rolü olmayan adımı atamaz
  await expect(step(bora, o, "offer", { terms: TERMS })).rejects.toThrow("sana ait değil");
  await expect(step(ada, o, "yes")).rejects.toThrow("sana ait değil");

  const first = await step(ada, o, "offer", { terms: { ...TERMS, price: "5.000 TL" } });
  await both("offered");
  await step(bora, o, "no", { re: first, text: "Bütçem 3.000" });
  await both("asked");
  const second = await step(ada, o, "offer", { terms: TERMS });
  await settle(ada, bora);
  await step(bora, o, "yes", { re: second });
  await both("working");
  expect(J.dealOf(bora.state, o).agreed![1].terms).toEqual(TERMS);

  // Anlaşmadan sonra değişiklik önerilir; reddedilince eskisi geçerli kalır
  const third = await step(ada, o, "offer", { terms: { ...TERMS, price: "3.500 TL" } });
  await both("offered");
  await step(bora, o, "no", { re: third });
  await both("working");
  expect(J.dealOf(ada.state, o).agreed![1].terms!.price).toBe("3.000 TL");

  const paid = await step(bora, o, "paid", { text: "1.500 TL" });
  await settle(bora, ada);
  expect(J.dealOf(ada.state, o).paid![0]).toBe(paid);
  await step(ada, o, "got", { re: paid });
  await settle(ada, bora);
  expect(J.dealOf(bora.state, o).paid).toBeUndefined();

  const give = await step(ada, o, "give", { text: "Üç taslak hazır" });
  await both("given");
  await step(bora, o, "fix", { re: give, text: "Yazı biraz büyüsün" });
  await both("working");
  const again = await step(ada, o, "give");
  await settle(ada, bora);
  await step(bora, o, "done", { re: again });
  await both("done");

  // Referansı yalnızca müşteri yazar, satan gösterirse vitrinde imzasıyla durur
  const ref = await step(bora, o, "ref", { text: "Tam istediğim gibi oldu." });
  await settle(bora, ada, cem);
  expect(cem.state.jobs[job]!.refs).toEqual([]);
  await ada.mutate((s) => J.showRef(s, ref, true));
  await settle(ada, cem);
  expect(cem.state.jobs[job]!.refs).toMatchObject([{ by: bora.keys.id, title: "Logo tasarımı", text: "Tam istediğim gibi oldu." }]);
  await ada.mutate((s) => J.showRef(s, ref, false));
  await settle(ada, cem);
  expect(cem.state.jobs[job]!.refs).toEqual([]);

  const file = JSON.stringify(exportData(bora.state, bora.keys.id));
  expect(file).toContain("Dükkânım için logo lazım.");
  expect(file).not.toContain("Üç taslak hazır");
});

test("uydurma referans, çalınmış iş kimliği ve yetkisiz adım kabul edilmez", async () => {
  const [ada, bora, cem] = await Promise.all([user("Ada"), user("Bora"), user("Cem")]);
  for (const f of [bora, cem]) await befriend(ada, f);
  const job = await put(ada);
  await settle(ada, bora, cem);
  const o = await bora.mutate((s) => J.askFor(s, job, "Logo"));
  await settle(bora, ada);

  const at = Date.now();
  const sign = (c: Client, seller: string, text: string) => b64(signDetached(utf8(JSON.stringify(["perde-referans-v1", seller, at, "Logo", text])), c.keys.sign.secretKey));
  const own = { by: ada.keys.id, at, title: "Logo", text: "Harika", sig: sign(ada, ada.keys.id, "Harika") };
  const edited = { by: cem.keys.id, at, title: "Logo", text: "Harika", sig: sign(cem, ada.keys.id, "Fena") };
  const good = { by: cem.keys.id, at, title: "Logo", text: "Harika", sig: sign(cem, ada.keys.id, "Harika") };
  // Yorumun kötü ilk satırı başlığa kaydırılamaz
  const shifted = { by: cem.keys.id, at, title: "Logo\nGeç geldi.", text: "Ama güzel.", sig: sign(cem, ada.keys.id, "Geç geldi.\nAma güzel.") };
  await forge(ada, bora, "job", { j: job, rev: 9, ...DRAFT, refs: [own, edited, shifted, good] });
  await settle(ada, bora);
  expect(bora.state.jobs[job]!.refs).toEqual([good]);

  // Cem, Ada'nın işini değiştiremez, kaldıramaz ve Bora ile Ada'nın anlaşmasına karışamaz
  await forge(cem, ada, "job", { j: job, rev: 99, ...DRAFT, title: "Ele geçirildi" });
  await forge(cem, ada, "jobdel", { j: job });
  await forge(cem, ada, "jstep", { o, t: "end" });
  await forge(bora, ada, "jstep", { o, t: "got", re: o });
  await forge(bora, ada, "jstep", { o, t: "yes", re: "x".repeat(22) });
  await settle(cem, bora, ada);
  expect(ada.state.jobs[job]!.title).toBe("Logo tasarımı");
  expect(J.dealOf(ada.state, o).steps).toHaveLength(1);

  // Olmayan bir tarih karşı tarafın sayfasını bozamaz
  await forge(ada, bora, "jstep", { o, t: "offer", terms: { work: "Logo", price: "1", due: "9999-99-99" } });
  await settle(ada, bora);
  expect(J.dealOf(bora.state, o).offer![1].terms!.due).toBe("");
});

test("arkadaş olmayan grup üyesiyle iş, grup bitse de tamamlanır", async () => {
  const [ada, bora, cem] = await Promise.all([user("Ada"), user("Bora"), user("Cem")]);
  const g = await group(ada, {}, bora, cem);
  await settle(ada, bora, cem);
  const job = await put(bora, { fans: false, groups: [g] });
  await settle(bora, ada, cem);
  const o = await cem.mutate((s) => J.askFor(s, job, "Bana da"));
  await settle(cem, bora);
  expect(bora.state.orders[o]!.name).toBe("Cem");

  // Kurallara uymayan işi grubun sahibi kaldırır; süren iş etkilenmez
  await ada.mutate((s, k) => J.dropFromGroup(s, k, job, g));
  await settle(ada, bora, cem);
  expect(seen(cem)).toEqual([]);
  expect(bora.state.jobs[job]!.groups).toEqual([]);
  await ada.mutate((s, k) => G.leaveGroup(s, k, g));
  await settle(ada, bora, cem);
  await cem.mutate(F.renewLinks);
  await settle(cem, bora);
  const offer = await step(bora, o, "offer", { terms: TERMS });
  await settle(bora, cem);
  await step(cem, o, "yes", { re: offer });
  await settle(cem, bora);
  expect([stage(bora, o), stage(cem, o)]).toEqual(["working", "working"]);

  // Kaydı silen taraf işi iptal eder; engelleyen de
  await bora.mutate((s, k) => J.dropOrder(s, k, o));
  await settle(bora, cem);
  expect(stage(cem, o)).toBe("ended");
  expect(S.live(bora.state.orders)).toHaveLength(0);
  await expect(step(cem, o, "say", { text: "Neden?" })).rejects.toThrow("kapandı");
});

test("kalkmış işe gelen istek bekletilmez, arkadaşlık biterken iş sürer, engelleyince kapanır", async () => {
  const [ada, bora] = await Promise.all([user("Ada"), user("Bora")]);
  await befriend(ada, bora);
  const job = await put(ada);
  const other = await put(ada, { title: "Afiş" });
  await settle(ada, bora);
  await ada.mutate((s) => J.dropJob(s, job));
  const late = await bora.mutate((s) => J.askFor(s, job, "Var mı?"));
  const o = await bora.mutate((s) => J.askFor(s, other, "Afiş lazım"));
  await settle(bora, ada, bora);
  expect(stage(bora, late)).toBe("ended");
  expect(J.dealOf(bora.state, late).steps.at(-1)![1].text).toContain("vitrinde değil");

  await ada.mutate((s) => breakUp(s, bora.keys.id));
  await settle(ada, bora);
  await step(bora, o, "say", { text: "Arkadaş değiliz ama iş sürüyor" });
  await settle(bora, ada);
  expect(J.dealOf(ada.state, o).steps.at(-1)![1].text).toContain("iş sürüyor");
  await ada.mutate((s, k) => F.block(s, k, bora.keys.id, "Bora"));
  await settle(ada, bora);
  expect(stage(bora, o)).toBe("ended");
  expect(S.live(ada.state.orders)).toHaveLength(0);
});

test("grup kapağı, sabit paylaşım ve sessize alma", async () => {
  const [ada, bora, cem] = await Promise.all([user("Ada"), user("Bora"), user("Cem")]);
  const g = await group(ada, { cover: "nar.12" }, bora);
  expect(bora.state.groups[g]).toMatchObject({ cover: "nar.12", total: 2 });
  const old = await ada.mutate((s, k) => P.addPost(s, k, { text: "Kurallar", group: g, days: 7 }));
  await ada.mutate((s, k) => G.pinPost(s, k, old, true));
  await ada.mutate((s, k) => P.addPost(s, k, { text: "Selam", group: g, days: 7 }));
  await settle(ada, bora);
  expect(bora.state.groups[g]!.pin).toBe(old);
  expect(S.freshIn(bora.state, bora.keys, g)).toBe(2);
  await bora.mutate((s) => (S.markSeen(s, g), S.setPref(s, g, { quiet: true })));
  expect(S.freshIn(bora.state, bora.keys, g)).toBe(0);
  expect(ada.state.prefs[g]).toBeUndefined();

  // Sonradan katılan, eskilerden yalnızca sabitleneni ilk tarihiyle görür; silinince ondan da kalkar
  await enter(ada, g, cem);
  expect(texts(cem)).toEqual(["Kurallar"]);
  expect(cem.state.posts[old]!.ts).toBe(ada.state.posts[old]!.ts);
  await ada.mutate((s, k) => P.deletePost(s, k, old, true));
  await settle(ada, cem);
  expect(texts(cem)).toEqual([]);

  // Üye kapağı ya da sabit paylaşımı değiştiremez; geçersiz kapak yerine gruba özgü ebru gelir
  await bora.mutate((s, k) => G.pinPost(s, k, old, true));
  await ada.mutate((s, k) => G.editGroup(s, k, g, { name: "Mahalle", about: "", rule: { kind: "free" }, cover: "javascript:1" }));
  await settle(ada, bora);
  expect(bora.state.groups[g]!.cover).toBe(ada.state.groups[g]!.cover);
  expect(bora.state.groups[g]!.cover).toMatch(/^[a-z]+\.\d+$/);
});

test("yalnızca sahibinin paylaştığı grupta üyeler birbirini görmez", async () => {
  const [ada, bora, cem] = await Promise.all([user("Ada"), user("Bora"), user("Cem")]);
  const g = await group(ada, { solo: true }, bora, cem);
  await settle(ada, bora, cem);
  expect(bora.state.groups[g]!.members.map((m) => m.name)).toEqual(["Ada", "Bora"]);
  expect(bora.state.groups[g]!.total).toBe(3);
  expect(JSON.stringify(bora.state)).not.toContain(cem.keys.id);

  const p = await ada.mutate((s, k) => P.addPost(s, k, { text: "Ders 1", group: g, days: 7 }));
  await settle(ada, bora, cem);
  expect([texts(bora), texts(cem)]).toEqual([["Ders 1"], ["Ders 1"]]);
  await bora.mutate((s, k) => P.addReply(s, k, p, "Sorum var"));
  await settle(bora, ada, cem);
  expect(S.live(ada.state.replies)).toHaveLength(1);
  expect(S.live(cem.state.replies)).toHaveLength(0);

  await expect(bora.mutate((s, k) => P.addPost(s, k, { text: "Ben de", group: g, days: 7 }))).rejects.toThrow("yalnızca sahibi");
  await bora.mutate((s) => S.queue(s, S.cardOf(s, ada.keys.id)!, "post", { text: "Zorla", exp: 0, group: g }));
  await settle(bora, ada);
  expect(texts(ada)).toEqual(["Ders 1"]);
  // Gizlilik sözü geri alınamaz
  await expect(ada.mutate((s, k) => G.editGroup(s, k, g, { name: "Mahalle", about: "", rule: { kind: "free" } }))).rejects.toThrow("geri alınamaz");
});

test("açık grup sahibine özel gruba çevrilince eski paylaşımlar silinmez", async () => {
  const [ada, bora, cem] = await Promise.all([user("Ada"), user("Bora"), user("Cem")]);
  const g = await group(ada, {}, bora, cem);
  await settle(ada, bora, cem);
  await cem.mutate((s, k) => P.addPost(s, k, { text: "Merhaba", group: g, days: 7 }));
  await settle(cem, ada, bora);
  await ada.mutate((s, k) => G.editGroup(s, k, g, { name: "Mahalle", about: "", rule: { kind: "free" }, solo: true }));
  await settle(ada, bora);
  expect(texts(bora)).toEqual(["Merhaba"]);
  expect(bora.state.groups[g]!.members).toHaveLength(2);
});

test("havale ile giriş: bilgiyi gören öder, sahibi onaylar", async () => {
  const [ada, bora, cem] = await Promise.all([user("Ada"), user("Bora"), user("Cem")]);
  const rule: G.Rule = { kind: "fee", price: "100 TL", how: "TR00 0000 Ada" };
  await expect(group(ada, { rule: { ...rule, how: "" } })).rejects.toThrow("nasıl ödeneceğini");
  const g = await group(ada, { rule }, bora, cem);
  expect(bora.state.groups[g]).toMatchObject({ status: "offer", rule });
  for (const f of [bora, cem]) await f.mutate((s) => G.tellPaid(s, g, "Bora adına"));
  await settle(bora, cem, ada);
  expect(bora.state.groups[g]!.status).toBe("paying");
  expect(ada.state.joins[`${g}.${bora.keys.id}`]).toMatchObject({ status: "wait", note: "Bora adına" });
  await ada.mutate((s, k) => (G.approveJoin(s, k, g, bora.keys.id), G.rejectJoin(s, g, cem.keys.id, "pay")));
  await settle(ada, bora, cem);
  expect(bora.state.groups[g]!.status).toBe("member");
  expect(cem.state.groups[g]).toMatchObject({ status: "closed", reason: "pay" });
});
