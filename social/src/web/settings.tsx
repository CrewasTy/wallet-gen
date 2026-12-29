import { useState } from "preact/hooks";
import type { Client, Ticket } from "../client";
import { changeDevice, clearPanic, lockWithPassword, openDevice, setPanic } from "../crypto";
import { exportData } from "../export";
import { unblock } from "../follow";
import type { Show } from "../page";
import * as S from "../state";
import { hasWallet, openWallet, relockWallet } from "../wallet";
import { AlertsPage } from "./alerts";
import type { Props } from "./app";
import { PasswordField, deviceKey, saveDevice, walletWarning, wipeDevice } from "./gate";
import { InstallPage, isInstalled } from "./install";
import { LookPage } from "./look";
import { Notice, useConfig } from "./notice";
import { Visibility } from "./profile";
import { ReportPage } from "./report";
import { Avatar, Confirm, Days, ErrorLine, Icon, Modal, Page, PhoneSteps, useTask } from "./ui";

export type Sub = Props & { onBack: () => void; lock: () => void };

const PAGES = [
  ["look", "drop", "Görünüm", "Arka plan ve tema", LookPage],
  ["privacy", "eye", "Gizlilik", "Profilini kim görür, seni kim bulur, ne zaman silinir", PrivacyPage],
  ["alerts", "bell", "Bildirimler", "Uygulama kapalıyken haber ver", AlertsPage],
  ["security", "key", "Giriş ve kilit", "Telefon, cüzdan, parola, panik parolası", SecurityPage],
  ["report", "check", "Gizlilik raporu", "Sunucunun hakkında bildiği her şey", ReportPage],
  ["account", "people", "Hesap", "Verilerini indir, hesabını sil", AccountPage],
  ["install", "phone", "Telefonuna kur", "Ana ekrandan uygulama gibi aç", InstallPage],
  ["notice", "info", "Kurallar ve gizlilik", "Ne yasak, ne tutulur, sunucuyu kim işletiyor", NoticePage],
] as const;

function NoticePage({ onBack }: Sub) {
  return <><Page title="Kurallar ve gizlilik" onBack={onBack} /><Notice /></>;
}

export function Settings(p: Props & { id?: string; lock: () => void }) {
  const { go, back, id, lock } = p;
  const Open = PAGES.find(([key]) => key === id)?.[4];
  if (Open) return <Open {...p} onBack={() => back("settings")} />;
  return (
    <>
      <Page title="Ayarlar" leave={() => back("profile")} />
      <section class="list">
        <button type="button" class="person phone-only" onClick={() => go("wallet")}>
          <Icon name="wallet" /><span class="grow"><strong>Cüzdan</strong><small>Bakiyen, adreslerin, gönder ve al</small></span><Icon name="next" />
        </button>
        {PAGES.filter(([key]) => key !== "install" || !isInstalled()).map(([key, icon, title, hint]) => (
          <button type="button" class="person" key={key} onClick={() => go("settings", key)}>
            <Icon name={icon} />
            <span class="grow"><strong>{title}</strong><small>{hint}</small></span>
            <Icon name="next" />
          </button>
        ))}
      </section>
      <button type="button" class="wide" onClick={lock}><Icon name="lock" />Şimdi kilitle</button>
    </>
  );
}

/* ---------- Gizlilik ---------- */

const SHOWS: [Show, string][] = [["all", "Profilimi gören herkes"], ["count", "Yalnızca sayısı görünsün"], ["me", "Yalnızca ben"]];

