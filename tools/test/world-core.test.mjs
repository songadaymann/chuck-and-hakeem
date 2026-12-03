// S1: the World v2 core (BUILD-SPEC §3 S1 Accept 1) on the Map storage that throws over 128 keys, with a fake clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStorage } from './lib/storage.mjs';
import { PILES, pileById } from '../../shared/piles.js';
import { ST, NONE_W } from '../../shared/proto.js';
import { WorldCore } from '../../worker/world/state.js';
import { ensurePiles, makeDef, Pile, freshState } from '../../worker/world/piles.js';
import { registerAdmin } from '../../worker/world/admin.js';
import { v1Store } from './world-migrate.test.mjs';

const T0 = Date.parse('2026-12-10T17:00:00Z');

async function boot(storage = makeStorage(), t0 = T0) {
  const clock = { t: t0 };
  const core = new WorldCore({ storage, now: () => clock.t });
  await core.load();
  return { core, storage, clock };
}
const hex = (rt) => { const a = rt.grid.toCm(); let h = 2166136261; for (const v of a) h = Math.imul(h ^ v, 16777619) >>> 0; return h; };
// a bite somewhere on the pile's dirt (off the bust's head)
const bite = (tier = 0) => [3, 15, 1.6, 0.5, tier];
// a pile set by hand to full-depth bites, so a test dig shows in whole centimetres
const fast = (core, id) => core.control({ pile: { [id]: { fixed: 1 } } });

test('first boot: default sites NY, PA, NV open; defs only for their piles; L frozen from money', async () => {
  const { core, storage } = await boot();
  assert.deepEqual(Object.entries(core.sites).filter(([, s]) => s.st === 'open').map(([id]) => id).sort(), ['capitol', 'nv', 'ny', 'pa']);
  const defs = [...storage.data.keys()].filter((k) => k.endsWith(':def')).sort();
  assert.deepEqual(defs, ['p:cortezmasto-nv:def', 'p:fetterman-pa:def', 'p:schumer-ny:def']);
  const d = storage.data.get('p:schumer-ny:def');
  assert.ok(Math.abs(d.L - 1.64) < 0.01, `Schumer L ${d.L}`);
  assert.equal(d.cells, Math.round(47 * d.L) + 1);
  assert.equal(core.piles.get('schumer-ny').grid.n, d.cells);
  assert.ok(!storage.data.has('p:brown-oh:def'), 'unconfirmed Brown has no def');
});

test('ensurePiles: a newly confirmed pile gets a def; an existing def is unchanged when money changes', async () => {
  const { core, storage, clock } = await boot();
  const brown = pileById.get('brown-oh'), schumer = pileById.get('schumer-ny');
  const usd = schumer.money.usd, def0 = structuredClone(storage.data.get('p:schumer-ny:def'));
  try {
    delete brown.confirm;                 // the owner confirms Brown
    schumer.money.usd = usd * 4;          // and new money arrives for Schumer
    core.sites.oh = { st: 'open', openedAt: clock.t, pausedMs: 0, closedAt: 0 };
    const made = await ensurePiles(core, clock.t);
    assert.deepEqual(made, ['brown-oh']);
    assert.ok(storage.data.has('p:brown-oh:def'));
    assert.deepEqual(storage.data.get('p:schumer-ny:def'), def0, 'existing def untouched');
    assert.deepEqual(await ensurePiles(core, clock.t), [], 'idempotent');
    // and on a fresh boot of the same store
    const again = new WorldCore({ storage, now: () => clock.t });
    await again.load();
    assert.equal(again.piles.get('schumer-ny').def.L, def0.L);
  } finally { brown.confirm = true; schumer.money.usd = usd; }
});

