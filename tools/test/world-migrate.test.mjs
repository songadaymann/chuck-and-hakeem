// S1: the one-time v1 -> v2 migration of the World's store (BUILD-SPEC §2.4, S1 Accept 1), on the Map storage that
// throws over 128 keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStorage } from './lib/storage.mjs';
import { CFG } from '../../shared/config.js';
import { DirtGrid } from '../../shared/grid.js';
import { migrate, v2From, V1_KEYS, V1_SHARED, PACE_KEYS, GLOBAL_KEYS } from '../../worker/world/migrate.js';
import { WorldCore } from '../../worker/world/state.js';

const T = Date.parse('2026-12-10T17:00:00Z');

// A v1 store as the live World leaves it: both piles dug a little, every applyControl key set by hand.
export function v1Store() {
  const storage = makeStorage();
  const grids = CFG.giants.map((g, i) => new DirtGrid(g, i + 1));
  grids[0].dig(-50, 25, 6, 3); grids[1].dig(50, 22, 5, 2);
  const over = {
    state: ['out', null], deadline: [Date.parse('2026-12-20T17:00:00Z'), null], fixed: [null, 0.5],
    min: 2e-7, max: 3, burst: 5, target: 4, lead: 0.07, boost: 1.3, finishBy: 0.95, bombAt: 0.04, bombEvery: 90,
    maxPlayers: 3000, perIp: 30, perDay: 50, notice: 'back soon',
  };
  const data = {
    t0: Float32Array.from(grids[0].h, (v, k) => v - grids[0].floor[k]).buffer,
    t1: Float32Array.from(grids[1].h, (v, k) => v - grids[1].floor[k]).buffer,
    m2: { hp: [0, 120, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], waves: 9, quiet: 1000 },
    over, since: [T - 1e6, T - 2e6], base: [0.1, 0.2], for: [over.deadline[0], Date.parse(CFG.giants[1].deadline)], left: [grids[0].left, grids[1].left],
    tot: 831e6, calls: 788, bomb: { gen: [3, 1], bombs: 7, last: T - 5e6 }, spend: { day: '2026-12-10', usd: 3.2 }, peak: { n: 122, at: T - 9e8 }, counted: { codes: 10, digging: 5, at: T - 1 },
  };
  storage.data.clear();
  for (const [k, v] of Object.entries(data)) storage.data.set(k, structuredClone(v));
  return { storage, grids, over, data };
}

const bytes = (v) => (v instanceof ArrayBuffer ? Buffer.from(v).toString('hex') : JSON.stringify(v));

test('migration writes only new keys, in one put, and leaves every v1 key byte-for-byte', async () => {
  const { storage, data } = v1Store();
  const before = Object.fromEntries(Object.keys(data).map((k) => [k, bytes(storage.data.get(k))]));
  storage.ops.length = 0;
  const r = await migrate(storage, T);
  assert.equal(r.migrated, true);
  const puts = storage.ops.filter(([op]) => op === 'put');
  assert.equal(puts.length, 1, 'one put: atomic');
  assert.ok(puts[0][1].length <= 128);
  for (const k of puts[0][1]) assert.ok(!V1_KEYS.includes(k), `wrote v1 key ${k}`);
  assert.ok(!storage.ops.some(([op]) => op === 'delete' || op === 'deleteAll'));
  for (const [k, b] of Object.entries(before)) assert.equal(bytes(storage.data.get(k)), b, `${k} unchanged`);
  assert.equal(storage.data.get('schema'), 2);
});

test('migration copies every key `over` holds, including ones it does not know', async () => {
  const { storage, over } = v1Store();
  over.someFutureKey = 42;
  storage.data.set('over', structuredClone(over));
  await migrate(storage, T);
  const ctl2 = storage.data.get('ctl2'), hist = storage.data.get('hist');
  for (const k of PACE_KEYS) assert.equal(ctl2.kind.event[k], over[k], `pace ${k}`);
  for (const k of GLOBAL_KEYS) assert.equal(ctl2[k], over[k], `global ${k}`);
  assert.equal(ctl2.v1.someFutureKey, 42, 'unknown key kept');
  assert.equal(hist.piles.length, 2);
  assert.equal(hist.piles[0].state, 'out'); assert.equal(hist.piles[0].stateSet, 'out');
  assert.equal(hist.piles[1].state, 'play'); assert.equal(hist.piles[1].stateSet, null);
  assert.equal(hist.piles[0].deadline, over.deadline[0]);
  assert.equal(hist.piles[1].deadline, Date.parse(CFG.giants[1].deadline));
  assert.equal(hist.piles[1].fixed, 0.5);
  assert.deepEqual(hist.piles.map((p) => p.gen), [3, 1]);
  assert.deepEqual(storage.data.get('bomb2'), { n: 7, last: T - 5e6 });
  assert.deepEqual(storage.data.get('m:capitol').hp[1], 120);
  // every key accounted for
  const placed = new Set([...PACE_KEYS, ...GLOBAL_KEYS, 'state', 'deadline', 'fixed', ...Object.keys(ctl2.v1 || {})]);
  for (const k of Object.keys(over)) assert.ok(placed.has(k), `over.${k} copied`);
});

