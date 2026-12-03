// The static registry of piles and sites (BUILD-SPEC §2.1). Hand-written and wire-locked.
//
// Every pile has a string `id` and a permanent Uint16 wire number `w` (shared/wire-lock.json, append-only):
//   0, 1     the legacy pair (Chuck, Hakeem): archived, still keyed t0/t1 in the World's v1 store
//   2..      person piles, in the order they are added, never reused, always below EVENT_W0
//   32768..  runtime (event) piles, handed out by the World (reg.nextW); 0xffff (NONE_W) means "no pile"
// Pile *defs* (size, L, cells, ...) are made by the World when a pile's site first opens (ensurePiles), never from
// this file on a client: clients use def.L from the server. A pile with `confirm: true` gets no def and its site
// cannot open until the owner clears the flag.
//
// Numbers here (money, primary dates) are cross-checked by tools/content/check.mjs (K1). FEC output updates them only
// by a reviewed diff (K3). Ids: <surname>-<st> for senators, <surname>-<st><dd> for House members later.
import { CFG } from './config.js';
import { REF_USD, LMAX, sizeFor, lFor, deliveryFor, quarterUsd } from './money.js';
import { TUNE } from './tune.js';

export { REF_USD, LMAX, sizeFor };
export const PROTO = 2;
export const EVENT_W0 = 32768;
export const NONE_W = 0xffff;

// Mound spots for a flat site: `n` around the pile, 95-175 m out, kept clear of the spawn side (+z) path.
function ring(n, seed) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i / n) * 2 * Math.PI + seed * 0.37;   // start behind the pile
    const r = 95 + ((i * 37 + seed * 11) % 5) * 20;
    let x = Math.round(Math.cos(a) * r), z = Math.round(Math.sin(a) * r);
    if (Math.abs(x) < 25 && z > 0) x = x < 0 ? -40 : 40;   // never on the walk in from the spawn
    out.push([x, z]);
  }
  return out;
}
const flat = (id, n, name, st, miles, extra = {}) => ({
  id, n, name, st, terrain: 'flat', radius: 300, spawn: { x: 0, z: 120 }, miles,
  slots: [{ x: 0, z: 0, facing: 0 }], rows: [], mounds: ring(12, n), busStop: { x: 30, z: 150 }, booth: { x: -30, z: 140 }, ...extra,
});

// n = the site's own wire number (Uint8). Positions are metres in the site's own frame; radius <= 330.
// miles: road miles from the Capitol, for the convoy (t-convoy). Placeholders until S5 calibrates the convoy.
export const SITES = [
  { id: 'capitol', n: 0, name: 'THE CAPITOL', hub: true, terrain: 'capitol', radius: CFG.worldRadius, spawn: { ...CFG.spawn },
    slots: [{ id: 'senate-floor', x: -50, z: 10, facing: 0, chamber: 'senate' }, { id: 'house-floor', x: 50, z: 10, facing: 0, chamber: 'house' }],
    mounds: 'legacy' /* moundSpots() in config.js, unchanged: 18 */, busStop: { x: 84, z: 101 }, booth: { x: 44, z: 82 }, commons: { x: 63, z: 73, r: 24 } },   // Wave 3 C3: the commons on the House-side lawn
  flat('ny', 1, 'NEW YORK', 'NY', 225),
  flat('oh', 2, 'OHIO', 'OH', 395),
  flat('pa', 3, 'PENNSYLVANIA', 'PA', 140),
  flat('nv', 4, 'NEVADA', 'NV', 2440),
  flat('az', 5, 'ARIZONA', 'AZ', 2300),
  flat('ct', 6, 'CONNECTICUT', 'CT', 320),
  flat('hi', 7, 'HAWAII', 'HI', 4830),
];

