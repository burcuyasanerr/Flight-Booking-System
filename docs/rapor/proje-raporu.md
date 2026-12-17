# Flight Ticket Purchasing System – Proje Raporu (Team 19)

**Ders:** CEN317 Engineering Design · **Ekip:** Team 19

---

## 1. Proje Özeti ve Gereksinimler

Kullanıcının kalkış–varış noktası ve tarih seçerek uçuş aradığı, harita üzerinde rotaları gördüğü, koltuk haritasından boş koltuğunu seçip kilitlediği, yolcu bilgileriyle satın alma işlemini tamamladığı ve 6 haneli PNR koduna ait elektronik biletini PDF olarak indirebildiği web uygulaması.

### Zorunlu ve Kritik Gereksinimler
1. **Uçuş Arama:** Havalimanı kodu veya şehir + tarih ile uçuş listeleme; geçmiş ve iptal edilmiş uçuşların doğru yönetimi.
2. **Harita Görselleştirme (2. Üye):** Leaflet + OpenStreetMap ile havalimanları ve uçuş güzergâhlarının harita üzerinde çizilmesi.
3. **Koltuk Seçimi & Concurrency Yönetimi (3. Üye):** Aynı anda aynı koltuğa tıklayan kullanıcılardan yalnızca birinin koltuğu alabilmesi; diğerlerinin `409 Conflict` uyarısı alması.
4. **Bilet Satın Alma & PNR + PDF Çıktısı (3. Üye):** Ödeme onayında tek transaction içinde 6 haneli PNR üretilmesi (`0/O/1/I` hariç), Türkçe karakter + QR kod + Code128 barkod destekli A4 PDF bilet indirilmesi ve isteğe bağlı olarak satın alma sonrası bilet PDF'inin arka planda e-postayla gönderilmesi.
5. **Ek Özellikler (Tamamlanan Backend & Frontend):** Kullanıcı kayıt/giriş (`bcrypt` + JWT), "Biletlerim", PNR + soyad ile bilet sorgulama (hatalı deneme sınırlı) ve bilet iptali.

### Bilinçli Kapsam Sınırları
- **Tek yön ve tek yolcu / tek koltuk rezervasyonu:** Her satın alma işlemi bir yolcu ve tek bir koltuk için benzersiz bir PNR kaydı oluşturur; çoklu yolcu/aynı PNR altında birden fazla koltuk ve gidiş–dönüş paketleme ders kapsamı dışında bırakılmıştır.
- **Havayolu bazlı bagaj hakkı:** Kayıtlı bagaj (`checked_baggage_kg`) ve kabin bagajı (`cabin_baggage_kg`) değerleri `airlines` tablosunda havayolu bazında tutulur; Business ve Economy sınıfları için ayrı bagaj kademeleri veya esnek tarife paketleri (Standart/Flex/Premium) bu prototip kapsamına dahil edilmemiştir.
- **Simüle ödeme adımı:** Ödeme ekranı gerçek bir banka/POS entegrasyonu yerine uygulama içi doğrulama ve termal makbuz onayı olarak kurgulanmıştır.

---

## 2. Sistem Mimarisi

```mermaid
flowchart LR
    FE["Frontend (React + Vite :5173)\nArama, Harita (Leaflet), Koltuk Haritası"]
    BE["Backend (FastAPI :5000/api)\nAuth, Flights, Seats, Bookings"]
    CON["concurrency/\nOptimistic & Pessimistic Locking\nThreadedConnectionPool"]
    PDF["ticket_pdf/\nPNR + ReportLab PDF, QR & E-posta"]
    DB[("PostgreSQL 17\nflight_booking")]

    FE -- "HTTP / JSON" --> BE
    BE --> CON
    BE --> PDF
    CON -- "psycopg2" --> DB
    PDF -- "psycopg2" --> DB
```

