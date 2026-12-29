// Giriş kapısı: hesap açma, kurtarma ve kilit ekranı.
import { useState } from "preact/hooks";
import { Client, type Ticket } from "../client";
import { createPhrase, deviceBox, isPhrase, lockWithPassword, normalizePhrase, openDevice, unlockWithPassword } from "../crypto";
import { MAX_NAME } from "../state";
import { hasWallet, removeWallet, storeWallet } from "../wallet";
import { dropAlerts } from "./alerts";
import { link } from "./link";
import { applyTheme, forgetTheme } from "./look";
import { Notice, useConfig } from "./notice";
import { MakePhrase } from "./words";
import { Confirm, ErrorLine, Page, PhoneSteps, useTask } from "./ui";

const STORE = "perde.key";
export const deviceKey = () => localStorage.getItem(STORE) ?? "";
export const hasDeviceKey = () => localStorage.getItem(STORE) !== null;
export const wipeDevice = () => {
  localStorage.removeItem(STORE);
  removeWallet();
  forgetTheme();
  void dropAlerts().catch(() => {});
};
export const walletWarning = () =>
  hasWallet() ? " Bu cihazdaki cüzdan da silinir: cüzdan kelimelerini saklamadıysan içindeki para kalıcı olarak kaybolur." : "";

export const saveDevice = (box: string) => {
  localStorage.setItem(STORE, box);
  // Yer açmak isteyen tarayıcı anahtarı silmesin.
  void navigator.storage?.persist?.().catch(() => {});
};

export const MIN_PASSWORD = 10;

export function Gate({ onOpen }: { onOpen: (c: Client) => void }) {
  const [view, setView] = useState<"welcome" | "phone" | "wallet" | "unlock" | "notice">(hasDeviceKey() ? "unlock" : "welcome");
  const phone = useConfig()?.sms !== false;
  if (view === "notice")
    return (
      <main class="reading">
        <Page title="Kurallar ve gizlilik" onBack={() => setView(hasDeviceKey() ? "unlock" : "welcome")} />
        <Notice />
      </main>
    );
  return (
    <div class="gate">
      <div class="drape" aria-hidden="true" />
      <main class="gate-panel">
        <p class="wordmark">Perde</p>
        {view === "welcome" && (
          <>
            <h1>Perde'ye hoş geldin.</h1>
            <p class="lead">Senin gizliliğin, bizim sunumumuz.</p>
            {link.waiting() && <p class="note">Bir davetle geldin. Girince seni bekliyor olacak.</p>}
            <div class="stack">
              {phone && <button type="button" class="primary" onClick={() => setView("phone")}>Telefonla devam et</button>}
              <button type="button" class={phone ? "" : "primary"} onClick={() => setView("wallet")}>Cüzdanla devam et</button>
            </div>
            <p class="meta">
              {phone ? "Hangisiyle başlarsan başla, diğerini sonra bağlayabilirsin. " : "Cüzdanın yoksa bir dakikada burada oluşturursun. "}
              Devam ederek <button type="button" class="link" onClick={() => setView("notice")}>kuralları ve gizlilik bildirimini</button> kabul edersin.
            </p>
          </>
        )}
        {view === "phone" && <Phone onOpen={onOpen} back={() => setView("welcome")} />}
        {view === "wallet" && <ByWallet onOpen={onOpen} back={() => setView("welcome")} />}
        {view === "unlock" && <Unlock onOpen={onOpen} forget={() => (wipeDevice(), applyTheme(), setView("welcome"))} />}
      </main>
    </div>
  );
}

export function PasswordField({ value, onChange, label = "Parola belirle", hint = "Kilidi açar ve yeni cihazda girişte sorulur. Sunucu bu parolayı görmez." }: {
  value: string; onChange: (v: string) => void; label?: string; hint?: string;
}) {
  return (
    <label>
      {label}
      <input type="password" autocomplete="new-password" required minLength={MIN_PASSWORD} value={value} onInput={(e) => onChange(e.currentTarget.value)} />
      <small>En az {MIN_PASSWORD} karakter. {hint}</small>
    </label>
  );
}

