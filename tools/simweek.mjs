// A pretend crowd digging for months, in fast-forward, with no server: the same pacing code as the World
// (shared/pace.js tick, shared/piles.js layers and deliveries) run on plain numbers. Use it to see how the senator
// piles fall with different turnouts and settings, to solve the quota q, and to check the calibration (S3).
//
//   node tools/simweek.mjs                      the expansion (v2): quiet, reference and busy turnouts
//   node tools/simweek.mjs --avg 30 --q 0.001   one custom run
//   node tools/simweek.mjs --solve q            find the least q at which the reference crowd meets every layer at
//                                               every open date in TUNE.simStarts and through a closure;
//                                               writes it into shared/tune.js (add --dry to only print it)
//   node tools/simweek.mjs --check              the nine calibration checks and the table for the owner; exit 1 on a fail
//   node tools/simweek.mjs --legacy --avg 25    the old two-pile simulator (Chuck and Hakeem, deadline pacing), unchanged
//
// v2 turnout: --avg N (default TUNE.refAvg)  --trend flat|launch|viral  --hub 0.25 (share at the Capitol)
//             --return 0.5  --session 8 (minutes)  --duty 0.6  --seed 1
// v2 pacing:  --q (default TUNE.quotaQ)  --open ny,pa,nv  --start 2026-12-20T17:00:00Z  --days N  --every 30 (days a row)
//             --ladder now|proposed (tiers 0-9 as today, or with the proposed 10-12)  --json (print results as JSON)
//             --pause 60:21[,200:7] (every site closed from day 60 for 21 days, ...)
//             --pick bite|even (arrivals choose a pile weighted by what a bite there is worth, or evenly)
// --start pins one open date for --solve and --check too (otherwise they use every TUNE.simStarts date).
// --tune quotaQ=0.0016,aheadMul=0.3  runs with these numbers instead of the defaults (any key of the admin page's
//             Tuning table, plus the crowd guesses refAvg, hubShare, ...): try a change here before saving it there.
//             With --solve it only prints (as --dry).
// Model assumptions (not measured): sessions log-normal round `session` minutes, `duty` of a session spent digging,
// half of arrivals returning (returning players keep their lifetime total; the pool starts from tools/fixtures/tiers.json),
// arrivals go to an open site with dirt to dig, weighted by what a bite there is worth (or the Capitol), one pile per site. Lobbyists, mounds, bombs,
// boosts (away, home plates) and vote piles are not modelled. Tiers 10-12 use placeholder machine sizes until K5.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { CFG, tierFor, digMul } from '../shared/config.js';
import { PILES, siteById, sizeOf, lOf, layersFor, deliveriesFor, DUES, dueMs } from '../shared/piles.js';
import { DirtGrid } from '../shared/grid.js';
import * as pace from '../shared/pace.js';
import { ST } from '../shared/proto.js';
import { TUNE } from '../shared/tune.js';
import { NEEDS, NEEDS_PROPOSED, tierOfProposed } from '../shared/ladder.js';
import { validate as validateTune, apply as applyTune } from '../shared/tunables.js';

const args = {};
for (let i = 2; i < process.argv.length; i++) { const a = process.argv[i]; if (a.startsWith('--')) args[a.slice(2)] = process.argv[i + 1]?.startsWith('--') || process.argv[i + 1] === undefined ? '1' : process.argv[++i]; }
const num = (k, d) => (args[k] !== undefined && Number.isFinite(Number(args[k])) ? Number(args[k]) : d);
const P = CFG.pace, D = CFG.dirt, clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ============================================================================================================
// --legacy: the old simulator, exactly as it was at the live commit (two piles, deadline pacing, CFG.giants).
// The only change: with no --start it starts at the R0-era deploy that set Chuck's Dec 1 date (2026-11-12 17:00 UTC),
// so its numbers repeat (the old default, "now", is past both deadlines).
// ============================================================================================================
const SCENARIOS = { quiet: { avg: 2, trend: 'flat' }, moderate: { avg: 25, trend: 'launch' }, viral: { avg: 150, trend: 'viral' } };
const STEP = 60;   // seconds of game time per step
const TOTAL = 27300;   // cubic metres in one pile (both are the same shape); 97% of it is what has to go

