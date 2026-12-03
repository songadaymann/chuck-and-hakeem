// Room v2: phone calls to Congress (f-shovel) and their outcomes (f-outcome). S2 ships the caps; S6 owns this file
// afterwards (outcomes on the board, stamps). No `cloudflare:` import (V10).
//
// Caps (BUILD-SPEC §2.6): a logged call counts at most once per office per day and three per player per day, kept as
// inventory facts `call:<date>:<office>` and `callday:<date>` (so they hold across rooms and reconnects), plus the
// v1 guard of six an hour per network address. No per-player call figure is ever sent anywhere.
// Browser -> Room: `c: '<office id>'` (a legacy integer counts as the unnamed office '?'), `co: [[w, 0|1|2]]`.
// Room -> World: `calls` (how many counted) and `co` (the accepted [[w, o]] rows, one count each).
// Facts are raised with inv.add (increases on the wire; see inv.js).
import { CALLS } from '../../shared/proto.js';
import { dayOf, isInt, knownW } from './msgs.js';

export const PER_IP_HOUR = 6;
const officeOf = (c) => (typeof c === 'string' && /^[A-Za-z0-9_.-]{1,48}$/.test(c) ? c : isInt(c, 1, 3) ? '?' : null);

// ctx: { inv (makeInv), callers: Map ip -> {at, n} }. Returns 1 when this call counts, else 0.
export function takeCall(p, c, now, ctx) {
  const office = officeOf(c);
  if (!office || !(now - p.joined > 20000 || p.dug > 0)) return 0;   // only from someone who is really here
  const day = dayOf(now), dayKey = `callday:${day}`, offKey = `call:${day}:${office}`;
  const today = p.inv[dayKey] || 0;
  if (today >= CALLS.perDay || (p.inv[offKey] || 0) >= CALLS.perOfficeDay) return 0;
  const who = p.ip || p.code;
  let log = ctx.callers.get(who);
  if (!log || now - log.at > 3600000) ctx.callers.set(who, log = { at: now, n: 0 });
  if (log.n >= PER_IP_HOUR) return 0;
  log.n++;
  ctx.inv.add(p.code, offKey);
  ctx.inv.add(p.code, dayKey);
  return 1;
}

// Outcomes of calls (0 no answer, 1 left a message, 2 spoke to someone), each about one pile. A player may report at
// most as many outcomes today as calls of theirs counted today. The count is the inventory fact `co:<date>` (like
// `callday`), so it holds across reconnects, takeovers and rooms. Returns the accepted [[w, o]].
// ctx: { inv (makeInv) }.
export function takeOutcomes(p, list, now, defs, ctx) {
  const day = dayOf(now), key = `co:${day}`;
  const most = p.inv[`callday:${day}`] || 0, out = [];
  for (const e of list.slice(0, 3)) {
    if ((p.inv[key] || 0) >= most) break;
    if (!Array.isArray(e) || !knownW(e[0], defs) || !isInt(e[1], 0, 2)) continue;
    if (!ctx.inv.add(p.code, key)) break;
    out.push([e[0], e[1]]);
  }
  return out;
}
