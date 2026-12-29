// Ebru zeminleri cihazda çizilir: indirilecek görsel yoktur ve aynı tohum herkeste aynı deseni verir.
// Yöntem "mathematical marbling" (Lu, Jaffer, Jin, 2012): her damla öncekileri iter, tarak ve biz boyayı sürükler.
import { useLayoutEffect, useRef } from "preact/hooks";
import { type Dye, ebruOf } from "../look";
import { calm } from "./ui";

type Drop = { color: string; p: Float32Array };
const TAU = Math.PI * 2;
/** Çizimin uzun kenarı en çok bu kadar piksel; daha sık ekranda fark gözle seçilmez. */
const MAX_SIDE = 1800;
const MAX_RATIO = 2;
/** Çizim bir karede en çok bu kadar milisaniye sürer; gerisi sonraki kareye kalır, kaydırma takılmaz. */
const SLICE = 5;

/** Tohumlu rastgelelik (mulberry32). */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Bütün noktaları yerinde taşır; `to` yeni konumu `out` dizisine yazar. */
function warp(all: Drop[], to: (x: number, y: number, out: [number, number]) => void) {
  const out: [number, number] = [0, 0];
  for (const { p } of all)
    for (let i = 0; i < p.length; i += 2) {
      to(p[i]!, p[i + 1]!, out);
      p[i] = out[0];
      p[i + 1] = out[1];
    }
}

/** Kenarı 1 olan kare için damlaları üretir; her adımda durup beklenebilir. `scale`: kenarın piksel boyu; eğriler ona göre pürüzsüzleşir. */
function* marble({ pattern, colors }: Dye, seed: number, scale: number): Generator<void, Drop[]> {
  const r = random(seed * 7919 + 17);
  const all: Drop[] = [];
  const jitter = (k: number) => (r() - 0.5) * k;
  const detail = Math.max(1, scale / 600);
  let n = 0;
  const [ox, oy] = [r(), r()];
  const drop = (radius: number) => {
    // Damlalar eşit dağılır, köşeler boş kalmaz. Her dördüncüsü zemin rengidir; damarları o ayırır.
    const x = ((ox + n * 0.7548776662) % 1) * 1.3 - 0.15;
    const y = ((oy + n * 0.569840291) % 1) * 1.3 - 0.15;
    const color = n++ % 4 === 3 ? colors[0]! : colors[1 + Math.floor(r() * (colors.length - 1))]!;
    warp(all, (px, py, out) => {
      const [dx, dy] = [px - x, py - y];
      const k = Math.sqrt(1 + (radius * radius) / (dx * dx + dy * dy + 1e-9));
      out[0] = x + dx * k;
      out[1] = y + dy * k;
    });
    const count = Math.round((48 + radius * 900) * detail);
    const p = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      p[i * 2] = x + Math.cos((i / count) * TAU) * radius;
      p[i * 2 + 1] = y + Math.sin((i / count) * TAU) * radius;
    }
    all.push({ color, p });
  };
  const spray = function* (count: number, min: number, max: number) {
    for (let i = 0; i < count; i++) yield drop(min + (max - min) * r() * r());
  };
  /** Paralel çizgilerle boyayı sürükler: `down` dikey tarak, `back` gidiş geliş. */
  const comb = function* (count: number, pull: number, reach: number, down: boolean, back: boolean) {
    for (let i = -1; i <= count + 1; i++) {
      const at = (i + 0.5) / count + jitter(0.3 / count);
      const force = back && i % 2 ? -pull : pull;
      warp(all, (x, y, out) => {
        const k = force * 0.5 ** (Math.abs((down ? x : y) - at) / reach);
        out[0] = down ? x : x + k;
        out[1] = down ? y + k : y;
      });
      yield;
    }
  };
  const swirl = (x: number, y: number, turn: number, reach: number) =>
    warp(all, (px, py, out) => {
      const [dx, dy] = [px - x, py - y];
      const a = turn * 0.5 ** (Math.hypot(dx, dy) / reach);
      const [c, s] = [Math.cos(a), Math.sin(a)];
      out[0] = x + dx * c - dy * s;
      out[1] = y + dx * s + dy * c;
    });
  const wave = (size: number, length: number, down: boolean) => {
    const shift = r() * TAU;
    warp(all, (x, y, out) => {
      const k = size * Math.sin(((down ? x : y) / length) * TAU + shift);
      out[0] = down ? x : x + k;
      out[1] = down ? y + k : y;
    });
  };

  yield* spray(40, 0.07, 0.17);
  yield* spray(60, 0.025, 0.09);
  yield* spray(70, 0.004, 0.032);
  yield* comb(pattern === "sal" ? 4 : 6, 0.2, 0.05, false, true);
  if (pattern === "tarak") yield* comb(9, 0.1, 0.022, true, false);
  if (pattern === "bulbul")
    for (let row = 0; row < 3; row++)
      for (let col = 0; col < 4; col++) yield swirl((col + (row % 2) / 2) / 3 + jitter(0.05), (row + 0.5) / 3 + jitter(0.05), 6, 0.05);
  if (pattern === "sal") {
    yield wave(0.1, 0.8, false);
    yield wave(0.09, 0.6, true);
    for (let i = 0; i < 6; i++) yield swirl(r(), r(), (r() > 0.5 ? 1 : -1) * (2 + r() * 2.5), 0.1);
  }
  return all;
}

