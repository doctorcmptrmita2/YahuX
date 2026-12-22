# YahuX

**VS Code’dan görev verin. Kendi Linux sunucunuzda çalıştırın. Testlerden geçen değişiklikleri geri alın.**

YahuX, DeepSeek Harness ile kaynak kodunu düzenleyen, OpenRouter üzerinden farklı modellere görev dağıtan bir VS Code eklentisidir. MIT lisanslı bu önizleme tek kullanıcılı geliştirme ortamları içindir.

## Bilgisayarı ne zaman kapatabilirim?

**Bulut görevi teslim alındı** mesajını bekleyin. SSH bağlantısı kapandıktan sonra geçici bir systemd birimi çalışmayı sürdürür. VDS dosyaların bir kopyasını tutar, model yanıtlarını uygular ve testleri çalıştırır. Modeller OpenRouter sağlayıcılarında çalışır. Sunucuda GPU gerekmez.

VS Code yeniden açıldığında eklenti 30 saniyede bir sonucu denetler. Test başarısızsa değişiklikler uygulanmaz. Kaynaklar veya kilit dosyası yerelde değiştiyse sonuç ayrı saklanır. **YahuX: Bulutu eşitle ve kayıtları göster** komutu kayıt klasörünü açar. İş kimliğinin altındaki `result.json` ve `report.json` dosyalarına bakın.

| Çalışma biçimi | VS Code kapalı | Bilgisayar kapalı |
| --- | --- | --- |
| Etkileşimli | Durur | Durur |
| Arka planda sürdür | Yerel süreç devam eder | Yeniden açılınca devam edebilir |
| Bulutta sürdür | VDS çalışır | VDS çalışır |

VDS yeniden başlatılırsa görev kaybolabilir. Bir görev en fazla 30 dakika, 24 model isteği ve 3 düzeltme turuyla sınırlıdır. Bildirilen ücret 0,35 USD’ye ulaştığında yeni model çağrıları durur. Son çağrı bütçeyi aşabilir. Tekrarlanan çözüm erken durmaya yol açabilir.

## Kurulum

### 1. VS Code

macOS veya Linux, VS Code 1.100+, OpenSSH ve yerel ajan için Node.js 24.22.3 veya daha yeni bir 24.x sürümü kullanın. Kaynak klasöründe çalıştırın.

```sh
sh scripts/setup.sh local
npx --yes @vscode/vsce package --allow-missing-repository --no-dependencies -o yahux.vsix
code --install-extension yahux.vsix
```

Yerel çalışma ortamı `~/.local/share/yahux/runtime` altına kurulur. VS Code komut paletinden **YahuX: OpenRouter Anahtarını Kaydet** seçeneğini kullanın. Model kimlikleri `yahux.models` altında rol bazında değiştirilebilir. Proje dosyalarına anahtar yazmayın.

### 2. Kendi sunucunuz

Özel bir Linux geliştirme VDS’si kullanın. Bu sürüm systemd, cgroup v2, geçici kullanıcı, özel ağ ve bellek sınırı desteği gerektirir. /usr/bin altında node (24.22.3 veya daha yeni 24.x), npm, tar ve systemd-run bulunmalıdır. Kaynak kodu sunucuya kopyalayın. Betiği inceleyin ve sunucuda proje kökünde çalıştırın.

```sh
sudo sh scripts/setup.sh server
```

Kurulum /opt/yahux dizinini oluşturur. Sunucuya özel bir SSH anahtarı kullanın. Açık anahtarı sunucunun root authorized_keys dosyasına aşağıdaki gibi yalnızca görev komutlarına izin verecek şekilde ekleyin. Mevcut anahtarları değiştirmeyin. Bu modelde sunucunun kısıtlı anahtarla yönetici erişimine izin vermesi gerekir. Paylaşımlı veya üretim sunucusunda kullanmayın.

```text
restrict,command="/opt/yahux/ssh-command.sh" ssh-ed25519 REPLACE_WITH_YOUR_PUBLIC_KEY
```

Bilgisayarınızda ~/.ssh/config için örnek

