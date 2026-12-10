from datetime import date

from backend.tests.conftest import DAY1, DAY2

FLIGHT_KEYS = {
    "flight_id", "flight_number", "departure_time", "arrival_time", "duration_minutes", "base_price", "status",
    "airline_code", "airline_name", "checked_baggage_kg", "cabin_baggage_kg",
    "departure_code", "departure_city", "departure_airport", "departure_lat", "departure_lng",
    "arrival_code", "arrival_city", "arrival_airport", "arrival_lat", "arrival_lng", "available_seats",
}


def test_health(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "database": True}


def test_airports(client):
    response = client.get("/api/airports")
    assert response.status_code == 200
    airports = response.json()
    assert len(airports) == 20
    assert set(airports[0]) == {"id", "iata_code", "name", "city", "latitude", "longitude"}
    ist = next(a for a in airports if a["iata_code"] == "IST")
    assert ist["city"] == "İstanbul"
    assert ist["latitude"] == 41.275278 and ist["longitude"] == 28.751944


def test_adana_uses_cukurova_airport(client):
    """Adana Şakirpaşa (ADA) 11.08.2024'te kapandı; uçuşlar Çukurova'ya (COV) taşındı."""
    codes = {a["iata_code"]: a for a in client.get("/api/airports").json()}
    assert "ADA" not in codes
    assert codes["COV"]["city"] == "Adana"
    assert codes["COV"]["name"] == "Çukurova Uluslararası Havalimanı"

    flights = client.get("/api/flights", params={"from_city": "İstanbul", "to_city": "Adana", "date": DAY2}).json()
    assert flights and all(f["arrival_code"] == "COV" for f in flights)


def test_search_flights_by_route_and_date(client):
    response = client.get("/api/flights", params={"from": "IST", "to": "ESB", "date": DAY1})
    assert response.status_code == 200
    flights = response.json()
    # Sabit örnek uçuşlar (TK-2101, TK-2105) + tarifedeki öğle seferi, kalkış saatine göre sıralı
    assert [f["flight_number"] for f in flights] == ["TK-2101", "TK-2103", "TK-2105"]
    assert set(flights[0]) == FLIGHT_KEYS
    assert flights[0]["flight_id"] == 1
    assert flights[0]["departure_time"] == f"{DAY1}T08:30:00"
    assert flights[0]["arrival_time"] == f"{DAY1}T09:45:00"
    assert flights[0]["duration_minutes"] == 75
    assert flights[0]["base_price"] == 1450.0
    assert flights[0]["available_seats"] == 35  # 1A satılmış
    assert flights[0]["airline_code"] == "TK" and flights[0]["airline_name"] == "Türk Hava Yolları"
    assert flights[0]["checked_baggage_kg"] == 20 and flights[0]["cabin_baggage_kg"] == 8


def test_search_is_case_insensitive_and_filters_optional(client):
    route = client.get("/api/flights", params={"from": "ist", "to": "esb"}).json()
    assert len(route) >= 3 * 9  # günde en az 3 sefer
    assert {(f["departure_code"], f["arrival_code"]) for f in route} == {("IST", "ESB")}
    assert len(client.get("/api/flights").json()) > 500
    assert client.get("/api/flights", params={"date": "2020-01-01"}).json() == []


def test_search_validation(client):
    assert client.get("/api/flights", params={"from": "ISTX"}).status_code == 422
    assert client.get("/api/flights", params={"date": "15-11-2026"}).status_code == 422
    same = client.get("/api/flights", params={"from": "IST", "to": "ist"})
    assert same.status_code == 422
    assert same.json()["detail"]["code"] == "SAME_AIRPORT"


def test_get_flight(client):
    response = client.get("/api/flights/1")
    assert response.status_code == 200
    assert response.json()["flight_number"] == "TK-2101"

    missing = client.get("/api/flights/9999")
    assert missing.status_code == 404
    assert missing.json()["detail"]["code"] == "FLIGHT_NOT_FOUND"


def test_flight_seats(client):
    response = client.get("/api/flights/1/seats")
    assert response.status_code == 200
    seats = response.json()
    assert len(seats) == 36
    assert [s["seat_number"] for s in seats[:7]] == ["1A", "1B", "1C", "1D", "1E", "1F", "2A"]
    assert set(seats[0]) == {
        "id", "seat_number", "seat_class", "price_multiplier", "status", "version", "locked_by_me", "locked_until",
    }
    assert not any(s["locked_by_me"] for s in seats)

    by_number = {s["seat_number"]: s for s in seats}
    assert by_number["1A"]["status"] == "BOOKED"
    assert by_number["2F"]["seat_class"] == "BUSINESS" and by_number["2F"]["price_multiplier"] == 1.5
    assert by_number["3A"]["seat_class"] == "ECONOMY" and by_number["3A"]["price_multiplier"] == 1.0
    assert "locked_by_session" not in seats[0]

    assert client.get("/api/flights/9999/seats").status_code == 404


