import { useState } from "preact/hooks";
import type { Client, Ticket } from "../client";
import { lockWithPassword, unlockWithPassword } from "../crypto";
import * as S from "../state";
import { hasWallet, openWallet, relockWallet } from "../wallet";
import type { Props } from "./app";
import { PasswordField, deviceKey, saveDevice, walletWarning, wipeDevice } from "./gate";
import { Confirm, Days, ErrorLine, Modal, Page, PhoneSteps, useTask } from "./ui";

export function Settings({ c, s, go, lock }: Props & { lock: () => void }) {
  const [name, setName] = useState(s.me.name);
  const [ask, setAsk] = useState<"device" | "account" | "phone" | "password" | "wallet" | "nophone" | "nowallet">();
  const ways = [s.me.phone && "telefonun ve parolan", s.locker.seed && "cüzdan kelimelerin"].filter(Boolean).join(" ya da ") || "kurtarma kelimelerin";
  const t = useTask();
  const priv = useTask();
  const save = (patch: Parameters<Client["setPrivacy"]>[0]) => void priv.run(() => c.setPrivacy(patch));
  const toggle = (key: "findable" | "showPhone" | "lastSeen" | "readReceipts" | "requests", label: string, hint: string) => (
    <label class="setting">
      <input type="checkbox" checked={s.privacy[key]} disabled={priv.busy || (!s.me.phone && (key === "findable" || key === "showPhone"))} onChange={(e) => save({ [key]: e.currentTarget.checked })} />
      <span>{label}<small>{hint}</small></span>
    </label>
  );
  return (
    <>
      <Page title="Ayarlar" />
      <form class="panel" onSubmit={(e) => {
        e.preventDefault();
        void t.run(() => c.mutate((st) => S.rename(st, name)));
      }}>
        <label>Adın<input required maxLength={S.MAX_NAME} value={name} onInput={(e) => setName(e.currentTarget.value)} /></label>
        <ErrorLine text={t.error} />
        <div class="row"><button class="primary" disabled={t.busy || !name.trim() || name.trim() === s.me.name}>Adı kaydet</button></div>
      </form>
      <section class="panel">
        <h2>Gizlilik</h2>
        {toggle("findable", "Numaramı bilenler beni bulabilsin", "Kapalıyken seni yalnızca davet bağlantın olanlar ekleyebilir.")}
        {toggle("showPhone", "Arkadaşlarım numaramı görsün", "Kapatırsan numaran arkadaşlarının uygulamasından kaldırılır.")}
        {toggle("requests", "Yeni arkadaşlık isteği alayım", "Kapalıyken gelen yeni istekler sana hiç gösterilmez.")}
        {toggle("lastSeen", "Son görülmem paylaşılsın", "Karşılıklıdır. Kapalıyken sen de kimseninkini göremezsin.")}
        {toggle("readReceipts", "Okundu bilgisi gönderilsin", "Karşılıklıdır. Kapalıyken sen de göremezsin.")}
        <ErrorLine text={priv.error} />
      </section>
      <section class="panel">
        <h2>Silinme süreleri</h2>
        <label>Yeni paylaşımlarım<Days label="Yeni paylaşımlarım" value={s.privacy.postDays} onChange={(d) => save({ postDays: d })} /></label>
        <label>Yeni mesajlarım<Days label="Yeni mesajlarım" value={s.privacy.dmDays} onChange={(d) => save({ dmDays: d })} /></label>
        <p class="meta">Bunlar başlangıç ayarıdır. Her paylaşımda ve sohbette ayrıca seçebilirsin.</p>
      </section>
      <section class="panel">
        <h2>Giriş yöntemleri</h2>
        <div class="person">
          <span class="grow"><strong>Telefon</strong><small>{s.me.phone || "Bağlı değil"}</small></span>
          <button type="button" onClick={() => setAsk("phone")}>{s.me.phone ? "Değiştir" : "Telefon bağla"}</button>
          {s.me.phone && s.locker.seed && <button type="button" class="quiet" onClick={() => setAsk("nophone")}>Kaldır</button>}
        </div>
        <div class="person">
          <span class="grow"><strong>Cüzdan</strong><small>{s.locker.seed ? "Bağlı" : "Bağlı değil"}</small></span>
          {!s.locker.seed && <button type="button" onClick={() => (hasWallet() ? setAsk("wallet") : go("wallet"))}>Cüzdan bağla</button>}
          {s.locker.seed && s.me.phone && <button type="button" class="quiet" onClick={() => setAsk("nowallet")}>Kaldır</button>}
        </div>
        {!(s.me.phone && s.locker.seed) && <p class="meta">İkisini de bağlarsan birini kaybettiğinde diğeriyle girebilirsin.</p>}
        <div class="row"><button type="button" onClick={() => setAsk("password")}>Parolayı değiştir</button></div>
      </section>
      <section class="panel">
        <h2>Bu cihaz</h2>
        <label>
          Dokunmazsam kilitlensin
          <select value={String(s.privacy.lockMinutes)} onChange={(e) => save({ lockMinutes: Number(e.currentTarget.value) })}>
            {[[1, "1 dakika sonra"], [5, "5 dakika sonra"], [10, "10 dakika sonra"], [60, "1 saat sonra"]].map(([v, l]) => <option key={v} value={String(v)}>{l}</option>)}
          </select>
        </label>
        <div class="row">
          <button type="button" onClick={lock}>Şimdi kilitle</button>
          <button type="button" onClick={() => setAsk("device")}>Hesabı bu cihazdan kaldır</button>
        </div>
      </section>
      <section class="panel">
        <h2>Hesabı sil</h2>
        <p>Sunucudaki kasan ve bekleyen mesajların silinir, arkadaşlarının uygulamasından da çıkarılırsın.</p>
        <div class="row"><button type="button" class="danger" onClick={() => setAsk("account")}>Hesabımı sil</button></div>
      </section>
      {ask === "password" && <PasswordDialog c={c} onClose={() => setAsk(undefined)} />}
      {ask === "phone" && <PhoneDialog c={c} onClose={() => setAsk(undefined)} />}
      {ask === "wallet" && <LinkWallet c={c} onClose={() => setAsk(undefined)} />}
      {ask === "nophone" && (
        <Confirm title="Telefon bağlantısı kaldırılsın mı?" action="Kaldır" onClose={() => setAsk(undefined)}
          body="Numaran sunucudan silinir. Bundan sonra yalnızca cüzdanınla girebilirsin." onConfirm={() => c.unlinkPhone()} />
      )}
      {ask === "nowallet" && (
        <Confirm title="Cüzdan bağlantısı kaldırılsın mı?" action="Kaldır" onClose={() => setAsk(undefined)}
          body="Cüzdanın ve paran yerinde kalır. Bundan sonra yalnızca telefonunla girebilirsin." onConfirm={() => c.unlinkWallet()} />
      )}
      {ask === "device" && (
        <Confirm title="Hesap bu cihazdan kaldırılsın mı?" action="Cihazdan kaldır" onClose={() => setAsk(undefined)}
          body={`Geri dönmek için ${ways} gerekir.${walletWarning()}`}
          onConfirm={() => (wipeDevice(), lock())} />
      )}
      {ask === "account" && (
        <Confirm title="Hesabın kalıcı olarak silinsin mi?" action="Kalıcı olarak sil" onClose={() => setAsk(undefined)}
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

/** Yanlış kişinin açık bırakılmış oturumda hesabı ele geçirmemesi için mevcut parola sorulur. */
const checkPassword = (pw: string) =>
  unlockWithPassword(deviceKey(), pw).catch(() => {
    throw new Error("Mevcut parolan yanlış.");
  });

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
          const relock = await relockWallet(old, pw);
          saveDevice(await c.changePassword(pw));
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

