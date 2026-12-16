"""
Flight Ticket Purchasing System - Ticket & PNR Unit Tests
Madde 27: İptal edilmiş bilet, özel karakter (<), Türkçe harf (i/ı),
50+ karakterli isim ve PDF metin doğrulama testleri.
"""

from contextlib import contextmanager
from datetime import datetime, timedelta
from decimal import Decimal
import os
from pathlib import Path
import unittest
import fitz  # PyMuPDF ile PDF içerik doğrulama
import psycopg2

from ticket_pdf.models import (
    CabinClass,
    FlightInfo,
    FlightTicket,
    Passenger,
    TicketDetails,
    TicketStatus,
    tr_upper,
)
from ticket_pdf.pdf_generator import generate_ticket_pdf, generate_ticket_pdf_bytes
from ticket_pdf.pnr import (
    SAFE_PNR_ALPHABET,
    generate_deterministic_pnr,
    generate_pnr,
    generate_unique_pnrs,
    validate_pnr,
)
from ticket_pdf.service import TicketService


class TestPNRGenerator(unittest.TestCase):
    """PNR üretim ve doğrulama testleri"""

    def test_generate_pnr_default(self):
        pnr = generate_pnr()
        self.assertEqual(len(pnr), 6)
        self.assertTrue(validate_pnr(pnr))
        for ch in pnr:
            self.assertIn(ch, SAFE_PNR_ALPHABET)

    def test_validate_pnr_strict_six_chars(self):
        self.assertTrue(validate_pnr("TK19AB"))
        self.assertTrue(validate_pnr("A1B2C3"))
        self.assertFalse(validate_pnr("123"))        # Çok kısa
        self.assertFalse(validate_pnr("TOOLONG99"))  # Çok uzun (Madde 20: Tam 6 olmalı)
        self.assertFalse(validate_pnr("TK-123"))     # Geçersiz karakter

    def test_generate_unique_pnrs(self):
        count = 100
        pnrs = generate_unique_pnrs(count=count, length=6)
        self.assertEqual(len(pnrs), count)
        for pnr in pnrs:
            self.assertTrue(validate_pnr(pnr))

    def test_deterministic_pnr_test_only(self):
        pnr1 = generate_deterministic_pnr("TK-2101", "1A", "BURCU YASANER")
        pnr2 = generate_deterministic_pnr("TK-2101", "1A", "BURCU YASANER")
        self.assertEqual(pnr1, pnr2)
        self.assertEqual(len(pnr1), 6)


class TestModelsAndTurkishCharacters(unittest.TestCase):
    """Veri modelleri ve Türkçe karakter testleri"""

    def test_turkish_uppercase_conversion(self):
        """Madde 19: i -> İ, ı -> I dönüşümü kontrolü"""
        self.assertEqual(tr_upper("Emine Şirin"), "EMİNE ŞİRİN")
        self.assertEqual(tr_upper("ahmet çetin yıldırım"), "AHMET ÇETİN YILDIRIM")
        p = Passenger(first_name="Emine", last_name="Şirin")
        self.assertEqual(p.full_name, "EMİNE ŞİRİN")
        self.assertEqual(p.stub_name, "ŞİRİN / EMİNE")

    def test_passenger_name_limits_db_aligned(self):
        """Madde 20: 100 karaktere kadar isim ve 1 harfli isimler geçerli olmalıdır"""
        long_name = "A" * 90
        p = Passenger(first_name=long_name, last_name="Test")
        self.assertEqual(len(p.first_name), 90)

        single_char = Passenger(first_name="A", last_name="B")
        self.assertEqual(single_char.full_name, "A B")

    def test_unknown_cabin_class_raises_value_error(self):
        """Madde 24: Tanınmayan kabin sınıfı ValueError fırlatmalıdır"""
        with self.assertRaises(ValueError):
            TicketService.create_ticket(
                passenger_name="Ahmet",
                passenger_surname="Yılmaz",
                flight_number="TK-2101",
                origin_code="IST",
                origin_name="İstanbul",
                destination_code="ESB",
                destination_name="Ankara",
                departure_time=datetime.now(),
                arrival_time=datetime.now() + timedelta(hours=1),
                seat_number="1A",
                total_price=1500,
                cabin_class="SUPER_LUXURY",  # Tanımsız sınıf
            )


