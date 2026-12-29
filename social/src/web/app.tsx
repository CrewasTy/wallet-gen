import { render } from "preact";
import { useEffect, useErrorBoundary, useLayoutEffect, useMemo, useState } from "preact/hooks";
import type { Client } from "../client";
import { friends } from "../follow";
import { waitingOrders } from "../jobs";
import type { Person } from "../page";
import * as S from "../state";
import { WalletNet } from "../wallet";
import { clearAlerts, renewAlerts } from "./alerts";
import { Chat, Chats } from "./chats";
import { Feed } from "./feed";
import { Gate } from "./gate";
import { GroupsTab, todo } from "./groups-view";
import { JobsTab } from "./jobs-view";
import { link } from "./link";
import { Wall, applyTheme } from "./look";
import { Album, Media } from "./media";
import { NewsPage, newsCount } from "./news";
import { People } from "./people";
import { usePlaces } from "./places";
import { PostPage } from "./post";
import { ProfileTab } from "./profile";
import { Settings } from "./settings";
import { Avatar, Icon, OpenNews, toTop } from "./ui";
import { WalletView } from "./wallet-view";

const POLL = 4000;
/** Sekme arkadayken; başlıktaki sayı güncel kalsın yeter. */
const POLL_AWAY = 60_000;
/** Bu kadar süre dokunulmazsa başında kimse yok sayılır. */
const AWAY = 3 * 60_000;
const PAYMENT_POLL = 15_000;
const net = new WalletNet();

export type Tab = "feed" | "news" | "groups" | "jobs" | "chats" | "profile" | "people" | "post" | "wallet" | "settings";
type Place = [Tab, string?];
export type Go = (...place: Place) => void;
export interface Props {
  c: Client;
  s: S.State;
  go: Go;
  /** Bulunulan sayfanın yerine geçer; kaydedilen forma geri tuşuyla dönülmesin diye. */
  swap: Go;
  /** Gelinen sayfaya döner; oturum bu sayfada başladıysa verilen üst sayfaya geçer. */
  back: Go;
  /** Kişinin profilini açar. Kendimizsek kendi profilimiz açılır. */
  visit: (who: Person) => void;
}

