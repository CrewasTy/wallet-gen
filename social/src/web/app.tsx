import { render } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Client } from "../client";
import { type Card, decodeInvite, encodeInvite, newId, safetyNumber } from "../crypto";
import * as S from "../state";
import { Gate, wipeDevice } from "./gate";
import { prepareImage } from "./image";
import { Avatar, Confirm, CopyButton, Days, ErrorLine, Modal, ago, left, useTask } from "./ui";

const POLL = 4000;
const IDLE_LOCK = 10 * 60_000;

// Davet bağlantısını adres çubuğundan ve geçmişten hemen kaldır.
let invite = "";
const takeInvite = () => {
  if (!location.hash.startsWith("#ekle=")) return false;
  invite = location.hash;
  history.replaceState(null, "", location.pathname);
  return true;
};
takeInvite();

type Tab = "feed" | "chats" | "people" | "settings";
type Go = (tab: Tab, peer?: string) => void;
interface Props {
  c: Client;
  s: S.State;
  go: Go;
}

function App() {
  const [client, setClient] = useState<Client | null>(null);
  const [covered, setCovered] = useState(false);

  // Pencere odağı kaybedince ya da uygulama arka plana geçince perde iner.
  useEffect(() => {
    const update = () => setCovered(document.hidden || !document.hasFocus());
    const events = ["blur", "focus"] as const;
    events.forEach((e) => addEventListener(e, update));
    document.addEventListener("visibilitychange", update);
    return () => {
      events.forEach((e) => removeEventListener(e, update));
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  const lock = () => {
    client?.close();
    setClient(null);
  };
  return (
    <>
      {client ? <Home key={client.keys.id} c={client} lock={lock} /> : <Gate onOpen={setClient} invited={invite !== ""} />}
      {client && <div class={`drape cover ${covered ? "down" : ""}`} aria-hidden="true" />}
    </>
  );
}

function Home({ c, lock }: { c: Client; lock: () => void }) {
  const [, redraw] = useState(0);
  const [online, setOnline] = useState(true);
  const [tab, setTab] = useState<Tab>(invite ? "people" : "feed");
  const [peer, setPeer] = useState<string>();
  const go: Go = (t, p) => {
    setTab(t);
    setPeer(p);
    scrollTo(0, 0);
  };

  useEffect(() => {
    c.onChange = () => redraw((n) => n + 1);
    c.onStatus = setOnline;
    let last = Date.now();
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      if (Date.now() - last > IDLE_LOCK) return lock();
      if (!document.hidden) await c.sync().catch(() => {});
      redraw((n) => n + 1); // göreli zamanlar
      if (!stop) timer = setTimeout(loop, POLL);
    };
    void loop();
    const touch = () => (last = Date.now());
    const hash = () => takeInvite() && go("people");
    const events = ["pointerdown", "keydown", "scroll"] as const;
    events.forEach((e) => addEventListener(e, touch, { passive: true }));
    addEventListener("hashchange", hash);
    return () => {
      stop = true;
      clearTimeout(timer);
      events.forEach((e) => removeEventListener(e, touch));
      removeEventListener("hashchange", hash);
    };
  }, [c]);

  const s = c.state;
  const p: Props = { c, s, go };
  const waiting = S.live(s.contacts).filter(([, x]) => x.status === "incoming").length;
  const mail = S.friends(s).reduce((n, [id]) => n + S.unread(s, id), 0);
  const item = (t: Tab, label: string, n = 0) => (
    <button type="button" aria-current={tab === t ? "page" : undefined} onClick={() => go(t)}>
      {label}
      {n > 0 && <span class="badge" aria-label={`${n} yeni`}>{n}</span>}
    </button>
  );
  return (
    <div class="shell">
      <nav aria-label="Bölümler">
        <p class="wordmark">Perde</p>
        {item("feed", "Akış")}
        {item("chats", "Mesajlar", mail)}
        {item("people", "Kişiler", waiting)}
        {item("settings", "Ayarlar")}
      </nav>
      <main>
        {!online && <p class="note" role="status">Sunucuya ulaşılamıyor. Bağlantı gelince kaldığı yerden devam eder.</p>}
        {tab === "feed" && <Feed {...p} />}
        {tab === "chats" && (peer ? <Chat key={peer} {...p} peer={peer} /> : <Chats {...p} />)}
        {tab === "people" && <People {...p} />}
        {tab === "settings" && <Settings {...p} lock={lock} />}
      </main>
    </div>
  );
}

/* ---------- Akış ---------- */

function Feed(p: Props) {
  const posts = S.live(p.s.posts).sort((a, b) => b[1].ts - a[1].ts);
  const alone = S.friends(p.s).length === 0;
  return (
    <>
      <h1 class="sr">Akış</h1>
      <Composer {...p} />
      {posts.map(([id, post]) => <PostView key={id} {...p} id={id} post={post} />)}
      {!posts.length && (
        <div class="empty">
          <h2>{alone ? "Henüz kimse yok" : "Akış boş"}</h2>
          <p>{alone ? "Perde'de arama ya da öneri yoktur. İnsanlar yalnızca senin gönderdiğin davetle gelir." : "Arkadaşların bir şey paylaşınca burada görünür."}</p>
          {alone && <button type="button" class="primary" onClick={() => p.go("people")}>Birini davet et</button>}
        </div>
      )}
    </>
  );
}

function Composer({ c, s }: Props) {
  const [text, setText] = useState("");
  const [days, setDays] = useState(7);
  const [circle, setCircle] = useState("");
  const [img, setImg] = useState<Awaited<ReturnType<typeof prepareImage>>>();
  const file = useRef<HTMLInputElement>(null);
  const t = useTask();
  const circles = S.live(s.circles);
  const count = circle ? (S.get(s.circles, circle)?.members.length ?? 0) : S.friends(s).length;
  const dropImg = () => {
    if (img) URL.revokeObjectURL(img.url);
    setImg(undefined);
  };
  return (
    <form
      class="composer"
      onSubmit={(e) => {
        e.preventDefault();
        void t.run(async () => {
          const ref = img && (await c.uploadImage(img.bytes, img.w, img.h, days));
          await c.mutate((st, k) => S.addPost(st, k, { text, circle: circle || undefined, days, img: ref }));
          setText("");
          dropImg();
        });
      }}
    >
      <textarea aria-label="Paylaşımın" placeholder="Ne anlatmak istersin?" rows={3} maxLength={S.MAX_POST} value={text} onInput={(e) => setText(e.currentTarget.value)} />
      {img && (
        <figure class="preview">
          <img src={img.url} alt="Eklenecek görsel" />
          <figcaption>Konum ve cihaz bilgisi silindi. <button type="button" class="link" onClick={dropImg}>Görseli kaldır</button></figcaption>
        </figure>
      )}
      <ErrorLine text={t.error} />
      <div class="row">
        <select aria-label="Kimler görsün" value={circle} onChange={(e) => setCircle(e.currentTarget.value)}>
          <option value="">Tüm arkadaşlar</option>
          {circles.map(([id, x]) => <option key={id} value={id}>{x.name}</option>)}
        </select>
        <Days label="Ne kadar kalsın" value={days} onChange={setDays} />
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
        <button type="button" onClick={() => file.current?.click()}>Görsel ekle</button>
        <button class="primary push" disabled={t.busy || (!text.trim() && !img)}>{count ? `${count} kişiyle paylaş` : "Kendine kaydet"}</button>
      </div>
    </form>
  );
}

function PostView({ c, s, id, post }: Props & { id: string; post: S.Post }) {
  const mine = post.from === c.keys.id;
  const name = mine ? s.me.name : (S.get(s.contacts, post.from)?.name ?? "Bilinmeyen");
  const [ask, setAsk] = useState(false);
  const liked = S.get(s.reacts, `${id}.${c.keys.id}`)?.on === true;
  const likers = S.live(s.reacts).filter(([, r]) => r.post === id && r.on && r.from !== c.keys.id).map(([, r]) => S.get(s.contacts, r.from)?.name ?? "?");
  const threads = new Map<string, [string, S.Reply][]>();
  if (!mine) threads.set(post.from, []);
  for (const r of S.live(s.replies).filter(([, r]) => r.post === id).sort((a, b) => a[1].ts - b[1].ts))
    threads.set(r[1].peer, [...(threads.get(r[1].peer) ?? []), r]);
  return (
    <article class="post">
      <header>
        <Avatar id={post.from} name={name} />
        <div>
          <strong>{name}</strong>
          <small>{ago(post.ts)} · {left(post.exp)}{mine && ` · ${post.audience ?? "Tüm arkadaşlar"} (${post.to?.length ?? 0})`}</small>
        </div>
        {mine && <button type="button" class="quiet" onClick={() => setAsk(true)}>Sil</button>}
      </header>
      {post.text && <p class="text">{post.text}</p>}
      {post.img && <Picture c={c} img={post.img} name={name} />}
      {mine && likers.length > 0 && <p class="meta">Beğenenler: {likers.join(", ")}</p>}
      {!mine && (
        <button type="button" class="like" aria-pressed={liked} onClick={() => void c.mutate((st, k) => S.toggleReact(st, k, id)).catch(() => {})}>
          {liked ? "Beğendin" : "Beğen"}
        </button>
      )}
      {[...threads].map(([peer, list]) => <Thread key={peer} c={c} s={s} id={id} peer={peer} list={list} mine={mine} />)}
      {ask && (
        <Confirm
          title="Paylaşım silinsin mi?" action="Sil" onClose={() => setAsk(false)}
          body="Arkadaşlarının uygulamasından da kaldırılır. Daha önce ekran görüntüsü alan olduysa onu geri alamayız."
          onConfirm={async () => {
            await c.mutate((st, k) => S.deletePost(st, k, id));
            if (post.img) await c.deleteImage(post.img);
          }}
        />
      )}
    </article>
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
  if (failed) return <p class="meta">Görsel açılamadı ya da artık yok.</p>;
  return <div class="picture" style={{ aspectRatio: `${img.w} / ${img.h}` }}>{url && <img src={url} alt={`${name} tarafından paylaşılan görsel`} />}</div>;
}

/* ---------- Mesajlar ---------- */

function Chats({ s, go }: Props) {
  const rows = S.friends(s)
    .map(([id, f]) => ({ id, f, last: S.live(s.dms).filter(([, d]) => d.peer === id).sort((a, b) => b[1].ts - a[1].ts)[0]?.[1], n: S.unread(s, id) }))
    .sort((a, b) => (b.last?.ts ?? 0) - (a.last?.ts ?? 0));
  return (
    <>
      <h1>Mesajlar</h1>
      {rows.map(({ id, f, last, n }) => (
        <button type="button" key={id} class="person" onClick={() => go("chats", id)}>
          <Avatar id={id} name={f.name} />
          <span class="grow">
            <strong>{f.name}</strong>
            <small class="clip">{last ? `${last.mine ? "Sen: " : ""}${last.text}` : "Henüz mesaj yok"}</small>
          </span>
          {n > 0 && <span class="badge" aria-label={`${n} okunmamış`}>{n}</span>}
        </button>
      ))}
      {!rows.length && (
        <div class="empty">
          <h2>Yazışacak kimse yok</h2>
          <p>Bir arkadaş ekleyince buradan mesajlaşabilirsin.</p>
          <button type="button" class="primary" onClick={() => go("people")}>Birini davet et</button>
        </div>
      )}
    </>
  );
}

function Chat({ c, s, go, peer }: Props & { peer: string }) {
  const [text, setText] = useState("");
  const t = useTask();
  const end = useRef<HTMLDivElement>(null);
  const f = S.get(s.contacts, peer);
  const list = S.live(s.dms).filter(([, d]) => d.peer === peer).sort((a, b) => a[1].ts - b[1].ts);
  const n = S.unread(s, peer);
  useEffect(() => end.current?.scrollIntoView({ block: "end" }), [list.length]);
  useEffect(() => {
    if (n && !document.hidden) void c.mutate((st) => S.markRead(st, peer)).catch(() => {});
  }, [n]);
  if (f?.status !== "active")
    return (
      <div class="empty">
        <h2>Bu kişi artık arkadaşın değil</h2>
        <button type="button" onClick={() => go("chats")}>Mesajlara dön</button>
      </div>
    );
  const waiting = new Set(S.live(s.outbox).map(([, o]) => o.msg.id));
  return (
    <div class="chat">
      <header>
        <button type="button" class="quiet" onClick={() => go("chats")}>Geri</button>
        <h1>{f.name}</h1>
        <Days label="Yeni mesajlar ne kadar kalsın" value={s.ttl[peer]?.days ?? S.MAX_DAYS} onChange={(d) => void c.mutate((st) => S.setTtl(st, peer, d)).catch(() => {})} />
      </header>
      <div class="bubbles" role="log">
        {!list.length && <p class="meta">Yazdıklarını yalnızca {f.name} okuyabilir.</p>}
        {list.map(([id, d]) => (
          <div key={id} class={`bubble ${d.mine ? "mine" : ""}`}>
            <span class="text">{d.text}</span>
            <small>{ago(d.ts)}{waiting.has(id) && " · gönderiliyor"}</small>
          </div>
        ))}
        <div ref={end} />
      </div>
      <ErrorLine text={t.error} />
      <form
        class="inline"
        onSubmit={(e) => {
          e.preventDefault();
          void t.run(async () => {
            await c.mutate((st) => S.sendDm(st, peer, text));
            setText("");
          });
        }}
      >
        <input aria-label="Mesaj" placeholder="Mesaj yaz" autocomplete="off" maxLength={S.MAX_TEXT} value={text} onInput={(e) => setText(e.currentTarget.value)} />
        <button class="primary" disabled={!text.trim() || t.busy}>Gönder</button>
      </form>
    </div>
  );
}

/* ---------- Kişiler ---------- */

function People({ c, s, go }: Props) {
  const [code, setCode] = useState(invite);
  const [done, setDone] = useState("");
  const [open, setOpen] = useState<string>();
  const [circle, setCircle] = useState<string>();
  const [ask, setAsk] = useState(false);
  const t = useTask();
  const act = useTask();
  useEffect(() => void (invite = ""), []);
  const link = `${location.origin}/#ekle=${encodeInvite(S.myCard(s, c.keys))}`;
  const by = (st: S.Contact["status"]) => S.live(s.contacts).filter(([, x]) => x.status === st);
  const byName = (a: [string, S.Contact], b: [string, S.Contact]) => a[1].name.localeCompare(b[1].name, "tr");
  return (
    <>
      <h1>Kişiler</h1>
      {by("incoming").length > 0 && (
        <section>
          <h2>Seninle bağlantı kurmak isteyenler</h2>
          {by("incoming").map(([id, x]) => (
            <div class="person" key={id}>
              <Avatar id={id} name={x.name} />
              <strong class="grow">{x.name}</strong>
              <button type="button" class="quiet" disabled={act.busy} onClick={() => act.run(() => c.mutate((st) => S.removeContact(st, id)))}>Reddet</button>
              <button type="button" class="primary" disabled={act.busy} onClick={() => act.run(() => c.mutate((st, k) => S.accept(st, k, id)))}>Kabul et</button>
            </div>
          ))}
          <ErrorLine text={act.error} />
        </section>
      )}

      <section class="panel">
        <h2>Birini davet et</h2>
        <p>Bağlantını güvendiğin bir kanaldan gönder. Bağlantıyı alan herkes sana istek gönderebilir; onaylamadan kimse bir şey göremez.</p>
        <input readOnly aria-label="Davet bağlantın" value={link} onFocus={(e) => e.currentTarget.select()} />
        <div class="row">
          <CopyButton text={link} label="Bağlantıyı kopyala" />
          <button type="button" class="quiet" onClick={() => setAsk(true)}>Bağlantıyı yenile</button>
        </div>
      </section>

      <form
        class="panel"
        onSubmit={(e) => {
          e.preventDefault();
          setDone("");
          void t.run(async () => {
            const card: Card = decodeInvite(code);
            const r = await c.mutate((st, k) => S.addByInvite(st, k, card));
            setDone(r === "accepted" ? "Artık arkadaşsınız." : "İstek gönderildi. Onaylanınca burada görünecek.");
            setCode("");
          });
        }}
      >
        <h2>Davetin mi var?</h2>
        <div class="inline">
          <input aria-label="Davet bağlantısı" placeholder="Bağlantıyı buraya yapıştır" autocomplete="off" value={code} onInput={(e) => setCode(e.currentTarget.value)} />
          <button class="primary" disabled={!code.trim() || t.busy}>İstek gönder</button>
        </div>
        <ErrorLine text={t.error} />
        {done && <p role="status">{done}</p>}
      </form>

      <section>
        <h2>Arkadaşlar</h2>
        {by("active").sort(byName).map(([id, x]) => (
          <button type="button" class="person" key={id} onClick={() => setOpen(id)}>
            <Avatar id={id} name={x.name} />
            <span class="grow"><strong>{x.name}</strong><small>{x.verified ? "Kimliği doğrulandı" : "Kimliği doğrulanmadı"}</small></span>
          </button>
        ))}
        {!by("active").length && <p class="meta">Davetin kabul edilince arkadaşların burada listelenir.</p>}
        {by("pending").map(([id]) => (
          <div class="person" key={id}>
            <span class="grow"><strong>Yanıt bekleniyor</strong><small>Kod: {id.slice(0, 8)}</small></span>
            <button type="button" class="quiet" disabled={act.busy} onClick={() => act.run(() => c.mutate((st) => S.removeContact(st, id)))}>İsteği geri çek</button>
          </div>
        ))}
      </section>

      <section>
        <h2>Çemberler</h2>
        <p class="meta">Paylaşımı yalnızca bir çembere gönderebilirsin. Çemberleri ve kimlerin içinde olduğunu senden başka kimse görmez.</p>
        {S.live(s.circles).map(([id, x]) => (
          <button type="button" class="person" key={id} onClick={() => setCircle(id)}>
            <span class="grow"><strong>{x.name}</strong><small>{x.members.length} kişi</small></span>
          </button>
        ))}
        <button type="button" onClick={() => setCircle(newId())}>Yeni çember</button>
      </section>

      {open && S.get(s.contacts, open) && <Friend c={c} s={s} go={go} id={open} onClose={() => setOpen(undefined)} />}
      {circle && <CircleEditor c={c} s={s} id={circle} onClose={() => setCircle(undefined)} />}
      {ask && (
        <Confirm
          title="Davet bağlantısı yenilensin mi?" action="Yenile" onClose={() => setAsk(false)}
          body="Daha önce gönderdiğin bağlantılarla yeni istek gelemez. Mevcut arkadaşların etkilenmez."
          onConfirm={() => c.mutate(S.rotateToken)}
        />
      )}
    </>
  );
}

function Friend({ c, s, go, id, onClose }: Props & { id: string; onClose: () => void }) {
  const x = S.get(s.contacts, id)!;
  const [ask, setAsk] = useState(false);
  const number = useMemo(() => safetyNumber(S.myCard(s, c.keys), x), [x.sign, x.box]);
  const t = useTask();
  if (ask)
    return (
      <Confirm
        title={`${x.name} çıkarılsın mı?`} action="Arkadaşlıktan çıkar" onClose={onClose}
        body="Birbirinizin paylaşımlarını ve mesajlarını artık göremezsiniz. Davet bağlantın da yenilenir."
        onConfirm={() => c.mutate((st) => S.removeContact(st, id))}
      />
    );
  return (
    <Modal title={x.name} onClose={onClose}>
      <p>Bu numarayı {x.name} ile yüz yüze ya da telefonda karşılaştırın. İkinizde de aynıysa araya giren kimse yoktur.</p>
      <p class="safety">{number}</p>
      <label class="check">
        <input type="checkbox" checked={x.verified === true} disabled={t.busy} onChange={(e) => {
          const on = e.currentTarget.checked;
          void t.run(() => c.mutate((st) => S.setVerified(st, id, on)));
        }} />
        Karşılaştırdık, numaralar aynı
      </label>
      <ErrorLine text={t.error} />
      <div class="stack">
        <button type="button" class="primary" onClick={() => go("chats", id)}>Mesaj yaz</button>
        <button type="button" class="danger" onClick={() => setAsk(true)}>Arkadaşlıktan çıkar</button>
        <button type="button" class="quiet" onClick={onClose}>Kapat</button>
      </div>
    </Modal>
  );
}

function CircleEditor({ c, s, id, onClose }: { c: Client; s: S.State; id: string; onClose: () => void }) {
  const old = S.get(s.circles, id);
  const [name, setName] = useState(old?.name ?? "");
  const [members, setMembers] = useState(old?.members ?? []);
  const t = useTask();
  const friends = S.friends(s);
  return (
    <Modal title={old ? "Çemberi düzenle" : "Yeni çember"} onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        if (await t.run(() => c.mutate((st) => S.saveCircle(st, id, name, members)))) onClose();
      }}>
        <label>Çemberin adı<input required maxLength={S.MAX_NAME} value={name} onInput={(e) => setName(e.currentTarget.value)} /></label>
        <fieldset>
          <legend>Kimler içinde</legend>
          {friends.map(([f, x]) => (
            <label class="check" key={f}>
              <input type="checkbox" checked={members.includes(f)} onChange={(e) => setMembers(e.currentTarget.checked ? [...members, f] : members.filter((m) => m !== f))} />
              {x.name}
            </label>
          ))}
          {!friends.length && <p class="meta">Önce arkadaş eklemelisin.</p>}
        </fieldset>
        <ErrorLine text={t.error} />
        <div class="stack">
          <button class="primary" disabled={t.busy}>Çemberi kaydet</button>
          {old && <button type="button" class="danger" onClick={async () => (await t.run(() => c.mutate((st) => S.deleteCircle(st, id)))) && onClose()}>Çemberi sil</button>}
          <button type="button" class="quiet" onClick={onClose}>Vazgeç</button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- Ayarlar ---------- */

function Settings({ c, s, lock }: Props & { lock: () => void }) {
  const [name, setName] = useState(s.me.name);
  const [show, setShow] = useState(false);
  const [ask, setAsk] = useState<"device" | "account">();
  const t = useTask();
  return (
    <>
      <h1>Ayarlar</h1>
      <form class="panel" onSubmit={(e) => {
        e.preventDefault();
        void t.run(() => c.mutate((st) => S.rename(st, name)));
      }}>
        <label>Adın<input required maxLength={S.MAX_NAME} value={name} onInput={(e) => setName(e.currentTarget.value)} /></label>
        <ErrorLine text={t.error} />
        <div class="row"><button class="primary" disabled={t.busy || !name.trim() || name.trim() === s.me.name}>Adı kaydet</button></div>
      </form>
      <section class="panel">
        <h2>Kurtarma ifadesi</h2>
        <p>Başka bir cihazda giriş yapmak için bu 12 kelime gerekir. Kimseyle paylaşma.</p>
        {show && <ol class="phrase">{c.phrase.split(" ").map((w) => <li key={w}>{w}</li>)}</ol>}
        <div class="row"><button type="button" onClick={() => setShow(!show)}>{show ? "Gizle" : "Göster"}</button></div>
      </section>
      <section class="panel">
        <h2>Bu cihaz</h2>
        <p>10 dakika dokunmazsan Perde kendiliğinden kilitlenir.</p>
        <div class="row">
          <button type="button" onClick={lock}>Şimdi kilitle</button>
          <button type="button" onClick={() => setAsk("device")}>Hesabı bu cihazdan kaldır</button>
        </div>
      </section>
      <section class="panel">
        <h2>Hesabı sil</h2>
        <p>Sunucudaki kasan ve bekleyen mesajların silinir, arkadaşlarının uygulamasından da çıkarılırsın.</p>
        <div class="row"><button type="button" class="danger" onClick={() => setAsk("account")}>Hesabımı sil</button></div>
      </section>
      {ask === "device" && (
        <Confirm title="Hesap bu cihazdan kaldırılsın mı?" action="Cihazdan kaldır" onClose={() => setAsk(undefined)}
          body="Geri dönmek için 12 kelimelik kurtarma ifaden gerekir. Elinde yoksa önce onu yaz."
          onConfirm={() => (wipeDevice(), lock())} />
      )}
      {ask === "account" && (
        <Confirm title="Hesabın kalıcı olarak silinsin mi?" action="Kalıcı olarak sil" onClose={() => setAsk(undefined)}
          body="Bu işlem geri alınamaz. Kurtarma ifaden de artık işe yaramaz."
          onConfirm={async () => {
            await c.deleteAccount();
            wipeDevice();
            lock();
          }} />
      )}
    </>
  );
}

render(<App />, document.getElementById("app")!);
