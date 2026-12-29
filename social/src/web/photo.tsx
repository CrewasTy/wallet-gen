// Fotoğraf seçme, kapatma ve gösterme.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Client } from "../client";
import { ebruOf } from "../look";
import type { ImageRef } from "../state";
import { Ebru } from "./ebru";
import { type Draft, type Veil, prepareImage } from "./image";
import { ErrorLine, Icon, Modal, useTask } from "./ui";

/** Seçilen fotoğraf; değişince ve bileşen kapanınca bellekten bırakılır. */
export function useDraft() {
  const [draft, setDraft] = useState<Draft>();
  const now = useRef(draft);
  const set = (next?: Draft) => {
    if (now.current) URL.revokeObjectURL(now.current.url);
    now.current = next;
    setDraft(next);
  };
  useEffect(() => () => {
    if (now.current) URL.revokeObjectURL(now.current.url);
  }, []);
  return [draft, set] as const;
}

export const FileInput = ({ input, onFile }: { input: RefObject<HTMLInputElement | null>; onFile: (f: File) => void }) => (
  <input
    ref={input} type="file" accept="image/*" hidden
    onChange={(e) => {
      const f = e.currentTarget.files?.[0];
      e.currentTarget.value = "";
      if (f) onFile(f);
    }}
  />
);

