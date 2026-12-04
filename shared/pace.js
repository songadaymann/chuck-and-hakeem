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
//   layers    today's maths aimed at each layer's target and date in turn (fallback; the cloture preset).
//   quota     a fixed q per shovel-second (TUNE.quotaQ, or c.q), gated by layers (senator piles).
//
// tick(mode, p, c, now) has a fixed return shape for every mode:
//   { st, mul, k, deliver: [{ w, vol, at, why }], layerDue, missed }
//   st: pile state code (proto.js ST); mul: what one shovel bite is worth right now (tier 0); k: current layer index;
//   deliver: dirt to put back on (deliveries, missed layers); layerDue: ms the current layer (or schedule) ends;
//   missed: layers counted as missed by this tick.
// layers/quota add `gate` and `s` (see tick below).
import { CFG, digMul } from './config.js';
import { ST } from './proto.js';
import { TUNE } from './tune.js';
import { layersFor, deliveriesFor } from './piles.js';

const P = CFG.pace, D = CFG.dirt;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---- shared by every mode
// Diggable m3 left: everything above the last (1 - doneAt) share, which never has to go.
export const remOf = (p) => Math.max(0, p.left - p.total * (1 - D.doneAt));
// How much of the diggable pile is gone, 0 to 1.
export const progOf = (p) => 1 - remOf(p) / (p.total * D.doneAt);
// The grid's own progress (share of the whole pile), as DirtGrid.progress.
export const progressOf = (p) => 1 - p.left / p.total;
// (a hair of float slack: a pile clamped to the gate at doneAt by subtraction can land an ulp short of it)
export const doneOf = (p) => progressOf(p) >= D.doneAt - 1e-9;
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


// ---- layers and quota (S3)
//
// Both modes walk a pile through its layers (piles.js layersFor: one per filing date between the site's opening and
// the primary, then a final layer due at the primary). The extra pile state they read, all optional:
//   p.w, p.kind ('person'|'event'), p.st (stored state code: in/out/changed/archived are the owner's "ways out"),
//   p.openedAt (ms the site first opened; none = sealed), p.siteOpen (false while the site is not open or resting:
//   the layer clock pauses), p.pausedMs (closed time so far), p.lastTick, p.k, p.kAt, p.kPaused, p.kBase, p.pend,
//   p.layers ([{dueMs,to,final}] as layersFor(rec, openedAt, pausedMs), or def.layers [[dueMs,to]]) or p.rec (the
//   registry record, to work them out here), p.deliveries ([[dueMs, vol]], piles.js deliveriesFor) or p.rec + p.vol0,
//   p.vol0 (m3 as the pile first stood; default total).
// Rules:
//   - gates: a layer's target (`to`, share of the whole pile) is met before its due date at the full rate; after that
//     the pile is dug ahead into the next layer at TUNE.aheadMul of the rate (st 1, tick's non-enumerable `f` says
//     so), never past the next layer's own gate; only there does it rest (st 2) until the date, when the next layer
//     opens. aheadMul 0 (and events) rest at the target, as S3 had it. The final layer is held `finalHold` short of
//     done until the primary (st 3, k-primary: "the final layer cannot be finished before then"); after it, done is st 4.
//   - layers count from the site's actual open time and pause while it is not open (pausedMs grows; due dates move).
//   - a layer whose date passes before its target is reached is missed. It adds dirt to the next delivery only if its
//     site was open at least TUNE.missMinDays of it: missFrac x the shortfall, at most missCap of the pile. When no
//     delivery date is left to carry it (after a pause the last layers fall due after the last delivery), it is
//     delivered at once, at the tick that counts it.
//   - deliveries fall on their dates while the site is open; dates that pass while it is not open are skipped.
// The layer index k never goes back (a pause cannot reopen a layer that is over).
const DAY = 86400e3;

// The layer list for a pile, normalised to [{dueMs, to, final}].
export function layerList(p) {
  const raw = p.rec && p.openedAt != null ? layersFor(p.rec, p.openedAt, p.pausedMs || 0) : p.layers || [];
  return raw.map((l, i, a) => (Array.isArray(l) ? { dueMs: l[0], to: l[1], final: i === a.length - 1 } : l));
}
const deliveryList = (p, c) => p.deliveries || (p.rec && p.openedAt != null ? deliveriesFor(p.rec, p.vol0 ?? p.total, p.openedAt, c.deliveryFrac ?? TUNE.deliveryFrac) : []);
const holdOf = (p, c) => c.finalHold ?? (p.kind === 'event' ? 0 : TUNE.finalHold);

