import express from 'express';
import cors from 'cors';
import * as svc from './service.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// No passwords: the client sends the chosen user id in `x-user-id`.
// The role always comes from the database, never from the client.
const auth = wrap(async (req, _res, next) => {
  const user = await svc.getUser(req.header('x-user-id'));
  if (!user) throw new svc.ApiError(401, 'NOT_LOGGED_IN', 'Pick a user to log in');
  req.user = user;
  next();
});

const adminOnly = (req, _res, next) => {
  if (req.user.role !== 'admin') throw new svc.ApiError(403, 'ADMIN_ONLY', 'Admin only');
  next();
};

export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get('/api/health', (_req, res) => res.json({ ok: true, serverNow: new Date() }));
  app.get('/api/users', wrap(async (_req, res) => res.json(await svc.listUsers())));

  // halls (admin)
  app.get('/api/halls', auth, adminOnly, wrap(async (_req, res) => res.json(await svc.listHalls())));
  app.post('/api/halls', auth, adminOnly, wrap(async (req, res) =>
    res.status(201).json(await svc.createHall(req.body || {}))));

  // shows
  app.get('/api/shows', auth, wrap(async (_req, res) => res.json(await svc.listShows())));
  app.post('/api/shows', auth, adminOnly, wrap(async (req, res) =>
    res.status(201).json(await svc.createShow(req.body || {}))));
  app.get('/api/shows/:id', auth, wrap(async (req, res) =>
    res.json(await svc.getSeatMap(req.params.id, req.user))));

  // holds
  app.post('/api/shows/:id/holds/best', auth, wrap(async (req, res) =>
    res.status(201).json(await svc.holdBestSeats(req.user.id, req.params.id, req.body?.groupSize))));
  app.post('/api/shows/:id/holds', auth, wrap(async (req, res) =>
    res.status(201).json(await svc.holdSeats(req.user.id, req.params.id, req.body?.seats))));
  app.post('/api/holds/:id/confirm', auth, wrap(async (req, res) =>
    res.json(await svc.confirmHold(req.user.id, req.params.id))));
  app.post('/api/holds/:id/release', auth, wrap(async (req, res) =>
    res.json(await svc.releaseHold(req.user.id, req.params.id))));

  // bookings
  app.get('/api/me/reservations', auth, wrap(async (req, res) =>
    res.json(await svc.myReservations(req.user.id))));
  app.post('/api/bookings/:id/cancel', auth, wrap(async (req, res) =>
    res.json(await svc.cancelBooking(req.user, req.params.id))));

  app.use('/api', (_req, _res, next) => next(new svc.ApiError(404, 'NOT_FOUND', 'No such endpoint')));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof svc.ApiError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message } });
    }
    console.error(err);
    res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Something went wrong on the server' } });
  });

  return app;
}
