// Akış: takip edilenlerin, grupların ve kendimizin paylaşımları, en yeniden eskiye. Sıralamayı kimse bozmaz.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Client } from "../client";
import { fans, follows } from "../follow";
import type { Post } from "../posts";
import { addPost } from "../posts";
import * as S from "../state";
import type { Props } from "./app";
import { Stage, isShort } from "./frame";
import { prepareImage } from "./image";
import { DyePicker } from "./look";
import { More } from "./media";
import { DraftView, FileInput, useDraft } from "./photo";
import { AudienceSelect, PostView, audienceOf } from "./post";
import { Avatar, Days, ErrorLine, Icon, Page, toTop, useTask } from "./ui";

interface Item {
  id: string;
  post: Post;
  /** Bunu sözsüz yeniden paylaşanlar. */
  by: string[];
  at: number;
}
/** Sözsüz yeniden paylaşımlar aynı içeriğin tek kartında birleşir ve onu öne taşır; aynı şey iki kez görünmez. */
export function feedOf(s: S.State): Item[] {
  const hidden = (id?: string) => !!id && (S.get(s.prefs, id)?.quiet === true || !!S.get(s.blocked, id));
  const posts = S.live(s.posts).filter(([, p]) => !hidden(p.group ?? p.from) && !hidden(p.of?.from)).sort((a, b) => a[1].ts - b[1].ts);
  const items = new Map<string, Item>();
  for (const [id, post] of posts) {
    const plain = post.of && !post.text && !post.group ? post.of.id : undefined;
    const first = plain && items.get(plain);
    if (first) (first.by.push(post.from), (first.at = post.ts));
    else items.set(plain ?? id, { id, post, by: [], at: post.ts });
  }
  return [...items.values()].sort((a, b) => b.at - a.at);
}

const PAGE = 10;
/** Baştan bu kadar uzaklaşan, okuyor sayılır. */
const TOP = 300;
/** Akışın kaldığı yer: kaç kart açık, hangileri gösterildi. Sayfaya geri dönünce aynen durur. */
const kept = new WeakMap<Client, { n: number; ids: string[] }>();

/** Okurken gelen paylaşımlar kartları kaydırmasın diye bekletilir; başa dönünce ya da düğmeyle yerlerine girer. */
function useSteady(c: Client, all: Item[]) {
  const [, redraw] = useState(0);
  const mem = useRef(kept.get(c) ?? { n: PAGE, ids: all.map((x) => x.id) }).current;
  const settled = useRef(false);
  kept.set(c, mem);
  const known = new Set(mem.ids);
  const fresh = all.filter((x) => !known.has(x.id));
  const accept = () => {
    mem.ids = all.map((x) => x.id);
    redraw((k) => k + 1);
  };
  const own = fresh.some((x) => x.by.includes(c.keys.id) || x.post.from === c.keys.id);
  // Başta duran ya da kendi paylaşan bekletilmez.
  if (settled.current && (own || scrollY < TOP)) mem.ids = all.map((x) => x.id);
  const byId = new Map(all.map((x) => [x.id, x]));
  const items = mem.ids.flatMap((id) => byId.get(id) ?? []);
  const waiting = all.length - items.length;
  const latest = useRef<(() => void) | undefined>(undefined);
  latest.current = all.some((x, i) => x.id !== mem.ids[i]) ? accept : undefined;
  useEffect(() => {
    settled.current = true;
    const check = () => void (scrollY < TOP && latest.current?.());
    check();
    addEventListener("scroll", check, { passive: true });
    return () => removeEventListener("scroll", check);
  }, []);
  const more = () => {
    mem.n += PAGE;
    redraw((k) => k + 1);
  };
  return { items, n: mem.n, more, waiting, accept };
}

