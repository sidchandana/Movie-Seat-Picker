import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, fmtCountdown, fmtTime } from '../api.js';

export default function MyBookings() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);
  const offset = useRef(0);

  const load = useCallback(async () => {
    try {
      const d = await api('/me/reservations');
      offset.current = new Date(d.serverNow).getTime() - Date.now();
      setData(d);
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    load();
    const poll = setInterval(load, 3000);
    const clock = setInterval(() => setTick((t) => t + 1), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [load]);

  const act = async (path, okMsg) => {
    setBusy(true);
    setError('');
    setInfo('');
    try {
      await api(path, { method: 'POST' });
      setInfo(okMsg);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
      load();
    }
  };

  if (!data) return <p>{error || 'Loading…'}</p>;
  const nowMs = Date.now() + offset.current;

  return (
    <div>
      <h2>My bookings</h2>
      {error && <div className="banner error">{error}</div>}
      {info && <div className="banner ok">{info}</div>}

      <h3>Bookings</h3>
      <table>
        <thead>
          <tr><th>Show</th><th>Seats</th><th>Status</th><th>Booking</th><th /></tr>
        </thead>
        <tbody>
          {data.bookings.map((b) => (
            <tr key={b.id}>
              <td>{b.showInfo?.title} <span className="muted">{b.showInfo && fmtTime(b.showInfo.startsAt)}</span></td>
              <td>{b.seats.join(', ')}</td>
              <td><span className={`pill ${b.status.toLowerCase()}`}>{b.status}</span></td>
              <td className="muted">{b.id.slice(-6)}</td>
              <td>
                {b.status === 'CONFIRMED' && (
                  <button disabled={busy} onClick={() => act(`/bookings/${b.id}/cancel`, 'Booking cancelled.')}>
                    Cancel booking
                  </button>
                )}
              </td>
            </tr>
          ))}
          {!data.bookings.length && <tr><td colSpan="5" className="muted">No bookings yet.</td></tr>}
        </tbody>
      </table>

      <h3>Holds</h3>
      <table>
        <thead>
          <tr><th>Show</th><th>Seats</th><th>Status</th><th>Time left</th><th /></tr>
        </thead>
        <tbody>
          {data.holds.map((h) => {
            const left = new Date(h.expiresAt).getTime() - nowMs;
            const active = h.status === 'ACTIVE' && left > 0;
            return (
              <tr key={h.id}>
                <td>{h.showInfo?.title}</td>
                <td>{h.seats.join(', ')}</td>
                <td><span className={`pill ${active ? 'active' : h.status === 'ACTIVE' ? 'expired' : h.status.toLowerCase()}`}>
                  {active ? 'ACTIVE' : h.status === 'ACTIVE' ? 'EXPIRED' : h.status}
                </span></td>
                <td>{active ? fmtCountdown(left) : '—'}</td>
                <td>
                  {active && (
                    <>
                      <button className="primary" disabled={busy} onClick={() => act(`/holds/${h.id}/confirm`, 'Booked.')}>
                        Confirm
                      </button>{' '}
                      <button disabled={busy} onClick={() => act(`/holds/${h.id}/release`, 'Seats released.')}>
                        Release
                      </button>
                    </>
                  )}
                </td>
              </tr>
            );
          })}
          {!data.holds.length && <tr><td colSpan="5" className="muted">No holds.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
