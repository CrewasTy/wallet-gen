// Herkese açık profilin, hesabı olmayana görünen hâli. Yalnızca okunur: takip, beğeni ve yorum için hesap gerekir.
import { useEffect, useMemo, useState } from "preact/hooks";
import { ApiError, type Talk, fetchImage, fetchPage, fetchTalk } from "../client";
import { MAX_SAYS } from "../config";
import type { PageRef } from "../crypto";
import type { PageData, Person } from "../page";
import type { Post } from "../posts";
import { Curtain, Frame, Grid, Quote } from "./frame";
import { Album, Media } from "./media";
import { usePlaces } from "./places";
import { FIRST, threads } from "./post";
import { Closed, ProfileHead, ReportPerson } from "./profile";
import { Avatar, ErrorLine, Icon, Modal, Page, Rich, ago, errorText, left } from "./ui";

interface Place {
  who: string;
  ref: PageRef;
  post?: string;
}
type Visit = (who: Person) => void;

export function Visitor({ target, onEnter }: { target: { sign: string; page: PageRef }; onEnter: (who: string, ref: PageRef) => void }) {
  const start: Place = { who: target.sign, ref: target.page };
  const { place, go, back } = usePlaces<Place>(() => start, start);
  const pages = useMemo(() => new Map<string, PageData>(), []);
  const media = useMemo<Media>(() => ({ album: new Album((img) => fetchImage(img)), face: (id) => pages.get(id)?.photo }), []);
  useEffect(() => () => media.album.close(), []);
  const enter = () => onEnter(place.who, place.ref);
  return (
    <Media.Provider value={media}>
      <main class="reading">
        <header class="page">
          <p class="wordmark">Perde</p>
          <button type="button" class="primary push" onClick={enter}>Kayıt ol / Giriş yap</button>
        </header>
        <Open
          key={place.who} place={place} pages={pages} enter={enter}
          visit={(x) => x.page && go({ who: x.id, ref: x.page })} show={(post) => go({ ...place, post })} back={() => back({ who: place.who, ref: place.ref })}
        />
      </main>
    </Media.Provider>
  );
}

function Open({ place, pages, enter, visit, show, back }: { place: Place; pages: Map<string, PageData>; enter: () => void; visit: Visit; show: (post: string) => void; back: () => void }) {
  const [page, setPage] = useState(pages.get(place.who));
  const [error, setError] = useState<{ text: string; gone: boolean }>();
  const [list, setList] = useState<"fans" | "follows">();
  const [report, setReport] = useState(false);
  const load = async () => {
    setError(undefined);
    try {
      const got = await fetchPage(place.who, place.ref);
      pages.set(place.who, got);
      setPage(got);
    } catch (e) {
      setError({ text: errorText(e), gone: e instanceof ApiError && (e.status === 403 || e.status === 404) });
    }
  };
  useEffect(() => void (page || load()), []);
  if (!page)
    return error?.gone ? (
      <Closed title="Bu profil açılmıyor">
        <p>Bağlantısı yenilenmiş ya da profil gizlenmiş olabilir. Kişinin kendisinden yeni bağlantı iste.</p>
      </Closed>
    ) : error ? (
      <div class="empty"><h2>Profil açılamadı</h2><ErrorLine text={error.text} /><button type="button" onClick={load}>Yeniden dene</button></div>
    ) : <p class="note" role="status">Profil açılıyor…</p>;
  const post = place.post && page.posts.find(([id]) => id === place.post);
  if (post) return <Shown key={post[0]} page={page} id={post[0]} post={post[1]} enter={enter} visit={visit} back={back} />;
  const open = (what: "fans" | "follows") => page[what]?.list?.length ? () => setList(what) : undefined;
  const crowd = list && page[list];
  return (
    <>
      <ProfileHead
        who={{ id: page.from, name: page.name, photo: page.photo }} page={page} open={page.open}
        stats={[["paylaşım", page.posts.length], ["takipçi", page.fans?.n, open("fans")], ["takip", page.follows?.n, open("follows")]]}
      >
        <button type="button" class="primary" onClick={enter}>Takip et</button>
      </ProfileHead>
      {page.posts.length ? <Grid list={page.posts} onOpen={show} /> : <div class="empty"><h2>Henüz paylaşım yok</h2></div>}
      <p class="end">Bakmak için hesap gerekmez ve baktığını sahibine söylemeyiz. <button type="button" class="link" onClick={() => setReport(true)}>Kurallara aykırıysa bildir</button></p>
      {report && <ReportPerson name={page.name} page={page} onClose={() => setReport(false)} />}
      {crowd?.list && (
        <Modal title={list === "fans" ? "Takipçileri" : "Takip ettikleri"} onClose={() => setList(undefined)}>
          <section>
            {crowd.list.map((x) => {
              const line = <><Avatar id={x.id} name={x.name} img={x.photo} size={32} /><span class="grow">{x.name}</span></>;
              return x.page ? <button type="button" class="person" key={x.id} onClick={() => visit(x)}>{line}<Icon name="next" /></button> : <p class="person" key={x.id}>{line}</p>;
            })}
          </section>
          {crowd.n > crowd.list.length && <p class="meta">{crowd.n - crowd.list.length} kişi daha var; adlarının görünmesini istemiyorlar.</p>}
          <button type="button" class="quiet" onClick={() => setList(undefined)}>Kapat</button>
        </Modal>
      )}
    </>
  );
}

