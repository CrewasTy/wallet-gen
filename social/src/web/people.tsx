import { useMemo, useState } from "preact/hooks";
import type { Client } from "../client";
import { type Card, decodeInvite, encodeInvite, newId, safetyNumber } from "../crypto";
import { shelf } from "../jobs";
import * as S from "../state";
import type { Props } from "./app";
import { link } from "./link";
import { Block } from "./feed";
import { Avatar, Confirm, CopyButton, ErrorLine, Modal, Page, Qr, useTask } from "./ui";

export function People({ c, s, go, back }: Props) {
  const [code, setCode] = useState(() => link.use("ekle"));
  const [done, setDone] = useState("");
  const [open, setOpen] = useState<string>();
  const [circle, setCircle] = useState<string>();
  const [guest, setGuest] = useState<string>();
  const [ask, setAsk] = useState<"renew" | "qr">();
  const t = useTask();
  const act = useTask();
  const mine = `${location.origin}/#ekle=${encodeInvite(S.myCard(s, c.keys))}`;
  const by = (st: S.Contact["status"]) => S.live(s.contacts).filter(([, x]) => x.status === st);
  const byName = (a: [string, S.Contact], b: [string, S.Contact]) => a[1].name.localeCompare(b[1].name, "tr");
  return (
    <>
      <Page title="Kişiler" onBack={() => back("chats")} />
      {by("incoming").length > 0 && (
        <section class="list">
          <h2>Seni eklemek isteyenler</h2>
          {by("incoming").map(([id, x]) => (
            <div class="person" key={id}>
              <Avatar id={id} name={x.name} />
              <span class="grow"><strong>{x.name}</strong><small>{S.namesake(s, id, x.name) ? "Aynı adda bir arkadaşın var" : "Adı doğrulanmadı"}</small></span>
              <button type="button" class="primary" onClick={() => setGuest(id)}>İncele</button>
            </div>
          ))}
        </section>
      )}

      <section class="panel">
        <h2>Birini davet et</h2>
        <p>Bağlantını güvendiğin bir kanaldan gönder. Bağlantıyı alan herkes sana istek gönderebilir; onaylamadan kimse bir şey göremez.</p>
        <input readOnly aria-label="Davet bağlantın" value={mine} onFocus={(e) => e.currentTarget.select()} />
        <div class="row">
          <CopyButton text={mine} label="Bağlantıyı kopyala" />
          <button type="button" onClick={() => setAsk("qr")}>Karekod</button>
          <button type="button" class="quiet" onClick={() => setAsk("renew")}>Yenile</button>
        </div>
      </section>

      <form
        class="panel"
        onSubmit={(e) => {
          e.preventDefault();
          setDone("");
          void t.run(async () => {
            const card: Card = /^[+\d\s().-]+$/.test(code) ? await c.findByPhone(code) : decodeInvite(code);
            const r = await c.mutate((st, k) => S.addByInvite(st, k, card));
            setDone(r === "accepted" ? "Artık arkadaşsınız." : "İstek gönderildi. Onaylanınca burada görünecek.");
            setCode("");
          });
        }}
      >
        <h2>Birini ekle</h2>
        <p>Davet bağlantısını yapıştır ya da numarasını yaz. Numarayla yalnızca buna izin verenler bulunur.</p>
        <div class="inline">
          <input aria-label="Davet bağlantısı ya da telefon numarası" placeholder="Bağlantı ya da +90 532 123 45 67" autocomplete="off" value={code} onInput={(e) => setCode(e.currentTarget.value)} />
          <button class="primary" disabled={!code.trim() || t.busy}>İstek gönder</button>
        </div>
        <ErrorLine text={t.error} />
        {done && <p role="status">{done}</p>}
      </form>

      <section class="list">
        <h2>Arkadaşlar</h2>
        {by("active").sort(byName).map(([id, x]) => (
          <button type="button" class="person" key={id} onClick={() => setOpen(id)}>
            <Avatar id={id} name={x.name} />
            <span class="grow"><strong>{x.name}</strong><small>{x.verified ? "Kimliği doğrulandı" : "Kimliği doğrulanmadı"}</small></span>
          </button>
        ))}
        {!by("active").length && <p class="meta">Davetin kabul edilince arkadaşların burada listelenir.</p>}
        <ErrorLine text={act.error} />
        {by("pending").map(([id]) => (
          <div class="person" key={id}>
            <span class="grow"><strong>Yanıt bekleniyor</strong><small>Kod: {id.slice(0, 8)}</small></span>
            <button type="button" class="quiet" disabled={act.busy} onClick={() => act.run(() => c.mutate((st) => S.removeContact(st, id)))}>İsteği geri çek</button>
          </div>
        ))}
      </section>

      <section class="list">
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
      {guest && S.get(s.contacts, guest)?.status === "incoming" && <Guest c={c} s={s} id={guest} onClose={() => setGuest(undefined)} />}
      {ask === "qr" && (
        <Modal title="Davet karekodun" onClose={() => setAsk(undefined)}>
          <Qr text={mine} label="Davet karekodun" />
          <p>Yanındaki arkadaşın telefonunun kamerasıyla okutsun. Sana istek gelir, sen onaylarsın.</p>
          <button type="button" onClick={() => setAsk(undefined)}>Kapat</button>
        </Modal>
      )}
      {ask === "renew" && (
        <Confirm
          title="Davet bağlantısı yenilensin mi?" action="Yenile" onClose={() => setAsk(undefined)}
          body="Daha önce gönderdiğin bağlantılarla yeni istek gelemez. Mevcut arkadaşların etkilenmez."
          onConfirm={() => c.mutate(S.rotateToken)}
        />
      )}
    </>
  );
}

