import { afterAll, expect, test } from "bun:test";
import { Client } from "../src/client";
import { changeDevice, createPhrase, decodeInvite, deriveKeys, deviceBox, lockWithPassword, newId, openDevice, setPanic, unlockWithPassword } from "../src/crypto";
import * as G from "../src/groups";
import { DYES, ebruOf, newEbru } from "../src/look";
import * as F from "../src/follow";
import * as P from "../src/posts";
import * as S from "../src/state";
import { cleanLinks, hasSecretWords, splitLinks } from "../src/text";
import { PASS, breakUp, dms, settle, texts, world } from "./world";

const { srv, confirm, nextPhone, user, invite, befriend, dump } = await world();
afterAll(() => srv.stop());

test("panik parolası: gerçek anahtarı vermez, varlığı kayıttan anlaşılmaz", async () => {
  const phrase = createPhrase();
  const plain = deviceBox(await lockWithPassword(phrase, "asıl parola"));
  const armed = await setPanic(plain, "panik parola", "Ada");
  const sizes = (box: string) => box.split(".").map((x) => x.length);
  expect(sizes(armed)).toEqual(sizes(plain));
  expect(await openDevice(armed, "asıl parola")).toEqual({ phrase });
  await expect(openDevice(armed, "yanlış")).rejects.toThrow("yanlış");
  await expect(setPanic(plain, "asıl parola", "Ada")).rejects.toThrow("farklı");
  await expect(changeDevice(armed, phrase, "panik parola")).rejects.toThrow("farklı");

  const changed = await changeDevice(armed, phrase, "yeni parola");
  expect((await openDevice(changed, "yeni parola")).phrase).toBe(phrase);
  const { phrase: fresh, decoy } = await openDevice(changed, "panik parola");
  expect(fresh).not.toBe(phrase);
  expect(decoy!.name).toBe("Ada");
  expect(sizes(decoy!.box)).toEqual(sizes(plain));
  // Yeni kayıtta gerçek hesaptan iz yok; aynı parola artık boş hesabın parolası
  expect(await openDevice(decoy!.box, "panik parola")).toEqual({ phrase: fresh });
  await expect(openDevice(decoy!.box, "yeni parola")).rejects.toThrow("yanlış");
}, 30_000);

test("panik hesabı bağlantı yokken de açılır, sonra kendini kaydeder", async () => {
  const phrase = createPhrase();
  const real = globalThis.fetch;
  globalThis.fetch = (() => Promise.reject(new TypeError("ağ yok"))) as unknown as typeof fetch;
  const c = await Client.decoy(phrase, "Ada", srv.url);
  expect(c.state.me.name).toBe("Ada");
  await expect(c.sync()).rejects.toThrow("ağ yok");
  globalThis.fetch = real;
  await c.sync();
  expect((await Client.open(phrase, srv.url)).state.me.name).toBe("Ada");
});

test("telefon yedeği veritabanında sunucu anahtarıyla sarılıdır", async () => {
  const phone = nextPhone();
  const phrase = createPhrase();
  const backup = await lockWithPassword(phrase, PASS);
  await Client.create(phrase, "Ada", await confirm(phone), backup, {}, srv.url);
  expect(dump()).not.toContain(backup.split(".")[0]!);
  expect(await unlockWithPassword((await confirm(phone)).backup!, PASS)).toBe(phrase);
});

test("sunucu alıcının anahtarını değiştirirse mesaj gönderilmez", async () => {
  const [a, b] = [await user("Ada"), await user("Bora")];
  await befriend(a, b);
  const { mb } = S.myCard(b.state, b.keys);
  const evil = deriveKeys(createPhrase()).box.publicKey;
  srv.db.query("UPDATE mailbox SET key = ? WHERE id = ?").run(evil, mb);
  const fresh = await Client.open(a.phrase, srv.url); // anahtarı henüz tanımayan cihaz
  await fresh.mutate((s) => S.sendDm(s, b.keys.id, "gizli"));
  await fresh.flush();
  expect(S.live(fresh.state.outbox)).toHaveLength(1);
  srv.db.query("UPDATE mailbox SET key = ? WHERE id = ?").run(b.keys.box.publicKey, mb);
  await fresh.flush();
  await b.sync();
  expect(dms(b)).toEqual(["gizli"]);
});

