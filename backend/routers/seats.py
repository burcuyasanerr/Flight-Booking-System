from typing import Optional

from fastapi import APIRouter, Body, Depends, Path, Query

from backend.auth import get_optional_user, resolve_lock_owner
from backend.errors import api_error
from backend.schemas import ErrorResponse, LockRequest, LockResponse, ReleaseResponse, User
from backend.services import lock_manager

router = APIRouter(tags=["Koltuk kilitleme"])

# SeatLockManager'ın döndürdüğü çakışma nedenlerinin HTTP karşılıkları
CONFLICT_STATUS = {
    "SEAT_NOT_FOUND": 404,
}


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

    Olası çakışma kodları (409): `ALREADY_BOOKED`, `LOCKED_BY_ANOTHER_USER`,
    `VERSION_MISMATCH_RACE_CONDITION`, `FLIGHT_CANCELLED_OR_PAST`, `MAX_LOCK_LIMIT_REACHED`.
    """
    body = body or LockRequest()
    owner = resolve_lock_owner(user, body.session_id)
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
    """Yalnızca kilidi alan kullanıcı (veya giriş yapılmadıysa oturum) koltuğu bırakabilir."""
    owner = resolve_lock_owner(user, session_id)
    result = lock_manager.release_seat_lock(seat_id, owner)
    if not result.success:
        # Neden başarısız olduğunu ayırt etmek için koltuk yalnızca bu durumda sorgulanır
        if lock_manager.get_seat(seat_id) is None:
            raise api_error(404, "SEAT_NOT_FOUND", "Koltuk bulunamadı.")
        raise api_error(409, "LOCK_NOT_OWNED", result.message)

    return ReleaseResponse(seat_id=seat_id, message=result.message)
