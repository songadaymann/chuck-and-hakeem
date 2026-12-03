// Piles in the World v2 (BUILD-SPEC §1, §2.3, §2.4): defs, lazy creation (ensurePiles), runtime state, pacing ticks,
// digging, deliveries, the `pl` rows, saving. No cloudflare: import (V10).
//
// Storage per pile (non-legacy):
//   p:<id>:def  the def (frozen L, cells, size...), written once when its site first opens
//   p:<id>:s    { st, hold, mode, since, base, for, left, gen, k, kAt, openedAt, pausedMs, deliveries, missed, bombs,
//                 lastBomb, credited, co:[noAnswer,message,spoke], resolved, lastTick, changedAt }
//   p:<id>:t    Float32 thickness per cell (metres)
//   top:<w>     top 20 diggers of the pile: [[hid, name, dug]]
import { CFG, digMul } from '../../shared/config.js';
import { DirtGrid } from '../../shared/grid.js';
import { PILES, pileById, siteById, sizeOf, lOf, gridOf, layersFor, deliveriesFor } from '../../shared/piles.js';
import { ST, ST_FINISHED } from '../../shared/proto.js';
import { TUNE } from '../../shared/tune.js';
import * as pace from '../../shared/pace.js';
import { isOpen, isLive } from './sites.js';

const P = CFG.pace, D = CFG.dirt, B = CFG.bomb;
export const defKey = (id) => `p:${id}:def`;
export const sKey = (id) => `p:${id}:s`;
export const tKey = (id) => `p:${id}:t`;
export const topKey = (w) => `top:${w}`;
export const TOP_N = 20;
// States an admin may hold a pile in; 7 (changed) is a one-off halving and the pile goes on.
export const HOLDS = new Set([ST.in, ST.out, ST.archived, ST.won, ST.lost, ST.ducked]);   // W2 integration: vote results listed statically (S6)
// f-shovel ring (events.js ringIn sets ringUntil and ringX = EV.ring.mul): a bite on a rung pile is worth ringX more
const ringMul = (rt, now) => (rt.ringUntil > now && rt.ringX > 0 ? rt.ringX : 1);
const sig = (v) => (Number.isFinite(v) ? Number(v.toPrecision(3)) : 0);
const clean = (o) => { for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k]; return o; };

// The def for a registry record, sized now (frozen from then on: a later money change never moves it).
export function makeDef(rec, now) {
  const site = siteById.get(rec.site), slot = site?.slots?.[rec.slot ?? 0] || { x: 0, z: 0, facing: 0 };
  const size = sizeOf(rec), L = lOf(size), g = gridOf(L);
  const mode = CFG.kinds[rec.kind]?.mode ?? 'deadline';
  return clean({
    id: rec.id, w: rec.w, kind: rec.kind, site: rec.site, slot: rec.slot ?? 0, chamber: rec.chamber, name: rec.name, title: rec.title ?? '',
    x: rec.x ?? slot.x, z: rec.z ?? slot.z, facing: rec.facing ?? slot.facing ?? 0,
    L, cells: g.cells, size, peak: g.peak, radius: g.radius, seed: rec.seed ?? rec.w,
    bust: rec.bust ? { id: rec.bust.id, v: rec.bust.v, scale: L } : undefined,
    prop: rec.prop ? { id: rec.prop.id ?? rec.prop, title: rec.prop.title ?? '' } : undefined,
    size0: size, money: rec.money ? { ...rec.money } : undefined, primary: rec.primary, lobbies: (rec.lobbies || []).slice(),
    dir: rec.dir === 'bury' ? 'bury' : 'dig', mode, voice: rec.voice, bioguide: rec.bioguide, at: now,
  });
}

export function freshState(def, grid, openedAt, now) {
  return { st: ST.open, hold: null, mode: null, since: now, base: 0, for: Date.parse(def.primary) || null, left: grid.total, gen: 0, k: 0, kAt: openedAt || now, kPaused: 0, kBase: 0, pend: 0,
    openedAt: openedAt || now, pausedMs: 0, deliveries: [], missed: 0, bombs: 0, lastBomb: 0, credited: 0, co: [0, 0, 0], resolved: null, lastTick: now, changedAt: 0 };
}

