# YahuX Cloud Dashboard

Tek kullanıcıya yönelik bu panel, VDS’deki son 100 görevi üç saniyede bir yeniler. İşlem akışında planlama, dosya işlemleri, model çağrıları ve testler görünür. Modelin özel düşünce süreci gösterilmez. Ücret, sağlayıcının bildirdiği tutardır. Henüz yanıt gelmeyen çağrılar dahil değildir. Eski kayıtlarda model başına ücret bilinmiyorsa çizgi gösterilir.

## Kurulum

Önce ana README’deki sunucu kurulumunu yapın. Yalnızca bu hizmete ayrılmış bir Linux sunucusunda yönetici olarak çalıştırın. Sistemde yahux-web adını başka bir servis için kullanmayın. Betik bu isimde bir sistem kullanıcısı, iki systemd hizmeti ve bir erişim anahtarı oluşturur. Sunucu dizinindeki remote.cjs dosyasını da günceller.

```sh
sudo sh scripts/dashboard.sh
sudo systemctl is-active yahux-web yahux-bridge
sudo cat /opt/yahux/jobs/dashboard/token
```

64 karakterlik panel anahtarını özel bir parola yöneticisinde saklayın. Bu anahtarı bağlantı adresine, Git deposuna, mesajlara veya ekran görüntülerine koymayın. OpenRouter anahtarınız ayrıdır. Panel erişim anahtarı tarayıcıda yalnızca açık sayfanın belleğinde tutulur.

## Projeyi ekleme

Projenin gözden geçirilmiş, gizli bilgi içermeyen bir kopyasını VDS’ye aktarın. Güvenilir bir işletim sistemi kullanıcısı olarak ilk komutla dosyaları inceleyin. Liste doğruysa ikinci komutla kaydedin. .gitignore uygulanmaz.

```sh
node /opt/yahux/dashboard/register.cjs shop /srv/projects/shop
sudo node /opt/yahux/dashboard/register.cjs shop /srv/projects/shop --save
```

Proje adı harf, rakam, alt çizgi ve tire içerebilir. Aynı adla kaydetmek eski kopyayı değiştirir. Eşleştirilmemiş projelerde her görev kayıtlı kopyadan başlar. Yeniden kayıt eski eşleştirmeleri geçersiz kılar.

## Telefonda ve masaüstünde bağlantı

Panel yalnızca VDS üzerinde 127.0.0.1:18741 adresinde dinler. İnternete doğrudan HTTP portu açmayın. VS Code için kısıtlanan SSH anahtarı port yönlendirme yapamaz. Tünel için ayrı bir SSH kullanıcısı ve cihaza özel bir anahtar tercih edin. Örnek bir authorized_keys satırı aşağıdadır. Bu anahtarı yönetici hesabına eklemeyin.

```text
restrict,port-forwarding,permitopen="127.0.0.1:18741",command="/usr/bin/false" ssh-ed25519 REPLACE_WITH_PHONE_PUBLIC_KEY
```

SSH sunucu yapılandırmasında bu kullanıcı için yalnızca yerel yönlendirmeye izin verin. Telefonda SSH uygulamasında bir **local port forwarding** bağlantısı oluşturun. Yerel adres ve hedef adres için 127.0.0.1, her iki port için 18741 kullanın. Tünel açıkken aynı cihazdaki tarayıcıda http://127.0.0.1:18741 açın. Cihaz tüneli askıya alırsa yeniden bağlanın. VDS göreve devam eder.

```sh
ssh -NT -o ExitOnForwardFailure=yes -L 127.0.0.1:18741:127.0.0.1:18741 dashboard-user@vds.example.org
```

## Kullanım

