import { useEffect, useState } from "preact/hooks";
import type { Client } from "../client";
import * as G from "../groups";
import * as S from "../state";
import { type Asset, WalletNet, assetById, exact, loadView, parseAmount, priceText } from "../wallet";
import type { Props } from "./app";
import { Block, Composer, PostView, nameOf } from "./feed";
import { link } from "./link";
import { Avatar, Confirm, CopyButton, ErrorLine, Modal, Page, Rich, useTask } from "./ui";
import { Pay } from "./wallet-view";

const net = new WalletNet();
const ruleText = (r: G.Rule) => (r.kind === "free" ? "Ücretsiz" : r.kind === "invite" ? "Yalnızca davetle" : `Giriş ${priceText(r.price)}`);
const STATE: Record<string, string> = {
  invited: "Davet edildin", asked: "Yanıt bekleniyor", offer: "Ödeme bekliyor", paying: "Ödeme kontrol ediliyor",
};
const REASON: Record<string, string> = {
  denied: "İsteğin kabul edilmedi.", removed: "Gruptan çıkarıldın.", gone: "Grup kapatıldı.", full: "Grup dolu.",
  pay: "Ödemen doğrulanamadı. Para gönderdiysen işlem kaydıyla grubun sahibine ulaş.",
};

const waiting = (s: S.State, id: string) => S.live(s.joins).filter(([k, j]) => k.startsWith(`${id}.`) && j.status === "wait");
const reported = (s: S.State, id: string) => S.live(s.reports).filter(([, r]) => r.group === id);
/** Yanıt bekleyenler: gelen davet ya da sahibi olduğumuz grupta istek ve bildirim. */
export const todo = (s: S.State, id: string, g: G.Group) => (g.status === "invited" ? 1 : g.status === "owner" ? waiting(s, id).length + reported(s, id).length : 0);

export function Groups({ c, s, go }: Props) {
  const [code, setCode] = useState(() => link.use("grup"));
  const [make, setMake] = useState(false);
  const t = useTask();
  const list = S.live(s.groups).sort((a, b) => a[1].name.localeCompare(b[1].name, "tr"));
  return (
    <>
      <Page title="Gruplar"><button type="button" class="primary push" onClick={() => setMake(true)}>Grup kur</button></Page>
      {list.length > 0 && <section class="list">{list.map(([id, g]) => (
        <button type="button" class="person" key={id} onClick={() => go("groups", id)}>
          <Avatar id={id} name={g.name} />
          <span class="grow">
            <strong>{g.name}</strong>
            <small>{g.status === "owner" || g.status === "member" ? `${g.members.length} üye · ${ruleText(g.rule)}` : g.status === "closed" ? REASON[g.reason ?? ""] ?? "Kapandı" : STATE[g.status]}</small>
          </span>
          {todo(s, id, g) > 0 && <span class="badge" aria-label={`${todo(s, id, g)} bekleyen iş`}>{todo(s, id, g)}</span>}
        </button>
      ))}</section>}
      {!list.length && (
        <div class="empty">
          <h2>Kendi sahneni kur</h2>
          <p>Grubun ücretsiz, davetli ya da ücretli olabilir. Ücretli grupta giriş parası aracısız, doğrudan senin cüzdanına gelir.</p>
        </div>
      )}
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
      {make && <GroupForm c={c} onClose={(id) => (setMake(false), id && go("groups", id))} />}
    </>
  );
}

