// Live tuning (shared/tunables.js, worker/world/tune.js): validate, apply and reset; no overrides means the very same
// numbers; the World keeps overrides across a restart, sends them to Rooms and refuses bad ones whole; a number frozen
// when a site opens stays frozen there; a change never moves dirt, re-runs a layer or pours a delivery twice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStorage } from './lib/storage.mjs';
import { makeSql } from './lib/sqlite.mjs';
import * as T from '../../shared/tunables.js';
import { TUNE } from '../../shared/tune.js';
import { CFG, tierFor } from '../../shared/config.js';
import { TOOLS, NEEDS } from '../../shared/ladder.js';
import { LMAX, lFor } from '../../shared/money.js';
import { EV } from '../../worker/world/events.js';
import { CREW, makeLocal, migrateLocals, crewMessage } from '../../worker/room/crew.js';
import { WorldCore, publicNews } from '../../worker/world/state.js';
import { tickPile } from '../../worker/world/piles.js';
import { worldPayload } from '../../worker/room/msgs.js';

const T0 = Date.parse('2026-12-10T17:00:00Z');
const DAY = 86400e3;
const snap = () => JSON.stringify({ TUNE, CFG, TOOLS, NEEDS, RIDE: T.RIDE, CLIENT: T.CLIENT, EV, CREW, L: lFor(100) });
async function boot(storage = makeStorage(), t0 = T0) {
  const clock = { t: t0 };
  const core = new WorldCore({ storage, now: () => clock.t });
  await core.load();
  return { core, storage, clock };
}

test('every todo key is in the table with a default read from the code, and the ranges hold the defaults', () => {
  const want = ['quotaQ', 'deliveryFrac', 'missMinDays', 'missFrac', 'missCap', 'layerTop', 'aheadMul', 'finalHold', 'openMax', 'openMaxCap', 'perOpen', 'sustainDays',
    'convoyMilesPerSiteHour', 'convoyMilesPerM3', 'convoyMilesPerCall', 'awayDays', 'awayMul', 'awayMin', 'homeMul', 'boostCap', 'LMAX', 'need10', 'need11', 'need12',
    'lobbyN10', 'lobbyR12', 'duck', 'crewMost', 'crewEmptyDays', 'evArchiveDays', 'evRingMul', 'stampMin', 'bombEvery', 'rideMinSec', 'rideSameState', 'watchShot',
    'range', 'blockMax', 'reportsPerDay', 'refAvg', 'busyMul'];
  for (const k of want) assert.ok(T.byKey.has(k), k);
  assert.equal(T.defaultOf('quotaQ'), TUNE.quotaQ);
  assert.equal(T.defaultOf('need10'), TOOLS[10].need);
  assert.equal(T.defaultOf('LMAX'), LMAX);
  assert.equal(T.defaultOf('evArchiveDays'), EV.archiveMs / DAY);
  assert.equal(T.defaultOf('crewMost'), CREW.most);
  assert.equal(T.defaultOf('stampMin'), CFG.stampMin);
  assert.equal(T.defaultOf('rideSameState'), 40);
  for (const e of T.TABLE) {
    if (e.via) continue;
    const d = T.defaultOf(e.k);
    assert.ok(d !== null, `${e.k} has a default`);
    assert.ok(d >= e.min && d <= e.max, `${e.k} default ${d} within ${e.min}..${e.max}`);
    if (e.int) assert.ok(Number.isInteger(d), e.k);
    assert.ok(['now', 'next', 'frozen'].includes(e.when), e.k);
  }
  assert.deepEqual(T.validate(T.defaults(), { sim: true }).errors, [], 'the defaults themselves pass');
});

