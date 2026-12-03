import { CFG } from './config.js';
import { siteH } from './terrain.js';
import { siteById } from './piles.js';
import { propTop } from './props.js';

const D = CFG.dirt, G = CFG.giant;

function hash(i, j, seed) { const n = Math.sin(i * 127.1 + j * 311.7 + seed * 74.7) * 43758.5453; return n - Math.floor(n); }

// Where a pile stands and what is under it, from any of the records a pile can come as (BUILD-SPEC §2.2):
// - the old two-argument call, new DirtGrid(CFG.giants[i], i + 1): a legacy pile at the Capitol, L = 1, a bust;
// - a registry record with `legacy: {x, z, seed}` (the archived pair): exactly the same pile;
// - a pile def (or a registry record with a site slot): L, x, z, facing (radians, as three.js rotation.y),
//   seed (or its wire number w), and a bust or a prop. A site's terrain sets the ground ('capitol' or level).
export function geoOf(rec, seed) {
  if (seed !== undefined) return { x: rec.x, z: rec.z, L: 1, facing: 0, seed, terrain: 'capitol', prop: null };
  if (rec.legacy) return { x: rec.legacy.x, z: rec.legacy.z, L: 1, facing: 0, seed: rec.legacy.seed, terrain: 'capitol', prop: null };
  const site = siteById.get(rec.site), slot = site?.slots?.[rec.slot ?? 0];
  return {
    x: rec.x ?? slot?.x ?? 0, z: rec.z ?? slot?.z ?? 0, L: rec.L ?? 1, facing: rec.facing ?? slot?.facing ?? 0,
    seed: rec.seed ?? rec.w ?? 0, terrain: site?.terrain ?? rec.terrain ?? 'flat', prop: rec.prop?.id ?? null,
  };
}

// What is under the dirt at a point: the site's ground (lawn, terrace or roof at the hub; level elsewhere), or the
// body the pile buries: a bust (CFG.giant, times L) or a prop (shared/props.js, times L), turned to face `facing`.
export function floorAtGeo(g, x, z) {
  const f = siteH(g.terrain, x, z), L = g.L;
  let dx = x - g.x, dz = z - g.z;
  if (g.facing) { const c = Math.cos(g.facing), s = Math.sin(g.facing); [dx, dz] = [dx * c - dz * s, dx * s + dz * c]; }
  const base = g.base ?? (g.base = siteH(g.terrain, g.x, g.z));
  if (g.prop) { const t = propTop(g.prop, dx, dz, L); return t > -Infinity ? Math.max(f, base + t) : f; }
  const hr = G.headR * L;
  if (dx * dx + dz * dz < hr * hr) return Math.max(f, base + (G.height - 0.5) * L);                     // you can stand on the head
  if ((dx / (G.torsoRX * L)) ** 2 + (dz / (G.torsoRZ * L)) ** 2 < 1) return Math.max(f, base + G.shoulderY * L);   // and on the shoulders
  return f;
}
export const floorAt = (rec, x, z) => floorAtGeo(geoOf(rec), x, z);

