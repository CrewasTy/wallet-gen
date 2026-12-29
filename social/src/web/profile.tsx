// Profil: kapak, fotoğraf, takipçi ve takip sayıları, paylaşımlar ve vitrin. Gizli ya da herkese açık olduğuna sahibi karar verir.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { ApiError, type Client } from "../client";
import { encodeInvite, encodeProfile } from "../crypto";
import * as F from "../follow";
import * as J from "../jobs";
import { ebruFor } from "../look";
import { MAX_BIO, type PageData, type Person, myPage, seenByOthers } from "../page";
import type { Post } from "../posts";
import * as S from "../state";
import type { Props } from "./app";
import { Grid } from "./frame";
import { prepareFace, prepareImage } from "./image";
import { Tiles } from "./jobs-view";
import { WallPicker } from "./look";
import { toUrl } from "./media";
import { useConfig } from "./notice";
import { FileInput, Poster, useDraft } from "./photo";
import { Block, FollowButton, Name, Request, Verify, canFollow, nameOf } from "./person";
import { Avatar, Back, Confirm, CopyButton, ErrorLine, Icon, Modal, Page, Qr, Rich, Segments, SendButton, useTask } from "./ui";

const FACE = 88;

/** Bölümün sayfaları: kendi profilimiz, `edit`, `seen` (başkalarının gözünden), `fans.<kişi>`, `follows.<kişi>` ya da kişinin kendisi. */
export function ProfileTab(p: Props & { id?: string }) {
  const { c, id } = p;
  const [, what, who] = /^(fans|follows)\.(.+)$/.exec(id ?? "") ?? [];
  if (id === "edit") return <EditProfile {...p} />;
  if (id === "seen") return <Seen {...p} />;
  if (who) return <Crowd {...p} what={what as "fans" | "follows"} id={who} />;
  return id && id !== c.keys.id ? <Someone {...p} id={id} /> : <Mine {...p} />;
}

/* ---------- Ortak parçalar. Hesaba bağlı değildir: ziyaretçi sayfası da bunları kullanır ---------- */

type Stat = [label: string, n: number | undefined, onOpen?: () => void];

/** `children`: düğmeler. `top`: kapağın üstündeki geri ve seçenekler. */
export function ProfileHead({ who, page, open, notes = [], stats, top, children }: {
  who: Person; page: Partial<Pick<PageData, "bio" | "cover" | "back">>; open?: boolean; notes?: (string | false | undefined)[]; stats: Stat[]; top?: ComponentChildren; children?: ComponentChildren;
}) {
  const count = new Intl.NumberFormat("tr");
  return (
    <section class="card hero profile">
      {top}
      <Poster cover={page.cover ?? ebruFor(who.id)} photo={page.back} />
      <div class="hero-body">
        <div class="profile-top">
          <Avatar id={who.id} name={who.name} img={who.photo} size={FACE} />
          <div class="stats">
            {stats.map(([label, n, onOpen]) => n !== undefined && (
              onOpen ? <button type="button" key={label} onClick={onOpen}><strong>{count.format(n)}</strong><small>{label}</small></button>
                : <p key={label}><strong>{count.format(n)}</strong><small>{label}</small></p>
            ))}
          </div>
        </div>
        <div>
          <h1>{who.name}</h1>
          <p class="profile-notes">
            {open !== undefined && <span class="pinned"><Icon name={open ? "globe" : "lock"} />{open ? "Herkese açık" : "Gizli profil"}</span>}
            {notes.map((x) => x && <span key={x}>{x}</span>)}
          </p>
        </div>
        {page.bio && <p class="bio"><Rich text={page.bio} /></p>}
        {children}
      </div>
    </section>
  );
}

/** Gizli profilin kapalı perdesi. */
export const Closed = ({ title, children }: { title: string; children: ComponentChildren }) => (
  <section class="card closed">
    <span class="drape" aria-hidden="true" />
    <div><h2>{title}</h2>{children}</div>
  </section>
);

const newest = (a: [string, Post], b: [string, Post]) => b[1].ts - a[1].ts;

/* ---------- Kendi profilimiz ---------- */