// How far (share of the whole pile, g.progress units) the pile may be dug right now, in layer k.
export function gateOf(list, k, now, hold = TUNE.finalHold) {
  const l = list[k];
  if (!l) return D.doneAt;
  if (l.final && now < l.dueMs) return Math.max(k ? list[k - 1].to : 0, l.to - hold);
  return l.to;
}

// Layer-aimed deadline maths ('layers' mode): today's pacing, aimed at the layer's target and date instead of done
// and the deadline. kAt = when the layer began, kBase = how much of the layer was already gone then (0..1).
const remTo = (p, to) => Math.max(0, p.left - p.total * (1 - to));
export const layers = {
  // the layer in force at `now`: the first whose due date is still ahead (or the last)
  current(list, now) { let k = 0; while (k < list.length - 1 && now >= list[k].dueMs) k++; return k; },
  // share of this layer's target gone (0..1)
  prog(p, l) { return 1 - remTo(p, l.to) / (p.total * l.to); },
  need(p, c, now, l, kAt) { const fa = finishAt(l.dueMs, kAt, c.finishBy); return remTo(p, l.to) / Math.max(P.tuneSec, (fa - now) / 1000); },
  ahead(p, c, now, l, kAt, kBase = 0) {
    const fa = finishAt(l.dueMs, kAt, c.finishBy);
    return layers.prog(p, l) - (kBase + (1 - kBase) * clamp((now - kAt) / Math.max(1, fa - kAt), 0, 1));
  },
  speed(p, c, now, l, kAt, kBase) { return layers.need(p, c, now, l, kAt) * Math.max(P.floor, c.burst * clamp(2 * (1 - layers.ahead(p, c, now, l, kAt, kBase) / c.lead), 0, 1)); },
  most(p, c, l, kAt, kBase = 0) {
    if (!(c.target > 0)) return Infinity;
    const fa = finishAt(l.dueMs, kAt, c.finishBy);
    return p.total * l.to * (1 - kBase) / Math.max(1, (fa - kAt) / 1000) / c.target;
  },
  // q after a tune, for the layer in force (p.k), shared between the diggers
  q(p, c, now) {
    const list = layerList(p), k = Math.min(p.k || 0, Math.max(0, list.length - 1)), l = list[k];
    if (!l) return 0;
    const kAt = p.kAt ?? p.openedAt ?? p.since ?? now, kBase = p.kBase || 0;
    return Math.min(layers.speed(p, c, now, l, kAt, kBase) / Math.max(1, p.diggers), layers.most(p, c, l, kAt, kBase));
  },
};

export const quota = {
  // real m3 one shovel-second is worth: fixed (per pile c.q, else TUNE.quotaQ), never shared out by crowd size, so a
  // pile costs a set number of shovel-hours: (volume + deliveries) / q / 3600
  q(c) { return c?.q ?? TUNE.quotaQ; },
  // shovel-hours to dig `vol` m3 at this q
  hours(vol, q = TUNE.quotaQ) { return vol / q / 3600; },
};

// The tuner for any mode, same shape as tune(): deadline as today, layers aimed at the layer in force, quota fixed.
export function tuneFor(mode, p, c, t, now, force) {
  if (mode === 'deadline') return tune(p, c, t, now, force);
  const dt = (now - t.lastTune) / 1000;
  let { lastTune, work } = t, diggers = p.diggers;
  if (dt >= P.tuneSec) { lastTune = now; diggers = diggersFrom(work, dt); work = 0; } else if (!force) return { lastTune, diggers, work, q: p.q };
  return { lastTune, diggers, work, q: mode === 'quota' ? quota.q(c) : layers.q({ ...p, diggers }, c, now) };
}

function stateCode(p, now) {
  if (doneOf(p)) return ST.dug;
  if (p.state === 'in') return ST.in;
  if (p.state === 'out') return ST.out;
  return now < p.deadline ? ST.open : ST.rest;
}

