// Sunucuyla konuşan motor. Tarayıcı arayüzünden bağımsızdır, bu yüzden testlerde aynen çalışır.
import {
  type Card, type Keys, type Locker, type PageRef, authMessage, b64, boxPrint, deriveKeys, fromUtf8, isCard, lock, lockWithPassword, lockerSeed, markOf, newId, normalizePhone,
  type Pair, openLocker, openSeal, passOf, random, seal, sha256, signDetached, unb64, unlock, utf8,
} from "./crypto";
import { MAX_SAYS } from "./config";
import { follows } from "./follow";
import { applyVerdict, leaveAll, paymentsToCheck } from "./groups";
import { endOrders, ownJobs, spread } from "./jobs";
import { type PageData, type Person, buildPage, myPage, openPage, pageOf, sealPage } from "./page";
import { type Draft, type Original, type Post, addPost, iLike, takePosts, toggleReact } from "./posts";
import {
  type ImageRef, type OutItem, type Privacy, type State, announceSeen, apply, bellFor, cardOf, fill, get, live, merge, myDoor, newState, prune, queue, serialize,
  setBell, setFace, setLocker, setLook, setPhone, setPrivacy, tomb, upgrade,
} from "./state";
import { type Say, openSay, sealSay, tellLike, tellSay, tellShare, tellUnsay } from "./talk";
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