function Mine(p: Props) {
  const { c, s, go } = p;
  const [tab, setTab] = useState<"posts" | "shop">("posts");
  const [share, setShare] = useState(false);
  const posts = S.live(s.posts).filter(([, x]) => x.mine && !x.group).sort(newest);
  const jobs = J.ownJobs(s);
  const asks = F.asking(s).length;
  return (
    <>
      <Page title="Profil">
        <span class="row push phone-only tight">
          <button type="button" class="round" aria-label="Cüzdan" onClick={() => go("wallet")}><Icon name="wallet" /></button>
          <button type="button" class="round" aria-label="Ayarlar" onClick={() => go("settings")}><Icon name="gear" /></button>
        </span>
      </Page>
      {c.pageError && <p class="note alarm">{c.pageError} Paylaşımların sende durur ama başkaları profilini açamaz.</p>}
      <ProfileHead
        who={{ id: c.keys.id, name: s.me.name }} page={s.face} open={s.privacy.open}
        stats={[["paylaşım", posts.length], ["takipçi", F.fans(s).length, () => go("people")], ["takip", F.follows(s).length, () => go("people", "follows")]]}
      >
        <div class="row even">
          <button type="button" onClick={() => go("profile", "edit")}>Profili düzenle</button>
          <button type="button" class="primary" onClick={() => setShare(true)}>Profilini paylaş</button>
        </div>
      </ProfileHead>
      {asks > 0 && (
        <button type="button" class="person boxed" onClick={() => go("news")}>
          <Icon name="add" /><span class="grow"><strong>{asks} takip isteği</strong><small>Onayını bekliyor</small></span><Icon name="next" />
        </button>
      )}
      <Segments bare legend="Profilinde" value={tab} options={[["posts", "Paylaşımlar"], ["shop", "Vitrin"]]} onChange={setTab} />
      {tab === "posts" && (posts.length ? <Grid list={posts} onOpen={(id) => go("post", `${c.keys.id}.${id}`)} /> : (
        <div class="empty">
          <h2>Paylaştıkların burada durur</h2>
          <p>{s.privacy.open ? "Profil bağlantını bilen herkes görür." : "Yalnızca onayladığın takipçiler görür."} Ne kadar kalacağını her paylaşımda sen seçersin.</p>
          <button type="button" class="primary" onClick={() => go("feed")}>İlk paylaşımını yap</button>
        </div>
      ))}
      {tab === "shop" && (jobs.length ? <Tiles {...p} list={jobs} /> : (
        <div class="empty">
          <h2>Vitrinin boş</h2>
          <p>Yaptığın bir iş varsa buraya koy. Takipçilerin ve seçtiğin gruplar görür, isterse buradan ister.</p>
          <button type="button" onClick={() => go("jobs", "new")}>İş koy</button>
        </div>
      ))}
      <button type="button" class="wide" onClick={() => go("profile", "seen")}><Icon name="eye" />Profilini başkasının gözünden gör</button>
      {share && (
        <Modal title="Profilini paylaş" onClose={() => setShare(false)}>
          <Invite c={c} s={s} />
          <button type="button" class="quiet" onClick={() => setShare(false)}>Kapat</button>
        </Modal>
      )}
    </>
  );
}

/** Sayfamızın sunucudaki hâliyle: yanlışlıkla ne açık kalmış, burada anlaşılır. */
function Seen({ c, s, go, back }: Props) {
  const page = seenByOthers(s, c.keys);
  return (
    <>
      <Page title="Başkasının gözünden" onBack={() => back("profile")} />
      <p class="note">
        {s.privacy.open ? "Profil bağlantını bilen herkes bunu görür, hesabı olmasa da." : "Onayladığın takipçiler bunu görür. Başkalarına perde kapalıdır."} Çember ve grup paylaşımların burada yer almaz.
      </p>
      <ProfileHead who={{ id: page.from, name: page.name, photo: page.photo }} page={page} open={page.open} stats={[["paylaşım", page.posts.length], ["takipçi", page.fans?.n], ["takip", page.follows?.n]]} />
      <People list={page.fans?.list} title="Takipçilerinden adı görünenler" />
      <People list={page.follows?.list} title="Takip ettiklerinden adı görünenler" />
      {page.posts.length > 0 && <Grid list={page.posts} onOpen={(id) => go("post", `${c.keys.id}.${id}`)} />}
    </>
  );
}
const People = ({ list, title }: { list?: Person[]; title: string }) =>
  list?.length ? <section class="panel"><h2>{title}</h2><p>{list.map((x) => x.name).join(", ")}</p></section> : null;