### Ekip ve Görev Dağılımı
- **1. Üye (Burcu Yaşaner):** `database/`, `backend/` — PostgreSQL şeması, 30 günlük haftalık tarife seed verisi, FastAPI REST uç noktaları, JWT kimlik doğrulama, hata yönetimi ve rate limiting.
- **2. Üye (Melike Yıldız):** `frontend/` — React + Vite arayüzü, Leaflet harita görselleştirmesi, koltuk haritası ve API entegrasyonu.
- **3. Üye (Bahri Yıldırım):** `concurrency/`, `ticket_pdf/`, testler, CI ve raporlama — Optimistic/Pessimistic koltuk kilitleme, yarış koşulu simülatörü, PNR üretimi, ReportLab PDF bilet/biniş kartı üretimi, arka planda SMTP ile bilet e-posta gönderimi ve yük testleri.

---

## 3. Veritabanı Şeması

Veritabanı PostgreSQL 17 üzerinde `Europe/Istanbul` saat dilimine sabitlenmiştir ve 6 tablo + 1 view içerir:

- `airports`: 20 havalimanı (`iata_code`, `city`, `latitude`, `longitude`). 2024'te kapanan Adana Şakirpaşa (ADA) yerine Çukurova Uluslararası Havalimanı (COV) kullanılıyor ve 20 havalimanının hepsi güncel ve açık; beşinin adı resmî hâline getirildi (İstanbul Sabiha Gökçen, Ankara Esenboğa, İzmir Adnan Menderes, Malatya Erhaç, Nevşehir Kapadokya).
- `airlines`: 3 havayolu (`TK`, `PC`, `VF`), uçak altı ve kabin bagajı hakları.
- `flights`: Haftalık tarifenin 30 güne uygulanmasıyla ~1.860 uçuş ve 1–10 numaralı sabit test uçuşları.
- `flight_seats`: Her uçuşta 36 koltuk (1–2. sıra Business `×1.50`, 3–6. sıra Economy), `status` (`AVAILABLE`/`LOCKED`/`BOOKED`), `locked_by_session`, `locked_until`, `version` ve `idx_flight_seats_locked` kısmi indeksi.
- `users`: Kayıtlı kullanıcılar (`bcrypt` şifre özeti, `USER`/`ADMIN` rolü).
- `bookings`: `pnr_code` (`UNIQUE`), `uq_active_booking_per_seat` kısmi tekil indeksi (iptal edilen koltuk tekrar satılabilir), `fk_booking_seat_flight` bileşik yabancı anahtarı, yolcu bilgileri ve sunucuda hesaplanan `total_price`.
- `v_flight_search`: Uçuş, havayolu, koordinat ve güncel boş koltuk sayılarını birleştiren görünüm.

---

## 4. Concurrency (Eşzamanlılık) Çözümü ve Test Sonuçları

### 4.1 Kilitleme Mimarisi
1. **Optimistic Locking (İyimser Kilitleme):** `flight_seats.version` sayacı ve `WHERE version = %s AND (status = 'AVAILABLE' OR (status = 'LOCKED' AND locked_until < now()))` koşuluyla atomik güncelleme. Çakışmada `VERSION_MISMATCH_RACE_CONDITION` veya `LOCKED_BY_ANOTHER_USER` (`409`) döner.
2. **Pessimistic Locking (Kötümser Kilitleme):** `SELECT ... FROM flight_seats ... FOR UPDATE` ile satır transaction sonuna kadar kilitlenir; aynı anda gelen ikinci istek bekler ve kilidi alamayıp `409` alır.
3. **Süre Aşımı ve Arka Plan Temizliği:** Kilit süreleri veritabanı `now() + INTERVAL '10 minutes'` ifadesiyle hesaplanır; `BackgroundLockCleaner` süresi dolan kilitleri `idx_flight_seats_locked` indeksi üzerinden periyodik temizler.
4. **Atomik Satın Alma (`confirm_seat_booking`):** Fiyat sunucuda `flights.base_price * flight_seats.price_multiplier` ile hesaplanır; PNR çakışmasında `SAVEPOINT` ile otomatik yeniden denenir; `bookings` üzerindeki `uq_active_booking_per_seat` veritabanı düzeyinde çift satışı ikinci bir katman olarak engeller.

### 4.2 Önce / Sonra Karşılaştırması (20 Eşzamanlı İstek)

