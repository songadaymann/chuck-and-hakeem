// Room v2: a player's inventory in the room (S8). hi.me, eq validation, visits, the daily shift stamp and its prize,
// founders, the away digest, the r-away boost and the w-plates home-state bonus with per-state totals. No `cloudflare:`
// import (V10); tested in tools/test/inv.test.mjs.
//
// Inventory stores facts only (BUILD-SPEC §2.5): keys `visit:<site>`, `vote:<evId>`, `done:<w>`, `callday:<date>`,
// `call:<date>:<office>`, `co:<date>` (call outcomes reported that day), `prize:<id>`, and from S8:
//   shift:<YYYY-MM-DD>        a shift stamp for that day (r-clockin). Stamps = how many shift: keys there are.
//   prize:shift<n>            the small prize for reaching n stamps (every STAMP_PRIZE_EVERY)
//   away:<YYYY-MM-DDTHH:MM>   an r-away boost that began then (UTC); it runs TUNE.awayMin minutes from that time
// Unlocks are derived from facts in shared/unlocks.js, never stored.
//
//   const inv = makeInv(room);         // room: { players: Map ws -> p, site?, defs?, news?, map? }
//   inv.grant(code, k, n)              // raise fact k to n for a seated player; written with their next save (x.inv)
//   inv.add(code, k, d = 1)            // raise fact k by d (a counter: callday, co)
//   inv.load(p, known, now?)           // at join (known = shard row, or null for a new code) or restart (attachment)
//   inv.me(p, now?)                    // hi.me; any stamps earned by this join follow the hi as `stamp` messages
//   inv.eq(p, eq) / inv.st2(p, v)      // browser asks; true when accepted
//   inv.mul(p, w, now?)                // credit multiplier for a bite off pile w (away boost x home bonus, capped)
//   inv.credit(p, w, v, now?)          // v m3 credited to p off pile w -> boosted m3; also counts p's state's total
//   inv.stateRows()                    // [[ST, m3]] dug by players of each home state since the last call (drained)
//   inv.tick(p, now?)                  // once per room tick: stamps a new day for someone still seated at midnight
//   carryInv(inv, now)                 // the facts worth pinning to a socket across a room restart
//
// Wire meaning (matches S4's Players.add, worker/players/schema.js): x.inv rows [k, d] are INCREASES, added by the shard
// (n = MIN(cap, n + d)). The Room keeps p.inv as its best view of the totals and p.invNew as the increases not yet
// saved; a fact never goes down. The shard's answer (r.inv, totals of the keys it touched) is folded back by
// settleSave in credit.js, so a second seat on the same code cannot leave this room's view behind.
import { eqAllowed } from '../../shared/unlocks.js';
import { TUNE } from '../../shared/tune.js';
import { pileByW, siteById } from '../../shared/piles.js';
import { STATES } from '../players/schema.js';
import { EQ0, dayOf } from './msgs.js';

const DAY_MS = 86400000;
// r-clockin: "Five stamps is a small prize." OWNER: what the prize is (only the fact prize:shift<n> is stored here).
export const STAMP_PRIZE_EVERY = 5;
// r-away: gone at least this long gets the away digest and the boost. OWNER: one threshold for both (TUNE.awayDays,
// 7 days); the design research suggested a digest after 20 hours.
export const AWAY_MS = () => TUNE.awayDays * DAY_MS;
export const BOOST_MS = () => TUNE.awayMin * 60000;
// most news lines in an away digest
export const DIGEST_MAX = 20;

