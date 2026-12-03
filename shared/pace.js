// Pacing as pure functions (BUILD-SPEC §1 "Pacing"), shared by worker/world/* and tools/simweek.mjs.
//
// A pile's state `p` and the settings `c` it is paced with:
//   p = { total, left, since, base, deadline, state: 'play'|'in'|'out', fixed: number|null, q, diggers, ... }
//   c = { min, max, burst, target, lead, boost, finishBy }       (CFG.pace defaults, CFG.kinds overrides, admin)
// total/left: m3 (new DirtGrid(def).total and what is left); since/deadline/now: ms; base: share gone at `since`.
//
// Modes:
//   deadline  today's maths, exactly as worker/world.js:170-214 at the live commit (vote piles, and the legacy pair).
//             tools/test/pace-legacy.test.mjs checks every function against fixtures captured from world.js itself.
//   layers    STUB (S3): a deadline per layer.
//   quota     STUB (S3): a fixed q per shovel-second, gated by layers.
//
// tick(mode, p, c, now) has a fixed return shape for every mode:
//   { st, mul, k, deliver: [{ w, vol, at, why }], layerDue, missed }
//   st: pile state code (proto.js ST); mul: what one shovel bite is worth right now (tier 0); k: current layer index;
//   deliver: dirt to put back on (deliveries, missed layers); layerDue: ms the current layer (or schedule) ends;
//   missed: layers counted as missed by this tick.
import { CFG, digMul } from './config.js';
import { ST } from './proto.js';
import { TUNE } from './tune.js';

const P = CFG.pace, D = CFG.dirt;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---- shared by every mode
// Diggable m3 left: everything above the last (1 - doneAt) share, which never has to go.
export const remOf = (p) => Math.max(0, p.left - p.total * (1 - D.doneAt));
// How much of the diggable pile is gone, 0 to 1.
export const progOf = (p) => 1 - remOf(p) / (p.total * D.doneAt);
// The grid's own progress (share of the whole pile), as DirtGrid.progress.
export const progressOf = (p) => 1 - p.left / p.total;
export const doneOf = (p) => progressOf(p) >= D.doneAt;
// A pile set by hand to a fixed rate, or not playing, is not tuned.
export const autoOf = (p) => p.state === 'play' && p.fixed == null;
// Can it be dug? Not once it is out of the dirt, 'in', or (while its clock runs) past its deadline.
export const activeOf = (p, now) => !doneOf(p) && (p.state === 'out' || (p.state === 'play' && now < p.deadline));
// How many times its normal depth one bite of this tool takes.
export const mulOf = (p, c, tier) => (p.state === 'out' ? P.superRate : p.fixed != null ? p.fixed : digMul(p.q, tier, [c.min, c.max, c.boost]));

// ---- the tuner (world.js tune and the crowd check in sync)
// People digging, from the tool-seconds of work counted over dt seconds.
export const diggersFrom = (work, dt) => work / dt;
// One bite's worth of a person: a full bite is one tool cycle; one that found half the dirt is half a person.
export const workOf = (tier, v, rate, r) => { const t = CFG.tools[tier]; return t.period * Math.min(1, v / rate / (Math.PI * r * r * t.depth / 2)); };
// A sudden crowd between two counts: once twice the people we shared the speed between have shown up, halve every
// share on the spot. Returns the new { diggers, q } (unchanged if no surge).
export function surge(p, work) {
  if (autoOf(p) && work > 2 * Math.max(1, p.diggers) * P.tuneSec + 3) return { diggers: 2 * Math.max(1, p.diggers), q: p.q / 2 };
  return { diggers: p.diggers, q: p.q };
}