// One pile held in memory.
export class Pile {
  constructor(def, s, t) {
    this.def = def;
    this.id = def.id; this.w = def.w; this.site = def.site; this.kind = def.kind;
    this.grid = new DirtGrid(def);
    this.vol0 = this.grid.total;
    if (t) {
      const a = new Float32Array(t), g = this.grid;
      for (let k = 0; k < a.length && k < g.h.length; k++) { const v = g.floor[k] + Math.max(0, a[k]); if (v < g.h[k]) g.h[k] = v; }
      g.recount();
    }
    this.s = { ...freshState(def, this.grid, s?.openedAt, s?.since ?? Date.now()), ...(s || {}) };
    if (Number.isFinite(this.s.left)) this.grid.left = Math.min(this.grid.left, this.s.left);
    this.stamp = new Uint32Array(this.grid.h.length);
    if (t) for (let k = 0; k < this.stamp.length; k++) if (this.grid.h[k] < this.grid.h0[k]) this.stamp[k] = 1;
    this.sent = this.grid.toCm();
    this.q = 0; this.diggers = 0; this.work = 0; this.lastTune = 0; this.mul0 = 0; this.gate = CFG.dirt.doneAt; this.held = false;
    this.here = 0; this.hereAt = 0;
    this.top = [];
    this.dirty = false; this.topDirty = false;
    this.layers = []; this.deliveries = [];
    this.schedule();
  }
  get gen() { return this.s.gen | 0; }
  // Layer and delivery schedule from the site's open time and paused time (piles.js layersFor / deliveriesFor).
  schedule() {
    if (this.def.primary) {
      this.layers = layersFor(this.def, this.s.openedAt, this.s.pausedMs);
      this.deliveries = deliveriesFor(this.def, this.vol0, this.s.openedAt, TUNE.deliveryFrac);
    } else { this.layers = []; this.deliveries = []; }
  }
  mark(t) { const g = this.grid, st = this.stamp, sent = this.sent; return (k) => { const cm = g.cm(k); if (cm !== sent[k]) { sent[k] = cm; st[k] = t; } }; }
}

// ---- settings
export function modeOf(core, rt) { return core.ctl2.pile?.[rt.id]?.mode || rt.s.mode || rt.def.mode || CFG.kinds[rt.kind]?.mode || 'deadline'; }
// The pacing numbers for a pile: code defaults, then its kind's (CFG.kinds), then admin (ctl2.kind, ctl2.pile).
export function ctlOf(core, rt) {
  const { mode, ...kind } = CFG.kinds[rt.kind] || {};
  const c = { ...P, bombAt: B.at, bombEvery: B.gapSec / 60, ...kind, ...(core.ctl2.kind?.[rt.kind] || {}), ...(core.ctl2.pile?.[rt.id] || {}) };
  if (c.min > c.max) c.min = c.max;
  c.fixed = Number.isFinite(c.fixed) ? c.fixed : null;
  return c;
}
const primaryMs = (rt) => Date.parse(rt.def.primary);
export const deadlineOf = (core, rt) => (modeOf(core, rt) === 'deadline' ? (rt.s.for ?? primaryMs(rt)) : primaryMs(rt));

// The state object shared/pace.js works on (its header lists the fields; layers/quota read the layer clock fields
// and work out layers and deliveries from `rec` + openedAt + pausedMs themselves).
export function paceState(core, rt, now) {
  const s = rt.s, c = ctlOf(core, rt);
  return {
    w: rt.w, kind: rt.kind, total: rt.grid.total, left: rt.grid.left, vol0: rt.vol0, since: s.since, base: s.base, deadline: deadlineOf(core, rt),
    state: s.hold === ST.in ? 'in' : s.hold === ST.out ? 'out' : 'play', fixed: c.fixed, q: rt.q, diggers: rt.diggers,
    // W2 integration: an event with its own layer list (cloture preset) is paced on those layers, not the registry's
    rec: Array.isArray(rt.def.lay) && rt.def.lay.length ? undefined : rt.def, ...(Array.isArray(rt.def.lay) && rt.def.lay.length ? { layers: rt.layers } : {}),
    st: s.hold != null && HOLDS.has(s.hold) ? s.hold : s.hold === ST.changed ? ST.changed : s.st,
    openedAt: s.openedAt, siteOpen: isLive(core, rt.site), pausedMs: s.pausedMs || 0, lastTick: s.lastTick,
    k: s.k, kAt: s.kAt, kPaused: s.kPaused, kBase: s.kBase, pend: s.pend, primary: primaryMs(rt),
  };
}

