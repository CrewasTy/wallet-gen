// İşler: takip edilenlerin ve grupların vitrini, iş isteme, teklif ve teslim.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Client } from "../client";
import * as J from "../jobs";
import { ebruFor } from "../look";
import * as S from "../state";
import { plainName } from "../text";
import type { Props } from "./app";
import { prepareImage } from "./image";
import { Block, Name, nameOf } from "./person";
import { DraftView, FileInput, Photo, Poster, useDraft } from "./photo";
import { Avatar, Back, Confirm, CopyButton, ErrorLine, Icon, Modal, Page, Rich, Segments, ago, useTask } from "./ui";

/** İşlerdeki fotoğraflar sunucuda bu kadar gün durur. */
const PHOTO_DAYS = 365;
const day = new Intl.DateTimeFormat("tr", { day: "numeric", month: "long", timeZone: "UTC" });
const dueText = (due: string) => (due ? day.format(new Date(due)) : "Konuşulacak");
const PLAN: Record<J.Plan, string> = { after: "Teslimde", half: "Yarısı başta", before: "Tamamı başta" };
const deliveryText = (days: number) => (days ? `${days} günde teslim` : "Teslim tarihi konuşulur");

/** Bölümün sayfaları: vitrin, `new`, `edit.<iş>`, `deal.<anlaşma>`, `of.<kişi>`, `in.<grup>` ya da işin kendisi. */
export function JobsTab(p: Props & { id?: string }) {
  const [, page, id] = /^(?:(edit|deal|of|in)\.)?(.+)$/.exec(p.id ?? "") ?? [];
  if (!id) return <Jobs {...p} />;
  if (page === "of" || page === "in") return <Shelf {...p} page={page} id={id} />;
  if (page === "deal") return <OrderPage {...p} id={id} />;
  if (id === "new" || page === "edit") return <JobForm {...p} id={page && id} />;
  return <JobPage {...p} id={id} />;
}

type Item = [string, J.Job];
const Cover = ({ id, j, big }: { id: string; j: J.Job; big?: boolean }) => <Poster cover={j.img ? "photo" : ebruFor(id)} photo={j.img} big={big} />;

export function Tiles({ c, s, go, list }: Props & { list: Item[] }) {
  return (
    <div class="shop">
      {list.map(([id, j]) => (
        <button type="button" class="card" key={id} onClick={() => go("jobs", id)}>
          <Cover id={id} j={j} />
          <span class="shop-text">
            <strong>{j.title}</strong>
            <span>{j.price}</span>
            <small>{j.sent ? audience(s, j) : nameOf(c, s, j.from, j.groups[0])}{j.refs.length > 0 && ` · ${j.refs.length} referans`}</small>
          </span>
        </button>
      ))}
    </div>
  );
}
function audience(s: S.State, j: J.Job) {
  const names = [j.fans && "Takipçilerin", ...j.groups.map((g) => S.get(s.groups, g)?.name)].filter(Boolean);
  return names.length ? names.join(", ") : "Kimse görmüyor";
}

const STAGE: Record<J.Stage, [selling: string, buying: string]> = {
  asked: ["Teklifini bekliyor", "Teklif bekleniyor"], offered: ["Yanıtı bekleniyor", "Teklif geldi"], working: ["İş sende", "İş yapılıyor"],
  given: ["Onay bekleniyor", "Onayını bekliyor"], done: ["Tamamlandı", "Tamamlandı"], ended: ["İptal edildi", "İptal edildi"],
};
const stageText = (o: J.Order, d: J.Deal) => STAGE[d.stage][o.selling ? 0 : 1];
const peerName = (s: S.State, o: J.Order) => S.get(s.contacts, o.peer)?.name || o.name;

function Orders({ s, go, list }: Pick<Props, "s" | "go"> & { list: [string, J.Order, J.Deal][] }) {
  return list.map(([id, o, d]) => {
    const n = J.freshSteps(s, id);
    return (
      <button type="button" class="person" key={id} onClick={() => go("jobs", `deal.${id}`)}>
        <Avatar id={o.peer} name={peerName(s, o)} />
        <span class="grow"><strong>{o.title}</strong><small>{peerName(s, o)} · {stageText(o, d)}</small></span>
        {n > 0 && <span class="badge" aria-label={`${n} yeni`}>{n}</span>}
      </button>
    );
  });
}

