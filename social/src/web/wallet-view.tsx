import { useEffect, useMemo, useState } from "preact/hooks";
import { encode } from "uqr";
import {
  type Chain, ChainClient, type Draft, type SentTx, type WalletView as View, loadView, openWallet, removeWallet,
  saveView, show, storeWallet,
} from "../wallet";
import { deviceKey } from "./gate";
import { unlockWithPassword } from "../crypto";
import { Confirm, CopyButton, ErrorLine, Modal, ago, useTask } from "./ui";
import { MakePhrase, Phrase } from "./words";

const net = new ChainClient();
const short = (a: string) => `${a.slice(0, 8)}…${a.slice(-6)}`;

export function WalletView({ vault }: { vault: Uint8Array }) {
  const [view, setView] = useState<View | null>(() => loadView(vault));
  return (
    <>
      <h1>Cüzdan</h1>
      {view ? <Wallet vault={vault} view={view} setView={setView} /> : <Setup vault={vault} onDone={setView} />}
    </>
  );
}

function Password({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label>
      Perde parolan
      <input type="password" autocomplete="current-password" required value={value} onInput={(e) => onChange(e.currentTarget.value)} />
    </label>
  );
}

function Setup({ vault, onDone }: { vault: Uint8Array; onDone: (v: View) => void }) {
  const [mode, setMode] = useState<"intro" | "new" | "import" | "lock">("intro");
  const [phrase, setPhrase] = useState("");
  const [pw, setPw] = useState("");
  const t = useTask();
  if (mode === "intro")
    return (
      <div class="empty">
        <h2>Kendi Ethereum cüzdanın</h2>
        <p>Anahtarın yalnızca bu cihazda durur. Sunucuya gitmez, arkadaşların görmez, başka cihaza eşitlenmez. Yedeğin, saklayacağın kelimelerdir.</p>
        <div class="row">
          <button type="button" class="primary" onClick={() => setMode("new")}>Cüzdan oluştur</button>
          <button type="button" onClick={() => setMode("import")}>Var olan cüzdanı ekle</button>
        </div>
      </div>
    );
  if (mode === "new")
    return (
      <section class="panel">
        <h2>Cüzdanının kelimeleri</h2>
        <MakePhrase
          intro="Bu kelimeler hesabının kelimelerinden ayrıdır. Kâğıda yaz: kaybedersen paranı kimse kurtaramaz, gören herkes paranı alabilir."
          onDone={(p) => (setPhrase(p), setMode("lock"))} onBack={() => setMode("intro")}
        />
      </section>
    );
  return (
    <form
      class="panel"
      onSubmit={(e) => {
        e.preventDefault();
        void t.run(async () => {
          await unlockWithPassword(deviceKey(), pw).catch(() => {
            throw new Error("Parola yanlış.");
          });
          onDone(await storeWallet(phrase, pw, vault));
        });
      }}
    >
      <h2>{mode === "import" ? "Var olan cüzdanı ekle" : "Cüzdanı kilitle"}</h2>
      {mode === "import" && (
        <label>
          Cüzdanının kelimeleri
          <textarea rows={3} autocomplete="off" autocapitalize="none" spellcheck={false} required value={phrase} onInput={(e) => setPhrase(e.currentTarget.value)} />
        </label>
      )}
      <Password value={pw} onChange={setPw} />
      <p class="meta">Para gönderirken bu parola sorulur.</p>
      <ErrorLine text={t.error} />
      <div class="row">
        <button class="primary" disabled={t.busy}>{t.busy ? "Kilitleniyor…" : "Cüzdanı kaydet"}</button>
        <button type="button" class="quiet" onClick={() => setMode("intro")}>Vazgeç</button>
      </div>
    </form>
  );
}

