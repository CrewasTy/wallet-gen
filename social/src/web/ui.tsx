import { type ComponentChildren, createContext } from "preact";
import { useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { encode } from "uqr";
import { Client, type Ticket } from "../client";
import type { ImageRef } from "../state";
import { splitLinks } from "../text";
import { Media, useImage, useNear } from "./media";

export const errorText = (e: unknown) =>
  e instanceof TypeError ? "Sunucuya ulaşılamadı. Bağlantını kontrol et." : e instanceof Error ? e.message : String(e);

/** Hareketi azaltmak isteyenin cihazında kaydırma ve geçiş anında olur. */
export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export const toTop = () => scrollTo({ top: 0, behavior: calm() ? "instant" : "smooth" });

/** Aynı anda tek iş çalıştırır; hatayı yakalayıp gösterilecek metne çevirir. `first`: önceki adımdan kalan hata. */
export function useTask(first = ""): { busy: boolean; error: string; run: (fn: () => unknown) => Promise<boolean> } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(first);
  const active = useRef(false);
  const run = async (fn: () => unknown) => {
    if (active.current) return false;
    active.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      active.current = false;
      setBusy(false);
    }
  };
  return { busy, error, run };
}

export const ErrorLine = ({ text }: { text: string }) => (text ? <p class="error" role="alert">{text}</p> : null);

/** Kişiye özel sabit renk. */
export const colorOf = (id: string) => `oklch(0.47 0.09 ${[...id.slice(0, 6)].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 360, 7)})`;

/** Profil fotoğrafı, yoksa adın ilk harfi. `img` null ise bilinen fotoğraf da gösterilmez; `src`: henüz yüklenmemiş seçim. */
export function Avatar({ id, name, size = 40, img, src }: { id: string; name: string; size?: number; img?: ImageRef | null; src?: string }) {
  const { face } = useContext(Media);
  const photo = img === undefined ? face(id) : (img ?? undefined);
  const [ref, near] = useNear<HTMLSpanElement>(!photo);
  const { url } = useImage(photo, near);
  return (
    <span ref={ref} class="avatar" aria-hidden="true" style={{ width: `${size}px`, height: `${size}px`, fontSize: `${size * 0.42}px`, background: colorOf(id) }}>
      {src || url ? <img src={src || url} alt="" /> : ([...name][0] ?? "?").toLocaleUpperCase("tr")}
    </span>
  );
}

/** Üst üste binen yüzler; kalabalığı sayıyla tamamlar. */
export function Faces({ people, total, max = 3 }: { people: { sign: string; name: string }[]; total: number; max?: number }) {
  const shown = people.slice(0, max);
  return (
    <span class="faces" role="img" aria-label={`${total} üye`}>
      {shown.map((m) => <Avatar key={m.sign} id={m.sign} name={m.name} size={28} />)}
      {total > shown.length && <span class="avatar rest" aria-hidden="true">+{total - shown.length}</span>}
    </span>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} aria-label={title} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current?.close()}>
      <div class="dialog-body">
        <h2>{title}</h2>
        {children}
      </div>
    </dialog>
  );
}

/** `good`: geri alınamaz bir silme değil, onay verilen bir adım. */
export function Confirm(p: { title: string; body: string; action: string; good?: boolean; onConfirm: () => unknown; onClose: () => void }) {
  const t = useTask();
  return (
    <Modal title={p.title} onClose={p.onClose}>
      <p>{p.body}</p>
      <ErrorLine text={t.error} />
      <div class="row end">
        <button type="button" class="quiet" onClick={p.onClose}>Vazgeç</button>
        <button type="button" class={p.good ? "primary" : "danger"} disabled={t.busy} onClick={async () => (await t.run(p.onConfirm)) && p.onClose()}>{p.action}</button>
      </div>
    </Modal>
  );
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, set] = useState("");
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          set("Kopyalandı");
        } catch {
          set("Kopyalanamadı, metni elle seç");
        }
        setTimeout(() => set(""), 2500);
      }}
    >
      <span aria-live="polite">{state || label}</span>
    </button>
  );
}

/** Telefonun kendi paylaşma menüsü: bağlantıyı istediği uygulamadan gönderir. */
export const SendButton = ({ url }: { url: string }) =>
  "share" in navigator ? <button type="button" class="primary" onClick={() => void navigator.share({ url }).catch(() => {})}><Icon name="share" />Gönder</button> : null;

