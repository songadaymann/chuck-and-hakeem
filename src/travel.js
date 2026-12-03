// Travel between sites: the dig bus and its atlas (w-bus, w-three; BUILD-SPEC §3 C5).
//
// Pure: no DOM, no three.js, so node scripts and tests can import it. The atlas panel and the ride scene are drawn by
// src/plugins/atlas.js; this file is the part with rules in it:
//   - which sites you can ride to (open or resting; the hub always), and what a sealed or closed one says instead
//   - the atlas model: one row per site, grouped onto a tile map of the states (so many sites per state, House
//     districts later, cost one tile each, and the map never needs redrawing as the roster grows)
//   - the ride: a short scene timed by game time (never the wall clock, so ?capture recordings stay in step) that
//     turns back to the hub if its stop closes on the way
//   - the note a ride leaves in sessionStorage for the page it reloads into (travel is a page reload, game.relocate)
import { SITES, PILES, siteById } from '../shared/piles.js';
import { PL } from '../shared/proto.js';

export const HUB = 'capitol';

// OWNER: ride timing. The plan says "a ten-second loading scene"; the reload that follows adds a second or two.
export const RIDE = {
  minSec: 6,          // the shortest ride (the hub to Pennsylvania)
  maxSec: 10,         // the longest (Hawaii)
  secPerMile: 0.002,  // between the two: minSec + miles * secPerMile, clamped
  turnSec: 2.5,       // how long "CLOSED: the bus turns back" shows before the reload (or before the scene closes at the hub)
  roadFactor: 1.2,    // road miles per straight-line mile, for rides between two home sites (hub rides use SITES[].miles)
  stopR: 12,          // metres from a site's bus stop that count as "at the stop" (the button lights up)
  anywhere: true,     // OWNER: true = B rides from anywhere on the site; false = only from the bus stop
};

// ---- the tile map: every state (and DC) as one square on an 11 x 8 grid, roughly where it sits on the map. A site
// joins its state's tile; the capitol is DC. Territories can be added as more tiles (row 7 has room) if they get sites.
export const TILE_COLS = 11, TILE_ROWS = 8;
export const TILES = {
  AK: [0, 0], ME: [10, 0],
  WI: [5, 1], VT: [9, 1], NH: [10, 1],
  WA: [0, 2], ID: [1, 2], MT: [2, 2], ND: [3, 2], MN: [4, 2], IL: [5, 2], MI: [6, 2], NY: [8, 2], MA: [9, 2],
  OR: [0, 3], NV: [1, 3], WY: [2, 3], SD: [3, 3], IA: [4, 3], IN: [5, 3], OH: [6, 3], PA: [7, 3], NJ: [8, 3], CT: [9, 3], RI: [10, 3],
  CA: [0, 4], UT: [1, 4], CO: [2, 4], NE: [3, 4], MO: [4, 4], KY: [5, 4], WV: [6, 4], VA: [7, 4], MD: [8, 4], DE: [9, 4],
  AZ: [1, 5], NM: [2, 5], KS: [3, 5], AR: [4, 5], TN: [5, 5], NC: [6, 5], SC: [7, 5], DC: [8, 5],
  OK: [3, 6], LA: [4, 6], MS: [5, 6], AL: [6, 6], GA: [7, 6],
  HI: [0, 7], TX: [3, 7], FL: [8, 7],
};
// Rough centre of each state [lat, lon], for ride lengths between two home sites.
const CENTRE = {
  AL: [32.8, -86.8], AK: [61.4, -150.0], AZ: [34.3, -111.7], AR: [34.9, -92.4], CA: [37.2, -119.5], CO: [39.0, -105.5], CT: [41.6, -72.7],
  DE: [39.0, -75.5], DC: [38.9, -77.0], FL: [28.6, -82.4], GA: [32.7, -83.4], HI: [21.3, -157.8], ID: [44.4, -114.6], IL: [40.0, -89.2],
  IN: [39.9, -86.3], IA: [42.1, -93.5], KS: [38.5, -98.4], KY: [37.5, -85.3], LA: [31.1, -92.0], ME: [45.4, -69.2], MD: [39.0, -76.8],
  MA: [42.3, -71.8], MI: [44.3, -85.4], MN: [46.3, -94.3], MS: [32.7, -89.7], MO: [38.4, -92.5], MT: [47.0, -109.6], NE: [41.5, -99.8],
  NV: [39.3, -116.6], NH: [43.7, -71.6], NJ: [40.2, -74.7], NM: [34.4, -106.1], NY: [42.9, -75.5], NC: [35.6, -79.4], ND: [47.5, -100.5],
  OH: [40.3, -82.8], OK: [35.6, -97.5], OR: [43.9, -120.6], PA: [40.9, -77.8], RI: [41.7, -71.5], SC: [33.9, -80.9], SD: [44.4, -100.2],
  TN: [35.9, -86.4], TX: [31.5, -99.3], UT: [39.3, -111.7], VT: [44.1, -72.7], VA: [37.5, -78.9], WA: [47.4, -120.5], WV: [38.6, -80.6],
  WI: [44.6, -89.9], WY: [43.0, -107.6],
};
// Off the mainland: the bus takes a boat for part of the way (the ride card says so).
export const OVER_WATER = new Set(['HI', 'AK']);

