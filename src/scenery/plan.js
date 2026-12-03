import { CFG, moundSpots } from '../config.js';
import { worldH } from '../../shared/terrain.js';
import { siteById } from '../../shared/piles.js';

// The map everything decorative agrees on, so roads, trees, traffic and people never land on top of each other.
// Compass: the Capitol's west front faces +Z (down the Mall to the Washington Monument). North is -X (Senate side),
// south is +X (House side), east is -Z (behind the building: Supreme Court, Library of Congress).
// Players can walk anywhere inside CFG.worldRadius (330 m) of the origin. All of this is for looks only: nothing
// here changes where you can walk, except rectangles pushed onto game.solids.
export const COMPASS = { west: [0, 1], east: [0, -1], north: [-1, 0], south: [1, 0] };

// Streets cars drive on: centre line as [x, z] points, full width in metres. Two-way, one lane each way.
export const ROADS = [
  { id: 'first-w', name: 'First St', w: 12, pts: [[-420, 114], [420, 114]] },                 // between the west lawn and the pool
  { id: 'third-w', name: 'Third St', w: 12, pts: [[-420, 196], [420, 196]] },                 // far side of the pool; the Mall starts here
  { id: 'first-e', name: 'First St NE', w: 12, pts: [[-420, -150], [420, -150]] },            // behind the Capitol
  { id: 'constitution', name: 'Constitution Ave', w: 14, pts: [[-205, -460], [-205, 700]] },  // north edge of the grounds and the Mall
  { id: 'independence', name: 'Independence Ave', w: 14, pts: [[205, -460], [205, 700]] },    // south edge
  { id: 'pennsylvania', name: 'Pennsylvania Ave', w: 14, pts: [[-120, 114], [-205, 352], [-300, 620]] },   // off to the White House
  { id: 'maryland', name: 'Maryland Ave', w: 12, pts: [[120, 114], [205, 352]] },
  { id: 'east-capitol', name: 'East Capitol St', w: 12, pts: [[0, -150], [0, -520]] },
  { id: 'madison', name: 'Madison Dr', w: 9, pts: [[-112, 196], [-112, 700]] },               // the two drives down the sides of the Mall
  { id: 'jefferson', name: 'Jefferson Dr', w: 9, pts: [[112, 196], [112, 700]] },
];

// Gravel and paved walks: people and bicycles, no cars.
export const WALKS = [
  { id: 'centre', w: 30, pts: [[0, 40], [0, 108]] },                         // from the west steps down to First St
  { id: 'pool-n', w: 6, pts: [[-41, 122], [-41, 190]] }, { id: 'pool-s', w: 6, pts: [[41, 122], [41, 190]] },
  { id: 'pool-e', w: 6, pts: [[-41, 122], [41, 122]] }, { id: 'pool-w', w: 6, pts: [[-41, 179], [41, 179]] },
  { id: 'lawn-n', w: 5, pts: [[-70, 44], [-96, 80], [-116, 106]] },          // curved walks from the terrace corners to the circles
  { id: 'lawn-s', w: 5, pts: [[70, 44], [96, 80], [116, 106]] },
  { id: 'mall-n', w: 8, pts: [[-48, 204], [-48, 700]] }, { id: 'mall-s', w: 8, pts: [[48, 204], [48, 700]] },
  { id: 'east-plaza', w: 60, pts: [[0, -34], [0, -142]] },                   // the paved plaza behind the building
];

export const POOL = CFG.pool;                                                // the Capitol Reflecting Pool
export const CIRCLES = [{ id: 'peace', name: 'Peace Circle', x: -120, z: 114, r: 15 }, { id: 'garfield', name: 'Garfield Circle', x: 120, z: 114, r: 15 }];
// The Mall proper, from Third St westward: open grass down the middle, four rows of elms each side between the walks and the drives.
export const MALL = { z0: 204, z1: 700, grassHalfX: 42, elmRows: [60, 72, 86, 98] };
export const MOUNDS = moundSpots();

const segDist = (x, z, ax, az, bx, bz) => { const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(x - ax - dx * t, z - az - dz * t); };
export const lineDist = (x, z, pts) => { let d = Infinity; for (let i = 0; i + 1 < pts.length; i++) d = Math.min(d, segDist(x, z, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1])); return d; };