function App({ initial = null }: { initial?: Client | null }) {
  const [client, setClient] = useState<Client | null>(initial);
  const [covered, setCovered] = useState(false);

  // Pencere odağı kaybedince ya da uygulama arka plana geçince perde iner.
  useEffect(() => {
    const update = () => setCovered(document.hidden || !document.hasFocus());
    const lift = () => setCovered(false);
    const events = ["blur", "focus"] as const;
    events.forEach((e) => addEventListener(e, update));
    addEventListener("pointerdown", lift);
    document.addEventListener("visibilitychange", update);
    return () => {
      events.forEach((e) => removeEventListener(e, update));
      removeEventListener("pointerdown", lift);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  // Giriş ekranı kaydırılmışsa hesap ortasından değil başından açılsın.
  useLayoutEffect(() => scrollTo(0, 0), [client]);

  const lock = () => {
    client?.close();
    setClient(null);
  };
  return (
    <>
      {client ? <Home key={client.keys.id} c={client} lock={lock} /> : <Gate onOpen={setClient} />}
      {client && <div class={`drape cover ${covered ? "down" : ""}`} aria-hidden="true" />}
    </>
  );
}

/** Beklenmedik bir hata bütün uygulamayı değil, yalnızca açık sayfayı kapatsın. */
function Safe({ children, leave }: { children: preact.ComponentChildren; leave: () => void }) {
  const [error, reset] = useErrorBoundary();
  if (!error) return <>{children}</>;
  return (
    <div class="empty">
      <h2>Bu sayfa açılamadı</h2>
      <p>Bir şey ters gitti. Kayıtların yerinde duruyor.</p>
      <button type="button" class="primary" onClick={() => (leave(), reset())}>Başka sayfaya geç</button>
    </div>
  );
}

/** Bağlantıyla gelindiyse açılacak sayfa. */
function arrival(c: Client): Place | undefined {
  if (link.is("grup")) return ["groups"];
  if (link.is("ekle")) return ["people", "add"];
  const target = link.profile();
  link.use("profil");
  if (!target) return;
  c.meet({ id: target.sign, name: "", page: target.page });
  return ["profile", target.sign];
}

function Home({ c, lock }: { c: Client; lock: () => void }) {
  const [, redraw] = useState(0);
  const [online, setOnline] = useState(true);
  const places = usePlaces<Place>(() => arrival(c) ?? ["feed"], ["feed"]);
  const [tab, id] = places.place;
  const go: Go = (...place) => places.go(place);
  const swap: Go = (...place) => places.swap(place);
  const back: Go = (...parent) => places.back(parent);
  const visit = (who: Person) => {
    if (who.id === c.keys.id) return go("profile");
    c.meet(who);
    go("profile", who.id);
  };
  const media = useMemo<Media>(() => ({
    album: new Album((img) => c.fetchImage(img)),
    face: (x) => (x === c.keys.id ? c.state.face.photo : (S.get(c.state.contacts, x)?.photo ?? c.pages.get(x)?.photo ?? c.met.get(x)?.photo)),
  }), [c]);
  useEffect(() => () => media.album.close(), [media]);
  const { theme } = c.state.look;
  useLayoutEffect(() => applyTheme(theme), [theme]);

  useEffect(() => {
    c.onChange = () => redraw((n) => n + 1);
    c.onStatus = setOnline;
    let last = Date.now();
    let paid = 0;
    let synced = 0;
    let stop = false;
    let busy = false;
    let left = false;
    let timer: ReturnType<typeof setTimeout>;
    /** Süre dolduysa kilitler; dönüşte ilk dokunuş süreyi yenileyemesin diye her olayda bakılır. */
    const idle = () => {
      const over = Date.now() - last > c.state.privacy.lockMinutes * 60_000;
      if (over) lock();
      return over;
    };
    const loop = async () => {
      if (busy || idle()) return;
      busy = true;
      clearTimeout(timer);
      // Başında kimse yokken seyrek bakılır; bildirim ancak o zaman gelir.
      const here = !document.hidden && !left && Date.now() - last < AWAY;
      if (here || Date.now() - synced > POLL_AWAY) {
        synced = Date.now();
        await c.sync(here).catch(() => {});
        if (here) await c.active().catch(() => {});
        if (Date.now() - paid > PAYMENT_POLL) {
          paid = Date.now();
          await c.checkPayments((p, h, t, sig) => net.verify(p, h, t, sig)).catch(() => {});
        }
      }
      redraw((n) => n + 1); // göreli zamanlar
      busy = false;
      if (!stop) timer = setTimeout(loop, POLL);
    };
    void loop();
    // Uygulamaya dönünce ya da bağlantı gelince sıradaki turu beklemeden bakılır.
    const wake = () => {
      if (document.hidden || idle()) return;
      left = false;
      last = Date.now();
      void loop();
      void clearAlerts().catch(() => {});
    };
    const leave = () => void (left = true);
    const touch = () => {
      if (left || Date.now() - last > AWAY) wake();
      else if (!idle()) last = Date.now();
    };
    const move = () => void (left || touch());
    void renewAlerts(c).catch(() => {});
    void clearAlerts().catch(() => {});
    const hash = () => {
      if (link.take()) go(...(arrival(c) ?? ["people", "add"]));
    };
    const events = ["pointerdown", "keydown", "scroll"] as const;
    events.forEach((e) => addEventListener(e, touch, { passive: true }));
    addEventListener("pointermove", move, { passive: true });
    addEventListener("focus", wake);
    addEventListener("blur", leave);
    document.addEventListener("visibilitychange", wake);
    addEventListener("online", wake);
    addEventListener("hashchange", hash);
    return () => {
      stop = true;
      clearTimeout(timer);
      events.forEach((e) => removeEventListener(e, touch));
      removeEventListener("pointermove", move);
      removeEventListener("focus", wake);
      removeEventListener("blur", leave);
      document.removeEventListener("visibilitychange", wake);
      removeEventListener("online", wake);
      removeEventListener("hashchange", hash);
    };
  }, [c]);

  const s = c.state;
  const p: Props = { c, s, go, swap, back, visit };
  const moves = newsCount(s);
  const mail = friends(s).reduce((n, [f]) => n + S.unread(s, f), 0);
  const groups = S.live(s.groups).reduce((n, [g, x]) => n + todo(s, g, x), 0);
  const orders = waitingOrders(s);
  // Sekmede ve ana ekran simgesinde yalnızca sayı görünür, ne olduğu değil.
  const news = mail + moves + groups + orders;
  useEffect(() => {
    document.title = news ? `(${news}) Perde` : "Perde";
    void (news ? navigator.setAppBadge?.(news) : navigator.clearAppBadge?.())?.catch(() => {});
  }, [news]);
  useEffect(() => () => {
    document.title = "Perde";
    void navigator.clearAppBadge?.().catch(() => {});
  }, []);
  // Arka plan kullanan üye, gruba girince grubun kapağını görür; düz zemin seçen düz kalır.
  const room = tab === "groups" && s.look.wall ? S.get(s.groups, id?.split(".").pop() ?? "") : undefined;
  const look = room ? { ...s.look, wall: room.cover, photo: room.photo } : s.look;
  const mine = tab === "people" || (tab === "profile" && (!id || id === "edit" || id === "seen"));
  const item = (t: Tab, icon: Parameters<typeof Icon>[0]["name"], label: string, n = 0) => (
    <button
      type="button" class={t === "news" || t === "wallet" || t === "settings" ? "desk-only" : ""}
      aria-current={(t === "profile" ? mine : tab === t) ? "page" : undefined} onClick={() => (tab === t && !id ? toTop() : go(t))}
    >
      {t === "profile" ? <Avatar id={c.keys.id} name={s.me.name} size={24} /> : <Icon name={icon} />}
      <span>{label}</span>
      {n > 0 && <span class="badge" aria-label={`${n} yeni`}>{n}</span>}
    </button>
  );
  return (
    <Media.Provider value={media}>
    <OpenNews.Provider value={{ n: moves, open: () => go("news") }}>
    <div class={`shell ${s.look.wall ? "walled" : ""}`}>
      <Wall key={look.wall} look={look} />
      <nav aria-label="Bölümler">
        <p class="wordmark">Perde</p>
        {item("feed", "home", "Akış")}
        {item("news", "bell", "Hareketler", moves)}
        {item("groups", "group", "Gruplar", groups)}
        {item("jobs", "work", "İşler", orders)}
        {item("chats", "chat", "Mesajlar", mail)}
        {item("profile", "people", "Profil")}
        {item("wallet", "wallet", "Cüzdan")}
        {item("settings", "gear", "Ayarlar")}
      </nav>
      <main>
        {!online && <p class="note" role="status">Sunucuya ulaşılamıyor. Bağlantı gelince kaldığı yerden devam eder.</p>}
        <Safe key={`${tab}.${id}`} leave={() => go(tab === "feed" ? "chats" : "feed")}>
          {tab === "feed" && <Feed {...p} />}
          {tab === "groups" && <GroupsTab {...p} id={id} />}
          {tab === "jobs" && <JobsTab {...p} id={id} />}
          {tab === "chats" && (id ? <Chat {...p} peer={id} /> : <Chats {...p} />)}
          {tab === "news" && <NewsPage {...p} />}
          {tab === "profile" && <ProfileTab {...p} id={id} />}
          {tab === "post" && <PostPage {...p} id={id!} />}
          {tab === "people" && <People {...p} id={id} />}
          {tab === "wallet" && <WalletView {...p} />}
          {tab === "settings" && <Settings {...p} id={id} lock={lock} />}
        </Safe>
      </main>
    </div>
    </OpenNews.Provider>
    </Media.Provider>
  );
}

export const start = (initial?: Client) => {
  applyTheme();
  render(<App initial={initial} />, document.getElementById("app")!);
};
