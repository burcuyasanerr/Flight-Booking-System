<div align="center">

# ✈️ Flight Ticket Purchasing System

**CEN317 Engineering Design · Team 19**

Kalkış-varış noktaları ve tarihlere göre uçuş aranan, koltuk seçimi yapılarak bilet satın alınan seyahat platformu.

![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-336791?logo=postgresql&logoColor=white)
![Durum](https://img.shields.io/badge/durum-tamamlandı-brightgreen)

</div>

---

## 📑 İçindekiler

- [Proje Hakkında](#-proje-hakkında)
- [Proje Durumu](#-proje-durumu)
- [Klasör Yapısı](#-klasör-yapısı)
- [Ekip ve Görev Dağılımı](#-ekip-ve-görev-dağılımı)
- [Kurulum](#-kurulum)
- [Test Hesapları ve Örnek Veriler](#-test-hesapları-ve-örnek-veriler)
- [Veritabanı Özeti](#-veritabanı-özeti)
- [API Uç Noktaları](#-api-uç-noktaları)
- [Git Çalışma Kuralları](#-git-çalışma-kuralları)

---

## 🎯 Proje Hakkında

Kullanıcı kayıt olup giriş yapar, kalkış-varış havalimanı ve tarih seçerek uçuş arar, uçağın koltuk haritasından koltuğunu seçer ve bileti satın alır. Satın alma sonunda bir **PNR kodu** üretilir ve bilet **PDF** olarak indirilebilir.

**Projede istenen özel gereksinimler:**

| # | Gereksinim | Sorumlu |
| :-: | :--- | :--- |
| 1 | Uçuş güzergâhlarının **harita üzerinde** görselleştirilmesi | 2. Üye |
| 2 | Aktif koltuk seçiminde **eşzamanlılık (concurrency)** çakışma yönetimi | 3. Üye |
| 3 | Bilet alındığında **PNR koduna ait biletin PDF** çıktısının üretilmesi | 3. Üye |

---

## 📊 Proje Durumu

> Bir iş bittiğinde bu tabloyu güncelleyin: ⏳ Bekliyor · 🚧 Yapılıyor · ✅ Tamamlandı

| Modül | Durum | Not |
| :--- | :-: | :--- |
| Veritabanı şeması ve örnek veriler | ✅ | `database/` |
| Kullanıcı kayıt / giriş (backend) | ✅ | `backend/` (bcrypt + JWT) |
| Uçuş arama API | ✅ | `backend/` |
| Koltuk haritası ve kilitleme API | ✅ | `backend/` |
| PNR sorgulama ve PDF indirme API | ✅ | `backend/` |
| Bilet satın alma, biletlerim, iptal API | ✅ | `backend/` |
| Arayüz (giriş/kayıt, arama, koltuk seçimi, satın alma, PNR sorgusu) | ✅ | `frontend/` (tamamı API'ye bağlı, bilet PDF'i indirilebiliyor) |
| Biletlerim ve bilet iptali ekranı | ✅ | `frontend/` (API'ye bağlı, PDF indirme ve iptal) |
| Harita görselleştirme | ✅ | `frontend/` (havalimanları ve rotalar API'den) |
| Koltuk kilitleme (concurrency) | ✅ | `concurrency/` |
| PNR üretimi ve PDF bilet | ✅ | `ticket_pdf/` |
| Biletin e-postayla gönderilmesi | ✅ | İsteğe bağlı; `.env` içinde `SMTP_ENABLED=true` ile açılır |
| Otomatik testler ve CI | ✅ | 110 test, GitHub Actions |

---

## 📁 Klasör Yapısı

```text
Flight-Booking-System/
├── database/       # Veritabanı şeması (schema.sql), örnek veriler (seed.sql) ve dokümanı
├── backend/        # Sunucu tarafı ve API servisleri
├── frontend/       # Kullanıcı arayüzü ve harita üzerinde uçuş güzergâhı görselleştirme
├── concurrency/    # Aktif koltuk seçiminde eşzamanlılık (concurrency) çakışma yönetimi
├── ticket_pdf/     # PNR kodu üretimi ve bilet PDF çıktısı oluşturma
└── docs/rapor/     # Proje raporu ve test dokümantasyonu
```

---

## 👥 Ekip ve Görev Dağılımı

| Ekip Üyesi | Sorumluluk Alanı | Çalışacağı Klasörler |
| :--- | :--- | :--- |
| **1. Üye** | Backend & Veritabanı | `database/`, `backend/` |
| **2. Üye** | Frontend & Harita Görselleştirme | `frontend/` |
| **3. Üye** | Eşzamanlılık (Concurrency) & PNR PDF Çıktısı | `concurrency/`, `ticket_pdf/` |

---

## 🚀 Kurulum

### Gereksinimler

- [Git](https://git-scm.com/)
- [PostgreSQL 17](https://www.postgresql.org/download/windows/) (pgAdmin 4 ile birlikte)
- [Python 3.11+](https://www.python.org/downloads/) (backend için)

### 1. Projeyi indir

```bash
git clone https://github.com/burcuyasanerr/Flight-Booking-System.git
cd Flight-Booking-System
```

### 2. Veritabanını kur

1. **pgAdmin 4**'ü aç → **Servers** altındaki sunucuna bağlan.
2. **Databases** → sağ tık → **Create → Database** → adı: `flight_booking`
3. `flight_booking` → **Tools → Query Tool**
4. Klasör ikonu ile `database/schema.sql` aç → **F5**
5. Klasör ikonu ile `database/seed.sql` aç → **F5**

Kontrol için yeni bir Query Tool'da çalıştır, **3 satır** gelmeli (TK-2101, TK-2103, TK-2105):

```sql
SELECT flight_number, airline_name, departure_time, base_price
FROM v_flight_search
WHERE departure_code = 'IST' AND arrival_code = 'ESB'
  AND departure_time::date = CURRENT_DATE + 7;
```

> 💡 Veritabanı bozulursa ya da `database/` klasörü güncellenirse 4. ve 5. adımı tekrar çalıştırman yeterli. `schema.sql` her şeyi silip baştan kurar.

<details>
<summary>⚠️ pgAdmin sunucuya bağlanamıyor ("connection timeout expired")</summary>

PostgreSQL servisi çalışmıyordur.

1. **Win + R** → `services.msc` → **postgresql-x64-17** → sağ tık → **Başlat**
2. Listede servis yoksa kurulum yarım kalmıştır. **Yönetici olarak** açılmış CMD'de (satır başı `C:\Windows\System32>` olmalı):

```bat
cd "C:\Program Files\PostgreSQL\17\bin"
initdb -D "C:\Program Files\PostgreSQL\17\data" -U postgres -W -E UTF8 --locale=C
pg_ctl register -N postgresql-x64-17 -D "C:\Program Files\PostgreSQL\17\data" -S auto
net start postgresql-x64-17
```

`initdb` sadece `data` klasörü boşsa gerekir.

</details>

### 3. Backend'i çalıştır

Proje kök klasöründe, **ilk seferde** (Git Bash):

```bash
python -m venv .venv
source .venv/Scripts/activate
pip install -r backend/requirements.txt
cp .env.example .env
```

`.env` içindeki `DB_PASSWORD` değerini kendi PostgreSQL şifrenle, `JWT_SECRET` değerini de rastgele bir anahtarla değiştir. Sonra sunucuyu başlat:

```bash
python -m backend
```

**Sonraki seferlerde** yalnızca `source .venv/Scripts/activate` ve `python -m backend` yeterli.

> CMD kullanıyorsan: `source .venv/Scripts/activate` yerine `.venv\Scripts\activate`, `cp` yerine `copy` yaz.

Sunucu açılınca:

- API: http://localhost:5000/api
- Swagger dokümantasyonu: http://localhost:5000/docs

Ayrıntılar ve testler: **[backend/README.md](backend/README.md)**

### 4. Frontend'i çalıştır

Backend çalışırken, yeni bir terminalde:

```bash
cd frontend
npm install
npm run dev
```

Tarayıcıda http://localhost:5173 adresini aç. Veriler backend'den (`http://localhost:5000/api`) gelir; backend kapalıysa sayfada "Sunucuya ulaşılamadı" uyarısı çıkar.

---

## 🔑 Test Hesapları ve Örnek Veriler

`seed.sql` çalıştırıldığında gelen hazır veriler:

| Tür | Bilgi |
| :--- | :--- |
| 👤 Kullanıcı | `ahmet.yilmaz@example.com` / `Test1234!` |
| 🛠️ Yönetici | `admin@team19.com` / `Admin1234!` |
| 🎫 Test bileti | PNR **`TK19AB`** · TK-2101 · İstanbul → Ankara · Koltuk 1A · 2175,00 TL |
| 🛫 Havalimanları | 20 adet: IST, SAW, ESB, ADB, AYT, TZX, DLM, GZT, COV, BJV, ASR, DIY, ERZ, VAN, SZF, KYA, MLX, HTY, NAV, EZS |
| 🏢 Havayolları | 3 adet: Türk Hava Yolları (TK), Pegasus (PC), AJet (VF) |
| 📅 Uçuşlar | Haftalık tarife (86 sefer, 76 rota), `seed.sql`'in çalıştırıldığı günden itibaren **30 gün** boyunca her güne uygulanır: günde 54–74, toplam ~1.860 uçuş |
| 💺 Koltuklar | Her uçuşta 36 (1–2. sıra Business ×1.5, 3–6. sıra Economy) |

> Önümüzdeki 30 günün her tarihinde uçuş bulunur. Büyük rotalar her gün, küçük rotalar haftanın belirli günlerinde uçar; fiyat güne ve saate göre değişir.
> 30 gün dolduysa `schema.sql` ve `seed.sql`'i tekrar çalıştırmanız yeterli; tarihler yeniden ileriye kurulur. **Sunumdan bir gün önce tekrar çalıştırın.**

---

## 💾 Veritabanı Özeti

```mermaid
erDiagram
    airlines ||--o{ flights : "uçurur"
    airports ||--o{ flights : "kalkış / varış"
    flights ||--o{ flight_seats : "koltukları"
    users ||--o{ bookings : "satın alır"
    flights ||--o{ bookings : "uçuşu"
    flight_seats ||--o{ bookings : "satılır"
```

| Tablo | Ne tutar | En çok kim kullanır |
| :--- | :--- | :--- |
| `airports` | Havalimanı kodu, şehir, **enlem/boylam** | Frontend (harita) |
| `airlines` | Havayolu kodu, adı, bagaj hakkı | Arama sonuçları |
| `flights` | Uçuş no, havayolu, kalkış/varış, saatler, fiyat | Herkes |
| `flight_seats` | Koltuklar, durum (`AVAILABLE` / `LOCKED` / `BOOKED`), kilit bilgisi, `version` | Concurrency |
| `users` | Kayıtlı kullanıcılar, bcrypt şifre hash'i, rol | Backend (giriş) |
| `bookings` | PNR, satın alan kullanıcı, yolcu bilgisi, koltuk, fiyat | PDF / PNR |
| `v_flight_search` | Uçuş + havayolu + şehirler + koordinatlar + süre + boş koltuk sayısı (view) | Arama, harita |

📘 Kolonlar, kurallar ve her ekip üyesi için hazır SQL sorguları: **[database/README.md](database/README.md)**

---

## 🔌 API Uç Noktaları

> ✅ çalışıyor · ⏳ henüz yapılmadı. Çalışan uç noktaları denemek için: http://localhost:5000/docs
> 🔒 = giriş yapmış olmak gerekir (`Authorization: Bearer <token>`). Koltuk kilitleme girişsiz de çalışır (`session_id` ile); giriş yapılmışsa kilit kullanıcıya bağlanır.

### Kimlik doğrulama

| Metot | Adres | Açıklama | Durum |
| :--- | :--- | :--- | :-: |
| `POST` | `/api/auth/register` | Kayıt ol | ✅ |
| `POST` | `/api/auth/login` | Giriş yap, token döner | ✅ |
| `GET` | `/api/auth/me` 🔒 | Giriş yapan kullanıcının bilgileri | ✅ |

### Uçuşlar ve koltuklar

| Metot | Adres | Açıklama | Durum |
| :--- | :--- | :--- | :-: |
| `GET` | `/api/airports` | Tüm havalimanları ve koordinatları | ✅ |
| `GET` | `/api/flights?from=IST&to=ESB&date=YYYY-MM-DD` | Uçuş arama (havalimanı kodu ya da `from_city`/`to_city` ile şehir) | ✅ |
| `GET` | `/api/flights/daily-prices?from=IST&to=ESB&start=YYYY-MM-DD&days=7` | Günlük en düşük fiyatlar (tarih şeridi) | ✅ |
| `GET` | `/api/routes` | Harita için rotalar ("… TL'den başlayan") | ✅ |
| `GET` | `/api/flights/:id` | Tek uçuş detayı | ✅ |
| `GET` | `/api/flights/:id/seats` | Koltuk haritası | ✅ |
| `POST` | `/api/seats/:id/lock` | Koltuğu geçici olarak tut | ✅ |
| `DELETE` | `/api/seats/:id/lock` | Koltuğu bırak | ✅ |

### Biletler

| Metot | Adres | Açıklama | Durum |
| :--- | :--- | :--- | :-: |
| `POST` | `/api/bookings` 🔒 | Bileti satın al, PNR üret | ✅ |
| `GET` | `/api/bookings/my` 🔒 | Biletlerim | ✅ |
| `GET` | `/api/bookings/pnr/:pnr?last_name=` | PNR + soyad ile bilet sorgula | ✅ |
| `GET` | `/api/bookings/pnr/:pnr/pdf?last_name=` | Bilet PDF'ini indir | ✅ |
| `PATCH` | `/api/bookings/pnr/:pnr/cancel` 🔒 | Bileti iptal et | ✅ |

---

## 🧪 Testler ve Proje Raporu

Tüm test paketleri geçici `flight_booking_test` veritabanı kurup siler; asıl `flight_booking` veritabanına dokunulmaz:

```bash
python -m unittest discover -s ticket_pdf/tests -v
python -m unittest discover -s concurrency/tests -v
python -m pytest backend/tests -v
```

- Yük testi ve eşzamanlılık metrikleri: **[concurrency/README.md](concurrency/README.md)**
- PNR & PDF dokümantasyonu: **[ticket_pdf/README.md](ticket_pdf/README.md)**
- Proje raporu: **[docs/rapor/proje-raporu.md](docs/rapor/proje-raporu.md)**

---

## 🌿 Git Çalışma Kuralları

1. Çalışmaya başlamadan önce **mutlaka** `git pull` yap.
2. Sadece kendi klasöründe çalış. Başkasının klasöründe değişiklik gerekiyorsa önce haber ver.
3. `.env` dosyalarını (şifreler) **asla** push'lama; `.gitignore` zaten engelliyor.
4. Commit mesajları şu formatta olsun:

| Ön ek | Ne zaman | Örnek |
| :--- | :--- | :--- |
| `feat:` | Yeni özellik | `feat(backend): uçuş arama endpoint'i eklendi` |
| `fix:` | Hata düzeltme | `fix(database): koltuk kilidi kontrolü düzeltildi` |
| `docs:` | Doküman | `docs: README kurulum adımları güncellendi` |
| `chore:` | Ayar / düzen | `chore: .gitignore güncellendi` |

```bash
git pull
git add <klasörün>/
git commit -m "feat(...): ..."
git push
```