function GroupForm({ c, id, onClose }: { c: Client; id?: string; onClose: (id?: string) => void }) {
  const old = id ? S.get(c.state.groups, id) : undefined;
  const price = old?.rule.kind === "paid" ? old.rule.price : undefined;
  const [name, setName] = useState(old?.name ?? "");
  const [about, setAbout] = useState(old?.about ?? "");
  const [kind, setKind] = useState<G.Rule["kind"]>(old?.rule.kind ?? "free");
  const [assets, setAssets] = useState<Asset[]>([]);
  const [asset, setAsset] = useState(price?.asset ?? "");
  const [amount, setAmount] = useState(price ? exact(BigInt(price.amount), assetById(price.asset)?.decimals ?? 0) : "");
  const t = useTask();
  const view = loadView(c.keys.vault);
  useEffect(() => {
    net.assets().then((l) => {
      setAssets(l);
      setAsset((a) => a || (l.find((x) => x.symbol === "USDT") ?? l[0])?.id || "");
    }, () => {});
  }, []);
  const rule = (): G.Rule => {
    if (kind !== "paid") return { kind };
    const a = assets.find((x) => x.id === asset);
    if (!view) throw new Error("Ücret alabilmek için önce Cüzdan bölümünden bir cüzdan oluştur.");
    if (!a) throw new Error("Ödeme parası seç.");
    return { kind, price: { asset: a.id, amount: parseAmount(amount, a.decimals).toString(), address: view.addresses[a.net.address] } };
  };
  const options: [G.Rule["kind"], string, string][] = [
    ["free", "Ücretsiz", "Bağlantısı olan herkes girer."],
    ["invite", "Yalnızca davetle", "Sen davet edersin ya da gelen isteği onaylarsın."],
    ["paid", "Ücretli", "Giriş ücretini bir kez ödeyen girer."],
  ];
  return (
    <Modal title={old ? "Grubu düzenle" : "Grup kur"} onClose={() => onClose()}>
      <form onSubmit={(e) => {
        e.preventDefault();
        void t.run(async () => {
          const o = { name, about, rule: rule() };
          onClose(await c.mutate((st, k) => (id ? (G.editGroup(st, k, id, o), id) : G.createGroup(st, k, o))));
        });
      }}>
        <label>Grubun adı<input required maxLength={S.MAX_NAME} value={name} onInput={(e) => setName(e.currentTarget.value)} /></label>
        <label>Ne hakkında<textarea rows={2} maxLength={G.MAX_ABOUT} value={about} onInput={(e) => setAbout(e.currentTarget.value)} /></label>
        <fieldset class="choices">
          <legend>Nasıl girilsin</legend>
          {options.map(([k, label, hint]) => (
            <label class="setting" key={k}>
              <input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} />
              <span>{label}<small>{hint}</small></span>
            </label>
          ))}
        </fieldset>
        {kind === "paid" && (
          <>
            <div class="inline">
              <input aria-label="Giriş ücreti" inputMode="decimal" placeholder="5" value={amount} onInput={(e) => setAmount(e.currentTarget.value)} />
              <select aria-label="Para" value={asset} onChange={(e) => setAsset(e.currentTarget.value)}>
                {assets.map((a) => <option key={a.id} value={a.id}>{a.symbol} · {a.net.name}</option>)}
              </select>
            </div>
            <p class="meta">Ödeyenler cüzdan adresini ve o adresin tüm işlemlerini görebilir.</p>
          </>
        )}
        <ErrorLine text={t.error} />
        <div class="stack">
          <button class="primary" disabled={t.busy}>{old ? "Değişiklikleri kaydet" : "Grubu kur"}</button>
          <button type="button" class="quiet" onClick={() => onClose()}>Vazgeç</button>
        </div>
      </form>
    </Modal>
  );
}

