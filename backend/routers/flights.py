from datetime import date, datetime, time, timedelta
from typing import Optional

from fastapi import APIRouter, Depends, Path, Query

from backend.auth import anonymous_session, get_optional_user, user_lock_session
from backend.errors import api_error
from backend.schemas import DailyPrice, ErrorResponse, Flight, Route, Seat, User
from backend.services import db_manager, lock_manager
from ticket_pdf.models import tr_upper

router = APIRouter(tags=["Uçuşlar"])

FLIGHT_COLUMNS = """
    flight_id, flight_number, departure_time, arrival_time, duration_minutes, base_price, status,
    airline_code, airline_name, checked_baggage_kg, cabin_baggage_kg,
    departure_code, departure_city, departure_airport, departure_lat, departure_lng,
    arrival_code, arrival_city, arrival_airport, arrival_lat, arrival_lng,
    available_seats
"""

IATA_PATTERN = "^[A-Za-z]{3}$"
MAX_PRICE_DAYS = 31

# Kalkışı geçmiş uçuşlar aramada, fiyat şeridinde ve haritada gösterilmez.
# Saatler Türkiye saatiyle tutulduğundan karşılaştırma LOCALTIMESTAMP ile yapılır.
UPCOMING = "departure_time > LOCALTIMESTAMP"
BOOKABLE = f"{UPCOMING} AND status IN ('SCHEDULED', 'DELAYED')"

FROM_PARAM = Query(None, alias="from", pattern=IATA_PATTERN, description="Kalkış IATA kodu, örn. IST")
TO_PARAM = Query(None, alias="to", pattern=IATA_PATTERN, description="Varış IATA kodu, örn. ESB")
FROM_CITY_PARAM = Query(
    None, min_length=1, max_length=100,
    description="Kalkış şehri, örn. İstanbul (şehirdeki tüm havalimanları: IST + SAW). `from` ile birlikte verilemez.",
)
TO_CITY_PARAM = Query(
    None, min_length=1, max_length=100,
    description="Varış şehri, örn. Muğla (DLM + BJV). `to` ile birlikte verilemez.",
)


def _rows_to_flights(cursor) -> list[Flight]:
    columns = [c.name for c in cursor.description]
    return [Flight(**dict(zip(columns, row))) for row in cursor.fetchall()]


def _flight_exists(cursor, flight_id: int) -> bool:
    cursor.execute("SELECT 1 FROM flights WHERE id = %s;", (flight_id,))
    return cursor.fetchone() is not None


def _airport_codes(cursor, code: Optional[str], city: Optional[str], side: str) -> Optional[list[str]]:
    """
    Kalkış veya varış filtresini havalimanı kodu listesine çevirir.
    Filtre verilmediyse None, şehir bilinmiyorsa boş liste döner.
    Şehir adı büyük/küçük harf ve Türkçe karakter (İ/ı) farkı gözetmeden eşleşir.
    """
    if code and city:
        raise api_error(
            422,
            "CONFLICTING_FILTERS",
            f"{side} için havalimanı kodu ve şehir birlikte gönderilemez; yalnızca birini kullanın.",
        )
    if code:
        return [code.upper()]
    if city:
        wanted = tr_upper(city.strip())
        cursor.execute("SELECT iata_code, city FROM airports;")
        return [iata for iata, airport_city in cursor.fetchall() if tr_upper(airport_city) == wanted]
    return None


def _route_filters(cursor, from_code, to_code, from_city, to_city, alias: str = "") -> tuple[list[str], list, bool]:
    """
    Kalkış/varış filtrelerinden SQL koşullarını kurar (`alias`: kolonların önüne gelecek tablo adı, örn. "v.").
    Üçüncü değer True ise bilinmeyen bir şehir verilmiştir ve sonuç kesin boştur.
    """
    departures = _airport_codes(cursor, from_code, from_city, "Kalkış")
    arrivals = _airport_codes(cursor, to_code, to_city, "Varış")
    if departures and arrivals and set(departures) & set(arrivals):
        raise api_error(422, "SAME_AIRPORT", "Kalkış ve varış aynı olamaz.")

    conditions, params = [], []
    for column, codes in (("departure_code", departures), ("arrival_code", arrivals)):
        if codes is not None:
            conditions.append(f"{alias}{column} = ANY(%s)")
            params.append(codes)
    empty = departures == [] or arrivals == []
    return conditions, params, empty


