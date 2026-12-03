// S5: sites, the convoy, openMax, the season and site news (BUILD-SPEC §3 S5 Accept), on the Map storage with a fake
// clock. Convoy and openMax numbers are read from shared/tune.js by name, never copied.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStorage } from './lib/storage.mjs';
import { SITES, siteById } from '../../shared/piles.js';
import { ST } from '../../shared/proto.js';
import { TUNE } from '../../shared/tune.js';
import { CFG } from '../../shared/config.js';
import { WorldCore } from '../../worker/world/state.js';
import { tickPile } from '../../worker/world/piles.js';
import { tickSites, openMaxOf, slotsUsed, freeSlots, nextConvoySite, convoyOf, crowdSample, crowdAvgOf, seasonOf, siteDone, isLive } from '../../worker/world/sites.js';
import { sites as paceSites } from '../../shared/pace.js';
import { adminKeys } from '../../worker/world/admin.js';

const T0 = Date.parse('2026-12-10T17:00:00Z');
const DAY = 86400e3;

async function boot(storage = makeStorage(), t0 = T0) {
  const clock = { t: t0 };
  const core = new WorldCore({ storage, now: () => clock.t });
  await core.load();
  return { core, storage, clock };
}
const st = (core, id) => core.sites[id].st;
const news = (core, kind) => core.news.filter((x) => x[1] === kind).map((x) => x[2]);
// put a pile at its current layer's gate, so it rests until the layer's date
function toGate(core, id, now) {
  const rt = core.piles.get(id);
  rt.grid.left = rt.grid.total * (1 - rt.layers[0].to);
  tickPile(core, rt, now);
  return rt;
}

test('the three admin keys are registered', () => {
  for (const k of ['convoy', 'openMax', 'site']) assert.ok(adminKeys().includes(k), k);
});

test('convoy at its miles opens the next confirmed site at once when a slot is free', async () => {
  const { core, storage, clock } = await boot();
  assert.equal(nextConvoySite(core), 'az', 'earliest primary among sealed confirmed sites (OH unconfirmed)');
  tickSites(core, clock.t);
  const cv = convoyOf(core);
  assert.equal(cv.to, 'az'); assert.equal(cv.need, siteById.get('az').miles); assert.equal(cv.parked, false);
  await core.control({ openMax: 4 });
  assert.equal(st(core, 'az'), 'sealed', 'a free slot alone does not open a site: the convoy does');
  const r = await core.control({ convoy: { miles: cv.need } });
  assert.equal(st(core, 'az'), 'open');
  assert.equal(core.sites.az.openedAt, clock.t);
  assert.ok(storage.data.has('p:kelly-az:def'), 'its pile is made in the same call');
  assert.ok(core.mounds.has('az'), 'and its mounds loaded');
  assert.equal(storage.data.get('sites').az.st, 'open', 'written');
  assert.equal(convoyOf(core).to, 'ct', 'the convoy moves on');
  assert.equal(convoyOf(core).miles, 0);
  assert.equal(r.convoy.to, 'ct');
  assert.ok(news(core, 'convoy').includes('az:arrived'));
  assert.ok(news(core, 'site').includes('az:open'));
  assert.ok(r.sites.some((row) => row[0] === 'az' && row[1] === 'open'));
});

test('convoy parks when every slot is held, and the site opens the moment one frees', async () => {
  const { core, storage, clock } = await boot();
  assert.equal(slotsUsed(core), 3); assert.equal(openMaxOf(core), TUNE.openMax);
  const need = siteById.get('az').miles;
  await core.control({ convoy: { miles: need } });
  assert.equal(st(core, 'az'), 'sealed');
  assert.equal(convoyOf(core).parked, true);
  assert.equal(storage.data.get('convoy').parked, true);
  assert.ok(news(core, 'convoy').includes('az:parked'));
  // a slot frees by sync (within a second): every pile at pa finished (a way out held by the owner)
  await core.control({ pile: { 'fetterman-pa': { st: ST.in } } });
  clock.t += 1000;
  const a = core.assign({ v: 2, site: 'ny' });
  await core.sync({ v: 2, room: a.room, site: 'ny', count: 1, since: 0, ops: [], hits: [] });
  assert.ok(siteDone(core, 'pa'));
  assert.equal(st(core, 'az'), 'open', 'opened on the next sync');
  assert.ok(core.piles.has('kelly-az'));
  assert.equal(st(core, 'pa'), 'resting', 'a finished site stays visitable but holds no slot');
  assert.equal(slotsUsed(core), 3);
});