// Filing deadlines on which deliveries fall (p-delivery) and layers come due (k-layers). The owner confirms the real
// FEC dates (§5.6; 2027 may be semiannual). A date is due at noon Eastern.
export const DUES = ['2027-01-31', '2027-04-15', '2027-07-15', '2027-10-15', '2028-01-31', '2028-04-15', '2028-07-15'];
// US Eastern daylight time runs from the second Sunday of March to the first Sunday of November (both 02:00 local),
// so noon on a date is EDT (-04:00) when second-Sunday-of-March <= date < first-Sunday-of-November, else EST (-05:00).
const nthSunday = (y, m, n) => { const first = new Date(Date.UTC(y, m, 1)).getUTCDay(); return 1 + ((7 - first) % 7) + 7 * (n - 1); };
const easternOffset = (d) => {
  const [y, m, day] = d.split('-').map(Number);
  const md = m * 100 + day, start = 300 + nthSunday(y, 2, 2), end = 1100 + nthSunday(y, 10, 1);
  return md >= start && md < end ? '-04:00' : '-05:00';
};
export const dueMs = (d) => Date.parse(`${d}T12:00:00${easternOffset(d)}`);

// Primary dates are inferred from each state's standing rule (research/senators.json); none is officially set yet.
// bioguide ids other than Schumer's are to be verified by K1's check.
const BIG = 'fec';
export const PILES = [
  { id: 'chuck-capitol', w: 0, kind: 'person', site: 'capitol', name: 'CHUCK', archived: true, legacy: { x: -50, z: 10, seed: 1 }, bust: { id: 'chuck', v: 2 } },
  { id: 'hakeem-capitol', w: 1, kind: 'person', site: 'capitol', name: 'HAKEEM', archived: true, legacy: { x: 50, z: 10, seed: 2 }, bust: { id: 'hakeem', v: 2 } },
  { id: 'schumer-ny', w: 2, kind: 'person', chamber: 'senate', site: 'ny', slot: 0, name: 'SCHUMER', title: 'Senate Democratic Leader · New York',
    bust: { id: 'chuck', v: 2 }, voice: 'chuck', bioguide: 'S000148', seed: 102,
    money: { usd: 29234027, asOf: '2026-12-02', src: BIG, window: '2017-22' }, primary: '2028-06-27T21:00:00-04:00', lobbies: ['wallst', 'aipac', 'pharma'] },
  { id: 'brown-oh', w: 3, kind: 'person', chamber: 'senate', site: 'oh', slot: 0, name: 'BROWN', title: 'Senator-elect · Ohio',
    bust: { id: 'brown-oh', v: 2 }, bioguide: 'B000944', seed: 103,
    money: { usd: 14057819, asOf: '2026-12-02', src: BIG, window: '2026' }, primary: '2028-03-21T19:30:00-04:00', lobbies: ['aipac'], confirm: true },   // left out by the owner on 2026-12-03; Ohio stays sealed
  { id: 'fetterman-pa', w: 4, kind: 'person', chamber: 'senate', site: 'pa', slot: 0, name: 'FETTERMAN', title: 'Senator · Pennsylvania',
    bust: { id: 'fetterman-pa', v: 2 }, bioguide: 'F000479', seed: 104,
    money: { usd: 6753925, asOf: '2026-12-02', src: BIG, window: '2021-22' }, primary: '2028-04-25T20:00:00-04:00', lobbies: ['aipac'] },
  { id: 'cortezmasto-nv', w: 5, kind: 'person', chamber: 'senate', site: 'nv', slot: 0, name: 'CORTEZ MASTO', title: 'Senator · Nevada',
    bust: { id: 'cortezmasto-nv', v: 2 }, bioguide: 'C001113', seed: 105,
    money: { usd: 13716952, asOf: '2026-12-02', src: BIG, window: '2017-22' }, primary: '2028-06-13T19:00:00-07:00', lobbies: ['aipac'] },
  { id: 'kelly-az', w: 6, kind: 'person', chamber: 'senate', site: 'az', slot: 0, name: 'KELLY', title: 'Senator · Arizona',
    bust: { id: 'kelly-az', v: 2 }, bioguide: 'K000377', seed: 106,
    money: { usd: 13640055, asOf: '2026-12-02', src: BIG, window: '2021-22' }, primary: '2028-07-18T19:00:00-07:00', lobbies: ['aipac'] },
  { id: 'blumenthal-ct', w: 7, kind: 'person', chamber: 'senate', site: 'ct', slot: 0, name: 'BLUMENTHAL', title: 'Senator · Connecticut',
    bust: { id: 'blumenthal-ct', v: 2 }, bioguide: 'B001277', seed: 107,
    money: { usd: 4967813, asOf: '2026-12-02', src: BIG, window: '2017-22' }, primary: '2028-08-08T20:00:00-04:00', lobbies: ['aipac'] },
  { id: 'schatz-hi', w: 8, kind: 'person', chamber: 'senate', site: 'hi', slot: 0, name: 'SCHATZ', title: 'Senator · Hawaii',
    bust: { id: 'schatz-hi', v: 2 }, bioguide: 'S001194', seed: 108,
    money: { usd: 2144310, asOf: '2026-12-02', src: BIG, window: '2017-22' }, primary: '2028-08-12T18:00:00-10:00', lobbies: ['aipac'] },
];

