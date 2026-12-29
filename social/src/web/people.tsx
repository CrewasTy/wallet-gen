// Kişiler: takipçiler, takip edilenler, çemberler ve kişi ekleme.
import { useState } from "preact/hooks";
import { decodeInvite, decodeProfile, newId } from "../crypto";
import * as F from "../follow";
import * as S from "../state";
import { plainName } from "../text";
import type { Props } from "./app";
import { link } from "./link";
import { Requests } from "./news";
import { FollowButton } from "./person";
import { DropFan, Invite } from "./profile";
import { Avatar, ErrorLine, Icon, Modal, Page, Segments, useTask } from "./ui";

/** Bölümün sayfaları: takipçiler, `follows` ve `add`. */
export function People(p: Props & { id?: string }) {
  return p.id === "add" ? <AddPerson {...p} /> : <Lists {...p} what={p.id === "follows" ? "follows" : "fans"} />;
}

function Lists(p: Props & { what: "fans" | "follows" }) {
  const { c, s, go, swap, visit, back, what } = p;
  const [find, setFind] = useState("");
  const [out, setOut] = useState<string>();
  const [circle, setCircle] = useState<string>();
  const fans = F.fans(s);
  const sent = S.live(s.contacts).filter(([, x]) => x.follow === "asked");
  const follows = F.follows(s);
  const q = plainName(find);
  const all = what === "fans" ? fans : [...sent, ...follows];
  const list = all.filter(([, x]) => plainName(x.name).includes(q)).sort((a, b) => Number(!b[1].name) - Number(!a[1].name) || a[1].name.localeCompare(b[1].name, "tr"));
  const link = (id: string, x: S.Contact) =>
    F.isFriend(x) ? "Arkadaşsınız" : what === "follows" ? (x.follow === "asked" ? (x.name ? "Yanıt bekleniyor" : `Kod: ${id.slice(0, 8)}`) : "Seni takip etmiyor")
      : F.namesake(s, id, x.name) ? "Aynı adda bir tanıdığın var" : x.follow === "asked" ? "İsteğin yanıt bekliyor" : "";
  return (
    <>
      <Page title="Kişiler" onBack={() => back("profile")}><button type="button" class="primary push" onClick={() => go("people", "add")}>Kişi ekle</button></Page>
      <Requests {...p} />
      <Segments bare legend="Hangi liste" value={what} options={[["fans", `Takipçiler ${fans.length}`], ["follows", `Takip ${follows.length}`]]} onChange={(x) => swap("people", x)} />
      <section class="list">
        {all.length > 8 && <input type="search" aria-label="Kişilerde ara" placeholder="Ara" value={find} onInput={(e) => setFind(e.currentTarget.value)} />}
        {list.map(([id, x]) => {
          const name = x.name || "Yanıt bekleniyor";
          return (
            <div class="person" key={id}>
              <button type="button" class="person plain grow" onClick={() => visit({ id, name: x.name })}>
                <Avatar id={id} name={name} /><span class="grow"><strong>{name}</strong><small>{link(id, x)}{S.get(s.prefs, id)?.verified && " · Doğrulandı"}</small></span>
              </button>
              {what === "follows" || !x.follow ? <FollowButton c={c} s={s} id={id} name={x.name || "Bu kişi"} short /> : null}
              {what === "fans" && <button type="button" class="round" aria-label={`${x.name} takipçilerimden çıkar`} onClick={() => setOut(id)}><Icon name="close" /></button>}
            </div>
          );
        })}
        {!list.length && <p class="meta">{q ? "Bu adda kimse yok." : what === "fans" ? "Henüz takipçin yok. Bağlantını gönder, isteyen seni takip etsin." : "Henüz kimseyi takip etmiyorsun."}</p>}
      </section>
      <p class="end">Birbirini takip eden iki kişi arkadaş olur ve mesajlaşabilir. Listelerini kimin göreceğini <button type="button" class="link" onClick={() => go("settings", "privacy")}>gizlilik ayarlarından</button> seçersin.</p>

      <section class="list">
        <h2>Çemberler</h2>
        <p class="meta">Paylaşımı yalnızca bir çembere gönderebilirsin. Çemberleri ve kimlerin içinde olduğunu senden başka kimse görmez.</p>
        {S.live(s.circles).map(([id, x]) => (
          <button type="button" class="person" key={id} onClick={() => setCircle(id)}>
            <span class="grow"><strong>{x.name}</strong><small>{x.members.length} kişi</small></span><Icon name="next" />
          </button>
        ))}
        <button type="button" onClick={() => setCircle(newId())}>Yeni çember</button>
      </section>
      {out && S.get(s.contacts, out) && <DropFan c={c} id={out} name={S.get(s.contacts, out)!.name} onClose={() => setOut(undefined)} />}
      {circle && <CircleEditor c={c} s={s} id={circle} onClose={() => setCircle(undefined)} />}
    </>
  );
}

