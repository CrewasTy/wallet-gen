// Gizlilik raporu: sunucudaki kaydın kendisi gösterilir, vaat edilmez.
import { useEffect, useState } from "preact/hooks";
import type { ServerView } from "../client";
import { b64 } from "../crypto";
import * as F from "../follow";
import { buildPage } from "../page";
import * as S from "../state";
import { hasWallet } from "../wallet";
import type { Tab } from "./app";
import type { Sub } from "./settings";
import { ErrorLine, Icon, Page, useTask } from "./ui";

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`);
const dayName = new Intl.DateTimeFormat("tr", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function ReportPage({ c, s, go, onBack }: Sub) {
  const [view, setView] = useState<ServerView & { page?: Uint8Array }>();
  const t = useTask();
  useEffect(() => void t.run(async () => setView({ ...(await c.serverView()), page: await c.sealedPage().catch(() => undefined) })), []);
  const friends = F.friends(s);
  const verified = friends.filter(([id]) => S.get(s.prefs, id)?.verified).length;
  const { open } = s.privacy;
  const tips: [done: boolean, yes: string, no: string, hint: string, to: [Tab, string?]][] = [
    [!!s.me.phone && !!s.locker.seed, "İki giriş yolun var", "İkinci bir giriş yolu ekle", "Birini kaybedersen diğeriyle girersin.", ["settings", "security"]],
    [s.privacy.lockMinutes <= 10, "Kısa sürede kilitleniyor", "Kilitlenme süresini kısalt", "10 dakika ya da daha azı önerilir.", ["settings", "security"]],
    [s.privacy.dmDays !== S.FOREVER, "Mesajların kendiliğinden siliniyor", "Mesajlarına silinme süresi seç", "Silinen mesaj sonradan ele geçirilemez.", ["settings", "privacy"]],
    [!open, "Profilin gizli", "Profilini gizle", "Paylaşımlarını yalnızca onayladığın takipçiler görür.", ["settings", "privacy"]],
    [!s.privacy.findable, "Numaranla bulunamıyorsun", "Numaranla bulunmayı kapat", "Seni yalnızca bağlantını verdiklerin bulabilir.", ["settings", "privacy"]],
  ];
  if (friends.length)
    tips.push([verified === friends.length, "Arkadaşlarını doğruladın", "Arkadaşlarını doğrula", `${friends.length} arkadaşından ${verified} kişi doğrulandı. Profillerindeki seçeneklerden karşılaştırırsınız.`, ["people"]]);
  const boxes = buildPage(s, c.keys).talks.length;
  const fact = (title: string, text: string, proof?: string) => (
    <div class="fact" key={title}><strong>{title}</strong><p>{text}</p>{proof && <code>{proof}</code>}</div>
  );
  return (
    <>
      <Page title="Gizlilik raporu" onBack={onBack} />
      <section class="panel">
        <h2>Sunucuda duranlar</h2>
        <p class="meta">Az önce sunucudan okundu.</p>
        <ErrorLine text={t.error} />
        {view && (
          <>
            {fact("Posta kutun", "Rastgele bir adres, sana zarf kapatmaya yarayan açık anahtar ve teslim izninin özeti:", b64(c.keys.mailbox.publicKey))}
            {fact("Kasan", `${size(view.vault.size)} şifreli veri. Sunucu yalnızca böyle bir yığın görür:`, `${view.vault.sample}…`)}
            {view.page && fact("Profil sayfan", `${size(view.page.length)} ${open ? "şifreli veri. Profilin herkese açık olduğu için bağlantısını bilen, sunucuyu işleten de dahil, okuyabilir" : "şifreli veri. Anahtarı yalnızca takipçilerindedir"}. Hesabından ayrı durur, kime ait olduğu yazmaz:`, `${b64(view.page.slice(0, 48))}…`)}
            {fact("Yorum kutuların", `Yorum alabilen her paylaşımın için kilitli bir kutu, şu an ${boxes} tane. Sunucu içindeki yorum ve beğenileri sayar; ne yazdığını ve kimden geldiğini bilmez.`)}
            {fact("Bekleyen zarfların", view.inbox.count ? `${view.inbox.count} kapalı zarf, ${size(view.inbox.size)}. Üzerlerinde gönderen yazmaz.` : "Yok. Aldığın zarflar sunucudan hemen silinir.")}
            {fact("Son geldiğin gün", `${dayName.format(view.day * S.DAY)}. Saat tutulmaz.`)}
            {view.phone
              ? fact("Telefonun", `Numaranın kendisi değil, özeti. Yanında parolanla kilitli hesap yedeğin${view.phone.listed ? " ve numaranla bulunmaya izin verdiğin için davet kartın" : ""} durur:`, view.phone.hash)
              : fact("Telefonun", "Bağlı değil, sunucuda numaran yok.")}
            {fact("Bildirimlerin", view.devices ? `${view.devices} cihazının bildirim adresi kilitli durur. Kişisel bir şey gelince sunucu o cihazı uyandırır.` : "Kapalı, sunucuda cihaz adresin yok.")}
          </>
        )}
      </section>
      <section class="panel">
        <h2>Sunucunun bilmedikleri</h2>
        <p>{open ? "Takipçilerin, takip ettiklerin, grupların, işlerin, mesajların, çember paylaşımların ve engellediklerin." : "Adın, takipçilerin, takip ettiklerin, grupların, işlerin, paylaşımların, mesajların, fotoğrafların ve engellediklerin."} Hepsi cihazında şifrelenir.</p>
        <p>Fotoğraflar{s.locker.seed ? " ve cüzdanla giriş kaydın" : ""} sunucuda ayrı kasalarda durur. Kime ait oldukları yazmaz.</p>
      </section>
      <section class="panel">
        <h2>Gizleyemediklerimiz</h2>
        {fact("IP adresin", "Her sitede olduğu gibi bağlanırken görünür. Perde bunu kaydetmez, ama internet sağlayıcın ve sunucuyu barındıran şirket görebilir. Gizlemek için VPN ya da Tor kullan.")}
        {hasWallet() && fact("Cüzdan işlemlerin", "Blok zincirleri herkese açıktır. Bakiyene bakarken adresin sunucudan geçer; kaydedilmez, hesabına bağlanmaz.")}
        {fact("Beğeni ve yorumun zamanı", "Sunucu bir kutuya o anda bir şey eklendiğini görür. Kaydetmez, ama kötü niyetli bir işleten bağlantılarını izleyip kimin yazdığını tahmin edebilir.")}
        {fact("Ekran görüntüsü", "Gönderdiğin şeyi gören kişi ekranını kaydedebilir. Çıkardığın takipçi de daha önce gördüklerini saklamış olabilir. Bunu hiçbir uygulama tam engelleyemez.")}
      </section>
      <section class="list">
        <h2>Senin elinde olanlar</h2>
        {tips.map(([done, yes, no, hint, to]) =>
          done
            ? <div class="person" key={yes}><Icon name="check" /><span class="grow"><strong>{yes}</strong><small>{hint}</small></span></div>
            : <button type="button" class="person todo" key={yes} onClick={() => go(...to)}><Icon name="alert" /><span class="grow"><strong>{no}</strong><small>{hint}</small></span><Icon name="next" /></button>,
        )}
      </section>
    </>
  );
}