test('a dig at pa (0..) leaves ny unchanged, even at the same local spot', async () => {
  const { core } = await boot();
  const ny = core.piles.get('schumer-ny'), pa = core.piles.get('fetterman-pa');
  await fast(core, 'fetterman-pa'); await fast(core, 'schumer-ny');
  const ny0 = hex(ny), pa0 = hex(pa);
  const a = core.assign({ v: 2, site: 'pa' });
  assert.equal(a.site, 'pa'); assert.match(a.room, /^pa:r\d+$/);
  const r = await core.sync({ v: 2, room: a.room, site: 'pa', count: 1, since: 0, ops: [bite(), [0, 12, 1.6, 0.5, 0]], hits: [] });
  assert.ok(r.vols[0] > 0, 'pa took dirt');
  assert.equal(r.vw[0], pa.w);
  assert.notEqual(hex(pa), pa0);
  assert.equal(hex(ny), ny0, 'ny untouched');
  assert.ok(r.cells.every(([w]) => w === pa.w), 'only pa cells go to a pa room');
  assert.deepEqual(r.gen.map(([w]) => w), [pa.w]);
  assert.deepEqual(r.pl.map((row) => row[0]), [pa.w]);
});

test('non-v2 sync and assign throw stale and write nothing', async () => {
  const { core, storage } = await boot();
  await core.save();
  const n = storage.ops.length, dirt = hex(core.piles.get('fetterman-pa'));
  await assert.rejects(() => core.sync('r1', 1, 0, [[3, 15, 1.6, 0.5, 0]], []), (e) => e.stale === true);
  await assert.rejects(() => core.sync({ v: 1, room: 'pa:r1', site: 'pa', ops: [bite()] }), (e) => e.stale === true);
  assert.throws(() => core.assign(), (e) => e.stale === true);
  assert.throws(() => core.assign({ site: 'pa' }), (e) => e.stale === true);
  assert.equal(storage.ops.length, n, 'no storage call at all');
  assert.equal(hex(core.piles.get('fetterman-pa')), dirt);
  assert.equal(core.rooms.size, 0, 'no seat handed out');
});

test('assign: sealed or unknown site goes to the hub; rooms fill per site', async () => {
  const { core } = await boot();
  assert.deepEqual(core.assign({ v: 2, site: 'oh' }), { v: 2, room: 'capitol:r1', site: 'capitol' });
  assert.equal(core.assign({ v: 2, site: 'nowhere' }).site, 'capitol');
  const a = core.assign({ v: 2, site: 'ny' }), b = core.assign({ v: 2, site: 'ny' });
  assert.equal(a.room, 'ny:r1'); assert.equal(b.room, 'ny:r1');
  assert.equal(core.assign({ v: 2, site: 'pa' }).room, 'pa:r1');
});

test('positional admin keys are ignored; today\'s keys still work', async () => {
  const { core } = await boot();
  const ctl = structuredClone(core.ctl2);
  await core.control({ state: ['out', 'out'], deadline: [Date.now() + 1e9, 0], fixed: [1, 1], bomb: 0 });
  assert.deepEqual(core.ctl2, ctl);
  assert.equal(core.bombs.size, 0);
  const r = await core.control({ min: 2e-7, notice: 'hi <b>', maxPlayers: 99, flush: true });
  assert.equal(core.ctl2.kind.event.min, 2e-7);
  assert.equal(core.ctl2.notice, 'hi  b ');
  assert.equal(core.maxPlayers(), 99);
  assert.ok(r.flushedAt > 0);
  // the admin page's legacy arrays for the archived pair
  for (const k of ['giants', 'ahead', 'left', 'diggers', 'shovelMul', 'needPerSec', 'speed', 'topMul']) assert.equal(r[k].length, 2, k);
  assert.equal(r.control.state.length, 2);
});

test('registerAdmin: a later package adds a key without editing admin.js', async () => {
  const { core } = await boot();
  let got = null;
  registerAdmin('testKey', (c, v) => { got = v; });
  await core.control({ testKey: 7 });
  assert.equal(got, 7);
});

