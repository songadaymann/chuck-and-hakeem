// Room v2: a player's inventory in the room. STUB from S2 with fixed exports; S8 fills in the bodies (hi.me, eq
// validation and `e`, visits, daily stamp and prize, founders, the away digest and boosts). No `cloudflare:` import.
//
// Inventory stores facts only (BUILD-SPEC §2.5): keys `visit:<site>`, `vote:<evId>`, `done:<w>`, `callday:<date>`,
// `call:<date>:<office>`, `co:<date>` (call outcomes reported that day), `prize:<id>`. Unlocks are derived from facts in shared/unlocks.js, never stored.
//
//   const inv = makeInv(room);       // room: { players: Map ws -> p }
//   inv.grant(code, k, n)            // raise fact k to n for a seated player; written with their next save (x.inv)
//   inv.add(code, k, d = 1)          // raise fact k by d (a counter: callday, co)
//
// Wire meaning (matches S4's Players.add, worker/players/schema.js): x.inv rows [k, d] are INCREASES, added by the shard
// (n = MIN(cap, n + d)). The Room keeps p.inv as its best view of the totals and p.invNew as the increases not yet
// saved; a fact never goes down. The shard's answer (r.inv, totals of the keys it touched) is folded back by
// settleSave in credit.js, so a second seat on the same code cannot leave this room's view behind.
import { eqAllowed } from '../../shared/unlocks.js';
import { EQ0 } from './msgs.js';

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

export function makeInv(room) {
  const seated = (code) => { for (const p of room.players.values()) if (p.code === code && !p.left) return p; return null; };
  return {
    // Raise fact k to n for this code (no-op if it is already n or more). Only for a player seated here (S8 may extend
    // this to codes elsewhere). Queues the increase, not n, for the next save.
    grant(code, k, n) {
      const p = seated(code);
      if (!p || typeof k !== 'string' || !Number.isInteger(n)) return false;
      const d = n - (p.inv[k] || 0);
      if (d <= 0) return false;
      p.inv[k] = n; p.invNew.set(k, (p.invNew.get(k) || 0) + d);
      return true;
    },
    // Raise counter k by d for this code.
    add(code, k, d = 1) {
      const p = seated(code);
      if (!p || typeof k !== 'string' || !Number.isInteger(d) || d <= 0) return false;
      return this.grant(code, k, (p.inv[k] || 0) + d);
    },
    // Fill a new player record from what the shard had.
    load(p, known) {
      p.inv = invOf(known?.inv);
      p.eq = eqOf(known?.eq);
      p.st2 = typeof known?.st2 === 'string' ? known.st2 : '';
      p.founder = !!known?.founder;
      p.shifts = Number.isInteger(known?.shifts) ? known.shifts : 0;
    },
    // hi.me (BUILD-SPEC §2.6).
    me(p) {
      return { inv: { ...p.inv }, pc: Object.fromEntries(p.pc), eq: p.eq.slice(), local: p.local | 0, founder: !!p.founder, st2: p.st2, shifts: p.shifts | 0, away: null, voice: { ok: false } };
    },
    // A browser asks to wear this eq. True when accepted (the room then tells everyone with `e`).
    eq(p, eq) {
      if (!Array.isArray(eq) || eq.length !== 8 || !eqAllowed(eq, { dug: p.dug, founder: p.founder, inv: p.inv, pc: Object.fromEntries(p.pc) })) return false;
      if (eq.every((v, i) => v === p.eq[i])) return false;
      p.eq = eq.slice(); p.xNew.eq = p.eq.slice();
      return true;
    },
    // A browser sets its home state (w-plates). Two capital letters.
    st2(p, v) {
      if (typeof v !== 'string' || !/^[A-Z]{2}$/.test(v) || v === p.st2) return false;
      p.st2 = v; p.xNew.st2 = v;
      return true;
    },
  };
}
