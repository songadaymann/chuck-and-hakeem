// Vote events on the Capitol floor (S6; BUILD-SPEC §1, §2.3, §2.6, §3 S6; cards v-floor, v-props, v-direction, v-song,
// v-cloture, f-outcome, f-shovel). No `cloudflare:` import (V10): everything takes the World core (state.js) and a clock.
//
// An event is a runtime pile (w >= EVENT_W0, from reg.nextW, never reused) on one of the hub's two floor slots
// (0 senate-floor, 1 house-floor), burying one prop (shared/props.js; never a ballot box). Its life:
//   draft (8) --approve--> scheduled (9) --opensAt--> open (1; the pile's own pacing states 2/3/4 while it runs)
//     --> won (10: dug out before the deadline) | lost (11: the deadline passed first) | ducked (12: admin, the vote
//     was called off) --7 days, or a new event taking the slot--> archived (13: out of memory, record kept).
// `dir` (dig | bury) is fixed at approval; the server digs both the same way, only the client draws bury inverted.
// Pacing: kind `event` (CFG.kinds.event: today's deadline maths, aimed at `deadline`, the expected vote time). The
// `cloture` preset is a 3-layer `layers` event whose last layer is the 30-hour post-cloture clock (v-cloture).
//
// Storage (new keys, S6 only):
//   evs        { list: [w...] }   every event not yet archived (drafts included), at most EV.maxLive
//   ev:<w>     the event record (below); kept after archiving, so /api/event/<w> still answers
//   p:ev-<w>:def / :s / :t, top:<w>   the pile, as any pile (piles.js); written by the core's own save once open
// The record:
//   { w, id, st, title, prop, slot, chamber, dir, size, mode, preset, lay:[[dueMs,to]]|null, opensAt, deadline,
//     song:{url,title}|null, note, buzz, src:[{url,label}], createdAt, approvedAt, openedAt, resolvedAt, result,
//     archivedAt, co:[noAnswer,message,spoke], progress }
// `buzz` (0-100) and `src` are for the later scout (decision 14, D2): drafts carry them; nothing here computes buzz,
// and buzz never leaves the admin view.
//
// Admin (registerAdmin key `event`, one op or a list of ops):
//   { op:'create', title, prop, slot|chamber, dir, deadline, opensAt?, size?, preset?:'cloture', cloture?, song?,
//     note?, buzz?, src? }                                -> a draft; its w goes to news as ['event', '<w>:draft']
//   { op:'edit', w, ...same fields }                     (drafts and scheduled; once open only title/note/song/src/buzz
//                                                         and the deadline of a deadline-mode event)
//   { op:'approve', w, opensAt? }   { op:'open', w }   { op:'resolve', w, result:'won'|'lost'|'ducked' }
//   { op:'archive', w }   { op:'drop', w }  (a draft only; its w is spent)
import { CFG } from '../../shared/config.js';
import { ST, ST_NAMES, EVENT_W0, NONE_W } from '../../shared/proto.js';
import { siteById } from '../../shared/piles.js';
import { PROP_SHAPES } from '../../shared/props.js';
import { registerAdmin } from './admin.js';
import { HOLDS, Pile, makeDef, freshState, fromStored, defKey, sKey, topKey, saveEntries, stOf, paceState, tickPile, modeOf } from './piles.js';
import { HUB } from './sites.js';
import { bind } from '../../shared/tunables.js';

