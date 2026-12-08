"""
Backend ayarları.

Veritabanı bilgileri (DB_HOST, DB_NAME, DB_USER, DB_PASSWORD ...) proje
kökündeki `.env` dosyasından `concurrency.config` tarafından okunur; burada
yalnızca backend'e özgü ayarlar tutulur.
"""

from dataclasses import dataclass, field
import os
from pathlib import Path

try:
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
except ImportError:  # python-dotenv kurulu değilse ortam değişkenleri kullanılır
    pass


# HS256 için en az 32 karakter olmalı
DEV_JWT_SECRET = "gelistirme-icin-gizli-anahtar-lutfen-degistirin"
# .env.example'daki yer tutucu; kopyalanıp değiştirilmezse uyarı verilir
EXAMPLE_JWT_SECRET = "buraya-en-az-32-karakterlik-rastgele-bir-deger-yazin"
JWT_SECRET_MIN_LENGTH = 32


def _split(value: str) -> list[str]:
    return [item.strip() for item in value.split(",") if item.strip()]


def _bool(value: str) -> bool:
    return value.strip().lower() in ("1", "true", "yes", "on")


@dataclass(frozen=True)
class Settings:
    api_prefix: str = "/api"
    host: str = os.getenv("API_HOST", "127.0.0.1")
    port: int = int(os.getenv("API_PORT", "5000"))
    # Vite geliştirme sunucusu varsayılan olarak 5173 portunda çalışır
    cors_origins: list[str] = field(
        default_factory=lambda: _split(
            os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
        )
    )
    # Süresi dolan koltuk kilitlerini arka planda temizleyen iş parçacığı
    lock_cleaner_enabled: bool = _bool(os.getenv("LOCK_CLEANER_ENABLED", "true"))
    # Giriş token'ı (JWT). Gerçek ortamda JWT_SECRET mutlaka .env'de değiştirilmeli.
    # .env'de "JWT_SECRET=" boş bırakılırsa da geliştirme anahtarına düşülür
    jwt_secret: str = os.getenv("JWT_SECRET", "").strip() or DEV_JWT_SECRET
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = int(os.getenv("JWT_EXPIRE_MINUTES", "120"))
    # PNR sorgusu: aynı istemciden bu süre içinde bu kadar hatalı denemeden sonra geçici engel
    pnr_max_failed_attempts: int = int(os.getenv("PNR_MAX_FAILED_ATTEMPTS", "5"))
    pnr_attempt_window_minutes: int = int(os.getenv("PNR_ATTEMPT_WINDOW_MINUTES", "15"))


settings = Settings()
