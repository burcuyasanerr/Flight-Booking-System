"""
Hatalı deneme sınırlayıcı.

PNR + soyad sorgusunda aynı istemciden (IP adresi) belirli bir süre içinde çok
fazla hatalı deneme gelirse istekler geçici olarak reddedilir. Böylece 6 karakterlik
PNR kodları ve soyadlar deneme-yanılma ile taranamaz.

Sayaçlar sunucunun belleğinde tutulur: sunucu yeniden başlatılınca sıfırlanır ve
birden fazla sunucu süreci çalışıyorsa her biri kendi sayacını tutar. Bu prototip
için yeterlidir; gerçek ortamda Redis gibi ortak bir depo kullanılır.
"""

from collections import defaultdict, deque
import math
import threading
import time
from typing import Callable, Optional


class FailedAttemptLimiter:
    def __init__(self, max_attempts: int, window_seconds: int, clock: Callable[[], float] = time.monotonic):
        self.max_attempts = max_attempts
        self.window_seconds = window_seconds
        self._clock = clock
        self._failures: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def _prune(self, key: str, now: float) -> deque[float]:
        failures = self._failures[key]
        while failures and now - failures[0] >= self.window_seconds:
            failures.popleft()
        if not failures:
            del self._failures[key]
        return failures

    def retry_after(self, key: str) -> Optional[int]:
        """İstemci engelliyse kaç saniye sonra tekrar deneyebileceğini, değilse None döner."""
        if self.max_attempts <= 0:  # 0 veya negatif: sınır kapalı
            return None
        with self._lock:
            now = self._clock()
            failures = self._prune(key, now)
            if len(failures) < self.max_attempts:
                return None
            return max(1, math.ceil(failures[0] + self.window_seconds - now))

    def record_failure(self, key: str) -> None:
        with self._lock:
            now = self._clock()
            self._prune(key, now)
            self._failures[key].append(now)

    def reset(self) -> None:
        with self._lock:
            self._failures.clear()
