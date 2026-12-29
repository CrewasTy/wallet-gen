// Sayfalar arası geçiş. Tarayıcı geçmişine yalnızca bir sıra numarası yazılır; nereye gidildiği bellekte kalır.
import { useEffect, useRef, useState } from "preact/hooks";

/** `home`: geçmişte bilinmeyen bir yere dönülürse açılacak sayfa. */
export function usePlaces<T>(first: () => T, home: T) {
  const [place, setPlace] = useState<T>(first);
  const at = () => history.state?.n ?? 0;
  const places = useRef(new Map<number, T>([[at(), place]]));
  const show = (to: T) => {
    setPlace(to);
    scrollTo(0, 0);
  };
  const go = (to: T) => {
    const n = at() + 1;
    places.current.set(n, to);
    history.pushState({ n }, "");
    show(to);
  };
  /** Bulunulan sayfanın yerine geçer. */
  const swap = (to: T) => {
    places.current.set(at(), to);
    show(to);
  };
  /** Gelinen sayfaya döner; oturum bu sayfada başladıysa verilen üst sayfaya geçer. */
  const back = (parent: T) => (places.current.has(at() - 1) ? history.back() : swap(parent));
  useEffect(() => {
    const pop = () => show(places.current.get(at()) ?? home);
    addEventListener("popstate", pop);
    return () => removeEventListener("popstate", pop);
  }, []);
  return { place, go, swap, back };
}
