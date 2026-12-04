// F0: shared geometry. The legacy piles must be, bit for bit, the piles the live game has; everything else scales by L.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CFG } from '../../shared/config.js';
import { DirtGrid, floorAt, geoOf } from '../../shared/grid.js';
import { worldH, siteH, CAPITOL_NOTCHES } from '../../shared/terrain.js';
import { PILES, SITES, gridOf, lOf, sizeOf } from '../../shared/piles.js';
import { PROP_SHAPES, PROP_IDS, propTop } from '../../shared/props.js';

const sha = (a) => createHash('sha256').update(Buffer.from(a.buffer, a.byteOffset, a.byteLength)).digest('hex');

// Captured from shared/grid.js and shared/terrain.js at 90df100 (the live commit), before F0 touched them:
// new DirtGrid(CFG.giants[i], i + 1) -> sha256 of h0, floor (Float64Array) and toCm() (Uint16Array); its total.
const LIVE = [
  { id: 'chuck', total: 27200.110095065647, h0: 'a850fc204f6eacd7aa22ef2270b1313f37f99317035566f1b81299bdeec01c90', floor: '8d92168e2d5164486bbf91a1813eba0182b0019b4fc549d37c3073b3cf915aad', cm: 'a21493a21b235b001e90264254836a8cd1b358e601b7066700fc605d8dcc9318' },
  { id: 'hakeem', total: 27259.705133544572, h0: '8343b4f02578acf8b5850c1fa1ccd23dd94e26d2276398ad7ed2266ebfe0dd5a', floor: '4e9d8db522cea4c371c82202590fc8818f292b534dcd36c11f8c285d81033867', cm: 'c37da6eeed854af9df99280cfbdc74b78b16a7f6f2d1c58ae44e44c836a1de95' },
];
// worldH sampled on a 2 m grid (offset 0.37, -0.21) over the whole hub at the live commit.
const LIVE_WORLDH = 'ba498e1d4a56d8788290ba0d28a8914ca453c72971fb0010e673b3ff635e55ca';

test('legacy grids from the old call are hash-equal to the live commit', () => {
  CFG.giants.forEach((g, i) => {
    const d = new DirtGrid(g, i + 1), want = LIVE[i];
    assert.equal(g.id, want.id);
    assert.equal(d.n, 48);
    assert.equal(d.total, want.total);
    assert.equal(sha(d.h0), want.h0, `${g.id} h0`);
    assert.equal(sha(d.floor), want.floor, `${g.id} floor`);
    assert.equal(sha(d.toCm()), want.cm, `${g.id} cm`);
  });
});

test('legacy registry records (rec.legacy) build the same piles byte for byte', () => {
  for (const i of [0, 1]) {
    const rec = PILES.find((p) => p.w === i);
    assert.ok(rec.archived && rec.legacy, 'w 0/1 are the archived legacy pair');
    const a = new DirtGrid(rec), b = new DirtGrid(CFG.giants[i], i + 1);
    assert.equal(sha(a.h0), LIVE[i].h0);
    assert.equal(sha(a.floor), sha(b.floor));
    assert.equal(sha(a.toCm()), sha(b.toCm()));
    assert.equal(a.total, b.total);
    assert.equal(a.x0, b.x0); assert.equal(a.z0, b.z0); assert.equal(a.cell, b.cell);
    assert.equal(rec.legacy.x, CFG.giants[i].x); assert.equal(rec.legacy.z, CFG.giants[i].z);
  }
});

test('the hub ground is unchanged (notches fixed at -50/50, not read from CFG.giants)', () => {
  assert.deepEqual(CAPITOL_NOTCHES, CFG.giants.map((g) => g.x));
  const a = new Float64Array(331 * 331); let k = 0;
  for (let z = -330; z <= 330; z += 2) for (let x = -330; x <= 330; x += 2) a[k++] = worldH(x + 0.37, z - 0.21);
  assert.equal(sha(a), LIVE_WORLDH);
  assert.equal(siteH('capitol', 10, 200), worldH(10, 200));
  assert.equal(siteH('flat', -50, 10), 0);
});

