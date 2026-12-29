// "Verilerimi indir": kullanıcının kendi yazdıkları, okunur biçimde. Anahtar ve teslim kodu içermez.
// Başkalarının yazdıkları eklenmez; onların seçtiği silinme süresi dosyayla aşılmasın.
import { nameIn } from "./groups";
import { type State, friends, get, live } from "./state";

const date = (ts: number) => new Date(ts).toISOString();

export function exportData(s: State, me: string) {
  const who = (id: string, group = "") => get(s.contacts, id)?.name || nameIn(s, group, id) || "Eski arkadaş";
  const byTime = <T extends { ts: number }>(list: [string, T][]) => list.sort((a, b) => a[1].ts - b[1].ts);
  const { u: _, ...privacy } = s.privacy;
  return {
    hazirlandi: date(Date.now()),
    ad: s.me.name,
    telefon: s.me.phone || null,
    ayarlar: privacy,
    arkadaslar: friends(s).map(([, c]) => ({ ad: c.name, dogrulandi: c.verified === true })),
    cemberler: live(s.circles).map(([, c]) => ({ ad: c.name, kisiler: c.members.map((m) => who(m)) })),
    gruplar: live(s.groups).map(([, g]) => ({ ad: g.name, hakkinda: g.about, sahibiyim: g.status === "owner" })),
    paylasimlar: byTime(live(s.posts).filter(([, p]) => p.from === me)).map(([, p]) => ({
      tarih: date(p.ts), metin: p.text, fotograf: !!p.img, kimlere: p.audience ?? "Tüm arkadaşlar", silinme: p.exp ? date(p.exp) : null,
    })),
    yanitlar: byTime(live(s.replies).filter(([, r]) => r.mine)).map(([, r]) => ({ tarih: date(r.ts), metin: r.text })),
    mesajlar: byTime(live(s.dms).filter(([, d]) => d.mine)).map(([, d]) => ({
      tarih: date(d.ts), kime: who(d.peer), metin: d.text, fotograf: !!d.img, silinme: d.exp ? date(d.exp) : null,
    })),
  };
}
