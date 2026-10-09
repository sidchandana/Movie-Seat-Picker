import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, fmtCountdown, fmtTime } from '../api.js';

const POLL_MS = 3000;

export default function SeatMap({ showId, user, onBack }) {
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState([]);
  const [groupSize, setGroupSize] = useState(2);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const offset = useRef(0); // serverNow - clientNow; used for the display-only countdown
  const isAdmin = user.role === 'admin';

  const load = useCallback(async () => {
    try {
      const d = await api(`/shows/${showId}`);
      offset.current = new Date(d.serverNow).getTime() - Date.now();
      setData(d);
      // forget selected seats that are no longer available
      const free = new Set(
        d.rows.flatMap((r) => r.cells).filter((c) => c.state === 'available').map((c) => c.id)
      );
      setSelected((sel) => sel.filter((id) => free.has(id)));
    } catch (e) {
      setError(e.message);
    }
  }, [showId]);

  // live map: poll, and tick every second for the countdown
  useEffect(() => {
    load();
    const poll = setInterval(load, POLL_MS);
    const clock = setInterval(() => setTick((t) => t + 1), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [load]);

  // when a countdown reaches zero, refresh so the seats show as free again
  useEffect(() => {
    if (!data) return;
    const expired = data.myHolds.some(
      (h) => new Date(h.expiresAt).getTime() <= Date.now() + offset.current
    );
    if (expired) load();
  }, [tick, data, load]);

  // run an action: show its error (naming the seat and reason) or success message
  const run = async (fn, okMessage) => {
    setBusy(true);
    setError('');
    setInfo('');
    try {
      const result = await fn();
      if (okMessage) setInfo(okMessage(result));
      await load();
    } catch (e) {
      setError(e.message);
      await load();
    } finally {
      setBusy(false);
    }
  };

  const bestSeats = () =>
    run(
      async () => {
        const r = await api(`/shows/${showId}/holds/best`, { method: 'POST', body: { groupSize: Number(groupSize) } });
        setSelected([]);
        return r;
      },
      (r) => `Holding ${r.seats.join(', ')}. Confirm within 5 minutes.`
    );

  const holdSelected = () =>
    run(
      async () => {
        const r = await api(`/shows/${showId}/holds`, { method: 'POST', body: { seats: selected } });
        setSelected([]);
        return r;
      },
      (r) => `Holding ${r.seats.join(', ')}. Confirm within 5 minutes.`
    );

  const confirm = (hold) =>
    run(
      () => api(`/holds/${hold.id}/confirm`, { method: 'POST' }),
      (b) => `Booked ${b.seats.join(', ')} (booking ${b.id.slice(-6)}).`
    );

  const release = (hold) =>
    run(() => api(`/holds/${hold.id}/release`, { method: 'POST' }), () => 'Seats released.');

  const cancelBooking = (b) =>
    run(() => api(`/bookings/${b.id}/cancel`, { method: 'POST' }), () => 'Booking cancelled.');

  const clickSeat = (cell) => {
    setError('');
    setInfo('');
    if (cell.state === 'available') {
      setSelected((sel) => (sel.includes(cell.id) ? sel.filter((s) => s !== cell.id) : [...sel, cell.id]));
    } else if (cell.state === 'blocked') {
      setError(`${cell.id} is blocked`);
    } else if (cell.state === 'held') {
      setError(cell.mine ? `${cell.id} is already in your hold` : `${cell.id} is held by someone else`);
    } else {
      setError(`${cell.id} is already booked`);
    }
  };

  if (!data) return <p>{error || 'Loading seat map…'}</p>;

  const nowMs = Date.now() + offset.current;
  const seatClass = (c) => {
    const parts = ['seat', c.state];
    if (c.mine) parts.push('mine');
    if (selected.includes(c.id)) parts.push('selected');
    return parts.join(' ');
  };
  const seatTitle = (c) => {
    if (isAdmin && c.holder) return `${c.id}: ${c.state} by ${c.holder}`;
    return `${c.id}: ${c.state}${c.mine ? ' (yours)' : ''}`;
  };

  return (
    <div>
      <div className="row between">
        <div>
          {onBack && (
            <button className="link" onClick={onBack}>
              ← All shows
            </button>
          )}
          <h2>
            {data.show.title} <span className="muted">· {data.show.hall.name} · {fmtTime(data.show.startsAt)}</span>
          </h2>
        </div>
        <div className="muted">{data.availableSeats} seats free</div>
      </div>

      {error && <div className="banner error">{error}</div>}
      {info && <div className="banner ok">{info}</div>}

      <div className="controls">
        <label>
          Group size
          <input
            type="number"
            min="1"
            max="10"
            value={groupSize}
            onChange={(e) => setGroupSize(e.target.value)}
          />
        </label>
        <button className="primary" disabled={busy} onClick={bestSeats}>
          Best seats for {groupSize || '…'}
        </button>
        <span className="muted">or click seats below</span>
        <button disabled={busy || !selected.length} onClick={holdSelected}>
          Hold {selected.length ? `${selected.join(', ')}` : 'selected seats'}
        </button>
        {!!selected.length && (
          <button className="link" onClick={() => setSelected([])}>
            Clear
          </button>
        )}
      </div>

      {data.myHolds.map((h) => (
        <div className="hold-panel" key={h.id}>
          <div>
            <strong>Your hold: {h.seats.join(', ')}</strong>
            <div className="countdown">
              Expires in <b>{fmtCountdown(new Date(h.expiresAt).getTime() - nowMs)}</b>
            </div>
          </div>
          <div className="row">
            <button className="primary" disabled={busy} onClick={() => confirm(h)}>
              Confirm
            </button>
            <button disabled={busy} onClick={() => release(h)}>
              Release
            </button>
          </div>
        </div>
      ))}

      <div className="hall">
        <div className="screen">SCREEN</div>
        <div className="numbers">
          <span className="rowlabel" />
          {data.rows[0].cells.map((c, i) =>
            c.type === 'aisle' ? <span key={i} className="aisle" /> : <span key={i} className="num">{c.number}</span>
          )}
        </div>
        {data.rows.map((row) => (
          <div className="seatrow" key={row.letter}>
            <span className={row.letter === data.idealRow ? 'rowlabel ideal' : 'rowlabel'} title={row.letter === data.idealRow ? 'ideal row' : ''}>
              {row.letter}
            </span>
            {row.cells.map((c, i) =>
              c.type === 'aisle' ? (
                <span key={i} className="aisle" />
              ) : (
                <button
                  key={c.id}
                  className={seatClass(c)}
                  title={seatTitle(c)}
                  onClick={() => clickSeat(c)}
                >
                  {c.state === 'blocked' ? '×' : ''}
                </button>
              )
            )}
          </div>
        ))}
        <div className="legend">
          <span><i className="seat available" /> Available</span>
          <span><i className="seat selected" /> Selected</span>
          <span><i className="seat held" /> Held</span>
          <span><i className="seat booked" /> Booked</span>
          <span><i className="seat held mine" /> Yours</span>
          <span><i className="seat blocked" /> Blocked</span>
        </div>
      </div>

      {isAdmin && data.admin && (
        <div className="admin-panel">
          <h3>Who holds / booked each seat</h3>
          <table>
            <thead>
              <tr><th>Status</th><th>User</th><th>Seats</th><th>Detail</th><th /></tr>
            </thead>
            <tbody>
              {data.admin.bookings.map((b) => (
                <tr key={b.id}>
                  <td>Booked</td><td>{b.user}</td><td>{b.seats.join(', ')}</td>
                  <td className="muted">booking {b.id.slice(-6)}</td>
                  <td><button disabled={busy} onClick={() => cancelBooking(b)}>Cancel booking</button></td>
                </tr>
              ))}
              {data.admin.holds.map((h) => (
                <tr key={h.id}>
                  <td>Held</td><td>{h.user}</td><td>{h.seats.join(', ')}</td>
                  <td className="muted">expires in {fmtCountdown(new Date(h.expiresAt).getTime() - nowMs)}</td>
                  <td />
                </tr>
              ))}
              {!data.admin.bookings.length && !data.admin.holds.length && (
                <tr><td colSpan="5" className="muted">Nothing held or booked yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
