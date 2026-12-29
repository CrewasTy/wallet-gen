// Kelime ifadesi oluşturma: hem hesap hem cüzdan için ortak adımlar.
import { useState } from "preact/hooks";
import { type WordCount, createPhrase } from "../crypto";
import { CopyButton, ErrorLine, useTask } from "./ui";

export const Phrase = ({ phrase }: { phrase: string }) => <ol class="phrase">{phrase.split(" ").map((w, i) => <li key={i}>{w}</li>)}</ol>;

export function MakePhrase({ intro, onDone, onBack }: { intro: string; onDone: (phrase: string) => void; onBack: () => void }) {
  const [count, setCount] = useState<WordCount>(15);
  const [phrase, setPhrase] = useState(() => createPhrase(15));
  const [ask, setAsk] = useState(0);
  const [word, setWord] = useState("");
  const t = useTask();
  if (ask)
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void t.run(() => {
            if (word.trim().toLowerCase() !== phrase.split(" ")[ask - 1]) throw new Error(`${ask}. kelime tutmuyor. Yazdığın listeyi kontrol et.`);
            onDone(phrase);
          });
        }}
      >
        <label>
          {ask}. kelimeyi yaz
          <input key="word" autocomplete="off" autocapitalize="none" spellcheck={false} required autofocus value={word} onInput={(e) => setWord(e.currentTarget.value)} />
          <small>Listeyi gerçekten sakladığından emin olmak için soruyoruz.</small>
        </label>
        <ErrorLine text={t.error} />
        <div class="stack">
          <button class="primary">Devam et</button>
          <button type="button" class="quiet" onClick={() => setAsk(0)}>Kelimeleri yeniden göster</button>
        </div>
      </form>
    );
  return (
    <div class="flow">
      <p>{intro}</p>
      <fieldset class="segments">
        <legend>Kaç kelime olsun</legend>
        {([12, 15] as const).map((n) => (
          <label key={n}>
            <input type="radio" name="words" checked={count === n} onChange={() => (setCount(n), setPhrase(createPhrase(n)))} />
            {n} kelime
          </label>
        ))}
      </fieldset>
      <Phrase phrase={phrase} />
      <div class="stack">
        <button type="button" class="primary" onClick={() => setAsk(1 + Math.floor(Math.random() * count))}>Yazdım, devam et</button>
        <button type="button" onClick={() => setPhrase(createPhrase(count))}>Başka kelimeler üret</button>
        <CopyButton text={phrase} label="Kopyala" />
        <button type="button" class="quiet" onClick={onBack}>Geri dön</button>
      </div>
    </div>
  );
}
