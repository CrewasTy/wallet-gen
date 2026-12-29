// Çalışan sunucunun veritabanını kopyalar: bun src/backup.ts [klasör]
// Yedekte kullanıcının sildikleri de durur, bu yüzden bir haftadan eski yedekler silinir.
import { Database } from "bun:sqlite";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

const KEEP_DAYS = 7;
process.umask(0o077);
const source = process.env.DB ?? "perde.sqlite";
const folder = process.argv[2] ?? join(dirname(source), "yedek");
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
mkdirSync(folder, { recursive: true });
const target = join(folder, `perde-${day(0)}.sqlite`);
rmSync(target, { force: true });
const db = new Database(source, { readwrite: true, create: false });
db.query("VACUUM INTO ?").run(target);
db.close();
for (const name of readdirSync(folder)) {
  const date = /^perde-(\d{4}-\d\d-\d\d)\.sqlite$/.exec(name)?.[1];
  if (date && date < day(KEEP_DAYS)) rmSync(join(folder, name));
}
console.log(`Yedek alındı: ${target}`);