def test_validation_errors_use_common_format(client):
    response = client.get("/api/flights", params={"from": "ISTX"})
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "VALIDATION_ERROR"
    assert detail["message"] == "Geçersiz veya eksik alan: Kalkış havalimanı"
    assert detail["errors"][0]["field"] == "from"

    bad_body = client.post("/api/seats/1/lock", json={"expected_version": 0}).json()["detail"]
    assert bad_body["code"] == "VALIDATION_ERROR"
    assert bad_body["errors"][0]["field"] == "expected_version"


def test_cancelled_flights_are_listed_with_status(client, fresh_db):
    """İptal edilen uçuşlar aramada 'CANCELLED' durumuyla gelir; arayüz 'İptal' rozetiyle gösterir."""
    from backend.services import db_manager

    with db_manager.get_cursor() as cursor:
        cursor.execute("UPDATE flights SET status = 'CANCELLED' WHERE flight_number = 'TK-2105';")

    flights = client.get("/api/flights", params={"from": "IST", "to": "ESB", "date": DAY1}).json()
    statuses = {f["flight_number"]: f["status"] for f in flights}
    assert statuses["TK-2101"] == "SCHEDULED" and statuses["TK-2105"] == "CANCELLED"


def test_database_timezone_is_istanbul(client):
    """Uçuş saatleri Türkiye saatiyle tutulduğu için now() karşılaştırmaları bu dilimde yapılmalı."""
    from backend.services import db_manager

    with db_manager.get_cursor(commit=False) as cursor:
        cursor.execute("SHOW timezone;")
        assert cursor.fetchone()[0] == "Europe/Istanbul"


def test_cors_exposes_retry_after_header(client):
    """Frontend 429 cevabında Retry-After başlığını JS ile okuyabilmeli."""
    from backend.config import settings

    response = client.get("/api/health", headers={"Origin": settings.cors_origins[0]})
    exposed = response.headers.get("access-control-expose-headers", "").lower()
    assert "retry-after" in exposed and "content-disposition" in exposed


def test_departed_flights_are_not_listed(client, fresh_db):
    """Kalkışı geçmiş uçuş aramada çıkmamalı, ama detay sayfası (eski bilet) açılabilmeli."""
    from backend.services import db_manager

    with db_manager.get_cursor() as cursor:
        cursor.execute(
            """
            UPDATE flights
            SET departure_time = LOCALTIMESTAMP - INTERVAL '2 hours',
                arrival_time   = LOCALTIMESTAMP - INTERVAL '45 minutes'
            WHERE id = 1;
            """
        )

    today = date.today().isoformat()
    assert 1 not in {f["flight_id"] for f in client.get("/api/flights", params={"date": today}).json()}
    assert 1 not in {f["flight_id"] for f in client.get("/api/flights").json()}
    assert client.get("/api/flights/1").status_code == 200


def test_search_by_city_includes_all_airports(client):
    flights = client.get("/api/flights", params={"from_city": "istanbul", "to_city": "ANKARA", "date": DAY1}).json()
    assert {f["departure_code"] for f in flights} == {"IST", "SAW"}
    assert {"TK-2101", "VF-3001"} <= {f["flight_number"] for f in flights}
    assert [f["departure_time"] for f in flights] == sorted(f["departure_time"] for f in flights)

    # Türkçe büyük harf (İ) ve şehirle kodun karışık kullanımı
    same = client.get("/api/flights", params={"from_city": "İSTANBUL", "to": "ESB", "date": DAY1}).json()
    assert {f["departure_code"] for f in same} == {"IST", "SAW"}

    mugla = client.get("/api/flights", params={"from": "IST", "to_city": "Muğla"}).json()
    assert {f["arrival_code"] for f in mugla} == {"DLM", "BJV"}

    assert client.get("/api/flights", params={"from_city": "Atlantis"}).json() == []


def test_city_search_validation(client):
    both = client.get("/api/flights", params={"from": "IST", "from_city": "İstanbul"})
    assert both.status_code == 422
    assert both.json()["detail"]["code"] == "CONFLICTING_FILTERS"

    same_city = client.get("/api/flights", params={"from_city": "Muğla", "to_city": "muğla"})
    assert same_city.status_code == 422
    assert same_city.json()["detail"]["code"] == "SAME_AIRPORT"

    overlapping = client.get("/api/flights", params={"from_city": "İstanbul", "to": "SAW"})
    assert overlapping.json()["detail"]["code"] == "SAME_AIRPORT"