test('save with 60 dirty piles succeeds in chunks of at most 128 keys', async () => {
  const { core, storage, clock } = await boot();
  const base = pileById.get('fetterman-pa');
  for (let i = 0; i < 60; i++) {
    const rec = { ...base, id: `fake-${i}`, w: 1000 + i, site: 'pa', seed: 500 + i };
    const def = makeDef(rec, clock.t), rt = new Pile(def, null, null);
    rt.s = freshState(def, rt.grid, clock.t, clock.t);
    rt.dirty = true; rt.topDirty = true; rt.top = [['abc', 'Tired Voter 42', 5]];
    core.piles.set(rec.id, rt); core.byW.set(rec.w, rt);
  }
  core.dirty = true;
  storage.ops.length = 0;
  const n = await core.save();
  assert.ok(n > 180, `wrote ${n} keys`);
  const puts = storage.ops.filter(([op]) => op === 'put');
  assert.ok(puts.length >= 2);
  for (const [, keys] of puts) assert.ok(keys.length <= 128);
  // no pile's keys are split across puts: its s, t and top land together
  for (let i = 0; i < 60; i++) {
    const mine = [`p:fake-${i}:s`, `p:fake-${i}:t`, `top:${1000 + i}`];
    const where = mine.map((k) => puts.findIndex(([, keys]) => keys.includes(k)));
    assert.ok(where[0] >= 0 && where.every((w) => w === where[0]), `pile fake-${i} split across puts: ${where}`);
  }
  assert.ok(storage.data.has('p:fake-59:t') && storage.data.has('top:1059'));
  // nothing dirty now: the next save writes nothing
  storage.ops.length = 0;
  assert.equal(await core.save(), 0);
});

test('only dirty piles are saved', async () => {
  const { core, storage } = await boot();
  await core.save();
  const a = core.assign({ v: 2, site: 'ny' });
  await core.sync({ v: 2, room: a.room, site: 'ny', count: 1, since: 0, ops: [bite()], hits: [] });
  storage.ops.length = 0;
  await core.save();
  const keys = storage.ops.filter(([op]) => op === 'put').flatMap(([, k]) => k);
  assert.ok(keys.includes('p:schumer-ny:t'));
  assert.ok(!keys.some((k) => k.startsWith('p:fetterman-pa') || k.startsWith('p:cortezmasto-nv')));
});

test('state 7 (changed) halves the pile\'s remaining volume, once', async () => {
  const { core } = await boot();
  const rt = core.piles.get('cortezmasto-nv');
  const left0 = rt.grid.left;
  await core.control({ pile: { 'cortezmasto-nv': { st: ST.changed } } });
  assert.ok(Math.abs(rt.grid.left - left0 / 2) / left0 < 1e-6, `${rt.grid.left} vs ${left0 / 2}`);
  assert.equal(rt.grid.volume(), rt.grid.left);
  await core.control({ pile: { 'cortezmasto-nv': { st: ST.changed } } });
  assert.ok(Math.abs(rt.grid.left - left0 / 2) / left0 < 1e-6, 'not halved twice');
  const st = core.status().piles.find((p) => p.id === 'cortezmasto-nv');
  assert.equal(st.st, ST.changed, 'the sign says changed');
  const a = core.assign({ v: 2, site: 'nv' });
  const r = await core.sync({ v: 2, room: a.room, site: 'nv', count: 1, since: 0, ops: [], hits: [] });
  assert.equal(r.pl[0][1], ST.changed);
  assert.ok(r.cells.length === 1 && r.cells[0][1].length > 1000, 'every room hears of the halving');
});

test('ways out: in and out hold the pile; null lets it go', async () => {
  const { core } = await boot();
  const rt = core.piles.get('fetterman-pa');
  await core.control({ pile: { 'fetterman-pa': { st: ST.in } } });
  const a = core.assign({ v: 2, site: 'pa' });
  let r = await core.sync({ v: 2, room: a.room, site: 'pa', count: 1, since: 0, ops: [bite()], hits: [] });
  assert.equal(r.vols[0], 0);
  assert.equal(r.pl[0][1], ST.in);
  await core.control({ pile: { 'fetterman-pa': { st: null } } });
  r = await core.sync({ v: 2, room: a.room, site: 'pa', count: 1, since: 0, ops: [bite()], hits: [] });
  assert.ok(r.vols[0] > 0);
  assert.equal(rt.s.hold, null);
});

