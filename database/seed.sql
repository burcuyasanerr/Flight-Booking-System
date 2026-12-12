-- Test verileri (schema.sql'den sonra çalıştırılır)

SET client_encoding = 'UTF8';

-- Havalimanları
INSERT INTO airports (iata_code, name, city, country, latitude, longitude) VALUES
('IST', 'İstanbul Havalimanı',          'İstanbul',  'Türkiye', 41.275278, 28.751944),
('SAW', 'İstanbul Sabiha Gökçen Havalimanı', 'İstanbul',  'Türkiye', 40.898611, 29.309167),
('ESB', 'Ankara Esenboğa Havalimanı', 'Ankara',    'Türkiye', 40.128056, 32.995000),
('ADB', 'İzmir Adnan Menderes Havalimanı', 'İzmir',     'Türkiye', 38.292500, 27.156944),
('AYT', 'Antalya Havalimanı',           'Antalya',   'Türkiye', 36.898611, 30.800556),
('TZX', 'Trabzon Havalimanı',           'Trabzon',   'Türkiye', 40.995278, 39.789722),
('DLM', 'Dalaman Havalimanı',           'Muğla',     'Türkiye', 36.713056, 28.792500),
('GZT', 'Gaziantep Havalimanı',         'Gaziantep', 'Türkiye', 36.947222, 37.478889),
('COV', 'Çukurova Uluslararası Havalimanı', 'Adana',     'Türkiye', 36.896944, 35.067500),
('BJV', 'Milas-Bodrum Havalimanı',      'Muğla',     'Türkiye', 37.250556, 27.664167),
('ASR', 'Kayseri Erkilet Havalimanı',   'Kayseri',   'Türkiye', 38.770389, 35.495428),
('DIY', 'Diyarbakır Havalimanı',        'Diyarbakır','Türkiye', 37.893897, 40.201019),
('ERZ', 'Erzurum Havalimanı',           'Erzurum',   'Türkiye', 39.956501, 41.170166),
('VAN', 'Van Ferit Melen Havalimanı',   'Van',       'Türkiye', 38.468219, 43.332300),
('SZF', 'Samsun Çarşamba Havalimanı',   'Samsun',    'Türkiye', 41.254501, 36.567101),
('KYA', 'Konya Havalimanı',             'Konya',     'Türkiye', 37.979000, 32.561901),
('MLX', 'Malatya Erhaç Havalimanı', 'Malatya',   'Türkiye', 38.435347, 38.091006),
('HTY', 'Hatay Havalimanı',             'Hatay',     'Türkiye', 36.362778, 36.282222),
('NAV', 'Nevşehir Kapadokya Havalimanı', 'Nevşehir',  'Türkiye', 38.771900, 34.534500),
('EZS', 'Elazığ Havalimanı',            'Elazığ',    'Türkiye', 38.606899, 39.291401);

-- Havayolları
INSERT INTO airlines (iata_code, name, checked_baggage_kg, cabin_baggage_kg) VALUES
('TK', 'Türk Hava Yolları', 20, 8),
('PC', 'Pegasus',           15, 8),
('VF', 'AJet',              15, 8);

-- Uçuşlar
-- Tarihler sabit değil: script hangi gün çalıştırılırsa uçuşlar o güne göre kurulur.
-- Böylece örnek uçuşlar geçmişte kalmaz. Veritabanını yenilemek için schema.sql +
-- seed.sql tekrar çalıştırılır.

-- 1) Sabit örnek uçuşlar (id 1-10): testler, eşzamanlılık simülasyonu ve TK19AB bileti
--    bu uçuşları kullandığı için bilerek ilk sıraya ve 7, 8, 9 gün sonrasına konur.
--    Aynı uçuş numaraları aşağıdaki tarifede de vardır; o günlerde tarifedeki kopya atlanır.
INSERT INTO flights (flight_number, airline_id, departure_airport_id, arrival_airport_id,
                     departure_time, arrival_time, base_price, total_seats)