function run(name, o) {
  const rand = rng(num('seed', 1)), gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
  const poisson = (m) => { if (m > 30) return Math.max(0, Math.round(m + Math.sqrt(m) * gauss())); let k = 0, p = Math.exp(-m), s = p; const u = rand(); while (u > s) { k++; p *= m / k; s += p; } return k; };
  const c = { bombAt: num('bombAt', CFG.bomb.at), bombGap: num('bombGap', CFG.bomb.gapSec), bombTo: num('bombTo', CFG.bomb.to), burst: num('burst', P.burst), lead: num('lead', P.lead), boost: num('boost', P.boost), finishBy: num('finishBy', P.finishBy), floor: num('floor', P.floor), target: num('target', P.target), min: num('min', P.min), max: num('max', P.max) };
  const pm = [c.min, c.max, c.boost], duty = num('duty', 0.6), back = num('return', 0.5), median = num('session', 8) * 60, sigma = 1;
  const meanSession = median * Math.exp(sigma * sigma / 2), cap = CFG.net.maxPlayers || 1e9;
  const start = Date.parse(args.start || '2026-11-12T17:00:00Z'), prog0 = (args.progress || '0.0032,0').split(',').map(Number);
  const piles = CFG.giants.map((g, i) => { const whole = TOTAL * D.doneAt, base = clamp((prog0[i] || 0) / D.doneAt, 0, 1); return { name: g.name, deadline: Date.parse(g.deadline), whole, rem: whole * (1 - base), base, result: null, mulSum: 0, n: 0, bombs: 0 }; });
  const end = start + num('days', Math.ceil((Math.max(...piles.map((p) => p.deadline)) - start) / 86400e3)) * 86400e3, every = num('every', 1);
  // how busy it is: a daily wave that peaks at 9pm Eastern, times a trend over the days
  const turnout = (t) => {
    const hourET = ((t / 3600e3 - 5) % 24 + 24) % 24, day = (t - start) / 86400e3;
    const daily = 1 + 0.75 * Math.cos(2 * Math.PI * (hourET - 21) / 24);
    const trend = o.trend === 'launch' ? 0.6 + 2.4 * Math.exp(-day / 1.5) : o.trend === 'viral' ? 0.3 + (day > 3 ? 12 * Math.pow(0.5, day - 3) : 0) : 1;
    return Math.min(cap, o.avg * daily * trend);
  };
  const need = (p, t) => { const finishAt = p.deadline - (1 - c.finishBy) * (p.deadline - start); return p.rem / Math.max(P.tuneSec, (finishAt - t) / 1000); };
  const ahead = (p, t) => { const finishAt = p.deadline - (1 - c.finishBy) * (p.deadline - start); return (1 - p.rem / p.whole) - (p.base + (1 - p.base) * clamp((t - start) / Math.max(1, finishAt - start), 0, 1)); };
  const plan = (p) => p.whole * (1 - p.base) / ((p.deadline - (1 - c.finishBy) * (p.deadline - start) - start) / 1000);   // the steady speed the schedule was drawn at
  const speed = (p, t) => need(p, t) * Math.max(c.floor, c.burst * clamp(2 * (1 - ahead(p, t) / c.lead), 0, 1));
  const full = CFG.tools.map((tl) => Math.PI * tl.r * tl.r * tl.depth / 2 / tl.period);   // cubic metres a second at full strength

  const known = [], here = [];   // everyone who has ever played (their total dug), and who is on right now
  let lastBomb = -Infinity, sumOn = 0, peakOn = 0, steps = 0, nextRow = start + every * 86400e3;
  console.log(`\n=== ${name}: about ${o.avg} online on average, ${o.trend} trend | target ${c.target}, burst ${c.burst}, lead ${c.lead}, boost ${c.boost}, finishBy ${c.finishBy} ===`);
  console.log('day  date        online avg/peak   ' + piles.map((p) => `${p.name.padEnd(7)} dug   vs schedule  lone shovel bite`).join('   '));
  for (let t = start; t < end; t += STEP * 1000) {
    const open = piles.filter((p) => !p.result);
    for (const p of open) if (t >= p.deadline) { p.result = `TOO LATE with ${(Math.floor(1000 * (1 - p.rem / p.whole)) / 10).toFixed(1)}% dug`; }
    const live = piles.filter((p) => !p.result);
    // people leave, people arrive
    for (let i = here.length - 1; i >= 0; i--) if (t >= here[i].until || !live.length) here.splice(i, 1);
    if (live.length) for (let k = poisson(turnout(t) / meanSession * STEP); k > 0 && here.length < cap; k--) {
      let who;
      if (known.length && rand() < back) { who = known[Math.floor(rand() * known.length)]; if (who.on) continue; } else { who = { dug: 0, on: false }; known.push(who); }
      here.push({ who, until: t + median * Math.exp(sigma * gauss()) * 1000, pile: live[Math.floor(rand() * live.length)] });
    }
    for (const h of here) { h.who.on = true; if (h.pile.result) h.pile = live[Math.floor(rand() * live.length)] || h.pile; }
    // one step of digging on each pile: the allowed speed, shared between the people on it, times each one's tool
    for (const p of live) {
      const on = here.filter((h) => h.pile === p), q = Math.min(speed(p, t) / Math.max(1, on.length * duty), c.target > 0 ? plan(p) / c.target : Infinity);
      p.mulSum += digMul(q, 0, pm); p.n++;
      let out = 0;
      for (const h of on) { const tier = tierFor(h.who.dug); out += duty * digMul(q, tier, pm) * full[tier] * STEP; h.who.dug += duty * full[tier] * STEP; }
      p.rem = Math.max(0, p.rem - out);
      // a dirt bomb: the lobbies fill it back to CFG.bomb.to ahead (never more than CFG.bomb.most of it at once)
      if (c.bombAt > 0 && on.length && t - lastBomb >= c.bombGap * 1000 && ahead(p, t) > c.bombAt) { p.rem = Math.min(p.whole, p.rem + Math.min(CFG.bomb.most, ahead(p, t) - c.bombTo) * p.whole); p.bombs++; lastBomb = t; }
      if (p.rem <= 0.5) p.result = `DUG OUT on day ${((t - start) / 86400e3).toFixed(1)}, ${((p.deadline - t) / 86400e3).toFixed(1)} days early`;
    }
    for (const h of here) h.who.on = false;
    sumOn += here.length; peakOn = Math.max(peakOn, here.length); steps++;
    if (t + STEP * 1000 >= nextRow || t + STEP * 1000 >= end) {
      const day = Math.round((t - start) / 86400e3);
      console.log(`${String(day).padStart(3)}  ${new Date(t).toISOString().slice(0, 10)}  ${(sumOn / steps).toFixed(1).padStart(7)} /${String(peakOn).padStart(5)}   ` + piles.map((p) => {
        const dug = `${(100 * (1 - p.rem / p.whole)).toFixed(2)}%`.padStart(11);
        if (p.result && !p.n) return `${dug}   ${p.result.split(' ').slice(0, 2).join(' ').padEnd(28)}`;
        const a = ahead(p, t) * 100, m = p.n ? p.mulSum / p.n : 0;
        const row = `${dug}   ${(Math.abs(a).toFixed(2) + (a < 0 ? '% behind' : '% ahead')).padEnd(13)} x${m.toPrecision(2).padEnd(13)}`;
        p.mulSum = p.n = 0; return row;
      }).join('   '));
      sumOn = peakOn = steps = 0; nextRow += every * 86400e3;
    }
  }
  const tiers = known.map((k) => tierFor(k.dug)).sort((a, b) => a - b);
  for (const p of piles) console.log(`${p.name}: ${p.result || `still going at ${(100 * (1 - p.rem / p.whole)).toFixed(1)}% dug`}; ${p.bombs} dirt bomb${p.bombs === 1 ? '' : 's'}`);
  console.log(`${known.length} different people played; typical tool reached: ${CFG.tools[tiers[tiers.length >> 1] || 0].name}; best: ${CFG.tools[tiers[tiers.length - 1] || 0].name}`);
}

// ============================================================================================================
// v2: senator piles at their own sites, quota pacing with layer gates, deliveries, convoy, openMax.
// ============================================================================================================
const DAY = 86400e3, STEP2 = 300;   // seconds of game time per v2 step
const BOOST = P.boost, PM = [P.min, P.max, P.boost];
// Full-strength m3 a second for each tier, and the share of a bite one real m3-per-shovel-second q is worth
// (config.js toolShare = boost^tier / full). Tiers 10-12: PLACEHOLDER machines, each 1.5x the one before, until K5.
const fullOf = (t) => {
  const tl = CFG.tools[Math.min(t, CFG.tools.length - 1)], f = Math.PI * tl.r * tl.r * tl.depth / 2 / tl.period;
  return t < CFG.tools.length ? f : f * 1.5 ** (t - CFG.tools.length + 1);
};
const FULL = Array.from({ length: 13 }, (_, t) => fullOf(t));
const shareOf = (t) => BOOST ** t / FULL[t];
const FIX = JSON.parse(readFileSync(new URL('./fixtures/tiers.json', import.meta.url), 'utf8'));

// Senator piles the registry can open: not archived, not waiting on the owner (confirm), with a site and a primary.
export function pileSet() {
  return PILES.filter((r) => r.kind === 'person' && !r.archived && !r.confirm && r.primary && siteById.get(r.site)).map((rec) => {
    const L = lOf(sizeOf(rec)), total = new DirtGrid({ ...rec, L }).total;
    return { rec, id: rec.id, w: rec.w, site: rec.site, L, size: sizeOf(rec), total, vol0: total, primary: Date.parse(rec.primary) };
  });
}

