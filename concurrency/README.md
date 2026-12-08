# 🔒 Eşzamanlılık (Concurrency) & Koltuk Kilitleme Modülü (`concurrency/`)

Bu modül, **Flight Ticket Purchasing System (Team 19)** projesinin aktif koltuk seçiminde eşzamanlılık (concurrency) çakışma yönetimini, koltuk kilitleme/bırakma yaşam döngüsünü ve yarış koşulu (race condition) korumasını sağlar.

---

## 📌 Özellikler ve Mimari Kararlar

- **Optimistic Locking (İyimser Kilitleme - Önerilen ve Birincil Strateji):** 
  - `flight_seats` tablosundaki `version` sayacı ile satır bazında çakışma tespiti yapılır.
  - Aynı anda aynı koltuğu seçen $N$ kullanıcıdan yalnızca birincisi kilidi alır; diğerleri veritabanı bütünlüğü bozulmadan sürüm çakışması (`VERSION_MISMATCH_RACE_CONDITION`) hatası alır. Çift satış veritabanı seviyesinde imkansızdır.
  - Kullanıcı kendi geçerli kilidini tekrar seçtiğinde kilit süresi otomatik olarak uzatılır (yenilenir).
- **Zaman Aşımı Koruması (Lock Timeout):**
  - Kilit süresi SQL tarafında doğrudan `now() + INTERVAL '10 minutes'` ile atanır. Sunucu ve veritabanı arasındaki saat dilimi farklarından etkilenmez.
  - Süresi dolan kilitler koltuk haritasında anında `AVAILABLE` olarak değerlendirilir.
- **Kötümser Kilitleme Desteği (Pessimistic Locking):**
  - Yüksek rekabetli veya anlık kritik transaction'lar için `SELECT ... FOR UPDATE` alternatifi sunulur (`lock_seat_pessimistic`).
- **Oturum Başına Kilit Sınırı:**
  - Tek bir kullanıcının veya botun tüm uçak koltuklarını bloke etmesini önlemek amacıyla oturum başına azami kilit sınırı (`max_seats_per_session=9`) uygulanır.
- **Güvenli Fiyat ve Atomik Satın Alma:**
  - `confirm_seat_booking` fonksiyonu dışarıdan fiyat parametresi kabul etmez; fiyatı transaction içinde doğrudan `flights.base_price * flight_seats.price_multiplier` formülüyle hesaplar.
  - Bilet kaydında PNR çakışması (UniqueViolation) olursa transaction iptal edilmez; `SAVEPOINT` mekanizmasıyla yeni bir PNR üretilerek otomatik olarak yeniden denenir (`max_retries`).
- **Uçuş Geçerlilik Kontrolü:**
  - İptal edilmiş (`CANCELLED`) veya kalkış zamanı geçmiş (`departure_time <= now()`) uçuşlarda koltuk kilitleme ve bilet satışı engellenir.
- **Arka Plan Kilit Temizleyici (Background Cleaner):**
  - Süresi dolan kilitlerin veritabanında birikmemesi için periyodik temizleme iş parçacığı (`BackgroundLockCleaner`) sunulur.

---

## 📂 Klasör Mimarisi

```text
concurrency/
├── __init__.py           # Paket dışa aktarımları
├── config.py             # Veritabanı (.env destekli) ve kilit yapılandırması
├── db.py                 # Thread-safe bağlantı havuzu (ThreadedConnectionPool)
├── models.py             # Pydantic veri modelleri (SeatInfo, LockResult, BookingResult)
├── lock_manager.py       # Optimistic & Pessimistic kilitleme mantığı ve temizleyici
├── simulator.py          # Yarış koşulu (race condition) simülatörü ve stres testi
├── cli.py                # Komut satırı yönetim aracı (--lock, --release, --simulate vb.)
├── requirements.txt      # Bağımlılıklar (psycopg2-binary, pydantic, python-dotenv)
├── README.md             # Dokümantasyon
└── tests/
    └── test_concurrency.py # 10 adet birim ve çoklu iş parçacığı entegrasyon testi
```

---

## 🚀 Kurulum ve Yapılandırma

Gerekli Python paketlerini yüklemek için:

```bash
pip install -r requirements.txt
```

Ortam değişkenleri kök dizindeki `.env` dosyasından veya ortamdan okunur (`python-dotenv`):
- `DB_HOST`: `localhost`
- `DB_PORT`: `5432`
- `DB_NAME`: `flight_booking`
- `DB_USER`: `postgres`
- `DB_PASSWORD`: Veritabanı şifreniz
- `DB_MIN_CONN`: `5` (Bağlantı havuzu minimum bağlantı)
- `DB_MAX_CONN`: `20` (Maksimum bağlantı)
- `MAX_SEATS_PER_SESSION`: `9` (Oturum başına azami kilit sınırı)

