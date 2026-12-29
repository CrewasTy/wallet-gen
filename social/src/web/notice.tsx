// Kurallar ve gizlilik bildirimi. Sunucuyu işletenin adı ve iletişimi OPERATOR_NAME ile OPERATOR_CONTACT'tan gelir.
import { useEffect, useState } from "preact/hooks";
import { type Config, contactUrl, serverConfig } from "../config";

export function useConfig(): Config | undefined {
  const [config, set] = useState<Config>();
  useEffect(() => void serverConfig().then(set, () => {}), []);
  return config;
}

/** İletişim bilgisi adres ya da e-posta olabilir; ikisi de tıklanır. */
function Contact({ text }: { text: string }) {
  const href = contactUrl(text);
  return href ? <a href={href} target="_blank" rel="noopener noreferrer">{text}</a> : <>{text}</>;
}

export function Notice() {
  const conf = useConfig();
  const item = (title: string, text: preact.ComponentChildren) => <div class="fact" key={title}><strong>{title}</strong><p>{text}</p></div>;
  return (
    <>
      <section class="panel">
        <h2>Kurallar</h2>
        {item("Kimler kullanabilir", "Perde 18 yaş ve üstü içindir.")}
        {item("Neler yasak", "Suç oluşturan her şey: çocukların istismarı, tehdit, taciz, dolandırıcılık, başkasının özel görüntüsünü izinsiz paylaşmak, yasa dışı mal ve hizmet satmak.")}
        {item("Profil", "Profilin gizli başlar, istersen herkese açarsın. Herkese açık profilde suç oluşturan bir şey bildirilirse sunucuyu işleten o profili kaldırabilir. Gizli profilleri açamaz.")}
        {item("Yorumlar", "Paylaşımının altındaki yorumu silebilir, yorumları kapatabilir, yazanı engelleyebilirsin. Rahatsız eden kişinin seni takibini de bitirebilirsin.")}
        {item("Gruplar", "Grubun kuralını ve içeriğini sahibi yönetir. Rahatsız eden bir paylaşımı ona bildirebilir, kişiyi engelleyebilirsin.")}
        {item("İşler ve ücretli gruplar", "Perde alışverişin tarafı değildir. Para tutmaz, pay almaz, iade yapamaz, anlaşmazlıkta hakemlik etmez. Vergi ve fatura satana aittir.")}
        {item("Cüzdan", "Kelimeler yalnızca sendedir. Kaybedersen ya da biri ele geçirirse kimse geri getiremez. Gönderilen kripto para geri alınamaz.")}
        {item("Güvence", "Perde olduğu gibi sunulur ve henüz bağımsız bir güvenlik denetiminden geçmedi. Hayatın buna bağlıysa tek başına ona güvenme.")}
      </section>
      <section class="panel">
        <h2>Gizlilik bildirimi</h2>
        {item("Sunucuyu kim işletiyor", conf?.operator || conf?.contact
          ? <>{conf.operator || "Adı yazılmamış"}{conf.contact && <>. İletişim: <Contact text={conf.contact} /></>}</>
          : "Bu sunucuyu işleten, adını ve iletişim bilgisini henüz yazmamış.")}
        {item("Ne tutulur", "Rastgele bir posta kutusu adresi, şifreli hesap kasan, şifreli profil sayfan, sana gelip henüz alınmamış kapalı zarflar, şifreli fotoğraflar ve hesabına son girdiğin gün. Paylaşımlarının altındaki kilitli yorumlar ve isimsiz beğeni sayıları. Telefonla girdiysen numaranın kendisi değil özeti ve parolanla kilitli bir yedek. Bildirimleri açtıysan cihazının bildirim adresi.")}
        {item("Ne tutulmaz", "Adın, takipçilerin, grupların, işlerin ve yazdıkların okunur hâlde sunucuya hiç gelmez. Bir sayfaya kimin baktığı ve IP adresin kaydedilmez. Çerez, reklam ve izleyici yoktur.")}
        {item("Profilini herkese açarsan", "Adını, fotoğrafını, yazını, takipçilerine açık paylaşımlarını ve altındaki yorumları, profil bağlantını bilen herkes görür; buna sunucuyu işleten de dahildir. Görenler kopyalamış olabilir: sonradan gizlemek bunu geri almaz.")}
        {item("Neden", "Yalnızca uygulamanın çalışması için: giriş yapman, mesajların ulaşması, cihazların arasında eşitleme.")}
        {item("Ne kadar", "Zarflar sen alınca, en geç 30 günde silinir. Paylaşımlar, yorumları ve fotoğraflarıyla birlikte seçtiğin sürede silinir. Hesabın sen silene ya da bir yıl hiç girmeyene kadar durur; cüzdanla giriş kaydı iki yıl kullanılmazsa silinir. Sunucu yedekleniyorsa silinenler yedekte en çok 7 gün daha durur.")}
        {item("Kimler görebilir", "Kod gönderilirken SMS şirketi numaranı görür. Sunucuyu barındıran şirket şifreli veriyi ve bağlantı trafiğini görebilir. Bildirimleri açarsan onları taşıyan şirket (Google, Apple, Mozilla ya da Microsoft) Perde'den bildirim aldığını görür, içeriğini görmez. Cüzdan kullanırsan bakiyen sorulurken adresin blok zinciri düğümüne gider, IP adresin gitmez.")}
        {item("Hakların", "Sunucudaki kaydını Gizlilik raporu sayfasında görürsün. Hesap sayfasından verilerini indirebilir, hesabını silebilirsin. Sorunun ya da itirazın varsa sunucuyu işletene yaz; yanıt alamazsan Kişisel Verileri Koruma Kurulu'na başvurabilirsin.")}
      </section>
    </>
  );
}