test('status.giants keeps the frozen shape; piles carry name/progress/state for the uptime check', async () => {
  const { storage } = v1Store();
  const { core } = await boot(storage);
  const s = core.status();
  assert.equal(s.v, 2);
  assert.equal(s.giants.length, 2);
  for (const g of s.giants) assert.deepEqual(Object.keys(g).sort(), ['active', 'deadline', 'done', 'name', 'progress', 'state']);
  assert.deepEqual(s.giants.map((g) => g.name), ['CHUCK', 'HAKEEM']);
  assert.ok(s.giants[0].progress > 0);
  assert.ok(Array.isArray(s.piles) && s.piles.length === 3);
  for (const p of s.piles) assert.ok(typeof p.name === 'string' && typeof p.progress === 'number' && typeof p.state === 'string');
  for (const k of ['online', 'rooms', 'tot', 'calls', 'nests', 'kills', 'limited', 'peak', 'peakAt', 'openMax', 'sites', 'convoy', 'events', 'season']) assert.ok(k in s, k);
  assert.equal(s.tot, 831e6);
  assert.equal(s.peak, 122);
});

test('reply carries reg when the room\'s rv is old, map every 5 s, and v2 fields', async () => {
  const { core, clock } = await boot();
  const a = core.assign({ v: 2, site: 'ny' });
  let r = await core.sync({ v: 2, room: a.room, site: 'ny', count: 1, since: 0, rv: 0, ops: [], hits: [] });
  assert.equal(r.v, 2);
  assert.equal(r.reg.length, 1); assert.equal(r.reg[0].id, 'schumer-ny');
  assert.ok(Array.isArray(r.reg[0].layers) && r.reg[0].layers.length >= 2);
  assert.ok(r.map && r.map.sites.length === 8);
  assert.ok(r.map.piles.every((row) => [2, 4, 5].includes(row[0])), 'open-site rows only');
  r = await core.sync({ v: 2, room: a.room, site: 'ny', count: 1, since: r.tick, rv: r.rv, ops: [], hits: [] });
  assert.equal(r.reg, undefined); assert.equal(r.map, undefined);
  clock.t += 5000;
  r = await core.sync({ v: 2, room: a.room, site: 'ny', count: 1, since: r.tick, rv: r.rv, ops: [], hits: [] });
  assert.ok(r.map);
  for (const k of ['tick', 'epoch', 'rv', 'vols', 'vw', 'cells', 'gen', 'pl', 'mounds', 'online', 'so', 'tot', 'calls', 'nests', 'kills', 'perIp', 'fl', 'fold', 'bomb', 'pm', 'notice', 'ev', 'res', 'voice', 'vmute']) assert.ok(k in r, k);
  assert.equal(r.pl[0].length, 11);
});

test('mounds and hits are per site; the hub keeps its 18', async () => {
  const { core, clock } = await boot();
  assert.equal(core.mounds.get('capitol').hp.length, 18);
  assert.equal(core.mounds.get('ny').hp.length, 12);
  const a = core.assign({ v: 2, site: 'ny' });
  // ny's pile part dug: its lobbies open a mound
  const rt = core.piles.get('schumer-ny');
  rt.grid.left = rt.grid.total * 0.95;
  let r;
  for (let i = 0; i < 3; i++) { clock.t += 1000; r = await core.sync({ v: 2, room: a.room, site: 'ny', count: 1, since: 0, ops: [], hits: [] }); }
  const ny = core.mounds.get('ny');
  const open = ny.hp.findIndex((h) => h > 0);
  assert.ok(open >= 0, 'a mound opened at ny');
  assert.ok(core.mounds.get('pa').hp.every((h) => h === 0), 'nothing at pa');
  const hp = ny.hp[open];
  const b = core.assign({ v: 2, site: 'pa' });
  await core.sync({ v: 2, room: b.room, site: 'pa', count: 1, since: 0, ops: [], hits: [[open, 50]] });
  assert.equal(ny.hp[open], hp, 'a pa room cannot hit a ny mound');
  r = await core.sync({ v: 2, room: a.room, site: 'ny', count: 1, since: 0, ops: [], hits: [[open, 50]] });
  assert.ok(ny.hp[open] < hp);
  assert.equal(r.mounds.length, 12);
});

