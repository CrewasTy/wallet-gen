// Gönderilen metnin denetimi: izleme kodları temizlenir, cüzdan ya da kurtarma kelimeleri gönderilmez.
import { wordlist } from "@scure/bip39/wordlists/english.js";

const URL_RE = /https?:\/\/[^\s<>"]+/gi;
/** Cümlenin noktalaması bağlantıya dahil değildir. */
const TAIL = /[.,;:!?'’”)\]}…]+$/;
const TRACKERS = new Set(
  ("fbclid gclid dclid gbraid wbraid msclkid yclid twclid ttclid li_fat_id igshid igsh mc_cid mc_eid mkt_tok vero_id wickedid srsltid " +
    "_hsenc _hsmi _openstat ref_src ref_url si").split(" "),
);
const isTracker = (name: string) => name.startsWith("utm_") || TRACKERS.has(name);

/** Bağlantılardaki izleme parametrelerini atar; geri kalanına dokunmaz. */
export const cleanLinks = (text: string) =>
  text.replace(URL_RE, (raw) => {
    const [, body, query, hash] = /^([^?#]*)\?([^#]*)(.*)$/.exec(raw) ?? [];
    if (query === undefined) return raw;
    const tail = TAIL.exec(query)?.[0] ?? "";
    const parts = query.slice(0, query.length - tail.length).split("&");
    const kept = parts.filter((p) => !isTracker(p.split("=")[0]!.toLowerCase()));
    return kept.length === parts.length ? raw : `${body}${kept.length ? `?${kept.join("&")}` : ""}${tail}${hash}`;
  });

/** Metni düz parçalara ve açılabilir bağlantılara ayırır. */
export function splitLinks(text: string): { text: string; url?: string }[] {
  const out: { text: string; url?: string }[] = [];
  let at = 0;
  for (const m of text.matchAll(URL_RE)) {
    const raw = m[0].replace(TAIL, "");
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    // Alan adı tarayıcının gördüğü biçimde yazılır: benzer harflerle kurulmuş sahte adresler belli olur.
    out.push({ text: `${url.host}${raw.slice(raw.indexOf("//") + 2).replace(/^[^/?#]*/, "")}`, url: url.href });
    at = m.index + raw.length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

const WORDS = new Set(wordlist);
const RUN = 10;
/** Art arda en az on cüzdan kelimesi: 12 ya da 24 kelimelik ifadeler, numaralı ya da alt alta yazılsa da yakalanır. */
export function hasSecretWords(text: string): boolean {
  let run = 0;
  for (const w of text.toLowerCase().split(/[^\p{L}]+/u)) {
    if (!w) continue;
    run = WORDS.has(w) ? run + 1 : 0;
    if (run >= RUN) return true;
  }
  return false;
}

/** Aramada kullanılan sade ad: "DENİZ", "deniz " ve "Denız" aynı sayılır. */
export const plainName = (name: string) =>
  name.toLocaleLowerCase("tr").replaceAll("ı", "i").normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "");

/** Göze aynı görünen harfler, ikişer ikişer: Kiril ve Yunan harfleri, l ile I, 0 ile O. */
const TWINS = new Map("аaвbсcԁdеeһhнhіiјjкkмmоoрpԛqѕsтtуyхxԝwαaβbεeζzηhιiκkμmνnοoρpτtυyχxli1i0o".match(/../gu)!.map((x) => [x[0]!, x[1]!]));
/** Göze aynı görünen adlar aynı sonucu verir; taklitleri bulmak içindir. */
export const lookOf = (name: string) => plainName(name).replace(/./gu, (x) => TWINS.get(x) ?? x).replaceAll("rn", "m") || name.trim();