```sshconfig
Host my-yahux
  HostName vds.example.org
  User root
  IdentityFile ~/.ssh/yahux
  IdentitiesOnly yes
  ForwardAgent no
```

Sunucunun SSH parmak izini sağlayıcı üzerinden doğrulayın. Aşağıdaki komut bulunmayan örnek iş için null döndürmelidir.

```sh
ssh my-yahux /usr/bin/node /opt/yahux/remote.cjs status 00000000000000000000000000000000
```

VS Code kullanıcı ayarına `"yahux.sshHost": "my-yahux"` ekleyin. Ayar boşken bulut devre dışıdır. Ajan veya test düzeltme modundan **Bulutta sürdür** seçeneğini kullanın. Dosya listesini inceleyip görevi onaylayın.

### 3. İlk görev

Güvendiğiniz bir Node.js projesinde başarısız bir .test.js testi açın. “İlk başarısız testi incele, yalnızca uygulama kodunu düzelt ve tekrar çalıştır” yazın. DeepSeek planlama yapar. İlk onarımdan sonra test başarısızsa Qwen ikinci turu alır. Sonuç incelemesini ayrı bir model yapabilir.

## Destek ve sınırlar

- Bulutta test komutu `node --test` olarak sabittir. Ek bağımlılıklar için tek proje, npm lockfileVersion 3 ve en fazla 4 MB package-lock.json gerekir.
- Yalnızca npmjs.org üzerinden SHA-512 bütünlük bilgili paketler desteklenir. Ayrı bir süreç `npm ci --ignore-scripts` çalıştırır. Testler ağsız, temiz birer kopyada çalışır. Sıkıştırılmış bağımlılık sınırı 32 MB. Workspaces, özel registry, overrides ve postinstall gerektiren paketler desteklenmez.
- Kaynak taraması en fazla 1.500 metin dosyası, toplam 12 MB ve dosya başına 250 KB ile sınırlıdır. .gitignore uygulanmaz. Dosya listesinde gizli veri olmadığını doğrulayın.
- Bulut sonuçları başarılı yerel kayıttan sonra sunucudan silinir. Otomatik oturum açma isteğe bağlıdır. macOS için örnek LaunchAgent dosyası depoda bulunur. Diğer durumlarda VS Code açılınca eşitleme başlar.

## Geliştirme

Yerel kurulumdan sonra `npm test` birim testlerini, `node integration.cjs` sahte model yanıtlarıyla gerçek Harness bütünleşmesini çalıştırır. Gerçek API anahtarı gerekmez. Katkılarda gizli veri, kişisel sunucu veya test oturumu kaydı paylaşmayın.

Veri akışı için SECURITY.md, lisans için LICENSE dosyasına bakın.

## Cloud Dashboard

Telefondan veya masaüstünden görevlere, model etkinliğine, test durumuna ve bildirilen ücretlere erişin. SSH tüneli veya isteğe bağlı HTTPS ve parola ile çalışan panelden sunucuya kayıtlı bir projede yeni iş başlatabilirsiniz. Panel kurulumu ve telefon bağlantısı için [Dashboard kurulum rehberi](dashboard/README.md) dosyasını okuyun.

### Telefon görevlerini otomatik eşitleme

Görev vermeden önce yerel klasörü açın ve **YahuX: Panel projesini eşleştir** komutunu kullanın. Bilgisayar kapalıyken VDS üzerinde testleri geçen ardışık değişiklikler birikir. VS Code açıldığında eklenti bunları SSH üzerinden alır. [macOS oturum açma ayarı ve çakışma yönetimi](dashboard/README.md#telefondan-verilen-görevleri-mace-aktarma)

### Sıralı geliştirme

Eşleşmiş projeye telefondan arka arkaya görev gönderebilirsiniz. [Panel kuyruğu](dashboard/README.md#görev-kuyruğu) çalışan dahil sekiz işi kabul eder. Sonraki iş öncekinin test edilmiş kodunu kullanır. Bilgisayar tekrar bağlandığında son başarılı sürüm tek seferde eşitlenir. Sunucu yeniden başlarsa bellekte bekleyen görevleri tekrar gönderin.