test('bombs: by hand on one pile, heard of only at its site; the storm stops that pile', async () => {
  const { core, clock } = await boot();
  const a = core.assign({ v: 2, site: 'ny' }), b = core.assign({ v: 2, site: 'pa' });
  await core.sync({ v: 2, room: a.room, site: 'ny', count: 1, since: 0, ops: [bite(9), [6, 14, 1.6, 0.5, 9]], hits: [] });
  const rt = core.piles.get('schumer-ny'), gen0 = rt.gen, left0 = rt.grid.left;
  await core.control({ drop: 'schumer-ny' });
  let r = await core.sync({ v: 2, room: a.room, site: 'ny', count: 1, since: 0, ops: [bite()], hits: [] });
  assert.equal(r.bomb.length, 1); assert.equal(r.bomb[0].w, rt.w);
  assert.equal(r.vols[0], 0, 'storm: no digging');
  const rp = await core.sync({ v: 2, room: b.room, site: 'pa', count: 1, since: 0, ops: [bite()], hits: [] });
  assert.equal(rp.bomb.length, 0, 'pa hears nothing');
  assert.ok(rp.vols[0] > 0, 'pa digs on');
  clock.t += 8000;
  r = await core.sync({ v: 2, room: a.room, site: 'ny', count: 1, since: 0, ops: [], hits: [] });
  assert.equal(rt.gen, gen0 + 1, 'generation moved on');
  assert.ok(rt.grid.left > left0, 'dirt went back on');
  clock.t += 6000;
  r = await core.sync({ v: 2, room: a.room, site: 'ny', count: 1, since: 0, ops: [bite()], hits: [] });
  assert.equal(r.bomb.length, 0);
  assert.ok(r.vols[0] > 0);
});

test('calendar: a DUES delivery lands by the alarm with nobody online, once', async () => {
  const { core, storage, clock } = await boot();
  const rt = core.piles.get('schumer-ny');
  const a = core.assign({ v: 2, site: 'ny' });
  for (let i = 0; i < 5; i++) await core.sync({ v: 2, room: a.room, site: 'ny', count: 1, since: 0, ops: [bite(9), [6 + i, 14, 1.6, 0.5, 9]], hits: [] });
  await core.save();
  const due = rt.deliveries[0][0];
  assert.ok(storage.data.has('p:schumer-ny:s'));
  // the alarm is set for the next save or calendar date
  assert.ok(Number.isFinite(await storage.getAlarm()));
  const left0 = rt.grid.left, gen0 = rt.gen;
  clock.t = due + 1000;
  await core.alarm();
  assert.equal(rt.s.deliveries.length, 1);
  assert.equal(rt.s.deliveries[0][0], due);
  assert.ok(rt.grid.left > left0 || rt.s.deliveries[0][1] === 0);
  assert.ok(rt.gen >= gen0 + 1, 'generation moved on');
  await core.alarm();
  assert.equal(rt.s.deliveries.length, 1, 'not twice');
  // and it survives a restart
  const again = new WorldCore({ storage, now: () => clock.t });
  await again.load();
  await again.alarm();
  assert.equal(again.piles.get('schumer-ny').s.deliveries.length, 1);
  assert.ok((await storage.getAlarm()) > clock.t, 'next alarm set ahead');
});

