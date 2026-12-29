// Davet, grup ve profil bağlantıları. Adres çubuğundan ve geçmişten hemen kaldırılır, yalnızca bellekte tutulur.
import { type PageRef, decodeProfile, encodeProfile } from "../crypto";

type Kind = "ekle" | "grup" | "profil";
let pending = "";
const is = (kind: Kind) => pending.startsWith(`#${kind}=`);

export const link = {
  take(): boolean {
    if (!/^#(ekle|grup|profil)=/.test(location.hash)) return false;
    pending = location.hash;
    history.replaceState(null, "", location.pathname);
    return true;
  },
  /** Bekleyen bağlantıyı verir ve unutur. */
  use(kind: Kind): string {
    if (!is(kind)) return "";
    const out = pending;
    pending = "";
    return out;
  },
  is,
  /** Ziyaretçi giriş yapınca, en son baktığı profil açılsın. */
  aim: (sign: string, page: PageRef) => void (pending = `#profil=${encodeProfile(sign, page)}`),
  /** Bekleyen profil bağlantısı; bozuksa undefined. Unutulmaz: ziyaretçi sonradan giriş yapabilir. */
  profile(): { sign: string; page: PageRef } | undefined {
    try {
      return is("profil") ? decodeProfile(pending) : undefined;
    } catch {
      return undefined;
    }
  },
  waiting: () => pending !== "",
};
link.take();