function AddPerson({ c, s, visit, back }: Props) {
  const [code, setCode] = useState(() => link.use("ekle"));
  const [both, setBoth] = useState(true);
  const [done, setDone] = useState(false);
  const t = useTask();
  return (
    <>
      <Page title="Kişi ekle" onBack={() => back("people")} />
      <form
        class="panel"
        onSubmit={(e) => {
          e.preventDefault();
          setDone(false);
          void t.run(async () => {
            if (code.includes("profil=")) {
              const { sign, page } = decodeProfile(code);
              return visit({ id: sign, name: "", page });
            }
            const card = /^[+\d\s().-]+$/.test(code) ? await c.findByPhone(code) : decodeInvite(code);
            await c.mutate((st, k) => {
              F.follow(st, k, card, { welcome: both });
              if (both) F.approve(st, card.sign);
            });
            setDone(true);
            setCode("");
          });
        }}
      >
        <h2>Birini takip et</h2>
        <label>
          Bağlantısı ya da telefon numarası
          <input autocomplete="off" placeholder="+90 532 123 45 67" value={code} onInput={(e) => setCode(e.currentTarget.value)} />
          <small>Numarayla yalnızca buna izin verenler bulunur.</small>
        </label>
        <label class="setting">
          <input type="checkbox" checked={both} onChange={(e) => setBoth(e.currentTarget.checked)} />
          <span>O da beni takip edebilsin<small>İsterse onayını beklemeden takip eder. Birbirinizi takip edince mesajlaşabilirsiniz.</small></span>
        </label>
        <ErrorLine text={t.error} />
        {done && <p class="note" role="status">İstek gönderildi. Onaylanınca paylaşımları akışında görünür.</p>}
        <button class="primary" disabled={!code.trim() || t.busy}>{t.busy ? "Gönderiliyor…" : "İstek gönder"}</button>
      </form>
      <section class="panel">
        <h2>Seni bulsunlar</h2>
        <Invite c={c} s={s} />
      </section>
    </>
  );
}

function CircleEditor({ c, s, id, onClose }: Pick<Props, "c" | "s"> & { id: string; onClose: () => void }) {
  const old = S.get(s.circles, id);
  const [name, setName] = useState(old?.name ?? "");
  const [members, setMembers] = useState(old?.members ?? []);
  const t = useTask();
  const fans = F.fans(s).sort((a, b) => a[1].name.localeCompare(b[1].name, "tr"));
  return (
    <Modal title={old ? "Çemberi düzenle" : "Yeni çember"} onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        if (await t.run(() => c.mutate((st) => S.saveCircle(st, id, name, members)))) onClose();
      }}>
        <label>Çemberin adı<input required maxLength={S.MAX_NAME} value={name} onInput={(e) => setName(e.currentTarget.value)} /></label>
        <fieldset>
          <legend>Takipçilerinden kimler içinde</legend>
          {fans.map(([f, x]) => (
            <label class="check" key={f}>
              <input type="checkbox" checked={members.includes(f)} onChange={(e) => setMembers(e.currentTarget.checked ? [...members, f] : members.filter((m) => m !== f))} />
              {x.name}
            </label>
          ))}
          {!fans.length && <p class="meta">Önce takipçin olmalı.</p>}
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