function PrivacyPage({ c, s, onBack }: Sub) {
  const t = useTask();
  const save = (patch: Parameters<Client["setPrivacy"]>[0]) => void t.run(() => c.setPrivacy(patch));
  const toggle = (key: "findable" | "showPhone" | "lastSeen" | "readReceipts" | "requests" | "listed" | "reshare" | "comments", label: string, hint: string) => (
    <label class="setting">
      <input type="checkbox" checked={s.privacy[key]} disabled={t.busy || (!s.me.phone && (key === "findable" || key === "showPhone"))} onChange={(e) => save({ [key]: e.currentTarget.checked })} />
      <span>{label}<small>{hint}</small></span>
    </label>
  );
  const crowd = (key: "fans" | "follows", label: string) => (
    <label>
      {label}
      <select value={s.privacy[key]} disabled={t.busy} onChange={(e) => save({ [key]: e.currentTarget.value })}>
        {SHOWS.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </label>
  );
  const blocked = S.live(s.blocked);
  return (
    <>
      <Page title="Gizlilik" onBack={onBack} />
      <ErrorLine text={t.error} />
      <section class="panel">
        <Visibility c={c} s={s} />
        <div class="pair">
          {crowd("fans", "Takipçi listem")}
          {crowd("follows", "Takip ettiklerim")}
        </div>
        <p class="meta">Listede yalnızca buna izin verenlerin adı yazar, gerisi sayı olarak görünür.</p>
        {toggle("listed", "Başkalarının listesinde adım görünsün", "Kapalıyken takip ettiklerinin ve takipçilerinin listesinde yalnızca sayıya eklenirsin. Herkese açık profilde adın hep görünür.")}
        {toggle("comments", "Paylaşımlarıma yorum yapılabilsin", "Kapatınca eski yorumlar durur, yenisi yazılamaz. Tek bir paylaşımı da kapatabilirsin.")}
        {toggle("reshare", "Paylaşımlarım yeniden paylaşılabilsin", "Yeni paylaşımların için geçerlidir. Açıkken takipçin paylaşımını adınla kendi takipçilerine de gösterebilir.")}
      </section>
      <section class="panel">
        <h2>Seni kim bulur, neyi görür</h2>
        {toggle("findable", "Numaramı bilenler beni bulabilsin", "Kapalıyken seni yalnızca bağlantın olanlar bulabilir.")}
        {toggle("showPhone", "Arkadaşlarım numaramı görsün", "Arkadaş, birbirini takip eden iki kişidir. Kapatırsan numaran uygulamalarından kaldırılır.")}
        {!s.privacy.open && toggle("requests", "Yeni takip isteği alayım", "Kapalıyken gelen yeni istekler sana hiç gösterilmez.")}
        {toggle("lastSeen", "Son görülmem paylaşılsın", "Karşılıklıdır. Kapalıyken sen de kimseninkini göremezsin.")}
        {toggle("readReceipts", "Okundu bilgisi gönderilsin", "Karşılıklıdır. Kapalıyken sen de göremezsin.")}
      </section>
      <section class="panel">
        <h2>Silinme süreleri</h2>
        <label>Yeni paylaşımlarım<Days label="Yeni paylaşımlarım" value={s.privacy.postDays} onChange={(d) => save({ postDays: d })} /></label>
        <label>Yeni mesajlarım<Days label="Yeni mesajlarım" value={s.privacy.dmDays} onChange={(d) => save({ dmDays: d })} /></label>
        <p class="meta">Bunlar başlangıç ayarıdır. Her paylaşımda ve sohbette ayrıca seçebilirsin.</p>
      </section>
      <section class="panel">
        <h2>Engellediklerin</h2>
        {blocked.map(([id, b]) => (
          <div class="person" key={id}>
            <Avatar id={id} name={b.name} size={32} />
            <strong class="grow">{b.name}</strong>
            <button type="button" disabled={t.busy} onClick={() => t.run(() => c.mutate((st) => unblock(st, id)))}>Engeli kaldır</button>
          </div>
        ))}
        <p class="meta">{blocked.length ? "Engeli kaldırınca eski takip geri gelmez; yeniden istek göndermek gerekir." : "Kimseyi engellemedin. Bir kişinin profilinden ya da paylaşımından engelleyebilirsin."}</p>
      </section>
    </>
  );
}

/* ---------- Giriş ve kilit ---------- */

const LOCK_TIMES = [[1, "1 dakika sonra"], [5, "5 dakika sonra"], [10, "10 dakika sonra"], [60, "1 saat sonra"]] as const;
const waysBack = (s: S.State) => [s.me.phone && "telefonun ve parolan", s.locker.seed && "cüzdan kelimelerin"].filter(Boolean).join(" ya da ") || "kurtarma kelimelerin";

function SecurityPage({ c, s, go, lock, onBack }: Sub) {
  const [ask, setAsk] = useState<"device" | "phone" | "password" | "panic" | "wallet" | "nophone" | "nowallet">();
  const close = () => setAsk(undefined);
  const sms = useConfig()?.sms !== false;
  return (
    <>
      <Page title="Giriş ve kilit" onBack={onBack} />
      <section class="panel">
        <h2>Giriş yöntemleri</h2>
        <div class="person">
          <span class="grow"><strong>Telefon</strong><small>{s.me.phone || (sms ? "Bağlı değil" : "Bu sunucuda SMS kapalı, numara bağlanamaz")}</small></span>
          {sms && <button type="button" onClick={() => setAsk("phone")}>{s.me.phone ? "Değiştir" : "Telefon bağla"}</button>}
          {s.me.phone && s.locker.seed && <button type="button" class="quiet" onClick={() => setAsk("nophone")}>Kaldır</button>}
        </div>
        <div class="person">
          <span class="grow"><strong>Cüzdan</strong><small>{s.locker.seed ? "Bağlı" : "Bağlı değil"}</small></span>
          {!s.locker.seed && <button type="button" onClick={() => (hasWallet() ? setAsk("wallet") : go("wallet"))}>Cüzdan bağla</button>}
          {s.locker.seed && s.me.phone && <button type="button" class="quiet" onClick={() => setAsk("nowallet")}>Kaldır</button>}
        </div>
        {sms && !(s.me.phone && s.locker.seed) && <p class="meta">İkisini de bağlarsan birini kaybettiğinde diğeriyle girebilirsin.</p>}
      </section>
      <section class="panel">
        <h2>Kilit</h2>
        <div class="person">
          <span class="grow"><strong>Parola</strong><small>Bu cihazın kilidini açar.</small></span>
          <button type="button" onClick={() => setAsk("password")}>Değiştir</button>
        </div>
        <div class="person">
          <span class="grow"><strong>Panik parolası</strong><small>Zorla açtırırlarsa hesabın yerine boş bir hesap açar.</small></span>
          <button type="button" onClick={() => setAsk("panic")}>Ayarla</button>
        </div>
        <label>
          Dokunmazsam kilitlensin
          <select value={String(s.privacy.lockMinutes)} onChange={(e) => void c.setPrivacy({ lockMinutes: Number(e.currentTarget.value) }).catch(() => {})}>
            {LOCK_TIMES.map(([v, l]) => <option key={v} value={String(v)}>{l}</option>)}
          </select>
        </label>
      </section>
      <section class="panel">
        <h2>Bu cihaz</h2>
        <p>Cihazı satacaksan ya da başkasına vereceksen hesabını kaldır. Hesabın silinmez.</p>
        <div class="row"><button type="button" onClick={() => setAsk("device")}>Hesabı bu cihazdan kaldır</button></div>
      </section>
      {ask === "password" && <PasswordDialog c={c} onClose={close} />}
      {ask === "panic" && <PanicDialog s={s} onClose={close} />}
      {ask === "phone" && <PhoneDialog c={c} onClose={close} />}
      {ask === "wallet" && <LinkWallet c={c} onClose={close} />}
      {ask === "nophone" && (
        <Confirm title="Telefon bağlantısı kaldırılsın mı?" action="Kaldır" onClose={close}
          body="Numaran sunucudan silinir. Bundan sonra yalnızca cüzdanınla girebilirsin." onConfirm={() => c.unlinkPhone()} />
      )}
      {ask === "nowallet" && (
        <Confirm title="Cüzdan bağlantısı kaldırılsın mı?" action="Kaldır" onClose={close}
          body="Cüzdanın ve paran yerinde kalır. Bundan sonra yalnızca telefonunla girebilirsin." onConfirm={() => c.unlinkWallet()} />
      )}
      {ask === "device" && (
        <Confirm title="Hesap bu cihazdan kaldırılsın mı?" action="Cihazdan kaldır" onClose={close}
          body={`Geri dönmek için ${waysBack(s)} gerekir.${walletWarning()}`} onConfirm={() => (wipeDevice(), lock())} />
      )}
    </>
  );
}

/** Açık bırakılmış oturumu bulan kişi hesabı ele geçirmesin diye mevcut parola sorulur. */
async function checkPassword(pw: string) {
  const opened = await openDevice(deviceKey(), pw).catch(() => undefined);
  if (!opened || opened.decoy) throw new Error("Mevcut parolan yanlış.");
}

function CurrentPassword({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label>
      Mevcut parolan
      <input type="password" autocomplete="current-password" required value={value} onInput={(e) => onChange(e.currentTarget.value)} />
    </label>
  );
}

function PasswordDialog({ c, onClose }: { c: Client; onClose: () => void }) {
  const [old, setOld] = useState("");
  const [pw, setPw] = useState("");
  const t = useTask();
  return (
    <Modal title="Parolayı değiştir" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        const ok = await t.run(async () => {
          await checkPassword(old);
          const box = await changeDevice(deviceKey(), c.phrase, pw);
          const relock = await relockWallet(old, pw);
          await c.changePassword(pw);
          saveDevice(box);
          relock();
        });
        if (ok) onClose();
      }}>
        <CurrentPassword value={old} onChange={setOld} />
        <PasswordField label="Yeni parola" value={pw} onChange={setPw} />
        <ErrorLine text={t.error} />
        <div class="stack">
          <button class="primary" disabled={t.busy}>Parolayı kaydet</button>
          <button type="button" class="quiet" onClick={onClose}>Vazgeç</button>
        </div>
      </form>
    </Modal>
  );
}