test('legacy progress in hist matches what the v1 World would load', async () => {
  const { storage, grids } = v1Store();
  await migrate(storage, T);
  const hist = storage.data.get('hist');
  for (const i of [0, 1]) {
    assert.ok(hist.piles[i].progress > 0, `pile ${i} dug`);
    assert.equal(hist.piles[i].progress, +grids[i].progress.toFixed(4));
    assert.equal(hist.piles[i].name, CFG.giants[i].name);
  }
});

test('migration is idempotent: a second run writes nothing', async () => {
  const { storage } = v1Store();
  await migrate(storage, T);
  const snap = new Map([...storage.data].map(([k, v]) => [k, bytes(v)]));
  storage.ops.length = 0;
  const r = await migrate(storage, T + 1000);
  assert.equal(r.migrated, false);
  assert.ok(!storage.ops.some(([op]) => op === 'put' || op === 'delete'));
  for (const [k, b] of snap) assert.equal(bytes(storage.data.get(k)), b);
});

test('a failed put leaves no trace (atomic), and the next boot migrates', async () => {
  const { storage } = v1Store();
  const keys = [...storage.data.keys()].sort();
  storage.failNext('put');
  await assert.rejects(() => migrate(storage, T));
  assert.deepEqual([...storage.data.keys()].sort(), keys);
  assert.equal((await migrate(storage, T)).migrated, true);
});

test('a bookmark is stored as bk:pre2 when the storage offers one', async () => {
  const { storage } = v1Store();
  storage.getCurrentBookmark = async () => '0000-test-bookmark';
  await migrate(storage, T);
  assert.equal(storage.data.get('bk:pre2').bk, '0000-test-bookmark');
});

test('v2 boot on a v1 store: only new keys plus tot/calls/peak/spend/counted are ever written', async () => {
  const { storage, data } = v1Store();
  const before = Object.fromEntries(Object.keys(data).map((k) => [k, bytes(storage.data.get(k))]));
  let t = T;
  const core = new WorldCore({ storage, now: () => t });
  await core.load();
  const a = core.assign({ v: 2, site: 'pa' });
  for (let i = 0; i < 5; i++) { t += 1000; await core.sync({ v: 2, room: a.room, site: 'pa', count: 1, since: 0, ops: [[3, 15, 1.6, 0.5, 0]], hits: [] }); }
  await core.save();
  await core.control({ notice: 'hello', maxPlayers: 100 });
  const written = new Set(storage.ops.filter(([op]) => op === 'put').flatMap(([, k]) => k));
  for (const k of written) if (V1_KEYS.includes(k)) assert.ok(V1_SHARED.includes(k), `v2 wrote v1 key ${k}`);
  for (const k of ['t0', 't1', 'g0', 'g1', 'over', 'since', 'base', 'for', 'left', 'm2', 'bomb']) if (k in before) assert.equal(bytes(storage.data.get(k)), before[k], `${k} unchanged`);
  assert.equal(storage.data.get('tot') >= 831e6, true, 'tot carried on');
});

test('v2From is pure and needs only what get() returned', () => {
  const put = v2From(new Map(), T);
  assert.equal(put.schema, 2);
  assert.equal(put.hist.piles.length, 2);
  assert.equal(put.hist.piles[0].progress, 0);
});

test('a newer schema (a rollback to this build) is refused and nothing is written', async () => {
  const { storage } = v1Store();
  await migrate(storage, T);
  storage.data.set('schema', 3);
  storage.data.set('ctl2', { custom: 1 });
  const before = new Map([...storage.data].map(([k, v]) => [k, bytes(v)]));
  storage.ops.length = 0;
  await assert.rejects(migrate(storage, T + 1000), /schema 3/);
  assert.ok(!storage.ops.some(([op]) => op === 'put' || op === 'delete' || op === 'deleteAll'));
  assert.deepEqual(new Map([...storage.data].map(([k, v]) => [k, bytes(v)])), before);
  assert.equal(storage.data.get('schema'), 3);
  assert.deepEqual(storage.data.get('ctl2'), { custom: 1 });
});

test('schema exactly 2 is a no-op; missing schema migrates', async () => {
  const { storage } = v1Store();
  assert.equal((await migrate(storage, T)).migrated, true);
  storage.ops.length = 0;
  assert.equal((await migrate(storage, T)).migrated, false);
  assert.ok(!storage.ops.some(([op]) => op === 'put'));
});