// The owner's "ways out" and archiving, which override pacing: in (frozen), out (dig at superRate, no gates),
// archived (frozen). 'changed' (7) keeps pacing; S1 halves the pile when it is set.
const wayOf = (p) => (p.st === ST.in || p.state === 'in' ? ST.in : p.st === ST.out || p.state === 'out' ? ST.out : p.st === ST.archived ? ST.archived : null);

function tickLayered(mode, p, c, now) {
  const last = p.lastTick ?? p.openedAt ?? now;
  const s = { k: p.k || 0, kAt: p.kAt ?? p.openedAt ?? null, kPaused: p.kPaused || 0, kBase: p.kBase || 0, pend: p.pend || 0, pausedMs: p.pausedMs || 0, lastTick: now };
  const out = (st, mul, extra = {}) => shaped({ st, mul, k: s.k, deliver: [], layerDue: null, missed: 0, gate: progressOf(p), ...extra }, s);
  if (p.openedAt == null && (p.st === ST.sealed || !p.layers)) return out(ST.sealed, 0);
  const way = wayOf(p);
  if (way === ST.in || way === ST.archived) return out(way, 0);
  if (way === ST.out) return out(doneOf(p) ? ST.dug : ST.out, P.superRate, { gate: D.doneAt });
  if (p.siteOpen === false) { s.pausedMs += Math.max(0, now - last); return out(doneOf(p) ? ST.dug : ST.rest, 0); }

  const list = layerList({ ...p, pausedMs: s.pausedMs });
  if (!list.length) return out(doneOf(p) ? ST.dug : ST.open, 0);
  if (s.kAt == null) s.kAt = p.openedAt ?? p.since ?? -Infinity;
  // layers whose dates have passed: count misses (and what they add to the next delivery), move on
  let missed = 0;
  const prog = progressOf(p), vol0 = p.vol0 ?? p.total, frac = c.missFrac ?? TUNE.missFrac, cap = (c.missCap ?? TUNE.missCap) * vol0;
  s.k = Math.min(s.k, list.length - 1);
  while (s.k < list.length - 1 && now >= list[s.k].dueMs) {
    const l = list[s.k];
    if (prog < l.to - 1e-9) {
      missed++;
      const openMs = l.dueMs - s.kAt - (s.pausedMs - s.kPaused);
      if (openMs >= (c.missMinDays ?? TUNE.missMinDays) * DAY) s.pend += Math.min(cap, frac * (l.to - prog) * p.total);
    }
    s.kAt = l.dueMs; s.kPaused = s.pausedMs; s.k++;
    s.kBase = Math.max(0, layers.prog(p, list[s.k]));
  }
  // deliveries whose dates fell since the last tick; a pending miss rides on the first one
  const deliver = [], dels = deliveryList(p, c);
  for (const [at, vol] of dels) {
    if (!(at > last && at <= now)) continue;
    if (vol > 0) deliver.push({ w: p.w, vol, at, why: 'delivery' });
    if (s.pend > 0) { deliver.push({ w: p.w, vol: s.pend, at, why: 'missed' }); s.pend = 0; }
  }
  // no delivery date left to carry it (delivery dates do not move with a pause, layer dates do): it lands now
  if (s.pend > 0 && !dels.some(([at]) => at > now)) { deliver.push({ w: p.w, vol: s.pend, at: now, why: 'missed' }); s.pend = 0; }
  const l = list[s.k], hold = holdOf(p, c);
  let gate = gateOf(list, s.k, now, hold), f = 1;
  // dig ahead (S3b): a layer met before its date does not rest; it can be dug on into the next layer, up to that
  // layer's gate, at aheadMul of the rate (each m3 ahead costs 1/aheadMul as many shovel-seconds). Not past the final
  // layer's hold, not for events (their layers are the cloture preset's own clock), and only in 'quota' mode: in
  // 'layers' mode the tuner aims q at layer k and gives 0 once it is met, so digging ahead there would show an open
  // pile at the floor rate (c.min) instead of a resting one.
  const aheadMul = mode !== 'quota' ? 0 : c.aheadMul ?? (p.kind === 'event' ? 0 : TUNE.aheadMul);
  if (!l.final && aheadMul > 0 && s.k < list.length - 1 && prog >= gate - 1e-12) { gate = gateOf(list, s.k + 1, now, hold); f = aheadMul; }
  const held = prog >= gate - 1e-12;
  const q = mode === 'quota' ? quota.q(c) : p.q ?? 0;
  const mul = held ? 0 : p.fixed != null ? p.fixed * f : digMul(q * f, 0, [c.min, c.max, c.boost]);
  const st = doneOf(p) ? ST.dug : held ? (l.final ? ST.final : ST.rest) : p.st === ST.changed ? ST.changed : ST.open;
  return shaped({ st, mul, k: s.k, deliver, layerDue: l.dueMs, missed, gate, f: held ? 0 : f }, s);
}
// The six keys of the fixed shape stay the only enumerable ones; `gate`, `f` and `s` ride along, not enumerable.
function shaped(r, s) {
  const { gate, f, ...rest } = r;
  Object.defineProperty(rest, 'gate', { value: gate, enumerable: false });
  Object.defineProperty(rest, 'f', { value: f ?? (rest.mul > 0 ? 1 : 0), enumerable: false });
  Object.defineProperty(rest, 's', { value: s, enumerable: false });
  return rest;
}

