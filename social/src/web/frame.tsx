// Paylaşımın karesi ve profildeki dizilimi. Hesaba bağlı değildir: ziyaretçi sayfası da bunları kullanır.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { ebruOf } from "../look";
import type { Post } from "../posts";
import { Ebru } from "./ebru";
import { useImage, useNear } from "./media";
import { Picture } from "./photo";
import { Avatar, Icon, Rich, ago, colorOf } from "./ui";

type Content = Pick<Post, "from" | "text" | "img" | "bg">;

/** Kısa yazılar karede büyük harflerle durur, uzunlar düz metin olarak okunur. */
export const isShort = (text: string) => text.length <= 180 && text.split("\n").length <= 5;

/** Yazı karesi. Zemin seçilmemişse paylaşanın renginden gelir. `flat`: düz metin; yazarken kutu değişmesin diye aynı öğede kalır. */
export function Stage({ who, bg, text, flat = false, children }: { who: string; bg?: string; text: string; flat?: boolean; children: ComponentChildren }) {
  const e = flat ? undefined : ebruOf(bg);
  return (
    <div class={flat ? "caption" : `stage ${text.length <= 70 ? "big" : ""}`} style={e ? { color: e.dye.ink, background: e.dye.colors[0] } : { "--who": colorOf(who) }}>
      {e && <Ebru id={bg!} />}
      {children}
    </div>
  );
}

/** Süre doldukça karenin üstündeki rayda kapanan perde. Süresi olmayan paylaşımda yoktur. */
export function Curtain({ ts, exp }: Pick<Post, "ts" | "exp">) {
  if (!exp) return null;
  const gone = Math.min(1, Math.max(0.03, (Date.now() - ts) / (exp - ts)));
  return <div class="curtain" aria-hidden="true"><div style={{ width: `${gone * 100}%` }} /></div>;
}

export const Frame = ({ p, name }: { p: Content; name: string }) =>
  p.img ? <Picture img={p.img} name={name} />
    : isShort(p.text) ? <Stage who={p.from} bg={p.bg} text={p.text}><p><Rich text={p.text} /></p></Stage>
    : <p class="caption"><Rich text={p.text} /></p>;

/** Üstüne söz eklenerek yeniden paylaşılanın aslı. */
export function Quote({ of, name, onOpen }: { of: Content & Pick<Post, "ts">; name: string; onOpen?: () => void }) {
  const head = <><Avatar id={of.from} name={name} size={28} /><strong class="clip">{name}</strong><small>{ago(of.ts)}</small></>;
  return (
    <section class="quote">
      {onOpen ? <button type="button" class="quote-head" onClick={onOpen}>{head}</button> : <p class="quote-head">{head}</p>}
      <Frame p={of} name={name} />
      {of.img && of.text && <p class="caption"><Rich text={of.text} /></p>}
    </section>
  );
}

function Cell({ p }: { p: Content }) {
  const [ref, near] = useNear<HTMLSpanElement>(!p.img);
  const { url } = useImage(p.img, near);
  const e = p.img ? undefined : ebruOf(p.bg);
  return (
    <span ref={ref} class={`cell ${p.img ? "" : "words"}`} style={e ? { color: e.dye.ink, background: e.dye.colors[0] } : { "--who": colorOf(p.from) }}>
      {p.img ? url && <img src={url} alt="" /> : <>{e && <Ebru id={p.bg!} />}<span>{p.text}</span></>}
    </span>
  );
}

const PAGE = 60;
/** Profildeki üçlü dizilim: yazılar kendi zemininde, fotoğraflar kırpılmış durur. */
export function Grid({ list, onOpen }: { list: [string, Post][]; onOpen: (id: string) => void }) {
  const [n, setN] = useState(PAGE);
  return (
    <>
      <div class="card grid">
        {list.slice(0, n).map(([id, p]) => {
          const text = p.text || p.of?.text;
          return (
            <button type="button" key={id} aria-label={`${text ? text.slice(0, 80) : "Fotoğraf"}, ${ago(p.ts)}${p.of ? ", yeniden paylaşım" : ""}`} onClick={() => onOpen(id)}>
              <Cell p={p.of ?? p} />
              {(p.of || p.to) && <Icon name={p.of ? "repeat" : "people"} />}
            </button>
          );
        })}
      </div>
      {list.length > n && <button type="button" class="wide" onClick={() => setN(n + PAGE)}>Daha eskileri göster</button>}
    </>
  );
}
