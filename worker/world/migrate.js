// The one-time upgrade of the World's store from v1 (two piles, keys by array position) to v2 (BUILD-SPEC §2.4).
//
// - Guarded by `schema: 2`: once written, this never runs again.
// - ONE put() (well under 128 keys), so it happens wholly or not at all.
// - It writes only new keys. The v1 keys (t0 t1 g0 g1 over since base for left m2 bomb) are never written or
//   deleted, so the R0 build (the rollback build) still reads its two piles exactly as they were.
// - It copies everything `over` holds at runtime, whatever it is (V12): the event pacing keys go to ctl2.kind.event,
//   the crowd/spend limits and notice to ctl2's globals, per-pile state/deadline/fixed to `hist` with the legacy pair,
//   and any key this code does not know to ctl2.v1 (kept, so nothing set by hand is lost).
// - `bk:pre2`: a bookmark taken just before, when the storage offers one (getCurrentBookmark), for a hard restore of
//   the World within Cloudflare's 30-day window (production; see tools/dumpstate.mjs and RUNBOOK.md).
// No cloudflare: import (V10): it takes `storage` and is unit-tested on tools/test/lib/storage.mjs.
import { CFG } from '../../shared/config.js';
import { DirtGrid } from '../../shared/grid.js';
import { PILES, EVENT_W0 } from '../../shared/piles.js';

export const SCHEMA = 2;
// Every key the v1 World ever wrote. New code writes only tot, calls, peak, spend and counted of these.
export const V1_KEYS = ['g0', 'g1', 't0', 't1', 'm2', 'over', 'since', 'base', 'for', 'left', 'bomb', 'tot', 'calls', 'peak', 'spend', 'counted'];
export const V1_SHARED = ['tot', 'calls', 'peak', 'spend', 'counted'];
// What `over` held at the live commit (world.js applyControl), sorted by where each goes.
export const PACE_KEYS = ['min', 'max', 'burst', 'target', 'lead', 'boost', 'finishBy', 'bombAt', 'bombEvery'];
export const GLOBAL_KEYS = ['maxPlayers', 'perIp', 'perDay', 'notice'];
export const PILE_KEYS = ['state', 'deadline', 'fixed'];

const fin = (v) => typeof v === 'number' && Number.isFinite(v);

// One legacy pile as the v1 World would load it (world.js constructor): thickness (or the older centimetres), then
// `left` never above what was saved.
export function legacyGrid(i, t, cm, left) {
  const g = new DirtGrid(CFG.giants[i], i + 1);
  if (t) {
    const a = new Float32Array(t);
    for (let k = 0; k < a.length && k < g.h.length; k++) { const v = g.floor[k] + Math.max(0, a[k]); if (v < g.h[k]) g.h[k] = v; }
  } else if (cm) {
    const a = new Uint16Array(cm);
    for (let k = 0; k < a.length && k < g.h.length; k++) g.mergeCm(k, a[k]);
  }
  g.recount();
  if (Array.isArray(left) && fin(left[i])) g.left = Math.min(g.left, left[i]);
  return g;
}

