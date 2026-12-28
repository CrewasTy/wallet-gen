/** Görseli yeniden çizerek küçültür. EXIF (konum, cihaz, tarih) bu sırada tamamen kaybolur. */
export async function prepareImage(file: File): Promise<{ bytes: Uint8Array; w: number; h: number; url: string }> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => {
    throw new Error("Bu dosya görsel olarak açılamadı. JPEG, PNG ya da WebP dene.");
  });
  for (const [side, q] of [[1440, 0.82], [1280, 0.7], [1024, 0.65], [800, 0.5]] as const) {
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bmp.width * k));
    canvas.height = Math.max(1, Math.round(bmp.height * k));
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
    if (blob && blob.size < 1024 * 1024 - 8)
      return { bytes: new Uint8Array(await blob.arrayBuffer()), w: canvas.width, h: canvas.height, url: URL.createObjectURL(blob) };
  }
  throw new Error("Görsel çok büyük.");
}
