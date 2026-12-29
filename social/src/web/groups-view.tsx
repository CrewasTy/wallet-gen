import { useEffect, useState } from "preact/hooks";
import type { Client } from "../client";
import { type Config, serverConfig } from "../config";
import { newId } from "../crypto";
import { fans } from "../follow";
import * as G from "../groups";
import { shelf } from "../jobs";
import { ebruFor } from "../look";
import { deletePost } from "../posts";
import * as S from "../state";
import { type Asset, WalletNet, assetById, exact, loadView, parseAmount, priceText } from "../wallet";
import type { Props } from "./app";
import { Composer } from "./feed";
import { prepareImage } from "./image";
import { link } from "./link";
import { WallPicker } from "./look";
import { Block, Name, nameOf } from "./person";
import { Poster, useDraft } from "./photo";
import { PostView } from "./post";
import { Avatar, Back, Confirm, CopyButton, ErrorLine, Faces, Icon, Modal, Page, Qr, Rich, Segments, useTask } from "./ui";
import { Pay } from "./wallet-view";

const net = new WalletNet();
const ruleText = (r: G.Rule) =>
  r.kind === "free" ? "Ücretsiz" : r.kind === "invite" ? "Davetle girilir" : `Giriş ${r.kind === "fee" ? r.price : priceText(r.price)}`;
const STATE: Record<string, string> = {
  invited: "Davet edildin", asked: "Yanıt bekleniyor", offer: "Ödeme bekliyor", paying: "Ödemen kontrol ediliyor",
};
const REASON: Record<string, string> = {
  denied: "İsteğin kabul edilmedi.", removed: "Gruptan çıkarıldın.", gone: "Grup kapatıldı.", full: "Grup dolu.",
  pay: "Ödemen doğrulanamadı. Para gönderdiysen grubun sahibine ulaş.",
};

const waiting = (s: S.State, id: string) => S.live(s.joins).filter(([k, j]) => k.startsWith(`${id}.`) && j.status === "wait");
const reported = (s: S.State, id: string) => S.live(s.reports).filter(([, r]) => r.group === id);
/** Yanıt bekleyenler: gelen davet ya da sahibi olduğumuz grupta istek ve bildirim. */
export const todo = (s: S.State, id: string, g: G.Group) => (g.status === "invited" ? 1 : g.status === "owner" ? waiting(s, id).length + reported(s, id).length : 0);
const isInside = (g: G.Group) => g.status === "owner" || g.status === "member";

/** Bölümün sayfaları: liste, `new`, `edit.<grup>`, `manage.<grup>` ya da grubun kendisi. */
export function GroupsTab(p: Props & { id?: string }) {
  const [, page, id] = /^(?:(edit|manage)\.)?(.+)$/.exec(p.id ?? "") ?? [];
  if (!id) return <Groups {...p} />;
  if (id === "new") return <GroupForm {...p} id={undefined} />;
  const mine = S.get(p.s.groups, id)?.status === "owner";
  if (page === "edit" && mine) return <GroupForm {...p} id={id} />;
  if (page === "manage" && mine) return <Manage {...p} id={id} />;
  return <GroupPage {...p} id={id} />;
}

