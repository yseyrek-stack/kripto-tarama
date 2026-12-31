# Kripto Tarama · Bulut

Tarayıcıdaki `kripto-analiz.html` sayfasının motorunu **GitHub Actions** üzerinde her 15 dakikada bir çalıştırır.
Top 10 coinin long/short kurulumlarını hesaplar, eşiği geçenler için **sanal işlem** açıp sonucunu takip eder,
sonuçları **GitHub Pages** üzerindeki panelde gösterir. Bilgisayarının açık olması gerekmez; panel telefondan da açılır.

Herkese açık (public) repoda GitHub Actions ve GitHub Pages ücretsizdir.

## Analiz yöntemleri (Analiz 1 / Analiz 2)
Bot artık her coini **iki ayrı analiz yöntemiyle** değerlendirir ve ikisinin sanal işlemlerini ayrı tutar; panelin üstündeki **Yöntem** seçicisinden geçiş yapılır:

| Yöntem | Mantık |
|---|---|
| **Analiz 1 · Rejim** | Mevcut sistem: piyasa rejimine göre RSI / MACD / Bollinger kurulumları (dönüş + geri çekilme avı) |
| **Analiz 2 · Supertrend** | Supertrend(10, 3) yönü ana sinyal; 50 EMA trend filtresi + MACD/RSI teyidi. Trend takibi; bandı stop alır, kârı ATR takibiyle koşturur (daytrading) |

Her iki yöntemin sinyalleri de aşağıdaki beş varyantın her biriyle ayrı ayrı sanal olarak kaydedilir (panelde yöntem × varyant olarak karşılaştırılır).

**Ters sinyalde otomatik reverse:** bir coin+yöntem+varyantta açık sanal işlem varken ters yön nitelik kazanırsa, açık işlem "Ters sinyal" ile kapatılıp ters yön açılır. **Yaklaşınca başa baş:** fiyat ilk hedefin %70'ine ulaşınca stop girişe çekilir (tüm varyantlarda).

## Strateji varyantları
Aynı sinyal beş farklı kurala göre **ayrı ayrı** sanal olarak kaydedilir; paneldeki "Varyant karşılaştırması" tablosu hangisinin daha iyi sonuç verdiğini gösterir.

| Varyant | Kural |
|---|---|
| Temel | Mevcut kurallar, sabit Hedef 1 / Hedef 2 |
| Günlük trend | Günlük grafikte trend tersse açılmaz (fiyat ve 20 günlük EMA, 50 günlük EMA'ya göre) |
| BTC filtresi | BTC'nin 4 saatlik rejimi tersse altcoin işlemi açılmaz |
| İz süren stop | Hedef 1'den sonra sabit Hedef 2 yerine, görülen en uç fiyattan 2,5 ATR geride takip eden stop |
| Hepsi birden | Günlük + BTC filtresi + iz süren stop |

Bir coin + yöntem + varyantta açık sanal işlem varken **aynı yön** yeniden oluşsa da yeni işlem açılmaz; **ters yön** nitelik kazanırsa açık işlem kapatılıp ters pozisyon açılır (otomatik reverse).

Kurallar `variants.js` dosyasında. Günlük veri 6 saatte bir yenilenir; tüm kullanım ayda ~7.700 CoinGecko isteği (Demo sınırı 10.000).

## İleri test (1 Ocak 2027'den itibaren)
`forward.js` her taramada çalışır ve kuralları **sabitlenmiş** iki kitabı Bitget'in 15dk/4s mumlarıyla canlı veride sanal olarak işletir
(sadece long, 4s geri çekilme girişi; "Kâr 1 / Kâr 2" ve "İz süren stop" yönetimleri). Kurallar 2-3 ay boyunca değiştirilmez;
sonuçlar panelde, `backtest_a4.js`'teki aynı kuralların geçmiş sonucuyla ("İleri test referansı") yan yana gösterilir.
Backtest motoruyla birebir aynı işlemleri ürettiği sahte veride doğrulandı.

## Backtest (geçmiş veri testi)
**Actions → backtest → Run workflow** ile elle çalıştırılır (2–5 dakika). Bitget'ten (erişilemezse Binance'ten) geçmiş 4 saatlik mumları çeker,
canlı kuralları (`engine.js`, `variants.js` — hiç değiştirilmeden) her mum kapanışında yalnızca o ana kadarki 180 mumu görerek çalıştırır.
Sonuç: `https://KULLANICI-ADIN.github.io/kripto-tarama/backtest/` (panelin sağ üstündeki bağlantı).