- **Yalnızca test çalıştır** seçeneği OpenRouter çağrısı yapmaz.
- Model kullanmak için görev metnini ve görev süresince kullanılacak OpenRouter anahtarını girin. **Önce test et** açıkken testler geçiyorsa uygulama kodu değişmeyebilir. Yeni özellik geliştirmede bu seçeneği kapalı tutun.
- Aynı anda bir panel görevi çalışır. VS Code işlerini de panelde izleyebilirsiniz. VS Code ile başlayan işlerin sonuçları bağlı bilgisayara eşitlenir.
- Panelde oluşturulan işlerde başarılı dosyalar **Değişiklikleri indir** ile JSON olarak alınır. Otomatik aktarım için görevi vermeden önce projeyi eşleştirin. Test çıktısı, kaynak kopyası ve sonuçlar sunucuda tutulur. Gereksiz kayıtları yönetici olarak temizleyin.
- Oturumu kapatmak çalışan görevi durdurmaz. Paneli kapatmak için `sudo systemctl disable --now yahux-web yahux-bridge` kullanın. Bu komut sırada bekleyen işleri durdurur. Çalışana aktarılmış iş kendi hizmetinde devam eder.

Erişim anahtarını yenilemek için sunucuda yönetici olarak yeni bir anahtar oluşturup web hizmetini yeniden başlatın.

```sh
sudo sh -c 'umask 077; openssl rand -hex 32 > /opt/yahux/jobs/dashboard/token'
sudo systemctl restart yahux-web
```

## İsteğe bağlı HTTPS ve parola

Tünelsiz erişim için ayrı alan adı, geçerli TLS sertifikası ve Nginx gerekir. Aşağıdaki örnek tek yöneticili kurulum içindir. Sunucunun 18741 portunu internete açmayın. Alan adı için VDS’ye yönlenen DNS kaydı oluşturun. TLS bağlantısını sonlandıran ara hizmetler, panel parolanızı ve gönderdiğiniz OpenRouter anahtarını görebilir. Bu nedenle doğrudan VDS’ye giden DNS kaydı önerilir.

1. Önce özel bağlantılı paneli kurun. Parola yöneticinizde en az 16 karakterlik rastgele bir parola üretin. Bash içinde aşağıdaki adımları sunucuda çalıştırın. Parola özeti dosyası ve hizmet ayarı yalnızca bu uygulamaya aittir.

```bash
set -euo pipefail
read -rs -p 'Panel parolası: ' YX_PASSWORD
hash=$(printf "%s" "$YX_PASSWORD" | node dashboard/session.cjs)
sudo install -m600 /dev/null /opt/yahux/jobs/dashboard/password
printf "%s" "$hash" | sudo tee /opt/yahux/jobs/dashboard/password >/dev/null
unset hash
unset YX_PASSWORD
sudo mkdir -p /etc/systemd/system/yahux-web.service.d
printf '[Service]\nLoadCredential=password:/opt/yahux/jobs/dashboard/password\n' | sudo tee /etc/systemd/system/yahux-web.service.d/password.conf >/dev/null
sudo systemctl daemon-reload
sudo systemctl restart yahux-web
```

2. `scripts/nginx-https.conf.example` içindeki tüm örnek alan adlarını değiştirin. HTTP doğrulama dizinini ve sertifika yollarını kontrol edin. Sertifika yoksa önce yalnızca 80 numaralı port bloğunu etkinleştirin. Webroot doğrulaması ile sertifika aldıktan sonra 443 bloğunu ekleyin. Sunucu yapılandırmasını `nginx -t` ile doğrulayın ve Nginx'i yeniden yükleyin. Otomatik sertifika yenilemesini ve yenileme sonrası yeniden yüklemeyi yapılandırın.
3. Nginx, istemciden gelen Authorization başlığını silmeli ve X-Forwarded-Proto değerini daima https olarak ayarlamalıdır. HTTP bağlantısından API sunmayın. TLS oturumunda yalnızca parolayla oluşturulan sekiz saatlik oturum çerezi kabul edilir. Hizmet yeniden başlatıldığında oturumlar sonlanır. Giriş isteği hız sınırı Nginx örneğindedir.
4. Geçerli HTTPS adresini telefonda açın ve panel parolasını girin. OpenRouter anahtarını yalnızca ücretli görev formunda kullanın. Giriş yapmadan /api/jobs adresinin 401 döndürdüğünü denetleyin.

