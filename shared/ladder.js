// The tool ladder: what you dig with, the rank it gives you, and the lifetime total (m3) that earns it.
// shared/config.js reads these as CFG.tools and CFG.ranks, so everything that read them there still does.
//
// Ownership (BUILD-SPEC §3): the `need` numbers belong to S3 (simweek calibration); the rows, ranks and taglines to C9.
// Tests read needs from here (NEEDS), never hard-coded numbers. Tiers 10-12 (dragline, Bagger 293, tunnel borer) take
// S3's proposed needs (NEXT_NEEDS below, owner approves, §5.9) and K5's models (public/models/tools/<id>.glb; a client
// that cannot load one draws the tier 9 machine instead, see src/avatar.js).
//
// need = cubic metres you personally must have dug to unlock. period = seconds per dig cycle, bite = when in the cycle
// dirt comes out. Paced for solid digging: the first upgrade inside a minute and a half (most visitors stay a few
// minutes and should see one), the jackhammer by five, a vehicle in about half an hour, the top machine after about
// eleven hours. Every step earns more per second than the last (the server scales each bite by boost^tier over the
// tool's own size, config.js toolShare, so a machine's r, depth and period set how it looks, not what it earns).
//
// PROPOSED needs for tiers 10-12 (S3, owner approves, §5.9). Chosen so that, with lifetime totals still counting
// (decision 9), nobody in tools/fixtures/tiers.json is above tier 11 at launch (simweek --check 9): tier 10 a few hours
// past the Bucket-Wheel, tier 11 at the Rainbow paint (20M), tier 12 above every total today.
export const NEXT_NEEDS = [5e6, 20e6, 100e6];
export const TOOLS = [
  { id: 'shovel', name: 'Shovel', kind: 'hand', clip: 'dig', need: 0, r: 1.6, depth: 0.5, period: 1.6, bite: 0.35, reach: 1.2, speed: 6, dmg: 1, cam: 6 },
  { id: 'pickaxe', name: 'Pickaxe', kind: 'hand', clip: 'swing', need: 100, r: 1.9, depth: 0.7, period: 1.2, bite: 0.7, reach: 1.3, speed: 6, dmg: 2, cam: 6 },
  { id: 'jackhammer', name: 'Jackhammer', kind: 'hand', clip: 'jackhammer', need: 700, r: 1.6, depth: 0.42, period: 0.4, bite: 0.5, reach: 0.8, speed: 6, dmg: 1, cam: 6 },
  { id: 'trencher', name: 'Trencher', kind: 'hand', clip: 'push', need: 2400, r: 1.8, depth: 0.45, period: 0.35, bite: 0.5, reach: 1.6, speed: 5, dmg: 2, cam: 7, moveDig: true },
  { id: 'skid_steer', name: 'Skid Steer', kind: 'vehicle', need: 9000, r: 3, depth: 1.9, period: 2.5, bite: 0.15, reach: 2.6, speed: 9, dmg: 6, cam: 11, turn: 2.4 },
  { id: 'backhoe_loader', name: 'Backhoe', kind: 'vehicle', need: 31000, r: 3.6, depth: 2, period: 3.1, bite: 0.3, reach: -5.5, speed: 8, dmg: 10, cam: 15, turn: 2 },
  { id: 'excavator', name: 'Excavator', kind: 'vehicle', need: 78000, r: 4.5, depth: 2.5, period: 3.75, bite: 0.2, reach: 7, speed: 6, dmg: 16, cam: 19, turn: 1.6 },
  { id: 'bulldozer', name: 'Bulldozer', kind: 'vehicle', need: 190000, r: 6, depth: 1.6, period: 2.7, bite: 0.25, reach: 4, speed: 6, dmg: 25, cam: 17, turn: 1.6, moveDig: true },
  { id: 'mining_shovel', name: 'Mining Shovel', kind: 'vehicle', need: 490000, r: 8, depth: 3.5, period: 4.4, bite: 0.3, reach: 11, speed: 5, dmg: 50, cam: 36, turn: 1.2 },
  { id: 'bucket_wheel_excavator', name: 'Bucket-Wheel Excavator', kind: 'vehicle', need: 1600000, r: 10, depth: 1.0, period: 0.5, bite: 0.5, reach: 36, speed: 4, dmg: 40, cam: 85, turn: 0.8, moveDig: true, loopClip: true },
  // Tiers 10-12 (C9 rows, K5 models). Names: OWNER placeholders. r is held to 12.5 m or less so one bite changes at most
  // about 270 cells of a pile (cells are about 1.36 m), a diff frame of about 1.1 KB (BUILD-SPEC C9: 2 KB per bite).
  // reach and cam are first guesses against K5's model sizes: check them in /garage.html once the models land.
  { id: 'dragline', name: 'Dragline', kind: 'vehicle', need: NEXT_NEEDS[0], r: 11, depth: 3.2, period: 6, bite: 0.55, reach: 48, speed: 2.5, dmg: 60, cam: 95, turn: 0.5 },
  { id: 'bagger_293', name: 'Bagger 293', kind: 'vehicle', need: NEXT_NEEDS[1], r: 12.5, depth: 1.1, period: 0.5, bite: 0.5, reach: 45, speed: 3, dmg: 55, cam: 110, turn: 0.5, moveDig: true, loopClip: true },
  { id: 'tunnel_borer', name: 'Tunnel Borer', kind: 'vehicle', need: NEXT_NEEDS[2], r: 9, depth: 2.4, period: 0.8, bite: 0.5, reach: 12, speed: 3.5, dmg: 70, cam: 60, turn: 0.9, moveDig: true, loopClip: true },
];

