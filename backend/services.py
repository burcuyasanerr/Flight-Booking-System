"""
Paylaşılan servis nesneleri.

Backend kendi bağlantı havuzunu açmaz; `concurrency` modülündeki havuzu
(`db_manager`) kullanır. Böylece koltuk kilitleme, PDF bilet ve API sorguları
aynı havuzdan bağlantı alır.
"""

from backend.config import settings
from backend.rate_limit import FailedAttemptLimiter
from concurrency.db import db_manager
from concurrency.lock_manager import SeatLockManager

lock_manager = SeatLockManager(database_manager=db_manager)

# PNR + soyad sorgusundaki hatalı denemeler (istemci IP'si başına)
pnr_attempt_limiter = FailedAttemptLimiter(
    max_attempts=settings.pnr_max_failed_attempts,
    window_seconds=settings.pnr_attempt_window_minutes * 60,
)

__all__ = ["db_manager", "lock_manager", "pnr_attempt_limiter"]
