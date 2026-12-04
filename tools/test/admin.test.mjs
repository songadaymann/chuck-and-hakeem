// S9: admin v2 (every control round-trips; ways out the same day), status v2 precision, and the server gaps closed in
// Wave 3 (site close moves people, map.news, save() writes sites/convoy, per-state totals reach the World).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStorage } from './lib/storage.mjs';
import { ST } from '../../shared/proto.js';
import { WorldCore, publicNews } from '../../worker/world/state.js';

const T0 = Date.parse('2026-12-10T17:00:00Z');
const H = 3600e3;
async function boot(storage = makeStorage(), t0 = T0) {
  const clock = { t: t0 };
  const core = new WorldCore({ storage, now: () => clock.t });
  await core.load();
  return { core, storage, clock };
}

test('admin pile rows carry left, diggers, shovelMul, ahead (numbers) and status progress has 6 decimals', async () => {
  const { core } = await boot();
  const r = await core.control(null);
  const ny = r.piles.find((p) => p.id === 'schumer-ny');
  for (const k of ['left', 'total', 'diggers', 'shovelMul', 'topMul', 'ahead', 'x', 'z', 'progress']) assert.equal(typeof ny[k], 'number', k);
  assert.ok(ny.left > 0 && ny.left <= ny.total);
  const s = core.status();
  for (const p of s.piles) assert.equal(p.progress, +p.progress.toFixed(6));
  // the uptime check's two jq lines, in JS
  assert.ok(((s.v ?? 1) >= 2 && Array.isArray(s.piles)) || s.giants.length === 2);
  for (const p of s.piles) assert.ok(typeof (p.name ?? p.id) === 'string' && typeof (p.progress ?? 0) === 'number' && typeof (p.state ?? '?') === 'string');
});

test('every control round-trips through the reply', async () => {
  const { core, clock } = await boot();
  let r = await core.control({ notice: 'back at noon', maxPlayers: 500, perIp: 9, perDay: 12, min: 1e-6, max: 3, burst: 4, target: 50, lead: 0.2, boost: 1.2, finishBy: 0.9, bombAt: 0.1, bombEvery: 30 });
  assert.equal(r.control.notice, 'back at noon');
  for (const [k, v] of Object.entries({ maxPlayers: 500, perIp: 9, perDay: 12, min: 1e-6, max: 3, burst: 4, target: 50, lead: 0.2, boost: 1.2, finishBy: 0.9, bombAt: 0.1, bombEvery: 30 })) assert.equal(r.control[k], v, k);
  r = await core.control({ kind: { person: { burst: 5, mode: 'quota' } } });
  assert.equal(r.ctl2.kind.person.burst, 5);
  r = await core.control({ pile: { 'schumer-ny': { fixed: 0.5, note: 'a note', song: { url: '/audio/x.mp3', title: 'X' } } } });
  const ny = r.piles.find((p) => p.id === 'schumer-ny');
  assert.equal(ny.fixed, 0.5); assert.equal(ny.note, 'a note'); assert.equal(ny.song.url, '/audio/x.mp3');
  r = await core.control({ pile: { 'schumer-ny': { fixed: null, note: null, song: null } } });
  assert.equal(r.piles.find((p) => p.id === 'schumer-ny').fixed, null);
  r = await core.control({ tot: 1234, calls: 56, flush: true });
  assert.equal(r.tot, 1234); assert.equal(r.calls, 56); assert.equal(r.flushedAt, clock.t);
  r = await core.control({ openMax: 4 });
  assert.equal(r.openMax, 4);
  r = await core.control({ convoy: { miles: 1e9 } });
  assert.equal(Object.values(r.sitesState).filter((s) => s.st === 'open').length, 5, 'the convoy opened a 4th senator site');
  r = await core.control({ openMax: null, convoy: null });
  r = await core.control({ season: { name: 'SEASON ONE', ends: '2027-02-01T17:00:00Z', goals: [{ kind: 'tot', need: 5000 }] } });
  assert.equal(r.season.name, 'SEASON ONE'); assert.equal(r.season.goals[0].need, 5000); assert.equal(r.season.goals[0].have, 1234);
  r = await core.control({ season: null });
  assert.notEqual(r.season.name, 'SEASON ONE');
  assert.equal(r.voiceAdmin.on, false, 'voice is off by default');
  r = await core.control({ voice: { on: true } });
  assert.equal(r.voiceAdmin.cfg.on, true);
  r = await core.control({ voice: { on: false } });
  assert.equal(r.voiceAdmin.on, false);
  // a floor event: draft -> approve -> open -> resolve, with buzz, src and song
  r = await core.control({ event: { op: 'create', title: 'A BILL', prop: 'bill', slot: 0, dir: 'dig', deadline: clock.t + 48 * H, buzz: 40, src: [{ url: 'https://example.org/a', label: 'a' }], song: { url: '/audio/s.mp3', title: 'S' } } });
  const e = r.adminEvents.at(-1);
  assert.equal(e.state, 'draft'); assert.equal(e.buzz, 40); assert.equal(e.src[0].label, 'a'); assert.equal(e.song.title, 'S');
  assert.ok(!core.status().events.some((x) => x.w === e.w), 'a draft is not public');
  r = await core.control({ event: { op: 'approve', w: e.w } });
  r = await core.control({ event: { op: 'open', w: e.w } });
  assert.ok(['open', 'scheduled'].includes(r.adminEvents.find((x) => x.w === e.w).state));
  r = await core.control({ event: { op: 'resolve', w: e.w, result: 'ducked' } });
  assert.equal(r.adminEvents.find((x) => x.w === e.w).state, 'ducked');
});

