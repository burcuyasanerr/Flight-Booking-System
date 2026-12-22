# Backend (FastAPI)

React arayüzü ile PostgreSQL arasındaki REST API. Koltuk kilitleme için
[`concurrency`](../concurrency), PNR ve PDF bilet için [`ticket_pdf`](../ticket_pdf)
modüllerini doğrudan kullanır; ayrı bir bağlantı havuzu açmaz.

```text
React (Vite, :5173)  ──HTTP/JSON──▶  FastAPI (:5000/api)  ──psycopg2──▶  PostgreSQL
                                        │
                                        ├── concurrency  (koltuk kilitleme)
                                        └── ticket_pdf   (PNR + PDF bilet)
```

## Kurulum

Komutların hepsi **proje kök klasöründe** çalıştırılır (Git Bash):

```bash
python -m venv .venv
source .venv/Scripts/activate
pip install -r backend/requirements.txt
cp .env.example .env
```

> CMD kullanıyorsan: `source .venv/Scripts/activate` yerine `.venv\Scripts\activate`, `cp` yerine `copy` yaz.
> Sanal ortamı (`activate`) her yeni terminalde tekrar açman gerekir.

`.env` içindeki `DB_PASSWORD` değerini kendi PostgreSQL şifrenle, `JWT_SECRET`
değerini de rastgele bir anahtarla değiştir (`.env.example`'da nasıl üretileceği yazıyor).
`JWT_SECRET` boş bırakılırsa geliştirme anahtarı kullanılır ve sunucu açılırken uyarı verir.
Veritabanının kurulu olması gerekir (ana README → *Veritabanını kur*).

> Daha önce kurduysan `pip install -r backend/requirements.txt` komutunu tekrar çalıştır
> (giriş sistemi için `bcrypt` ve `PyJWT` eklendi).

## Çalıştırma

```bash
python -m backend
```

- API: http://localhost:5000/api
- Otomatik dokümantasyon (Swagger): http://localhost:5000/docs
- Sağlık kontrolü: http://localhost:5000/api/health → `{"status": "ok", "database": true}`

## Uç noktalar

🔒 = giriş gerekir: `Authorization: Bearer <access_token>` başlığı gönderilir.
Swagger'da (`/docs`) önce `/api/auth/login` çalıştır, sağ üstteki **Authorize**
düğmesine `access_token` değerini yapıştır.

| Metot | Adres | Açıklama |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Sunucu ve veritabanı bağlantısı |
| `POST` | `/api/auth/register` | Kayıt ol. Gövde: `first_name, last_name, email, password, phone?`. Cevapta token da döner (doğrudan giriş yapılmış olur). |
| `POST` | `/api/auth/login` | Giriş yap. Gövde: `{"email": "...", "password": "..."}` → `{access_token, token_type, expires_in, user}` |
| `GET` | `/api/auth/me` 🔒 | Giriş yapan kullanıcının bilgileri |
| `GET` | `/api/airports` | Havalimanları ve koordinatları |
| `GET` | `/api/flights?from=IST&to=ESB&date=YYYY-MM-DD` | Uçuş arama (parametreler isteğe bağlı). Kalkış/varış için havalimanı kodu (`from`, `to`) **ya da** şehir (`from_city=İstanbul` → IST + SAW, `to_city=Muğla` → DLM + BJV) verilir; ikisi birlikte verilirse `422 CONFLICTING_FILTERS`. Kalkışı geçmiş uçuşlar listelenmez. İptal edilen uçuşlar `status: "CANCELLED"` ile gelir; arayüz bunları "İptal" rozetiyle gösterir ve koltuk seçtirmez. Her uçuşta `airline_name`, `duration_minutes`, `checked_baggage_kg`, `cabin_baggage_kg` da vardır. |
| `GET` | `/api/flights/daily-prices?from=IST&to=ESB&start=YYYY-MM-DD&days=7` | Tarih şeridi: `start` gününden itibaren her gün için `min_price` ve `flight_count` (o gün satın alınabilir uçuş yoksa `null` / `0`; kalkışı geçmiş, iptal edilmiş ve koltukları dolmuş uçuşlar sayılmaz). Kalkış ve varış zorunlu (`422 ROUTE_REQUIRED`), `days` 1–31, `start` verilmezse bugün. Şehirle de çalışır. |
| `GET` | `/api/routes` | Harita için her kalkış-varış çifti bir kez: koordinatlar, `flight_count`, `min_price` (yalnızca satın alınabilir uçuşlar sayılır). Haritayı `/api/flights` yerine bununla çizin. |
| `GET` | `/api/flights/{id}` | Tek uçuş |
| `GET` | `/api/flights/{id}/seats?session_id=...` | Koltuk haritası. Token veya `session_id` gönderilirse kendi tuttuğun koltuklarda `locked_by_me: true` ve `locked_until` döner |
| `POST` | `/api/seats/{id}/lock` | Koltuğu 10 dk tut. Gövde: `{"session_id": "...", "expected_version": 3}` (giriş yapıldıysa `session_id` gerekmez) |
| `DELETE` | `/api/seats/{id}/lock?session_id=...` | Koltuğu bırak (giriş yapıldıysa `session_id` gerekmez) |
| `POST` | `/api/bookings` 🔒 | Kilitli koltuğu satın al, PNR üret |
| `GET` | `/api/bookings/my` 🔒 | Biletlerim (iptal edilenler dahil, en yenisi önce) |
| `GET` | `/api/bookings/pnr/{pnr}?last_name=...` | PNR + soyad ile bilet sorgula (soyad zorunlu, hatalı deneme sınırlı) |
| `GET` | `/api/bookings/pnr/{pnr}/pdf?last_name=...` | Bilet PDF'ini indir (soyad zorunlu) |
| `PATCH` | `/api/bookings/pnr/{pnr}/cancel` 🔒 | Bileti iptal et, koltuğu tekrar satışa aç |

**Giriş:** Şifreler bcrypt ile saklanır, girişte 120 dakika (`JWT_EXPIRE_MINUTES`)
geçerli bir JWT verilir. Yanlış e-posta ile yanlış şifre aynı cevabı (`INVALID_CREDENTIALS`)
döner; böylece hangi e-postanın kayıtlı olduğu anlaşılmaz.

**Koltuk kilitleme:** `expected_version` gönderilirse *optimistic locking*
(koltuğun `version` değeri değiştiyse istek reddedilir), gönderilmezse
*pessimistic locking* (`SELECT ... FOR UPDATE`) kullanılır. Kilidin sahibi:

- Token gönderildiyse **giriş yapan kullanıcı** (cevaptaki `session_id` = `user:<id>`).
- Token yoksa istemcinin ürettiği `session_id` (örn. `crypto.randomUUID()`).
  `user:` ile başlayan değerler kabul edilmez; başkasının kilidi taklit edilemesin diye.
  Boş veya yalnızca boşluktan oluşan `session_id` gönderilmemiş sayılır (`SESSION_REQUIRED`).

**Giriş öncesi seçilen koltuk:** Kullanıcı koltuğu giriş yapmadan (`session_id` ile) tutup
sonra giriş yaparsa, istekte token ile birlikte eski `session_id` de gönderilir:

- `POST /api/seats/{id}/lock`: o oturumun kilidi kullanıcıya devredilir (`user:<id>` olur).
- `DELETE /api/seats/{id}/lock?session_id=...`: kullanıcı eski oturumla tuttuğu koltuğu bırakabilir.
- `GET /api/flights/{id}/seats?session_id=...`: hem kullanıcının hem o oturumun kilitleri `locked_by_me` olarak işaretlenir.

Başka birinin oturumuyla tutulan koltuk devralınamaz.

**Bilet satın alma akışı:**

1. `POST /api/seats/{id}/lock`: koltuğu tut (tercihen giriş yaptıktan sonra).
2. `POST /api/bookings` 🔒 ile satın al:

   ```json
   {
     "seat_id": 15,
     "passenger_first_name": "Ayşe",
     "passenger_last_name": "Işık",
     "passenger_identity_number": "12345678901",
     "passenger_email": "ayse@example.com",
     "passenger_phone": "+905551234567"
   }
   ```

   Koltuk giriş yapmadan önce (anonim `session_id` ile) tutulduysa gövdeye o
   `session_id` de eklenir. Fiyat (`base_price × price_multiplier`) ve PNR sunucuda
   tek bir transaction içinde hesaplanır; cevap PNR sorgusuyla aynı biçimdedir (201).
3. Cevaptaki `pdf_url` (örn. `/api/bookings/pnr/K7M2QX/pdf?last_name=I%C5%9F%C4%B1k`) ile bilet
   hemen indirilir. Bu alan PNR sorgusu ve biletlerim cevaplarında da vardır.
4. `.env`'de `SMTP_ENABLED=true` ve SMTP ayarları doluysa bilet PDF'i, cevap döndükten sonra
   arka planda yolcunun e-posta adresine (`passenger_email`) gönderilir (`ticket_pdf/email_sender.py`).
   Varsayılan olarak kapalıdır. E-posta gönderilemese de satın alma başarılı sayılır ve bilet geçerli kalır.

**PNR sorgusunda hatalı deneme sınırı:** Aynı istemci (IP adresi) 15 dakika içinde 5 kez
yanlış PNR/soyad denerse (`404`), sorgu ve PDF indirme geçici olarak `429 TOO_MANY_ATTEMPTS`
döner; `Retry-After` başlığı (frontend'den JS ile okunabilir) kaç saniye beklenmesi gerektiğini söyler. Doğru sorgular ve
biçimi hatalı istekler (`422`) sayılmaz. Sınırlar `.env`'deki `PNR_MAX_FAILED_ATTEMPTS` ve
`PNR_ATTEMPT_WINDOW_MINUTES` ile değiştirilebilir (`PNR_MAX_FAILED_ATTEMPTS=0` sınırı kapatır). Sayaçlar sunucunun belleğinde tutulur,
sunucu yeniden başlatılınca sıfırlanır.

**Bilet iptali:** Yalnızca bileti alan kullanıcı ya da `ADMIN` iptal edebilir; başkasının
bileti `404` döner. Kalkışı geçmiş uçuşlar iptal edilemez (`FLIGHT_DEPARTED`), havayolunun
iptal ettiği uçuşların biletleri her zaman iptal edilebilir. İptal edilen koltuk tekrar
`AVAILABLE` olur; biletin PDF'i "iptal" ibaresiyle indirilmeye devam eder.

**Hatalar** her zaman aynı biçimde döner:

```json
{ "detail": { "code": "LOCKED_BY_ANOTHER_USER", "message": "Bu koltuk şu anda başka bir kullanıcı tarafından seçilmiş durumda." } }
```

| HTTP | Ne zaman |
| :-: | :--- |
| 401 | Giriş gerekli (`NOT_AUTHENTICATED`), token geçersiz (`INVALID_TOKEN`) / süresi dolmuş (`TOKEN_EXPIRED`), e-posta veya şifre hatalı (`INVALID_CREDENTIALS`) |
| 404 | Uçuş, koltuk veya bilet bulunamadı |
| 409 | Koltuk dolu / başkası tutuyor / sürüm değişmiş / uçuş iptal veya geçmiş / kilit sınırı / koltuk kilitli değil (`SEAT_NOT_LOCKED`) / e-posta kayıtlı (`EMAIL_ALREADY_EXISTS`) / bilet zaten iptal (`ALREADY_CANCELLED`) / uçuş kalktı (`FLIGHT_DEPARTED`) |
| 422 | Geçersiz parametre (örn. `from=ISTX`, aynı kalkış-varış, hatalı tarih, eksik `last_name`, `session_id` yok) |
| 429 | PNR sorgusunda çok fazla hatalı deneme (`TOO_MANY_ATTEMPTS`) |
| 500 | Beklenmeyen hata (`INTERNAL_ERROR`, `DATABASE_ERROR`); ayrıntı yalnızca sunucu loguna yazılır |
| 503 | Veritabanına bağlanılamıyor veya sunucu yoğun |

422 cevaplarında `message` kullanıcıya doğrudan gösterilebilecek Türkçe bir metindir
(örn. `"Şifre en az bir harf ve bir rakam içermeli"` veya `"Geçersiz veya eksik alan: Yolcu e-postası"`).
Hangi alanların hatalı olduğu `errors` listesinde API'deki adlarıyla verilir:

```json
{ "detail": { "code": "VALIDATION_ERROR", "message": "Geçersiz veya eksik alan: Kalkış havalimanı",
              "errors": [{ "field": "from", "message": "String should match pattern '^[A-Za-z]{3}$'" }] } }
```

## Testler

Testler `flight_booking_test` adında geçici bir veritabanı kurup siler;
asıl veritabanına dokunmaz. PostgreSQL çalışmıyorsa testler atlanır.

```bash
python -m pytest backend/tests -v
```

## Saat dilimi

Uçuş saatleri (`departure_time`) saat dilimsiz ve Türkiye saatiyle tutulur. `schema.sql`
veritabanının saat dilimini `Europe/Istanbul` yapar; böylece sunucu UTC'de (örn. Docker)
çalışsa bile "uçuş geçti mi?" kontrolleri doğru çalışır.

## Örnek veriler

`seed.sql` 20 havalimanı, 3 havayolu ve haftalık bir tarife ekler. Tarife sabit bir tarihe
değil, **script'in çalıştırıldığı günden itibaren 30 gün** boyunca her güne uygulanır (günde
54–74 uçuş). Fiyatlar güne (Cuma/Pazar pahalı), saate (sabah/akşam pahalı) ve kalkışa kalan
süreye göre değişir. 30 gün dolduysa ya da koltuk kilitlerken `FLIGHT_CANCELLED_OR_PAST`
alıyorsan `schema.sql` ve `seed.sql`'i tekrar çalıştırman yeterli.

Testler ve eşzamanlılık simülasyonu için id'si 1–10 olan sabit örnek uçuşlar (TK-2101 vb.)
her zaman 7, 8 ve 9 gün sonrasındadır; `TK19AB` bileti 1 numaralı uçuştadır. Testler hız için
tarifeyi 10 güne kurar (`SET seed.days = '10'`).

---

## 🌐 Canlıya Çıkarma (Render)

Site ve API tek serviste, tek adresten yayınlanır. Gerekli dosyalar: `render.yaml`, `Dockerfile`, `backend/serve.py`.

1. [render.com](https://render.com) → GitHub ile giriş.
2. **New → Blueprint** → bu repo → `main` dalı → **Apply**.
3. Derleme bitince site `https://<servis-adı>.onrender.com`, API dokümanı aynı adreste `/docs`.

- **Veritabanı** ilk açılışta `schema.sql` + `seed.sql` ile kurulur. Tablolar varsa dokunulmaz, satılan biletler korunur.
- **Admin şifresi** canlıda `seed.sql`'deki değildir; Render'daki `ADMIN_PASSWORD` değişkenindedir.
- **Ücretsiz plan sınırları:** 15 dakika kullanılmayan site uyur ve ilk açılış yaklaşık 1 dakika sürer. Veritabanı 30 gün sonra kapanır. SMTP portları kapalı olduğu için e-posta gönderimi çalışmaz.
