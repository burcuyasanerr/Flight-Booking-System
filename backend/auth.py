"""
Kimlik doğrulama yardımcıları.

- Şifreler bcrypt ile hash'lenir (seed.sql'deki `$2a$10$...` hash'leri de doğrulanır).
- Girişte bir JWT (HS256) verilir; istemci bunu `Authorization: Bearer <token>`
  başlığıyla gönderir.
- `get_current_user` giriş zorunlu uç noktalarda, `get_optional_user` girişin
  isteğe bağlı olduğu uç noktalarda (koltuk kilitleme) kullanılır.
"""

from datetime import datetime, timedelta, timezone
import logging
from typing import Optional

import bcrypt
from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import jwt

from backend.config import DEV_JWT_SECRET, EXAMPLE_JWT_SECRET, JWT_SECRET_MIN_LENGTH, settings
from backend.errors import api_error
from backend.schemas import User
from backend.services import db_manager

logger = logging.getLogger(__name__)

if settings.jwt_secret == DEV_JWT_SECRET:
    logger.warning("JWT_SECRET ayarlanmamış, geliştirme anahtarı kullanılıyor. Gerçek ortamda .env'de değiştirin.")
elif settings.jwt_secret == EXAMPLE_JWT_SECRET:
    logger.warning("JWT_SECRET hâlâ .env.example'daki örnek değer. Rastgele bir anahtarla değiştirin.")
elif len(settings.jwt_secret) < JWT_SECRET_MIN_LENGTH:
    logger.warning("JWT_SECRET çok kısa (%d karakter), en az %d karakter olmalı.", len(settings.jwt_secret), JWT_SECRET_MIN_LENGTH)

USER_COLUMNS = "id, first_name, last_name, email, phone, role, created_at"

# Giriş yapan kullanıcıların koltuk kilitleri bu önekle tutulur (örn. "user:7").
# İstemcinin ürettiği session_id bu önekle başlayamaz; böylece başkasının kilidi taklit edilemez.
USER_SESSION_PREFIX = "user:"

# E-posta yanlışken de bcrypt çalışsın diye kullanılan sahte hash (yanıt süresinden
# e-postanın kayıtlı olup olmadığı anlaşılmasın).
BCRYPT_ROUNDS = 12
_DUMMY_HASH = bcrypt.hashpw(b"dummy-password", bcrypt.gensalt(rounds=BCRYPT_ROUNDS))

_bearer = HTTPBearer(
    auto_error=False,
    description="`/api/auth/login` cevabındaki `access_token` değeri",
)


# --- Şifre -------------------------------------------------------------------

def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=BCRYPT_ROUNDS)).decode("ascii")


def verify_password(password: str, password_hash: Optional[str]) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), (password_hash or _DUMMY_HASH.decode()).encode("ascii"))
    except ValueError:  # bozuk hash veya 72 bayttan uzun şifre
        return False


# --- Token -------------------------------------------------------------------

def create_access_token(user: User) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user.id),
        "role": user.role,
        "iat": now,
        "exp": now + timedelta(minutes=settings.jwt_expire_minutes),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def _decode_token(token: str) -> int:
    try:
        payload = jwt.decode(
            token,
            settings.jwt_secret,
            algorithms=[settings.jwt_algorithm],
            options={"require": ["sub", "exp"]},
        )
        return int(payload["sub"])
    except jwt.ExpiredSignatureError:
        raise _unauthorized("TOKEN_EXPIRED", "Oturumunuzun süresi doldu, lütfen tekrar giriş yapın.")
    except (jwt.InvalidTokenError, ValueError):
        raise _unauthorized("INVALID_TOKEN", "Geçersiz oturum bilgisi, lütfen tekrar giriş yapın.")


def _unauthorized(code: str, message: str):
    return api_error(401, code, message, headers={"WWW-Authenticate": "Bearer"})


# --- Kullanıcı sorguları -----------------------------------------------------

def _row_to_user(cursor, row) -> User:
    columns = [c.name for c in cursor.description]
    return User(**dict(zip(columns, row)))


def get_user_by_id(user_id: int) -> Optional[User]:
    with db_manager.get_cursor(commit=False) as cursor:
        cursor.execute(f"SELECT {USER_COLUMNS} FROM users WHERE id = %s;", (user_id,))
        row = cursor.fetchone()
        return _row_to_user(cursor, row) if row else None


def authenticate(email: str, password: str) -> Optional[User]:
    with db_manager.get_cursor(commit=False) as cursor:
        cursor.execute(
            f"SELECT {USER_COLUMNS}, password_hash FROM users WHERE LOWER(email) = LOWER(%s);",
            (email.strip(),),
        )
        row = cursor.fetchone()
        user = _row_to_user(cursor, row[:-1]) if row else None
        password_hash = row[-1] if row else None

    if not verify_password(password, password_hash) or user is None:
        return None
    return user


# --- FastAPI bağımlılıkları --------------------------------------------------

def get_optional_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer),
) -> Optional[User]:
    """Token yoksa None döner; token gönderilmiş ama geçersizse 401 verir."""
    if credentials is None:
        return None
    user = get_user_by_id(_decode_token(credentials.credentials))
    if user is None:  # token geçerli ama kullanıcı silinmiş
        raise _unauthorized("INVALID_TOKEN", "Geçersiz oturum bilgisi, lütfen tekrar giriş yapın.")
    return user


def get_current_user(user: Optional[User] = Depends(get_optional_user)) -> User:
    if user is None:
        raise _unauthorized("NOT_AUTHENTICATED", "Bu işlem için giriş yapmalısınız.")
    return user


# --- Koltuk kilidi sahibi ----------------------------------------------------

def user_lock_session(user: User) -> str:
    return f"{USER_SESSION_PREFIX}{user.id}"


def anonymous_session(session_id: Optional[str]) -> Optional[str]:
    """İstemcinin ürettiği (giriş öncesi) oturum kimliği; boşsa veya 'user:' ile başlıyorsa None."""
    session_id = session_id.strip() if session_id else None
    if not session_id or session_id.startswith(USER_SESSION_PREFIX):
        return None
    return session_id


def resolve_lock_owner(user: Optional[User], session_id: Optional[str]) -> str:
    """
    Kilidin kime ait olacağını belirler: giriş yapılmışsa kullanıcı, yapılmamışsa
    istemcinin ürettiği session_id.
    """
    session_id = session_id.strip() if session_id else None
    if user is not None:
        return user_lock_session(user)
    if not session_id:
        raise api_error(422, "SESSION_REQUIRED", "Giriş yapın veya bir session_id gönderin.")
    if session_id.startswith(USER_SESSION_PREFIX):
        raise api_error(422, "INVALID_SESSION_ID", f"session_id '{USER_SESSION_PREFIX}' ile başlayamaz.")
    return session_id
