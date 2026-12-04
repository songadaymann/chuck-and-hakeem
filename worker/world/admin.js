// The private switch, World side (BUILD-SPEC §1, §3 S1/S9). No cloudflare: import (V10).
//
// registerAdmin(key, fn): every admin key is a handler in one registry, so later packages add theirs without editing
// this file (S5: convoy, openMax, site; S6: event keys; V1: voice). A handler is fn(core, value, patch, now); it may be
// async. Keys nobody registered are ignored, and so are the v1 positional keys (state, deadline, fixed, bomb): a cached
// old admin.html must not be able to act on "pile 1".
//
// Today's control keys keep their names and ranges (world.js applyControl): the pacing numbers now set the event kind
// (ctl2.kind.event), the crowd/spend limits and notice are globals. New: `kind` {person|event: {...}}, `pile` {<id>: {st,
// mode, fixed, note, song, <pacing>}}, `drop` <id> (a bomb by hand). `restore: 'pre2'` is handled by the shell
// (worker/world.js), which owns the Durable Object context.
//
// The S9 page (public/admin.html) reads `piles` (pileRows), `kinds`, `adminEvents`, `sitesState`, `voiceAdmin` and the
// status fields. legacyAdmin() still builds the v1 arrays (giants, ahead, left, diggers, shovelMul...) for the archived
// pair from `hist`, for a cached old page and tools that read a v1 server; nothing in this build reads them.
import { CFG } from '../../shared/config.js';
import { ST, ST_NAMES } from '../../shared/proto.js';
import { setSt, paceState, ctlOf, modeOf, mulOf, autoOf, deadlineOf, stOf } from './piles.js';
import { startBomb } from './bombs.js';
import * as pace from '../../shared/pace.js';

const P = CFG.pace, N = CFG.net, C = CFG.cost, B = CFG.bomb;
const fin = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

const REG = new Map();
export function registerAdmin(key, fn) {
  if (typeof key !== 'string' || typeof fn !== 'function') throw new TypeError('registerAdmin(key, fn)');
  REG.set(key, fn);
}
export const adminKeys = () => [...REG.keys()];
export const POSITIONAL = new Set(['state', 'deadline', 'fixed', 'bomb']);

// Apply a patch: each known key through its handler, in the patch's order. Returns the keys applied.
export async function applyAdmin(core, patch, now) {
  const done = [];
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return done;
  for (const [k, v] of Object.entries(patch)) {
    if (POSITIONAL.has(k) || !REG.has(k)) continue;
    if ((await REG.get(k)(core, v, patch, now)) !== false) done.push(k);
  }
  return done;
}

// ---- today's keys
export const PACE_RANGES = { min: [1e-9, 1000], max: [1e-9, 1000], burst: [1, 10000], target: [0, 100000], lead: [0.001, 1], boost: [1, 3], finishBy: [0.05, 1], bombAt: [0, 1], bombEvery: [1, 100000] };
export const GLOBAL_RANGES = { maxPlayers: [0, 100000], perIp: [1, 1000], perDay: [0, 100000] };
// set a number within its range; null hands it back to the code; anything else is ignored
function setNum(obj, k, v, [lo, hi]) {
  if (v === null) { delete obj[k]; return true; }
  if (fin(v, lo, hi) !== null) { obj[k] = v; return true; }
  return false;
}
for (const [k, r] of Object.entries(PACE_RANGES)) registerAdmin(k, (core, v) => setNum(core.ctl2.kind.event ||= {}, k, v, r));
for (const [k, r] of Object.entries(GLOBAL_RANGES)) registerAdmin(k, (core, v) => setNum(core.ctl2, k, v, r));
registerAdmin('notice', (core, v) => { if (v === null) { delete core.ctl2.notice; return true; } if (typeof v !== 'string') return false; core.ctl2.notice = v.replace(/[\u0000-\u001f<>]/g, ' ').slice(0, 140); return true; });
registerAdmin('tot', (core, v) => { if (fin(v, 0, 1e15) === null) return false; core.tot = v; core.dirty = true; return true; });
registerAdmin('calls', (core, v) => { if (fin(v, 0, 1e12) === null) return false; core.calls = Math.floor(v); core.dirty = true; return true; });
registerAdmin('flush', (core, v, p, now) => { if (v !== true) return false; core.flush = now; return true; });
registerAdmin('counted', async (core, v, p, now) => {
  if (!v || fin(v.codes, 0, 1e9) === null || fin(v.digging, 0, 1e9) === null) return false;
  core.counted = { codes: v.codes, digging: v.digging, at: now };
  await core.storage.put('counted', core.counted);
  return true;
});

