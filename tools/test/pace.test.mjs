// S3: layers and quota pacing (shared/pace.js), the calibration file, the proposed ladder, and simweek.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { CFG, digMul, tierFor, starsFor, rankFor } from '../../shared/config.js';
import * as pace from '../../shared/pace.js';
import { ST } from '../../shared/proto.js';
import { TUNE } from '../../shared/tune.js';
import { PILES, layersFor, deliveriesFor, dueMs, DUES } from '../../shared/piles.js';
import { NEEDS, NEXT_NEEDS, NEEDS_PROPOSED, tierOf, tierOfProposed } from '../../shared/ladder.js';

const DAY = 86400e3, D = CFG.dirt;
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const C = { ...CFG.pace, ...CFG.kinds.person };
const schumer = PILES.find((p) => p.id === 'schumer-ny');
const OPEN = Date.parse('2026-12-20T17:00:00Z');
const VOL = 200000;
// a quota pile at its site, opened at OPEN, `share` of it dug
const pile = (share = 0, extra = {}) => {
  const layers = layersFor(schumer, OPEN);
  return { w: schumer.w, kind: 'person', total: VOL, left: VOL * (1 - share), vol0: VOL, openedAt: OPEN, lastTick: OPEN, layers, deliveries: deliveriesFor(schumer, VOL, OPEN), ...extra };
};
const L = layersFor(schumer, OPEN), PRIMARY = Date.parse(schumer.primary);

test('tick keeps the fixed shape in every mode', () => {
  for (const mode of ['quota', 'layers']) {
    const r = pace.tick(mode, pile(0.01), C, OPEN + DAY);
    for (const k of ['st', 'mul', 'k', 'deliver', 'layerDue', 'missed']) assert.ok(k in r, `${mode} ${k}`);
    assert.ok(Array.isArray(r.deliver));
  }
  const d = pace.tick('deadline', { total: VOL, left: VOL, since: OPEN, base: 0, deadline: OPEN + 7 * DAY, state: 'play', fixed: null, q: 0.01, diggers: 1 }, CFG.kinds.event, OPEN + DAY);
  assert.deepEqual(Object.keys(d).sort(), ['deliver', 'k', 'layerDue', 'missed', 'mul', 'st'].sort());
});

test('quota: a fixed q per shovel-second, not shared by the crowd; sealed before the site opens', () => {
  const r = pace.tick('quota', pile(0.01), C, OPEN + DAY);
  assert.equal(r.st, ST.open);
  assert.equal(r.mul, digMul(TUNE.quotaQ, 0, [C.min, C.max, C.boost]));
  assert.equal(pace.quota.q(C), TUNE.quotaQ);
  assert.equal(pace.quota.q({ ...C, q: 0.5 }), 0.5);
  // a crowd does not change it
  const t = pace.tuneFor('quota', { ...pile(), diggers: 0, q: 0 }, C, { lastTune: OPEN, work: 1e6 }, OPEN + 10e3, false);
  assert.equal(t.q, TUNE.quotaQ);
  const sealed = pace.tick('quota', pile(0, { openedAt: null, layers: undefined }), C, OPEN + DAY);
  assert.equal(sealed.st, ST.sealed); assert.equal(sealed.mul, 0);
  assert.equal(pace.tick('quota', pile(0, { openedAt: null, st: ST.sealed }), C, OPEN + DAY).st, ST.sealed);
  // a stored st of sealed from before the site opened never keeps an opened pile sealed
  assert.equal(pace.tick('quota', pile(0.01, { st: ST.sealed }), C, OPEN + DAY).st, ST.open);
  // gate and s ride along without changing the six enumerable keys
  assert.deepEqual(Object.keys(r).sort(), ['deliver', 'k', 'layerDue', 'missed', 'mul', 'st']);
  assert.equal(typeof r.gate, 'number'); assert.equal(typeof r.s, 'object');
});

test('quota, measured through tick: shovel-seconds grow with volume (3x dirt, 3x work), not with the crowd or the pile', async () => {
  const { shovelSeconds } = await import('../simweek.mjs');
  const near = (a, b) => assert.ok(Math.abs(a / b - 1) < 0.01, `${a} vs ${b}`);
  for (const tier of [0, 6]) {
    const one = shovelSeconds(VOL, { tier });
    assert.ok(Number.isFinite(one) && one > 0);
    near(shovelSeconds(3 * VOL, { tier }), 3 * one);
    near(shovelSeconds(VOL, { tier, crowd: 4 }), one);
  }
  // tier 0 removes q real m3 a shovel-second, so the work is volume / q
  near(shovelSeconds(VOL), VOL * D.doneAt / TUNE.quotaQ);
});