function Jobs(p: Props) {
  const { c, s, go } = p;
  const [find, setFind] = useState("");
  const all = J.shelf(s);
  const own = J.ownJobs(s);
  const orders = S.live(s.orders).sort((a, b) => b[1].ts - a[1].ts).map(([id, o]) => [id, o, J.dealOf(s, id)] as [string, J.Order, J.Deal]);
  const open = orders.filter(([, , d]) => J.isOpen(d));
  const past = orders.filter(([, , d]) => !J.isOpen(d));
  const q = plainName(find);
  const list = q ? all.filter(([, j]) => plainName(`${j.title} ${j.text} ${nameOf(c, s, j.from, j.groups[0])}`).includes(q)) : all;
  return (
    <>
      <Page title="İşler"><button type="button" class="primary push" onClick={() => go("jobs", "new")}>İş koy</button></Page>
      {!all.length && !own.length && !orders.length && (
        <div class="empty">
          <h2>Tanıdıkların arasında iş yap</h2>
          <p>Çizim, tamir, ders, yemek, yazılım: yaptığın işi vitrine koy. Yalnızca takipçilerin ve seçtiğin gruplar görür.</p>
          <p>Komisyon yok, puanlama yok. Ödemeyi aranızda yaparsınız.</p>
          <button type="button" class="primary" onClick={() => go("jobs", "new")}>İlk işini koy</button>
        </div>
      )}
      {open.length > 0 && <section class="list"><h2>Süren işler</h2><Orders s={s} go={go} list={open} /></section>}
      {all.length > 0 && (
        <>
          <h2 class="heading">Vitrindekiler</h2>
          {all.length > 6 && <input type="search" aria-label="Vitrinde ara" placeholder="Ne lazım?" value={find} onInput={(e) => setFind(e.currentTarget.value)} />}
          <Tiles {...p} list={list} />
          {!list.length && <p class="empty">Vitrinde böyle bir iş yok. Akışta paylaşıp takipçilerine sorabilirsin.</p>}
        </>
      )}
      {own.length > 0 && <><h2 class="heading">Senin vitrinin</h2><Tiles {...p} list={own} /></>}
      {past.length > 0 && (
        <details class="list">
          <summary>Biten işler ({past.length})<Icon name="next" /></summary>
          <Orders s={s} go={go} list={past} />
        </details>
      )}
    </>
  );
}

/** Tek kişinin ya da grubun vitrini. */
function Shelf(p: Props & { page: "of" | "in"; id: string }) {
  const { c, s, page, id } = p;
  const list = J.shelf(s).filter(([, j]) => (page === "of" ? j.from === id : j.groups.includes(id)));
  return (
    <>
      <Page title={page === "of" ? `${nameOf(c, s, id)}: vitrin` : `${S.get(s.groups, id)?.name ?? "Grup"}: işler`} onBack={() => p.back("jobs")} />
      {list.length ? <Tiles {...p} list={list} /> : <p class="empty">Vitrin şu an boş.</p>}
    </>
  );
}

/* ---------- İşin sayfası ---------- */