// ---- deadline mode (world.js:170-214)
export const finishAt = (deadline, since, finishBy) => deadline - (1 - finishBy) * Math.max(0, deadline - since);
export const deadline = {
  // m3 a second this pile has to lose from now on to be finished just before its deadline
  need(p, c, now) { const fa = finishAt(p.deadline, p.since, c.finishBy); return remOf(p) / Math.max(P.tuneSec, (fa - now) / 1000); },
  // how far ahead of a straight line from `base` at `since` to gone at the finish (share of the pile; < 0 behind)
  ahead(p, c, now) {
    const fa = finishAt(p.deadline, p.since, c.finishBy);
    const due = p.base + (1 - p.base) * clamp((now - p.since) / Math.max(1, fa - p.since), 0, 1);
    return progOf(p) - due;
  },
  // m3 a second a crowd may take right now: burst x need until half of `lead` ahead, fading to `floor` x need at lead
  speed(p, c, now) { return deadline.need(p, c, now) * Math.max(P.floor, c.burst * clamp(2 * (1 - deadline.ahead(p, c, now) / c.lead), 0, 1)); },
  // the most one digger-second can be worth: with `target` set, the pile needs that many shovels round the clock
  most(p, c) {
    const fa = finishAt(p.deadline, p.since, c.finishBy);
    if (!(c.target > 0)) return Infinity;
    return p.total * D.doneAt * (1 - p.base) / Math.max(1, (fa - p.since) / 1000) / c.target;
  },
  // q after a tune: the allowed speed shared between the diggers, never above `most`
  q(p, c, now) { return Math.min(deadline.speed(p, c, now) / Math.max(1, p.diggers), deadline.most(p, c)); },
};

// One tuner step, as world.js tune(now, force) does for one pile. `t` = { lastTune, work }. Returns the new
// { lastTune, diggers, work, q }; when fewer than tuneSec have passed and !force, nothing changes.
export function tune(p, c, t, now, force) {
  const dt = (now - t.lastTune) / 1000;
  let { lastTune, work } = t, diggers = p.diggers;
  if (dt >= P.tuneSec) { lastTune = now; diggers = diggersFrom(work, dt); work = 0; } else if (!force) return { lastTune, diggers, work, q: p.q };
  return { lastTune, diggers, work, q: deadline.q({ ...p, diggers }, c, now) };   // every pile, tuned or not, as world.js
}

// ---- layers and quota: stubs with the final shape (S3 fills them in)
export const layers = {
  // the layer in force at `now`: the first whose due date is still ahead (or the last)
  current(list, now) { let k = 0; while (k < list.length - 1 && now >= list[k].dueMs) k++; return k; },
};
export const quota = {
  // m3 one shovel-second is worth: fixed (TUNE.quotaQ), not shared out by crowd size
  q() { return TUNE.quotaQ; },
};

function stateCode(p, now) {
  if (doneOf(p)) return ST.dug;
  if (p.state === 'in') return ST.in;
  if (p.state === 'out') return ST.out;
  return now < p.deadline ? ST.open : ST.rest;
}

// One pacing step for one pile. Pure: reads p and c, returns the fixed shape; the caller stores what it needs.
export function tick(mode, p, c, now) {
  if (mode === 'deadline') {
    return { st: stateCode(p, now), mul: mulOf(p, c, 0), k: 0, deliver: [], layerDue: finishAt(p.deadline, p.since, c.finishBy), missed: 0 };
  }
  // layers / quota (STUB): layer index and due date from p.layers ([{dueMs,to}] from piles.js layersFor), deliveries
  // whose date has passed since the last tick (p.deliveries [[dueMs, vol]], p.lastTick). No gates, rest or misses yet.
  const list = p.layers || [];
  const k = list.length ? layers.current(list, now) : 0;
  const deliver = (p.deliveries || []).filter(([at]) => at > (p.lastTick ?? -Infinity) && at <= now).map(([at, vol]) => ({ w: p.w, vol, at, why: 'delivery' }));
  const q = mode === 'quota' ? quota.q(p) : p.q;
  return { st: doneOf(p) ? ST.dug : p.st ?? ST.open, mul: p.fixed != null ? p.fixed : digMul(q, 0, [c.min, c.max, c.boost]), k, deliver, layerDue: list[k]?.dueMs ?? null, missed: 0 };
}