const D = CFG.dirt, H = 3600e3, DAY = 24 * H;
// OWNER: how long a result stands before the pile is archived, how long a result is announced, the event size range
// and default (L = cbrt(size); 1 = the old Chuck/Hakeem pile), and the cap on events not yet archived.
export const EV = {
  archiveMs: 7 * DAY, resShowMs: 10 * 60e3, maxLive: 24,
  size: { min: 0.3, max: 4.9, def: 1 },
  // OWNER: the cloture preset (v-cloture): the motion ripens a day after filing, the cloture vote, then up to 30 h of
  // post-cloture time. Layer shares (of the whole pile) at the first two dates; the last layer goes to CFG.dirt.doneAt.
  cloture: { ripenMs: 24 * H, postMs: 30 * H, shares: [0.25, 0.5] },
  // f-shovel: a logged call gives everyone on that pile this long at this multiple (applied where the World's mulOf
  // asks ringMul; see the S6 report).
  ring: { ms: 60e3, mul: 2, perSync: 8 },
};
bind('ev', EV);   // these numbers (not perSync) can be tuned live (shared/tunables.js)
// Props with art in R1 (K4: bill, chair, gavel, can). pen and receipt come with K8; there is no ballot box, ever.
export const EVENT_PROPS = ['bill', 'chair', 'gavel', 'can'].filter((id) => PROP_SHAPES[id]);
export const RESULTS = { won: ST.won, lost: ST.lost, ducked: ST.ducked };
const LIVE_ST = new Set([ST.draft, ST.scheduled, ST.open, ST.won, ST.lost, ST.ducked]);
const RESOLVED = new Set([ST.won, ST.lost, ST.ducked]);
// A won, lost or ducked event pile is held in that state: pacing stops and nobody can dig it (piles.js stOf/tickPile
// read HOLDS). S1 should list these in HOLDS itself; adding them here keeps the World right until then.
for (const st of RESOLVED) HOLDS.add(st);

