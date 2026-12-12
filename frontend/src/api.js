import axios from 'axios';

// Backend sunucunun adresi (backend: `python -m backend`, varsayılan port 5000)
const API_BASE_URL = 'http://localhost:5000/api';
const TOKEN_STORAGE_KEY = 'skywings_access_token';

// Backend hataları {"detail": {"code": "...", "message": "..."}} biçiminde döner.
export const getErrorMessage = (error, fallback = 'Beklenmeyen bir hata oluştu.') => {
  if (!error?.response) {
    return 'Sunucuya ulaşılamadı. Backend çalışıyor mu? (python -m backend)';
  }
  return error.response.data?.detail?.message || fallback;
};

export const getErrorCode = (error) => error?.response?.data?.detail?.code;

// Token yardımcıları
export const getAuthToken = () => localStorage.getItem(TOKEN_STORAGE_KEY);
export const setAuthToken = (token) => {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
};
export const clearAuthToken = () => localStorage.removeItem(TOKEN_STORAGE_KEY);

// Koltuk kilitleri bu tarayıcı sekmesine ait bir oturum kimliğiyle tutulur.
export const getSessionId = () => {
  let sessionId = sessionStorage.getItem('seatSessionId');
  if (!sessionId) {
    sessionId = crypto.randomUUID();
    sessionStorage.setItem('seatSessionId', sessionId);
  }
  return sessionId;
};

let onUnauthorizedCallback = null;
export const setOnUnauthorized = (cb) => {
  onUnauthorizedCallback = cb;
};

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Her isteğe varsa Authorization: Bearer <token> ekle
api.interceptors.request.use((config) => {
  const token = getAuthToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Herhangi bir istek 401 dönerse token'ı sil ve giriş penceresini aç
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const url = error?.config?.url || '';
    const isAuthAttempt = url.includes('/auth/login') || url.includes('/auth/register');
    if (error?.response?.status === 401 && !isAuthAttempt) {
      clearAuthToken();
      if (typeof onUnauthorizedCallback === 'function') {
        onUnauthorizedCallback();
      }
    }
    return Promise.reject(error);
  }
);

// 1. Havalimanlarını ve Rotaları Getir
export const getAirports = async () => {
  const response = await api.get('/airports');
  return response.data;
};

export const getRoutes = async () => {
  const response = await api.get('/routes');
  return response.data;
};

// 2. Uçuşları Ara ve Günlük En Düşük Fiyatları Getir
export const searchFlights = async (origin, destination, date) => {
  const response = await api.get('/flights', {
    params: { from: origin, to: destination, date },
  });
  return response.data;
};

export const getDailyPrices = async (origin, destination, startDate, days = 3) => {
  const response = await api.get('/flights/daily-prices', {
    params: { from: origin, to: destination, start_date: startDate, days },
  });
  return response.data;
};

// 3. Koltuk Durumlarını Getir ve Kilitle / Bırak
export const getSeatsByFlightId = async (flightId) => {
  const response = await api.get(`/flights/${flightId}/seats`);
  return response.data;
};

export const lockSeat = async (seatId, expectedVersion) => {
  const body = { session_id: getSessionId() };
  if (expectedVersion != null) body.expected_version = expectedVersion;
  const response = await api.post(`/seats/${seatId}/lock`, body);
  return response.data;
};

export const releaseSeat = async (seatId) => {
  const response = await api.delete(`/seats/${seatId}/lock`, {
    params: { session_id: getSessionId() },
  });
  return response.data;
};

// 4. Rezervasyon Oluştur (Gerçek Bilet Satın Alma)
export const createBooking = async (bookingData) => {
  const response = await api.post('/bookings', bookingData);
  return response.data;
};

// 5. PNR ile Bilet Sorgula ve PDF Adresi
export const getBookingByPnr = async (pnr, lastName) => {
  const params = lastName ? { last_name: lastName } : undefined;
  const response = await api.get(`/bookings/pnr/${encodeURIComponent(pnr)}`, { params });
  return response.data;
};

export const getTicketPdfUrl = (pnr, lastName) => {
  const query = lastName ? `?last_name=${encodeURIComponent(lastName)}` : '';
  return `${API_BASE_URL}/bookings/pnr/${encodeURIComponent(pnr)}/pdf${query}`;
};

// 6. Gerçek Kullanıcı Girişi / Kayıt / Oturum Doğrulama
export const loginUser = async (credentials) => {
  const response = await api.post('/auth/login', credentials);
  return response.data;
};

export const registerUser = async (userData) => {
  const response = await api.post('/auth/register', userData);
  return response.data;
};

export const getMe = async () => {
  const response = await api.get('/auth/me');
  return response.data;
};

export default api;