# Perde

Uçtan uca şifreli küçük bir sosyal ağ. Telefonla ya da kripto cüzdanıyla girilir, sonradan ikisi birbirine bağlanabilir. Ücretsiz, davetli ve ücretli özel gruplar kurulabilir. Cüzdan BTC, ETH, TRX ve dolar (USDT, USDC) taşır; anahtarı yalnızca cihazdadır. Reklam, öneri algoritması, takipçi sayısı ve analitik yoktur.

## Çalıştırma

[Bun](https://bun.sh) gerekir.

```bash
cd social
bun install
bun dev          # http://127.0.0.1:3000, SMS kodu terminale yazılır
bun test
bun run typecheck
bun run demo     # örnek verilerle, sunucusuz önizleme: demo/dist/index.html
```

Tek başına denemek için iki ayrı tarayıcı profili aç, birinin davet bağlantısını diğerinde kullan.

| Değişken | Varsayılan | Açıklama |
| --- | --- | --- |
| `PORT`, `HOST` | `3000`, `127.0.0.1` | Dinlenecek adres |
| `DB` | `perde.sqlite` | Veritabanı dosyası |
| `SMS_WEBHOOK_URL` | yok | Onay kodları buraya `POST {"to","text"}` olarak gider. Verilmezse telefonla kayıt kapalıdır. |
| `SMS_WEBHOOK_TOKEN` | yok | Verilirse `Authorization: Bearer` başlığında gönderilir |
| `SMS_DEV` | kapalı | `1` ise kod SMS yerine terminale yazılır. **Yayında açma.** |
| `PHONE_PEPPER` | üretilir | Telefon özetlerinin anahtarı. Yayında veritabanından ayrı bir yerde sakla ve değiştirme; değişirse kayıtlı numaralar tanınmaz. |
| `BTC_TESTNET_URL` | blockstream.info/testnet/api | Bitcoin test ağı (Esplora arayüzü). Boş verilirse ağ kapanır; diğer test ağları da öyle. |
| `ETH_SEPOLIA_URL` | publicnode.com | Ethereum test ağı (JSON-RPC) |
| `TRON_NILE_URL` | nile.trongrid.io | Tron test ağı (HTTP API) |
| `BTC_MAINNET_URL`, `ETH_MAINNET_URL`, `TRON_MAINNET_URL` | kapalı | Gerçek ağlar. Vermeden önce aşağıdaki cüzdan sınırlarını oku. |
| `TRON_API_KEY` | yok | TronGrid anahtarı |
| `ETH_LOCAL_URL` | kapalı | Yerel geliştirme ağı (zincir kimliği 1337) |
| `TRUST_PROXY` | kapalı | `1` ise hız sınırı için IP, `X-Forwarded-For` başlığının son değerinden okunur. Yalnızca kendi ters vekilin arkasında aç. |
| `MAX_BLOB_BYTES` | 5 GiB | Şifreli görsellerin toplam üst sınırı |

İnternete açarken önüne **HTTPS** sağlayan bir ters vekil (Caddy, nginx) koy ve vekilin erişim kayıtlarını kapat; yoksa IP adresleri orada birikir.

## Özellikler

- Telefonla giriş (SMS kodu ve parola) ya da cüzdanla giriş (12 veya 15 kelime). Ayarlardan ikisi de bağlanır; son giriş yöntemi kaldırılamaz.
- Özel gruplar: ücretsiz (bağlantısı olan girer), davetli (sahibi davet eder ya da onaylar), ücretli (giriş ücretini bir kez ödeyen girer). En çok 100 üye.
- Gizlilik ayarları: numarayla bulunma, numarayı gösterme, istek alma, son görülme, okundu bilgisi, otomatik kilit. İstek alma dışında hepsi başta kapalıdır.
- Metin ve görsel paylaşımı; tüm arkadaşlara ya da seçilen bir çembere
- Silinme süresini kullanıcı seçer: 1 saatten 1 yıla ya da silene kadar. Sonradan değiştirilebilir; paylaşım herkesten ya da yalnızca kendinden silinebilir.
- Arkadaş paylaşımlarında beğeni ve yanıtları yalnızca paylaşan görür; grup paylaşımlarında tüm üyeler görür
- Birebir mesajlaşma
- Görsellerden konum ve cihaz bilgisi (EXIF) cihazdayken silinir
- Pencere odağı kaybedince ekranı örten perde, süresi seçilebilen otomatik kilit
- Cihazlar arası eşitleme
- Cüzdan: BTC, ETH, TRX, USDT (Tron ve Ethereum), USDC (Ethereum). Oluşturma, içe aktarma, alma, gönderme. Aynı kelimeler MetaMask, TronLink ve BIP-84 destekleyen Bitcoin cüzdanlarında aynı adresleri açar.
- Güvenlik numarasıyla kimlik doğrulama

## Nasıl çalışır

Hesabın kelimelerinden birbirinden bağımsız anahtarlar türetilir: sosyal kimlik (Ed25519), şifreleme (X25519), posta kutusu (Ed25519) ve kasa (XSalsa20-Poly1305).

- **Zarf:** Paylaşım, beğeni, mesaj, arkadaşlık isteği, hepsi alıcı başına ayrı şifrelenmiş aynı tip zarftır. Tek kullanımlık anahtarla mühürlenir, gönderenin kimliği ve imzası içindedir, boyutu sabit kademelere tamamlanır.
- **Posta kutusu:** Sunucu zarfı alıcı alana kadar, en çok 30 gün tutar. Teslim için alıcının verdiği anahtar gerekir; sunucuda bunun özeti durur.
- **Telefon:** Sunucu numaranın anahtarlı özetini ve hesabın parolayla şifrelenmiş anahtarını (scrypt) tutar. Yedek, ancak SMS kodu doğrulanınca verilir.
- **Kasa:** Arkadaş listesi ve içerik, sunucuda yalnızca kullanıcının açabildiği tek bir şifreli blok olarak saklanır.

- **Gruplar:** Üye listesi ve kurallar yalnızca üyelerin cihazlarındadır; sunucu grubun varlığını bilmez. Katılma kararını sahibinin uygulaması verir, bu yüzden istekler ve ödemeler sahibi uygulamayı açtığında işlenir.
- **Ücretli giriş:** Para aracısız, doğrudan sahibin cüzdanına gider. Ödeyen, ödeyen adresin sahibi olduğunu imzayla kanıtlar; sahibin uygulaması işlemi zincirden doğrular ve aynı işlemi ikinci kez kabul etmez.
- **Cüzdanla giriş:** Kelimelerden tek yönlü ayrı bir anahtar türetilir. Sunucu yalnızca bu anahtarla açılan şifreli hesap kaydını tutar; cüzdan adresini ya da hangi hesaba ait olduğunu bilmez.

Cüzdanın kelimeleri yalnızca o cihazda, parolayla şifreli saklanır; sunucuya yazılmaz. Cüzdanla giriş bağlıysa kelimelerden türeyen giriş anahtarı şifreli kasada durur, ondan cüzdana dönülemez. Ağ istekleri kimliksiz olarak sunucu üzerinden geçer, böylece düğümler kullanıcının IP adresini görmez.

| Sunucu görür | Sunucu göremez |
| --- | --- |
| Rastgele görünen posta kutusu anahtarları | İsim, sosyal kimlik, arkadaş listesi |
| Bir kutuya zarf geldiği ve boyut kademesi | Gönderen, içerik, içeriğin türü |
| Bağlanan IP adresi (kaydedilmez) | Görsellerin içeriği |
| Kayıt ve arama anında telefon numarası; sonrasında yalnızca özeti | Parola, hesabın ve cüzdanın kelimeleri |
| Numarayla bulunma açıksa o hesabın sosyal kimlik anahtarı | Gizlilik ayarlarının geri kalanı |

## Bilinen sınırlar

Bu sürüm **bağımsız bir güvenlik denetiminden geçmedi**. Hayati risk taşıyan iletişim için kullanma.

- **İleri gizlilik yok.** Hesabın kelimelerini ele geçiren biri, önceden kaydettiği zarfları açabilir. Çözüm, Signal'deki gibi Double Ratchet ya da MLS'dir.
- **Trafik analizi mümkündür.** Kötü niyetli bir sunucu, IP ve zamanlamayı eşleştirip kimin kiminle konuştuğunu ya da aynı görseli kimlerin indirdiğini tahmin edebilir. Tor ya da VPN bunu azaltır.
- **Telefon numarası gizliliği azaltır.** Numara gerçek kişiye bağlıdır; sunucuyu ve özet anahtarını ele geçiren biri kayıtlı numaraları deneyerek bulabilir. SMS sağlayıcısı da numarayı görür. Numarayla arama yapıldığında sunucu kimin hangi numarayı aradığını o an görür.
- **SIM kart ele geçirme:** Saldırgan şifreli yedeği alıp zayıf bir parolayı deneyerek kırabilir ya da numarayı yeni bir hesaba bağlayabilir. Güçlü parola içeriği korur.
- **Numarayla bulunan kişinin anahtarını sunucu verir.** Önemli yazışmalardan önce güvenlik numarasını karşılaştırın.
- **SMS maliyeti:** Numara ve IP başına sınır var, toplam harcama sınırı yok. Bunu SMS sağlayıcında ayarla.
- **Cüzdan varsayılan olarak yalnızca test ağındadır.** Denetlenmemiş bir web cüzdanında, ele geçirilmiş sunucu anahtarı çalabilir. Gerçek ağı bağımsız denetimden önce açma. Gerçek ağlarda hiç denenmedi.
- **Ödeme kişileri birbirine bağlar.** Ücretli grupta ödeyen ve sahibi birbirinin adresini, o adresin herkese açık geçmişini görür. İade yoktur; grup kapansa da para sahibinde kalır.
- **Grup üyeleri birbirinin sosyal kimlik anahtarını görür.** Yeni katılan eski paylaşımları göremez.
- **Cüzdan kelimelerini ele geçiren** hem paraya hem, giriş bağlıysa, hesaba ulaşır.
- **Cüzdan adresi ile IP eşleşebilir.** Sunucu, bir IP'den hangi adresin bakiyesinin sorulduğunu o an görür (kaydetmez).
- **Web uygulamasını sunucu gönderir.** Ele geçirilmiş bir sunucu değiştirilmiş kod sunabilir. Kalıcı çözüm imzalı mobil ya da masaüstü uygulamadır.
- **Sunucu eski kasayı geri verebilir.** İçeriği değiştiremez, ama kasanın önceki bir sürümünü sunabilir.
- **Silme iyi niyete dayanır.** Alıcı ekran görüntüsü alabilir ya da değiştirilmiş bir istemci kullanabilir.
- **Kasa sınırı 30 MB.** Dolarsa önce başkalarından gelen en eski içerik silinir.
- **Bir yıl girilmeyen hesaplar** sunucudan silinir.
- Bildirim ve kötüye kullanım bildirme aracı henüz yok.
