# Perde

Uçtan uca şifreli küçük bir sosyal ağ. Kayıt telefon numarasıyla yapılır. Reklam, öneri algoritması, takipçi sayısı ve analitik yoktur.

## Çalıştırma

[Bun](https://bun.sh) gerekir.

```bash
cd social
bun install
bun dev          # http://127.0.0.1:3000, SMS kodu terminale yazılır
bun test
bun run typecheck
```

Tek başına denemek için iki ayrı tarayıcı profili aç, birinin davet bağlantısını diğerinde kullan.

| Değişken | Varsayılan | Açıklama |
| --- | --- | --- |
| `PORT`, `HOST` | `3000`, `127.0.0.1` | Dinlenecek adres |
| `DB` | `perde.sqlite` | Veritabanı dosyası |
| `SMS_WEBHOOK_URL` | yok | Onay kodları buraya `POST {"to","text"}` olarak gider. Verilmezse kayıt kapalıdır. |
| `SMS_WEBHOOK_TOKEN` | yok | Verilirse `Authorization: Bearer` başlığında gönderilir |
| `SMS_DEV` | kapalı | `1` ise kod SMS yerine terminale yazılır. **Yayında açma.** |
| `PHONE_PEPPER` | üretilir | Telefon özetlerinin anahtarı. Yayında veritabanından ayrı bir yerde sakla ve değiştirme; değişirse kayıtlı numaralar tanınmaz. |
| `TRUST_PROXY` | kapalı | `1` ise hız sınırı için IP, `X-Forwarded-For` başlığının son değerinden okunur. Yalnızca kendi ters vekilin arkasında aç. |
| `MAX_BLOB_BYTES` | 5 GiB | Şifreli görsellerin toplam üst sınırı |

İnternete açarken önüne **HTTPS** sağlayan bir ters vekil (Caddy, nginx) koy ve vekilin erişim kayıtlarını kapat; yoksa IP adresleri orada birikir.

## Özellikler

- Telefon numarası ve SMS koduyla kayıt; yeni cihazda numara, kod ve parola ile giriş
- Gizlilik ayarları: numarayla bulunma, numarayı gösterme, istek alma, son görülme, okundu bilgisi, otomatik kilit. İstek alma dışında hepsi başta kapalıdır.
- Metin ve görsel paylaşımı; tüm arkadaşlara ya da seçilen bir çembere
- Silinme süresini kullanıcı seçer: 1 saatten 1 yıla ya da silene kadar. Sonradan değiştirilebilir; paylaşım herkesten ya da yalnızca kendinden silinebilir.
- Beğeni ve yanıtları yalnızca paylaşan kişi görür
- Birebir mesajlaşma
- Görsellerden konum ve cihaz bilgisi (EXIF) cihazdayken silinir
- Pencere odağı kaybedince ekranı örten perde, süresi seçilebilen otomatik kilit
- Parola unutulursa 12 kelimelik kurtarma ifadesi; cihazlar arası eşitleme
- Güvenlik numarasıyla kimlik doğrulama

## Nasıl çalışır

12 kelimeden birbirinden bağımsız anahtarlar türetilir: sosyal kimlik (Ed25519), şifreleme (X25519), posta kutusu (Ed25519) ve kasa (XSalsa20-Poly1305).

- **Zarf:** Paylaşım, beğeni, mesaj, arkadaşlık isteği, hepsi alıcı başına ayrı şifrelenmiş aynı tip zarftır. Tek kullanımlık anahtarla mühürlenir, gönderenin kimliği ve imzası içindedir, boyutu sabit kademelere tamamlanır.
- **Posta kutusu:** Sunucu zarfı alıcı alana kadar, en çok 30 gün tutar. Teslim için alıcının verdiği anahtar gerekir; sunucuda bunun özeti durur.
- **Telefon:** Sunucu numaranın anahtarlı özetini ve hesabın parolayla şifrelenmiş anahtarını (scrypt) tutar. Yedek, ancak SMS kodu doğrulanınca verilir.
- **Kasa:** Arkadaş listesi ve içerik, sunucuda yalnızca kullanıcının açabildiği tek bir şifreli blok olarak saklanır.

| Sunucu görür | Sunucu göremez |
| --- | --- |
| Rastgele görünen posta kutusu anahtarları | İsim, sosyal kimlik, arkadaş listesi |
| Bir kutuya zarf geldiği ve boyut kademesi | Gönderen, içerik, içeriğin türü |
| Bağlanan IP adresi (kaydedilmez) | Görsellerin içeriği |
| Kayıt ve arama anında telefon numarası; sonrasında yalnızca özeti | Parola, 12 kelime |
| Numarayla bulunma açıksa o hesabın sosyal kimlik anahtarı | Gizlilik ayarlarının geri kalanı |

## Bilinen sınırlar

Bu sürüm **bağımsız bir güvenlik denetiminden geçmedi**. Hayati risk taşıyan iletişim için kullanma.

- **İleri gizlilik yok.** 12 kelimeyi ele geçiren biri, önceden kaydettiği zarfları açabilir. Çözüm, Signal'deki gibi Double Ratchet ya da MLS'dir.
- **Trafik analizi mümkündür.** Kötü niyetli bir sunucu, IP ve zamanlamayı eşleştirip kimin kiminle konuştuğunu ya da aynı görseli kimlerin indirdiğini tahmin edebilir. Tor ya da VPN bunu azaltır.
- **Telefon numarası gizliliği azaltır.** Numara gerçek kişiye bağlıdır; sunucuyu ve özet anahtarını ele geçiren biri kayıtlı numaraları deneyerek bulabilir. SMS sağlayıcısı da numarayı görür. Numarayla arama yapıldığında sunucu kimin hangi numarayı aradığını o an görür.
- **SIM kart ele geçirme:** Saldırgan şifreli yedeği alıp zayıf bir parolayı deneyerek kırabilir ya da numarayı yeni bir hesaba bağlayabilir. Güçlü parola içeriği korur.
- **Numarayla bulunan kişinin anahtarını sunucu verir.** Önemli yazışmalardan önce güvenlik numarasını karşılaştırın.
- **SMS maliyeti:** Numara ve IP başına sınır var, toplam harcama sınırı yok. Bunu SMS sağlayıcında ayarla.
- **Web uygulamasını sunucu gönderir.** Ele geçirilmiş bir sunucu değiştirilmiş kod sunabilir. Kalıcı çözüm imzalı mobil ya da masaüstü uygulamadır.
- **Sunucu eski kasayı geri verebilir.** İçeriği değiştiremez, ama kasanın önceki bir sürümünü sunabilir.
- **Silme iyi niyete dayanır.** Alıcı ekran görüntüsü alabilir ya da değiştirilmiş bir istemci kullanabilir.
- **Kasa sınırı 30 MB.** Dolarsa önce başkalarından gelen en eski içerik silinir.
- **Bir yıl girilmeyen hesaplar** sunucudan silinir.
- Bildirim, grup sohbeti ve kötüye kullanım bildirme aracı henüz yok.