const DAYKEY = /^\d{4}-\d{2}-\d{2}$/;
const realDay = (s) => typeof s === 'string' && DAYKEY.test(s) && Number.isFinite(Date.parse(s + 'T00:00:00Z')) && new Date(Date.parse(s + 'T00:00:00Z')).toISOString().slice(0, 10) === s;
const minuteKey = (ms) => new Date(ms).toISOString().slice(0, 16);   // 'YYYY-MM-DDTHH:MM'
const keysWith = (inv, prefix) => Object.keys(inv || {}).filter((k) => k.startsWith(prefix) && inv[k] > 0);
export const stampsOf = (inv) => keysWith(inv, 'shift:').length;
export const visitsOf = (inv) => keysWith(inv, 'visit:').length;
// When the latest away boost on record began (ms), or 0.
export function awayStart(inv) {
  let t = 0;
  for (const k of keysWith(inv, 'away:')) { const v = Date.parse(k.slice(5) + ':00Z'); if (Number.isFinite(v) && v > t) t = v; }
  return t;
}

// Whatever shape the shard sends inventory in ({k: n}, [[k, n]], [{k, n}]) as a plain object k -> n.
export function invOf(v) {
  const o = {};
  if (Array.isArray(v)) for (const e of v) { if (Array.isArray(e) && typeof e[0] === 'string') o[e[0]] = e[1]; else if (e && typeof e.k === 'string') o[e.k] = e.n; }
  else if (v && typeof v === 'object') Object.assign(o, v);
  return o;
}
// The stored eq (S4: TEXT) as 8 numbers; anything unreadable is all zeros.
export function eqOf(v) {
  let a = v;
  if (typeof v === 'string') { try { a = v.startsWith('[') ? JSON.parse(v) : v.split(',').map(Number); } catch (e) { a = null; } }
  return Array.isArray(a) && a.length === 8 && a.every((x) => Number.isInteger(x) && x >= 0 && x <= 65535) ? a.slice() : EQ0();
}
const validSt2 = (v) => typeof v === 'string' && STATES.has(v);
// The facts shared/unlocks.js works from, as the room knows them.
export const factsOf = (p) => ({ dug: p.dug, founder: p.founder, st2: p.st2, shovelDug: p.shovelDug || 0, inv: p.inv, pc: Object.fromEntries(p.pc || []) });

// What to pin to a socket so a room restart neither forgets today's call caps nor stamps or boosts twice:
// today's call log, today's shift stamp, the site visits and an away boost still running.
export function carryInv(inv, now = Date.now()) {
  const d = dayOf(now), o = {}, t = awayStart(inv);
  for (const k in inv) {
    if (k === `callday:${d}` || k === `co:${d}` || k.startsWith(`call:${d}:`) || k === `shift:${d}` || k.startsWith('visit:')) o[k] = inv[k];
    else if (k.startsWith('away:') && t && Date.parse(k.slice(5) + ':00Z') === t && t + BOOST_MS() > now) o[k] = inv[k];
  }
  return o;
}