export const siteOf = (id) => siteById.get(id) || siteById.get(HUB);
export const stateOf = (site) => (site?.hub ? 'DC' : site?.st || '');

// ---- where you can go
// Site states (shared/proto.js SITE_ST): sealed | open | resting | closed. The hub is always open.
export const rideable = (state) => state === 'open' || state === 'resting';
// What a site's row says instead of RIDE: 'here' | 'ride' | 'sealed' | 'closed'
export function verdict(id, state, hereId) {
  if (id === hereId) return 'here';
  if (id === HUB) return 'ride';
  return rideable(state) ? 'ride' : state === 'closed' ? 'closed' : 'sealed';
}

function crow(a, b) {   // straight-line miles between two [lat, lon]
  const r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLon = (b[1] - a[1]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLon / 2) ** 2;
  return 2 * 3959 * Math.asin(Math.min(1, Math.sqrt(h)));
}
// Road miles between two sites: the hub's own figure (SITES[].miles) when one end is the hub, otherwise the distance
// between the two states' centres times the road factor (two sites in one state: 40 miles, OWNER).
export function milesBetween(fromId, toId) {
  if (fromId === toId) return 0;
  const a = siteOf(fromId), b = siteOf(toId);
  if (a.hub) return Math.round(+b.miles || 0);
  if (b.hub) return Math.round(+a.miles || 0);
  const ca = CENTRE[stateOf(a)], cb = CENTRE[stateOf(b)];
  if (!ca || !cb) return Math.round((+a.miles || 0) + (+b.miles || 0));
  return Math.max(40, Math.round(crow(ca, cb) * RIDE.roadFactor));
}
export const rideSecs = (miles) => Math.max(RIDE.minSec, Math.min(RIDE.maxSec, RIDE.minSec + Math.max(0, miles) * RIDE.secPerMile));
export const nearStop = (site, x, z) => !!site?.busStop && Math.hypot(x - site.busStop.x, z - site.busStop.z) <= RIDE.stopR;

