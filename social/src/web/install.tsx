// Ana ekrana ekleme. Ayrı bir mağaza uygulaması yoktur; site uygulama gibi açılır.
import { useState } from "preact/hooks";
import type { Sub } from "./settings";
import { ErrorLine, Page, useTask } from "./ui";

interface InstallEvent extends Event {
  prompt(): Promise<{ outcome: "accepted" | "dismissed" }>;
}
let offer: InstallEvent | undefined;
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  offer = e as InstallEvent;
});
export const isInstalled = () => matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

const STEPS = {
  iPhone: ["Bu sayfayı Safari'de aç.", "Paylaş düğmesine dokun.", "“Ana Ekrana Ekle”yi seç."],
  Android: ["Bu sayfayı Chrome'da aç.", "Sağ üstteki üç noktaya dokun.", "“Ana ekrana ekle” ya da “Uygulamayı yükle”yi seç."],
};

export function InstallPage({ onBack }: Sub) {
  const [ready, setReady] = useState(!!offer);
  const t = useTask();
  const apple = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
  return (
    <>
      <Page title="Telefonuna kur" onBack={onBack} />
      <section class="panel">
        <p>Perde ana ekranında kendi simgesiyle durur ve tam ekran açılır. Mağazadan bir şey indirmezsin.</p>
        {ready && (
          <button type="button" class="primary" disabled={t.busy} onClick={() => t.run(async () => {
            await offer?.prompt();
            offer = undefined;
            setReady(false);
          })}>Şimdi kur</button>
        )}
        <ErrorLine text={t.error} />
      </section>
      {(apple ? (["iPhone", "Android"] as const) : (["Android", "iPhone"] as const)).map((os) => (
        <section class="panel" key={os}>
          <h2>{os}</h2>
          <ol class="steps">{STEPS[os].map((x) => <li key={x}>{x}</li>)}</ol>
          {os === "iPhone" && <p class="meta">Safari, bir süre girmediğin sitelerin verisini silebilir. Ana ekrana eklemek bunu önler. İlk açılışta yeniden giriş yaparsın.</p>}
        </section>
      ))}
      <section class="panel">
        <p class="meta">Simge ana ekranda herkese görünür. Telefonuna başkası bakıyorsa tarayıcıdan girmek daha gizlidir.</p>
      </section>
    </>
  );
}
