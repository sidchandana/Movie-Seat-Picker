import mongoose from 'mongoose';
import { User, Hall, Show, Hold, Booking, SeatClaim } from './models.js';
import * as logic from './seatLogic.js';

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/* ------------------------------ clock ------------------------------ */
// All expiry decisions use the SERVER clock. The clock can be swapped in tests.
let clock = () => new Date();
export const setClock = (fn) => { clock = fn; };
export const resetClock = () => { clock = () => new Date(); };

/* ------------------------------ locking ------------------------------ */
// Per-show mutex (this process). It serialises the read-check-write of the
// no-orphan rule, which looks at several seats at once. The unique index on
// SeatClaim stays the final guard for "one seat, one winner", even if this
// lock were bypassed (for example by a second server instance).
const locks = new Map();
async function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  let release;
  const gate = new Promise((res) => { release = res; });
  const tail = prev.then(() => gate);
  locks.set(key, tail);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(key) === tail) locks.delete(key);
  }
}

const isDup = (e) =>
  !!e && (e.code === 11000 || e.cause?.code === 11000 || (e.writeErrors || []).some((w) => w.code === 11000));

const toId = (v) => String(v);
const addMinutes = (d, m) => new Date(d.getTime() + m * 60000);

/* ------------------------------ helpers ------------------------------ */

async function loadShowContext(showId) {
  if (!mongoose.isValidObjectId(showId)) throw new ApiError(404, 'SHOW_NOT_FOUND', 'Show not found');
  const show = await Show.findById(showId).lean();
  if (!show) throw new ApiError(404, 'SHOW_NOT_FOUND', 'Show not found');
  const hall = await Hall.findById(show.hall).lean();
  const layout = logic.makeLayout(hall.rows);
  const ideal = logic.idealRowIndex(layout, hall.idealRow);
  return { show, hall, layout, ideal };
}

// Claims that count right now: booked ones, and held ones that have not expired.
async function activeClaims(showId, now) {
  const claims = await SeatClaim.find({ show: showId }).lean();
  return claims.filter((c) => c.kind === 'BOOKED' || (c.expiresAt && c.expiresAt > now));
}

function occupiedMap(claims) {
  const m = new Map();
  for (const c of claims) m.set(c.seat, c.kind === 'BOOKED' ? 'B' : 'H');
  return m;
}

// Lazy expiry: called before any write. Frees the seats of holds past expiresAt.
// Readers never depend on it, because they filter on expiresAt themselves.
async function purgeExpired(showId, now) {
  const expired = await Hold.find({ show: showId, status: 'ACTIVE', expiresAt: { $lte: now } })
    .select('_id')
    .lean();
  for (const h of expired) {
    const r = await Hold.updateOne({ _id: h._id, status: 'ACTIVE' }, { status: 'EXPIRED' });
    if (r.modifiedCount) await SeatClaim.deleteMany({ hold: h._id, kind: 'HELD' });
  }
}

function holdStatus(hold, now) {
  return hold.status === 'ACTIVE' && hold.expiresAt <= now ? 'EXPIRED' : hold.status;
}

function holdDto(hold, now) {
  return {
    id: toId(hold._id),
    show: toId(hold.show),
    user: hold.user,
    seats: hold.seats,
    status: holdStatus(hold, now),
    heldAt: hold.heldAt,
    expiresAt: hold.expiresAt,
    bookingId: hold.booking ? toId(hold.booking) : null,
    serverNow: now,
  };
}

function bookingDto(b) {
  return {
    id: toId(b._id),
    show: toId(b.show),
    holdId: toId(b.hold),
    user: b.user,
    seats: b.seats,
    status: b.status,
    confirmedAt: b.confirmedAt,
    cancelledAt: b.cancelledAt || null,
  };
}

function seatErrorToApi(e) {
  const status = ['NO_SUCH_SEAT', 'DUPLICATE_SEAT', 'BAD_GROUP_SIZE'].includes(e.code) ? 400 : 409;
  return new ApiError(status, e.code, e.message);
}

