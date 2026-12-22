# Güvenlik ve veri akışı

Bu önizleme yalnızca sahibi olduğunuz, güvendiğiniz tek kullanıcılı geliştirme ortamları içindir. Sunucu yöneticisi kodu ve işlem belleğini okuyabilir. OpenRouter için ayrı, düşük limitli bir anahtar kullanın.

- VS Code anahtarı SecretStorage içinde saklar. Görev sırasında anahtar SSH standart girdisi ve sunucuda süreçler arası iletişim yoluyla aktarılır. Anahtarı komut satırına, kaynak koduna veya hata kaydına eklemeyin.
- Kurulum ve test süreçlerine OpenRouter anahtarı verilmez. npm paketleri dış ağdan alınır. OpenRouter ve seçilen model sağlayıcıları istemleri, okunan kodu ve test çıktısını görebilir.
- Sunucu yöneticisi yetkisi gereken bölüm görevleri başlatır. Model ve test süreçleri geçici kullanıcılarla çalışır. Bu önlemler güvenilmeyen kod için tam bir sanal makine izolasyonu sağlamaz.
- Sonuç ve ilerleme dosyaları kaynak kodu ve test çıktısı içerebilir. Mac veya Linux bilgisayarınızda yerel kayıtları koruyun. Başka pencerelerdeki kaydedilmemiş düzenlemeler algılanmayabilir. Temiz bir Git çalışma ağacı kullanın ve sonucu inceleyin.
- Güvenlik sorunlarını depo sahibine özel olarak bildirin. Herkese açık hata kayıtlarına anahtar, sunucu adresi veya müşteri kodu eklemeyin.

## Panel

HTTP hizmeti yalnızca 127.0.0.1 üzerinde çalışır. Portu doğrudan internete açmayın. Yetkili kullanıcılar kayıtlı projelerde ücretli iş başlatabilir ve panelde tamamlanan işlerin değişen dosyalarını indirebilir. Panel istemleri ve API anahtarları işlem belleğinden geçer. Model durumları, dosya adları, test sonuçları ve ücretler VDS'de kalır. Kayıtlı proje kopyalarını ve eski sonuçları gerektiğinde kaldırın. Bu sürüm çok kullanıcılı bir barındırma hizmeti değildir.

HTTPS için yalnızca doğrulanmış bir TLS sonlandırıcısı kullanın. panel.example.org örneğinde olduğu gibi isteklerdeki Authorization başlığını kaldırın ve X-Forwarded-Proto başlığını sabitleyin. Tarayıcı ve sunucu arasına eklediğiniz proxy hizmetleri istek içeriğini okuyabilir.

### Mobil eşitleme

Yalnızca güvendiğiniz panel ve sunucuyla eşleştirin. Panel erişimi olan kişiler eşleşen klasörde kaynak kod değişikliğine yol açabilir. Testlerden geçen kodu çalıştırmadan önce inceleyin. Otomatik eşitleme sırasında diğer editörlerdeki kaydedilmemiş değişiklikler görülemeyebilir. Eşitleme kayıtları kaynak kod içerebilir. Bu kayıtları herkese açık paylaşmayın.
