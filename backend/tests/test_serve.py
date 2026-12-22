"""Canlı ortam başlatıcısının testleri (backend/serve.py)."""

import psycopg2

from backend.serve import database_url_to_env, init_database
from backend.services import db_manager
from backend.tests.conftest import ADMIN, AHMET


def _connect():
    cfg = db_manager.config
    return psycopg2.connect(host=cfg.host, port=cfg.port, user=cfg.user, password=cfg.password, dbname=cfg.dbname)


def test_database_url_ayristirilir():
    env = database_url_to_env("postgresql://team:p%40ss@db-host/skywings?sslmode=require")
    assert env == {
        "DB_HOST": "db-host",
        "DB_PORT": "5432",
        "DB_NAME": "skywings",
        "DB_USER": "team",
        "DB_PASSWORD": "p@ss",
        "PGSSLMODE": "require",
    }


def test_dolu_veritabanina_dokunulmaz(client):
    """schema.sql tabloları sildiği için her yeniden başlatmada çalışırsa satılan biletler kaybolur."""
    conn = _connect()
    try:
        with conn.cursor() as cursor:
            cursor.execute("SELECT COUNT(*) FROM flights;")
            before = cursor.fetchone()
        conn.rollback()
        assert init_database(conn) is False
        with conn.cursor() as cursor:
            cursor.execute("SELECT COUNT(*) FROM flights;")
            assert cursor.fetchone() == before
    finally:
        conn.close()
    # Yerel/test kurulumunda hazır hesaplar aynen çalışmaya devam eder
    for account in (AHMET, ADMIN):
        assert client.post("/api/auth/login", json=account).status_code == 200
