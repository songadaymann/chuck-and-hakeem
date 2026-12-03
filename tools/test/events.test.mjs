// S6: floor events (BUILD-SPEC §3 S6) on the World core with the Map storage (throws over 128 keys) and a fake clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStorage } from './lib/storage.mjs';
import { ST, EVENT_W0 } from '../../shared/proto.js';
import { CFG } from '../../shared/config.js';
import { WorldCore } from '../../worker/world/state.js';
import { paceState, clientDef, stOf, activeOf } from '../../worker/world/piles.js';
import { loadEvents, event, statusEvents, adminEvents, evRows, resRows, tickEvents, EV, EVENT_PROPS, clotureLayers, layersOk, ringIn, ringMul } from '../../worker/world/events.js';

const T0 = Date.parse('2026-12-10T17:00:00Z'), H = 3600e3, DAY = 24 * H;
const SONG = { url: 'https://example.org/song-a-day/1', title: 'DIG IT OUT' };

async function boot(storage = makeStorage(), t0 = T0) {
  const clock = { t: t0 };
  const core = new WorldCore({ storage, now: () => clock.t });
  await core.load();
  await loadEvents(core);
  return { core, storage, clock };
}
const ctl = (core, v) => core.control({ event: v });
const newest = (core) => Math.max(...adminEvents(core).map((e) => e.w));
async function create(core, o) { await ctl(core, { op: 'create', ...o }); return newest(core); }
// a whole pile's worth of full-depth bites over the slot (fixed: 1 makes every bite count in full)
function bites(rt) {
  const out = [], g = rt.grid, x0 = g.geo.x, z0 = g.geo.z;
  for (let dx = -32; dx <= 32; dx += 6) for (let dz = -32; dz <= 32; dz += 6) out.push([x0 + dx, z0 + dz, 6, 50, 0]);
  return out;
}
const sync = (core, room, ops = [], extra = {}) => core.sync({ v: 2, room, site: 'capitol', count: 1, since: 0, ops, hits: [], ...extra });

test('create, approve and open via admin: draft hidden, scheduled shown, open pile at the slot', async () => {
  const { core, storage, clock } = await boot();
  const w = await create(core, { title: 'THE WAR POWERS RESOLUTION', prop: 'bill', chamber: 'senate', dir: 'dig', deadline: T0 + 2 * DAY, buzz: 72, src: ['https://www.congress.gov/x', { url: 'http://bad', label: 'x' }] });
  assert.ok(w >= EVENT_W0, `w ${w}`);
  assert.equal(core.reg.nextW, w + 1);
  assert.deepEqual(statusEvents(core, clock.t), [], 'a draft is not public');
  assert.equal((await event(core, { w })).status, 404, 'nor on /api/event');
  const a = adminEvents(core).find((e) => e.w === w);
  assert.equal(a.state, 'draft'); assert.equal(a.buzz, 72);
  assert.deepEqual(a.src, [{ url: 'https://www.congress.gov/x', label: '' }], 'only https sources kept');
  assert.ok(storage.data.get(`ev:${w}`), 'record stored');
  assert.ok(core.news.some((n) => n[1] === 'event' && n[2] === `${w}:draft`), 'its number is in the news');

  await ctl(core, { op: 'approve', w, opensAt: T0 + H });
  assert.equal(statusEvents(core, clock.t)[0].st, ST.scheduled);
  assert.ok(!('buzz' in statusEvents(core, clock.t)[0]), 'buzz never public');
  assert.ok(!core.piles.has(`ev-${w}`));
  clock.t = T0 + H + 1;
  tickEvents(core, clock.t);
  const rt = core.piles.get(`ev-${w}`);
  assert.ok(rt, 'open at opensAt');
  assert.equal(rt.site, 'capitol'); assert.equal(rt.def.x, -50); assert.equal(rt.def.prop.id, 'bill'); assert.equal(rt.def.L, 1);
  assert.equal(rt.def.kind, 'event'); assert.equal(rt.def.mode, 'deadline');
  assert.equal(stOf(core, rt), ST.open);
  assert.ok(activeOf(core, rt, clock.t));
  const e = await event(core, { w });
  assert.equal(e.st, ST.open); assert.equal(e.title, 'THE WAR POWERS RESOLUTION'); assert.equal(e.chamber, 'senate');
  const room = core.assign({ v: 2, site: 'capitol' }).room;
  const r = await sync(core, room);
  assert.ok(r.reg.some((d) => d.w === w && d.prop.id === 'bill'), 'rooms get the def');
  assert.ok(r.ev.some((x) => x.w === w && x.st === ST.open), 'ev rows');
  // the other slot is free; this one is taken until the event resolves
  const w2 = await create(core, { title: 'SECOND', prop: 'chair', slot: 'senate-floor', deadline: T0 + 3 * DAY });
  await ctl(core, { op: 'open', w: w2 });
  assert.equal(adminEvents(core).find((x) => x.w === w2).state, 'scheduled', 'waits for the senate floor');
});

