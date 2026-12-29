// Kuralları çiğneyen açık profili kaldırır; yorumları da silinir ve aynı adrese yeniden sayfa konamaz.
// Kullanım: bun src/remove.ts "https://alan-adin/#profil=..."  (DB: sunucunun kullandığı veritabanı)
// Gizli profillerin bağlantısı yoktur; onları takipçilerinden başkası göremez.
import { Database } from "bun:sqlite";
import { decodeProfile } from "./crypto";

export function removePage(db: Database, link: string): boolean {
  const { id } = decodeProfile(link).page;
  return db.transaction(() => {
    for (const table of ["say", "likes"]) db.query(`DELETE FROM ${table} WHERE talk IN (SELECT id FROM talk WHERE page = ?)`).run(id);
    db.query("DELETE FROM talk WHERE page = ?").run(id);
    return db.query("UPDATE page SET data = NULL, pass = '' WHERE id = ? AND data IS NOT NULL").run(id).changes > 0;
  })();
}

if (import.meta.main) {
  const link = process.argv[2];
  if (!link) throw new Error('Kullanım: bun src/remove.ts "<profil bağlantısı>"');
  const db = new Database(process.env.DB ?? "perde.sqlite", { readwrite: true, create: false });
  db.exec("PRAGMA busy_timeout = 5000");
  console.log(removePage(db, link) ? "Profil kaldırıldı." : "Böyle bir profil yok ya da zaten kaldırılmış.");
}