def test_daily_prices(client):
    response = client.get(
        "/api/flights/daily-prices", params={"from": "IST", "to": "ESB", "start": DAY1, "days": 3}
    )
    assert response.status_code == 200
    days = response.json()
    assert [d["date"] for d in days][:2] == [DAY1, DAY2]
    assert len(days) == 3
    assert set(days[0]) == {"date", "flight_count", "min_price"}

    flights = client.get("/api/flights", params={"from": "IST", "to": "ESB", "date": DAY1}).json()
    assert days[0]["flight_count"] == len(flights) == 3
    assert days[0]["min_price"] == min(f["base_price"] for f in flights)

    # Şehirle de çalışır; geçmiş günlerde uçuş yoktur
    past = client.get(
        "/api/flights/daily-prices", params={"from_city": "İstanbul", "to_city": "İzmir", "start": "2020-01-01", "days": 2}
    ).json()
    assert past == [
        {"date": "2020-01-01", "flight_count": 0, "min_price": None},
        {"date": "2020-01-02", "flight_count": 0, "min_price": None},
    ]

    default = client.get("/api/flights/daily-prices", params={"from": "IST", "to": "ESB"}).json()
    assert len(default) == 7 and default[0]["date"] == date.today().isoformat()


def test_daily_prices_validation(client):
    missing = client.get("/api/flights/daily-prices", params={"from": "IST"})
    assert missing.status_code == 422
    assert missing.json()["detail"]["code"] == "ROUTE_REQUIRED"

    too_long = client.get("/api/flights/daily-prices", params={"from": "IST", "to": "ESB", "days": 32})
    assert too_long.status_code == 422
    assert too_long.json()["detail"]["errors"][0]["field"] == "days"

    unknown = client.get(
        "/api/flights/daily-prices", params={"from_city": "Atlantis", "to": "ESB", "start": DAY1, "days": 2}
    ).json()
    assert [d["flight_count"] for d in unknown] == [0, 0]


def test_routes_for_map(client):
    response = client.get("/api/routes")
    assert response.status_code == 200
    routes = response.json()
    assert set(routes[0]) == {
        "departure_code", "departure_city", "departure_lat", "departure_lng",
        "arrival_code", "arrival_city", "arrival_lat", "arrival_lng", "flight_count", "min_price",
    }
    pairs = [(r["departure_code"], r["arrival_code"]) for r in routes]
    assert len(pairs) == len(set(pairs)) == 76  # her rota bir kez
    assert all(r["flight_count"] > 0 for r in routes)

    # Her rotanın dönüşü var ve 20 havalimanının hepsi haritada
    assert all((arr, dep) in set(pairs) for dep, arr in pairs)
    assert len({code for pair in pairs for code in pair}) == 20

    ist_esb = next(r for r in routes if (r["departure_code"], r["arrival_code"]) == ("IST", "ESB"))
    assert ist_esb["departure_city"] == "İstanbul" and ist_esb["arrival_lat"] == 40.128056
    assert ist_esb["min_price"] <= 1450.0


def test_full_flights_are_not_counted_in_prices_and_routes(client, fresh_db):
    """Tüm koltukları satılmış uçuş fiyat şeridinde ve haritada satın alınabilir sayılmamalı."""
    from backend.services import db_manager

    params = {"from": "IST", "to": "ESB", "start": DAY1, "days": 1}
    before_day = client.get("/api/flights/daily-prices", params=params).json()[0]
    before_route = next(r for r in client.get("/api/routes").json() if (r["departure_code"], r["arrival_code"]) == ("IST", "ESB"))

    with db_manager.get_cursor() as cursor:
        cursor.execute("UPDATE flight_seats SET status = 'BOOKED' WHERE flight_id = 1;")  # TK-2101 doldu

    after_day = client.get("/api/flights/daily-prices", params=params).json()[0]
    assert after_day["flight_count"] == before_day["flight_count"] - 1

    flights = client.get("/api/flights", params={"from": "IST", "to": "ESB", "date": DAY1}).json()
    full = next(f for f in flights if f["flight_id"] == 1)
    assert full["available_seats"] == 0  # aramada "Dolu" diye görünmeye devam eder
    assert after_day["min_price"] == min(f["base_price"] for f in flights if f["available_seats"] > 0)

    after_route = next(r for r in client.get("/api/routes").json() if (r["departure_code"], r["arrival_code"]) == ("IST", "ESB"))
    assert after_route["flight_count"] == before_route["flight_count"] - 1


def test_blank_city_is_treated_as_missing(client):
    blank = client.get("/api/flights/daily-prices", params={"from_city": " ", "to_city": " "})
    assert blank.status_code == 422
    assert blank.json()["detail"]["code"] == "ROUTE_REQUIRED"

    # Aramada boş şehir filtresi uygulanmaz, kodla birlikte gönderilse de çakışma sayılmaz
    flights = client.get("/api/flights", params={"from": "IST", "from_city": " ", "to": "ESB", "date": DAY1})
    assert flights.status_code == 200 and len(flights.json()) == 3


def test_expired_lock_cleanup_index_exists(client):
    """Kilit temizleyici 66 bin koltuğu taramasın diye kısmi indeks olmalı."""
    from backend.services import db_manager

    with db_manager.get_cursor(commit=False) as cursor:
        cursor.execute("SELECT indexdef FROM pg_indexes WHERE indexname = 'idx_flight_seats_locked';")
        row = cursor.fetchone()
    assert row is not None and "WHERE" in row[0] and "LOCKED" in row[0]
