// Numbers the owner can change while the game runs, with no deploy (admin page "Tuning", POST /api/admin {tune:{...}}).
// Shared by the browser, the Worker and tools/simweek.mjs.
//
// TABLE lists every tunable number: its group, a plain label, the allowed range, whether it must be a whole number,
// and when a change takes effect:
//   now     at once (within a second or two for players)
//   next    at the next thing of its kind (the note says which: delivery, layer end, ride, join, event...)
//   frozen  already fixed into sites that have opened; a change only reaches sites (or events) opened later
// The default is never written here twice: it is read from the constant the code already has (TUNE, CFG, the tool
// ladder, money.js LIVE, the ride and client numbers below, and two worker objects that bind() themselves).
//
// Overrides are a plain object { key: number }. The World keeps them (ctl2.tune), applies them when it wakes, and sends
// them to every Room, which applies them, passes them to Players and Locals with each call, and to browsers in `hi`
// and `w`. apply() sets the live objects to the override or back to the default; with no overrides it changes nothing.
//
// Entries with `via` are numbers that already had their own live setting before this table (voice settings, the
// event bomb gap). They are listed so the admin page shows them in one place; they are stored and saved through that
// older setting, never through `tune`. Entries with `sim` are the simulator's own assumptions (tools/simweek.mjs
// --tune); the live game never reads them, so the World refuses them.
import { CFG } from './config.js';
import { TUNE } from './tune.js';
import { TOOLS, NEEDS, NEEDS_PROPOSED } from './ladder.js';
import { LIVE as MONEY } from './money.js';

// OWNER: ride timing (src/travel.js reads RIDE from here). The plan says "a ten-second loading scene"; the reload that
// follows adds a second or two.
export const RIDE = {
  minSec: 6,          // the shortest ride (the hub to Pennsylvania)
  maxSec: 10,         // the longest (Hawaii)
  secPerMile: 0.002,  // between the two: minSec + miles * secPerMile, clamped
  turnSec: 2.5,       // how long "CLOSED: the bus turns back" shows before the reload (or before the scene closes at the hub)
  roadFactor: 1.2,    // road miles per straight-line mile, for rides between two home sites (hub rides use SITES[].miles)
  stopR: 12,          // metres from a site's bus stop that count as "at the stop" (the button lights up)
  sameState: 40,      // road miles between two sites in one state (the least a ride between two home sites counts)
  anywhere: true,     // OWNER: true = B rides from anywhere on the site; false = only from the bus stop
};
// Browser-only numbers that used to be constants in their plugin.
export const CLIENT = {
  watchShot: 20,      // OWNER: watch mode, seconds each camera shot holds (src/plugins/watch.js)
  duck: 0.2,          // OWNER: how far the soundtrack drops under an event song, 0 silent to 1 no drop (src/plugins/audio.js)
};
// The two Locals limits players read in the Locals panel. worker/room/crew.js takes its defaults from here, so the
// panel and the server start from the same numbers; the browser binds this object as 'crew' (src/plugins/crew.js) so
// a tuned crewMost or crewMakeMin reaches the panel's wording too.
export const LOCALS = { most: 25, makeMin: 100 };

export const GROUPS = [
  { id: 'pacing', todo: 'n-pacing', title: 'Pacing' },
  { id: 'sites', todo: 'n-sites', title: 'Open sites and the convoy' },
  { id: 'boosts', todo: 'n-boosts', title: 'Boosts' },
  { id: 'events', todo: 'n-events', title: 'Vote events' },
  { id: 'ride', todo: 'n-ride', title: 'Bus ride and watch mode' },
  { id: 'size', todo: 'n-size', title: 'Pile size cap' },
  { id: 'needs', todo: 'n-needs', title: 'Totals that unlock tiers 10 to 12' },
  { id: 'lobby', todo: 'n-lobby', title: 'Lobbyists against the big machines' },
  { id: 'locals', todo: 'n-locals', title: 'Locals limits' },
  { id: 'voice', todo: 'n-voice', title: 'Voice numbers' },
  { id: 'crowd', todo: 'n-crowd', title: 'Targets and the crowd guess (simulator only)' },
];

