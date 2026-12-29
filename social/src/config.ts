// Sunucunun açık özellikleri. Arayüz buna göre şekillenir: SMS yoksa telefonla giriş, ağ yoksa cüzdan bakiyesi gösterilmez.
export interface Config {
  sms: boolean;
  /** Cüzdanın bağlanabildiği ağlar. */
  nets: string[];
  /** Gerçek kripto parayla grup ücreti alınabilsin mi. */
  cryptoFees: boolean;
  /** Bildirim aboneliğinin açık anahtarı. Boşsa sunucu bildirim göndermez. */
  push: string;
  /** Sunucuyu işleten; gizlilik bildiriminde görünür. */
  operator: string;
  contact: string;
}

/** Bir profil sayfasındaki paylaşımlardan en çok bu kadarının yorum kutusu olur. */
export const MAX_TALKS = 3000;
/** Bir yorum kutusundaki yorum sınırı. */
export const MAX_SAYS = 1000;

/** İletişim bilgisinin adresi: site ya da e-posta. Başka bir şey yazılmışsa boş döner. */
export const contactUrl = (text: string) =>
  /^https:\/\/[^\s<>]+$/.test(text) ? text : /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(text) ? `mailto:${text}` : "";

const seen = new Map<string, Promise<Config>>();
export function serverConfig(origin = ""): Promise<Config> {
  let ask = seen.get(origin);
  if (!ask) {
    ask = fetch(`${origin}/api/config`, { cache: "no-store", credentials: "omit" }).then((r) => {
      if (!r.ok) throw new Error("Sunucu ayarları alınamadı.");
      return r.json() as Promise<Config>;
    });
    seen.set(origin, ask);
    ask.catch(() => seen.delete(origin));
  }
  return ask;
}