// The most of the pile the schedule allows gone at `t`, worked out from the layer list alone (not pace.js gateOf), so
// check 2 has an oracle that does not share code with the gate it checks. With digging ahead (TUNE.aheadMul > 0) a
// layer may be dug on into the next one, never past the next one's own limit (the final hold, before the primary).
function allowedAt(list, t, hold, ahead = TUNE.aheadMul > 0) {
  const lim = (i) => (list[i].final && t < list[i].dueMs ? Math.max(i ? list[i - 1].to : 0, list[i].to - hold) : list[i].to);
  for (let i = 0; i < list.length; i++) {
    if (t < list[i].dueMs) return ahead && !list[i].final && i + 1 < list.length ? lim(i + 1) : lim(i);
  }
  return D.doneAt;
}
// Real m3 a second one digger of `tier` removes, from the bite pace.tick gave (r.mul is tier 0's): the q it stands
// for, times the tier's share, clamped as digMul does, times the tool's full rate.
const realFrom = (mul0, tier) => clamp(mul0 / shareOf(0) * shareOf(tier), PM[0], PM[1]) * FULL[tier];

export function simulate(o = {}) {
  const avg = o.avg ?? TUNE.refAvg, q = o.q ?? TUNE.quotaQ, trend = o.trend ?? 'flat', hub = o.hub ?? TUNE.hubShare;
  const duty = o.duty ?? 0.6, back = o.back ?? 0.5, median = (o.session ?? 8) * 60, sigma = 1, meanSession = median * Math.exp(sigma * sigma / 2);
  const tierOfDug = o.ladder === 'proposed' ? tierOfProposed : tierFor;
  const start = Date.parse(o.start ?? TUNE.simStart), openFirst = o.open ?? TUNE.openFirst;
  // closures (every site at once): [[fromDay, days], ...] after the start; and no digging at all before noDigUntil
  const pauses = (o.pauses || []).map(([d, n]) => [start + d * DAY, start + (d + n) * DAY]), noDigUntil = o.noDigUntil ?? -Infinity;
  const siteOpenAt = (t) => !pauses.some(([a, b]) => t >= a && t < b);
  const rand = rng(o.seed ?? 1), gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
  const poisson = (m) => { if (m > 30) return Math.max(0, Math.round(m + Math.sqrt(m) * gauss())); let k = 0, p = Math.exp(-m), s = p; const u = rand(); while (u > s) { k++; p *= m / k; s += p; } return k; };
  const c = { ...P, ...CFG.kinds.person, q, ...(o.ctl || {}) }, hold = c.finalHold ?? TUNE.finalHold;
  const piles = pileSet().map((x) => ({ ...x, left: x.total, openedAt: null, opened: null, dugAt: null, met: 0, missed: 0, counted: 0, delivered: 0, missDirt: 0, deliveries: 0, rested: 0, openSteps: 0, mulSum: 0, mulN: 0, overGate: 0, restedBeforeDue: 0 }));
  const end = o.days ? start + o.days * DAY : Math.max(...piles.map((p) => p.primary)) + 30 * DAY;
  const bySite = new Map(piles.map((p) => [p.site, p]));
  // the pool of people who have played: lifetime totals from the tiers fixture (estimates until live hist() lands)
  const known = [];
  FIX.counts.forEach((n, t) => { const lo = Math.max(1, FIX.needs[t]), hi = FIX.needs[t + 1] ?? FIX.top.at(-1); for (let i = 0; i < n; i++) known.push({ dug: lo * (hi / lo) ** rand(), on: false, fresh: false }); });
  for (const d of FIX.top) known.push({ dug: d, on: false, fresh: false });
  const here = [];
  const openPile = (p, t) => {
    p.openedAt = p.opened = t; p.dels = deliveriesFor(p.rec, p.vol0, t, c.deliveryFrac ?? TUNE.deliveryFrac);
    Object.assign(p, { k: 0, kAt: t, kPaused: 0, kBase: 0, pend: 0, pausedMs: 0, lastTick: t, st: ST.open });
    p.layers = layersFor(p.rec, t, 0);
  };
  for (const id of openFirst) if (bySite.get(id)) openPile(bySite.get(id), start);
  const queue = piles.filter((p) => p.openedAt == null).sort((a, b) => a.primary - b.primary);   // convoy order: next primary first
  let miles = 0, milesAll = 0, crowdAvg = null, maxOpen = TUNE.openMax, maxSeen = TUNE.openMax, siteMin = 0, lockedMin = 0, stopped = false;
  const convoy = [];
  const turnout = (t) => {
    const hourET = ((t / 3600e3 - 5) % 24 + 24) % 24, day = (t - start) / DAY;
    const daily = 1 + 0.75 * Math.cos(2 * Math.PI * (hourET - 21) / 24);
    const tr = trend === 'launch' ? 0.6 + 2.4 * Math.exp(-day / 3) : trend === 'viral' ? 0.3 + (day > 3 ? 12 * Math.pow(0.5, day - 3) : 0) : 1;
    return avg * daily * tr;
  };
  const rows = [], every = o.every ?? 30, M = STEP2 / 60;
  let nextRow = start + every * DAY, sumOn = 0, steps = 0;
  const fresh = [];   // codes that first arrive in the sim: how fast they climb (onramp)
  for (let t = start; t < end && !stopped; t += STEP2 * 1000) {
    // 1. pacing: one tick per opened pile (the World does this every sync)
    const diggable = [], open = siteOpenAt(t);
    for (const p of piles) {
      if (p.openedAt == null || p.st === ST.dug) continue;
      const pendBefore = p.pend;
      // pace.js works the layers out from the record (and moves them by the pause) as the World does
      const r = pace.tick('quota', { ...p, deliveries: p.dels, siteOpen: open, kind: 'person' }, c, t);
      Object.assign(p, r.s);
      let addMiss = 0;
      for (const d of r.deliver) { p.left = Math.min(p.total, p.left + d.vol); p.delivered += d.vol; if (d.why === 'delivery') p.deliveries++; else addMiss += d.vol; }
      p.missDirt += addMiss;
      p.missed += r.missed; if (r.missed && (p.pend > pendBefore || addMiss > 0)) p.counted++;
      if (r.k > (p.kPrev ?? 0)) p.met += r.k - (p.kPrev ?? 0) - r.missed;
      p.kPrev = r.k;
      p.st = r.st; p.gate = r.gate; p.mul = r.mul; p.layerDue = r.layerDue;
      if (r.st === ST.dug && p.dugAt == null) p.dugAt = t;
      p.openSteps++;
      if (r.mul > 0) { diggable.push(p); p.mulSum += r.mul; p.mulN++; } else { p.rested++; if (r.st === ST.rest && t < r.layerDue) p.restedBeforeDue++; }
      if (o.stop?.(p)) stopped = true;   // early out for the searches (solve q, recovery crowd)
    }
    // 2. people leave, people arrive (at a random site with dirt to dig, else the Capitol)
    for (let i = here.length - 1; i >= 0; i--) if (t >= here[i].until) { here[i].who.on = false; here.splice(i, 1); }
    for (let k = poisson(turnout(t) / meanSession * STEP2); k > 0; k--) {
      let who;
      if (rand() < back) { who = known[Math.floor(rand() * known.length)]; if (who.on) continue; } else { who = { dug: 0, on: false, fresh: true, t0: t, siteMin: 0 }; known.push(who); fresh.push(who); }
      who.on = true;
      here.push({ who, until: t + median * Math.exp(sigma * gauss()) * 1000, hub: rand() < hub, pile: null });
    }
    // 3. digging: each person on a diggable pile removes real dirt at the bite pace.tick gave, times their tool,
    //    capped at the gate tick gave; check 2 then compares the pile with the schedule worked out independently
    let moved = 0;
    const digNow = t >= noDigUntil;
    // which pile a digger goes to: o.pick 'bite' (default) weights each diggable pile by what a bite there is worth
    // (players drift to where digging counts: a pile dug ahead at aheadMul draws aheadMul as many); 'even' picks evenly
    const sumMul = diggable.reduce((a, p) => a + p.mul, 0);
    const pick = (list) => {
      if ((o.pick ?? 'bite') === 'even' || !(sumMul > 0)) return list[Math.floor(rand() * list.length)];
      let u = rand() * sumMul;
      for (const p of list) if ((u -= p.mul) <= 0) return p;
      return list[list.length - 1];
    };
    for (const h of here) {
      if (h.hub) continue;
      if (!h.pile || !diggable.includes(h.pile)) h.pile = digNow && diggable.length ? pick(diggable) : null;
      // minutes at the sites, and how many of them had no senator pile to dig (everything resting, final or dug)
      siteMin += M; if (!h.pile) lockedMin += M;
      if (h.who.fresh) {
        h.who.siteMin += M;
        if (h.who.tOn == null && tierOfDug(h.who.dug) >= TUNE.onrampTier) h.who.tOn = h.who.siteMin;
      }
    }
    for (const p of digNow ? diggable : []) {
      const on = here.filter((h) => h.pile === p);
      if (!on.length) continue;
      let out = 0;
      for (const h of on) { const tier = tierOfDug(h.who.dug); out += duty * realFrom(p.mul, tier) * STEP2; h.who.dug += duty * FULL[tier] * STEP2; }
      const floorLeft = p.total * (1 - p.gate), take = Math.min(out, Math.max(0, p.left - floorLeft));
      p.left -= take; moved += take;
    }
    for (const p of piles) {
      if (p.openedAt == null || p.dugAt != null) continue;
      const allowed = allowedAt(layersFor(p.rec, p.openedAt, p.pausedMs), t, hold);
      if (pace.progressOf(p) > allowed + 1e-9) p.overGate++;
    }
    // 4. convoy and openMax (pace.js sites): people at the sites drive the convoy to the next site; it opens when a slot
    //    is free (a site holds its slot until its pile is dug), else parks; openMax follows the week's average crowd
    crowdAvg = pace.sites.crowdAvg(crowdAvg, here.length, STEP2 * 1000);
    maxOpen = pace.sites.openMax(crowdAvg); maxSeen = Math.max(maxSeen, maxOpen);
    const atSites = here.filter((h) => !h.hub).length, add = pace.sites.convoyMiles({ siteSec: atSites * STEP2, m3: moved });
    miles += add; milesAll += add;
    const holding = piles.filter((p) => p.openedAt != null && p.st !== ST.dug).length;
    const next = queue.find((p) => p.openedAt == null);
    if (next && miles >= siteById.get(next.site).miles) {
      if (holding < maxOpen) { miles -= siteById.get(next.site).miles; openPile(next, t); convoy.push({ site: next.site, at: t, open: holding + 1, parked: next.parkedAt ?? null }); }
      else if (!next.parkedAt) next.parkedAt = t;
    }
    sumOn += here.length; steps++;
    if (t + STEP2 * 1000 >= nextRow || t + STEP2 * 1000 >= end) {
      rows.push({ t, online: sumOn / steps, piles: piles.map((p) => (p.openedAt == null ? null : { id: p.id, prog: pace.progressOf(p), st: p.st, k: p.k })) });
      sumOn = steps = 0; nextRow += every * DAY;
    }
  }
  // r-onramp, measured: of the new codes that spent at least onrampMin minutes at the sites (digging or locked out),
  // the share that reached onrampTier within their first onrampMin site minutes, and the median site minutes it took
  const tried = fresh.filter((f) => f.siteMin >= TUNE.onrampMin), reached = fresh.filter((f) => f.tOn != null).map((f) => f.tOn).sort((a, b) => a - b);
  return {
    o: { avg, q, trend, hub, duty, start, end, ladder: o.ladder ?? 'now', pick: o.pick ?? 'bite', pauses: o.pauses || [] }, rows, convoy, maxOpen, maxSeen,
    road: { miles: milesAll, next: queue.find((p) => p.openedAt == null)?.site ?? null, perDay: milesAll / ((end - start) / DAY) },
    piles: piles.map((p) => ({
      id: p.id, site: p.site, size: p.size, L: p.L, vol0: p.vol0, opened: p.opened, primary: p.primary, dugAt: p.dugAt,
      prog: pace.progressOf(p), layers: p.layers?.length ?? 0, met: p.met, missed: p.missed, counted: p.counted,
      delivered: p.delivered, missDirt: p.missDirt, pendLeft: p.pend || 0, deliveries: p.deliveries, dels: p.dels || [], restShare: p.openSteps ? p.rested / p.openSteps : 0,
      shovelMul: p.mulN ? p.mulSum / p.mulN : 0, overGate: p.overGate, restedBeforeDue: p.restedBeforeDue, parkedAt: p.parkedAt ?? null,
      shovelHours: pace.quota.hours(p.vol0 * D.doneAt + p.delivered, q),
    })),
    lockShare: siteMin ? lockedMin / siteMin : 0,
    fresh: fresh.length, onrampMedianMin: reached.length ? reached[reached.length >> 1] : null,
    onrampShare: tried.length ? tried.filter((f) => f.tOn != null && f.tOn <= TUNE.onrampMin).length / tried.length : null, onrampTried: tried.length,
  };
}