test('openMax: admin override, null back to the crowd rule; lowering it closes nothing', async () => {
  const { core, clock } = await boot();
  await core.control({ openMax: 5 });
  assert.equal(openMaxOf(core), 5); assert.equal(freeSlots(core), 2);
  await core.control({ openMax: 1 });
  assert.equal(openMaxOf(core), 1); assert.equal(freeSlots(core), 0);
  assert.deepEqual(['ny', 'pa', 'nv'].map((id) => st(core, id)), ['open', 'open', 'open']);
  const r = await core.control({ openMax: 99 });
  assert.equal(r.openMax, 1, 'out of range is ignored');
  await core.control({ openMax: null });
  assert.equal(openMaxOf(core), TUNE.openMax);
  assert.ok(news(core, 'openMax').length >= 3);
  void clock;
});

test('openMax follows the crowd average over sustainDays (pace.js), capped, and survives a restart', async () => {
  const core = {};
  const per = TUNE.perOpen, step = 60000;
  let t = T0, want = 0;
  crowdSample(core, per * 2, t);
  assert.equal(crowdAvgOf(core), 0, 'the average starts from nobody');
  // one hour of twice perOpen online does not open a slot
  for (let m = 0; m < 60; m++) { t += step; crowdSample(core, per * 2, t); want = paceSites.crowdAvg(want, per * 2, step); }
  assert.ok(Math.abs(crowdAvgOf(core) - want) < 1e-9, 'the same rule as pace.js');
  assert.equal(openMaxOf(core), TUNE.openMax);
  // three sustainDays of it does
  for (let m = 0; m < 3 * TUNE.sustainDays * 1440; m++) { t += step; crowdSample(core, per * 2, t); }
  assert.equal(openMaxOf(core), paceSites.openMax(crowdAvgOf(core)));
  assert.equal(openMaxOf(core), Math.min(TUNE.openMaxCap, TUNE.openMax + 1));
  // a World asleep for sustainDays: that time counts as nobody
  const was = crowdAvgOf(core);
  t += TUNE.sustainDays * DAY; crowdSample(core, 0, t);
  assert.ok(Math.abs(crowdAvgOf(core) - was * Math.exp(-1)) < 1e-6 * was);
  // a huge crowd is capped
  for (let m = 0; m < 3 * TUNE.sustainDays * 1440; m++) { t += step; crowdSample(core, per * 100, t); }
  assert.equal(openMaxOf(core), TUNE.openMaxCap);
  // an admin number wins
  core.ctl2 = { openMax: 2 };
  assert.equal(openMaxOf(core), 2);
  // the average is saved with the convoy and read back after a restart
  const storage = makeStorage();
  const a = await boot(storage);
  a.core.convoy = { ...a.core.convoy, ...core.convoy, to: null };
  tickSites(a.core, a.clock.t);
  const b = await boot(storage, a.clock.t + 1000);
  assert.ok(crowdAvgOf(b.core) > per * 50);
  assert.equal(openMaxOf(b.core), TUNE.openMaxCap);
});

test('a resting site keeps its slot (and its layer clock); a parked convoy waits', async () => {
  // S3b's dig-ahead lets a pile at its gate be dug on slowly instead of resting; this test is about resting
  const ahead = TUNE.aheadMul;
  TUNE.aheadMul = 0;
  try { await restingCase(); } finally { if (ahead === undefined) delete TUNE.aheadMul; else TUNE.aheadMul = ahead; }
});
async function restingCase() {
  const { core, clock } = await boot();
  toGate(core, 'fetterman-pa', clock.t);
  assert.equal(core.piles.get('fetterman-pa').s.st, ST.rest);
  tickSites(core, clock.t);
  assert.equal(st(core, 'pa'), 'resting');
  assert.ok(isLive(core, 'pa'), 'a resting site is not paused');
  assert.equal(slotsUsed(core), 3);
  await core.control({ convoy: { miles: siteById.get('az').miles } });
  assert.equal(st(core, 'az'), 'sealed'); assert.equal(convoyOf(core).parked, true);
  // its layer comes due on its date with nobody there, and it opens again
  const rt = core.piles.get('fetterman-pa'), due = rt.layers[0].dueMs;
  clock.t = due + 1000;
  await core.alarm();
  assert.equal(rt.s.k, 1);
  tickSites(core, clock.t);   // the alarm ticks sites before piles: the site follows on the next tick (a second)
  assert.equal(st(core, 'pa'), 'open');
  assert.equal(rt.s.pausedMs, 0, 'resting is not a pause');
}