/** Kurulu olup olmadığı hiçbir yerde yazmaz: ayarlara bakan biri de anlayamamalı. */
function PanicDialog({ s, onClose }: { s: S.State; onClose: () => void }) {
  const [old, setOld] = useState("");
  const [pw, setPw] = useState("");
  const [saved, setSaved] = useState(false);
  const t = useTask();
  const save = (make: () => Promise<string> | string) => t.run(async () => {
    await checkPassword(old);
    saveDevice(await make());
    setSaved(true);
  });
  if (saved)
    return (
      <Modal title="Kaydedildi" onClose={onClose}>
        <p>Panik parolasının kurulu olup olmadığı hiçbir ekranda yazmaz, o yüzden unutma.</p>
        <button type="button" class="primary" onClick={onClose}>Tamam</button>
      </Modal>
    );
  return (
    <Modal title="Panik parolası" onClose={onClose}>
      <form onSubmit={(e) => {
        e.preventDefault();
        void save(() => setPanic(deviceKey(), pw, s.me.name));
      }}>
        <p>Perde'yi zorla açtırırlarsa bu parolayı yaz. Karşındaki, adınla açılmış boş bir hesap görür. Gerçek hesabın o an bu cihazdan kaldırılır ama silinmez: sonra {waysBack(s)} ile geri dönersin.</p>
        {hasWallet() && (
          <label class="setting">
            <input type="checkbox" required />
            <span>Cüzdan kelimelerimi sakladım<small>Cüzdan da bu cihazdan silinir. Kelimelerin yoksa içindeki para kaybolur.</small></span>
          </label>
        )}
        <CurrentPassword value={old} onChange={setOld} />
        <PasswordField label="Panik parolası" hint="Asıl parolandan farklı olmalı." value={pw} onChange={setPw} />
        <ErrorLine text={t.error} />
        <div class="stack">
          <button class="primary" disabled={t.busy}>Panik parolasını kaydet</button>
          <button type="button" disabled={t.busy || !old} onClick={() => save(() => clearPanic(deviceKey()))}>Varsa kaldır</button>
          <button type="button" class="quiet" onClick={onClose}>Vazgeç</button>
        </div>
      </form>
    </Modal>
  );
}

