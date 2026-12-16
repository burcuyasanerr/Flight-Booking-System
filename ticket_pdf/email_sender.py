"""
Flight Ticket Purchasing System - Optional Ticket PDF Email Sender
Satın alınan biletin PDF çıktısını FastAPI BackgroundTasks ile arka planda
e-posta olarak göndermek için isteğe bağlı yardımcı modül.

Tüm SMTP bilgileri (özellikle şifre) yalnızca `.env` / ortam değişkenlerinden okunur.
E-posta gönderimi başarısız olsa veya SMTP yapılandırılmamış olsa bile hiçbir
istisna fırlatmaz; böylece satın alma işlemi ve bilet geçerliliği etkilenmez.

Backend entegrasyon örneği (`backend/routers/bookings.py` içinde):
    from fastapi import BackgroundTasks
    from ticket_pdf.email_sender import send_ticket_email_background

    # create_booking(..., background_tasks: BackgroundTasks):
    background_tasks.add_task(
        send_ticket_email_background,
        pnr_code=result.pnr_code,
        recipient_email=body.passenger_email,
        db_manager=db_manager,
    )
"""

from dataclasses import dataclass
from email.message import EmailMessage
from html import escape as html_escape
import logging
import os
from pathlib import Path
import smtplib
from typing import Optional

from ticket_pdf.models import FlightTicket, format_price_tr
from ticket_pdf.service import TicketService

logger = logging.getLogger(__name__)


def _load_dotenv_if_available() -> None:
    try:
        from dotenv import load_dotenv

        root_env = Path(__file__).resolve().parent.parent / ".env"
        if root_env.exists():
            load_dotenv(root_env)
        else:
            load_dotenv()
    except ImportError:
        pass


def _parse_bool(value: str, default: bool = False) -> bool:
    if not value:
        return default
    return value.strip().lower() in ("1", "true", "yes", "on")


@dataclass(frozen=True)
class SMTPConfig:
    """Ortam değişkenlerinden (.env) okunan SMTP ayarları."""

    enabled: bool = False
    host: str = ""
    port: int = 587
    user: str = ""
    password: str = ""
    sender: str = ""
    use_tls: bool = True
    use_ssl: bool = False
    timeout_seconds: int = 10

    @classmethod
    def from_env(cls) -> "SMTPConfig":
        _load_dotenv_if_available()
        user = os.getenv("SMTP_USER", "").strip()
        sender = os.getenv("SMTP_FROM", "").strip() or user
        return cls(
            enabled=_parse_bool(os.getenv("SMTP_ENABLED", ""), default=False),
            host=os.getenv("SMTP_HOST", "").strip(),
            port=int(os.getenv("SMTP_PORT", "587")),
            user=user,
            password=os.getenv("SMTP_PASSWORD", ""),
            sender=sender,
            use_tls=_parse_bool(os.getenv("SMTP_USE_TLS", "true"), default=True),
            use_ssl=_parse_bool(os.getenv("SMTP_USE_SSL", "false"), default=False),
            timeout_seconds=int(os.getenv("SMTP_TIMEOUT_SECONDS", "10")),
        )

    @property
    def is_configured(self) -> bool:
        return bool(self.enabled and self.host and self.sender and (not self.user or self.password))


def build_ticket_email_message(
    ticket: FlightTicket,
    recipient_email: str,
    sender_email: str,
    pdf_bytes: Optional[bytes] = None,
) -> EmailMessage:
    """Yolcu için PDF ekli e-posta mesajını oluşturur."""
    attachment_bytes = pdf_bytes if pdf_bytes is not None else TicketService.issue_ticket_pdf_bytes(ticket)
    pnr = ticket.ticket.pnr_code
    dep_str = ticket.flight.departure_datetime.strftime("%d.%m.%Y %H:%M")
    arr_str = ticket.flight.arrival_datetime.strftime("%d.%m.%Y %H:%M")
    price_str = format_price_tr(ticket.ticket.total_price, ticket.ticket.currency)

    msg = EmailMessage()
    msg["Subject"] = f"Uçuş Biletiniz Hazır - PNR: {pnr} ({ticket.flight.flight_number})"
    msg["From"] = sender_email
    msg["To"] = recipient_email.strip()

    plain_body = (
        f"Sayın {ticket.passenger.full_name},\n\n"
        f"Uçuş biletiniz başarıyla düzenlenmiştir. Elektronik biletiniz ekte PDF olarak yer almaktadır.\n\n"
        f"PNR Kodu: {pnr}\n"
        f"Havayolu: {ticket.flight.airline_name}\n"
        f"Uçuş No: {ticket.flight.flight_number}\n"
        f"Güzergâh: {ticket.flight.origin_code} -> {ticket.flight.destination_code}\n"
        f"Kalkış: {dep_str}\n"
        f"Varış: {arr_str}\n"
        f"Koltuk: {ticket.ticket.seat_number} ({ticket.ticket.cabin_class.display_name})\n"
        f"Bagaj Hakkı: {ticket.ticket.baggage_allowance}\n"
        f"Toplam Tutar: {price_str}\n\n"
        f"İyi uçuşlar dileriz."
    )
    msg.set_content(plain_body, subtype="plain", charset="utf-8")

    html_body = (
        "<html><body style='font-family: Arial, sans-serif; color: #1e293b;'>"
        f"<h2 style='color: #0b192c;'>Uçuş Biletiniz Hazır (PNR: {html_escape(pnr)})</h2>"
        f"<p>Sayın <strong>{html_escape(ticket.passenger.full_name)}</strong>,</p>"
        "<p>Rezervasyonunuz onaylanmıştır. Biniş kartı ve biletiniz ekteki PDF dosyasında yer almaktadır.</p>"
        "<table style='border-collapse: collapse; margin: 12px 0;'>"
        f"<tr><td style='padding: 4px 12px 4px 0;'><strong>Havayolu:</strong></td><td>{html_escape(ticket.flight.airline_name)}</td></tr>"
        f"<tr><td style='padding: 4px 12px 4px 0;'><strong>Uçuş:</strong></td><td>{html_escape(ticket.flight.flight_number)}</td></tr>"
        f"<tr><td style='padding: 4px 12px 4px 0;'><strong>Güzergâh:</strong></td><td>{html_escape(ticket.flight.origin_code)} &rarr; {html_escape(ticket.flight.destination_code)}</td></tr>"
        f"<tr><td style='padding: 4px 12px 4px 0;'><strong>Kalkış / Varış:</strong></td><td>{dep_str} / {arr_str}</td></tr>"
        f"<tr><td style='padding: 4px 12px 4px 0;'><strong>Koltuk:</strong></td><td>{html_escape(ticket.ticket.seat_number)} ({html_escape(ticket.ticket.cabin_class.display_name)})</td></tr>"
        f"<tr><td style='padding: 4px 12px 4px 0;'><strong>Bagaj:</strong></td><td>{html_escape(ticket.ticket.baggage_allowance)}</td></tr>"
        f"<tr><td style='padding: 4px 12px 4px 0;'><strong>Toplam Tutar:</strong></td><td>{html_escape(price_str)}</td></tr>"
        "</table>"
        "<p>İyi uçuşlar dileriz.</p>"
        "</body></html>"
    )
    msg.add_alternative(html_body, subtype="html", charset="utf-8")

    msg.add_attachment(
        attachment_bytes,
        maintype="application",
        subtype="pdf",
        filename=f"bilet_{pnr}.pdf",
    )
    return msg


