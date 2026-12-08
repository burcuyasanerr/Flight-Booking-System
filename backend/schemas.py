"""
API'nin istek ve cevap modelleri.

Alan adları veritabanındaki kolonlar ve `v_flight_search` view'ı ile aynıdır;
frontend'deki `mock.js` de aynı yapıyı kullanır.
"""

from datetime import date as date_type, datetime
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

FlightStatus = Literal["SCHEDULED", "DELAYED", "CANCELLED", "COMPLETED"]
SeatStatus = Literal["AVAILABLE", "LOCKED", "BOOKED"]
SeatClass = Literal["BUSINESS", "ECONOMY"]
UserRole = Literal["USER", "ADMIN"]

# Veritabanındaki CHECK kuralı ile aynı
EMAIL_PATTERN = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"
PHONE_PATTERN = r"^\+?[0-9 ()-]{10,20}$"


def _strip(value):
    return value.strip() if isinstance(value, str) else value


def _blank_to_none(value):
    """Boş veya yalnızca boşluk içeren metni 'gönderilmemiş' (None) sayar."""
    value = _strip(value)
    return None if value == "" else value


class ErrorDetail(BaseModel):
    code: str = Field(examples=["FLIGHT_NOT_FOUND"])
    message: str = Field(examples=["Uçuş bulunamadı."])


class ErrorResponse(BaseModel):
    detail: ErrorDetail


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    database: bool


class Airport(BaseModel):
    id: int
    iata_code: str = Field(examples=["IST"])
    name: str = Field(examples=["İstanbul Havalimanı"])
    city: str = Field(examples=["İstanbul"])
    latitude: float
    longitude: float


class Flight(BaseModel):
    flight_id: int
    flight_number: str = Field(examples=["TK-2101"])
    departure_time: datetime
    arrival_time: datetime
    duration_minutes: int = Field(examples=[75], description="Uçuş süresi (dakika)")
    base_price: float = Field(examples=[1450.0])
    status: FlightStatus
    airline_code: str = Field(examples=["TK"])
    airline_name: str = Field(examples=["Türk Hava Yolları"])
    checked_baggage_kg: int = Field(examples=[20], description="Uçak altı bagaj hakkı (kg)")
    cabin_baggage_kg: int = Field(examples=[8], description="Kabin bagajı hakkı (kg)")
    departure_code: str
    departure_city: str
    departure_airport: str
    departure_lat: float
    departure_lng: float
    arrival_code: str
    arrival_city: str
    arrival_airport: str
    arrival_lat: float
    arrival_lng: float
    available_seats: int


class Route(BaseModel):
    """Haritada çizilecek rota: önümüzdeki günlerde en az bir uçuşu olan kalkış-varış çifti."""

    departure_code: str = Field(examples=["IST"])
    departure_city: str
    departure_lat: float
    departure_lng: float
    arrival_code: str = Field(examples=["ESB"])
    arrival_city: str
    arrival_lat: float
    arrival_lng: float
    flight_count: int = Field(description="Bu rotada kalkışı henüz geçmemiş uçuş sayısı")
    min_price: float = Field(description="Bu rotadaki en düşük taban fiyat (\"... TL'den başlayan\")")


class DailyPrice(BaseModel):
    """Tarih şeridi için bir günün en düşük fiyatı. O gün uçuş yoksa min_price null olur."""

    date: date_type = Field(examples=["2026-12-15"])
    flight_count: int
    min_price: Optional[float] = Field(examples=[1450.0])


class Seat(BaseModel):
    id: int
    seat_number: str = Field(examples=["1A"])
    seat_class: SeatClass
    price_multiplier: float = Field(examples=[1.5])
    status: SeatStatus
    version: int = Field(description="Optimistic locking için koltuğun güncel sürümü")
    locked_by_me: bool = Field(
        default=False,
        description="Koltuğu isteği yapan kullanıcı/oturum mu kilitledi? (sayfa yenilenince seçimi geri yüklemek için)",
    )
    locked_until: Optional[datetime] = Field(
        default=None,
        description="Yalnızca locked_by_me true ise dolu: kilidin biteceği an (geri sayım için)",
    )


class LockRequest(BaseModel):
    session_id: Optional[str] = Field(
        default=None,
        min_length=1,
        max_length=100,
        description=(
            "Giriş yapılmadıysa koltuğu tutan oturum (istemci üretir, örn. UUID). "
            "Giriş yapılmışsa kilit kullanıcıya bağlanır; bu oturumla giriş yapmadan önce "
            "tutulmuş bir kilit varsa kullanıcıya devredilir."
        ),
        examples=["3f1c9e2a-7b4d-4c1e-9a77-1d2b3c4d5e6f"],
    )
    expected_version: Optional[int] = Field(
        default=None,
        ge=1,
        description=(
            "Verilirse optimistic locking kullanılır: koltuk bu sürümden sonra değiştiyse "
            "istek reddedilir. Verilmezse pessimistic locking (SELECT ... FOR UPDATE) kullanılır."
        ),
    )

    @field_validator("session_id", mode="before")
    @classmethod
    def blank_session(cls, value):
        return _blank_to_none(value)