export function GroupPage(p: Props & { id: string }) {
  const { c, s, go, id } = p;
  const g = S.get(s.groups, id);
  const [open, setOpen] = useState<"manage" | "members" | "leave" | "pay">();
  const t = useTask();
  if (!g)
    return (
      <>
        <Page title="Grup" onBack={() => go("groups")} />
        <p class="meta">Bu grup artık listende değil.</p>
      </>
    );
  const inside = g.status === "owner" || g.status === "member";
  const posts = S.live(s.posts).filter(([, x]) => x.group === id).sort((a, b) => b[1].ts - a[1].ts);
  const leave = open === "leave" && (
    <Confirm
      title={g.status === "owner" ? "Grup kapatılsın mı?" : inside ? "Gruptan ayrıl?" : "Listeden kaldırılsın mı?"}
      action={g.status === "owner" ? "Grubu kapat" : inside ? "Ayrıl" : "Kaldır"}
      body={g.status === "owner" ? "Grup ve paylaşımları tüm üyelerden silinir. Alınan ücretler kendiliğinden geri ödenmez." : g.rule.kind === "paid" && inside ? "Yeniden girmek için giriş ücretini tekrar ödemen gerekir." : "İstersen daha sonra bağlantısıyla yeniden katılabilirsin."}
      onClose={() => setOpen(undefined)}
      onConfirm={async () => (await c.mutate((st, k) => G.leaveGroup(st, k, id)), go("groups"))}
    />
  );
  if (!inside)
    return (
      <>
        <Page title={g.name} onBack={() => go("groups")} />
        <div class="empty">
          {g.about && <p><Rich text={g.about} /></p>}
          <h2>{g.status === "closed" ? (REASON[g.reason ?? ""] ?? "Grup kapandı.") : g.status === "offer" ? ruleText(g.rule) : STATE[g.status]}</h2>
          {g.status === "asked" && <p>Grubun sahibi uygulamayı açınca isteğin işlenir. Kapatıp sonra dönebilirsin.</p>}
          {g.status === "paying" && <p>Ödemen zincirde kesinleşip grubun sahibi uygulamayı açınca girersin.</p>}
          <ErrorLine text={t.error} />
          <div class="row">
            {g.status === "invited" && <button type="button" class="primary" disabled={t.busy} onClick={() => t.run(() => c.mutate((st, k) => G.answerInvite(st, k, id)))}>Daveti kabul et</button>}
            {g.status === "offer" && <button type="button" class="primary" onClick={() => setOpen("pay")}>Öde ve katıl</button>}
            <button type="button" class="quiet" onClick={() => setOpen("leave")}>{g.status === "closed" ? "Listeden kaldır" : "Vazgeç"}</button>
          </div>
        </div>
        {open === "pay" && g.rule.kind === "paid" && (
          <Pay
            vault={c.keys.vault} price={g.rule.price} title={`${g.name} grubuna katıl`} onClose={() => setOpen(undefined)}
            proof={{
              text: (hash) => G.payText(id, c.keys.id, hash),
              signed: (hash, sig) => c.mutate((st) => G.markPaid(st, id, hash, sig)),
              rejected: () => c.mutate((st) => G.undoPaid(st, id)),
            }}
          />
        )}
        {leave}
      </>
    );
  return (
    <>
      <Page title={g.name} onBack={() => go("groups")}>
        <button type="button" class="push" onClick={() => setOpen(g.status === "owner" ? "manage" : "members")}>{g.status === "owner" ? "Yönet" : "Üyeler"}</button>
      </Page>
      <section class="panel about">
        {g.about && <p><Rich text={g.about} /></p>}
        <p class="meta">{g.members.length} üye · {ruleText(g.rule)}</p>
      </section>
      {g.status === "owner" && <Requests c={c} s={s} id={id} />}
      {g.status === "owner" && <Reports c={c} s={s} id={id} />}
      <Composer {...p} group={id} />
      {posts.map(([pid, post]) => <PostView key={pid} {...p} id={pid} post={post} inGroup />)}
      {!posts.length && (
        <div class="empty">
          <h2>{g.status === "owner" ? "Açılışı sen yap" : "Henüz paylaşım yok"}</h2>
          <p>{g.status === "owner" ? "Grubun ne hakkında olduğunu anlatan bir paylaşım, yeni gelenlere yol gösterir." : "İlk yazan sen ol. Yeni katılanlar yalnızca katıldıktan sonrakileri görür."}</p>
        </div>
      )}
      {open === "manage" && <Manage c={c} s={s} id={id} g={g} onLeave={() => setOpen("leave")} onClose={() => setOpen(undefined)} />}
      {open === "members" && (
        <Modal title={`${g.members.length} üye`} onClose={() => setOpen(undefined)}>
          {g.members.map((m) => <div class="person" key={m.sign}><Avatar id={m.sign} name={m.name} size={32} /><span class="grow">{m.name}</span>{m.sign === g.owner && <small>Sahibi</small>}</div>)}
          <div class="stack">
            <button type="button" class="danger" onClick={() => setOpen("leave")}>Gruptan ayrıl</button>
            <button type="button" class="quiet" onClick={() => setOpen(undefined)}>Kapat</button>
          </div>
        </Modal>
      )}
      {leave}
    </>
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
        <div class="person" key={k}>
          <Avatar id={j.card.sign} name={j.name} />
          <strong class="grow">{j.name}</strong>
          <button type="button" class="quiet" disabled={t.busy} onClick={() => t.run(() => c.mutate((st) => G.rejectJoin(st, id, j.card.sign)))}>Reddet</button>
          <button type="button" class="primary" disabled={t.busy} onClick={() => t.run(() => c.mutate((st, key) => G.approveJoin(st, key, id, j.card.sign)))}>Kabul et</button>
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
              <button type="button" disabled={t.busy} onClick={() => t.run(() => c.mutate((st, k) => S.deletePost(st, k, pid, true)))}>Gruptan kaldır</button>
              {p.from !== c.keys.id && <button type="button" onClick={() => setOut(p.from)}>Kişiyi engelle</button>}
              <button type="button" class="quiet" disabled={t.busy} onClick={() => t.run(() => c.mutate((st) => G.closeReports(st, pid)))}>Yok say</button>
            </div>
          </div>
        );
      })}
      <ErrorLine text={t.error} />
      {out && <Block c={c} id={out} name={nameOf(c, s, out, id)} onClose={() => setOut(undefined)} />}
    </section>
  );
}