// One pacing step for one pile. Pure: reads p and c, returns the fixed shape; the caller stores what it needs.
//   { st, mul, k, deliver: [{w, vol, at, why: 'delivery'|'missed'}], layerDue, missed }
// plus, for layers/quota, NON-ENUMERABLE extras (so Object.keys still gives exactly the six): `gate` (share of the
// pile it may be dug to now: clamp digs there), `f` (the rate factor in force: 1, TUNE.aheadMul while digging ahead,
// 0 when held; mul already includes it, so a caller that works out a tier's bite from q must use digMul(q * f, tier))
// and `s` (the pile state to store back into p:<id>:s: k, kAt, kPaused,
// kBase, pend, pausedMs, lastTick). Sealed (st 0, mul 0) while there is no openedAt (unless explicit p.layers are given
// and p.st is not sealed). Deliveries are applied by the caller
// (left = min(total, left + vol), bump gen, frame 13).
export function tick(mode, p, c, now) {
  if (mode === 'deadline') {
    return { st: stateCode(p, now), mul: mulOf(p, c, 0), k: 0, deliver: [], layerDue: finishAt(p.deadline, p.since, c.finishBy), missed: 0 };
  }
  return tickLayered(mode, p, c, now);
}

// ---- sites: openMax by sustained crowd, and the convoy (S3b rules; worker/world/sites.js and simweek both use these)
//
// openMax (w-three): TUNE.openMax, plus one for every TUNE.perOpen people online on average over the last
// TUNE.sustainDays (an exponential average, so one busy evening does not open a site and a quiet night does not shut
// one), capped at TUNE.openMaxCap. Lowering it never closes a site; it only stops new openings.
// A slot frees only when a site's piles are all finished (dug, in, out or archived): a resting site keeps its slot.
// The convoy (t-convoy): one national meter aimed at the next sealed site (earliest primary first). People at the
// senator sites move it, digging or not (TUNE.convoyMilesPerSiteHour road miles per person-hour), so it follows the
// size of the crowd, not the layer gates; dirt and calls may add to it (convoyMilesPerM3, convoyMilesPerCall). When it
// has driven the site's road miles the site opens if a slot is free, else it parks there and the site opens the moment
// one frees. It keeps counting while parked: miles past a stop carry over to the next leg.
export const sites = {
  // the crowd average after `dtMs` more of `online` people (prev null: start from this figure)
  crowdAvg(prev, online, dtMs) {
    if (!Number.isFinite(prev)) return online;
    return prev + (online - prev) * (1 - Math.exp(-Math.max(0, dtMs) / (TUNE.sustainDays * DAY)));
  },
  openMax(avg) { return Math.max(0, Math.min(TUNE.openMaxCap, TUNE.openMax + Math.floor(Math.max(0, avg) / TUNE.perOpen))); },
  // road miles the convoy moves for `siteSec` person-seconds at the senator sites, `m3` real m3 dug and `calls` logged
  convoyMiles({ siteSec = 0, m3 = 0, calls = 0 } = {}) {
    return siteSec / 3600 * TUNE.convoyMilesPerSiteHour + m3 * (TUNE.convoyMilesPerM3 || 0) + calls * (TUNE.convoyMilesPerCall || 0);
  },
};