const day = (ms) => (ms == null ? '-' : new Date(ms).toISOString().slice(0, 10));
const pct = (v) => (v == null ? '-' : `${(100 * v).toFixed(0)}%`);
function print(name, r) {
  const extra = [r.o.pick !== 'bite' ? `pick ${r.o.pick}` : '', r.o.pauses.length ? `closed ${r.o.pauses.map(([d, n]) => `day ${d} for ${n} d`).join(', ')}` : ''].filter(Boolean).join(' | ');
  console.log(`\n=== ${name}: about ${r.o.avg} online on average (${r.o.trend}), ${Math.round(r.o.hub * 100)}% at the Capitol | opens ${day(r.o.start)} | quota q ${r.o.q} m3 per shovel-second | ladder ${r.o.ladder}${extra ? ' | ' + extra : ''} ===`);
  console.log('pile             size  L     m3 (start) shovel-h   opened      layers met/missed(counted)  delivered m3 (miss)   at rest  lone shovel  dug on      primary');
  for (const p of r.piles) {
    console.log(`${p.id.padEnd(16)} ${p.size.toFixed(2).padStart(4)}  ${p.L.toFixed(2)}  ${String(Math.round(p.vol0)).padStart(9)}  ${String(Math.round(p.shovelHours)).padStart(8)}   ${day(p.opened).padEnd(10)}  ${String(p.layers).padStart(2)}: ${String(p.met).padStart(2)} / ${p.missed} (${p.counted})`.padEnd(98) +
      `${String(Math.round(p.delivered)).padStart(12)} ${`(${Math.round(p.missDirt)})`.padStart(8)}  ${(100 * p.restShare).toFixed(0).padStart(5)}%  x${p.shovelMul.toPrecision(2).padEnd(10)} ${day(p.dugAt).padEnd(10)}  ${day(p.primary)}` +
      `${p.dugAt == null ? `  (${(100 * p.prog).toFixed(1)}% dug at the end)` : ''}${p.pendLeft > 0 ? `  LOST ${Math.round(p.pendLeft)} m3 of miss dirt` : ''}`);
  }
  if (r.convoy.length) console.log('convoy: ' + r.convoy.map((x) => `${x.site} opened ${day(x.at)} (day ${Math.round((x.at - r.o.start) / DAY)}, site ${x.open} open${x.parked ? `, parked from ${day(x.parked)}` : ''})`).join(', ') + `; openMax reached ${r.maxSeen}`);
  const parked = r.piles.filter((p) => p.parkedAt != null && p.opened == null);
  if (parked.length) console.log('parked (convoy arrived, no free slot): ' + parked.map((p) => `${p.site} from ${day(p.parkedAt)}`).join(', '));
  if (r.road.next) {
    const need = siteById.get(r.road.next).miles;
    console.log(`convoy: ${Math.round(r.road.miles)} road miles in all (${r.road.perDay.toFixed(1)} a day); the next site, ${r.road.next}, is ${need} miles out` +
      ` (at this crowd ${(need / Math.max(1e-9, r.road.perDay)).toFixed(0)} days; convoyMilesPerSiteHour ${TUNE.convoyMilesPerSiteHour})`);
  }
  console.log(`locked out: ${pct(r.lockShare)} of visitor-minutes at the sites had no senator pile to dig (all resting, final or dug)`);
  console.log(`${r.fresh} new codes; of the ${r.onrampTried} that spent ${TUNE.onrampMin}+ min at the sites, ${pct(r.onrampShare)} reached tier ${TUNE.onrampTier} within ${TUNE.onrampMin} site minutes` +
    ` (median ${r.onrampMedianMin == null ? '-' : r.onrampMedianMin.toFixed(0)} min, counted from arrival, locked-out minutes included)`);
}