test("engelleme: ilişki kopar, sonra gelen hiçbir şey işlenmez, kaldırılınca yeniden eklenebilir", async () => {
  const [a, b, c] = [await user("Ada"), await user("Bora"), await user("Cem")];
  await befriend(a, b);
  const open = { name: "Kulüp", about: "", rule: { kind: "free" } as const };
  const [mine, theirs, third] = [
    await a.mutate((s, k) => G.createGroup(s, k, open)), await b.mutate((s, k) => G.createGroup(s, k, open)), await c.mutate((s, k) => G.createGroup(s, k, open)),
  ];
  const join = (who: Client, owner: Client, id: string) =>
    who.mutate((s, k) => G.askToJoin(s, k, G.decodeGroupLink(G.groupLink(owner.state, owner.keys, id))));
  await join(b, a, mine);
  await join(a, b, theirs);
  await join(a, c, third);
  await join(b, c, third);
  await settle(a, b, c);
  await b.mutate((s, k) => (P.addPost(s, k, { text: "önce", group: third, days: 7 }), S.sendDm(s, a.keys.id, "selam")));
  await settle(b, a, c);
  expect(texts(a)).toEqual(["önce"]);

  await a.mutate((s, k) => F.block(s, k, b.keys.id, "Bora"));
  await settle(a, b, c);
  expect([texts(a), dms(a), F.friends(a.state).length]).toEqual([[], [], 0]);
  expect(S.get(a.state.groups, theirs)).toBeUndefined();
  expect(a.state.groups[mine]!.members).toHaveLength(1);
  expect(a.state.groups[third]!.members).toHaveLength(3);

  await b.mutate((s, k) => P.addPost(s, k, { text: "sonra", group: third, days: 7 }));
  await a.mutate((s, k) => P.addPost(s, k, { text: "engellenen görmesin", group: third, days: 7 }));
  await b.mutate((s, k) => F.follow(s, k, decodeInvite(invite(a))));
  await settle(b, a, c, b);
  expect(texts(a)).toEqual(["engellenen görmesin"]);
  expect(texts(b)).toEqual(["sonra", "önce"]);
  expect(texts(c)).toEqual(["engellenen görmesin", "sonra", "önce"]);
  expect(S.get(a.state.contacts, b.keys.id)).toBeUndefined();

  await a.mutate((s) => F.unblock(s, b.keys.id));
  await b.mutate((s) => breakUp(s, a.keys.id));
  await b.mutate((s, k) => F.follow(s, k, decodeInvite(invite(a))));
  await settle(b, a);
  expect(S.get(a.state.contacts, b.keys.id)?.fan).toBe("asked");
});

test("kelime tuzağı ve izleme kodları: cüzdan kelimeleri gönderilemez, bağlantılar temizlenir", async () => {
  const [a, b] = [await user("Deniz"), await user("Bora")];
  await befriend(a, b);
  const words = createPhrase(12);
  for (const text of [words, `al bunlar:\n${words.split(" ").map((w, i) => `${i + 1}) ${w}`).join("\n")}`])
    await expect(a.mutate((s) => S.sendDm(s, b.keys.id, text))).rejects.toThrow("dolandırıcı");
  await expect(a.mutate((s, k) => P.addPost(s, k, { text: words.toUpperCase(), days: 1 }))).rejects.toThrow("dolandırıcı");
  expect(hasSecretWords("The weather is nice and I will always enjoy the garden with my family this summer")).toBe(false);
  await a.mutate((s) => S.sendDm(s, b.keys.id, "bak https://ornek.com/a?utm_source=x&id=5&fbclid=z."));
  await settle(a, b);
  expect(dms(b)).toEqual(["bak https://ornek.com/a?id=5."]);
  expect(cleanLinks("https://a.com/?gclid=1#yer ve https://b.com/?q=1")).toBe("https://a.com/#yer ve https://b.com/?q=1");
  // Kiril а ile yazılmış sahte adres olduğu gibi görünmez
  expect(splitLinks("(https://аpple.com/x)").map((p) => p.text)).toEqual(["(", "xn--pple-43d.com/x", ")"]);
  // Aynı adı ya da göze aynı görünenini kullanan yabancı fark edilir
  for (const name of ["DENİZ ", "Denız", "D\u0435niz", "Den\u0456z", "Deniz\u200b", "\uff24eniz", "D-e-n-i-z", "Denlz"]) expect(F.namesake(b.state, "yabancı", name)?.name).toBe("Deniz");
  for (const name of ["Denizhan", "Derin", "\u2605"]) expect(F.namesake(b.state, "yabancı", name)).toBeUndefined();
  expect(F.namesake(b.state, a.keys.id, "Deniz")).toBeUndefined();
  // Görünmeyen ve yazının yönünü çeviren karakterler ad ya da söz sayılmaz; emoji ve satır sonu bozulmaz
  for (const v of ["\u202e\u0000", "\u3164", "\u200d\u200d", "\ufe0f", " \n ", "\u2800"]) expect(S.clean(v, 40)).toBe("");
  expect(S.clean("\u202ezineD\u3164", 40)).toBe("zineD");
  for (const v of ["bir\niki", "👨\u200d👩\u200d👧 ❤\ufe0f 🇹🇷", "سلام"]) expect(S.clean(v, 40)).toBe(v);
});

