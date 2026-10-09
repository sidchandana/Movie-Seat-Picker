// Pure seat logic: layout parsing, the no-orphan rule and best-seat search.
// No database and no clock in here, so it can be unit tested on its own.
//
// Grid cell values: 'S' available, 'X' blocked, '_' aisle, 'H' held, 'B' booked.

export const HOLD_MINUTES = 5;
export const MAX_GROUP = 10;

export class SeatError extends Error {
  constructor(code, message, seat) {
    super(message);
    this.code = code;
    this.seat = seat;
  }
}

/* ------------------------------ layout ------------------------------ */

// Accepts an array of rows or pasted text. Lines such as
// "A  SSS_SSSSSX_SSS   (A9 blocked)" are tolerated: a leading single-letter
// label and trailing comments are ignored.
export function parseLayout(input) {
  const lines = Array.isArray(input) ? input : String(input ?? '').split(/\r?\n/);
  const rows = [];
  for (const raw of lines) {
    let tokens = String(raw).trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;
    if (tokens.length >= 2 && /^[A-Za-z]$/.test(tokens[0])) tokens = tokens.slice(1);
    rows.push(tokens[0].toUpperCase());
  }
  if (!rows.length) throw new SeatError('BAD_LAYOUT', 'Layout is empty');
  if (rows.length > 26) throw new SeatError('BAD_LAYOUT', 'A hall can have at most 26 rows (A-Z)');
  rows.forEach((row, i) => {
    const letter = String.fromCharCode(65 + i);
    if (!/^[SX_]+$/.test(row))
      throw new SeatError('BAD_LAYOUT', `Row ${letter}: only S, X and _ are allowed`);
    if (row.length > 60) throw new SeatError('BAD_LAYOUT', `Row ${letter} is too long`);
    if (row.startsWith('_') || row.endsWith('_'))
      throw new SeatError('BAD_LAYOUT', `Row ${letter}: a row may not start or end with an aisle (_)`);
    if (row.includes('__'))
      throw new SeatError('BAD_LAYOUT', `Row ${letter}: two aisles (_) may not be side by side`);
  });
  return rows;
}

// Seats are numbered from 1, left to right. S and X take a number, _ does not.
export function makeLayout(rows) {
  const num = [];
  const rowSeats = [];
  for (const row of rows) {
    let k = 0;
    num.push([...row].map((ch) => (ch === '_' ? 0 : ++k)));
    rowSeats.push(k);
  }
  return { rows, num, rowSeats };
}

export function rowLetter(r) {
  return String.fromCharCode(65 + r);
}

export function seatLabel(layout, r, c) {
  return `${rowLetter(r)}${layout.num[r][c]}`;
}

export function findSeat(layout, label) {
  const m = /^([A-Z])(\d+)$/.exec(String(label).trim().toUpperCase());
  if (!m) return null;
  const r = m[1].charCodeAt(0) - 65;
  const number = Number(m[2]);
  if (r < 0 || r >= layout.rows.length) return null;
  const c = layout.num[r].indexOf(number);
  return c >= 0 && number > 0 ? { r, c } : null;
}

export function idealRowIndex(layout, letter) {
  const r = String(letter ?? '').toUpperCase().charCodeAt(0) - 65;
  if (!(r >= 0 && r < layout.rows.length)) {
    throw new SeatError('BAD_LAYOUT', `Ideal row "${letter}" is not a row of this hall`);
  }
  return r;
}

// occupied: Map of seat label -> 'H' | 'B'
export function buildGrid(layout, occupied) {
  return layout.rows.map((row, r) =>
    [...row].map((ch, c) => (ch === 'S' ? occupied.get(seatLabel(layout, r, c)) ?? 'S' : ch))
  );
}

const cloneGrid = (g) => g.map((row) => row.slice());

/* ------------------------- no-orphan rule ------------------------- */

const avail = (g, r, c) => r >= 0 && r < g.length && c >= 0 && c < g[r].length && g[r][c] === 'S';

// Isolated = available, and neither neighbour is available. Aisles, row edges,
// blocked, held and booked all count as "not available", so sections are
// handled without any extra bookkeeping.
const isolated = (g, r, c) => avail(g, r, c) && !avail(g, r, c - 1) && !avail(g, r, c + 1);