function PhoneDialog({ c, onClose }: { c: Client; onClose: () => void }) {
  const [ticket, setTicket] = useState<Ticket>();
  const [pw, setPw] = useState("");
  const t = useTask();
  return (
    <Modal title={c.state.me.phone ? "Numarayı değiştir" : "Telefon bağla"} onClose={onClose}>
      {!ticket && <PhoneSteps onTicket={setTicket} onBack={onClose} />}
      {ticket && (
        <form onSubmit={async (e) => {
          e.preventDefault();
          const ok = await t.run(async () => {
            await checkPassword(pw);
            await c.changePhone(ticket, await lockWithPassword(c.phrase, pw));
          });
          if (ok) onClose();
        }}>
          {ticket.backup && <p class="note">Bu numara başka bir hesaba bağlı. Devam edersen o hesaptan ayrılıp buna bağlanır.</p>}
          <CurrentPassword value={pw} onChange={setPw} />
          <ErrorLine text={t.error} />
          <button class="primary" disabled={t.busy}>Bu numarayı kullan</button>
        </form>
      )}
    </Modal>
  );
}

function LinkWallet({ c, onClose }: { c: Client; onClose: () => void }) {
  const [pw, setPw] = useState("");
  const t = useTask();
  return (
    <Modal title="Cüzdan bağla" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        if (await t.run(async () => c.linkWallet(await openWallet(pw)))) onClose();
      }}>
        <p>Bağladıktan sonra yeni bir cihazda cüzdanının kelimeleriyle de girebilirsin. Kelimeler sunucuya gönderilmez.</p>
        <CurrentPassword value={pw} onChange={setPw} />
        <ErrorLine text={t.error} />
        <div class="stack">
          <button class="primary" disabled={t.busy}>Bağla</button>
          <button type="button" class="quiet" onClick={onClose}>Vazgeç</button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- Hesap ---------- */