/** Tanınmayan birinden gelen istek. Kabul etmeden önce neyin doğrulanmadığı söylenir. */
function Guest({ c, s, id, onClose }: { c: Client; s: S.State; id: string; onClose: () => void }) {
  const { name } = S.get(s.contacts, id)!;
  const twin = S.namesake(s, id, name);
  const [block, setBlock] = useState(false);
  const t = useTask();
  const run = async (fn: () => unknown) => (await t.run(fn)) && onClose();
  if (block) return <Block c={c} id={id} name={name} onClose={onClose} />;
  return (
    <Modal title={`${name} seni eklemek istiyor`} onClose={onClose}>
      {twin && <p class="note alarm"><strong>Dikkat:</strong> {name} adında bir arkadaşın zaten var ve bu o hesap değil. Kabul etmeden önce arkadaşına başka bir yoldan sor.</p>}
      <p>Bu adı kendisi yazdı, biz doğrulayamayız. Böyle bir istek beklemiyorsan reddet; reddettiğini öğrenmez.</p>
      <p class="meta">Kabul edersen yeni paylaşımlarını görür ve sana yazabilir. Kimseye kelimelerini, parolanı ya da onay kodunu verme.</p>
      <ErrorLine text={t.error} />
      <div class="stack">
        <button type="button" class={twin ? "" : "primary"} disabled={t.busy} onClick={() => run(() => c.mutate((st, k) => S.accept(st, k, id)))}>{twin ? "Yine de kabul et" : "Kabul et"}</button>
        <button type="button" class={twin ? "primary" : ""} disabled={t.busy} onClick={() => run(() => c.mutate((st) => S.removeContact(st, id)))}>Reddet</button>
        <button type="button" class="danger" onClick={() => setBlock(true)}>Engelle</button>
        <button type="button" class="quiet" onClick={onClose}>Sonra karar vereceğim</button>
      </div>
    </Modal>
  );
}

export function Friend({ c, s, go, id, onClose }: Pick<Props, "c" | "s" | "go"> & { id: string; onClose: () => void }) {
  const x = S.get(s.contacts, id)!;
  const [ask, setAsk] = useState<"remove" | "block">();
  const number = useMemo(() => safetyNumber(S.myCard(s, c.keys), x), [x.sign, x.box]);
  const t = useTask();
  if (ask === "block") return <Block c={c} id={id} name={x.name} onClose={onClose} />;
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
      {x.phone && <p><a href={`tel:${x.phone}`}>{x.phone}</a></p>}
      <p>Bu güvenlik numarasını {x.name} ile yüz yüze ya da telefonda karşılaştırın. İkinizde de aynıysa araya giren kimse yoktur.</p>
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
        <button type="button" class="primary" onClick={() => (onClose(), go("chats", id))}>Mesaj yaz</button>
        {shelf(s).some(([, j]) => j.from === id) && <button type="button" onClick={() => (onClose(), go("jobs", `of.${id}`))}>Vitrinine bak</button>}
        <button type="button" onClick={() => setAsk("remove")}>Arkadaşlıktan çıkar</button>
        <button type="button" class="danger" onClick={() => setAsk("block")}>Engelle</button>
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