// The open dates simweek solves and checks across (R1 could open anywhere in this window): --start pins one.
const startsOf = (o) => (o.start ? [o.start] : TUNE.simStarts);

// --solve q: the least q (2 significant figures, rounded up) at which the reference crowd has no counted miss at the
// sites open on day one, at every open date in TUNE.simStarts, and also (a margin) with every site closed for
// TUNE.simPause, and after missing the first layer outright (nobody digs until its date) it misses nothing more: one
// missed layer is caught up within the next. Sites the convoy opens later are left out: they open late in the race
// and get whatever time is left (see the table).
const firstDay = (r) => r.piles.filter((p) => p.opened === r.o.start);
const missOnly0 = (r) => firstDay(r).length > 0 && firstDay(r).every((p) => p.missed === 1 && p.dugAt != null);
const solveRuns = (o) => [...startsOf(o).map((start) => ({ start })), { start: startsOf(o)[0], pauses: TUNE.simPause }, { start: startsOf(o)[0], recover: true }];
export function solveQ(o = {}) {
  const run1 = (q, x) => {
    const start = Date.parse(x.start), noDigUntil = x.recover ? DUES.map(dueMs).find((t) => t > start) : undefined;
    const r = simulate({ ...o, ...x, q, noDigUntil, days: undefined, stop: (p) => p.opened === start && (x.recover ? p.missed > 1 : p.counted > 0) });
    return x.recover ? missOnly0(r) : firstDay(r).every((p) => p.counted === 0);
  };
  const ok = (q) => solveRuns(o).every((x) => run1(q, x));
  let lo = 1e-6, hi = 1;
  if (!ok(hi)) return null;
  for (let i = 0; i < 30 && hi / lo > 1.01; i++) { const mid = Math.sqrt(lo * hi); if (ok(mid)) hi = mid; else lo = mid; }
  const e = 10 ** (Math.floor(Math.log10(hi)) - 1);
  let q = Math.ceil(hi / e) * e;
  q = Number(q.toPrecision(2));
  return ok(q) ? q : Number((q + e).toPrecision(2));
}
export function writeQ(q, file = new URL('../shared/tune.js', import.meta.url)) {
  const src = readFileSync(file, 'utf8'), re = /^(\s*quotaQ:\s*)[^,]+,.*$/m;
  if (!re.test(src)) throw new Error('quotaQ line not found in shared/tune.js');
  writeFileSync(file, src.replace(re, `$1${q}, // solved by simweek --solve q on ${new Date().toISOString().slice(0, 10)} (refAvg ${TUNE.refAvg}, opens ${TUNE.simStarts.map((s) => s.slice(0, 10)).join(' / ')} and a ${TUNE.simPause.map(([, n]) => n).join('+')}-day closure, first layer missed once)`));
}

// Shovel-seconds to dig a pile of `vol` m3 to done, measured through pace.tick: one pile with no gate short of done
// (a single final layer already due), `crowd` diggers of `tier` each removing what tick's bite is worth. Check 3.
export function shovelSeconds(vol, { q = TUNE.quotaQ, tier = 0, crowd = 1 } = {}) {
  const c = { ...P, ...CFG.kinds.person, q };
  const p = { w: 2, kind: 'person', total: vol, left: vol, vol0: vol, openedAt: 0, lastTick: 0, layers: [[0, D.doneAt]], deliveries: [] };
  const dt = vol * D.doneAt / (realFrom(digMul(q, 0, PM), tier) * crowd) / 4000;   // about 4000 steps whatever the pile
  let sec = 0, t = 1000;
  for (let i = 0; i < 1e5; i++, t += dt * 1000) {
    const r = pace.tick('quota', { ...p, diggers: crowd }, c, t);
    Object.assign(p, r.s);
    if (!(r.mul > 0)) return pace.doneOf(p) ? sec : Infinity;
    const want = realFrom(r.mul, tier) * dt * crowd, take = Math.min(want, Math.max(0, p.left - p.total * (1 - r.gate)));
    p.left -= take; sec += crowd * dt * take / want;
    if (take < want) return sec;   // down to the gate, which is done: finished part-way through this step
  }
  return Infinity;
}