function Manage({ c, s, id, g, onLeave, onClose }: { c: Client; s: S.State; id: string; g: G.Group; onLeave: () => void; onClose: () => void }) {
  const [edit, setEdit] = useState(false);
  const [out, setOut] = useState<G.Member>();
  const t = useTask();
  const url = `${location.origin}/#grup=${G.groupLink(s, c.keys, id)}`;
  const total = G.earnings(s, id);
  const friends = S.friends(s).filter(([f]) => !g.members.some((m) => m.sign === f));
  if (edit) return <GroupForm c={c} id={id} onClose={() => setEdit(false)} />;
  if (out)
    return (
      <Confirm title={`${out.name} çıkarılsın mı?`} action="Gruptan çıkar" onClose={onClose}
        body={`Gruptaki yeni paylaşımları göremez.${g.rule.kind === "paid" ? " Ödediği ücret kendiliğinden geri gitmez." : g.rule.kind === "free" ? " Bağlantıyla yeniden girebilir; girmesini istemiyorsan bir paylaşımından engelle." : ""}`}
        onConfirm={() => c.mutate((st, k) => G.removeMember(st, k, id, out.sign))} />
    );
  return (
    <Modal title="Grubu yönet" onClose={onClose}>
      {g.rule.kind === "paid" && (
        <p>Kazancın: <strong>{total.length ? total.map(([a, n]) => priceText({ asset: a, amount: n.toString(), address: "" })).join(", ") : "henüz yok"}</strong></p>
      )}
      <label>Grubun bağlantısı<input readOnly value={url} onFocus={(e) => e.currentTarget.select()} /></label>
      <CopyButton text={url} label="Bağlantıyı kopyala" />
      {friends.length > 0 && (
        <section>
          <h2>Arkadaşlarını davet et</h2>
          {friends.map(([f, x]) => {
            const asked = S.get(s.joins, `${id}.${f}`)?.status === "invited";
            return (
              <div class="person" key={f}>
                <Avatar id={f} name={x.name} size={32} /><span class="grow">{x.name}</span>
                <button type="button" disabled={asked || t.busy} onClick={() => t.run(() => c.mutate((st, k) => G.inviteToGroup(st, k, id, f)))}>{asked ? "Davet edildi" : "Davet et"}</button>
              </div>
            );
          })}
          {g.rule.kind === "paid" && <p class="meta">Senin davet ettiklerin ücret ödemeden girer.</p>}
        </section>
      )}
      <section>
        <h2>{g.members.length} üye</h2>
        {g.members.map((m) => (
          <div class="person" key={m.sign}>
            <Avatar id={m.sign} name={m.name} size={32} /><span class="grow">{m.name}</span>
            {m.sign === c.keys.id ? <small>Sen</small> : <button type="button" class="quiet" onClick={() => setOut(m)}>Çıkar</button>}
          </div>
        ))}
      </section>
      <ErrorLine text={t.error} />
      <div class="stack">
        <button type="button" onClick={() => setEdit(true)}>Ad, açıklama ve giriş kuralı</button>
        <button type="button" class="danger" onClick={onLeave}>Grubu kapat</button>
        <button type="button" class="quiet" onClick={onClose}>Kapat</button>
      </div>
    </Modal>
  );
}
