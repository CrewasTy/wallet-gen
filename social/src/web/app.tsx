import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { Client } from "../client";
import * as S from "../state";
import { WalletNet } from "../wallet";
import { Chat, Chats } from "./chats";
import { Feed } from "./feed";
import { Gate } from "./gate";
import { GroupPage, Groups } from "./groups-view";
import { link } from "./link";
import { People } from "./people";
import { Settings } from "./settings";
import { Icon } from "./ui";
import { WalletView } from "./wallet-view";

const POLL = 4000;
const PAYMENT_POLL = 15_000;
const net = new WalletNet();

export type Tab = "feed" | "groups" | "chats" | "people" | "wallet" | "settings";
export type Go = (tab: Tab, id?: string) => void;
export interface Props {
  c: Client;
  s: S.State;
  go: Go;
}

function App({ initial = null }: { initial?: Client | null }) {
  const [client, setClient] = useState<Client | null>(initial);
  const [covered, setCovered] = useState(false);

  // Pencere odağı kaybedince ya da uygulama arka plana geçince perde iner.
  useEffect(() => {
    const update = () => setCovered(document.hidden || !document.hasFocus());
    const events = ["blur", "focus"] as const;
    events.forEach((e) => addEventListener(e, update));
    document.addEventListener("visibilitychange", update);
    return () => {
      events.forEach((e) => removeEventListener(e, update));
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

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

function Home({ c, lock }: { c: Client; lock: () => void }) {
  const [, redraw] = useState(0);
  const [online, setOnline] = useState(true);
  const [[tab, id], setPlace] = useState<[Tab, string?]>([link.target() ?? "feed"]);
  const go: Go = (t, i) => {
    setPlace([t, i]);
    scrollTo(0, 0);
  };

  useEffect(() => {
    c.onChange = () => redraw((n) => n + 1);
    c.onStatus = setOnline;
    let last = Date.now();
    let paid = 0;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      if (Date.now() - last > c.state.privacy.lockMinutes * 60_000) return lock();
      if (!document.hidden) {
        await c.sync().catch(() => {});
        if (document.hasFocus()) await c.active().catch(() => {});
        if (Date.now() - paid > PAYMENT_POLL) {
          paid = Date.now();
          await c.checkPayments((p, h, t, sig) => net.verify(p, h, t, sig)).catch(() => {});
        }
      }
      redraw((n) => n + 1); // göreli zamanlar
      if (!stop) timer = setTimeout(loop, POLL);
    };
    void loop();
    const touch = () => (last = Date.now());
    const hash = () => {
      if (link.take()) go(link.target()!);
    };
    const events = ["pointerdown", "keydown", "scroll"] as const;
    events.forEach((e) => addEventListener(e, touch, { passive: true }));
    addEventListener("hashchange", hash);
    return () => {
      stop = true;
      clearTimeout(timer);
      events.forEach((e) => removeEventListener(e, touch));
      removeEventListener("hashchange", hash);
    };
  }, [c]);

  const s = c.state;
  const p: Props = { c, s, go };
  const requests = S.live(s.contacts).filter(([, x]) => x.status === "incoming").length;
  const mail = S.friends(s).reduce((n, [f]) => n + S.unread(s, f), 0);
  const groups = S.live(s.groups).filter(([, g]) => g.status === "invited").length +
    S.live(s.joins).filter(([key, j]) => j.status === "wait" && S.get(s.groups, key.split(".")[0]!)?.status === "owner").length;
  const item = (t: Tab, icon: Parameters<typeof Icon>[0]["name"], label: string, n = 0) => (
    <button type="button" aria-current={tab === t || (t === "chats" && tab === "people") ? "page" : undefined} onClick={() => go(t)}>
      <Icon name={icon} />
      <span>{label}</span>
      {n > 0 && <span class="badge" aria-label={`${n} yeni`}>{n}</span>}
    </button>
  );
  return (
    <div class="shell">
      <nav aria-label="Bölümler">
        <p class="wordmark">Perde</p>
        {item("feed", "home", "Akış")}
        {item("groups", "group", "Gruplar", groups)}
        {item("chats", "chat", "Mesajlar", mail + requests)}
        {item("wallet", "wallet", "Cüzdan")}
        {item("settings", "gear", "Ayarlar")}
      </nav>
      <main>
        {!online && <p class="note" role="status">Sunucuya ulaşılamıyor. Bağlantı gelince kaldığı yerden devam eder.</p>}
        {tab === "feed" && <Feed {...p} />}
        {tab === "groups" && (id ? <GroupPage key={id} {...p} id={id} /> : <Groups {...p} />)}
        {tab === "chats" && (id ? <Chat key={id} {...p} peer={id} /> : <Chats {...p} />)}
        {tab === "people" && <People {...p} />}
        {tab === "wallet" && <WalletView c={c} />}
        {tab === "settings" && <Settings {...p} lock={lock} />}
      </main>
    </div>
  );
}

export const start = (initial?: Client) => render(<App initial={initial} />, document.getElementById("app")!);
