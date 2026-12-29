// Paylaşım kartı ve kendi sayfası: beğeni, yorum, yeniden paylaşım, yönetim.
import { useEffect, useRef, useState } from "preact/hooks";
import { ApiError, type Client } from "../client";
import { MAX_SAYS } from "../config";
import { pinPost, reportPost } from "../groups";
import type { Person } from "../page";
import * as P from "../posts";
import * as S from "../state";
import { MAX_SAY, type Say, newsOf } from "../talk";
import type { Props } from "./app";
import { Curtain, Frame, Quote } from "./frame";
import { useNear } from "./media";
import { Block, Name, joinNames, nameOf } from "./person";
import { Avatar, Confirm, Days, ErrorLine, Icon, Modal, Page, Rich, ago, left, useTask } from "./ui";

/** Kartın altında görünen son yorumlar ve paylaşımın sayfasında ilk inenler. */
const PEEK = 2;
export const FIRST = 50;
const REFRESH = 10_000;

/** Paylaşımın yorum kutusunu getirir. `every`: açık sayfada bu sıklıkla yenilenir. `stamp` değişince hemen bakılır. */
function useTalk(c: Client, id: string, p: P.Post, tail: number, on: boolean, every = 0, stamp = 0) {
  const ref = p.tk ? c.refOf(p.from) : undefined;
  useEffect(() => {
    if (!on || !ref) return;
    let timer: ReturnType<typeof setTimeout>;
    let stop = false;
    let tries = 0;
    const load = async () => {
      let again = every;
      if (!document.hidden)
        await c.talk(id, p, ref, tail).catch((e) => {
          // Az önce paylaşılanın kutusu birkaç saniye içinde açılır; anahtarı değişen sayfanınki yeniden istenir.
          if (++tries <= 3) again ||= 2000 * tries;
          if (e instanceof ApiError && e.status === 403) void c.page(p.from).catch(() => {});
        });
      if (!stop && again) timer = setTimeout(load, again);
    };
    void load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [id, ref?.key, tail, on, stamp]);
  return { ref, talk: ref && c.talks.get(id) };
}

interface CardProps extends Props {
  id: string;
  post: P.Post;
  /** Grubun kendi sayfasında grubun adı yeniden yazılmaz. */
  inGroup?: boolean;
  /** Bunu sözsüz yeniden paylaşan öbür kişiler. */
  by?: string[];
  /** Paylaşımın kendi sayfası: bütün yorumlar ve yorum kutusu açıktır. */
  whole?: boolean;
}

export function PostView(p: CardProps) {
  const { c, s, go, visit, back, id, post, inGroup = false, by = [], whole = false } = p;
  const mine = post.from === c.keys.id;
  /** Sözsüz yeniden paylaşım: asıl sahibinin kartı gibi görünür. */
  const bare = post.text ? undefined : post.of;
  const shown = bare ?? post;
  const who: Person = bare ? authorOf(c, s, bare) : { id: post.from, name: nameOf(c, s, post.from, post.group) };
  const [ask, setAsk] = useState<"menu" | "share" | "unshare" | "echo">();
  const [tail, setTail] = useState(whole ? FIRST : PEEK);
  const [card, near] = useNear<HTMLElement>(whole);
  const t = useTask();
  const echo = mine && !post.group ? { like: newsOf(s, id, "like"), share: newsOf(s, id, "share") } : undefined;
  // Bu paylaşımla ilgili haber gelince yorumlara hemen bakılır.
  const news = echo || whole ? S.live(s.news).reduce((u, [, n]) => (n.post === id ? Math.max(u, n.u) : u), 0) : 0;
  const { ref, talk } = useTalk(c, id, post, tail, near || whole, whole ? REFRESH : 0, news);
  const g = post.group ? S.get(s.groups, post.group) : undefined;
  const pinned = g?.pin === id;
  // Yalnızca sahibinin paylaştığı grupta üye başkalarını görmez; sayı da verilmez.
  const solo = g?.solo === true && g.status !== "owner";
  const says: Say[] = g
    ? S.live(s.replies).filter(([, r]) => r.post === id).sort((a, b) => a[1].ts - b[1].ts).map(([rid, r]) => ({ id: rid, from: r.peer, name: nameOf(c, s, r.peer, post.group), ts: r.ts, text: r.text }))
    : (talk?.says ?? []);
  const count = g ? says.length : (talk?.count ?? 0);
  const likes = g ? (solo ? 0 : P.likes(s, id).length) : (talk?.likes ?? 0);
  const liked = c.liked(id);
  const original = post.of?.id ?? id;
  const shared = S.live(s.posts).find(([, x]) => x.mine && !x.text && !x.group && x.of?.id === original)?.[0];
  const sharers = [...(bare && !mine ? [post.from] : []), ...by.filter((x) => x !== c.keys.id && x !== post.from)];
  const open = () => go("post", `${post.from}.${id}`);
  const openOriginal = (of: P.Original) => {
    const author = authorOf(c, s, of);
    c.meet(author);
    // Aslını görebiliyorsak kendisi, göremiyorsak sahibinin profili açılır.
    if (S.get(s.posts, of.id) || c.refOf(of.from)) go("post", `${of.from}.${of.id}`);
    else visit(author);
  };
  const others = Math.max(0, likes - (liked ? 1 : 0));
  return (
    <>
      <article class="card post" ref={card}>
        {(sharers.length > 0 || (bare && mine) || (shared && shared !== id && !post.group)) && (
          <p class="shared"><Icon name="repeat" />{sharers.length ? `${joinNames(sharers.map((x) => nameOf(c, s, x)))} yeniden paylaştı` : "Yeniden paylaştın"}</p>
        )}
        <header>
          <button type="button" class="face" tabIndex={-1} aria-hidden="true" onClick={() => visit(who)}><Avatar id={who.id} name={who.name} /></button>
          <div class="grow">
            <Name s={s} visit={visit} who={who} />
            <small>
              {post.group && !inGroup && <><button type="button" class="link" onClick={() => go("groups", post.group)}>{g?.name}</button> · </>}
              {inGroup && pinned && <><span class="pinned"><Icon name="pin" />Sabit</span> · </>}
              {ago(shown.ts)}{mine && !post.group && !bare && ` · ${audienceText(s, post)}`}
            </small>
          </div>
          <button type="button" class="round" aria-label={mine ? "Paylaşımı yönet" : "Paylaşım seçenekleri"} onClick={() => setAsk("menu")}><Icon name="more" /></button>
        </header>
        <div class="frame">
          <Curtain ts={post.ts} exp={post.exp} />
          {post.of && !bare ? (
            <>
              <p class="caption"><Rich text={post.text} /></p>
              <Quote of={post.of} name={authorOf(c, s, post.of).name} onOpen={() => openOriginal(post.of!)} />
            </>
          ) : <Frame p={shown} name={who.name} />}
        </div>
        <div class="post-body">
          <div class="actions">
            {(g || ref) && <button type="button" aria-pressed={liked} aria-label={liked ? "Beğenini geri al" : "Beğen"} disabled={t.busy} onClick={() => t.run(() => (g ? c.mutate((st, k) => P.toggleReact(st, k, id)) : c.like(id, post, ref!, c.pages.get(post.from)?.card)))}><Icon name="heart" />{likes > 0 && likes}</button>}
            {(g || ref) && <button type="button" aria-label={count ? `${count} yorum` : "Yorum yaz"} onClick={whole ? () => document.getElementById("yorum")?.focus() : open}><Icon name="chat" />{count > 0 && count}</button>}
            {!mine && P.canShare(s, post) && <button type="button" aria-pressed={!!shared} aria-label={shared ? "Yeniden paylaştın" : "Yeniden paylaş"} onClick={() => setAsk(shared ? "unshare" : "share")}><Icon name="repeat" /></button>}
            <small class="push">{left(post.exp)}</small>
          </div>
          <ErrorLine text={t.error} />
          {echo && (echo.like.length > 0 || echo.share.length > 0) && (
            <button type="button" class="echo" onClick={() => setAsk("echo")}>
              {[echo.like.length && `${joinNames(echo.like.map(([, n]) => n.name), Math.max(others, echo.like.length))} beğendi`, echo.share.length && `${joinNames(echo.share.map(([, n]) => n.name))} yeniden paylaştı`].filter(Boolean).join(" · ")}
            </button>
          )}
          {shown.img && shown.text && <p><strong>{who.name}</strong> <Rich text={shown.text} /></p>}
          {!whole && count > 0 && says.length > 0 && (
            <button type="button" class="peek" onClick={open}>
              {says.slice(-PEEK).map((x) => <span class="clip" key={x.id}><strong>{nameOf(c, s, x.from, undefined, x.name)}</strong> {x.text}</span>)}
              {count > PEEK && <small>{count} yorumun tümünü gör</small>}
            </button>
          )}
        </div>
      </article>
      {whole && (g || ref) && (
        <Comments
          c={c} s={s} visit={visit} post={post} says={says} count={count} closed={mine && !g ? post.mute === true || !s.privacy.comments : talk?.closed === true} loading={!g && !talk}
          onMore={tail < MAX_SAYS ? () => setTail(MAX_SAYS) : undefined}
          note={g ? (solo ? `Yanıtını yalnızca ${nameOf(c, s, g.owner, post.group)} görür.` : "Yanıtını bütün grup görür.") : readersOf(c, s, post)}
          onSend={(text, re) => (g ? c.mutate((st, k) => P.addReply(st, k, id, text)) : c.say(id, post, ref!, text, re, c.pages.get(post.from)?.card))}
          onRemove={g ? undefined : (x) => c.unsay(id, post, x)}
        />
      )}
      {ask === "menu" && mine && <ManagePost c={c} s={s} id={id} post={post} pin={g?.status === "owner" ? !pinned : undefined} onClose={() => setAsk(undefined)} onGone={() => whole && back("profile")} />}
      {ask === "menu" && !mine && <OthersPost c={c} s={s} id={id} post={post} name={nameOf(c, s, post.from, post.group)} onClose={() => setAsk(undefined)} />}
      {ask === "share" && <Share c={c} s={s} id={id} post={post} onClose={() => setAsk(undefined)} />}
      {ask === "unshare" && shared && (
        <Confirm title="Yeniden paylaşımı kaldır?" action="Kaldır" onClose={() => setAsk(undefined)} body="Takipçilerinin akışından ve profilinden kalkar. Altına yazılan yorumlar da silinir."
          onConfirm={() => c.mutate((st, k) => P.deletePost(st, k, shared))} />
      )}
      {ask === "echo" && echo && <Echo {...p} {...echo} likes={others} onClose={() => setAsk(undefined)} />}
    </>
  );
}

const authorOf = (c: Client, s: S.State, of: P.Original): Person => ({ id: of.from, name: nameOf(c, s, of.from, undefined, of.name), page: of.page });
const audienceText = (s: S.State, p: P.Post) => (p.to ? (p.audience ?? "Seçtiklerin") : s.privacy.open ? "Herkese açık" : "Takipçilerin");

/** Yorumu kimlerin okuyacağı yazmadan önce söylenir. */
function readersOf(c: Client, s: S.State, p: P.Post) {
  if (p.mine) return p.to ? `Yorumunu ${p.audience ?? "seçtiğin kişiler"} görür.` : s.privacy.open ? "Profilin herkese açık: yorumunu herkes okuyabilir." : "Yorumunu takipçilerin görür.";
  const name = nameOf(c, s, p.from);
  return S.get(s.contacts, p.from)?.open || c.pages.get(p.from)?.open
    ? `${name} herkese açık bir profil: yorumunu ve adını herkes okuyabilir.`
    : `Yorumunu ve adını ${name} kişisinin takipçileri görür.`;
}

/* ---------- Paylaşımın sayfası ---------- */

/** `id`: `paylaşan.paylaşım`. Akışımızda yoksa sahibinin profil sayfasından bulunur. */
export function PostPage(p: Props & { id: string }) {
  const { c, s, back } = p;
  const [author, id] = p.id.split(".") as [string, string];
  const find = () => S.get(s.posts, id) ?? c.pages.get(author)?.posts.find(([x]) => x === id)?.[1];
  const post = S.get(s.blocked, author) ? undefined : find();
  const [looked, setLooked] = useState(!!post);
  useEffect(() => {
    if (!looked) void c.page(author).catch(() => {}).then(() => setLooked(true));
  }, []);
  return (
    <>
      <Page title="Paylaşım" onBack={() => (post?.group ? back("groups", post.group) : back("profile", author === c.keys.id ? undefined : author))} />
      {post ? <PostView key={id} {...p} id={id} post={post} whole />
        : looked ? <div class="empty"><h2>Bu paylaşım artık yok</h2><p>Silinmiş, süresi dolmuş ya da sana kapatılmış olabilir.</p></div>
        : <p class="note" role="status">Paylaşım açılıyor…</p>}
    </>
  );
}

/** Yorumlar tek düzeyli dizilir: her yanıt, yanıtladığı yorumun altında durur. */
export function threads(says: Say[]): [Say, nested: boolean][] {
  const ids = new Set(says.map((x) => x.id));
  const under = new Map(says.filter((x) => !x.re || !ids.has(x.re)).map((x) => [x.id, [] as Say[]]));
  // Bir yanıta yanıt gibi beklenmedik olanlar da kaybolmaz, kendi başına durur.
  const tops = says.filter((x) => !(x.re && under.get(x.re)?.push(x)));
  return tops.flatMap((x) => [[x, false], ...(under.get(x.id) ?? []).map((y): [Say, boolean] => [y, true])] as [Say, boolean][]);
}

function Comments({ c, s, visit, post, says, count, closed, loading, note, onMore, onSend, onRemove }: Pick<Props, "c" | "s" | "visit"> & {
  post: P.Post; says: Say[]; count: number; closed: boolean; loading: boolean; note: string;
  onMore?: () => void; onSend: (text: string, re?: Say) => Promise<unknown>; onRemove?: (x: Say) => Promise<unknown>;
}) {
  const [text, setText] = useState("");
  const [re, setRe] = useState<Say>();
  const [drop, setDrop] = useState<Say>();
  const field = useRef<HTMLTextAreaElement>(null);
  const t = useTask();
  const row = ([x, nested]: [Say, boolean]) => {
    const who: Person = { id: x.from, name: nameOf(c, s, x.from, undefined, x.name), page: x.page };
    return (
      <div class={`comment ${nested ? "nested" : ""}`} key={x.id}>
        <button type="button" class="face" tabIndex={-1} aria-hidden="true" onClick={() => visit(who)}><Avatar id={x.from} name={who.name} size={nested ? 26 : 34} /></button>
        <div class="grow">
          <p><Name s={s} visit={visit} who={who} />{x.from === post.from && <span class="tag">Paylaşan</span>} <Rich text={x.text} /></p>
          <p class="comment-foot">
            <span>{ago(x.ts)}</span>
            {onRemove && !closed && <button type="button" onClick={() => (setRe(x), field.current?.focus())}>Yanıtla</button>}
            {onRemove && (x.from === c.keys.id || post.mine) && <button type="button" onClick={() => setDrop(x)}>Sil</button>}
          </p>
        </div>
      </div>
    );
  };
  return (
    <section class="panel comments" aria-label="Yorumlar">
      {count > says.length && says.length > 0 && onMore && <button type="button" class="quiet" onClick={onMore}>Daha eski yorumları göster</button>}
      {threads(says).map(row)}
      {!count && !closed && <p class="meta">{loading ? "Yorumlar açılıyor…" : "Henüz yorum yok. İlk yazan sen ol."}</p>}
      {closed ? <p class="meta">Bu paylaşım yoruma kapalı.</p> : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void t.run(async () => {
              await onSend(text, re);
              setText("");
              setRe(undefined);
            });
          }}
        >
          {re && <p class="replying"><span class="clip">{re.from === c.keys.id ? "Kendi yorumuna" : `${nameOf(c, s, re.from, undefined, re.name)} kişisine`} yanıt</span><button type="button" class="round" aria-label="Yanıtlamaktan vazgeç" onClick={() => setRe(undefined)}><Icon name="close" /></button></p>}
          <div class="inline">
            <textarea
              ref={field} id="yorum" rows={1} aria-label="Yorumun" placeholder={re ? "Yanıtını yaz" : "Yorum yaz"} maxLength={MAX_SAY} value={text} onInput={(e) => setText(e.currentTarget.value)}
              onKeyDown={(e) => {
                // Bilgisayarda Enter gönderir, Shift+Enter satır açar; telefonda Enter satır açar.
                if (e.key === "Enter" && !e.shiftKey && !e.isComposing && matchMedia("(hover: hover)").matches && text.trim()) (e.preventDefault(), e.currentTarget.form?.requestSubmit());
              }}
            />
            <button class="primary" disabled={t.busy || !text.trim()}>Gönder</button>
          </div>
          <small>{note}</small>
          <ErrorLine text={t.error} />
        </form>
      )}
      {drop && <Confirm title="Yorum silinsin mi?" action="Sil" onClose={() => setDrop(undefined)} body="Herkesten kalkar. Daha önce okuyan olduysa onu geri alamayız." onConfirm={() => onRemove!(drop)} />}
    </section>
  );
}

