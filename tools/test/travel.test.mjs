import test from 'node:test';
import assert from 'node:assert/strict';
import { Ride, RIDE, HUB, atlasRows, sortRows, tilesOf, milesBetween, rideSecs, verdict, TILES, TILE_COLS, TILE_ROWS, takeNote, leaveNote } from '../../src/travel.js';
import { Registry } from '../../src/piles/registry.js';
import { mockHi } from '../../src/piles/mock.js';
import { SITES } from '../../shared/piles.js';

test('tiles: 51, unique cells, in bounds, every site has one', () => {
  const seen = new Set();
  for (const [st, [c, r]] of Object.entries(TILES)) { assert.ok(c >= 0 && c < TILE_COLS && r >= 0 && r < TILE_ROWS, st); const k = c + ',' + r; assert.ok(!seen.has(k), 'dup ' + st); seen.add(k); }
  assert.equal(Object.keys(TILES).length, 51);
  for (const s of SITES) assert.ok(TILES[s.hub ? 'DC' : s.st], s.id);
});
test('miles and ride length', () => {
  assert.equal(milesBetween(HUB, 'pa'), 140);
  assert.equal(milesBetween('nv', HUB), 2440);
  const ny_pa = milesBetween('ny', 'pa'); assert.ok(ny_pa > 100 && ny_pa < 300, ny_pa);
  assert.equal(rideSecs(140), RIDE.minSec + 140 * RIDE.secPerMile);
  assert.equal(rideSecs(99999), RIDE.maxSec);
});
test('verdicts', () => {
  assert.equal(verdict('pa', 'open', HUB), 'ride'); assert.equal(verdict('pa', 'resting', HUB), 'ride');
  assert.equal(verdict('oh', 'sealed', HUB), 'sealed'); assert.equal(verdict('pa', 'closed', HUB), 'closed');
  assert.equal(verdict(HUB, 'sealed', 'pa'), 'ride'); assert.equal(verdict('pa', 'open', 'pa'), 'here');
});
test('atlas rows from a mock hi', () => {
  const hi = mockHi('capitol', Date.now(), { solo: false }); const reg = new Registry('capitol'); reg.setDefs(hi.piles); reg.setSites(hi.sites);
  reg.siteRows = [[4, 1, 0, 0, 0, 3, 0, 0, 12000, 0, 0]];
  const rows = atlasRows(reg, HUB, { convoy: { to: 'az', miles: 100, need: 2300 } });
  const pa = rows.find((r) => r.id === 'pa'), oh = rows.find((r) => r.id === 'oh'), az = rows.find((r) => r.id === 'az');
  assert.equal(pa.verdict, 'ride'); assert.equal(pa.prog, 0.12); assert.equal(pa.digging, 3); assert.equal(pa.people[0].name, 'FETTERMAN');
  assert.equal(oh.verdict, 'sealed'); assert.equal(az.convoy.need, 2300);
  const order = sortRows(rows).map((r) => r.id);
  assert.equal(order[0], HUB); assert.ok(order.indexOf('az') < order.indexOf('oh')); assert.ok(order.indexOf('pa') < order.indexOf('az'));
  const tiles = tilesOf(rows); assert.equal(tiles.find((t) => t.st === 'PA').best, 'ride'); assert.equal(tiles.find((t) => t.st === 'DC').best, 'here');
  assert.equal(tiles.find((t) => t.st === 'AZ').best, 'convoy'); assert.equal(tiles.find((t) => t.st === 'OH').best, 'sealed'); assert.equal(tiles.find((t) => t.st === 'TX').best, 'none');
});
test('ride: arrives, or turns back when its stop closes', () => {
  let r = new Ride(HUB, 'pa'), ev = null, n = 0;
  while (!ev && n++ < 1000) ev = r.step(1 / 30, () => 'open');
  assert.equal(ev, 'arrive'); assert.ok(Math.abs(n / 30 - r.secs) < 0.1);
  r = new Ride(HUB, 'pa'); r.step(1, () => 'open'); assert.equal(r.step(1, () => 'closed'), 'turned'); assert.equal(r.back, null); assert.equal(r.fell, 'pa');
  ev = null; n = 0; while (!ev && n++ < 1000) ev = r.step(0.1, () => 'closed'); assert.equal(ev, 'home');
  r = new Ride('ny', 'pa'); assert.equal(r.step(0.1, () => 'sealed'), 'turned'); assert.equal(r.back, HUB);
  r = new Ride('ny', HUB); for (let i = 0; i < 300; i++) { ev = r.step(0.1, () => 'closed'); if (ev) break; } assert.equal(ev, 'arrive');
});
test('notes', () => {
  const m = new Map(), s = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  leaveNote(s, { from: HUB, to: 'pa' }); assert.equal(takeNote(s).to, 'pa'); assert.equal(takeNote(s), null);
  leaveNote(s, { from: HUB, to: 'pa' }); assert.equal(takeNote(s, Date.now() + 61000), null);
});