export function makeInv(room) {
  const seated = (code) => { for (const p of room.players.values()) if (p.code === code && !p.left) return p; return null; };
  // raise fact k to n on this player record (seated or not yet); queues the increase for the next save
  const raise = (p, k, n) => {
    const d = n - (p.inv[k] || 0);
    if (d <= 0) return false;
    p.inv[k] = n; p.invNew.set(k, (p.invNew.get(k) || 0) + d);
    return true;
  };
  const queue = (p, m) => { (p.stampQ ||= []).push(m); };
  const flush = (p) => {
    const q = p.stampQ || [];
    p.stampQ = [];
    for (const m of q) if (p.ws) { try { p.ws.send(JSON.stringify(m)); } catch (e) { /* closing */ } }
    return q.length;
  };
  // Stamp the shift card for `day` (and the prize every STAMP_PRIZE_EVERY stamps, none skipped). Returns the message.
  const stamp = (p, day, retro = []) => {
    for (const r of retro) if (realDay(r) && r < day) raise(p, `shift:${r}`, 1);
    if (!raise(p, `shift:${day}`, 1)) return null;
    const n = stampsOf(p.inv), prizes = [];
    for (let m = STAMP_PRIZE_EVERY; m <= n; m += STAMP_PRIZE_EVERY) if (raise(p, `prize:shift${m}`, 1)) prizes.push(`prize:shift${m}`);
    const msg = { t: 'stamp', kind: 'shift', key: `shift:${day}`, n };
    if (prizes.length) msg.prize = prizes;
    return msg;
  };
  // News lines the World has shared with this room since `since` ([at, kind, ref], oldest first).
  const newsSince = (since) => {
    const src = Array.isArray(room.news) ? room.news : Array.isArray(room.map?.news) ? room.map.news : [];
    return src.filter((r) => Array.isArray(r) && Number.isFinite(r[0]) && r[0] > since).slice(-DIGEST_MAX);
  };
  // The two-letter state of a senator pile (w-plates), or '' for anything else (events, archived giants, unknown).
  const stateOfW = (w) => {
    const rec = pileByW.get(w) || (Array.isArray(room.defs) ? room.defs.find((d) => d && d.w === w) : null);
    if (!rec || rec.kind !== 'person' || rec.archived) return '';
    return siteById.get(rec.site)?.st || '';
  };
  let stateDug = new Map();

  return {
    // Raise fact k to n for this code (no-op if it is already n or more). Only for a player seated here. Queues the
    // increase, not n, for the next save.
    grant(code, k, n) {
      const p = seated(code);
      if (!p || typeof k !== 'string' || !Number.isInteger(n)) return false;
      return raise(p, k, n);
    },
    // Raise counter k by d for this code.
    add(code, k, d = 1) {
      const p = seated(code);
      if (!p || typeof k !== 'string' || !Number.isInteger(d) || d <= 0) return false;
      return this.grant(code, k, (p.inv[k] || 0) + d);
    },

    // Fill a player record from what the shard had (`known`: its row, or null for a code it has never saved), or from
    // the socket attachment after a room restart (an object without `dug`). Join facts (visit, shift stamp, away
    // boost) are granted only to a code the shard knows, so a drive-by visitor who never digs writes nothing.
    load(p, known, now = Date.now()) {
      p.inv = invOf(known?.inv);
      p.eq = eqOf(known?.eq);
      p.st2 = validSt2(known?.st2) ? known.st2 : '';
      p.founder = !!known?.founder;
      p.shifts = Number.isInteger(known?.shifts) ? known.shifts : 0;
      p.shovelDug = Number.isFinite(known?.shovelDug) ? known.shovelDug : 0;
      p.away = null; p.stampQ = [];
      const t = awayStart(p.inv);
      p.awayUntil = t && t + BOOST_MS() > now ? t + BOOST_MS() : 0;
      const day = dayOf(now);
      if (!known) { p.stampDay = null; return; }                       // brand new: nothing saved yet
      if (!('dug' in known)) { p.stampDay = day; return; }              // a restart: all of this happened at join
      // a stored eq that is no longer allowed (st2 cleared, say) is not worn; the save is never rewritten
      if (!eqAllowed(p.eq, factsOf(p))) p.eq = EQ0();
      p.stampDay = day;
      // clock in: today's stamp, plus the last day they dug if no stamp has it yet (a new code's first day)
      const m = stamp(p, day, [known.shiftDay]);
      if (m) queue(p, m);
      // the passport: first visit to this site
      if (room.site && raise(p, `visit:${room.site}`, 1)) queue(p, { t: 'stamp', kind: 'visit', key: `visit:${room.site}`, n: visitsOf(p.inv) });
      // r-away: back after awayDays or more. The boost is a fact, so a reconnect within the hour keeps it.
      const seen = Number(known.seen);
      if (Number.isFinite(seen) && seen > 0 && now - seen >= AWAY_MS() && !(p.awayUntil > now)) {
        raise(p, `away:${minuteKey(now)}`, 1);
        p.awayUntil = awayStart(p.inv) + BOOST_MS();
        p.away = { since: seen, news: newsSince(seen), mul: TUNE.awayMul, until: p.awayUntil };
      } else if (p.awayUntil > now) p.away = { since: null, news: [], mul: TUNE.awayMul, until: p.awayUntil };
    },

    // hi.me (BUILD-SPEC §2.6). Stamps this join earned go out as `stamp` messages just after the hi (a microtask:
    // the Room sends hi, the join frames and `m` synchronously after asking for this).
    me(p, now = Date.now()) {
      if (p.away && p.away.until <= now) p.away = null;
      if (p.stampQ?.length) queueMicrotask(() => flush(p));
      return { inv: { ...p.inv }, pc: Object.fromEntries(p.pc), eq: p.eq.slice(), local: p.local | 0, founder: !!p.founder, st2: p.st2, shifts: p.shifts | 0,
        away: p.away ? { ...p.away, news: p.away.news.slice() } : null, voice: { ok: !!room.voice?.on } };
    },

    // A browser asks to wear this eq. True when accepted (the room then tells everyone with `e`).
    eq(p, eq) {
      if (!Array.isArray(eq) || eq.length !== 8 || !eqAllowed(eq, factsOf(p))) return false;
      if (eq.every((v, i) => v === p.eq[i])) return false;
      p.eq = eq.slice(); p.xNew.eq = p.eq.slice();
      return true;
    },
    // A browser sets its home state (w-plates): one of the shard's STATES, or '' to clear it. Clearing it takes the
    // state plate off (the room tells everyone with `e`).
    st2(p, v) {
      if (typeof v !== 'string' || (v !== '' && !validSt2(v)) || v === p.st2) return false;
      p.st2 = v; p.xNew.st2 = v;
      if (!v && p.eq[7] === 1) { p.eq = p.eq.slice(); p.eq[7] = 0; p.xNew.eq = p.eq.slice(); p.eqNew = true; }
      return true;
    },

    // Credit multiplier for a bite off pile w: the r-away boost while it runs, times the home-state bonus at your own
    // state's senator, never past TUNE.boostCap. It multiplies what the player is credited (dug, pc, top lists), not
    // the dirt the World takes off the pile, so pacing is unchanged.
    mul(p, w, now = Date.now()) {
      let m = 1;
      if (p.awayUntil > now) m *= TUNE.awayMul;
      if (p.st2 && stateOfW(w) === p.st2) m *= TUNE.homeMul;
      return Math.min(TUNE.boostCap, m);
    },
    // The volume to credit for v m3 off pile w, boosted. Counts the real v toward the player's home state's total.
    credit(p, w, v, now = Date.now()) {
      if (!(v > 0)) return v;
      if (p.st2) stateDug.set(p.st2, (stateDug.get(p.st2) || 0) + v);
      return v * this.mul(p, w, now);
    },
    // Per-state totals since the last call, for the World's state board: [[ST, m3]] (m3 to 0.1).
    stateRows() {
      const out = [...stateDug].map(([s, v]) => [s, Math.round(v * 10) / 10]).filter(([, v]) => v > 0);
      stateDug = new Map();
      return out;
    },
    // Once per room tick. Someone still seated when the UTC day turns gets the new day's stamp (only a code the shard
    // knows: it has saved, or it was known at join). Returns true when a stamp went out.
    tick(p, now = Date.now()) {
      const day = dayOf(now);
      if (p.stampDay === day || p.left) return false;
      if (!p.stampDay && !(p.saved > 0)) return false;
      const first = !p.stampDay;   // a new code's first save: the visit to this site load() could not grant yet
      const m = stamp(p, day, [p.stampDay, p.day]);
      p.stampDay = day;
      if (m) queue(p, m);
      if (first && room.site && raise(p, `visit:${room.site}`, 1)) queue(p, { t: 'stamp', kind: 'visit', key: `visit:${room.site}`, n: visitsOf(p.inv) });
      return flush(p) > 0;
    },
  };
}