function Groups({ c, s, go }: Props) {
  const [code, setCode] = useState(() => link.use("grup"));
  const t = useTask();
  const star = (id: string) => (S.get(s.prefs, id)?.star ? 1 : 0);
  const list = S.live(s.groups).sort(([a, x], [b, y]) => Number(y.status === "invited") - Number(x.status === "invited") || star(b) - star(a) || x.name.localeCompare(y.name, "tr"));
  return (
    <>
      <Page title="Gruplar"><button type="button" class="primary push" onClick={() => go("groups", "new")}>Grup kur</button></Page>
      {!list.length && (
        <div class="empty">
          <h2>Kendi sahneni kur</h2>
          <p>Kapağını seç, kuralını koy, davet et. Grubun ücretsiz, davetli ya da ücretli olabilir; ister herkes paylaşır, ister yalnızca sen.</p>
          <button type="button" class="primary" onClick={() => go("groups", "new")}>İlk grubunu kur</button>
        </div>
      )}
      <div class="posters">
        {list.map(([id, g]) => {
          const [tasks, fresh] = [todo(s, id, g), S.freshIn(s, c.keys, id)];
          return (
            <button type="button" class="card poster-card" key={id} onClick={() => go("groups", id)}>
              <Poster cover={g.cover} photo={g.photo}>
                {star(id) > 0 && <Icon name="star" />}
                <strong>{g.name}</strong>
              </Poster>
              <span class="poster-foot">
                <span class="grow">{isInside(g) ? <Faces people={g.members} total={g.total} max={2} /> : <small>{g.status === "closed" ? (REASON[g.reason ?? ""] ?? "Kapandı.") : STATE[g.status]}</small>}</span>
                {tasks > 0 ? <span class="badge" aria-label={`${tasks} bekleyen iş`}>{tasks}</span> : fresh > 0 && <small class="fresh">{fresh} yeni</small>}
              </span>
            </button>
          );
        })}
      </div>
      <form class="panel" onSubmit={(e) => {
        e.preventDefault();
        void t.run(async () => {
          const target = G.decodeGroupLink(code);
          await c.mutate((st, k) => G.askToJoin(st, k, target));
          setCode("");
          go("groups", target.id);
        });
      }}>
        <h2>Bir gruba katıl</h2>
        <div class="inline">
          <input aria-label="Grup bağlantısı" placeholder="Grup bağlantısını yapıştır" autocomplete="off" value={code} onInput={(e) => setCode(e.currentTarget.value)} />
          <button disabled={!code.trim() || t.busy}>Katıl</button>
        </div>
        <ErrorLine text={t.error} />
      </form>
    </>
  );
}

/* ---------- Kurma ve düzenleme ---------- */

const RULES: ["free" | "invite" | "cost", string, string][] = [
  ["free", "Ücretsiz", "Bağlantısı olan herkes girer."],
  ["invite", "Yalnızca davetle", "Sen davet edersin ya da gelen isteği onaylarsın."],
  ["cost", "Ücretli", "Girenler bir kez ücret öder. Perde pay almaz."],
];

