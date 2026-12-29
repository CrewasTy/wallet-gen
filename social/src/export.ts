// "Verilerimi indir": kullanıcının kendi yazdıkları, okunur biçimde. Anahtar ve teslim kodu içermez.
// Başkalarının yazdıkları eklenmez; onların seçtiği silinme süresi dosyayla aşılmasın.
import { fans, follows } from "./follow";
import { nameIn } from "./groups";
import { dealOf, ownJobs } from "./jobs";
import { type State, get, live } from "./state";

const date = (ts: number) => new Date(ts).toISOString();

export function exportData(s: State, me: string) {
  const who = (id: string, group = "") => get(s.contacts, id)?.name || nameIn(s, group, id) || "Bilinmeyen kişi";
  const byTime = <T extends { ts: number }>(list: [string, T][]) => list.sort((a, b) => a[1].ts - b[1].ts);
  const { u: _, ...privacy } = s.privacy;
  return {
    hazirlandi: date(Date.now()),
    ad: s.me.name,
    hakkinda: s.face.bio,
    telefon: s.me.phone || null,
    ayarlar: privacy,
    takipciler: fans(s).map(([, c]) => c.name),
    takipEttiklerim: follows(s).map(([id, c]) => ({ ad: c.name, dogrulandi: get(s.prefs, id)?.verified === true })),
    cemberler: live(s.circles).map(([, c]) => ({ ad: c.name, kisiler: c.members.map((m) => who(m)) })),
    gruplar: live(s.groups).map(([, g]) => ({ ad: g.name, hakkinda: g.about, sahibiyim: g.status === "owner" })),
    paylasimlar: byTime(live(s.posts).filter(([, p]) => p.from === me)).map(([, p]) => ({
      tarih: date(p.ts), metin: p.text, fotograf: !!p.img, yenidenPaylasim: p.of ? p.of.name : null, kimlere: p.audience ?? "Tüm takipçiler", silinme: p.exp ? date(p.exp) : null,
    })),
    yorumlar: byTime(live(s.said)).map(([, x]) => ({ tarih: date(x.ts), metin: x.text })),
    yanitlar: byTime(live(s.replies).filter(([, r]) => r.mine)).map(([, r]) => ({ tarih: date(r.ts), metin: r.text })),
    vitrin: ownJobs(s).map(([, j]) => ({ ad: j.title, aciklama: j.text, ucret: j.price })),
    isler: byTime(live(s.orders)).map(([id, o]) => {
      const { steps, agreed } = dealOf(s, id);
      return {
        ad: o.title, kiminle: o.name, rolum: o.selling ? "yapan" : "isteyen", anlasma: agreed?.[1].terms ?? null,
        yazdiklarim: steps.filter(([, x]) => x.mine && x.text).map(([, x]) => ({ tarih: date(x.ts), metin: x.text })),
      };
    }),
    mesajlar: byTime(live(s.dms).filter(([, d]) => d.mine)).map(([, d]) => ({
      tarih: date(d.ts), kime: who(d.peer), metin: d.text, fotograf: !!d.img, silinme: d.exp ? date(d.exp) : null,
    })),
  };
}