test("a site's layers start at its open time and pause while closed (in memory, and across a restart)", async () => {
  for (const restart of [false, true]) {
    const storage = makeStorage();
    let { core, clock } = await boot(storage);
    await core.control({ openMax: 4 });
    const t1 = clock.t + 3 * DAY;
    clock.t = t1;
    await core.control({ convoy: { miles: siteById.get('az').miles } });
    const rt0 = core.piles.get('kelly-az');
    assert.equal(rt0.s.openedAt, t1, 'opened by the convoy at t1');
    const first = rt0.layers[0].dueMs;
    clock.t += DAY;
    await core.control({ site: { az: 'closed' } });
    assert.equal(st(core, 'az'), 'closed');
    assert.equal(slotsUsed(core), 3, 'a closed site frees its slot');
    assert.equal(core.assign({ v: 2, site: 'az' }).site, 'capitol', 'newcomers go to the hub');
    if (restart) {
      await core.save();
      ({ core } = await boot(storage, clock.t));
      assert.ok(!core.piles.has('kelly-az'), 'a closed site is not loaded');
    }
    clock.t += 10 * DAY;
    core.now = () => clock.t;
    await core.control({ site: { az: 'open' } });
    assert.equal(st(core, 'az'), 'open');
    const rt = core.piles.get('kelly-az');
    assert.ok(Math.abs(rt.s.pausedMs - 10 * DAY) < 5000, `paused ${rt.s.pausedMs / DAY} days (restart ${restart})`);
    assert.ok(Math.abs(rt.layers[0].dueMs - (first + 10 * DAY)) < 5000, 'the first layer moved by the closed time');
    assert.equal(rt.s.openedAt, t1, 'open time unchanged');
    assert.ok(Math.abs(core.sites.az.pausedMs - 10 * DAY) < 5000);
    assert.equal(rt.s.k, 0, 'no layer counted as passed');
  }
});

test('an unconfirmed site never opens, by convoy or by hand', async () => {
  const { core } = await boot();
  await core.control({ openMax: 7 });
  const r = await core.control({ site: { oh: 'open' } });
  assert.equal(st(core, 'oh'), 'sealed');
  assert.ok(!r.adminKeys || true);
  assert.equal(await core.control({ convoy: { to: 'oh' } }).then((x) => x.convoy.to), 'az');
});

test('a site opened by hand needs a free slot unless forced', async () => {
  const { core } = await boot();
  await core.control({ site: { ct: 'open' } });
  assert.equal(st(core, 'ct'), 'sealed');
  await core.control({ site: { ct: { st: 'open', force: true } } });
  assert.equal(st(core, 'ct'), 'open');
  assert.ok(core.piles.has('blumenthal-ct'));
  assert.equal(slotsUsed(core), 4);
});

test('people at the senator sites drive the convoy (convoyMilesPerSiteHour), the hub does not', async () => {
  const { core, clock } = await boot();
  const rooms = { ny: 20, pa: 15, nv: 10, capitol: 30 };
  const seats = Object.fromEntries(Object.keys(rooms).map((s) => [s, core.assign({ v: 2, site: s }).room]));
  const syncAll = () => Promise.all(Object.entries(rooms).map(([s, n]) => core.sync({ v: 2, room: seats[s], site: s, count: n, since: 0, ops: [], hits: [] })));
  await syncAll();
  const before = core.convoy.miles, t0 = clock.t;
  for (let k = 0; k < 600; k++) { clock.t += 3000; await syncAll(); }
  const hours = (clock.t - t0) / 3600e3;
  const want = paceSites.convoyMiles({ siteSec: 45 * hours * 3600 });
  assert.ok(want > 0 || TUNE.convoyMilesPerSiteHour === 0);
  assert.ok(Math.abs(core.convoy.miles - before - want) < 1e-6, `${core.convoy.miles - before} vs ${want}`);
});