function GroupForm({ c, s, swap, back: leave, id }: Props & { id?: string }) {
  const old = id ? S.get(s.groups, id) : undefined;
  const rule = old?.rule;
  const price = rule?.kind === "paid" ? rule.price : undefined;
  const [name, setName] = useState(old?.name ?? "");
  const [about, setAbout] = useState(old?.about ?? "");
  const [cover, setCover] = useState(() => old?.cover ?? ebruFor(newId()));
  const [draft, setDraft] = useDraft();
  const [solo, setSolo] = useState(old?.solo === true);
  const [entry, setEntry] = useState<"free" | "invite" | "cost">(rule?.kind === "invite" || !rule || rule.kind === "free" ? (rule?.kind ?? "free") : "cost");
  const [way, setWay] = useState<"fee" | "paid">(price ? "paid" : "fee");
  const [fee, setFee] = useState(rule?.kind === "fee" ? rule.price : "");
  const [how, setHow] = useState(rule?.kind === "fee" ? rule.how : "");
  const [assets, setAssets] = useState<Asset[]>([]);
  const [asset, setAsset] = useState(price?.asset ?? "");
  const [amount, setAmount] = useState(price ? exact(BigInt(price.amount), assetById(price.asset)?.decimals ?? 0) : "");
  const t = useTask();
  useEffect(() => {
    Promise.all([net.assets(), serverConfig()]).then(([l, conf]: [Asset[], Config]) => {
      const open = l.filter((a) => a.net.test || conf.cryptoFees);
      setAssets(open);
      setAsset((a) => a || (open.find((x) => x.symbol === "USDT") ?? open[0])?.id || "");
    }, () => {});
  }, []);
  const back = () => leave("groups", id && `manage.${id}`);
  const makeRule = (): G.Rule => {
    if (entry !== "cost") return { kind: entry };
    if (way === "fee") return { kind: "fee", price: fee.trim(), how: how.trim() };
    const view = loadView(c.keys.vault);
    const a = assetById(asset);
    if (!view) throw new Error("Kripto alabilmek için önce Cüzdan bölümünden bir cüzdan oluştur.");
    if (!a) throw new Error("Ödeme parası seç.");
    return { kind: "paid", price: { asset: a.id, amount: parseAmount(amount, a.decimals).toString(), address: view.addresses[a.net.address] } };
  };
  const save = () => t.run(async () => {
    const o = { name, about, rule: makeRule(), cover, solo };
    const photo = cover !== "photo" ? undefined : draft ? await c.uploadImage(draft.bytes, draft.w, draft.h, 0) : old?.photo;
    const saved = await c.mutate((st, k) => (id ? (G.editGroup(st, k, id, { ...o, photo }), id) : G.createGroup(st, k, { ...o, photo })));
    if (old?.photo && old.photo.id !== photo?.id) await c.deleteImage(old.photo);
    swap("groups", saved);
  });
  const testNet = assetById(asset)?.net.test;
  return (
    <>
      <Page title={old ? "Grubu düzenle" : "Grup kur"} onBack={back} />
      <form class="flow" onSubmit={(e) => (e.preventDefault(), void save())}>
        <div class="card">
          {cover === "photo" && draft
            ? <span class="poster big photo-cover"><img src={draft.url} alt="" /><strong>{name || "Grubunun adı"}</strong></span>
            : <Poster cover={cover} photo={old?.photo} big><strong>{name || "Grubunun adı"}</strong></Poster>}
        </div>
        <section class="panel">
          <label>Grubun adı<input required maxLength={S.MAX_NAME} value={name} onInput={(e) => setName(e.currentTarget.value)} /></label>
          <label>Ne hakkında<textarea rows={2} maxLength={G.MAX_ABOUT} value={about} onInput={(e) => setAbout(e.currentTarget.value)} /></label>
        </section>
        <section class="panel">
          <h2>Kapak</h2>
          <WallPicker value={cover} hasPhoto={!!draft || !!old?.photo} busy={t.busy} onPick={setCover}
            onFile={(f) => void t.run(async () => (setDraft(await prepareImage(f)), setCover("photo")))} />
          <p class="meta">Arka plan kullanan üyeler gruba girince arka planları da bu kapağa döner.</p>
        </section>
        <fieldset class="panel choices">
          <legend>Kim paylaşsın</legend>
          <label class="setting">
            <input type="radio" name="solo" checked={!solo} disabled={old?.solo} onChange={() => setSolo(false)} />
            <span>Herkes<small>Üyeler birbirini görür, hepsi paylaşır ve yanıtlar.</small></span>
          </label>
          <label class="setting">
            <input type="radio" name="solo" checked={solo} onChange={() => setSolo(true)} />
            <span>Yalnızca ben<small>Üyeler birbirini görmez, yanıtları yalnızca sana gelir. Bu seçim sonradan geri alınamaz.</small></span>
          </label>
        </fieldset>
        <fieldset class="panel choices">
          <legend>Nasıl girilsin</legend>
          {RULES.map(([k, label, hint]) => (
            <label class="setting" key={k}>
              <input type="radio" name="entry" checked={entry === k} onChange={() => setEntry(k)} />
              <span>{label}<small>{hint}</small></span>
            </label>
          ))}
          {entry === "cost" && (
            <div class="flow">
              {(assets.length > 0 || price) && <Segments legend="Nasıl ödensin" value={way} options={[["fee", "Havale ya da elden"], ["paid", "Kripto"]]} onChange={setWay} />}
              {way === "fee" ? (
                <>
                  <label>Ücret<input required maxLength={60} placeholder="100 TL" value={fee} onInput={(e) => setFee(e.currentTarget.value)} /></label>
                  <label>
                    Ödeme bilgisi
                    <textarea required rows={2} maxLength={G.MAX_ABOUT} placeholder="IBAN ve ad soyad" value={how} onInput={(e) => setHow(e.currentTarget.value)} />
                    <small>Grubun bağlantısını açan herkes görür. Parayı hesabında görünce girişi sen onaylarsın.</small>
                  </label>
                </>
              ) : (
                <>
                  <div class="inline">
                    <input aria-label="Giriş ücreti" required inputMode="decimal" placeholder="5" value={amount} onInput={(e) => setAmount(e.currentTarget.value)} />
                    <select aria-label="Para" value={asset} onChange={(e) => setAsset(e.currentTarget.value)}>
                      {assets.map((a) => <option key={a.id} value={a.id}>{a.symbol} · {a.net.name}</option>)}
                    </select>
                  </div>
                  <p class="meta">
                    {testNet ? "Bu bir deneme parası, gerçek değeri yoktur." : "Türkiye'de kripto parayla ödeme almak yasaktır. Bulunduğun ülkenin kuralına bak."} Ödeyen, cüzdan adresini ve o adresin tüm işlemlerini görebilir.
                  </p>
                </>
              )}
            </div>
          )}
        </fieldset>
        <ErrorLine text={t.error} />
        <div class="stack">
          <button class="primary" disabled={t.busy}>{t.busy ? "Kaydediliyor…" : old ? "Değişiklikleri kaydet" : "Grubu kur"}</button>
          <button type="button" class="quiet" onClick={back}>Vazgeç</button>
        </div>
      </form>
    </>
  );
}