function AccountPage({ c, s, go, lock, onBack }: Sub) {
  const [ask, setAsk] = useState(false);
  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(exportData(s, c.keys.id), null, 2)], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href: url, download: "perde-verilerim.json" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  return (
    <>
      <Page title="Hesap" onBack={onBack} />
      <section class="list">
        <button type="button" class="person" onClick={() => go("profile", "edit")}>
          <Avatar id={c.keys.id} name={s.me.name} /><span class="grow"><strong>{s.me.name}</strong><small>Adını, fotoğrafını ve yazını profilinden değiştir</small></span><Icon name="next" />
        </button>
      </section>
      <section class="panel">
        <h2>Verilerini indir</h2>
        <p>Paylaşımların, yorumların, gönderdiğin mesajlar, işlerin, takip ve grup listen tek dosyada. Başkalarının yazdıkları ve fotoğraflar dosyaya girmez.</p>
        <p class="meta">Dosya şifresizdir. Ortak kullanılan bir cihaza indirme.</p>
        <div class="row"><button type="button" onClick={download}>Dosyayı indir</button></div>
      </section>
      <section class="panel">
        <h2>Hesabı sil</h2>
        <p>Profilin, paylaşımların, yorumların, kasan ve bekleyen mesajların sunucudan silinir, takipçilerinin uygulamasından da çıkarılırsın. Beğenilerin isimsiz birer sayı olarak kalır.</p>
        <div class="row"><button type="button" class="danger" onClick={() => setAsk(true)}>Hesabımı sil</button></div>
      </section>
      {ask && (
        <Confirm title="Hesabın kalıcı olarak silinsin mi?" action="Kalıcı olarak sil" onClose={() => setAsk(false)}
          body={`Bu işlem geri alınamaz.${walletWarning()}`}
          onConfirm={async () => {
            await c.deleteAccount();
            wipeDevice();
            lock();
          }} />
      )}
    </>
  );
}