def send_ticket_pdf_email(
    ticket: FlightTicket,
    recipient_email: str,
    pdf_bytes: Optional[bytes] = None,
    config: Optional[SMTPConfig] = None,
) -> bool:
    """
    Hazır FlightTicket nesnesinin PDF çıktısını SMTP üzerinden gönderir.
    Hata durumunda exception fırlatmaz; False döner ve loglar.
    """
    cfg = config or SMTPConfig.from_env()
    if not cfg.enabled:
        logger.info("SMTP devre dışı (SMTP_ENABLED=false); PNR %s için e-posta atlandı.", ticket.ticket.pnr_code)
        return False
    if not cfg.is_configured:
        logger.warning("SMTP ayarları eksik; PNR %s için e-posta gönderilemedi.", ticket.ticket.pnr_code)
        return False
    if not recipient_email or "@" not in recipient_email:
        logger.warning("Geçersiz alıcı e-postası; PNR %s için e-posta gönderilemedi.", ticket.ticket.pnr_code)
        return False

    try:
        message = build_ticket_email_message(
            ticket=ticket,
            recipient_email=recipient_email,
            sender_email=cfg.sender,
            pdf_bytes=pdf_bytes,
        )

        if cfg.use_ssl:
            with smtplib.SMTP_SSL(cfg.host, cfg.port, timeout=cfg.timeout_seconds) as server:
                if cfg.user and cfg.password:
                    server.login(cfg.user, cfg.password)
                server.send_message(message)
        else:
            with smtplib.SMTP(cfg.host, cfg.port, timeout=cfg.timeout_seconds) as server:
                if cfg.use_tls:
                    server.starttls()
                if cfg.user and cfg.password:
                    server.login(cfg.user, cfg.password)
                server.send_message(message)

        logger.info("Bilet PDF e-postası gönderildi (PNR: %s -> %s).", ticket.ticket.pnr_code, recipient_email)
        return True
    except Exception as exc:
        logger.warning("Bilet PDF e-postası gönderilemedi (PNR: %s): %s", ticket.ticket.pnr_code, exc)
        return False


def send_ticket_email_background(
    pnr_code: str,
    recipient_email: str,
    last_name: Optional[str] = None,
    db_manager=None,
    config: Optional[SMTPConfig] = None,
) -> bool:
    """
    FastAPI BackgroundTasks ile arka planda çalıştırılmak üzere tasarlanmış yardımcı.
    Veritabanından bileti çeker, PDF'i üretir ve e-posta gönderir; hiçbir durumda hata fırlatmaz.
    """
    cfg = config or SMTPConfig.from_env()
    if not cfg.enabled or not cfg.is_configured:
        logger.info("SMTP etkin veya yapılandırılmış değil; PNR %s arka plan e-postası atlandı.", pnr_code)
        return False

    try:
        ticket = TicketService.get_ticket_from_db(pnr_code, last_name=last_name, db_manager=db_manager)
        if ticket is None:
            logger.warning("E-posta gönderimi için PNR bulunamadı: %s", pnr_code)
            return False
        return send_ticket_pdf_email(ticket=ticket, recipient_email=recipient_email, config=cfg)
    except Exception as exc:
        logger.warning("Arka plan bilet e-postası görevi başarısız oldu (PNR: %s): %s", pnr_code, exc)
        return False