/* ---------- Grubun sayfası ---------- */

function GroupPage(p: Props & { id: string }) {
  const { c, s, go, back, visit, id } = p;
  const g = S.get(s.groups, id);
  const [open, setOpen] = useState<"options" | "leave" | "invite">();
  const fresh = S.freshIn(s, c.keys, id);
  useEffect(() => {
    if (fresh && !document.hidden) void c.tweak((st) => S.markSeen(st, id)).catch(() => {});
  }, [fresh]);
  if (!g)
    return (
      <>
        <Page title="Grup" onBack={() => back("groups")} />
        <div class="empty"><h2>Bu grup artık listende değil</h2></div>
      </>
    );
  const mine = g.status === "owner";
  const close = () => setOpen(undefined);
  const leave = open === "leave" && <Leave c={c} id={id} g={g} swap={p.swap} onClose={close} />;
  const hero = (children: preact.ComponentChildren) => (
    <section class="card hero">
      <Back onClick={() => back("groups")} />
      {isInside(g) && <button type="button" class="round options" aria-label="Grup seçenekleri" onClick={() => setOpen("options")}><Icon name="more" /></button>}
      <Poster cover={g.cover} photo={g.photo} big><h1>{g.name}</h1></Poster>
      <div class="hero-body">
        {g.about && <p><Rich text={g.about} /></p>}
        {children}
      </div>
    </section>
  );
  if (!isInside(g)) return <>{hero(<Door c={c} id={id} g={g} owner={nameOf(c, s, g.owner, id)} onLeave={() => setOpen("leave")} />)}{leave}</>;
  const posts = S.live(s.posts).filter(([, x]) => x.group === id).sort(([a, x], [b, y]) => Number(b === g.pin) - Number(a === g.pin) || y.ts - x.ts);
  const jobs = shelf(s).filter(([, j]) => j.groups.includes(id)).length;
  const others = g.members.filter((m) => m.sign !== c.keys.id);
  return (
    <>
      {hero(
        <>
          <p class="crowd"><Faces people={g.members} total={g.total} /><small>{g.total} üye · {ruleText(g.rule)}</small></p>
          {(mine || g.rule.kind !== "invite") && (
            <div class="row">
              <button type="button" onClick={() => setOpen("invite")}>Davet et</button>
              {mine && <button type="button" onClick={() => go("groups", `manage.${id}`)}>Yönet</button>}
            </div>
          )}
        </>,
      )}
      {mine && <Requests c={c} s={s} id={id} />}
      {mine && <Reports c={c} s={s} id={id} />}
      {jobs > 0 && (
        <section class="list">
          <button type="button" class="person" onClick={() => go("jobs", `in.${id}`)}>
            <Icon name="work" />
            <span class="grow"><strong>Gruptaki işler</strong><small>{jobs} iş vitrinde</small></span>
            <Icon name="next" />
          </button>
        </section>
      )}
      {(mine || !g.solo) && <Composer {...p} group={id} />}
      {posts.map(([pid, post]) => <PostView key={pid} {...p} id={pid} post={post} inGroup />)}
      {!posts.length && (
        <div class="empty">
          <h2>{mine ? "Açılışı sen yap" : "Henüz paylaşım yok"}</h2>
          <p>
            {mine ? "Grubun ne hakkında olduğunu anlatan bir paylaşım yazıp başa sabitle. Sonradan katılanlar da onu görür."
              : g.solo ? `${nameOf(c, s, g.owner, id)} paylaşınca burada görünür.` : "İlk yazan sen ol. Yeni katılanlar yalnızca katıldıktan sonrakileri görür."}
          </p>
        </div>
      )}
      {open === "invite" && <Invite {...p} id={id} g={g} onClose={close} />}
      {open === "options" && (
        <Modal title={g.name} onClose={close}>
          <View c={c} s={s} id={id} />
          {!mine && g.solo && <p class="meta">Bu grupta üyeler birbirini görmez. Yanıtların yalnızca {nameOf(c, s, g.owner, id)} kişisine gider.</p>}
          {!g.solo && (
            <section>
              <h2>{g.total} üye</h2>
              {[...g.members.filter((m) => m.sign === c.keys.id), ...others].map((m) => (
                <div class="person" key={m.sign}><Avatar id={m.sign} name={m.name} size={32} /><span class="grow"><Name s={s} visit={visit} who={{ id: m.sign, name: nameOf(c, s, m.sign, id) }} /></span><small>{m.sign === g.owner ? "Sahibi" : m.sign === c.keys.id ? "Sen" : ""}</small></div>
              ))}
            </section>
          )}
          <div class="stack">
            {mine && <button type="button" onClick={() => go("groups", `manage.${id}`)}>Grubu yönet</button>}
            {!mine && <button type="button" class="danger" onClick={() => setOpen("leave")}>Gruptan ayrıl</button>}
            <button type="button" class="quiet" onClick={close}>Kapat</button>
          </div>
        </Modal>
      )}
      {leave}
    </>
  );
}