function JobPage(p: Props & { id: string }) {
  const { c, s, go, swap, back, visit, id } = p;
  const j = S.get(s.jobs, id);
  const [open, setOpen] = useState<"ask" | "drop" | "more" | "block">();
  if (!j || (!j.sent && !J.canSee(s, j)))
    return (
      <>
        <Page title="Vitrin" onBack={() => back("jobs")} />
        <div class="empty"><h2>Bu iş artık vitrinde değil</h2></div>
      </>
    );
  const own = !!j.sent;
  const name = nameOf(c, s, j.from, j.groups[0]);
  const contact = S.get(s.contacts, j.from);
  const close = () => setOpen(undefined);
  const myGroups = j.groups.filter((g) => S.get(s.groups, g)?.status === "owner");
  return (
    <>
      <Page title={own ? "Senin vitrinin" : "Vitrin"} onBack={() => back("jobs")}>
        {!own && <button type="button" class="round push" aria-label="Seçenekler" onClick={() => setOpen("more")}><Icon name="more" /></button>}
      </Page>
      <article class="card">
        <Cover id={id} j={j} big />
        <div class="job-text">
          <h2>{j.title}</h2>
          <p><span class="price">{j.price}</span><small>{deliveryText(j.days)}</small></p>
          {j.text && <p><Rich text={j.text} /></p>}
        </div>
      </article>
      {own ? (
        <section class="panel">
          <p class="fact"><strong>Kimler görüyor</strong><span class="meta">{audience(s, j)}</span></p>
          <div class="row">
            <button type="button" class="primary" onClick={() => go("jobs", `edit.${id}`)}>Düzenle</button>
            <button type="button" class="danger" onClick={() => setOpen("drop")}>Vitrinden kaldır</button>
          </div>
        </section>
      ) : (
        <section class="panel">
          <div class="person">
            <Avatar id={j.from} name={name} />
            <span class="grow">
              <Name s={s} visit={visit} who={{ id: j.from, name }} />
              <small>{contact?.follow === "on" ? `Takiptesin · ${S.get(s.prefs, j.from)?.verified ? "kimliği doğrulandı" : "kimliği doğrulanmadı"}` : `${S.get(s.groups, j.groups.find((g) => S.get(s.groups, g)) ?? "")?.name} grubundan`}</small>
            </span>
          </div>
          <button type="button" class="primary" onClick={() => setOpen("ask")}>Bu işi iste</button>
          <p class="meta">İstemek ücretsizdir, teklifi kabul edene kadar bir söz vermiş olmazsın. Ödeme aranızda olur; Perde para tutmaz, pay almaz.</p>
        </section>
      )}
      {j.refs.length > 0 && <Refs c={c} s={s} refs={j.refs} />}
      {open === "ask" && <Ask {...p} id={id} name={name} onClose={close} />}
      {open === "drop" && (
        <Confirm title="Vitrinden kaldırılsın mı?" action="Kaldır" onClose={close} body="Kimse yeni istek gönderemez. Süren işlerin etkilenmez."
          onConfirm={async () => {
            await c.mutate((st) => J.dropJob(st, id));
            await c.deleteImage(j.img);
            swap("jobs");
          }} />
      )}
      {open === "more" && (
        <Modal title={j.title} onClose={close}>
          <div class="stack">
            {myGroups.map((g) => <button type="button" key={g} onClick={() => void c.mutate((st, k) => J.dropFromGroup(st, k, id, g)).then(() => swap("jobs"), () => {})}>{S.get(s.groups, g)!.name} grubundan kaldır</button>)}
            <button type="button" class="danger" onClick={() => setOpen("block")}>{name} kişisini engelle</button>
            <button type="button" class="quiet" onClick={close}>Vazgeç</button>
          </div>
        </Modal>
      )}
      {open === "block" && <Block c={c} s={s} id={j.from} name={name} onClose={close} />}
    </>
  );
}

/** Referansı yazanı tanıyorsan adını görürsün; tanımıyorsan ad verilmez. */
function Refs({ c, s, refs }: { c: Client; s: S.State; refs: J.Ref[] }) {
  const known = (r: J.Ref) => (r.by === c.keys.id ? "Sen" : S.get(s.contacts, r.by)?.name || S.live(s.groups).map(([, g]) => g.members.find((m) => m.sign === r.by)?.name).find(Boolean));
  const list = refs.map((r) => ({ r, who: known(r) })).sort((a, b) => Number(!!b.who) - Number(!!a.who) || b.r.at - a.r.at);
  return (
    <section class="panel">
      <h2>Referanslar</h2>
      {list.map(({ r, who }) => (
        <blockquote key={r.sig}>
          <p><Rich text={r.text} /></p>
          <small>{who ?? "Tanımadığın biri"} · {r.title}</small>
        </blockquote>
      ))}
      <p class="meta">Yazanlar imzalar, satan kişi değiştiremez. Yalnızca tanıdıklarının adı görünür; tanımadıklarına tek başına güvenme.</p>
    </section>
  );
}