// Which street / walk is under this point (within `pad` metres of its edge), or null.
export const roadAt = (x, z, pad = 0) => ROADS.find((r) => lineDist(x, z, r.pts) < r.w / 2 + pad) || CIRCLES.find((c) => Math.hypot(x - c.x, z - c.z) < c.r + 6 + pad) || null;
export const walkAt = (x, z, pad = 0) => WALKS.find((r) => lineDist(x, z, r.pts) < r.w / 2 + pad) || null;
export const inPool = (x, z, pad = 0) => Math.abs(x - POOL.x) < POOL.halfX + pad && Math.abs(z - POOL.z) < POOL.halfZ + pad;
// The two vote-pile slots in the notches of the Capitol's front (shared/piles.js SITES, the hub): Senate floor on the
// north wing (-x), House floor on the south wing (+x). Scenery is laid out by slot, never by whichever piles exist.
const HUB_SITE = siteById.get('capitol');
export const HUB_SLOTS = HUB_SITE.slots;
// The building, its terrace and grass bank, and the two dig sites in front of the wings.
export const inCapitol = (x, z, pad = 0) => (Math.abs(x) < 82 + pad && Math.abs(z) < 34 + pad) || HUB_SLOTS.some((g) => Math.abs(x - g.x) < 36 + pad && z > -24 - pad && z < 46 + pad);
export const nearMound = (x, z, pad = 0) => MOUNDS.some((m) => Math.hypot(x - m.x, z - m.z) < 8 + pad);

// ---- the commons (w-commons): the lawn in front of the House-floor pile, where people gather between digs.
// Everything stands at z >= 64.5, outside the square of the biggest vote pile the World makes (L 1.7: half-width 54.4 m
// round z = 10). A people lane (60-people) runs from the centre walk through it to the bus stop, between the board and
// the lobby mound at (62, 84). src/sites/hub-extras.js builds the props; 10-ground paves the plaza; 70-site leaves the ground clear.
// ry: the way the prop's front faces (atan2 of the direction, as kit.place uses it). r: where `spot` fires (metres).
// OWNER: the layout is a first pass; SITES.capitol.busStop / .booth (shared/piles.js) should be moved to match.
const spotOr = (p, d) => (p && !roadAt(p.x, p.z, 1) ? { x: p.x, z: p.z } : d);
export const COMMONS = {
  plaza: { x0: 40, x1: 86, z0: 64, z1: 82 },
  board: { x: 52, z: 67.5, ry: Math.atan2(22 - 52, 95 - 67.5), w: 9.6, y: 1.1 },     // the season and calendar board, facing the way in from the spawn
  photo: { x: 76, z: 69, ry: 0, r: 2.2, cam: { x: 76, y: 3.2, z: 80.5 }, look: { x: 76, y: 2.4, z: 60 } },   // a walk-in frame; the camera stands in front
  // The bus stop and the phone booth stand where the registry says (SITES.capitol.busStop / .booth), because the bus
  // (src/travel.js, atlas.js) rides from that point. OWNER/integrator: move them into the commons, { x: 84, z: 101 } and
  // { x: 44, z: 82 }; until then they stand on the kerbs of First St.
  // A registry spot that lies in a street is not used (the booth's, (-40, 118), is in First St): the commons spot is.
  bus: { ...spotOr(HUB_SITE.busStop, { x: 84, z: 101 }), ry: 0, r: 4.5 },          // the dig bus stop, back to the lawn, facing First St
  booth: { ...spotOr(HUB_SITE.booth, { x: 44, z: 82 }), ry: -Math.PI / 2, r: 1.4 },   // the phone booth, door toward -x (square to the axes, so its walls can be solids)
};
export const inCommons = (x, z, pad = 0) => {
  const P = COMMONS.plaza;
  if (x > P.x0 - pad && x < P.x1 + pad && z > P.z0 - pad && z < P.z1 + pad) return true;
  for (const k of ['bus', 'booth']) { const s = COMMONS[k]; if (Math.hypot(x - s.x, z - s.z) < (k === 'bus' ? 5 : 2.5) + pad) return true; }
  return false;
};