/** Henüz girilmemiş grubun kapısı: davet, bekleme, ödeme. */
function Door({ c, id, g, owner, onLeave }: { c: Client; id: string; g: G.Group; owner: string; onLeave: () => void }) {
  const [pay, setPay] = useState(false);
  const [note, setNote] = useState("");
  const t = useTask();
  const { rule } = g;
  const title = g.status === "closed" ? (REASON[g.reason ?? ""] ?? "Grup kapandı.") : g.status === "offer" ? ruleText(rule) : g.status === "invited" ? `${owner} seni davet etti` : STATE[g.status];
  return (
    <>
      <h2>{title}</h2>
      {g.status === "asked" && <p>Grubun sahibi uygulamayı açınca isteğin işlenir. Kapatıp sonra dönebilirsin.</p>}
      {g.status === "paying" && <p>{rule.kind === "fee" ? "Grubun sahibi ödemeni görünce seni içeri alır." : "Ödemen zincirde kesinleşip grubun sahibi uygulamayı açınca girersin."}</p>}
      {g.status === "offer" && rule.kind === "fee" && (
        <form class="flow" onSubmit={(e) => (e.preventDefault(), void t.run(() => c.mutate((st) => G.tellPaid(st, id, note))))}>
          <p class="note"><Rich text={rule.how} /></p>
          <div class="row"><CopyButton text={rule.how} label="Ödeme bilgisini kopyala" /></div>
          <label>
            Ödemeyi yaptıysan bir not bırak
            <input required maxLength={G.MAX_NOTE} placeholder="Hangi adla, ne zaman gönderdin" value={note} onInput={(e) => setNote(e.currentTarget.value)} />
            <small>Para doğrudan grubun sahibine gider. Perde aracı değildir, geri alamaz.</small>
          </label>
          <button class="primary" disabled={t.busy}>Ödedim, haber ver</button>
        </form>
      )}
      <ErrorLine text={t.error} />
      <div class="row">
        {g.status === "invited" && <button type="button" class="primary" disabled={t.busy} onClick={() => t.run(() => c.mutate((st, k) => G.answerInvite(st, k, id)))}>Daveti kabul et</button>}
        {g.status === "offer" && rule.kind === "paid" && <button type="button" class="primary" onClick={() => setPay(true)}>Öde ve katıl</button>}
        <button type="button" class="quiet" onClick={onLeave}>{g.status === "closed" ? "Listeden kaldır" : g.status === "invited" ? "Reddet" : "Vazgeç"}</button>
      </div>
      {pay && rule.kind === "paid" && (
        <Pay
          vault={c.keys.vault} price={rule.price} title={`${g.name} grubuna katıl`} onClose={() => setPay(false)}
          proof={{
            text: (hash) => G.payText(id, c.keys.id, hash),
            signed: (hash, sig) => c.mutate((st) => G.markPaid(st, id, hash, sig)),
            rejected: () => c.mutate((st) => G.undoPaid(st, id)),
          }}
        />
      )}
    </>
  );
}