test('ways out the same day: in, out and changed on three piles; changed halves what is left', async () => {
  const { core } = await boot();
  const pa = core.piles.get('fetterman-pa'), was = pa.grid.left;
  const r = await core.control({ pile: { 'schumer-ny': { st: ST.in }, 'cortezmasto-nv': { st: ST.out }, 'fetterman-pa': { st: ST.changed } } });
  const st = Object.fromEntries(r.piles.map((p) => [p.id, p.st]));
  assert.equal(st['schumer-ny'], ST.in); assert.equal(st['cortezmasto-nv'], ST.out); assert.equal(st['fetterman-pa'], ST.changed);
  assert.ok(Math.abs(pa.grid.left - was / 2) < was * 0.01, `halved: ${was} -> ${pa.grid.left}`);
  const r2 = await core.control({ pile: { 'schumer-ny': { st: null } } });
  assert.notEqual(r2.piles.find((p) => p.id === 'schumer-ny').st, ST.in, 'a hold can be lifted');
});

test('closing a site tells its rooms to send people to the hub; newcomers are seated at the hub', async () => {
  const { core } = await boot();
  const a = core.assign({ v: 2, site: 'pa' });
  let res = await core.sync({ v: 2, room: a.room, site: 'pa', count: 1, since: 0, rv: 0, ops: [], hits: [] });
  assert.equal(res.shut, false);
  await core.control({ site: { pa: 'closed' } });
  res = await core.sync({ v: 2, room: a.room, site: 'pa', count: 1, since: 0, rv: res.rv, ops: [], hits: [] });
  assert.equal(res.shut, true);
  assert.equal(core.assign({ v: 2, site: 'pa' }).site, 'capitol');
});

test('save() writes sites and convoy; per-state totals reach the World, survive a reload and show on the board', async () => {
  const { core, storage, clock } = await boot();
  const a = core.assign({ v: 2, site: 'pa' });
  await core.sync({ v: 2, room: a.room, site: 'pa', count: 1, since: 0, rv: 0, ops: [], hits: [], sx: [['PA', 12.5], ['NY', 3], ['bad', 9], ['XX', -1]] });
  await core.sync({ v: 2, room: a.room, site: 'pa', count: 1, since: 0, rv: 0, ops: [], hits: [], sx: [['PA', 1]] });
  storage.data.delete('sites'); storage.data.delete('convoy');
  core.dirty = true;
  await core.save();
  assert.ok(storage.data.get('sites')?.pa, 'sites written by save()');
  assert.ok(storage.data.has('convoy'), 'convoy written by save()');
  assert.deepEqual(storage.data.get('states'), { PA: 13.5, NY: 3 });
  assert.deepEqual(core.status().states, [['PA', 14], ['NY', 3]]);
  const again = new WorldCore({ storage, now: () => clock.t });
  await again.load();
  assert.deepEqual(again.stateBoard(), [['PA', 14], ['NY', 3]]);
  clock.t += 6000;
  const r = await again.sync({ v: 2, room: a.room, site: 'pa', count: 1, since: 0, rv: 0, ops: [], hits: [] });
  assert.deepEqual(r.map.states, [['PA', 14], ['NY', 3]]);
});

test('map.news carries the public news ring for the away digest, never a draft', async () => {
  const { core, clock } = await boot();
  await core.control({ event: { op: 'create', title: 'SECRET', prop: 'bill', slot: 0, dir: 'dig', deadline: clock.t + 48 * H } });
  await core.control({ site: { nv: 'closed' } });
  const a = core.assign({ v: 2, site: 'ny' });
  const r = await core.sync({ v: 2, room: a.room, site: 'ny', count: 1, since: 0, rv: 0, ops: [], hits: [] });
  assert.ok(Array.isArray(r.map.news) && r.map.news.length > 0);
  assert.ok(r.map.news.some((x) => x[1] === 'site' && x[2] === 'nv:closed'));
  assert.ok(!r.map.news.some((x) => x[1] === 'event' && /draft/.test(x[2])), 'no draft in news');
  assert.deepEqual(publicNews([[1, 'event', '32768:draft'], [2, 'st', 'ev-32768:8'], [3, 'event', '32768:open']]), [[3, 'event', '32768:open']]);
});

test('admin reply says which keys were applied, the auto openMax, and only the sites the convoy may go to', async () => {
  const { core } = await boot();
  let r = await core.control(null);
  assert.equal(r.applied, null);
  assert.ok(Array.isArray(r.convoyTargets) && !r.convoyTargets.includes('oh'), 'unconfirmed Ohio is not offered');
  assert.equal(typeof r.openMaxAuto, 'number');
  const auto = r.openMaxAuto;
  r = await core.control({ convoy: { to: 'oh' }, notice: 'x' });
  assert.deepEqual(r.applied, ['notice']);
  for (const id of r.convoyTargets) assert.ok((await core.control({ convoy: { to: id } })).applied.includes('convoy'), id);
  r = await core.control({ openMax: auto + 2 });
  assert.equal(r.openMax, auto + 2);
  assert.equal(r.openMaxAuto, auto, 'the label shows the crowd rule, not the hand-set number');
  await core.control({ openMax: null, convoy: null, notice: null });
});