function Ask({ c, swap, id, name, onClose }: Props & { id: string; name: string; onClose: () => void }) {
  const [text, setText] = useState("");
  const t = useTask();
  return (
    <Modal title="Bu işi iste" onClose={onClose}>
      <form onSubmit={(e) => {
        e.preventDefault();
        void t.run(async () => swap("jobs", `deal.${await c.mutate((st) => J.askFor(st, id, text))}`));
      }}>
        <label>
          Ne istiyorsun
          <textarea rows={4} required maxLength={J.MAX_WORK} placeholder="Neyi, nasıl, ne zamana kadar" value={text} onInput={(e) => setText(e.currentTarget.value)} />
          <small>Yalnızca {name} görür ve sana bir teklif hazırlar.</small>
        </label>
        <ErrorLine text={t.error} />
        <div class="stack">
          <button class="primary" disabled={t.busy}>İsteği gönder</button>
          <button type="button" class="quiet" onClick={onClose}>Vazgeç</button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- Vitrine koyma ---------- */

const DAYS: [number, string][] = [[0, "Konuşulur"], [1, "1 gün"], [2, "2 gün"], [3, "3 gün"], [7, "1 hafta"], [14, "2 hafta"], [30, "1 ay"], [60, "2 ay"]];

function JobForm({ c, s, swap, back: leave, id }: Props & { id?: string }) {
  const old = id ? S.get(s.jobs, id) : undefined;
  const [title, setTitle] = useState(old?.title ?? "");
  const [text, setText] = useState(old?.text ?? "");
  const [price, setPrice] = useState(old?.price ?? "");
  const [days, setDays] = useState(old?.days ?? 7);
  const [fans, setFans] = useState(old?.fans ?? true);
  const [groups, setGroups] = useState(old?.groups ?? []);
  const [draft, setDraft] = useDraft();
  const [img, setImg] = useState(old?.img);
  const file = useRef<HTMLInputElement>(null);
  const t = useTask();
  // Yalnızca sahibinin paylaştığı grupta üyenin işi kimseye ulaşmaz.
  const open = S.live(s.groups).filter(([, g]) => g.status === "owner" || (g.status === "member" && !g.solo));
  const back = () => leave("jobs", id);
  return (
    <>
      <Page title={old ? "İşi düzenle" : "Vitrine iş koy"} onBack={back} />
      <form class="flow" onSubmit={(e) => {
        e.preventDefault();
        void t.run(async () => {
          const photo = draft ? await c.uploadImage(draft.bytes, draft.w, draft.h, 0) : img;
          const saved = await c.mutate((st, k) => J.saveJob(st, k, { title, text, price, days, fans, groups: groups.filter((g) => open.some(([o]) => o === g)), img: photo }, id));
          if (old?.img && old.img.id !== photo?.id) await c.deleteImage(old.img);
          if (old) back();
          else swap("jobs", saved);
        });
      }}>
        <section class="panel">
          <label>Ne yapıyorsun<input required maxLength={J.MAX_TITLE} placeholder="Logo tasarımı" value={title} onInput={(e) => setTitle(e.currentTarget.value)} /></label>
          <label>
            Anlat
            <textarea rows={4} maxLength={J.MAX_WORK} placeholder="Ücrete neler dahil, neler değil, nasıl çalışırsın" value={text} onInput={(e) => setText(e.currentTarget.value)} />
          </label>
          <label>Ücret<input required maxLength={J.MAX_PRICE} placeholder="3.000 TL ya da saati 400 TL" value={price} onInput={(e) => setPrice(e.currentTarget.value)} /></label>
          <label>
            Ne kadarda teslim edersin
            <select value={String(days)} onChange={(e) => setDays(Number(e.currentTarget.value))}>
              {DAYS.map(([d, l]) => <option key={d} value={String(d)}>{l}</option>)}
            </select>
          </label>
        </section>
        <section class="panel">
          <h2>Fotoğraf</h2>
          {draft ? <DraftView draft={draft} onChange={setDraft}><button type="button" class="quiet" onClick={() => setDraft()}>Kaldır</button></DraftView>
            : img ? <><Poster cover="photo" photo={img} big /><div class="row"><button type="button" onClick={() => file.current?.click()}>Değiştir</button><button type="button" class="quiet" onClick={() => setImg(undefined)}>Kaldır</button></div></>
            : <button type="button" class="wide" onClick={() => file.current?.click()}><Icon name="image" />Yaptığın işten bir fotoğraf ekle</button>}
          <FileInput input={file} onFile={(f) => void t.run(async () => setDraft(await prepareImage(f)))} />
          {!draft && !img && <p class="meta">Eklemezsen işine özel bir ebru çizilir.</p>}
        </section>
        <fieldset class="panel choices">
          <legend>Kimler görsün</legend>
          <label class="check"><input type="checkbox" checked={fans} onChange={(e) => setFans(e.currentTarget.checked)} />Takipçilerim</label>
          {open.map(([g, x]) => (
            <label class="check" key={g}>
              <input type="checkbox" checked={groups.includes(g)} onChange={(e) => setGroups(e.currentTarget.checked ? [...groups, g] : groups.filter((y) => y !== g))} />
              {x.name} grubu
            </label>
          ))}
        </fieldset>
        <p class="note">Ödemeyi müşterinle aranızda yaparsınız; Perde para tutmaz, pay almaz. Vergi ve fatura sana aittir.</p>
        <ErrorLine text={t.error} />
        <div class="stack">
          <button class="primary" disabled={t.busy}>{t.busy ? "Kaydediliyor…" : old ? "Değişiklikleri kaydet" : "Vitrine koy"}</button>
          <button type="button" class="quiet" onClick={back}>Vazgeç</button>
        </div>
      </form>
    </>
  );
}

/* ---------- Süren iş ---------- */

/** Adımın başlığı; düz mesajda başlık yoktur. */
const LABEL: Partial<Record<J.StepKind, string>> = {
  ask: "İş isteği", yes: "Teklif kabul edildi", no: "Teklif kabul edilmedi", got: "Ödeme alındı", give: "İş teslim edildi", fix: "Düzeltme isteği",
  done: "İş onaylandı", end: "İş iptal edildi", ref: "Referans", paid: "Ödeme bildirildi",
};
const STEPS = ["İstek", "Anlaşma", "Teslim", "Onay"];
const REACHED: Record<J.Stage, number> = { asked: 1, offered: 1, working: 2, given: 3, done: 4, ended: 0 };

interface Prompt {
  t: J.StepKind;
  title: string;
  label: string;
  hint?: string;
  action: string;
  re?: string;
  optional?: boolean;
  photo?: boolean;
  rows?: number;
  note?: string;
}

function OrderPage(p: Props & { id: string }) {
  const { c, s, go, swap, back, visit, id } = p;
  const o = S.get(s.orders, id);
  const [text, setText] = useState("");
  const [ask, setAsk] = useState<Prompt>();
  const [open, setOpen] = useState<"offer" | "accept" | "forget" | "more" | "block">();
  const [draft, setDraft] = useDraft();
  const file = useRef<HTMLInputElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const t = useTask();
  const d = J.dealOf(s, id);
  const n = J.freshSteps(s, id);
  useEffect(() => end.current?.scrollIntoView({ block: "end" }), [d.steps.length]);
  useEffect(() => {
    if (n && !document.hidden) void c.tweak((st) => S.markSeen(st, id)).catch(() => {});
  }, [n]);
  if (!o)
    return (
      <>
        <Page title="İş" onBack={() => back("jobs")} />
        <div class="empty"><h2>Bu iş artık listende değil</h2></div>
      </>
    );
  const name = peerName(s, o);
  const close = () => (setOpen(undefined), setAsk(undefined));
  const step = (kind: J.StepKind, x?: Parameters<typeof J.addStep>[4]) => t.run(() => c.mutate((st, k) => J.addStep(st, k, id, kind, x)));
  const terms = (d.stage === "offered" ? d.offer : (d.agreed ?? d.offer))?.[1].terms;
  const cancel: Prompt = { t: "end", title: "İş iptal edilsin mi?", label: "Nedeni", optional: true, action: "İşi iptal et", note: d.agreed ? "Ödenen para varsa iadesini aranızda konuşursunuz." : undefined };
  const main = (label: string, onClick: () => void, primary = true) => <button type="button" class={primary ? "primary" : ""} disabled={t.busy} onClick={onClick}>{label}</button>;
  const actions = o.selling
    ? [
        d.paid && main(`${d.paid[1].text}: aldım`, () => void step("got", { re: d.paid![0] })),
        d.stage === "asked" && main("Teklif hazırla", () => setOpen("offer")),
        d.stage === "working" && main("İşi teslim et", () => setAsk({ t: "give", title: "İşi teslim et", label: "Not ya da bağlantı", optional: true, photo: true, rows: 3, action: "Teslim et" }), !d.paid),
        (d.stage === "offered" || d.stage === "working") && main("Teklifi değiştir", () => setOpen("offer"), false),
        d.ref && main(d.ref[1].shown ? "Referansı vitrinden kaldır" : "Referansı vitrinimde göster", () => void t.run(() => c.mutate((st) => J.showRef(st, d.ref![0], !d.ref![1].shown))), !d.ref[1].shown),
      ]
    : [
        d.stage === "offered" && main("Kabul et", () => setOpen("accept")),
        d.stage === "offered" && main("Kabul etme", () => setAsk({ t: "no", re: d.offer![0], title: "Teklifi kabul etme", label: "Neyi değiştirsin", optional: true, action: "Gönder", hint: d.agreed ? "Önceki anlaşmanız geçerli kalır." : `${name} yeni bir teklif hazırlayabilir.` }), false),
        d.stage === "given" && main("Onayla", () => void step("done", { re: d.give![0] })),
        d.stage === "given" && main("Düzeltme iste", () => setAsk({ t: "fix", re: d.give![0], title: "Düzeltme iste", label: "Ne değişsin", photo: true, rows: 3, action: "Gönder" }), false),
        d.stage === "done" && !d.ref && main("Referans yaz", () => setAsk({
          t: "ref", title: "Referans yaz", label: "Nasıldı", rows: 3, action: "İmzala ve gönder",
          hint: `${name} yazdığını değiştiremez. Vitrininde gösterirse seni tanıyanlar adını görür, tanımayanlar görmez.`,
        })),
        d.agreed && d.stage !== "ended" && !d.paid && main("Ödeme bildir", () => setAsk({
          t: "paid", title: "Ödeme bildir", label: "Ne kadar gönderdin", action: "Bildir", hint: `Parayı önce ${name} kişisine kendin gönder. Buradan para gitmez.`,
        }), false),
      ];
  return (
    <div class="chat deal">
      <header>
        <Back onClick={() => back("jobs")} />
        <div class="who grow"><h1>{o.title}</h1><small>{name} · {stageText(o, d)}</small></div>
        <button type="button" class="round" aria-label="İş seçenekleri" onClick={() => setOpen("more")}><Icon name="more" /></button>
      </header>
      <section class="card deal-card">
        {d.stage !== "ended" && <ol class="track">{STEPS.map((x, i) => <li key={x} class={i < REACHED[d.stage] ? "on" : ""} aria-current={i === REACHED[d.stage] - 1 ? "step" : undefined}>{x}</li>)}</ol>}
        {terms && (
          <details open={d.stage === "offered"} key={`${d.offer?.[0]}${d.stage === "offered"}`}>
            <summary><span class="grow"><strong>{d.stage === "offered" ? "Teklif" : "Anlaşma"}: {terms.price}</strong><small>{terms.due && `${dueText(terms.due)} · `}{PLAN[terms.plan]} ödenir</small></span><Icon name="next" /></summary>
            <dl>
              <dt>Yapılacak iş</dt><dd><Rich text={terms.work} /></dd>
              <dt>Teslim</dt><dd>{dueText(terms.due)}</dd>
              <dt>Ödeme</dt><dd>{PLAN[terms.plan]}</dd>
              <dt>Düzeltme</dt><dd>{terms.fixes ? `${terms.fixes} kez ücretsiz` : "Konuşulmadı"}</dd>
              {terms.how && <><dt>Nereye</dt><dd>{terms.how}</dd></>}
            </dl>
            {terms.how && !o.selling && <CopyButton text={terms.how} label="Ödeme bilgisini kopyala" />}
          </details>
        )}
        {d.stage === "offered" && d.agreed && <p class="meta">Bu bir değişiklik önerisi. Kabul edilmezse {d.agreed[1].terms!.price} tutarındaki anlaşma sürer.</p>}
        {o.selling && d.paid && <p class="meta">Dekont sahte olabilir. Parayı hesabında görmeden “aldım” deme.</p>}
      </section>
      <div class="bubbles" role="log">
        {d.steps.map(([sid, x]) => (
          <div key={sid} class={`bubble ${x.mine ? "mine" : ""}`}>
            {(x.terms || LABEL[x.t]) && <strong class="step">{x.terms ? `Teklif: ${x.terms.price}` : LABEL[x.t]}</strong>}
            {x.img && <Photo img={x.img} />}
            {x.text && <Rich text={x.text} />}
            <small class="stamp">{ago(x.ts)}</small>
          </div>
        ))}
        <div ref={end} />
      </div>
      <div class="deal-foot">
        <ErrorLine text={t.error} />
        {actions.some(Boolean) && <div class="row">{actions}</div>}
        {d.stage !== "ended" && (
          <form class="inline" onSubmit={(e) => {
            e.preventDefault();
            void step("say", { text }).then((ok) => ok && setText(""));
          }}>
            <button type="button" class="round" aria-label="Fotoğraf gönder" onClick={() => file.current?.click()}><Icon name="image" /></button>
            <input aria-label="Mesaj" placeholder={`${name} kişisine yaz`} autocomplete="off" maxLength={S.MAX_TEXT} value={text} onInput={(e) => setText(e.currentTarget.value)} />
            <button class="primary" disabled={!text.trim() || t.busy}>Gönder</button>
          </form>
        )}
      </div>
      <FileInput input={file} onFile={(f) => void t.run(async () => (setDraft(await prepareImage(f)), setAsk({ t: "say", title: "Fotoğraf gönder", label: "Açıklama", optional: true, photo: true, action: "Gönder" })))} />
      {ask && <StepDialog c={c} id={id} ask={ask} draft={draft} setDraft={setDraft} onClose={() => (setDraft(), close())} />}
      {open === "offer" && <OfferDialog c={c} s={s} id={id} o={o} last={d.offer?.[1].terms} name={name} onClose={close} />}
      {open === "accept" && (
        <Confirm
          good title="Teklif kabul edilsin mi?" action="Kabul et" onClose={close}
          body={`${terms!.price}, ${PLAN[terms!.plan].toLocaleLowerCase("tr")} ödenir. Perde parayı tutmaz ve geri alamaz.${terms!.plan !== "after" && !S.get(s.prefs, o.peer)?.verified ? ` ${name} kişisinin kimliğini doğrulamadın; tanımıyorsan işin başında para gönderme.` : ""}`}
          onConfirm={() => c.mutate((st, k) => J.addStep(st, k, id, "yes", { re: d.offer![0] }))}
        />
      )}
      {open === "more" && (
        <Modal title={o.title} onClose={close}>
          <div class="stack">
            {S.get(s.jobs, o.job) && <button type="button" onClick={() => go("jobs", o.job)}>İlanı aç</button>}
            <button type="button" onClick={() => visit({ id: o.peer, name })}>{name}: profiline bak</button>
            {J.isOpen(d) && <button type="button" class="danger" onClick={() => (setOpen(undefined), setAsk(cancel))}>İşi iptal et</button>}
            {!J.isOpen(d) && <button type="button" onClick={() => setOpen("forget")}>Kaydı sil</button>}
            <button type="button" class="danger" onClick={() => setOpen("block")}>{name} kişisini engelle</button>
            <button type="button" class="quiet" onClick={close}>Kapat</button>
          </div>
        </Modal>
      )}
      {open === "forget" && (
        <Confirm title="Kayıt silinsin mi?" action="Kaydı sil" onClose={close} body={`Konuşma ve anlaşma senden silinir, gönderdiğin fotoğraflar kalkar. ${name} kendi kaydını saklayabilir.`}
          onConfirm={async () => {
            const photos = d.steps.map(([, x]) => x.img);
            await c.mutate((st, k) => J.dropOrder(st, k, id));
            for (const img of photos) await c.deleteImage(img);
            swap("jobs");
          }} />
      )}
      {open === "block" && <Block c={c} s={s} id={o.peer} name={name} onClose={close} />}
    </div>
  );
}

/** Kısa bir metinle, istenirse fotoğrafla atılan adımlar. */
function StepDialog({ c, id, ask, draft, setDraft, onClose }: {
  c: Client; id: string; ask: Prompt; draft: ReturnType<typeof useDraft>[0]; setDraft: ReturnType<typeof useDraft>[1]; onClose: () => void;
}) {
  const [text, setText] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const t = useTask();
  const field = { "aria-label": ask.label, required: !ask.optional, maxLength: J.MAX_WORK, value: text };
  return (
    <Modal title={ask.title} onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        const ok = await t.run(async () => {
          const img = draft && (await c.uploadImage(draft.bytes, draft.w, draft.h, PHOTO_DAYS));
          await c.mutate((st, k) => J.addStep(st, k, id, ask.t, { text, img, re: ask.re }));
        });
        if (ok) onClose();
      }}>
        {draft && <DraftView draft={draft} onChange={setDraft} />}
        <label>
          {ask.label}{ask.optional && " (istersen)"}
          {ask.rows ? <textarea rows={ask.rows} {...field} onInput={(e) => setText(e.currentTarget.value)} /> : <input {...field} onInput={(e) => setText(e.currentTarget.value)} />}
          {ask.hint && <small>{ask.hint}</small>}
        </label>
        {ask.photo && !draft && <button type="button" class="wide" onClick={() => file.current?.click()}><Icon name="image" />Fotoğraf ekle</button>}
        <FileInput input={file} onFile={(f) => void t.run(async () => setDraft(await prepareImage(f)))} />
        {ask.note && <p class="meta">{ask.note}</p>}
        <ErrorLine text={t.error} />
        <div class="stack">
          <button class={ask.t === "end" ? "danger" : "primary"} disabled={t.busy}>{t.busy ? "Gönderiliyor…" : ask.action}</button>
          <button type="button" class="quiet" onClick={onClose}>Vazgeç</button>
        </div>
      </form>
    </Modal>
  );
}

