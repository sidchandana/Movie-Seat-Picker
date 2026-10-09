import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../src/seatLogic.js';

const ROWS = [
  'SSS_SSSSSX_SSS',
  'SSS_SSSSSS_SSS',
  'SSS_SSSSSS_SSS',
  'SSS_SSSSSS_SSS',
  'SSS_SSSSSS_SSS',
  'SSS_SSSSSS_SSS',
];
const layout = L.makeLayout(ROWS);
const IDEAL = 3; // D

const occ = (map = {}) => new Map(Object.entries(map));
const best = (n, occupied) => {
  const grid = L.buildGrid(layout, occ(occupied));
  return L.bestSeats(layout, grid, n, IDEAL).map((p) => L.seatLabel(layout, p.r, p.c));
};
const range = (row, a, b) => Object.fromEntries(Array.from({ length: b - a + 1 }, (_, i) => [`${row}${a + i}`, 'B']));

test('layout numbering skips aisles, counts X', () => {
  assert.deepEqual(layout.num[0], [1, 2, 3, 0, 4, 5, 6, 7, 8, 9, 0, 10, 11, 12]);
  assert.equal(layout.rowSeats[0], 12);
});

test('parseLayout tolerates labels and comments, rejects bad rows', () => {
  assert.deepEqual(L.parseLayout('A  SSS_SSS   (comment)\nB  SSS_SSS'), ['SSS_SSS', 'SSS_SSS']);
  assert.throws(() => L.parseLayout('_SSS'), /start or end/);
  assert.throws(() => L.parseLayout('SS__SS'), /side by side/);
  assert.throws(() => L.parseLayout('SSQS'), /only S, X and _/);
});

test('PDF scenario: u1 best 4 -> D4..D7', () => {
  assert.deepEqual(best(4, {}), ['D4', 'D5', 'D6', 'D7']);
});

test('PDF scenario: u2 best 2 -> D8 D9', () => {
  assert.deepEqual(best(2, range('D', 4, 7)), ['D8', 'D9']);
});

test('PDF scenario: u3 best 3 -> D1 D2 D3 (tie with D10-12, lower wins)', () => {
  const o = { ...range('D', 4, 7), D8: 'H', D9: 'H' };
  assert.deepEqual(best(3, o), ['D1', 'D2', 'D3']);
});

test('PDF scenario: u4 best 6 -> E4..E9', () => {
  const o = { ...range('D', 4, 7), D8: 'H', D9: 'H', D1: 'H', D2: 'H', D3: 'H' };
  assert.deepEqual(best(6, o), ['E4', 'E5', 'E6', 'E7', 'E8', 'E9']);
});

test('PDF scenario: u5 hand-picks only D9 -> D8 would be left isolated', () => {
  const grid = L.buildGrid(layout, occ(range('D', 4, 7)));
  assert.throws(
    () => L.validateHandPick(layout, grid, ['D9']),
    (e) => e.code === 'WOULD_ISOLATE' && e.message === 'D8 would be left isolated'
  );
  assert.equal(L.validateHandPick(layout, grid, ['D8', 'D9']).length, 2);
});

test('no-orphan example: free 4-9, group of 4 gets 4-7 (not 5-8)', () => {
  const o = {};
  for (let n = 1; n <= 3; n++) o[`D${n}`] = 'B';
  for (let n = 10; n <= 12; n++) o[`D${n}`] = 'B';
  assert.deepEqual(best(4, o), ['D4', 'D5', 'D6', 'D7']);
  const grid = L.buildGrid(layout, occ(o));
  assert.throws(() => L.validateHandPick(layout, grid, ['D5', 'D6', 'D7', 'D8']), /isolated/);
  assert.equal(L.validateHandPick(layout, grid, ['D6', 'D7', 'D8', 'D9']).length, 4);
});

test('pre-existing isolated seats do not block unrelated picks', () => {
  // D1 is already isolated (D2 booked); taking D10 D11 D12 must still work
  const grid = L.buildGrid(layout, occ({ D2: 'B' }));
  assert.equal(L.validateHandPick(layout, grid, ['D10', 'D11', 'D12']).length, 3);
});

test('hand pick errors name the seat and the reason', () => {
  const grid = L.buildGrid(layout, occ({ D4: 'B', D5: 'H' }));
  assert.throws(() => L.validateHandPick(layout, grid, ['A9']), /A9 is blocked/);
  assert.throws(() => L.validateHandPick(layout, grid, ['D4']), /D4 is already booked/);
  assert.throws(() => L.validateHandPick(layout, grid, ['D5']), /D5 is held by someone else/);
  assert.throws(() => L.validateHandPick(layout, grid, ['Z1']), /Z1 does not exist/);
  assert.throws(() => L.validateHandPick(layout, grid, ['D1', 'D1']), /picked twice/);
  assert.throws(() => L.validateHandPick(layout, grid, []), /1 to 10/);
  assert.throws(
    () => L.validateHandPick(layout, grid, Array.from({ length: 11 }, (_, i) => `B${i + 1}`)),
    /1 to 10/
  );
});

test('split fallback: bigger half in first fitting row, smaller behind else in front', () => {
  // 2 rows ideal row B: block rows so no row has 4 together, but halves fit
  const small = L.makeLayout(['SSSS', 'SSSS', 'SSSS']);
  // B and C each have only 2 free pairs split by booked middle seats
  const occ2 = new Map([['B2', 'B'], ['C2', 'B'], ['A2', 'B']]);
  const grid = L.buildGrid(small, occ2);
  const seats = L.bestSeats(small, grid, 4, 1).map((p) => L.seatLabel(small, p.r, p.c));
  // every row is "S B S S" style: only B3-B4 / C3-C4 / A3-A4 blocks (S at col0 would be isolated)
  assert.deepEqual(seats, ['B3', 'B4', 'C3', 'C4']);
});

test('a group of 1 never splits and can be refused', () => {
  const tiny = L.makeLayout(['SS']);
  const grid = L.buildGrid(tiny, occ({}));
  // taking one of two seats isolates the other -> not allowed -> no seats
  assert.deepEqual(L.bestSeats(tiny, grid, 1, 0), []);
});

test('row order: ideal, behind, front, 2 behind, 2 front', () => {
  assert.deepEqual(L.rowOrder(6, 3), [3, 4, 2, 5, 1, 0]);
});
