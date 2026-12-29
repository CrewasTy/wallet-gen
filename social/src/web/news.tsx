// Hareketler: takip istekleri, beğeniler, yorumlar, yeniden paylaşımlar ve yeni takipçiler. Yalnızca bize olanlar yazar; kimse için "şunu da gör" denmez.
import { useEffect, useState } from "preact/hooks";
import * as F from "../follow";
import * as S from "../state";
import { type Kind, type News, freshNews, newsList } from "../talk";
import type { Props } from "./app";
import { FollowButton, Request, joinNames, nameOf } from "./person";
import { Avatar, Page, ago } from "./ui";

const TEXT: Record<Kind, string> = {
  fan: "seni takip etmeye başladı", yes: "takip isteğini onayladı", like: "paylaşımını beğendi", say: "yorum yazdı", share: "paylaşımını yeniden paylaştı", answer: "yorumunu yanıtladı",
};
const PAGE = 50;

interface Row {
  key: string;
  /** En yenisi başta. */
  list: [News, ...News[]];
}
/** Aynı paylaşımın beğenileri ve yeniden paylaşımları tek satırda toplanır. */
function rowsOf(s: S.State): Row[] {
  const rows = new Map<string, Row>();
  for (const [id, n] of newsList(s)) {
    const key = n.t === "like" || n.t === "share" ? `${n.t}.${n.post}` : id;
    const old = rows.get(key);
    if (old) old.list.push(n);
    else rows.set(key, { key, list: [n] });
  }
  return [...rows.values()];
}

export function NewsPage(p: Props) {
  const { c, s, back } = p;
  const [since] = useState(() => s.reads.news?.u ?? 0);
  const [n, setN] = useState(PAGE);
  const fresh = freshNews(s);
  useEffect(() => {
    if (fresh && !document.hidden) void c.tweak((st) => S.markSeen(st, "news")).catch(() => {});
  }, [fresh]);
  const all = rowsOf(s);
  const rows = all.slice(0, n);
  const isNew = (r: Row) => r.list.some((x) => x.u > since);
  const part = (title: string, list: Row[]) => list.length > 0 && (
    <section class="list">
      <h2>{title}</h2>
      {list.map((r) => <Line key={r.key} {...p} list={r.list} />)}
    </section>
  );
  return (
    <>
      <Page title="Hareketler" leave={() => back("feed")} />
      <Requests {...p} />
      {part("Yeni", rows.filter(isNew))}
      {part("Daha önce", rows.filter((r) => !isNew(r)))}
      {all.length > n && <button type="button" class="wide" onClick={() => setN(n + PAGE)}>Daha eskileri göster</button>}
      {!all.length && !F.asking(s).length && (
        <div class="empty">
          <h2>Burası şimdilik sessiz</h2>
          <p>Biri seni takip etmek isteyince, paylaşımını beğenince ya da yorum yazınca burada görürsün.</p>
        </div>
      )}
      {all.length > 0 && <p class="end">Hareketler 60 gün sonra silinir.</p>}
    </>
  );
}

function Line({ c, s, go, visit, list }: Props & { list: Row["list"] }) {
  const [x] = list;
  const names = [...new Map(list.map((r) => [r.from, nameOf(c, s, r.from, undefined, r.name)])).values()];
  const post = x.post ? S.get(s.posts, x.post) : undefined;
  const about = x.text ? `“${x.text}”` : post ? post.text || post.of?.text || "Fotoğraf" : "";
  const body = (
    <>
      <Avatar id={x.from} name={names[0]!} />
      <span class="grow"><span><strong>{joinNames(names)}</strong> {TEXT[x.t]}</span><small>{about && <span class="clip">{about}</span>}{ago(x.ts)}</small></span>
    </>
  );
  if (x.t !== "fan" && x.t !== "yes") return <button type="button" class="person" onClick={() => go("post", `${x.by ?? c.keys.id}.${x.post}`)}>{body}</button>;
  // Yeni takipçinin yanında "takip et" durur.
  const contact = S.get(s.contacts, x.from);
  return (
    <div class="person">
      <button type="button" class="person plain grow" onClick={() => visit({ id: x.from, name: x.name })}>{body}</button>
      {x.t === "fan" && contact?.fan === "on" && !contact.follow && <FollowButton c={c} s={s} id={x.from} name={names[0]!} short />}
    </div>
  );
}

/** Onay bekleyen takip istekleri. */
export function Requests({ c, s, visit }: Pick<Props, "c" | "s" | "visit">) {
  const [open, setOpen] = useState<string>();
  const list = F.asking(s).sort((a, b) => b[1].fanTs - a[1].fanTs);
  return (
    <>
      {list.length > 0 && (
        <section class="list">
          <h2>Takip istekleri</h2>
          {list.map(([id, x]) => (
            <div class="person" key={id}>
              <button type="button" class="person plain grow" onClick={() => visit({ id, name: x.name })}>
                <Avatar id={id} name={x.name} /><span class="grow"><strong>{x.name}</strong><small>{F.namesake(s, id, x.name) ? "Aynı adda bir tanıdığın var" : ago(x.fanTs)}</small></span>
              </button>
              <button type="button" class="primary" onClick={() => setOpen(id)}>İncele</button>
            </div>
          ))}
        </section>
      )}
      {open && S.get(s.contacts, open)?.fan === "asked" && <Request c={c} s={s} id={open} onClose={() => setOpen(undefined)} />}
    </>
  );
}

/** Görülmemiş hareketler ve onay bekleyen istekler. */
export const newsCount = (s: S.State) => freshNews(s) + F.asking(s).length;
