import { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';
import { MapContainer, TileLayer, Marker, Popup, Polyline } from 'react-leaflet';
import { Plane, Search, Calendar, User, CheckCircle2, BookmarkCheck, PhoneCall, HelpCircle, Compass, ShieldCheck, Route, ArrowRightLeft, MapPin, LogIn, X, Lock, Mail, UserCheck, LogOut, Clock, ChevronDown, SlidersHorizontal, AlertCircle, Loader2, CreditCard, Phone, Luggage, Ticket, ArrowRight } from 'lucide-react';
import {
  cancelBooking,
  clearAuthToken,
  createBooking,
  getAirports,
  getAuthToken,
  getBookingByPnr,
  getDailyPrices,
  getErrorMessage,
  getMe,
  getMyBookings,
  getRoutes,
  getSessionId,
  getTicketPdfUrl,
  loginUser,
  registerUser,
  releaseSeat,
  searchFlights,
  setAuthToken,
  setOnUnauthorized,
} from './api';
import SeatSelection from './SeatSelection';
import { ReceiptCheckout } from './ReceiptCheckout';

delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconUrl: markerIcon,
  iconRetinaUrl: markerIcon2x,
  shadowUrl: markerShadow,
});

const STATUS_LABELS = {
  SCHEDULED: { text: 'Zamanında', bg: '#dcfce7', color: '#15803d' },
  DELAYED: { text: 'Rötarlı', bg: '#fef3c7', color: '#b45309' },
  CANCELLED: { text: 'İptal', bg: '#fee2e2', color: '#b91c1c' },
  COMPLETED: { text: 'Tamamlandı', bg: '#f1f5f9', color: '#475569' }
};

const AIRLINE_BADGES = {
  TK: { label: 'THY', bg: '#fef2f2', color: '#dc2626', border: '#fecaca' },
  PC: { label: 'Pegasus', bg: '#fefce8', color: '#ca8a04', border: '#fde047' },
  VF: { label: 'AJet', bg: '#eff6ff', color: '#2563eb', border: '#bfdbfe' },
};

const POPULAR_SHOWCASE = [
  { origin: 'IST', destination: 'ESB', title: 'İstanbul ➔ Ankara', desc: 'Başkente gün içi sık sefer avantajı', img: '/ankara.jpg', tag: 'İş & Kültür' },
  { origin: 'IST', destination: 'ADB', title: 'İstanbul ➔ İzmir', desc: 'Ege’nin incisine konforlu ve hızlı uçuş', img: '/izmir.jpg', tag: 'En Popüler' },
  { origin: 'IST', destination: 'AYT', title: 'İstanbul ➔ Antalya', desc: 'Akdeniz sahillerine direkt seferler', img: '/antalya.jpg', tag: 'Tatil Rotası' },
  { origin: 'ESB', destination: 'IST', title: 'Ankara ➔ İstanbul', desc: 'İki metropol arasında kesintisiz bağlantı', img: '/istanbul.jpg', tag: 'Sık Sefer' }
];

const FAQ_ITEMS = [
  {
    q: 'Seçtiğim koltuk ne kadar süre boyunca adıma ayrılır?',
    a: 'Kabin planından seçtiğiniz koltuk 10 dakika boyunca adınıza kilitlenir. Bu süre içinde yolcu bilgilerinizi girip ödemeyi tamamlamazsanız kilit otomatik olarak kaldırılır ve koltuk yeniden satışa açılır.'
  },
  {
    q: 'Business ve Economy koltuk fiyatları nasıl hesaplanır?',
    a: 'Economy sınıfı koltuklar uçuşun temel bilet fiyatı (1,0x) üzerinden ücretlendirilir. Ön sıralardaki geniş diz mesafeli Business sınıfı koltuklar ise temel bilet fiyatının 1,5 katı (1,5x) olarak hesaplanır.'
  },
  {
    q: 'Biletimi satın aldıktan sonra PDF e-biletime nasıl ulaşabilirim?',
    a: 'Ödeme onay ekranında açılan "Bileti İndir (PDF)" butonuna tıklayarak biletinizi hemen cihazınıza indirebilirsiniz. Dilediğiniz zaman üst menüdeki "Rezervasyonlarım (PNR)" sekmesinden 6 haneli PNR kodunuz ve soyadınızla biletinize tekrar ulaşabilirsiniz.'
  },
  {
    q: 'Bagaj hakkım ne kadardır?',
    a: 'Türk Hava Yolları\'nda 20 kg, Pegasus ve AJet\'te 15 kg kayıtlı bagaj; hepsinde 8 kg kabin bagajı hakkı sunulmaktadır. Sefer detaylarında ve ödeme özetinde seçtiğiniz uçuşa ait güncel bagaj haklarını görüntüleyebilirsiniz.'
  },
  {
    q: 'Bilet iptal işlemlerini nasıl yapabilirim?',
    a: 'Biletinizi uçuşun kalkış saatine kadar iptal edebilirsiniz. İptal edilen koltuk yeniden satışa açılır.'
  }
];