/** Paylaşımın altındaki konuşma. */
export interface Talk {
  /** Sunucudaki sürümü; değişmediyse yeniden inmez. */
  v: number;
  likes: number;
  liked: boolean;
  closed: boolean;
  count: number;
  /** En yeni yorumlar, eskiden yeniye; en çok `tail` tane. */
  says: Say[];
  /** Açılmayan yorumlar: kutu dolsun diye yollanmış olabilir. */
  junk: string[];
  tail: number;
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
  /** Sunucudaki profil sayfamızın özeti; boşsa yeniden yazılacak. */
  private paged = "";
  /** Profil sayfamız kuralları çiğnediği için kaldırıldıysa sunucunun bildirdiği. */
  pageError = "";
  /** Görüntülenen sayfalar ve konuşmalar, bağlantı, liste ve yorumlarda karşılaşılan kişiler; yalnızca bellekte durur. */
  readonly pages = new Map<string, PageData>();
  readonly talks = new Map<string, Talk>();
  readonly met = new Map<string, Person>();
  private sweeping = new Set<string>();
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
    await send(origin, "POST", "/api/phone/start", json({ phone: normalizePhone(phone) }));
  }

  static async confirmCode(rawPhone: string, code: string, origin = ""): Promise<Ticket> {
    const phone = normalizePhone(rawPhone);
    const res = await send(origin, "POST", "/api/phone/verify", json({ phone, code: code.trim() }));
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
    return this.signed("PUT", "/api/phone", json({ ticket: t.ticket, backup }));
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
    await this.signed("PUT", "/api/phone/backup", json({ backup }));
  }

  async serverView(): Promise<ServerView> {
    return (await this.signed("GET", "/api/me")).json() as Promise<ServerView>;
  }
  /** Profil sayfamızın sunucudaki kilitli hâli. Sunucu onun bu hesaba ait olduğunu bilmediği için ayrıca sorulur. */
  async sealedPage(): Promise<Uint8Array> {
    const ref = myPage(this.state, this.keys);
    return new Uint8Array(await (await this.request("GET", `/api/page/${ref.id}`, undefined, { "x-pass": passOf(ref) })).arrayBuffer());
  }

  /** Bu cihazın bildirim adresini sunucuya yazar ya da siler. Son cihaz da kapanınca arkadaşlardaki zil kalkar. */
  async setAlerts(address: string, on: boolean) {
    const res = await this.signed("PUT", "/api/push", json({ address, on }));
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
    const res = await this.signed("POST", "/api/phone/find", json({ phone: normalizePhone(phone) }));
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
        if (!this.registered || !this.paged) await this.persist();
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
          if (taken.length) await this.signed("POST", "/api/ack", json(taken));
          taken = [];
        }
      });
      this.onStatus(true);
    } catch (e) {
      if (!(e instanceof ApiError)) this.onStatus(false);
      throw e;
    }
    await this.flush();
    await this.greet();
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

  fetchImage(ref: ImageRef): Promise<Uint8Array> {
    return fetchImage(ref, this.origin);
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

  /** Profil fotoğrafı ya da kapağı. */
  async setFacePhoto(what: "photo" | "back", bytes: Uint8Array, w: number, h: number) {
    const img = await this.uploadImage(bytes, w, h, 0);
    const old = this.state.face[what];
    await this.mutate((s) => setFace(s, what === "back" ? { back: img, cover: "photo" } : { photo: img }));
    await this.deleteImage(old);
  }
  async dropFacePhoto() {
    const old = this.state.face.photo;
    await this.mutate((s) => setFace(s, { photo: undefined }));
    await this.deleteImage(old);
  }

  /* ---------- Profil sayfaları, beğeni ve yorum ---------- */

  /** Karşılaşılan kişiyi hatırlar; boş gelen alan bilineni silmez. */
  meet({ id, name, photo, page }: Person) {
    const old = this.met.get(id);
    this.met.set(id, { id, name: name || old?.name || "", photo: photo ?? old?.photo, page: page ?? old?.page });
  }
  /** Kişinin profil sayfasına nasıl ulaşacağımız; bilmiyorsak undefined. */
  refOf(id: string): PageRef | undefined {
    return pageOf(this.state, this.keys, id) ?? this.met.get(id)?.page;
  }

  async page(from: string, ref = this.refOf(from)): Promise<PageData> {
    if (!ref) throw new ApiError(403, "Bu profil sana kapalı.");
    try {
      const page = await fetchPage(from, ref, this.origin);
      this.pages.set(from, page);
      return page;
    } catch (e) {
      if (e instanceof ApiError && (e.status === 403 || e.status === 404)) this.pages.delete(from);
      const slot = `hi.${from}`;
      // Takip ettiğimiz birinin sayfası açılmıyorsa anahtarını kaçırmış olabiliriz; iki günde bir sorarız.
      if (e instanceof ApiError && e.status === 403 && get(this.state.contacts, from)?.follow === "on" && !this.state.outbox[slot])
        await this.mutate((s) => queue(s, s.contacts[from]!, "hi", {}, newId(), slot));
      throw e;
    }
  }

  /** Yeni takip edilenlerin son paylaşımlarını akışa alır. */
  private async greet() {
    for (const [id, { fresh, page }] of follows(this.state)) {
      if (!fresh || !page) continue;
      const { posts } = await this.page(id).catch((e) => (e instanceof ApiError ? { posts: [] } : Promise.reject(e)));
      await this.mutate((s) => {
        const c = get(s.contacts, id);
        if (!c?.fresh) return;
        s.contacts[id] = { ...c, u: c.u + 1, fresh: undefined };
        takePosts(s, id, posts);
      });
    }
  }

  /** Paylaşımın beğeni sayısı ve son `tail` yorumu. */
  async talk(id: string, p: Post, ref: PageRef, tail: number): Promise<Talk> {
    const old = this.talks.get(id);
    const talk = await fetchTalk(id, p, ref, tail, { origin: this.origin, like: hash(markOf(this.keys, "like", id)), old });
    // Engellenen kişinin yorumu görünmez; kendi paylaşımımızdaysa silinir.
    const says = talk.says.filter((x) => !get(this.state.blocked, x.from));
    const hides = says.length < talk.says.length;
    if (p.mine && (talk.junk.length || hides)) void this.sweep(id, p, ref, tail).catch(() => {});
    const shown = hides ? { ...talk, says } : talk;
    this.keep(id, shown);
    return shown;
  }
  /** Paylaşımımızın altından engellediklerimizin yorumlarını ve açılmayanları siler. */
  private async sweep(id: string, p: Post, ref: PageRef, tail: number) {
    if (this.sweeping.has(id)) return;
    this.sweeping.add(id);
    try {
      const { says, junk } = await fetchTalk(id, p, ref, MAX_SAYS, { origin: this.origin });
      await this.dropSays(id, [...junk, ...says.filter((x) => get(this.state.blocked, x.from)).map((x) => x.id)]);
      await this.talk(id, p, ref, tail);
    } finally {
      this.sweeping.delete(id);
    }
  }
  private keep(id: string, talk: Talk) {
    if (this.talks.get(id) === talk) return;
    this.talks.set(id, talk);
    this.onChange();
  }

  /** Beğendik mi. Yorum kutusu inmişse sunucudaki işaretimize, yoksa kendi kaydımıza bakılır. */
  liked(id: string): boolean {
    return this.talks.get(id)?.liked ?? iLike(this.state, this.keys, id);
  }

  /** Beğenir ya da geri alır. `card`: tanımadığımız sahibinin açık profilindeki kartı. */
  async like(id: string, p: Post, ref: PageRef, card?: Card) {
    const old = this.talks.get(id);
    const on = !this.liked(id);
    if (old) this.keep(id, { ...old, liked: on, likes: Math.max(0, old.likes + (on ? 1 : -1)) });
    const mark = markOf(this.keys, "like", id);
    try {
      await this.request(on ? "PUT" : "DELETE", `/api/talk/${id}`, undefined, on ? { "x-pass": passOf(ref), "x-like": hash(mark) } : { "x-delete": mark });
    } catch (e) {
      if (old) this.keep(id, old);
      throw e;
    }
    await this.mutate((s, k) => {
      if (get(s.posts, id) && iLike(s, k, id) !== on) toggleReact(s, k, id);
      const to = p.mine ? undefined : (cardOf(s, p.from) ?? card);
      if (to) tellLike(s, to, id, on);
    });
  }

  async say(id: string, p: Post, ref: PageRef, text: string, re?: Say, card?: Card) {
    const { say, data } = sealSay(this.state, this.keys, id, p, text, re?.re ?? re?.id);
    await this.request("POST", `/api/talk/${id}`, data, { "x-pass": passOf(ref), "x-id": say.id, "x-delete-hash": hash(markOf(this.keys, "say", say.id)) });
    const old = this.talks.get(id);
    if (old) this.keep(id, { ...old, v: 0, count: old.count + 1, says: [...old.says, say] });
    await this.mutate((s, k) => {
      const target = re && (cardOf(s, re.from) ?? this.pages.get(re.from)?.card);
      tellSay(s, k, { id, from: p.from, exp: p.exp }, say, re?.id, p.mine ? undefined : (cardOf(s, p.from) ?? card), target);
    });
  }
  private dropSay(talk: string, id: string) {
    return this.request("POST", "/api/unsay", json({ talk, ids: [id], del: markOf(this.keys, "say", id) }));
  }
  /** Kendi paylaşımımızın altındakileri, kim yazmış olursa olsun, siler. */
  private dropSays(talk: string, ids: string[]) {
    return signedSend(this.keys.page, this.origin, "POST", "/api/unsay", json({ talk, ids }));
  }
  /** Yorumu siler: kendi yazdığımızı ya da kendi paylaşımımızın altındakini. */
  async unsay(id: string, p: Post, say: Say) {
    const own = say.from === this.keys.id;
    await (own ? this.dropSay(id, say.id) : this.dropSays(id, [say.id]))
      .catch((e) => (e instanceof ApiError && e.status === 404 ? undefined : Promise.reject(e)));
    const old = this.talks.get(id);
    if (old?.says.some((x) => x.id === say.id)) this.keep(id, { ...old, v: 0, count: old.count - 1, says: old.says.filter((x) => x.id !== say.id) });
    if (own) await this.mutate((s) => tellUnsay(s, say.id, p.mine ? undefined : cardOf(s, p.from)));
  }

  /** Başkasının paylaşımını kendi takipçilerimize taşır; aslının sahibine haber verir. */
  async share(o: Draft & { of: Original }) {
    const { from, page, id } = o.of;
    const card = from === this.keys.id ? undefined : (cardOf(this.state, from) ?? (page && (await this.page(from, page)).card));
    await this.mutate((s, k) => {
      addPost(s, k, o);
      if (card) tellShare(s, k, card, id);
    });
  }

  /** Takipçilere haber verir, sonra sunucudaki her şeyi siler. */
  async deleteAccount() {
    const s = this.state;
    const photos = [...live(s.posts), ...live(s.dms), ...live(s.steps), ...ownJobs(s)].map(([, x]) => x.img);
    for (const img of [...photos, ...live(s.groups).map(([, g]) => g.photo), s.look.photo, s.face.photo, s.face.back]) await this.deleteImage(img);
    for (const [id, x] of live(s.said)) await this.dropSay(x.post, id).catch(() => {});
    await this.mutate((s, k) => {
      endOrders(s, k);
      leaveAll(s);
      for (const [, c] of live(s.contacts)) if (c.follow || c.fan === "on") queue(s, c, "bye", { re: c.askId });
    });
    await this.flush();
    await signedSend(this.keys.page, this.origin, "DELETE", "/api/page");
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

  /** Teslim anahtarlarının özetleri ve rehberdeki kart. */
  private async register() {
    const [token, door, bell] = [this.state.token.v, this.state.door.v, this.state.bell.v];
    const reach = `${token}.${door}.${bell}`;
    if (this.registered !== reach) {
      await this.signed("PUT", "/api/mailbox", json({ tokenHash: hash(token), doorHash: hash(door), bellHash: bell ? hash(bell) : null, key: b64(this.keys.box.publicKey) }));
      this.registered = reach;
    }
    // Numarayla bulunma açıksa davet kartı rehberde durur, kapalıysa sunucudan silinir.
    const list = this.state.privacy.findable ? door : "-";
    if (this.listed !== list) {
      await this.signed("PUT", "/api/phone/card", json({ card: this.state.privacy.findable ? myDoor(this.state, this.keys) : null }));
      this.listed = list;
    }
  }

  /** Profil sayfasını değiştiyse yeniler. Yazılamazsa sonraki eşitlemede yeniden denenir. */
  private async publish() {
    const { text, talks } = buildPage(this.state, this.keys);
    const ref = myPage(this.state, this.keys);
    const print = hash([ref.key, text, JSON.stringify(talks)].join("\n"));
    if (print === this.paged) return;
    this.paged = "";
    try {
      const body = json({ rev: this.version, pass: hash(passOf(ref)), data: b64(sealPage(this.keys, ref, text)), talks });
      await signedSend(this.keys.page, this.origin, "PUT", "/api/page", body);
      this.pageError = "";
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 403) return;
      this.pageError = e.message;
    }
    this.paged = print;
  }

  private async persist() {
    await this.register();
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
    // Birleşme öbür cihazın daha yeni anahtarlarını getirmiş olabilir.
    await this.register();
    await this.publish();
  }

  /* ---------- HTTP ---------- */

  private signed(method: string, path: string, body?: Uint8Array, headers: Record<string, string> = {}) {
    return signedSend(this.keys.mailbox, this.origin, method, path, body, headers);
  }

  private request(method: string, path: string, body?: Uint8Array, headers: Record<string, string> = {}) {
    return send(this.origin, method, path, body, headers);
  }
}