const H = 3600e3, DAY = 24 * H;
const NOW = 'now', NEXT = 'next', FROZEN = 'frozen';
const LAYER_END = 'when the layer in progress ends';
const PLAYERS_NOW = 'in every player\'s game within a few seconds';
// [key, group, at, label, min, max, when, note, extra]
const ROWS = [
  ['quotaQ', 'pacing', 'tune.quotaQ', 'real m³ one shovel-second is worth', 1e-5, 0.1, NOW, 'every senator pile, at once'],
  ['deliveryFrac', 'pacing', 'tune.deliveryFrac', 'share of a quarter\'s money delivered as dirt', 0, 5, NEXT, 'from the next filing date; dirt already delivered stays'],
  ['missMinDays', 'pacing', 'tune.missMinDays', 'days a site must be open in a layer for a miss to count', 0, 120, NEXT, LAYER_END],
  ['missFrac', 'pacing', 'tune.missFrac', 'share of the shortfall a miss adds', 0, 2, NEXT, LAYER_END],
  ['missCap', 'pacing', 'tune.missCap', 'most a miss adds, as a share of the pile', 0, 1, NEXT, LAYER_END],
  ['layerTop', 'pacing', 'tune.layerTop', 'layer targets stop at this share of the pile', 0.1, 0.95, NOW, 'the layer in progress and later ones; layers already over are left alone. Must stay below 0.97 minus the final hold'],
  ['aheadMul', 'pacing', 'tune.aheadMul', 'dig-ahead speed once a layer is met early', 0, 1, NOW, '0 means a met layer rests until its date'],
  ['finalHold', 'pacing', 'tune.finalHold', 'share of the pile held back until the primary', 0, 0.5, NOW, 'the final layer of each pile'],

  ['openMax', 'sites', 'tune.openMax', 'sites open at once to start', 0, 7, NOW, 'lowering it never closes a site; raising it can let a waiting convoy open its site at once', { int: true }],
  ['openMaxCap', 'sites', 'tune.openMaxCap', 'most sites ever open at once', 0, 7, NOW, 'lowering it never closes a site', { int: true }],
  ['perOpen', 'sites', 'tune.perOpen', 'one more site per this many online on average', 1, 100000, NOW, 'the crowd average itself is kept'],
  ['sustainDays', 'sites', 'tune.sustainDays', 'days that average covers', 0.1, 365, NOW, 'the crowd average itself is kept'],
  ['convoyMilesPerSiteHour', 'sites', 'tune.convoyMilesPerSiteHour', 'convoy miles per person-hour at the sites', 0, 1000, NOW, 'miles already driven are kept'],
  ['convoyMilesPerM3', 'sites', 'tune.convoyMilesPerM3', 'convoy miles per m³ dug', 0, 10, NOW, 'miles already driven are kept'],
  ['convoyMilesPerCall', 'sites', 'tune.convoyMilesPerCall', 'convoy miles per logged call', 0, 1000, NOW, 'miles already driven are kept'],

  ['awayDays', 'boosts', 'tune.awayDays', 'days away before the comeback boost', 0.01, 365, NEXT, 'players who join from now on'],
  ['awayMul', 'boosts', 'tune.awayMul', 'comeback digging multiplier', 1, 10, NOW, 'boosts already running too'],
  ['awayMin', 'boosts', 'tune.awayMin', 'minutes the comeback boost lasts', 1, 1440, NEXT, 'worked out when a player joins'],
  ['homeMul', 'boosts', 'tune.homeMul', 'multiplier at your own state\'s senator', 1, 10, NOW, ''],
  ['boostCap', 'boosts', 'tune.boostCap', 'no boosts stack past this', 1, 20, NOW, ''],

  ['evArchiveDays', 'events', 'ev.archiveMs', 'days a result stands before the pile is archived', 0.04, 365, NOW, 'lowering it can archive finished results at once', { scale: DAY }],
  ['evResShowMin', 'events', 'ev.resShowMs', 'minutes a result is announced', 0, 1440, NOW, '', { scale: 60e3 }],
  ['evMaxLive', 'events', 'ev.maxLive', 'most events not yet archived', 1, 200, NOW, 'only stops new drafts', { int: true }],
  ['evSizeMin', 'events', 'ev.size.min', 'smallest event size', 0.05, 8, NEXT, 'new events and drafts; an event\'s size is fixed when it opens'],
  ['evSizeMax', 'events', 'ev.size.max', 'largest event size', 0.05, 8, NEXT, 'new events and drafts; an event\'s size is fixed when it opens. A pile is never bigger than LMAX cubed (4.9 at the default LMAX), so a size above that makes the same pile'],
  ['evSizeDef', 'events', 'ev.size.def', 'default event size (1 = the old Chuck or Hakeem pile)', 0.05, 8, NEXT, 'new drafts'],
  ['evRipenH', 'events', 'ev.cloture.ripenMs', 'cloture: hours until the motion ripens', 0, 240, NEXT, 'events whose cloture time is set from now on', { scale: H }],
  ['evPostH', 'events', 'ev.cloture.postMs', 'cloture: hours of post-cloture time', 0, 240, NEXT, 'events whose cloture time is set from now on', { scale: H }],
  ['evRingS', 'events', 'ev.ring.ms', 'seconds a logged call boosts a pile', 1, 3600, NEXT, 'from the next logged call', { scale: 1e3 }],
  ['evRingMul', 'events', 'ev.ring.mul', 'boost from a logged call (×)', 1, 10, NEXT, 'from the next logged call'],
  ['stampMin', 'events', 'cfg.stampMin', 'minutes digging a vote pile to earn its stamp', 1, 240, NOW, '', { int: true }],
  ['bombEvery', 'events', null, 'minutes between dirt bombs on a vote pile, and since the last bomb anywhere', null, null, NOW, 'saved with the event pacing setting', { via: 'event' }],

  ['rideMinSec', 'ride', 'ride.minSec', 'shortest ride, seconds', 1, 60, NEXT, 'each player\'s next ride'],
  ['rideMaxSec', 'ride', 'ride.maxSec', 'longest ride, seconds', 1, 120, NEXT, 'each player\'s next ride'],
  ['rideSecPerMile', 'ride', 'ride.secPerMile', 'seconds per mile between those', 0, 0.1, NEXT, 'each player\'s next ride'],
  ['rideTurnSec', 'ride', 'ride.turnSec', 'seconds "the bus turns back" shows', 0.5, 30, NEXT, 'each player\'s next ride'],
  ['rideRoadFactor', 'ride', 'ride.roadFactor', 'road miles per straight-line mile', 1, 3, NEXT, 'each player\'s next ride'],
  ['rideStopR', 'ride', 'ride.stopR', 'metres from the stop that count as at it', 2, 100, NOW, PLAYERS_NOW],
  ['rideSameState', 'ride', 'ride.sameState', 'miles between two sites in one state', 0, 1000, NEXT, 'each player\'s next ride'],
  ['watchShot', 'ride', 'client.watchShot', 'watch mode: seconds per camera shot', 3, 600, NOW, PLAYERS_NOW],

  ['LMAX', 'size', 'money.LMAX', 'largest length scale a pile can have', 1, 2, FROZEN, 'sites (and vote events) opened from now on; a pile that is already open keeps its size. Every senator pile today is under 1.65, so raising it above that only lets bigger vote events through (set the largest event size up to LMAX cubed)'],

  ['need10', 'needs', 'needs.10', 'tier 10 (Dragline), m³ dug, lifetime', 1e5, 1e10, NOW, 'raising it above a player\'s total takes the Dragline back from them'],
  ['need11', 'needs', 'needs.11', 'tier 11 (Bagger 293), m³ dug, lifetime', 1e5, 1e10, NOW, 'raising it above a player\'s total takes the Bagger back from them'],
  ['need12', 'needs', 'needs.12', 'tier 12 (Tunnel Borer), m³ dug, lifetime', 1e5, 1e10, NOW, 'raising it above a player\'s total takes the Borer back from them'],

  ['lobbyN10', 'lobby', 'lobbyN.10', 'tier 10 lobbyist count (×)', 0, 10, NOW, PLAYERS_NOW],
  ['lobbyN11', 'lobby', 'lobbyN.11', 'tier 11 lobbyist count (×)', 0, 10, NOW, PLAYERS_NOW],
  ['lobbyN12', 'lobby', 'lobbyN.12', 'tier 12 lobbyist count (×)', 0, 10, NOW, PLAYERS_NOW],
  ['lobbyR10', 'lobby', 'lobbyR.10', 'tier 10 throw range (×)', 0.5, 5, NOW, PLAYERS_NOW],
  ['lobbyR11', 'lobby', 'lobbyR.11', 'tier 11 throw range (×)', 0.5, 5, NOW, PLAYERS_NOW],
  ['lobbyR12', 'lobby', 'lobbyR.12', 'tier 12 throw range (×)', 0.5, 5, NOW, PLAYERS_NOW],
  ['duck', 'lobby', 'client.duck', 'music level under an event song (0 silent, 1 no drop)', 0, 1, NEXT, 'the next time an event song starts or stops'],

  ['crewMost', 'locals', 'crew.most', 'diggers in one Local', 2, 200, NOW, 'lowering it removes nobody; it only stops new joins', { int: true }],
  ['crewMakeMin', 'locals', 'crew.makeMin', 'm³ dug before you can start a Local', 0, 1e9, NOW, ''],
  ['crewMakesPerDay', 'locals', 'crew.makesPerDay', 'Locals one player may start a day', 0, 100, NOW, '', { int: true }],
  ['crewMakesAllDay', 'locals', 'crew.makesAllDay', 'new Locals a day, whole game', 0, 100000, NOW, '', { int: true }],
  ['crewEmptyDays', 'locals', 'crew.emptyDays', 'days before an empty, undug Local frees its number', 1, 3650, NOW, 'checked when someone starts a Local'],

  ['range', 'voice', null, 'metres where a voice fades out', null, null, NOW, 'who hears whom at once; the fade in each player\'s ear from their next voice join', { via: 'voice' }],
  ['full', 'voice', null, 'metres at full volume', null, null, NEXT, 'each player\'s next voice join', { via: 'voice' }],
  ['most', 'voice', null, 'voices one player hears at once', null, null, NOW, 'saved with the voice settings', { via: 'voice' }],
  ['reportsToMute', 'voice', null, 'reports to mute someone', null, null, NOW, 'saved with the voice settings', { via: 'voice' }],
  ['muteHours', 'voice', null, 'hours a mute lasts', null, null, NEXT, 'mutes made from now on', { via: 'voice' }],
  ['perDay', 'voice', null, 'voice cost cap, $ a day', null, null, NOW, 'saved with the voice settings', { via: 'voice' }],
  ['minDug', 'voice', null, 'm³ dug before others can hear you (0 = anyone)', null, null, NOW, 'saved with the voice settings', { via: 'voice' }],
  ['blockMax', 'voice', null, 'most blocks one player keeps', null, null, NOW, 'saved with the voice settings; nobody\'s blocks are removed', { via: 'voice' }],
  ['reportsPerDay', 'voice', null, 'reports one person can make a day', null, null, NOW, 'saved with the voice settings', { via: 'voice' }],

  ['onrampTier', 'crowd', 'tune.onrampTier', 'tier a new player should reach quickly', 0, 12, NOW, 'simulator only', { int: true, sim: true }],
  ['onrampMin', 'crowd', 'tune.onrampMin', 'minutes to reach that tier', 1, 1440, NOW, 'simulator only', { sim: true }],
  ['onrampShare', 'crowd', 'tune.onrampShare', 'share of new players who must reach it', 0, 1, NOW, 'simulator only', { sim: true }],
  ['lockMax', 'crowd', 'tune.lockMax', 'most time players may find nothing to dig', 0, 1, NOW, 'simulator only', { sim: true }],
  ['refAvg', 'crowd', 'tune.refAvg', 'people online on average after the reopen', 0.1, 100000, NOW, 'simulator only', { sim: true }],
  ['hubShare', 'crowd', 'tune.hubShare', 'share of them at the Capitol', 0, 1, NOW, 'simulator only', { sim: true }],
  ['quietMul', 'crowd', 'tune.quietMul', 'a quiet turnout as a multiple', 0.01, 1, NOW, 'simulator only', { sim: true }],
  ['busyMul', 'crowd', 'tune.busyMul', 'a busy turnout as a multiple', 1, 100, NOW, 'simulator only', { sim: true }],
];