// The v2 keys made from a v1 store (pure: `v1` is a Map of what get() returned). Returns the object to put.
export function v2From(v1, now) {
  const over = v1.get('over') && typeof v1.get('over') === 'object' ? v1.get('over') : {};
  const ctl2 = { kind: { event: {}, person: {} }, pile: {}, site: {}, voice: {} };
  const legacy = {};
  for (const [k, v] of Object.entries(over)) {
    if (PACE_KEYS.includes(k)) ctl2.kind.event[k] = v;
    else if (GLOBAL_KEYS.includes(k)) ctl2[k] = v;
    else if (PILE_KEYS.includes(k)) legacy[k] = v;
    else (ctl2.v1 ||= {})[k] = v;   // a key this code does not know: kept as it was
  }
  const bomb = v1.get('bomb') && typeof v1.get('bomb') === 'object' ? v1.get('bomb') : {};
  const at = (k, i) => (Array.isArray(v1.get(k)) ? v1.get(k)[i] : undefined);
  const piles = PILES.filter((p) => p.legacy).sort((a, b) => a.w - b.w).map((p) => {
    const i = p.w, g = legacyGrid(i, v1.get('t' + i), v1.get('g' + i), v1.get('left'));
    const st = Array.isArray(legacy.state) ? legacy.state[i] : null, dl = Array.isArray(legacy.deadline) ? legacy.deadline[i] : null, fx = Array.isArray(legacy.fixed) ? legacy.fixed[i] : null;
    return {
      id: p.id, w: p.w, name: p.name, archived: true, at: now,
      total: g.total, left: g.left, progress: +g.progress.toFixed(4), done: g.done,
      state: st || 'play', stateSet: st ?? null,
      deadline: dl ?? Date.parse(CFG.giants[i].deadline), deadlineSet: dl ?? null,
      fixed: fx ?? null,
      since: at('since', i) ?? null, base: at('base', i) ?? null, for: at('for', i) ?? null,
      gen: Array.isArray(bomb.gen) && Number.isInteger(bomb.gen[i]) ? bomb.gen[i] : 0,
    };
  });
  const put = {
    schema: SCHEMA,
    reg: { nextW: EVENT_W0, rv: 1 },
    ctl2,
    hist: { piles, events: [] },
    bomb2: { n: fin(bomb.bombs) ? bomb.bombs : 0, last: fin(bomb.last) ? bomb.last : 0 },
    news: [[now, 'v2', '']],
  };
  const m = v1.get('m2');
  if (m && Array.isArray(m.hp)) put['m:capitol'] = { hp: m.hp.slice(), waves: m.waves | 0, quiet: fin(m.quiet) ? m.quiet : 0 };
  return put;
}

// Run it if it has not run. Returns { migrated, keys } (keys: what was written).
// Only a store with no `schema` at all is v1. A store a newer release wrote (schema > 2, say after a rollback to this
// build) must not be touched: rerunning would wipe ctl2, reset reg.nextW (reusing wire numbers) and drop news/bomb2.
// So anything but missing or exactly 2 refuses to boot.
//
// opts.floor: async () -> { nextW, rv } or null. After a restore to `bk:pre2` (world.js control) the store is v1 again
// and this runs a second time; the floor, written outside the World just before the restore, keeps wire numbers
// already handed out (and stamped into Players `pc` rows and `vote:<w>` / `done:<w>` facts) from being handed out again,
// and moves `rv` on so every Room re-reads the register (data review, Wave 4). If the floor cannot be read, the boot
// fails and is retried rather than risk reusing a number.
export async function migrate(storage, now = Date.now(), opts = {}) {
  const have = await storage.get('schema');
  if (have === SCHEMA) return { migrated: false, keys: [] };
  if (have != null) throw new Error(`migrate: stored schema ${JSON.stringify(have)} is not ${SCHEMA}; this build will not touch it`);
  const v1 = await storage.get(['g0', 'g1', 't0', 't1', 'm2', 'over', 'since', 'base', 'for', 'left', 'bomb']);
  const put = v2From(v1, now);
  const floor = typeof opts.floor === 'function' ? await opts.floor() : null;
  if (floor && typeof floor === 'object') {
    if (Number.isInteger(floor.nextW) && floor.nextW > put.reg.nextW && floor.nextW < 65536) put.reg.nextW = floor.nextW;
    if (Number.isInteger(floor.rv) && floor.rv >= put.reg.rv && floor.rv < 1e9) put.reg.rv = floor.rv + 1;
  }
  if (typeof storage.getCurrentBookmark === 'function') {
    try { const bk = await storage.getCurrentBookmark(); if (typeof bk === 'string' && bk) put['bk:pre2'] = { bk, at: now }; } catch (e) { /* not offered here */ }
  }
  for (const k of Object.keys(put)) if (V1_KEYS.includes(k)) throw new Error(`migrate: would write v1 key ${k}`);
  await storage.put(put);
  return { migrated: true, keys: Object.keys(put) };
}