function Leave({ c, id, g, swap, onClose }: Pick<Props, "c" | "swap"> & { id: string; g: G.Group; onClose: () => void }) {
  const mine = g.status === "owner";
  const cost = g.rule.kind === "paid" || g.rule.kind === "fee";
  return (
    <Confirm
      title={mine ? "Grup kapatılsın mı?" : isInside(g) ? "Gruptan ayrıl?" : "Listeden kaldırılsın mı?"}
      action={mine ? "Grubu kapat" : isInside(g) ? "Ayrıl" : "Kaldır"}
      body={mine ? `Grup ve paylaşımları tüm üyelerden silinir.${cost ? " Alınan ücretler kendiliğinden geri ödenmez." : ""}`
        : cost && isInside(g) ? "Yeniden girmek için giriş ücretini tekrar ödemen gerekir." : "İstersen daha sonra bağlantısıyla yeniden katılabilirsin."}
      onClose={onClose}
      onConfirm={async () => {
        await c.mutate((st, k) => G.leaveGroup(st, k, id));
        if (mine) await c.deleteImage(g.photo);
        swap("groups");
      }}
    />
  );
}

/** Üyenin gruba kendi bakışı. */
function View({ c, s, id }: { c: Client; s: S.State; id: string }) {
  const pref = S.get(s.prefs, id);
  const set = (patch: Partial<G.Pref>) => void c.tweak((st) => S.setPref(st, id, patch)).catch(() => {});
  return (
    <section>
      <label class="setting">
        <input type="checkbox" checked={pref?.star === true} onChange={(e) => set({ star: e.currentTarget.checked })} />
        <span>Öne al<small>Grup listenin başında durur.</small></span>
      </label>
      <label class="setting">
        <input type="checkbox" checked={!pref?.quiet} onChange={(e) => set({ quiet: !e.currentTarget.checked })} />
        <span>Akışımda göster<small>Kapatırsan paylaşımları yalnızca grubun içinde görürsün. Kimse bilmez.</small></span>
      </label>
    </section>
  );
}

