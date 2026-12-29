// Önizlemede açılan hesapların tarayıcıdaki yeri. Tarayıcı izin vermezse her şey yalnızca bellekte yaşar.
const done = <T>(r: IDBRequest<T>) => new Promise<T>((ok, no) => {
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});

const opening = (async () => {
  const r = indexedDB.open("perde-onizleme", 1);
  r.onupgradeneeded = () => void r.result.createObjectStore("kayit");
  return done(r);
})().catch(() => null);

const store = async (mode: IDBTransactionMode) => (await opening)?.transaction("kayit", mode).objectStore("kayit");

/** `value` verilmezse kayıt silinir. */
export async function save(key: string, value?: unknown) {
  const s = await store("readwrite");
  if (s) await (value === undefined ? done(s.delete(key)) : done(s.put(value, key)));
}

/** Saklanan her şey; depo kapalıysa null. */
export async function saved(): Promise<[string, unknown][] | null> {
  const s = await store("readonly");
  if (!s) return null;
  const [keys, values] = await Promise.all([done(s.getAllKeys()), done(s.getAll())]);
  return keys.map((k, i) => [String(k), values[i]]);
}