function Shown({ page, id, post, enter, visit, back }: { page: PageData; id: string; post: Post; enter: () => void; visit: Visit; back: () => void }) {
  const [talk, setTalk] = useState<Talk>();
  const [tail, setTail] = useState(FIRST);
  useEffect(() => {
    if (post.tk) void fetchTalk(id, post, page.ref, tail, { old: talk }).then(setTalk, () => {});
  }, [tail]);
  const bare = post.text ? undefined : post.of;
  const shown = bare ?? post;
  const who: Person = bare ? { id: bare.from, name: bare.name, page: bare.page } : { id: page.from, name: page.name };
  const head = <><Avatar id={who.id} name={who.name} /><span class="grow"><strong>{who.name}</strong><small>{ago(shown.ts)}</small></span></>;
  const says = talk?.says ?? [];
  return (
    <>
      <Page title="Paylaşım" onBack={back} />
      <article class="card post">
        {bare && <p class="shared"><Icon name="repeat" />{page.name} yeniden paylaştı</p>}
        <header>{bare?.page ? <button type="button" class="person plain" onClick={() => visit(who)}>{head}</button> : head}</header>
        <div class="frame">
          <Curtain ts={post.ts} exp={post.exp} />
          {post.of && !bare ? (
            <>
              <p class="caption"><Rich text={post.text} /></p>
              <Quote of={post.of} name={post.of.name} onOpen={post.of.page && (() => visit({ id: post.of!.from, name: post.of!.name, page: post.of!.page }))} />
            </>
          ) : <Frame p={shown} name={who.name} />}
        </div>
        <div class="post-body">
          <div class="actions">
            <button type="button" aria-label="Beğenmek için giriş yap" onClick={enter}><Icon name="heart" />{!!talk?.likes && talk.likes}</button>
            <button type="button" aria-label="Yorum yazmak için giriş yap" onClick={enter}><Icon name="chat" />{!!talk?.count && talk.count}</button>
            <small class="push">{left(post.exp)}</small>
          </div>
          {shown.img && shown.text && <p><strong>{who.name}</strong> <Rich text={shown.text} /></p>}
        </div>
      </article>
      {talk && (
        <section class="panel comments" aria-label="Yorumlar">
          {talk.count > says.length && tail < MAX_SAYS && <button type="button" class="quiet" onClick={() => setTail(MAX_SAYS)}>Daha eski yorumları göster</button>}
          {threads(says).map(([x, nested]) => (
            <div class={`comment ${nested ? "nested" : ""}`} key={x.id}>
              <Avatar id={x.from} name={x.name} size={nested ? 26 : 34} />
              <div class="grow">
                <p>
                  {x.page ? <button type="button" class="name" onClick={() => visit({ id: x.from, name: x.name, page: x.page })}>{x.name}</button> : <strong>{x.name}</strong>}
                  {x.from === post.from && <span class="tag">Paylaşan</span>} <Rich text={x.text} />
                </p>
                <p class="comment-foot"><span>{ago(x.ts)}</span></p>
              </div>
            </div>
          ))}
          {!talk.count && <p class="meta">Henüz yorum yok.</p>}
          {talk.closed ? <p class="meta">Bu paylaşım yoruma kapalı.</p> : <button type="button" onClick={enter}>Yorum yazmak için giriş yap</button>}
        </section>
      )}
    </>
  );
}