const evKey = (w) => `ev:${w}`;
export const evId = (w) => `ev-${w}`;
const fin = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);
const clean = (s, n) => String(s).replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const timeOf = (v) => { const t = typeof v === 'string' ? Date.parse(v) : v; return fin(t, 1e12, 1e14); };
const URL_OK = /^(https:\/\/|\/)[^\s<>"]{1,300}$/;
const slotName = (i) => siteById.get(HUB)?.slots?.[i]?.id ?? String(i);

// ---- state on the core: core.ev = { recs: Map w -> record, ready, loading, dirty }
function evs(core) { return core.ev ||= { recs: new Map(), ready: false, loading: null, dirty: false }; }

// Load the records of every event not archived, and bring the piles of open and resolved ones into memory. Idempotent;
// the World should await it once at boot (state.js load(), after ensurePiles). Until then the first tickEvents starts it.
export function loadEvents(core, now = core.now?.() ?? Date.now()) {
  const E = evs(core);
  if (E.ready) return Promise.resolve();
  return E.loading ||= (async () => {
    const idx = await core.storage.get('evs');
    const list = Array.isArray(idx?.list) ? idx.list.filter((w) => Number.isInteger(w) && w >= EVENT_W0 && w < NONE_W) : [];
    const got = list.length ? await core.storage.get(list.map(evKey)) : new Map();
    for (const w of list) { const r = got.get(evKey(w)); if (r && LIVE_ST.has(r.st)) E.recs.set(w, r); }
    const maxW = Math.max(EVENT_W0 - 1, ...E.recs.keys());
    if (!(core.reg.nextW > maxW)) { core.reg.nextW = maxW + 1; core.regDirty = true; core.dirty = true; }
    for (const r of E.recs.values()) {
      if (!(r.st === ST.open || RESOLVED.has(r.st)) || core.piles.has(r.id)) continue;
      const m = await core.storage.list({ prefix: `p:${r.id}:` });
      const rt = fromStored(m, r.id, r.w, await core.storage.get(topKey(r.w)));
      if (rt) { if (RESOLVED.has(r.st)) rt.s.hold = r.st; install(core, rt, now); }   // the record wins over a pile saved before it resolved
    }
    E.ready = true;
    if (E.recs.size) { core.rvBump(); if (typeof core.schedule === 'function') core.schedule(core.now?.() ?? Date.now()).catch(() => {}); }
  })().catch((e) => { E.loading = null; throw e; });
}
export const eventsReady = (core) => !!core.ev?.ready;

// Write the given records (and always the index and reg) in one put. Returns the promise; callers that cannot await
// (tickEvents) keep it on E.write and mark E.dirty if it fails, so the next tick writes everything again.
function persist(core, recs, extra = {}) {
  const E = evs(core), o = { evs: { list: [...E.recs.keys()] }, reg: core.reg, ...extra };
  for (const r of recs) o[evKey(r.w)] = r;
  E.write = Promise.resolve().then(() => core.storage.put(o)).catch((e) => { E.dirty = true; throw e; });
  return E.write;
}
function persistSoon(core, recs, extra) { persist(core, recs, extra).catch(() => {}); }

// A pile in memory for an event: its own layer schedule (cloture), held states, the core's maps.
function install(core, rt, now) {
  const lay = rt.def.lay;
  if (Array.isArray(lay) && lay.length) {
    rt.schedule = function () { this.layers = this.def.lay.map(([dueMs, to], i, a) => ({ dueMs, to, ...(i === a.length - 1 ? { final: true } : {}) })); this.deliveries = []; };
    rt.schedule();
    // shared/pace.js reads a pile's layers from what piles.js paceState hands it. Until paceState passes an event's
    // own layers (see the S6 report) a layered event runs on deadline maths aimed at its last layer.
    if (rt.def.mode === 'layers') rt.s.mode = layersOk(core, rt, now) ? null : 'deadline';
  }
  core.piles.set(rt.id, rt); core.byW.set(rt.w, rt);
  return rt;
}
export function layersOk(core, rt, now) { try { const p = paceState(core, rt, now); return Array.isArray(p.layers) && p.layers.length > 0 && !p.rec; } catch (e) { return false; } }

// ---- validating admin input into a record
function slotOf(o) {
  if (Number.isInteger(o.slot) && (o.slot === 0 || o.slot === 1)) return o.slot;
  const slots = siteById.get(HUB).slots;
  const i = slots.findIndex((s) => s.id === o.slot || s.chamber === o.slot || s.chamber === o.chamber);
  return i >= 0 ? i : null;
}
function srcOf(v) {
  if (!Array.isArray(v)) return null;
  const out = [];
  for (const s of v.slice(0, 8)) {
    const url = typeof s === 'string' ? s : s?.url, label = typeof s === 'object' && s ? s.label : '';
    if (typeof url === 'string' && /^https:\/\/[^\s<>"]{1,300}$/.test(url)) out.push({ url, label: clean(label || '', 80) });
  }
  return out;
}
function songOf(v) {
  if (v === null) return null;
  if (v && typeof v === 'object' && typeof v.url === 'string' && URL_OK.test(v.url)) return { url: v.url, title: clean(v.title || '', 80) };
  return undefined;
}
// The cloture preset's layers from the cloture vote time: [[ripen, s1], [vote, s2], [vote + 30 h, doneAt]].
export function clotureLayers(vote) {
  const c = EV.cloture;
  return [[vote - c.ripenMs, c.shares[0]], [vote, c.shares[1]], [vote + c.postMs, D.doneAt]];
}

// Fields an op may set, by stage. Returns the fields changed, or null if anything given was invalid.
function applyFields(r, o, now) {
  const stage = r.st === ST.draft ? 0 : r.st === ST.scheduled ? 1 : 2;
  const set = {};
  // Fields locked at this stage are refused, not silently ignored: dir once approved; prop/slot/size/opensAt/preset once open.
  if (stage >= 1 && 'dir' in o) return null;
  if (stage === 2 && ['prop', 'slot', 'chamber', 'size', 'opensAt', 'preset'].some((k) => k in o)) return null;
  if ('title' in o) { const t = typeof o.title === 'string' ? clean(o.title, 60) : ''; if (!t) return null; set.title = t; }
  if ('note' in o) { if (o.note !== null && typeof o.note !== 'string') return null; set.note = o.note ? clean(o.note, 140) : ''; }
  if ('song' in o) { const s = songOf(o.song); if (s === undefined) return null; set.song = s; }
  if ('src' in o) { const s = srcOf(o.src); if (!s) return null; set.src = s; }
  if ('buzz' in o) { if (o.buzz !== null && fin(o.buzz, 0, 100) === null) return null; set.buzz = o.buzz ?? 0; }
  if (stage <= 1) {
    if ('prop' in o) { if (!EVENT_PROPS.includes(o.prop)) return null; set.prop = o.prop; }
    if ('slot' in o || 'chamber' in o) { const s = slotOf(o); if (s === null) return null; set.slot = s; }
    if ('size' in o) { if (fin(o.size, EV.size.min, EV.size.max) === null) return null; set.size = o.size; }
    if ('opensAt' in o) { if (o.opensAt === null) set.opensAt = null; else { const t = timeOf(o.opensAt); if (t === null) return null; set.opensAt = t; } }
    if ('preset' in o) { if (o.preset !== null && o.preset !== 'cloture') return null; set.preset = o.preset; }
  }
  if (stage === 0 && 'dir' in o) { if (o.dir !== 'dig' && o.dir !== 'bury') return null; set.dir = o.dir; }   // fixed at approval (v-direction)
  if ('deadline' in o || 'cloture' in o) {
    if (stage === 2 && (r.mode !== 'deadline' || 'cloture' in o)) return null;
    const preset = set.preset !== undefined ? set.preset : r.preset;
    if (preset === 'cloture' && stage <= 1) {
      const vote = 'cloture' in o ? timeOf(o.cloture) : timeOf(o.deadline) !== null ? timeOf(o.deadline) - EV.cloture.postMs : null;
      if (vote === null) return null;
      set.lay = clotureLayers(vote); set.deadline = vote + EV.cloture.postMs;
    } else { const t = timeOf(o.deadline); if (t === null) return null; set.deadline = t; }
  }
  const preset = set.preset !== undefined ? set.preset : r.preset;
  if (stage <= 1 && set.preset !== undefined && preset !== 'cloture') set.lay = null;
  // switched to cloture with a deadline already set: the layers come from it
  if (stage <= 1 && preset === 'cloture' && !set.lay && !r.lay && (set.deadline ?? r.deadline)) set.lay = clotureLayers((set.deadline ?? r.deadline) - EV.cloture.postMs);
  if (stage <= 1) set.mode = preset === 'cloture' ? 'layers' : 'deadline';
  Object.assign(r, set);
  return set;
}

export function newRecord(w, now) {
  return { w, id: evId(w), st: ST.draft, title: '', prop: 'bill', slot: 0, chamber: 'senate', dir: 'dig', size: EV.size.def, mode: 'deadline', preset: null, lay: null,
    opensAt: null, deadline: null, song: null, note: '', buzz: 0, src: [], createdAt: now, approvedAt: 0, openedAt: 0, resolvedAt: 0, result: null, archivedAt: 0, co: [0, 0, 0], progress: 0 };
}

// ---- the lifecycle
// Draft -> scheduled. Needs a title and a deadline still ahead (and ahead of when it opens).
function approve(core, r, o, now) {
  if (r.st !== ST.draft && r.st !== ST.scheduled) return false;
  if (o && 'opensAt' in o) { const t = o.opensAt === null ? null : timeOf(o.opensAt); if (t === null && o.opensAt !== null) return false; r.opensAt = t; }
  const opens = r.opensAt ?? now;
  if (!r.title || !(r.deadline > now) || !(r.deadline > opens)) return false;
  r.st = ST.scheduled; r.approvedAt = r.approvedAt || now;
  core.note('event', `${r.w}:scheduled`, now);
  return true;
}

// The live (open, unresolved) event on a slot, if any; a resolved one there is archived to make room, but only once
// its result has been announced for EV.resShowMs (tickEvents wakes for that moment).
function slotFree(core, r, now, changed) {
  for (const o of evs(core).recs.values()) {
    if (o === r || o.slot !== r.slot) continue;
    if (o.st === ST.open) return false;
    if (RESOLVED.has(o.st) && now - o.resolvedAt < EV.resShowMs) return false;
  }
  for (const o of [...evs(core).recs.values()]) if (o !== r && o.slot === r.slot && RESOLVED.has(o.st)) { archive(core, o, now); changed.add(o); }
  return true;
}

// Scheduled (or a draft opened straight away by admin) -> open: the pile is made, at the slot, and every room at the
// hub is told (rv). Returns false if the slot holds an open event (it waits) or the record is not ready.
function open(core, r, now, changed) {
  if (r.st === ST.draft && !approve(core, r, null, now)) return false;
  if (r.st !== ST.scheduled || !(r.deadline > now) || !slotFree(core, r, now, changed)) return false;
  const slot = siteById.get(HUB).slots[r.slot];
  const rec = { id: r.id, w: r.w, kind: 'event', site: HUB, slot: r.slot, chamber: slot.chamber, name: r.title, title: PROP_SHAPES[r.prop]?.title ?? '',
    x: slot.x, z: slot.z, facing: slot.facing ?? 0, prop: { id: r.prop, title: r.title }, seed: r.w, dir: r.dir, size: r.size };
  const def = makeDef(rec, now);
  def.mode = r.mode;
  if (r.lay) def.lay = r.lay.map((l) => l.slice());
  if (r.song) def.song = { ...r.song };
  const rt = new Pile(def, null, null);
  rt.s = freshState(def, rt.grid, now, now);
  rt.s.for = r.deadline; rt.s.since = now; rt.s.base = 0;
  install(core, rt, now);
  rt.dirty = true;
  r.st = ST.open; r.openedAt = now;
  core.rvBump();
  tickPile(core, rt, now);
  core.note('event', `${r.w}:open`, now);
  persistSoon(core, [], { [defKey(r.id)]: def, [sKey(r.id)]: rt.s });
  changed.add(r);
  return true;
}

// -> won | lost | ducked. The pile (if any) is held in that state.
function resolve(core, r, st, now, why) {
  if (!RESOLVED.has(st) || !(r.st === ST.open || r.st === ST.scheduled || r.st === ST.draft)) return false;
  if (r.st !== ST.open && st !== ST.ducked) return false;   // only a running pile can be won or lost
  const rt = core.piles.get(r.id);
  if (rt) {
    rt.s.hold = st; rt.s.resolved = { st, at: now, why }; rt.dirty = true;
    r.co = rt.s.co.slice(); r.progress = +rt.grid.progress.toFixed(4);
    tickPile(core, rt, now);
    core.rvBump();
  }
  r.st = st; r.resolvedAt = now; r.result = ST_NAMES[st];
  core.note('event', `${r.w}:${ST_NAMES[st]}`, now);
  // The record and the pile's hold go out in one put, so a restart before the core's next save cannot reopen the pile.
  if (rt) { const extra = {}; for (const [k, v] of saveEntries(rt)) extra[k] = v; persistSoon(core, [r], extra); }
  return true;
}

// -> archived: out of memory and out of the index; the record stays under ev:<w>.
function archive(core, r, now) {
  if (r.st === ST.archived) return false;
  const rt = core.piles.get(r.id);
  const extra = {};
  if (rt) {
    r.co = rt.s.co.slice(); r.progress = +rt.grid.progress.toFixed(4);
    if (!RESOLVED.has(rt.s.hold)) rt.s.hold = ST.archived;
    for (const [k, v] of saveEntries(rt)) extra[k] = v;
    core.piles.delete(r.id); core.byW.delete(r.w);
    core.rvBump();
  }
  if (!r.result) r.result = ST_NAMES[r.st] ?? null;
  r.st = ST.archived; r.archivedAt = now;
  evs(core).recs.delete(r.w);
  core.note('event', `${r.w}:archived`, now);
  persistSoon(core, [r], extra);
  return true;
}

// ---- the exports the World calls (names and shapes fixed by S1's stub)

// GET /api/event/<w> (worker/index.js -> world.event({v:2, w})). Drafts and unknown numbers answer 404.
export async function event(core, arg) {
  const w = arg?.w;
  if (!Number.isInteger(w) || w < EVENT_W0 || w >= NONE_W) return { status: 404, error: 'no such event' };
  await loadEvents(core);
  const now = core.now?.() ?? Date.now();
  let r = evs(core).recs.get(w);
  if (!r) { r = await core.storage.get(evKey(w)); if (!r || r.st !== ST.archived) r = null; }
  if (!r || r.st === ST.draft) return { status: 404, error: 'no such event' };
  const rt = core.piles.get(r.id);
  return { v: 2, ...publicOf(core, r, now), layers: (r.lay || []).map((l) => l.slice()), top: rt ? rt.top.slice(0, 10).map((t) => [t[1], Math.round(t[2])]) : [] };
}

// Event piles the World holds (open and resolved, not archived).
export function eventPiles(core) { return [...evs(core).recs.values()].map((r) => core.piles.get(r.id)).filter(Boolean); }

// What anyone may see of an event (status, /api/event, `ev`): no buzz, nothing about any one player.
function publicOf(core, r, now) {
  const rt = core.piles.get(r.id);
  return { w: r.w, id: r.id, st: rt && r.st === ST.open ? stOf(core, rt) : r.st, state: ST_NAMES[r.st], title: r.title, prop: r.prop, slot: slotName(r.slot),
    chamber: siteById.get(HUB).slots[r.slot]?.chamber, dir: r.dir, mode: r.mode, preset: r.preset, opensAt: r.opensAt ?? r.approvedAt ?? 0, deadline: r.deadline || 0,
    openedAt: r.openedAt, resolvedAt: r.resolvedAt, result: r.result, song: r.song, note: r.note, src: r.src.map((s) => ({ ...s })),
    co: rt ? rt.s.co.slice() : r.co.slice(), progress: rt ? +rt.grid.progress.toFixed(4) : r.progress, ring: rt?.ringUntil > now ? rt.ringUntil : 0 };
}
const shown = (r) => r.st !== ST.draft && r.st !== ST.archived;

// `ev` in the World -> Room reply: the hub's events (scheduled, open, resolved), for the floor boards. Other sites: none.
export const evRows = (core, site, now) => (site === HUB ? [...evs(core).recs.values()].filter(shown).map((r) => publicOf(core, r, now)) : []);
// `res`: results to announce at the hub, for EV.resShowMs after they land: [[w, st, resolvedAt]].
export const resRows = (core, site, now) => (site === HUB ? [...evs(core).recs.values()].filter((r) => RESOLVED.has(r.st) && now - r.resolvedAt < EV.resShowMs).map((r) => [r.w, r.st, r.resolvedAt]) : []);

// /api/status `events`.
export const statusEvents = (core, now) => [...evs(core).recs.values()].filter(shown).sort((a, b) => a.w - b.w).map((r) => publicOf(core, r, now));

// For the admin page (S9): every event not archived, drafts and buzz included.
export const adminEvents = (core, now = core.now?.() ?? Date.now()) => [...evs(core).recs.values()].sort((a, b) => a.w - b.w).map((r) => ({ ...publicOf(core, r, now), state: ST_NAMES[r.st], buzz: r.buzz, lay: r.lay, size: r.size, createdAt: r.createdAt, approvedAt: r.approvedAt }));

// Once a second (sync) and on every alarm, via calendar.nextDue: scheduled events open, open ones are won or lost,
// resolved ones are archived after EV.archiveMs. Returns the next time it wants to be woken (ms) or Infinity.
export function tickEvents(core, now) {
  const E = evs(core);
  if (!E.ready) { loadEvents(core, now).catch(() => {}); return Infinity; }
  const changed = new Set();
  let wake = Infinity;
  for (const r of [...E.recs.values()]) {
    if (r.st === ST.scheduled) {
      const at = r.opensAt ?? 0;
      if (now >= at) { if (!open(core, r, now, changed) && now >= r.deadline) { resolve(core, r, ST.ducked, now, 'never opened'); changed.add(r); } }
      else wake = Math.min(wake, at);
    }
    if (r.st === ST.open) {
      const rt = core.piles.get(r.id);
      // admin `pile:{'ev-<w>':{deadline}}` moves the pile's clock (s.for); the record follows it, so both agree.
      if (rt && modeOf(core, rt) === 'deadline' && Number.isFinite(rt.s.for) && rt.s.for !== r.deadline) { r.deadline = rt.s.for; changed.add(r); }
      if (rt?.grid.done) { resolve(core, r, ST.won, now, 'dug'); changed.add(r); }
      else if (now >= r.deadline) { resolve(core, r, ST.lost, now, 'deadline'); changed.add(r); }
      else {
        wake = Math.min(wake, r.deadline);
        for (const l of rt?.layers || []) if (l.dueMs > now) { wake = Math.min(wake, l.dueMs); break; }
      }
    }
    if (RESOLVED.has(r.st)) {
      if (now < r.resolvedAt + EV.resShowMs) wake = Math.min(wake, r.resolvedAt + EV.resShowMs);   // a waiting event may take the slot then
      if (now >= r.resolvedAt + EV.archiveMs) { archive(core, r, now); changed.add(r); }
      else wake = Math.min(wake, r.resolvedAt + EV.archiveMs);
    }
  }
  if (changed.size || E.dirty) {
    const all = E.dirty;
    E.dirty = false;
    persistSoon(core, all ? [...E.recs.values()] : [...changed].filter((r) => E.recs.has(r.w)));
    return Math.min(wake, now + 1000);   // soon: the core saves the piles that changed with it
  }
  return wake;
}

// ---- f-shovel: a counted call rings the pile its caller stands on (Room -> World `rings: [w...]`)
export function ringIn(core, site, rows, now) {
  if (!Array.isArray(rows)) return 0;
  let n = 0;
  for (const w of rows.slice(0, EV.ring.perSync)) { const rt = core.byW.get(w); if (rt && rt.site === site) { rt.ringUntil = now + EV.ring.ms; rt.ringX = EV.ring.mul; n++; } }
  return n;
}
// The multiple a ring adds to a bite on this pile right now (1 when none).
export const ringMul = (rt, now) => (rt?.ringUntil > now ? EV.ring.mul : 1);

// ---- admin
async function adminOp(core, o, now) {
  if (!o || typeof o !== 'object') return false;
  const E = evs(core), changed = new Set();
  if (o.op === 'create') {
    if (E.recs.size >= EV.maxLive) return false;
    const w = core.reg.nextW | 0;
    if (w < EVENT_W0 || w >= NONE_W) return false;
    const r = newRecord(w, now);
    if (!applyFields(r, { title: o.title ?? '', ...o }, now)) return false;
    r.chamber = siteById.get(HUB).slots[r.slot]?.chamber ?? r.chamber;
    core.reg.nextW = w + 1; core.regDirty = true;
    E.recs.set(w, r);
    core.note('event', `${w}:draft`, now);
    await persist(core, [r]);
    return true;
  }
  const r = E.recs.get(o.w);
  if (!r) return false;
  let ok = false;
  if (o.op === 'edit') {
    const set = applyFields(r, o, now);
    if (!set) return false;
    r.chamber = siteById.get(HUB).slots[r.slot]?.chamber ?? r.chamber;
    const rt = core.piles.get(r.id);
    if (rt) {   // an open event: the sign's title and song, and a moved vote time
      if (set.title) { rt.def.name = r.title; rt.def.prop = { ...rt.def.prop, title: r.title }; }
      if ('song' in set) { if (r.song) rt.def.song = { ...r.song }; else delete rt.def.song; }
      if (set.deadline && set.deadline !== rt.s.for) { rt.s.for = set.deadline; rt.s.since = now; rt.s.base = rt.grid.progress; rt.dirty = true; }
      core.rvBump();
      await persist(core, [r], { [defKey(r.id)]: rt.def });
      return true;
    }
    ok = true; changed.add(r);
  } else if (o.op === 'approve') { ok = approve(core, r, o, now); if (ok) { changed.add(r); if ((r.opensAt ?? 0) <= now) open(core, r, now, changed); } }
  else if (o.op === 'open') {
    const was = r.st;
    ok = open(core, r, now, changed);
    if (!ok && r.st !== was) { ok = true; changed.add(r); }   // approved, but its slot is busy: it waits, scheduled
  }
  else if (o.op === 'resolve') { ok = resolve(core, r, RESULTS[o.result], now, 'admin'); if (ok) changed.add(r); }
  else if (o.op === 'archive') { ok = (RESOLVED.has(r.st) || r.st === ST.scheduled) && archive(core, r, now); if (ok) changed.add(r); }
  else if (o.op === 'drop') { if (r.st === ST.draft) { E.recs.delete(r.w); ok = true; core.note('event', `${r.w}:dropped`, now); } }
  if (!ok) return false;
  await persist(core, [...changed].filter((x) => E.recs.has(x.w) || x.st === ST.archived));
  return true;
}

registerAdmin('event', async (core, v, patch, now) => {
  await loadEvents(core, now);
  const ops = Array.isArray(v) ? v.slice(0, 16) : [v];
  let any = false;
  for (const o of ops) if (await adminOp(core, o, now)) any = true;
  if (any) core.dirty = true;
  return any;
});
