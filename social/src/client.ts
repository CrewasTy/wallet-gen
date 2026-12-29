// Sunucuyla konuşan motor. Tarayıcı arayüzünden bağımsızdır, bu yüzden testlerde aynen çalışır.
import {
  type Card, type Keys, type Locker, authMessage, b64, boxPrint, deriveKeys, fromUtf8, isCard, lock, lockWithPassword, lockerSeed, newId, normalizePhone,
  openLocker, openSeal, random, seal, sha256, signDetached, unb64, unlock, utf8,
} from "./crypto";
import { applyVerdict, leaveAll, paymentsToCheck } from "./groups";
import { endOrders, ownJobs, spread } from "./jobs";
import {
  type ImageRef, type OutItem, type Privacy, type State, announceSeen, apply, bellFor, cardOf, fill, friends, live, merge, myCard, newState, prune, queue, serialize,
  setBell, setLocker, setLook, setPhone, setPrivacy, tomb, upgrade,
} from "./state";
import type { Price } from "./wallet";

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** Telefon onayının sonucu. `backup`, bu numaraya kayıtlı hesabın parolayla şifrelenmiş anahtarıdır. */
export interface Ticket {
  phone: string;
  ticket: string;
  backup: string | null;
}

/** Sunucunun bu hesap hakkında tuttuğu her şey. */
export interface ServerView {
  /** Son etkin olunan gün (1970'ten beri gün sayısı); saat tutulmaz. */
  day: number;
  /** Kasanın boyutu ve ilk baytları: sunucunun gördüğü hali. */
  vault: { size: number; sample: string };
  inbox: { count: number; size: number };
  phone: { hash: string; listed: boolean } | null;
  /** Bildirim adresi kayıtlı cihaz sayısı. */
  devices: number;
}

export type Verify = (price: Price, hash: string, text: string, sig: string) => Promise<boolean | null>;