// The smallest flat crowd that, after the first layer is missed outright (nobody digs until its date), still meets
// every later layer and has each first-day pile dug by its primary: miss dirt is added on top of cumulative targets,
// so below this a crowd that misses once never catches up. For the owner's table (not a pass/fail check).
export function recoveryAvg(o = {}) {
  const start = Date.parse(o.start ?? TUNE.simStart), noDigUntil = DUES.map(dueMs).find((t) => t > start);
  const ok = (avg) => {
    return missOnly0(simulate({ ...o, avg, noDigUntil, days: undefined, stop: (p) => p.opened === start && p.missed > 1 }));
  };
  let lo = 1, hi = TUNE.refAvg * TUNE.busyMul * 4;
  if (!ok(hi)) return { avg: null, hi };
  while (hi - lo > Math.max(1, lo * 0.05)) { const mid = Math.round((lo + hi) / 2); if (ok(mid)) hi = mid; else lo = mid; }
  return { avg: hi, hi };
}

// --check: the nine checks (BUILD-SPEC §3 S3). 1-6 are S3's reconstruction of the server design's six (that design
// is not in the repo); 7-9 are the spec's own. Runs: quiet, reference at every open date in TUNE.simStarts, busy, and
// the reference crowd with every site closed for TUNE.simPause.
export function checks(o = {}) {
  const q = o.q ?? TUNE.quotaQ, ref = TUNE.refAvg, starts = startsOf(o);
  const runs = { quiet: simulate({ ...o, q, avg: ref * TUNE.quietMul, start: starts[0] }) };
  starts.forEach((s, i) => { runs[i ? `reference ${s.slice(0, 10)}` : 'reference'] = simulate({ ...o, q, avg: ref, start: s }); });
  runs.busy = simulate({ ...o, q, avg: ref * TUNE.busyMul, start: starts[0] });
  runs.paused = simulate({ ...o, q, avg: ref, start: starts[0], pauses: TUNE.simPause });
  // the first layer missed outright (nobody digs until its date): the reference crowd should miss nothing more
  runs.recover = simulate({ ...o, q, avg: ref, start: starts[0], noDigUntil: DUES.map(dueMs).find((t) => t > Date.parse(starts[0])) });
  const refs = Object.entries(runs).filter(([k]) => k.startsWith('reference')).map(([, r]) => r);
  const out = [];
  const add = (n, name, pass, detail) => out.push({ n, name, pass: !!pass, detail });
  // 1. k-primary: no pile is dug out (st 4) before its primary, at any turnout, open date or pause
  const early = Object.entries(runs).flatMap(([k, r]) => r.piles.filter((p) => p.dugAt != null && p.dugAt < p.primary).map((p) => `${k}:${p.id}`));
  add(1, 'no pile reaches st 4 (dug) before its primary', !early.length, early.join(', ') || `none early in ${Object.keys(runs).length} runs`);
  // 2. gates: after every step, no pile is further dug than the layer schedule allows (worked out from the layer list
  //    by simweek itself, not by pace.js's gate); and the busy crowd does reach the gates and rest there
  const over = Object.entries(runs).flatMap(([k, r]) => r.piles.filter((p) => p.overGate).map((p) => `${k}:${p.id} x${p.overGate}`));
  const busyRest = runs.busy.piles.filter((p) => p.opened != null && p.restedBeforeDue > 0).length;
  add(2, 'layer gates hold: never dug past the schedule before its date; the busy crowd rests at the gates', !over.length && busyRest > 0,
    `${over.length ? 'over the schedule: ' + over.join(', ') : 'never over the schedule'}; ${busyRest} busy piles rested at a gate`);
  // 3. bigger money = more work, measured: shovel-seconds through pace.tick for piles 3x apart in volume, the same pile
  //    with 1 and 4 diggers, and a higher tier; and for the real piles, in step with their volume and ~ L^3
  const set = pileSet().sort((a, b) => a.rec.money.usd - b.rec.money.usd), V = set[0].total;
  const s1 = shovelSeconds(V, { q }), s3 = shovelSeconds(3 * V, { q }), s1x4 = shovelSeconds(V, { q, crowd: 4 }), t6 = shovelSeconds(V, { q, tier: 6 }), t6x3 = shovelSeconds(3 * V, { q, tier: 6 });
  const hrs = set.map((p) => shovelSeconds(p.total, { q }) / 3600);
  const mono = set.every((p, i) => !i || p.total >= set[i - 1].total * 0.98);
  const near = (a, b, tol = 0.01) => Math.abs(a / b - 1) < tol;
  const prop = set.every((p, i) => near(hrs[i] / hrs[0], p.total / set[0].total) && near(p.total / set[0].total, p.L ** 3 / set[0].L ** 3, 0.03));
  add(3, 'shovel-hours grow with big money, in proportion to volume (~ L^3), not with the crowd', mono && prop && near(s3 / s1, 3) && near(s1x4, s1) && near(t6x3 / t6, 3),
    `3x volume ${(s3 / s1).toFixed(3)}x (tier 6 ${(t6x3 / t6).toFixed(3)}x), 4 diggers ${(s1x4 / s1).toFixed(3)}x; ` + set.map((p, i) => `${p.id} ${Math.round(hrs[i])} h`).join(', '));
  // 4. winnable and losable: the reference crowd has no counted miss at the day-one sites at any open date, and when it
  //    misses the first layer outright it catches up within the next (no other miss); the quiet crowd misses some.
  //    Sites the convoy opens later are reported in the table, not checked: they get whatever time is left.
  const refMiss = refs.map((r) => firstDay(r).reduce((s, p) => s + p.counted, 0)), quietMiss = runs.quiet.piles.reduce((s, p) => s + p.missed, 0);
  const rec = firstDay(runs.recover);
  add(4, `reference crowd (${ref} online) meets every layer at every open date, and catches up one missed layer within the next; quiet (${(ref * TUNE.quietMul).toFixed(1)}) misses some`,
    refMiss.every((n) => n === 0) && missOnly0(runs.recover) && quietMiss > 0,
    `reference counted misses ${refMiss.map((n, i) => `${starts[i].slice(0, 10)} ${n}`).join(', ')}; first layer missed: ${rec.map((p) => `${p.id} ${p.missed} missed, dug ${day(p.dugAt)}`).join(', ')}; quiet misses ${quietMiss}`);
  // 5. deliveries: dated, no bigger than one layer's slice of the pile, smaller each time (square root)
  const bad5 = [];
  for (const p of runs.reference.piles) {
    const slice = p.layers > 1 ? TUNE.layerTop / (p.layers - 1) * p.vol0 : p.vol0;
    p.dels.forEach(([at, v], i) => { if (!(v > 0) || v > slice || (i && (at <= p.dels[i - 1][0] || v > p.dels[i - 1][1] + 1e-9))) bad5.push(`${p.id}#${i}`); });
  }
  add(5, 'each delivery is under one layer of the pile and shrinks as the money adds up', !bad5.length, bad5.join(', ') || runs.reference.piles.map((p) => `${p.id} ${p.dels.length}x ~${Math.round(p.dels[0]?.[1] ?? 0)} m3`).join(', '));
  // 6. r-onramp: on paper, a fresh code reaches onrampTier within onrampMin minutes of steady digging (duty 0.6); and in
  //    the sim, at the reference crowd, counted in site minutes from arrival (locked-out minutes included), at least
  //    onrampShare of new codes that stay that long get there, and no more than lockMax of visitor-minutes are locked out
  let tmin = 0;
  for (let t = 0; t < TUNE.onrampTier; t++) tmin += (NEEDS[t + 1] - NEEDS[t]) / (FULL[t] * 0.6) / 60;
  const lock = Math.max(...refs.map((r) => r.lockShare)), share = Math.min(...refs.map((r) => r.onrampShare ?? 0));
  add(6, `a fresh code reaches tier ${TUNE.onrampTier} within ${TUNE.onrampMin} min; the reference crowd is locked out <= ${pct(TUNE.lockMax)} of the time`,
    tmin <= TUNE.onrampMin && share >= TUNE.onrampShare && lock <= TUNE.lockMax,
    `${tmin.toFixed(1)} min of steady digging on paper; simulated, ${pct(share)} of new codes (worst open date) reach it within ${TUNE.onrampMin} site minutes (need ${pct(TUNE.onrampShare)}); ` +
    `locked out ${refs.map((r) => pct(r.lockShare)).join(' / ')} of visitor-minutes (max ${pct(TUNE.lockMax)})`);
  // 7. a layer counts as missed (adds dirt) only if its site was open >= missMinDays of it; and no counted miss dirt is
  //    ever lost (after a pause the last layers fall due after the last delivery date: it is delivered at once)
  const sch = PILES.find((p) => p.id === 'schumer-ny'), vol0 = 1e5;
  const due0 = layersFor(sch, Date.parse('2026-12-01T00:00:00Z'))[0].dueMs;
  const tryOpen = (daysBefore) => {
    const openedAt = due0 - daysBefore * DAY, layers = layersFor(sch, openedAt), p = { w: sch.w, kind: 'person', total: vol0, left: vol0, vol0, openedAt, lastTick: due0 - 1000, layers, deliveries: [] };
    const r = pace.tick('quota', p, { ...P, ...CFG.kinds.person, q }, due0 + 1000);
    return { missed: r.missed, adds: r.s.pend + r.deliver.filter((d) => d.why === 'missed').reduce((s, d) => s + d.vol, 0) };
  };
  const short = tryOpen(TUNE.missMinDays - 1), long = tryOpen(TUNE.missMinDays + 1);
  const lost = Object.entries(runs).flatMap(([k, r]) => r.piles.filter((p) => p.pendLeft > 0).map((p) => `${k}:${p.id} ${Math.round(p.pendLeft)} m3`));
  const pausedMissDirt = runs.paused.piles.reduce((s, p) => s + p.missDirt, 0), quietMissDirt = runs.quiet.piles.reduce((s, p) => s + p.missDirt, 0);
  add(7, `a miss counts only if the site was open >= ${TUNE.missMinDays} days of the layer; counted miss dirt is never lost`,
    short.missed === 1 && short.adds === 0 && long.missed === 1 && long.adds > 0 && !lost.length && quietMissDirt > 0,
    `open ${TUNE.missMinDays - 1} d: missed ${short.missed}, adds ${Math.round(short.adds)} m3; open ${TUNE.missMinDays + 1} d: missed ${long.missed}, adds ${Math.round(long.adds)} m3; ` +
    `${lost.length ? 'LOST ' + lost.join(', ') : 'none left undelivered'} (miss dirt delivered: quiet ${Math.round(quietMissDirt)} m3, paused ${Math.round(pausedMissDirt)} m3)`);
  // 8. no tier 0-12 hits the min/max clamp at this q
  const raw = FULL.map((_, t) => q * shareOf(t)), clamped = raw.map((v, t) => (v <= PM[0] || v >= PM[1] ? t : -1)).filter((t) => t >= 0);
  add(8, `no tier 0-12 hits the min/max clamp at q ${q}`, !clamped.length, `bite x${raw[0].toPrecision(2)} (tier 0) to x${raw[12].toPrecision(2)} (tier 12); clamp [${PM[0]}, ${PM[1]}]${clamped.length ? '; clamped: ' + clamped.join(',') : ''}`);
  // 9. with the proposed needs, no code in tiers.json is above tier 11 at launch
  const top = Math.max(...FIX.top), t9 = tierOfProposed(top);
  add(9, 'proposed needs: nobody in tools/fixtures/tiers.json above tier 11', t9 <= 11, `top total ${top.toExponential(2)} -> tier ${t9}; needs 10-12 ${NEEDS_PROPOSED.slice(10).map((n) => n.toExponential(1)).join(', ')}${FIX.estimate ? ' (fixture is an ESTIMATE)' : ''}`);
  return { q, runs, out, pass: out.every((x) => x.pass) };
}

