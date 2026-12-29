import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Client } from "../client";
import { nameIn, pinPost, reportPost } from "../groups";
import { ebruOf } from "../look";
import * as S from "../state";
import type { Props } from "./app";
import { Ebru } from "./ebru";
import { prepareImage } from "./image";
import { DyePicker } from "./look";
import { DraftView, FileInput, Picture, useDraft } from "./photo";
import { Avatar, Confirm, Days, ErrorLine, Icon, Modal, Page, Rich, ago, colorOf, left, useTask } from "./ui";

/** Kişinin adı: arkadaşsa bizdeki, değilse gruptaki. */
export const nameOf = (c: Client, s: S.State, id: string, group?: string) =>
  id === c.keys.id ? s.me.name : (S.get(s.contacts, id)?.name || (group && nameIn(s, group, id)) || "Eski üye");

export function Feed(p: Props) {
  const posts = S.live(p.s.posts).filter(([, x]) => !x.group || !S.get(p.s.prefs, x.group)?.quiet).sort((a, b) => b[1].ts - a[1].ts);
  return (
    <>
      <Page title="Akış" />
      <Composer {...p} />
      {posts.map(([id, post]) => <PostView key={id} {...p} id={id} post={post} />)}
      {posts.length > 0 && <p class="end"><strong>Hepsini gördün.</strong> Akış burada biter: öneri, reklam ve sonsuz kaydırma yok.</p>}
      {!posts.length && (
        <div class="empty">
          <h2>İlk paylaşım senden gelsin</h2>
          <p>Bir düşünce, bir fotoğraf, bir soru. Ne kadar kalacağını ve kimin göreceğini sen seçersin.</p>
          <div class="row">
            <button type="button" onClick={() => p.go("people")}>Arkadaş ekle</button>
            <button type="button" onClick={() => p.go("groups")}>Grup kur</button>
          </div>
        </div>
      )}
    </>
  );
}

/** Kısa yazılar karede büyük harflerle durur, uzunlar düz metin olarak okunur. */
const isShort = (text: string) => text.length <= 180 && text.split("\n").length <= 5;
/** Yazı karesi. Zemin seçilmemişse paylaşanın renginden gelir. `flat`: düz metin; yazarken kutu değişmesin diye aynı öğede kalır. */
function Stage({ who, bg, text, flat = false, children }: { who: string; bg?: string; text: string; flat?: boolean; children: ComponentChildren }) {
  const e = flat ? undefined : ebruOf(bg);
  return (
    <div class={flat ? "caption" : `stage ${text.length <= 70 ? "big" : ""}`} style={e ? { color: e.dye.ink, background: e.dye.colors[0] } : { "--who": colorOf(who) }}>
      {e && <Ebru id={bg!} />}
      {children}
    </div>
  );
}

/** Süre doldukça karenin üstündeki rayda kapanan perde. Süresi olmayan paylaşımda yoktur. */
function Curtain({ post }: { post: S.Post }) {
  if (!post.exp) return null;
  const gone = Math.min(1, Math.max(0.03, (Date.now() - post.ts) / (post.exp - post.ts)));
  return <div class="curtain" aria-hidden="true"><div style={{ width: `${gone * 100}%` }} /></div>;
}

