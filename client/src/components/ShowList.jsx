import React, { useEffect, useState } from 'react';
import { api, fmtTime } from '../api.js';

export default function ShowList({ onOpen }) {
  const [shows, setShows] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/shows').then(setShows).catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="banner error">{error}</div>;
  if (!shows) return <p>Loading shows…</p>;
  if (!shows.length) return <p>No shows yet. An admin can create one.</p>;

  return (
    <div>
      <h2>Shows</h2>
      <div className="cards">
        {shows.map((s) => (
          <div className="card" key={s.id}>
            <h3>{s.title}</h3>
            <p>{s.hall.name}</p>
            <p className="muted">{fmtTime(s.startsAt)}</p>
            <button className="primary" onClick={() => onOpen(s.id)}>
              Pick seats
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