function Invite({ c, s, id, g, onClose }: Props & { id: string; g: G.Group; onClose: () => void }) {
  const t = useTask();
  const url = `${location.origin}/#grup=${G.groupLink(s, c.keys, id)}`;
  const list = g.status === "owner" ? fans(s).filter(([f]) => !g.members.some((m) => m.sign === f)) : [];
  return (
    <Modal title="Gruba davet et" onClose={onClose}>
      <Qr text={url} label="Grubun karekodu" />
      <CopyButton text={url} label="Bağlantıyı kopyala" />
      <p class="meta">{g.rule.kind === "free" ? "Bağlantıyı alan herkes girebilir." : g.rule.kind === "invite" ? "Bağlantıyla gelenler senin onayını bekler." : "Bağlantıyla gelenler ücreti ödeyince girer."}</p>
      {list.length > 0 && (
        <section>
          <h2>Takipçilerin</h2>
          {list.map(([f, x]) => {
            const asked = S.get(s.joins, `${id}.${f}`)?.status === "invited";
            return (
              <div class="person" key={f}>
                <Avatar id={f} name={x.name} size={32} /><span class="grow">{x.name}</span>
                <button type="button" disabled={asked || t.busy} onClick={() => t.run(() => c.mutate((st) => G.inviteToGroup(st, id, f)))}>{asked ? "Davet edildi" : "Davet et"}</button>
              </div>
            );
          })}
          {(g.rule.kind === "paid" || g.rule.kind === "fee") && <p class="meta">Senin davet ettiklerin ücret ödemeden girer.</p>}
        </section>
      )}
      <ErrorLine text={t.error} />
      <button type="button" class="quiet" onClick={onClose}>Kapat</button>
    </Modal>
  );
}

function Requests({ c, s, id }: { c: Client; s: S.State; id: string }) {
  const t = useTask();
  const list = waiting(s, id);
  if (!list.length) return null;
  return (
    <section class="list">
      <h2>Katılmak isteyenler</h2>
      {list.map(([k, j]) => (
        <div class="report" key={k}>
          <div class="person">
            <Avatar id={j.card.sign} name={j.name} />
            <span class="grow"><strong>{j.name}</strong>{j.note && <small>Ödediğini yazdı: {j.note}</small>}</span>
          </div>
          {j.note && <p class="meta">Dekont sahte olabilir. Parayı hesabında görmeden kabul etme.</p>}
          <div class="row">
            <button type="button" class="primary" disabled={t.busy} onClick={() => t.run(() => c.mutate((st, key) => G.approveJoin(st, key, id, j.card.sign)))}>Kabul et</button>
            <button type="button" disabled={t.busy} onClick={() => t.run(() => c.mutate((st) => G.rejectJoin(st, id, j.card.sign, j.note ? "pay" : undefined)))}>Reddet</button>
          </div>
        </div>
      ))}
      <ErrorLine text={t.error} />
    </section>
  );
}

/** Üyelerin bildirdiği paylaşımlar. Paylaşım silinince bildirimi de kapanır. */
function Reports({ c, s, id }: { c: Client; s: S.State; id: string }) {
  const [out, setOut] = useState<string>();
  const t = useTask();
  const posts = new Map<string, S.Report[]>();
  for (const [, r] of reported(s, id)) posts.set(r.post, [...(posts.get(r.post) ?? []), r]);
  if (!posts.size) return null;
  return (
    <section class="list">
      <h2>Bildirilen paylaşımlar</h2>
      {[...posts].map(([pid, reports]) => {
        const p = S.get(s.posts, pid);
        if (!p) return null;
        return (
          <div class="report" key={pid}>
            <p class="clip"><strong>{nameOf(c, s, p.from, id)}</strong> {p.text || "Fotoğraf"}</p>
            {reports.map((r) => <p class="meta" key={r.from}>{nameOf(c, s, r.from, id)}: {r.why}</p>)}
            <div class="row">
              <button type="button" disabled={t.busy} onClick={() => t.run(() => c.mutate((st, k) => deletePost(st, k, pid, true)))}>Gruptan kaldır</button>
              {p.from !== c.keys.id && <button type="button" onClick={() => setOut(p.from)}>Kişiyi engelle</button>}
              <button type="button" class="quiet" disabled={t.busy} onClick={() => t.run(() => c.mutate((st) => G.closeReports(st, pid)))}>Yok say</button>
            </div>
          </div>
        );
      })}
      <ErrorLine text={t.error} />
      {out && <Block c={c} s={s} id={out} name={nameOf(c, s, out, id)} onClose={() => setOut(undefined)} />}
    </section>
  );
}

