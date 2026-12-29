// Sunucunun açık özellikleri. Arayüz buna göre şekillenir: SMS yoksa telefonla giriş, ağ yoksa cüzdan bakiyesi gösterilmez.
export interface Config {
  sms: boolean;
  /** Cüzdanın bağlanabildiği ağlar. */
  nets: string[];
  /** Gerçek kripto parayla grup ücreti alınabilsin mi. */
  cryptoFees: boolean;
  /** Sunucuyu işleten; bildirim sayfasında görünür. */
  operator: string;
  contact: string;
}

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
