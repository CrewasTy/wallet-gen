import { useMemo, useState } from "preact/hooks";
import type { Client } from "../client";
import { type Card, decodeInvite, encodeInvite, newId, safetyNumber } from "../crypto";
import * as S from "../state";
import type { Props } from "./app";
import { link } from "./link";
import { Avatar, Confirm, CopyButton, ErrorLine, Modal, Page, useTask } from "./ui";

export function People({ c, s, go }: Props) {
  const [code, setCode] = useState(() => link.use("ekle"));
  const [done, setDone] = useState("");
  const [open, setOpen] = useState<string>();
  const [circle, setCircle] = useState<string>();
  const [ask, setAsk] = useState(false);
  const t = useTask();
  const act = useTask();
  const mine = `${location.origin}/#ekle=${encodeInvite(S.myCard(s, c.keys))}`;
  const by = (st: S.Contact["status"]) => S.live(s.contacts).filter(([, x]) => x.status === st);
  const byName = (a: [string, S.Contact], b: [string, S.Contact]) => a[1].name.localeCompare(b[1].name, "tr");
  return (
    <>
      <Page title="Kişiler" onBack={() => go("chats")} />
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
        <input readOnly aria-label="Davet bağlantın" value={mine} onFocus={(e) => e.currentTarget.select()} />
        <div class="row">
          <CopyButton text={mine} label="Bağlantıyı kopyala" />
          <button type="button" class="quiet" onClick={() => setAsk(true)}>Bağlantıyı yenile</button>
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