export const autoOf = (core, rt) => modeOf(core, rt) === 'deadline' && rt.s.hold == null && ctlOf(core, rt).fixed == null;

// What one bite of this tier is worth on this pile right now (multiple of the tool's normal depth). A layered pile at
// its gate (resting, or the final layer before the primary) is worth nothing until the gate moves.
export function mulOf(core, rt, tier, now) {
  const c = ctlOf(core, rt);
  const mode = modeOf(core, rt);
  const ring = ringMul(rt, now);
  if (mode === 'deadline') return (c.fixed != null ? c.fixed : pace.mulOf(paceState(core, rt, now), c, tier)) * ring;
  if (rt.held) return 0;
  if (rt.s.hold === ST.out) return P.superRate;
  const f = Number.isFinite(rt.f) ? rt.f : 1;   // W2 integration: dig-ahead rate factor from pace.tick (S3b)
  if (c.fixed != null) return c.fixed * f * ring;
  const q = mode === 'quota' ? pace.quota.q(c) : rt.q;
  return digMul(q * f, tier, [c.min, c.max, c.boost]) * ring;
}

// The state a pile shows: an admin hold, else the site's (sealed while shut, rest while resting), else its pacing state.
export function stOf(core, rt) {
  const s = rt.s;
  if (s.hold != null && HOLDS.has(s.hold)) return s.hold;
  if (!isOpen(core, rt.site)) return rt.grid.done ? ST.dug : ST.sealed;   // W2 integration: a dug pile at a closed site stays dug
  if (!isLive(core, rt.site)) return rt.grid.done ? ST.dug : ST.rest;
  if (s.hold === ST.changed && (s.st === ST.open || s.st === ST.rest || s.st === ST.final)) return ST.changed;   // the sign says why (pl mul0 0 = resting)
  return s.st;
}

// Can it be dug right now?
export function activeOf(core, rt, now) {
  if (rt.grid.done) return false;
  const st = stOf(core, rt);
  if (!(st === ST.open || st === ST.final || st === ST.changed)) return false;
  return modeOf(core, rt) !== 'deadline' || now < deadlineOf(core, rt);
}

// ---- pacing: the tuner (every tuneSec) and one tick
export function tunePile(core, rt, now, force) {
  if (!rt.lastTune) rt.lastTune = now;
  const mode = modeOf(core, rt), c = ctlOf(core, rt), ps = paceState(core, rt, now), t = { lastTune: rt.lastTune, work: rt.work };
  const r = mode === 'deadline' || typeof pace.tuneFor !== 'function' ? pace.tune(ps, c, t, now, force) : pace.tuneFor(mode, ps, c, t, now, force);
  rt.lastTune = r.lastTune; rt.diggers = r.diggers; rt.work = r.work;
  if (mode === 'quota') rt.q = pace.quota.q(c); else rt.q = r.q;
}

// The pacing fields pace.tick hands back to store (layers/quota): see shared/pace.js.
const S_FIELDS = ['k', 'kAt', 'kPaused', 'kBase', 'pend', 'pausedMs', 'lastTick'];

