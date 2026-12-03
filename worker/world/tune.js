// Live tuning, World side (shared/tunables.js). No cloudflare: import (V10).
//
// The owner's overrides are kept in ctl2.tune ({ key: number }, saved with ctl2, so they survive a deploy and a
// restart) and applied when the World wakes (state.js load) and whenever they change. Every sync reply carries them
// as `tune`; Rooms apply them, hand them to Players and Locals with each call, and pass them to browsers in `hi` and
// `w` (worker/room.js, room/msgs.js worldPayload, src/net.js).
//
// Admin key (registerAdmin):
//   tune: { <key>: number | null, ... }   null puts that number back to its default
//   tune: null                            every number back to its default
// The whole change is refused (nothing applied) if any value is unknown, not a number or out of range, or if numbers
// that must agree do not; the reasons are in the admin read as `tuneErrors`. Every change is written to the news ring
// as ['tune', '<key>=<value|default>'] (the audit trail; publicNews keeps it from players).
//
// Safety: nothing here moves dirt or touches stored pile state. Defs (L, cells, size) are frozen when a site opens and
// are never rewritten; layers whose dates passed stay passed (the layer index never goes back); deliveries are kept by
// date and never poured twice (piles.js pour). After a change each pile's layer list is worked out again from its own
// open time, so the boards show the same targets the pacing uses; rooms are told only if a list really changed.
import { apply, validate, tableRows, LIVE_KEYS, byKey, current, keyOf, defaultOf } from '../../shared/tunables.js';
import { registerAdmin, PACE_RANGES, kindsAdmin } from './admin.js';
import { RANGES as VOICE_RANGES, voiceAdmin } from './voice.js';
import '../room/crew.js';   // binds CREW (the Locals limits) here too, so the admin read knows their defaults

const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);

// The overrides in force (a copy), as stored.
export const tuneOf = (core) => ({ ...(isObj(core?.ctl2?.tune) ? core.ctl2.tune : {}) });

// Apply what is stored (on wake). Anything stored that no longer fits (a key removed in a later build, a range
// narrowed) is dropped from the stored copy, so it can never block a later change.
// If what is left breaks a rule that ties numbers together (a later build changed a default, say), none of it is
// kept: every number goes back to its default and the admin read says why.
export function loadTune(core) {
  const stored = tuneOf(core), { clean } = validate(stored);
  let kept = Object.fromEntries(Object.entries(clean).filter(([k]) => LIVE_KEYS.includes(k)));
  const r = validate(kept);
  if (!r.ok) { core.tuneErrors = ['the saved tuning no longer fits this build, so every number is back to its default: ' + r.errors.join('; ')].slice(0, 20); kept = {}; }
  apply(kept);
  if (Object.keys(kept).length !== Object.keys(stored).length) { core.ctl2.tune = kept; core.tuneDirty = true; }
  if (!Object.keys(core.ctl2.tune || {}).length) delete core.ctl2.tune;
  return kept;
}

// Every Durable Object in one isolate shares the numbers in force (shared/tunables.js), and a Room's copy can be a
// sync behind. So the World puts its own back whenever they differ, at the start of every call it answers (state.js).
// Returns true if it had to.
export function ownTune(core) {
  const mine = tuneOf(core);
  if (keyOf(current()) === keyOf(mine)) return false;
  apply(mine);
  reschedule(core);
  return true;
}

// Work each pile's layer and delivery lists out again (after a change). Returns true if any changed.
export function reschedule(core) {
  let any = false;
  for (const rt of core.piles?.values?.() || []) {
    if (typeof rt.schedule !== 'function') continue;
    const was = JSON.stringify([rt.layers, rt.deliveries]);
    rt.schedule();
    if (JSON.stringify([rt.layers, rt.deliveries]) !== was) any = true;
  }
  if (any && typeof core.rvBump === 'function') core.rvBump();   // rooms get the new defs (layers) with their next sync
  return any;
}

registerAdmin('tune', (core, v, patch, now) => {
  const was = tuneOf(core);
  let next;
  if (v === null) next = {};
  else if (isObj(v)) {
    next = { ...was };
    // a number saved at its default is the same as "back to default"; defineProperty so a key such as __proto__ is
    // kept as a plain (refused) key and can never change the object itself
    for (const [k, x] of Object.entries(v)) {
      if (x === null || (typeof x === 'number' && x === defaultOf(k) && byKey.has(k))) delete next[k];
      else Object.defineProperty(next, k, { value: x, enumerable: true, writable: true, configurable: true });
    }
  } else { core.tuneErrors = ['tune must be an object of numbers, or null']; return false; }
  const r = validate(next);
  if (!r.ok) { core.tuneErrors = r.errors.slice(0, 20); return false; }
  core.tuneErrors = [];
  const changed = [...new Set([...Object.keys(was), ...Object.keys(next)])].filter((k) => was[k] !== next[k]);
  if (!changed.length) return true;
  if (Object.keys(next).length) core.ctl2.tune = next; else delete core.ctl2.tune;
  apply(next);
  for (const k of changed) core.note('tune', `${k}=${k in next ? next[k] : 'default'}`, now);
  reschedule(core);
  core.dirty = true;
  return true;
});

// For the admin page: every row with its default, the value in force and whether it is set by hand. Rows saved
// through an older setting (`via`) get their numbers from that setting.
export function tuneAdmin(core) {
  ownTune(core);
  const voice = voiceAdmin(core), kinds = kindsAdmin(core), mine = tuneOf(core);
  const om = core?.ctl2?.openMax, omSet = Number.isInteger(om) && om >= 0;
  const rows = tableRows().filter((e) => !e.sim).map((e) => {
    if (e.via === 'voice') {
      const [min, max] = VOICE_RANGES[e.k] || [null, null];
      const hand = voice.hand || {};
      return { ...e, min, max, int: ['most', 'reportsToMute', 'reportsPerDay', 'blockMax'].includes(e.k), def: voice.own?.[e.k] ?? null, value: voice.cfg?.[e.k] ?? null, set: e.k in hand };
    }
    if (e.via === 'event') {
      const [min, max] = PACE_RANGES[e.k] || [null, null];
      const ev = kinds.event || {};
      return { ...e, min, max, def: ev.code?.[e.k] ?? null, value: ev.hand?.[e.k] ?? ev.code?.[e.k] ?? null, set: e.k in (ev.hand || {}) };
    }
    const row = { ...e, set: e.k in mine };
    // the older "Most open at once" setting wins over the crowd rule while it is set (sites.js openMaxOf)
    if (omSet && ['openMax', 'openMaxCap', 'perOpen', 'sustainDays'].includes(e.k)) row.note = `Not in use now: "Most open at once" is set to ${om} above, and it wins while it is set. ` + (e.note || '');
    return row;
  });
  return { rows, tune: tuneOf(core), errors: core.tuneErrors || [] };
}

export { byKey };