// First seat isolated in `after` that was not isolated in `base`.
export function firstNewIsolated(base, after) {
  for (let r = 0; r < after.length; r++)
    for (let c = 0; c < after[r].length; c++)
      if (isolated(after, r, c) && !isolated(base, r, c)) return { r, c };
  return null;
}

/* --------------------------- best seats --------------------------- */

// Best block of n seats in row r: closest to the centre, lower numbers on a tie.
function findBlockInRow(layout, g, base, r, n) {
  let best = null;
  let bestScore = Infinity;
  for (let c = 0; c + n <= g[r].length; c++) {
    let ok = true;
    for (let k = 0; k < n; k++) if (g[r][c + k] !== 'S') { ok = false; break; }
    if (!ok) continue;
    const after = cloneGrid(g);
    for (let k = 0; k < n; k++) after[r][c + k] = 'H';
    if (firstNewIsolated(base, after)) continue;
    const first = layout.num[r][c];
    const last = layout.num[r][c + n - 1];
    const score = Math.abs(first + last - (1 + layout.rowSeats[r]));
    if (score < bestScore) { // strict <: lower seats win ties
      bestScore = score;
      best = Array.from({ length: n }, (_, k) => ({ r, c: c + k }));
    }
  }
  return best;
}

// ideal row, 1 behind, 1 in front, 2 behind, 2 in front ... (behind = farther from screen)
export function rowOrder(rowCount, ideal) {
  const order = [ideal];
  for (let d = 1; ideal + d < rowCount || ideal - d >= 0; d++) {
    if (ideal + d < rowCount) order.push(ideal + d);
    if (ideal - d >= 0) order.push(ideal - d);
  }
  return order;
}

export function bestSeats(layout, grid, n, ideal) {
  const order = rowOrder(grid.length, ideal);
  for (const r of order) {
    const block = findBlockInRow(layout, grid, grid, r, n);
    if (block) return block;
  }
  if (n === 1) return []; // a group of 1 never splits

  const big = Math.ceil(n / 2);
  const small = Math.floor(n / 2);
  for (const r of order) {
    const first = findBlockInRow(layout, grid, grid, r, big);
    if (!first) continue;
    // The first row that fits the bigger half decides. The smaller half goes in
    // the row directly behind, else directly in front. Otherwise: no seats.
    const g2 = cloneGrid(grid);
    for (const p of first) g2[p.r][p.c] = 'H';
    for (const r2 of [r + 1, r - 1]) {
      if (r2 < 0 || r2 >= grid.length) continue;
      const second = findBlockInRow(layout, g2, grid, r2, small);
      if (second) return [...first, ...second];
    }
    return [];
  }
  return [];
}

/* -------------------------- hand-picked seats -------------------------- */

// Returns [{r,c}] or throws a SeatError that names the seat and the reason.
export function validateHandPick(layout, grid, labels) {
  if (!Array.isArray(labels) || labels.length < 1 || labels.length > MAX_GROUP)
    throw new SeatError('BAD_GROUP_SIZE', 'A hold must have 1 to 10 seats');

  const seats = [];
  const seen = new Set();
  for (const raw of labels) {
    const name = String(raw).trim().toUpperCase();
    const p = findSeat(layout, name);
    if (!p) throw new SeatError('NO_SUCH_SEAT', `${name} does not exist`, name);
    if (seen.has(name)) throw new SeatError('DUPLICATE_SEAT', `${name} was picked twice`, name);
    seen.add(name);
    const st = grid[p.r][p.c];
    if (st === 'X') throw new SeatError('SEAT_BLOCKED', `${name} is blocked`, name);
    if (st === 'H') throw new SeatError('SEAT_HELD', `${name} is held by someone else`, name);
    if (st === 'B') throw new SeatError('SEAT_BOOKED', `${name} is already booked`, name);
    seats.push(p);
  }

  const after = cloneGrid(grid);
  for (const p of seats) after[p.r][p.c] = 'H';
  const bad = firstNewIsolated(grid, after);
  if (bad) {
    const name = seatLabel(layout, bad.r, bad.c);
    throw new SeatError('WOULD_ISOLATE', `${name} would be left isolated`, name);
  }
  return seats;
}
