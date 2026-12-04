// F0: shared/pace.js deadline mode is today's pacing, number for number. The fixtures were captured from
// worker/world.js at the live commit under a fixed clock (no server): see the fixture's _source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CFG } from '../../shared/config.js';
import { DirtGrid } from '../../shared/grid.js';
import * as pace from '../../shared/pace.js';
import { ST } from '../../shared/proto.js';

const FX = JSON.parse(readFileSync(new URL('./fixtures/pace-legacy.json', import.meta.url), 'utf8'));
const inf = (v) => (v === null ? Infinity : v);   // JSON has no Infinity
const pileOf = (i) => ({ ...i, q: i.q });

test('fixture is for these piles and this pacing', () => {
  assert.deepEqual(FX.totals, CFG.giants.map((g, i) => new DirtGrid(g, i + 1).total));
  assert.deepEqual(FX.pace, CFG.pace);
  assert.ok(FX.cases.length >= 100);
});

test('deadline functions match world.js exactly, case by case', () => {
  for (const { name, input, out } of FX.cases) {
    const p = pileOf(input), c = input.ctl, now = input.now;
    const at = (k) => `${name}: ${k}`;
    assert.equal(pace.remOf(p), out.rem, at('rem'));
    assert.equal(pace.progOf(p), out.prog, at('prog'));
    assert.equal(pace.deadline.need(p, c, now), out.need, at('need'));
    assert.equal(pace.deadline.ahead(p, c, now), out.ahead, at('ahead'));
    assert.equal(pace.deadline.speed(p, c, now), out.speed, at('speed'));
    assert.equal(pace.deadline.most(p, c), inf(out.most), at('most'));
    assert.equal(pace.autoOf(p), out.auto, at('auto'));
    assert.equal(pace.activeOf(p, now), out.active, at('active'));
    out.mul.forEach((m, tier) => assert.equal(pace.mulOf(p, c, tier), m, at(`mul ${tier}`)));
    // the forced tune: same q, and the multipliers that follow from it
    const t = pace.tune(p, c, { lastTune: now, work: 0 }, now, true);
    assert.equal(t.q, out.q, at('q'));
    assert.equal(pace.deadline.q(p, c, now), out.q, at('deadline.q'));
    out.mulAfterTune.forEach((m, tier) => assert.equal(pace.mulOf({ ...p, q: t.q }, c, tier), m, at(`mulAfterTune ${tier}`)));
  }
});

test('the tuner over time matches world.js (digger counts from work, q from speed and most)', () => {
  const S = FX.tuneSeries;
  let state = [0, 1].map(() => ({ lastTune: FX.T0, diggers: 0, q: 0 }));
  for (const step of S.series) {
    const now = step.now;
    [0, 1].forEach((i) => {
      const p = { total: FX.totals[i], left: step.before.left[i], since: S.since[i], base: S.base[i], deadline: S.deadline[i], state: 'play', fixed: null, diggers: state[i].diggers, q: state[i].q };
      assert.equal(state[i].diggers, step.before.diggers[i]);
      const r = pace.tune(p, S.ctl, { lastTune: state[i].lastTune, work: step.before.work[i] }, now, false);
      assert.equal(r.lastTune, step.after.lastTune, `t=${now - FX.T0} pile ${i} lastTune`);
      assert.equal(r.diggers, step.after.diggers[i], `t=${now - FX.T0} pile ${i} diggers`);
      assert.equal(r.work, step.after.work[i], `t=${now - FX.T0} pile ${i} work`);
      assert.equal(r.q, step.after.q[i], `t=${now - FX.T0} pile ${i} q`);
      state[i] = { lastTune: r.lastTune, diggers: r.diggers, q: r.q };
    });
  }
});

test('tick() has the fixed shape in every mode', () => {
  const c = FX.cases[0].input.ctl;
  const p = { ...FX.cases[10].input, w: 0 };
  for (const mode of ['deadline', 'layers', 'quota']) {
    const r = pace.tick(mode, { ...p, layers: [{ dueMs: p.now + 1000, to: 0.5 }, { dueMs: p.now + 5000, to: 0.97, final: true }], deliveries: [[p.now - 10, 123]], lastTick: p.now - 1000 }, c, p.now);
    assert.deepEqual(Object.keys(r).sort(), ['deliver', 'k', 'layerDue', 'missed', 'mul', 'st'], mode);
    assert.ok(Number.isInteger(r.st) && Object.values(ST).includes(r.st), mode);
    assert.ok(Number.isFinite(r.mul) && r.mul > 0, mode);
    assert.ok(Number.isInteger(r.k), mode);
    assert.ok(Array.isArray(r.deliver), mode);
    for (const d of r.deliver) assert.deepEqual(Object.keys(d).sort(), ['at', 'vol', 'w', 'why']);
    assert.equal(typeof r.missed, 'number', mode);
  }
  // deadline mode: the shovel multiplier is world.js mul(i, 0), the schedule ends at finishAt
  for (const { input, out } of FX.cases) {
    const r = pace.tick('deadline', input, input.ctl, input.now);
    assert.equal(r.mul, out.mul[0]);
    assert.equal(r.layerDue, pace.finishAt(input.deadline, input.since, input.ctl.finishBy));
    assert.equal(r.st === ST.open, out.active && input.state === 'play');
  }
});

test('the sudden-crowd halving matches world.js sync', () => {
  const p = { state: 'play', fixed: null, diggers: 4, q: 0.02 };
  assert.deepEqual(pace.surge(p, 2 * 4 * CFG.pace.tuneSec + 3), { diggers: 4, q: 0.02 });
  assert.deepEqual(pace.surge(p, 2 * 4 * CFG.pace.tuneSec + 3.01), { diggers: 8, q: 0.01 });
  assert.deepEqual(pace.surge({ ...p, fixed: 1 }, 1e9), { diggers: 4, q: 0.02 });
  assert.equal(pace.workOf(0, 1, 1, 1.6), CFG.tools[0].period * Math.min(1, 1 / 1 / (Math.PI * 1.6 * 1.6 * CFG.tools[0].depth / 2)));
});