---

## 💻 Backend İçin Entegrasyon Kılavuzu

Backend ekibi koltuk kilitleme ve kontrol işlemlerini doğrudan `concurrency` modülü üzerinden kullanabilir:

### 1. Koltuk Haritasını Listeleme

```python
from concurrency import SeatLockManager

lock_mgr = SeatLockManager()
seats = lock_mgr.get_flight_seats(flight_id=1)

for seat in seats:
    print(f"Koltuk: {seat.seat_number}, Durum: {seat.effective_status.value}, Sürüm: {seat.version}")
```

### 2. Koltuk Kilitleme (Optimistic Lock)

```python
result = lock_mgr.lock_seat_optimistic(
    seat_id=14,
    session_id="user_session_abc123",
    expected_version=1,
    lock_minutes=10
)

if result.success:
    print(f"Koltuk tutuldu! Kilit bitiş zamanı: {result.locked_until}")
else:
    print(f"Koltuk tutulamadı: {result.message} (Neden: {result.conflict_reason})")
```

### 3. Kullanıcı Vazgeçtiğinde Kilidi Bırakma

```python
rel_result = lock_mgr.release_seat_lock(seat_id=14, session_id="user_session_abc123")
```

### 4. Bilet Satın Alma (Atomik Kesinleştirme)

```python
booking_res = lock_mgr.confirm_seat_booking(
    seat_id=14,
    session_id="user_session_abc123",
    user_id=1,
    passenger_first_name="Ahmet",
    passenger_last_name="Yılmaz",
    passenger_identity_number="12345678901",
    passenger_email="ahmet.yilmaz@example.com",
    passenger_phone="+905551112233"
)

if booking_res.success:
    print(f"Satış tamam! PNR: {booking_res.pnr_code}, Tutar: {booking_res.total_price} TL")
else:
    print(f"Satış başarısız: {booking_res.message} (Hata: {booking_res.error_code})")
```

### 5. Arka Planda Kilit Temizleyicisini Çalıştırma

Backend ayağa kalkarken süresi dolmuş kilitleri temizleyen arka plan işi başlatılabilir:

```python
from concurrency.lock_manager import BackgroundLockCleaner, SeatLockManager

lock_mgr = SeatLockManager()
cleaner = BackgroundLockCleaner(lock_mgr, interval_seconds=60)
cleaner.start()  # Arka planda daemon thread olarak çalışır

# Uygulama kapanırken:
# cleaner.stop()
```

---

## 🛠️ Komut Satırı (CLI) Kullanımı

```bash
# Veritabanı bağlantı durumunu denetle
python -m concurrency.cli --status

# Koltuk haritasını listele
python -m concurrency.cli --list-seats --flight 1

# Koltuk kilitle
python -m concurrency.cli --lock --seat 2 --session test_user

# Kilidi serbest bırak
python -m concurrency.cli --release --seat 2 --session test_user

# 10 kullanıcının aynı koltuğu kapmaya çalıştığı yarış simülasyonunu çalıştır
python -m concurrency.cli --simulate --seat 2 --users 10

# 50 kullanıcının 10 farklı uçuşun koltuklarına aynı anda istek attığı çoklu uçuş simülasyonu
python -m concurrency.cli --multi-flight --flights 10 --users 50

# Süresi dolmuş kilitleri temizle
python -m concurrency.cli --cleanup
```

---

## 🧪 Testlerin Çalıştırılması

Testler canlı `flight_booking` veritabanına dokunmaz; `backend/tests` ile aynı şekilde geçici `flight_booking_test` veritabanı kurup (`SET seed.days = '10'`) iş bitince siler.

```bash
python -m unittest discover -s concurrency/tests -v
```

---

## 📊 Yük Testi Sonuçları ve Bağlantı Havuzu Önerisi

PostgreSQL 17 (`max_connections = 100`) ve varsayılan havuz ayarlarıyla (`DB_MIN_CONN=5`, `DB_MAX_CONN=20`) yapılan ölçümler:

### 1. Önce / Sonra Karşılaştırması (20 Eşzamanlı İstek)

| Senaryo | Başarılı Kilit | Engellenen / Çakışan | Hata | Sonuç |
| :--- | :---: | :---: | :---: | :--- |
| Kilitsiz (kontrolsüz `SELECT` + `UPDATE`) | **20 / 20** | 0 | 0 | ❌ Yarış koşulu (çift rezervasyon) |
| Optimistic Locking (`version` sayacı) | **1 / 20** | 19 | 0 | ✅ Tutarlı |
| Pessimistic Locking (`SELECT ... FOR UPDATE`) | **1 / 20** | 19 | 0 | ✅ Tutarlı |

