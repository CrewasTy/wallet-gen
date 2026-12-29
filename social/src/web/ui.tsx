import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Client, type Ticket } from "../client";

export const errorText = (e: unknown) =>
  e instanceof TypeError ? "Sunucuya ulaşılamadı. Bağlantını kontrol et." : e instanceof Error ? e.message : String(e);

/** Aynı anda tek iş çalıştırır; hatayı yakalayıp gösterilecek metne çevirir. */
export function useTask(): { busy: boolean; error: string; run: (fn: () => unknown) => Promise<boolean> } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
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

export function Avatar({ id, name, size = 40 }: { id: string; name: string; size?: number }) {
  return (
    <span class="avatar" aria-hidden="true" style={{ width: `${size}px`, height: `${size}px`, fontSize: `${size * 0.42}px`, background: colorOf(id) }}>
      {([...name][0] ?? "?").toLocaleUpperCase("tr")}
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

export function Confirm(p: { title: string; body: string; action: string; onConfirm: () => unknown; onClose: () => void }) {
  const t = useTask();
  return (
    <Modal title={p.title} onClose={p.onClose}>
      <p>{p.body}</p>
      <ErrorLine text={t.error} />
      <div class="row end">
        <button type="button" class="quiet" onClick={p.onClose}>Vazgeç</button>
        <button type="button" class="danger" disabled={t.busy} onClick={async () => (await t.run(p.onConfirm)) && p.onClose()}>{p.action}</button>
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

/** Numara ve SMS kodu adımları; hem kayıtta hem numara değiştirirken kullanılır. */
export function PhoneSteps({ onTicket, onBack }: { onTicket: (t: Ticket) => void; onBack: () => void }) {
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const t = useTask();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void t.run(async () => {
          if (sent) return onTicket(await Client.confirmCode(phone, code));
          await Client.requestCode(phone);
          setSent(true);
        });
      }}
    >
      {!sent && (
        <label>
          Telefon numaran
          <input type="tel" autocomplete="tel" required placeholder="+90 532 123 45 67" value={phone} onInput={(e) => setPhone(e.currentTarget.value)} />
          <small>Tek kullanımlık bir kod göndereceğiz. Sunucuda numaranın kendisi değil, özeti saklanır.</small>
        </label>
      )}
      {sent && (
        <label>
          {phone} numarasına gelen kod
          <input key="code" inputMode="numeric" autocomplete="one-time-code" required maxLength={6} autofocus value={code} onInput={(e) => setCode(e.currentTarget.value)} />
        </label>
      )}
      <ErrorLine text={t.error} />
      <div class="stack">
        <button class="primary" disabled={t.busy}>{sent ? "Kodu onayla" : "Kod gönder"}</button>
        {sent && <button type="button" class="quiet" onClick={() => (setSent(false), setCode(""))}>Numarayı düzelt ya da yeni kod iste</button>}
        {!sent && <button type="button" class="quiet" onClick={onBack}>Geri dön</button>}
      </div>
    </form>
  );
}

const ICONS = {
  home: "M4 11.5 12 5l8 6.5V20h-5.5v-5h-5v5H4z",
  group: "M9 11a3.25 3.25 0 1 0 0-6.5A3.25 3.25 0 0 0 9 11zM2.75 19.5c.3-3.4 2.8-5.5 6.25-5.5s5.95 2.1 6.25 5.5M16 5a3 3 0 0 1 0 5.8M17.8 14.3c2 .7 3.2 2.5 3.45 5.2",
  chat: "M4 5h16v11.5h-8.5L7 20v-3.5H4z",
  wallet: "M4 7.5V18a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 18V9H5.5A1.5 1.5 0 0 1 4 7.5zm0 0A1.5 1.5 0 0 1 5.5 6H17v3M16 14.2h.5",
  gear: "M4 7h9M17.5 7H20M4 17h2.5M11 17h9M15.25 9.25a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5zM8.75 19.25a2.25 2.25 0 1 0 0-4.5 2.25 2.25 0 0 0 0 4.5z",
  heart: "M12 19.5S4 15 4 9.3A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 8 2.3c0 5.7-8 10.2-8 10.2z",
  more: "M6 12h.01M12 12h.01M18 12h.01",
  image: "M4 5h16v14H4zM4 16l4.5-4.5 4 4 3-3L20 17M15.5 9h.01",
  people: "M12 11.5a3.75 3.75 0 1 0 0-7.5 3.75 3.75 0 0 0 0 7.5zM4.5 20c.4-4 3.4-6 7.5-6s7.1 2 7.5 6",
  back: "M14.5 5.5 8 12l6.5 6.5",
} as const;
export const Icon = ({ name }: { name: keyof typeof ICONS }) => (
  <svg class={`icon icon-${name}`} viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[name]} /></svg>
);
export const Page = ({ title, children, onBack }: { title: string; children?: ComponentChildren; onBack?: () => void }) => (
  <header class="page">
    {onBack && <button type="button" class="round" aria-label="Geri" onClick={onBack}><Icon name="back" /></button>}
    <h1>{title}</h1>
    {children}
  </header>
);
