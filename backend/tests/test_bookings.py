import pytest

from backend.services import db_manager

PASSENGER = {
    "passenger_first_name": "Ayşe",
    "passenger_last_name": "Işık",
    "passenger_identity_number": "12345678901",
    "passenger_email": "ayse@example.com",
    "passenger_phone": "+905551234567",
}


def seat(client, flight_id: int, seat_number: str) -> dict:
    return next(s for s in client.get(f"/api/flights/{flight_id}/seats").json() if s["seat_number"] == seat_number)


def test_booking_by_pnr(client):
    response = client.get("/api/bookings/pnr/TK19AB", params={"last_name": "Yılmaz"})
    assert response.status_code == 200
    booking = response.json()
    assert booking["pnr_code"] == "TK19AB"
    assert booking["booking_status"] == "CONFIRMED"
    assert booking["passenger_last_name"] == "Yılmaz"
    assert booking["flight_number"] == "TK-2101" and booking["flight_id"] == 1
    assert booking["airline_code"] == "TK" and booking["airline_name"] == "Türk Hava Yolları"
    assert booking["seat_number"] == "1A" and booking["seat_class"] == "BUSINESS"
    assert booking["total_price"] == 2175.0
    # Kişisel bilgiler cevapta olmamalı
    assert not {"passenger_identity_number", "passenger_email", "passenger_phone"} & set(booking)


def test_booking_lookup_variants(client):
    assert client.get("/api/bookings/pnr/tk19ab", params={"last_name": "Yılmaz"}).status_code == 200
    for last_name in ("Yılmaz", "YILMAZ", "yılmaz", " Yılmaz "):
        assert client.get("/api/bookings/pnr/TK19AB", params={"last_name": last_name}).status_code == 200, last_name

    wrong_name = client.get("/api/bookings/pnr/TK19AB", params={"last_name": "Kaya"})
    assert wrong_name.status_code == 404
    assert wrong_name.json()["detail"]["code"] == "BOOKING_NOT_FOUND"
    assert client.get("/api/bookings/pnr/ZZZZZZ", params={"last_name": "Yılmaz"}).status_code == 404
    assert client.get("/api/bookings/pnr/ABC", params={"last_name": "Yılmaz"}).status_code == 422


def test_last_name_is_required(client):
    for url in ("/api/bookings/pnr/TK19AB", "/api/bookings/pnr/TK19AB/pdf"):
        response = client.get(url)
        assert response.status_code == 422, url
        assert response.json()["detail"]["errors"][0]["field"] == "last_name"


def test_ticket_pdf(client):
    response = client.get("/api/bookings/pnr/TK19AB/pdf", params={"last_name": "Yılmaz"})
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["content-disposition"] == 'attachment; filename="bilet_TK19AB.pdf"'
    assert response.content.startswith(b"%PDF")

    assert client.get("/api/bookings/pnr/TK19AB/pdf", params={"last_name": "Kaya"}).status_code == 404
    assert client.get("/api/bookings/pnr/ZZZZZZ/pdf", params={"last_name": "Yılmaz"}).status_code == 404