@router.get(
    "/flights",
    response_model=list[Flight],
    summary="Uçuş arama",
    responses={422: {"model": ErrorResponse, "description": "Geçersiz kod/tarih, aynı kalkış-varış veya çakışan filtre"}},
)
def search_flights(
    from_code: Optional[str] = FROM_PARAM,
    to_code: Optional[str] = TO_PARAM,
    from_city: Optional[str] = FROM_CITY_PARAM,
    to_city: Optional[str] = TO_CITY_PARAM,
    flight_date: Optional[date] = Query(None, alias="date", description="Kalkış tarihi (YYYY-MM-DD)"),
):
    """
    Parametrelerin hepsi isteğe bağlıdır; verilmeyen filtre uygulanmaz. Sonuçlar kalkış saatine göre sıralıdır.

    Kalkışı geçmiş uçuşlar listelenmez. Havayolunun iptal ettiği uçuşlar `status: CANCELLED` ile gelir.
    Kalkış ve varış için ya havalimanı kodu (`from`, `to`) ya da şehir (`from_city`, `to_city`) verilir.
    Tarih vermeden arama 30 günün tüm uçuşlarını döndürür; arayüzde tarihli arama kullanılmalıdır.
    """
    with db_manager.get_cursor(commit=False) as cursor:
        conditions, params, empty = _route_filters(cursor, from_code, to_code, from_city, to_city)
        if empty:
            return []

        conditions.append(UPCOMING)
        if flight_date:
            # departure_time üzerindeki indeksi kullanabilmek için aralık sorgusu
            day_start = datetime.combine(flight_date, time.min)
            conditions.append("departure_time >= %s AND departure_time < %s")
            params.extend([day_start, day_start + timedelta(days=1)])

        query = f"SELECT {FLIGHT_COLUMNS} FROM v_flight_search WHERE {' AND '.join(conditions)} ORDER BY departure_time;"
        cursor.execute(query, params)
        return _rows_to_flights(cursor)


@router.get(
    "/flights/daily-prices",
    response_model=list[DailyPrice],
    summary="Günlük en düşük fiyatlar (tarih şeridi)",
    responses={422: {"model": ErrorResponse}},
)
def daily_prices(
    from_code: Optional[str] = FROM_PARAM,
    to_code: Optional[str] = TO_PARAM,
    from_city: Optional[str] = FROM_CITY_PARAM,
    to_city: Optional[str] = TO_CITY_PARAM,
    start: Optional[date] = Query(None, description="İlk gün (YYYY-MM-DD). Verilmezse bugün."),
    days: int = Query(7, ge=1, le=MAX_PRICE_DAYS, description="Kaç günlük fiyat döneceği (1-31)"),
):
    """
    Bir rotada `start` gününden itibaren her gün için en düşük taban fiyatı ve uçuş sayısını döner.
    "Önceki gün / sonraki gün" düğmeleri ve fiyat takvimi için kullanılır. Kalkış ve varış zorunludur.
    O gün satın alınabilir uçuş yoksa `min_price: null`, `flight_count: 0` döner.
    Fiyat, ekonomi koltuğun taban fiyatıdır (business koltuklar 1,5 katı).
    """
    if not (from_code or from_city) or not (to_code or to_city):
        raise api_error(422, "ROUTE_REQUIRED", "Fiyatlar için kalkış ve varış seçilmelidir.")

    start = start or date.today()
    with db_manager.get_cursor(commit=False) as cursor:
        conditions, params, empty = _route_filters(cursor, from_code, to_code, from_city, to_city, alias="v.")
        if empty:
            return [DailyPrice(date=start + timedelta(days=i), flight_count=0, min_price=None) for i in range(days)]

        cursor.execute(
            f"""
            SELECT d::date AS date, COUNT(v.flight_id)::INT AS flight_count, MIN(v.base_price) AS min_price
            FROM generate_series(%s::date, %s::date, INTERVAL '1 day') AS d
            LEFT JOIN v_flight_search v
                   ON v.departure_time >= d AND v.departure_time < d + INTERVAL '1 day'
                  AND v.departure_time > LOCALTIMESTAMP
                  AND v.status IN ('SCHEDULED', 'DELAYED')
                  AND {' AND '.join(conditions)}
            GROUP BY d
            ORDER BY d;
            """,
            [start, start + timedelta(days=days - 1), *params],
        )
        columns = [c.name for c in cursor.description]
        return [DailyPrice(**dict(zip(columns, row))) for row in cursor.fetchall()]