test('a pile clamped to doneAt by subtraction (an ulp short) still counts as dug', () => {
  const total = 59423, left = total - (total - total * (1 - D.doneAt)) * (1 - 1e-15);
  assert.ok(pace.doneOf({ total, left }));
  assert.ok(!pace.doneOf({ total, left: total * (1 - D.doneAt) + 1 }));
});

test('gates: a layer cannot be dug past its target before its date; then it rests; the next layer opens on the date', () => {
  const at = L[0].dueMs - DAY, C = { ...CFG.pace, ...CFG.kinds.person, aheadMul: 0 };   // resting gates (no digging ahead)
  const r = pace.tick('quota', pile(L[0].to), C, at);
  assert.equal(r.st, ST.rest); assert.equal(r.mul, 0); assert.equal(r.k, 0);
  assert.equal(r.gate, L[0].to);
  const after = pace.tick('quota', pile(L[0].to, { lastTick: at }), C, L[0].dueMs + 1000);
  assert.equal(after.k, 1); assert.equal(after.missed, 0); assert.equal(after.st, ST.open); assert.ok(after.mul > 0);
  assert.equal(after.gate, L[1].to);
  assert.equal(after.s.kAt, L[0].dueMs);
});

test('dig ahead: a met layer is dug on into the next at aheadMul of the rate, up to the next gate, then rests', () => {
  const at = L[0].dueMs - DAY, base = digMul(TUNE.quotaQ, 0, [C.min, C.max, C.boost]);
  assert.ok(TUNE.aheadMul > 0 && TUNE.aheadMul < 1);
  const full = pace.tick('quota', pile(L[0].to / 2), C, at);
  assert.equal(full.st, ST.open); assert.equal(full.f, 1); assert.equal(full.mul, base); assert.equal(full.gate, L[0].to);
  const ahead = pace.tick('quota', pile(L[0].to), C, at);
  assert.equal(ahead.st, ST.open); assert.equal(ahead.k, 0); assert.equal(ahead.f, TUNE.aheadMul);
  assert.equal(ahead.mul, digMul(TUNE.quotaQ * TUNE.aheadMul, 0, [C.min, C.max, C.boost]));
  assert.ok(Math.abs(ahead.mul / base - TUNE.aheadMul) < 1e-9, 'a bite ahead is worth aheadMul of a normal bite');
  assert.equal(ahead.gate, L[1].to);
  assert.deepEqual(Object.keys(ahead).sort(), ['deliver', 'k', 'layerDue', 'missed', 'mul', 'st']);
  // at the next layer's target it rests until the date; it never counts the next layer as met early
  const rest = pace.tick('quota', pile(L[1].to), C, at);
  assert.equal(rest.st, ST.rest); assert.equal(rest.mul, 0); assert.equal(rest.f, 0); assert.equal(rest.k, 0);
  // the last ordinary layer digs ahead only to the final hold
  const k = L.length - 2, last = pace.tick('quota', pile(L[k].to, { k, kAt: L[k - 1].dueMs, lastTick: L[k].dueMs - 2 * DAY }), C, L[k].dueMs - DAY);
  assert.equal(last.f, TUNE.aheadMul); assert.ok(Math.abs(last.gate - (D.doneAt - TUNE.finalHold)) < 1e-12);
  // events never dig ahead (their layers are the cloture preset's own clock)
  const ev = pace.tick('quota', { ...pile(L[0].to), kind: 'event' }, C, at);
  assert.equal(ev.st, ST.rest); assert.equal(ev.mul, 0);
  // 'layers' mode never digs ahead: its tuner gives q 0 once layer k is met, so the pile rests (st 2, mul 0)
  const lm = pace.tick('layers', { ...pile(L[0].to), q: 0 }, C, at);
  assert.equal(lm.st, ST.rest); assert.equal(lm.mul, 0); assert.equal(lm.f, 0);
});

