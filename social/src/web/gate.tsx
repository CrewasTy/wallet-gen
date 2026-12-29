// Giriş kapısı: hesap açma, kurtarma ve kilit ekranı.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Client, type Ticket } from "../client";
import { createPhrase, deviceBox, isPhrase, lockWithPassword, normalizePhrase, openDevice, unlockWithPassword } from "../crypto";
import { MAX_NAME } from "../state";
import { hasWallet, removeWallet, storeWallet } from "../wallet";
import { dropAlerts } from "./alerts";
import { link } from "./link";
import { applyTheme, forgetTheme } from "./look";
import { Notice, useConfig } from "./notice";
import { Visitor } from "./visitor";
import { MakePhrase } from "./words";
import { CodeStep, Confirm, ErrorLine, Page, PhoneField, PhoneSteps, Segments, askCode, errorText, useTask } from "./ui";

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

/** Giriş ekranında yazılanlar; kod gelene kadar yalnızca bellekte durur. */
interface Entry {
  phone: string;
  pw: string;
}

export function Gate({ onOpen }: { onOpen: (c: Client) => void }) {
  const [view, setView] = useState<"welcome" | "phone" | "wallet" | "unlock">(hasDeviceKey() ? "unlock" : "welcome");
  const [mode, setMode] = useState<"join" | "enter">("join");
  const [entry, setEntry] = useState<Entry>({ phone: "", pw: "" });
  const [anew, setAnew] = useState(false);
  const [notice, setNotice] = useState(false);
  /** Açık profil bağlantısıyla gelen, hesabı olmadan da bakabilir. */
  const [looking, setLooking] = useState(!hasDeviceKey() && !!link.profile());
  const [, redraw] = useState(0);
  const phone = useConfig()?.sms !== false;
  const joining = mode === "join";
  const back = () => (setAnew(false), setView("welcome"));
  const rules = (text: string) => <button type="button" class="link" onClick={() => (setNotice(true), scrollTo(0, 0))}>{text}</button>;
  const terms = <>Kayıt olarak {rules("kuralları ve gizlilik bildirimini")} kabul edersin.</>;
  // Bu ekrandayken açılan bağlantı da işlesin.
  useEffect(() => {
    const hash = () => {
      if (link.take()) (redraw((n) => n + 1), setLooking(!hasDeviceKey() && !!link.profile()));
    };
    addEventListener("hashchange", hash);
    return () => removeEventListener("hashchange", hash);
  }, []);
  const target = link.profile();
  if (looking && target) return <Visitor key={target.sign} target={target} onEnter={(who, ref) => (link.aim(who, ref), setLooking(false), scrollTo(0, 0))} />;
  const arrived = target ? (
    <div class="note stack">
      <p>Bir profil bağlantısıyla geldin. Girince açılacak.</p>
      <div class="row"><button type="button" onClick={() => setLooking(true)}>Girmeden bak</button></div>
    </div>
  ) : link.is("profil") ? <p class="note">Bu profil bağlantısı eksik ya da hatalı. Tamamını kopyaladığından emin ol.</p>
    : link.waiting() && <p class="note">Bir davetle geldin. Girince seni bekliyor olacak.</p>;
  return (
    <>
      {notice && (
        <main class="reading">
          <Page title="Kurallar ve gizlilik" onBack={() => setNotice(false)} />
          <Notice />
        </main>
      )}
      {/* Bildirim okunurken gizlenir ama kapanmaz: yazılanlar ve onaylanan kod kaybolmasın. */}
      <div class="gate" hidden={notice}>
        <div class="drape" aria-hidden="true" />
        <main class="gate-panel">
          <p class="wordmark">Perde</p>
          {view === "welcome" && (
            <>
              <h1>Perde'ye hoş geldin.</h1>
              <p class="lead">Senin gizliliğin, bizim sunumumuz.</p>
              {arrived}
              <Segments bare legend="Kayıt ol ya da giriş yap" value={mode} options={[["join", "Kayıt ol"], ["enter", "Giriş yap"]]} onChange={setMode} />
              {joining || !phone ? (
                <div class="stack">
                  {phone && <button type="button" class="primary" onClick={() => setView("phone")}>Telefonla kayıt ol</button>}
                  <button type="button" class={phone ? "" : "primary"} onClick={() => setView("wallet")}>{joining ? "Cüzdanla kayıt ol" : "Cüzdanla giriş yap"}</button>
                </div>
              ) : (
                <EnterForm start={entry} onCode={(e) => (setEntry(e), setView("phone"))} onWallet={() => setView("wallet")} onForgot={(e) => (setEntry(e), setAnew(true), setView("phone"))} />
              )}
              {joining ? (
                <p class="meta">{phone ? "Hangisiyle başlarsan başla, diğerini sonra bağlayabilirsin." : "Cüzdanın yoksa bir dakikada burada oluşturursun."} {terms}</p>
              ) : <p class="meta">{rules("Kurallar ve gizlilik bildirimi")}</p>}
            </>
          )}
          {view === "phone" && <Phone entry={joining ? undefined : entry} anew={anew} terms={terms} onOpen={onOpen} back={back} />}
          {view === "wallet" && <ByWallet joining={joining} terms={terms} onOpen={onOpen} back={back} />}
          {view === "unlock" && <Unlock note={arrived} onOpen={onOpen} forget={() => (wipeDevice(), applyTheme(), setMode("enter"), setView("welcome"))} />}
        </main>
      </div>
    </>
  );
}

