import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Client } from "../client";
import { nameIn } from "../groups";
import * as S from "../state";
import type { Props } from "./app";
import { prepareImage } from "./image";
import { Avatar, Confirm, Days, ErrorLine, Icon, Modal, Page, ago, colorOf, left, useTask } from "./ui";

/** Kişinin adı: arkadaşsa bizdeki, değilse gruptaki. */
const nameOf = (c: Client, s: S.State, id: string, group?: string) =>
  id === c.keys.id ? s.me.name : (S.get(s.contacts, id)?.name || (group && nameIn(s, group, id)) || "Eski üye");

export function Feed(p: Props) {
  const posts = S.live(p.s.posts).sort((a, b) => b[1].ts - a[1].ts);
  return (
    <>
      <Page title="Akış" />
      <Composer {...p} />
      {posts.map(([id, post]) => <PostView key={id} {...p} id={id} post={post} />)}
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
const sizeOf = (text: string) => (text.length <= 70 ? "big" : "");
/** Karenin zemini paylaşanın renginden gelir. */
const hue = (id: string) => ({ "--who": colorOf(id) });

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
  const [img, setImg] = useState<Awaited<ReturnType<typeof prepareImage>>>();
  const file = useRef<HTMLInputElement>(null);
  const t = useTask();
  const groups = S.live(s.groups).filter(([, g]) => g.status === "owner" || g.status === "member");
  const gid = to.startsWith("g:") ? to.slice(2) : undefined;
  const cid = to.startsWith("c:") ? to.slice(2) : undefined;
  const count = gid ? (S.get(s.groups, gid)?.members.length ?? 1) - 1 : cid ? (S.get(s.circles, cid)?.members.length ?? 0) : S.friends(s).length;
  const dropImg = () => {
    if (img) URL.revokeObjectURL(img.url);
    setImg(undefined);
  };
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
          await c.mutate((st, k) => S.addPost(st, k, { text, circle: cid, group: gid, days, img: ref }));
          setText("");
          setOpen(false);
          dropImg();
        });
      }}
    >
      {active ? (
        <>
          {img && (
            <figure>
              <div class="picture"><img src={img.url} alt="Eklenecek görsel" /></div>
              <figcaption>Konum ve cihaz bilgisi silindi. <button type="button" class="link" onClick={dropImg}>Görseli kaldır</button></figcaption>
            </figure>
          )}
          <div class={img || !isShort(text) ? "caption" : `stage ${sizeOf(text)}`} style={hue(c.keys.id)}>
            <textarea
              ref={field} aria-label="Paylaşımın" placeholder={img ? "Bir açıklama ekle" : prompt} rows={1}
              maxLength={S.MAX_POST} value={text} onInput={(e) => setText(e.currentTarget.value)}
            />
          </div>
          <div class="tools">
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
              <button type="button" class="quiet push" onClick={() => (setText(""), setOpen(false), dropImg())}>Vazgeç</button>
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
      <input
        ref={file} type="file" accept="image/*" hidden
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (f) void t.run(async () => {
            const next = await prepareImage(f);
            dropImg();
            setImg(next);
          });
        }}
      />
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
  // Arkadaş paylaşımında beğeni sayısını yalnızca paylaşan görür.
  const likes = mine || post.group ? likers.length : 0;
  return (
    <article class="card post">
      <header>
        <Avatar id={post.from} name={name} />
        <p class="grow">
          <strong>{name}</strong>
          <small>
            {post.group && !inGroup && <><button type="button" class="link" onClick={() => go("groups", post.group)}>{S.get(s.groups, post.group)?.name}</button> · </>}
            {ago(post.ts)}{mine && !post.group && ` · ${post.audience ?? "Tüm arkadaşlar"}`}
          </small>
        </p>
        <button type="button" class="round" aria-label={mine ? "Paylaşımı yönet" : "Akıştan kaldır"} onClick={() => setAsk(true)}><Icon name="more" /></button>
      </header>
      <div class="frame">
        <Curtain post={post} />
        {post.img ? <Picture c={c} img={post.img} name={name} />
          : isShort(post.text) ? <div class={`stage ${sizeOf(post.text)}`} style={hue(post.from)}><p class="text">{post.text}</p></div>
          : <p class="text caption">{post.text}</p>}
      </div>
      <div class="post-body">
        <div class="actions">
          {canLike
            ? <button type="button" aria-pressed={liked} aria-label={liked ? "Beğenini geri al" : "Beğen"} onClick={() => void c.mutate((st, k) => S.toggleReact(st, k, id)).catch(() => {})}><Icon name="heart" />{likes > 0 && likes}</button>
            : likes > 0 && <span class="stat" title={likers.map((l) => nameOf(c, s, l)).join(", ")}><Icon name="heart" />{likers.map((l) => nameOf(c, s, l)).join(", ")}</span>}
          {(!mine || post.group || replies.length > 0) && <button type="button" aria-expanded={talk} aria-label="Yanıtlar" onClick={() => setTalk(!talk)}><Icon name="chat" />{replies.length > 0 && replies.length}</button>}
          <small class="push">{left(post.exp)}</small>
        </div>
        {post.img && post.text && <p class="text">{post.text}</p>}
        {talk && post.group && <GroupThread c={c} s={s} id={id} group={post.group} list={replies} />}
        {talk && [...threads].map(([peer, list]) => <Thread key={peer} c={c} s={s} id={id} peer={peer} list={list} mine={mine} />)}
      </div>
      {ask && mine && <ManagePost c={c} id={id} post={post} onClose={() => setAsk(false)} />}
      {ask && !mine && (
        <Confirm
          title="Paylaşım akışından kalksın mı?" action="Kaldır" onClose={() => setAsk(false)}
          body={`Yalnızca senden kalkar, ${name} bunu öğrenmez.`}
          onConfirm={() => c.mutate((st, k) => S.deletePost(st, k, id, false))}
        />
      )}
    </article>
  );
}

function GroupThread({ c, s, id, group, list }: { c: Client; s: S.State; id: string; group: string; list: [string, S.Reply][] }) {
  const [text, setText] = useState("");
  const t = useTask();
  return (
    <section class="thread" aria-label="Yanıtlar">
      {list.map(([rid, r]) => <p key={rid}><strong>{nameOf(c, s, r.peer, group)}</strong> <span class="text">{r.text}</span></p>)}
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
        <input aria-label="Yanıtın" placeholder="Tüm grup görür" maxLength={S.MAX_POST} value={text} onInput={(e) => setText(e.currentTarget.value)} />
        <button disabled={t.busy || !text.trim()}>Yanıtla</button>
      </form>
      <ErrorLine text={t.error} />
    </section>
  );
}

function ManagePost({ c, id, post, onClose }: { c: Client; id: string; post: S.Post; onClose: () => void }) {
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
      {list.map(([rid, r]) => <p key={rid}><strong>{r.mine ? "Sen" : name}</strong> <span class="text">{r.text}</span></p>)}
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

function Picture({ c, img, name }: { c: Client; img: S.ImageRef; name: string }) {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  const [whole, setWhole] = useState(false);
  useEffect(() => {
    let made = "";
    let gone = false;
    c.fetchImage(img).then(
      (b) => {
        if (!gone) setUrl((made = URL.createObjectURL(new Blob([b as BlobPart], { type: "image/jpeg" }))));
      },
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [img.id]);
  if (failed) return <p class="caption meta">Görsel açılamadı ya da artık yok.</p>;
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
