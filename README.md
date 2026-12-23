# Easy Viewing

macOS Quick Look benzeri, Windows 10/11 için dosya önizleyici.

## Kullanım

| Tuş / hareket | İşlev |
|---|---|
| **Boşluk** (Gezgin'de veya masaüstünde dosya seçiliyken) | Önizlemeyi açar |
| **Boşluk**, **Esc**, ✕ veya pencerenin dışına tıklamak | Kapatır |
| **O** | Dosyayı varsayılan programında açar (çalıştırılabilir dosyalarda iki kez basılır) |
| Fare tekeri (resim, video, 3B model) | İmlecin olduğu noktaya yakınlaştırır/uzaklaştırır |
| **Ctrl** + fare tekeri (PDF, belge, tablo, metin) | Aynı şekilde yakınlaştırır; tek başına teker sayfayı kaydırır |
| Yakınlaştırılmış resmi sürüklemek / çift tıklamak | Gezdirir / ilk boyuta döner |
| Kenar veya köşeden sürüklemek | Boyutlandırır; boyut sonraki açılışlarda hatırlanır |

İlk açılışta boyut monitöre göre belirlenir (resim ve videoda en-boy oranı korunur).
Sorun bildirirken tepsi menüsünden **Tanılama günlüğünü göster** ile açılan `gunluk.txt` dosyasını
ekleyin (yalnızca bilgisayarınızda tutulur; dosya adlarını değil türlerini, boyutlarını ve süreleri içerir).
Uygulama tepside çalışır; tepsi menüsünden Windows ile başlatma ve boyut sıfırlama yapılır.

## Kurulum

GitHub'da **Actions → Windows kurulum dosyası** altında son başarılı çalışmanın
`EasyViewing-kurulum` dosyasını indirin. Kurulum dosyası imzalı olmadığı için SmartScreen
uyarı verir: **Ek bilgi → Yine de çalıştır**.

Geliştirme: `npm ci`, `npm start`, `npm test`, `npm run dist`.

## Biçim desteği

| Destek | Türler |
|---|---|
| Tam önizleme | Yaygın resimler, TIFF, HEIC, PSD, TGA/EXR/HDR ve benzerleri, video ve ses (gerekirse dönüştürülür), PDF, PDF uyumlu AI, DOCX, XLS/XLSX/ODS/CSV, HTML, Markdown, metin ve kod, yazı tipleri |
| 3B model | OBJ, FBX, GLTF/GLB, STL, PLY, DAE, 3DS, 3MF, WRL, USD/USDZ, AMF, KMZ, STEP, IGES, BREP |
| Yalnızca metin veya özet | DOC, PPTX (metin ve resimler), ODT/ODP, RTF, EML, MSG, arşiv içerik listesi |
| Yalnızca küçük resim | Kamera RAW (gömülü JPEG), BLEND, MAX, Maya, CDR, InDesign, CAD parça dosyaları vb. Küçük resim dosyaya gömülüyse ya da ilgili programın Gezgin eklentisi kuruluysa görünür |
| Diğer her şey | Metinse metin, değilse ilk baytlar; **O** ile kendi programında açılır |

Listedeki her uzantının gerçek içeriğini göstermek mümkün değildir: kapalı biçimler
(MAX, MB, PUB, ONE, ACCDB, PST gibi) ancak kendi programlarıyla okunabilir.

## Güvenlik

Önizlenen dosyalar ağa erişemez ve HTML içindeki betikler çalıştırılmaz.
Boşluk tuşunu `src/main/helper` içindeki PowerShell/C# yardımcısı yakalar; yalnızca
Gezgin ve masaüstünde dosya listesi odaktayken devreye girer. Bazı antivirüsler klavye
kancası kullanan betikler için uyarı verebilir.

Paketlenen FFmpeg GPL lisanslıdır; uygulamayı dağıtacaksanız lisans koşullarını dikkate alın.
