from datetime import datetime, timedelta, timezone

import jwt
import pytest

from backend.config import settings
from backend.tests.conftest import AHMET

NEW_USER = {
    "first_name": "Ayşe",
    "last_name": "Demir",
    "email": "Ayse.Demir@Example.com",
    "password": "Sifre1234",
    "phone": "+905551234567",
}


def test_login_with_seed_user(client):
    response = client.post("/api/auth/login", json=AHMET)
    assert response.status_code == 200
    body = response.json()
    assert body["token_type"] == "bearer"
    assert body["expires_in"] == settings.jwt_expire_minutes * 60
    assert body["user"]["email"] == "ahmet.yilmaz@example.com"
    assert body["user"]["role"] == "USER"
    assert "password_hash" not in body["user"]


def test_login_is_case_insensitive_for_email(client):
    response = client.post("/api/auth/login", json={"email": "AHMET.Yilmaz@example.com", "password": "Test1234!"})
    assert response.status_code == 200


@pytest.mark.parametrize(
    "credentials",
    [
        {"email": "ahmet.yilmaz@example.com", "password": "yanlis-sifre"},
        {"email": "olmayan@example.com", "password": "Test1234!"},
    ],
    ids=["wrong-password", "unknown-email"],
)
def test_login_failures_look_the_same(client, credentials):
    response = client.post("/api/auth/login", json=credentials)
    assert response.status_code == 401
    assert response.json()["detail"]["code"] == "INVALID_CREDENTIALS"
    assert response.headers["www-authenticate"] == "Bearer"


@pytest.mark.usefixtures("fresh_db")
def test_register_then_me(client):
    response = client.post("/api/auth/register", json=NEW_USER)
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["user"]["email"] == "ayse.demir@example.com"  # küçük harfe çevrilir
    assert body["user"]["role"] == "USER"

    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {body['access_token']}"})
    assert me.status_code == 200
    assert me.json()["first_name"] == "Ayşe"

    # Kayıtlı şifreyle giriş yapılabilmeli
    login = client.post("/api/auth/login", json={"email": "ayse.demir@example.com", "password": "Sifre1234"})
    assert login.status_code == 200


@pytest.mark.usefixtures("fresh_db")
def test_register_duplicate_email(client):
    duplicate = {**NEW_USER, "email": "AHMET.YILMAZ@example.com"}
    response = client.post("/api/auth/register", json=duplicate)
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "EMAIL_ALREADY_EXISTS"


@pytest.mark.parametrize(
    "changes, field",
    [
        ({"email": "gecersiz-eposta"}, "email"),
        ({"password": "kisa1"}, "password"),
        ({"password": "sadeceharf"}, "password"),
        ({"password": "12345678"}, "password"),
        ({"first_name": "   "}, "first_name"),
        ({"phone": "abc"}, "phone"),
    ],
)
def test_register_validation(client, changes, field):
    response = client.post("/api/auth/register", json={**NEW_USER, **changes})
    assert response.status_code == 422
    assert response.json()["detail"]["errors"][0]["field"] == field


def test_validation_message_is_turkish(client):
    rule = client.post("/api/auth/register", json={**NEW_USER, "password": "sadeceharf"}).json()["detail"]
    assert rule["message"] == "Şifre en az bir harf ve bir rakam içermeli"

    field = client.post("/api/auth/register", json={**NEW_USER, "email": "olmaz"}).json()["detail"]
    assert field["message"] == "Geçersiz veya eksik alan: E-posta"

    many = client.post("/api/auth/register", json={"email": "olmaz"}).json()["detail"]
    assert many["message"].startswith("Geçersiz veya eksik alanlar: ")
    assert "Ad" in many["message"] and "Şifre" in many["message"]


@pytest.mark.usefixtures("fresh_db")
def test_password_whitespace_is_kept(client):
    """Şifre kırpılmamalı: kayıtta yazılan şifreyle giriş yapılabilmeli."""
    user = {**NEW_USER, "first_name": "  Ayşe  ", "email": "  bosluk@example.com ", "password": " Sifre1234 "}
    response = client.post("/api/auth/register", json=user)
    assert response.status_code == 201, response.text
    assert response.json()["user"]["first_name"] == "Ayşe"
    assert response.json()["user"]["email"] == "bosluk@example.com"

    assert client.post("/api/auth/login", json={"email": "bosluk@example.com", "password": " Sifre1234 "}).status_code == 200
    assert client.post("/api/auth/login", json={"email": "bosluk@example.com", "password": "Sifre1234"}).status_code == 401


@pytest.mark.usefixtures("fresh_db")
@pytest.mark.parametrize("phone", ["", "   ", None])
def test_register_with_empty_phone(client, phone):
    response = client.post("/api/auth/register", json={**NEW_USER, "phone": phone})
    assert response.status_code == 201, response.text
    assert response.json()["user"]["phone"] is None


@pytest.mark.parametrize("value", ["", "   "])
def test_blank_jwt_secret_falls_back_to_dev_key(monkeypatch, value):
    import importlib

    import backend.config as config

    monkeypatch.setenv("JWT_SECRET", value)
    try:
        assert importlib.reload(config).settings.jwt_secret == config.DEV_JWT_SECRET
    finally:
        monkeypatch.undo()
        importlib.reload(config)


def test_me_requires_token(client):
    response = client.get("/api/auth/me")
    assert response.status_code == 401
    assert response.json()["detail"]["code"] == "NOT_AUTHENTICATED"


def test_me_with_ahmet(client, ahmet):
    response = client.get("/api/auth/me", headers=ahmet)
    assert response.status_code == 200
    assert response.json()["last_name"] == "Yılmaz"


def test_expired_and_forged_tokens(client):
    past = datetime.now(timezone.utc) - timedelta(hours=1)
    expired = jwt.encode({"sub": "1", "exp": past}, settings.jwt_secret, algorithm="HS256")
    response = client.get("/api/auth/me", headers={"Authorization": f"Bearer {expired}"})
    assert response.status_code == 401
    assert response.json()["detail"]["code"] == "TOKEN_EXPIRED"

    future = datetime.now(timezone.utc) + timedelta(hours=1)
    forged = jwt.encode({"sub": "2", "exp": future}, "baska-bir-gizli-anahtar-en-az-32-karakter", algorithm="HS256")
    response = client.get("/api/auth/me", headers={"Authorization": f"Bearer {forged}"})
    assert response.status_code == 401
    assert response.json()["detail"]["code"] == "INVALID_TOKEN"

    missing_user = jwt.encode({"sub": "9999", "exp": future}, settings.jwt_secret, algorithm="HS256")
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {missing_user}"}).status_code == 401