## Görev kuyruğu

Aynı projede ardışık işler için önce bilgisayarı eşleştirin. **Yeni görev** ile her işi ayrı gönderin. Panel, çalışan dahil en fazla sekiz açık iş kabul eder. İşleri tüm projelerde geliş sırasıyla tek tek başlatır. Sıradaki işin kartı bekleme sırasını, ayrıntıları varsa önceki işin kimliğini gösterir. Süre beklemeyi de kapsar.

- Örneğin önce stok hesabı, ardından stok hesabını kullanan sipariş özeti, son olarak özetten etiket üreten bir fonksiyon isteyin. Her adımın kendi başına testleri geçebildiğinden emin olun.
- Test başarısız olur veya değişiklikler proje kopyasına alınamazsa o işe bağlı bekleyen görevler durur. Diğer projeler devam eder. Hata giderildikten sonra durdurulan işleri yeniden gönderin.
- Her ücretli işin kendi çağrı ve harcama sınırı vardır. Her gönderimde anahtarı girin. İstem ve anahtar beklerken köprü hizmetinin belleğindedir. Telefon bağlantısı kesilse veya Mac kapansa da kuyruk çalışır. VDS veya köprü hizmeti yeniden başlarsa bekleyen işler yeniden gönderilmelidir. Güncellemeden önce kuyruğun boşalmasını bekleyin.

## Telefondan verilen görevleri Mac’e aktarma

1. Eklentiyi ve sunucuyu birlikte güncelleyin. Mevcut varsayılan kurulumda etkin görevler bittikten sonra depo kökünden `sudo install -m 755 scripts/ssh-command.sh /opt/yahux/ssh-command.sh` ve `sudo sh scripts/dashboard.sh` çalıştırın.
2. Sunucuya yukarıdaki adımlarla projeyi kaydedin. VS Code kullanıcı ayarlarında `yahux.sshHost` için parola sormadan bağlanan SSH takma adını girin. Yerel klasörü açıp **YahuX: Panel projesini eşleştir** komutuyla aynı projeyi seçin. Taranan dosyalar ve npm kilidi başlangıçta eşleşmelidir.
3. Telefondan panelde bu projeye görev verin. Testleri geçen ve başlangıç kopyası hâlâ güncel olan değişiklikler sunucudaki proje kopyasını ilerletir. Önceki iş sürerken **Yeni görev** ile devam işlerini sıraya ekleyebilirsiniz.
4. Eklenti açılışta ve her 30 saniyede SSH üzerinden kontrol eder. Mac kapalıyken tamamlanan ardışık işlerin birikmiş sonucu alınır. Yerel değişiklikler sunucuya yüklenmez. Çakışmada **YahuX: Mobil görevleri eşitle ve kayıtları göster** komutuyla kaydı açıp değişiklikleri inceleyin. Yerel klasörde kurulum ve test komutları otomatik çalışmaz.

macOS’ta standart VS Code profilinin kullanıcı oturumu açılınca başlaması için depo kökünde şu komutları çalıştırın.

```sh
mkdir -p "$HOME/Library/LaunchAgents"
plist="$HOME/Library/LaunchAgents/com.yahux.resume.plist"
install -m 644 com.yahux.resume.plist "$plist"
launchctl bootout "gui/$(id -u)/com.yahux.resume" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$plist"
```

**YahuX: Mobil eşleştirmeyi kaldır** bu cihazda aktarımı durdurur. Sunucu kopyası sonraki başarılı görevlerle ilerlemeye devam eder. Yeni bir başlangıç için projeyi yeniden kaydedin ve cihazları tekrar eşleştirin.