function OwnPassword({ value, onChange, focus = false }: { value: string; onChange: (v: string) => void; focus?: boolean }) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => void (focus && field.current?.focus()), []);
  return (
    <label>
      Parolan
      <input ref={field} type="password" autocomplete="current-password" required value={value} onInput={(e) => onChange(e.currentTarget.value)} />
    </label>
  );
}

const Forgot = ({ onConfirm, onClose }: { onConfirm: () => void; onClose: () => void }) => (
  <Confirm
    title="Sıfırdan başlansın mı?"
    body="İçeriğin şifreli olduğu için parolanı biz sıfırlayamayız. Cüzdan bağladıysan vazgeçip onunla gir. Yoksa bu numarayla boş bir hesap açabilirsin; eski hesabın numaradan ayrılır."
    action="Yeni hesap aç"
    onConfirm={onConfirm}
    onClose={onClose}
  />
);

/** Telefon ve parolayla giriş. Kod onaylanınca hesap doğrudan açılır. */
function EnterForm({ start, onCode, onWallet, onForgot }: { start: Entry; onCode: (e: Entry) => void; onWallet: () => void; onForgot: (e: Entry) => void }) {
  const [phone, setPhone] = useState(start.phone);
  const [pw, setPw] = useState(start.pw);
  const [ask, setAsk] = useState(false);
  const t = useTask();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void t.run(async () => {
          await askCode(phone);
          onCode({ phone, pw });
        });
      }}
    >
      <PhoneField value={phone} onChange={setPhone} hint="Numaranın sende olduğunu görmek için tek kullanımlık bir kod göndereceğiz." />
      <OwnPassword value={pw} onChange={setPw} />
      <ErrorLine text={t.error} />
      <div class="stack">
        <button class="primary" disabled={t.busy}>{t.busy ? "Kod gönderiliyor…" : "Giriş yap"}</button>
        <button type="button" onClick={onWallet}>Cüzdanla giriş yap</button>
        <button type="button" class="quiet" onClick={() => setAsk(true)}>Parolamı unuttum</button>
      </div>
      {ask && <Forgot onConfirm={() => onForgot({ phone, pw: "" })} onClose={() => setAsk(false)} />}
    </form>
  );
}

/** Aranan hesap yoksa aynı numara ya da cüzdanla kayda geçilir; baştan başlamak gerekmez. */
const Missing = ({ title, body, action, terms, onJoin, onBack }: {
  title: string; body: string; action: string; terms: ComponentChildren; onJoin: () => void; onBack: () => void;
}) => (
  <>
    <h1>{title}</h1>
    <p>{body}</p>
    <div class="stack">
      <button type="button" class="primary" onClick={onJoin}>{action}</button>
      <button type="button" class="quiet" onClick={onBack}>Geri dön</button>
    </div>
    <p class="meta">{terms}</p>
  </>
);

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

