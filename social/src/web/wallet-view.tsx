import { useEffect, useMemo, useState } from "preact/hooks";
import { encode } from "uqr";
import {
  type Asset, type Draft, type SentTx, type WalletView as View, WalletNet, exact, hasWallet, loadView, nativeOf, openWallet,
  type PayProof, type Price, addTx, assetById, priceText, removeWallet, show, storeWallet,
} from "../wallet";
import type { Client } from "../client";
import { deviceKey } from "./gate";
import { unlockWithPassword } from "../crypto";
import { Confirm, CopyButton, ErrorLine, Modal, Page, ago, useTask } from "./ui";
import { MakePhrase, Phrase } from "./words";

const net = new WalletNet();
const short = (a: string) => `${a.slice(0, 8)}…${a.slice(-6)}`;

export function WalletView({ c }: { c: Client }) {
  const vault = c.keys.vault;
  const [view, setView] = useState<View | null>(() => loadView(vault));
  return (
    <>
      <Page title="Cüzdan" />
      {view ? <Wallet vault={vault} view={view} setView={setView} /> : hasWallet() ? <Upgrade vault={vault} onDone={setView} /> : <Setup c={c} onDone={setView} />}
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

/** Cihazda cüzdan var ama adresleri eski sürümden: üzerine yenisi açılmasın, parolayla tamamlansın. */
function Upgrade({ vault, onDone }: { vault: Uint8Array; onDone: (v: View) => void }) {
  const [pw, setPw] = useState("");
  const t = useTask();
  return (
    <form class="panel" onSubmit={(e) => {
      e.preventDefault();
      void t.run(async () => onDone(await storeWallet(await openWallet(pw), pw, vault)));
    }}>
      <h2>Cüzdanını aç</h2>
      <p>Yeni paraların adreslerini oluşturmak için parolan gerekiyor.</p>
      <Password value={pw} onChange={setPw} />
      <ErrorLine text={t.error} />
      <div class="row"><button class="primary" disabled={t.busy}>Aç</button></div>
    </form>
  );
}

function Setup({ c, onDone }: { c: Client; onDone: (v: View) => void }) {
  const [mode, setMode] = useState<"intro" | "new" | "import" | "lock">("intro");
  const [phrase, setPhrase] = useState("");
  const [pw, setPw] = useState("");
  const [login, setLogin] = useState(!c.state.locker.seed);
  const t = useTask();
  if (mode === "intro")
    return (
      <div class="empty">
        <h2>Kendi kripto cüzdanın</h2>
        <p>Bitcoin, Ether, TRX ve dolar (USDT, USDC) tek cüzdanda.</p>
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
          intro="Kâğıda yaz: kaybedersen paranı kimse kurtaramaz, gören herkes paranı alabilir."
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
          if (login) await c.linkWallet(phrase);
          onDone(await storeWallet(phrase, pw, c.keys.vault));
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
      {!c.state.locker.seed && (
        <label class="check">
          <input type="checkbox" checked={login} onChange={(e) => setLogin(e.currentTarget.checked)} />
          Bu cüzdanla da giriş yapabileyim
        </label>
      )}
      <ErrorLine text={t.error} />
      <div class="row">
        <button class="primary" disabled={t.busy}>{t.busy ? "Kilitleniyor…" : "Cüzdanı kaydet"}</button>
        <button type="button" class="quiet" onClick={() => setMode("intro")}>Vazgeç</button>
      </div>
    </form>
  );
}

const COLORS: Record<string, string> = { BTC: "#b35c00", ETH: "#4a5fc1", TRX: "#c2182b", USDT: "#1b7a5e", USDC: "#2366b5" };
const Coin = ({ a }: { a: Asset }) => <span class="avatar coin" aria-hidden="true" style={{ background: COLORS[a.symbol] }}>{a.symbol}</span>;
const STATUS = { pending: "Bekliyor", ok: "Tamamlandı", failed: "Başarısız" };

function Wallet({ vault, view, setView }: { vault: Uint8Array; view: View; setView: (v: View | null) => void }) {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [picked, setPicked] = useState("");
  const [balances, setBalances] = useState<Record<string, bigint | null>>({});
  const [error, setError] = useState("");
  const [open, setOpen] = useState<"send" | "receive" | "phrase" | "remove">();
  const asset = assets.find((a) => a.id === picked) ?? assets[0];

  const record = (tx: SentTx) => {
    const next = addTx(vault, tx);
    if (next) setView(next);
  };

  useEffect(() => {
    net.assets().then(setAssets, (e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!assets.length) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      if (!document.hidden) {
        // Bir ağ yanıt vermese de diğerleri görünsün.
        await Promise.all(assets.map((a) => net.balance(a, view).then(
          (b) => !stop && setBalances((all) => ({ ...all, [a.id]: b })),
          () => !stop && setBalances((all) => ({ ...all, [a.id]: all[a.id] ?? null })),
        )));
        for (const tx of loadView(vault)?.txs ?? []) {
          if (stop || tx.status !== "pending") continue;
          const status = await net.status(tx).catch(() => null);
          if (status && !stop) record({ ...tx, status });
        }
      }
      const waiting = loadView(vault)?.txs.some((x) => x.status === "pending" && Date.now() - x.ts < 120_000);
      if (!stop) timer = setTimeout(load, waiting ? 4000 : 20_000);
    };
    void load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [assets, view.addresses, view.txs.length]);

  const amount = (a: Asset) => {
    const b = balances[a.id];
    return b === undefined ? "…" : b === null ? "—" : show(b, a.decimals);
  };
  const txs = view.txs.filter((x) => x.asset === asset?.id);
  return (
    <>
      {asset && (
        <section class="balance">
          <span>{asset.name} · {asset.net.name} ağı</span>
          <p class="amount">{amount(asset)} <span>{asset.symbol}</span></p>
          {balances[asset.id] === null && <p>Bu ağa şu an ulaşılamıyor, bakiye okunamadı.</p>}
          {asset.net.test && <p>Test ağı: buradaki paranın gerçek değeri yoktur.</p>}
          <div class="row">
            <button type="button" disabled={balances[asset.id] == null} onClick={() => setOpen("send")}>Gönder</button>
            <button type="button" onClick={() => setOpen("receive")}>Al</button>
          </div>
        </section>
      )}
      <ErrorLine text={error} />
      <section>
        <h2>Paraların</h2>
        {assets.map((a) => (
          <button type="button" class="person" key={a.id} aria-pressed={a.id === asset?.id} onClick={() => (setPicked(a.id), scrollTo(0, 0))}>
            <Coin a={a} />
            <span class="grow"><strong>{a.name}</strong><small>{a.net.name}</small></span>
            <span class="sum">{amount(a)} {a.symbol}</span>
          </button>
        ))}
      </section>
      {asset && (
        <section>
          <h2>Gönderdiğin {asset.symbol}</h2>
          {txs.map((x) => (
            <div class="person" key={x.hash}>
              <span class="grow">
                <strong>{show(BigInt(x.value), asset.decimals)} {asset.symbol}</strong>
                <small>{short(x.to)} · {ago(x.ts)}</small>
              </span>
              <span class={x.status === "failed" ? "error" : "meta"}>{STATUS[x.status]}</span>
              {asset.net.explorer && <a href={asset.net.explorer + x.hash} target="_blank" rel="noopener noreferrer">İncele</a>}
            </div>
          ))}
          {!txs.length && <p class="meta">Henüz göndermedin. Gelen para bakiyene yansır, burada listelenmez.</p>}
        </section>
      )}
      <section class="panel">
        <h2>Cüzdan güvenliği</h2>
        <p>Blok zincirleri herkese açıktır: adresini verdiğin kişi o adresin bakiyesini ve tüm işlemlerini görebilir.</p>
        <div class="row">
          <button type="button" onClick={() => setOpen("phrase")}>Kelimeleri göster</button>
          <button type="button" class="danger" onClick={() => setOpen("remove")}>Cüzdanı kaldır</button>
        </div>
      </section>
      {open === "send" && asset && <Send asset={asset} view={view} record={record} onClose={() => setOpen(undefined)} />}
      {open === "receive" && asset && <Receive address={view.addresses[asset.net.address]} asset={asset} onClose={() => setOpen(undefined)} />}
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

function Send({ asset, view, record, onClose }: { asset: Asset; view: View; record: (tx: SentTx) => void; onClose: () => void }) {
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [draft, setDraft] = useState<Draft>();
  const t = useTask();
  if (!draft)
    return (
      <Modal title={`${asset.symbol} gönder`} onClose={onClose}>
        <form onSubmit={(e) => {
          e.preventDefault();
          void t.run(async () => setDraft(await net.prepare(asset, view, to, amount)));
        }}>
          <label>
            Alıcının {asset.net.name} adresi
            <input autocomplete="off" spellcheck={false} required placeholder={{ eth: "0x…", btc: asset.net.test ? "tb1…" : "bc1…", trx: "T…" }[asset.net.kind]} value={to} onInput={(e) => setTo(e.currentTarget.value)} />
          </label>
          <label>Tutar ({asset.symbol})<input inputMode="decimal" autocomplete="off" required placeholder="0,01" value={amount} onInput={(e) => setAmount(e.currentTarget.value)} /></label>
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
      <ConfirmSend draft={draft} record={record} action="gönder" onDone={onClose} onBack={() => setDraft(undefined)} />
    </Modal>
  );
}

function ConfirmSend(p: { draft: Draft; record: (tx: SentTx) => void; proof?: PayProof; action: string; onDone: () => void; onBack: () => void }) {
  const [pw, setPw] = useState("");
  const t = useTask();
  const { asset, value, to, prepared } = p.draft;
  const coin = nativeOf(asset);
  const sum = `${exact(value, asset.decimals)} ${asset.symbol}`;
  return (
    <form onSubmit={async (e) => {
      e.preventDefault();
      if (await t.run(() => net.send(p.draft, pw, p.record, p.proof))) p.onDone();
    }}>
      <dl>
        <dt>Tutar</dt><dd>{sum}</dd>
        <dt>Alıcı</dt><dd class="address">{to}</dd>
        <dt>Ağ</dt><dd>{asset.net.name}</dd>
        <dt>Ağ ücreti</dt><dd>en fazla {exact(prepared.maxFee, coin.decimals)} {coin.symbol}</dd>
      </dl>
      <p>Gönderilen para geri alınamaz. {p.proof ? "Ödeme doğrudan grubun sahibine gider." : "Adresi baştan sona kontrol et."}</p>
      <Password value={pw} onChange={setPw} />
      <ErrorLine text={t.error} />
      <div class="stack">
        <button class="primary" disabled={t.busy}>{t.busy ? "Gönderiliyor…" : `${sum} ${p.action}`}</button>
        <button type="button" class="quiet" disabled={t.busy} onClick={p.onBack}>Vazgeç</button>
      </div>
    </form>
  );
}

/** Belirli bir fiyatı öder; ücretli gruplarda kullanılır. */
export function Pay({ vault, price, title, proof, onClose }: { vault: Uint8Array; price: Price; title: string; proof: PayProof; onClose: () => void }) {
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState("");
  useEffect(() => {
    const view = loadView(vault);
    const asset = assetById(price.asset);
    if (!view) return setError("Ödemek için önce Cüzdan bölümünden bir cüzdan oluştur.");
    if (!asset) return setError("Bu para desteklenmiyor.");
    net.prepare(asset, view, price.address, exact(BigInt(price.amount), asset.decimals)).then(setDraft, (e) => setError(e.message));
  }, []);
  return (
    <Modal title={title} onClose={onClose}>
      {draft
        ? <ConfirmSend draft={draft} record={(tx) => void addTx(vault, tx)} proof={proof} action="öde" onDone={onClose} onBack={onClose} />
        : <>
            <p>Giriş ücreti: <strong>{priceText(price)}</strong></p>
            {error ? <ErrorLine text={error} /> : <p class="meta">Bakiyen ve ağ ücreti hesaplanıyor…</p>}
            <button type="button" class="quiet" onClick={onClose}>Kapat</button>
          </>}
    </Modal>
  );
}

function Receive({ address, asset, onClose }: { address: string; asset: Asset; onClose: () => void }) {
  const qr = useMemo(() => encode(address, { border: 2 }), [address]);
  const path = qr.data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ""))).join("");
  return (
    <Modal title={`${asset.symbol} al`} onClose={onClose}>
      <svg class="qr" viewBox={`0 0 ${qr.size} ${qr.size}`} role="img" aria-label="Adresinin karekodu" shape-rendering="crispEdges"><path d={path} /></svg>
      <p class="address">{address}</p>
      <p>{asset.symbol} yalnızca {asset.net.name} ağından gönderilmeli. Başka ağdan gönderilen para kaybolabilir.</p>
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