class LockResponse(BaseModel):
    seat_id: int
    session_id: str
    locked_until: datetime
    version: int
    message: str


class ReleaseResponse(BaseModel):
    seat_id: int
    message: str


class Booking(BaseModel):
    pnr_code: str = Field(examples=["TK19AB"])
    booking_status: Literal["CONFIRMED", "CANCELLED"]
    passenger_first_name: str
    passenger_last_name: str
    flight_id: int
    flight_number: str
    flight_status: FlightStatus
    airline_code: str = Field(examples=["TK"])
    airline_name: str = Field(examples=["Türk Hava Yolları"])
    departure_code: str
    departure_city: str
    departure_time: datetime
    arrival_code: str
    arrival_city: str
    arrival_time: datetime
    seat_number: str
    seat_class: SeatClass
    total_price: float
    created_at: datetime
    pdf_url: str = Field(
        description="Bilet PDF'inin indirme adresi (soyad dahil), örn. /api/bookings/pnr/TK19AB/pdf?last_name=Y%C4%B1lmaz",
    )


class BookingCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    seat_id: int = Field(gt=0, description="Önceden kilitlenmiş (POST /api/seats/{id}/lock) koltuk")
    session_id: Optional[str] = Field(
        default=None,
        min_length=1,
        max_length=100,
        description=(
            "Koltuk giriş yapılmadan önce kilitlendiyse o kilidin session_id değeri. "
            "Giriş yaptıktan sonra kilitlendiyse gerekmez."
        ),
    )

    @field_validator("session_id", mode="before")
    @classmethod
    def blank_session(cls, value):
        return _blank_to_none(value)
    passenger_first_name: str = Field(min_length=1, max_length=100, examples=["Ahmet"])
    passenger_last_name: str = Field(min_length=1, max_length=100, examples=["Yılmaz"])
    passenger_identity_number: str = Field(
        pattern=r"^[A-Za-z0-9]{5,20}$",
        description="TC kimlik veya pasaport numarası",
        examples=["12345678901"],
    )
    passenger_email: str = Field(max_length=150, pattern=EMAIL_PATTERN, examples=["ahmet.yilmaz@example.com"])
    passenger_phone: str = Field(pattern=PHONE_PATTERN, examples=["+905551112233"])


# --- Kimlik doğrulama --------------------------------------------------------

class User(BaseModel):
    id: int
    first_name: str
    last_name: str
    email: str
    phone: Optional[str] = None
    role: UserRole
    created_at: datetime


class RegisterRequest(BaseModel):
    # Şifre bilerek kırpılmaz: girişte de olduğu gibi karşılaştırılır.
    first_name: str = Field(min_length=1, max_length=100, examples=["Ayşe"])
    last_name: str = Field(min_length=1, max_length=100, examples=["Demir"])
    email: str = Field(max_length=150, pattern=EMAIL_PATTERN, examples=["ayse.demir@example.com"])
    password: str = Field(min_length=8, description="En az 8 karakter, en az bir harf ve bir rakam", examples=["Sifre1234"])
    phone: Optional[str] = Field(default=None, pattern=PHONE_PATTERN, examples=["+905551234567"])

    @field_validator("first_name", "last_name", "email", mode="before")
    @classmethod
    def strip_text(cls, value):
        return _strip(value)

    @field_validator("phone", mode="before")
    @classmethod
    def blank_phone(cls, value):
        return _blank_to_none(value)

    @field_validator("email")
    @classmethod
    def lower_email(cls, value: str) -> str:
        return value.lower()

    @field_validator("password")
    @classmethod
    def password_rules(cls, value: str) -> str:
        if len(value.encode("utf-8")) > 72:  # bcrypt sınırı
            raise ValueError("Şifre en fazla 72 bayt olabilir")
        if not any(ch.isalpha() for ch in value) or not any(ch.isdigit() for ch in value):
            raise ValueError("Şifre en az bir harf ve bir rakam içermeli")
        return value


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=150, examples=["ahmet.yilmaz@example.com"])
    password: str = Field(min_length=1, max_length=200, examples=["Test1234!"])


class AuthResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int = Field(description="Token'ın geçerlilik süresi (saniye)")
    user: User
