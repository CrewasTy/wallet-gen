// Giriş kapısı: hesap açma, kurtarma ve kilit ekranı.
import { useState } from "preact/hooks";
import { Client, type Ticket } from "../client";
import { createPhrase, isPhrase, lockWithPassword, normalizePhrase, unlockWithPassword } from "../crypto";
import { MAX_NAME } from "../state";
import { hasWallet, removeWallet } from "../wallet";
import { MakePhrase } from "./words";
import { Confirm, ErrorLine, PhoneSteps, useTask } from "./ui";

const STORE = "perde.key";
export const deviceKey = () => localStorage.getItem(STORE) ?? "";
export const hasDeviceKey = () => localStorage.getItem(STORE) !== null;
export const wipeDevice = () => {
  localStorage.removeItem(STORE);
  removeWallet();
};
export const walletWarning = () =>
  hasWallet() ? " Bu cihazdaki cüzdan da silinir: cüzdan kelimelerini saklamadıysan içindeki para kalıcı olarak kaybolur." : "";

export const saveDevice = (box: string) => localStorage.setItem(STORE, box);

export const MIN_PASSWORD = 10;

export function Gate({ onOpen, invited }: { onOpen: (c: Client) => void; invited: boolean }) {
  const [view, setView] = useState<"welcome" | "phone" | "words" | "restore" | "unlock">(hasDeviceKey() ? "unlock" : "welcome");
  return (
    <div class="gate">
      <div class="drape" aria-hidden="true" />
      <main class="gate-panel">
        <p class="wordmark">Perde</p>
        {view === "welcome" && (
          <>
            <h1>Paylaştığını yalnızca seçtiğin insanlar görür.</h1>
            <p>Yazdıkların cihazından şifreli çıkar; sunucu ne yazdığını okuyamaz, kimin yazdığını da görmez.</p>
            {invited && <p class="note">Bir davet bağlantısıyla geldin. Hesabını açınca davet seni bekliyor olacak.</p>}
            <div class="stack">
              <button type="button" class="primary" onClick={() => setView("phone")}>Telefon numaranla başla</button>
              <button type="button" onClick={() => setView("words")}>Numarasız, kelimelerle aç</button>
              <button type="button" class="quiet" onClick={() => setView("restore")}>Hesabım var, kelimelerimle gir</button>
            </div>
          </>
        )}
        {view === "phone" && <Phone onOpen={onOpen} back={() => setView("welcome")} />}
        {view === "words" && <Words onOpen={onOpen} back={() => setView("welcome")} />}
        {view === "restore" && <Restore onOpen={onOpen} back={() => setView("welcome")} />}
        {view === "unlock" && <Unlock onOpen={onOpen} forget={() => (wipeDevice(), setView("welcome"))} />}
      </main>
    </div>
  );
}

export function PasswordField({ value, onChange, label = "Parola belirle" }: { value: string; onChange: (v: string) => void; label?: string }) {
  return (
    <label>
      {label}
      <input type="password" autocomplete="new-password" required minLength={MIN_PASSWORD} value={value} onInput={(e) => onChange(e.currentTarget.value)} />
      <small>En az {MIN_PASSWORD} karakter. Kilidi açar ve yeni cihazda girişte sorulur. Sunucu bu parolayı görmez.</small>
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

function Words({ onOpen, back }: { onOpen: (c: Client) => void; back: () => void }) {
  const [phrase, setPhrase] = useState("");
  if (phrase) return <Create phrase={phrase} onOpen={onOpen} />;
  return (
    <>
      <h1>Hesabının kelimeleri</h1>
      <MakePhrase
        intro="Hesabın bu kelimelerdir. Kâğıda yaz ve sakla: kaybedersen kimse geri getiremez, gören herkes hesabına girebilir."
        onDone={setPhrase} onBack={back}
      />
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
          saveDevice(backup);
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
          body="İçeriğin şifreli olduğu için parolanı biz sıfırlayamayız. Kurtarma ifaden varsa vazgeçip onunla gir. Yoksa bu numarayla boş bir hesap açabilirsin; eski hesabın numaradan ayrılır."
          action="Yeni hesap aç"
          onConfirm={startOver}
          onClose={() => setAsk(false)}
        />
      )}
    </form>
  );
}

function Create({ ticket, phrase: given, onOpen }: { ticket?: Ticket; phrase?: string; onOpen: (c: Client) => void }) {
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
          const phrase = given ?? createPhrase();
          const box = await lockWithPassword(phrase, pw);
          const c = await Client.create(phrase, name.trim(), ticket ?? null, box, { findable });
          saveDevice(box);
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
          <p class="meta">Parolanı unutursan hesabını yalnızca kurtarma kelimelerin açar. Girişten sonra Ayarlar'dan alıp sakla.</p>
        </>
      )}
      <ErrorLine text={t.error} />
      <button class="primary" disabled={t.busy}>{t.busy ? "Hesap açılıyor…" : "Hesabı aç"}</button>
    </form>
  );
}

function Restore({ onOpen, back }: { onOpen: (c: Client) => void; back: () => void }) {
  const [phrase, setPhrase] = useState("");
  const [pw, setPw] = useState("");
  const t = useTask();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void t.run(async () => {
          if (!isPhrase(phrase)) throw new Error("Bu kelimeler geçerli bir kurtarma ifadesi değil. Yazımı ve sırayı kontrol et.");
          const c = await Client.open(normalizePhrase(phrase));
          // Numara artık bu hesaba bağlı değilse parola yalnızca bu cihazda geçerli olur.
          saveDevice(await c.changePassword(pw).catch(() => lockWithPassword(c.phrase, pw)));
          onOpen(c);
        });
      }}
    >
      <h1>Hesabını geri getir</h1>
      <label>
        12 ya da 15 kelimen
        <textarea rows={3} autocomplete="off" autocapitalize="none" spellcheck={false} required value={phrase} onInput={(e) => setPhrase(e.currentTarget.value)} />
      </label>
      <PasswordField label="Bu cihaz için parola" value={pw} onChange={setPw} />
      <ErrorLine text={t.error} />
      <div class="stack">
        <button class="primary" disabled={t.busy}>{t.busy ? "Hesap getiriliyor…" : "Geri getir"}</button>
        <button type="button" class="quiet" onClick={back}>Geri dön</button>
      </div>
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
          const phrase = await unlockWithPassword(deviceKey(), pw).catch(() => {
            throw new Error("Parola yanlış.");
          });
          onOpen(await Client.open(phrase));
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
          body={`Hesabın silinmez. Geri dönmek için kurtarma kelimelerin, numaran kayıtlıysa numaran ve parolan gerekir.${walletWarning()}`}
          action="Cihazdan kaldır"
          onConfirm={forget}
          onClose={() => setAsk(false)}
        />
      )}
    </form>
  );
}
