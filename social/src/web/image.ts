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

/** Görseli yeniden çizerek küçültür. EXIF (konum, cihaz, tarih) bu sırada tamamen kaybolur. */
export async function prepareImage(file: File, veils: Veil[] = []): Promise<Draft> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => {
    throw new Error("Bu dosya görsel olarak açılamadı. JPEG, PNG ya da WebP dene.");
  });
  for (const [side, q] of [[1440, 0.82], [1280, 0.7], [1024, 0.65], [800, 0.5]] as const) {
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bmp.width * k));
    canvas.height = Math.max(1, Math.round(bmp.height * k));
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    for (const v of veils) draw(g, v);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
    if (blob && blob.size < 1024 * 1024 - 8)
      return { file, veils, bytes: new Uint8Array(await blob.arrayBuffer()), w: canvas.width, h: canvas.height, url: URL.createObjectURL(blob) };
  }
  throw new Error("Görsel çok büyük.");
}
