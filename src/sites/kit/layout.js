import { moundSpots } from '../../config.js';
import { PILES, sizeOf, lOf } from '../../../shared/piles.js';

// Where things may stand on a flat site. Every site's frame: its pile in slot 0 (x 0, z 0, facing 0, front toward +z),
// the spawn at +z, lobby mounds in a ring 95-175 m out, the edge at site.radius. Nothing decorative may stand on the
// pile, the walk from the spawn, the spot in front of the pile where you come back after going down, a mound, the bus
// stop or the phone booth. Pure maths (no three.js), so the layout can be checked from Node.

// The largest the pile here can be (its def's L is frozen by the World; decoration plans for the registry's figure).
export function pileL(site) {
  const p = PILES.find((q) => q.site === site.id && q.kind === 'person' && !q.archived);
  return p ? lOf(sizeOf(p)) : 1;
}

// Rotate a point of a model (its own frame: front +z) by ry about y, as three.js does.
export const turn = (x, z, ry) => { const c = Math.cos(ry), s = Math.sin(ry); return [x * c + z * s, -x * s + z * c]; };

// A sidecar footprint [[x0, x1, z0, z1, h], ...] placed at { x, z, ry } -> axis-aligned rects { x0, x1, z0, z1 } in the
// site's frame (exact for quarter turns; the bounding box otherwise).
export function rectsOf(footprint, o) {
  return (footprint || []).map(([x0, x1, z0, z1]) => {
    const pts = [[x0, z0], [x1, z0], [x0, z1], [x1, z1]].map(([x, z]) => turn(x, z, o.ry || 0)), s = o.s || 1;
    const xs = pts.map((p) => o.x + p[0] * s), zs = pts.map((p) => o.z + p[1] * s);
    return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
  });
}
// A model's bounding box from its sidecar min/max, as one footprint.
export const boxOf = (info, pad = 0) => [[info.min[0] - pad, info.max[0] + pad, info.min[2] - pad, info.max[2] + pad, info.max[1]]];

const inRect = (r, x, z, pad) => x > r.x0 - pad && x < r.x1 + pad && z > r.z0 - pad && z < r.z1 + pad;

// The keep-out map of a site: circles { x, z, r } and rects { x0, x1, z0, z1 }.
export function keepOuts(site) {
  const L = pileL(site), half = 32 * L, s = site.slots?.[0] || { x: 0, z: 0 }, sp = site.spawn;
  const circles = [], rects = [];
  rects.push({ x0: s.x - half - 12, x1: s.x + half + 12, z0: s.z - half - 12, z1: s.z + half + 12, why: 'pile' });
  rects.push({ x0: s.x - 18, x1: s.x + 18, z0: s.z + half, z1: s.z + half + 34, why: 'respawn' });   // player.respawnAt: 16-24 m out, +-10 m across
  rects.push({ x0: Math.min(s.x, sp.x) - 12, x1: Math.max(s.x, sp.x) + 12, z0: s.z, z1: sp.z + 30, why: 'walk' });
  circles.push({ x: sp.x, z: sp.z, r: 22, why: 'spawn' });
  for (const [x, z] of Array.isArray(site.mounds) ? site.mounds : []) circles.push({ x, z, r: 13, why: 'mound' });
  if (site.busStop) circles.push({ x: site.busStop.x, z: site.busStop.z, r: 9, why: 'bus' });
  if (site.booth) circles.push({ x: site.booth.x, z: site.booth.z, r: 7, why: 'booth' });
  return { circles, rects, radius: site.radius };
}
// The hub's 18 mound spots: today src/lobby.js still puts mounds there on every site (see the C4 report), so loose
// dressing keeps off them too until that is fixed.
export const HUB_MOUNDS = moundSpots().map(({ x, z }) => ({ x, z, r: 11, why: 'hub-mound' }));

// Is (x, z) clear of everything in the map, `pad` metres to spare? `extra` adds rects (landmarks, offices).
export function clear(map, x, z, pad = 0, extra = []) {
  for (const c of map.circles) if (Math.hypot(x - c.x, z - c.z) < c.r + pad) return false;
  for (const r of map.rects) if (inRect(r, x, z, pad)) return false;
  for (const r of extra) if (r.r !== undefined ? Math.hypot(x - r.x, z - r.z) < r.r + pad : inRect(r, x, z, pad)) return false;
  return true;
}
// What a placed rect hits (for the layout check): the names of the keep-outs it overlaps.
export function hits(map, rect, pad = 0) {
  const out = [];
  for (const c of map.circles) {
    const dx = Math.max(rect.x0 - c.x, 0, c.x - rect.x1), dz = Math.max(rect.z0 - c.z, 0, c.z - rect.z1);
    if (Math.hypot(dx, dz) < c.r + pad) out.push(c.why);
  }
  for (const r of map.rects) if (rect.x0 < r.x1 + pad && rect.x1 > r.x0 - pad && rect.z0 < r.z1 + pad && rect.z1 > r.z0 - pad) out.push(r.why);
  return out;
}

// n spots between rMin and rMax from the middle (optionally only inside the bearings a0..a1, radians, atan2(x, -z)
// so 0 is straight behind the pile), each `gap` metres from the others and clear of the map.
export function scatter(rand, map, n, { rMin = 0, rMax = map.radius, pad = 2, gap = 6, a0 = -Math.PI, a1 = Math.PI, extra = [], taken = [], s = [1, 1] } = {}) {
  const out = [];
  for (let tries = 0; out.length < n && tries < n * 40; tries++) {
    const a = a0 + rand() * (a1 - a0), r = Math.sqrt(rMin * rMin + rand() * (rMax * rMax - rMin * rMin)), x = Math.sin(a) * r, z = -Math.cos(a) * r;
    if (!clear(map, x, z, pad, extra)) continue;
    if (out.some((o) => Math.hypot(o.x - x, o.z - z) < gap) || taken.some((o) => Math.hypot(o.x - x, o.z - z) < gap)) continue;
    out.push({ x, z, ry: rand() * Math.PI * 2, s: s[0] + rand() * (s[1] - s[0]) });
  }
  return out;
}

// Posts round the edge, `step` metres apart, `r` from the middle: { x, z, ry } facing the middle, the panel along x.
export function ring(r, step) {
  const n = Math.round(2 * Math.PI * r / step), out = [];
  for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; out.push({ x: Math.sin(a) * r, z: -Math.cos(a) * r, ry: -a }); }
  return out;
}

// The first of `spots` ({ x, z, ry }) where a footprint clears the map by `pad` metres (null if none does).
export function pickSpot(map, footprint, spots, pad = 3) {
  return spots.find((o) => rectsOf(footprint, o).every((r) => Math.hypot(o.x, o.z) < map.radius - 12 && !hits(map, r, pad).length)) || null;
}
// Where the site office may go, in order of preference: beside the pile, off the walk in.
export const OFFICE_SPOTS = [[-78, 72], [78, 72], [-84, 40], [84, 40], [-70, 96], [70, 96], [-92, 10], [92, 10], [-60, 110], [60, 110]].map(([x, z]) => ({ x, z, ry: x < 0 ? Math.PI / 2 : -Math.PI / 2 }));
// The dig-site sign, beside the walk, turned toward the spawn (first clear spot).
export const SIGN_SPOTS = [[-24, 96], [24, 96], [-30, 90], [30, 90], [-26, 104], [26, 104]].map(([x, z]) => ({ x, z, ry: x < 0 ? 0.6 : -0.6, s: 1.4 }));
export const SIGN_FOOT = [[-3.6, 3.6, -0.4, 0.4]];