// kind: { person: {...pacing}, event: {...pacing} }
registerAdmin('kind', (core, v) => {
  if (!v || typeof v !== 'object') return false;
  for (const kind of ['person', 'event']) {
    const o = v[kind];
    if (!o || typeof o !== 'object') continue;
    const into = core.ctl2.kind[kind] ||= {};
    for (const [k, r] of Object.entries(PACE_RANGES)) if (k in o) setNum(into, k, o[k], r);
    if (o.mode === null) delete into.mode; else if (['deadline', 'layers', 'quota'].includes(o.mode)) into.mode = o.mode;
  }
  return true;
});

// pile: { <id>: { st: 5|6|7|13|null, mode, fixed, note, song, deadline (deadline mode), <pacing> } }
registerAdmin('pile', (core, v, p, now) => {
  if (!v || typeof v !== 'object') return false;
  for (const [id, o] of Object.entries(v)) {
    const rt = core.piles.get(id);
    if (!rt || !o || typeof o !== 'object') continue;
    const into = core.ctl2.pile[id] ||= {};
    for (const [k, r] of Object.entries(PACE_RANGES)) if (k in o) setNum(into, k, o[k], r);
    if ('fixed' in o) { if (fin(o.fixed, 1e-9, 1000) !== null) into.fixed = o.fixed; else delete into.fixed; }
    if (o.mode === null) delete into.mode; else if (['deadline', 'layers', 'quota'].includes(o.mode)) into.mode = o.mode;
    if (o.note === null || o.note === '') delete into.note; else if (typeof o.note === 'string') into.note = o.note.replace(/[\u0000-\u001f<>]/g, ' ').slice(0, 140);
    if (o.song === null) delete into.song;
    else if (o.song && typeof o.song === 'object' && typeof o.song.url === 'string' && /^(https:\/\/|\/)[^\s<>"]{1,300}$/.test(o.song.url)) into.song = { url: o.song.url, title: String(o.song.title || '').replace(/[\u0000-\u001f<>]/g, ' ').slice(0, 80) };
    if ('deadline' in o) {
      const d = typeof o.deadline === 'string' ? Date.parse(o.deadline) : o.deadline;
      if (fin(d, 1e12, 1e14) !== null && d !== rt.s.for) { rt.s.for = d; rt.s.since = now; rt.s.base = rt.grid.progress; rt.dirty = true; }
    }
    if ('st' in o && (o.st === null || [ST.in, ST.out, ST.changed, ST.archived].includes(o.st))) setSt(core, rt, o.st, now);
    if (!Object.keys(into).length) delete core.ctl2.pile[id];
    rt.dirty = true;
  }
  core.rvBump();
  return true;
});

// drop: '<pile id>' (a bomb by hand, the most a bomb may be; never two at one site)
registerAdmin('drop', (core, v, p, now) => {
  const rt = typeof v === 'string' ? core.piles.get(v) : null;
  if (!rt || core.bombs.has(rt.site) || rt.grid.done) return false;
  startBomb(core, rt, now, true);
  return true;
});

// ---- what the admin page reads
// One row per pile in memory (S9): the status row plus what the page and tools/pacetest.mjs need to see the pacing:
// left/total (m3), diggers, the bite of a shovel and of the top machine (shovelMul/topMul, times normal depth), how
// far ahead of its schedule it is (ahead: share of the pile, or of the layer for layered piles; < 0 behind), what it
// needs and what a crowd may take now (m3/s), its mode, hold, layer, settings set by hand and the sign's note/song.
const sig = (v) => (Number.isFinite(v) ? Number(v.toPrecision(4)) : null);
export function pileRows(core, now) {
  const top = CFG.tools.length - 1;
  return [...core.piles.values()].sort((a, b) => a.w - b.w).map((rt) => {
    const s = rt.s, mode = modeOf(core, rt), c = ctlOf(core, rt), st = stOf(core, rt);
    let ahead = null, need = null, speed = null;
    try {
      const ps = paceState(core, rt, now);
      if (mode === 'deadline') { ahead = pace.deadline.ahead(ps, c, now); need = pace.deadline.need(ps, c, now); speed = pace.deadline.speed(ps, c, now); }
      else {
        const L = rt.layers || [], k = Math.min(s.k | 0, Math.max(0, L.length - 1)), l = L[k];
        if (l) { ahead = pace.layers.ahead(ps, c, now, l, s.kAt, s.kBase || 0); need = pace.layers.need(ps, c, now, l, s.kAt); speed = pace.layers.speed(ps, c, now, l, s.kAt, s.kBase || 0); }
      }
    } catch (e) { /* a pile pace.js cannot read: shown without these */ }
    const hand = core.ctl2.pile?.[rt.id] || {};
    return {
      id: rt.id, w: rt.w, name: rt.def.name, site: rt.site, kind: rt.kind, st, state: ST_NAMES[st] ?? String(st), hold: s.hold ?? null,
      x: rt.def.x, z: rt.def.z, L: +(+rt.def.L).toFixed(3), size: +(+rt.def.size).toFixed(3),
      progress: +rt.grid.progress.toFixed(6), done: rt.grid.done, left: +rt.grid.left.toFixed(2), total: +rt.grid.total.toFixed(1),
      diggers: +(+rt.diggers || 0).toFixed(2), dg: Math.round(rt.diggers || 0), here: rt.here | 0, gen: rt.gen,
      shovelMul: sig(mulOf(core, rt, 0, now)), topMul: sig(mulOf(core, rt, top, now)), ahead: sig(ahead), need: sig(need), speed: sig(speed),
      mode, auto: autoOf(core, rt), q: sig(rt.q), fixed: c.fixed, deadline: deadlineOf(core, rt) || 0, k: s.k | 0, layers: (rt.layers || []).length,
      due: rt.layers?.[Math.min(s.k | 0, Math.max(0, (rt.layers || []).length - 1))]?.dueMs || 0,
      deliveries: (s.deliveries || []).length, missed: s.missed || 0, credited: Math.round(s.credited || 0), co: (s.co || [0, 0, 0]).slice(),
      note: hand.note || '', song: hand.song || null, hand: Object.fromEntries(Object.entries(hand).filter(([k2]) => k2 !== 'note' && k2 !== 'song')),
    };
  });
}

// Pacing per kind for the S9 page: the code's numbers (CFG.pace, the bomb, then CFG.kinds[kind]) and those set by hand.
export function kindsAdmin(core) {
  return Object.fromEntries(['person', 'event'].map((kind) => [kind, { code: { ...P, bombAt: B.at, bombEvery: B.gapSec / 60, ...(CFG.kinds?.[kind] || {}) }, hand: { ...(core.ctl2.kind?.[kind] || {}) } }]));
}

// The settings in force, as the v1 page expects them (`control`, `setByHand`), plus the v2 settings.
export function legacyAdmin(core, now) {
  const hist = core.hist?.piles || [];
  const ev = core.ctl2.kind.event || {};
  const each = (f) => hist.map(f);
  const control = {
    state: each((h) => h.state), deadline: each((h) => h.deadline), fixed: each((h) => h.fixed ?? null),
    min: ev.min ?? P.min, max: ev.max ?? P.max, burst: ev.burst ?? P.burst, target: ev.target ?? P.target, lead: ev.lead ?? P.lead, boost: ev.boost ?? P.boost,
    finishBy: ev.finishBy ?? P.finishBy, bombAt: ev.bombAt ?? B.at, bombEvery: ev.bombEvery ?? B.gapSec / 60, notice: core.ctl2.notice || '',
    maxPlayers: core.maxPlayers(), perIp: core.perIp(), perDay: core.perDay(),
  };
  const setByHand = { state: each((h) => h.stateSet ?? null), deadline: each((h) => h.deadlineSet ?? null), fixed: each((h) => h.fixed ?? null),
    ...ev, ...Object.fromEntries(['maxPlayers', 'perIp', 'perDay', 'notice'].filter((k) => k in core.ctl2).map((k) => [k, core.ctl2[k]])) };
  return {
    control, setByHand, codeDeadline: CFG.giants.map((g) => Date.parse(g.deadline)),
    needPerSec: each(() => 0), speed: each(() => 0), ahead: each(() => 0), diggers: each(() => 0), left: each((h) => h.left ?? 0),
    shovelMul: each(() => 0), topMul: each(() => 0), gen: each((h) => h.gen | 0),
    defaults: { ...P, bombAt: B.at, bombEvery: B.gapSec / 60, maxPlayers: N.maxPlayers, perIp: N.perIp, perDay: C.perDay },
  };
}