function Phone({ onOpen, back }: { onOpen: (c: Client) => void; back: () => void }) {
  const [ticket, setTicket] = useState<Ticket>();
  const [fresh, setFresh] = useState(false);
  if (!ticket)
    return (
      <>
        <h1>Numaranı onayla</h1>
        <PhoneSteps onTicket={setTicket} onBack={back} />
      </>
    );
  if (ticket.backup && !fresh) return <Login backup={ticket.backup} onOpen={onOpen} startOver={() => setFresh(true)} />;
  return <Create ticket={ticket} onOpen={onOpen} />;
}

/** Yeni cüzdan oluşturur ya da var olan kelimelerle girer. Kelimeler hesaba bağlı değilse yeni hesap açılır. */
function ByWallet({ onOpen, back }: { onOpen: (c: Client) => void; back: () => void }) {
  const [mode, setMode] = useState<"pick" | "new" | "have">("pick");
  const [words, setWords] = useState("");
  const [found, setFound] = useState<string | null>();
  const [pw, setPw] = useState("");
  const t = useTask();
  if (found === null) return <Create wallet={words} onOpen={onOpen} />;
  if (found)
    return (
      <form onSubmit={(e) => {
        e.preventDefault();
        void t.run(async () => {
          const c = await Client.open(found);
          const box = await lockWithPassword(found, pw);
          await storeWallet(words, pw, c.keys.vault);
          saveDevice(deviceBox(box));
          onOpen(c);
        });
      }}>
        <h1>Tekrar hoş geldin</h1>
        <PasswordField label="Bu cihaz için parola" value={pw} onChange={setPw} />
        <ErrorLine text={t.error} />
        <button class="primary" disabled={t.busy}>{t.busy ? "Açılıyor…" : "Giriş yap"}</button>
      </form>
    );
  if (mode === "new")
    return (
      <>
        <h1>Cüzdanının kelimeleri</h1>
        <MakePhrase
          intro="Bu kelimeler hem cüzdanın hem girişindir. Kâğıda yaz: kaybedersen kimse geri getiremez, gören herkes paranı alabilir."
          onDone={(p) => (setWords(p), setFound(null))} onBack={() => setMode("pick")}
        />
      </>
    );
  if (mode === "have")
    return (
      <form onSubmit={(e) => {
        e.preventDefault();
        void t.run(async () => {
          if (!isPhrase(words)) throw new Error("Bu kelimeler geçerli değil. Yazımı ve sırayı kontrol et.");
          const p = normalizePhrase(words);
          setWords(p);
          // Eski sürümde kelimelerle açılmış hesaplar doğrudan bu kelimelerle açılır.
          setFound((await Client.phraseByWallet(p)) ?? ((await Client.exists(p)) ? p : null));
        });
      }}>
        <h1>Cüzdanınla gir</h1>
        <label>
          Cüzdanının kelimeleri
          <textarea rows={3} autocomplete="off" autocapitalize="none" spellcheck={false} required value={words} onInput={(e) => setWords(e.currentTarget.value)} />
          <small>Cihazından çıkmaz. Yalnızca adresini bildiğin, güvendiğin sitede yaz.</small>
        </label>
        <ErrorLine text={t.error} />
        <div class="stack">
          <button class="primary" disabled={t.busy}>{t.busy ? "Bakılıyor…" : "Devam et"}</button>
          <button type="button" class="quiet" onClick={() => setMode("pick")}>Geri dön</button>
        </div>
      </form>
    );
  return (
    <>
      <h1>Cüzdanla devam et</h1>
      <div class="stack">
        <button type="button" class="primary" onClick={() => setMode("new")}>Yeni cüzdan oluştur</button>
        <button type="button" onClick={() => setMode("have")}>Cüzdanım var</button>
        <button type="button" class="quiet" onClick={back}>Geri dön</button>
      </div>
    </>
  );
}