// Your rank, one for each tool tier above, shown under your name tag.
export const RANKS = ['Concerned Citizen', 'Volunteer', 'Canvasser', 'Phone Banker', 'Precinct Captain', 'Organizer', 'Union Steward', 'Ward Boss', 'Campaign Manager', 'Primary Challenger',
  // tiers 10-12: OWNER placeholders
  'Nominee', 'Kingmaker', "People's Champion"];

// The line under a tool's name when you earn it (and when you start with it). Tiers 0-9 are the lines src/plugins/juice.js
// has always shown (COPY.taglines); tiers 10-12 are OWNER placeholders.
export const TAGLINES = {
  shovel: "THE PEOPLE'S IMPLEMENT", pickaxe: 'NOW WITH A POINTY END', jackhammer: 'NOISE COMPLAINTS: YES', trencher: 'WALK-BEHIND DEMOCRACY',
  skid_steer: 'YOU MAY NOW SIT DOWN', backhoe_loader: 'TWO ENDS, BOTH USEFUL', excavator: 'PERMIT PENDING', bulldozer: 'SUBTLETY HAS LEFT THE GROUNDS',
  mining_shovel: 'BORROWED FROM A COAL MINE. NO QUESTIONS ASKED', bucket_wheel_excavator: '71 METRES OF CONSTITUENT FEEDBACK',
  dragline: 'IT WALKS. SLOWLY. TOWARD THE INCUMBENT',   // OWNER
  bagger_293: 'VISIBLE FROM THE CLOAKROOM',             // OWNER
  tunnel_borer: 'THE GRASSROOTS GO DEEPER',             // OWNER
};

// The lifetime total that earns each tier, in tier order (NEEDS[0] is always 0).
export const NEEDS = TOOLS.map((t) => t.need);
// The highest tier this lifetime total has earned (same rule as CFG's tierFor).
export const tierOf = (dug) => { let t = 0; while (t + 1 < NEEDS.length && dug >= NEEDS[t + 1]) t++; return t; };

// The needs for tiers 0-12 as proposed, and the tier a total would earn on that ladder. With tiers 10-12 on TOOLS this is
// NEEDS itself; kept so simweek --ladder proposed and the calibration tests read one name either way.
export const NEEDS_PROPOSED = NEEDS.length >= 10 + NEXT_NEEDS.length ? NEEDS.slice() : [...NEEDS, ...NEXT_NEEDS];
export const tierOfProposed = (dug) => { let t = 0; while (t + 1 < NEEDS_PROPOSED.length && dug >= NEEDS_PROPOSED[t + 1]) t++; return t; };