const getLocalDateString = (daysOffset = 0, baseDateStr = null) => {
  const d = baseDateStr ? new Date(`${baseDateStr}T12:00:00`) : new Date();
  d.setDate(d.getDate() + daysOffset);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const formatDuration = (minutes) => {
  if (!minutes && minutes !== 0) return '';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}dk`;
  if (m === 0) return `${h}s`;
  return `${h}s ${m}dk`;
};

const formatTimeOnly = (isoStr) => {
  if (!isoStr) return '--:--';
  return new Date(isoStr).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
};

const formatStripDate = (dateStr) => {
  const d = new Date(`${dateStr}T12:00:00`);
  return d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', weekday: 'short' });
};

function LoadingSpinner({ text = 'Yükleniyor...' }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '12px', padding: '24px', backgroundColor: '#ffffff', borderRadius: '16px', border: '1px solid #e2e8f0', color: '#2563eb', fontWeight: '700', fontSize: '14px', marginBottom: '24px' }}>
      <Loader2 size={22} className="skywings-spin" />
      <span>{text}</span>
    </div>
  );
}

function ErrorBanner({ message }) {
  if (!message) return null;
  return (
    <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: '12px', backgroundColor: '#fef2f2', color: '#b91c1c', padding: '16px 20px', borderRadius: '14px', marginBottom: '24px', fontSize: '14px', border: '1px solid #fecaca', fontWeight: '600' }}>
      <AlertCircle size={20} style={{ flexShrink: 0 }} />
      <span>{message}</span>
    </div>
  );
}

export default function App() {
  const todayStr = getLocalDateString(0);
  const tomorrowStr = getLocalDateString(1);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const seatSectionRef = useRef(null);
  const passengerFormRef = useRef(null);
  const resultsSectionRef = useRef(null);
  const isPopStateRef = useRef(false);
  const lastStepKeyRef = useRef('');
  const latestSeatIdRef = useRef(null);

  const [activeTab, setActiveTab] = useState('search');
  const [origin, setOrigin] = useState('');
  const [destination, setDestination] = useState('');
  const [departureDate, setDepartureDate] = useState(tomorrowStr);
  const [airports, setAirports] = useState([]);
  const [routes, setRoutes] = useState([]);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [selectedFlight, setSelectedFlight] = useState(null);
  const [chosenSeat, setChosenSeat] = useState(null);

  // Tarih Şeridi (Daily Prices) State
  const [dailyPrices, setDailyPrices] = useState([]);
  const [isDailyLoading, setIsDailyLoading] = useState(false);

  // Sıralama ve Hızlı Filtreler (Tarayıcı içi)
  const [sortBy, setSortBy] = useState('price');
  const [timeFilter, setTimeFilter] = useState('ALL');
  const [airlineFilter, setAirlineFilter] = useState('ALL');
  const [airportFilter, setAirportFilter] = useState('ALL');

  // Yolcu Bilgileri & Ödeme Adımı
  const [passengerFirstName, setPassengerFirstName] = useState('');
  const [passengerLastName, setPassengerLastName] = useState('');
  const [passengerEmail, setPassengerEmail] = useState('');
  const [passengerPhone, setPassengerPhone] = useState('');
  const [docType, setDocType] = useState('TC');
  const [passengerIdentity, setPassengerIdentity] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [pendingOrder, setPendingOrder] = useState(null);
  const [paymentSecondsLeft, setPaymentSecondsLeft] = useState(0);
  const [bookingSummary, setBookingSummary] = useState(null);

  // PNR Sorgulama State (PNR + Soyad)
  const [searchPnr, setSearchPnr] = useState('');
  const [searchLastName, setSearchLastName] = useState('');
  const [pnrResult, setPnrResult] = useState(null);
  const [pnrError, setPnrError] = useState('');
  const [isPnrLoading, setIsPnrLoading] = useState(false);

  // Biletlerim State
  const [myBookings, setMyBookings] = useState([]);
  const [isMyBookingsLoading, setIsMyBookingsLoading] = useState(false);
  const [myBookingsError, setMyBookingsError] = useState('');
  const [cancellingPnr, setCancellingPnr] = useState(null);

  // Destek & SSS State
  const [isFaqOpen, setIsFaqOpen] = useState(false);
  const [openFaqIndex, setOpenFaqIndex] = useState(0);

  // Auth / Modal State
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [authTab, setAuthTab] = useState('login');
  const [authFirstName, setAuthFirstName] = useState('');
  const [authLastName, setAuthLastName] = useState('');
  const [authPhone, setAuthPhone] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [isAuthSubmitting, setIsAuthSubmitting] = useState(false);
  const [user, setUser] = useState(null);

  // Aktif kilitli koltuk ID'sini popstate temizliği için güncel tut
  useEffect(() => {
    latestSeatIdRef.current = pendingOrder?.seatId || chosenSeat?.id || null;
  }, [pendingOrder, chosenSeat]);

  // Tarayıcı Geri / İleri (History API) Senkronizasyonu
  useEffect(() => {
    const view = activeTab !== 'search'
      ? activeTab
      : pendingOrder
        ? 'payment'
        : bookingSummary
          ? 'confirmed'
          : selectedFlight
            ? 'seats'
            : hasSearched
              ? 'results'
              : 'home';

    const stepKey = `${view}:${selectedFlight?.flight_id || ''}:${pendingOrder?.seatId || ''}:${bookingSummary?.pnr || ''}`;

    const snapshot = {
      skywingsNav: true,
      activeTab,
      hasSearched,
      origin,
      destination,
      departureDate,
      selectedFlight,
    };

    if (!lastStepKeyRef.current) {
      window.history.replaceState(snapshot, '');
      lastStepKeyRef.current = stepKey;
      return;
    }

    if (isPopStateRef.current) {
      isPopStateRef.current = false;
      lastStepKeyRef.current = stepKey;
      return;
    }

    if (lastStepKeyRef.current !== stepKey) {
      window.history.pushState(snapshot, '');
      lastStepKeyRef.current = stepKey;
    }
  }, [
    activeTab,
    hasSearched,
    selectedFlight,
    pendingOrder,
    bookingSummary,
    origin,
    destination,
    departureDate,
  ]);

  useEffect(() => {
    const handlePopState = (event) => {
      const state = event.state;
      isPopStateRef.current = true;

      if (!state || !state.skywingsNav) {
        if (latestSeatIdRef.current) {
          releaseSeat(latestSeatIdRef.current).catch(() => {});
        }
        setIsAuthOpen(false);
        setActiveTab('search');
        setPendingOrder(null);
        setBookingSummary(null);
        setChosenSeat(null);
        setSelectedFlight(null);
        setHasSearched(false);
        setErrorMessage('');
        return;
      }

      if (!state.selectedFlight && latestSeatIdRef.current) {
        releaseSeat(latestSeatIdRef.current).catch(() => {});
        setChosenSeat(null);
      }

      const nextTab = state.activeTab || 'search';
      setActiveTab(nextTab === 'my-bookings' && !getAuthToken() ? 'search' : nextTab);
      setIsAuthOpen(false);
      setHasSearched(Boolean(state.hasSearched));
      if (state.origin !== undefined) setOrigin(state.origin);
      if (state.destination !== undefined) setDestination(state.destination);
      if (state.departureDate) setDepartureDate(state.departureDate);
      setSelectedFlight(state.selectedFlight || null);
      setPendingOrder(null);
      setBookingSummary(null);
      setErrorMessage('');

      if (state.selectedFlight) {
        setTimeout(() => {
          seatSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 120);
      } else if (state.hasSearched && !state.selectedFlight) {
        setTimeout(() => {
          resultsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 120);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const fillPassengerFromUser = (u) => {
    if (!u) return;
    setPassengerFirstName((prev) => prev || u.first_name || '');
    setPassengerLastName((prev) => prev || u.last_name || '');
    setPassengerEmail((prev) => prev || u.email || '');
    setPassengerPhone((prev) => prev || u.phone || '');
  };

  const loadMyBookings = useCallback(async () => {
    if (!getAuthToken()) return;
    setIsMyBookingsLoading(true);
    setMyBookingsError('');
    try {
      const data = await getMyBookings();
      setNowMs(Date.now());
      setMyBookings(Array.isArray(data) ? data : []);
    } catch (error) {
      setMyBookingsError(getErrorMessage(error, 'Biletleriniz yüklenemedi.'));
    } finally {
      setIsMyBookingsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab !== 'my-bookings' || !user || !getAuthToken()) return undefined;
    let active = true;

    const fetchBookings = async () => {
      setIsMyBookingsLoading(true);
      setMyBookingsError('');
      try {
        const data = await getMyBookings();
        if (active) {
          setNowMs(Date.now());
          setMyBookings(Array.isArray(data) ? data : []);
        }
      } catch (error) {
        if (active) setMyBookingsError(getErrorMessage(error, 'Biletleriniz yüklenemedi.'));
      } finally {
        if (active) setIsMyBookingsLoading(false);
      }
    };

    fetchBookings();
    return () => {
      active = false;
    };
  }, [activeTab, user]);

  useEffect(() => {
    let active = true;

    setOnUnauthorized(() => {
      if (!active) return;
      setUser(null);
      setMyBookings([]);
      setMyBookingsError('');
      setActiveTab((prev) => (prev === 'my-bookings' ? 'search' : prev));
      setAuthError('Oturum süreniz doldu. Lütfen tekrar giriş yapınız.');
      setIsAuthOpen(true);
    });

    const loadInitial = async () => {
      try {
        const [airportList, routeList] = await Promise.all([getAirports(), getRoutes()]);
        if (active) {
          setAirports(airportList);
          setRoutes(routeList);
        }
      } catch (error) {
        if (active) {
          setLoadError(getErrorMessage(error, 'Havalimanı ve rota bilgileri yüklenemedi.'));
        }
      } finally {
        if (active) setIsInitialLoading(false);
      }

      if (getAuthToken()) {
        try {
          const currentUser = await getMe();
          if (active) {
            setUser(currentUser);
            fillPassengerFromUser(currentUser);
          }
        } catch {
          clearAuthToken();
          if (active) setUser(null);
        }
      }
    };

    loadInitial();
    return () => {
      active = false;
    };
  }, []);

  // Ödeme ekranı canlı kilit süresi takibi
  useEffect(() => {
    const lockedUntil = pendingOrder?.lockedUntil;
    const expiredSeatId = pendingOrder?.seatId;
    if (!lockedUntil) return undefined;

    const tick = () => {
      const diff = Math.floor((new Date(lockedUntil).getTime() - Date.now()) / 1000);
      if (diff <= 0) {
        setPaymentSecondsLeft(0);
        setPendingOrder(null);
        setChosenSeat(null);
        if (expiredSeatId) {
          releaseSeat(expiredSeatId).catch(() => {});
        }
        setErrorMessage('Koltuk süreniz doldu. Lütfen tekrar koltuk seçiniz.');
        setTimeout(() => {
          seatSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 120);
        return false;
      }
      setPaymentSecondsLeft(diff);
      return true;
    };

    const initialTimer = setTimeout(tick, 0);
    const interval = setInterval(() => {
      if (!tick()) {
        clearInterval(interval);
      }
    }, 1000);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [pendingOrder]);

  const handleTabChange = (nextTab) => {
    if (nextTab !== 'search' && !pendingOrder && !bookingSummary && chosenSeat?.id) {
      releaseSeat(chosenSeat.id).catch(() => {});
      setChosenSeat(null);
      setSelectedFlight(null);
    }
    setActiveTab(nextTab);
  };

  const handleLogout = async () => {
    if (chosenSeat?.id) await releaseSeat(chosenSeat.id).catch(() => {});
    clearAuthToken();
    setUser(null);
    setMyBookings([]);
    setMyBookingsError('');
    if (activeTab === 'my-bookings') setActiveTab('search');
    setPendingOrder(null);
    setChosenSeat(null);
    setSelectedFlight(null);
    setBookingSummary(null);
    setPassengerFirstName('');
    setPassengerLastName('');
    setPassengerEmail('');
    setPassengerPhone('');
    setPassengerIdentity('');
    setErrorMessage('');
  };

  const handleCancelMyBooking = async (pnrCode) => {
    if (!window.confirm('Emin misiniz? Bu bileti iptal etmek istediğinizden emin misiniz?')) return;
    setCancellingPnr(pnrCode);
    setMyBookingsError('');
    try {
      await cancelBooking(pnrCode);
      await loadMyBookings();
    } catch (error) {
      setMyBookingsError(getErrorMessage(error, 'Bilet iptal edilirken bir hata oluştu.'));
    } finally {
      setCancellingPnr(null);
    }
  };

  const handleSwapLocations = () => {
    setOrigin(destination);
    setDestination(origin);
  };

  const fetchDailyStrip = async (orig, dest, targetDate) => {
    if (!orig || !dest || !targetDate) {
      setDailyPrices([]);
      return;
    }
    const rawStart = getLocalDateString(-3, targetDate);
    const startDate = rawStart < todayStr ? todayStr : rawStart;

    setIsDailyLoading(true);
    try {
      const prices = await getDailyPrices(orig, dest, startDate, 7);
      setDailyPrices(Array.isArray(prices) ? prices : []);
    } catch {
      setDailyPrices([]);
    } finally {
      setIsDailyLoading(false);
    }
  };

  const executeSearch = async (targetDate = departureDate, customOrigin = origin, customDestination = destination, shouldScroll = false) => {
    if (chosenSeat?.id) releaseSeat(chosenSeat.id).catch(() => {});
    setSelectedFlight(null);
    setChosenSeat(null);
    setPendingOrder(null);
    setBookingSummary(null);
    setErrorMessage('');
    setSearchError('');

    if (!targetDate) {
      setSearchError('Lütfen bir gidiş tarihi seçiniz.');
      return;
    }

    if (customOrigin && customDestination && customOrigin === customDestination) {
      setSearchError('Kalkış ve varış noktası aynı olamaz.');
      return;
    }

    setIsSearching(true);
    try {
      const flights = await searchFlights(customOrigin || undefined, customDestination || undefined, targetDate);
      setSearchResults(flights);
      setHasSearched(true);
      setTimeFilter('ALL');
      setAirlineFilter('ALL');
      setAirportFilter('ALL');
      fetchDailyStrip(customOrigin, customDestination, targetDate);
      if (shouldScroll) {
        setTimeout(() => {
          resultsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 120);
      }
    } catch (error) {
      setSearchResults([]);
      setSearchError(getErrorMessage(error, 'Uçuşlar aranırken bir hata oluştu.'));
    } finally {
      setIsSearching(false);
    }
  };

  const handleSearch = (e) => {
    e.preventDefault();
    executeSearch(departureDate, origin, destination, true);
  };

  const handlePopularRouteClick = (origCode, destCode) => {
    setOrigin(origCode);
    setDestination(destCode);
    executeSearch(departureDate, origCode, destCode, true);
  };

  const handleStripDateSelect = (newDate) => {
    if (newDate < todayStr) return;
    setDepartureDate(newDate);
    executeSearch(newDate, origin, destination, false);
  };

  const activateFlightSeatSelection = (flight) => {
    if (selectedFlight?.flight_id === flight.flight_id) return;
    if (chosenSeat?.id) releaseSeat(chosenSeat.id).catch(() => {});
    setSelectedFlight(flight);
    setChosenSeat(null);
    setErrorMessage('');
    setTimeout(() => {
      seatSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 140);
  };

  const handleSelectFlightForSeats = (flight) => {
    activateFlightSeatSelection(flight);
  };

  const handleSeatChosen = useCallback((seatObj) => {
    setChosenSeat(seatObj);
    if (seatObj) {
      setErrorMessage('');
      setTimeout(() => {
        passengerFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 140);
    }
  }, []);

  const handleProceedToPayment = (e) => {
    e.preventDefault();
    setErrorMessage('');

    const firstTrimmed = passengerFirstName.trim();
    const lastTrimmed = passengerLastName.trim();
    const emailTrimmed = passengerEmail.trim();
    const phoneTrimmed = passengerPhone.trim();
    const idTrimmed = passengerIdentity.trim().toUpperCase();
    const nameRegex = /^[a-zA-ZğüşıöçĞÜŞİÖÇ\s]+$/;

    if (firstTrimmed.length < 2 || !nameRegex.test(firstTrimmed)) {
      setErrorMessage('Lütfen geçerli bir Ad giriniz (en az 2 harf).');
      return;
    }
    if (lastTrimmed.length < 2 || !nameRegex.test(lastTrimmed)) {
      setErrorMessage('Lütfen geçerli bir Soyad giriniz (en az 2 harf).');
      return;
    }
    if (docType === 'TC') {
      if (!/^[1-9][0-9]{10}$/.test(idTrimmed)) {
        setErrorMessage('T.C. Kimlik Numarası 11 haneli olmalı ve 0 ile başlamamalıdır.');
        return;
      }
    } else if (!/^[A-Z0-9]{5,20}$/.test(idTrimmed)) {
      setErrorMessage('Geçerli bir Pasaport Numarası giriniz (5-20 harf/rakam).');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailTrimmed)) {
      setErrorMessage('Lütfen geçerli bir e-posta adresi giriniz.');
      return;
    }
    if (!/^\+?[0-9 ()-]{10,20}$/.test(phoneTrimmed)) {
      setErrorMessage('Telefon numarası 10-20 karakter olmalı ve sadece rakam, boşluk, parantez veya + / - içermelidir.');
      return;
    }

    if (!user || !getAuthToken()) {
      setAuthError('Bilet satın alma adımına devam etmek için lütfen giriş yapınız veya kayıt olunuz.');
      setIsAuthOpen(true);
      return;
    }

    const isBusiness = String(chosenSeat.seat_class).toUpperCase() === 'BUSINESS';
    const classDetail = isBusiness ? 'Business (1.5x)' : 'Economy (1.0x)';

    setPendingOrder({
      seatId: chosenSeat.id,
      seatVersion: chosenSeat.version,
      lockedUntil: chosenSeat.lockedUntil || chosenSeat.locked_until,
      passengerFirstName: firstTrimmed,
      passengerLastName: lastTrimmed,
      passengerFullName: `${firstTrimmed} ${lastTrimmed}`,
      passengerEmail: emailTrimmed,
      passengerPhone: phoneTrimmed,
      docType: docType === 'TC' ? 'T.C. Kimlik No' : 'Pasaport No',
      passengerIdentity: idTrimmed,
      flightNumber: selectedFlight.flight_number,
      airlineName: selectedFlight.airline_name || 'Havayolu',
      durationMinutes: selectedFlight.duration_minutes,
      checkedBaggageKg: selectedFlight.checked_baggage_kg ?? 15,
      cabinBaggageKg: selectedFlight.cabin_baggage_kg ?? 8,
      origin: `${selectedFlight.departure_city} (${selectedFlight.departure_code})`,
      destination: `${selectedFlight.arrival_city} (${selectedFlight.arrival_code})`,
      departureTime: selectedFlight.departure_time,
      seat: `${chosenSeat.seat_number} · ${classDetail}`,
      isBusiness,
      basePrice: Number(selectedFlight.base_price),
      price: Number(chosenSeat.calculatedPrice),
    });
    window.scrollTo({ top: 180, behavior: 'smooth' });
  };

  const handleBackFromPayment = () => {
    setPendingOrder(null);
  };

  const handleCompleteReceiptPayment = async () => {
    if (!user || !getAuthToken()) {
      setAuthError('Ödemeyi tamamlamak için lütfen giriş yapınız.');
      setIsAuthOpen(true);
      throw new Error('Ödeme için giriş yapmanız gerekiyor.');
    }

    const payload = {
      seat_id: pendingOrder.seatId,
      session_id: getSessionId(),
      passenger_first_name: pendingOrder.passengerFirstName,
      passenger_last_name: pendingOrder.passengerLastName,
      passenger_identity_number: pendingOrder.passengerIdentity,
      passenger_email: pendingOrder.passengerEmail,
      passenger_phone: pendingOrder.passengerPhone,
    };

    try {
      const booking = await createBooking(payload);

      const confirmedSummary = {
        ...pendingOrder,
        pnr: booking.pnr_code,
        price: Number(booking.total_price ?? pendingOrder.price),
        passengerFullName: `${booking.passenger_first_name || pendingOrder.passengerFirstName} ${booking.passenger_last_name || pendingOrder.passengerLastName}`,
        passengerLastName: booking.passenger_last_name || pendingOrder.passengerLastName,
      };

      setBookingSummary(confirmedSummary);
      setPendingOrder(null);
      setChosenSeat(null);
      window.scrollTo({ top: 180, behavior: 'smooth' });
    } catch (error) {
      const msg = getErrorMessage(error, 'Bilet satın alınırken bir hata oluştu.');
      if (error?.response?.status === 409) {
        setPendingOrder(null);
        setChosenSeat(null);
        setErrorMessage(`${msg} Lütfen yeniden koltuk seçiniz.`);
      }
      throw new Error(msg, { cause: error });
    }
  };

  const handlePnrSearch = async (e) => {
    e.preventDefault();
    const pnr = searchPnr.trim().toUpperCase();
    const lastName = searchLastName.trim();
    setPnrResult(null);
    setPnrError('');

    if (!/^[A-Z0-9]{6}$/.test(pnr)) {
      setPnrError('PNR kodu 6 karakterden (harf ve rakam) oluşmalıdır.');
      return;
    }
    if (lastName.length < 2) {
      setPnrError('Lütfen yolcu soyadını giriniz.');
      return;
    }

    setIsPnrLoading(true);
    try {
      const booking = await getBookingByPnr(pnr, lastName);
      setPnrResult({
        pnr: booking.pnr_code,
        lastName: booking.passenger_last_name || lastName,
        status: booking.booking_status,
        passengerName: `${booking.passenger_first_name} ${booking.passenger_last_name}`,
        airlineName: booking.airline_name,
        flightNumber: booking.flight_number,
        origin: `${booking.departure_city} (${booking.departure_code})`,
        destination: `${booking.arrival_city} (${booking.arrival_code})`,
        departureTime: booking.departure_time,
        seat: `${booking.seat_number} (${booking.seat_class})`,
        price: Number(booking.total_price),
      });
    } catch (error) {
      if (error.response?.status === 404) {
        setPnrResult('NOT_FOUND');
      } else {
        setPnrError(getErrorMessage(error, 'PNR sorgulanırken bir hata oluştu.'));
      }
    } finally {
      setIsPnrLoading(false);
    }
  };

  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    setAuthError('');

    const emailTrimmed = authEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailTrimmed)) {
      setAuthError('Lütfen geçerli bir e-posta adresi giriniz.');
      return;
    }
    if (authTab === 'register') {
      if (authPassword.length < 8 || !/\p{L}/u.test(authPassword) || !/[0-9]/.test(authPassword)) {
        setAuthError('Şifreniz en az 8 karakter olmalı, en az bir harf ve bir rakam içermelidir.');
        return;
      }
    } else if (!authPassword) {
      setAuthError('Lütfen şifrenizi giriniz.');
      return;
    }

    setIsAuthSubmitting(true);
    try {
      let data;
      if (authTab === 'register') {
        const firstTrimmed = authFirstName.trim();
        const lastTrimmed = authLastName.trim();
        if (firstTrimmed.length < 2 || lastTrimmed.length < 2) {
          setAuthError('Lütfen ad ve soyadınızı eksiksiz giriniz.');
          setIsAuthSubmitting(false);
          return;
        }
        const payload = {
          first_name: firstTrimmed,
          last_name: lastTrimmed,
          email: emailTrimmed,
          password: authPassword,
        };
        if (authPhone.trim()) {
          if (!/^\+?[0-9 ()-]{10,20}$/.test(authPhone.trim())) {
            setAuthError('Telefon numarası 10-20 karakter olmalı ve geçerli karakterler içermelidir.');
            setIsAuthSubmitting(false);
            return;
          }
          payload.phone = authPhone.trim();
        }
        data = await registerUser(payload);
      } else {
        data = await loginUser({
          email: emailTrimmed,
          password: authPassword,
        });
      }

      setAuthToken(data.access_token);
      setUser(data.user);
      fillPassengerFromUser(data.user);
      setIsAuthOpen(false);
      setAuthEmail('');
      setAuthPassword('');
      setAuthFirstName('');
      setAuthLastName('');
      setAuthPhone('');
      setAuthError('');
    } catch (error) {
      setAuthError(getErrorMessage(error, authTab === 'login' ? 'Giriş yapılamadı.' : 'Kayıt tamamlanamadı.'));
    } finally {
      setIsAuthSubmitting(false);
    }
  };

  const filteredAndSortedResults = searchResults
    .filter((flight) => {
      if (timeFilter !== 'ALL') {
        const hour = new Date(flight.departure_time).getHours();
        if (timeFilter === '00-06' && !(hour >= 0 && hour < 6)) return false;
        if (timeFilter === '06-12' && !(hour >= 6 && hour < 12)) return false;
        if (timeFilter === '12-18' && !(hour >= 12 && hour < 18)) return false;
        if (timeFilter === '18-24' && !(hour >= 18 && hour < 24)) return false;
      }
      if (airlineFilter !== 'ALL') {
        const code = (flight.airline_code || flight.flight_number?.slice(0, 2) || '').toUpperCase();
        if (code !== airlineFilter) return false;
      }
      if (airportFilter !== 'ALL') {
        if (flight.departure_code !== airportFilter && flight.arrival_code !== airportFilter) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'price') return Number(a.base_price) - Number(b.base_price);
      if (sortBy === 'time') return new Date(a.departure_time) - new Date(b.departure_time);
      if (sortBy === 'duration') return (a.duration_minutes ?? 999) - (b.duration_minutes ?? 999);
      return 0;
    });

  const bookableFlights = filteredAndSortedResults.filter(
    (f) => f.status !== 'CANCELLED' && f.available_seats > 0
  );
  const minFilteredPrice = bookableFlights.length > 0
    ? Math.min(...bookableFlights.map((f) => Number(f.base_price)))
    : null;

  const isRouteMatched = (route) => {
    if (!hasSearched || (!origin && !destination)) return true;
    const matchOrigin = !origin
      ? true
      : origin.startsWith('CITY:')
        ? route.departure_city === origin.replace('CITY:', '')
        : route.departure_code === origin;
    const matchDestination = !destination
      ? true
      : destination.startsWith('CITY:')
        ? route.arrival_city === destination.replace('CITY:', '')
        : route.arrival_code === destination;
    return matchOrigin && matchDestination;
  };

  const isFilteredMap = hasSearched && (Boolean(origin) || Boolean(destination));
  const displayedRoutes = isFilteredMap ? routes.filter(isRouteMatched) : routes;

  const isIstanbulSearch =
    origin === 'CITY:İstanbul' ||
    destination === 'CITY:İstanbul' ||
    origin === 'IST' ||
    origin === 'SAW' ||
    destination === 'IST' ||
    destination === 'SAW';

  const stripDates = (() => {
    if (!departureDate) return [];
    const rawStart = getLocalDateString(-3, departureDate);
    const startDate = rawStart < todayStr ? todayStr : rawStart;
    return Array.from({ length: 7 }, (_, i) => getLocalDateString(i, startDate));
  })();

  const getPriceForDate = (dateStr) => {
    const item = dailyPrices.find((d) => d.date === dateStr);
    if (!item || item.min_price == null) return 'Sefer yok';
    return `${Number(item.min_price).toLocaleString('tr-TR')} TL`;
  };

  const formatPaymentTimer = (sec) => {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  return (
    <div style={{ backgroundColor: '#f1f5f9', color: '#1e293b', minHeight: '100vh', width: '100%', margin: 0, padding: 0, fontFamily: 'Inter, system-ui, sans-serif' }}>
      <style>{`
        @keyframes skywingsSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        .skywings-spin { animation: skywingsSpin 1s linear infinite; }
        .skywings-hover-card {
          transition: transform 0.22s ease, box-shadow 0.22s ease, border-color 0.22s ease;
        }
        .skywings-hover-card:hover {
          transform: translateY(-5px);
          box-shadow: 0 20px 35px -10px rgba(37, 99, 235, 0.18);
          border-color: #93c5fd !important;
        }
        @media (max-width: 900px) {
          .skywings-header {
            padding: 12px 16px !important;
            height: auto !important;
            flex-wrap: wrap !important;
            gap: 10px !important;
          }
          .skywings-search-form {
            grid-template-columns: 1fr !important;
          }
          .skywings-pnr-form {
            grid-template-columns: 1fr !important;
          }
        }
      `}</style>

      {/* HEADER */}
      <header className="skywings-header" style={{ background: 'linear-gradient(90deg, #0b132b 0%, #0f172a 55%, #172554 100%)', color: 'white', padding: '0 40px', height: '76px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid rgba(255,255,255,0.1)', position: 'sticky', top: 0, zIndex: 1000 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', cursor: 'pointer' }} onClick={() => handleTabChange('search')}>
          <div style={{ background: 'linear-gradient(135deg, #2563eb 0%, #38bdf8 100%)', padding: '10px', borderRadius: '12px', display: 'flex', boxShadow: '0 4px 14px rgba(56, 189, 248, 0.35)' }}>
            <Plane size={24} color="white" />
          </div>
          <div>
            <span style={{ fontSize: '21px', fontWeight: '900', color: 'white', display: 'block', lineHeight: '1', letterSpacing: '-0.3px' }}>SkyWings</span>
            <span style={{ fontSize: '10px', color: '#38bdf8', letterSpacing: '1.8px', fontWeight: '800' }}>UÇAK BİLETİ</span>
          </div>
        </div>
        <nav style={{ display: 'flex', gap: '8px', height: '100%', alignItems: 'center', flexWrap: 'wrap' }}>
          {[
            { id: 'search', label: 'Uçuş Arama', icon: Search },
            ...(user ? [{ id: 'my-bookings', label: 'Biletlerim', icon: Ticket }] : []),
            { id: 'pnr', label: 'Rezervasyonlarım (PNR)', icon: BookmarkCheck },
            { id: 'support', label: 'Destek & İletişim', icon: PhoneCall },
          ].map(tab => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => handleTabChange(tab.id)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: isActive ? '#38bdf8' : '#cbd5e1',
                  padding: '0 16px',
                  height: '100%',
                  fontSize: '14px',
                  fontWeight: isActive ? '700' : '600',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  borderBottom: isActive ? '3px solid #38bdf8' : '3px solid transparent'
                }}
              >
                <Icon size={16} color={isActive ? '#38bdf8' : '#cbd5e1'} /> {tab.label}
              </button>
            );
          })}
          {user ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginLeft: '12px', backgroundColor: 'rgba(255,255,255,0.08)', padding: '6px 14px', borderRadius: '14px', border: '1px solid rgba(56, 189, 248, 0.25)' }}>
              <div style={{ background: 'linear-gradient(135deg, #2563eb 0%, #0ea5e9 100%)', padding: '6px', borderRadius: '50%', display: 'flex' }}>
                <UserCheck size={14} color="white" />
              </div>
              <span style={{ fontSize: '13px', fontWeight: '600', color: '#f8fafc' }}>
                {user.first_name ? `${user.first_name} ${user.last_name}` : user.email}
              </span>
              <button
                onClick={handleLogout}
                title="Çıkış Yap"
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: '4px', display: 'flex', marginLeft: '4px' }}
              >
                <LogOut size={16} />
              </button>
            </div>
          ) : (
            <button
              onClick={() => { setAuthError(''); setIsAuthOpen(true); }}
              style={{
                background: 'linear-gradient(135deg, #2563eb 0%, #0284c7 100%)',
                color: 'white',
                border: 'none',
                padding: '9px 18px',
                borderRadius: '12px',
                fontSize: '13px',
                fontWeight: '700',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                marginLeft: '12px',
                boxShadow: '0 4px 14px rgba(37,99,235,0.35)'
              }}
            >
              <LogIn size={15} /> Giriş Yap / Kayıt Ol
            </button>
          )}
        </nav>
      </header>

      {/* AUTHENTICATION MODAL */}
      {isAuthOpen && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(15, 23, 42, 0.65)',
          backdropFilter: 'blur(6px)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 2000
        }}>
          <div style={{
            backgroundColor: '#ffffff',
            borderRadius: '24px',
            width: '100%',
            maxWidth: '460px',
            padding: '32px',
            boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
            position: 'relative',
            maxHeight: '90vh',
            overflowY: 'auto'
          }}>
            <button
              onClick={() => setIsAuthOpen(false)}
              style={{ position: 'absolute', top: '20px', right: '20px', border: 'none', background: 'transparent', cursor: 'pointer', color: '#64748b' }}
            >
              <X size={20} />
            </button>
            <div style={{ display: 'flex', backgroundColor: '#f1f5f9', padding: '4px', borderRadius: '14px', marginBottom: '24px' }}>
              <button
                type="button"
                onClick={() => { setAuthTab('login'); setAuthError(''); }}
                style={{
                  flex: 1,
                  padding: '10px',
                  borderRadius: '10px',
                  border: 'none',
                  background: authTab === 'login' ? '#ffffff' : 'transparent',
                  color: authTab === 'login' ? '#2563eb' : '#64748b',
                  fontWeight: '700',
                  fontSize: '14px',
                  cursor: 'pointer',
                  boxShadow: authTab === 'login' ? '0 2px 8px rgba(0,0,0,0.06)' : 'none'
                }}
              >
                Giriş Yap
              </button>
              <button
                type="button"
                onClick={() => { setAuthTab('register'); setAuthError(''); }}
                style={{
                  flex: 1,
                  padding: '10px',
                  borderRadius: '10px',
                  border: 'none',
                  background: authTab === 'register' ? '#ffffff' : 'transparent',
                  color: authTab === 'register' ? '#2563eb' : '#64748b',
                  fontWeight: '700',
                  fontSize: '14px',
                  cursor: 'pointer',
                  boxShadow: authTab === 'register' ? '0 2px 8px rgba(0,0,0,0.06)' : 'none'
                }}
              >
                Kayıt Ol
              </button>
            </div>
            <div style={{ textAlign: 'center', marginBottom: '20px' }}>
              <h3 style={{ margin: '0 0 6px 0', fontSize: '22px', fontWeight: '800', color: '#0f172a' }}>
                {authTab === 'login' ? 'SkyWings Hesabınıza Giriş Yapın' : 'Yeni Hesabınızı Oluşturun'}
              </h3>
              <p style={{ margin: 0, fontSize: '13px', color: '#64748b' }}>
                {authTab === 'login' ? 'Bilet işlemlerinizi tamamlamak için e-postanızla giriş yapın.' : 'Hızlı biletleme ve rezervasyon takibi için kayıt olun.'}
              </p>
            </div>
            <ErrorBanner message={authError} />
            <form onSubmit={handleAuthSubmit} style={{ display: 'grid', gap: '14px' }}>
              {authTab === 'register' && (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '11px', fontWeight: '800', color: '#475569', marginBottom: '6px', letterSpacing: '0.5px' }}>AD</label>
                      <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                        <User size={16} color="#94a3b8" style={{ position: 'absolute', left: '12px' }} />
                        <input
                          type="text"
                          required
                          placeholder="Adınız"
                          value={authFirstName}
                          onChange={(e) => setAuthFirstName(e.target.value)}
                          style={{ width: '100%', padding: '12px 12px 12px 36px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '14px', outline: 'none', backgroundColor: '#f8fafc', boxSizing: 'border-box' }}
                        />
                      </div>
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '11px', fontWeight: '800', color: '#475569', marginBottom: '6px', letterSpacing: '0.5px' }}>SOYAD</label>
                      <input
                        type="text"
                        required
                        placeholder="Soyadınız"
                        value={authLastName}
                        onChange={(e) => setAuthLastName(e.target.value)}
                        style={{ width: '100%', padding: '12px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '14px', outline: 'none', backgroundColor: '#f8fafc', boxSizing: 'border-box' }}
                      />
                    </div>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '11px', fontWeight: '800', color: '#475569', marginBottom: '6px', letterSpacing: '0.5px' }}>TELEFON (İSTEĞE BAĞLI)</label>
                    <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                      <Phone size={16} color="#94a3b8" style={{ position: 'absolute', left: '14px' }} />
                      <input
                        type="tel"
                        placeholder="+905551234567"
                        value={authPhone}
                        onChange={(e) => setAuthPhone(e.target.value)}
                        style={{ width: '100%', padding: '12px 12px 12px 40px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '14px', outline: 'none', backgroundColor: '#f8fafc', boxSizing: 'border-box' }}
                      />
                    </div>
                  </div>
                </>
              )}
              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: '800', color: '#475569', marginBottom: '6px', letterSpacing: '0.5px' }}>E-POSTA ADRESİ</label>
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                  <Mail size={16} color="#94a3b8" style={{ position: 'absolute', left: '14px' }} />
                  <input
                    type="email"
                    required
                    placeholder="ornek@email.com"
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    style={{ width: '100%', padding: '12px 12px 12px 40px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '14px', outline: 'none', backgroundColor: '#f8fafc', boxSizing: 'border-box' }}
                  />
                </div>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '11px', fontWeight: '800', color: '#475569', marginBottom: '6px', letterSpacing: '0.5px' }}>ŞİFRE</label>
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                  <Lock size={16} color="#94a3b8" style={{ position: 'absolute', left: '14px' }} />
                  <input
                    type="password"
                    required
                    placeholder={authTab === 'register' ? 'En az 8 karakter, 1 harf ve 1 rakam' : 'Şifrenizi giriniz'}
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    style={{ width: '100%', padding: '12px 12px 12px 40px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '14px', outline: 'none', backgroundColor: '#f8fafc', boxSizing: 'border-box' }}
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={isAuthSubmitting}
                style={{ backgroundColor: '#2563eb', color: 'white', border: 'none', padding: '14px', borderRadius: '12px', fontWeight: '700', fontSize: '15px', cursor: isAuthSubmitting ? 'wait' : 'pointer', marginTop: '6px', boxShadow: '0 8px 16px rgba(37,99,235,0.25)', opacity: isAuthSubmitting ? 0.75 : 1 }}
              >
                {isAuthSubmitting ? 'Lütfen bekleyin...' : authTab === 'login' ? 'Giriş Yap' : 'Kayıt Ol ve Başla'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* 1. UÇUŞ ARAMA SEKMESİ */}
      {activeTab === 'search' && (
        <>
          <div style={{
            width: '100%',
            background: 'linear-gradient(135deg, rgba(11, 19, 43, 0.72) 0%, rgba(30, 58, 138, 0.58) 50%, rgba(15, 23, 42, 0.82) 100%), url("https://images.unsplash.com/photo-1436491865332-7a61a109cc05?q=80&w=1920&auto=format&fit=crop")',
            backgroundSize: 'cover',
            backgroundPosition: 'right center',
            padding: hasSearched ? '36px 40px 124px 40px' : '84px 40px 156px 40px',
            transition: 'padding 0.28s ease',
            color: 'white'
          }}>
            <div style={{ maxWidth: '1240px', margin: '0 auto', textAlign: 'center' }}>
              <h1 style={{ fontSize: hasSearched ? '32px' : '44px', fontWeight: '900', margin: '0 0 14px 0', textShadow: '0 4px 20px rgba(0,0,0,0.45)', letterSpacing: '-0.6px', transition: 'font-size 0.28s ease' }}>Gökyüzünde Ayrıcalıklı Yolculuk</h1>
              {!hasSearched && (
                <p style={{ fontSize: '17px', color: '#e2e8f0', margin: '0 auto', maxWidth: '660px', textShadow: '0 2px 8px rgba(0,0,0,0.45)' }}>THY, Pegasus ve AJet seferlerini tek ekranda karşılaştırın, uçak kabin planından koltuğunuzu seçip anında e-biletinizi oluşturun.</p>
              )}
            </div>
          </div>

          <main style={{ maxWidth: '1240px', margin: '-96px auto 60px auto', padding: '0 24px', position: 'relative', zIndex: 10 }}>
            {/* TERMAL MAKBUZ ÖDEME ADIMI */}
            {pendingOrder && (
              <div style={{ backgroundColor: '#ffffff', borderRadius: '24px', boxShadow: '0 20px 40px rgba(0,0,0,0.08)', padding: '36px', border: '1px solid #e2e8f0', maxWidth: '860px', margin: '0 auto' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '28px', flexWrap: 'wrap', gap: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div style={{ backgroundColor: '#eff6ff', padding: '10px', borderRadius: '12px' }}>
                      <CreditCard size={24} color="#2563eb" />
                    </div>
                    <div>
                      <h2 style={{ margin: 0, fontSize: '22px', fontWeight: '800', color: '#0f172a' }}>Ödeme ve Bilet Onayı</h2>
                      <span style={{ fontSize: '13px', color: '#64748b' }}>Uçuş özetinizi kontrol edip ödemeyi tamamlayın</span>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                    {paymentSecondsLeft > 0 && (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', backgroundColor: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', padding: '8px 14px', borderRadius: '10px', fontSize: '13px', fontWeight: '800', fontVariantNumeric: 'tabular-nums' }}>
                        <Clock size={15} /> Kalan Süre: {formatPaymentTimer(paymentSecondsLeft)}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={handleBackFromPayment}
                      style={{ backgroundColor: '#f1f5f9', color: '#475569', border: 'none', padding: '10px 16px', borderRadius: '10px', fontSize: '13px', fontWeight: '700', cursor: 'pointer' }}
                    >
                      ← Yolcu Bilgilerine Dön
                    </button>
                  </div>
                </div>

                <div style={{ backgroundColor: '#f8fafc', borderRadius: '18px', padding: '24px', border: '1px solid #e2e8f0', marginBottom: '32px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px', paddingBottom: '18px', borderBottom: '1px solid #e2e8f0' }}>
                    <div>
                      <span style={{ fontSize: '12px', fontWeight: '800', color: '#2563eb', display: 'block', marginBottom: '4px' }}>
                        {pendingOrder.airlineName} · {pendingOrder.flightNumber}
                      </span>
                      <div style={{ fontSize: '20px', fontWeight: '800', color: '#0f172a' }}>
                        {pendingOrder.origin} ➔ {pendingOrder.destination}
                      </div>
                      <div style={{ fontSize: '13px', color: '#64748b', marginTop: '4px' }}>
                        {new Date(pendingOrder.departureTime).toLocaleString('tr-TR')}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                      <span style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', padding: '8px 14px', borderRadius: '10px', fontSize: '13px', fontWeight: '700', color: '#334155' }}>
                        ⏱ {formatDuration(pendingOrder.durationMinutes)}
                      </span>
                      <span style={{ backgroundColor: '#ffffff', border: '1px solid #e2e8f0', padding: '8px 14px', borderRadius: '10px', fontSize: '13px', fontWeight: '700', color: '#334155' }}>
                        🧳 {pendingOrder.checkedBaggageKg} kg + {pendingOrder.cabinBaggageKg} kg kabin
                      </span>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '16px', paddingTop: '18px' }}>
                    <div>
                      <span style={{ fontSize: '11px', color: '#64748b', fontWeight: '700', display: 'block' }}>YOLCU</span>
                      <strong style={{ fontSize: '15px', color: '#0f172a' }}>{pendingOrder.passengerFullName}</strong>
                      <span style={{ fontSize: '12px', color: '#64748b', display: 'block' }}>{pendingOrder.passengerEmail}</span>
                    </div>
                    <div>
                      <span style={{ fontSize: '11px', color: '#64748b', fontWeight: '700', display: 'block' }}>KOLTUK & SINIF</span>
                      <strong style={{ fontSize: '15px', color: pendingOrder.isBusiness ? '#d97706' : '#10b981' }}>
                        {pendingOrder.seat}
                      </strong>
                    </div>
                    <div>
                      <span style={{ fontSize: '11px', color: '#64748b', fontWeight: '700', display: 'block' }}>ÜCRET HESAPLAMASI</span>
                      <strong style={{ fontSize: '15px', color: '#0f172a' }}>
                        {pendingOrder.isBusiness
                          ? `${pendingOrder.basePrice} TL × 1,5 (Business) = ${pendingOrder.price} TL`
                          : `${pendingOrder.price} TL (Economy)`}
                      </strong>
                    </div>
                  </div>
                </div>

                <ReceiptCheckout
                  storeName="SKYWINGS"
                  orderNumber={pendingOrder.flightNumber}
                  currency="TRY"
                  locale="tr-TR"
                  items={[
                    {
                      id: pendingOrder.flightNumber,
                      name: `${pendingOrder.airlineName} (${pendingOrder.flightNumber})`,
                      description: `${pendingOrder.origin} -> ${pendingOrder.destination} · Koltuk ${pendingOrder.seat}`,
                      quantity: 1,
                      price: Math.round(pendingOrder.price * 100),
                    },
                  ]}
                  onPay={handleCompleteReceiptPayment}
                  successMessage="Ödeme onaylandı! Bilet özetiniz hazırlanıyor..."
                />
              </div>
            )}

            {!pendingOrder && bookingSummary && (
              /* ONAYLANMIŞ REZERVASYON ÖZETİ */
              <div style={{ backgroundColor: '#ffffff', borderRadius: '24px', boxShadow: '0 20px 40px rgba(0,0,0,0.08)', overflow: 'hidden', border: '1px solid #e2e8f0', maxWidth: '820px', margin: '0 auto' }}>
                <div style={{ background: 'linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%)', color: 'white', padding: '32px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                    <CheckCircle2 size={32} color="#10b981" />
                    <div>
                      <h2 style={{ margin: 0, fontSize: '22px', fontWeight: '700' }}>Rezervasyon Onaylandı</h2>
                      <span style={{ fontSize: '13px', color: '#cbd5e1' }}>Biletiniz oluşturuldu, PDF'i aşağıdan indirebilirsiniz</span>
                    </div>
                  </div>
                  <div style={{ backgroundColor: 'rgba(255,255,255,0.12)', padding: '10px 20px', borderRadius: '12px', textAlign: 'right' }}>
                    <span style={{ fontSize: '10px', color: '#93c5fd', display: 'block', letterSpacing: '1px' }}>PNR KODU</span>
                    <strong style={{ fontSize: '22px', color: '#38bdf8', letterSpacing: '2px' }}>{bookingSummary.pnr}</strong>
                  </div>
                </div>
                <div style={{ padding: '36px', backgroundColor: '#ffffff' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '20px', paddingBottom: '28px', borderBottom: '1px solid #f1f5f9' }}>
                    <div>
                      <span style={{ fontSize: '11px', color: '#64748b', display: 'block', fontWeight: '600' }}>YOLCU</span>
                      <strong style={{ fontSize: '16px', color: '#1e293b' }}>{bookingSummary.passengerFullName}</strong>
                    </div>
                    <div>
                      <span style={{ fontSize: '11px', color: '#64748b', display: 'block', fontWeight: '600' }}>HAVAYOLU / SEFER</span>
                      <strong style={{ fontSize: '16px', color: '#2563eb' }}>{bookingSummary.airlineName} · {bookingSummary.flightNumber}</strong>
                    </div>
                    <div>
                      <span style={{ fontSize: '11px', color: '#64748b', display: 'block', fontWeight: '600' }}>KOLTUK & SINIF</span>
                      <strong style={{ fontSize: '16px', color: '#10b981' }}>{bookingSummary.seat}</strong>
                    </div>
                    <div>
                      <span style={{ fontSize: '11px', color: '#64748b', display: 'block', fontWeight: '600' }}>SÜRE & BAGAJ</span>
                      <strong style={{ fontSize: '15px', color: '#1e293b' }}>
                        {formatDuration(bookingSummary.durationMinutes)} · 🧳 {bookingSummary.checkedBaggageKg} kg
                      </strong>
                    </div>
                  </div>
                  <div style={{ padding: '28px 0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
                    <div>
                      <span style={{ fontSize: '12px', color: '#64748b', fontWeight: '600' }}>Parkur</span>
                      <span style={{ fontSize: '20px', fontWeight: '700', color: '#1e293b', display: 'block' }}>{bookingSummary.origin} ➔ {bookingSummary.destination}</span>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <span style={{ fontSize: '12px', color: '#64748b', fontWeight: '600' }}>Tarih / Saat</span>
                      <span style={{ fontSize: '16px', fontWeight: '600', color: '#1e293b', display: 'block' }}>{new Date(bookingSummary.departureTime).toLocaleString('tr-TR')}</span>
                    </div>
                  </div>
                  <div style={{ backgroundColor: '#f8fafc', padding: '24px', borderRadius: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', border: '1px solid #e2e8f0', flexWrap: 'wrap', gap: '16px' }}>
                    <div>
                      <span style={{ fontSize: '12px', color: '#64748b', fontWeight: '600' }}>
                        Ödenen Toplam Tutar {bookingSummary.isBusiness ? '(Business 1,5x)' : '(Economy 1,0x)'}
                      </span>
                      <div style={{ fontSize: '26px', fontWeight: '800', color: '#1e293b' }}>{bookingSummary.price.toLocaleString('tr-TR')} <span style={{ fontSize: '15px', fontWeight: '500' }}>TL</span></div>
                    </div>
                    <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                      <a
                        href={getTicketPdfUrl(bookingSummary.pnr, bookingSummary.passengerLastName)}
                        style={{ backgroundColor: '#10b981', color: 'white', padding: '14px 24px', borderRadius: '12px', fontWeight: '700', fontSize: '14px', textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}
                      >
                        Bileti İndir (PDF)
                      </a>
                      <button 
                        onClick={() => {
                          setBookingSummary(null);
                          setSelectedFlight(null);
                          setChosenSeat(null);
                          setPassengerIdentity('');
                        }}
                        style={{ backgroundColor: '#2563eb', color: 'white', border: 'none', padding: '14px 24px', borderRadius: '12px', fontWeight: '600', cursor: 'pointer' }}
                      >
                        Yeni Arama Yap
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div style={{ display: pendingOrder || bookingSummary ? 'none' : 'block' }}>
                {/* UÇUŞ ARAMA BARI */}
                <div style={{ 
                  backgroundColor: 'rgba(255, 255, 255, 0.98)', 
                  backdropFilter: 'blur(16px)', 
                  padding: '28px 32px', 
                  borderRadius: '24px', 
                  boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.16), 0 0 0 1px rgba(255, 255, 255, 0.8) inset', 
                  marginBottom: '28px', 
                  border: '1px solid #e2e8f0' 
                }}>
                  <form className="skywings-search-form" onSubmit={handleSearch} style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr 1fr auto', gap: '12px', alignItems: 'center' }}>
                    <div style={{ backgroundColor: '#f8fafc', padding: '12px 16px', borderRadius: '16px', border: '1px solid #e2e8f0' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', fontWeight: '800', color: '#64748b', letterSpacing: '0.5px', marginBottom: '4px' }}>
                        <MapPin size={13} color="#2563eb" /> KALKIŞ NOKTASI
                      </label>
                      <select value={origin} onChange={(e) => setOrigin(e.target.value)} style={{ width: '100%', border: 'none', backgroundColor: 'transparent', fontSize: '14px', color: '#0f172a', fontWeight: '700', outline: 'none', cursor: 'pointer', padding: 0 }}>
                        <option value="">Tüm Havalimanları</option>
                        <option value="CITY:İstanbul">İstanbul (Tümü)</option>
                        <option value="CITY:Muğla">Muğla (Tümü)</option>
                        {airports.map(a => (
                          <option key={a.id} value={a.iata_code}>{a.city} - {a.name} ({a.iata_code})</option>
                        ))}
                      </select>
                    </div>

                    <button
                      type="button"
                      onClick={handleSwapLocations}
                      title="Kalkış ve Varış Noktalarını Değiştir"
                      style={{
                        backgroundColor: '#eff6ff',
                        color: '#2563eb',
                        border: '1px solid #bfdbfe',
                        width: '40px',
                        height: '40px',
                        borderRadius: '50%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                        flexShrink: 0
                      }}
                    >
                      <ArrowRightLeft size={16} />
                    </button>

                    <div style={{ backgroundColor: '#f8fafc', padding: '12px 16px', borderRadius: '16px', border: '1px solid #e2e8f0' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', fontWeight: '800', color: '#64748b', letterSpacing: '0.5px', marginBottom: '4px' }}>
                        <MapPin size={13} color="#10b981" /> VARIŞ NOKTASI
                      </label>
                      <select value={destination} onChange={(e) => setDestination(e.target.value)} style={{ width: '100%', border: 'none', backgroundColor: 'transparent', fontSize: '14px', color: '#0f172a', fontWeight: '700', outline: 'none', cursor: 'pointer', padding: 0 }}>
                        <option value="">Tüm Havalimanları</option>
                        <option value="CITY:İstanbul">İstanbul (Tümü)</option>
                        <option value="CITY:Muğla">Muğla (Tümü)</option>
                        {airports.map(a => (
                          <option key={a.id} value={a.iata_code}>{a.city} - {a.name} ({a.iata_code})</option>
                        ))}
                      </select>
                    </div>

                    <div style={{ backgroundColor: '#f8fafc', padding: '12px 16px', borderRadius: '16px', border: '1px solid #e2e8f0' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', fontWeight: '800', color: '#64748b', letterSpacing: '0.5px', marginBottom: '4px' }}>
                        <Calendar size={13} color="#6366f1" /> GİDİŞ TARİHİ
                      </label>
                      <input
                        type="date"
                        required
                        min={todayStr}
                        value={departureDate}
                        onChange={(e) => {
                          setDepartureDate(e.target.value);
                        }}
                        style={{ width: '100%', border: 'none', backgroundColor: 'transparent', fontSize: '14px', color: '#0f172a', fontWeight: '700', outline: 'none', cursor: 'pointer', padding: 0, fontFamily: 'inherit' }}
                      />
                    </div>

                    <button type="submit" style={{ 
                      background: 'linear-gradient(135deg, #2563eb 0%, #0284c7 100%)', 
                      color: 'white', 
                      border: 'none', 
                      padding: '0 26px', 
                      borderRadius: '16px', 
                      fontWeight: '800', 
                      fontSize: '15px', 
                      cursor: 'pointer', 
                      display: 'flex', 
                      justifyContent: 'center', 
                      alignItems: 'center', 
                      gap: '8px', 
                      boxShadow: '0 10px 20px -5px rgba(37,99,235,0.45)', 
                      height: '56px',
                      whiteSpace: 'nowrap'
                    }}>
                      <Search size={18} /> Uçuş Bul
                    </button>
                  </form>
                </div>

                <ErrorBanner message={errorMessage || searchError || loadError} />
                {isInitialLoading && <LoadingSpinner text="Havalimanları ve uçuş ağı yükleniyor..." />}
                {isSearching && <LoadingSpinner text="Uygun seferler aranıyor..." />}

                {/* UÇUŞ SONUÇLARI */}
                {hasSearched && !isSearching && (
                  <div ref={resultsSectionRef} style={{ marginBottom: '36px', scrollMarginTop: '96px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' }}>
                      <h3 style={{ fontSize: '20px', fontWeight: '800', margin: 0, color: '#0f172a' }}>
                        Müsait Seferler ({filteredAndSortedResults.length})
                      </h3>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', backgroundColor: '#ffffff', padding: '6px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                        <span style={{ fontSize: '12px', fontWeight: '700', color: '#64748b', paddingLeft: '8px' }}>Sırala:</span>
                        {[
                          { id: 'price', label: 'En Ucuz' },
                          { id: 'time', label: 'Kalkış Saati' },
                          { id: 'duration', label: 'En Kısa Süre' }
                        ].map(opt => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setSortBy(opt.id)}
                            style={{
                              padding: '6px 12px',
                              borderRadius: '8px',
                              border: 'none',
                              fontSize: '12px',
                              fontWeight: '700',
                              cursor: 'pointer',
                              backgroundColor: sortBy === opt.id ? '#2563eb' : 'transparent',
                              color: sortBy === opt.id ? '#ffffff' : '#475569'
                            }}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* 7 GÜNLÜK TARİH FİYAT ŞERİDİ */}
                    {origin && destination && departureDate && (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(110px, 1fr))', gap: '10px', marginBottom: '20px', overflowX: 'auto', paddingBottom: '4px' }}>
                        {stripDates.map((dStr) => {
                          const isSelectedDay = dStr === departureDate;
                          const priceText = isDailyLoading ? '...' : getPriceForDate(dStr);
                          const noFlight = priceText === 'Sefer yok';
                          return (
                            <button
                              key={dStr}
                              type="button"
                              disabled={isDailyLoading}
                              onClick={() => handleStripDateSelect(dStr)}
                              style={{
                                backgroundColor: isSelectedDay ? '#eff6ff' : '#ffffff',
                                border: isSelectedDay ? '2px solid #2563eb' : '1px solid #e2e8f0',
                                borderRadius: '14px',
                                padding: '10px 8px',
                                cursor: 'pointer',
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                gap: '4px',
                                textAlign: 'center',
                                boxShadow: isSelectedDay ? '0 4px 12px rgba(37, 99, 235, 0.14)' : 'none'
                              }}
                            >
                              <span style={{ fontSize: '11px', fontWeight: isSelectedDay ? '800' : '700', color: isSelectedDay ? '#2563eb' : '#64748b' }}>
                                {formatStripDate(dStr)}
                              </span>
                              <span style={{ fontSize: '13px', fontWeight: '800', color: noFlight ? '#94a3b8' : isSelectedDay ? '#1d4ed8' : '#0f172a' }}>
                                {priceText}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* HIZLI FİLTRELER */}
                    {searchResults.length > 0 && (
                      <div style={{ backgroundColor: '#ffffff', padding: '14px 20px', borderRadius: '16px', border: '1px solid #e2e8f0', marginBottom: '20px', display: 'flex', flexWrap: 'wrap', gap: '16px', alignItems: 'center' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: '800', color: '#475569' }}>
                          <SlidersHorizontal size={14} color="#2563eb" /> Filtreler:
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <span style={{ fontSize: '12px', color: '#64748b', fontWeight: '600' }}>Saat:</span>
                          {[
                            { id: 'ALL', label: 'Tümü' },
                            { id: '00-06', label: '00–06' },
                            { id: '06-12', label: '06–12' },
                            { id: '12-18', label: '12–18' },
                            { id: '18-24', label: '18–24' }
                          ].map(t => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => setTimeFilter(t.id)}
                              style={{
                                padding: '4px 10px',
                                borderRadius: '8px',
                                border: timeFilter === t.id ? '1px solid #2563eb' : '1px solid #e2e8f0',
                                backgroundColor: timeFilter === t.id ? '#eff6ff' : '#f8fafc',
                                color: timeFilter === t.id ? '#2563eb' : '#475569',
                                fontSize: '12px',
                                fontWeight: '600',
                                cursor: 'pointer'
                              }}
                            >
                              {t.label}
                            </button>
                          ))}
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                          <span style={{ fontSize: '12px', color: '#64748b', fontWeight: '600' }}>Havayolu:</span>
                          {[
                            { id: 'ALL', label: 'Tümü' },
                            { id: 'TK', label: 'THY' },
                            { id: 'PC', label: 'Pegasus' },
                            { id: 'VF', label: 'AJet' }
                          ].map(a => (
                            <button
                              key={a.id}
                              type="button"
                              onClick={() => setAirlineFilter(a.id)}
                              style={{
                                padding: '4px 10px',
                                borderRadius: '8px',
                                border: airlineFilter === a.id ? '1px solid #2563eb' : '1px solid #e2e8f0',
                                backgroundColor: airlineFilter === a.id ? '#eff6ff' : '#f8fafc',
                                color: airlineFilter === a.id ? '#2563eb' : '#475569',
                                fontSize: '12px',
                                fontWeight: '600',
                                cursor: 'pointer'
                              }}
                            >
                              {a.label}
                            </button>
                          ))}
                        </div>

                        {isIstanbulSearch && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: '12px', color: '#64748b', fontWeight: '600' }}>İstanbul Havalimanı:</span>
                            {[
                              { id: 'ALL', label: 'Tümü' },
                              { id: 'IST', label: 'IST' },
                              { id: 'SAW', label: 'SAW' }
                            ].map(ap => (
                              <button
                                key={ap.id}
                                type="button"
                                onClick={() => setAirportFilter(ap.id)}
                                style={{
                                  padding: '4px 10px',
                                  borderRadius: '8px',
                                  border: airportFilter === ap.id ? '1px solid #2563eb' : '1px solid #e2e8f0',
                                  backgroundColor: airportFilter === ap.id ? '#eff6ff' : '#f8fafc',
                                  color: airportFilter === ap.id ? '#2563eb' : '#475569',
                                  fontSize: '12px',
                                  fontWeight: '600',
                                  cursor: 'pointer'
                                }}
                              >
                                {ap.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* OBİLET TARZI UÇUŞ KARTLARI */}
                    {filteredAndSortedResults.length === 0 ? (
                      <div style={{ backgroundColor: '#ffffff', padding: '40px', borderRadius: '16px', textAlign: 'center', color: '#64748b', border: '1px solid #e2e8f0', fontWeight: '500' }}>
                        Seçtiğiniz kriterlere veya filtrelere uygun uçuş bulunamadı.
                      </div>
                    ) : (
                      <div style={{ display: 'grid', gap: '16px' }}>
                        {filteredAndSortedResults.map(flight => {
                          const isSelected = selectedFlight?.flight_id === flight.flight_id;
                          const statusBadge = STATUS_LABELS[flight.status] || STATUS_LABELS.SCHEDULED;
                          const isCancelled = flight.status === 'CANCELLED';
                          const isFull = !isCancelled && flight.available_seats === 0;
                          const isDisabled = isCancelled || isFull;
                          const isLowSeats = !isCancelled && flight.available_seats >= 1 && flight.available_seats <= 5;
                          const airlineCode = (flight.airline_code || flight.flight_number?.slice(0, 2) || '').toUpperCase();
                          const airlineBadge = AIRLINE_BADGES[airlineCode];
                          const isCheapest = minFilteredPrice !== null && !isDisabled && Number(flight.base_price) === minFilteredPrice;

                          return (
                            <div
                              key={flight.flight_id}
                              style={{
                                backgroundColor: isSelected ? '#f8faff' : '#ffffff',
                                padding: '24px 28px',
                                borderRadius: '20px',
                                border: isSelected ? '2px solid #2563eb' : '1px solid #e2e8f0',
                                boxShadow: isSelected ? '0 12px 24px rgba(37, 99, 235, 0.12)' : '0 4px 12px rgba(0,0,0,0.03)',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                flexWrap: 'wrap',
                                gap: '20px',
                                opacity: isDisabled ? 0.75 : 1
                              }}
                            >
                              <div style={{ minWidth: '190px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px', flexWrap: 'wrap' }}>
                                  <span style={{ fontSize: '16px', fontWeight: '800', color: '#0f172a' }}>
                                    {flight.airline_name || 'Havayolu'}
                                  </span>
                                  {airlineBadge && (
                                    <span style={{
                                      backgroundColor: airlineBadge.bg,
                                      color: airlineBadge.color,
                                      border: `1px solid ${airlineBadge.border}`,
                                      padding: '2px 8px',
                                      borderRadius: '6px',
                                      fontSize: '11px',
                                      fontWeight: '800'
                                    }}>
                                      {airlineBadge.label}
                                    </span>
                                  )}
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                  <span style={{ backgroundColor: '#eff6ff', color: '#2563eb', padding: '4px 10px', borderRadius: '8px', fontSize: '12px', fontWeight: '700' }}>
                                    {flight.flight_number}
                                  </span>
                                  <span style={{ backgroundColor: statusBadge.bg, color: statusBadge.color, padding: '4px 10px', borderRadius: '8px', fontSize: '12px', fontWeight: '700' }}>
                                    {statusBadge.text}
                                  </span>
                                </div>
                              </div>

                              <div style={{ display: 'flex', alignItems: 'center', gap: '20px', flex: 1, justifyContent: 'center', minWidth: '260px' }}>
                                <div style={{ textAlign: 'center' }}>
                                  <div style={{ fontSize: '22px', fontWeight: '800', color: '#0f172a' }}>{formatTimeOnly(flight.departure_time)}</div>
                                  <div style={{ fontSize: '13px', fontWeight: '700', color: '#475569' }}>{flight.departure_code}</div>
                                  <div style={{ fontSize: '11px', color: '#94a3b8' }}>{flight.departure_city}</div>
                                </div>

                                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: '110px' }}>
                                  <span style={{ fontSize: '12px', fontWeight: '700', color: '#64748b', display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '4px' }}>
                                    <Clock size={13} /> {formatDuration(flight.duration_minutes)}
                                  </span>
                                  <div style={{ width: '100%', height: '2px', backgroundColor: '#cbd5e1', position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                    <Plane size={14} color="#2563eb" style={{ backgroundColor: isSelected ? '#f8faff' : '#ffffff', padding: '0 4px' }} />
                                  </div>
                                  <span style={{ fontSize: '11px', color: '#10b981', fontWeight: '700', marginTop: '4px' }}>Direkt</span>
                                </div>

                                <div style={{ textAlign: 'center' }}>
                                  <div style={{ fontSize: '22px', fontWeight: '800', color: '#0f172a' }}>{formatTimeOnly(flight.arrival_time)}</div>
                                  <div style={{ fontSize: '13px', fontWeight: '700', color: '#475569' }}>{flight.arrival_code}</div>
                                  <div style={{ fontSize: '11px', color: '#94a3b8' }}>{flight.arrival_city}</div>
                                </div>
                              </div>

                              <div style={{ display: 'flex', alignItems: 'center', gap: '20px', flexWrap: 'wrap' }}>
                                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '6px' }}>
                                  <span style={{ backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', padding: '5px 10px', borderRadius: '8px', fontSize: '12px', fontWeight: '700', color: '#334155', display: 'flex', alignItems: 'center', gap: '5px' }}>
                                    🧳 {flight.checked_baggage_kg ?? 15} kg
                                  </span>
                                  {isLowSeats && (
                                    <span style={{ backgroundColor: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca', padding: '3px 8px', borderRadius: '6px', fontSize: '11px', fontWeight: '800' }}>
                                      Son {flight.available_seats} koltuk!
                                    </span>
                                  )}
                                  {isFull && (
                                    <span style={{ backgroundColor: '#f1f5f9', color: '#64748b', padding: '3px 8px', borderRadius: '6px', fontSize: '11px', fontWeight: '800' }}>
                                      Dolu
                                    </span>
                                  )}
                                </div>

                                <div style={{ textAlign: 'right', minWidth: '110px' }}>
                                  {isCheapest && (
                                    <span style={{
                                      display: 'inline-block',
                                      backgroundColor: '#dcfce7',
                                      color: '#15803d',
                                      border: '1px solid #86efac',
                                      padding: '2px 8px',
                                      borderRadius: '999px',
                                      fontSize: '11px',
                                      fontWeight: '800',
                                      marginBottom: '4px'
                                    }}>
                                      En Ucuz
                                    </span>
                                  )}
                                  <span style={{ display: 'block', fontSize: '24px', fontWeight: '800', color: isCheapest ? '#15803d' : '#0f172a' }}>
                                    {Number(flight.base_price).toLocaleString('tr-TR')} TL
                                  </span>
                                  <small style={{ display: 'block', color: '#64748b', fontSize: '11px', fontWeight: '600' }}>Tek Yön</small>
                                </div>

                                <button 
                                  disabled={isDisabled}
                                  onClick={() => handleSelectFlightForSeats(flight)}
                                  style={{
                                    background: isDisabled ? '#94a3b8' : (isSelected ? 'linear-gradient(135deg, #10b981 0%, #059669 100%)' : 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)'),
                                    color: 'white',
                                    border: 'none',
                                    padding: '14px 24px',
                                    borderRadius: '12px',
                                    fontWeight: '700',
                                    fontSize: '14px',
                                    cursor: isDisabled ? 'not-allowed' : 'pointer',
                                    minWidth: '132px',
                                    boxShadow: isDisabled ? 'none' : '0 6px 14px rgba(37, 99, 235, 0.25)'
                                  }}
                                >
                                  {isCancelled ? 'İptal' : isFull ? 'Dolu' : isSelected ? '✓ Seçildi' : 'Koltuk Seç'}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* KOLTUK VE YOLCU FORMU (OTOMATİK KAYDIRMA + ADIM ÇUBUĞU) */}
                {selectedFlight && (
                  <div ref={seatSectionRef} style={{ scrollMarginTop: '92px', marginTop: '32px' }}>
                    {/* 3 Adımlı Rezervasyon İlerleme Çubuğu */}
                    <div style={{
                      backgroundColor: '#ffffff',
                      borderRadius: '18px',
                      padding: '16px 24px',
                      border: '1px solid #dbeafe',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: '12px',
                      boxShadow: '0 4px 14px rgba(37, 99, 235, 0.06)'
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13px', fontWeight: '700', color: '#10b981' }}>
                        <span style={{ width: '26px', height: '26px', borderRadius: '50%', backgroundColor: '#dcfce7', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>✓</span>
                        <span>1. Uçuş Seçildi ({selectedFlight.flight_number})</span>
                      </div>
                      <ArrowRight size={16} color="#94a3b8" />
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13px', fontWeight: '800', color: chosenSeat ? '#10b981' : '#2563eb' }}>
                        <span style={{ width: '26px', height: '26px', borderRadius: '50%', backgroundColor: chosenSeat ? '#dcfce7' : '#dbeafe', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                          {chosenSeat ? '✓' : '2'}
                        </span>
                        <span>2. Kabin Koltuk Seçimi {chosenSeat ? `(${chosenSeat.seat_number})` : ''}</span>
                      </div>
                      <ArrowRight size={16} color="#94a3b8" />
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13px', fontWeight: '700', color: chosenSeat ? '#2563eb' : '#94a3b8' }}>
                        <span style={{ width: '26px', height: '26px', borderRadius: '50%', backgroundColor: chosenSeat ? '#dbeafe' : '#f1f5f9', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>3</span>
                        <span>3. Yolcu Bilgileri & Termal Makbuz</span>
                      </div>
                    </div>

                    <SeatSelection 
                      key={selectedFlight.flight_id}
                      flight={selectedFlight} 
                      onSeatSelect={handleSeatChosen}
                      keepLockOnUnmount={true}
                      pausePolling={Boolean(pendingOrder || bookingSummary)}
                    />

                    {chosenSeat && (
                      <div ref={passengerFormRef} style={{ scrollMarginTop: '96px', backgroundColor: '#ffffff', padding: '36px', borderRadius: '24px', border: '2px solid #bfdbfe', boxShadow: '0 20px 40px rgba(37, 99, 235, 0.08)', marginTop: '28px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', marginBottom: '24px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                            <div style={{ backgroundColor: '#eff6ff', padding: '10px', borderRadius: '12px' }}>
                              <User size={22} color="#2563eb" />
                            </div>
                            <div>
                              <h3 style={{ margin: 0, fontSize: '20px', fontWeight: '800', color: '#0f172a' }}>Yolcu İletişim ve Kimlik Bilgileri</h3>
                              <span style={{ fontSize: '13px', color: '#64748b' }}>Seçili Koltuk: <strong style={{ color: '#2563eb' }}>{chosenSeat.seat_number}</strong> · Bilet PDF’ini ödeme sonrası indirebilirsiniz</span>
                            </div>
                          </div>
                          {!user && (
                            <span style={{ backgroundColor: '#fef3c7', color: '#b45309', padding: '6px 12px', borderRadius: '10px', fontSize: '12px', fontWeight: '700' }}>
                              Satın alma adımı için giriş yapmanız istenir
                            </span>
                          )}
                        </div>
                        <ErrorBanner message={errorMessage} />
                        <form onSubmit={handleProceedToPayment} style={{ display: 'grid', gap: '20px' }}>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
                            <div>
                              <label style={{ display: 'block', marginBottom: '8px', fontSize: '13px', fontWeight: '700', color: '#475569' }}>Ad</label>
                              <input 
                                type="text" 
                                required 
                                value={passengerFirstName} 
                                onChange={(e) => setPassengerFirstName(e.target.value)} 
                                placeholder="Örn: Melike" 
                                style={{ width: '100%', padding: '14px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '14px', fontWeight: '500', color: '#1e293b', backgroundColor: '#f8fafc', boxSizing: 'border-box' }} 
                              />
                            </div>
                            <div>
                              <label style={{ display: 'block', marginBottom: '8px', fontSize: '13px', fontWeight: '700', color: '#475569' }}>Soyad</label>
                              <input 
                                type="text" 
                                required 
                                value={passengerLastName} 
                                onChange={(e) => setPassengerLastName(e.target.value)} 
                                placeholder="Örn: Yılmaz" 
                                style={{ width: '100%', padding: '14px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '14px', fontWeight: '500', color: '#1e293b', backgroundColor: '#f8fafc', boxSizing: 'border-box' }} 
                              />
                            </div>
                          </div>

                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '16px' }}>
                            <div>
                              <label style={{ display: 'block', marginBottom: '8px', fontSize: '13px', fontWeight: '700', color: '#475569' }}>Belge Tipi</label>
                              <select value={docType} onChange={(e) => { setDocType(e.target.value); setPassengerIdentity(''); }} style={{ width: '100%', padding: '14px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '14px', fontWeight: '600', color: '#1e293b', backgroundColor: '#f8fafc', boxSizing: 'border-box' }}>
                                <option value="TC">T.C. Kimlik</option>
                                <option value="PASSPORT">Pasaport</option>
                              </select>
                            </div>
                            <div>
                              <label style={{ display: 'block', marginBottom: '8px', fontSize: '13px', fontWeight: '700', color: '#475569' }}>{docType === 'TC' ? 'T.C. Kimlik Numarası' : 'Pasaport Numarası'}</label>
                              <input 
                                type="text" 
                                required 
                                maxLength={docType === 'TC' ? 11 : 20}
                                value={passengerIdentity} 
                                onChange={(e) => setPassengerIdentity(e.target.value)} 
                                placeholder={docType === 'TC' ? '11 Haneli T.C. No' : '5-20 Karakter Pasaport No'} 
                                style={{ width: '100%', padding: '14px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '14px', fontWeight: '500', color: '#1e293b', backgroundColor: '#f8fafc', boxSizing: 'border-box' }} 
                              />
                            </div>
                          </div>

                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
                            <div>
                              <label style={{ display: 'block', marginBottom: '8px', fontSize: '13px', fontWeight: '700', color: '#475569' }}>E-posta Adresi</label>
                              <input 
                                type="email" 
                                required 
                                value={passengerEmail} 
                                onChange={(e) => setPassengerEmail(e.target.value)} 
                                placeholder="ornek@email.com" 
                                style={{ width: '100%', padding: '14px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '14px', fontWeight: '500', color: '#1e293b', backgroundColor: '#f8fafc', boxSizing: 'border-box' }} 
                              />
                            </div>
                            <div>
                              <label style={{ display: 'block', marginBottom: '8px', fontSize: '13px', fontWeight: '700', color: '#475569' }}>Cep Telefonu</label>
                              <input 
                                type="tel" 
                                required 
                                maxLength={20}
                                value={passengerPhone} 
                                onChange={(e) => setPassengerPhone(e.target.value)} 
                                placeholder="+905551234567" 
                                style={{ width: '100%', padding: '14px', borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '14px', fontWeight: '500', color: '#1e293b', backgroundColor: '#f8fafc', boxSizing: 'border-box' }} 
                              />
                            </div>
                          </div>

                          <button type="submit" style={{ background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)', color: 'white', border: 'none', padding: '18px', borderRadius: '14px', fontWeight: '800', fontSize: '16px', cursor: 'pointer', marginTop: '6px', boxShadow: '0 10px 20px -5px rgba(16, 185, 129, 0.4)' }}>
                            Ödeme Adımına Geç ({chosenSeat.calculatedPrice.toLocaleString('tr-TR')} TL) ➔
                          </button>
                        </form>
                      </div>
                    )}
                  </div>
                )}

                {/* POPÜLER ROTALAR (TIKLANABİLİR) */}
                <div style={{ marginTop: '36px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '20px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <div style={{ backgroundColor: '#dbeafe', padding: '8px', borderRadius: '10px', display: 'flex' }}>
                        <Compass size={20} color="#2563eb" />
                      </div>
                      <div>
                        <h3 style={{ margin: 0, fontSize: '20px', fontWeight: '800', color: '#0f172a' }}>Popüler Uçuş Rotaları</h3>
                        <span style={{ fontSize: '13px', color: '#64748b' }}>Seferleri anında listelemek için dilediğiniz rotaya tıklayın</span>
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '22px' }}>
                    {POPULAR_SHOWCASE.map((item, idx) => (
                      <div
                        key={idx}
                        role="button"
                        tabIndex={0}
                        onClick={() => handlePopularRouteClick(item.origin, item.destination)}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') handlePopularRouteClick(item.origin, item.destination); }}
                        className="skywings-hover-card"
                        style={{ backgroundColor: '#ffffff', borderRadius: '20px', overflow: 'hidden', border: '1px solid #e2e8f0', boxShadow: '0 8px 20px rgba(0,0,0,0.04)', cursor: 'pointer' }}
                      >
                        <div style={{ height: '165px', width: '100%', backgroundImage: `linear-gradient(to top, rgba(15,23,42,0.65) 0%, transparent 55%), url(${item.img})`, backgroundSize: 'cover', backgroundPosition: 'center', position: 'relative', backgroundColor: '#cbd5e1' }}>
                          <span style={{ position: 'absolute', top: '12px', left: '12px', backgroundColor: 'rgba(15, 23, 42, 0.72)', backdropFilter: 'blur(6px)', color: '#f8fafc', padding: '4px 10px', borderRadius: '8px', fontSize: '11px', fontWeight: '700' }}>
                            {item.tag}
                          </span>
                        </div>
                        <div style={{ padding: '18px 20px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                            <span style={{ fontSize: '16px', fontWeight: '800', color: '#0f172a' }}>{item.title}</span>
                            <span style={{ fontSize: '12px', fontWeight: '700', color: '#2563eb' }}>Seferleri Gör →</span>
                          </div>
                          <div style={{ fontSize: '13px', color: '#64748b' }}>{item.desc}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 3 ADIMDA KOLAY BİLETLEME REHBERİ */}
                <div style={{
                  marginTop: '36px',
                  background: 'linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%)',
                  borderRadius: '24px',
                  padding: '32px',
                  color: '#ffffff',
                  boxShadow: '0 20px 35px -10px rgba(15, 23, 42, 0.25)'
                }}>
                  <div style={{ textAlign: 'center', marginBottom: '26px' }}>
                    <span style={{ fontSize: '11px', fontWeight: '800', letterSpacing: '1.5px', color: '#38bdf8' }}>NASIL ÇALIŞIR?</span>
                    <h3 style={{ margin: '6px 0 0 0', fontSize: '22px', fontWeight: '800' }}>3 Adımda Hızlı ve Güvenli Uçak Bileti</h3>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '20px' }}>
                    {[
                      { icon: Search, step: '01', title: 'Seferleri Karşılaştır', desc: 'Farklı havayollarının saat, fiyat ve bagaj haklarını tek ekranda filtreleyerek seçin.' },
                      { icon: Luggage, step: '02', title: 'Kabinden Koltuğunu Kilitle', desc: 'Uçak gövde haritasından Business veya Economy koltuğunuzu 10 dakika adınıza ayırın.' },
                      { icon: Ticket, step: '03', title: 'PNR ve PDF Biletini Al', desc: 'Termal makbuz ekranından ödemeyi onaylayın, PNR kodunuz ve PDF biletiniz anında oluşsun.' }
                    ].map((card) => {
                      const CardIcon = card.icon;
                      return (
                        <div key={card.step} style={{ backgroundColor: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: '18px', padding: '22px' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                            <div style={{ backgroundColor: 'rgba(56, 189, 248, 0.2)', padding: '10px', borderRadius: '12px', display: 'flex' }}>
                              <CardIcon size={20} color="#38bdf8" />
                            </div>
                            <span style={{ fontSize: '13px', fontWeight: '900', color: '#7dd3fc' }}>ADIM {card.step}</span>
                          </div>
                          <h4 style={{ margin: '0 0 8px 0', fontSize: '16px', fontWeight: '800', color: '#ffffff' }}>{card.title}</h4>
                          <p style={{ margin: 0, fontSize: '13px', color: '#cbd5e1', lineHeight: '1.6' }}>{card.desc}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* HARİTA */}
                <div style={{ marginTop: '36px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '18px' }}>
                    <div style={{ backgroundColor: '#dbeafe', padding: '8px', borderRadius: '10px', display: 'flex' }}>
                      <Route size={20} color="#2563eb" />
                    </div>
                    <div>
                      <h3 style={{ margin: 0, fontSize: '20px', fontWeight: '800', color: '#0f172a' }}>Uçuş Rotaları ve Havalimanları Haritası</h3>
                      <span style={{ fontSize: '13px', color: '#64748b' }}>Türkiye genelindeki 20 havalimanı ve {routes.length} aktif uçuş hattı</span>
                    </div>
                  </div>
                  <div style={{ height: '480px', width: '100%', borderRadius: '24px', overflow: 'hidden', boxShadow: '0 15px 35px rgba(0,0,0,0.06)', border: '1px solid #e2e8f0' }}>
                    <MapContainer center={[39.0, 35.0]} zoom={6} style={{ height: '100%', width: '100%' }}>
                      <TileLayer
                        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                        attribution='&copy; OpenStreetMap'
                      />
                      {airports.map((airport) => (
                        <Marker key={airport.id} position={[airport.latitude, airport.longitude]}>
                          <Popup>
                            <strong>{airport.name} ({airport.iata_code})</strong><br />
                            {airport.city}
                          </Popup>
                        </Marker>
                      ))}
                      {displayedRoutes.map((route, idx) => (
                        <Polyline 
                          key={`${route.departure_code}-${route.arrival_code}-${idx}`} 
                          positions={[
                            [route.departure_lat, route.departure_lng],
                            [route.arrival_lat, route.arrival_lng]
                          ]} 
                          pathOptions={{
                            color: isFilteredMap ? '#dc2626' : '#2563eb',
                            weight: isFilteredMap ? 4 : 2.5,
                            dashArray: isFilteredMap ? undefined : '6, 6',
                            opacity: isFilteredMap ? 0.95 : 0.7
                          }} 
                        >
                          <Popup>
                            <strong>{route.departure_city} ({route.departure_code}) → {route.arrival_city} ({route.arrival_code})</strong><br />
                            {route.flight_count} uçuş{route.min_price != null ? ` · ${Number(route.min_price).toLocaleString('tr-TR')} TL'den başlayan` : ''}
                          </Popup>
                        </Polyline>
                      ))}
                    </MapContainer>
                  </div>
                </div>
            </div>
          </main>
        </>
      )}

      {/* BİLETLERİM SEKMESİ */}
      {activeTab === 'my-bookings' && user && (
        <main style={{ maxWidth: '960px', margin: '60px auto', padding: '0 20px' }}>
          <div style={{ backgroundColor: '#ffffff', padding: '48px', borderRadius: '24px', border: '1px solid #e2e8f0', boxShadow: '0 20px 40px rgba(0,0,0,0.05)' }}>
            <h2 style={{ margin: '0 0 10px 0', fontSize: '26px', fontWeight: '800', color: '#0f172a' }}>Biletlerim</h2>
            <p style={{ color: '#64748b', fontSize: '15px', marginBottom: '28px' }}>Hesabınızla oluşturduğunuz tüm uçak biletlerini görüntüleyebilir, PDF olarak indirebilir veya onaylı biletlerinizi iptal edebilirsiniz.</p>
            <ErrorBanner message={myBookingsError} />
            {isMyBookingsLoading ? (
              <LoadingSpinner text="Biletleriniz yükleniyor..." />
            ) : myBookings.length === 0 ? (
              <div style={{ backgroundColor: '#f8fafc', padding: '40px', borderRadius: '18px', border: '1px solid #e2e8f0', textAlign: 'center', color: '#64748b', fontSize: '15px', fontWeight: '600' }}>
                Henüz biletiniz yok
              </div>
            ) : (
              <div style={{ display: 'grid', gap: '18px' }}>
                {myBookings.map((b) => {
                  const statusUpper = String(b.booking_status || '').toUpperCase();
                  const flightStatusUpper = String(b.flight_status || '').toUpperCase();
                  const isConfirmed = statusUpper === 'CONFIRMED';
                  const isCancelled = statusUpper === 'CANCELLED';
                  const isPastDeparture = b.departure_time ? new Date(b.departure_time).getTime() <= nowMs : false;
                  const canCancel = isConfirmed && (flightStatusUpper === 'CANCELLED' || (!isPastDeparture && flightStatusUpper !== 'COMPLETED'));
                  return (
                    <div
                      key={b.pnr_code}
                      style={{
                        backgroundColor: '#f8fafc',
                        padding: '24px',
                        borderRadius: '18px',
                        border: '1px solid #e2e8f0',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: '20px'
                      }}
                    >
                      <div style={{ display: 'grid', gap: '8px', fontSize: '14px', color: '#1e293b', flex: 1, minWidth: '260px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                          <span style={{ backgroundColor: '#eff6ff', color: '#2563eb', padding: '4px 10px', borderRadius: '8px', fontSize: '13px', fontWeight: '800', letterSpacing: '0.8px' }}>
                            PNR: {b.pnr_code}
                          </span>
                          <span style={{
                            backgroundColor: isCancelled ? '#fee2e2' : '#dcfce7',
                            color: isCancelled ? '#b91c1c' : '#15803d',
                            padding: '4px 10px',
                            borderRadius: '8px',
                            fontSize: '12px',
                            fontWeight: '700'
                          }}>
                            {isCancelled ? 'İptal Edildi' : isConfirmed ? 'Onaylandı' : b.booking_status}
                          </span>
                        </div>
                        <div style={{ fontSize: '17px', fontWeight: '800', color: '#0f172a' }}>
                          {b.airline_name} · {b.flight_number} ({b.departure_city} ➔ {b.arrival_city})
                        </div>
                        <div style={{ color: '#475569' }}>
                          <strong>Tarih:</strong> {new Date(b.departure_time).toLocaleString('tr-TR')}
                        </div>
                        <div style={{ color: '#475569' }}>
                          <strong>Yolcu:</strong> {b.passenger_first_name} {b.passenger_last_name} • <strong>Koltuk:</strong> <span style={{ color: '#10b981', fontWeight: '700' }}>{b.seat_number}</span>
                        </div>
                        <div style={{ fontSize: '16px', fontWeight: '800', color: '#0f172a' }}>
                          {Number(b.total_price).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
                        <a
                          href={getTicketPdfUrl(b.pnr_code, b.passenger_last_name)}
                          style={{ backgroundColor: '#2563eb', color: 'white', padding: '12px 18px', borderRadius: '12px', fontWeight: '700', fontSize: '13px', textDecoration: 'none' }}
                        >
                          Bileti İndir (PDF)
                        </a>
                        {canCancel && (
                          <button
                            type="button"
                            disabled={cancellingPnr === b.pnr_code}
                            onClick={() => handleCancelMyBooking(b.pnr_code)}
                            style={{
                              backgroundColor: '#fef2f2',
                              color: '#b91c1c',
                              border: '1px solid #fecaca',
                              padding: '12px 18px',
                              borderRadius: '12px',
                              fontWeight: '700',
                              fontSize: '13px',
                              cursor: cancellingPnr === b.pnr_code ? 'wait' : 'pointer',
                              opacity: cancellingPnr === b.pnr_code ? 0.7 : 1
                            }}
                          >
                            {cancellingPnr === b.pnr_code ? 'İptal Ediliyor...' : 'İptal Et'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </main>
      )}

      {/* PNR SEKMESİ */}
      {activeTab === 'pnr' && (
        <main style={{ maxWidth: '900px', margin: '60px auto', padding: '0 20px' }}>
          <div style={{ backgroundColor: '#ffffff', padding: '48px', borderRadius: '24px', border: '1px solid #e2e8f0', boxShadow: '0 20px 40px rgba(0,0,0,0.05)' }}>
            <h2 style={{ margin: '0 0 10px 0', fontSize: '26px', fontWeight: '800', color: '#0f172a' }}>PNR Sorgulama</h2>
            <p style={{ color: '#64748b', fontSize: '15px', marginBottom: '32px' }}>Biletinize ait 6 haneli PNR kodunu ve yolcu soyadını girerek uçuş detaylarınızı görüntüleyebilir ve PDF biletinizi indirebilirsiniz.</p>
            <form className="skywings-pnr-form" onSubmit={handlePnrSearch} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: '14px', marginBottom: '32px' }}>
              <input 
                type="text" 
                required
                maxLength={6}
                placeholder="PNR Kodu (Örn: TK19AB)"
                value={searchPnr}
                onChange={(e) => setSearchPnr(e.target.value)}
                style={{ padding: '16px', borderRadius: '14px', border: '1px solid #cbd5e1', fontSize: '16px', textTransform: 'uppercase', letterSpacing: '1.5px', fontWeight: '700', color: '#1e293b', backgroundColor: '#ffffff' }}
              />
              <input 
                type="text" 
                required
                placeholder="Yolcu Soyadı (Örn: Yılmaz)"
                value={searchLastName}
                onChange={(e) => setSearchLastName(e.target.value)}
                style={{ padding: '16px', borderRadius: '14px', border: '1px solid #cbd5e1', fontSize: '16px', fontWeight: '600', color: '#1e293b', backgroundColor: '#ffffff' }}
              />
              <button type="submit" style={{ backgroundColor: '#2563eb', color: 'white', border: 'none', padding: '0 32px', borderRadius: '14px', fontWeight: '700', fontSize: '15px', cursor: 'pointer', minHeight: '54px' }}>
                Sorgula
              </button>
            </form>
            {!user && (
              <div style={{
                backgroundColor: '#eff6ff',
                border: '1px solid #bfdbfe',
                borderRadius: '14px',
                padding: '14px 18px',
                marginBottom: '24px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '12px',
                fontSize: '14px',
                color: '#1e3a8a',
                fontWeight: '600'
              }}>
                <span>Tüm biletlerinizi tek ekranda görmek ve yönetmek için giriş yapabilirsiniz.</span>
                <button
                  type="button"
                  onClick={() => { setAuthError(''); setIsAuthOpen(true); }}
                  style={{
                    backgroundColor: '#2563eb',
                    color: '#ffffff',
                    border: 'none',
                    padding: '8px 16px',
                    borderRadius: '10px',
                    fontSize: '13px',
                    fontWeight: '700',
                    cursor: 'pointer'
                  }}
                >
                  Tüm biletleriniz için Giriş Yapın
                </button>
              </div>
            )}
            {isPnrLoading && <LoadingSpinner text="Rezervasyon sorgulanıyor..." />}
            <ErrorBanner message={pnrError} />
            {pnrResult === 'NOT_FOUND' && (
              <ErrorBanner message="Girdiğiniz PNR kodu ve soyad bilgisine ait aktif bir rezervasyon bulunamadı." />
            )}
            {pnrResult && pnrResult !== 'NOT_FOUND' && (
              <div style={{ backgroundColor: '#f8fafc', padding: '28px', borderRadius: '18px', border: '1px solid #e2e8f0' }}>
                <h4 style={{ margin: '0 0 18px 0', color: '#2563eb', fontSize: '18px', fontWeight: '700' }}>Rezervasyon Bilgileriniz</h4>
                <div style={{ display: 'grid', gap: '12px', fontSize: '15px', color: '#1e293b' }}>
                  <p style={{ margin: 0 }}><strong>PNR:</strong> {pnrResult.pnr} • <strong>Durum:</strong>{' '}
                    <span style={{ color: pnrResult.status === 'CANCELLED' ? '#b91c1c' : '#15803d', fontWeight: '700' }}>
                      {pnrResult.status === 'CANCELLED' ? 'İptal Edildi' : 'Onaylandı'}
                    </span>
                  </p>
                  <p style={{ margin: 0 }}><strong>Yolcu Ad Soyad:</strong> {pnrResult.passengerName}</p>
                  <p style={{ margin: 0 }}><strong>Havayolu & Sefer:</strong> {pnrResult.airlineName ? `${pnrResult.airlineName} · ` : ''}{pnrResult.flightNumber} ({pnrResult.origin} ➔ {pnrResult.destination})</p>
                  <p style={{ margin: 0 }}><strong>Kalkış:</strong> {new Date(pnrResult.departureTime).toLocaleString('tr-TR')}</p>
                  <p style={{ margin: 0 }}><strong>Koltuk Numarası:</strong> <span style={{ color: '#10b981', fontWeight: '700' }}>{pnrResult.seat}</span></p>
                  <p style={{ margin: 0 }}><strong>Tutar:</strong> {pnrResult.price.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL</p>
                </div>
                <a
                  href={getTicketPdfUrl(pnrResult.pnr, pnrResult.lastName)}
                  style={{ display: 'inline-block', marginTop: '20px', backgroundColor: '#2563eb', color: 'white', padding: '12px 24px', borderRadius: '12px', fontWeight: '700', fontSize: '14px', textDecoration: 'none' }}
                >
                  Bileti İndir (PDF)
                </a>
              </div>
            )}
          </div>
        </main>
      )}

      {/* DESTEK SEKMESİ */}
      {activeTab === 'support' && (
        <main style={{ maxWidth: '900px', margin: '60px auto', padding: '0 20px' }}>
          <div style={{ backgroundColor: '#ffffff', padding: '48px', borderRadius: '24px', border: '1px solid #e2e8f0', boxShadow: '0 20px 40px rgba(0,0,0,0.05)' }}>
            <h2 style={{ margin: '0 0 28px 0', fontSize: '28px', fontWeight: '800', color: '#0f172a' }}>Müşteri Destek & İletişim</h2>
            <div style={{ display: 'grid', gap: '24px' }}>
              <div style={{ backgroundColor: '#f8fafc', padding: '24px', borderRadius: '18px', border: '1px solid #e2e8f0', display: 'flex', alignItems: 'center', gap: '20px' }}>
                <PhoneCall color="#2563eb" size={28} />
                <div>
                  <h4 style={{ margin: 0, fontSize: '18px', fontWeight: '700', color: '#0f172a' }}>7/24 Çağrı Merkezi</h4>
                  <p style={{ margin: '4px 0 0 0', color: '#64748b', fontSize: '15px' }}>+90 850 123 45 67 — Kesintisiz Müşteri Hizmetleri</p>
                </div>
              </div>

              <div style={{ backgroundColor: '#f8fafc', borderRadius: '18px', border: isFaqOpen ? '1px solid #93c5fd' : '1px solid #e2e8f0', overflow: 'hidden', transition: 'border-color 0.2s ease' }}>
                <button
                  type="button"
                  onClick={() => setIsFaqOpen((prev) => !prev)}
                  style={{
                    width: '100%',
                    padding: '24px',
                    background: 'transparent',
                    border: 'none',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '20px',
                    cursor: 'pointer',
                    textAlign: 'left'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '20px' }}>
                    <HelpCircle color="#2563eb" size={28} style={{ flexShrink: 0 }} />
                    <div>
                      <h4 style={{ margin: 0, fontSize: '18px', fontWeight: '700', color: '#0f172a' }}>Sıkça Sorulan Sorular</h4>
                      <p style={{ margin: '4px 0 0 0', color: '#64748b', fontSize: '15px' }}>Bilet iptali, bagaj hakları ve rezervasyon kuralları.</p>
                    </div>
                  </div>
                  <ChevronDown
                    size={22}
                    color="#2563eb"
                    style={{
                      flexShrink: 0,
                      transform: isFaqOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                      transition: 'transform 0.2s ease'
                    }}
                  />
                </button>

                {isFaqOpen && (
                  <div style={{ padding: '0 24px 24px 24px', borderTop: '1px solid #e2e8f0', display: 'grid', gap: '12px', paddingTop: '20px' }}>
                    {FAQ_ITEMS.map((item, idx) => {
                      const isExpanded = openFaqIndex === idx;
                      return (
                        <div
                          key={item.q}
                          style={{
                            backgroundColor: '#ffffff',
                            borderRadius: '14px',
                            border: isExpanded ? '1px solid #bfdbfe' : '1px solid #e2e8f0',
                            overflow: 'hidden'
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => setOpenFaqIndex(isExpanded ? -1 : idx)}
                            style={{
                              width: '100%',
                              padding: '16px 20px',
                              background: 'transparent',
                              border: 'none',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '12px',
                              cursor: 'pointer',
                              textAlign: 'left',
                              fontSize: '15px',
                              fontWeight: '700',
                              color: isExpanded ? '#1d4ed8' : '#0f172a'
                            }}
                          >
                            <span>{item.q}</span>
                            <ChevronDown
                              size={18}
                              color={isExpanded ? '#2563eb' : '#64748b'}
                              style={{
                                flexShrink: 0,
                                transform: isExpanded ? 'rotate(180deg)' : 'rotate(0deg)',
                                transition: 'transform 0.2s ease'
                              }}
                            />
                          </button>
                          {isExpanded && (
                            <div style={{ padding: '0 20px 16px 20px', fontSize: '14px', color: '#475569', lineHeight: '1.6' }}>
                              {item.a}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </main>
      )}

      {/* FOOTER */}
      <footer style={{ backgroundColor: '#0b132b', color: '#94a3b8', padding: '60px 40px 30px 40px', marginTop: '80px', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
        <div style={{ maxWidth: '1240px', margin: '0 auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '40px', paddingBottom: '40px', borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'white', marginBottom: '16px' }}>
              <Plane size={20} color="#38bdf8" />
              <span style={{ fontWeight: '800', fontSize: '18px' }}>SkyWings</span>
            </div>
            <p style={{ fontSize: '13px', lineHeight: '1.6' }}>Farklı havayollarının yurt içi uçuşlarını karşılaştırıp güvenle bilet alabileceğiniz uçak bileti rezervasyon platformu.</p>
          </div>
          <div>
            <h4 style={{ color: 'white', fontSize: '15px', marginBottom: '16px' }}>Hızlı Bağlantılar</h4>
            <div style={{ display: 'grid', gap: '10px', fontSize: '13px', justifyItems: 'start' }}>
              <button
                type="button"
                onClick={() => { handleTabChange('search'); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', padding: 0, cursor: 'pointer', fontSize: '13px', textAlign: 'left' }}
              >
                Uçuş Seferleri
              </button>
              <button
                type="button"
                onClick={() => { handleTabChange('pnr'); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                style={{ background: 'transparent', border: 'none', color: '#94a3b8', padding: 0, cursor: 'pointer', fontSize: '13px', textAlign: 'left' }}
              >
                PNR Sorgulama
              </button>
            </div>
          </div>
          <div>
            <h4 style={{ color: 'white', fontSize: '15px', marginBottom: '16px' }}>Yasal & Güvenlik</h4>
            <div style={{ display: 'grid', gap: '10px', fontSize: '13px' }}>
              <span>Gizlilik Politikası</span>
              <span>Kullanım Koşulları</span>
              <span>KVKK Aydınlatma Metni</span>
            </div>
          </div>
          <div>
            <h4 style={{ color: 'white', fontSize: '15px', marginBottom: '16px' }}>Güvenli Ödeme</h4>
            <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
              <ShieldCheck color="#10b981" size={28} />
              <span style={{ fontSize: '12px' }}>256-Bit SSL Şifreleme ile %100 Güvenli Ödeme Altyapısı</span>
            </div>
          </div>
        </div>
        <div style={{ maxWidth: '1240px', margin: '20px auto 0 auto', textAlign: 'center', fontSize: '12px', color: '#64748b' }}>
          © 2026 SkyWings. Tüm hakları saklıdır.
        </div>
      </footer>
    </div>
  );
}