@router.get(
    "/routes",
    response_model=list[Route],
    summary="Harita için rotalar",
)
def list_routes():
    """
    Kalkışı henüz geçmemiş ve iptal edilmemiş uçuşu olan her kalkış-varış çiftini bir kez döner.
    Harita çizgileri için `/api/flights` yerine bu kullanılmalıdır (aynı rota yüzlerce kez çizilmez).
    """
    with db_manager.get_cursor(commit=False) as cursor:
        cursor.execute(
            f"""
            SELECT departure_code, departure_city, departure_lat, departure_lng,
                   arrival_code, arrival_city, arrival_lat, arrival_lng,
                   COUNT(*)::INT AS flight_count, MIN(base_price) AS min_price
            FROM v_flight_search
            WHERE {BOOKABLE}
            GROUP BY departure_code, departure_city, departure_lat, departure_lng,
                     arrival_code, arrival_city, arrival_lat, arrival_lng
            ORDER BY departure_code, arrival_code;
            """
        )
        columns = [c.name for c in cursor.description]
        return [Route(**dict(zip(columns, row))) for row in cursor.fetchall()]


@router.get(
    "/flights/{flight_id}",
    response_model=Flight,
    summary="Tek uçuş detayı",
    responses={404: {"model": ErrorResponse}},
)
def get_flight(flight_id: int = Path(gt=0)):
    with db_manager.get_cursor(commit=False) as cursor:
        cursor.execute(f"SELECT {FLIGHT_COLUMNS} FROM v_flight_search WHERE flight_id = %s;", (flight_id,))
        flights = _rows_to_flights(cursor)

    if not flights:
        raise api_error(404, "FLIGHT_NOT_FOUND", "Uçuş bulunamadı.")
    return flights[0]


@router.get(
    "/flights/{flight_id}/seats",
    response_model=list[Seat],
    summary="Koltuk haritası",
    responses={404: {"model": ErrorResponse}},
)
def get_flight_seats(
    flight_id: int = Path(gt=0),
    session_id: Optional[str] = Query(
        None, max_length=100, description="Giriş öncesi koltuk tutan oturum (locked_by_me için)"
    ),
    user: Optional[User] = Depends(get_optional_user),
):
    """
    Koltukların güncel durumunu döner. Süresi dolmuş kilitler `AVAILABLE` olarak
    gösterilir. Kilidi kimin tuttuğu (session) dışarıya verilmez; yalnızca koltuğu
    isteği yapan kullanıcı/oturum tuttuysa `locked_by_me: true` ve `locked_until` döner.
    Böylece sayfa yenilendiğinde seçili koltuk ve geri sayım kaybolmaz.
    """
    my_owners = {anonymous_session(session_id)} | ({user_lock_session(user)} if user else set())
    my_owners.discard(None)

    seats = lock_manager.get_flight_seats(flight_id)
    if not seats:
        # Her uçuşun koltuğu olduğundan boş liste ancak uçuş yoksa gelir;
        # ek sorgu sadece bu durumda atılır.
        with db_manager.get_cursor(commit=False) as cursor:
            if not _flight_exists(cursor, flight_id):
                raise api_error(404, "FLIGHT_NOT_FOUND", "Uçuş bulunamadı.")

    result = []
    for s in seats:
        mine = s.effective_status.value == "LOCKED" and s.locked_by_session in my_owners
        result.append(
            Seat(
                id=s.id,
                seat_number=s.seat_number,
                seat_class=s.seat_class.value,
                price_multiplier=float(s.price_multiplier),
                status=s.effective_status.value,
                version=s.version,
                locked_by_me=mine,
                locked_until=s.locked_until if mine else None,
            )
        )
    return result
