import { useEffect, useRef, useState } from "preact/hooks";
import type { Client } from "../client";
import * as S from "../state";
import { AlertsOffer } from "./alerts";
import type { Props } from "./app";
import { prepareImage } from "./image";
import { Friend } from "./people";
import { DraftView, FileInput, OnceButton, Photo, Viewer, useDraft } from "./photo";
import { Avatar, Back, CopyButton, Days, ErrorLine, Icon, Modal, Page, Rich, ago, useTask } from "./ui";

const summary = (d: S.Dm) => (d.mine ? "Sen: " : "") + (d.text || (d.once ? "Bir kez açılan fotoğraf" : "Fotoğraf"));

export function Chats(p: Props) {
  const { s, go } = p;
  const rows = S.friends(s)
    .map(([id, f]) => ({ id, f, last: S.live(s.dms).filter(([, d]) => d.peer === id).sort((a, b) => b[1].ts - a[1].ts)[0]?.[1], n: S.unread(s, id) }))
    .sort((a, b) => (b.last?.ts ?? 0) - (a.last?.ts ?? 0));
  const requests = S.live(s.contacts).filter(([, x]) => x.status === "incoming").length;
  return (
    <>
      <Page title="Mesajlar">
        <button type="button" class="push" onClick={() => go("people")}>Kişiler{requests > 0 && <span class="badge" aria-label={`${requests} istek`}>{requests}</span>}</button>
      </Page>
      {rows.length > 0 && <AlertsOffer {...p} />}
      {rows.length > 0 && (
        <section class="list">
          {rows.map(({ id, f, last, n }) => (
            <button type="button" key={id} class="person" onClick={() => go("chats", id)}>
              <Avatar id={id} name={f.name} />
              <span class="grow">
                <strong>{f.name}</strong>
                <small class="clip">{last ? summary(last) : "Henüz mesaj yok"}</small>
              </span>
              {n > 0 && <span class="badge" aria-label={`${n} okunmamış`}>{n}</span>}
            </button>
          ))}
        </section>
      )}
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

export function Chat(p: Props & { peer: string }) {
  const { c, s, go, back, peer } = p;
  const [text, setText] = useState("");
  const [draft, setDraft] = useDraft();
  const [picked, setPicked] = useState<string>();
  const [shown, setShown] = useState("");
  const [about, setAbout] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const t = useTask();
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
        <button type="button" onClick={() => back("chats")}>Mesajlara dön</button>
      </div>
    );
  const seen = s.privacy.lastSeen ? S.get(s.seen, peer) : undefined;
  const readTs = s.privacy.readReceipts ? (s.readBy[peer]?.ts ?? 0) : 0;
  const waiting = new Set(S.live(s.outbox).map(([, o]) => o.msg.id));
  const closeShown = () => (URL.revokeObjectURL(shown), setShown(""));
  const chosen = picked && S.get(s.dms, picked);
  return (
    <div class="chat">
      <header>
        <Back onClick={() => back("chats")} />
        <button type="button" class="who grow" onClick={() => setAbout(true)}>
          <h1>{f.name}</h1>
          <small>{seen ? `Son görülme ${ago(seen.u)}` : f.verified ? "Kimliği doğrulandı" : "Kimliği doğrulanmadı"}</small>
        </button>
        <Days label="Yeni mesajlar ne kadar kalsın" value={S.dmDaysFor(s, peer)} onChange={(d) => void c.mutate((st) => S.setTtl(st, peer, d)).catch(() => {})} />
      </header>
      <div class="bubbles" role="log">
        {!list.length && <p class="bubble meta">Yazdıklarını yalnızca {f.name} okuyabilir.</p>}
        {list.map(([id, d]) => (
          <div key={id} class={`bubble ${d.mine ? "mine" : ""}`}>
            {d.once ? <Once c={c} id={id} d={d} onShow={setShown} /> : d.img && <Photo c={c} img={d.img} />}
            {d.text && <Rich text={d.text} />}
            <button type="button" class="stamp" aria-label="Mesaj seçenekleri" onClick={() => setPicked(id)}>
              {ago(d.ts)}{waiting.has(id) && " · gönderiliyor"}{d.mine && d.ts <= readTs && " · okundu"}
            </button>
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
        <button type="button" class="round" aria-label="Fotoğraf gönder" onClick={() => file.current?.click()}><Icon name="image" /></button>
        <input aria-label="Mesaj" placeholder="Mesaj yaz" autocomplete="off" maxLength={S.MAX_TEXT} value={text} onInput={(e) => setText(e.currentTarget.value)} />
        <button class="primary" disabled={!text.trim() || t.busy}>Gönder</button>
      </form>
      <FileInput input={file} onFile={(x) => void t.run(async () => setDraft(await prepareImage(x)))} />
      {draft && <SendPhoto {...p} draft={draft} setDraft={setDraft} />}
      {chosen && <Options c={c} id={picked} d={chosen} name={f.name} onClose={() => setPicked(undefined)} />}
      {shown && <Viewer url={shown} title="Bir kez açılan fotoğraf" note="Kapatınca bir daha açılamaz." onClose={closeShown} />}
      {about && <Friend {...p} id={peer} onClose={() => setAbout(false)} />}
    </div>
  );
}

function Once({ c, id, d, onShow }: { c: Client; id: string; d: S.Dm; onShow: (url: string) => void }) {
  if (d.mine || d.opened || !d.img) return <span class="once"><Icon name="once" />Fotoğraf · {d.opened ? "açıldı" : "henüz açılmadı"}</span>;
  return <OnceButton c={c} img={d.img} onOpened={() => c.mutate((st) => S.markOpened(st, id))} onShow={onShow} />;
}

function SendPhoto({ c, s, peer, draft, setDraft }: Props & { peer: string } & Pick<Parameters<typeof DraftView>[0], "draft"> & { setDraft: ReturnType<typeof useDraft>[1] }) {
  const [once, setOnce] = useState(false);
  const t = useTask();
  const close = () => setDraft();
  return (
    <Modal title="Fotoğraf gönder" onClose={close}>
      <DraftView draft={draft} onChange={setDraft} />
      <label class="setting">
        <input type="checkbox" checked={once} onChange={(e) => setOnce(e.currentTarget.checked)} />
        <span>Bir kez açılsın<small>Açılınca ikinizden de sunucudan da silinir. Ekran görüntüsünü engelleyemeyiz.</small></span>
      </label>
      <ErrorLine text={t.error} />
      <div class="stack">
        <button type="button" class="primary" disabled={t.busy} onClick={async () => {
          const ok = await t.run(async () => {
            const img = await c.uploadImage(draft.bytes, draft.w, draft.h, S.dmDaysFor(s, peer));
            await c.mutate((st) => S.sendDm(st, peer, "", img, once));
          });
          if (ok) close();
        }}>{t.busy ? "Gönderiliyor…" : "Gönder"}</button>
        <button type="button" class="quiet" onClick={close}>Vazgeç</button>
      </div>
    </Modal>
  );
}

function Options({ c, id, d, name, onClose }: { c: Client; id: string; d: S.Dm; name: string; onClose: () => void }) {
  const t = useTask();
  const remove = async (everyone: boolean) => {
    const ok = await t.run(async () => {
      await c.mutate((st) => S.deleteDm(st, id, everyone));
      if (everyone) await c.deleteImage(d.img);
    });
    if (ok) onClose();
  };
  return (
    <Modal title="Mesaj" onClose={onClose}>
      {d.mine && <p>Herkesten silince {name} de göremez. Daha önce okuduysa ya da görüntüsünü aldıysa onu geri alamayız.</p>}
      <ErrorLine text={t.error} />
      <div class="stack">
        {d.mine && <button type="button" class="danger" disabled={t.busy} onClick={() => remove(true)}>Herkesten sil</button>}
        <button type="button" disabled={t.busy} onClick={() => remove(false)}>Yalnızca benden sil</button>
        {d.text && <CopyButton text={d.text} label="Metni kopyala" />}
        <button type="button" class="quiet" onClick={onClose}>Vazgeç</button>
      </div>
    </Modal>
  );
}