const isoDay = (days: number) => new Date(Date.now() + days * S.DAY).toISOString().slice(0, 10);

function OfferDialog({ c, s, id, o, last, name, onClose }: { c: Client; s: S.State; id: string; o: J.Order; last?: J.Terms; name: string; onClose: () => void }) {
  const job = S.get(s.jobs, o.job);
  const [x, set] = useState<J.Terms>(last ?? { work: job ? `${job.title}${job.text ? `. ${job.text}` : ""}` : o.title, price: job?.price ?? "", due: job?.days ? isoDay(job.days) : "", plan: "half", fixes: 1, how: "" });
  const t = useTask();
  const put = (patch: Partial<J.Terms>) => set({ ...x, ...patch });
  return (
    <Modal title={last ? "Teklifi değiştir" : "Teklif hazırla"} onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        if (await t.run(() => c.mutate((st, k) => J.addStep(st, k, id, "offer", { terms: x })))) onClose();
      }}>
        <label>
          Yapılacak iş
          <textarea rows={4} required maxLength={J.MAX_WORK} value={x.work} onInput={(e) => put({ work: e.currentTarget.value })} />
          <small>Ne teslim edeceğini ve neyin dahil olmadığını yaz. Anlaşmazlıkların çoğu buradan çıkar.</small>
        </label>
        <label>Ücret<input required maxLength={J.MAX_PRICE} value={x.price} onInput={(e) => put({ price: e.currentTarget.value })} /></label>
        <Segments legend="Ne zaman ödensin" value={x.plan} options={[["after", "Teslimde"], ["half", "Yarısı başta"], ["before", "Tamamı başta"]]} onChange={(plan) => put({ plan })} />
        <div class="pair">
          <label>Teslim günü<input type="date" min={isoDay(0)} value={x.due} onInput={(e) => put({ due: e.currentTarget.value })} /></label>
          <label>
            Ücretsiz düzeltme
            <select value={String(x.fixes)} onChange={(e) => put({ fixes: Number(e.currentTarget.value) })}>
              {[0, 1, 2, 3, 5].map((n) => <option key={n} value={String(n)}>{n ? `${n} kez` : "Yok"}</option>)}
            </select>
          </label>
        </div>
        <label>
          Nereye ödesin
          <input maxLength={200} autocomplete="off" placeholder="IBAN ve ad soyad, ya da elden" value={x.how} onInput={(e) => put({ how: e.currentTarget.value })} />
          <small>Yalnızca {name} görür.</small>
        </label>
        <ErrorLine text={t.error} />
        <div class="stack">
          <button class="primary" disabled={t.busy}>Teklifi gönder</button>
          <button type="button" class="quiet" onClick={onClose}>Vazgeç</button>
        </div>
      </form>
    </Modal>
  );
}
