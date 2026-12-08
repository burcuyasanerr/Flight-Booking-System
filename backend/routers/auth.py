from fastapi import APIRouter, Depends
from psycopg2 import errors as pg_errors

from backend.auth import USER_COLUMNS, authenticate, create_access_token, get_current_user, hash_password
from backend.config import settings
from backend.errors import api_error
from backend.schemas import AuthResponse, ErrorResponse, LoginRequest, RegisterRequest, User
from backend.services import db_manager

router = APIRouter(tags=["Kimlik doğrulama"])


def _auth_response(user: User) -> AuthResponse:
    return AuthResponse(
        access_token=create_access_token(user),
        expires_in=settings.jwt_expire_minutes * 60,
        user=user,
    )


@router.post(
    "/auth/register",
    response_model=AuthResponse,
    status_code=201,
    summary="Kayıt ol",
    responses={409: {"model": ErrorResponse}},
)
def register(body: RegisterRequest):
    """Yeni kullanıcı oluşturur ve doğrudan giriş yapmış sayar (cevapta token döner)."""
    query = f"""
    INSERT INTO users (first_name, last_name, email, password_hash, phone, role)
    VALUES (%s, %s, %s, %s, %s, 'USER')
    RETURNING {USER_COLUMNS};
    """
    try:
        with db_manager.get_cursor(commit=True) as cursor:
            cursor.execute(
                query,
                (body.first_name, body.last_name, body.email, hash_password(body.password), body.phone),
            )
            columns = [c.name for c in cursor.description]
            user = User(**dict(zip(columns, cursor.fetchone())))
    except pg_errors.UniqueViolation:
        raise api_error(409, "EMAIL_ALREADY_EXISTS", "Bu e-posta adresiyle kayıtlı bir hesap zaten var.")
    except pg_errors.CheckViolation:
        raise api_error(422, "VALIDATION_ERROR", "Geçersiz e-posta adresi.")

    return _auth_response(user)


@router.post(
    "/auth/login",
    response_model=AuthResponse,
    summary="Giriş yap",
    responses={401: {"model": ErrorResponse}},
)
def login(body: LoginRequest):
    """Dönen `access_token`, sonraki isteklerde `Authorization: Bearer <token>` başlığıyla gönderilir."""
    user = authenticate(body.email, body.password)
    if user is None:
        raise api_error(
            401,
            "INVALID_CREDENTIALS",
            "E-posta veya şifre hatalı.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return _auth_response(user)


@router.get(
    "/auth/me",
    response_model=User,
    summary="Giriş yapan kullanıcının bilgileri",
    responses={401: {"model": ErrorResponse}},
)
def me(user: User = Depends(get_current_user)):
    return user