// One pacing step: state, layer, gate, deliveries due. Returns true if the state a room sees changed.
export function tickPile(core, rt, now) {
  const s = rt.s, was = rt.shown ?? stOf(core, rt);
  if (!(s.hold != null && HOLDS.has(s.hold))) {
    const mode = modeOf(core, rt), r = pace.tick(mode, paceState(core, rt, now), ctlOf(core, rt), now);
    if (Number.isInteger(r.st) && r.st !== s.st && isLive(core, rt.site)) { s.st = r.st === ST.changed ? ST.open : r.st; rt.dirty = true; }
    if (r.s && typeof r.s === 'object') {
      const paused = s.pausedMs;
      for (const k of S_FIELDS) if (k in r.s && r.s[k] !== s[k]) { s[k] = r.s[k]; if (k !== 'lastTick') rt.dirty = true; }
      if (s.pausedMs !== paused) rt.schedule();
    } else {
      if (Number.isInteger(r.k) && r.k !== s.k) { s.k = r.k; s.kAt = now; rt.dirty = true; }
      s.lastTick = now;
    }
    if (r.missed > 0) { s.missed = (s.missed || 0) + r.missed; rt.dirty = true; }
    rt.mul0 = r.mul;
    rt.f = Number.isFinite(r.f) ? r.f : (r.mul > 0 ? 1 : 0);
    rt.gate = Number.isFinite(r.gate) ? r.gate : D.doneAt;
    rt.held = mode !== 'deadline' && (r.mul === 0 || rt.grid.progress >= rt.gate - 1e-12) && s.hold !== ST.out;
    for (const d of r.deliver || []) pour(core, rt, d, now);
  }
  const st = rt.shown = stOf(core, rt);
  if (st !== was) { rt.dirty = true; core.note('st', `${rt.id}:${st}`, now); }
  return st !== was;
}

// Dirt back on (a delivery, a missed layer): the pile is refilled toward its first shape, its generation moves on so
// every copy is replaced rather than merged, and it is written at once (a restart must not lose dirt that went UP).
export function pour(core, rt, d, now) {
  const s = rt.s;
  if (d.why === 'delivery' && s.deliveries.some((x) => x[0] === d.at)) return 0;
  const t = core.bump();
  const poured = rt.grid.refill(d.vol, rt.mark(t));
  s.gen = (s.gen + 1) % 65536;
  if (d.why === 'delivery') s.deliveries.push([d.at, Math.round(poured * 10) / 10, now]);
  s.left = rt.grid.left;
  rt.dirty = true; core.dirty = true; core.saveSoon(true);
  core.note(d.why || 'delivery', `${rt.id}:${Math.round(poured)}`, now);
  return poured;
}

// st 7 (changed): the pile's remaining dirt is halved on the spot, everywhere at once. Dirt only goes down, so rooms
// merge it like digging; the sign says why.
export function halve(core, rt, now) {
  const g = rt.grid, t = core.bump(), mark = rt.mark(t);
  for (let k = 0; k < g.h.length; k++) { const nh = g.floor[k] + (g.h[k] - g.floor[k]) / 2; if (nh < g.h[k]) { g.h[k] = nh; mark(k); } }
  const was = g.left;
  g.recount(); g.left = Math.min(g.left, was / 2);
  rt.s.left = g.left; rt.s.changedAt = now;
  rt.dirty = true; core.dirty = true;
  core.note('changed', rt.id, now);
}

// Set by admin: hold a pile in st 5/6/13, change it (7: halve once), or let it go (null).
export function setSt(core, rt, st, now) {
  if (rt.kind === 'event' && (rt.s.hold === ST.won || rt.s.hold === ST.lost || rt.s.hold === ST.ducked)) return false;   // W2 integration: a resolved vote stays resolved
  if (st === null) { rt.s.hold = null; }
  else if (st === ST.changed) { if (rt.s.hold !== ST.changed) { rt.s.hold = ST.changed; halve(core, rt, now); } }
  else if (HOLDS.has(st)) rt.s.hold = st;
  else return false;
  rt.dirty = true;
  tickPile(core, rt, now);
  return true;
}