function table(q, runs, extra = {}) {
  const t = (k, v, note) => console.log(`  ${k.padEnd(18)} ${String(v).padEnd(30)} ${note}`);
  const refs = Object.entries(runs).filter(([k]) => k.startsWith('reference')).map(([, r]) => r);
  const fourth = (r) => r.convoy.find((x) => x.open > TUNE.openMax);
  const conv = (r) => (fourth(r) ? `4th site (${fourth(r).site}) on day ${Math.round((fourth(r).at - r.o.start) / DAY)}` : 'never a 4th site') +
    (r.convoy.length ? `; ${r.convoy.map((x) => `${x.site} ${day(x.at)}`).join(', ')}` : '');
  console.log('\nCalibration table for the owner (BUILD-SPEC §5.8):');
  t('layers', 'by time from the site\'s opening', 'each filing date at doneAt x (days since opening / days to the primary); the primary is the last layer (lead\'s assumption)');
  t('quotaQ', q, `real m3 per shovel-second at senator piles (--solve q: opens ${TUNE.simStarts.map((s) => s.slice(0, 10)).join(', ')}, a ${TUNE.simPause.map(([, n]) => n).join('+')}-day closure, first layer missed once)`);
  t('aheadMul', TUNE.aheadMul, 'a met layer is dug on into the next at this share of the rate, instead of resting');
  t('locked out', refs.map((r) => pct(r.lockShare)).join(' / '), `reference crowd: visitor-minutes at the sites with no senator pile to dig (max ${pct(TUNE.lockMax)}); busy ${pct(runs.busy.lockShare)}, quiet ${pct(runs.quiet.lockShare)}`);
  t('at rest', firstDay(runs.reference).map((p) => `${p.id.split('-')[0]} ${pct(p.restShare)}`).join(', '), 'reference crowd: share of the time each day-one pile cannot be dug');
  t('deliveryFrac', TUNE.deliveryFrac, 'share of a filing quarter\'s money delivered as dirt');
  t('missMinDays', TUNE.missMinDays, 'days a site must be open in a layer for a miss to count');
  t('missFrac / missCap', `${TUNE.missFrac} / ${TUNE.missCap}`, 'a counted miss adds this share of the shortfall, at most this share of the pile');
  t('one missed layer', firstDay(runs.recover).every((p) => p.missed === 1) ? 'caught up within the next' : 'NOT caught up', `reference crowd, first layer missed outright: ${firstDay(runs.recover).map((p) => `${p.id.split('-')[0]} ${p.missed} missed`).join(', ')}`);
  if (extra.recovery) t('recovery crowd', extra.recovery.avg == null ? `> ${extra.recovery.hi} online` : `${extra.recovery.avg} online`, 'smallest flat crowd that misses the first layer outright and misses nothing more');
  t('finalHold', TUNE.finalHold, 'share of the pile held back until the primary');
  t('openMax', `${TUNE.openMax} (+1 per ${TUNE.perOpen} online, ${TUNE.sustainDays}-day average, cap ${TUNE.openMaxCap})`, 'sites open at once (pace.js sites.openMax); a slot frees only when a site\'s piles are all finished');
  t('convoy', `${TUNE.convoyMilesPerSiteHour} mi per person-hour at sites`, `miles past a stop carry over; road miles ${['az', 'ct', 'hi'].map((id) => `${id} ${siteById.get(id).miles}`).join(', ')}`);
  if (extra.c60) t('  crowd 60', '', conv(extra.c60));
  t('  crowd 15', '', conv(runs.reference));
  t('  busy', '', conv(runs.busy));
  const late = runs.reference.piles.filter((p) => p.opened != null && p.opened !== runs.reference.o.start);
  if (late.length) t('late sites (15)', '', late.map((p) => `${p.id} opened ${day(p.opened)}, ${(100 * p.prog).toFixed(0)}% dug by the end, ${p.missed} missed`).join('; '));
  t('boostCap', TUNE.boostCap, 'no boost stacks past this');
  t('awayMul', `${TUNE.awayMul} for ${TUNE.awayMin} min after ${TUNE.awayDays} days`, 'r-away (not simulated)');
  t('homeMul', TUNE.homeMul, 'w-plates own-state bonus (not simulated)');
  t('onramp', `tier ${TUNE.onrampTier} in ${TUNE.onrampMin} min`, `r-onramp target; at least ${pct(TUNE.onrampShare)} of new codes`);
  t('needs 10-12', NEEDS_PROPOSED.slice(10).map((n) => n.toExponential(1)).join(', '), 'proposed (shared/ladder.js NEXT_NEEDS)');
  t('crowd model', `refAvg ${TUNE.refAvg}, hub ${TUNE.hubShare}, quiet x${TUNE.quietMul}, busy x${TUNE.busyMul}`, 'assumptions; arrivals pick a pile weighted by its bite (--pick even to compare)');
}