function Wallet({ vault, view, setView }: { vault: Uint8Array; view: View; setView: (v: View | null) => void }) {
  const [chains, setChains] = useState<Chain[]>([]);
  const [chain, setChain] = useState<Chain>();
  const [balance, setBalance] = useState<bigint>();
  const [error, setError] = useState("");
  const [open, setOpen] = useState<"send" | "receive" | "phrase" | "remove">();

  /** Kayıt her zaman depodaki son halin üzerine yazılır. */
  const record = (tx: SentTx) => {
    const now = loadView(vault) ?? view;
    const next = { ...now, txs: [tx, ...now.txs.filter((x) => x.hash !== tx.hash)].sort((a, b) => b.ts - a.ts).slice(0, 100) };
    saveView(vault, next);
    setView(next);
  };

  useEffect(() => {
    net.chains().then((list) => (setChains(list), setChain((c) => c ?? list[0])), (e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!chain) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    setBalance(undefined);
    const load = async () => {
      if (!document.hidden) {
        try {
          const b = await net.balance(chain, view.address);
          if (stop) return;
          setBalance(b);
          setError("");
          for (const tx of loadView(vault)?.txs ?? []) {
            if (tx.status !== "pending" || tx.chain !== chain.id) continue;
            const status = await net.status(tx);
            if (status && !stop) record({ ...tx, status });
          }
        } catch (e) {
          if (!stop) setError((e as Error).message);
        }
      }
      const waiting = loadView(vault)?.txs.some((x) => x.status === "pending" && x.chain === chain.id);
      if (!stop) timer = setTimeout(load, waiting ? 3000 : 12_000);
    };
    void load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [chain?.id, view.address, view.txs.length]);

  const txs = view.txs.filter((x) => x.chain === chain?.id);
  return (
    <>
      <section class="balance">
        <div class="row">
          <span>Bakiye</span>
          {chains.length > 0 && (
            <select class="push" aria-label="Ağ" value={String(chain?.id)} onChange={(e) => setChain(chains.find((c) => String(c.id) === e.currentTarget.value))}>
              {chains.map((c) => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
            </select>
          )}
        </div>
        <p class="amount">{balance === undefined ? "…" : show(balance)} <span>{chain?.symbol}</span></p>
        {chain?.test && <p>Test ağı: buradaki paranın gerçek değeri yoktur.</p>}
        <div class="row">
          <button type="button" disabled={!chain || balance === undefined} onClick={() => setOpen("send")}>Gönder</button>
          <button type="button" onClick={() => setOpen("receive")}>Al</button>
        </div>
      </section>
      <ErrorLine text={error} />
      <section>
        <h2>Gönderdiklerin</h2>
        {txs.map((x) => (
          <div class="person" key={x.hash}>
            <span class="grow">
              <strong>{show(BigInt(x.value))} {chain?.symbol}</strong>
              <small>{short(x.to)} · {ago(x.ts)}</small>
            </span>
            <span class={x.status === "failed" ? "error" : "meta"}>{{ pending: "Bekliyor", ok: "Tamamlandı", failed: "Başarısız" }[x.status]}</span>
            {chain?.explorer && <a href={`${chain.explorer}/tx/${x.hash}`} target="_blank" rel="noopener noreferrer">İncele</a>}
          </div>
        ))}
        {!txs.length && <p class="meta">Bu ağda henüz bir şey göndermedin. Gelen para bakiyene yansır, burada listelenmez.</p>}
      </section>
      <section class="panel">
        <h2>Cüzdan güvenliği</h2>
        <p>Blok zinciri herkese açıktır: adresini verdiğin kişi bakiyeni ve tüm işlemlerini görebilir.</p>
        <div class="row">
          <button type="button" onClick={() => setOpen("phrase")}>Kelimeleri göster</button>
          <button type="button" class="danger" onClick={() => setOpen("remove")}>Cüzdanı kaldır</button>
        </div>
      </section>
      {open === "send" && chain && <Send chain={chain} view={view} record={record} onClose={() => setOpen(undefined)} />}
      {open === "receive" && <Receive address={view.address} chain={chain} onClose={() => setOpen(undefined)} />}
      {open === "phrase" && <Reveal onClose={() => setOpen(undefined)} />}
      {open === "remove" && (
        <Confirm
          title="Cüzdan bu cihazdan kaldırılsın mı?" action="Cüzdanı kaldır" onClose={() => setOpen(undefined)}
          body="Paran blok zincirinde kalır, ama ona yalnızca cüzdan kelimelerinle ulaşabilirsin. Kelimeleri saklamadıysan paran kalıcı olarak kaybolur."
          onConfirm={() => (removeWallet(), setView(null))}
        />
      )}
    </>
  );
}

function Send({ chain, view, record, onClose }: { chain: Chain; view: View; record: (tx: SentTx) => void; onClose: () => void }) {
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [draft, setDraft] = useState<Draft>();
  const [pw, setPw] = useState("");
  const t = useTask();
  if (!draft)
    return (
      <Modal title={`${chain.symbol} gönder`} onClose={onClose}>
        <form onSubmit={(e) => {
          e.preventDefault();
          void t.run(async () => setDraft(await net.prepare(chain, view.address, to, amount)));
        }}>
          <label>Alıcının adresi<input autocomplete="off" spellcheck={false} required placeholder="0x…" value={to} onInput={(e) => setTo(e.currentTarget.value)} /></label>
          <label>Tutar ({chain.symbol})<input inputMode="decimal" autocomplete="off" required placeholder="0,01" value={amount} onInput={(e) => setAmount(e.currentTarget.value)} /></label>
          <ErrorLine text={t.error} />
          <div class="stack">
            <button class="primary" disabled={t.busy}>{t.busy ? "Hesaplanıyor…" : "Devam et"}</button>
            <button type="button" class="quiet" onClick={onClose}>Vazgeç</button>
          </div>
        </form>
      </Modal>
    );
  return (
    <Modal title="Göndermeyi onayla" onClose={onClose}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        if (await t.run(() => net.send(draft, view.address, pw, record))) onClose();
      }}>
        <dl>
          <dt>Tutar</dt><dd>{show(draft.value)} {chain.symbol}</dd>
          <dt>Alıcı</dt><dd class="address">{draft.to}</dd>
          <dt>Ağ</dt><dd>{chain.name}</dd>
          <dt>Ağ ücreti</dt><dd>en fazla {show(draft.maxFee)} {chain.symbol}</dd>
        </dl>
        <p>Gönderilen para geri alınamaz. Adresi baştan sona kontrol et.</p>
        <Password value={pw} onChange={setPw} />
        <ErrorLine text={t.error} />
        <div class="stack">
          <button class="primary" disabled={t.busy}>{t.busy ? "Gönderiliyor…" : `${show(draft.value)} ${chain.symbol} gönder`}</button>
          <button type="button" class="quiet" disabled={t.busy} onClick={() => setDraft(undefined)}>Geri dön</button>
        </div>
      </form>
    </Modal>
  );
}

function Receive({ address, chain, onClose }: { address: string; chain?: Chain; onClose: () => void }) {
  const qr = useMemo(() => encode(address, { border: 2 }), [address]);
  const path = qr.data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ""))).join("");
  return (
    <Modal title="Adresin" onClose={onClose}>
      <svg class="qr" viewBox={`0 0 ${qr.size} ${qr.size}`} role="img" aria-label="Adresinin karekodu" shape-rendering="crispEdges"><path d={path} /></svg>
      <p class="address">{address}</p>
      <p>Bu adrese yalnızca {chain?.name ?? "Ethereum"} ağından {chain?.symbol ?? "ETH"} gönderilmesini iste. Diğer paraları bu uygulama göstermez.</p>
      <div class="stack">
        <CopyButton text={address} label="Adresi kopyala" />
        <button type="button" class="quiet" onClick={onClose}>Kapat</button>
      </div>
    </Modal>
  );
}

function Reveal({ onClose }: { onClose: () => void }) {
  const [pw, setPw] = useState("");
  const [phrase, setPhrase] = useState("");
  const t = useTask();
  return (
    <Modal title="Cüzdan kelimeleri" onClose={onClose}>
      {phrase && <Phrase phrase={phrase} />}
      <form onSubmit={(e) => {
        e.preventDefault();
        void t.run(async () => setPhrase(await openWallet(pw)));
      }}>
        {!phrase && <Password value={pw} onChange={setPw} />}
        <ErrorLine text={t.error} />
        <div class="stack">
          {!phrase && <button class="primary" disabled={t.busy}>Göster</button>}
          <button type="button" class="quiet" onClick={onClose}>Kapat</button>
        </div>
      </form>
    </Modal>
  );
}