def test_cors_allows_vite_dev_server(client):
    response = client.options(
        "/api/airports",
        headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"},
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"


# --- Satın alma --------------------------------------------------------------

@pytest.mark.usefixtures("fresh_db")
def test_purchase_flow_with_logged_in_lock(client, ahmet):
    s = seat(client, 1, "2B")  # business: 1450 x 1.5
    assert client.post(f"/api/seats/{s['id']}/lock", json={}, headers=ahmet).status_code == 200

    response = client.post("/api/bookings", json={"seat_id": s["id"], **PASSENGER}, headers=ahmet)
    assert response.status_code == 201, response.text
    booking = response.json()
    assert len(booking["pnr_code"]) == 6
    assert booking["booking_status"] == "CONFIRMED"
    assert booking["seat_number"] == "2B" and booking["total_price"] == 2175.0
    assert booking["passenger_last_name"] == "Işık"

    assert seat(client, 1, "2B")["status"] == "BOOKED"
    assert client.get("/api/flights/1").json()["available_seats"] == 34

    # Yeni bilet PNR + soyad ile sorgulanabilir ve PDF'i indirilebilir
    lookup = client.get(f"/api/bookings/pnr/{booking['pnr_code']}", params={"last_name": "IŞIK"})
    assert lookup.status_code == 200
    pdf = client.get(f"/api/bookings/pnr/{booking['pnr_code']}/pdf", params={"last_name": "ışık"})
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")

    # Aynı koltuk ikinci kez satılamaz
    again = client.post("/api/bookings", json={"seat_id": s["id"], **PASSENGER}, headers=ahmet)
    assert again.status_code == 409
    assert again.json()["detail"]["code"] == "ALREADY_BOOKED"


@pytest.mark.usefixtures("fresh_db")
def test_purchase_with_seat_locked_before_login(client, ahmet):
    s = seat(client, 2, "3A")
    assert client.post(f"/api/seats/{s['id']}/lock", json={"session_id": "anonim-oturum"}).status_code == 200

    without_session = client.post("/api/bookings", json={"seat_id": s["id"], **PASSENGER}, headers=ahmet)
    assert without_session.status_code == 409
    assert without_session.json()["detail"]["code"] == "LOCKED_BY_ANOTHER_USER"

    with_session = client.post(
        "/api/bookings", json={"seat_id": s["id"], "session_id": "anonim-oturum", **PASSENGER}, headers=ahmet
    )
    assert with_session.status_code == 201, with_session.text


@pytest.mark.usefixtures("fresh_db")
def test_purchase_errors(client, ahmet, admin):
    s = seat(client, 1, "5C")
    body = {"seat_id": s["id"], **PASSENGER}

    assert client.post("/api/bookings", json=body).status_code == 401

    not_locked = client.post("/api/bookings", json=body, headers=ahmet)
    assert not_locked.status_code == 409
    assert not_locked.json()["detail"]["code"] == "SEAT_NOT_LOCKED"

    # Başka bir kullanıcının kilitlediği koltuk alınamaz
    client.post(f"/api/seats/{s['id']}/lock", json={}, headers=admin)
    taken = client.post("/api/bookings", json=body, headers=ahmet)
    assert taken.status_code == 409
    assert taken.json()["detail"]["code"] == "LOCKED_BY_ANOTHER_USER"

    missing = client.post("/api/bookings", json={**body, "seat_id": 999999}, headers=ahmet)
    assert missing.status_code == 404
    assert missing.json()["detail"]["code"] == "SEAT_NOT_FOUND"

    bad = client.post("/api/bookings", json={**body, "passenger_email": "olmaz"}, headers=ahmet)
    assert bad.status_code == 422
    assert bad.json()["detail"]["errors"][0]["field"] == "passenger_email"


@pytest.mark.usefixtures("fresh_db")
def test_purchase_rejected_for_cancelled_flight(client, ahmet):
    s = seat(client, 3, "3B")
    assert client.post(f"/api/seats/{s['id']}/lock", json={}, headers=ahmet).status_code == 200
    with db_manager.get_cursor() as cursor:
        cursor.execute("UPDATE flights SET status = 'CANCELLED' WHERE id = 3;")

    response = client.post("/api/bookings", json={"seat_id": s["id"], **PASSENGER}, headers=ahmet)
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "FLIGHT_CANCELLED_OR_PAST"


# --- Biletlerim ve iptal -----------------------------------------------------

@pytest.mark.usefixtures("fresh_db")
def test_my_bookings(client, ahmet, admin):
    assert client.get("/api/bookings/my").status_code == 401

    mine = client.get("/api/bookings/my", headers=ahmet).json()
    assert [b["pnr_code"] for b in mine] == ["TK19AB"]
    assert client.get("/api/bookings/my", headers=admin).json() == []

    s = seat(client, 4, "6F")
    client.post(f"/api/seats/{s['id']}/lock", json={}, headers=ahmet)
    new_pnr = client.post("/api/bookings", json={"seat_id": s["id"], **PASSENGER}, headers=ahmet).json()["pnr_code"]

    mine = client.get("/api/bookings/my", headers=ahmet).json()
    assert [b["pnr_code"] for b in mine] == [new_pnr, "TK19AB"]  # en yenisi önce


@pytest.mark.usefixtures("fresh_db")
def test_cancel_booking(client, ahmet):
    assert client.patch("/api/bookings/pnr/TK19AB/cancel").status_code == 401

    response = client.patch("/api/bookings/pnr/TK19AB/cancel", headers=ahmet)
    assert response.status_code == 200
    assert response.json()["booking_status"] == "CANCELLED"
    assert seat(client, 1, "1A")["status"] == "AVAILABLE"  # koltuk tekrar satışta

    again = client.patch("/api/bookings/pnr/TK19AB/cancel", headers=ahmet)
    assert again.status_code == 409
    assert again.json()["detail"]["code"] == "ALREADY_CANCELLED"

    # İptal edilen bilet sorgulanabilir ve iptal ibareli PDF'i indirilebilir
    lookup = client.get("/api/bookings/pnr/TK19AB", params={"last_name": "Yılmaz"})
    assert lookup.json()["booking_status"] == "CANCELLED"
    assert client.get("/api/bookings/pnr/TK19AB/pdf", params={"last_name": "Yılmaz"}).status_code == 200

    # İptal edilen koltuk başka biri tarafından satın alınabilir
    s = seat(client, 1, "1A")
    client.post(f"/api/seats/{s['id']}/lock", json={}, headers=ahmet)
    assert client.post("/api/bookings", json={"seat_id": s["id"], **PASSENGER}, headers=ahmet).status_code == 201


@pytest.mark.usefixtures("fresh_db")
def test_only_owner_or_admin_can_cancel(client, admin):
    # Başka kullanıcının bileti "bulunamadı" görünür
    other = client.post(
        "/api/auth/register",
        json={"first_name": "Mehmet", "last_name": "Kaya", "email": "mehmet@example.com", "password": "Sifre1234"},
    ).json()
    headers = {"Authorization": f"Bearer {other['access_token']}"}
    response = client.patch("/api/bookings/pnr/TK19AB/cancel", headers=headers)
    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "BOOKING_NOT_FOUND"

    assert client.patch("/api/bookings/pnr/TK19AB/cancel", headers=admin).status_code == 200
    assert client.patch("/api/bookings/pnr/ZZZZZZ/cancel", headers=admin).status_code == 404


@pytest.mark.usefixtures("fresh_db")
def test_departed_flight_cannot_be_cancelled(client, ahmet):
    with db_manager.get_cursor() as cursor:
        cursor.execute(
            "UPDATE flights SET departure_time = now() - interval '2 hours', "
            "arrival_time = now() - interval '1 hour' WHERE id = 1;"
        )
    response = client.patch("/api/bookings/pnr/TK19AB/cancel", headers=ahmet)
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "FLIGHT_DEPARTED"


@pytest.mark.usefixtures("fresh_db")
def test_completed_flight_cannot_be_cancelled(client, ahmet):
    with db_manager.get_cursor() as cursor:
        cursor.execute("UPDATE flights SET status = 'COMPLETED' WHERE id = 1;")  # kalkış saati hâlâ ileride
    response = client.patch("/api/bookings/pnr/TK19AB/cancel", headers=ahmet)
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "FLIGHT_DEPARTED"


def test_unexpected_errors_use_common_format(client, monkeypatch):
    from fastapi.testclient import TestClient

    from backend.main import app
    from backend.routers import bookings

    def boom(*_args, **_kwargs):
        raise RuntimeError("beklenmeyen")

    monkeypatch.setattr(bookings, "_find_booking", boom)
    # "with" kullanılmaz: uygulamanın kapanış adımı ortak bağlantı havuzunu kapatırdı
    safe_client = TestClient(app, raise_server_exceptions=False)
    response = safe_client.get("/api/bookings/pnr/TK19AB", params={"last_name": "Yılmaz"})
    assert response.status_code == 500
    assert response.json() == {
        "detail": {"code": "INTERNAL_ERROR", "message": "Beklenmeyen bir hata oluştu, lütfen tekrar deneyiniz."}
    }


@pytest.mark.usefixtures("fresh_db")
def test_database_rejects_invalid_passenger_email(client):
    import psycopg2

    with pytest.raises(psycopg2.errors.CheckViolation):
        with db_manager.get_cursor() as cursor:
            cursor.execute("UPDATE bookings SET passenger_email = 'olmaz' WHERE pnr_code = 'TK19AB';")


# --- Hatalı PNR denemesi sınırı ----------------------------------------------

def test_failed_pnr_attempts_are_limited(client):
    from backend.config import settings

    for _ in range(settings.pnr_max_failed_attempts):
        assert client.get("/api/bookings/pnr/TK19AB", params={"last_name": "Kaya"}).status_code == 404

    blocked = client.get("/api/bookings/pnr/TK19AB", params={"last_name": "Kaya"})
    assert blocked.status_code == 429
    assert blocked.json()["detail"]["code"] == "TOO_MANY_ATTEMPTS"
    assert int(blocked.headers["retry-after"]) > 0

    # Engel sürerken doğru soyadla sorgu ve PDF de reddedilir (taramayı tamamen durdurmak için)
    assert client.get("/api/bookings/pnr/TK19AB", params={"last_name": "Yılmaz"}).status_code == 429
    assert client.get("/api/bookings/pnr/TK19AB/pdf", params={"last_name": "Yılmaz"}).status_code == 429


def test_successful_and_invalid_lookups_are_not_counted(client):
    from backend.config import settings

    for _ in range(settings.pnr_max_failed_attempts * 2):
        assert client.get("/api/bookings/pnr/TK19AB", params={"last_name": "Yılmaz"}).status_code == 200
        assert client.get("/api/bookings/pnr/ABC", params={"last_name": "Yılmaz"}).status_code == 422
    assert client.get("/api/bookings/pnr/TK19AB", params={"last_name": "Yılmaz"}).status_code == 200


def test_pdf_failures_count_too(client):
    from backend.config import settings

    for _ in range(settings.pnr_max_failed_attempts):
        assert client.get("/api/bookings/pnr/ZZZZZZ/pdf", params={"last_name": "Kaya"}).status_code == 404
    assert client.get("/api/bookings/pnr/TK19AB", params={"last_name": "Yılmaz"}).status_code == 429


def test_limiter_window_expires():
    from backend.rate_limit import FailedAttemptLimiter

    now = [1000.0]
    limiter = FailedAttemptLimiter(max_attempts=3, window_seconds=60, clock=lambda: now[0])
    for _ in range(3):
        assert limiter.retry_after("ip") is None
        limiter.record_failure("ip")
    assert limiter.retry_after("ip") == 60
    assert limiter.retry_after("baska-ip") is None  # istemciler birbirini etkilemez

    now[0] += 59.5
    assert limiter.retry_after("ip") == 1
    now[0] += 0.5
    assert limiter.retry_after("ip") is None  # pencere doldu


# --- PDF adresi ---------------------------------------------------------------

def test_bookings_include_pdf_url(client, ahmet):
    booking = client.get("/api/bookings/pnr/TK19AB", params={"last_name": "Yılmaz"}).json()
    assert booking["pdf_url"] == "/api/bookings/pnr/TK19AB/pdf?last_name=Y%C4%B1lmaz"

    pdf = client.get(booking["pdf_url"])
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")

    mine = client.get("/api/bookings/my", headers=ahmet).json()
    assert mine[0]["pdf_url"] == booking["pdf_url"]


@pytest.mark.usefixtures("fresh_db")
def test_purchase_returns_downloadable_pdf_url(client, ahmet):
    s = seat(client, 1, "6A")
    client.post(f"/api/seats/{s['id']}/lock", json={}, headers=ahmet)
    booking = client.post("/api/bookings", json={"seat_id": s["id"], **PASSENGER}, headers=ahmet).json()

    assert booking["pdf_url"] == f"/api/bookings/pnr/{booking['pnr_code']}/pdf?last_name=I%C5%9F%C4%B1k"
    pdf = client.get(booking["pdf_url"])
    assert pdf.status_code == 200
    assert pdf.headers["content-disposition"] == f'attachment; filename="bilet_{booking["pnr_code"]}.pdf"'


def test_limiter_disabled_when_max_attempts_is_zero():
    """PNR_MAX_FAILED_ATTEMPTS=0 sınırı kapatır; hata vermemeli."""
    from backend.rate_limit import FailedAttemptLimiter

    limiter = FailedAttemptLimiter(max_attempts=0, window_seconds=60)
    assert limiter.retry_after("ip") is None
    limiter.record_failure("ip")
    assert limiter.retry_after("ip") is None


# --- Bilet e-postası ---------------------------------------------------------

@pytest.mark.usefixtures("fresh_db")
def test_purchase_schedules_ticket_email(client, ahmet, monkeypatch):
    """Başarılı satın almadan sonra PDF e-postası arka planda, doğru PNR ve adrese gönderilmeli."""
    from backend.routers import bookings as bookings_router
    from backend.services import db_manager

    calls = []
    monkeypatch.setattr(bookings_router, "send_ticket_email_background", lambda **kwargs: calls.append(kwargs))

    s = seat(client, 1, "3C")
    assert client.post(f"/api/seats/{s['id']}/lock", json={}, headers=ahmet).status_code == 200
    response = client.post("/api/bookings", json={"seat_id": s["id"], **PASSENGER}, headers=ahmet)
    assert response.status_code == 201, response.text

    assert calls == [{
        "pnr_code": response.json()["pnr_code"],
        "recipient_email": PASSENGER["passenger_email"],
        "db_manager": db_manager,
    }]

    # Satın alma başarısızsa e-posta gönderilmez
    again = client.post("/api/bookings", json={"seat_id": s["id"], **PASSENGER}, headers=ahmet)
    assert again.status_code == 409
    assert len(calls) == 1


@pytest.mark.usefixtures("fresh_db")
def test_purchase_succeeds_when_email_sending_fails(client, ahmet, monkeypatch):
    """SMTP hatası satın almayı bozmamalı: bilet oluşur, cevap 201 döner."""
    from backend.routers import bookings as bookings_router

    def broken_sender(**kwargs):
        raise RuntimeError("SMTP sunucusuna bağlanılamadı")

    monkeypatch.setattr(bookings_router, "send_ticket_email_background", broken_sender)

    s = seat(client, 1, "3D")
    assert client.post(f"/api/seats/{s['id']}/lock", json={}, headers=ahmet).status_code == 200
    response = client.post("/api/bookings", json={"seat_id": s["id"], **PASSENGER}, headers=ahmet)
    assert response.status_code == 201, response.text
    assert seat(client, 1, "3D")["status"] == "BOOKED"