test('legacy digging behaves as before', () => {
  const a = new DirtGrid(PILES[0]), b = new DirtGrid(CFG.giants[0], 1);
  for (const [x, z, r, d] of [[-50, 10, 3, 2], [-45, 20, 6, 1.6], [-60, 0, 1.6, 0.5]]) assert.equal(a.dig(x, z, r, d), b.dig(x, z, r, d));
  assert.equal(sha(a.h), sha(b.h));
  assert.equal(a.refill(500), b.refill(500));
  assert.equal(sha(a.toCm()), sha(b.toCm()));
  assert.equal(a.inside(-50 + 31.9, 10), true); assert.equal(a.inside(-50 + 32.1, 10), false);
});

test('pile volume scales as L^3 (within 2%)', () => {
  for (const kind of [{ bust: { id: 'x', v: 1 } }, { prop: { id: 'can' } }]) {
    const base = new DirtGrid({ site: 'ny', L: 1, seed: 7, ...kind }).total;
    for (const L of [1.1, 1.25, 1.45, 1.64, 1.7]) {
      const g = new DirtGrid({ site: 'ny', L, seed: 7, ...kind });
      const ratio = g.total / (base * L ** 3);
      assert.ok(Math.abs(ratio - 1) < 0.02, `L=${L} ${Object.keys(kind)[0]}: ratio ${ratio}`);
      const gg = gridOf(L);
      assert.equal(g.n, gg.cells); assert.equal(g.size, gg.size); assert.equal(g.peak, gg.peak); assert.equal(g.radius, gg.radius);
    }
  }
});

test('every registry pile builds at its site with its own L (capped at 1.7 = 81 cells)', () => {
  for (const p of PILES) {
    const L = p.legacy ? 1 : lOf(sizeOf(p));
    const g = new DirtGrid({ ...p, L });
    assert.ok(g.n <= 81 && g.n >= 48, `${p.id} n=${g.n}`);
    assert.ok(g.total > 20000, `${p.id} total ${g.total}`);
    if (!p.legacy) { const s = SITES.find((x) => x.id === p.site); assert.equal(geoOf(p).terrain, s.terrain); }
  }
});

test('floorAt(rec, x, z) matches the grid, and facing turns the body', () => {
  const rec = { site: 'pa', L: 1.3, seed: 4, x: 0, z: 0, facing: 0 };
  const g = new DirtGrid(rec);
  for (const [x, z] of [[0, 0], [10, 1], [0, 5], [30, 30]]) assert.equal(floorAt(rec, x, z), g.floorAt(x, z));
  // head on top at the centre, at L x the legacy head height above flat ground
  assert.equal(floorAt(rec, 0, 0), (CFG.giant.height - 0.5) * 1.3);
  // the torso is wide in x, thin in z; turned a quarter it is wide in z
  const sx = (CFG.giant.torsoRX - 1) * 1.3;
  assert.equal(floorAt(rec, sx, 0), CFG.giant.shoulderY * 1.3);
  assert.equal(floorAt(rec, 0, sx), 0);
  const turned = { ...rec, facing: Math.PI / 2 };
  assert.equal(floorAt(turned, 0, sx), CFG.giant.shoulderY * 1.3);
  assert.equal(floorAt(turned, sx, 0), 0);
});

test('props stand under their piles, scaled by L; there is no ballot box', () => {
  assert.deepEqual(PROP_IDS.sort(), ['bill', 'box', 'can', 'chair', 'gavel', 'pen', 'receipt']);
  assert.ok(!PROP_IDS.some((id) => /ballot/i.test(id) || /ballot/i.test(PROP_SHAPES[id].title)));
  for (const id of PROP_IDS) {
    const top = Math.max(...PROP_SHAPES[id].parts.map((p) => p.h));
    assert.ok(top > 0 && top < CFG.dirt.peak * 1.2, id);
    assert.equal(propTop(id, 1000, 1000), -Infinity);
  }
  const rec = { site: 'capitol', slot: 1, L: 1.2, w: 32768, prop: { id: 'can', title: 'X' } };
  const g = new DirtGrid(rec);
  assert.equal(g.geo.x, 50); assert.equal(g.geo.seed, 32768);
  assert.equal(g.floorAt(50, 10), worldH(50, 10) + 25 * 1.2);   // the can stands on the notch's terrace
  assert.equal(g.floorAt(50 + 7.5 * 1.2 + 0.5, 10), worldH(50 + 7.5 * 1.2 + 0.5, 10));
});
