import React, { useCallback, useEffect, useState } from 'react';
import { api, fmtTime } from '../api.js';
import SeatMap from './SeatMap.jsx';

const SAMPLE_LAYOUT = `SSS_SSSSSX_SSS
SSS_SSSSSS_SSS
SSS_SSSSSS_SSS
SSS_SSSSSS_SSS
SSS_SSSSSS_SSS
SSS_SSSSSS_SSS`;

// default value for <input type="datetime-local">, one hour from now
function defaultStart() {
  const d = new Date(Date.now() + 3600000);
  d.setMinutes(0, 0, 0);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
}

export default function Admin({ user }) {
  const [halls, setHalls] = useState([]);
  const [shows, setShows] = useState([]);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [viewShow, setViewShow] = useState(null);

  const [hallName, setHallName] = useState('Hall 2');
  const [layout, setLayout] = useState(SAMPLE_LAYOUT);
  const [idealRow, setIdealRow] = useState('D');

  const [showHall, setShowHall] = useState('');
  const [showTitle, setShowTitle] = useState('');
  const [showStart, setShowStart] = useState(defaultStart());

  const load = useCallback(async () => {
    try {
      const [h, s] = await Promise.all([api('/halls'), api('/shows')]);
      setHalls(h);
      setShows(s);
      setShowHall((cur) => cur || h[0]?.id || '');
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const createHall = async (e) => {
    e.preventDefault();
    setError('');
    setInfo('');
    try {
      const h = await api('/halls', { method: 'POST', body: { name: hallName, layout, idealRow } });
      setInfo(`Hall "${h.name}" created.`);
      setShowHall(h.id);
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  const createShow = async (e) => {
    e.preventDefault();
    setError('');
    setInfo('');
    try {
      const s = await api('/shows', {
        method: 'POST',
        body: { hallId: showHall, title: showTitle, startsAt: new Date(showStart).toISOString() },
      });
      setInfo(`Show "${s.title}" created.`);
      setShowTitle('');
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  if (viewShow) {
    return <SeatMap key={viewShow} showId={viewShow} user={user} onBack={() => setViewShow(null)} />;
  }

  return (
    <div>
      <h2>Admin</h2>
      {error && <div className="banner error">{error}</div>}
      {info && <div className="banner ok">{info}</div>}

      <div className="two-col">
        <form className="card" onSubmit={createHall}>
          <h3>Create a hall</h3>
          <label>Name <input value={hallName} onChange={(e) => setHallName(e.target.value)} /></label>
          <label>
            Layout (one row per line, row A first)
            <textarea rows="7" value={layout} onChange={(e) => setLayout(e.target.value)} spellCheck="false" />
          </label>
          <p className="muted">S = seat, X = blocked, _ = aisle. A row can't start/end with _ or have two _ together.</p>
          <label>Ideal row <input className="short" maxLength="1" value={idealRow} onChange={(e) => setIdealRow(e.target.value.toUpperCase())} /></label>
          <button className="primary" type="submit">Create hall</button>
        </form>

        <form className="card" onSubmit={createShow}>
          <h3>Create a show</h3>
          <label>
            Hall
            <select value={showHall} onChange={(e) => setShowHall(e.target.value)}>
              {halls.map((h) => <option key={h.id} value={h.id}>{h.name} (ideal row {h.idealRow})</option>)}
            </select>
          </label>
          <label>Title <input value={showTitle} placeholder="e.g. 11 pm show" onChange={(e) => setShowTitle(e.target.value)} /></label>
          <label>Starts at <input type="datetime-local" value={showStart} onChange={(e) => setShowStart(e.target.value)} /></label>
          <button className="primary" type="submit" disabled={!showHall}>Create show</button>
        </form>
      </div>

      <h3>All shows</h3>
      <table>
        <thead><tr><th>Show</th><th>Hall</th><th>Starts</th><th /></tr></thead>
        <tbody>
          {shows.map((s) => (
            <tr key={s.id}>
              <td>{s.title}</td>
              <td>{s.hall.name}</td>
              <td>{fmtTime(s.startsAt)}</td>
              <td><button onClick={() => setViewShow(s.id)}>View seat map</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
