// Örnek hesapların fotoğrafları: hepsi tuvale çizilir, dosya ya da gerçek kişi yoktur.
type Pen = CanvasRenderingContext2D;
export interface Picture {
  w: number;
  h: number;
  draw(x: Pen): void;
}

const jpeg = (w: number, h: number, draw: (x: Pen) => void): Promise<Uint8Array> => {
  const c = Object.assign(document.createElement("canvas"), { width: w, height: h });
  draw(c.getContext("2d")!);
  return new Promise((r) => c.toBlob(async (b) => r(new Uint8Array(await b!.arrayBuffer())), "image/jpeg", 0.88));
};
export const paint = (p: Picture) => jpeg(p.w, p.h, p.draw);
export const FACE = 320;
/** Resmin bir köşesinden profil fotoğrafı: sol üst nokta ve kenar. */
export const face = (p: Picture, left: number, top: number, side: number) => jpeg(FACE, FACE, (x) => {
  x.scale(FACE / side, FACE / side);
  x.translate(-left, -top);
  p.draw(x);
});

function fill(x: Pen, color: string | CanvasGradient, shape: () => void) {
  x.fillStyle = color;
  x.beginPath();
  shape();
  x.fill();
}
const dot = (x: Pen, color: string, cx: number, cy: number, rx: number, ry = rx, turn = 0) => fill(x, color, () => x.ellipse(cx, cy, rx, ry, turn, 0, 7));
const box = (x: Pen, color: string | CanvasGradient, l: number, t: number, w: number, h: number, r = 0) => fill(x, color, () => x.roundRect(l, t, w, h, r));
const line = (x: Pen, color: string, width: number, path: string) => {
  Object.assign(x, { strokeStyle: color, lineWidth: width, lineCap: "round", lineJoin: "round" });
  x.stroke(new Path2D(path));
};
const shape = (x: Pen, color: string, path: string) => {
  x.fillStyle = color;
  x.fill(new Path2D(path));
};
function fade(x: Pen, top: number, bottom: number, ...colors: string[]) {
  const g = x.createLinearGradient(0, top, 0, bottom);
  colors.forEach((c, i) => g.addColorStop(i / (colors.length - 1), c));
  return g;
}

export const sunset: Picture = { w: 1200, h: 1000, draw(x) {
  box(x, fade(x, 0, 640, "#3d3a6b", "#c9627a", "#f7bd7f"), 0, 0, 1200, 640);
  dot(x, "#ffe7b8", 760, 612, 92);
  shape(x, "#54406c", "M0 640V560L170 480 330 570 470 526 640 640z");
  box(x, fade(x, 640, 1000, "#a85f7d", "#2a2b52"), 0, 640, 1200, 360);
  for (let i = 0; i < 15; i++) box(x, "rgb(255 226 176 / 0.6)", 760 - (150 - i * 8) / 2 + (i % 3) * 16 - 16, 654 + i * 21, 150 - i * 8, 6, 3);
  shape(x, "#241f3d", "M330 772h140l-25 34h-93zM397 646h5v126h-5zM408 652v104h58z");
} };

/** Rafta üç fincan. */
export const cups: Picture = { w: 1000, h: 1000, draw(x) {
  box(x, "#d8cbb9", 0, 0, 1000, 1000);
  box(x, "#c9b9a3", 0, 760, 1000, 240);
  box(x, "#7d5434", 0, 712, 1000, 48);
  for (const [cx, w, h, clay, glaze] of [[210, 210, 210, "#b06a45", "#2c5775"], [505, 270, 280, "#a75c3a", "#efe3cf"], [800, 200, 180, "#b5714c", "#8c3d2c"]] as const) {
    const top = 712 - h;
    x.lineWidth = 26;
    x.strokeStyle = glaze;
    x.beginPath();
    x.ellipse(cx + w / 2, top + h * 0.42, w * 0.2, h * 0.24, 0, 0, 7);
    x.stroke();
    const cup = new Path2D(`M${cx - w / 2} ${top}h${w}l${-w * 0.09} ${h * 0.72}q${-w * 0.06} ${h * 0.28} ${-w * 0.24} ${h * 0.28}h${-w * 0.34}q${-w * 0.18} 0 ${-w * 0.24} ${-h * 0.28}z`);
    x.fillStyle = clay;
    x.fill(cup);
    x.save();
    x.clip(cup);
    fill(x, glaze, () => {
      x.moveTo(cx - w, top - 5);
      for (let i = 0; i <= 8; i++) x.quadraticCurveTo(cx - w / 2 + (i - 0.5) * (w / 8), top + h * (i % 2 ? 0.86 : 0.58), cx - w / 2 + i * (w / 8), top + h * 0.66);
      x.lineTo(cx + w, top - 5);
    });
    x.restore();
    dot(x, "rgb(0 0 0 / 0.28)", cx, top, w / 2, h * 0.07);
  }
} };