export function Composer({ c, s, group }: Props & { group?: string }) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState(s.privacy.postDays);
  const [to, setTo] = useState(group ? `g:${group}` : "");
  const [bg, setBg] = useState<string>();
  const [img, setImg] = useDraft();
  const file = useRef<HTMLInputElement>(null);
  const t = useTask();
  const groups = S.live(s.groups).filter(([, g]) => g.status === "owner" || (g.status === "member" && !g.solo));
  const gid = to.startsWith("g:") ? to.slice(2) : undefined;
  const cid = to.startsWith("c:") ? to.slice(2) : undefined;
  const count = gid ? (S.get(s.groups, gid)?.members.length ?? 1) - 1 : cid ? (S.get(s.circles, cid)?.members.length ?? 0) : S.friends(s).length;
  const short = !img && isShort(text);
  const reset = () => (setText(""), setOpen(false), setImg(), setBg(undefined));
  const active = open || !!text || !!img;
  const prompt = group ? "Gruba bir şey yaz" : "Ne paylaşmak istersin?";
  const pick = () => file.current?.click();
  const field = useRef<HTMLTextAreaElement>(null);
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
          await c.mutate((st, k) => S.addPost(st, k, { text, circle: cid, group: gid, days, img: ref, bg: short ? bg : undefined }));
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
              {!group && (
                <select aria-label="Kimler görsün" value={to} onChange={(e) => setTo(e.currentTarget.value)}>
                  <option value="">Tüm arkadaşlar</option>
                  {S.live(s.circles).map(([id, x]) => <option key={id} value={`c:${id}`}>{x.name}</option>)}
                  {groups.map(([id, g]) => <option key={id} value={`g:${id}`}>{g.name} grubu</option>)}
                </select>
              )}
              <Days label="Ne kadar kalsın" value={days} onChange={setDays} />
            </div>
            <div class="row">
              <button type="button" class="round" aria-label="Görsel ekle" onClick={pick}><Icon name="image" /></button>
              <button type="button" class="quiet push" onClick={reset}>Vazgeç</button>
              <button class="primary" disabled={t.busy || (!text.trim() && !img)}>{count > 0 ? "Paylaş" : "Kendine kaydet"}</button>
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

export function PostView({ c, s, go, id, post, inGroup = false }: Props & { id: string; post: S.Post; inGroup?: boolean }) {
  const mine = post.from === c.keys.id;
  const name = nameOf(c, s, post.from, post.group);
  const [ask, setAsk] = useState(false);
  const [talk, setTalk] = useState(false);
  const liked = S.get(s.reacts, `${id}.${c.keys.id}`)?.on === true;
  const likers = S.live(s.reacts).filter(([, r]) => r.post === id && r.on).map(([, r]) => r.from);
  const replies = S.live(s.replies).filter(([, r]) => r.post === id).sort((a, b) => a[1].ts - b[1].ts);
  const threads = new Map<string, [string, S.Reply][]>();
  if (!mine && !post.group) threads.set(post.from, []);
  if (!post.group) for (const r of replies) threads.set(r[1].peer, [...(threads.get(r[1].peer) ?? []), r]);
  const canLike = !mine || !!post.group;
  const g = post.group ? S.get(s.groups, post.group) : undefined;
  const pinned = g?.pin === id;
  // Üyeler yalnızca sahibine yanıt verir; onlara sayı gösterilmez, çünkü başkalarını görmezler.
  const quiet = g?.solo === true && g.status !== "owner";
  // Arkadaş paylaşımında beğeni sayısını yalnızca paylaşan görür.
  const likes = mine || (post.group && !quiet) ? likers.length : 0;
  return (
    <article class="card post">
      <header>
        <Avatar id={post.from} name={name} />
        <p class="grow">
          <strong>{name}</strong>
          <small>
            {post.group && !inGroup && <><button type="button" class="link" onClick={() => go("groups", post.group)}>{S.get(s.groups, post.group)?.name}</button> · </>}
            {inGroup && pinned && <><span class="pinned"><Icon name="pin" />Sabit</span> · </>}
            {ago(post.ts)}{mine && !post.group && ` · ${post.audience ?? "Tüm arkadaşlar"}`}
          </small>
        </p>
        <button type="button" class="round" aria-label={mine ? "Paylaşımı yönet" : "Paylaşım seçenekleri"} onClick={() => setAsk(true)}><Icon name="more" /></button>
      </header>
      <div class="frame">
        <Curtain post={post} />
        {post.img ? <Picture c={c} img={post.img} name={name} />
          : isShort(post.text) ? <Stage who={post.from} bg={post.bg} text={post.text}><p><Rich text={post.text} /></p></Stage>
          : <p class="caption"><Rich text={post.text} /></p>}
      </div>
      <div class="post-body">
        <div class="actions">
          {canLike
            ? <button type="button" aria-pressed={liked} aria-label={liked ? "Beğenini geri al" : "Beğen"} onClick={() => void c.mutate((st, k) => S.toggleReact(st, k, id)).catch(() => {})}><Icon name="heart" />{likes > 0 && likes}</button>
            : likes > 0 && <span class="stat" title={likers.map((l) => nameOf(c, s, l)).join(", ")}><Icon name="heart" />{likers.map((l) => nameOf(c, s, l)).join(", ")}</span>}
          {(!mine || post.group || replies.length > 0) && <button type="button" aria-expanded={talk} aria-label="Yanıtlar" onClick={() => setTalk(!talk)}><Icon name="chat" />{replies.length > 0 && replies.length}</button>}
          <small class="push">{left(post.exp)}</small>
        </div>
        {post.img && post.text && <p><Rich text={post.text} /></p>}
        {talk && post.group && <GroupThread c={c} s={s} id={id} group={post.group} list={replies} hint={quiet ? `Yalnızca ${name} görür` : "Tüm grup görür"} />}
        {talk && [...threads].map(([peer, list]) => <Thread key={peer} c={c} s={s} id={id} peer={peer} list={list} mine={mine} />)}
      </div>
      {ask && mine && <ManagePost c={c} id={id} post={post} pin={g?.status === "owner" ? !pinned : undefined} onClose={() => setAsk(false)} />}
      {ask && !mine && <OthersPost c={c} s={s} id={id} post={post} name={name} onClose={() => setAsk(false)} />}
    </article>
  );
}