SELECT v.flight_number, al.id, da.id, aa.id,
       CURRENT_DATE + v.day_offset + v.dep::TIME,
       CURRENT_DATE + v.day_offset + v.arr::TIME,
       v.price, 36
FROM (VALUES
    ('TK-2101', 'IST', 'ESB', 7, '08:30', '09:45', 1450.00),
    ('TK-2105', 'IST', 'ESB', 7, '18:00', '19:15', 1650.00),
    ('TK-2102', 'ESB', 'IST', 9, '10:00', '11:15', 1500.00),
    ('PC-1820', 'SAW', 'ADB', 7, '10:00', '11:10', 1200.00),
    ('TK-2410', 'IST', 'AYT', 7, '12:15', '13:40', 1800.00),
    ('TK-2830', 'ESB', 'TZX', 8, '09:00', '10:25', 1550.00),
    ('PC-2012', 'ADB', 'AYT', 8, '14:30', '15:35', 1350.00),
    ('TK-2470', 'IST', 'COV', 8, '07:45', '09:25', 1700.00),
    ('PC-2471', 'SAW', 'GZT', 8, '16:20', '18:05', 1600.00),
    ('TK-2560', 'IST', 'DLM', 9, '13:10', '14:25', 1400.00)
) AS v(flight_number, dep_code, arr_code, day_offset, dep, arr, price)
JOIN airlines al ON al.iata_code = split_part(v.flight_number, '-', 1)
JOIN airports da ON da.iata_code = v.dep_code
JOIN airports aa ON aa.iata_code = v.arr_code
ORDER BY v.day_offset, v.dep::TIME, v.flight_number;

