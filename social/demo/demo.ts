// Kurulumsuz önizleme: örnek hesaplar, bellek içi sunucu ve gerçek uygulama arayüzü.
import { render } from "preact";
import type { Client } from "../src/client";
import { createPhrase, deviceBox } from "../src/crypto";
import * as F from "../src/follow";
import * as G from "../src/groups";
import * as P from "../src/posts";
import * as S from "../src/state";
import { storeWallet } from "../src/wallet";
import { start } from "../src/web/app";
import { saveDevice } from "../src/web/gate";
import { isMined } from "./nodes";
import { PASSWORD, answerOrder, seed } from "./samples";
import { demoFetch, remember } from "./server";

globalThis.fetch = demoFetch as typeof fetch;

const mem = new Map<string, string>();
Object.defineProperty(window, "localStorage", {
  value: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  },
});

const ANSWERS = ["Süper, haberleşiriz!", "Bence de.", "Akşam ararım, uzun hikâye.", "Tamamdır."];
const COMMENTS = ["Eline sağlık!", "Bunu beklemiyordum, çok iyi.", "Aynen öyle.", "Günüm güzelleşti."];
const REPLIES = ["Görüşünce anlatırım!", "Sen yazınca fark ettim.", "Bunu konuşalım, uzun hikâye."];
/** Sıradaki söz; bitince başa döner. */
const next = (list: string[]) => list[list.push(list.shift()!) - 1]!;

/** Örnek arkadaşlar isteği onaylar, yazılanı yanıtlar, yeni paylaşımları beğenir; ilk gören bir de yorum yazar. */
function liven(friends: Client[]) {
  const seen = new Set(friends.flatMap((f) => [f.state.dms, f.state.posts, f.state.news].flatMap((map) => Object.keys(map).map((id) => `${f.keys.id}.${id}`))));
  /** `f` bunu ilk kez mi görüyor. */
  const first = (f: Client, id: string) => !seen.has(`${f.keys.id}.${id}`) && !!seen.add(`${f.keys.id}.${id}`);
  const told = new Set<string>();
  const live = async (f: Client) => {
    await f.sync();
    for (const [id] of F.asking(f.state)) await f.mutate((s) => F.approve(s, id));
    for (const [id, d] of S.live(f.state.dms)) {
      if (d.mine || !first(f, id)) continue;
      await f.mutate((s) => S.markRead(s, d.peer));
      await f.mutate((s) => S.sendDm(s, d.peer, next(ANSWERS)));
    }
    for (const [id, p] of S.live(f.state.posts)) {
      if (p.mine || !first(f, id)) continue;
      const ref = f.refOf(p.from);
      if (p.group || !ref) await f.mutate((s, k) => P.toggleReact(s, k, id));
      else {
        await f.like(id, p, ref);
        if (!told.has(id) && told.add(id)) await f.say(id, p, ref, next(COMMENTS));
      }
    }
    // Paylaşımına yazılan yorumu yanıtlar.
    for (const [id, { t, post }] of S.live(f.state.news)) {
      const [p, ref] = [S.get(f.state.posts, post ?? ""), f.refOf(f.keys.id)!];
      if (t !== "say" || !p || !first(f, id)) continue;
      const say = (await f.talk(post!, p, ref, 50)).says.find((x) => id === `say.${x.id}`);
      if (say) await f.say(post!, p, ref, next(REPLIES), say);
    }
    for (const [id, o] of S.live(f.state.orders)) if (o.peer === me.keys.id) await answerOrder(f, id, o);
    for (const [id, j] of S.live(f.state.joins)) if (j.status === "wait" && j.note) await f.mutate((s, k) => G.approveJoin(s, k, id.split(".")[0]!, j.card.sign));
    await f.checkPayments(async (_price, hash) => isMined(hash) || null);
    await f.active();
  };
  const loop = async () => {
    for (const f of friends) await live(f).catch(() => {});
    setTimeout(loop, 2500);
  };
  void loop();
}

// Yeni sürüm yayımlanınca açık sayfa yeniden yüklenir; örnek hesapta gezen orada kalsın.
let touring = false;
const hot = (window as { claude?: { hot?: { snapshot(f: () => unknown): void; ready(f: (d: { touring?: boolean }) => void): void } } }).claude?.hot;
hot?.snapshot(() => ({ touring }));
const before = new Promise<{ touring?: boolean }>((r) => (hot ? hot.ready(r) : r({})));

const { me, backup, friends } = await seed();
const kept = await remember();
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
  saveDevice(deviceBox(backup));
  await storeWallet(createPhrase(15), PASSWORD, me.keys.vault);
  render(null, root);
  start(me);
  touring = true;
  enter.remove();
};
void before.then((d) => d?.touring && enter.click());
liven(friends);