// One pile of dirt burying one giant (or prop): a grid of column heights that digging lowers. No rendering here, so
// the server runs exactly the same code. Dirt only ever goes down, which is what makes syncing simple: any two copies
// agree once each cell holds the lower of the two values (a dirt bomb is the one exception; see refill).
// Everything scales with the pile's L: width 64 L, 47 L + 1 cells a side (so cells stay about 1.36 m), peak 31 L.
// At L = 1 at the Capitol this is, number for number, the pile the game has always had.
export class DirtGrid {
  constructor(rec, seed) {
    this.giant = rec;
    const g = this.geo = geoOf(rec, seed), L = g.L;
    const n = this.n = Math.round(47 * L) + 1;
    this.L = L;
    this.size = D.size * L;
    this.peak = D.peak * L;
    this.radius = D.radius * L;
    this.cell = this.size / (n - 1);
    this.x0 = g.x - this.size / 2;
    this.z0 = g.z - this.size / 2;
    // doubles: when thousands dig at once each dig is scaled down to a sliver, and those slivers must still add up
    this.floor = new Float64Array(n * n);
    this.h0 = new Float64Array(n * n);
    this.h = new Float64Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = this.x0 + i * this.cell, z = this.z0 + j * this.cell, k = j * n + i;
      const f = this.floorAt(x, z);
      const s = Math.max(0, 1 - (Math.hypot(x - g.x, (z - g.z) * 0.9) / this.radius) ** 2);
      const lump = (hash(i, j, g.seed) - 0.5) * 1.6 * L * Math.min(1, s * 4);
      const edge = Math.min(i, j, n - 1 - i, n - 1 - j) === 0;
      this.floor[k] = f;
      // stored thickness is whole centimetres, so every copy of the pile starts from identical numbers
      this.h0[k] = this.h[k] = f + Math.round((edge ? 0 : Math.max(0, this.peak * Math.pow(s, 0.8) + lump - f)) * 100) / 100;
    }
    this.total = this.volume();
    this.left = this.total;
  }

  // What is under the dirt at a point: lawn, terrace or roof, or the giant himself.
  floorAt(x, z) { return floorAtGeo(this.geo, x, z); }

  volume() { let v = 0; for (let k = 0; k < this.h.length; k++) v += this.h[k] - this.floor[k]; return v * this.cell * this.cell; }
  get progress() { return 1 - this.left / this.total; }
  get done() { return this.progress >= D.doneAt; }
  inside(x, z) { return x >= this.x0 && z >= this.z0 && x <= this.x0 + this.size && z <= this.z0 + this.size; }

  // The surface you see and stand on at a cell. The browser's pile lowers this by its own short-lived dents.
  top(k) { return this.h[k]; }

  heightAt(x, z) {
    const fx = (x - this.x0) / this.cell, fz = (z - this.z0) / this.cell, n = this.n;
    const i = Math.max(0, Math.min(n - 2, Math.floor(fx))), j = Math.max(0, Math.min(n - 2, Math.floor(fz)));
    const u = Math.max(0, Math.min(1, fx - i)), v = Math.max(0, Math.min(1, fz - j)), k = j * n + i;
    // Bare corners use the exact floor here, so a dug-out wall is a cliff and not a ramp between grid points.
    const f = this.floorAt(x, z), c = (q) => (this.h[q] - this.floor[q] > 0.05 ? this.top(q) : f);
    return Math.max(f, (c(k) * (1 - u) + c(k + 1) * u) * (1 - v) + (c(k + n) * (1 - u) + c(k + n + 1) * u) * v);
  }

  // Lower the pile inside a circle; returns cubic metres actually removed. `touched(k)` is called for each changed cell.
  dig(x, z, r, depth, touched) {
    const n = this.n, c = this.cell;
    const i0 = Math.max(1, Math.floor((x - r - this.x0) / c)), i1 = Math.min(n - 2, Math.ceil((x + r - this.x0) / c));
    const j0 = Math.max(1, Math.floor((z - r - this.z0) / c)), j1 = Math.min(n - 2, Math.ceil((z + r - this.z0) / c));
    let removed = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = Math.hypot(this.x0 + i * c - x, this.z0 + j * c - z);
      if (d >= r) continue;
      const k = j * n + i, nh = Math.max(this.floor[k], this.h[k] - depth * (1 - (d / r) ** 2));
      if (nh < this.h[k]) { removed += this.h[k] - nh; this.h[k] = nh; if (touched) touched(k); }
    }
    removed *= c * c;
    this.left = Math.max(0, this.left - removed);
    return removed;
  }

  // The one way dirt goes back up (a lobby's dirt bomb). Every cell gets back the same share of what it has lost since
  // the start, so the pile keeps its shape. Returns cubic metres poured on. Everyone else's copy has to be replaced,
  // not merged, afterwards: the World bumps its fill generation for that (see worker/world.js).
  refill(vol, touched) {
    let missing = 0;
    for (let k = 0; k < this.h.length; k++) missing += this.h0[k] - this.h[k];
    missing *= this.cell * this.cell;
    if (!(vol > 0) || missing <= 0) return 0;
    const f = Math.min(1, vol / missing);
    for (let k = 0; k < this.h.length; k++) { const add = (this.h0[k] - this.h[k]) * f; if (add > 0) { this.h[k] += add; if (touched) touched(k); } }
    this.recount();
    return f * missing;
  }

  // Thickness of dirt in centimetres per cell: the wire and storage format.
  cm(k) { return Math.max(0, Math.min(65535, Math.round((this.h[k] - this.floor[k]) * 100))); }
  toCm() { const a = new Uint16Array(this.h.length); for (let k = 0; k < a.length; k++) a[k] = this.cm(k); return a; }
  // Take the lower of what we have and what we are told. Returns true if anything changed.
  mergeCm(k, cm) { const v = this.floor[k] + cm / 100; if (v < this.h[k] - 0.004) { this.h[k] = v; return true; } return false; }
  recount() { this.left = this.volume(); }
  // Back to the untouched pile (used when the server's copy is about to replace a practice one).
  resetHeights() { this.h.set(this.h0); this.left = this.total; }
}