async function createHold(ctx, userId, labels, now) {
  const hold = await Hold.create({
    show: ctx.show._id,
    user: userId,
    seats: labels,
    status: 'ACTIVE',
    heldAt: now,
    expiresAt: addMinutes(now, logic.HOLD_MINUTES),
  });
  try {
    await SeatClaim.insertMany(
      labels.map((seat) => ({
        show: ctx.show._id,
        seat,
        hold: hold._id,
        user: userId,
        kind: 'HELD',
        expiresAt: hold.expiresAt,
      })),
      { ordered: true }
    );
  } catch (e) {
    // Roll back everything this attempt created; the rejected call changes nothing.
    await SeatClaim.deleteMany({ hold: hold._id });
    await Hold.deleteOne({ _id: hold._id });
    if (isDup(e)) {
      const clash = await SeatClaim.findOne({ show: ctx.show._id, seat: { $in: labels } }).lean();
      const name = clash ? clash.seat : 'One of those seats';
      throw new ApiError(409, 'SEAT_TAKEN', `${name} was just taken by someone else`);
    }
    throw e;
  }
  return holdDto(hold.toObject(), now);
}

/* ------------------------------ users ------------------------------ */

export async function listUsers() {
  const users = await User.find().sort({ order: 1 }).lean();
  return users.map((u) => ({ id: u._id, name: u.name, role: u.role }));
}

export async function getUser(id) {
  if (!id) return null;
  const u = await User.findById(String(id)).lean();
  return u ? { id: u._id, name: u.name, role: u.role } : null;
}

/* ------------------------------ halls & shows ------------------------------ */

export async function createHall({ name, layout, idealRow }) {
  if (!name || !String(name).trim()) throw new ApiError(400, 'BAD_HALL', 'Hall name is required');
  let rows;
  try {
    rows = logic.parseLayout(layout);
    logic.idealRowIndex(logic.makeLayout(rows), idealRow);
  } catch (e) {
    if (e instanceof logic.SeatError) throw new ApiError(400, e.code, e.message);
    throw e;
  }
  const hall = await Hall.create({
    name: String(name).trim(),
    rows,
    idealRow: String(idealRow).toUpperCase(),
  });
  return hallDto(hall.toObject());
}

function hallDto(h) {
  return { id: toId(h._id), name: h.name, rows: h.rows, idealRow: h.idealRow };
}

export async function listHalls() {
  return (await Hall.find().sort({ createdAt: 1 }).lean()).map(hallDto);
}

export async function createShow({ hallId, title, startsAt }) {
  if (!mongoose.isValidObjectId(hallId)) throw new ApiError(400, 'BAD_SHOW', 'Choose a hall');
  const hall = await Hall.findById(hallId).lean();
  if (!hall) throw new ApiError(404, 'HALL_NOT_FOUND', 'Hall not found');
  const when = new Date(startsAt);
  if (Number.isNaN(when.getTime())) throw new ApiError(400, 'BAD_SHOW', 'A valid start time is required');
  const label = title && String(title).trim() ? String(title).trim() : `${hall.name} show`;
  const show = await Show.create({ hall: hall._id, title: label, startsAt: when });
  return showDto(show.toObject(), hall);
}

function showDto(s, hall) {
  return {
    id: toId(s._id),
    title: s.title,
    startsAt: s.startsAt,
    hall: { id: toId(hall._id), name: hall.name },
  };
}

export async function listShows() {
  const shows = await Show.find().sort({ startsAt: 1 }).lean();
  const halls = await Hall.find({ _id: { $in: shows.map((s) => s.hall) } }).lean();
  const byId = new Map(halls.map((h) => [toId(h._id), h]));
  return shows.map((s) => showDto(s, byId.get(toId(s.hall))));
}

/* ------------------------------ seat map ------------------------------ */

export async function getSeatMap(showId, viewer) {
  const ctx = await loadShowContext(showId);
  const now = clock();
  const claims = await activeClaims(ctx.show._id, now);
  const byLabel = new Map(claims.map((c) => [c.seat, c]));
  const isAdmin = viewer.role === 'admin';

  let free = 0;
  const rows = ctx.layout.rows.map((row, r) => ({
    letter: logic.rowLetter(r),
    isIdeal: r === ctx.ideal,
    cells: [...row].map((ch, c) => {
      if (ch === '_') return { type: 'aisle' };
      const id = logic.seatLabel(ctx.layout, r, c);
      const number = ctx.layout.num[r][c];
      if (ch === 'X') return { type: 'seat', id, number, state: 'blocked' };
      const claim = byLabel.get(id);
      if (!claim) { free++; return { type: 'seat', id, number, state: 'available' }; }
      const mine = claim.user === viewer.id;
      const cell = {
        type: 'seat',
        id,
        number,
        state: claim.kind === 'BOOKED' ? 'booked' : 'held',
        mine,
      };
      if (isAdmin) { cell.holder = claim.user; cell.holdId = toId(claim.hold); }
      else if (mine) cell.holdId = toId(claim.hold);
      return cell;
    }),
  }));

  const myHolds = await Hold.find({
    show: ctx.show._id,
    user: viewer.id,
    status: 'ACTIVE',
    expiresAt: { $gt: now },
  }).lean();

  // Admin also sees who holds / booked what, and can cancel any booking.
  let admin = null;
  if (isAdmin) {
    const [holds, bookings] = await Promise.all([
      Hold.find({ show: ctx.show._id, status: 'ACTIVE', expiresAt: { $gt: now } }).lean(),
      Booking.find({ show: ctx.show._id, status: 'CONFIRMED' }).lean(),
    ]);
    admin = { holds: holds.map((h) => holdDto(h, now)), bookings: bookings.map(bookingDto) };
  }

  return {
    show: showDto(ctx.show, ctx.hall),
    idealRow: ctx.hall.idealRow,
    serverNow: now,
    availableSeats: free,
    rows,
    myHolds: myHolds.map((h) => holdDto(h, now)),
    admin,
  };
}

