// Görünüm seçenekleri. Zemin kimlikleri başkalarından da gelebildiği için burada doğrulanır; çizimi web/ebru.tsx yapar.
import type { ImageRef } from "./state";

/** Geleneksel ebru desenleri. */
export type Pattern = "gelgit" | "tarak" | "bulbul" | "sal";
export interface Dye {
  name: string;
  pattern: Pattern;
  tone: "light" | "dark";
  /** Üstüne gelen yazının rengi. Bütün boyalarla karşıtlığı en az 4,5:1'dir (testte ölçülür). */
  ink: string;
  /** İlki zemin rengidir. */
  colors: readonly string[];
}
export const DYES: Record<string, Dye> = {
  gul: { name: "Gül", pattern: "bulbul", tone: "dark", ink: "#fff1f4", colors: ["#5a1433", "#7d2146", "#93304f", "#401027", "#a03a3f", "#6a1d55"] },
  nar: { name: "Nar", pattern: "gelgit", tone: "dark", ink: "#fff3ea", colors: ["#5c1512", "#8a231a", "#9c3a16", "#3f0d10", "#7b1530", "#a24a12"] },
  gece: { name: "Gece", pattern: "sal", tone: "dark", ink: "#f3efff", colors: ["#141a3a", "#1d2a5c", "#23407a", "#3a2a66", "#0e1128", "#2f5a86"] },
  zumrut: { name: "Zümrüt", pattern: "tarak", tone: "dark", ink: "#effaf3", colors: ["#0c3b34", "#13564a", "#1e6b52", "#082822", "#2b6f6a", "#3d6b3a"] },
  deniz: { name: "Deniz", pattern: "bulbul", tone: "light", ink: "#0b2a36", colors: ["#cfe8ea", "#b2dadd", "#e4f3f1", "#9cccd6", "#c5dff0", "#a9d6c9"] },
  kum: { name: "Kum", pattern: "sal", tone: "light", ink: "#33261a", colors: ["#f3e6d0", "#ead3b0", "#f8f0e2", "#e2c39a", "#efd9c6", "#dcc7a6"] },
  safran: { name: "Safran", pattern: "tarak", tone: "light", ink: "#3a2400", colors: ["#fbe3a4", "#f6cf72", "#fdf0cb", "#f2bd5c", "#f8d9a0", "#efc98a"] },
};

export interface Look {
  u: number;
  theme: "auto" | "light" | "dark";
  /** Boş: düz. "perde", "photo" ya da `boya.tohum`; aynı tohum her cihazda aynı ebruyu verir. */
  wall: string;
  level: 1 | 2 | 3;
  photo?: ImageRef;
}
export const DEFAULT_LOOK: Look = { u: 0, theme: "auto", wall: "", level: 2 };

export function ebruOf(v: unknown): { dye: Dye; seed: number } | undefined {
  const m = typeof v === "string" ? /^([a-z]{2,10})\.(\d{1,4})$/.exec(v) : null;
  return m && Object.hasOwn(DYES, m[1]!) ? { dye: DYES[m[1]!]!, seed: Number(m[2]) } : undefined;
}
/** Kimlikten türeyen ebru: kapak seçilmemişse de herkeste aynı görünür. */
export function ebruFor(id: string): string {
  const n = [...id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const dyes = Object.keys(DYES);
  return `${dyes[n % dyes.length]}.${n % 9973}`;
}
export const isCover = (v: unknown): v is string => v === "perde" || v === "photo" || !!ebruOf(v);
export const newEbru = (dye: string) => `${dye}.${Math.floor(Math.random() * 10_000)}`;