test('heal: a room\'s lower copy of the same generation is taken after a restart', async () => {
  const { core, storage, clock } = await boot();
  await fast(core, 'fetterman-pa');
  const a = core.assign({ v: 2, site: 'pa' });
  await core.sync({ v: 2, room: a.room, site: 'pa', count: 1, since: 0, ops: [bite(9)], hits: [] });
  const rt = core.piles.get('fetterman-pa'), cm = rt.grid.toCm();
  // a restart that lost the last seconds (nothing saved)
  const fresh = new WorldCore({ storage, now: () => clock.t });
  await fresh.load();
  const rt2 = fresh.piles.get('fetterman-pa');
  assert.ok(rt2.grid.left > rt.grid.left);
  await assert.rejects(() => fresh.heal([cm]), (e) => e.stale);
  assert.equal(await fresh.heal({ v: 2, piles: [[rt.w, rt.gen + 1, cm]] }), false, 'other generation refused');
  assert.equal(await fresh.heal({ v: 2, piles: [[rt.w, rt.gen, cm]] }), true);
  assert.ok(Math.abs(rt2.grid.left - rt.grid.left) < 1);
});

test('top lists, call outcomes and kills from a room', async () => {
  const { core } = await boot();
  const a = core.assign({ v: 2, site: 'ny' });
  const w = core.piles.get('schumer-ny').w;
  await core.sync({ v: 2, room: a.room, site: 'ny', count: 2, since: 0, ops: [], hits: [], kills: 3,
    co: [[w, 0], [w, 2], [4, 1]], here: [[w, 2]], tp: [[w, 'h1', 'Tired Voter 42', 50], [w, 'h2', 'Loud Nurse 11', 70], [w, 'h3', '<b>', 10]] });
  const rt = core.piles.get('schumer-ny');
  assert.deepEqual(rt.s.co, [1, 0, 1], 'outcome for a pile at another site ignored');
  assert.deepEqual(rt.top.map((r) => r[0]), ['h2', 'h1', 'h3']);
  assert.equal(rt.top[2][1], '', 'a name that is not a generated one is dropped');
  assert.equal(rt.here, 2);
  assert.equal(core.ctr.kills, 3);
  const s = core.status();
  assert.equal(s.kills, 3);
  assert.ok(!JSON.stringify(s).includes('h2'), 'no per-player figures in status');
});

test('vw: an op that hits nothing is NONE_W', async () => {
  const { core } = await boot();
  const a = core.assign({ v: 2, site: 'ny' });
  const r = await core.sync({ v: 2, room: a.room, site: 'ny', count: 1, since: 0, ops: [[200, 200, 1.6, 0.5, 0]], hits: [] });
  assert.equal(r.vw[0], NONE_W);
});

test('fold only into rooms at the same site', async () => {
  const { core, clock } = await boot();
  core.born -= 200000;
  const now = () => clock.t;
  const big = 'ny:r1', thin = 'ny:r2', other = 'pa:r1';
  core.rooms.set(big, { site: 'ny', count: 20, seen: now(), at: 0, born: now() - 1e6, shut: 0, heard: true });
  core.rooms.set(thin, { site: 'ny', count: 3, seen: now(), at: 0, born: now() - 1e6, shut: 0, heard: true });
  core.rooms.set(other, { site: 'pa', count: 3, seen: now(), at: 0, born: now() - 1e6, shut: 0, heard: true });
  assert.equal(core.fold(other, core.rooms.get(other), now()), false, 'no fuller pa room');
  assert.equal(core.fold(thin, core.rooms.get(thin), now()), true);
});

test('registry: no def is ever written for an archived or unconfirmed pile', async () => {
  const { storage } = await boot();
  for (const p of PILES) if (p.archived || p.confirm) assert.ok(!storage.data.has(`p:${p.id}:def`), p.id);
});

test('a failed save marks piles, their top lists and globals dirty again', async () => {
  const { core, storage } = await boot();
  const rt = [...core.piles.values()][0];
  rt.dirty = true; rt.topDirty = true; rt.top = [['abc', 'Tired Voter 42', 5]];
  core.dirty = true;
  storage.failNext('put');
  await assert.rejects(core.save());
  assert.equal(rt.dirty, true); assert.equal(rt.topDirty, true); assert.equal(core.dirty, true);
  storage.ops.length = 0;
  await core.save();
  assert.deepEqual(storage.data.get(`top:${rt.w}`), [['abc', 'Tired Voter 42', 5]]);
});