export const TABLE = ROWS.map(([k, group, at, label, min, max, when, note, x = {}]) => ({
  k, group, at, label, min, max, when, note, int: !!x.int, scale: x.scale || 1, via: x.via || null, sim: !!x.sim,
}));
export const byKey = new Map(TABLE.map((e) => [e.k, e]));
// The keys `tune` takes on the live game (not `via`, not `sim`).
export const LIVE_KEYS = TABLE.filter((e) => !e.via && !e.sim).map((e) => e.k);

// ---- where each number lives
const TARGETS = new Map([['tune', TUNE], ['cfg', CFG], ['ride', RIDE], ['client', CLIENT], ['money', MONEY], ['lobbyN', CFG.lobby.tools.n], ['lobbyR', CFG.lobby.tools.range]]);
const DEF = new Map();          // key -> default, in the table's units
let ACTIVE = {};                // the overrides applied now (all of them, bound target or not)

const pathOf = (e) => e.at.split('.');
function read(e) {
  const [t, ...path] = pathOf(e);
  if (t === 'needs') return TOOLS[+path[0]]?.need;
  let o = TARGETS.get(t);
  for (const p of path) { if (o == null) return undefined; o = o[p]; }
  return typeof o === 'number' ? o / e.scale : undefined;
}
function write(e, v) {
  const [t, ...path] = pathOf(e);
  if (t === 'needs') {
    const i = +path[0];
    if (!TOOLS[i]) return;
    TOOLS[i].need = v; NEEDS[i] = v; NEEDS_PROPOSED[i] = v;
    return;
  }
  let o = TARGETS.get(t);
  if (!o) return;
  for (const p of path.slice(0, -1)) { o = o[p]; if (o == null) return; }
  o[path[path.length - 1]] = v * e.scale;
}
const bound = (e) => !!e.at && (pathOf(e)[0] === 'needs' || TARGETS.has(pathOf(e)[0]));
function capture() { for (const e of TABLE) if (e.at && !DEF.has(e.k) && bound(e)) { const v = read(e); if (v !== undefined) DEF.set(e.k, v); } }
capture();