const json = (v: unknown) => utf8(JSON.stringify(v));
const hash = (secret: string) => b64(sha256(utf8(secret)));

/* Bunlar hesap istemez: açık profil bağlantısını açan ziyaretçi de kullanır. */

export async function fetchImage(ref: ImageRef, origin = ""): Promise<Uint8Array> {
  const res = await send(origin, "GET", `/api/blob/${ref.id}`);
  return unlock(new Uint8Array(await res.arrayBuffer()), unb64(ref.key));
}
export async function fetchPage(from: string, ref: PageRef, origin = ""): Promise<PageData> {
  const res = await send(origin, "GET", `/api/page/${ref.id}`, undefined, { "x-pass": passOf(ref) });
  return openPage(ref, from, new Uint8Array(await res.arrayBuffer()));
}
export async function fetchTalk(id: string, p: Post, ref: PageRef, tail: number, o: { origin?: string; like?: string; old?: Talk } = {}): Promise<Talk> {
  const old = o.old && o.old.tail >= tail ? o.old : undefined;
  const res = await send(o.origin ?? "", "GET", `/api/talk/${id}`, undefined, {
    "x-pass": passOf(ref), "x-tail": String(tail), ...(o.like && { "x-like": o.like }), ...(old && { "x-v": String(old.v) }),
  });
  const { says, ...rest } = (await res.json()) as Omit<Talk, "says" | "tail" | "junk"> & { says?: { id: string; d: string }[] };
  if (!says) return old!;
  const known = new Map(o.old?.says.map((x) => [x.id, x]));
  const all = says.map((x) => ({ id: x.id, say: known.get(x.id) ?? openSay(id, p.tk ?? "", x.id, unb64(x.d)) }));
  return { ...rest, tail, says: all.flatMap((x) => x.say ?? []), junk: all.filter((x) => !x.say).map((x) => x.id) };
}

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