/** Profilimize götüren bağlantı ve karekod. Gizli profilde bağlantı yalnızca istek göndermeye yarar. */
export function Invite({ c, s }: Pick<Props, "c" | "s">) {
  const [renew, setRenew] = useState(false);
  const { open } = s.privacy;
  const url = `${location.origin}/${open ? `#profil=${encodeProfile(c.keys.id, myPage(s, c.keys))}` : `#ekle=${encodeInvite(S.myDoor(s, c.keys))}`}`;
  return (
    <>
      <p>{open ? "Bu bağlantıyı açan herkes profilini görür, isterse onay beklemeden takip eder." : "Bu bağlantıyı açan sana takip isteği gönderebilir. Sen onaylamadan hiçbir şeyini göremez."}</p>
      <Qr text={url} label="Profilinin karekodu" />
      <div class="row">
        <SendButton url={url} />
        <CopyButton text={url} label="Bağlantıyı kopyala" />
        <button type="button" class="quiet" onClick={() => setRenew(true)}>Yenile</button>
      </div>
      <input readOnly aria-label="Profil bağlantın" value={url} onFocus={(e) => e.currentTarget.select()} />
      {renew && (
        <Confirm title="Bağlantın yenilensin mi?" action="Yenile" good onClose={() => setRenew(false)}
          body={`${open ? "Daha önce gönderdiğin profil bağlantıları çalışmaz olur." : "Daha önce gönderdiğin bağlantılarla yeni istek gelemez."} Grup bağlantıların da yenilenir. Takipçilerin etkilenmez.`}
          onConfirm={() => c.mutate((st) => F.renewLinks(st))} />
      )}
    </>
  );
}

/** Profil gizli mi, herkese açık mı. Açmak geçmiş paylaşımları da açtığı için önce sorulur. */
export function Visibility({ c, s }: Pick<Props, "c" | "s">) {
  const [ask, setAsk] = useState<boolean>();
  const { open } = s.privacy;
  return (
    <>
      <Segments legend="Profilin" value={open ? 1 : 0} options={[[0, "Gizli"], [1, "Herkese açık"]]} onChange={(v) => setAsk(v === 1)} />
      <p class="meta">{open ? "Profil bağlantını bilen herkes, hesabı olmasa da, paylaşımlarını görür ve onay beklemeden takip eder." : "Paylaşımlarını yalnızca onayladığın takipçiler görür."}</p>
      {ask !== undefined && ask !== open && (
        <Confirm
          good title={ask ? "Profilin herkese açılsın mı?" : "Profilin gizlensin mi?"} action={ask ? "Herkese aç" : "Gizle"} onClose={() => setAsk(undefined)}
          body={ask ? "Takipçilerine açık bütün paylaşımların, eskiler dahil, profil bağlantını bilen herkese görünür. Bekleyen takip istekleri onaylanır. Çember ve grup paylaşımların ile mesajların gizli kalır."
            : "Profil bağlantın çalışmaz olur ve yeni takipçiler onayını bekler. Şimdiki takipçilerin kalır; istemediğini çıkarabilirsin. Daha önce görülenleri geri alamayız."}
          onConfirm={() => c.mutate((st) => F.setOpen(st, ask))}
        />
      )}
    </>
  );
}