// ---- digging
// One op on the piles of one site. Returns { vol, w } (full-strength m3 credited, and the pile that took most).
export function digAt(core, list, op, live, now) {
  const [x, z, r, depth, tier] = op, tool = CFG.tools[tier];
  let vol = 0, best = 0, w = null;
  for (const rt of list) {
    if (!live.get(rt) || !rt.grid.inside(x, z)) continue;
    const auto = autoOf(core, rt);
    if (auto) { const sg = pace.surge({ state: 'play', fixed: null, diggers: rt.diggers, q: rt.q }, rt.work); rt.diggers = sg.diggers; rt.q = sg.q; }
    const rate = mulOf(core, rt, tier, now);
    if (!(rate > 0)) continue;
    // a layered pile may not be dug past its gate: a bite that could cross it is made shallower (never deeper)
    let d = depth * rate;
    if (Number.isFinite(rt.gate) && rt.gate < D.doneAt && modeOf(core, rt) !== 'deadline') {
      const allowed = (rt.gate - rt.grid.progress) * rt.grid.total, most = Math.PI * r * r * d / 2;
      if (allowed <= 0) continue;
      if (most > allowed) d *= allowed / most;
    }
    const v = rt.grid.dig(x, z, r, d, rt.mark(core.tick));
    if (v <= 0) continue;
    rt.work += pace.workOf(tier, v, rate, r);
    const full = v / rate;
    vol += full; rt.s.credited += full; rt.dirty = true;
    if (full > best) { best = full; w = rt.w; }
    const rem = pace.remOf({ total: rt.grid.total, left: rt.grid.left });
    if (auto && rem < 0.5) rt.grid.left = Math.min(rt.grid.left, rt.grid.total * (1 - D.doneAt));   // the last crumbs: call it done
    rt.s.left = rt.grid.left;
    if (rt.grid.done || (Number.isFinite(rt.gate) && rt.grid.progress >= rt.gate - 1e-12 && modeOf(core, rt) !== 'deadline')) { tickPile(core, rt, now); live.set(rt, activeOf(core, rt, now) && !rt.held); }
  }
  return { vol, w };
}

// Cells changed since `since`, as [cell, cm, cell, cm...].
export function cellsSince(rt, since) {
  const st = rt.stamp, out = [];
  for (let k = 0; k < st.length; k++) if (st[k] > since) out.push(k, rt.grid.cm(k));
  return new Uint16Array(out);
}

// A room's copy, offered after we restarted: anything it has lower was dug before we lost it. Same generation only.
export function healPile(core, rt, gen, cm) {
  if (gen !== rt.gen || !cm) return false;
  const g = rt.grid, was = g.left, a = cm instanceof Uint16Array ? cm : new Uint16Array(cm);
  let t = 0;
  for (let k = 0; k < a.length && k < g.h.length; k++) if (g.mergeCm(k, a[k])) { if (!t) t = core.bump(); rt.stamp[k] = t; rt.sent[k] = g.cm(k); }
  if (!t) return false;
  g.recount(); g.left = Math.min(g.left, was); rt.s.left = g.left; rt.dirty = true;
  return true;
}

// ---- `pl` rows (proto.js PL): [w, st, mul0, q, au, dg, k, dueMs, prog1e5, layerProg1e5, deadlineMs]
export function plRow(core, rt, now) {
  const s = rt.s, mode = modeOf(core, rt), c = ctlOf(core, rt), auto = autoOf(core, rt);
  const prog = rt.grid.progress, L = rt.layers, k = Math.min(s.k | 0, Math.max(0, L.length - 1));
  const from = k > 0 ? L[k - 1].to : 0, to = L[k]?.to ?? D.doneAt;
  const layerProg = to > from ? Math.max(0, Math.min(1, (prog - from) / (to - from))) : 0;
  const due = mode === 'deadline' ? pace.finishAt(deadlineOf(core, rt), s.since, c.finishBy) : (L[k]?.dueMs ?? primaryMs(rt));
  return [rt.w, stOf(core, rt), sig(mulOf(core, rt, 0, now)), sig(rt.q), auto ? 1 : 0, Math.round(rt.diggers), k, Number.isFinite(due) ? due : 0,
    Math.round(prog * 1e5), Math.round(layerProg * 1e5), deadlineOf(core, rt) || 0];
}