// ---- the map you can walk on (w-map): the lower 48 painted on the Mall's grass, true to the compass (west down the
// Mall, north to the Senate side), with Hawaii in an inset off the south-west. Shapes are hand-drawn from memory at
// about half a degree: a picture, not a survey. 10-ground paints them into the Mall sheet (no draw call of its own);
// hub-extras lays the labels and pins on top and says which state you are standing on.
// Projection: equirectangular about 37.2 N 95.7 W, longitude shrunk by cos(38.5); K metres per degree of latitude.
const LAT0 = 37.2, LON0 = -95.7, COSL = Math.cos(38.5 * Math.PI / 180);
export const USMAP = { x: 0, z: 267, K: 2.4 };
export const mapXZ = (lon, lat) => [USMAP.x - (lat - LAT0) * USMAP.K, USMAP.z - (lon - LON0) * COSL * USMAP.K];
const ll = (pts) => pts.map(([lon, lat]) => mapXZ(lon, lat));
export const US_OUTLINE = ll([
  [-124.7, 48.4], [-122.8, 49], [-95.2, 49], [-95.2, 49.4], [-89.6, 48], [-84.6, 46.5], [-82.4, 45], [-82.4, 43], [-83.1, 42.2], [-81, 42.3], [-79, 42.8],
  [-79, 43.4], [-76.3, 43.7], [-76.3, 44.2], [-74.7, 45], [-71.5, 45], [-70.2, 46.4], [-69.2, 47.45], [-67.8, 47.1], [-67.8, 45.9], [-67.1, 45.1], [-67, 44.6],
  [-68.9, 44.2], [-70.2, 43.6], [-70.8, 42.7], [-70, 41.7], [-71.1, 41.45], [-72.9, 41.25], [-74, 40.6], [-74.1, 39.8], [-74.9, 38.95], [-75.1, 38.4],
  [-75.6, 37.6], [-75.97, 36.85], [-75.5, 35.2], [-76.6, 34.7], [-77.9, 33.9], [-79.2, 33.2], [-80.9, 32], [-81.4, 30.7], [-80.6, 28.4], [-80, 26.7],
  [-80.4, 25.2], [-81.1, 25.1], [-81.8, 26.1], [-82.7, 27.8], [-82.8, 29.2], [-83.7, 29.9], [-85.3, 29.7], [-86.5, 30.4], [-88, 30.7], [-89.6, 30.2],
  [-89.4, 29], [-90.5, 29.1], [-92, 29.6], [-93.8, 29.7], [-94.8, 29.3], [-96.4, 28.4], [-97.4, 27.4], [-97.2, 25.9], [-99.1, 26.4], [-99.5, 27.5],
  [-101.4, 29.8], [-102.4, 29.8], [-103.1, 29], [-104.5, 29.6], [-106.5, 31.8], [-108.2, 31.8], [-108.2, 31.33], [-111.07, 31.33], [-114.8, 32.5],
  [-117.1, 32.5], [-118.5, 34], [-120.6, 34.6], [-121.9, 36.6], [-122.5, 37.8], [-123.8, 39.8], [-124.4, 40.4], [-124.2, 42], [-124, 46.3],
]);
export const US_LAKES = [ll([[-87.8, 42], [-87.5, 41.65], [-86.6, 41.9], [-86.3, 43], [-86.5, 44.1], [-85.6, 45], [-84.8, 45.8], [-86.3, 45.9], [-87.7, 44.7], [-87.9, 43.2]])];   // Lake Michigan
// The site states (one per open-able site; Hawaii is drawn in its inset). `at`: where the label and pin go.
const HI_AT = mapXZ(-116.6, 27.2);
const hi = (lon, lat, r) => { const out = [], [cx, cz] = mapXZ(lon + 46.5, lat + 6.6); for (let i = 0; i < 7; i++) { const a = i / 7 * Math.PI * 2; out.push([cx + Math.cos(a) * r * USMAP.K * (1 + (i % 2) * 0.25), cz + Math.sin(a) * r * USMAP.K]); } return out; };
export const MAP_STATES = [
  { site: 'ny', shape: ll([[-79.76, 42], [-79.06, 43.27], [-76.2, 43.5], [-76.3, 44.2], [-74.7, 45], [-73.35, 45], [-73.5, 42.05], [-73.5, 41.2], [-73.9, 40.85], [-74.7, 41.35], [-75.35, 42]]), at: mapXZ(-75.6, 43.1) },
  { site: 'pa', shape: ll([[-80.52, 42], [-75.35, 42], [-74.7, 41.35], [-75.1, 40.15], [-75.8, 39.72], [-80.52, 39.72]]), at: mapXZ(-77.8, 40.9) },
  { site: 'oh', shape: ll([[-84.8, 41.7], [-83.5, 41.7], [-82.5, 41.4], [-80.52, 41.95], [-80.52, 40.6], [-80.7, 40], [-81.6, 39.2], [-82.6, 38.45], [-84.8, 39.1]]), at: mapXZ(-82.7, 40.3) },
  { site: 'ct', shape: ll([[-73.5, 42.05], [-71.8, 42.02], [-71.85, 41.32], [-72.9, 41.25], [-73.66, 41], [-73.5, 41.3]]), at: mapXZ(-71.0, 39.9) },
  { site: 'nv', shape: ll([[-120, 42], [-114.04, 42], [-114.04, 36.2], [-114.6, 35.05], [-120, 39]]), at: mapXZ(-116.9, 39.6) },
  { site: 'az', shape: ll([[-114.05, 37], [-109.05, 37], [-109.05, 31.33], [-111.07, 31.33], [-114.8, 32.5], [-114.5, 34.2], [-114.6, 35.05], [-114.05, 36.2]]), at: mapXZ(-111.7, 34.3) },
  { site: 'hi', shape: null, islands: [hi(-159.5, 22.05, 0.28), hi(-158, 21.45, 0.3), hi(-156.4, 20.85, 0.42), hi(-155.5, 19.6, 0.62)], at: HI_AT },
];
// The inset's frame round Hawaii, and the box round everything painted (for keeping trees and standing people off it).
export const HI_BOX = (() => { const [x, z] = mapXZ(-110.5, 27.2); return { x0: x - 8, x1: x + 8, z0: z - 9, z1: z + 9 }; })();
export const MAP_BOX = (() => { let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity; for (const [x, z] of US_OUTLINE) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } return { x0: Math.min(x0, HI_BOX.x0) - 2, x1: Math.max(x1, HI_BOX.x1) + 2, z0: z0 - 2, z1: Math.max(z1, HI_BOX.z1) + 2 }; })();
export const onMap = (x, z, pad = 0) => x > MAP_BOX.x0 - pad && x < MAP_BOX.x1 + pad && z > MAP_BOX.z0 - pad && z < MAP_BOX.z1 + pad;
const inPoly = (x, z, pts) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, zi] = pts[i], [xj, zj] = pts[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };
// Which site's state is under this point of the map, or null. Hawaii counts anywhere inside its inset.
export function mapSiteAt(x, z) {
  if (!onMap(x, z)) return null;
  for (const s of MAP_STATES) if (s.shape ? inPoly(x, z, s.shape) : (x > HI_BOX.x0 && x < HI_BOX.x1 && z > HI_BOX.z0 && z < HI_BOX.z1)) return s.site;
  return null;
}
// The grounds players actually use: inside the ring of streets (roughly the Capitol lawns plus the pool block).
export const inGrounds = (x, z) => Math.abs(x) < 198 && z > -144 && z < 190;

// Should a tree, bench, parked van or standing person keep off this spot? True on streets, walks, water, the building,
// the dig sites, the mounds, the commons, the floor map, the open ground in front of the steps and the place new players appear.
export function blocked(x, z, pad = 0) {
  return !!roadAt(x, z, pad) || !!walkAt(x, z, pad) || inPool(x, z, pad + 2) || inCapitol(x, z, pad) || nearMound(x, z, pad)
    || inCommons(x, z, pad) || onMap(x, z, pad) || (Math.abs(x) < 44 + pad && z > 20 && z < 66 + pad) || Math.hypot(x - CFG.spawn.x, z - CFG.spawn.z) < 12 + pad || worldH(x, z) > 0.01;
}

// The air. Fog fades the playable grounds into the horizon colour; anything drawn beyond the fog must be painted
// already faded (kit.hazed) with fog switched off. A clear, bright late-autumn afternoon.
export const SKY = { horizon: 0xa9c6de, zenith: 0x3f7fc4, fogNear: 150, fogFar: 560, hazeFull: 1500, sunDir: [60, 120, 90] };

// Same numbers every visit, so the world looks identical to everyone.
export function rng(seed) { let s = seed % 2147483647; if (s <= 0) s += 2147483646; return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646; }