function EditProfile({ c, s, go, back }: Props) {
  const { face } = s;
  const [name, setName] = useState(s.me.name);
  const [bio, setBio] = useState(face.bio);
  const [cover, setCover] = useState(face.cover);
  /** Seçilen profil fotoğrafı; null: kaldırılacak, undefined: değişmedi. */
  const [photo, setPhoto] = useState<{ bytes: Uint8Array; url: string; side: number } | null>();
  const [draft, setDraft] = useDraft();
  const hasPhoto = photo === undefined ? !!face.photo : photo !== null;
  const file = useRef<HTMLInputElement>(null);
  const t = useTask();
  useEffect(() => () => void (photo && URL.revokeObjectURL(photo.url)), [photo]);
  const save = () => t.run(async () => {
    if (photo) await c.setFacePhoto("photo", photo.bytes, photo.side, photo.side);
    else if (photo === null) await c.dropFacePhoto();
    if (cover === "photo" && draft) await c.setFacePhoto("back", draft.bytes, draft.w, draft.h);
    await c.mutate((st) => (S.rename(st, name), S.setFace(st, { bio: S.clean(bio, MAX_BIO), cover })));
    back("profile");
  });
  return (
    <>
      <Page title="Profili düzenle" onBack={() => back("profile")} />
      <form class="flow" onSubmit={(e) => (e.preventDefault(), void save())}>
        <section class="card hero profile">
          {cover === "photo" && draft ? <span class="poster photo-cover"><img src={draft.url} alt="" /></span> : <Poster cover={cover} photo={face.back} />}
          <div class="hero-body">
            <div class="profile-top">
              <Avatar id={c.keys.id} name={name || "?"} size={FACE} img={photo === undefined ? undefined : null} src={photo?.url} />
              <div class="row">
                <button type="button" onClick={() => file.current?.click()}><Icon name="image" />{hasPhoto ? "Değiştir" : "Fotoğraf seç"}</button>
                {hasPhoto && <button type="button" class="quiet" onClick={() => setPhoto(null)}>Kaldır</button>}
              </div>
            </div>
            <FileInput input={file} onFile={(f) => void t.run(async () => {
              const { bytes, side } = await prepareFace(f);
              setPhoto({ bytes, side, url: toUrl(bytes) });
            })} />
            <label>Adın<input required maxLength={S.MAX_NAME} value={name} onInput={(e) => setName(e.currentTarget.value)} /></label>
            <label>
              Hakkında
              <textarea rows={3} maxLength={MAX_BIO} placeholder="Kısaca kendin" value={bio} onInput={(e) => setBio(e.currentTarget.value)} />
              <small>{MAX_BIO - bio.length} karakter kaldı. Yüzünü ve gerçek adını kullanmak zorunda değilsin.</small>
            </label>
          </div>
        </section>
        <section class="panel">
          <h2>Kapak</h2>
          <WallPicker value={cover} hasPhoto={!!draft || !!face.back} busy={t.busy} onPick={setCover}
            onFile={(f) => void t.run(async () => (setDraft(await prepareImage(f)), setCover("photo")))} />
        </section>
        <ErrorLine text={t.error} />
        <button class="primary" disabled={t.busy || !name.trim()}>{t.busy ? "Kaydediliyor…" : "Kaydet"}</button>
      </form>
      <section class="panel">
        <Visibility c={c} s={s} />
        <button type="button" class="person" onClick={() => go("settings", "privacy")}><span class="grow"><strong>Diğer gizlilik ayarları</strong><small>Takipçi listen, yorumlar, yeniden paylaşım</small></span><Icon name="next" /></button>
      </section>
    </>
  );
}

/* ---------- Başkasının profili ---------- */

