import logging
import math
from urllib.parse import quote

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Path, Query, Request
from fastapi.responses import Response

from backend.auth import USER_SESSION_PREFIX, get_current_user, user_lock_session
from backend.config import settings
from backend.errors import api_error
from backend.schemas import Booking, BookingCreate, ErrorResponse, User
from backend.services import db_manager, lock_manager, pnr_attempt_limiter
from ticket_pdf.email_sender import send_ticket_email_background
from ticket_pdf.models import tr_upper
from ticket_pdf.service import TicketService

logger = logging.getLogger(__name__)

router = APIRouter(tags=["Biletler"])

PNR_PATTERN = "^[A-Za-z0-9]{6}$"

BOOKING_SELECT = """
SELECT b.pnr_code, b.booking_status, b.passenger_first_name, b.passenger_last_name,
       v.flight_id, v.flight_number, v.status AS flight_status, v.airline_code, v.airline_name,
       v.departure_code, v.departure_city, v.departure_time,
       v.arrival_code, v.arrival_city, v.arrival_time,
       s.seat_number, s.seat_class, b.total_price, b.created_at
FROM bookings b
JOIN flight_seats s     ON s.id = b.seat_id
JOIN v_flight_search v  ON v.flight_id = b.flight_id
"""

PNR_PARAM = Path(pattern=PNR_PATTERN, description="6 karakterlik PNR kodu, örn. TK19AB")
LAST_NAME_PARAM = Query(
    min_length=1,
    max_length=100,
    description="Yolcu soyadı. PNR ile birlikte kontrol edilir (büyük/küçük harf ve Türkçe karakter duyarsız).",
)

NOT_FOUND_MESSAGE = "Bu PNR koduna ait bilet bulunamadı."


def _query_bookings(where: str, params: tuple) -> list[Booking]:
    with db_manager.get_cursor(commit=False) as cursor:
        cursor.execute(f"{BOOKING_SELECT} {where};", params)
        columns = [c.name for c in cursor.description]
        rows = [dict(zip(columns, row)) for row in cursor.fetchall()]
    return [Booking(**row, pdf_url=_pdf_url(row["pnr_code"], row["passenger_last_name"])) for row in rows]


def _pdf_url(pnr: str, last_name: str) -> str:
    return f"{settings.api_prefix}/bookings/pnr/{pnr}/pdf?last_name={quote(last_name.strip())}"


def _booking_by_pnr(pnr: str) -> Booking | None:
    bookings = _query_bookings("WHERE b.pnr_code = %s", (pnr.upper(),))
    return bookings[0] if bookings else None


def _find_booking(pnr: str, last_name: str) -> Booking:
    booking = _booking_by_pnr(pnr)

    # Soyad yanlışsa da "bulunamadı" denir; böylece PNR'nin var olup olmadığı sızdırılmaz.
    # SQL'deki LOWER() Türkçe I/ı ayrımını yapamadığı için karşılaştırma burada tr_upper ile yapılır.
    if booking is None or tr_upper(last_name.strip()) != tr_upper(booking.passenger_last_name.strip()):
        raise api_error(404, "BOOKING_NOT_FOUND", NOT_FOUND_MESSAGE)
    return booking


