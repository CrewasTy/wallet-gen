// Arka plan ve tema.
import { useEffect, useRef } from "preact/hooks";
import type { Client } from "../client";
import { DYES, type Look, ebruOf, newEbru } from "../look";
import * as S from "../state";
import type { Props } from "./app";
import { Ebru } from "./ebru";
import { prepareImage } from "./image";
import { FileInput, useImage } from "./photo";
import { ErrorLine, Icon, Page, Segments, useTask } from "./ui";

const STORE = "perde.theme";
const root = document.documentElement;
/** Sayfayı açan ortamın kendi seçimi; "Otomatik" buna döner. */
const given = root.dataset.theme;

/** Temayı uygular ve kilit ekranı da aynı görünsün diye cihazda hatırlar. */
export function applyTheme(theme = localStorage.getItem(STORE) ?? "auto") {
  if (theme !== "auto") root.dataset.theme = theme;
  else if (given) root.dataset.theme = given;
  else delete root.dataset.theme;
  localStorage.setItem(STORE, theme);
  paintBar();
}
/** Telefonda durum çubuğu sayfanın zemin rengini alır. */
const paintBar = () => document.querySelector('meta[name="theme-color"]')?.setAttribute("content", getComputedStyle(document.body).backgroundColor);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paintBar);
export const forgetTheme = () => localStorage.removeItem(STORE);

/** Uygulamanın arkasındaki zemin. Üstüne tema renginden bir tül iner; inceliği `level` ile seçilir, zeminin tonuna göre ayarlanır. */
export function Wall({ c, look }: { c: Client; look: Look }) {
  if (!look.wall) return null;
  const tone = look.wall === "photo" ? "any" : (ebruOf(look.wall)?.dye.tone ?? "dark");
  return (
    <div class="wall" data-level={look.level} data-tone={tone} aria-hidden="true">
      {look.wall === "photo" ? <WallPhoto c={c} look={look} /> : look.wall === "perde" ? <div class="drape" /> : <Ebru id={look.wall} />}
    </div>
  );
}
function WallPhoto({ c, look }: { c: Client; look: Look }) {
  const { url } = useImage(c, look.photo);
  return url ? <img src={url} alt="" /> : null;
}

const dyeOf = (wall?: string) => (ebruOf(wall) ? wall!.split(".")[0]! : "");

/** Ebru, perde ya da fotoğraf seçimi; arka planda ve grup kapağında kullanılır. `plain`: düz seçeneği de olsun. */
export function WallPicker({ value, plain = false, hasPhoto, busy = false, onPick, onFile }: {
  value: string; plain?: boolean; hasPhoto: boolean; busy?: boolean; onPick: (wall: string) => void; onFile: (f: File) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const dye = dyeOf(value);
  const tile = (id: string, name: string, on: boolean, pick: () => void, art: preact.ComponentChildren) => (
    <button type="button" class="tile" key={id} aria-pressed={on} onClick={pick}><span class="art">{art}</span>{name}</button>
  );
  return (
    <>
      <div class="tiles">
        {plain && tile("", "Düz", !value, () => onPick(""), null)}
        {tile("perde", "Perde", value === "perde", () => onPick("perde"), <span class="drape" />)}
        {Object.entries(DYES).map(([id, d]) => tile(id, d.name, dye === id, () => dye !== id && onPick(newEbru(id)), <Ebru id={dye === id ? value : `${id}.7`} />))}
        {tile("photo", "Fotoğraf", value === "photo", () => (hasPhoto && value !== "photo" ? onPick("photo") : file.current?.click()), <Icon name="image" />)}
      </div>
      <FileInput input={file} onFile={onFile} />
      {dye && <button type="button" class="wide" onClick={() => onPick(newEbru(dye))}><Icon name="shuffle" />Deseni değiştir</button>}
      {value === "photo" && <button type="button" class="wide" disabled={busy} onClick={() => file.current?.click()}><Icon name="image" />Başka fotoğraf seç</button>}
    </>
  );
}

export function LookPage({ c, s, onBack }: Props & { onBack: () => void }) {
  const { look } = s;
  const t = useTask();
  const set = (patch: Partial<Look>) => void c.tweak((st) => S.setLook(st, patch)).catch(() => {});
  const upload = (f: File) => void t.run(async () => {
    const d = await prepareImage(f);
    URL.revokeObjectURL(d.url);
    await c.setWallPhoto(d.bytes, d.w, d.h);
  });
  return (
    <>
      <Page title="Görünüm" onBack={onBack} />
      <div class="look-preview" aria-hidden="true">
        <Wall c={c} look={look} />
        <p class="bubble">Yeni arka planın nasıl duruyor?</p>
        <p class="bubble mine">Tam bana göre.</p>
      </div>
      <section class="panel">
        <h2>Arka plan</h2>
        <WallPicker plain value={look.wall} hasPhoto={!!look.photo} busy={t.busy} onPick={(wall) => set({ wall })} onFile={upload} />
        <ErrorLine text={t.error} />
        {look.wall && <Segments legend="Belirginlik" value={look.level} options={[[1, "Hafif"], [2, "Orta"], [3, "Canlı"]]} onChange={(level) => set({ level })} />}
        {look.wall === "photo" && <p class="meta">Fotoğrafın cihazında şifrelenir. Sunucu ne olduğunu göremez, arkadaşların da görmez.</p>}
      </section>
      <section class="panel">
        <Segments legend="Tema" value={look.theme} options={[["auto", "Otomatik"], ["light", "Açık"], ["dark", "Koyu"]]} onChange={(theme) => set({ theme })} />
        <p class="meta">Otomatik, cihazının ayarını izler. Seçimin bütün cihazlarında geçerli olur.</p>
      </section>
    </>
  );
}

/** Paylaşım kutusundaki zemin seçici. Seçili boyaya yeniden dokununca aynı renkten yeni bir desen çıkar. */
export function DyePicker({ value, onChange }: { value?: string; onChange: (bg?: string) => void }) {
  const dye = dyeOf(value);
  return (
    <div class="dyes" role="group" aria-label="Zemin">
      <button type="button" class="dye" aria-label="Düz zemin" aria-pressed={!dye} onClick={() => onChange(undefined)} />
      {Object.entries(DYES).map(([id, d]) => (
        <button
          type="button" class="dye" key={id} aria-pressed={dye === id} aria-label={dye === id ? `${d.name}: deseni değiştir` : d.name}
          style={{ background: `linear-gradient(135deg, ${d.colors[4]} 0 34%, ${d.colors[2]} 34% 67%, ${d.colors[1]} 67%)` }} onClick={() => onChange(newEbru(id))}
        >{dye === id && <span style={{ color: d.ink }}><Icon name="shuffle" /></span>}</button>
      ))}
    </div>
  );
}