class TestPDFGenerationAdvanced(unittest.TestCase):
    """Madde 5, 18, 27: PDF oluşturma ve içerik denetleme testleri"""

    def setUp(self):
        self.test_output = Path(__file__).parent / "temp_advanced_ticket.pdf"
        self.addCleanup(self._cleanup_temp_file)

    def _cleanup_temp_file(self):
        if self.test_output.exists():
            try:
                self.test_output.unlink()
            except Exception:
                pass

    def test_xml_characters_in_passenger_name(self):
        """Madde 5 & 27: İsim içinde < veya > olduğunda PDF hata vermeden üretilmeli"""
        ticket = TicketService.create_ticket(
            passenger_name="Ay<se",
            passenger_surname="O>zlem",
            flight_number="TK-2101",
            origin_code="IST",
            origin_name="İstanbul Havalimanı",
            destination_code="ESB",
            destination_name="Esenboğa Havalimanı",
            departure_time=datetime.now() + timedelta(days=2),
            arrival_time=datetime.now() + timedelta(days=2, hours=1),
            seat_number="2B",
            total_price=Decimal("1850.00"),
        )
        pdf_path = generate_ticket_pdf(ticket, self.test_output)
        self.assertTrue(Path(pdf_path).exists())

        # PDF içindeki metni kontrol et
        doc = fitz.open(pdf_path)
        page_text = doc[0].get_text()
        self.assertIn("AY<SE", page_text)
        self.assertIn("TK-2101", page_text)

    def test_cancelled_ticket_pdf_layout(self):
        """Madde 18 & 27: İptal edilen bilette iptal başlığı ve ibareleri yer almalı"""
        ticket = TicketService.create_ticket(
            passenger_name="Mehmet",
            passenger_surname="Demir",
            flight_number="TK-2101",
            origin_code="IST",
            origin_name="İstanbul Havalimanı",
            destination_code="ESB",
            destination_name="Esenboğa Havalimanı",
            departure_time=datetime.now() + timedelta(days=2),
            arrival_time=datetime.now() + timedelta(days=2, hours=1),
            seat_number="3C",
            total_price=Decimal("1450.00"),
            ticket_status=TicketStatus.CANCELLED,
        )
        pdf_bytes = generate_ticket_pdf_bytes(ticket)
        doc = fitz.open(stream=pdf_bytes, filetype="pdf")
        page_text = doc[0].get_text()

        self.assertIn("İPTAL EDİLMİŞTİR", page_text)
        self.assertNotIn("Fatura Durumu: Düzenlendi", page_text)

    def test_long_name_and_text_extraction(self):
        """Madde 27: Uzun isimli bilet metin denetimi"""
        ticket = TicketService.create_ticket(
            passenger_name="Fatma Zehra Nuray",
            passenger_surname="Karaosmanoğlulları",
            flight_number="TK-2101",
            origin_code="IST",
            origin_name="İstanbul Havalimanı",
            destination_code="ESB",
            destination_name="Esenboğa Havalimanı",
            departure_time=datetime.now() + timedelta(days=1),
            arrival_time=datetime.now() + timedelta(days=1, hours=1),
            seat_number="10D",
            total_price=Decimal("1200.00"),
        )
        pdf_path = generate_ticket_pdf(ticket, self.test_output)
        doc = fitz.open(pdf_path)
        page_text = doc[0].get_text()

        self.assertIn("FATMA ZEHRA NURAY", page_text)
        self.assertIn("KARAOSMANOĞLULLARI", page_text)
        self.assertIn("1.200,00 TL", page_text)