function GroupThread({ c, s, id, group, list, hint }: { c: Client; s: S.State; id: string; group: string; list: [string, S.Reply][]; hint: string }) {
  const [text, setText] = useState("");
  const t = useTask();
  return (
    <section class="thread" aria-label="Yanıtlar">
      {list.map(([rid, r]) => <p key={rid}><strong>{nameOf(c, s, r.peer, group)}</strong> <Rich text={r.text} /></p>)}
      <form
        class="inline"
        onSubmit={(e) => {
          e.preventDefault();
          void t.run(async () => {
            await c.mutate((st, k) => S.addGroupReply(st, k, id, text));
            setText("");
          });
        }}
      >
        <input aria-label="Yanıtın" placeholder={hint} maxLength={S.MAX_POST} value={text} onInput={(e) => setText(e.currentTarget.value)} />
        <button disabled={t.busy || !text.trim()}>Yanıtla</button>
      </form>
      <ErrorLine text={t.error} />
    </section>
  );
}

/** Başkasının paylaşımı: kaldırma, gruptaysa bildirme, engelleme. */
function OthersPost({ c, s, id, post, name, onClose }: { c: Client; s: S.State; id: string; post: S.Post; name: string; onClose: () => void }) {
  const [step, setStep] = useState<"menu" | "report" | "block">("menu");
  const [why, setWhy] = useState("");
  const t = useTask();
  const run = async (fn: () => unknown) => (await t.run(fn)) && onClose();
  const role = post.group && S.get(s.groups, post.group)?.status;
  if (step === "block") return <Block c={c} id={post.from} name={name} onClose={onClose} />;
  if (step === "report")
    return (
      <Modal title="Paylaşımı bildir" onClose={onClose}>
        <form onSubmit={(e) => {
          e.preventDefault();
          void run(() => c.mutate((st, k) => (reportPost(st, id, why), S.deletePost(st, k, id, false))));
        }}>
          <p>Bildirimin yalnızca grubun sahibine gider. Paylaşım senin akışından da kalkar.</p>
          <label>Ne oldu<textarea rows={2} required maxLength={300} value={why} onInput={(e) => setWhy(e.currentTarget.value)} /></label>
          <ErrorLine text={t.error} />
          <div class="stack">
            <button class="primary" disabled={t.busy}>Bildir</button>
            <button type="button" class="quiet" onClick={onClose}>Vazgeç</button>
          </div>
        </form>
      </Modal>
    );
  return (
    <Modal title={`${name} paylaştı`} onClose={onClose}>
      <ErrorLine text={t.error} />
      <div class="stack">
        <button type="button" disabled={t.busy} onClick={() => run(() => c.mutate((st, k) => S.deletePost(st, k, id, false)))}>Akışımdan kaldır</button>
        {role === "owner" && <button type="button" disabled={t.busy} onClick={() => run(() => c.mutate((st, k) => S.deletePost(st, k, id, true)))}>Gruptan kaldır</button>}
        {role === "member" && <button type="button" onClick={() => setStep("report")}>Grubun sahibine bildir</button>}
        <button type="button" class="danger" onClick={() => setStep("block")}>{name} kişisini engelle</button>
        <button type="button" class="quiet" onClick={onClose}>Vazgeç</button>
      </div>
    </Modal>
  );
}

