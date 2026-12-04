// The six-calls-an-hour-per-network-address cap, held by the World so it covers every Room (abuse review, Wave 4).
// No `cloudflare:` import (V10).
//
// Each Room still keeps its own count (room/calls.js takeCall) and also sends, per sync, how many calls it counted for
// each address tag (`ci: [[tag, n]]`; a tag is a short hash of the address, or the player's hid when there is no
// address: never the address itself). The World counts the tags over the hour, accepts at most PER_IP_HOUR for each,
// and answers `cfull: [tag]` (the tags at the cap), which every Room then refuses at once. Memory only: a World restart
// forgets the hour, as v1 Rooms did.
import { PER_IP_HOUR } from '../room/calls.js';

const TAG = /^[\w:-]{1,24}$/;
const FULL_MAX = 2000;

// Returns how many of this sync's calls count (null when the Room sent no `ci`: an older Room, counted as before).
export function callsIn(core, ci, now) {
  if (!Array.isArray(ci)) return null;
  const m = (core.callIp ||= new Map());
  if (m.size > 20000) for (const [k, e] of m) if (now - e.at > 3600000) m.delete(k);
  let n = 0;
  for (const r of ci.slice(0, 400)) {
    if (!Array.isArray(r) || typeof r[0] !== 'string' || !TAG.test(r[0]) || !Number.isInteger(r[1]) || r[1] < 1) continue;
    let e = m.get(r[0]);
    if (!e || now - e.at > 3600000) m.set(r[0], e = { at: now, n: 0 });
    const take = Math.max(0, Math.min(r[1], PER_IP_HOUR - e.n));
    e.n += take; n += take;
  }
  return n;
}

// The tags at the cap this hour, for every Room.
export function callsFull(core, now) {
  const out = [];
  for (const [k, e] of core.callIp || []) if (e.n >= PER_IP_HOUR && now - e.at <= 3600000) { out.push(k); if (out.length >= FULL_MAX) break; }
  return out;
}