def _client_key(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _find_booking_limited(request: Request, pnr: str, last_name: str) -> Booking:
    """
    PNR + soyad sorgusu, hatalı deneme sınırıyla. Aynı istemci kısa sürede çok fazla
    yanlış PNR/soyad denerse 429 döner; doğru sorgular sayılmaz.
    """
    key = _client_key(request)
    wait = pnr_attempt_limiter.retry_after(key)
    if wait is not None:
        raise api_error(
            429,
            "TOO_MANY_ATTEMPTS",
            f"Çok fazla hatalı deneme yapıldı. Lütfen {math.ceil(wait / 60)} dakika sonra tekrar deneyin.",
            headers={"Retry-After": str(wait)},
        )
    try:
        return _find_booking(pnr, last_name)
    except HTTPException as exc:
        if exc.status_code == 404:
            pnr_attempt_limiter.record_failure(key)
        raise


# --- Satın alma --------------------------------------------------------------

def _booking_conflict(seat_id: int, owner: str):
    """Satış neden olmadı? Kullanıcıya doğru mesajı verebilmek için koltuk tekrar okunur."""
    with db_manager.get_cursor(commit=False) as cursor:
        cursor.execute(
            """
            SELECT fs.status, fs.locked_by_session, (fs.locked_until > now()) AS lock_active,
                   (f.status IN ('SCHEDULED', 'DELAYED') AND f.departure_time > LOCALTIMESTAMP) AS flight_valid
            FROM flight_seats fs
            JOIN flights f ON f.id = fs.flight_id
            WHERE fs.id = %s;
            """,
            (seat_id,),
        )
        row = cursor.fetchone()

    if row is None:
        return api_error(404, "SEAT_NOT_FOUND", "Koltuk bulunamadı.")
    status, locked_by, lock_active, flight_valid = row
    if not flight_valid:
        return api_error(409, "FLIGHT_CANCELLED_OR_PAST", "İptal edilmiş veya kalkış zamanı geçmiş uçuşa bilet alınamaz.")
    if status == "BOOKED":
        return api_error(409, "ALREADY_BOOKED", "Bu koltuk başka bir yolcu tarafından satın alınmıştır.")
    if status == "LOCKED" and lock_active and locked_by != owner:
        return api_error(409, "LOCKED_BY_ANOTHER_USER", "Bu koltuk şu anda başka bir kullanıcı tarafından seçilmiş durumda.")
    return api_error(
        409,
        "SEAT_NOT_LOCKED",
        "Koltuk sizin adınıza tutulmuyor veya seçim süresi doldu. Lütfen koltuğu tekrar seçin.",
    )


@router.post(
    "/bookings",
    response_model=Booking,
    status_code=201,
    summary="Bileti satın al, PNR üret 🔒",
    responses={401: {"model": ErrorResponse}, 404: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def create_booking(
    body: BookingCreate,
    background_tasks: BackgroundTasks,
    user: User = Depends(get_current_user),
):
    """
    Önceden kilitlenmiş koltuğu satın alır. Fiyat (`base_price × price_multiplier`) ve PNR
    sunucuda, tek bir transaction içinde hesaplanır. Cevaptaki `pdf_url` ile bilet
    hemen indirilebilir.

    `.env`'de `SMTP_ENABLED=true` ise bilet PDF'i cevap döndükten sonra arka planda
    `passenger_email` adresine gönderilir. E-posta gönderilemese de bilet geçerli kalır.

    Koltuk giriş yapıldıktan sonra kilitlendiyse yalnızca `seat_id` yeterlidir. Giriş
    yapılmadan önce kilitlendiyse o kilidin `session_id` değeri de gönderilmelidir.

    Olası çakışma kodları (409): `SEAT_NOT_LOCKED`, `ALREADY_BOOKED`,
    `LOCKED_BY_ANOTHER_USER`, `FLIGHT_CANCELLED_OR_PAST`.
    """
    seat = lock_manager.get_seat(body.seat_id)
    if seat is None:
        raise api_error(404, "SEAT_NOT_FOUND", "Koltuk bulunamadı.")

    owner = user_lock_session(user)
    if (
        body.session_id
        and not body.session_id.startswith(USER_SESSION_PREFIX)
        and seat.locked_by_session == body.session_id
    ):
        owner = body.session_id  # giriş yapmadan önce seçilmiş koltuk

    result = lock_manager.confirm_seat_booking(
        seat_id=body.seat_id,
        session_id=owner,
        user_id=user.id,
        passenger_first_name=body.passenger_first_name,
        passenger_last_name=body.passenger_last_name,
        passenger_identity_number=body.passenger_identity_number,
        passenger_email=body.passenger_email,
        passenger_phone=body.passenger_phone,
    )

    if not result.success:
        if result.error_code == "LOCK_EXPIRED_OR_INVALID":
            raise _booking_conflict(body.seat_id, owner)
        logger.error("Bilet oluşturulamadı (koltuk %s): %s %s", body.seat_id, result.error_code, result.message)
        raise api_error(500, "BOOKING_FAILED", "Bilet oluşturulamadı, lütfen tekrar deneyiniz.")

    # Cevap kullanıcıya gittikten sonra çalışır; satın almayı yavaşlatmaz
    background_tasks.add_task(_email_ticket, result.pnr_code, body.passenger_email)
    return _booking_by_pnr(result.pnr_code)


def _email_ticket(pnr_code: str, recipient_email: str) -> None:
    """Bilet PDF'ini e-postayla gönderir (SMTP kapalıysa atlanır). Hiçbir hata dışarı taşmaz."""
    try:
        send_ticket_email_background(pnr_code=pnr_code, recipient_email=recipient_email, db_manager=db_manager)
    except Exception:
        logger.exception("Bilet e-postası gönderilemedi (PNR %s); bilet geçerli.", pnr_code)


# --- Biletlerim --------------------------------------------------------------

@router.get(
    "/bookings/my",
    response_model=list[Booking],
    summary="Biletlerim 🔒",
    responses={401: {"model": ErrorResponse}},
)
def my_bookings(user: User = Depends(get_current_user)):
    """Giriş yapan kullanıcının aldığı biletler (iptal edilenler dahil), en yenisi önce."""
    return _query_bookings("WHERE b.user_id = %s ORDER BY b.created_at DESC, b.id DESC", (user.id,))


# --- PNR ile sorgu, PDF, iptal -----------------------------------------------

@router.get(
    "/bookings/pnr/{pnr}",
    response_model=Booking,
    summary="PNR ile bilet sorgula",
    responses={404: {"model": ErrorResponse}, 429: {"model": ErrorResponse}},
)
def get_booking_by_pnr(request: Request, pnr: str = PNR_PARAM, last_name: str = LAST_NAME_PARAM):
    """
    Yolcunun kimlik numarası, e-posta ve telefonu cevapta yer almaz. Aynı istemciden
    kısa sürede çok fazla hatalı deneme gelirse `429 TOO_MANY_ATTEMPTS` döner.
    """
    return _find_booking_limited(request, pnr, last_name)


@router.get(
    "/bookings/pnr/{pnr}/pdf",
    summary="Bilet PDF'ini indir",
    response_class=Response,
    responses={
        200: {"content": {"application/pdf": {}}, "description": "Bilet PDF dosyası"},
        404: {"model": ErrorResponse},
        429: {"model": ErrorResponse},
    },
)
def download_ticket_pdf(request: Request, pnr: str = PNR_PARAM, last_name: str = LAST_NAME_PARAM):
    """PDF, `ticket_pdf` modülü ile üretilir. İptal edilmiş biletlerde PDF üzerinde iptal ibaresi yer alır."""
    booking = _find_booking_limited(request, pnr, last_name)

    ticket = TicketService.get_ticket_from_db(booking.pnr_code, db_manager=db_manager)
    if ticket is None:  # sorgu ile PDF arasında bilet silinmişse
        raise api_error(404, "BOOKING_NOT_FOUND", NOT_FOUND_MESSAGE)

    pdf_bytes = TicketService.issue_ticket_pdf_bytes(ticket)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="bilet_{booking.pnr_code}.pdf"'},
    )


@router.patch(
    "/bookings/pnr/{pnr}/cancel",
    response_model=Booking,
    summary="Bileti iptal et 🔒",
    responses={401: {"model": ErrorResponse}, 404: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def cancel_booking(pnr: str = PNR_PARAM, user: User = Depends(get_current_user)):
    """
    Bileti iptal eder ve koltuğu tekrar satışa açar. Yalnızca bileti alan kullanıcı
    (veya ADMIN) iptal edebilir. Kalkış saati geçmiş uçuşların biletleri iptal edilemez;
    havayolunun iptal ettiği uçuşların biletleri ise her zaman iptal edilebilir.

    Olası çakışma kodları (409): `ALREADY_CANCELLED`, `FLIGHT_DEPARTED`.
    """
    with db_manager.get_connection() as conn:
        with conn.cursor() as cursor:
            cursor.execute(
                """
                SELECT b.id, b.user_id, b.booking_status, b.seat_id, f.status,
                       (f.departure_time > LOCALTIMESTAMP) AS is_upcoming
                FROM bookings b
                JOIN flights f ON f.id = b.flight_id
                WHERE b.pnr_code = %s
                FOR UPDATE OF b;
                """,
                (pnr.upper(),),
            )
            row = cursor.fetchone()

            # Başkasının bileti de "bulunamadı" olarak döner (PNR'nin varlığı sızdırılmaz)
            if row is None or (row[1] != user.id and user.role != "ADMIN"):
                raise api_error(404, "BOOKING_NOT_FOUND", NOT_FOUND_MESSAGE)

            booking_id, _, booking_status, seat_id, flight_status, is_upcoming = row
            if booking_status == "CANCELLED":
                raise api_error(409, "ALREADY_CANCELLED", "Bu bilet zaten iptal edilmiş.")
            if flight_status == "COMPLETED" or (not is_upcoming and flight_status != "CANCELLED"):
                raise api_error(409, "FLIGHT_DEPARTED", "Kalkış saati geçmiş uçuşların biletleri iptal edilemez.")

            cursor.execute("UPDATE bookings SET booking_status = 'CANCELLED' WHERE id = %s;", (booking_id,))
            cursor.execute(
                """
                UPDATE flight_seats
                SET status = 'AVAILABLE', locked_by_session = NULL, locked_until = NULL, version = version + 1
                WHERE id = %s AND status = 'BOOKED';
                """,
                (seat_id,),
            )
        conn.commit()

    logger.info("Bilet iptal edildi: %s (kullanıcı %s)", pnr.upper(), user.id)
    return _booking_by_pnr(pnr)