/* ------------------------------ holds ------------------------------ */

export async function holdBestSeats(userId, showId, groupSize) {
  const n = Number(groupSize);
  if (!Number.isInteger(n) || n < 1 || n > logic.MAX_GROUP)
    throw new ApiError(400, 'BAD_GROUP_SIZE', 'A hold must have 1 to 10 seats');
  const ctx = await loadShowContext(showId);

  return withLock(`show:${showId}`, async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const now = clock();
      await purgeExpired(ctx.show._id, now);
      const grid = logic.buildGrid(ctx.layout, occupiedMap(await activeClaims(ctx.show._id, now)));
      const picked = logic.bestSeats(ctx.layout, grid, n, ctx.ideal);
      if (!picked.length)
        throw new ApiError(409, 'NO_SEATS', `No seats available together for a group of ${n}`);
      const labels = picked.map((p) => logic.seatLabel(ctx.layout, p.r, p.c));
      try {
        return await createHold(ctx, userId, labels, now);
      } catch (e) {
        if (e.code === 'SEAT_TAKEN' && attempt < 2) continue; // another instance won; look again
        throw e;
      }
    }
  });
}

export async function holdSeats(userId, showId, seats) {
  if (!Array.isArray(seats) || seats.length < 1 || seats.length > logic.MAX_GROUP)
    throw new ApiError(400, 'BAD_GROUP_SIZE', 'A hold must have 1 to 10 seats');
  const ctx = await loadShowContext(showId);

  return withLock(`show:${showId}`, async () => {
    const now = clock();
    await purgeExpired(ctx.show._id, now);
    const grid = logic.buildGrid(ctx.layout, occupiedMap(await activeClaims(ctx.show._id, now)));
    let picked;
    try {
      picked = logic.validateHandPick(ctx.layout, grid, seats);
    } catch (e) {
      if (e instanceof logic.SeatError) throw seatErrorToApi(e);
      throw e;
    }
    const labels = picked.map((p) => logic.seatLabel(ctx.layout, p.r, p.c));
    return createHold(ctx, userId, labels, now);
  });
}

async function loadHoldFor(userId, holdId) {
  if (!mongoose.isValidObjectId(holdId)) throw new ApiError(404, 'HOLD_NOT_FOUND', 'Hold not found');
  const hold = await Hold.findById(holdId).lean();
  if (!hold) throw new ApiError(404, 'HOLD_NOT_FOUND', 'Hold not found');
  if (hold.user !== userId)
    throw new ApiError(403, 'NOT_OWNER', 'Only the user who made this hold can do that');
  return hold;
}

// Idempotent tail of confirm: ensure ONE booking exists and the claims are BOOKED.
// Safe to run any number of times, so a retry after a crash heals itself.
async function finalizeConfirm(hold, now) {
  let booking = await Booking.findOne({ hold: hold._id });
  if (!booking) {
    try {
      booking = await Booking.create({
        show: hold.show,
        hold: hold._id,
        user: hold.user,
        seats: hold.seats,
        status: 'CONFIRMED',
        confirmedAt: now,
      });
    } catch (e) {
      if (!isDup(e)) throw e;
      booking = await Booking.findOne({ hold: hold._id }); // lost a race: reuse the winner
    }
  }
  await Hold.updateOne({ _id: hold._id }, { booking: booking._id });
  if (booking.status === 'CONFIRMED') {
    await SeatClaim.updateMany(
      { hold: hold._id },
      { $set: { kind: 'BOOKED', booking: booking._id }, $unset: { expiresAt: 1 } }
    );
  }
  return booking;
}

