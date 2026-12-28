# Perde

Uçtan uca şifreli, davetle büyüyen küçük bir sosyal ağ. Telefon numarası, e-posta, reklam, öneri algoritması, takipçi sayısı ve analitik yoktur.

## Çalıştırma

[Bun](https://bun.sh) gerekir.

```bash
cd social
bun install
bun start        # http://127.0.0.1:3000
bun test
bun run typecheck
```

Tek başına denemek için iki ayrı tarayıcı profili aç, birinin davet bağlantısını diğerinde kullan.

| Değişken | Varsayılan | Açıklama |
| --- | --- | --- |
| `PORT`, `HOST` | `3000`, `127.0.0.1` | Dinlenecek adres |
| `DB` | `perde.sqlite` | Veritabanı dosyası |
| `TRUST_PROXY` | kapalı | `1` ise hız sınırı için IP, `X-Forwarded-For` başlığının son değerinden okunur. Yalnızca kendi ters vekilin arkasında aç. |
| `MAX_BLOB_BYTES` | 5 GiB | Şifreli görsellerin toplam üst sınırı |

İnternete açarken önüne **HTTPS** sağlayan bir ters vekil (Caddy, nginx) koy ve vekilin erişim kayıtlarını kapat; yoksa IP adresleri orada birikir.

## Özellikler

- Metin ve görsel paylaşımı; tüm arkadaşlara ya da seçilen bir çembere
- Her içeriğin süresi vardır: 1, 7 ya da en çok 30 gün
- Beğeni ve yanıtları yalnızca paylaşan kişi görür
- Birebir mesajlaşma
- Görsellerden konum ve cihaz bilgisi (EXIF) cihazdayken silinir
- Pencere odağı kaybedince ekranı örten perde, 10 dakika sonra otomatik kilit
- 12 kelimeyle başka cihazda giriş; cihazlar arası eşitleme
- Güvenlik numarasıyla kimlik doğrulama

## Nasıl çalışır

12 kelimeden birbirinden bağımsız anahtarlar türetilir: sosyal kimlik (Ed25519), şifreleme (X25519), posta kutusu (Ed25519) ve kasa (XSalsa20-Poly1305).

- **Zarf:** Paylaşım, beğeni, mesaj, arkadaşlık isteği, hepsi alıcı başına ayrı şifrelenmiş aynı tip zarftır. Tek kullanımlık anahtarla mühürlenir, gönderenin kimliği ve imzası içindedir, boyutu sabit kademelere tamamlanır.
- **Posta kutusu:** Sunucu zarfı alıcı alana kadar, en çok 30 gün tutar. Teslim için alıcının verdiği anahtar gerekir; sunucuda bunun özeti durur.
- **Kasa:** Arkadaş listesi ve içerik, sunucuda yalnızca kullanıcının açabildiği tek bir şifreli blok olarak saklanır.

| Sunucu görür | Sunucu göremez |
| --- | --- |
| Rastgele görünen posta kutusu anahtarları | İsim, sosyal kimlik, arkadaş listesi |
| Bir kutuya zarf geldiği ve boyut kademesi | Gönderen, içerik, içeriğin türü |
| Bağlanan IP adresi (kaydedilmez) | Görsellerin içeriği |

## Bilinen sınırlar

Bu sürüm **bağımsız bir güvenlik denetiminden geçmedi**. Hayati risk taşıyan iletişim için kullanma.

- **İleri gizlilik yok.** 12 kelimeyi ele geçiren biri, önceden kaydettiği zarfları açabilir. Çözüm, Signal'deki gibi Double Ratchet ya da MLS'dir.
- **Trafik analizi mümkündür.** Kötü niyetli bir sunucu, IP ve zamanlamayı eşleştirip kimin kiminle konuştuğunu ya da aynı görseli kimlerin indirdiğini tahmin edebilir. Tor ya da VPN bunu azaltır.
- **Web uygulamasını sunucu gönderir.** Ele geçirilmiş bir sunucu değiştirilmiş kod sunabilir. Kalıcı çözüm imzalı mobil ya da masaüstü uygulamadır.
- **Sunucu eski kasayı geri verebilir.** İçeriği değiştiremez, ama kasanın önceki bir sürümünü sunabilir.
- **Silme iyi niyete dayanır.** Alıcı ekran görüntüsü alabilir ya da değiştirilmiş bir istemci kullanabilir.
- **Bir yıl girilmeyen hesaplar** sunucudan silinir.
- Bildirim, grup sohbeti ve kötüye kullanım bildirme aracı henüz yok.
