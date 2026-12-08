from typing import Optional

from fastapi import APIRouter, Body, Depends, Path, Query

from backend.auth import anonymous_session, get_optional_user, resolve_lock_owner
from backend.errors import api_error
from backend.schemas import ErrorResponse, LockRequest, LockResponse, ReleaseResponse, User
from backend.services import db_manager, lock_manager

router = APIRouter(tags=["Koltuk kilitleme"])

# SeatLockManager'ın döndürdüğü çakışma nedenlerinin HTTP karşılıkları
CONFLICT_STATUS = {
    "SEAT_NOT_FOUND": 404,
}


def _claim_anonymous_lock(seat_id: int, anonymous_id: str, owner: str) -> Optional[LockResponse]:
    """
    Giriş yapmadan önce bu oturumla tutulmuş geçerli bir kilit varsa, kilidi giriş yapan
    kullanıcıya devreder ve süresini yeniler. Böyle bir kilit yoksa None döner.
    Kullanıcının bu uçuşta zaten azami sayıda kilidi varsa 409 `MAX_LOCK_LIMIT_REACHED` verir.
    """
    duration = lock_manager.config.lock_duration_minutes
    limit = lock_manager.config.max_seats_per_session
    with db_manager.get_cursor(commit=True) as cursor:
        # Devredilecek kilidi satır kilidiyle tut; aynı anda iki istek aynı koltuğu devralamasın
        cursor.execute(
            """
            SELECT flight_id
            FROM flight_seats
            WHERE id = %s
              AND status = 'LOCKED'
              AND locked_by_session = %s
              AND locked_until > now()
            FOR UPDATE;
            """,
            (seat_id, anonymous_id),
        )
        held = cursor.fetchone()
        if held is None:
            return None

        cursor.execute(
            """
            SELECT COUNT(*)
            FROM flight_seats
            WHERE flight_id = %s
              AND locked_by_session = %s
              AND locked_until > now()
              AND id <> %s;
            """,
            (held[0], owner, seat_id),
        )
        if cursor.fetchone()[0] >= limit:
            raise api_error(
                409,
                "MAX_LOCK_LIMIT_REACHED",
                f"Bir oturumda en fazla {limit} koltuk kilitlenebilir.",
            )

        cursor.execute(
            """
            UPDATE flight_seats
            SET locked_by_session = %s,
                locked_until = now() + (%s || ' minutes')::interval,
                version = version + 1
            FROM flights f
            WHERE flight_seats.flight_id = f.id
              AND flight_seats.id = %s
              AND flight_seats.status = 'LOCKED'
              AND flight_seats.locked_by_session = %s
              AND flight_seats.locked_until > now()
              AND f.status IN ('SCHEDULED', 'DELAYED')
              AND f.departure_time > now()
            RETURNING flight_seats.version, flight_seats.locked_until;
            """,
            (owner, duration, seat_id, anonymous_id),
        )
        row = cursor.fetchone()

    if row is None:
        return None
    return LockResponse(
        seat_id=seat_id,
        session_id=owner,
        locked_until=row[1],
        version=row[0],
        message=f"Giriş öncesi seçilen koltuk hesabınıza aktarıldı ({duration} dk).",
    )


@router.post(
    "/seats/{seat_id}/lock",
    response_model=LockResponse,
    summary="Koltuğu geçici olarak tut",
    responses={401: {"model": ErrorResponse}, 404: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def lock_seat(
    seat_id: int = Path(gt=0),
    body: Optional[LockRequest] = Body(None),
    user: Optional[User] = Depends(get_optional_user),
):
    """
    Koltuğu `LOCK_DURATION_MINUTES` (varsayılan 10) dakika boyunca ayırır.
    Aynı sahip tekrar isterse süre uzatılır.

    **Kilidin sahibi:** `Authorization: Bearer <token>` gönderilirse giriş yapan kullanıcı
    (cevaptaki `session_id` = `user:<id>`), gönderilmezse gövdedeki `session_id`.
    Token ile birlikte giriş öncesi kullanılan `session_id` de gönderilirse, o oturumla
    tutulmuş kilit kullanıcıya devredilir.

    Olası çakışma kodları (409): `ALREADY_BOOKED`, `LOCKED_BY_ANOTHER_USER`,
    `VERSION_MISMATCH_RACE_CONDITION`, `FLIGHT_CANCELLED_OR_PAST`, `MAX_LOCK_LIMIT_REACHED`.
    """
    body = body or LockRequest()
    owner = resolve_lock_owner(user, body.session_id)

    anonymous_id = anonymous_session(body.session_id)
    if user is not None and anonymous_id:
        claimed = _claim_anonymous_lock(seat_id, anonymous_id, owner)
        if claimed:
            return claimed
    if body.expected_version is not None:
        result = lock_manager.lock_seat_optimistic(seat_id, owner, body.expected_version)
    else:
        result = lock_manager.lock_seat_pessimistic(seat_id, owner)

    if not result.success:
        code = result.conflict_reason or "LOCK_FAILED"
        raise api_error(CONFLICT_STATUS.get(code, 409), code, result.message)

    return LockResponse(
        seat_id=seat_id,
        session_id=owner,
        locked_until=result.locked_until,
        version=result.new_version,
        message=result.message,
    )


@router.delete(
    "/seats/{seat_id}/lock",
    response_model=ReleaseResponse,
    summary="Koltuğu bırak",
    responses={401: {"model": ErrorResponse}, 404: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def release_seat(
    seat_id: int = Path(gt=0),
    session_id: Optional[str] = Query(
        None, min_length=1, max_length=100, description="Giriş yapılmadıysa kilidi alan oturum"
    ),
    user: Optional[User] = Depends(get_optional_user),
):
    """
    Yalnızca kilidi alan kullanıcı (veya giriş yapılmadıysa oturum) koltuğu bırakabilir.
    Giriş yapmış kullanıcı, giriş öncesi `session_id` ile tuttuğu koltuğu da bırakabilir.
    """
    owner = resolve_lock_owner(user, session_id)
    result = lock_manager.release_seat_lock(seat_id, owner)

    anonymous_id = anonymous_session(session_id)
    if not result.success and user is not None and anonymous_id:
        result = lock_manager.release_seat_lock(seat_id, anonymous_id)
    if not result.success:
        # Neden başarısız olduğunu ayırt etmek için koltuk yalnızca bu durumda sorgulanır
        if lock_manager.get_seat(seat_id) is None:
            raise api_error(404, "SEAT_NOT_FOUND", "Koltuk bulunamadı.")
        raise api_error(409, "LOCK_NOT_OWNED", result.message)

    return ReleaseResponse(seat_id=seat_id, message=result.message)
