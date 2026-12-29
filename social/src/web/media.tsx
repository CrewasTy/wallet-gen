// Şifreli fotoğraflar. Kimin adına indirildiği ve kimin yüzünün bilindiği bağlamdan gelir;
// böylece açık bir profile hesabı olmadan bakan ziyaretçi de aynı bileşenleri kullanır.
import { createContext } from "preact";
import { useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ImageRef } from "../state";

export const toUrl = (b: Uint8Array) => URL.createObjectURL(new Blob([b as BlobPart], { type: "image/jpeg" }));

interface Shot {
  url: string;
  failed: boolean;
  at: number;
  /** Şu an ekranda kaç yerde duruyor. */
  users: number;
  ready: Promise<void>;
}
const NONE = { url: "", failed: false };
const KEEP = 80;
const RETRY = 60_000;

/** Açılan fotoğraflar sayfa değişince yeniden inmesin diye kilitlenene kadar bellekte durur. */
export class Album {
  private shots = new Map<string, Shot>();
  constructor(private readonly load: (img: ImageRef) => Promise<Uint8Array>) {}

  has = (img: ImageRef) => !!this.shots.get(img.id)?.url;

  open(img: ImageRef): Shot {
    const old = this.shots.get(img.id);
    const shot = old && !(old.failed && Date.now() - old.at > RETRY) ? old : this.fetch(img);
    // Son açılan sona geçer; yer gerekince baştakiler bırakılır.
    this.shots.delete(img.id);
    this.shots.set(img.id, shot);
    return shot;
  }
  private fetch(img: ImageRef): Shot {
    const shot: Shot = { ...NONE, at: Date.now(), users: 0, ready: Promise.resolve() };
    shot.ready = this.load(img).then((b) => void (shot.url = toUrl(b)), () => void (shot.failed = true));
    return shot;
  }
  release(shot: Shot) {
    shot.users--;
    for (const [id, x] of this.shots) {
      if (this.shots.size <= KEEP) return;
      if (x.users) continue;
      URL.revokeObjectURL(x.url);
      this.shots.delete(id);
    }
  }
  close() {
    for (const x of this.shots.values()) URL.revokeObjectURL(x.url);
    this.shots.clear();
  }
}

export interface Media {
  album: Album;
  /** Kişinin bildiğimiz profil fotoğrafı. */
  face: (id: string) => ImageRef | undefined;
}
export const Media = createContext<Media>({ album: new Album(() => Promise.reject(new Error("Kilitli."))), face: () => undefined });

/** Fotoğrafı indirip açar. `wanted` değilse beklenir; daha önce açılmışsa hemen gelir. */
export function useImage(img?: ImageRef, wanted = true): { url: string; failed: boolean } {
  const { album } = useContext(Media);
  const [, redraw] = useState(0);
  const on = !!img && (wanted || album.has(img));
  const shot = useMemo(() => (on ? album.open(img!) : undefined), [album, img?.id, on]);
  const settled = !!shot && (shot.url !== "" || shot.failed);
  useEffect(() => {
    if (!shot) return;
    let gone = false;
    shot.users++;
    if (!settled) void shot.ready.then(() => gone || redraw((n) => n + 1));
    return () => {
      gone = true;
      album.release(shot);
    };
  }, [shot]);
  return shot ?? NONE;
}

/** Listenin sonuna yaklaşınca devamını kendiliğinden getirir. */
export function More({ onMore }: { onMore: () => void }) {
  const [ref, near] = useNear<HTMLButtonElement>();
  useEffect(() => void (near && onMore()), [near]);
  return <button ref={ref} type="button" class="wide" onClick={onMore}>Daha eskileri göster</button>;
}

/** Öğe ekrana yaklaşınca `true` olur; uzun listede görünmeyenler için indirme yapılmaz. */
export function useNear<T extends Element>(skip = false) {
  const ref = useRef<T>(null);
  const [near, set] = useState(false);
  useEffect(() => {
    if (near || skip || !ref.current) return;
    const watch = new IntersectionObserver((list) => {
      if (!list.some((x) => x.isIntersecting)) return;
      watch.disconnect();
      set(true);
    }, { rootMargin: "60%" });
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, [near, skip]);
  return [ref, near] as const;
}