test("grup: üye bildirir, yalnızca sahibi herkesten kaldırır", async () => {
  const [a, b, c] = [await user("Ada"), await user("Bora"), await user("Cem")];
  const id = await a.mutate((s, k) => G.createGroup(s, k, { name: "Kulüp", about: "", rule: { kind: "free" } }));
  for (const x of [b, c]) await x.mutate((s, k) => G.askToJoin(s, k, G.decodeGroupLink(G.groupLink(a.state, a.keys, id))));
  await settle(b, c, a);
  const post = await b.mutate((s, k) => P.addPost(s, k, { text: "kötü", group: id, days: 7 }));
  await settle(b, a, c);
  await c.mutate((s) => G.reportPost(s, post, "rahatsız edici"));
  await c.mutate((s, k) => P.deletePost(s, k, post, true)); // üye yalnızca kendinden kaldırabilir
  await settle(c, a, b);
  expect(S.live(a.state.reports).map(([, r]) => [r.post, r.from, r.why])).toEqual([[post, c.keys.id, "rahatsız edici"]]);
  expect(S.live(b.state.reports)).toHaveLength(0);
  expect(texts(b)).toEqual(["kötü"]);
  await a.mutate((s, k) => P.deletePost(s, k, post, true));
  await settle(a, b, c);
  expect([a, b, c].map(texts)).toEqual([[], [], []]);
  expect(S.live(a.state.reports)).toHaveLength(0); // bildirim paylaşımla birlikte kapanır
});

test("mesajda fotoğraf: bir kez açılan iki taraftan ve sunucudan silinir, mesaj geri alınabilir", async () => {
  const [a, b] = [await user("Ada"), await user("Bora")];
  await befriend(a, b);
  const bytes = new Uint8Array(5000).fill(9);
  const [normal, once] = [await a.uploadImage(bytes, 10, 10, 30), await a.uploadImage(bytes, 10, 10, 30)];
  await a.mutate((s) => (S.sendDm(s, b.keys.id, "", normal), S.sendDm(s, b.keys.id, "", once, true)));
  await settle(a, b);
  const got = S.live(b.state.dms).sort((x, y) => x[1].ts - y[1].ts);
  expect(got[0]![1]).toMatchObject({ img: { id: normal.id } });
  expect(got[0]![1].img!.del).toBeUndefined();
  const [id, d] = got[1]!;
  expect(d).toMatchObject({ once: true, img: { id: once.id, del: once.del } });
  expect(await b.fetchImage(d.img!)).toEqual(bytes);
  await a.mutate((s) => S.markOpened(s, id)); // gönderen kendi fotoğrafını açılmış sayamaz
  expect(a.state.dms[id]!.opened).toBeUndefined();
  await b.mutate((s) => S.markOpened(s, id));
  await b.deleteImage(d.img);
  await settle(b, a);
  for (const x of [a, b]) {
    expect(x.state.dms[id]).toMatchObject({ opened: true });
    expect(x.state.dms[id]!.img).toBeUndefined();
  }
  await expect(a.fetchImage(once)).rejects.toThrow("artık yok");

  await b.mutate((s) => S.deleteDm(s, got[0]![0], true)); // başkasınınki yalnızca bizden silinir
  await settle(b, a);
  expect(S.live(a.state.dms)).toHaveLength(2);
  await a.mutate((s) => S.deleteDm(s, id, true));
  await settle(a, b);
  expect(S.live(b.state.dms)).toHaveLength(0);
});

