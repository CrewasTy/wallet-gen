// Kişiler: ad, takip düğmesi, takip isteği, kimlik doğrulama ve engelleme.
import { useMemo, useState } from "preact/hooks";
import type { Client } from "../client";
import { safetyNumber } from "../crypto";
import * as F from "../follow";
import { nameIn, peersOf } from "../groups";
import type { Person } from "../page";
import * as S from "../state";
import type { Props } from "./app";
import { Confirm, ErrorLine, Modal, useTask } from "./ui";

/** Kişinin adı: tanıdığımızsa bizdeki, değilse gruptaki, profilindeki ya da karşılaştığımız yerdeki. `or`: hiçbiri bilinmiyorsa. */
export const nameOf = (c: Client, s: S.State, id: string, group?: string, or = group ? "Eski üye" : "Bilinmeyen kişi") =>
  id === c.keys.id ? s.me.name
    : S.get(s.contacts, id)?.name || (group && nameIn(s, group, id)) || c.pages.get(id)?.name || c.met.get(id)?.name || peersOf(s).get(id)?.name || or;
/** "Ece", "Ece ve Cem", "Ece, Cem ve 3 kişi". `total`: adını bilmediklerimizle birlikte. */
export function joinNames(names: string[], total = names.length) {
  const shown = names.slice(0, 2);
  const rest = total - shown.length;
  return !shown.length ? `${total} kişi` : rest > 0 ? `${shown.join(", ")} ve ${rest} kişi` : shown.join(" ve ");
}

/** Profiline götüren ad. Tanıdığın biriyle aynı adı kullanan yabancı işaretlenir. */
export function Name({ s, visit, who }: Pick<Props, "s" | "visit"> & { who: Person }) {
  const twin = F.namesake(s, who.id, who.name);
  return (
    <>
      <button type="button" class="name" onClick={() => visit(who)}>{who.name}</button>
      {twin && <span class="twin">tanıdığın {twin.name} değil</span>}
    </>
  );
}

/** Takip isteği gönderir; kişinin açık profili elimizdeyse onay beklenmez. */
export const startFollow = (c: Client, id: string) =>
  c.mutate((s, k) => {
    const page = c.pages.get(id);
    const card = page?.card ?? S.cardOf(s, id);
    if (!card) throw new Error("Bu kişiye ulaşılamıyor. Davet bağlantısını iste.");
    F.follow(s, k, card, { open: page?.card && page });
  });
export const canFollow = (c: Client, s: S.State, id: string) => !!c.pages.get(id)?.card || !!S.cardOf(s, id);

/** Takip et, istek gönderildi, takiptesin. `short`: listede yer kaplamasın. */
export function FollowButton({ c, s, id, name, short = false }: Pick<Props, "c" | "s"> & { id: string; name: string; short?: boolean }) {
  const [ask, setAsk] = useState(false);
  const t = useTask();
  const x = S.get(s.contacts, id);
  if (x?.follow)
    return (
      <>
        <button type="button" onClick={() => setAsk(true)}>{x.follow === "on" ? "Takiptesin" : "İstek gönderildi"}</button>
        {ask && (
          <Confirm
            title={x.follow === "on" ? "Takibi bırak?" : "İstek geri çekilsin mi?"} action={x.follow === "on" ? "Takibi bırak" : "Geri çek"} onClose={() => setAsk(false)}
            body={x.follow !== "on" ? `${name} isteğini artık görmez.`
              : `${name} kişisinin paylaşımları akışından kalkar.${x.fan === "on" ? " Mesajlaşmak için ikinizin de takip etmesi gerekir." : ""}${x.open ? "" : " Yeniden takip etmek istersen onayını beklersin."}`}
            onConfirm={() => c.mutate((st) => F.unfollow(st, id))}
          />
        )}
      </>
    );
  return (
    <>
      <button type="button" class="primary" disabled={t.busy} onClick={() => t.run(() => startFollow(c, id))}>{x?.fan === "on" && !short ? "Sen de takip et" : "Takip et"}</button>
      <ErrorLine text={t.error} />
    </>
  );
}