/** Yukarıdan kahvaltı sofrası. */
export const breakfast: Picture = { w: 1000, h: 1000, draw(x) {
  box(x, "#f2ead9", 0, 0, 1000, 1000);
  for (let i = 0; i < 10; i++) for (const v of [0, 1]) box(x, "rgb(178 58 52 / 0.16)", v ? 0 : i * 100 + 25, v ? i * 100 + 25 : 0, v ? 1000 : 50, v ? 50 : 1000);
  const plate = (cx: number, cy: number, r: number) => {
    dot(x, "rgb(70 40 20 / 0.16)", cx + 9, cy + 13, r);
    dot(x, "#fdfbf6", cx, cy, r);
    dot(x, "#efe8db", cx, cy, r * 0.76);
  };
  plate(500, 500, 215);
  dot(x, "#2f3134", 500, 500, 140);
  dot(x, "#fff6ea", 505, 496, 112, 96, 0.4);
  dot(x, "#fff6ea", 452, 532, 62);
  dot(x, "#f2a62c", 478, 474, 37);
  dot(x, "#f2a62c", 545, 520, 37);
  plate(205, 240, 138);
  for (let i = 0; i < 12; i++) dot(x, i % 3 ? "#3a3b22" : "#5d6430", 205 + Math.cos(i * 2.4) * (20 + i * 5.4), 240 + Math.sin(i * 2.4) * (20 + i * 5.4), 21, 16, i);
  plate(800, 215, 132);
  for (const [cx, cy, a] of [[765, 185, 0.2], [828, 232, 1.1], [770, 262, 2]] as const) {
    x.save();
    x.translate(cx, cy);
    x.rotate(a);
    box(x, "#fffaf0", -42, -29, 84, 58, 7);
    box(x, "#e9dfca", -42, 17, 84, 12, 5);
    x.restore();
  }
  plate(195, 770, 132);
  for (const [cx, cy] of [[155, 735], [235, 745], [175, 815], [246, 815]] as const) {
    dot(x, "#c33d2d", cx, cy, 39);
    dot(x, "#e7705a", cx, cy, 27);
  }
  plate(812, 770, 112);
  dot(x, "#7c1626", 812, 770, 74);
  dot(x, "#a3283b", 792, 752, 30, 20, 0.5);
  for (const [cx, cy] of [[500, 160], [500, 850]] as const) {
    dot(x, "rgb(70 40 20 / 0.16)", cx + 7, cy + 10, 84);
    dot(x, "#fdfbf6", cx, cy, 84);
    dot(x, "#d9e4e6", cx, cy, 54);
    dot(x, "#a8421d", cx, cy, 45);
    dot(x, "#cf6a30", cx - 11, cy - 11, 15);
  }
} };

const SPINES = ["#7a2e3a", "#2f5a5c", "#c98a3c", "#e6d9bf", "#38446b", "#8d4a2f", "#55703f", "#b9554a", "#2d2f3a"];
/** Kitap rafı. */
export const shelf: Picture = { w: 1000, h: 1000, draw(x) {
  box(x, "#4b3021", 0, 0, 1000, 1000);
  for (let row = 0; row < 3; row++) {
    const floor = 318 + row * 322;
    box(x, "#33201a", 26, floor - 288, 948, 288);
    for (let left = 34, i = row * 5; left < 938; i++) {
      const w = 30 + ((i * 37) % 40);
      const h = 196 + ((i * 53) % 72);
      if (left + w > 966) break;
      if (row === 1 && left > 560 && left < 780) {
        box(x, "#b5653f", 620, floor - 92, 116, 92, 12);
        for (const [cx, cy, a] of [[632, 150, -0.7], [664, 186, -0.2], [698, 180, 0.25], [728, 146, 0.8]] as const) dot(x, "#5c8a55", cx, floor - cy, 25, 64, a);
        left = 790;
        continue;
      }
      const color = SPINES[(i * 7) % SPINES.length]!;
      box(x, color, left, floor - h, w - 3, h, 4);
      box(x, "rgb(255 240 210 / 0.55)", left + 6, floor - h + 28, w - 15, 6);
      box(x, "rgb(255 240 210 / 0.55)", left + 6, floor - 42, w - 15, 6);
      left += w;
    }
    box(x, "#6b4630", 0, floor, 1000, 34);
  }
} };

/** Kitapların üstünde uyuyan kedi. */
export const cat: Picture = { w: 1000, h: 1000, draw(x) {
  box(x, fade(x, 0, 1000, "#e8c9a0", "#d9a878"), 0, 0, 1000, 1000);
  box(x, "#f8e6c6", 96, 80, 330, 400, 14);
  box(x, "#a9c7cf", 118, 102, 286, 356, 6);
  box(x, "#f8e6c6", 252, 96, 18, 370);
  box(x, "#7d4b30", 0, 868, 1000, 132);
  for (const [l, t, w, color] of [[205, 794, 610, "#38446b"], [170, 716, 600, "#a33c3a"], [236, 642, 560, "#2f6a5e"]] as const) {
    box(x, color, l, t, w, 74, 12);
    box(x, "#f4e8cf", l + w - 34, t + 11, 34, 52, 4);
    box(x, "rgb(255 240 210 / 0.6)", l + 60, t + 30, 190, 12, 4);
  }
  dot(x, "#2b2523", 535, 548, 232, 118);
  line(x, "#2b2523", 50, "M740 560q62 78-40 92-120 12-250-6");
  dot(x, "#2b2523", 352, 556, 102, 88);
  shape(x, "#2b2523", "M262 520l8-108 74 58zM372 466l70-52 6 106z");
  shape(x, "#7a5550", "M278 486l5-46 34 26zM398 462l31-24 3 44z");
  line(x, "#e9c9a6", 7, "M296 556q20 17 40 0M372 556q20 17 40 0");
  shape(x, "#d58d84", "M344 578h20l-10 12z");
  line(x, "rgb(255 255 255 / 0.4)", 4, "M284 586l-64-8M286 598l-60 12M424 586l64-8M422 598l60 12");
} };