/** Kullanıcı metni. Bağlantının gerçek adresi hep görünür; açılan siteye nereden gelindiği söylenmez. */
export const Rich = ({ text }: { text: string }) => (
  <span class="text">
    {splitLinks(text).map((p, i) => (p.url ? <a key={i} href={p.url} target="_blank" rel="noopener noreferrer">{p.text}</a> : p.text))}
  </span>
);

export function Qr({ text, label }: { text: string; label: string }) {
  const { size, path } = useMemo(() => {
    const qr = encode(text, { border: 2 });
    return { size: qr.size, path: qr.data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ""))).join("") };
  }, [text]);
  return <svg class="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shape-rendering="crispEdges"><path d={path} /></svg>;
}

/** Tek seçimlik, yan yana düğmeler. `bare`: başlığı yalnızca ekran okuyucu söyler. */
export function Segments<T extends string | number>({ legend, value, options, onChange, bare = false }: {
  legend: string; value: T; options: [T, string][]; onChange: (v: T) => void; bare?: boolean;
}) {
  const name = useMemo(() => `s${Math.random()}`, []);
  return (
    <fieldset aria-label={bare ? legend : undefined}>
      {!bare && <legend>{legend}</legend>}
      <div class="segments">
        {options.map(([v, label]) => <label key={v}><input type="radio" name={name} checked={v === value} onChange={() => onChange(v)} />{label}</label>)}
      </div>
    </fieldset>
  );
}

const rel = new Intl.RelativeTimeFormat("tr", { numeric: "auto" });
export function ago(ts: number, now = Date.now()) {
  const m = Math.round((ts - now) / 60_000);
  if (m > -1) return "şimdi";
  if (m > -60) return rel.format(m, "minute");
  if (m > -1440) return rel.format(Math.round(m / 60), "hour");
  return rel.format(Math.round(m / 1440), "day");
}
export function left(exp: number, now = Date.now()) {
  if (exp === 0) return "silinene kadar durur";
  const h = (exp - now) / 3_600_000;
  if (h < 1.5) return `${Math.max(1, Math.round(h * 60))} dakika sonra silinir`;
  return h < 36 ? `${Math.round(h)} saat sonra silinir` : `${Math.round(h / 24)} gün sonra silinir`;
}

const LIFETIMES: [number, string][] = [
  [1 / 24, "1 saat kalsın"], [1, "1 gün kalsın"], [7, "7 gün kalsın"], [30, "30 gün kalsın"], [365, "1 yıl kalsın"], [0, "Ben silene kadar kalsın"],
];
export const Days = ({ value, onChange, label, placeholder }: { value?: number; onChange: (n: number) => void; label: string; placeholder?: string }) => (
  <select aria-label={label} value={value === undefined ? "" : String(value)} onChange={(e) => onChange(Number(e.currentTarget.value))}>
    {placeholder && <option value="" disabled>{placeholder}</option>}
    {LIFETIMES.map(([d, text]) => <option key={d} value={String(d)}>{text}</option>)}
  </select>
);

export const PhoneField = ({ value, onChange, hint }: { value: string; onChange: (v: string) => void; hint: string }) => (
  <label>
    Telefon numaran
    <input type="tel" autocomplete="tel" required placeholder="+90 532 123 45 67" value={value} onInput={(e) => onChange(e.currentTarget.value)} />
    <small>{hint}</small>
  </label>
);

/** Bir numaraya dakikada bir kod gider. Geri dönüp yeniden devam eden, az önce gelen koduyla sürer. */
let sent = { phone: "", at: 0 };
export async function askCode(phone: string, again = false) {
  if (!again && sent.phone === phone && Date.now() - sent.at < 60_000) return;
  await Client.requestCode(phone);
  sent = { phone, at: Date.now() };
}

