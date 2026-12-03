// Room v2: phone calls to Congress (f-shovel), their outcomes (f-outcome) and vote-pile stamps. S2 shipped the caps;
// S6 owns this file. No `cloudflare:` import (V10).
//
// Caps (BUILD-SPEC §2.6): a logged call counts at most once per office per day and three per player per day, kept as
// inventory facts `call:<date>:<office>` and `callday:<date>` (so they hold across rooms and reconnects), plus the
// v1 guard of six an hour per network address. No per-player call figure is ever sent anywhere.
// Browser -> Room: `c: '<office id>'` (a legacy integer counts as the unnamed office '?'), `co: [[w, 0|1|2]]`.
// Room -> World: `calls` (how many counted) and `co` (the accepted [[w, o]] rows, one count each).
// Facts are raised with inv.add (increases on the wire; see inv.js).
import { CFG } from '../../shared/config.js';
import { gridOf } from '../../shared/piles.js';
import { CALLS, NONE_W } from '../../shared/proto.js';
import { dayOf, isInt, knownW } from './msgs.js';

export const PER_IP_HOUR = 6;
const officeOf = (c) => (typeof c === 'string' && /^[A-Za-z0-9_.-]{1,48}$/.test(c) ? c : isInt(c, 1, 3) ? '?' : null);

// The tag the World counts a caller's address by (world/callcap.js): a short hash of the address, never the address;
// the hid when there is none (local testing, admin-keyed load tests).
export function ipTag(p) {
  if (!p.ip) return 'h:' + String(p.hid || p.sid).slice(0, 20);
  let h = 0x811c9dc5;
  for (let i = 0; i < p.ip.length; i++) { h ^= p.ip.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return 'a:' + (h >>> 0).toString(36);
}

// ctx: { inv (makeInv), callers: Map ip -> {at, n}, rang?, ci?: Map tag -> n counted since the last sync (for the
// World), full?: Set of tags the World says are at the hourly cap }. Returns 1 when this call counts, else 0.
export function takeCall(p, c, now, ctx) {
  const office = officeOf(c);
  if (!office || !(now - p.joined > 20000 || p.dug > 0)) return 0;   // only from someone who is really here
  const day = dayOf(now), dayKey = `callday:${day}`, offKey = `call:${day}:${office}`;
  const today = p.inv[dayKey] || 0;
  if (today >= CALLS.perDay || (p.inv[offKey] || 0) >= CALLS.perOfficeDay) return 0;
  const tag = ipTag(p);
  if (ctx.full?.has(tag)) return 0;   // at the hourly cap in some other Room
  const who = p.ip || p.code;
  let log = ctx.callers.get(who);
  if (!log || now - log.at > 3600000) ctx.callers.set(who, log = { at: now, n: 0 });
  if (log.n >= PER_IP_HOUR) return 0;
  log.n++;
  if (ctx.ci) ctx.ci.set(tag, (ctx.ci.get(tag) || 0) + 1);
  ctx.inv.add(p.code, offKey);
  ctx.inv.add(p.code, dayKey);
  if (Array.isArray(ctx.rang)) ctx.rang.push(p);   // f-shovel: the room rings the pile this caller stands on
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

// ---- f-shovel: "RING!" across the site and a minute of double digging on the caller's pile
// The pile a player stands on (the pile's square: gridOf(L).size metres a side), or null. def.size is the pile's
// volume multiple (sizeOf), not metres, so the half-width comes from L.
export function pileUnder(p, defs) {
  for (const d of defs || []) {
    if (!Number.isFinite(d.x) || !Number.isFinite(d.z)) continue;
    const r = gridOf(d.L > 0 ? d.L : 1).size / 2;
    if (Math.abs(p.x - d.x) <= r && Math.abs(p.z - d.z) <= r) return d.w;
  }
  return null;
}
// The callers takeCall counted since the last sync -> the piles to ring: `rings: [w...]` for the World (each once),
// and `{t:'ring', w}` for everyone at the site. Never says who called.
export function ringRows(rang, defs) {
  const ws = new Set();
  for (const p of rang.splice(0)) { const w = pileUnder(p, defs); if (w !== null) ws.add(w); }
  return [...ws];
}
export const ringMsg = (w) => ({ t: 'ring', w });

// ---- stamps: a player who digs a vote pile for CFG.stampMin separate minutes gets the fact `vote:<w>` (once).
// Called with the same arguments as creditOps (credit.js) after a World sync: list[i] = [x, z, r, depth, p, tier],
// vols[i] m3 credited, vw[i] the pile it came off. Minutes are counted in memory per seat (p.evMin: w -> {n, last});
// a reconnect starts the count again, which only delays a stamp. Returns [[p, msg]] for the room to send:
// msg = { t:'stamp', kind:'vote', w, k:'vote:<w>' }.
export const isVotePile = (w, defs) => Number.isInteger(w) && w !== NONE_W && !!defs?.some((d) => d.w === w && d.kind === 'event');
export function stampOps(list, vols, vw, defs, now, ctx) {
  const out = [];
  if (!Array.isArray(vols) || !Array.isArray(vw)) return out;
  const minute = Math.floor(now / 60000), need = CFG.stampMin;
  vols.forEach((v, i) => {
    const p = list[i]?.[4], w = vw[i];
    if (!(v > 0) || !p || p.left || !isVotePile(w, defs)) return;
    const k = `vote:${w}`;
    if ((p.inv[k] || 0) >= 1) return;
    const m = (p.evMin ||= new Map()), e = m.get(w) || { n: 0, last: -1 };
    if (e.last === minute) return;
    e.n++; e.last = minute; m.set(w, e);
    if (e.n >= need && ctx.inv.grant(p.code, k, 1)) { m.delete(w); out.push([p, { t: 'stamp', kind: 'vote', w, k }]); }
  });
  return out;
}
