"""
Ortak hata yapısı.

Tüm hatalar aynı biçimde döner, böylece frontend tek bir yerde işleyebilir:

    {"detail": {"code": "FLIGHT_NOT_FOUND", "message": "Uçuş bulunamadı."}}
"""

import logging
from typing import Optional

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
import psycopg2
from psycopg2.pool import PoolError

logger = logging.getLogger(__name__)


def api_error(status_code: int, code: str, message: str, headers: Optional[dict] = None) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"code": code, "message": message}, headers=headers)


def _error_response(status_code: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status_code, content={"detail": {"code": code, "message": message}})


# 422 mesajında kullanıcıya gösterilen Türkçe alan adları. `errors[].field` İngilizce
# (API'deki adıyla) kalır; frontend hangi input'un hatalı olduğunu ondan bulur.
FIELD_LABELS = {
    "from": "Kalkış havalimanı",
    "to": "Varış havalimanı",
    "from_city": "Kalkış şehri",
    "to_city": "Varış şehri",
    "date": "Tarih",
    "start": "Başlangıç tarihi",
    "days": "Gün sayısı",
    "first_name": "Ad",
    "last_name": "Soyad",
    "email": "E-posta",
    "password": "Şifre",
    "phone": "Telefon",
    "seat_id": "Koltuk",
    "session_id": "Oturum",
    "expected_version": "Koltuk sürümü",
    "passenger_first_name": "Yolcu adı",
    "passenger_last_name": "Yolcu soyadı",
    "passenger_identity_number": "TC kimlik / pasaport no",
    "passenger_email": "Yolcu e-postası",
    "passenger_phone": "Yolcu telefonu",
    "pnr": "PNR kodu",
    "flight_id": "Uçuş",
    "body": "İstek gövdesi",
}


def _validation_message(errors: list[dict], raw_errors: list[dict]) -> str:
    # Kendi yazdığımız Türkçe kural mesajı (örn. "Şifre en az bir harf ve bir rakam içermeli") varsa o gösterilir
    for raw in raw_errors:
        if raw.get("type") == "value_error":
            return str(raw.get("msg", "")).removeprefix("Value error, ")

    labels = list(dict.fromkeys(FIELD_LABELS.get(e["field"], e["field"]) for e in errors))
    prefix = "Geçersiz veya eksik alan" if len(labels) == 1 else "Geçersiz veya eksik alanlar"
    return f"{prefix}: {', '.join(labels)}"


def _field_name(loc: tuple) -> str:
    # ("query", "from") -> "from", ("body", "session_id") -> "session_id", ("body",) -> "body"
    if not loc:
        return "request"
    parts = [str(p) for p in loc if p not in ("query", "path", "body", "header")]
    return ".".join(parts) or str(loc[-1])


def register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, exc: RequestValidationError):
        # FastAPI'nin varsayılan 422 cevabı bir liste döner; diğer hatalarla aynı biçime getirilir.
        raw_errors = exc.errors()
        errors = [{"field": _field_name(tuple(e.get("loc", ()))), "message": e.get("msg", "")} for e in raw_errors]
        return JSONResponse(
            status_code=422,
            content={
                "detail": {
                    "code": "VALIDATION_ERROR",
                    "message": _validation_message(errors, raw_errors),
                    "errors": errors,
                }
            },
        )

    @app.exception_handler(PoolError)
    async def pool_exhausted(_: Request, exc: PoolError):
        logger.warning("Bağlantı havuzu dolu: %s", exc)
        return _error_response(503, "SERVER_BUSY", "Sunucu şu anda yoğun, lütfen tekrar deneyiniz.")

    @app.exception_handler(psycopg2.OperationalError)
    async def database_unavailable(_: Request, exc: psycopg2.OperationalError):
        logger.error("Veritabanına bağlanılamadı: %s", exc)
        return _error_response(503, "DATABASE_UNAVAILABLE", "Veritabanına bağlanılamadı.")

    @app.exception_handler(psycopg2.Error)
    async def database_error(_: Request, exc: psycopg2.Error):
        # Ayrıntı yalnızca sunucu loguna yazılır, istemciye SQL hatası gösterilmez
        logger.exception("Veritabanı hatası: %s", exc)
        return _error_response(500, "DATABASE_ERROR", "Beklenmeyen bir veritabanı hatası oluştu.")

    @app.exception_handler(Exception)
    async def unexpected_error(_: Request, exc: Exception):
        # Yakalanmayan her hata da ortak JSON biçiminde döner (düz metin "Internal Server Error" yerine)
        logger.exception("Beklenmeyen hata: %s", exc)
        return _error_response(500, "INTERNAL_ERROR", "Beklenmeyen bir hata oluştu, lütfen tekrar deneyiniz.")