test('sites: openMax follows the week-long average crowd; the convoy moves with people at the sites', () => {
  const H = 3600e3;
  // the daily wave simweek uses (peak 9pm Eastern), sampled every 5 minutes for `days`
  const run = (avg, days) => {
    // seeded from 0, as worker/world/sites.js seeds it (a null seed would start at the first sample, the evening peak)
    let a = 0, most = TUNE.openMax, at = null;
    for (let t = 0; t < days * DAY; t += 300e3) {
      const hourET = ((t / H - 5) % 24 + 24) % 24, online = avg * (1 + 0.75 * Math.cos(2 * Math.PI * (hourET - 21) / 24));
      a = pace.sites.crowdAvg(a, online, 300e3);
      const m = pace.sites.openMax(a);
      if (m > most && at == null) at = t / DAY;
      most = Math.max(most, m);
    }
    return { most, at, a };
  };
  const r15 = run(15, 120), r40 = run(40, 120), r60 = run(60, 40);
  assert.equal(r15.most, TUNE.openMax, '15 online never raises openMax');
  assert.equal(r40.most, TUNE.openMax, '40 online never raises openMax');
  assert.equal(r60.most, TUNE.openMax + 1, '60 online raises it by one');
  assert.ok(r60.at != null && r60.at > 7 && r60.at < 21, `60 online raises it after 1 to 3 weeks of sustain (day ${r60.at})`);
  assert.equal(pace.sites.openMax(1e6), TUNE.openMaxCap);
  assert.equal(pace.sites.crowdAvg(null, 7, 1e3), 7);
  // 60 online, 75% of them at the sites, all day: the first leg (Arizona) takes 3 to 4 weeks; 15 online about 4x that
  const perDay = (avg) => pace.sites.convoyMiles({ siteSec: avg * (1 - TUNE.hubShare) * DAY / 1000 });
  const az = 2300, d60 = az / perDay(60), d15 = az / perDay(15);
  assert.ok(d60 >= 21 && d60 <= 30, `crowd 60: ${d60.toFixed(1)} days`);
  assert.ok(Math.abs(d15 / d60 - 4) < 1e-9);
  assert.equal(pace.sites.convoyMiles({}), 0);
});

test('k-primary: the final layer is held short of done until the primary; st 4 only after it', () => {
  const k = L.length - 1, before = PRIMARY - DAY;
  // everything but the final hold dug, a day before the primary
  const held = pace.tick('quota', pile(D.doneAt - TUNE.finalHold, { k, kAt: L[k - 1].dueMs, lastTick: before - 1000 }), C, before);
  assert.equal(held.st, ST.final); assert.equal(held.mul, 0);
  assert.ok(Math.abs(held.gate - (D.doneAt - TUNE.finalHold)) < 1e-12);
  // the World clamps digs at the gate, so the pile cannot get past it before the primary
  // after the primary the hold lifts
  const open = pace.tick('quota', pile(D.doneAt - TUNE.finalHold, { k, kAt: L[k - 1].dueMs, lastTick: PRIMARY }), C, PRIMARY + 1000);
  assert.equal(open.st, ST.open); assert.ok(open.mul > 0); assert.equal(open.gate, D.doneAt);
  const dug = pace.tick('quota', pile(D.doneAt, { k, kAt: L[k - 1].dueMs, lastTick: PRIMARY }), C, PRIMARY + 2000);
  assert.equal(dug.st, ST.dug);
});

test('k-primary, driven: a crowd far too big for the pile still only reaches st 4 after the primary', () => {
  let p = pile(0), st4 = null;
  const step = 6 * 3600e3, rate = VOL;   // would dig the whole pile in one step without gates
  for (let t = OPEN + step; t < PRIMARY + 10 * DAY; t += step) {
    const r = pace.tick('quota', p, C, t);
    Object.assign(p, r.s);
    for (const d of r.deliver) p.left = Math.min(p.total, p.left + d.vol);
    if (r.st === ST.dug) { st4 = t; break; }
    if (r.mul > 0) p.left = Math.max(p.total * (1 - r.gate), p.left - rate);
    assert.ok(pace.progressOf(p) <= r.gate + 1e-12);
  }
  assert.ok(st4 != null, 'dug in the end');
  assert.ok(st4 > PRIMARY, `st 4 at ${new Date(st4).toISOString()}, primary ${schumer.primary}`);
});

