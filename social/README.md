# Perde

Kimin neyi göreceğini senin seçtiğin, uçtan uca şifreli sosyal uygulama. Profil, takipçiler, paylaşım, yorum, mesaj, özel gruplar, iş vitrini ve cüzdan bir arada. Reklam, öneri algoritması ve izleyici yoktur.

- [Bilgisayarında dene](#bilgisayarında-dene)
- [İnternete aç](#internete-aç)
- [Ayarlar](#ayarlar)
- [İçinde ne var](#içinde-ne-var)
- [Nasıl çalışır](#nasıl-çalışır)
- [Bilinen sınırlar](#bilinen-sınırlar)
- [Herkese açmadan önce](#herkese-açmadan-önce)

## Bilgisayarında dene

[Bun](https://bun.sh) gerekir.

```bash
cd social
bun install
bun dev          # http://127.0.0.1:3000, SMS kodu terminale yazılır
bun test
bun run typecheck
bun run demo     # örnek verilerle, sunucusuz önizleme: demo/dist/index.html
```

Önizlemede örnekler her yenilemede baştan kurulur; orada açtığın hesap yalnızca o tarayıcıda saklanır.

Tek başına denemek için iki ayrı tarayıcı profili aç, birinin profil bağlantısını ötekinde aç.

Bir önceki sürümün veritabanı kendiliğinden yükseltilir. Açılışta "eski bir deneme sürümünden kalma" hatası görürsen `perde.sqlite` dosyasını sil.

## İnternete aç

Gerekenler: [Docker](https://docs.docker.com/engine/install/) kurulu bir Linux sunucu ve bu sunucuyu gösteren bir alan adı. 80 ve 443 numaralı kapılar açık olmalı.

```bash
cd social
cp .env.example .env     # içini doldur: alan adı, işletenin adı ve iletişimi, PHONE_PEPPER
docker compose up -d --build
```

HTTPS sertifikası kendiliğinden alınır ve yenilenir. Erişim kaydı tutulmaz. Telefonla giriş için bir SMS şirketiyle anlaşıp `SMS_WEBHOOK_URL` vermen gerekir; vermezsen uygulama yalnızca cüzdanla girişi gösterir. Kendi ters vekilini kullanacaksan `TRUST_PROXY=1` ver ve vekilin erişim kayıtlarını kapat, yoksa IP adresleri orada birikir.

**Güncelleme:** `git pull && docker compose up -d --build`

**Yedek:** Her gece almak için sunucunun `crontab` dosyasına ekle:

```cron
0 4 * * * cd /yol/social && docker compose exec -T perde bun src/backup.ts && docker compose cp perde:/data/yedek ./
```

Yedekler `yedek` klasörüne kopyalanır. Yedekte kullanıcıların sildikleri de bulunduğu için komut 7 günden eskileri siler. Dışarı kopyaladıklarını da 7 günden uzun tutma: uygulamadaki gizlilik bildirimi bu süreyi söylüyor.

**Yedekten dönme:** Eski veritabanı silinmez, uygulama yedeğin kopyasıyla açılır.

```bash
docker compose exec -T perde sh -c 'umask 077; cat > /data/geri.sqlite' < yedek/perde-YIL-AY-GÜN.sqlite
echo 'DB=/data/geri.sqlite' >> .env
docker compose up -d
```

Yeni bir sunucuya taşınırken de aynı üç komut yeterlidir; `.env` dosyasını, özellikle `PHONE_PEPPER` değerini de taşı.

**Kurallara aykırı profil:** Herkese açık bir profil sana bildirilirse bağlantısını açıp bak, gerekiyorsa kaldır. Sayfası, altındaki yorumlarla birlikte silinir ve aynı hesap yeniden profil sayfası açamaz.

```bash
docker compose exec -T perde bun src/remove.ts "<profil bağlantısı>"
```

Gizli profilleri göremezsin ve kaldıramazsın.

## Ayarlar

| Değişken | Varsayılan | Açıklama |
| --- | --- | --- |
| `DOMAIN` | yok | Docker kurulumunda uygulamanın adresi |
| `OPERATOR_NAME` | boş | Sunucuyu işletenin adı; uygulamadaki gizlilik bildiriminde görünür |
| `OPERATOR_CONTACT` | boş | İşletenin e-postası ya da `https` adresi; bildirimde görünür. Google, Apple ve Mozilla'nın bildirim servisleri de bunu istediği için **boşsa bildirimler kapalıdır**. |
| `PHONE_PEPPER` | üretilir | Telefon özetlerinin anahtarı. Yayında kendin üret, veritabanından ayrı bir yerde sakla ve değiştirme; değişirse kayıtlı numaralar tanınmaz. |
| `SMS_WEBHOOK_URL` | yok | Onay kodları buraya `POST {"to","text"}` olarak gider. Verilmezse telefonla kayıt kapalıdır. |
| `SMS_WEBHOOK_TOKEN` | yok | Verilirse `Authorization: Bearer` başlığında gönderilir |
| `SMS_DEV` | kapalı | `1` ise kod SMS yerine terminale yazılır. **Yayında açma.** |
| `BTC_TESTNET_URL` | blockstream.info/testnet/api | Bitcoin test ağı (Esplora arayüzü). Boş verilirse ağ kapanır; diğer test ağları da öyle. |
| `ETH_SEPOLIA_URL` | publicnode.com | Ethereum test ağı (JSON-RPC) |
| `TRON_NILE_URL` | nile.trongrid.io | Tron test ağı (HTTP API) |
| `BTC_MAINNET_URL`, `ETH_MAINNET_URL`, `TRON_MAINNET_URL` | kapalı | Gerçek ağlar. Vermeden önce [sınırları](#bilinen-sınırlar) oku. |
| `TRON_API_KEY` | yok | TronGrid anahtarı |
| `CRYPTO_FEES` | kapalı | `1` ise gerçek kripto parayla grup ücreti alınabilir. Vermeden önce [yasal notları](#herkese-açmadan-önce) oku. |
| `ETH_LOCAL_URL` | kapalı | Yerel geliştirme ağı (zincir kimliği 1337) |
| `PORT`, `HOST`, `DB` | `3000`, `127.0.0.1`, `perde.sqlite` | Dinlenecek adres ve veritabanı dosyası |
| `TRUST_PROXY` | kapalı | `1` ise hız sınırı için IP, `X-Forwarded-For` başlığının son değerinden okunur. Yalnızca kendi ters vekilinin arkasında aç; Docker kurulumunda açık gelir. |
| `MAX_BLOB_BYTES` | 5 GiB | Şifreli görsellerin toplam üst sınırı |

## İçinde ne var

**Kayıt ve giriş.** İlk ekranda **Kayıt ol** ve **Giriş yap** yan yanadır; ikisi de telefonla (SMS kodu ve parola) ya da cüzdan kelimeleriyle (12 veya 15) olur. Giriş yapınca hesap doğrudan açılır. O numaraya ya da cüzdana bağlı hesap yoksa aynı yerden kayda geçilir. Ayarlardan iki yöntem de bağlanır; son giriş yöntemi kaldırılamaz.

**Profil ve takip.** Kapak, fotoğraf, kısa bir yazı, paylaşımlar ve vitrin. Profil gizli başlar: yalnızca onayladığın takipçiler görür. İstersen herkese açarsın; o zaman bağlantını bilen herkes, hesabı olmasa da görür. Takipçi ve takip listeni kimin göreceğini ayrı ayrı seçersin: profilini gören herkes, yalnızca sayısı ya da yalnızca sen. Birbirini takip eden iki kişi arkadaş olur ve mesajlaşabilir. Genel bir kişi arama yoktur: seni bağlantını verdiklerin, izin verdiysen numaranı bilenler bulur.

**Paylaşım.** Yazı ve fotoğraf; bütün takipçilere, seçilen bir çembere ya da bir gruba. Silinme süresini paylaşan seçer: 1 saatten 1 yıla ya da silene kadar.

**Beğeni ve yorum.** Yorumu, paylaşımı görebilen herkes okur ve yanıtlayabilir. Beğeninin sayısı görünür, kimden geldiğini yalnızca paylaşan bilir. Paylaşan yorumu silebilir, yorumları tek paylaşımda ya da hepsinde kapatabilir. Yeni olanlar Hareketler sayfasında toplanır.

**Yeniden paylaşım.** Paylaşan izin verdiyse takipçisi, paylaşımı kendi takipçilerine taşıyabilir. Aslının sahibi ve içeriği imzalıdır, değiştirilemez. Aslı silinince ya da süresi dolunca yeniden paylaşılanlar da kalkar.

**Mesaj.** Arkadaşlar arasında, seçilen sürede silinir. Okundu bilgisi ve son görülme kapalı gelir, karşılıklıdır.

**Fotoğraf.** Konum ve cihaz bilgisi cihazdayken silinir. Yüzler ve yazılar gönderilmeden önce düz renkle kapatılabilir. Mesajdaki fotoğraf bir kez açılıp silinecek şekilde gönderilebilir.

**Gruplar.** Ücretsiz, davetli, ücretli ya da kripto ücretli. Kapak, renk, kısa tanıtım, sabit paylaşım, "yalnızca sahibi paylaşır" seçeneği. Ücretli grupta ödeme havale ya da elden yapılır, sahibi onaylar. Üyeler rahatsız eden paylaşımı sahibine bildirebilir. En çok 100 üye.

**İşler.** Yaptığın işi takipçilerine ya da seçtiğin gruplara gösterirsin. İstek, teklif, teslim ve onay aynı sayfada ilerler, anlaşma metni iki tarafta kayıtlı kalır. İş bitince yazılan referans imzalıdır, başkası adına yazılamaz. Herkese açık ilan, komisyon ve para tutma yoktur; ödeme iki kişi arasındadır.

**Cüzdan.** BTC, ETH, TRX, USDT (Tron ve Ethereum), USDC (Ethereum). Aynı kelimeler MetaMask, TronLink ve BIP-84 destekleyen Bitcoin cüzdanlarında aynı adresleri açar. Varsayılan olarak yalnızca test ağındadır.

**Bildirim.** Kapalı gelir. Açılırsa arkadaştan mesaj, yorum, yanıt, davet, katılım isteği ya da iş geldiğinde yalnızca "Seni bekleyen bir şey var" yazar.

**Korumalar.** Otomatik kilit, pencere arkaya geçince inen perde, zorla açtırılmaya karşı panik parolası, tanıdığının adını ya da göze aynı görünenini kullanan taklit hesap uyarısı, cüzdan ya da kurtarma kelimelerinin mesajla gönderilmesini engelleme, güvenlik numarasıyla doğrulama, engelleme. Gizlilik raporu sayfası, sunucudaki kaydı sunucudan okuyup gösterir. Tüm veriler indirilebilir, hesap silinebilir.

**Görünüm.** Ebru arka planlar, kendi fotoğrafın, açık ve koyu tema. Telefonda ana ekrana eklenince uygulama gibi açılır.

## Nasıl çalışır

Hesabın kelimelerinden birbirinden bağımsız anahtarlar türetilir: sosyal kimlik (Ed25519), şifreleme (X25519 ile ML-KEM-768 birlikte, X-Wing), posta kutusu (Ed25519) ve kasa (XSalsa20-Poly1305).

- **Zarf:** Paylaşım, mesaj, takip isteği, grup ve iş, hepsi alıcı başına ayrı şifrelenmiş aynı tip zarftır. Tek kullanımlık anahtarla mühürlenir, gönderenin kimliği ve imzası içindedir, boyutu sabit kademelere tamamlanır. Klasik ve kuantuma dayanıklı şifreleme birlikte kullanılır; ikisi de kırılmadan zarf açılmaz.
- **Posta kutusu:** Sunucu zarfı alıcı alana kadar, en çok 30 gün tutar. Teslim için alıcının verdiği anahtar gerekir; sunucuda bunun özeti durur.
- **Profil sayfası:** Profilin ve paylaşımların, zarflardan ayrı olarak tek bir şifreli sayfada da durur. Anahtarı gizli profilde yalnızca takipçilerindedir, açık profilde bağlantının içindedir. Sayfa hesabınla ilişkisi görünmeyen bir anahtarla yazılır; içeriği ayrıca senin imzanı taşır, sunucu değiştiremez. Bir takipçiyi çıkarınca ya da profilini gizleyince anahtar değişir.
- **Yorum kutusu:** Yorum, paylaşımın kendi anahtarıyla şifrelenir ve yazanın imzasını taşır. Beğeni sunucuda kimliksiz bir işarettir. İkisinin de kimden geldiği, paylaşana ayrıca kapalı zarfla bildirilir.
- **Telefon:** Sunucu numaranın anahtarlı özetini ve hesabın parolayla şifrelenmiş anahtarını (scrypt) tutar. Yedek, ancak SMS kodu doğrulanınca verilir.
- **Kasa:** Takipçi listesi, ayarlar ve içerik, sunucuda yalnızca kullanıcının açabildiği tek bir şifreli blok olarak saklanır. Cihazlar arası eşitleme bunun üzerinden yürür.
- **Gruplar ve işler:** Üye listesi, kurallar ve anlaşmalar yalnızca ilgili kişilerin cihazlarındadır; sunucu varlıklarını bilmez. Gruba kabul kararını sahibinin uygulaması verir, bu yüzden istekler sahibi uygulamayı açtığında işlenir.
- **Kripto ücretli giriş:** Para aracısız, doğrudan sahibin cüzdanına gider. Ödeyen, adresin kendisine ait olduğunu imzayla kanıtlar; sahibin uygulaması işlemi zincirden doğrular ve aynı işlemi ikinci kez kabul etmez.
- **Cüzdanla giriş:** Kelimelerden tek yönlü ayrı bir anahtar türetilir. Sunucu yalnızca bu anahtarla açılan şifreli kaydı tutar; cüzdan adresini ya da kaydın hangi hesaba ait olduğunu bilmez.
- **Bildirim:** Açan kişi arkadaşlarına ayrı bir zil anahtarı verir; kişisel zarflar bununla bırakılır. Sunucu kutuya 8–12 saniye bakan olmazsa tarayıcının bildirim servisine içi boş bir istek atar. Çıkarılan arkadaşın zil anahtarı hemen geçersiz olur.

Cüzdanın kelimeleri yalnızca o cihazda, parolayla şifreli saklanır; sunucuya yazılmaz. Ağ istekleri kimliksiz olarak sunucu üzerinden geçer, böylece blok zinciri düğümleri kullanıcının IP adresini görmez.

| Sunucu görür | Sunucu göremez |
| --- | --- |
| Rastgele görünen posta kutusu anahtarları | İsim, sosyal kimlik, takipçiler, gruplar, işler |
| Bir kutuya zarf geldiği ve boyut kademesi | Gönderen, içerik, içeriğin türü |
| Şifreli profil sayfasının boyutu ve ne zaman değiştiği | Sayfanın hangi hesaba ait olduğu; gizli profilde içeriği |
| Bir paylaşımın kaç beğeni ve yorum aldığı | Kimin beğendiği; gizli profilde kimin ne yazdığı |
| Bildirim açıksa cihazın bildirim adresi ve zarfın kişisel olup olmadığı | Bildirimin kimden ve ne hakkında olduğu |
| Bağlanan IP adresi (kaydedilmez) | Görsellerin içeriği |
| Kayıt ve arama anında telefon numarası; sonrasında yalnızca özeti | Parola, hesabın ve cüzdanın kelimeleri |
| Numarayla bulunma açıksa o hesabın sosyal kimlik anahtarı | Gizlilik ayarlarının geri kalanı |

## Bilinen sınırlar

Bu sürüm **bağımsız bir güvenlik denetiminden geçmedi**. Hayati risk taşıyan iletişim için kullanma.

- **İleri gizlilik yok.** Hesabın kelimelerini ele geçiren biri, önceden kaydettiği zarfları açabilir. Bu bilinçli bir seçim: hesap ve geçmiş yalnızca kelimelerle geri gelebiliyor. Süreli silme zararı azaltır. Tam çözüm, Signal'deki gibi Double Ratchet ya da MLS'dir.
- **Web uygulamasını sunucu gönderir.** Ele geçirilmiş bir sunucu değiştirilmiş kod sunabilir. Kalıcı çözüm imzalı mobil ya da masaüstü uygulamadır.
- **Trafik analizi mümkündür.** Kötü niyetli bir sunucu, IP ve zamanlamayı eşleştirip kimin kiminle konuştuğunu, hangi profil sayfasına baktığını ya da bir yorumu kimin yazdığını tahmin edebilir. Tor ya da VPN bunu azaltır.
- **Herkese açık profil gerçekten herkese açıktır.** Bağlantısını bilen, sunucuyu işleten de dahil, okur ve kopyalayabilir. Sonradan gizlemek görülmüş olanı geri almaz.
- **Çıkarılan takipçi** o güne kadar gördüklerini saklamış olabilir; sonrasını göremez.
- **Hesap silinince** beğeniler isimsiz sayı olarak, süresiz paylaşımlara yazılmış bir yıldan eski yorumlar olduğu gibi kalır.
- **Profil sayfasında en yeni 300 paylaşım** durur. Bir paylaşım en çok 1000 yorum alır.
- **Telefon numarası gizliliği azaltır.** Sunucuyu ve özet anahtarını ele geçiren biri kayıtlı numaraları deneyerek bulabilir. SMS şirketi numarayı görür. Numarayla arama yapıldığında sunucu kimin hangi numarayı aradığını o an görür.
- **SIM kart ele geçirme:** Saldırgan şifreli yedeği alıp zayıf bir parolayı deneyerek kırabilir ya da numarayı yeni bir hesaba bağlayabilir. Güçlü parola içeriği korur.
- **Numarayla bulunan kişinin anahtarını sunucu verir.** Önemli yazışmalardan önce güvenlik numarasını karşılaştırın.
- **SMS maliyeti:** Numara ve IP başına sınır var, toplam harcama sınırı yok. Bunu SMS şirketinde ayarla.
- **Cüzdan varsayılan olarak yalnızca test ağındadır.** Denetlenmemiş bir web cüzdanında, ele geçirilmiş sunucu anahtarı çalabilir. Gerçek ağı bağımsız denetimden önce açma. Gerçek ağlarda hiç denenmedi; Bitcoin ve Ethereum gönderimi herkese açık test ağında da denenmedi, yalnızca yerel ağda ve testlerde.
- **Kripto ödeme kişileri birbirine bağlar.** Ödeyen ve alan birbirinin adresini, o adresin herkese açık geçmişini görür. İade yoktur.
- **Grup üyeleri birbirinin sosyal kimlik anahtarını görür.** Yeni katılan eski paylaşımları göremez, yalnızca sabitlenen paylaşım ona da gider.
- **Bildirimi taşıyan şirket** (Google, Apple, Mozilla ya da Microsoft) bildirim geldiğini ve saatini görür. Beğeniler, takip istekleri ve arkadaş olmayanlardan gelenler bildirim göndermez.
- **Panik parolası** o cihazdaki gerçek kaydı siler. Cihazın kopyası önceden alınmışsa işe yaramaz.
- **Silme iyi niyete dayanır.** Alıcı ekran görüntüsü alabilir ya da değiştirilmiş bir istemci kullanabilir.
- **Sunucu eski kasayı geri verebilir.** İçeriği değiştiremez, ama kasanın önceki bir sürümünü sunabilir.
- **Kasa sınırı 30 MB.** Dolarsa en çok yer kaplayan kişi ya da gruptan gelenlerin en eskileri silinir. Kendi yazdıkların silinmez.
- **Bir yıl girilmeyen hesaplar** sunucudan silinir.

## Herkese açmadan önce

Bunlar internette yapılan kısa bir araştırmanın notlarıdır, hukuki görüş değildir. Türkiye'den işleteceksen bir avukata sor.

- **Kriptoyla ödeme:** Merkez Bankası'nın 30 Nisan 2021'de yürürlüğe giren yönetmeliği, kripto varlıkların ödemede kullanılmasını yasaklıyor. Bu yüzden gerçek ağda kripto grup ücreti kapalı gelir, yerine havale ya da elden ödeme vardır. Kaynak: [mevzuat.gov.tr](https://www.mevzuat.gov.tr/File/GeneratePdf?mevzuatNo=38569&mevzuatTur=KurumVeKurulusYonetmeligi&mevzuatTertip=5)
- **Bağlantı kayıtları:** 5651 sayılı kanun, içerik barındıranlardan bağlantı kayıtlarını (IP gibi) 1–2 yıl saklamasını istiyor. Perde bunları hiç tutmaz; ikisinin nasıl bağdaşacağını avukata sor.
- **Kişisel veriler:** Uygulamadaki gizlilik bildirimi (`src/web/notice.tsx`) bir taslaktır. KVKK metni olarak kullanmadan önce kontrol ettir; `OPERATOR_NAME` ve `OPERATOR_CONTACT` alanlarını doldur.
- **Güvenlik denetimi:** Tanımadığın insanlara açmadan ve gerçek para ağlarını etkinleştirmeden önce bağımsız denetim yaptır.