/* ---------- Yönetim ---------- */

function Manage(p: Props & { id: string }) {
  const { c, s, go, back, id } = p;
  const g = S.get(s.groups, id)!;
  const [out, setOut] = useState<G.Member>();
  const [ask, setAsk] = useState<"leave" | "invite">();
  const total = G.earnings(s, id);
  const others = g.members.filter((m) => m.sign !== c.keys.id);
  return (
    <>
      <Page title="Grubu yönet" onBack={() => back("groups", id)} />
      <Requests c={c} s={s} id={id} />
      <Reports c={c} s={s} id={id} />
      <section class="list">
        <button type="button" class="person" onClick={() => go("groups", `edit.${id}`)}>
          <Icon name="drop" />
          <span class="grow"><strong>Kapak, ad ve kurallar</strong><small>{g.solo ? "Yalnızca sen paylaşıyorsun" : "Herkes paylaşıyor"} · {ruleText(g.rule)}</small></span>
          <Icon name="next" />
        </button>
        <button type="button" class="person" onClick={() => setAsk("invite")}>
          <Icon name="people" />
          <span class="grow"><strong>Davet et</strong><small>Bağlantı, karekod ya da takipçilerinden</small></span>
          <Icon name="next" />
        </button>
      </section>
      {total.length > 0 && (
        <section class="panel">
          <h2>Kazancın</h2>
          <p><strong>{total.map(([a, n]) => priceText({ asset: a, amount: n.toString(), address: "" })).join(", ")}</strong></p>
        </section>
      )}
      <section class="list">
        <h2>{others.length ? `${others.length} üye` : "Üyeler"}</h2>
        {others.map((m) => (
          <div class="person" key={m.sign}>
            <Avatar id={m.sign} name={m.name} size={32} /><span class="grow">{m.name}</span>
            <button type="button" class="quiet" onClick={() => setOut(m)}>Çıkar</button>
          </div>
        ))}
        {!others.length && <p class="meta">Henüz senden başka kimse yok.</p>}
      </section>
      <section class="panel">
        <h2>Senin için</h2>
        <View c={c} s={s} id={id} />
      </section>
      <button type="button" class="danger wide" onClick={() => setAsk("leave")}>Grubu kapat</button>
      {ask === "invite" && <Invite {...p} g={g} onClose={() => setAsk(undefined)} />}
      {ask === "leave" && <Leave c={c} id={id} g={g} swap={p.swap} onClose={() => setAsk(undefined)} />}
      {out && (
        <Confirm title={`${out.name} çıkarılsın mı?`} action="Gruptan çıkar" onClose={() => setOut(undefined)}
          body={`Gruptaki yeni paylaşımları göremez.${g.rule.kind === "paid" || g.rule.kind === "fee" ? " Ödediği ücret kendiliğinden geri gitmez." : g.rule.kind === "free" ? " Bağlantıyla yeniden girebilir; girmesini istemiyorsan bir paylaşımından engelle." : ""}`}
          onConfirm={() => c.mutate((st, k) => G.removeMember(st, k, id, out.sign))} />
      )}
    </>
  );
}
