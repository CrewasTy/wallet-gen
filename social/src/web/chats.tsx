import { useEffect, useRef, useState } from "preact/hooks";
import * as S from "../state";
import type { Props } from "./app";
import { Avatar, Days, ErrorLine, Icon, Page, ago, useTask } from "./ui";

export function Chats({ s, go }: Props) {
  const rows = S.friends(s)
    .map(([id, f]) => ({ id, f, last: S.live(s.dms).filter(([, d]) => d.peer === id).sort((a, b) => b[1].ts - a[1].ts)[0]?.[1], n: S.unread(s, id) }))
    .sort((a, b) => (b.last?.ts ?? 0) - (a.last?.ts ?? 0));
  const requests = S.live(s.contacts).filter(([, x]) => x.status === "incoming").length;
  return (
    <>
      <Page title="Mesajlar">
        <button type="button" class="push" onClick={() => go("people")}>Kişiler{requests > 0 && <span class="badge" aria-label={`${requests} istek`}>{requests}</span>}</button>
      </Page>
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

export function Chat({ c, s, go, peer }: Props & { peer: string }) {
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
  const seen = s.privacy.lastSeen ? S.get(s.seen, peer) : undefined;
  const readTs = s.privacy.readReceipts ? (s.readBy[peer]?.ts ?? 0) : 0;
  const waiting = new Set(S.live(s.outbox).map(([, o]) => o.msg.id));
  return (
    <div class="chat">
      <header>
        <button type="button" class="round" aria-label="Geri" onClick={() => go("chats")}><Icon name="back" /></button>
        <div class="grow">
          <h1>{f.name}</h1>
          {seen && <small>Son görülme {ago(seen.u)}</small>}
        </div>
        <Days label="Yeni mesajlar ne kadar kalsın" value={s.ttl[peer]?.days ?? s.privacy.dmDays} onChange={(d) => void c.mutate((st) => S.setTtl(st, peer, d)).catch(() => {})} />
      </header>
      <div class="bubbles" role="log">
        {!list.length && <p class="meta">Yazdıklarını yalnızca {f.name} okuyabilir.</p>}
        {list.map(([id, d]) => (
          <div key={id} class={`bubble ${d.mine ? "mine" : ""}`}>
            <span class="text">{d.text}</span>
            <small>{ago(d.ts)}{waiting.has(id) && " · gönderiliyor"}{d.mine && d.ts <= readTs && " · okundu"}</small>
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