test('validate: unknown keys, non-numbers, out of range, fractions, via and sim keys, numbers that disagree; never throws', () => {
  const bad = (o, opts) => { const r = T.validate(o, opts); assert.equal(r.ok, false, JSON.stringify(o)); return r.errors.join(' | '); };
  assert.match(bad({ nope: 1 }), /no such number/);
  assert.match(bad({ quotaQ: '0.001' }), /not a number/);
  assert.match(bad({ quotaQ: NaN }), /not a number/);
  assert.match(bad({ quotaQ: Infinity }), /not a number/);
  assert.match(bad({ quotaQ: 5 }), /from/);
  assert.match(bad({ openMax: 2.5 }), /whole number/);
  assert.match(bad({ range: 20 }), /voice settings/);
  assert.match(bad({ bombEvery: 20 }), /event settings/);
  assert.match(bad({ refAvg: 20 }), /simulator/);
  assert.equal(T.validate({ refAvg: 20 }, { sim: true }).ok, true);
  assert.match(bad({ layerTop: 0.95, finalHold: 0.1 }), /layerTop/);
  assert.match(bad({ rideMinSec: 20, rideMaxSec: 10 }), /shortest ride/);
  assert.match(bad({ evSizeDef: 6 }), /default event size/);
  assert.match(bad({ evSizeMax: 10 }), /evSizeMax: must be from/, 'no event size past the largest LMAX cubed (2 x 2 x 2)');
  assert.match(bad({ need10: 3e7 }), /tier totals must rise/);
  assert.match(bad({ need10: 1e6 }), /tier totals must rise/, 'not below tier 9');
  assert.equal(T.validate({ need10: 3e6, need11: 1.5e7 }).ok, true);
  const r = T.validate({ quotaQ: 0.0016, aheadMul: 2 });
  assert.deepEqual(r.clean, { quotaQ: 0.0016 }, 'the good part is reported');
  const evil = new Proxy({}, { ownKeys() { throw new Error('boom'); } });
  const getter = Object.defineProperty({}, 'quotaQ', { enumerable: true, get() { throw new Error('boom'); } });
  for (const junk of [undefined, null, 0, 'x', [], [1], () => 1, evil, getter, Object.create(null), { __proto__: { quotaQ: 1 } }]) {
    assert.doesNotThrow(() => T.validate(junk));
    assert.doesNotThrow(() => T.apply(junk));
  }
  assert.equal(T.validate(Object.create(null)).ok, true, 'an empty object is fine');
  T.reset();
});

test('no overrides means identical numbers; apply sets them, {} puts every one back, reset too', () => {
  const before = snap();
  T.apply({});
  assert.equal(snap(), before, 'apply({}) changes nothing');
  T.apply({ quotaQ: 0.0016, aheadMul: 0.3, need10: 3e6, LMAX: 1.2, evArchiveDays: 2, crewMost: 30, rideSameState: 55, watchShot: 9, lobbyN10: 4, stampMin: 12 });
  assert.equal(TUNE.quotaQ, 0.0016); assert.equal(TUNE.aheadMul, 0.3);
  assert.equal(TOOLS[10].need, 3e6); assert.equal(NEEDS[10], 3e6); assert.equal(CFG.tools[10].need, 3e6);
  assert.equal(tierFor(3.5e6), 10, 'the tier rule follows at once');
  assert.equal(lFor(100), 1.2, 'the size cap follows');
  assert.equal(EV.archiveMs, 2 * DAY, 'scaled into the code\'s own units');
  assert.equal(CREW.most, 30); assert.equal(T.RIDE.sameState, 55); assert.equal(T.CLIENT.watchShot, 9);
  assert.equal(CFG.lobby.tools.n[10], 4); assert.equal(CFG.stampMin, 12);
  assert.deepEqual(T.current(), { quotaQ: 0.0016, aheadMul: 0.3, need10: 3e6, LMAX: 1.2, evArchiveDays: 2, crewMost: 30, rideSameState: 55, watchShot: 9, lobbyN10: 4, stampMin: 12 });
  T.apply({ quotaQ: 0.002 });
  assert.equal(TUNE.quotaQ, 0.002); assert.equal(TUNE.aheadMul, T.defaultOf('aheadMul'), 'a key no longer overridden goes back');
  assert.equal(TOOLS[10].need, T.defaultOf('need10'));
  T.apply({});
  assert.equal(snap(), before, 'every default back');
  T.apply({ quotaQ: 9, aheadMul: -1, nope: 3 });
  assert.equal(snap(), before, 'values that do not fit are skipped');
  T.apply({ quotaQ: 0.003, crewEmptyDays: 5 });
  T.reset();
  assert.equal(snap(), before, 'reset puts everything back');
  assert.deepEqual(T.current(), {});
});

test('a target bound later gets the override already in force', () => {
  const obj = { most: 25 };
  T.apply({ crewMost: 40 });
  assert.equal(CREW.most, 40);
  T.bind('crew', obj);   // as a fresh isolate's crew.js would, after the Room applied the World's tuning
  assert.equal(obj.most, 40);
  T.bind('crew', CREW);
  T.reset();
  assert.equal(CREW.most, 25);
});

