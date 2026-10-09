import React, { useEffect, useState } from 'react';
import { api, setCurrentUser, getStoredUserId } from './api.js';
import Login from './components/Login.jsx';
import ShowList from './components/ShowList.jsx';
import SeatMap from './components/SeatMap.jsx';
import MyBookings from './components/MyBookings.jsx';
import Admin from './components/Admin.jsx';

export default function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState('shows');
  const [showId, setShowId] = useState(null);

  // Restore the previous login (if the stored user still exists).
  useEffect(() => {
    (async () => {
      const stored = getStoredUserId();
      if (stored) {
        try {
          const users = await api('/users');
          setUser(users.find((u) => u.id === stored) || null);
        } catch {
          /* server down: show the login screen */
        }
      }
      setReady(true);
    })();
  }, []);

  const login = (u) => {
    setCurrentUser(u.id);
    setUser(u);
    setTab('shows');
    setShowId(null);
  };
  const logout = () => {
    setCurrentUser('');
    setUser(null);
  };

  if (!ready) return <div className="page">Loading…</div>;
  if (!user) return <Login onLogin={login} />;

  const go = (t) => {
    setTab(t);
    setShowId(null);
  };

  return (
    <div>
      <header className="topbar">
        <strong className="brand">🎬 Movie Seat Picker</strong>
        <nav>
          <button className={tab === 'shows' ? 'tab active' : 'tab'} onClick={() => go('shows')}>
            Shows
          </button>
          <button className={tab === 'mine' ? 'tab active' : 'tab'} onClick={() => go('mine')}>
            My bookings
          </button>
          {user.role === 'admin' && (
            <button className={tab === 'admin' ? 'tab active' : 'tab'} onClick={() => go('admin')}>
              Admin
            </button>
          )}
        </nav>
        <span className="who">
          {user.name} ({user.id})
          <button className="link" onClick={logout}>
            Switch user
          </button>
        </span>
      </header>

      <main className="page">
        {tab === 'shows' && !showId && <ShowList onOpen={setShowId} />}
        {tab === 'shows' && showId && (
          <SeatMap key={showId} showId={showId} user={user} onBack={() => setShowId(null)} />
        )}
        {tab === 'mine' && <MyBookings />}
        {tab === 'admin' && user.role === 'admin' && <Admin user={user} />}
      </main>
    </div>
  );
}