// A worker module that owns a tunable object hands it over here (worker/room/crew.js: 'crew', worker/world/events.js:
// 'ev'). Its defaults are read now, and any override already in force is set on it at once.
export function bind(name, obj) {
  if (typeof name !== 'string' || !obj || typeof obj !== 'object') return;
  TARGETS.set(name, obj);
  capture();
  for (const e of TABLE) if (e.at && pathOf(e)[0] === name && e.k in ACTIVE) write(e, ACTIVE[e.k]);
}

// The default of a key (table units), or null when its owner is not loaded here (the browser has no 'crew').
export const defaultOf = (k) => (DEF.has(k) ? DEF.get(k) : null);
// The value in force (table units), or null when not loaded here.
export const valueOf = (k) => { const e = byKey.get(k); return e && e.at && bound(e) ? read(e) ?? null : null; };
export const defaults = () => Object.fromEntries(TABLE.filter((e) => DEF.has(e.k)).map((e) => [e.k, DEF.get(e.k)]));
export const current = () => ({ ...ACTIVE });
// One string per set of overrides, whatever order its keys came in (to tell whether two sets are the same).
export const keyOf = (t) => (isObj(t) ? JSON.stringify(Object.keys(t).sort().map((k) => [k, t[k]])) : '[]');

const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
// One value against its row. Returns an error string or ''.
function check(e, v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return `${e.k}: not a number`;
  if (e.int && !Number.isInteger(v)) return `${e.k}: must be a whole number`;
  if (v < e.min || v > e.max) return `${e.k}: must be from ${e.min} to ${e.max}`;
  return '';
}