test('Locals limits follow the tuning (the book applies what the Room passes with make)', async () => {
  const sql = makeSql();
  migrateLocals(sql);
  T.apply({ crewMakesPerDay: 1 });
  assert.ok(makeLocal(sql, 'hid-aaaa', 3, T0).n > 0);
  assert.equal(makeLocal(sql, 'hid-aaaa', 3, T0 + 1000).err, 'later', 'one a day now');
  T.reset();
  assert.ok(makeLocal(sql, 'hid-aaaa', 3, T0 + 2000).n > 0, 'three a day again');
  // the Room side hands its tuning to the book with make and join
  const seen = [];
  const ctx = { locals: () => ({ make: (...a) => { seen.push(a); return { n: 0 }; } }), send() {}, cast() {}, now: () => T0, tune: () => ({ crewMost: 30 }) };
  crewMessage({ hid: 'hid-bbbb', saved: 1e6, sid: 1, xNew: {} }, { op: 'make', emblem: 1 }, ctx);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(seen[0], ['hid-bbbb', 1, { crewMost: 30 }]);
});

test('World: an override is stored, sent to Rooms, in the admin read and the audit trail, and survives a restart', async () => {
  T.reset();
  const { core, storage, clock } = await boot();
  let r = await core.control(null);
  assert.deepEqual(r.tuning.tune, {});
  assert.ok(r.tuning.rows.some((x) => x.k === 'quotaQ' && x.def === TUNE.quotaQ && x.value === TUNE.quotaQ && !x.set));
  assert.ok(r.tuning.rows.some((x) => x.k === 'range' && x.via === 'voice' && x.def === CFG.voice.range && x.min === 2));
  assert.ok(r.tuning.rows.some((x) => x.k === 'crewMost' && x.def === 25), 'the Locals limits are known to the World');
  assert.ok(!r.tuning.rows.some((x) => x.sim), 'the simulator\'s numbers are not on the admin page');
  const q0 = TUNE.quotaQ;
  r = await core.control({ tune: { quotaQ: 0.0016, aheadMul: 0.3 } });
  assert.ok(r.applied.includes('tune'));
  assert.deepEqual(r.tuning.tune, { quotaQ: 0.0016, aheadMul: 0.3 });
  assert.equal(TUNE.quotaQ, 0.0016);
  assert.ok(r.tuning.rows.some((x) => x.k === 'quotaQ' && x.set && x.value === 0.0016 && x.def === q0));
  assert.deepEqual(storage.data.get('ctl2').tune, { quotaQ: 0.0016, aheadMul: 0.3 }, 'stored');
  const ny = core.piles.get('schumer-ny');
  assert.equal(ny.q, 0.0016, 'quota piles take the new q at once');
  assert.ok(core.news.some((x) => x[1] === 'tune' && x[2] === 'quotaQ=0.0016'), 'audit trail');
  assert.ok(!publicNews(core.news).some((x) => x[1] === 'tune'), 'never shown to players');
  const sync = await core.sync({ v: 2, room: 'ny:r1', site: 'ny', count: 1, since: 0, rv: 0 });
  assert.deepEqual(sync.tune, { quotaQ: 0.0016, aheadMul: 0.3 }, 'every sync reply carries it');
  const { pace } = worldPayload(sync);
  assert.deepEqual(pace.tune, { quotaQ: 0.0016, aheadMul: 0.3 }, 'and the Room passes it on in hi and w');
  // a refused change: nothing applied, the reasons in the read
  r = await core.control({ tune: { quotaQ: 5, homeMul: 2 } });
  assert.ok(!r.applied.includes('tune'));
  assert.match(r.tuning.errors.join(' '), /quotaQ/);
  assert.equal(TUNE.homeMul, T.defaultOf('homeMul'), 'the good half of a refused change is not applied either');
  assert.deepEqual(storage.data.get('ctl2').tune, { quotaQ: 0.0016, aheadMul: 0.3 });
  r = await core.control({ tune: 'x' });
  assert.ok(!r.applied.includes('tune'));
  // restart: a fresh isolate starts at the defaults; the World puts the overrides back when it wakes
  await core.save();
  T.reset();
  assert.equal(TUNE.quotaQ, q0);
  const b = await boot(storage, clock.t + 60000);
  assert.equal(TUNE.quotaQ, 0.0016); assert.equal(TUNE.aheadMul, 0.3);
  assert.deepEqual((await b.core.control(null)).tuning.tune, { quotaQ: 0.0016, aheadMul: 0.3 });
  // null puts one back; tune: null puts all back
  r = await b.core.control({ tune: { aheadMul: null } });
  assert.deepEqual(r.tuning.tune, { quotaQ: 0.0016 });
  assert.equal(TUNE.aheadMul, T.defaultOf('aheadMul'));
  r = await b.core.control({ tune: null });
  assert.deepEqual(r.tuning.tune, {});
  assert.equal(TUNE.quotaQ, q0);
  assert.equal(storage.data.get('ctl2').tune, undefined, 'nothing left stored');
  assert.ok(b.core.news.some((x) => x[1] === 'tune' && x[2] === 'quotaQ=default'));
  T.reset();
});