export async function confirmHold(userId, holdId) {
  const found = await loadHoldFor(userId, holdId);

  return withLock(`show:${toId(found.show)}`, async () => {
    const now = clock();
    const hold = await Hold.findById(holdId).lean();

    if (hold.status === 'CONFIRMED') {
      // Double click or network retry: same booking, same id.
      return bookingDto(await finalizeConfirm(hold, now));
    }
    if (hold.status === 'RELEASED')
      throw new ApiError(409, 'HOLD_RELEASED', 'This hold was released');
    if (hold.status === 'EXPIRED' || hold.expiresAt <= now) {
      await purgeExpired(hold.show, now);
      throw new ApiError(410, 'HOLD_EXPIRED', 'This hold expired, so the seats were released');
    }

    // Atomic ACTIVE -> CONFIRMED, only while still inside [heldAt, heldAt + 5).
    const flipped = await Hold.findOneAndUpdate(
      { _id: hold._id, status: 'ACTIVE', expiresAt: { $gt: now } },
      { status: 'CONFIRMED' },
      { new: true }
    ).lean();
    if (!flipped) throw new ApiError(409, 'HOLD_NOT_ACTIVE', 'This hold is no longer active');
    return bookingDto(await finalizeConfirm(flipped, now));
  });
}

export async function releaseHold(userId, holdId) {
  const found = await loadHoldFor(userId, holdId);

  return withLock(`show:${toId(found.show)}`, async () => {
    const now = clock();
    const hold = await Hold.findById(holdId).lean();
    if (hold.status === 'RELEASED') return holdDto(hold, now); // retry-safe
    if (hold.status === 'CONFIRMED')
      throw new ApiError(409, 'HOLD_CONFIRMED', 'This hold is already a booking; cancel the booking instead');
    if (hold.status === 'EXPIRED' || hold.expiresAt <= now) {
      await purgeExpired(hold.show, now);
      throw new ApiError(410, 'HOLD_EXPIRED', 'This hold already expired');
    }
    const released = await Hold.findOneAndUpdate(
      { _id: hold._id, status: 'ACTIVE', expiresAt: { $gt: now } },
      { status: 'RELEASED' },
      { new: true }
    ).lean();
    if (!released) throw new ApiError(409, 'HOLD_NOT_ACTIVE', 'This hold is no longer active');
    await SeatClaim.deleteMany({ hold: hold._id });
    return holdDto(released, now);
  });
}

/* ------------------------------ bookings ------------------------------ */

export async function cancelBooking(user, bookingId) {
  if (!mongoose.isValidObjectId(bookingId))
    throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  const booking = await Booking.findById(bookingId).lean();
  if (!booking) throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  if (booking.user !== user.id && user.role !== 'admin')
    throw new ApiError(403, 'NOT_OWNER', 'Only the booking owner or an admin can cancel it');

  return withLock(`show:${toId(booking.show)}`, async () => {
    // Atomic: a booking can be cancelled once.
    const cancelled = await Booking.findOneAndUpdate(
      { _id: booking._id, status: 'CONFIRMED' },
      { status: 'CANCELLED', cancelledAt: clock() },
      { new: true }
    ).lean();
    if (!cancelled) throw new ApiError(409, 'ALREADY_CANCELLED', 'This booking was already cancelled');
    await SeatClaim.deleteMany({ booking: booking._id }); // seats are offered again at once
    return bookingDto(cancelled);
  });
}

export async function myReservations(userId) {
  const now = clock();
  const [holds, bookings] = await Promise.all([
    Hold.find({ user: userId, status: { $ne: 'CONFIRMED' } }).sort({ createdAt: -1 }).lean(),
    Booking.find({ user: userId }).sort({ createdAt: -1 }).lean(),
  ]);
  const showIds = [...new Set([...holds, ...bookings].map((x) => toId(x.show)))];
  const shows = await Show.find({ _id: { $in: showIds } }).lean();
  const showInfo = new Map(shows.map((s) => [toId(s._id), { title: s.title, startsAt: s.startsAt }]));
  return {
    serverNow: now,
    holds: holds.map((h) => ({ ...holdDto(h, now), showInfo: showInfo.get(toId(h.show)) })),
    bookings: bookings.map((b) => ({ ...bookingDto(b), showInfo: showInfo.get(toId(b.show)) })),
  };
}