// Is this a good set of overrides? { ok, errors: [plain sentences], clean: the good part }. Never throws.
// opts.sim: allow the simulator's own keys (tools/simweek.mjs --tune).
export function validate(overrides, opts = {}) {
  const errors = [], clean = {};
  if (!isObj(overrides)) return { ok: false, errors: ['tune must be an object of numbers'], clean };
  let keys;
  try { keys = Object.keys(overrides); } catch (e) { return { ok: false, errors: ['tune could not be read'], clean }; }
  for (const k of keys) {
    const e = byKey.get(k);
    if (!e) { errors.push(`${String(k).slice(0, 40)}: no such number`); continue; }
    if (e.via) { errors.push(`${k}: set this one with the ${e.via} settings`); continue; }
    if (e.sim && !opts.sim) { errors.push(`${k}: only the simulator reads this`); continue; }
    let v;
    try { v = overrides[k]; } catch (err) { errors.push(`${k}: could not be read`); continue; }
    const bad = check(e, v);
    if (bad) errors.push(bad); else clean[k] = v;
  }
  // numbers that must agree with each other (defaults fill the gaps)
  const val = (k) => (k in clean ? clean[k] : DEF.has(k) ? DEF.get(k) : null);
  const pair = (a, b, msg) => { const x = val(a), y = val(b); if (x != null && y != null && !msg[0](x, y)) errors.push(msg[1]); };
  pair('layerTop', 'finalHold', [(t, h) => t < CFG.dirt.doneAt - h, `layerTop must stay below ${CFG.dirt.doneAt} minus finalHold`]);
  pair('rideMinSec', 'rideMaxSec', [(a, b) => a <= b, 'the shortest ride cannot be longer than the longest']);
  pair('evSizeMin', 'evSizeMax', [(a, b) => a <= b, 'the smallest event size cannot be above the largest']);
  { const lo = val('evSizeMin'), hi = val('evSizeMax'), d = val('evSizeDef'); if (lo != null && hi != null && d != null && (d < lo || d > hi)) errors.push('the default event size must be between the smallest and the largest'); }
  { const n9 = TOOLS[9]?.need, a = val('need10'), b = val('need11'), c = val('need12');
    if (n9 != null && a != null && b != null && c != null && !(n9 < a && a < b && b < c)) errors.push(`the tier totals must rise: above ${n9} (tier 9), then tier 10, then 11, then 12`); }
  return { ok: !errors.length, errors, clean };
}