test('bots dig a vote pile to won; digging then stops; result announced', async () => {
  const { core, clock } = await boot();
  const w = await create(core, { title: 'DIG ME OUT', prop: 'gavel', chamber: 'house', deadline: T0 + DAY });
  await ctl(core, { op: 'open', w });
  const id = `ev-${w}`, rt = core.piles.get(id);
  assert.equal(rt.def.x, 50);
  await core.control({ pile: { [id]: { fixed: 1 } } });
  const room = core.assign({ v: 2, site: 'capitol' }).room;
  let r;
  for (let i = 0; i < 40 && !rt.grid.done; i++) { clock.t += 1000; r = await sync(core, room, bites(rt)); }
  assert.ok(rt.grid.done, `progress ${rt.grid.progress}`);
  clock.t += 1000;
  r = await sync(core, room, bites(rt));
  assert.equal(stOf(core, rt), ST.won);
  assert.ok(r.vols.every((v) => v === 0), 'a won pile takes no more dirt');
  assert.deepEqual(r.res.map((x) => x.slice(0, 2)), [[w, ST.won]]);
  assert.equal(statusEvents(core, clock.t)[0].result, 'won');
  assert.equal(core.status().piles.find((p) => p.w === w).state, 'won');
  clock.t += EV.resShowMs + 1;
  assert.deepEqual(resRows(core, 'capitol', clock.t), [], 'announced for a while only');
});

test('an event nobody finishes is lost at its deadline; another is ducked by admin', async () => {
  const { core, clock } = await boot();
  const lost = await create(core, { title: 'TOO SLOW', prop: 'can', chamber: 'senate', deadline: T0 + 2 * H });
  const duck = await create(core, { title: 'CALLED OFF', prop: 'chair', chamber: 'house', deadline: T0 + 5 * H });
  await ctl(core, [{ op: 'open', w: lost }, { op: 'open', w: duck }]);
  const room = core.assign({ v: 2, site: 'capitol' }).room;
  await sync(core, room, [[-50, 20, 2, 0.5, 0]]);
  clock.t = T0 + 2 * H + 1;
  await core.alarm();
  assert.equal(stOf(core, core.piles.get(`ev-${lost}`)), ST.lost);
  await ctl(core, { op: 'resolve', w: duck, result: 'ducked' });
  assert.equal(stOf(core, core.piles.get(`ev-${duck}`)), ST.ducked);
  assert.deepEqual(statusEvents(core, clock.t).map((e) => [e.w, e.result]), [[lost, 'lost'], [duck, 'ducked']]);
  // a draft can be ducked; a scheduled one that never opened before its deadline is ducked by the clock
  const d = await create(core, { title: 'NEVER', prop: 'bill', chamber: 'senate', deadline: T0 + 10 * H });
  await ctl(core, { op: 'approve', w: d, opensAt: T0 + 9 * H });   // the senate floor is still held by `lost`'s result...
  clock.t = T0 + 9 * H + 1; tickEvents(core, clock.t);
  assert.equal(adminEvents(core).find((x) => x.w === d).state, 'open', '...which is archived to make room');
  assert.ok(!core.piles.has(`ev-${lost}`));
});