function* draw({ dye, seed }: { dye: Dye; seed: number }, w: number, h: number): Generator<void, HTMLCanvasElement> {
  const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
  const side = Math.max(w, h);
  const g = canvas.getContext("2d")!;
  g.fillStyle = dye.colors[0]!;
  g.fillRect(0, 0, w, h);
  for (const { color, p } of yield* marble(dye, seed, side)) {
    g.fillStyle = color;
    g.beginPath();
    for (let i = 0; i < p.length; i += 2) g.lineTo(p[i]! * side, p[i + 1]! * side);
    g.fill();
    yield;
  }
  return canvas;
}

/** Çizilmiş desenler: sayfa değişince yeniden çizilmez. Toplamı bu kadar pikseli aşınca en eskisi bırakılır. */
const MAX_KEPT = 12e6;
const kept = new Map<string, HTMLCanvasElement>();
function sizeOf(canvas: HTMLCanvasElement) {
  const { width, height } = canvas.getBoundingClientRect();
  const k = Math.min(devicePixelRatio || 1, MAX_RATIO, MAX_SIDE / Math.max(width, height));
  return [Math.round(width * k), Math.round(height * k)] as const;
}
/** Hazır deseni tuvale koyar; daha çizilmemişse `false` döner. */
function place(canvas: HTMLCanvasElement, id: string): boolean {
  const [w, h] = sizeOf(canvas);
  const key = `${id} ${w} ${h}`;
  const art = kept.get(key);
  if (!art) return false;
  kept.delete(key);
  kept.set(key, art);
  let sum = 0;
  for (const [old, x] of [...kept].reverse()) if ((sum += x.width * x.height) > MAX_KEPT && old !== key) kept.delete(old);
  Object.assign(canvas, { width: w, height: h });
  canvas.getContext("2d")!.drawImage(art, 0, 0);
  return true;
}

/** Deseni adım adım çizer, bitince yumuşakça açar. Sayfadan çıkan tuval için uğraşılmaz. */
function* paint(canvas: HTMLCanvasElement, id: string): Generator<void, void> {
  const e = ebruOf(id);
  const [w, h] = sizeOf(canvas);
  if (!e || !w || !h) return;
  const key = `${id} ${w} ${h}`;
  if (!kept.has(key)) {
    const steps = draw(e, w, h);
    let step = steps.next();
    while (!step.done) {
      yield;
      if (!canvas.isConnected) return;
      step = steps.next();
    }
    kept.set(key, step.value);
  }
  if (place(canvas, id) && !calm()) canvas.animate({ opacity: [0, 1] }, 250);
}

/** Çizimler sırayla, her karede kısa bir süre yapılır. */
const queue: Generator<void, void>[] = [];
const next = () => {
  const until = performance.now() + SLICE;
  while (queue.length && performance.now() < until) if (queue[0]!.next().done) queue.shift();
  if (queue.length) requestAnimationFrame(next);
};
const soon = (job: Generator<void, void>) => queue.push(job) === 1 && requestAnimationFrame(next);

/** Ekrana yaklaşınca çizilir; uzun akışta görünmeyenler için iş yapılmaz. */
export function Ebru({ id }: { id: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    if (place(ref.current!, id)) return;
    const near = new IntersectionObserver((list) => {
      if (!list.some((x) => x.isIntersecting)) return;
      near.disconnect();
      if (ref.current) soon(paint(ref.current, id));
    }, { rootMargin: "100%" });
    near.observe(ref.current!);
    return () => near.disconnect();
  }, [id]);
  return <canvas ref={ref} class="ebru" aria-hidden="true" />;
}