export const Block = ({ c, s, id, name, onClose }: Pick<Props, "c" | "s"> & { id: string; name: string; onClose: () => void }) => (
  <Confirm
    title={`${name} engellensin mi?`} action="Engelle" onClose={onClose}
    body={`Birbirinizin paylaşım ve mesajlarını göremezsiniz, sana yeniden istek gönderemez. Kurduğu gruplardan ayrılırsın, senin gruplarından çıkar. Engellediğini ona söylemeyiz.${s.privacy.open ? " Profilin herkese açık olduğu için bağlantısını bilirse oradan yine görebilir." : ""}`}
    onConfirm={() => c.mutate((st, k) => F.block(st, k, id, name))}
  />
);

/** Gelen takip isteği. Onaylamadan önce neyin doğrulanmadığı ve onaylayınca nelerin görüneceği söylenir. */
export function Request({ c, s, id, onClose }: Pick<Props, "c" | "s"> & { id: string; onClose: () => void }) {
  const [block, setBlock] = useState(false);
  const t = useTask();
  const x = S.get(s.contacts, id);
  if (!x) return null;
  const { name } = x;
  const twin = F.namesake(s, id, name);
  const run = async (fn: Parameters<Client["mutate"]>[0]) => (await t.run(() => c.mutate(fn))) && onClose();
  if (block) return <Block c={c} s={s} id={id} name={name} onClose={onClose} />;
  return (
    <Modal title={`${name} seni takip etmek istiyor`} onClose={onClose}>
      {twin && <p class="note alarm"><strong>Dikkat:</strong> {twin.name} adında birini zaten tanıyorsun ve bu o hesap değil. Onaylamadan önce ona başka bir yoldan sor.</p>}
      <p>Bu adı kendisi yazdı, biz doğrulayamayız. Böyle bir istek beklemiyorsan reddet; reddettiğini öğrenmez.</p>
      <p class="meta">Onaylarsan takipçilerine açık bütün paylaşımlarını görür, eskiler dahil. Kimseye kelimelerini, parolanı ya da onay kodunu verme.</p>
      <ErrorLine text={t.error} />
      <div class="stack">
        {!x.follow && <button type="button" class={twin ? "" : "primary"} disabled={t.busy} onClick={() => run((st, k) => (F.approve(st, id), F.follow(st, k, S.cardOf(st, id)!)))}>Onayla ve takip et</button>}
        <button type="button" class={x.follow && !twin ? "primary" : ""} disabled={t.busy} onClick={() => run((st) => F.approve(st, id))}>{x.follow ? "Onayla" : "Yalnızca onayla"}</button>
        <button type="button" class={twin ? "primary" : ""} disabled={t.busy} onClick={() => run((st) => F.dropFan(st, id))}>Reddet</button>
        <button type="button" class="danger" onClick={() => setBlock(true)}>Engelle</button>
        <button type="button" class="quiet" onClick={onClose}>Sonra karar vereceğim</button>
      </div>
    </Modal>
  );
}

/** Araya giren olmadığını iki kişinin karşılaştırarak anladığı numara. */
export function Verify({ c, s, id, onClose }: Pick<Props, "c" | "s"> & { id: string; onClose: () => void }) {
  const x = S.get(s.contacts, id);
  const number = useMemo(() => x && safetyNumber(S.myCard(s, c.keys), x), [x?.sign, x?.box]);
  const t = useTask();
  if (!x) return null;
  return (
    <Modal title="Kimliğini doğrula" onClose={onClose}>
      <p>Bu güvenlik numarasını {x.name} ile yüz yüze ya da telefonda karşılaştırın. İkinizde de aynıysa araya giren kimse yoktur.</p>
      <p class="safety">{number}</p>
      <label class="check">
        <input type="checkbox" checked={S.get(s.prefs, id)?.verified === true} disabled={t.busy} onChange={(e) => {
          const verified = e.currentTarget.checked;
          void t.run(() => c.mutate((st) => S.setPref(st, id, { verified })));
        }} />
        Karşılaştırdık, numaralar aynı
      </label>
      <ErrorLine text={t.error} />
      <button type="button" onClick={onClose}>Kapat</button>
    </Modal>
  );
}
