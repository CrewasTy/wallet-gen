/** Kapatılacak alan; görselin enine ve boyuna oranla 0-1 arası. */
export interface Veil {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Draft {
  file: File;
  veils: Veil[];
  bytes: Uint8Array;
  w: number;
  h: number;
  url: string;
}

/** Üstüne düz boya sürülür: bulanıklaştırmanın aksine altındaki geri getirilemez. Kıvrımlar görselden bağımsızdır. */
function draw(g: CanvasRenderingContext2D, v: Veil) {
  const { width, height } = g.canvas;
  const [x, y] = [Math.floor(v.x * width), Math.floor(v.y * height)];
  const [w, h] = [Math.ceil(v.w * width) + 1, Math.ceil(v.h * height) + 1];
  g.fillStyle = "#6b1f3d";
  g.fillRect(x, y, w, h);
  g.fillStyle = "#48122a";
  const fold = Math.max(4, w / 7);
  for (let i = 0; i < w; i += fold) g.fillRect(x + i, y, Math.min(fold * 0.4, w - i), h);
}

const openImage = (file: File) =>
  createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => {
    throw new Error("Bu dosya görsel olarak açılamadı. JPEG, PNG ya da WebP dene.");
  });
/** Görselin verilen parçasını tuvale çizip JPEG yapar; saydam yerler beyaz olur. */
async function paint(bmp: ImageBitmap, [x, y, w, h]: [number, number, number, number], width: number, height: number, q: number, veils: Veil[] = []) {
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, width, height);
  g.imageSmoothingQuality = "high";
  g.drawImage(bmp, x, y, w, h, 0, 0, width, height);
  for (const v of veils) draw(g, v);
  return new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
}

/** Profil fotoğrafı: ortadan kare kesilir. Akışta her adın yanında durduğu için küçük tutulur. */
export async function prepareFace(file: File, side = 320): Promise<{ bytes: Uint8Array; side: number }> {
  const bmp = await openImage(file);
  const cut = Math.min(bmp.width, bmp.height);
  const blob = await paint(bmp, [(bmp.width - cut) / 2, (bmp.height - cut) / 2, cut, cut], side, side, 0.85);
  if (!blob) throw new Error("Görsel hazırlanamadı.");
  return { bytes: new Uint8Array(await blob.arrayBuffer()), side };
}

/** Görseli yeniden çizerek küçültür. EXIF (konum, cihaz, tarih) bu sırada tamamen kaybolur. */
export async function prepareImage(file: File, veils: Veil[] = []): Promise<Draft> {
  const bmp = await openImage(file);
  for (const [side, q] of [[1440, 0.82], [1280, 0.7], [1024, 0.65], [800, 0.5]] as const) {
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const [w, h] = [bmp.width, bmp.height].map((n) => Math.max(1, Math.round(n * k))) as [number, number];
    const blob = await paint(bmp, [0, 0, bmp.width, bmp.height], w, h, q, veils);
    if (blob && blob.size < 1024 * 1024 - 8)
      return { file, veils, bytes: new Uint8Array(await blob.arrayBuffer()), w, h, url: URL.createObjectURL(blob) };
  }
  throw new Error("Görsel çok büyük.");
}