| Strateji | Başarılı Kilit | Engellenen / Çakışan | Hata | Durum |
| :--- | :---: | :---: | :---: | :--- |
| Kilitsiz (`SELECT` + `UPDATE` kilitsiz) | **20 / 20** | 0 | 0 | Çift rezervasyon hatası |
| Optimistic Locking (`version`) | **1 / 20** | 19 | 0 | Tutarlı |
| Pessimistic Locking (`FOR UPDATE`) | **1 / 20** | 19 | 0 | Tutarlı |

### 4.3 Yüksek Eşzamanlılık Yük Testleri (50 ve 100 Kullanıcı)

PostgreSQL 17 (`max_connections = 100`) ve `ThreadedConnectionPool(min=5, max=20)` ile yapılan ölçümler:

| Test Türü | Kullanıcı | Mod | Başarılı | Çakışma (`409`) | Havuz Hatası / `503` | Süre (ms) |
| :--- | :---: | :--- | :---: | :---: | :---: | :---: |
| CLI Tek Koltuk | 50 | Optimistic | 1 | 19 | 30 (`PoolError`) | 973.95 |
| CLI Tek Koltuk | 50 | Pessimistic | 1 | 19 | 30 (`PoolError`) | 1028.87 |
| CLI Tek Koltuk | 100 | Optimistic | 1 | 19 | 80 (`PoolError`) | 938.60 |
| CLI Tek Koltuk | 100 | Pessimistic | 1 | 19 | 80 (`PoolError`) | 1345.34 |
| CLI Çoklu Uçuş (10 uçuş, `max_conn=20`) | 50 | Optimistic | 10 | 10 | 30 (`PoolError`) | 836.45 |
| CLI Çoklu Uçuş (10 uçuş, `max_conn=60`) | 50 | Optimistic | 10 | 40 | **0** | 2438.64 |
| HTTP `POST /api/seats/2/lock` | 50 | Optimistic | 1 (`200`) | 34 | 15 (`503 SERVER_BUSY`) | 1073.99 |
| HTTP `POST /api/seats/2/lock` | 50 | Pessimistic | 1 (`200`) | 49 | 0 | 629.19 |
| HTTP `POST /api/seats/2/lock` | 100 | Optimistic | 1 (`200`) | 99 | 0 | 1253.78 |
| HTTP `POST /api/seats/2/lock` | 100 | Pessimistic | 1 (`200`) | 99 | 0 | 1018.03 |

Detaylı değerlendirme ve `DB_MAX_CONN=40–50` / PgBouncer önerisi [`concurrency/README.md`](../../concurrency/README.md) dosyasında yer almaktadır.

---

## 5. PNR Üretimi ve PDF Bilet Çıktısı (`ticket_pdf/`)

- **Güvenli PNR Alfabesi:** `0`, `O`, `1`, `I` karakterleri hariç tutularak 6 haneli kriptografik rastgele PNR kodu üretilir; veritabanı `CHECK (pnr_code ~ '^[A-Z0-9]{6}$')` kuralıyla uyumludur.
- **Gerçek Havayolu ve Bagaj Verisi:** `TicketService.get_ticket_from_db()` sorgusu `airlines` tablosunu `JOIN` ederek havayolu adını (`Türk Hava Yolları`, `Pegasus`, `AJet`) ve gerçek bagaj hakkını (`checked_baggage_kg` + `cabin_baggage_kg`) PDF'e aktarır.
- **Türkçe Karakter, Uzun İsim & Güvenlik:** ReportLab üzerinden Arial/Segoe UI/DejaVu Sans TTF fontları kaydedilir; `tr_upper()` ile `i -> İ`, `ı -> I` dönüşümü ve soyad doğrulaması yapılır; kullanıcı metinleri `xml_escape()` ile korunur; uzun yolcu adlarında sütun genişliğine göre yazı boyutu dinamik küçültülüp kelime bazlı satır bölme uygulanır.
- **QR Kod, Code128 Barkod ve İptal Tasarımı:** Sağ kuponda taranabilir QR kod ve kapı tarayıcıları için Code128 barkod bulunur; iptal edilmiş biletlerde kırmızı `İPTAL EDİLMİŞTİR` uyarı bandı gösterilir.
- **Satın Alma Sonrası E-posta ile PDF Gönderimi:** `POST /api/bookings` başarılı olduğunda FastAPI `BackgroundTasks` üzerinden `ticket_pdf/email_sender.py` (`send_ticket_email_background`) tetiklenir. `.env` dosyasında `SMTP_ENABLED=true` ve SMTP bilgileri tanımlıysa bilet PDF'i (`bilet_<PNR>.pdf`) yolcunun `passenger_email` adresine arka planda gönderilir; varsayılan olarak kapalıdır ve SMTP hatası durumunda dahi satın alma yanıtı (`201`) ve bilet geçerliliği etkilenmez.