/** Cüzdanla girenin parolası yalnızca bu cihazı kilitler; başka cihazda kelimelerle girilir. */
const DEVICE = { label: "Bu cihaz için parola", hint: "Perde'yi bu cihazda açarken sorulur. Sunucu bu parolayı görmez." };

/** Telefonun yedeğini parolayla açar, hesabı getirir ve bu cihaza kaydeder. */
async function openBackup(backup: string, pw: string): Promise<Client> {
  const phrase = await unlockWithPassword(backup, pw).catch(() => {
    throw new Error("Parola yanlış.");
  });
  const c = await Client.open(phrase);
  saveDevice(deviceBox(backup));
  return c;
}

/** `entry`: giriş ekranında yazılanlar; yalnızca kod bekleniyor. `anew`: parolasını unutan kişi aynı numarayla yeni hesap açıyor. */
function Phone({ entry, anew, terms, onOpen, back }: { entry?: Entry; anew: boolean; terms: ComponentChildren; onOpen: (c: Client) => void; back: () => void }) {
  const [ticket, setTicket] = useState<Ticket>();
  const [fresh, setFresh] = useState(anew);
  const [error, setError] = useState("");
  if (!ticket)
    return entry && !anew ? (
      <>
        <h1>Kodu gir</h1>
        <CodeStep
          phone={entry.phone} action="Giriş yap" busy="Hesabın açılıyor…" onBack={back}
          onTicket={async (x) => {
            // Kod tek kullanımlık: parola yanlışsa ya da bağlantı koparsa yeni kod istemeden parola ekranından sürer.
            if (x.backup) await openBackup(x.backup, entry.pw).then(onOpen, (e) => (setError(errorText(e)), setTicket(x)));
            else setTicket(x);
          }}
        />
      </>
    ) : (
      <>
        <h1>Numaranı onayla</h1>
        <PhoneSteps start={entry?.phone} onTicket={setTicket} onBack={back} />
      </>
    );
  if (ticket.backup && !fresh) return <Login backup={ticket.backup} first={error} onOpen={onOpen} startOver={() => setFresh(true)} />;
  if (entry && !fresh)
    return (
      <Missing
        title="Bu numarayla hesap yok" body="Cüzdanınla ya da başka bir numarayla kayıt olmuş olabilirsin." action="Bu numarayla kayıt ol"
        terms={terms} onJoin={() => setFresh(true)} onBack={back}
      />
    );
  return <Create ticket={ticket} onOpen={onOpen} />;
}