/** Telefona gelen kod. Altı hane dolunca kendiliğinden onaylanır. */
export function CodeStep({ phone, action = "Kodu onayla", busy = "Onaylanıyor…", onTicket, onBack }: {
  phone: string; action?: string; busy?: string; onTicket: (t: Ticket) => unknown; onBack: () => void;
}) {
  const [code, setCode] = useState("");
  const [again, setAgain] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const t = useTask();
  useEffect(() => field.current?.focus(), []);
  const confirm = (v: string) => t.run(async () => {
    setAgain("");
    const ticket = await Client.confirmCode(phone, v);
    sent.phone = "";
    await onTicket(ticket);
  });
  const resend = () => t.run(async () => {
    setAgain("Yeni kod gönderiliyor…");
    await askCode(phone, true).catch((e) => (setAgain(""), Promise.reject(e)));
    setAgain("Yeni kod gönderildi.");
    setCode("");
    field.current?.focus();
  });
  return (
    <form onSubmit={(e) => (e.preventDefault(), void confirm(code))}>
      <label>
        {phone} numarasına gelen kod
        <input
          ref={field} class="code" inputMode="numeric" autocomplete="one-time-code" required minLength={6} value={code}
          onInput={(e) => {
            const v = (e.currentTarget.value = e.currentTarget.value.replace(/\D/g, "").slice(0, 6));
            setCode(v);
            if (v.length === 6) void confirm(v);
          }}
        />
      </label>
      {again && <p class="note" role="status">{again}</p>}
      <ErrorLine text={t.error} />
      <div class="stack">
        <button class="primary" disabled={t.busy}>{t.busy && !again ? busy : action}</button>
        <button type="button" class="quiet" disabled={t.busy} onClick={resend}>Yeni kod gönder</button>
        <button type="button" class="quiet" onClick={onBack}>Numarayı düzelt</button>
      </div>
    </form>
  );
}

/** Numara ve SMS kodu adımları; hem kayıtta hem numara değiştirirken kullanılır. */
export function PhoneSteps({ start = "", onTicket, onBack }: { start?: string; onTicket: (t: Ticket) => void; onBack: () => void }) {
  const [phone, setPhone] = useState(start);
  const [waiting, setWaiting] = useState(false);
  const t = useTask();
  if (waiting) return <CodeStep phone={phone} onTicket={onTicket} onBack={() => setWaiting(false)} />;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void t.run(async () => {
          await askCode(phone);
          setWaiting(true);
        });
      }}
    >
      <PhoneField value={phone} onChange={setPhone} hint="Tek kullanımlık bir kod göndereceğiz. Sunucuda numaranın kendisi değil, özeti saklanır." />
      <ErrorLine text={t.error} />
      <div class="stack">
        <button class="primary" disabled={t.busy}>{t.busy ? "Gönderiliyor…" : "Kod gönder"}</button>
        <button type="button" class="quiet" onClick={onBack}>Geri dön</button>
      </div>
    </form>
  );
}

