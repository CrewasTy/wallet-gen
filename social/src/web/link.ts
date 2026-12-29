// Davet bağlantıları. Adres çubuğundan ve geçmişten hemen kaldırılır, yalnızca bellekte tutulur.
let pending = "";

export const link = {
  take(): boolean {
    if (!/^#(ekle|grup)=/.test(location.hash)) return false;
    pending = location.hash;
    history.replaceState(null, "", location.pathname);
    return true;
  },
  target: () => (pending.startsWith("#grup=") ? "groups" : pending ? "people" : undefined) as "groups" | "people" | undefined,
  /** Bekleyen bağlantıyı verir ve unutur. */
  use(kind: "ekle" | "grup"): string {
    if (!pending.startsWith(`#${kind}=`)) return "";
    const out = pending;
    pending = "";
    return out;
  },
  waiting: () => pending !== "",
};
link.take();