function Login({ backup, onOpen, startOver }: { backup: string; onOpen: (c: Client) => void; startOver: () => void }) {
  const [pw, setPw] = useState("");
  const [ask, setAsk] = useState(false);
  const t = useTask();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void t.run(async () => {
          const phrase = await unlockWithPassword(backup, pw).catch(() => {
            throw new Error("Parola yanlış.");
          });
          const c = await Client.open(phrase);
          saveDevice(deviceBox(backup));
          onOpen(c);
        });
      }}
    >
      <h1>Tekrar hoş geldin</h1>
      <label>
        Parolan
        <input type="password" autocomplete="current-password" autofocus required value={pw} onInput={(e) => setPw(e.currentTarget.value)} />
      </label>
      <ErrorLine text={t.error} />
      <div class="stack">
        <button class="primary" disabled={t.busy}>{t.busy ? "Açılıyor…" : "Giriş yap"}</button>
        <button type="button" class="quiet" onClick={() => setAsk(true)}>Parolamı unuttum</button>
      </div>
      {ask && (
        <Confirm
          title="Sıfırdan başlansın mı?"
          body="İçeriğin şifreli olduğu için parolanı biz sıfırlayamayız. Cüzdan bağladıysan vazgeçip onunla gir. Yoksa bu numarayla boş bir hesap açabilirsin; eski hesabın numaradan ayrılır."
          action="Yeni hesap aç"
          onConfirm={startOver}
          onClose={() => setAsk(false)}
        />
      )}
    </form>
  );
}

function Create({ ticket, wallet, onOpen }: { ticket?: Ticket; wallet?: string; onOpen: (c: Client) => void }) {
  const [name, setName] = useState("");
  const [pw, setPw] = useState("");
  const [findable, setFindable] = useState(false);
  const t = useTask();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void t.run(async () => {
          if (!name.trim()) throw new Error("Bir ad yaz.");
          const phrase = createPhrase();
          const box = await lockWithPassword(phrase, pw);
          const c = await Client.create(phrase, name.trim(), ticket ?? null, box, { findable });
          if (wallet) {
            await c.linkWallet(wallet);
            await storeWallet(wallet, pw, c.keys.vault);
          }
          saveDevice(deviceBox(box));
          onOpen(c);
        });
      }}
    >
      <h1>Hesabını oluştur</h1>
      <label>
        Adın
        <input autocomplete="off" required maxLength={MAX_NAME} value={name} onInput={(e) => setName(e.currentTarget.value)} />
        <small>Takma ad olabilir. Yalnızca arkadaşların ve istek gönderdiğin kişiler görür.</small>
      </label>
      <PasswordField value={pw} onChange={setPw} />
      {ticket && (
        <>
          <label class="check">
            <input type="checkbox" checked={findable} onChange={(e) => setFindable(e.currentTarget.checked)} />
            Numaramı bilenler beni bulabilsin
          </label>
          <p class="meta">Parolanı biz sıfırlayamayız. Girince Ayarlar'dan cüzdan bağlarsan parolanı unutsan da hesabını açabilirsin.</p>
        </>
      )}
      <ErrorLine text={t.error} />
      <button class="primary" disabled={t.busy}>{t.busy ? "Hesap açılıyor…" : "Hesabı aç"}</button>
    </form>
  );
}

function Unlock({ onOpen, forget }: { onOpen: (c: Client) => void; forget: () => void }) {
  const [pw, setPw] = useState("");
  const [ask, setAsk] = useState(false);
  const t = useTask();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void t.run(async () => {
          const { phrase, decoy } = await openDevice(deviceKey(), pw);
          if (!decoy) return onOpen(await Client.open(phrase));
          // Panik parolası: gerçek hesabın bu cihazdaki izi silinir, yerine boş bir hesap açılır.
          wipeDevice();
          saveDevice(decoy.box);
          onOpen(await Client.decoy(phrase, decoy.name));
        });
      }}
    >
      <h1>Perde kapalı</h1>
      <label>
        Parolan
        <input type="password" autocomplete="current-password" autofocus required value={pw} onInput={(e) => setPw(e.currentTarget.value)} />
      </label>
      <ErrorLine text={t.error} />
      <div class="stack">
        <button class="primary" disabled={t.busy}>{t.busy ? "Açılıyor…" : "Aç"}</button>
        <button type="button" class="quiet" onClick={() => setAsk(true)}>Hesabı bu cihazdan kaldır</button>
      </div>
      {ask && (
        <Confirm
          title="Hesap bu cihazdan kaldırılsın mı?"
          body={`Hesabın silinmez. Geri dönmek için bağladığın telefon ve parolan ya da cüzdan kelimelerin gerekir.${walletWarning()}`}
          action="Cihazdan kaldır"
          onConfirm={forget}
          onClose={() => setAsk(false)}
        />
      )}
    </form>
  );
}
