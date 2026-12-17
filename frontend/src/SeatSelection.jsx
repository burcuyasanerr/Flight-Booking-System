import { useEffect, useMemo, useRef, useState } from 'react';
import { Plane, Sparkles, Clock, ShieldCheck, CheckCircle2, Info, AlertCircle, Loader2, X, Lock } from 'lucide-react';
import { getErrorMessage, getSeatsByFlightId, lockSeat, releaseSeat } from './api';

const calcRemainingSeconds = (lockedUntilIso) => {
  if (!lockedUntilIso) return 0;
  const diff = Math.floor((new Date(lockedUntilIso).getTime() - Date.now()) / 1000);
  return diff > 0 ? diff : 0;
};

const calcSeatPrice = (basePrice, seat) => {
  const multiplier = Number(seat?.price_multiplier ?? 1);
  return Number((Number(basePrice) * multiplier).toFixed(2));
};

export default function SeatSelection({ flight, onSeatSelect, keepLockOnUnmount = false, pausePolling = false }) {
  const [seats, setSeats] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedSeatId, setSelectedSeatId] = useState(null);
  const [lockingSeatId, setLockingSeatId] = useState(null);
  const [lockedUntil, setLockedUntil] = useState(null);
  const [secondsLeft, setSecondsLeft] = useState(0);

  const lockedSeatIdRef = useRef(null);
  const keepLockRef = useRef(keepLockOnUnmount);

  useEffect(() => {
    keepLockRef.current = keepLockOnUnmount;
  }, [keepLockOnUnmount]);

  const syncMyLockedSeat = (seatList) => {
    const mySeat = seatList.find(
      (s) => s.locked_by_me && calcRemainingSeconds(s.locked_until) > 0
    );

    if (mySeat) {
      const isNew = lockedSeatIdRef.current !== mySeat.id;
      lockedSeatIdRef.current = mySeat.id;
      setSelectedSeatId(mySeat.id);
      setLockedUntil(mySeat.locked_until);
      setSecondsLeft(calcRemainingSeconds(mySeat.locked_until));
      if (isNew) {
        onSeatSelect({
          ...mySeat,
          lockedUntil: mySeat.locked_until,
          calculatedPrice: calcSeatPrice(flight.base_price, mySeat),
        });
      }
    } else if (lockedSeatIdRef.current) {
      lockedSeatIdRef.current = null;
      setSelectedSeatId(null);
      setLockedUntil(null);
      setSecondsLeft(0);
      onSeatSelect(null);
    }
  };

  const loadSeats = async (silent = false) => {
    if (!flight?.flight_id) return;
    if (!silent){
       setLoading(true);
       setError('');
    }
    try {
      const data = await getSeatsByFlightId(flight.flight_id);
      const list = Array.isArray(data) ? data : [];
      setSeats(list);
      syncMyLockedSeat(list);
    } catch (err) {
      if (!silent) {
        setError(getErrorMessage(err, 'Koltuk haritası yüklenemedi.'));
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    const init = async () => {
      if (!flight?.flight_id) return;
      setLoading(true);
      try {
        const data = await getSeatsByFlightId(flight.flight_id);
        if (!active) return;
        const list = Array.isArray(data) ? data : [];
        setSeats(list);
        setError('');
        syncMyLockedSeat(list);
      } catch (err) {
        if (active) setError(getErrorMessage(err, 'Koltuk haritası yüklenemedi.'));
      } finally {
        if (active) setLoading(false);
      }
    };
    init();

    return () => {
      active = false;
      if (lockedSeatIdRef.current && !keepLockRef.current) {
        releaseSeat(lockedSeatIdRef.current).catch(() => {});
        lockedSeatIdRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flight?.flight_id]);

  // 10 saniyede bir otomatik yenileme (ödeme/onay ekranında durur)
  useEffect(() => {
    if (pausePolling || !flight?.flight_id) return undefined;

    const refreshInterval = setInterval(() => {
      loadSeats(true);
    }, 10000);

    return () => {
      clearInterval(refreshInterval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flight?.flight_id, pausePolling]);

  // Backend locked_until zamanına göre canlı kilit sayacı
  useEffect(() => {
    if (!selectedSeatId || !lockedUntil) return undefined;

    const updateCountdown = () => {
      const rem = calcRemainingSeconds(lockedUntil);
      if (rem <= 0) {
        const expiredId = lockedSeatIdRef.current;
        lockedSeatIdRef.current = null;
        setSelectedSeatId(null);
        setLockedUntil(null);
        setSecondsLeft(0);
        onSeatSelect(null);
        if (expiredId) {
          releaseSeat(expiredId).catch(() => {});
        }
        setError('Koltuk kilitleme süreniz doldu. Lütfen tekrar koltuk seçiniz.');
        loadSeats(true);
        return false;
      }
      setSecondsLeft(rem);
      return true;
    };

    const initialTimer = setTimeout(updateCountdown, 0);
    const timer = setInterval(() => {
      if (!updateCountdown()) {
        clearInterval(timer);
      }
    }, 1000);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSeatId, lockedUntil]);

  const handleSeatClick = async (seat) => {
    const status = String(seat.status || '').toUpperCase();
    const isMine = Boolean(seat.locked_by_me) || seat.id === selectedSeatId;
    const isOccupied = seat.is_booked || status === 'BOOKED' || status === 'OCCUPIED';
    const isLockedByOther = status === 'LOCKED' && !isMine;

    if (isOccupied || isLockedByOther || lockingSeatId) return;

    if (isMine) {
      setLockingSeatId(seat.id);
      try {
        await releaseSeat(seat.id);
      } catch {
        // yoksay
      } finally {
        lockedSeatIdRef.current = null;
        setSelectedSeatId(null);
        setLockedUntil(null);
        setSecondsLeft(0);
        onSeatSelect(null);
        setLockingSeatId(null);
        loadSeats(true);
      }
      return;
    }

    setError('');
    setLockingSeatId(seat.id);
    try {
      if (lockedSeatIdRef.current && lockedSeatIdRef.current !== seat.id) {
        await releaseSeat(lockedSeatIdRef.current).catch(() => {});
      }

      const lockRes = await lockSeat(seat.id, seat.version);
      const until = lockRes?.locked_until || null;
      lockedSeatIdRef.current = seat.id;
      setSelectedSeatId(seat.id);
      setLockedUntil(until);
      setSecondsLeft(calcRemainingSeconds(until));

      const calculatedPrice = calcSeatPrice(flight.base_price, seat);

      onSeatSelect({
        ...seat,
        locked_by_me: true,
        locked_until: until,
        lockedUntil: until,
        version: lockRes?.version ?? seat.version,
        calculatedPrice,
      });

      await loadSeats(true);
    } catch (err) {
      setError(getErrorMessage(err, 'Bu koltuk şu anda seçilemiyor. Başka bir koltuk deneyiniz.'));
      await loadSeats(true);
    } finally {
      setLockingSeatId(null);
    }
  };

  const { rows, columnLetters, availableCount, businessSamplePrice } = useMemo(() => {
    const rowMap = new Map();
    const lettersSet = new Set();
    let free = 0;
    let bizPrice = Number((Number(flight.base_price) * 1.5).toFixed(2));

    seats.forEach((seat) => {
      const status = String(seat.status || '').toUpperCase();
      const isMine = Boolean(seat.locked_by_me) || seat.id === selectedSeatId;
      if (!seat.is_booked && status !== 'BOOKED' && status !== 'OCCUPIED' && (status !== 'LOCKED' || isMine)) {
        free += 1;
      }
      if (String(seat.seat_class || '').toUpperCase() === 'BUSINESS') {
        bizPrice = calcSeatPrice(flight.base_price, seat);
      }
      const match = String(seat.seat_number || '').match(/^(\d+)([A-Z]+)$/i);
      const rowNum = match ? Number(match[1]) : 0;
      const colLet = match ? match[2].toUpperCase() : seat.seat_number;
      lettersSet.add(colLet);
      if (!rowMap.has(rowNum)) rowMap.set(rowNum, {});
      rowMap.get(rowNum)[colLet] = seat;
    });

    const sortedRows = Array.from(rowMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([rowNumber, seatMap]) => {
        const rowSeats = Object.values(seatMap);
        const isBusinessRow = rowSeats.some((s) => String(s.seat_class || '').toUpperCase() === 'BUSINESS');
        return { rowNumber, seatMap, isBusinessRow };
      });

    const sortedLetters = Array.from(lettersSet).sort();
    return {
      rows: sortedRows,
      columnLetters: sortedLetters,
      availableCount: free,
      businessSamplePrice: bizPrice,
    };
  }, [seats, selectedSeatId, flight.base_price]);

  const selectedSeatObj = useMemo(
    () => seats.find((s) => s.id === selectedSeatId || s.locked_by_me) || null,
    [seats, selectedSeatId]
  );

  const formatTimer = (sec) => {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  const midIndex = Math.ceil(columnLetters.length / 2);
  const leftCols = columnLetters.slice(0, midIndex);
  const rightCols = columnLetters.slice(midIndex);
  const wingStartRow = Math.max(2, Math.floor(rows.length * 0.3));
  const wingEndRow = Math.max(wingStartRow + 1, Math.floor(rows.length * 0.7));

  return (
    <div style={{
      background: 'linear-gradient(180deg, #0f172a 0%, #1e293b 100%)',
      borderRadius: '28px',
      padding: '32px',
      color: '#f8fafc',
      boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.35)',
      border: '1px solid rgba(148, 163, 184, 0.2)',
      marginTop: '24px'
    }}>
      <style>{`
        .cabin-seat-btn {
          transition: transform 0.16s ease, box-shadow 0.16s ease, background-color 0.16s ease;
        }
        .cabin-seat-btn:hover:not(:disabled) {
          transform: translateY(-3px) scale(1.05);
        }
      `}</style>

      {/* ÜST KABİN BAŞLIĞI */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px', paddingBottom: '24px', borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{ background: 'linear-gradient(135deg, #2563eb 0%, #38bdf8 100%)', padding: '12px', borderRadius: '16px', display: 'flex', boxShadow: '0 8px 20px rgba(37, 99, 235, 0.4)' }}>
            <Plane size={24} color="#ffffff" />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <h3 style={{ margin: 0, fontSize: '20px', fontWeight: '800', color: '#ffffff' }}>
                Kabin İçi Koltuk Seçimi
              </h3>
              <span style={{ backgroundColor: 'rgba(56, 189, 248, 0.18)', color: '#7dd3fc', padding: '3px 10px', borderRadius: '999px', fontSize: '12px', fontWeight: '700' }}>
                {flight.airline_name} · {flight.flight_number}
              </span>
            </div>
            <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: '#94a3b8' }}>
              {flight.departure_city} ({flight.departure_code}) ➔ {flight.arrival_city} ({flight.arrival_code}) · <strong style={{ color: '#38bdf8' }}>{availableCount} boş koltuk</strong>
            </p>
          </div>
        </div>

        {selectedSeatId && secondsLeft > 0 ? (
          <div style={{
            background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.2) 0%, rgba(5, 150, 105, 0.3) 100%)',
            border: '1px solid rgba(52, 211, 153, 0.5)',
            padding: '10px 18px',
            borderRadius: '14px',
            display: 'flex',
            alignItems: 'center',
            gap: '10px'
          }}>
            <Clock size={18} color="#34d399" />
            <div>
              <span style={{ fontSize: '11px', color: '#a7f3d0', display: 'block', fontWeight: '700' }}>KOLTUK SİZE AYRILDI</span>
              <strong style={{ fontSize: '16px', color: '#ffffff', fontVariantNumeric: 'tabular-nums' }}>
                Kalan Süre: {formatTimer(secondsLeft)}
              </strong>
            </div>
          </div>
        ) : (
          <div style={{ backgroundColor: 'rgba(255,255,255,0.06)', padding: '10px 16px', borderRadius: '14px', border: '1px solid rgba(255,255,255,0.1)', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', color: '#cbd5e1' }}>
            <ShieldCheck size={16} color="#38bdf8" />
            <span>Seçtiğiniz koltuk 10 dakika boyunca adınıza kilitlenir</span>
          </div>
        )}
      </div>

      {/* RENK AÇIKLAMA ŞERİDİ */}
      <div style={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: '18px', margin: '22px 0 28px 0', backgroundColor: 'rgba(15, 23, 42, 0.55)', padding: '12px 20px', borderRadius: '16px', border: '1px solid rgba(255,255,255,0.07)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: '600', color: '#e2e8f0' }}>
          <span style={{ width: '18px', height: '18px', borderRadius: '6px', background: 'linear-gradient(180deg, #f59e0b 0%, #d97706 100%)', display: 'inline-block', border: '1px solid #fbbf24' }} />
          Business (1,5x · {businessSamplePrice.toLocaleString('tr-TR')} TL)
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: '600', color: '#e2e8f0' }}>
          <span style={{ width: '18px', height: '18px', borderRadius: '6px', background: 'linear-gradient(180deg, #3b82f6 0%, #2563eb 100%)', display: 'inline-block', border: '1px solid #60a5fa' }} />
          Economy (1,0x · {Number(flight.base_price).toLocaleString('tr-TR')} TL)
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: '600', color: '#e2e8f0' }}>
          <span style={{ width: '18px', height: '18px', borderRadius: '6px', background: 'linear-gradient(180deg, #10b981 0%, #059669 100%)', display: 'inline-block', border: '2px solid #a7f3d0' }} />
          Seçili Koltuğunuz
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: '600', color: '#94a3b8' }}>
          <span style={{ width: '18px', height: '18px', borderRadius: '6px', backgroundColor: '#e2e8f0', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: '1px solid #cbd5e1', color: '#64748b' }}>
            <X size={11} strokeWidth={3} />
          </span>
          Satılmış (Dolu)
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: '600', color: '#fbbf24' }}>
          <span style={{ width: '18px', height: '18px', borderRadius: '6px', backgroundColor: '#fef3c7', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: '1px solid #f59e0b', color: '#d97706' }}>
            <Lock size={10} strokeWidth={2.5} />
          </span>
          Geçici Kilitli
        </div>
      </div>

      {error && (
        <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: '10px', backgroundColor: 'rgba(239, 68, 68, 0.16)', border: '1px solid rgba(248, 113, 113, 0.45)', color: '#fecaca', padding: '12px 16px', borderRadius: '14px', marginBottom: '20px', fontSize: '13px', fontWeight: '600' }}>
          <AlertCircle size={18} style={{ flexShrink: 0 }} />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '12px', padding: '48px 0', color: '#7dd3fc', fontWeight: '700' }}>
          <Loader2 size={24} className="skywings-spin" />
          <span>Uçak kabin planı hazırlanıyor...</span>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '32px', alignItems: 'start' }}>
          {/* SOL: GENİŞLİĞİ KOLTUK SAYISINA TAM UYUMLU UÇAK GÖVDESİ */}
          <div style={{ display: 'flex', justifyContent: 'center', overflowX: 'auto', padding: '4px 16px' }}>
            <div style={{ width: 'fit-content', minWidth: '320px', display: 'flex', flexDirection: 'column', alignItems: 'stretch' }}>
              {/* Uçak Burnu / Kokpit */}
              <div style={{
                width: '100%',
                height: '92px',
                boxSizing: 'border-box',
                background: 'linear-gradient(180deg, #f8fafc 0%, #e2e8f0 100%)',
                borderTopLeftRadius: '50% 92px',
                borderTopRightRadius: '50% 92px',
                border: '3px solid #cbd5e1',
                borderBottom: 'none',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                paddingTop: '16px',
                boxShadow: '0 -10px 30px rgba(56, 189, 248, 0.18)'
              }}>
                <div style={{ display: 'flex', gap: '10px', marginBottom: '6px' }}>
                  <span style={{ width: '32px', height: '11px', backgroundColor: '#0f172a', borderRadius: '8px 2px 2px 2px', display: 'inline-block' }} />
                  <span style={{ width: '32px', height: '11px', backgroundColor: '#0f172a', borderRadius: '2px 8px 2px 2px', display: 'inline-block' }} />
                </div>
                <span style={{ fontSize: '10px', fontWeight: '800', letterSpacing: '2px', color: '#475569' }}>KOKPİT · ÖN</span>
              </div>

              {/* Uçak Gövde Koridoru */}
              <div style={{
                width: '100%',
                boxSizing: 'border-box',
                backgroundColor: '#f8fafc',
                borderLeft: '3px solid #cbd5e1',
                borderRight: '3px solid #cbd5e1',
                padding: '14px 20px 24px 20px',
                position: 'relative',
                color: '#0f172a'
              }}>
                {/* Sütun Harfleri */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '14px', padding: '0 6px 10px 6px', borderBottom: '1px dashed #cbd5e1', marginBottom: '12px', fontSize: '11px', fontWeight: '800', color: '#64748b' }}>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    {leftCols.map((c) => (
                      <span key={c} style={{ width: '42px', textAlign: 'center' }}>{c}</span>
                    ))}
                  </div>
                  <span style={{ fontSize: '9px', letterSpacing: '0.8px', color: '#94a3b8', minWidth: '46px', textAlign: 'center' }}>KORİDOR</span>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    {rightCols.map((c) => (
                      <span key={c} style={{ width: '42px', textAlign: 'center' }}>{c}</span>
                    ))}
                  </div>
                </div>

                {/* Koltuk Sıraları */}
                <div style={{ display: 'grid', gap: '10px' }}>
                  {rows.map((row, rIdx) => {
                    const prevRow = rows[rIdx - 1];
                    const showEconomyDivider = prevRow && prevRow.isBusinessRow && !row.isBusinessRow;
                    const isWingZone = row.rowNumber >= wingStartRow && row.rowNumber <= wingEndRow;

                    return (
                      <div key={row.rowNumber}>
                        {rIdx === 0 && row.isBusinessRow && (
                          <div style={{ textAlign: 'center', fontSize: '10px', fontWeight: '800', color: '#b45309', backgroundColor: '#fef3c7', padding: '5px 8px', borderRadius: '8px', marginBottom: '8px', letterSpacing: '1px' }}>
                            BUSINESS KABİN
                          </div>
                        )}
                        {showEconomyDivider && (
                          <div style={{ textAlign: 'center', fontSize: '10px', fontWeight: '800', color: '#1d4ed8', backgroundColor: '#dbeafe', padding: '5px 8px', borderRadius: '8px', margin: '6px 0 8px 0', letterSpacing: '1px' }}>
                            EKONOMİ KABİN
                          </div>
                        )}

                        <div style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: '14px',
                          padding: '3px 6px',
                          borderRadius: '10px',
                          backgroundColor: isWingZone ? 'rgba(59, 130, 246, 0.06)' : 'transparent',
                          position: 'relative'
                        }}>
                          {isWingZone && (
                            <span title="Kanat Hizası" style={{ position: 'absolute', left: '-29px', width: '10px', height: '28px', backgroundColor: '#93c5fd', borderTopLeftRadius: '6px', borderBottomLeftRadius: '6px' }} />
                          )}

                          {/* Sol Koltuklar */}
                          <div style={{ display: 'flex', gap: '8px' }}>
                            {leftCols.map((col) => {
                              const seat = row.seatMap[col];
                              if (!seat) return <span key={col} style={{ width: '42px', height: '40px' }} />;
                              const isMine = Boolean(seat.locked_by_me) || seat.id === selectedSeatId;
                              return (
                                <SeatButton
                                  key={seat.id}
                                  seat={seat}
                                  isSelected={isMine}
                                  isLocking={seat.id === lockingSeatId}
                                  onClick={() => handleSeatClick(seat)}
                                />
                              );
                            })}
                          </div>

                          {/* Orta Sıra Numarası */}
                          <span style={{ fontSize: '11px', fontWeight: '800', color: '#94a3b8', minWidth: '46px', textAlign: 'center' }}>
                            {row.rowNumber}
                          </span>

                          {/* Sağ Koltuklar */}
                          <div style={{ display: 'flex', gap: '8px' }}>
                            {rightCols.map((col) => {
                              const seat = row.seatMap[col];
                              if (!seat) return <span key={col} style={{ width: '42px', height: '40px' }} />;
                              const isMine = Boolean(seat.locked_by_me) || seat.id === selectedSeatId;
                              return (
                                <SeatButton
                                  key={seat.id}
                                  seat={seat}
                                  isSelected={isMine}
                                  isLocking={seat.id === lockingSeatId}
                                  onClick={() => handleSeatClick(seat)}
                                />
                              );
                            })}
                          </div>

                          {isWingZone && (
                            <span title="Kanat Hizası" style={{ position: 'absolute', right: '-29px', width: '10px', height: '28px', backgroundColor: '#93c5fd', borderTopRightRadius: '6px', borderBottomRightRadius: '6px' }} />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Uçak Kuyruk Kapanışı */}
              <div style={{
                width: '100%',
                height: '46px',
                boxSizing: 'border-box',
                background: 'linear-gradient(180deg, #e2e8f0 0%, #cbd5e1 100%)',
                borderBottomLeftRadius: '110px 46px',
                borderBottomRightRadius: '110px 46px',
                border: '3px solid #cbd5e1',
                borderTop: 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '10px',
                fontWeight: '800',
                letterSpacing: '1.5px',
                color: '#64748b'
              }}>
                ARKA ÇIKIŞ
              </div>
            </div>
          </div>

          {/* SAĞ: SEÇİLİ KOLTUK KARTI & BİLGİLENDİRME */}
          <div style={{ display: 'grid', gap: '18px' }}>
            {selectedSeatObj ? (
              <div style={{
                background: 'linear-gradient(135deg, rgba(37, 99, 235, 0.22) 0%, rgba(16, 185, 129, 0.18) 100%)',
                border: '1px solid rgba(96, 165, 250, 0.45)',
                borderRadius: '22px',
                padding: '24px'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', backgroundColor: '#10b981', color: '#ffffff', padding: '4px 12px', borderRadius: '999px', fontSize: '12px', fontWeight: '800' }}>
                    <CheckCircle2 size={14} /> Koltuk Seçildi
                  </span>
                  <button
                    type="button"
                    onClick={() => handleSeatClick(selectedSeatObj)}
                    style={{ background: 'rgba(255,255,255,0.1)', border: 'none', color: '#e2e8f0', padding: '6px 10px', borderRadius: '8px', fontSize: '12px', fontWeight: '600', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
                  >
                    <X size={14} /> Vazgeç
                  </button>
                </div>

                <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: '14px' }}>
                  <div>
                    <span style={{ fontSize: '12px', color: '#94a3b8', display: 'block' }}>KOLTUK NUMARASI</span>
                    <strong style={{ fontSize: '36px', fontWeight: '900', color: '#ffffff', lineHeight: '1.1' }}>
                      {selectedSeatObj.seat_number}
                    </strong>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <span style={{ fontSize: '12px', color: '#94a3b8', display: 'block' }}>TOPLAM BİLET TUTARI</span>
                    <strong style={{ fontSize: '26px', fontWeight: '900', color: '#38bdf8' }}>
                      {calcSeatPrice(flight.base_price, selectedSeatObj).toLocaleString('tr-TR')} TL
                    </strong>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', backgroundColor: 'rgba(15, 23, 42, 0.5)', padding: '14px', borderRadius: '14px', fontSize: '13px' }}>
                  <div>
                    <span style={{ color: '#94a3b8', fontSize: '11px', display: 'block' }}>KABİN SINIFI</span>
                    <strong style={{ color: String(selectedSeatObj.seat_class).toUpperCase() === 'BUSINESS' ? '#fbbf24' : '#60a5fa' }}>
                      {String(selectedSeatObj.seat_class).toUpperCase() === 'BUSINESS' ? 'Business (1,5x)' : 'Economy (1,0x)'}
                    </strong>
                  </div>
                  <div>
                    <span style={{ color: '#94a3b8', fontSize: '11px', display: 'block' }}>BAGAJ HAKKI</span>
                    <strong style={{ color: '#f8fafc' }}>
                      {flight.checked_baggage_kg ?? 15} kg + {flight.cabin_baggage_kg ?? 8} kg
                    </strong>
                  </div>
                </div>

                <p style={{ margin: '14px 0 0 0', fontSize: '13px', color: '#cbd5e1', lineHeight: '1.5' }}>
                  Aşağıdaki <strong>Yolcu İletişim ve Kimlik Bilgileri</strong> formunu doldurarak termal e-bilet makbuzu ile ödemeye geçebilirsiniz.
                </p>
              </div>
            ) : (
              <div style={{
                backgroundColor: 'rgba(255, 255, 255, 0.05)',
                border: '1px dashed rgba(148, 163, 184, 0.35)',
                borderRadius: '22px',
                padding: '26px',
                textAlign: 'center'
              }}>
                <Sparkles size={32} color="#38bdf8" style={{ marginBottom: '10px' }} />
                <h4 style={{ margin: '0 0 8px 0', fontSize: '17px', fontWeight: '700', color: '#ffffff' }}>
                  Uçak Haritasından Koltuğunuzu Seçin
                </h4>
                <p style={{ margin: 0, fontSize: '13px', color: '#94a3b8', lineHeight: '1.6' }}>
                  Sol taraftaki kabin planından boş bir koltuğa tıkladığınızda koltuk 10 dakika boyunca adınıza ayrılır ve yolcu formu otomatik açılır.
                </p>
              </div>
            )}

            <div style={{ backgroundColor: 'rgba(15, 23, 42, 0.55)', borderRadius: '18px', padding: '18px 20px', border: '1px solid rgba(255,255,255,0.08)', fontSize: '13px', color: '#cbd5e1', display: 'grid', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: '700', color: '#f8fafc' }}>
                <Info size={16} color="#38bdf8" /> Kabin & Ücretlendirme Bilgisi
              </div>
              <div>• <strong>Business Koltuklar (1–2. Sıra):</strong> Geniş diz mesafesi ve öncelikli biniş ile temel bilet fiyatının 1,5 katı olarak hesaplanır.</div>
              <div>• <strong>Economy Koltuklar:</strong> Standart kabin konforu ve 1,0x temel tarife üzerinden fiyatlandırılır.</div>
              <div>• Mavi kanat işaretleri uçak kanadı hizasındaki sıraları gösterir.</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SeatButton({ seat, isSelected, isLocking, onClick }) {
  const status = String(seat.status || '').toUpperCase();
  const isOccupied = seat.is_booked || status === 'BOOKED' || status === 'OCCUPIED';
  const isLockedByOther = !isOccupied && status === 'LOCKED' && !isSelected;
  const isDisabled = isOccupied || isLockedByOther || isLocking;
  const isBusiness = String(seat.seat_class || '').toUpperCase() === 'BUSINESS';

  let bg = isBusiness
    ? 'linear-gradient(180deg, #f59e0b 0%, #d97706 100%)'
    : 'linear-gradient(180deg, #3b82f6 0%, #2563eb 100%)';
  let border = isBusiness ? '1px solid #fbbf24' : '1px solid #60a5fa';
  let color = '#ffffff';
  let shadow = isBusiness ? '0 4px 10px rgba(217, 119, 6, 0.35)' : '0 4px 10px rgba(37, 99, 235, 0.3)';

  if (isSelected) {
    bg = 'linear-gradient(180deg, #10b981 0%, #059669 100%)';
    border = '2px solid #a7f3d0';
    shadow = '0 0 0 3px rgba(16, 185, 129, 0.35)';
  } else if (isOccupied) {
    bg = '#e2e8f0';
    border = '1px solid #cbd5e1';
    color = '#64748b';
    shadow = 'none';
  } else if (isLockedByOther) {
    bg = '#fef3c7';
    border = '1.5px solid #f59e0b';
    color = '#b45309';
    shadow = 'none';
  }

  return (
    <button
      type="button"
      disabled={isDisabled}
      onClick={onClick}
      className="cabin-seat-btn"
      title={
        isOccupied
          ? `${seat.seat_number} - Satılmış (Dolu)`
          : isLockedByOther
            ? `${seat.seat_number} - Başka bir yolcu tarafından geçici kilitlendi`
            : `${seat.seat_number} (${isBusiness ? 'Business 1,5x' : 'Economy 1,0x'})`
      }
      style={{
        width: '42px',
        height: '40px',
        borderRadius: '10px 10px 6px 6px',
        background: bg,
        border,
        color,
        fontSize: '12px',
        fontWeight: '800',
        cursor: isDisabled ? 'not-allowed' : 'pointer',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        boxShadow: shadow,
        position: 'relative',
        padding: 0
      }}
    >
      {isLocking ? (
        <span>...</span>
      ) : isOccupied ? (
        <X size={16} strokeWidth={3} />
      ) : isLockedByOther ? (
        <Lock size={14} strokeWidth={2.5} />
      ) : (
        <span>{seat.seat_number}</span>
      )}
      <span style={{
        width: '24px',
        height: '3px',
        borderRadius: '2px',
        backgroundColor: isOccupied ? '#cbd5e1' : isLockedByOther ? '#f59e0b' : 'rgba(255,255,255,0.45)',
        marginTop: '3px'
      }} />
    </button>
  );
}