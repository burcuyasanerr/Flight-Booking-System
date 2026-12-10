"""
Flight Ticket Purchasing System - Optional Ticket Email Sender Unit Tests
"""

from datetime import datetime, timedelta
from decimal import Decimal
import smtplib
import unittest
from unittest.mock import MagicMock, patch

from ticket_pdf.email_sender import (
    SMTPConfig,
    build_ticket_email_message,
    send_ticket_email_background,
    send_ticket_pdf_email,
)
from ticket_pdf.models import CabinClass
from ticket_pdf.service import TicketService


def _sample_ticket():
    dep = datetime.now() + timedelta(days=5)
    arr = dep + timedelta(hours=1, minutes=15)
    return TicketService.create_ticket(
        passenger_name="Ayşe",
        passenger_surname="Işık",
        flight_number="TK-2101",
        airline_name="Türk Hava Yolları",
        origin_code="IST",
        origin_name="İstanbul (İstanbul Havalimanı)",
        destination_code="ESB",
        destination_name="Ankara (Esenboğa Havalimanı)",
        departure_time=dep,
        arrival_time=arr,
        seat_number="1A",
        cabin_class=CabinClass.BUSINESS,
        baggage_allowance="20 Kg Bagaj + 8 Kg Kabin",
        total_price=Decimal("2175.00"),
        pnr_code="TK19AB",
    )


class TestTicketEmailSender(unittest.TestCase):
    def test_disabled_or_unconfigured_smtp_returns_false_without_raising(self):
        ticket = _sample_ticket()
        disabled = SMTPConfig(enabled=False, host="smtp.example.com", sender="a@b.com")
        self.assertFalse(send_ticket_pdf_email(ticket, "ayse@example.com", pdf_bytes=b"%PDF-1.4", config=disabled))

        missing_password = SMTPConfig(enabled=True, host="smtp.example.com", user="u@b.com", password="", sender="u@b.com")
        self.assertFalse(send_ticket_pdf_email(ticket, "ayse@example.com", pdf_bytes=b"%PDF-1.4", config=missing_password))

    def test_build_ticket_email_message_attaches_pdf_and_turkish_content(self):
        ticket = _sample_ticket()
        msg = build_ticket_email_message(
            ticket=ticket,
            recipient_email="ayse@example.com",
            sender_email="noreply@team19.local",
            pdf_bytes=b"%PDF-fake-bytes",
        )
        self.assertIn("TK19AB", msg["Subject"])
        self.assertIn("TK-2101", msg["Subject"])
        self.assertEqual(msg["To"], "ayse@example.com")

        attachments = list(msg.iter_attachments())
        self.assertEqual(len(attachments), 1)
        self.assertEqual(attachments[0].get_filename(), "bilet_TK19AB.pdf")
        self.assertEqual(attachments[0].get_content_type(), "application/pdf")
        self.assertEqual(attachments[0].get_payload(decode=True), b"%PDF-fake-bytes")

    @patch("ticket_pdf.email_sender.smtplib.SMTP")
    def test_send_ticket_pdf_email_starttls_success(self, mock_smtp_cls):
        mock_server = MagicMock()
        mock_smtp_cls.return_value.__enter__.return_value = mock_server

        ticket = _sample_ticket()
        cfg = SMTPConfig(
            enabled=True,
            host="smtp.example.com",
            port=587,
            user="sender@example.com",
            password="super-secret-password",
            sender="sender@example.com",
            use_tls=True,
            use_ssl=False,
        )
        ok = send_ticket_pdf_email(ticket, "ayse@example.com", pdf_bytes=b"%PDF-1.4", config=cfg)
        self.assertTrue(ok)
        mock_server.starttls.assert_called_once()
        mock_server.login.assert_called_once_with("sender@example.com", "super-secret-password")
        mock_server.send_message.assert_called_once()

    @patch("ticket_pdf.email_sender.smtplib.SMTP")
    def test_smtp_failure_returns_false_without_raising(self, mock_smtp_cls):
        mock_smtp_cls.side_effect = smtplib.SMTPException("connection failed")

        ticket = _sample_ticket()
        cfg = SMTPConfig(
            enabled=True,
            host="smtp.example.com",
            port=587,
            user="sender@example.com",
            password="secret",
            sender="sender@example.com",
        )
        ok = send_ticket_pdf_email(ticket, "ayse@example.com", pdf_bytes=b"%PDF-1.4", config=cfg)
        self.assertFalse(ok)

    @patch("ticket_pdf.email_sender.send_ticket_pdf_email", return_value=True)
    @patch("ticket_pdf.email_sender.TicketService.get_ticket_from_db")
    def test_background_helper_fetches_ticket_and_handles_missing_safely(self, mock_get_ticket, mock_send):
        ticket = _sample_ticket()
        mock_get_ticket.return_value = ticket
        cfg = SMTPConfig(
            enabled=True,
            host="smtp.example.com",
            port=587,
            user="sender@example.com",
            password="secret",
            sender="sender@example.com",
        )
        self.assertTrue(send_ticket_email_background("TK19AB", "ayse@example.com", config=cfg))
        mock_send.assert_called_once()

        mock_get_ticket.return_value = None
        self.assertFalse(send_ticket_email_background("ZZZZZZ", "ayse@example.com", config=cfg))

        mock_get_ticket.side_effect = RuntimeError("db error")
        self.assertFalse(send_ticket_email_background("TK19AB", "ayse@example.com", config=cfg))


if __name__ == "__main__":
    unittest.main()