/** Kendi paylaşımımızı beğenen ve yeniden paylaşanlar. Adları yalnızca paylaşan görür. */
function Echo({ visit, like, share, likes, onClose }: Pick<Props, "visit"> & Record<"like" | "share", ReturnType<typeof newsOf>> & { likes: number; onClose: () => void }) {
  const list = (title: string, news: typeof like, rest = 0) => news.length > 0 && (
    <section>
      <h2>{title}</h2>
      {news.map(([key, n]) => (
        <button type="button" class="person" key={key} onClick={() => (onClose(), visit({ id: n.from, name: n.name }))}><Avatar id={n.from} name={n.name} size={32} /><span class="grow">{n.name}</span></button>
      ))}
      {rest > 0 && <p class="meta">{rest} kişinin adı artık bilinmiyor.</p>}
    </section>
  );
  return (
    <Modal title="Kimlerden ses geldi" onClose={onClose}>
      {list("Beğenenler", like, likes - like.length)}
      {list("Yeniden paylaşanlar", share)}
      <p class="meta">Adları yalnızca sen görürsün. Başkaları beğeni sayısını görür.</p>
      <button type="button" onClick={onClose}>Kapat</button>
    </Modal>
  );
}

/* ---------- Kimler görsün ---------- */

/** `c.<çember>`, `g.<grup>` ya da boş: bütün takipçiler. */
export const audienceOf = (to: string) => ({ circle: to.startsWith("c.") ? to.slice(2) : undefined, group: to.startsWith("g.") ? to.slice(2) : undefined });
export function AudienceSelect({ s, value, onChange }: { s: S.State; value: string; onChange: (to: string) => void }) {
  const groups = S.live(s.groups).filter(([, g]) => g.status === "owner" || (g.status === "member" && !g.solo));
  return (
    <select aria-label="Kimler görsün" value={value} onChange={(e) => onChange(e.currentTarget.value)}>
      <option value="">{s.privacy.open ? "Herkes" : "Takipçilerim"}</option>
      {S.live(s.circles).map(([id, x]) => <option key={id} value={`c.${id}`}>{x.name}</option>)}
      {groups.map(([id, g]) => <option key={id} value={`g.${id}`}>{g.name} grubu</option>)}
    </select>
  );
}