class _FakeCursor:
    def __init__(self, row):
        self._row = row
        self.executed_query = ""

    def execute(self, query, params=None):
        self.executed_query = query

    def fetchone(self):
        return self._row


class _FakeDBManager:
    def __init__(self, row):
        self.cursor = _FakeCursor(row)

    @contextmanager
    def get_cursor(self, commit=False):
        yield self.cursor


class TestTicketDatabaseMappingAndSurname(unittest.TestCase):
    """Havayolu/bagaj eşlemesi ve Türkçe soyadı doğrulaması birim testleri"""

    def _sample_db_row(self, last_name="Işık", airline="Pegasus", checked_kg=15, cabin_kg=8):
        dep = datetime.now() + timedelta(days=3)
        arr = dep + timedelta(hours=1, minutes=10)
        return (
            "PC99XY",
            "CONFIRMED",
            Decimal("1200.00"),
            datetime.now(),
            "Ayşe",
            last_name,
            "12345678901",
            "ayse@example.com",
            "+905551234567",
            "12B",
            "ECONOMY",
            "PC-1820",
            dep,
            arr,
            airline,
            checked_kg,
            cabin_kg,
            "SAW",
            "İstanbul",
            "Sabiha Gökçen Havalimanı",
            "ADB",
            "İzmir",
            "Adnan Menderes Havalimanı",
        )

    def test_turkish_surname_matching_is_case_insensitive(self):
        fake_db = _FakeDBManager(self._sample_db_row(last_name="Işık"))
        for variant in ("Işık", "IŞIK", "ışık", " Işık "):
            ticket = TicketService.get_ticket_from_db("PC99XY", last_name=variant, db_manager=fake_db)
            self.assertIsNotNone(ticket, f"Soyadı varyantı eşleşmeli: {variant}")

        self.assertIsNone(TicketService.get_ticket_from_db("PC99XY", last_name="Kaya", db_manager=fake_db))
        self.assertIsNone(TicketService.get_ticket_from_db("PC99XY", last_name="", db_manager=fake_db))
        self.assertIn("JOIN airlines", fake_db.cursor.executed_query)

    def test_airline_and_baggage_come_from_db_query(self):
        from ticket_pdf.service import _format_airport_display

        self.assertEqual(_format_airport_display("İstanbul", "İstanbul Havalimanı"), "İstanbul Havalimanı")
        self.assertEqual(_format_airport_display("Ankara", "Ankara Esenboğa Havalimanı"), "Ankara Esenboğa Havalimanı")
        self.assertEqual(
            _format_airport_display("Adana", "Çukurova Uluslararası Havalimanı"),
            "Adana (Çukurova Uluslararası Havalimanı)",
        )

        fake_db = _FakeDBManager(self._sample_db_row(airline="Pegasus", checked_kg=15, cabin_kg=8))
        ticket = TicketService.get_ticket_from_db("PC99XY", last_name="IŞIK", db_manager=fake_db)
        self.assertIsNotNone(ticket)
        self.assertEqual(ticket.flight.airline_name, "Pegasus")
        self.assertEqual(ticket.ticket.baggage_allowance, "15 Kg Bagaj + 8 Kg Kabin")
        self.assertEqual(ticket.flight.origin_name, "İstanbul (Sabiha Gökçen Havalimanı)")