export function Feed(p: Props) {
  const { c, s, go } = p;
  const { items, n, more, waiting, accept } = useSteady(c, feedOf(s));
  const alone = !follows(s).length && !S.live(s.groups).length;
  return (
    <>
      <Page title="Akış" />
      <Composer {...p} />
      {waiting > 0 && <button type="button" class="primary fresh" onClick={() => (accept(), toTop())}><Icon name="up" />{waiting} yeni paylaşım</button>}
      {items.slice(0, n).map((x) => <PostView key={x.id} {...p} id={x.id} post={x.post} by={x.by} />)}
      {items.length > n && <More key={n} onMore={more} />}
      {items.length > 0 && items.length <= n && !alone && <p class="end"><strong>Hepsini gördün.</strong> Akış burada biter: öneri, reklam ve sonsuz kaydırma yok.</p>}
      {alone && (
        <div class="empty">
          <h2>{items.length ? "Şimdi birilerini bul" : "Sahne senin"}</h2>
          <p>Takip ettiğin kişilerin ve gruplarının paylaşımları burada görünür. Kimi göreceğini yalnızca sen seçersin; biz kimseyi önermeyiz.</p>
          <div class="row">
            <button type="button" class="primary" onClick={() => go("people", "add")}>Kişi ekle</button>
            <button type="button" onClick={() => go("groups", "new")}>Grup kur</button>
          </div>
        </div>
      )}
    </>
  );
}

export function Composer({ c, s, group }: Props & { group?: string }) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState(s.privacy.postDays);
  const [to, setTo] = useState(group ? `g.${group}` : "");
  const [bg, setBg] = useState<string>();
  const [img, setImg] = useDraft();
  const file = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const t = useTask();
  const short = !img && isShort(text);
  const reset = () => (setText(""), setOpen(false), setImg(), setBg(undefined));
  const active = open || !!text || !!img;
  const prompt = group ? "Gruba bir şey yaz" : "Ne paylaşmak istersin?";
  const pick = () => file.current?.click();
  useLayoutEffect(() => {
    if (open) field.current?.focus();
  }, [open]);
  return (
    <form
      class="card composer"
      onSubmit={(e) => {
        e.preventDefault();
        void t.run(async () => {
          const ref = img && (await c.uploadImage(img.bytes, img.w, img.h, days));
          await c.mutate((st, k) => addPost(st, k, { text, ...audienceOf(to), days, img: ref, bg: short ? bg : undefined }));
          reset();
        });
      }}
    >
      {active ? (
        <>
          {img && (
            <DraftView draft={img} onChange={setImg}>
              <button type="button" class="quiet" onClick={() => setImg()}>Kaldır</button>
            </DraftView>
          )}
          <Stage who={c.keys.id} bg={bg} text={text} flat={!short}>
            <textarea
              ref={field} aria-label="Paylaşımın" placeholder={img ? "Bir açıklama ekle" : prompt} rows={1}
              maxLength={S.MAX_POST} value={text} onInput={(e) => setText(e.currentTarget.value)}
            />
          </Stage>
          <div class="tools">
            {short && <DyePicker value={bg} onChange={setBg} />}
            <ErrorLine text={t.error} />
            <div class="picks">
              {!group && <AudienceSelect s={s} value={to} onChange={setTo} />}
              <Days label="Ne kadar kalsın" value={days} onChange={setDays} />
            </div>
            {!to && !fans(s).length && <p class="meta">Henüz takipçin yok. Paylaşımın profilinde durur, seni takip etmeye başlayan görür.</p>}
            <div class="row">
              <button type="button" class="round" aria-label="Görsel ekle" onClick={pick}><Icon name="image" /></button>
              <button type="button" class="quiet push" onClick={reset}>Vazgeç</button>
              <button class="primary" disabled={t.busy || (!text.trim() && !img)}>{t.busy ? "Paylaşılıyor…" : "Paylaş"}</button>
            </div>
          </div>
        </>
      ) : (
        <div class="starter">
          <Avatar id={c.keys.id} name={s.me.name} />
          <button type="button" class="ask" onClick={() => setOpen(true)}>{prompt}</button>
          <button type="button" class="round" aria-label="Görsel ekle" onClick={pick}><Icon name="image" /></button>
        </div>
      )}
      <FileInput input={file} onFile={(f) => void t.run(async () => setImg(await prepareImage(f)))} />
      {!active && <ErrorLine text={t.error} />}
    </form>
  );
}