/** Yeni cüzdan oluşturur ya da kelimelerle girer. Kelimeler bir hesaba bağlıysa hesap doğrudan açılır, değilse kayda geçilir. */
function ByWallet({ joining, terms, onOpen, back }: { joining: boolean; terms: ComponentChildren; onOpen: (c: Client) => void; back: () => void }) {
  const [step, setStep] = useState<"pick" | "new" | "have" | "missing" | "create">(joining ? "pick" : "have");
  const [words, setWords] = useState("");
  const [pw, setPw] = useState("");
  const t = useTask();
  if (step === "create") return <Create wallet={words} password={pw} onOpen={onOpen} />;
  if (step === "missing")
    return (
      <Missing
        title="Bu cüzdana bağlı hesap yok" body="Telefonunla ya da başka bir cüzdanla kayıt olmuş olabilirsin." action="Bu cüzdanla kayıt ol"
        terms={terms} onJoin={() => setStep("create")} onBack={() => setStep("have")}
      />
    );
  if (step === "new")
    return (
      <>
        <h1>Cüzdanının kelimeleri</h1>
        <MakePhrase
          intro="Bu kelimeler hem cüzdanın hem girişindir. Kâğıda yaz: kaybedersen kimse geri getiremez, gören herkes paranı alabilir."
          onDone={(p) => (setWords(p), setPw(""), setStep("create"))} onBack={() => setStep("pick")}
        />
      </>
    );
  if (step === "have")
    return (
      <form onSubmit={(e) => {
        e.preventDefault();
        void t.run(async () => {
          if (!isPhrase(words)) throw new Error("Bu kelimeler geçerli değil. Yazımı ve sırayı kontrol et.");
          const p = normalizePhrase(words);
          setWords(p);
          // Eski sürümde kelimelerle açılmış hesaplar doğrudan bu kelimelerle açılır.
          const phrase = (await Client.phraseByWallet(p)) ?? ((await Client.exists(p)) ? p : null);
          if (!phrase) return setStep(joining ? "create" : "missing");
          const c = await Client.open(phrase);
          const box = await lockWithPassword(phrase, pw);
          await storeWallet(p, pw, c.keys.vault);
          saveDevice(deviceBox(box));
          onOpen(c);
        });
      }}>
        <h1>{joining ? "Cüzdanınla kayıt ol" : "Cüzdanla giriş yap"}</h1>
        <label>
          Cüzdanının kelimeleri
          <textarea rows={3} autocomplete="off" autocapitalize="none" spellcheck={false} required value={words} onInput={(e) => setWords(e.currentTarget.value)} />
          <small>Cihazından çıkmaz. Yalnızca adresini bildiğin, güvendiğin sitede yaz.</small>
        </label>
        <PasswordField {...DEVICE} value={pw} onChange={setPw} />
        <ErrorLine text={t.error} />
        <div class="stack">
          <button class="primary" disabled={t.busy}>{t.busy ? (joining ? "Bakılıyor…" : "Hesabın açılıyor…") : joining ? "Devam et" : "Giriş yap"}</button>
          <button type="button" class="quiet" onClick={() => (joining ? setStep("pick") : back())}>Geri dön</button>
        </div>
      </form>
    );
  return (
    <>
      <h1>Cüzdanla kayıt ol</h1>
      <div class="stack">
        <button type="button" class="primary" onClick={() => setStep("new")}>Yeni cüzdan oluştur</button>
        <button type="button" onClick={() => setStep("have")}>Cüzdanım var</button>
        <button type="button" class="quiet" onClick={back}>Geri dön</button>
      </div>
    </>
  );
}

/** Numaranın bir hesabı var. `first`: giriş ekranında yazılan parola açmadıysa nedeni. */
function Login({ backup, first, onOpen, startOver }: { backup: string; first: string; onOpen: (c: Client) => void; startOver: () => void }) {
  const [pw, setPw] = useState("");
  const [ask, setAsk] = useState(false);
  const t = useTask(first);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void t.run(async () => onOpen(await openBackup(backup, pw)));
      }}
    >
      <h1>Tekrar hoş geldin</h1>
      {!first && <p>Bu numarayla açılmış bir hesabın var. Parolanla gir.</p>}
      <OwnPassword focus value={pw} onChange={setPw} />
      <ErrorLine text={t.error} />
      <div class="stack">
        <button class="primary" disabled={t.busy}>{t.busy ? "Hesabın açılıyor…" : "Giriş yap"}</button>
        <button type="button" class="quiet" onClick={() => setAsk(true)}>Parolamı unuttum</button>
      </div>
      {ask && <Forgot onConfirm={startOver} onClose={() => setAsk(false)} />}
    </form>
  );
}

/** `password`: önceki adımda seçildiyse yeniden sorulmaz. */
function Create({ ticket, wallet, password = "", onOpen }: { ticket?: Ticket; wallet?: string; password?: string; onOpen: (c: Client) => void }) {
  const [name, setName] = useState("");
  const [pw, setPw] = useState(password);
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
        <small>Takma ad olabilir, sonra değiştirirsin. Profilin gizli başlar: adını yalnızca takipçilerin, istek gönderdiklerin ve gruplarındakiler görür.</small>
      </label>
      {!password && <PasswordField {...(wallet && DEVICE)} value={pw} onChange={setPw} />}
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

function Unlock({ note, onOpen, forget }: { note: ComponentChildren; onOpen: (c: Client) => void; forget: () => void }) {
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
      {note}
      <OwnPassword focus value={pw} onChange={setPw} />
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