test('missed layers: counted (and add dirt to the next delivery) only if the site was open >= missMinDays of it', () => {
  const due = L[0].dueMs;
  const opened = (d) => { const o = due - d * DAY, layers = layersFor(schumer, o); return pile(0, { openedAt: o, lastTick: due - 1000, layers, deliveries: deliveriesFor(schumer, VOL, o) }); };
  const short = pace.tick('quota', opened(TUNE.missMinDays - 0.5), C, due + 1000);
  assert.equal(short.missed, 1); assert.equal(short.s.pend, 0);
  assert.equal(short.deliver.filter((d) => d.why === 'missed').length, 0);
  const long = pace.tick('quota', opened(TUNE.missMinDays + 0.5), C, due + 1000);
  assert.equal(long.missed, 1);
  // the layer's date is a filing date, so the miss rides on that very delivery
  const miss = long.deliver.find((d) => d.why === 'missed'), del = long.deliver.find((d) => d.why === 'delivery');
  assert.ok(del && del.vol > 0 && del.at === dueMs(DUES[0]));
  assert.ok(miss && miss.vol > 0 && miss.w === schumer.w);
  const L0 = layersFor(schumer, due - (TUNE.missMinDays + 0.5) * DAY)[0];   // that pile's own first layer (time slices)
  assert.equal(miss.vol, Math.min(TUNE.missCap * VOL, TUNE.missFrac * L0.to * VOL));
  assert.equal(long.s.pend, 0);
  // a layer that was met is never missed
  const met = pace.tick('quota', { ...opened(30), left: VOL * (1 - L[0].to) }, C, due + 1000);
  assert.equal(met.missed, 0);
});

test('deliveries fall once each, on their dates, only while the site is open', () => {
  const at = dueMs(DUES[0]);
  const r = pace.tick('quota', pile(0.2, { lastTick: at - 1000 }), C, at + 1000);
  assert.equal(r.deliver.filter((d) => d.why === 'delivery').length, 1);
  const again = pace.tick('quota', pile(0.2, { lastTick: at + 1000, k: 1 }), C, at + 2000);
  assert.equal(again.deliver.length, 0);
  const closed = pace.tick('quota', pile(0.2, { lastTick: at - 1000, siteOpen: false }), C, at + 1000);
  assert.equal(closed.deliver.length, 0); assert.equal(closed.mul, 0);
});

test('pause: layer dates move by the time the site was not open; k never goes back', () => {
  // closed for 10 days: pausedMs grows by exactly that
  let p = pile(0.01, { rec: schumer, layers: undefined, lastTick: OPEN + DAY });
  const r1 = pace.tick('quota', { ...p, siteOpen: false }, C, OPEN + 11 * DAY);
  assert.equal(r1.s.pausedMs, 10 * DAY);
  Object.assign(p, r1.s);
  const r2 = pace.tick('quota', p, C, OPEN + 12 * DAY);
  assert.equal(r2.layerDue, Math.min(PRIMARY, L[0].dueMs + 10 * DAY));
  // a pause after layer 0 is over cannot reopen it
  const q = pile(L[0].to + 0.01, { rec: schumer, layers: undefined, k: 1, kAt: L[0].dueMs, lastTick: L[0].dueMs + DAY, pausedMs: 30 * DAY });
  const r3 = pace.tick('quota', q, C, L[0].dueMs + 2 * DAY);
  assert.equal(r3.k, 1);
  // a pause moves the layer's date, so the open days in it are what counts: opened 5 days before the date and closed
  // for 3 of them, the layer still had only 5 open days when its (moved) date came: missed, not counted
  const opened = L[0].dueMs - 5 * DAY;
  const z = { w: 2, kind: 'person', total: VOL, left: VOL, vol0: VOL, rec: schumer, openedAt: opened, lastTick: opened + DAY, deliveries: [] };
  const c1 = pace.tick('quota', { ...z, siteOpen: false }, C, opened + 4 * DAY);
  assert.equal(c1.s.pausedMs, 3 * DAY);
  const due = layersFor(schumer, opened, c1.s.pausedMs)[0].dueMs;
  assert.equal(due, L[0].dueMs + 3 * DAY);
  const c2 = pace.tick('quota', { ...z, ...c1.s }, C, due - 1000);
  assert.equal(c2.missed, 0, 'not due yet: the date moved');
  const c3 = pace.tick('quota', { ...z, ...c2.s }, C, due + 1000);
  assert.equal(c3.missed, 1); assert.equal(c3.s.pend, 0);
});

