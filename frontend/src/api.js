import axios from 'axios';

const API_BASE_URL = 'http://localhost:5000/api';
const TOKEN_STORAGE_KEY = 'skywings_access_token';

export const getErrorMessage = (error, fallback = 'Beklenmeyen bir hata oluştu.') => {
  if (!error?.response) {
    return 'Sunucuya ulaşılamadı. Backend çalışıyor mu? (python -m backend)';
  }
  return error.response.data?.detail?.message || fallback;
};

export const getErrorCode = (error) => error?.response?.data?.detail?.code;

export const getAuthToken = () => localStorage.getItem(TOKEN_STORAGE_KEY);
export const setAuthToken = (token) => {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
};
export const clearAuthToken = () => localStorage.removeItem(TOKEN_STORAGE_KEY);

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

api.interceptors.request.use((config) => {
  const token = getAuthToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const url = error?.config?.url || '';
    const isSilentCheck =
      url.includes('/auth/login') ||
      url.includes('/auth/register') ||
      url.includes('/auth/me');
    if (error?.response?.status === 401 && !isSilentCheck) {
      clearAuthToken();
      if (typeof onUnauthorizedCallback === 'function') {
        onUnauthorizedCallback();
      }
    }
    return Promise.reject(error);
  }
);

const routeParams = (origin, destination) => {
  const params = {};
  if (origin) {
    if (origin.startsWith('CITY:')) params.from_city = origin.slice(5);
    else params.from = origin;
  }
  if (destination) {
    if (destination.startsWith('CITY:')) params.to_city = destination.slice(5);
    else params.to = destination;
  }
  return params;
};

export const getAirports = async () => {
  const response = await api.get('/airports');
  return response.data;
};

export const getRoutes = async () => {
  const response = await api.get('/routes');
  return response.data;
};

export const searchFlights = async (origin, destination, date) => {
  const response = await api.get('/flights', {
    params: { ...routeParams(origin, destination), date },
  });
  return response.data;
};

export const getDailyPrices = async (origin, destination, startDate, days = 3) => {
  const response = await api.get('/flights/daily-prices', {
    params: { ...routeParams(origin, destination), start: startDate, days },
  });
  return response.data;
};

export const getSeatsByFlightId = async (flightId) => {
  const response = await api.get(`/flights/${flightId}/seats`, {
    params: { session_id: getSessionId() },
  });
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

export const createBooking = async (bookingData) => {
  const response = await api.post('/bookings', bookingData);
  return response.data;
};

export const getBookingByPnr = async (pnr, lastName) => {
  const params = lastName ? { last_name: lastName } : undefined;
  const response = await api.get(`/bookings/pnr/${encodeURIComponent(pnr)}`, { params });
  return response.data;
};

export const getTicketPdfUrl = (pnr, lastName) => {
  const query = lastName ? `?last_name=${encodeURIComponent(lastName)}` : '';
  return `${API_BASE_URL}/bookings/pnr/${encodeURIComponent(pnr)}/pdf${query}`;
};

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

export const getMyBookings = async () => {
  const response = await api.get('/bookings/my');
  return response.data;
};

export const cancelBooking = async (pnr) => {
  const response = await api.patch(`/bookings/pnr/${encodeURIComponent(pnr)}/cancel`);
  return response.data;
};