test('World: a stored override that no longer fits is dropped on wake, not applied', async () => {
  T.reset();
  const storage = makeStorage();
  await boot(storage);
  const c = storage.data.get('ctl2') || {};
  await storage.put('ctl2', { ...c, tune: { quotaQ: 0.002, gone: 4, aheadMul: 7 } });
  await boot(storage);
  assert.equal(TUNE.quotaQ, 0.002);
  assert.equal(TUNE.aheadMul, T.defaultOf('aheadMul'));
  assert.deepEqual(storage.data.get('ctl2').tune, { quotaQ: 0.002 });
  T.reset();
});

test('frozen at open: a site that has opened keeps its pile size; only sites opened later use the new cap', async () => {
  T.reset();
  const { core, storage, clock } = await boot();
  const ny = core.piles.get('schumer-ny'), L0 = ny.def.L, total0 = ny.grid.total;
  assert.ok(L0 > 1.2, 'Schumer is above the cap we are about to set');
  await core.control({ tune: { LMAX: 1.2 } });
  assert.equal(core.piles.get('schumer-ny').def.L, L0, 'unchanged in memory');
  await core.save();
  T.reset();
  const b = await boot(storage, clock.t + 1000);
  assert.equal(lFor(100), 1.2, 'the cap is back after the restart');
  const ny2 = b.core.piles.get('schumer-ny');
  assert.equal(ny2.def.L, L0, 'the stored def keeps its L');
  assert.equal(ny2.grid.total, total0, 'and its volume');
  assert.equal(storage.data.get('p:schumer-ny:def').L, L0);
  // a site opened from now on is made with the new cap
  await b.core.control({ openMax: 4 });
  await b.core.control({ convoy: { miles: 1e9 } });
  const az = b.core.piles.get('kelly-az');
  assert.ok(az, 'Arizona opened');
  assert.ok(az.def.L <= 1.2 + 1e-12, `kelly-az L ${az.def.L} under the new cap`);
  T.reset();
});

test('a change never moves dirt, re-runs a finished layer or pours a delivery twice; the legacy pair is untouched', async () => {
  T.reset();
  const { core, clock } = await boot();
  const rt = core.piles.get('schumer-ny');
  // past the first filing date (a delivery and a layer end), with some digging done
  rt.grid.left = rt.grid.total * 0.97;
  clock.t = rt.layers[0].dueMs + DAY;
  tickPile(core, rt, clock.t);
  const k = rt.s.k, dels = rt.s.deliveries.length, gen = rt.gen, left = rt.grid.left, h = Float32Array.from(rt.grid.h);
  assert.ok(k >= 1 && dels >= 1, 'a layer ended and a delivery came');
  const hist = JSON.stringify(core.hist), legacy = JSON.stringify([...core.piles.values()].filter((p) => p.w < 2).map((p) => p.s));
  await core.control({ tune: { deliveryFrac: 2, layerTop: 0.5, missFrac: 1, missMinDays: 0, aheadMul: 0.5, finalHold: 0.2, quotaQ: 0.003 } });
  for (let i = 0; i < 5; i++) { clock.t += 1000; tickPile(core, rt, clock.t); }
  assert.equal(rt.s.k, k, 'the layer index does not go back or skip ahead');
  assert.equal(rt.s.deliveries.length, dels, 'no delivery poured again');
  assert.equal(rt.gen, gen, 'no refill (the generation is the same)');
  assert.equal(rt.grid.left, left, 'no dirt moved');
  assert.deepEqual(Float32Array.from(rt.grid.h), h);
  assert.ok(rt.layers.slice(k).every((l) => l.final || l.to <= 0.5 + 1e-12), 'the layers ahead follow the new top');
  assert.equal(JSON.stringify(core.hist), hist, 'the legacy pair\'s record is untouched');
  assert.equal(JSON.stringify([...core.piles.values()].filter((p) => p.w < 2).map((p) => p.s)), legacy);
  await core.control({ tune: null });
  for (let i = 0; i < 3; i++) { clock.t += 1000; tickPile(core, rt, clock.t); }
  assert.equal(rt.s.deliveries.length, dels); assert.equal(rt.grid.left, left); assert.equal(rt.s.k, k);
  T.reset();
});