---

## 6. Otomatik Test Özeti

Tüm test paketleri `flight_booking_test` adında izole bir test veritabanı kurup iş bitince siler:

- `ticket_pdf/tests`: **18/18** test başarılı (PNR üretimi, Türkçe karakter/büyük harf dönüşümü, XML kaçışı, uzun yolcu ismi PDF metin denetimi, iptal bilet düzeni, gerçek havayolu/bagaj eşlemesi, `TK19AB` canlı PDF doğrulaması ve SMTP e-posta gönderici testleri).
- `concurrency/tests`: **12/12** test başarılı (modeller, optimistic/pessimistic kilitleme, süre uzatma, süresi dolmuş kilit temizliği, oturum limiti, atomik satın alma, 6 ve 20 eşzamanlı kullanıcı yarış testi, çoklu uçuş testi).
- `backend/tests`: **80/80** test başarılı (kimlik doğrulama, uçuş arama, Çukurova Havalimanı `COV` kontrolü, günlük fiyat şeridi, rotalar, koltuk kilitleme, satın alma, satın alma sonrası arka plan PDF e-postası, PNR sorgu sınırı, PDF indirme, iptal).
- **Toplam:** **110/110** test başarılı.
- **GitHub Actions CI (`.github/workflows/test.yml`):** Her `push` ve `pull_request` üzerinde PostgreSQL 17 ile tüm Python test paketlerini (`110/110`) ve `frontend/` altında `npm ci`, `npm run lint`, `npm run build` adımlarını otomatik çalıştırır.

---

## 7. Ekran Görüntüleri ve Demo Videosu Senaryosu

### Ekran Görüntüleri ve Çıktılar

> **Not:** Web arayüzünün son ekran görüntüleri tamamlandığında bu klasöre (`docs/rapor/images/`) eklenecektir.

#### 1. Elektronik Uçuş Bileti ve Biniş Kartı PDF Çıktısı (`TK19AB`)
![Örnek Elektronik Uçuş Bileti PDF](images/bilet-pdf-ornek.png)

#### 2. Eşzamanlılık Yarış Koşulu Simülasyonu (20 Kullanıcı)
![20 Kullanıcılı Concurrency Simülasyonu](images/concurrency-simulasyon.png)

#### 3. Otomatik Test Çıktıları (`110 / 110` Başarılı)
![Otomatik Test Paketleri Çıktısı](images/otomatik-test-ciktilari.png)

### Önerilen 2–3 Dakikalık Demo Videosu Akışı
1. **Uçuş Arama ve Harita (0:00–0:35):** İstanbul → Ankara ve yarının tarihi seçilir; uçuşlar ve Leaflet haritası üzerindeki güzergâh gösterilir.
2. **Eşzamanlı Koltuk Kilitleme – İki Tarayıcı Penceresi (0:35–1:25):** İki farklı tarayıcı penceresinde aynı uçuşun koltuk haritası açılır; aynı koltuğa art arda/aynı anda tıklandığında ilk pencerenin koltuğu kilitlediği, ikinci pencerenin ise `409` uyarısı aldığı gösterilir.
3. **Satın Alma, PNR ve PDF İndirme (1:25–2:05):** Yolcu bilgileri girilip bilet alınır; üretilen 6 haneli PNR görüntülenir, indirilen PDF bileti açılır (Türkçe karakterler, havayolu adı, bagaj hakkı, QR kod ve barkod gösterilir) ve SMTP etkinse bilet PDF'inin e-postayla iletildiği gösterilir.
4. **İptal, Tekrar Satış ve Concurrency Test Kanıtı (2:05–2:45):** Bilet iptal edilip koltuğun tekrar `AVAILABLE` olduğu ve terminalde `python -m concurrency.cli --simulate --seat 2 --users 20` / `pytest` çıktıları gösterilir.
