// Uygulama kapalıyken haber verme. Bildirimde ne ad ne içerik vardır; bunları sunucu da bilmez.
import { useEffect, useState } from "preact/hooks";
import type { Client } from "../client";
import { unb64 } from "../crypto";
import { skipBell } from "../state";
import type { Props } from "./app";
import { isInstalled } from "./install";
import { useConfig } from "./notice";
import type { Sub } from "./settings";
import { ErrorLine, Icon, Page, useTask } from "./ui";

const able = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const registered = async () => (able() ? navigator.serviceWorker.getRegistration() : undefined);
const subscription = async () => (await registered())?.pushManager.getSubscription();

async function turnOn(c: Client, key: string) {
  if ((await Notification.requestPermission()) !== "granted")
    throw new Error("Bildirime izin verilmedi. Fikrini değiştirirsen tarayıcının ya da telefonunun ayarlarından Perde'ye izin ver.");
  await navigator.serviceWorker.register("/sw.js");
  const { pushManager } = await navigator.serviceWorker.ready;
  await (await pushManager.getSubscription())?.unsubscribe();
  const sub = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64(key) as BufferSource }).catch(() => {
    throw new Error("Tarayıcının bildirim servisine ulaşılamadı. Bazı tarayıcılarda bu servis kapalı gelir.");
  });
  await c.setAlerts(sub.endpoint, true).catch(async (e) => {
    await sub.unsubscribe();
    throw e;
  });
}

async function turnOff(c: Client) {
  const sub = await subscription();
  if (!sub) return;
  await c.setAlerts(sub.endpoint, false);
  await sub.unsubscribe();
}

/** Uygulama açılınca bekleyen bildirimi kaldırır. */
export async function clearAlerts() {
  for (const n of (await (await registered())?.getNotifications()) ?? []) n.close();
}
/** Hesap bu cihazdan kalkınca bildirimi de kesilir. */
export async function dropAlerts() {
  await clearAlerts();
  await (await subscription())?.unsubscribe();
  await (await registered())?.unregister();
}
/** Açılışta bir kez: tarayıcı adresi değiştirmiş ya da sunucu unutmuş olabilir. */
export const renewAlerts = async (c: Client) => c.renewAlerts((await subscription())?.endpoint);

function useAlerts() {
  const [on, setOn] = useState<boolean>();
  const look = () => subscription().then((x) => setOn(!!x), () => setOn(false));
  useEffect(() => void look(), []);
  return { on, look };
}

export function AlertsPage({ c, s, go, onBack }: Sub) {
  const { on, look } = useAlerts();
  const key = useConfig()?.push;
  const t = useTask();
  const apple = /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  return (
    <>
      <Page title="Bildirimler" onBack={onBack} />
      <section class="panel">
        <div class="toast" aria-hidden="true">
          <svg viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#6b1f3d" /><path d="M6 6h20v2H6zM7 9h8c0 7-2 12-8 16zM25 9h-8c0 7 2 12 8 16z" fill="#fff" /></svg>
          <p><strong>Perde</strong>Seni bekleyen bir şey var.</p>
        </div>
        <p>Uygulama kapalıyken arkadaşlarından mesaj, yorum, davet, katılım isteği ya da iş gelirse böyle görünür. Adı ve içeriği yazmaz. Paylaşım, beğeni ve takip isteği için haber vermez.</p>
        {key === "" ? <p class="note">Bu sunucu bildirim göndermiyor.</p>
          : !able() ? (
            <div class="note">
              <p>{apple && !isInstalled() ? "iPhone ve iPad'de bildirim yalnızca ana ekrana eklenen uygulamalarda çalışır." : "Bu tarayıcı bildirimleri desteklemiyor."}</p>
              {apple && !isInstalled() && <button type="button" onClick={() => go("settings", "install")}>Nasıl eklenir</button>}
            </div>
          ) : (
            <label class="setting">
              <input type="checkbox" checked={on === true && s.bell.v !== ""} disabled={on === undefined || !key || t.busy} onChange={(e) => {
                const want = e.currentTarget.checked;
                void t.run(() => (want ? turnOn(c, key!) : turnOff(c))).finally(look);
              }} />
              <span>Bu cihazda haber ver<small>Her cihazda ayrı açılır. Hesabı cihazdan kaldırınca kapanır.</small></span>
            </label>
          )}
        <ErrorLine text={t.error} />
      </section>
      <section class="panel">
        <h2>Açarsan ne değişir</h2>
        <div class="fact"><strong>Sunucu</strong><p>Bu cihazın bildirim adresini kilitli saklar. Sana kişisel bir şey geldiğini anlar; kimden geldiğini ve ne olduğunu bilmez.</p></div>
        <div class="fact"><strong>Google, Apple, Mozilla ya da Microsoft</strong><p>Bildirimi taşıyan, tarayıcını yapan şirkettir. Perde'den bildirim aldığını ve saatini görür.</p></div>
        <div class="fact"><strong>Telefonuna bakanlar</strong><p>Kilit ekranında Perde adını görür.</p></div>
      </section>
    </>
  );
}

/** Mesajlarda bir kez sorulur; yanıtı bütün cihazlarda hatırlanır. */
export function AlertsOffer({ c, s, go }: Props) {
  const key = useConfig()?.push;
  if (!key || !able() || s.bell.asked || Notification.permission === "denied") return null;
  return (
    <section class="panel offer">
      <Icon name="bell" />
      <p><strong>Mesaj gelince haberin olsun mu?</strong><small>Bildirimde ad ve içerik yazmaz.</small></p>
      <div class="row">
        <button type="button" onClick={() => go("settings", "alerts")}>Bildirimlere bak</button>
        <button type="button" class="quiet" onClick={() => void c.tweak(skipBell).catch(() => {})}>Hayır</button>
      </div>
    </section>
  );
}
