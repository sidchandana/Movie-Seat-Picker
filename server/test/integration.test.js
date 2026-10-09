// Integration tests against a real MongoDB (in-memory). Skipped if no mongod binary
// can be started (set MONGODB_TEST_URI to use an existing server instead).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import * as svc from '../src/service.js';
import { Booking, SeatClaim } from '../src/models.js';
import { seedIfEmpty } from '../src/seed.js';
import { createApp } from '../src/app.js';

let mongod;
let skip = false;
let shows;
let T = Date.parse('2026-10-06T12:00:00Z');
const at = (min) => () => new Date(T + min * 60000);

before(async () => {
  try {
    let uri = process.env.MONGODB_TEST_URI;
    if (!uri) {
      const { MongoMemoryServer } = await import('mongodb-memory-server');
      mongod = await MongoMemoryServer.create();
      uri = mongod.getUri();
    }
    await mongoose.connect(uri, { dbName: 'seat_test' });
    await mongoose.connection.dropDatabase();
    await seedIfEmpty();
    shows = await svc.listShows();
  } catch (e) {
    skip = `no MongoDB available (${e.message.split('\n')[0]})`;
  }
});

after(async () => {
  svc.resetClock();
  if (mongoose.connection.readyState) await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

const t = (name, fn) => test(name, async (c) => (skip ? c.skip(skip) : fn(c)));
const seatsOf = (r) => r.seats.join(' ');

t('sample scenario on the 6 pm show', async () => {
  const six = shows[0].id;
  const nine = shows[1].id;
  svc.setClock(at(0));

  // 1. u1 best 4 and confirm
  const h1 = await svc.holdBestSeats('u1', six, 4);
  assert.equal(seatsOf(h1), 'D4 D5 D6 D7');
  const b1 = await svc.confirmHold('u1', h1.id);
  assert.ok(b1.id);

  // 2. u2 best 2, does not confirm
  const h2 = await svc.holdBestSeats('u2', six, 2);
  assert.equal(seatsOf(h2), 'D8 D9');
  assert.equal(new Date(h2.expiresAt) - new Date(h2.heldAt), 5 * 60000);

  // 3. u3 best 3
  assert.equal(seatsOf(await svc.holdBestSeats('u3', six, 3)), 'D1 D2 D3');

  // 4. u4 best 6
  assert.equal(seatsOf(await svc.holdBestSeats('u4', six, 6)), 'E4 E5 E6 E7 E8 E9');

  // 5. at heldAt + 5 the hold is expired: confirm fails, D8 D9 free
  svc.setClock(at(5));
  await assert.rejects(() => svc.confirmHold('u2', h2.id), (e) => e.code === 'HOLD_EXPIRED');
  const u = { id: 'u1', role: 'user' };
  const map = await svc.getSeatMap(six, u);
  const state = (id) => map.rows.flatMap((r) => r.cells).find((c) => c.id === id).state;
  assert.equal(state('D8'), 'available');
  assert.equal(state('D9'), 'available');
  assert.equal(state('D4'), 'booked');

  // 6. u5 clicks only D9
  await assert.rejects(
    () => svc.holdSeats('u5', six, ['D9']),
    (e) => e.code === 'WOULD_ISOLATE' && e.message === 'D8 would be left isolated'
  );

  // 7. 9 pm show: everything free except A9
  const nm = await svc.getSeatMap(nine, u);
  const cells = nm.rows.flatMap((r) => r.cells).filter((c) => c.type === 'seat');
  assert.deepEqual(cells.filter((c) => c.state !== 'available').map((c) => c.id), ['A9']);
});

t('hold is active during [heldAt, heldAt+5) exactly', async () => {
  const nine = shows[1].id;
  svc.setClock(at(100));
  const h = await svc.holdBestSeats('u6', nine, 2);
  svc.setClock(at(104.99));
  assert.equal((await svc.getSeatMap(nine, { id: 'u6', role: 'user' })).myHolds.length, 1);
  svc.setClock(at(105));
  assert.equal((await svc.getSeatMap(nine, { id: 'u6', role: 'user' })).myHolds.length, 0);
  await assert.rejects(() => svc.confirmHold('u6', h.id), (e) => e.code === 'HOLD_EXPIRED');
});

t('one seat, one winner under a race', async () => {
  const nine = shows[1].id;
  svc.setClock(at(200));
  const users = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7', 'u8', 'u9', 'u10'];
  const results = await Promise.allSettled(users.map((u) => svc.holdSeats(u, nine, ['B1', 'B2', 'B3'])));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(await SeatClaim.countDocuments({ show: nine, seat: 'B1' }), 1);
});

t('the unique index alone stops a duplicate claim', async () => {
  const nine = shows[1].id;
  await assert.rejects(() =>
    SeatClaim.create({ show: nine, seat: 'B1', hold: new mongoose.Types.ObjectId(), user: 'u2', kind: 'HELD' })
  );
});

t('confirm twice gives one booking and the same id', async () => {
  const nine = shows[1].id;
  svc.setClock(at(300));
  const h = await svc.holdBestSeats('u7', nine, 2);
  const [a, b] = await Promise.all([svc.confirmHold('u7', h.id), svc.confirmHold('u7', h.id)]);
  assert.equal(a.id, b.id);
  assert.equal(await Booking.countDocuments({ hold: h.id }), 1);
  assert.equal((await svc.confirmHold('u7', h.id)).id, a.id);
});

t('ownership: only the hold owner confirms/releases; owner or admin cancels', async () => {
  const nine = shows[1].id;
  svc.setClock(at(400));
  const h = await svc.holdBestSeats('u8', nine, 2);
  await assert.rejects(() => svc.confirmHold('u9', h.id), (e) => e.status === 403);
  await assert.rejects(() => svc.releaseHold('u9', h.id), (e) => e.status === 403);
  const b = await svc.confirmHold('u8', h.id);
  await assert.rejects(
    () => svc.cancelBooking({ id: 'u9', role: 'user' }, b.id),
    (e) => e.status === 403
  );
  const cancelled = await svc.cancelBooking({ id: 'admin', role: 'admin' }, b.id);
  assert.equal(cancelled.status, 'CANCELLED');
  // cancelled once only
  await assert.rejects(
    () => svc.cancelBooking({ id: 'u8', role: 'user' }, b.id),
    (e) => e.code === 'ALREADY_CANCELLED'
  );
  // seats are offered again at once
  const map = await svc.getSeatMap(nine, { id: 'u1', role: 'user' });
  const seat = map.rows.flatMap((r) => r.cells).find((c) => c.id === h.seats[0]);
  assert.equal(seat.state, 'available');
});

t('release frees seats and a rejected call changes nothing', async () => {
  const nine = shows[1].id;
  svc.setClock(at(500));
  // F1-F3 is a whole 3-seat section, so no seat is left isolated.
  const h = await svc.holdSeats('u1', nine, ['F1', 'F2', 'F3']);
  const before = await SeatClaim.countDocuments({ show: nine });
  await assert.rejects(() => svc.holdSeats('u2', nine, ['F3']), (e) => e.code === 'SEAT_HELD');
  assert.equal(await SeatClaim.countDocuments({ show: nine }), before);
  await svc.releaseHold('u1', h.id);
  assert.equal(await SeatClaim.countDocuments({ show: nine }), before - 3);
  await svc.holdSeats('u2', nine, ['F1', 'F2', 'F3']); // now it works
});

t('data survives a "restart": state is only in the database', async () => {
  const six = shows[0].id;
  svc.setClock(at(600));
  const map = await svc.getSeatMap(six, { id: 'u1', role: 'user' });
  const state = (id) => map.rows.flatMap((r) => r.cells).find((c) => c.id === id).state;
  assert.equal(state('D4'), 'booked'); // u1's booking from the scenario
  assert.equal(state('D8'), 'available'); // expired hold is still free
});

t('HTTP: login header, admin-only routes and error shape', async () => {
  const server = createApp().listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  try {
    let r = await fetch(`${base}/shows`);
    assert.equal(r.status, 401);
    r = await fetch(`${base}/halls`, { headers: { 'x-user-id': 'u1' } });
    assert.equal(r.status, 403);
    r = await fetch(`${base}/halls`, {
      method: 'POST',
      headers: { 'x-user-id': 'admin', 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Mini', layout: 'SSS\nSSS', idealRow: 'A' }),
    });
    assert.equal(r.status, 201);
    const hall = await r.json();
    r = await fetch(`${base}/shows`, {
      method: 'POST',
      headers: { 'x-user-id': 'admin', 'content-type': 'application/json' },
      body: JSON.stringify({ hallId: hall.id, title: 'Late show', startsAt: '2026-10-06T22:00:00Z' }),
    });
    assert.equal(r.status, 201);
    r = await fetch(`${base}/halls`, {
      method: 'POST',
      headers: { 'x-user-id': 'admin', 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Bad', layout: '_SS', idealRow: 'A' }),
    });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error.message, /start or end/);
  } finally {
    server.close();
  }
});