const ICONS = {
  home: "M4 11.5 12 5l8 6.5V20h-5.5v-5h-5v5H4z",
  group: "M9 11a3.25 3.25 0 1 0 0-6.5A3.25 3.25 0 0 0 9 11zM2.75 19.5c.3-3.4 2.8-5.5 6.25-5.5s5.95 2.1 6.25 5.5M16 5a3 3 0 0 1 0 5.8M17.8 14.3c2 .7 3.2 2.5 3.45 5.2",
  chat: "M4 5h16v11.5h-8.5L7 20v-3.5H4z",
  wallet: "M4 7.5V18a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 18V9H5.5A1.5 1.5 0 0 1 4 7.5zm0 0A1.5 1.5 0 0 1 5.5 6H17v3M16 14.2h.5",
  gear: "M10.2 5.49L10.48 3.13L13.52 3.13L13.8 5.49L15.33 6.13L17.2 4.65L19.35 6.8L17.87 8.67L18.51 10.2L20.87 10.48L20.87 13.52L18.51 13.8L17.87 15.33L19.35 17.2L17.2 19.35L15.33 17.87L13.8 18.51L13.52 20.87L10.48 20.87L10.2 18.51L8.67 17.87L6.8 19.35L4.65 17.2L6.13 15.33L5.49 13.8L3.13 13.52L3.13 10.48L5.49 10.2L6.13 8.67L4.65 6.8L6.8 4.65L8.67 6.13zM12 14.75a2.75 2.75 0 1 0 0-5.5 2.75 2.75 0 0 0 0 5.5z",
  heart: "M12 19.5S4 15 4 9.3A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 8 2.3c0 5.7-8 10.2-8 10.2z",
  more: "M6 12h.01M12 12h.01M18 12h.01",
  image: "M4 5h16v14H4zM4 16l4.5-4.5 4 4 3-3L20 17M15.5 9h.01",
  people: "M12 11.5a3.75 3.75 0 1 0 0-7.5 3.75 3.75 0 0 0 0 7.5zM4.5 20c.4-4 3.4-6 7.5-6s7.1 2 7.5 6",
  back: "M14.5 5.5 8 12l6.5 6.5",
  next: "M9.5 5.5 16 12l-6.5 6.5",
  up: "M12 19V5.5M6 11.5l6-6 6 6",
  drop: "M12 3.5c3.6 4.2 5.75 7 5.75 10a5.75 5.75 0 0 1-11.5 0c0-3 2.15-5.8 5.75-10zM9.25 14a2.75 2.75 0 0 0 2.75 2.75",
  lock: "M6 10.75h12V20H6zM8.75 10.75V8a3.25 3.25 0 0 1 6.5 0v2.75",
  key: "M15 14a5 5 0 1 0-4.7-3.3L4 17v3h3v-2h2v-2h2l1.3-2.3A5 5 0 0 0 15 14zM16 8.5h.01",
  eye: "M2.75 12S6 6 12 6s9.25 6 9.25 6S18 18 12 18s-9.25-6-9.25-6zM12 14.75a2.75 2.75 0 1 0 0-5.5 2.75 2.75 0 0 0 0 5.5z",
  shuffle: "M4 7h3.5l8.5 10H20M4 17h3.5l2.6-3M13.4 10 16 7h4M17.5 4.5 20 7l-2.5 2.5M17.5 14.5 20 17l-2.5 2.5",
  once: "M12 20.5a8.5 8.5 0 1 1 8.5-8.5M20.5 16v4.5M10.75 9.25 12.5 8v8",
  check: "M5 12.5 10 17.5 19.5 7",
  alert: "M12 4.5 21 20H3zM12 10.5v4M12 17.25h.01",
  work: "M4 8.5h16V19H4zM9 8.5V6.25A1.25 1.25 0 0 1 10.25 5h3.5A1.25 1.25 0 0 1 15 6.25V8.5M4 13h16M12 12v2",
  star: "m12 4 2.4 5 5.6.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.6-.8z",
  pin: "M9 4h6l-.75 5.5L17.5 13h-11l3.25-3.5zM12 13v7",
  phone: "M7.5 3.5h9v17h-9zM11 17.5h2",
  bell: "M12 4a5.5 5.5 0 0 1 5.5 5.5v4.25L19.25 17H4.75l1.75-3.25V9.5A5.5 5.5 0 0 1 12 4zM10 20h4",
  repeat: "M7 7h9a3 3 0 0 1 3 3v2M17 17H8a3 3 0 0 1-3-3v-2M9.5 4.5 7 7l2.5 2.5M14.5 14.5 17 17l-2.5 2.5",
  globe: "M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17zM3.75 12h16.5M12 3.5c2.3 2.4 3.4 5.2 3.4 8.5s-1.1 6.1-3.4 8.5c-2.3-2.4-3.4-5.2-3.4-8.5s1.1-6.1 3.4-8.5z",
  share: "M12 15V4M8 7.75 12 3.75l4 4M6.5 11H5v9h14v-9h-1.5",
  add: "M10 11.5A3.5 3.5 0 1 0 10 4.5a3.5 3.5 0 0 0 0 7zM3.5 19.5c.3-3.6 2.9-5.5 6.5-5.5s6.2 1.9 6.5 5.5M19 7.5v5M16.5 10h5",
  close: "M6.5 6.5l11 11M17.5 6.5l-11 11",
  info: "M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17zM12 11v5.25M12 7.75h.01",
} as const;
export const Icon = ({ name }: { name: keyof typeof ICONS }) => (
  <svg class={`icon icon-${name}`} viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[name]} /></svg>
);
export const Back = ({ onClick, phone = false }: { onClick: () => void; phone?: boolean }) => (
  <button type="button" class={`round back ${phone ? "phone-only" : ""}`} aria-label="Geri" onClick={onClick}><Icon name="back" /></button>
);
/** Telefonda alt çubuğa sığmayan Hareketler, ana sayfaların sağ üstünde durur. */
export const OpenNews = createContext<{ n: number; open: () => void } | undefined>(undefined);
/** `leave`: menüden açılan ama telefonda menüde olmayan sayfanın çıkışı; geniş ekranda görünmez. */
export function Page({ title, children, onBack, leave }: { title: string; children?: ComponentChildren; onBack?: () => void; leave?: () => void }) {
  const news = useContext(OpenNews);
  const out = onBack ?? leave;
  return (
    <header class="page">
      {out && <Back onClick={out} phone={!onBack} />}
      <h1>{title}</h1>
      {children}
      {!out && news && (
        <button type="button" class="round corner phone-only" aria-label={news.n ? `Hareketler, ${news.n} yeni` : "Hareketler"} onClick={news.open}>
          <Icon name="bell" />{news.n > 0 && <span class="badge">{news.n}</span>}
        </button>
      )}
    </header>
  );
}