function Someone(p: Props & { id: string }) {
  const { c, s, go, back, id } = p;
  const [tab, setTab] = useState<"posts" | "shop">("posts");
  const [open, setOpen] = useState<"menu" | "verify" | "block" | "drop" | "report" | "ask">();
  const t = useTask();
  const x = S.get(s.contacts, id);
  const pref = S.get(s.prefs, id);
  const ref = c.refOf(id);
  const page = c.pages.get(id);
  const blocked = S.get(s.blocked, id);
  /** Bağlantısı ya da anahtarı artık geçmiyor. */
  const [dead, setDead] = useState(false);
  const load = () => t.run(async () => {
    setDead(false);
    await c.page(id).catch((e) => (e instanceof ApiError && (e.status === 403 || e.status === 404) ? setDead(true) : Promise.reject(e)));
  });
  useEffect(() => {
    if (ref && !blocked) void load();
  }, [ref?.key, !!blocked]);
  const name = nameOf(c, s, id, undefined, t.busy ? "…" : undefined);
  const close = () => setOpen(undefined);
  const twin = F.namesake(s, id, name);
  const follows = x?.follow === "on";
  const local = S.live(s.posts).filter(([, y]) => y.from === id && !y.group);
  const posts = [...new Map([...(page?.posts ?? []), ...local])].filter(([, y]) => !y.of || !S.get(s.blocked, y.of.from)).sort(newest);
  const jobs = J.shelf(s).filter(([, j]) => j.from === id);
  const shown = !!page || follows;
  const crowd = (what: "fans" | "follows") => page?.[what]?.list && (() => go("profile", `${what}.${id}`));
  const top = (
    <>
      <Back onClick={() => back("feed")} />
      {!blocked && <button type="button" class="round options" aria-label="Profil seçenekleri" onClick={() => setOpen("menu")}><Icon name="more" /></button>}
    </>
  );
  const who: Person = { id, name, photo: x?.photo ?? page?.photo ?? c.met.get(id)?.photo };
  if (blocked)
    return (
      <>
        <ProfileHead who={{ id, name: blocked.name || name }} page={{}} stats={[]} top={top} />
        <Closed title="Bu kişiyi engelledin">
          <p>Birbirinizin paylaşım ve mesajlarını görmezsiniz.</p>
          <button type="button" disabled={t.busy} onClick={() => t.run(() => c.mutate((st) => F.unblock(st, id)))}>Engeli kaldır</button>
        </Closed>
      </>
    );
  return (
    <>
      <ProfileHead
        who={who} page={page ?? {}} open={page?.open ?? (x?.open || !shown ? !!x?.open : false)} top={top}
        notes={[F.isFriend(x) ? "Arkadaşsınız" : x?.fan === "on" && "Seni takip ediyor", pref?.verified && "Kimliğini doğruladın", pref?.quiet && "Sessizde"]}
        stats={[["paylaşım", shown ? posts.length : undefined], ["takipçi", page?.fans?.n, crowd("fans")], ["takip", page?.follows?.n, crowd("follows")]]}
      >
        {twin && <p class="note alarm"><strong>Dikkat:</strong> bu, tanıdığın {twin.name} değil. Aynı adı kullanan başka biri.</p>}
        {x?.fan === "asked" && (
          <p class="note row"><span class="grow">{name} seni takip etmek istiyor.</span><button type="button" onClick={() => setOpen("ask")}>İncele</button></p>
        )}
        {(x?.follow || canFollow(c, s, id)) && (
          <div class="row even">
            <FollowButton c={c} s={s} id={id} name={name} />
            {F.isFriend(x) && <button type="button" onClick={() => go("chats", id)}>Mesaj yaz</button>}
          </div>
        )}
      </ProfileHead>
      {jobs.length > 0 && <Segments bare legend={`${name}: profilinde`} value={tab} options={[["posts", "Paylaşımlar"], ["shop", "Vitrin"]]} onChange={setTab} />}
      {tab === "shop" && jobs.length > 0 ? <Tiles {...p} list={jobs} />
        : posts.length > 0 ? <Grid list={posts} onOpen={(pid) => go("post", `${id}.${pid}`)} />
        : t.busy && !page ? <p class="note" role="status">Profil açılıyor…</p>
        : t.error && !page ? <div class="empty"><h2>Profil açılamadı</h2><ErrorLine text={t.error} /><button type="button" onClick={load}>Yeniden dene</button></div>
        : shown ? <div class="empty"><h2>Henüz paylaşım yok</h2><p>{name} bir şey paylaşınca burada görünür.</p></div>
        : (
          <Closed title="Perde kapalı">
            <p>
              {x?.follow === "asked" ? "İsteğin gitti. Onaylanınca paylaşımları burada açılır."
                : dead ? "Bağlantısı yenilenmiş ya da profil gizlenmiş olabilir. Kişinin kendisinden yenisini iste."
                : canFollow(c, s, id) ? `${name} paylaşımlarını yalnızca onayladığı takipçilere açıyor.`
                : "Bu profil sana kapalı. Takip etmek için kişinin kendisinden bağlantısını iste."}
            </p>
          </Closed>
        )}
      {open === "menu" && <Menu {...p} name={name} page={page} onPick={setOpen} onClose={close} />}
      {open === "verify" && <Verify c={c} s={s} id={id} onClose={close} />}
      {open === "ask" && <Request c={c} s={s} id={id} onClose={close} />}
      {open === "block" && <Block c={c} s={s} id={id} name={name} onClose={close} />}
      {open === "drop" && <DropFan c={c} id={id} name={name} onClose={close} />}
      {open === "report" && <ReportPerson name={name} page={page} onClose={close} />}
    </>
  );
}

const linkOf = (page: PageData) => `${location.origin}/#profil=${encodeProfile(page.from, page.ref)}`;

