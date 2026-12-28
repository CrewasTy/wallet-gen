// Giriş kapısı: hesap açma, kurtarma ve kilit ekranı.
import { useState } from "preact/hooks";
import { Client } from "../client";
import { createPhrase, isPhrase, lockWithPassword, normalizePhrase, unlockWithPassword } from "../crypto";
import { MAX_NAME } from "../state";
import { Confirm, CopyButton, ErrorLine, useTask } from "./ui";

const STORE = "perde.key";
export const hasDeviceKey = () => localStorage.getItem(STORE) !== null;
export const wipeDevice = () => localStorage.removeItem(STORE);

const MIN_PASSWORD = 8;

export function Gate({ onOpen, invited }: { onOpen: (c: Client) => void; invited: boolean }) {
  const [view, setView] = useState<"welcome" | "create" | "restore" | "unlock">(hasDeviceKey() ? "unlock" : "welcome");
  return (
    <div class="gate">
      <div class="drape" aria-hidden="true" />
      <main class="gate-panel">
        <p class="wordmark">Perde</p>
        {view === "welcome" && (
          <>
            <h1>Paylaştığını yalnızca seçtiğin insanlar görür.</h1>
            <p>Telefon ya da e-posta istemez. Yazdıkların cihazından şifreli çıkar; sunucu ne yazdığını okuyamaz, kimin yazdığını da görmez.</p>
            {invited && <p class="note">Bir davet bağlantısıyla geldin. Hesabını açınca davet seni bekliyor olacak.</p>}
            <div class="stack">
              <button type="button" class="primary" onClick={() => setView("create")}>Hesap aç</button>
              <button type="button" onClick={() => setView("restore")}>Kurtarma ifadem var</button>
            </div>
          </>
        )}
        {view === "create" && <Create onOpen={onOpen} back={() => setView("welcome")} />}
        {view === "restore" && <Restore onOpen={onOpen} back={() => setView("welcome")} />}
        {view === "unlock" && <Unlock onOpen={onOpen} forget={() => (wipeDevice(), setView("welcome"))} />}
      </main>
    </div>
  );
}

function PasswordFields({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label>
      Cihaz parolası
      <input type="password" autocomplete="new-password" required minLength={MIN_PASSWORD} value={value} onInput={(e) => onChange(e.currentTarget.value)} />
      <small>En az {MIN_PASSWORD} karakter. Yalnızca bu cihazdaki kilidi açar, sunucuya gitmez.</small>
    </label>
  );
}

function Create({ onOpen, back }: { onOpen: (c: Client) => void; back: () => void }) {
  const [phrase] = useState(createPhrase);
  const [ask] = useState(() => 1 + Math.floor(Math.random() * 12));
  const [step, setStep] = useState(1);
  const [word, setWord] = useState("");
  const [name, setName] = useState("");
  const [pw, setPw] = useState("");
  const t = useTask();
  const words = phrase.split(" ");

  if (step === 1)
    return (
      <>
        <h1>Kurtarma ifaden</h1>
        <p>Hesabın bu 12 kelimedir. Kâğıda yaz ve sakla: kaybedersen kimse geri getiremez, gören herkes hesabına girebilir.</p>
        <ol class="phrase">{words.map((w) => <li key={w}>{w}</li>)}</ol>
        <div class="stack">
          <button type="button" class="primary" onClick={() => setStep(2)}>Yazdım, devam et</button>
          <CopyButton text={phrase} label="Kopyala" />
          <button type="button" class="quiet" onClick={back}>Geri dön</button>
        </div>
      </>
    );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void t.run(async () => {
          if (word.trim().toLowerCase() !== words[ask - 1]) throw new Error(`${ask}. kelime tutmuyor. Yazdığın listeyi kontrol et.`);
          if (!name.trim()) throw new Error("Bir ad yaz.");
          const box = await lockWithPassword(phrase, pw);
          const c = await Client.create(phrase, name.trim());
          localStorage.setItem(STORE, box);
          onOpen(c);
        });
      }}
    >
      <h1>Son adım</h1>
      <label>
        Kurtarma ifadenin {ask}. kelimesi
        <input autocomplete="off" autocapitalize="none" spellcheck={false} required value={word} onInput={(e) => setWord(e.currentTarget.value)} />
      </label>
      <label>
        Adın
        <input autocomplete="off" required maxLength={MAX_NAME} value={name} onInput={(e) => setName(e.currentTarget.value)} />
        <small>Takma ad olabilir. Yalnızca arkadaşların görür.</small>
      </label>
      <PasswordFields value={pw} onChange={setPw} />
      <ErrorLine text={t.error} />
      <div class="stack">
        <button class="primary" disabled={t.busy}>{t.busy ? "Hesap açılıyor…" : "Hesabı aç"}</button>
        <button type="button" class="quiet" onClick={() => setStep(1)}>Kelimeleri yeniden göster</button>
      </div>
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
          if (!isPhrase(phrase)) throw new Error("Bu 12 kelime geçerli bir kurtarma ifadesi değil. Yazımı ve sırayı kontrol et.");
          const c = await Client.open(normalizePhrase(phrase));
          localStorage.setItem(STORE, await lockWithPassword(c.phrase, pw));
          onOpen(c);
        });
      }}
    >
      <h1>Hesabını geri getir</h1>
      <label>
        12 kelimelik kurtarma ifaden
        <textarea rows={3} autocomplete="off" autocapitalize="none" spellcheck={false} required value={phrase} onInput={(e) => setPhrase(e.currentTarget.value)} />
      </label>
      <PasswordFields value={pw} onChange={setPw} />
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
          const phrase = await unlockWithPassword(localStorage.getItem(STORE) ?? "", pw).catch(() => {
            throw new Error("Parola yanlış.");
          });
          onOpen(await Client.open(phrase));
        });
      }}
    >
      <h1>Perde kapalı</h1>
      <label>
        Cihaz parolası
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
          body="Hesabın silinmez. Geri dönmek için 12 kelimelik kurtarma ifaden gerekir; elinde yoksa hesabına bir daha giremezsin."
          action="Cihazdan kaldır"
          onConfirm={forget}
          onClose={() => setAsk(false)}
        />
      )}
    </form>
  );
}
