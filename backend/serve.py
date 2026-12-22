"""
Canlı ortam (Render) başlatıcısı: `python -m backend.serve`

Yerel geliştirmede kullanılmaz; orada `python -m backend` yeterlidir. Farkları:

- Veritabanı adresini tek parça `DATABASE_URL` değişkeninden okur.
- Veritabanı boşsa schema.sql + seed.sql ile kurar. Tablolar varsa hiçbir şeye dokunmaz.
- Derlenmiş arayüzü (frontend/dist) API ile aynı adresten sunar, böylece CORS gerekmez.
"""

import logging
import os
from pathlib import Path
import secrets

import psycopg2
from psycopg2.extensions import parse_dsn

logger = logging.getLogger("backend.serve")

ROOT = Path(__file__).resolve().parent.parent
DATABASE_DIR = ROOT / "database"
FRONTEND_DIST = ROOT / "frontend" / "dist"
ADMIN_EMAIL = "admin@team19.com"
# Aynı anda iki süreç başlarsa kurulumu yalnızca biri yapsın diye kullanılan kilit numarası
INIT_LOCK_ID = 31719

DSN_TO_ENV = {
    "host": "DB_HOST",
    "port": "DB_PORT",
    "dbname": "DB_NAME",
    "user": "DB_USER",
    "password": "DB_PASSWORD",
    "sslmode": "PGSSLMODE",
}


def database_url_to_env(url: str) -> dict[str, str]:
    """postgresql://kullanici:sifre@sunucu/ad adresini projenin kullandığı DB_* değişkenlerine çevirir."""
    dsn = parse_dsn(url)
    env = {DSN_TO_ENV[key]: value for key, value in dsn.items() if key in DSN_TO_ENV}
    env.setdefault("DB_PORT", "5432")
    return env


def init_database(conn) -> bool:
    """
    Tablolar yoksa kurar ve True döner; varsa hiçbir şey yapmaz.

    Hepsi tek transaction'dır: yarıda hata olursa geriye yarım kalmış tablo kalmaz.
    """
    with conn, conn.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(%s);", (INIT_LOCK_ID,))
        # schema.sql önce tabloları sildiği için dolu bir veritabanında asla çalıştırılmamalı
        cursor.execute("SELECT to_regclass('public.flights') IS NOT NULL;")
        if cursor.fetchone()[0]:
            return False

        for name in ("schema.sql", "seed.sql"):
            cursor.execute((DATABASE_DIR / name).read_text(encoding="utf-8"))

        # seed.sql'deki admin şifresi herkese açık repoda yazıyor; canlıda geçerli olmamalı
        from backend.auth import hash_password

        password = os.getenv("ADMIN_PASSWORD") or secrets.token_urlsafe(24)
        cursor.execute(
            "UPDATE users SET password_hash = %s WHERE email = %s;",
            (hash_password(password), ADMIN_EMAIL),
        )
        return True


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

    # Ayarlar import anında okunduğu için ortam değişkenleri backend.main'den önce hazırlanır
    if os.getenv("DATABASE_URL"):
        os.environ.update(database_url_to_env(os.environ["DATABASE_URL"]))
    # Uçuş saatleri Türkiye saatiyle tutulur; sunucu UTC'de olsa da bağlantılar bu dilimi kullanır
    os.environ.setdefault("PGTZ", "Europe/Istanbul")

    from backend.config import DEV_JWT_SECRET, settings
    from concurrency.config import DEFAULT_DB_CONFIG as db

    if settings.jwt_secret == DEV_JWT_SECRET:
        raise SystemExit("JWT_SECRET ayarlanmadan canlı sunucu başlatılmaz.")

    conn = psycopg2.connect(
        host=db.host, port=db.port, dbname=db.dbname, user=db.user, password=db.password, connect_timeout=15
    )
    try:
        created = init_database(conn)
    finally:
        conn.close()
    logger.info("Veritabanı kuruldu." if created else "Veritabanı zaten kurulu, dokunulmadı.")

    from fastapi.staticfiles import StaticFiles
    import uvicorn

    from backend.main import app

    if FRONTEND_DIST.is_dir():
        # En sona eklenir; /api ve /docs adresleri önceliklidir
        app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True), name="frontend")

    uvicorn.run(
        app,
        host="0.0.0.0",
        port=int(os.getenv("PORT", "10000")),
        # Render isteği kendi vekil sunucusundan geçirir; PNR deneme sınırı ziyaretçinin IP'siyle çalışsın
        proxy_headers=True,
        forwarded_allow_ips="*",
    )


if __name__ == "__main__":
    main()