function Menu({ c, s, id, name, page, onPick, onClose }: Props & { id: string; name: string; page?: PageData; onPick: (what: "verify" | "block" | "drop" | "report") => void; onClose: () => void }) {
  const x = S.get(s.contacts, id);
  const quiet = S.get(s.prefs, id)?.quiet === true;
  const t = useTask();
  return (
    <Modal title={name} onClose={onClose}>
      {x?.phone && <p><a href={`tel:${x.phone}`}>{x.phone}</a></p>}
      <ErrorLine text={t.error} />
      <div class="stack">
        {x && x.name && <button type="button" onClick={() => onPick("verify")}>Kimliğini doğrula</button>}
        {x?.follow === "on" && <button type="button" disabled={t.busy} onClick={async () => (await t.run(() => c.mutate((st) => S.setPref(st, id, { quiet: !quiet })))) && onClose()}>{quiet ? "Paylaşımları akışımda görünsün" : "Paylaşımlarını sessize al"}</button>}
        {page?.open && <CopyButton text={linkOf(page)} label="Profil bağlantısını kopyala" />}
        {x?.fan === "on" && <button type="button" onClick={() => onPick("drop")}>Takipçilerimden çıkar</button>}
        {page?.open && <button type="button" onClick={() => onPick("report")}>Kurallara aykırıysa bildir</button>}
        <button type="button" class="danger" onClick={() => onPick("block")}>Engelle</button>
        <button type="button" class="quiet" onClick={onClose}>Vazgeç</button>
      </div>
    </Modal>
  );
}

export const DropFan = ({ c, id, name, onClose }: Pick<Props, "c"> & { id: string; name: string; onClose: () => void }) => (
  <Confirm
    title={`${name} takipçilerinden çıkarılsın mı?`} action="Çıkar" onClose={onClose}
    body={`Profilini ve yeni paylaşımlarını artık göremez.${c.state.privacy.open ? " Profilin herkese açık olduğu için bağlantısını bilirse yine görür ve yeniden takip edebilir; istemiyorsan engelle." : ""} Daha önce gördüklerini kaydetmiş olabilir, onu geri alamayız.`}
    onConfirm={() => c.mutate((st) => F.dropFan(st, id))}
  />
);

/** Herkese açık profili sunucuyu işleten kaldırabilir; içeriği ancak bağlantısıyla görebilir. */
export function ReportPerson({ name, page, onClose }: { name: string; page?: PageData; onClose: () => void }) {
  const contact = useConfig()?.contact;
  return (
    <Modal title="Kurallara aykırıysa bildir" onClose={onClose}>
      <p>{name} herkese açık bir profil. Suç oluşturan bir şey varsa bağlantısını sunucuyu işletene gönder; o kaldırabilir. Biz içeriği kendiliğimizden göremeyiz.</p>
      <p>{contact ? <>İletişim: <strong>{contact}</strong></> : "Bu sunucuyu işleten, iletişim bilgisini henüz yazmamış."}</p>
      {page && <CopyButton text={linkOf(page)} label="Profil bağlantısını kopyala" />}
      <button type="button" class="quiet" onClick={onClose}>Kapat</button>
    </Modal>
  );
}

/** Başkasının takipçi ya da takip listesi. Yalnızca adının görünmesine izin verenler yazar. */
function Crowd({ c, s, visit, back, what, id }: Props & { what: "fans" | "follows"; id: string }) {
  const page = c.pages.get(id);
  const crowd = page?.[what];
  const rest = (crowd?.n ?? 0) - (crowd?.list?.length ?? 0);
  const t = useTask();
  useEffect(() => {
    if (!page) void t.run(() => c.page(id));
  }, []);
  return (
    <>
      <Page title={what === "fans" ? "Takipçileri" : "Takip ettikleri"} onBack={() => back("profile", id)} />
      {crowd?.list ? (
        <section class="list">
          <h2>{nameOf(c, s, id)}</h2>
          {crowd.list.map((x) => {
            const who = { ...x, name: nameOf(c, s, x.id, undefined, x.name) };
            return (
              <div class="person" key={x.id}>
                <Avatar id={x.id} name={who.name} img={S.get(s.contacts, x.id)?.photo ?? x.photo} />
                <span class="grow"><Name s={s} visit={visit} who={who} />{x.id === c.keys.id && <small>Sen</small>}</span>
              </div>
            );
          })}
          {rest > 0 && <p class="meta">{crowd.list.length ? `${rest} kişi daha var; adlarının görünmesini istemiyorlar.` : "Listedekiler adlarının görünmesini istemiyor."}</p>}
        </section>
      ) : !t.busy && <div class="empty"><h2>Bu liste sana kapalı</h2></div>}
    </>
  );
}