// The def as clients get it (§2.3): the stored def plus what moves.
export function clientDef(core, rt) {
  const d = rt.def, s = rt.s;
  return { ...d, mode: modeOf(core, rt), st: stOf(core, rt), layers: rt.layers.map((l) => [l.dueMs, l.to]), deliveries: rt.deliveries.map(([t, v]) => [t, Math.round(v)]),
    lobbies: d.lobbies || [], note: core.ctl2.pile?.[rt.id]?.note || '', ...(core.ctl2.pile?.[rt.id]?.song ? { song: core.ctl2.pile[rt.id].song } : {}),
    ...(modeOf(core, rt) === 'deadline' ? { deadline: deadlineOf(core, rt) } : {}) };
}

// ---- top lists: rows [hid, name, dug], best first, at most TOP_N
export function offerTop(rt, hid, name, dug) {
  if (typeof hid !== 'string' || !hid || hid.length > 16 || !(dug > 0)) return false;
  const t = rt.top, i = t.findIndex((r) => r[0] === hid);
  if (i >= 0) { if (dug <= t[i][2] && name === t[i][1]) return false; t[i] = [hid, name, Math.max(dug, t[i][2])]; }
  else { if (t.length >= TOP_N && dug <= t[t.length - 1][2]) return false; t.push([hid, name, dug]); }
  t.sort((a, b) => b[2] - a[2]);
  if (t.length > TOP_N) t.length = TOP_N;
  rt.topDirty = true;
  return true;
}

// ---- lazy creation and loading
// The registry piles that should have a def now: person piles, not archived, not awaiting confirmation, at a site
// that holds a slot.
export const wanted = (core) => PILES.filter((p) => p.kind === 'person' && !p.archived && !p.confirm && isOpen(core, p.site) && !siteById.get(p.site)?.hub);

// Bring a pile into memory from what is stored under p:<id>: (a Map from storage.list), or null if it has no def.
export function fromStored(m, id, w, top) {
  const def = m.get(defKey(id));
  if (!def) return null;
  const rt = new Pile(def, m.get(sKey(id)), m.get(tKey(id)));
  if (Array.isArray(top)) rt.top = top.filter((r) => Array.isArray(r) && r.length === 3).slice(0, TOP_N);
  return rt;
}

// Idempotent: every pile that should have a def gets one (written with its first state, in one put), and every pile
// with a def at an open site is in memory. Existing defs are never changed (L is frozen). Returns the ids created.
export async function ensurePiles(core, now, loading = false) {
  const made = [];
  for (const rec of wanted(core)) {
    if (core.piles.has(rec.id)) continue;
    const m = await core.storage.list({ prefix: `p:${rec.id}:` });
    const top = await core.storage.get(topKey(rec.w));
    let rt = fromStored(m, rec.id, rec.w, top);
    if (rt) {
      // A site that was shut and opens again owes nothing for the shut time: deliveries count from now.
      if (!loading) { rt.s.lastTick = now; rt.dirty = true; }
    } else {
      const def = makeDef(rec, now), site = core.sites?.[rec.site];
      rt = new Pile(def, null, null);
      rt.s = freshState(def, rt.grid, site?.openedAt || now, now);
      rt.schedule();
      await core.storage.put({ [defKey(rec.id)]: def, [sKey(rec.id)]: rt.s });
      made.push(rec.id);
      core.note('open', rec.id, now);
    }
    core.piles.set(rec.id, rt);
    core.byW.set(rt.w, rt);
    tickPile(core, rt, now);
  }
  if (made.length) { core.reg.rv = (core.reg.rv | 0) + 1; await core.storage.put('reg', core.reg); }
  return made;
}

// What a save of this pile writes.
export function saveEntries(rt) {
  const out = [[sKey(rt.id), { ...rt.s, left: rt.grid.left }], [tKey(rt.id), Float32Array.from(rt.grid.h, (v, k) => v - rt.grid.floor[k]).buffer]];
  if (rt.topDirty) out.push([topKey(rt.w), rt.top.map((r) => r.slice())]);
  return out;
}

export { pileById, ST_FINISHED };