/** Seçilen fotoğrafın önizlemesi ve kapatma aracı. */
export function DraftView({ draft, onChange, children }: { draft: Draft; onChange: (d: Draft) => void; children?: ComponentChildren }) {
  const [edit, setEdit] = useState(false);
  return (
    <figure class="draft">
      <img src={draft.url} alt="Eklenecek fotoğraf" />
      <figcaption>
        <button type="button" onClick={() => setEdit(true)}>Yüz ya da yazı kapat</button>
        {children}
        <small>Konum ve cihaz bilgisi silindi.</small>
      </figcaption>
      {edit && <VeilEditor draft={draft} onDone={onChange} onClose={() => setEdit(false)} />}
    </figure>
  );
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const place = (v: Veil) => ({ left: `${v.x * 100}%`, top: `${v.y * 100}%`, width: `${v.w * 100}%`, height: `${v.h * 100}%` });
/** Sürüklemeden dokununca konan perdenin kenarı, görselin kısa kenarına oranla. */
const TAP = 0.18;

function VeilEditor({ draft, onDone, onClose }: { draft: Draft; onDone: (d: Draft) => void; onClose: () => void }) {
  const [veils, setVeils] = useState(draft.veils);
  const [live, setLive] = useState<Veil>();
  const [url, setUrl] = useState("");
  const from = useRef<[number, number] | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const t = useTask();
  useEffect(() => {
    const u = URL.createObjectURL(draft.file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, []);
  const at = (e: PointerEvent): [number, number] => {
    const r = area.current!.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
  };
  const span = ([ax, ay]: [number, number], [bx, by]: [number, number]): Veil => ({ x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(ax - bx), h: Math.abs(ay - by) });
  const drop = (e: PointerEvent) => {
    if (!from.current) return;
    const [x, y] = at(e);
    let v = span(from.current, [x, y]);
    if (v.w < 0.02 && v.h < 0.02) {
      const short = Math.min(draft.w, draft.h) * TAP;
      const [w, h] = [short / draft.w, short / draft.h];
      v = span([clamp(x - w / 2), clamp(y - h / 2)], [clamp(x + w / 2), clamp(y + h / 2)]);
    }
    from.current = null;
    setLive(undefined);
    setVeils((all) => [...all, v]);
  };
  return (
    <Modal title="Yüz ya da yazı kapat" onClose={onClose}>
      <p>Gizlemek istediğin yere dokun ya da üstünden sürükle. Kapattığın yer fotoğraftan tamamen silinir.</p>
      <div
        class="veils" ref={area} style={{ aspectRatio: `${draft.w} / ${draft.h}`, width: `min(100%, ${(55 * draft.w) / draft.h}dvh)` }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          from.current = at(e);
        }}
        onPointerMove={(e) => from.current && setLive(span(from.current, at(e)))}
        onPointerUp={drop}
        onPointerCancel={() => ((from.current = null), setLive(undefined))}
      >
        {url && <img src={url} alt="Düzenlenen fotoğraf" draggable={false} />}
        {[...veils, ...(live ? [live] : [])].map((v, i) => <i key={i} class="drape" style={place(v)} />)}
      </div>
      <ErrorLine text={t.error} />
      <div class="row end">
        <button type="button" class="quiet" disabled={!veils.length} onClick={() => setVeils(veils.slice(0, -1))}>Son perdeyi kaldır</button>
        <button type="button" class="primary push" disabled={t.busy} onClick={async () => (await t.run(async () => onDone(await prepareImage(draft.file, veils)))) && onClose()}>Tamam</button>
      </div>
    </Modal>
  );
}

const toUrl = (b: Uint8Array) => URL.createObjectURL(new Blob([b as BlobPart], { type: "image/jpeg" }));

/** Açılmış görseller, sayfa değişince yeniden inmesin diye kilitlenene kadar bellekte durur. */
const KEEP = 60;
const kept = new WeakMap<Client, Map<string, Promise<Uint8Array>>>();
function load(c: Client, img: ImageRef) {
  if (!kept.has(c)) kept.set(c, new Map());
  const all = kept.get(c)!;
  const bytes = all.get(img.id) ?? c.fetchImage(img);
  bytes.catch(() => all.delete(img.id));
  // Son kullanılan sona geçer, en eskisi bırakılır.
  all.delete(img.id);
  all.set(img.id, bytes);
  if (all.size > KEEP) all.delete(all.keys().next().value!);
  return bytes;
}

/** Şifreli görseli indirip açar; bileşen kapanınca adresi bırakır. */
export function useImage(c: Client, img?: ImageRef) {
  const [state, set] = useState<{ url: string; failed: boolean }>({ url: "", failed: false });
  useEffect(() => {
    if (!img) return;
    let made = "";
    let gone = false;
    set({ url: "", failed: false });
    load(c, img).then(
      (b) => gone || set({ url: (made = toUrl(b)), failed: false }),
      () => gone || set({ url: "", failed: true }),
    );
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [img?.id]);
  return state;
}

const Gone = () => <p class="caption meta">Fotoğraf açılamadı ya da artık yok.</p>;

/** Akıştaki kare fotoğraf; dokununca tamamı görünür. */
export function Picture({ c, img, name }: { c: Client; img: ImageRef; name: string }) {
  const { url, failed } = useImage(c, img);
  const [whole, setWhole] = useState(false);
  if (failed) return <Gone />;
  const cropped = Math.abs(img.w / img.h - 1) > 0.02;
  return (
    <button
      type="button" class="picture" disabled={!cropped} style={{ aspectRatio: whole ? `${img.w} / ${img.h}` : "1" }}
      aria-label={whole ? "Görseli kareye sığdır" : "Görselin tamamını göster"} onClick={() => setWhole(!whole)}
    >
      {url && <img src={url} alt={`${name} tarafından paylaşılan görsel`} />}
    </button>
  );
}

/** Grup kapağı ya da iş görseli: ebru, perde ya da şifreli fotoğraf. Üstündeki yazı her birinde okunur. */
export function Poster({ c, cover, photo, big = false, children }: { c: Client; cover: string; photo?: ImageRef; big?: boolean; children?: ComponentChildren }) {
  const e = ebruOf(cover);
  const { url } = useImage(c, cover === "photo" ? photo : undefined);
  return (
    <span class={`poster ${big ? "big" : ""} ${cover === "photo" ? "photo-cover" : ""}`} style={e && { color: e.dye.ink, background: e.dye.colors[0] }}>
      {e ? <Ebru id={cover} /> : cover === "perde" ? <span class="drape" /> : url && <img src={url} alt="" />}
      {children}
    </span>
  );
}

export function Viewer({ url, title, note, onClose }: { url: string; title: string; note?: string; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose}>
      <img class="viewer" src={url} alt="Mesajdaki fotoğraf" />
      {note && <p class="meta">{note}</p>}
      <button type="button" onClick={onClose}>Kapat</button>
    </Modal>
  );
}

/** Mesajdaki fotoğraf. */
export function Photo({ c, img }: { c: Client; img: ImageRef }) {
  const { url, failed } = useImage(c, img);
  const [open, setOpen] = useState(false);
  if (failed) return <Gone />;
  return (
    <>
      <button type="button" class="photo" style={{ aspectRatio: `${img.w} / ${img.h}` }} aria-label="Fotoğrafı büyüt" onClick={() => setOpen(true)}>
        {url && <img src={url} alt="Mesajdaki fotoğraf" />}
      </button>
      {open && url && <Viewer url={url} title="Fotoğraf" onClose={() => setOpen(false)} />}
    </>
  );
}

/** Bir kez açılan fotoğraf: önce indirilir, sonra her yerden silinir, en son `onShow` ile gösterilir. */
export function OnceButton({ c, img, onOpened, onShow }: { c: Client; img: ImageRef; onOpened: () => Promise<unknown>; onShow: (url: string) => void }) {
  const t = useTask();
  return (
    <>
      <button type="button" disabled={t.busy} onClick={() => t.run(async () => {
        const bytes = await c.fetchImage(img);
        await onOpened();
        void c.deleteImage(img);
        onShow(toUrl(bytes));
      })}><Icon name="once" />Fotoğrafı aç</button>
      <ErrorLine text={t.error} />
    </>
  );
}