/* ---------- Yeniden paylaşma ---------- */

function Share({ c, s, id, post, onClose }: Pick<Props, "c" | "s"> & { id: string; post: P.Post; onClose: () => void }) {
  const [text, setText] = useState("");
  const [to, setTo] = useState("");
  const [days, setDays] = useState(s.privacy.postDays);
  const t = useTask();
  const x = S.get(s.contacts, post.from);
  const seen = c.pages.get(post.from);
  const name = post.of ? authorOf(c, s, post.of).name : nameOf(c, s, post.from);
  return (
    <Modal title="Yeniden paylaş" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        const ok = await t.run(async () => {
          // Sahibinin profili açıksa görenler ona da ulaşabilsin.
          const of = P.originalOf(id, post, x ? (x.open ? x.page : undefined) : seen?.open ? seen.ref : undefined);
          await c.share({ text, days, of, ...audienceOf(to) });
        });
        if (ok) onClose();
      }}>
        <textarea aria-label="Eklemek istediğin" rows={2} maxLength={S.MAX_POST} placeholder="İstersen bir şey ekle" value={text} onInput={(e) => setText(e.currentTarget.value)} />
        <Quote of={post.of ?? post} name={name} />
        <div class="picks">
          <AudienceSelect s={s} value={to} onChange={setTo} />
          <Days label="Ne kadar kalsın" value={days} onChange={setDays} />
        </div>
        <p class="meta">{name} bunu paylaştığını görür. Kendi paylaşımını silerse seninki de kalkar.</p>
        <ErrorLine text={t.error} />
        <div class="stack">
          <button class="primary" disabled={t.busy}>{t.busy ? "Paylaşılıyor…" : "Yeniden paylaş"}</button>
          <button type="button" class="quiet" onClick={onClose}>Vazgeç</button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- Seçenekler ---------- */