export const Block = ({ c, id, name, onClose }: { c: Client; id: string; name: string; onClose: () => void }) => (
  <Confirm
    title={`${name} engellensin mi?`} action="Engelle" onClose={onClose}
    body="Birbirinizin paylaşım ve mesajlarını göremezsiniz, sana yeniden istek gönderemez. Kurduğu gruplardan ayrılırsın, senin gruplarından çıkar. Engellediğini ona söylemeyiz."
    onConfirm={() => c.mutate((st, k) => S.block(st, k, id, name))}
  />
);

/** `pin`: grubun sahibi için, basınca sabitlensin mi kalksın mı. */
function ManagePost({ c, id, post, pin, onClose }: { c: Client; id: string; post: S.Post; pin?: boolean; onClose: () => void }) {
  const t = useTask();
  const run = async (fn: () => unknown) => (await t.run(fn)) && onClose();
  const remove = (everyone: boolean) =>
    run(async () => {
      await c.mutate((st, k) => S.deletePost(st, k, id, everyone));
      if (everyone && post.img) await c.deleteImage(post.img);
    });
  return (
    <Modal title="Paylaşımı yönet" onClose={onClose}>
      <label>
        Ne kadar kalsın
        <Days label="Ne kadar kalsın" placeholder={`Şu an: ${left(post.exp)}`} onChange={(d) => void run(async () => {
          if (post.img) await c.setImageDays(post.img, d);
          await c.mutate((st, k) => S.setPostDays(st, k, id, d));
        })} />
        <small>Yeni süre şimdi başlar ve gören herkes için geçerli olur.</small>
      </label>
      {pin !== undefined && <button type="button" disabled={t.busy} onClick={() => run(() => c.mutate((st, k) => pinPost(st, k, id, pin)))}><Icon name="pin" />{pin ? "Grubun başına sabitle" : "Sabitlemeyi kaldır"}</button>}
      <p>Silersen, daha önce ekran görüntüsü alan olduysa onu geri alamayız.</p>
      <ErrorLine text={t.error} />
      <div class="stack">
        <button type="button" class="danger" disabled={t.busy} onClick={() => remove(true)}>Herkesten sil</button>
        <button type="button" disabled={t.busy} onClick={() => remove(false)}>Yalnızca benden sil</button>
        <button type="button" class="quiet" onClick={onClose}>Vazgeç</button>
      </div>
    </Modal>
  );
}

function Thread({ c, s, id, peer, list, mine }: { c: Client; s: S.State; id: string; peer: string; list: [string, S.Reply][]; mine: boolean }) {
  const [text, setText] = useState("");
  const t = useTask();
  const name = S.get(s.contacts, peer)?.name ?? "Bilinmeyen";
  return (
    <section class="thread" aria-label={`${name} ile yanıtlar`}>
      {list.map(([rid, r]) => <p key={rid}><strong>{r.mine ? "Sen" : name}</strong> <Rich text={r.text} /></p>)}
      <form
        class="inline"
        onSubmit={(e) => {
          e.preventDefault();
          void t.run(async () => {
            await c.mutate((st) => S.addReply(st, id, peer, text));
            setText("");
          });
        }}
      >
        <input aria-label={`${name} kişisine yanıt`} placeholder={mine ? `${name} kişisine yanıt yaz` : `Yalnızca ${name} görür`} maxLength={S.MAX_POST} value={text} onInput={(e) => setText(e.currentTarget.value)} />
        <button disabled={t.busy || !text.trim()}>Yanıtla</button>
      </form>
      <ErrorLine text={t.error} />
    </section>
  );
}