// ---- the atlas model
// One row per site, from the registry (src/piles/registry.js Registry: `sites` rows [id, st, online, nextDueMs,
// openedAt, done, total], `siteRows` (the `m` message's pl rows for piles at open sites), `rows` (this site's)) and
// the last `m` (convoy). People at a site come from shared/piles.js PILES, so a sealed site still says who is there.
const IW = PL.indexOf('w'), IPROG = PL.indexOf('prog1e5'), IDG = PL.indexOf('dg');
export function atlasRows(reg, hereId, { convoy = null, piles = PILES, sites = SITES } = {}) {
  const prog = new Map(), digging = new Map();
  for (const a of reg?.siteRows || []) if (Array.isArray(a)) { prog.set(a[IW], a[IPROG] / 1e5); digging.set(a[IW], a[IDG] | 0); }
  for (const r of reg?.rows?.values?.() || []) if (Number.isFinite(r.prog1e5)) { prog.set(r.w, r.prog1e5 / 1e5); digging.set(r.w, r.dg | 0); }
  return sites.map((s) => {
    const row = reg?.siteRow?.(s.id) || null;
    const state = s.hub ? 'open' : row?.[1] ?? 'sealed';
    // OWNER: a pile still waiting on your confirmation (confirm: true, e.g. Brown) is not named on the map until you clear it
    const people = piles.filter((p) => p.site === s.id && !p.archived && !p.legacy && !p.confirm).map((p) => ({ id: p.id, w: p.w, name: p.name, prog: prog.get(p.w) ?? null }));
    const known = people.filter((p) => p.prog != null);
    return {
      id: s.id, name: s.name, st: stateOf(s), hub: !!s.hub, state, verdict: verdict(s.id, state, hereId), here: s.id === hereId,
      online: row?.[2] | 0, nextDueMs: +row?.[3] || 0, openedAt: +row?.[4] || 0, done: row?.[5] | 0, total: row?.[6] ?? people.length,
      people, prog: known.length ? known.reduce((t, p) => t + p.prog, 0) / known.length : null,
      digging: people.reduce((t, p) => t + (digging.get(p.w) || 0), 0),
      miles: milesBetween(hereId, s.id),
      convoy: convoy && convoy.to === s.id ? { miles: +convoy.miles || 0, need: +convoy.need || 0, parked: !!convoy.parked } : null,
    };
  });
}
// The order the list shows: where you are, then the places you can ride to (busiest first), the convoy's next stop,
// then everything behind PERMIT PENDING and anything closed. Ties keep registry order.
const RANK = { here: 0, ride: 1, sealed: 3, closed: 4 };
export function sortRows(rows) {
  return rows.map((r, i) => ({ r, i })).sort((a, b) => {
    const ka = a.r.convoy && a.r.verdict === 'sealed' ? 2 : RANK[a.r.verdict], kb = b.r.convoy && b.r.verdict === 'sealed' ? 2 : RANK[b.r.verdict];
    if (ka !== kb) return ka - kb;
    if (ka === 1 && !a.r.hub !== !b.r.hub) return a.r.hub ? 1 : -1;   // the hub after the home sites
    if (ka === 1 && b.r.online !== a.r.online) return b.r.online - a.r.online;
    return a.i - b.i;
  }).map((x) => x.r);
}
// The tile map: one entry per state that has a tile, with the sites in it and the best thing about them.
const BEST = ['here', 'ride', 'convoy', 'closed', 'sealed', 'none'];
export function tilesOf(rows) {
  const out = new Map(Object.entries(TILES).map(([st, [c, r]]) => [st, { st, c, r, sites: [], best: 'none', online: 0 }]));
  for (const row of rows) {
    const t = out.get(row.st);
    if (!t) continue;   // a site in a place with no tile still shows in the list
    t.sites.push(row); t.online += row.online;
    const k = row.here ? 'here' : row.verdict === 'ride' ? 'ride' : row.convoy ? 'convoy' : row.verdict;
    if (BEST.indexOf(k) < BEST.indexOf(t.best)) t.best = k;
  }
  return [...out.values()];
}

// ---- the ride
// new Ride(from, to): step(dt, stateOf) each frame with the game's dt and a function giving a site's state now.
// It returns null while riding, then once:
//   'arrive'  reload at `to`
//   'turned'  the stop closed on the way: show the turn-back card for RIDE.turnSec, then 'home'
//   'home'    reload at the hub (`back` is HUB), or, if this page is the hub already (`back` is null), just stop
export class Ride {
  constructor(from, to, miles = milesBetween(from, to)) {
    this.from = from; this.to = to; this.miles = miles; this.secs = rideSecs(miles);
    this.t = 0; this.phase = 'go'; this.fell = null; this.back = null;
  }
  get p() { return Math.min(1, this.t / this.secs); }
  get milesLeft() { return Math.max(0, Math.round(this.miles * (1 - this.p))); }
  step(dt, stateOf) {
    if (this.phase === 'done') return null;
    this.t += dt;
    if (this.phase === 'go') {
      if (this.to !== HUB && !rideable(stateOf(this.to))) {
        this.phase = 'turn'; this.fell = this.to; this.back = this.from === HUB ? null : HUB; this.t = 0;
        return 'turned';
      }
      if (this.t >= this.secs) { this.phase = 'done'; return 'arrive'; }
      return null;
    }
    if (this.phase === 'turn' && this.t >= RIDE.turnSec) { this.phase = 'done'; return 'home'; }
    return null;
  }
  cancel() { this.phase = 'done'; }
}

// ---- the note a ride leaves for the next page: { from, to, fell?, at }
export const NOTE_KEY = 'dig-them-out-ride';
export function leaveNote(store, note) { try { store?.setItem(NOTE_KEY, JSON.stringify({ ...note, at: Date.now() })); } catch (e) { /* private window */ } }
// Read and forget it. Older than a minute is not this ride's.
export function takeNote(store, now = Date.now()) {
  let n = null;
  try { n = JSON.parse(store?.getItem(NOTE_KEY) || 'null'); store?.removeItem(NOTE_KEY); } catch (e) { return null; }
  return n && typeof n === 'object' && now - (+n.at || 0) < 60000 ? n : null;
}