class TestTicketFromTestDB(unittest.TestCase):
    """Ayrı flight_booking_test veritabanında TK19AB PDF ve Türkçe soyadı doğrulaması"""

    test_db_name = os.environ.get("TEST_DB_NAME", "flight_booking_test")
    db_mgr = None
    is_db_connected = False

    @classmethod
    def setUpClass(cls):
        from concurrency.config import DatabaseConfig
        from concurrency.db import DatabaseManager

        base_cfg = DatabaseConfig()
        try:
            admin_conn = psycopg2.connect(
                host=base_cfg.host,
                port=base_cfg.port,
                user=base_cfg.user,
                password=base_cfg.password,
                dbname="postgres",
                connect_timeout=5,
            )
            admin_conn.autocommit = True
        except psycopg2.OperationalError:
            cls.is_db_connected = False
            return

        cls.admin_conn = admin_conn
        cls.base_cfg = base_cfg
        database_dir = Path(__file__).resolve().parents[2] / "database"

        with admin_conn.cursor() as cur:
            cur.execute(f'DROP DATABASE IF EXISTS "{cls.test_db_name}" WITH (FORCE);')
            cur.execute(f"CREATE DATABASE \"{cls.test_db_name}\" ENCODING 'UTF8' TEMPLATE template0;")

        load_conn = psycopg2.connect(
            host=base_cfg.host,
            port=base_cfg.port,
            user=base_cfg.user,
            password=base_cfg.password,
            dbname=cls.test_db_name,
            connect_timeout=5,
        )
        load_conn.autocommit = True
        try:
            with load_conn.cursor() as cur:
                cur.execute("SET seed.days = '10';")
                for sql_name in ("schema.sql", "seed.sql"):
                    cur.execute((database_dir / sql_name).read_text(encoding="utf-8"))
        finally:
            load_conn.close()

        test_cfg = DatabaseConfig(
            host=base_cfg.host,
            port=base_cfg.port,
            dbname=cls.test_db_name,
            user=base_cfg.user,
            password=base_cfg.password,
            min_conn=1,
            max_conn=5,
        )
        cls.db_mgr = DatabaseManager(test_cfg)
        cls.is_db_connected = True

    @classmethod
    def tearDownClass(cls):
        if cls.db_mgr is not None:
            cls.db_mgr.close_pool()
            cls.db_mgr = None
        if getattr(cls, "admin_conn", None) is not None:
            try:
                with cls.admin_conn.cursor() as cur:
                    cur.execute(f'DROP DATABASE IF EXISTS "{cls.test_db_name}" WITH (FORCE);')
            finally:
                cls.admin_conn.close()
                cls.admin_conn = None

    def setUp(self):
        if not self.is_db_connected:
            self.skipTest("PostgreSQL veritabanı bağlantısı aktif değil.")

    def test_tk19ab_pdf_shows_thy_and_real_baggage_and_turkish_surname(self):
        ticket = TicketService.get_ticket_from_db("TK19AB", last_name="YILMAZ", db_manager=self.db_mgr)
        self.assertIsNotNone(ticket)
        self.assertEqual(ticket.flight.airline_name, "Türk Hava Yolları")
        self.assertEqual(ticket.ticket.baggage_allowance, "20 Kg Bagaj + 8 Kg Kabin")

        self.assertIsNotNone(TicketService.get_ticket_from_db("TK19AB", last_name="yılmaz", db_manager=self.db_mgr))
        self.assertIsNone(TicketService.get_ticket_from_db("TK19AB", last_name="Kaya", db_manager=self.db_mgr))

        pdf_bytes = TicketService.issue_ticket_pdf_bytes(ticket)
        doc = fitz.open(stream=pdf_bytes, filetype="pdf")
        normalized_text = " ".join(doc[0].get_text().split())
        self.assertIn("TÜRK HAVA YOLLARI", normalized_text)
        self.assertIn("20 Kg Bagaj + 8 Kg Kabin", normalized_text)
        self.assertIn("İstanbul Havalimanı", normalized_text)
        self.assertIn("Ankara Esenboğa Havalimanı", normalized_text)
        self.assertNotIn("İstanbul (İstanbul Havalimanı)", normalized_text)
        self.assertNotIn("Ankara (Ankara Esenboğa Havalimanı)", normalized_text)
        self.assertIn("SINIF: Business", normalized_text)
        self.assertIn("SkyWings", normalized_text)


if __name__ == "__main__":
    unittest.main()