/** Başkasının paylaşımı: kaldırma, sessize alma, gruptaysa bildirme, engelleme. */
function OthersPost({ c, s, id, post, name, onClose }: Pick<Props, "c" | "s"> & { id: string; post: P.Post; name: string; onClose: () => void }) {
  const [step, setStep] = useState<"menu" | "report" | "block">("menu");
  const [why, setWhy] = useState("");
  const t = useTask();
  const run = async (fn: Parameters<Client["mutate"]>[0]) => (await t.run(() => c.mutate(fn))) && onClose();
  const role = post.group && S.get(s.groups, post.group)?.status;
  const follows = !post.group && S.get(s.contacts, post.from)?.follow === "on";
  if (step === "block") return <Block c={c} s={s} id={post.from} name={name} onClose={onClose} />;
  if (step === "report")
    return (
      <Modal title="Paylaşımı bildir" onClose={onClose}>
        <form onSubmit={(e) => {
          e.preventDefault();
          void run((st, k) => (reportPost(st, id, why), P.deletePost(st, k, id)));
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
        {S.get(s.posts, id) && <button type="button" disabled={t.busy} onClick={() => run((st, k) => P.deletePost(st, k, id))}>Akışımdan kaldır</button>}
        {follows && <button type="button" disabled={t.busy} onClick={() => run((st) => S.setPref(st, post.from, { quiet: !S.get(st.prefs, post.from)?.quiet }))}>{S.get(s.prefs, post.from)?.quiet ? `${name} akışımda görünsün` : `${name} kişisini sessize al`}</button>}
        {role === "owner" && <button type="button" disabled={t.busy} onClick={() => run((st, k) => P.deletePost(st, k, id, true))}>Gruptan kaldır</button>}
        {role === "member" && <button type="button" onClick={() => setStep("report")}>Grubun sahibine bildir</button>}
        <button type="button" class="danger" onClick={() => setStep("block")}>{name} kişisini engelle</button>
        <button type="button" class="quiet" onClick={onClose}>Vazgeç</button>
      </div>
    </Modal>
  );
}

/** `pin`: grubun sahibi için, basınca sabitlensin mi kalksın mı. */
function ManagePost({ c, s, id, post, pin, onClose, onGone }: Pick<Props, "c" | "s"> & { id: string; post: P.Post; pin?: boolean; onClose: () => void; onGone: () => void }) {
  const t = useTask();
  const run = async (fn: () => unknown) => (await t.run(fn)) && onClose();
  const muted = post.mute === true;
  return (
    <Modal title="Paylaşımı yönet" onClose={onClose}>
      <label>
        Ne kadar kalsın
        <Days label="Ne kadar kalsın" placeholder={`Şu an: ${left(post.exp)}`} onChange={(d) => void run(async () => {
          if (post.img) await c.setImageDays(post.img, d);
          await c.mutate((st, k) => P.setPostDays(st, k, id, d));
        })} />
        <small>Yeni süre şimdi başlar ve gören herkes için geçerli olur.{post.of ? " Yeniden paylaşım, aslından uzun kalamaz." : ""}</small>
      </label>
      {post.tk && s.privacy.comments && <button type="button" disabled={t.busy} onClick={() => run(() => c.mutate((st) => P.setMute(st, id, !muted)))}><Icon name="chat" />{muted ? "Yorumlara aç" : "Yorumlara kapat"}</button>}
      {pin !== undefined && <button type="button" disabled={t.busy} onClick={() => run(() => c.mutate((st, k) => pinPost(st, k, id, pin)))}><Icon name="pin" />{pin ? "Grubun başına sabitle" : "Sabitlemeyi kaldır"}</button>}
      <p class="meta">Silersen herkesten, yorumlarıyla birlikte kalkar{post.sig ? "; yeniden paylaşanlarınki de" : ""}. Ekran görüntüsü alan olduysa onu geri alamayız.</p>
      <ErrorLine text={t.error} />
      <div class="stack">
        <button type="button" class="danger" disabled={t.busy} onClick={async () => {
          const ok = await t.run(async () => {
            await c.mutate((st, k) => P.deletePost(st, k, id));
            await c.deleteImage(post.img);
          });
          if (ok) (onClose(), onGone());
        }}>Paylaşımı sil</button>
        <button type="button" class="quiet" onClick={onClose}>Vazgeç</button>
      </div>
    </Modal>
  );
}