const isMain = !!process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  if (args.tune) {
    const want = {};
    for (const kv of String(args.tune).split(',').map((x) => x.trim()).filter(Boolean)) { const [k, v] = kv.split('='); want[k] = v === undefined || v === '' ? NaN : Number(v); }
    const r = validateTune(want, { sim: true });
    if (!r.ok) { console.log('--tune refused:\n  ' + r.errors.join('\n  ')); process.exit(1); }
    applyTune(r.clean, { sim: true });
    console.log(`tuned for this run: ${Object.entries(r.clean).map(([k, v]) => `${k}=${v}`).join(', ')}`);
    if (args.solve) args.dry = '1';   // a q solved under other numbers is never written into shared/tune.js
  }
  if (args.legacy) {
    if (args.avg || args.trend) run('custom', { avg: num('avg', 10), trend: args.trend || 'flat' });
    else for (const [name, o] of Object.entries(SCENARIOS)) if (!args.scenario || args.scenario === name) run(name, o);
  } else {
    // --pause 60:21[,200:7]  every site closed from day 60 for 21 days (and day 200 for 7)
    const pauses = args.pause ? args.pause.split(',').map((x) => x.split(':').map(Number)) : undefined;
    const o = { trend: args.trend, hub: args.hub !== undefined ? num('hub', TUNE.hubShare) : undefined, duty: num('duty', 0.6), back: num('return', 0.5), session: num('session', 8),
      seed: num('seed', 1), start: args.start, days: args.days ? num('days', 0) : undefined, every: num('every', 30), ladder: args.ladder, pick: args.pick, pauses,
      open: args.open ? args.open.split(',') : undefined, q: args.q !== undefined ? num('q', TUNE.quotaQ) : undefined };
    if (args.solve) {
      const q = solveQ({ ...o, q: undefined });
      if (q == null) { console.log('no q up to 1 lets the reference crowd meet every layer'); process.exit(1); }
      console.log(`solved quotaQ = ${q} (reference crowd ${TUNE.refAvg} online, no counted miss at the day-one sites, opens ${startsOf(o).map((s) => s.slice(0, 10)).join(' / ')}, the closure run, and only the first layer missed when it is missed outright)`);
      if (!args.dry) { writeQ(q); console.log('wrote shared/tune.js'); }
    } else if (args.check) {
      const r = checks(o);
      for (const [name, run] of Object.entries(r.runs)) print(name, run);
      table(r.q, r.runs, { recovery: recoveryAvg({ ...o, q: r.q }), c60: simulate({ ...o, q: r.q, avg: 60, start: startsOf(o)[0] }) });
      console.log('\nChecks:');
      for (const c of r.out) console.log(`  ${c.pass ? 'PASS' : 'FAIL'}  ${c.n}. ${c.name}: ${c.detail}`);
      console.log(r.pass ? '\nall checks pass' : '\nSOME CHECKS FAIL');
      process.exit(r.pass ? 0 : 1);
    } else if (args.avg || args.json) {
      const r = simulate({ ...o, avg: num('avg', TUNE.refAvg) });
      if (args.json) console.log(JSON.stringify(r, null, 1)); else print('custom', r);
    } else {
      for (const [name, m] of [['quiet', TUNE.quietMul], ['reference', 1], ['busy', TUNE.busyMul]]) print(name, simulate({ ...o, avg: TUNE.refAvg * m }));
    }
  }
}