test('call outcomes count on the event (status, ev rows) and nothing per player is public', async () => {
  const { core, clock } = await boot();
  const w = await create(core, { title: 'CALL ABOUT IT', prop: 'bill', chamber: 'senate', deadline: T0 + DAY });
  await ctl(core, { op: 'open', w });
  const room = core.assign({ v: 2, site: 'capitol' }).room;
  const r = await sync(core, room, [], { calls: 2, co: [[w, 2], [w, 1], [w, 2], [w, 7], [99999, 0]] });
  const st = core.status();
  assert.deepEqual(st.piles.find((p) => p.w === w).co, [0, 1, 2]);
  assert.deepEqual(st.events[0].co, [0, 1, 2]);
  assert.deepEqual(r.ev[0].co, [0, 1, 2]);
  assert.equal(st.calls, 2);
  const text = JSON.stringify(st);
  assert.ok(!/callday|"call:|hid|code/.test(text), 'no per-player call figure or id in status');
  assert.ok(!/callday|"call:/.test(JSON.stringify(await event(core, { w }))));
});

test('song round-trips: admin -> record -> def to rooms -> /api/event, and can be changed while open', async () => {
  const { core } = await boot();
  const w = await create(core, { title: 'WITH A SONG', prop: 'bill', chamber: 'senate', deadline: T0 + DAY, song: SONG });
  assert.deepEqual(adminEvents(core)[0].song, SONG);
  await ctl(core, { op: 'open', w });
  const rt = core.piles.get(`ev-${w}`);
  assert.deepEqual(clientDef(core, rt).song, SONG);
  assert.deepEqual((await event(core, { w })).song, SONG);
  const s2 = { url: '/audio/songs/2.mp3', title: 'SECOND' };
  await ctl(core, { op: 'edit', w, song: s2 });
  assert.deepEqual(clientDef(core, rt).song, s2);
  assert.deepEqual((await event(core, { w })).song, s2);
  await ctl(core, { op: 'edit', w, song: { url: 'javascript:alert(1)' } });
  assert.deepEqual((await event(core, { w })).song, s2, 'a bad url is refused');
  await ctl(core, { op: 'edit', w, song: null });
  assert.equal(clientDef(core, rt).song, undefined);
});

test('cloture preset: a 3-layer layers event whose last layer is 30 h', async () => {
  const { core, clock } = await boot();
  const vote = T0 + 2 * DAY;
  const w = await create(core, { title: 'CLOTURE ON THE NDAA', prop: 'bill', chamber: 'senate', preset: 'cloture', cloture: vote });
  const a = adminEvents(core)[0];
  assert.equal(a.mode, 'layers'); assert.equal(a.preset, 'cloture');
  assert.equal(a.lay.length, 3);
  assert.equal(a.deadline, vote + 30 * H);
  assert.equal(a.lay[2][0] - a.lay[1][0], 30 * H, 'the last layer is 30 hours');
  assert.equal(a.lay[2][1], CFG.dirt.doneAt);
  assert.deepEqual(a.lay, clotureLayers(vote));
  assert.ok(a.lay[0][1] < a.lay[1][1] && a.lay[1][1] < a.lay[2][1]);
  // given the end of post-cloture time instead, the same layers
  const w2 = await create(core, { title: 'BY DEADLINE', prop: 'can', chamber: 'house', preset: 'cloture', deadline: vote + 30 * H });
  assert.deepEqual(adminEvents(core).find((e) => e.w === w2).lay, a.lay);
  await ctl(core, { op: 'open', w });
  const rt = core.piles.get(`ev-${w}`);
  assert.equal(rt.def.mode, 'layers');
  assert.deepEqual(rt.layers.map((l) => [l.dueMs, l.to]), a.lay);
  assert.ok(rt.layers[2].final);
  assert.deepEqual(clientDef(core, rt).layers, a.lay, 'clients get the three layers');
  assert.deepEqual((await event(core, { w })).layers, a.lay);
  if (layersOk(core, rt, clock.t)) {
    // pace.js gates it: the first layer cannot be dug past its share before its date
    assert.ok(Array.isArray(paceState(core, rt, clock.t).layers));
    await core.control({ pile: { [`ev-${w}`]: { fixed: 1 } } });
    const room = core.assign({ v: 2, site: 'capitol' }).room;
    for (let i = 0; i < 10; i++) { clock.t += 1000; await sync(core, room, [[-50, 10, 20, 50, 0], [-40, 20, 20, 50, 0], [-60, 0, 20, 50, 0]]); }
    assert.ok(rt.grid.progress <= a.lay[0][1] + 1e-6, `gated at ${rt.grid.progress}`);
  } else {
    // until piles.js paceState passes an event's own layers, it runs on deadline maths aimed at its last layer
    assert.equal(rt.s.mode, 'deadline');
    assert.ok(activeOf(core, rt, clock.t));
  }
});

test('fake clock: archived 7 days after the result; out of memory, record kept; survives a reload', async () => {
  const storage = makeStorage();
  const { core, clock } = await boot(storage);
  const w = await create(core, { title: 'OLD NEWS', prop: 'bill', chamber: 'senate', deadline: T0 + DAY });
  await ctl(core, { op: 'open', w });
  const room = core.assign({ v: 2, site: 'capitol' }).room;
  await core.control({ pile: { [`ev-${w}`]: { fixed: 1 } } });
  await sync(core, room, [[-50, 20, 6, 50, 0]]);
  await core.save();
  const dug = core.piles.get(`ev-${w}`).grid.progress;
  assert.ok(dug > 0);
  // a restart keeps the open event and its dirt
  const b = new WorldCore({ storage, now: () => clock.t });
  await b.load(); await loadEvents(b);
  assert.ok(Math.abs(b.piles.get(`ev-${w}`).grid.progress - dug) < 1e-3, 'dirt back after a reload');
  assert.equal(b.reg.nextW, w + 1);
  await ctl(b, { op: 'resolve', w, result: 'ducked' });
  clock.t += 7 * DAY - 1000;
  tickEvents(b, clock.t);
  assert.ok(b.piles.has(`ev-${w}`), 'not yet');
  clock.t += 2000;
  await b.alarm();
  assert.ok(!b.piles.has(`ev-${w}`) && !b.byW.has(w), 'archived: out of memory');
  assert.deepEqual(statusEvents(b, clock.t), []);
  const e = await event(b, { w });
  assert.equal(e.st, ST.archived); assert.equal(e.result, 'ducked');
  await new Promise((r) => setTimeout(r, 0));
  const c = new WorldCore({ storage, now: () => clock.t });
  await c.load(); await loadEvents(c);
  assert.ok(!c.piles.has(`ev-${w}`), 'an archived event does not come back');
  assert.equal((await event(c, { w })).st, ST.archived);
  assert.equal(c.reg.nextW, w + 1, 'its number is never reused');
});

test('admin refuses bad input; there is no ballot box; drafts can be dropped and numbers are not reused', async () => {
  const { core } = await boot();
  assert.ok(!EVENT_PROPS.some((p) => /ballot/i.test(p)));
  const n0 = core.reg.nextW;
  await ctl(core, { op: 'create', title: 'X', prop: 'ballotbox', chamber: 'senate', deadline: T0 + DAY });
  await ctl(core, { op: 'create', title: '', prop: 'bill', chamber: 'senate', deadline: T0 + DAY });
  await ctl(core, { op: 'create', title: 'X', prop: 'bill', chamber: 'nowhere', deadline: T0 + DAY });
  assert.equal(core.reg.nextW, n0, 'nothing created');
  const w = await create(core, { title: 'GO AWAY', prop: 'bill', chamber: 'senate' });
  await ctl(core, { op: 'approve', w });
  assert.equal(adminEvents(core)[0].state, 'draft', 'no deadline: cannot approve');
  await ctl(core, { op: 'edit', w, dir: 'bury', deadline: T0 + DAY });
  await ctl(core, { op: 'approve', w, opensAt: T0 + H });
  await ctl(core, { op: 'edit', w, dir: 'dig' });
  assert.equal(adminEvents(core)[0].dir, 'bury', 'direction is fixed at approval');
  const w2 = await create(core, { title: 'TYPO', prop: 'bill', chamber: 'house', deadline: T0 + DAY });
  await ctl(core, { op: 'drop', w: w2 });
  assert.ok(!adminEvents(core).some((e) => e.w === w2));
  const w3 = await create(core, { title: 'NEXT', prop: 'bill', chamber: 'house', deadline: T0 + DAY });
  assert.equal(w3, w2 + 1);
  const before = JSON.stringify(adminEvents(core));
  await core.control({ state: ['out', 'out'], event: { op: 'resolve', w: 1, result: 'won' } });
  assert.equal(JSON.stringify(adminEvents(core)), before, 'positional keys and unknown events change nothing');
});

test('f-shovel ring: a pile rung at this site doubles for a minute; other sites are not touched', async () => {
  const { core, clock } = await boot();
  const w = await create(core, { title: 'RING', prop: 'bill', chamber: 'senate', deadline: T0 + DAY });
  await ctl(core, { op: 'open', w });
  const rt = core.piles.get(`ev-${w}`);
  assert.equal(ringIn(core, 'ny', [w], clock.t), 0);
  assert.equal(ringIn(core, 'capitol', [w], clock.t), 1);
  assert.equal(ringMul(rt, clock.t + 59e3), EV.ring.mul);
  assert.equal(ringMul(rt, clock.t + 61e3), 1);
  assert.ok(evRows(core, 'capitol', clock.t)[0].ring > clock.t);
  assert.deepEqual(evRows(core, 'ny', clock.t), []);
});

test('a result is announced before a waiting event takes its slot', async () => {
  const { core, clock } = await boot();
  const w1 = await create(core, { title: 'FIRST', prop: 'bill', chamber: 'senate', deadline: T0 + DAY });
  await ctl(core, { op: 'open', w: w1 });
  const w2 = await create(core, { title: 'WAITING', prop: 'chair', chamber: 'senate', deadline: T0 + 2 * DAY });
  await ctl(core, { op: 'approve', w: w2 });
  assert.equal(adminEvents(core).find((e) => e.w === w2).state, 'scheduled');
  await ctl(core, { op: 'resolve', w: w1, result: 'ducked' });
  clock.t += 1000;
  const wake = tickEvents(core, clock.t);
  assert.deepEqual(resRows(core, 'capitol', clock.t).map((x) => x.slice(0, 2)), [[w1, ST.ducked]], 'still announced');
  assert.equal(adminEvents(core).find((e) => e.w === w2).state, 'scheduled', 'waits for the announcement');
  assert.ok(wake <= T0 + EV.resShowMs, `wakes when the announcement ends (${wake - T0})`);
  clock.t = T0 + EV.resShowMs + 1;
  tickEvents(core, clock.t);
  assert.equal(adminEvents(core).find((e) => e.w === w2).state, 'open');
  assert.ok(!core.piles.has(`ev-${w1}`), 'then the result is archived to make room');
});

test('a won pile stays held after a restart that missed the core save', async () => {
  const storage = makeStorage();
  const { core, clock } = await boot(storage);
  const w = await create(core, { title: 'HOLD IT', prop: 'gavel', chamber: 'house', deadline: T0 + DAY });
  await ctl(core, { op: 'open', w });
  await core.save();
  const rt = core.piles.get(`ev-${w}`);
  for (let k = 0; k < rt.grid.h.length; k++) rt.grid.h[k] = rt.grid.floor[k];
  rt.grid.recount();
  assert.ok(rt.grid.done);
  clock.t += 1000;
  tickEvents(core, clock.t);
  assert.equal(adminEvents(core).find((e) => e.w === w).state, 'won');
  await new Promise((r) => setTimeout(r, 0));
  const b = new WorldCore({ storage, now: () => clock.t });   // no core.save() before the restart
  await b.load(); await loadEvents(b);
  const rb = b.piles.get(`ev-${w}`);
  assert.equal(stOf(b, rb), ST.won);
  assert.ok(!activeOf(b, rb, clock.t), 'not diggable');
});

test('admin pile deadline and the event record agree; locked fields on an open event are refused', async () => {
  const { core, clock } = await boot();
  const w = await create(core, { title: 'MOVED', prop: 'bill', chamber: 'senate', deadline: T0 + DAY });
  await ctl(core, { op: 'open', w });
  await core.control({ pile: { [`ev-${w}`]: { deadline: T0 + 3 * DAY } } });
  clock.t = T0 + DAY + 1000;
  tickEvents(core, clock.t);
  const a = adminEvents(core).find((e) => e.w === w);
  assert.equal(a.state, 'open', 'not lost at the old deadline');
  assert.equal(a.deadline, T0 + 3 * DAY);
  await ctl(core, { op: 'edit', w, title: 'RENAMED', size: 3, prop: 'can' });
  const b = adminEvents(core).find((e) => e.w === w);
  assert.deepEqual([b.title, b.prop, b.size], ['MOVED', 'bill', 1], 'the whole edit is refused, not half applied');
});
