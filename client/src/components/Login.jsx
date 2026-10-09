import React, { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function Login({ onLogin }) {
  const [users, setUsers] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/users').then(setUsers).catch((e) => setError(e.message));
  }, []);

  return (
    <div className="page narrow">
      <h1>🎬 Movie Seat Picker</h1>
      <p>Pick a user to log in. No password needed.</p>
      {error && <div className="banner error">{error}</div>}
      <div className="user-grid">
        {users.map((u) => (
          <button
            key={u.id}
            className={u.role === 'admin' ? 'user-btn admin' : 'user-btn'}
            onClick={() => onLogin(u)}
          >
            {u.id}
          </button>
        ))}
      </div>
    </div>
  );
}
