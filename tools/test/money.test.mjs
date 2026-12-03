// F0: money to dirt, layers and deliveries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REF_USD, LMAX, sizeFor, lFor, quartersIn, deliveryFor } from '../../shared/money.js';
import { PILES, DUES, dueMs, sizeOf, lOf, gridOf, layersFor, deliveriesFor } from '../../shared/piles.js';
import { CFG } from '../../shared/config.js';
import { TUNE } from '../../shared/tune.js';
import { DirtGrid } from '../../shared/grid.js';

test('sizeFor: square root of big money over REF_USD, never below 1', () => {
  assert.equal(REF_USD, 1_500_000);
  assert.ok(Math.abs(sizeFor(29234027) - 4.41) < 0.01, `Schumer ${sizeFor(29234027)}`);
  assert.ok(Math.abs(sizeFor(2144310) - 1.2) < 0.01, `Schatz ${sizeFor(2144310)}`);
  assert.equal(sizeFor(0), 1); assert.equal(sizeFor(-5), 1); assert.equal(sizeFor(undefined), 1); assert.equal(sizeFor(REF_USD), 1);
  assert.equal(sizeFor(4 * REF_USD), 2);
  assert.equal(sizeOf(PILES.find((p) => p.id === 'schumer-ny')), sizeFor(29234027));
  assert.equal(sizeOf({ size: 3, money: { usd: 1 } }), 3);
});

test('lOf: cube root of size, capped at LMAX = 1.7', () => {
  assert.equal(LMAX, 1.7);
  assert.ok(Math.abs(lOf(sizeFor(29234027)) - 1.64) < 0.005);
  assert.equal(lOf(1), 1);
  assert.equal(lOf(1.7 ** 3), 1.7);
  assert.equal(lOf(5), 1.7); assert.equal(lOf(100), 1.7); assert.equal(lOf(1e9), 1.7);
  assert.equal(lFor(8), 1.7);
  assert.equal(lOf(0.125), 0.5);   // plain cube root below 1 too (spec §2.1); sizeFor never returns < 1
  assert.equal(gridOf(LMAX).cells, 81);
  for (const p of PILES) assert.ok(lOf(sizeOf(p)) <= LMAX);
});

test('quartersIn reads money windows', () => {
  assert.equal(quartersIn('2017-22'), 24);
  assert.equal(quartersIn('2021-22'), 8);
  assert.equal(quartersIn('2026'), 4);
  assert.equal(quartersIn('2019-2024'), 24);
  assert.equal(quartersIn(undefined), 24);
});

test('layers: DUES between opening and primary, time-proportional slices to layerTop, final at the primary to doneAt', () => {
  const p = PILES.find((x) => x.id === 'schumer-ny'), opened = Date.parse('2026-12-20T00:00:00Z');
  const L = layersFor(p, opened);
  const primary = Date.parse(p.primary);
  assert.equal(L.at(-1).dueMs, primary); assert.equal(L.at(-1).to, CFG.dirt.doneAt); assert.equal(L.at(-1).final, true);
  const mids = L.slice(0, -1);
  assert.equal(mids.length, DUES.map(dueMs).filter((t) => t > opened && t < primary).length);
  // time slices: each filing date sits at doneAt x (days since opening / days to the primary), never above layerTop,
  // so each layer's share of the pile is in proportion to the days it covers
  for (const l of mids) assert.ok(Math.abs(l.to - Math.min(TUNE.layerTop, CFG.dirt.doneAt * (l.dueMs - opened) / (primary - opened))) < 1e-12);
  const share = (i) => (L[i].to - (i ? L[i - 1].to : 0)) / (L[i].dueMs - (i ? L[i - 1].dueMs : opened));
  for (let i = 1; i < L.length; i++) assert.ok(Math.abs(share(i) / share(0) - 1) < 1e-9, `layer ${i} slice per day`);
  assert.ok(mids.at(-1).to <= TUNE.layerTop);
  for (let i = 1; i < L.length; i++) { assert.ok(L[i].dueMs > L[i - 1].dueMs); assert.ok(L[i].to > L[i - 1].to); }
  // opened later: fewer layers; paused: due dates move later, the primary does not
  assert.ok(layersFor(p, Date.parse('2027-05-01')).length < L.length);
  const paused = layersFor(p, opened, 10 * 864e5);
  paused.slice(0, -1).forEach((l, i) => assert.equal(l.dueMs, Math.min(primary, mids[i].dueMs + 10 * 864e5)));
  assert.equal(paused.at(-1).dueMs, primary);
});

test('deliveries are monotonic: in date order, positive, adding up, bigger money bigger dirt', () => {
  const opened = Date.parse('2026-12-10T00:00:00Z');
  for (const p of PILES.filter((x) => x.money)) {
    const vol0 = new DirtGrid({ ...p, L: lOf(sizeOf(p)) }).total;
    const d = deliveriesFor(p, vol0, opened);
    const primary = Date.parse(p.primary);
    assert.equal(d.length, DUES.map(dueMs).filter((t) => t > opened && t < primary).length, p.id);
    let sum = 0, prevAt = -Infinity;
    for (const [at, vol] of d) {
      assert.ok(at > prevAt, `${p.id} dates increase`); prevAt = at;
      assert.ok(vol > 0 && vol < vol0 * 0.2, `${p.id} delivery ${vol} of ${vol0}`);
      const next = sum + vol; assert.ok(next > sum); sum = next;
    }
    // later quarters add a little less (square root), never more
    for (let i = 1; i < d.length; i++) assert.ok(d[i][1] <= d[i - 1][1] + 1e-9);
  }
  const rich = { money: { usd: 20e6, window: '2017-22' } }, poor = { money: { usd: 5e6, window: '2017-22' } };
  assert.ok(deliveryFor(rich, 5e4 * sizeFor(20e6)) > deliveryFor(poor, 5e4 * sizeFor(5e6)));   // a bigger pile takes bigger deliveries
  assert.ok(deliveryFor(rich, 2e5) > deliveryFor(rich, 1e5));
  assert.equal(deliveryFor({}, 1e5), 0);
  assert.equal(deliveryFor(rich, 0), 0);
});

test('dueMs: every DUES date falls due at 12:00 New York time, in EST and in EDT', () => {
  const ny = (t) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(t);
  const days = [...DUES, '2027-03-13', '2027-03-14', '2027-11-06', '2027-11-07', '2028-03-11', '2028-03-12', '2028-11-04', '2028-11-05'];
  for (const d of days) {
    const [y, m, dd] = d.split('-');
    assert.equal(ny(dueMs(d)), `${m}/${dd}/${y}, 12:00`, d);
  }
});