test('pause: a counted miss that falls due after the last delivery date is delivered at once, never lost', () => {
  const fet = PILES.find((p) => p.id === 'fetterman-pa'), paused = 5 * DAY;
  const list = layersFor(fet, OPEN, paused), dels = deliveriesFor(fet, VOL, OPEN), k = list.length - 2;
  const lastDel = dels.at(-1)[0], due = list[k].dueMs;
  assert.ok(due > lastDel && due < Date.parse(fet.primary), 'the pause moved the last layer past the last delivery');
  const p = { w: fet.w, kind: 'person', total: VOL, left: VOL * (1 - list[k - 1].to), vol0: VOL, rec: fet, openedAt: OPEN, pausedMs: paused,
    k, kAt: list[k - 1].dueMs, kPaused: paused, lastTick: due - 1000, deliveries: dels };
  const r = pace.tick('quota', p, C, due + 1000);
  assert.equal(r.missed, 1);
  const miss = r.deliver.filter((d) => d.why === 'missed');
  assert.equal(miss.length, 1); assert.ok(miss[0].vol > 0); assert.equal(miss[0].at, due + 1000);
  assert.equal(r.s.pend, 0);
  // and a pend carried in from an earlier tick with no date left is delivered too
  const r2 = pace.tick('quota', { ...p, k: k + 1, kAt: due, pend: 1234, lastTick: due + 1000 }, C, due + 2000);
  assert.deepEqual(r2.deliver.map((d) => [d.why, d.vol]), [['missed', 1234]]);
});

test('ways out override pacing; changed keeps pacing', () => {
  assert.deepEqual([pace.tick('quota', pile(0.1, { st: ST.in }), C, OPEN + DAY)].map((r) => [r.st, r.mul]), [[ST.in, 0]]);
  const out = pace.tick('quota', pile(0.1, { st: ST.out }), C, OPEN + DAY);
  assert.equal(out.st, ST.out); assert.equal(out.mul, CFG.pace.superRate);
  const ch = pace.tick('quota', pile(0.01, { st: ST.changed }), C, OPEN + DAY);
  assert.equal(ch.st, ST.changed); assert.ok(ch.mul > 0);
  assert.equal(pace.tick('quota', pile(0.1, { st: ST.archived }), C, OPEN + DAY).mul, 0);
});

test('layers mode: deadline maths aimed at the layer in force; tuneFor(deadline) is tune()', () => {
  const ev = { ...CFG.pace, ...CFG.kinds.event };
  const p = { ...pile(0.01), kind: 'event', diggers: 4, q: 0, k: 0, kAt: OPEN };
  const q = pace.layers.q(p, ev, OPEN + DAY);
  assert.ok(q > 0 && Number.isFinite(q));
  // further behind = more speed allowed
  assert.ok(pace.layers.speed({ ...p, left: VOL }, ev, OPEN + 20 * DAY, L[0], OPEN, 0) > pace.layers.speed({ ...p, left: VOL * (1 - L[0].to * 0.5) }, ev, OPEN + 20 * DAY, L[0], OPEN, 0));
  assert.ok(q <= pace.layers.most(p, ev, L[0], OPEN, 0));
  const t = pace.tuneFor('layers', p, ev, { lastTune: OPEN, work: 40 }, OPEN + 10e3, false);
  assert.equal(t.diggers, 4); assert.ok(t.q > 0);
  const r = pace.tick('layers', { ...p, q: t.q }, ev, OPEN + DAY);
  assert.equal(r.mul, digMul(t.q, 0, [ev.min, ev.max, ev.boost]));
  // events have no final hold: a 3-layer event can be finished at its last layer's target before its date
  const ev3 = [{ dueMs: OPEN + DAY, to: 0.3 }, { dueMs: OPEN + 2 * DAY, to: 0.6 }, { dueMs: OPEN + 30 * 3600e3 + 2 * DAY, to: D.doneAt, final: true }];
  const e = pace.tick('layers', { w: 32768, kind: 'event', total: VOL, left: VOL * 0.02, openedAt: OPEN, lastTick: OPEN + 2 * DAY, k: 2, layers: ev3, deliveries: [], q: 0.01 }, ev, OPEN + 2 * DAY + 1000);
  assert.equal(e.st, ST.dug);
  const e2 = pace.tick('layers', { w: 32768, kind: 'event', total: VOL, left: VOL * 0.035, openedAt: OPEN, lastTick: OPEN + 2 * DAY, k: 2, layers: ev3, deliveries: [], q: 0.01 }, ev, OPEN + 2 * DAY + 1000);
  assert.equal(e2.st, ST.open); assert.ok(e2.mul > 0); assert.equal(e2.gate, D.doneAt);
  const dp = { total: VOL, left: VOL / 2, since: OPEN, base: 0, deadline: OPEN + 7 * DAY, state: 'play', fixed: null, q: 0.01, diggers: 2 };
  assert.deepEqual(pace.tuneFor('deadline', dp, ev, { lastTune: OPEN, work: 20 }, OPEN + 10e3, false), pace.tune(dp, ev, { lastTune: OPEN, work: 20 }, OPEN + 10e3, false));
});

