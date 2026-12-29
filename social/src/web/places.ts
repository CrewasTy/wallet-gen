// Sayfalar arası geçiş. Tarayıcı geçmişine yalnızca bir sıra numarası yazılır; nereye gidildiği bellekte kalır.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

/** `home`: geçmişte bilinmeyen bir yere dönülürse açılacak sayfa. */
export function usePlaces<T>(first: () => T, home: T) {
  const [{ place, y }, setPlace] = useState(() => ({ place: first(), y: 0 }));
  const at = (): number => history.state?.n ?? 0;
  const places = useRef(new Map<number, T>([[at(), place]]));
  /** Sayfaların bırakıldığı yer: geri dönen, kaldığı yerden okumayı sürdürür. */
  const left = useRef(new Map<number, number>());
  const now = useRef(at());
  // Yeni sayfa ekrana çizilmeden önce yerine getirilir; araya sıçrama girmez.
  const seen = useRef(place);
  const show = (to: T, y = 0) => {
    now.current = at();
    setPlace({ place: to, y });
  };
  useLayoutEffect(() => {
    if (seen.current === place) return;
    seen.current = place;
    scrollTo(0, y);
  }, [place]);
  const go = (to: T) => {
    left.current.set(at(), scrollY);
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
    const pop = () => {
      left.current.set(now.current, scrollY);
      show(places.current.get(at()) ?? home, left.current.get(at()));
    };
    const old = history.scrollRestoration;
    history.scrollRestoration = "manual";
    addEventListener("popstate", pop);
    return () => {
      history.scrollRestoration = old;
      removeEventListener("popstate", pop);
    };
  }, []);
  return { place, go, swap, back };
}