### 2. CLI Simülasyonu: Tek Koltukta 50 ve 100 Eşzamanlı Kullanıcı (`--seat 2`, `DB_MAX_CONN=20`)

`threading.Barrier` ile tüm iş parçacıkları aynı milisaniyede tetiklendiğinde, `ThreadedConnectionPool` bekleme/kuyruk yapmadığı için 20 bağlantıyı aşan istekler doğrudan `PoolError` (`connection pool exhausted`) alır:

| Kullanıcı | Mod | Başarılı Kilit | Çakışma Tespiti | Havuz Hatası (`PoolError`) | Süre (ms) |
| :---: | :--- | :---: | :---: | :---: | :---: |
| 50 | Optimistic | **1** | 19 | 30 | 973.95 |
| 50 | Pessimistic | **1** | 19 | 30 | 1028.87 |
| 100 | Optimistic | **1** | 19 | 80 | 938.60 |
| 100 | Pessimistic | **1** | 19 | 80 | 1345.34 |

> Hiçbir senaryoda koltuk başına **1'den fazla** başarılı kilit verilmemiştir.

### 3. Çoklu Uçuş Yük Testi (`--multi-flight --flights 10 --users 50`)

10 farklı uçuşun koltuklarına aynı anda 50 istek gönderildiğinde havuz sınırının etkisi daha net görülür:

| `DB_MAX_CONN` | Mod | Başarılı (Hedef: 10) | Çakışma | Havuz Hatası (`PoolError`) | Süre (ms) |
| :---: | :--- | :---: | :---: | :---: | :---: |
| 20 | Optimistic | **10** (her uçuşta 1) | 10 | 30 | 836.45 |
| 20 | Pessimistic | **10** (her uçuşta 1) | 10 | 30 | 1000.03 |
| 60 | Optimistic | **10** (her uçuşta 1) | 40 | **0** | 2438.64 |

### 4. HTTP API Yük Testi (`POST /api/seats/2/lock`, `uvicorn`, `DB_MAX_CONN=20`)

Backend API katmanında `PoolError` yakalanarak istemciye kontrollü biçimde `503 SERVER_BUSY` döndürülür (`backend/errors.py`):

| Kullanıcı | Mod | `200 OK` | `409 LOCKED_BY_ANOTHER_USER` | `503 SERVER_BUSY` | Süre (ms) |
| :---: | :--- | :---: | :---: | :---: | :---: |
| 50 | Optimistic | **1** | 34 | 15 | 1073.99 |
| 50 | Pessimistic | **1** | 49 | 0 | 629.19 |
| 100 | Optimistic | **1** | 99 | 0 | 1253.78 |
| 100 | Pessimistic | **1** | 99 | 0 | 1018.03 |

*(Not: FastAPI/Uvicorn senkron uç noktaları varsayılan 40 iş parçacıklı `anyio` havuzunda çalıştırdığı ve sorgular milisaniyeler içinde bağlantıyı iade ettiği için HTTP katmanında `503 SERVER_BUSY` yalnızca aynı anda >20 aktif DB bağlantısı çakıştığında gözlenir; bu dalgada 50 kullanıcılı Optimistic testte 15 adet `503` gözlenmiştir.)*

### 5. Bağlantı Havuzu Boyutu Önerisi

- **Mevcut varsayılan (`DB_MAX_CONN=20`)**: Yerel geliştirme ve normal trafik için uygundur; ani 50+ eşzamanlı istek patlamalarında `PoolError` / `503 SERVER_BUSY` üreterek veritabanını aşırı yükten korur.
- **Önerilen uygulama ayarı (`DB_MAX_CONN=40–50`)**: PostgreSQL 17'nin varsayılan `max_connections=100` sınırı altında güvenli bir pay bırakır (pgAdmin, arka plan temizleyici ve diğer bağlantılar için ~50 bağlantı boşta kalır) ve 40–50 kişilik ani yüklerde sıfır `PoolError` sağlar.
- **100+ eşzamanlı kullanıcı hedefi**: Tek başına `DB_MAX_CONN` değerini 100'ün üzerine çıkarmak PostgreSQL `max_connections` sınırına çarpar. Bunun yerine havuz önüne **PgBouncer** (transaction pooling) konumlandırılması ve `get_connection` içinde kısa beklemeli yeniden deneme / kuyruklama uygulanması önerilir.