const SEEN_EVERY = 15 * 60_000;
/** Bu kadar mesajda bir kasa kaydedilir. Uzun aradan sonra her sayfada bütün kasayı yüklemek gerekmesin. */
const SAVE_EVERY = 1000;
/** Cüzdanla giriş kaydı iki yıl kullanılmazsa silinir. Rastgele bir anda, ortalama birkaç saatlik kullanımda bir yenilenir. */
const LOCKER_ODDS = 1 / 3000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Client {
  state!: State;
  readonly keys: Keys;
  onChange = () => {};
  onStatus = (_online: boolean) => {};
  /** Art arda teslimatlar arasındaki rastgele bekleme üst sınırı (ms). */
  jitter = 150;
  private version = 0;
  private registered = "";
  private listed = "";
  private boxKeys = new Map<string, Uint8Array>();
  private seenAt = 0;
  private dirty = false;
  private closed = false;
  private chain: Promise<unknown> = Promise.resolve();
  private flushing?: Promise<void>;

  private constructor(readonly phrase: string, private readonly origin: string) {
    this.keys = deriveKeys(phrase);
  }

  static async requestCode(phone: string, origin = "") {
    await send(origin, "POST", "/api/phone/start", utf8(JSON.stringify({ phone: normalizePhone(phone) })));
  }

  static async confirmCode(rawPhone: string, code: string, origin = ""): Promise<Ticket> {
    const phone = normalizePhone(rawPhone);
    const res = await send(origin, "POST", "/api/phone/verify", utf8(JSON.stringify({ phone, code: code.trim() })));
    return { phone, ...((await res.json()) as { ticket: string; backup: string | null }) };
  }

  /** Cüzdan kelimelerine bağlı hesabın anahtarını getirir; bağlı hesap yoksa null. */
  static async phraseByWallet(words: string, origin = ""): Promise<string | null> {
    const l = openLocker(lockerSeed(words));
    try {
      const res = await signedSend(l.sign, origin, "GET", "/api/locker");
      return fromUtf8(unlock(new Uint8Array(await res.arrayBuffer()), l.key));
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  }

  static async exists(phrase: string, origin = ""): Promise<boolean> {
    return (await new Client(phrase, origin).fetchVault()) !== null;
  }

  /** Bundan sonra bu hesaba cüzdan kelimeleriyle de girilebilir. */
  async linkWallet(words: string) {
    const seed = lockerSeed(words);
    if (this.state.locker.seed === seed) return;
    if (await Client.phraseByWallet(words, this.origin)) throw new Error("Bu cüzdan başka bir hesaba bağlı.");
    await this.saveLocker(seed);
    await this.dropLocker();
    await this.mutate((s) => setLocker(s, seed));
  }

  private saveLocker(seed: string) {
    const l: Locker = openLocker(seed);
    return signedSend(l.sign, this.origin, "PUT", "/api/locker", lock(utf8(this.phrase), l.key));
  }

  private async dropLocker() {
    if (this.state.locker.seed) await signedSend(openLocker(this.state.locker.seed).sign, this.origin, "DELETE", "/api/locker");
  }

  async unlinkWallet() {
    if (!this.state.me.phone) throw new Error("Önce telefon numaranı bağla; yoksa hesabına giremezsin.");
    await this.dropLocker();
    await this.mutate((s) => setLocker(s, ""));
  }

  async unlinkPhone() {
    if (!this.state.locker.seed) throw new Error("Önce cüzdanını bağla; yoksa hesabına giremezsin.");
    await this.signed("DELETE", "/api/phone");
    await this.mutate((s) => (setPhone(s, ""), setPrivacy(s, { findable: false, showPhone: false })));
  }

  /** Ücretli gruplarda gelen ödemeleri zincirden doğrular. */
  async checkPayments(verify: Verify) {
    for (const p of paymentsToCheck(this.state)) {
      const ok = await verify(p.price, p.hash, p.text, p.sig).catch(() => null);
      if (ok !== null || p.expired) await this.mutate((s, k) => applyVerdict(s, k, p.key, ok === true));
    }
  }

  /** `t` yoksa hesap numarasız açılır. `backup`: kurtarma ifadesinin parolayla şifrelenmiş hali; yeni cihazda telefonla girişi sağlar. */
  static async create(phrase: string, name: string, t: Ticket | null, backup: string, privacy: Partial<Privacy> = {}, origin = "") {
    const c = Client.blank(phrase, name, origin, t?.phone);
    c.state.privacy = { ...c.state.privacy, ...privacy, u: Date.now() };
    if (t) await c.bindPhone(t, backup);
    await c.exclusive(() => c.persist());
    return c;
  }

  private static blank(phrase: string, name: string, origin: string, phone?: string) {
    const c = new Client(phrase, origin);
    c.state = newState(name, phone);
    c.dirty = true;
    return c;
  }

  /** Panik parolasıyla açılan boş hesap. Bağlantı yokken de açılır; sunucudaki kaydı ilk eşitlemede tamamlanır. */
  static async decoy(phrase: string, name: string, origin = "") {
    const c = Client.blank(phrase, name, origin);
    await c.exclusive(() => c.persist()).catch(() => {});
    return c;
  }

  static async open(phrase: string, origin = "") {
    const c = new Client(phrase, origin);
    const remote = await c.fetchVault();
    if (!remote) throw new Error("Bu kurtarma ifadesiyle bir hesap bulunamadı.");
    c.state = remote;
    await c.sync();
    return c;
  }

  private bindPhone(t: Ticket, backup: string) {
    return this.signed("PUT", "/api/phone", utf8(JSON.stringify({ ticket: t.ticket, backup })));
  }

  async changePhone(t: Ticket, backup: string) {
    await this.bindPhone(t, backup);
    this.listed = "";
    await this.mutate((s) => setPhone(s, t.phone));
  }

  /** Yeni cihazda telefonla girişte sorulacak parolayı değiştirir. */
  async changePassword(password: string) {
    if (!this.state.me.phone) return;
    const backup = await lockWithPassword(this.phrase, password);
    await this.signed("PUT", "/api/phone/backup", utf8(JSON.stringify({ backup })));
  }

  async serverView(): Promise<ServerView> {
    return (await this.signed("GET", "/api/me")).json() as Promise<ServerView>;
  }

  /** Bu cihazın bildirim adresini sunucuya yazar ya da siler. Son cihaz da kapanınca arkadaşlardaki zil kalkar. */
  async setAlerts(address: string, on: boolean) {
    const res = await this.signed("PUT", "/api/push", utf8(JSON.stringify({ address, on })));
    const { devices } = (await res.json()) as { devices: number };
    if (devices > 0 !== (this.state.bell.v !== "")) await this.mutate((s) => setBell(s, devices > 0));
  }

  /** `address`: bildirim bu cihazda açıksa adresi. Hiçbir cihaz kalmamışsa arkadaşlardaki zil de kalkar. */
  async renewAlerts(address?: string) {
    if (!this.state.bell.v) return;
    if (address) await this.setAlerts(address, true);
    else if (!(await this.serverView()).devices) await this.mutate((s) => setBell(s, false));
  }

  setPrivacy(patch: Partial<Omit<Privacy, "u">>) {
    return this.mutate((s) => setPrivacy(s, patch));
  }

  /** Numarasıyla bulunmaya izin vermiş kişinin kartını getirir. */
  async findByPhone(phone: string): Promise<Card> {
    const res = await this.signed("POST", "/api/phone/find", utf8(JSON.stringify({ phone: normalizePhone(phone) })));
    const { card } = (await res.json()) as { card: unknown };
    if (!isCard(card)) throw new Error("Sunucudan geçersiz yanıt geldi.");
    return card;
  }

  /** Kullanıcı etkinken çağrılır; son görülmeyi en çok 15 dakikada bir bildirir. */
  async active() {
    if (!this.state.privacy.lastSeen || Date.now() - this.seenAt < SEEN_EVERY) return;
    this.seenAt = Date.now();
    await this.mutate(announceSeen);
  }

  close() {
    this.closed = true;
    this.onChange = () => {};
    this.onStatus = () => {};
  }

  /** Durumu değiştirir, kasaya yazar, sonra teslimatı arka planda başlatır. */
  async mutate<T>(fn: (s: State, k: Keys) => T): Promise<T> {
    const result = await this.exclusive(async () => {
      const r = fn(this.state, this.keys);
      this.dirty = true;
      this.onChange();
      await this.persist();
      return r;
    });
    void this.flush().catch(() => {});
    return result;
  }

  /** Hemen uygular, arka planda kaydeder. Görünüm gibi hata vermeyen tek kayıtlık ayarlar için. */
  tweak(fn: (s: State) => void) {
    fn(this.state);
    this.onChange();
    return this.mutate(() => {});
  }

  /** Posta kutusunu boşaltır. Zarflar ancak kasa kaydedildikten sonra sunucudan silinir. `here` değilse bekleyen bildirim iptal olmaz. */
  async sync(here = true): Promise<void> {
    if (this.closed) return;
    try {
      await this.exclusive(async () => {
        if (!this.registered) await this.persist();
        let taken: number[] = [];
        for (let more = true; more; ) {
          const box = await this.signed("GET", "/api/inbox", undefined, { "x-after": String(taken.at(-1) ?? 0), ...(!here && { "x-away": "1" }) });
          const { version, items, more: rest } = (await box.json()) as {
            version: number; items: { id: number; d: string }[]; more: boolean;
          };
          let changed = false;
          if (version > this.version) {
            const remote = await this.fetchVault();
            if (remote) this.state = merge(this.state, remote);
            changed = true;
          }
          for (const { d } of items) {
            // Bozuk bir mesaj atılır; arkasındakileri bekletmesin.
            try {
              const m = openSeal(this.keys, unb64(d));
              if (m) apply(this.state, this.keys, m);
            } catch {}
          }
          if (prune(this.state)) this.dirty = true;
          if (items.length) this.dirty = changed = true;
          if (changed || this.dirty) this.onChange();
          taken.push(...items.map((i) => i.id));
          more = rest;
          if (more && taken.length < SAVE_EVERY) continue;
          await this.persist();
          if (taken.length) await this.signed("POST", "/api/ack", utf8(JSON.stringify(taken)));
          taken = [];
        }
      });
      this.onStatus(true);
    } catch (e) {
      if (!(e instanceof ApiError)) this.onStatus(false);
      throw e;
    }
    await this.flush();
    const { seed } = this.state.locker;
    if (seed && Math.random() < LOCKER_ODDS) await this.saveLocker(seed).catch(() => {});
  }

  /** Alıcının şifreleme anahtarını sunucudan alır; özeti kartındakiyle tutmazsa kullanmaz. */
  private async boxKeyOf(card: Card): Promise<Uint8Array> {
    let key = this.boxKeys.get(card.box);
    if (!key) {
      key = new Uint8Array(await (await this.request("GET", `/api/key/${card.mb}`)).arrayBuffer());
      if (boxPrint(key) !== card.box) throw new ApiError(409, "Alıcının anahtarı doğrulanamadı.");
      this.boxKeys.set(card.box, key);
    }
    return key;
  }

  flush(): Promise<void> {
    return (this.flushing ??= this.deliver().finally(() => (this.flushing = undefined)));
  }

  /** Bekleyen zarfları karışık alıcı sırasıyla bırakır; aynı alıcıya gidenlerin sırası korunur. */
  private async deliver() {
    const failed = new Set<string>();
    /** Biten kayıtlar ve bittikleri andaki halleri: o arada yenisi yazıldıysa o da gider. */
    const done = new Map<string, number>();
    while (!this.closed) {
      const heads = new Map<string, [string, OutItem]>();
      for (const e of live(this.state.outbox).sort((x, y) => x[1].msg.ts - y[1].msg.ts)) {
        const to = e[1].card.sign;
        if (done.get(e[0]) !== e[1].u && !failed.has(to) && !heads.has(to)) heads.set(to, e);
      }
      if (!heads.size) break;
      const batch = [...heads.values()];
      for (let i = batch.length - 1; i > 0; i--) {
        const j = Math.floor((random(1)[0]! / 256) * (i + 1));
        [batch[i], batch[j]] = [batch[j]!, batch[i]!];
      }
      for (const [oid, item] of batch) {
        const card = cardOf(this.state, item.card.sign) ?? item.card;
        const msg = fill(this.state, this.keys, item);
        if (!msg) {
          done.set(oid, item.u);
          continue;
        }
        try {
          const envelope = seal(this.keys, card, await this.boxKeyOf(card), msg);
          const drop = (token: string) => this.request("POST", `/api/send/${card.mb}`, envelope, { "x-token": token });
          const bell = bellFor(this.state, item);
          await drop(bell ?? card.token).catch((e) => {
            // Zili değişmiş ya da kapatmışsa sessizce bırakılır.
            if (bell && e instanceof ApiError && e.status === 403) return drop(card.token);
            throw e;
          });
          done.set(oid, item.u);
        } catch (e) {
          if (!(e instanceof ApiError)) this.onStatus(false);
          // Kutu silinmişse tekrar denemenin anlamı yok; diğer hatalar sonraki turda denenir.
          if (e instanceof ApiError && e.status === 404) done.set(oid, item.u);
          else failed.add(card.sign);
        }
        if (this.jitter) await sleep(random(1)[0]! / 256 * this.jitter);
      }
    }
    if (!done.size) return;
    await this.exclusive(async () => {
      const now = Date.now();
      for (const [id, u] of done) if (this.state.outbox[id]?.u === u) tomb(this.state.outbox, id, now);
      this.dirty = true;
      await this.persist();
    });
  }

  /* ---------- Görseller ---------- */

  async setImageDays(ref: ImageRef, days: number) {
    if (ref.del) await this.request("PUT", `/api/blob/${ref.id}`, undefined, { "x-delete": ref.del, "x-days": String(Math.ceil(days)) });
  }

  async uploadImage(bytes: Uint8Array, w: number, h: number, days: number): Promise<ImageRef> {
    const key = random(32);
    const del = b64(random(16));
    const res = await this.request("POST", "/api/blob", lock(bytes, key), {
      "x-days": String(Math.ceil(days)),
      "x-delete-hash": b64(sha256(utf8(del))),
    });
    return { id: ((await res.json()) as { id: string }).id, key: b64(key), w, h, del };
  }

  async fetchImage(ref: ImageRef): Promise<Uint8Array> {
    const res = await this.request("GET", `/api/blob/${ref.id}`);
    return unlock(new Uint8Array(await res.arrayBuffer()), unb64(ref.key));
  }

  async deleteImage(ref?: ImageRef) {
    if (ref?.del) await this.request("DELETE", `/api/blob/${ref.id}`, undefined, { "x-delete": ref.del }).catch(() => {});
  }

  /** Arka plan fotoğrafını değiştirir. Fotoğraf kasada değil, ayrı bir şifreli dosyada durur. */
  async setWallPhoto(bytes: Uint8Array, w: number, h: number) {
    const photo = await this.uploadImage(bytes, w, h, 0);
    const old = this.state.look.photo;
    await this.mutate((s) => setLook(s, { wall: "photo", photo }));
    await this.deleteImage(old);
  }

  /** Arkadaşlara haber verir, sonra sunucudaki her şeyi siler. */
  async deleteAccount() {
    const s = this.state;
    const photos = [...live(s.posts), ...live(s.dms), ...live(s.steps), ...ownJobs(s)].map(([, x]) => x.img);
    for (const img of [...photos, ...live(s.groups).map(([, g]) => g.photo), s.look.photo]) await this.deleteImage(img);
    await this.mutate((s, k) => {
      endOrders(s, k);
      leaveAll(s);
      for (const [, c] of friends(s)) queue(s, c, "bye", {});
    });
    await this.flush();
    await this.dropLocker();
    await this.signed("DELETE", "/api/account");
    this.close();
  }

  /* ---------- Kasa ---------- */

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn);
    this.chain = run.catch(() => {});
    return run;
  }

  private async fetchVault(): Promise<State | null> {
    try {
      const res = await this.signed("GET", "/api/vault");
      const state = upgrade(JSON.parse(fromUtf8(unlock(new Uint8Array(await res.arrayBuffer()), this.keys.vault))));
      this.version = Number(res.headers.get("x-version"));
      return state;
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  }

  private async persist() {
    const hash = (token: string) => b64(sha256(utf8(token)));
    const [token, bell] = [this.state.token.v, this.state.bell.v];
    if (this.registered !== `${token}.${bell}`) {
      await this.signed("PUT", "/api/mailbox", utf8(JSON.stringify({ tokenHash: hash(token), bellHash: bell ? hash(bell) : null, key: b64(this.keys.box.publicKey) })));
      this.registered = `${token}.${bell}`;
    }
    // Numarayla bulunma açıksa davet kartı rehberde durur, kapalıysa sunucudan silinir.
    const list = this.state.privacy.findable ? this.state.token.v : "-";
    if (this.listed !== list) {
      const card = this.state.privacy.findable ? myCard(this.state, this.keys) : null;
      await this.signed("PUT", "/api/phone/card", utf8(JSON.stringify({ card })));
      this.listed = list;
    }
    if (this.dirty) spread(this.state, this.keys);
    for (let attempt = 0; this.dirty; attempt++) {
      try {
        const body = lock(utf8(serialize(this.state)), this.keys.vault);
        const res = await this.signed("PUT", "/api/vault", body, { "x-base": String(this.version) });
        this.version = ((await res.json()) as { version: number }).version;
        this.dirty = false;
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 409 || attempt > 5) throw e;
        const remote = await this.fetchVault(); // başka bir cihaz araya girdi
        if (remote) this.state = merge(this.state, remote);
        else this.version = 0;
        this.onChange();
      }
    }
  }

  /* ---------- HTTP ---------- */

  private signed(method: string, path: string, body?: Uint8Array, headers: Record<string, string> = {}) {
    return signedSend(this.keys.mailbox, this.origin, method, path, body, headers);
  }

  private request(method: string, path: string, body?: Uint8Array, headers: Record<string, string> = {}) {
    return send(this.origin, method, path, body, headers);
  }
}

type Pair = { publicKey: Uint8Array; secretKey: Uint8Array };
function signedSend(pair: Pair, origin: string, method: string, path: string, body?: Uint8Array, headers: Record<string, string> = {}) {
  const ts = String(Date.now());
  const nonce = newId();
  const sig = signDetached(authMessage(method, path, ts, nonce, body ?? new Uint8Array()), pair.secretKey);
  return send(origin, method, path, body, { ...headers, "x-key": b64(pair.publicKey), "x-ts": ts, "x-nonce": nonce, "x-sig": b64(sig) });
}

async function send(origin: string, method: string, path: string, body?: Uint8Array, headers: Record<string, string> = {}) {
  const res = await fetch(origin + path, {
    method, headers, body: body as BodyInit | undefined, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
  });
  if (!res.ok) {
    const text = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(res.status, text?.error ?? `Sunucu hatası (${res.status})`);
  }
  return res;
}
