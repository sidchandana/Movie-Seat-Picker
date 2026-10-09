# Movie Seat Picker (MERN)

- `phase1/Movie_Seat_Picker.cpp` – corrected Phase 1 (C++), now with the `now` clock and the no-orphan rule
- `server/` – Phase 2 backend: Node, Express, MongoDB (Mongoose)
- `client/` – Phase 2 frontend: React (Vite)

## Run it

You need Node 18+ and a MongoDB server (local, or an Atlas URI). For MongoDB Atlas,
put `MONGODB_URI` in the root `atlas-credentials.env` file; the server loads it on startup.
The application uses the `seatpicker` database by default. Set `MONGODB_DATABASE` to use
a different database. Keep `atlas-credentials.env` private and never commit it.

```bash
npm run install:all
npm run dev:server        # terminal 1 -> http://localhost:4000 (seeds a fresh DB automatically)
npm run dev:client        # terminal 2 -> http://localhost:5173
```

You can instead set `MONGODB_URI` in the shell; shell environment variables take precedence
over values in `atlas-credentials.env`.

Single-process mode: `npm run build && npm start`, then open http://localhost:4000.

Seeding: on a fresh database the server creates users `u1`..`u10` and `admin`, one hall
(layout from the brief, ideal row D) and two shows (6 pm, 9 pm).
`npm run seed:reset` wipes the database and seeds again.

Phase 1: `g++ -std=c++17 -Wall -Wextra -o seat_picker phase1/Movie_Seat_Picker.cpp && ./seat_picker`

Tests: `npm test` (pure logic tests always run; the integration tests need `mongodb-memory-server`
to download mongod, or set `MONGODB_TEST_URI` to a MongoDB you have).

## How the three things you must be able to explain work

**1. What stops two users getting the same seat**
Every occupied seat of a show is one row in `SeatClaim`, with a UNIQUE index on `(show, seat)`
(`server/src/models.js`). To hold seats the server inserts one claim per seat. If two users race
for the same seat, MongoDB lets exactly one insert succeed; the other gets a duplicate-key error,
the loser's partial claims and hold are rolled back, and the user sees "D5 was just taken by
someone else". A per-show in-process mutex additionally serialises the multi-seat no-orphan check
(which reads several seats), so two users cannot each pass the check and together create an orphan.
Seats belong to a show (`show` is part of the key); the layout is stored once in `Hall`.

**2. The no-orphan check** (`server/src/seatLogic.js`)
A seat is isolated if it is available and neither neighbour is. Aisle, row edge, blocked, held and
booked all count as "not available", so sections need no special code. For a candidate set of seats
the server compares "isolated seats before" with "isolated seats after taking them" and rejects if
any seat is isolated that was not before (`D8 would be left isolated`). The same function filters
the blocks considered by "Best seats", so best picks and hand picks follow the same rule.

**3. Hold expiry**
A hold stores `expiresAt = heldAt + 5 min` from the server clock. It is active while
`status = ACTIVE and expiresAt > now`, i.e. during `[heldAt, heldAt + 5)`. Readers filter on
`expiresAt` themselves, and writers first run a lazy purge of expired holds. No timer or cron is
involved, so it works after a restart. Confirm is one atomic update
`{status: ACTIVE, expiresAt > now} -> CONFIRMED`, so a confirm after expiry fails whatever the
browser's clock says. The UI countdown is display only (computed from the server's `serverNow`).

## Other requirements
- Safe retries: `Booking.hold` is unique and confirm is idempotent; calling it twice returns the same booking id.
- Ownership: only the hold's user can confirm/release; only the booking's owner or admin can cancel; a booking cancels once.
- Roles come from the database, never from the client; seat rules are enforced only on the server.
- Rejected calls change nothing: a failed claim rolls back every row it created.

## Assumptions
- Split fallback: the first row that has a block for the bigger half decides. If the smaller half
  fits neither directly behind nor directly in front, the result is "no seats" (no further rows tried).
- A pre-existing isolated seat never blocks an unrelated pick; only newly isolated seats do.
- The per-show mutex is in-process. With several server instances the unique index still guarantees
  one winner per seat, but the no-orphan check could race; use one instance or add a DB-level lock.