export const siteById = new Map(SITES.map((s) => [s.id, s]));
export const pileById = new Map(PILES.map((p) => [p.id, p]));
export const pileByW = new Map(PILES.map((p) => [p.w, p]));

// Size and geometry. sizeOf reads the registry; a written def's L is frozen and wins over this (clients use def.L).
export const sizeOf = (p) => p.size ?? sizeFor(p.money?.usd ?? 0);
export const lOf = (size) => lFor(size);
export const gridOf = (L) => ({ L, size: 64 * L, cells: Math.round(47 * L) + 1, peak: 31 * L, radius: 30 * L });

// The layer schedule for a person pile whose site opened at `openedMs` and has spent `pausedMs` not open since:
// every DUES date between the opening and the primary is a layer ("layers by filing quarter"), and the last layer is
// due at the primary. Layers are sliced by TIME (S3b; confirmed by the owner 2026-12-03): each
// layer's share of the pile (g.progress units) is in proportion to the days it covers, counted from the site's open
// time, so a filing date d sits at doneAt * (d - opened) / (primary - opened) (never above TUNE.layerTop); the last
// layer takes it to CFG.dirt.doneAt (reaching that is "dug"). Due dates move later by the paused time (the slices do
// not change); the primary never moves. Returns [{ dueMs, to, final? }] in date order.
export function layersFor(rec, openedMs, pausedMs = 0) {
  const primary = Date.parse(rec.primary);
  if (!Number.isFinite(primary)) return [];
  const dues = DUES.map(dueMs).filter((t) => t > openedMs && t < primary), span = primary - openedMs;
  const out = dues.map((t) => ({ dueMs: Math.min(primary, t + Math.max(0, pausedMs)), to: Math.min(TUNE.layerTop, CFG.dirt.doneAt * (t - openedMs) / span) }));
  out.push({ dueMs: primary, to: CFG.dirt.doneAt, final: true });
  return out;
}

// The deliveries a person pile gets: one on every DUES date after its site opened and before its primary.
// `vol0` = the pile's volume as it first stood (new DirtGrid(def).total). Returns [[dueMs, vol]] in date order.
export function deliveriesFor(rec, vol0, openedMs, frac = TUNE.deliveryFrac) {
  const primary = Date.parse(rec.primary);
  const out = [];
  let usd = rec.money?.usd ?? 0;
  for (const d of DUES) {
    const t = dueMs(d);
    if (!(t > openedMs) || !(t < primary)) continue;
    out.push([t, deliveryFor(rec, vol0, usd, frac)]);
    usd += quarterUsd(rec.money);   // that quarter's money is now part of the pile
  }
  return out;
}