-- 2) Haftalık tarife: gerçek havayolları gibi aynı uçuş numarası her hafta aynı
--    günlerde ve aynı saatte uçar. Tarife bugünden başlayarak `seed.days` gün
--    (varsayılan 30) boyunca her güne uygulanır.
--    days: uçulan haftanın günleri (1 = Pazartesi ... 7 = Pazar)
--    Fiyat, taban fiyattan şu kurallarla hesaplanır (en yakın 10 TL'ye yuvarlanır):
--      Cuma ve Pazar %20, Cumartesi %10 daha pahalı
--      07:00-09:59 ve 17:00-20:59 arası kalkışlar %15 daha pahalı
--      Kalkışa 2 günden az kalan uçuşlar %25 daha pahalı
--      Her gün için uçuşa özgü %0-12 arası küçük bir oynama (her gün aynı fiyat görünmesin)
-- (psql ve pgAdmin'de satır satır çalıştırılabilsin diye ON COMMIT DROP kullanılmaz;
--  geçici tablo uçuşlar eklendikten sonra elle silinir)
DROP TABLE IF EXISTS flight_schedule;
CREATE TEMP TABLE flight_schedule (
    flight_number VARCHAR(15),
    dep_code      VARCHAR(3),
    arr_code      VARCHAR(3),
    dep           TIME,
    duration_min  INT,
    base_price    DECIMAL(10, 2),
    days          VARCHAR(7)
);

INSERT INTO flight_schedule VALUES
-- İstanbul - Ankara
('TK-2101', 'IST', 'ESB', '08:30',  75, 1450, '1234567'),
('TK-2103', 'IST', 'ESB', '13:00',  75, 1450, '1234567'),
('TK-2105', 'IST', 'ESB', '18:00',  75, 1650, '1234567'),
('TK-2102', 'ESB', 'IST', '10:00',  75, 1500, '1234567'),
('TK-2104', 'ESB', 'IST', '15:30',  75, 1500, '1234567'),
('TK-2106', 'ESB', 'IST', '20:30',  75, 1600, '1234567'),
('VF-3001', 'SAW', 'ESB', '07:15',  70, 1200, '1234567'),
('VF-3002', 'ESB', 'SAW', '19:30',  70, 1250, '1234567'),
-- İstanbul - İzmir
('TK-2301', 'IST', 'ADB', '07:00',  70, 1400, '1234567'),
('TK-2303', 'IST', 'ADB', '17:00',  70, 1550, '1234567'),
('TK-2302', 'ADB', 'IST', '09:30',  70, 1400, '1234567'),
('TK-2304', 'ADB', 'IST', '20:00',  70, 1550, '1234567'),
('PC-1820', 'SAW', 'ADB', '10:00',  70, 1200, '1234567'),
('PC-1822', 'SAW', 'ADB', '21:00',  65, 1150, '57'),
('PC-1821', 'ADB', 'SAW', '12:30',  70, 1200, '1234567'),
('PC-1823', 'ADB', 'SAW', '23:00',  65, 1150, '57'),
-- İstanbul - Antalya
('TK-2410', 'IST', 'AYT', '12:15',  85, 1800, '1234567'),
('TK-2412', 'IST', 'AYT', '19:00',  85, 1900, '567'),
('TK-2411', 'AYT', 'IST', '14:45',  85, 1800, '1234567'),
('TK-2413', 'AYT', 'IST', '21:30',  85, 1900, '567'),
('PC-2001', 'SAW', 'AYT', '08:00',  75, 1350, '1234567'),
('PC-2002', 'AYT', 'SAW', '10:30',  75, 1350, '1234567'),
-- Ankara - İzmir / Antalya, İzmir - Antalya
('VF-3101', 'ESB', 'ADB', '09:15',  70, 1300, '1234567'),
('VF-3102', 'ADB', 'ESB', '18:15',  70, 1300, '1234567'),
('VF-3201', 'ESB', 'AYT', '11:00',  65, 1250, '1234567'),
('VF-3202', 'AYT', 'ESB', '13:30',  65, 1250, '1234567'),
('PC-2012', 'ADB', 'AYT', '14:30',  65, 1350, '1357'),
('PC-2013', 'AYT', 'ADB', '17:00',  65, 1350, '1357'),
-- Trabzon
('TK-2801', 'IST', 'TZX', '09:45', 105, 1650, '1234567'),
('TK-2802', 'TZX', 'IST', '12:30', 110, 1650, '1234567'),
('TK-2830', 'ESB', 'TZX', '09:00',  85, 1550, '246'),
('TK-2831', 'TZX', 'ESB', '11:15',  85, 1550, '246'),
('PC-2200', 'ADB', 'TZX', '07:30', 125, 1800, '57'),
('PC-2201', 'TZX', 'ADB', '10:45', 125, 1800, '57'),
-- Adana (Çukurova, COV) / Hatay
('TK-2470', 'IST', 'COV', '07:45', 100, 1700, '1234567'),
('TK-2471', 'COV', 'IST', '10:45', 100, 1700, '1234567'),
('PC-2475', 'SAW', 'COV', '18:45',  95, 1450, '1234567'),
('PC-2476', 'COV', 'SAW', '21:40',  95, 1450, '1234567'),
('TK-2870', 'IST', 'HTY', '08:15', 100, 1700, '246'),
('TK-2871', 'HTY', 'IST', '11:15', 105, 1700, '246'),
('PC-2875', 'SAW', 'HTY', '17:30', 100, 1500, '157'),
('PC-2876', 'HTY', 'SAW', '20:30', 105, 1500, '157'),
-- Gaziantep
('PC-2471', 'SAW', 'GZT', '16:20', 105, 1600, '1234567'),
('PC-2472', 'GZT', 'SAW', '19:00', 105, 1600, '1234567'),
('TK-2601', 'IST', 'GZT', '11:30', 105, 1750, '1357'),
('TK-2602', 'GZT', 'IST', '14:30', 105, 1750, '1357'),
-- Muğla (Dalaman, Bodrum)
('TK-2560', 'IST', 'DLM', '13:10',  75, 1400, '1234567'),
('TK-2561', 'DLM', 'IST', '15:15',  75, 1400, '1234567'),
('TK-2570', 'IST', 'BJV', '10:20',  70, 1500, '1234567'),
('TK-2571', 'BJV', 'IST', '12:20',  70, 1500, '1234567'),
('PC-2580', 'SAW', 'BJV', '16:00',  70, 1300, '567'),
('PC-2581', 'BJV', 'SAW', '18:00',  70, 1300, '567'),
('VF-3900', 'ESB', 'BJV', '16:45',  70, 1350, '57'),
('VF-3901', 'BJV', 'ESB', '18:45',  70, 1350, '57'),
-- İç Anadolu (Kayseri, Konya, Kapadokya)
('TK-2650', 'IST', 'ASR', '08:50',  80, 1450, '1234567'),
('TK-2651', 'ASR', 'IST', '11:10',  80, 1450, '1234567'),
('PC-2655', 'SAW', 'ASR', '20:10',  80, 1250, '1357'),
('PC-2656', 'ASR', 'SAW', '22:45',  80, 1250, '1357'),
('TK-2780', 'IST', 'KYA', '11:45',  75, 1450, '1234567'),
('TK-2781', 'KYA', 'IST', '14:00',  75, 1450, '1234567'),
('VF-3780', 'SAW', 'KYA', '19:15',  70, 1250, '57'),
('VF-3781', 'KYA', 'SAW', '21:30',  70, 1250, '57'),
('TK-2890', 'IST', 'NAV', '09:30',  80, 1550, '1357'),
('TK-2891', 'NAV', 'IST', '11:50',  85, 1550, '1357'),
-- Karadeniz (Samsun)
('TK-2760', 'IST', 'SZF', '09:00',  85, 1500, '1234567'),
('TK-2761', 'SZF', 'IST', '11:30',  85, 1500, '1234567'),
-- Doğu ve Güneydoğu (Diyarbakır, Erzurum, Van, Malatya, Elazığ)
('TK-2690', 'IST', 'DIY', '07:30', 120, 1900, '1234567'),
('TK-2691', 'DIY', 'IST', '10:30', 125, 1900, '1234567'),
('VF-3690', 'SAW', 'DIY', '15:00', 115, 1700, '246'),
('VF-3691', 'DIY', 'SAW', '18:00', 120, 1700, '246'),
('VF-3800', 'ESB', 'DIY', '08:30',  90, 1450, '1357'),
('VF-3801', 'DIY', 'ESB', '11:00',  90, 1450, '1357'),
('VF-3850', 'ADB', 'DIY', '13:00', 115, 1750, '36'),
('VF-3851', 'DIY', 'ADB', '16:00', 120, 1750, '36'),
('TK-2720', 'IST', 'ERZ', '10:00', 115, 2100, '1357'),
('TK-2721', 'ERZ', 'IST', '13:00', 120, 2100, '1357'),
('VF-3720', 'ESB', 'ERZ', '12:00',  90, 1600, '246'),
('VF-3721', 'ERZ', 'ESB', '14:30',  90, 1600, '246'),
('TK-2740', 'IST', 'VAN', '06:45', 130, 2200, '1357'),
('TK-2741', 'VAN', 'IST', '10:00', 140, 2200, '1357'),
('PC-2745', 'SAW', 'VAN', '13:30', 130, 1900, '2467'),
('PC-2746', 'VAN', 'SAW', '16:45', 135, 1900, '2467'),
('TK-2850', 'IST', 'MLX', '14:30', 100, 1650, '1357'),
('TK-2851', 'MLX', 'IST', '17:15', 105, 1650, '1357'),
('TK-2900', 'IST', 'EZS', '12:40', 105, 1700, '246'),
('TK-2901', 'EZS', 'IST', '15:40', 110, 1700, '246');

INSERT INTO flights (flight_number, airline_id, departure_airport_id, arrival_airport_id,
                     departure_time, arrival_time, base_price, total_seats)
SELECT s.flight_number, al.id, da.id, aa.id,
       d.day + s.dep,
       d.day + s.dep + make_interval(mins => s.duration_min),
       round(
           s.base_price
           * CASE EXTRACT(ISODOW FROM d.day)::INT WHEN 5 THEN 1.20 WHEN 7 THEN 1.20 WHEN 6 THEN 1.10 ELSE 1.00 END
           * CASE WHEN s.dep BETWEEN '07:00' AND '09:59' OR s.dep BETWEEN '17:00' AND '20:59' THEN 1.15 ELSE 1.00 END
           * CASE WHEN d.day - CURRENT_DATE < 2 THEN 1.25 ELSE 1.00 END
           * (1 + (abs(hashtext(s.flight_number || d.day::TEXT)::BIGINT) % 5) * 0.03)
           / 10) * 10,
       36
FROM flight_schedule s
CROSS JOIN LATERAL (
    SELECT (CURRENT_DATE + g)::DATE AS day
    FROM generate_series(0, COALESCE(NULLIF(current_setting('seed.days', true), '')::INT, 30) - 1) AS g
) d
JOIN airlines al ON al.iata_code = split_part(s.flight_number, '-', 1)
JOIN airports da ON da.iata_code = s.dep_code
JOIN airports aa ON aa.iata_code = s.arr_code
WHERE strpos(s.days, EXTRACT(ISODOW FROM d.day)::TEXT) > 0
ORDER BY d.day, s.dep, s.flight_number
ON CONFLICT ON CONSTRAINT uq_flight_number_time DO NOTHING;

DROP TABLE flight_schedule;

-- Her uçuş için 6x6 koltuk, ilk 2 sıra business
INSERT INTO flight_seats (flight_id, seat_number, seat_class, price_multiplier, status)
SELECT
    f.id,
    r.row_num || s.seat_letter,
    CASE WHEN r.row_num <= 2 THEN 'BUSINESS' ELSE 'ECONOMY' END,
    CASE WHEN r.row_num <= 2 THEN 1.50 ELSE 1.00 END,
    'AVAILABLE'
FROM flights f
CROSS JOIN generate_series(1, 6) AS r(row_num)
CROSS JOIN (VALUES ('A'), ('B'), ('C'), ('D'), ('E'), ('F')) AS s(seat_letter)
ORDER BY f.id, r.row_num, s.seat_letter;

-- Test kullanıcıları
-- ahmet.yilmaz@example.com / Test1234!
-- admin@team19.com / Admin1234!
INSERT INTO users (first_name, last_name, email, password_hash, phone, role) VALUES
('Ahmet', 'Yılmaz', 'ahmet.yilmaz@example.com',
 '$2a$10$/r74B23fWnhBNX3dky0NHuDvdJ6HmaXKd6Etf0003Xihfg4ovJoBa', '+905551112233', 'USER'),
('Admin', 'Team19', 'admin@team19.com',
 '$2a$10$/0287sqSzfIacI6lFHJvveFoNoFzxy.d4QhbYdrKok5ZmM0xWgrX2', NULL, 'ADMIN');

-- Örnek bilet: TK19AB, 7 gün sonraki TK-2101 (id 1) uçuşunda 1A
-- (TK-2101 her gün uçtuğu için uçuş id ile seçilir)
UPDATE flight_seats fs
SET status = 'BOOKED', version = version + 1
WHERE fs.flight_id = 1 AND fs.seat_number = '1A';

INSERT INTO bookings (pnr_code, user_id, flight_id, seat_id,
                      passenger_first_name, passenger_last_name, passenger_identity_number,
                      passenger_email, passenger_phone, total_price, booking_status)
SELECT 'TK19AB', u.id, f.id, fs.id,
       'Ahmet', 'Yılmaz', '12345678901',
       'ahmet.yilmaz@example.com', '+905551112233',
       f.base_price * fs.price_multiplier, 'CONFIRMED'
FROM flights f
JOIN flight_seats fs ON fs.flight_id = f.id
JOIN users u ON u.email = 'ahmet.yilmaz@example.com'
WHERE f.id = 1 AND fs.seat_number = '1A';