test("arka plan: seçim cihazlar arasında gezer, tanınmayan zemin yok sayılır, yazılar okunur", async () => {
  const [a, b] = [await user("Ada"), await user("Bora")];
  await befriend(a, b);
  const phone = await Client.open(a.phrase, srv.url);
  await a.mutate((s) => S.setLook(s, { theme: "dark", wall: newEbru("gece") }));
  await phone.sync();
  expect(phone.state.look).toMatchObject({ theme: "dark", wall: a.state.look.wall, level: 2 });

  await a.mutate((s, k) => P.addPost(s, k, { text: "zeminli", days: 1, bg: "gul.42" }));
  await settle(a, b);
  expect(S.live(b.state.posts)[0]![1].bg).toBe("gul.42");
  for (const bg of ["url(https://izle.me)", "yok.1", "gul.42;", "constructor.1", "gul.123456", 5]) expect(ebruOf(bg)).toBeUndefined();
  S.apply(b.state, b.keys, { id: newId(), t: "post", ts: Date.now(), from: a.keys.id, to: b.keys.id, b: { text: "sahte", exp: 0, bg: "url(x)" } });
  expect(S.live(b.state.posts).find(([, p]) => p.text === "sahte")![1].bg).toBeUndefined();

  const light = (hex: string) =>
    [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i]!, 0);
  for (const [name, d] of Object.entries(DYES))
    for (const c of d.colors) {
      const [hi, lo] = [light(d.ink), light(c)].sort((x, y) => y - x) as [number, number];
      expect(`${name} ${c} ${(hi + 0.05) / (lo + 0.05) >= 4.5}`).toBe(`${name} ${c} true`);
    }
});

test("gizlilik raporu: sunucu kendi kaydını eksiksiz ve yalnızca sahibine gösterir", async () => {
  const [a, b] = [await user("Ada"), await user("Bora")];
  await befriend(a, b);
  await a.mutate((s) => S.sendDm(s, b.keys.id, "bekleyen"));
  await a.flush();
  const v = await b.serverView();
  expect(v).toMatchObject({ day: Math.floor(Date.now() / S.DAY), inbox: { count: 1 }, phone: { listed: false } });
  expect(v.vault.size).toBeGreaterThan(1000);
  expect(v.vault.sample).toHaveLength(64);
  expect(v.phone!.hash).not.toContain(b.state.me.phone.slice(1));
  expect((await fetch(`${srv.url}/api/me`)).status).toBe(401);
  // Sunucunun sütunları. Buraya bir şey eklenirse "Gizlilik raporu" sayfası da güncellenmeli.
  const columns = srv.db.query<{ t: string; c: string }, []>("SELECT m.name t, group_concat(p.name, ' ') c FROM sqlite_master m, pragma_table_info(m.name) p WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%' GROUP BY m.name").all();
  expect(Object.fromEntries(columns.map((x) => [x.t, x.c]))).toEqual({
    mailbox: "id day key", token: "mb hash exp kind", push: "id mb data", vault: "mb version data", envelope: "id mb day data door", blob: "id exp del data",
    phone: "hash mb backup card", locker: "id day data", meta: "key value", page: "id day rev pass data", talk: "id page exp closed v", say: "n talk id del data", likes: "talk id",
  });
});

test("cüzdanla giriş kaydı iki yıl kullanılmazsa silinir", async () => {
  const words = createPhrase(12);
  const a = await user("Ada");
  await a.linkWallet(words);
  const day = () => srv.db.query<{ day: number }, []>("SELECT day FROM locker").get()!.day;
  srv.db.query("UPDATE locker SET day = day - 300").run();
  expect(await Client.phraseByWallet(words, srv.url)).toBe(a.phrase); // giriş süreyi yeniler
  expect(day()).toBe(Math.floor(Date.now() / S.DAY));
  srv.db.query("UPDATE locker SET day = day - 731").run();
  srv.sweep();
  expect(await Client.phraseByWallet(words, srv.url)).toBeNull();
});