- 2 yöntem × 5 varyant (canlıyla aynı) + iyileştirme denemeleri (A1 kırılımsız, A2 sadece dönüşte giriş, aynı yönde en fazla 3 pozisyon, A2 sadece long)
- Komisyon düşülür (varsayılan gidiş-dönüş %0,10). Fonlama ve kayma dahil değildir.
- "Görülmemiş dönem" (varsayılan 2026 başından itibaren) ayrı raporlanır; asıl bakılacak sütun odur.
- **A3 · çok zaman dilimli** (`backtest_mtf.js`): yön günlük + 4s Supertrend'den, giriş 1s veya 15dk'lık geri çekilme + dönüşten; +0,75R/+1R'de stop girişe, sonra 2/3 ATR iz süren stop, en fazla 48 saat; piyasa ve limit emir komisyonlarıyla 16 kombinasyon.
- **A4** (`backtest_a4.js`): giriş 1s/4s (15dk'da giriş yok), açılışta sabit Kâr 1 (+1,5R) ve Kâr 2 (+3R); +0,75R'de stop girişe ve 15dk ATR ile iz (asla girişin altına inmez); Kâr 1 gelince stop Kâr 1'e sabitlenir, Kâr 2 beklenir; "seçici" filtre ile daha az pozisyon (4s ADX ≥ 25, yer kontrolü, 24 saat bekleme, günde 1 giriş).
- Gelecek verisi kullanılmadığı test edildi: kesim tarihinden sonraki mumlar değiştirildiğinde öncesindeki işlemler birebir aynı kalır.

## Kurulum (bir kez, ~10 dakika)

### 1. Repoyu oluştur
1. github.com → sağ üst **+** → **New repository**
2. Ad: `kripto-tarama` · **Public** seç · **Create repository**
3. **uploading an existing file** bağlantısına tıkla, bu klasörün **içindekileri** sürükleyip bırak → **Commit changes**

> macOS'ta `.github` klasörü gizli görünebilir. Yüklemeden sonra repoda `.github/workflows/tarama.yml` yoksa:
> **Add file → Create new file** → ad kutusuna `.github/workflows/tarama.yml` yaz → dosyanın içeriğini yapıştır → **Commit**.

### 2. CoinGecko ücretsiz anahtarı (önerilir)
Anahtarsız istekler GitHub'ın paylaşımlı sunucularında sık sık sınıra takılır.
1. coingecko.com → hesap aç → **Developer Dashboard** → **Demo** planı → **Add New Key**
2. Repoda **Settings → Secrets and variables → Actions → New repository secret**
   - Name: `COINGECKO_API_KEY` · Secret: anahtarın (`CG-…`)

Kullanım: ayda ~7.700 istek (Demo plan sınırı 10.000). 4s mumlar 2 saatte, günlük kapanışlar 6 saatte bir yenilenir; aradaki taramalarda anlık fiyat işlenir.

### 3. Yazma izni
**Settings → Actions → General → Workflow permissions → Read and write permissions → Save**

### 4. Paneli yayınla
**Settings → Pages → Source: Deploy from a branch → Branch: `main`, klasör: `/docs` → Save**
Birkaç dakika sonra adres: `https://KULLANICI-ADIN.github.io/kripto-tarama/`

### 5. İlk taramayı başlat
**Actions** sekmesi → (istenirse "I understand… enable") → **kripto-tarama** → **Run workflow**.
Bir-iki dakika sonra panelde veri görünür. Sonrasında her 15 dakikada kendiliğinden çalışır.

## İsteğe bağlı ayarlar

**Telegram bildirimi** (HAZIR sinyali, sanal işlem açıldı/kapandı):
1. Telegram'da **@BotFather** → `/newbot` → verdiği **token**'ı al
2. Botuna bir mesaj yaz, sonra tarayıcıda aç: `https://api.telegram.org/bot<TOKEN>/getUpdates` → `"chat":{"id": …}` sayısını al
3. Repo secret olarak ekle: `TELEGRAM_BOT_TOKEN` ve `TELEGRAM_CHAT_ID`

**Kayıt eşiği**: **Settings → Secrets and variables → Actions → Variables → New variable**
`PAPER_THR` = `1` (varsayılan, sadece 4/4 HAZIR) veya `0.75` (YAKIN dahil, daha çok örnek).

## Bilmen gerekenler
- **Zamanlama tam değildir.** GitHub yoğunken zamanlanmış işleri 5-20 dk geciktirebilir; panelde "tarama gecikmiş" uyarısı çıkar.
- **60 gün kuralı.** GitHub, etkinlik olmayan public repolarda zamanlanmış işleri durdurabilir. Bot her taramada commit attığı için
  bu genelde sorun olmaz; durursa Actions sekmesinden tekrar etkinleştir.
- **Repo herkese açıktır.** İçinde yalnızca tarama sonuçları ve sanal işlemler var; anahtarlar "secret" olarak gizli tutulur.
- **Sonuçlar 4 saatlik mumlarla hesaplanır.** Stop ve hedef aynı mumda görülürse STOP sayılır. Komisyon, fonlama ve kayma dahil değildir.
- **Anlamlı değerlendirme için 30-50 kapanmış işlem** gerekir.
- **Yatırım tavsiyesi değildir.** Bu bir kurallar kontrol listesinin sanal testidir.

## Dosyalar
```
engine.js                      analiz motoru — Analiz 1 (rejim) + Analiz 2 (supertrend); kripto-analiz.html ile AYNI kod
variants.js                    strateji varyantları (filtreler, iz süren stop, yaklaşınca başa baş)
backtest.js                    geçmiş veri testi (Actions → backtest)
backtest_mtf.js                A3 çok zaman dilimli geçmiş veri testi
backtest_a4.js                 A4 Kâr 1/Kâr 2 + seçici giriş testi
forward.js                     ileri test: sabit kurallı iki kitap, her taramada (docs/data/ileri.json)
run.js                         tarama + sanal işlem + Telegram
.github/workflows/tarama.yml   15 dakikalık zamanlama
docs/index.html                panel (GitHub Pages)
docs/canli.html                canlı analiz sayfası (tarayıcıda; Yöntem A1/A2 + Çıkış hedefli/takipli seçicileri, sesli uyarılar)
docs/data/                     latest.json, paper.json, ohlc-cache.json, daily-cache.json (bot yazar)
```

Yerelde denemek için (Node 20+): `COINGECKO_API_KEY=CG-xxx node run.js`
