// The calendar alarm (BUILD-SPEC §1 "Deliveries", "Layers"). A Durable Object has one alarm; the World uses it for
// two things: the next save (dirty state, at most every 5 s) and the next date in the calendar, so a DUES delivery,
// a layer coming due or a primary lands on time even with nobody online. No cloudflare: import (V10).
import { DUES, dueMs } from '../../shared/piles.js';
import { isLive } from './sites.js';
import { tickPile } from './piles.js';
import { tickEvents } from './events.js';

export const SAVE_MS = 5000;

// The next calendar moment after `now` for the piles in memory at live sites: an undelivered delivery, a layer's due
// date, a primary. Infinity if none.
export function nextDue(core, now, list = core.piles.values(), events = true) {
  let t = Infinity;
  for (const rt of list) {
    if (!isLive(core, rt.site)) continue;
    const done = new Set(rt.s.deliveries.map((d) => d[0]));
    for (const [at] of rt.deliveries) if (at > now && !done.has(at) && at < t) t = at;
    for (const l of rt.layers) if (l.dueMs > now && l.dueMs < t) t = l.dueMs;
    const p = Date.parse(rt.def.primary);
    if (p > now && p < t) t = p;
  }
  return events ? Math.min(t, tickEvents(core, now)) : t;
}

// Everything due by now, for every pile in memory. Returns true if any pile's state changed.
export function runDue(core, now) {
  let any = false;
  for (const rt of core.piles.values()) if (tickPile(core, rt, now)) any = true;
  return any;
}

// The filing dates still to come (for the `m` message's calendar).
export const upcoming = (now, n = 3) => DUES.map(dueMs).filter((t) => t > now).slice(0, n);