// Set every overridden number (and every one overridden before, back to its default). Values that do not fit their
// row are skipped, never thrown on. With {} after {} nothing is touched at all. Returns the overrides now in force.
export function apply(overrides, opts = {}) {
  const next = {};
  if (isObj(overrides)) {
    let keys = [];
    try { keys = Object.keys(overrides); } catch (e) { keys = []; }
    for (const k of keys) {
      const e = byKey.get(k);
      if (!e || e.via || (e.sim && !opts.sim)) continue;
      let v;
      try { v = overrides[k]; } catch (err) { continue; }
      if (!check(e, v)) next[k] = v;
    }
  }
  for (const k of new Set([...Object.keys(ACTIVE), ...Object.keys(next)])) {
    const e = byKey.get(k);
    if (!bound(e)) continue;
    const v = k in next ? next[k] : DEF.get(k);
    if (v !== undefined && read(e) !== v) write(e, v);
  }
  ACTIVE = next;
  return { ...next };
}

// Run fn with these overrides in force, then put back whatever was in force before. Every Durable Object in one
// isolate shares these numbers (the World, Rooms, Players, Locals), so an object that only needs a caller's tuning for
// one call (Players.add, Locals make and join) uses this, and never leaves its copy behind for the others. fn must be
// synchronous (the storage calls it wraps are).
export function withTune(overrides, fn) {
  if (!isObj(overrides)) return fn();
  const was = { ...ACTIVE };
  apply(overrides);
  try { return fn(); } finally { apply(was); }
}

// Every number back to its default, whatever was applied (tests, and a full "back to default").
export function reset() {
  for (const e of TABLE) if (e.at && bound(e) && DEF.has(e.k)) write(e, DEF.get(e.k));
  ACTIVE = {};
}

// The table as the admin page reads it: rows with the default and the value in force here.
export function tableRows() {
  return TABLE.map((e) => ({ k: e.k, group: e.group, label: e.label, min: e.min, max: e.max, int: e.int, when: e.when, note: e.note, via: e.via, sim: e.sim,
    def: defaultOf(e.k), value: e.via ? null : valueOf(e.k), set: e.k in ACTIVE }));
}