test('tune.js: every calibration key the other packages read is there and sane', () => {
  for (const k of ['quotaQ', 'deliveryFrac', 'missMinDays', 'missFrac', 'missCap', 'layerTop', 'finalHold', 'openMax', 'openMaxCap', 'perOpen',
    'convoyMilesPerM3', 'convoyMilesPerSiteHour', 'sustainDays', 'aheadMul', 'awayDays', 'awayMul', 'awayMin', 'homeMul', 'boostCap', 'onrampTier', 'onrampMin', 'refAvg', 'hubShare', 'quietMul', 'busyMul']) assert.ok(k in TUNE, k);
  assert.ok(TUNE.quotaQ > 0 && TUNE.quotaQ < 1);
  assert.ok(TUNE.layerTop < D.doneAt - TUNE.finalHold);
  // no tier the game has hits the clamp at the solved q
  CFG.tools.forEach((_, t) => { const raw = TUNE.quotaQ * (CFG.pace.boost ** t) * CFG.tools[t].period / (Math.PI * CFG.tools[t].r ** 2 * CFG.tools[t].depth / 2); assert.ok(raw > CFG.pace.min && raw < CFG.pace.max, `tier ${t}`); });
});

test('ladder: tiers 0-9 unchanged; proposed 10-12 climb; nobody in the tiers fixture is above 11', async () => {
  assert.equal(NEEDS[0], 0);
  assert.equal(NEXT_NEEDS.length, 3);
  for (let i = 1; i < NEEDS_PROPOSED.length; i++) assert.ok(NEEDS_PROPOSED[i] > NEEDS_PROPOSED[i - 1]);
  for (const d of [0, 50, 100, 699, 700, 2400, 9e3, 31e3, 78e3, 19e4, 49e4, 1.6e6, NEXT_NEEDS[0] - 1]) assert.equal(tierOfProposed(d), tierOf(d));
  NEXT_NEEDS.forEach((n, i) => assert.equal(tierOfProposed(n), 10 + i));
  const fx = JSON.parse((await import('node:fs')).readFileSync(new URL('../fixtures/tiers.json', import.meta.url), 'utf8'));
  assert.ok(tierOfProposed(Math.max(...fx.top)) <= 11);
});

test('starsFor / rankFor / tierFor unchanged against the live commit for a sample of existing totals', () => {
  let src;
  try { src = execFileSync('git', ['show', '90df100:shared/config.js'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return; }   // no git history: skip
  const dir = mkdtempSync(join(tmpdir(), 'kd-live-')), f = join(dir, 'config.mjs');
  writeFileSync(f, src);
  return import(pathToFileURL(f).href).then((old) => {
    for (const d of [0, 1, 99, 100, 650, 2400, 8999, 9000, 31000, 77999, 190000, 489999, 1.6e6, 2.5e6, 4e6, 7e6, 11.5e6, 19.9e6, 20e6, 61e6].filter((d) => d < NEEDS[10])) {   // tiers 10-12 (Wave 3 C9) are new above NEEDS[10]
      assert.equal(tierFor(d), old.tierFor(d), `tier ${d}`);
      assert.equal(starsFor(d), old.starsFor(d), `stars ${d}`);
      assert.equal(rankFor(tierFor(d), starsFor(d)), old.rankFor(old.tierFor(d), old.starsFor(d)), `rank ${d}`);
    }
  }).finally(() => rmSync(dir, { recursive: true, force: true }));
});

test('simweek --legacy --avg 25 still frees both men (project note: 3+ online frees both)', () => {
  const out = execFileSync(process.execPath, ['tools/simweek.mjs', '--legacy', '--avg', '25', '--every', '30'], { cwd: ROOT, encoding: 'utf8' });
  assert.match(out, /CHUCK: DUG OUT on day 18\.\d/);
  assert.match(out, /HAKEEM: DUG OUT on day 5\.\d/);
});