test('real m3 dug at the senator sites add convoyMilesPerM3 each', async () => {
  const { core, clock } = await boot();
  await core.control({ pile: { 'fetterman-pa': { fixed: 1 } } });
  const rt = core.piles.get('fetterman-pa');
  const a = core.assign({ v: 2, site: 'pa' });
  await core.sync({ v: 2, room: a.room, site: 'pa', count: 1, since: 0, ops: [], hits: [] });
  const before = core.convoy.miles, left0 = rt.grid.left, t0 = clock.t;
  clock.t += 1000;
  const r = await core.sync({ v: 2, room: a.room, site: 'pa', count: 1, since: 0, ops: [[3, 15, 1.6, 0.5, 0], [0, 12, 1.6, 0.5, 0]], hits: [] });
  assert.ok(r.vols[0] > 0);
  clock.t += 1000;
  await core.sync({ v: 2, room: a.room, site: 'pa', count: 1, since: 0, ops: [], hits: [] });
  const moved = left0 - rt.grid.left;
  assert.ok(moved > 0);
  const want = paceSites.convoyMiles({ siteSec: (clock.t - t0) / 1000, m3: moved });
  assert.ok(Math.abs(core.convoy.miles - before - want) < 1e-9, `${core.convoy.miles - before} vs ${want}`);
});

test('miles past a stop carry over to the next leg, also after parking', async () => {
  const { core } = await boot();
  await core.control({ openMax: 5 });
  await core.control({ convoy: { miles: siteById.get('az').miles + 10 } });
  assert.equal(st(core, 'az'), 'open');
  assert.equal(convoyOf(core).to, 'ct');
  assert.equal(core.convoy.miles, 10);
  // parked: it keeps counting, and the excess carries when the slot frees
  await core.control({ openMax: 4 });
  await core.control({ convoy: { miles: siteById.get('ct').miles + 7 } });
  assert.equal(convoyOf(core).parked, true); assert.equal(st(core, 'ct'), 'sealed');
  await core.control({ openMax: 5 });
  assert.equal(st(core, 'ct'), 'open');
  assert.equal(core.convoy.miles, 7);
  assert.ok(convoyOf(core).to !== 'ct');
});

test('an admin aim with bad miles is still taken and written at once', async () => {
  const { core, storage, clock } = await boot();
  tickSites(core, clock.t);
  assert.equal(convoyOf(core).to, 'az');
  const r = await core.control({ convoy: { to: 'ct', miles: -1 } });
  assert.equal(r.convoy.to, 'ct');
  assert.equal(storage.data.get('convoy').to, 'ct');
  assert.equal(await core.control({ convoy: { miles: -1 } }).then((x) => x.convoy.to), 'ct', 'bad miles alone: no change');
});

test('m (the map) carries open-site pile rows only, and drops a site that closes', async () => {
  const { core, clock } = await boot();
  const w = (id) => core.piles.get(id).w;
  let m = core.map(clock.t);
  assert.deepEqual(m.piles.map((r) => r[0]).sort(), [w('schumer-ny'), w('fetterman-pa'), w('cortezmasto-nv')].sort());
  assert.equal(m.sites.length, SITES.length);
  assert.ok('convoy' in m && 'openMax' in m && 'season' in m);
  await core.control({ site: { nv: 'closed' } });
  m = core.map(clock.t);
  assert.ok(!m.piles.some((r) => r[0] === w('cortezmasto-nv')));
  assert.equal(m.sites.find((r) => r[0] === 'nv')[1], 'closed');
});

test('season: over after its end, noted in the news once', async () => {
  const { core, clock } = await boot();
  const ends = Date.parse(CFG.season.ends);
  assert.equal(seasonOf(core, clock.t).over, false);
  clock.t = ends + 1000;
  tickSites(core, clock.t); tickSites(core, clock.t + 1000);
  assert.equal(seasonOf(core, clock.t).over, true);
  assert.deepEqual(news(core, 'season'), [`${CFG.season.n}:over`]);
  // goals the World can count
  const goals = CFG.season.goals;
  try {
    CFG.season.goals = [{ id: 'g1', kind: 'sites', need: 3 }, { id: 'g2', kind: 'tot', need: 1e12 }];
    const s = seasonOf(core, clock.t);
    assert.deepEqual(s.goals.map((g) => [g.id, g.done]), [['g1', true], ['g2', false]]);
  } finally { CFG.season.goals = goals; }
});
