import * as THREE from 'three';
import { box, cyl, cone, ball, tint, place, merge } from '../../scenery/kit.js';
import { ps1ify } from '../../ps1.js';
import { bake, shade } from './paint.js';

// What a site shows beyond its fence and the fog: one unlit, unfogged mesh with the light and the haze painted in
// (paint.bake), between about 600 m and the camera's far plane (1500 m). A site's def builds it from these pieces.
// Bearings (a, radians) are atan2(x, -z): 0 is straight behind the pile, +PI/2 is +x, PI is behind the spawn.
const TAU = Math.PI * 2;
const at = (a, r) => [Math.sin(a) * r, -Math.cos(a) * r];

// A ridge line round the horizon: a band of upright quads facing the middle, `r` metres out, from bearing a0 to a1,
// its height h(a, rand) (metres). Two tones: `col` low, `top` near the crest.
export function ridge(rand, { r = 1150, a0 = -Math.PI, a1 = Math.PI, n = 64, h, col, top = col, sink = 30 }) {
  const P = [], C = [], lo = new THREE.Color(col), hi = new THREE.Color(top), hs = [];
  for (let i = 0; i <= n; i++) hs.push(Math.max(0, h(a0 + (a1 - a0) * i / n, rand)));
  for (let i = 0; i < n; i++) {
    const aa = a0 + (a1 - a0) * i / n, ab = a0 + (a1 - a0) * (i + 1) / n, [ax, az] = at(aa, r), [bx, bz] = at(ab, r), ha = hs[i], hb = hs[i + 1];
    const quad = [[ax, -sink, az, lo], [bx, -sink, bz, lo], [bx, hb, bz, hi], [ax, -sink, az, lo], [bx, hb, bz, hi], [ax, ha, az, hi]];
    // wound to face the middle
    const flip = (bx - ax) * (0 - az) - (bz - az) * (0 - ax) > 0;
    const tri = flip ? [0, 2, 1, 3, 5, 4] : [0, 1, 2, 3, 4, 5];
    for (const k of tri) { const v = quad[k]; P.push(v[0], v[1], v[2]); C.push(v[3].r, v[3].g, v[3].b); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.computeVertexNormals();
  return g;
}
// Smooth noise for ridges: a few sines with random phases.
export function hills(rand, base, amp, waves = [3, 7, 13]) {
  const ph = waves.map(() => rand() * TAU), w = waves.map((_, i) => 1 / (i + 1));
  return (a) => base + amp * waves.reduce((s, k, i) => s + w[i] * Math.sin(a * k + ph[i]), 0) / w.reduce((s, v) => s + v, 0);
}

// Blocks standing on the horizon (towers, mesas, barns, silos): list of { a, r, w, d, h, col, ry? }.
export const blocks = (list) => list.map((b) => { const [x, z] = at(b.a, b.r); return box(b.w, b.h, b.d ?? b.w, b.col, { x, z, y: b.y ?? -2, ry: b.ry ?? -b.a }); });
// A city skyline in a sector: n towers between rMin and rMax.
export function skyline(rand, { a0, a1, n = 40, rMin = 800, rMax = 1250, hMin = 25, hMax = 160, cols, w = [14, 34] }) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = a0 + rand() * (a1 - a0), r = rMin + rand() * (rMax - rMin), tall = rand() ** 2.2, h = hMin + tall * (hMax - hMin), ww = w[0] + rand() * (w[1] - w[0]);
    out.push({ a, r, w: ww, d: ww * (0.7 + rand() * 0.5), h, col: cols[Math.floor(rand() * cols.length)] });
    if (tall > 0.7) out.push({ a, r, w: ww * 0.55, h: h + 12 + rand() * 30, col: cols[0] });   // a setback crown on the tall ones
  }
  return blocks(out);
}
// A volcano or a lone peak: a cone `r` out.
export function peak(a, r, { base, h, col, sides = 9, top }) {
  const [x, z] = at(a, r), g = cone(base, h, sides, col, { x, z, y: -4 });
  if (top) return merge([g, cone(base * 0.28, h * 0.28, sides, top, { x, z, y: h * 0.72 - 4 })]);
  return g;
}
// Far trees as plain cones and balls (a tree line on the horizon is two triangles' worth of shape each).
export function treeLine(rand, { a0 = -Math.PI, a1 = Math.PI, n = 120, rMin = 560, rMax = 760, h = [10, 18], cols, round = 0.5 }) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = a0 + rand() * (a1 - a0), r = rMin + rand() * (rMax - rMin), [x, z] = at(a, r), hh = h[0] + rand() * (h[1] - h[0]), col = cols[Math.floor(rand() * cols.length)];
    out.push(rand() < round ? ball(hh * 0.45, col, { x, z, y: hh * 0.25, sy: 1.1 }) : cone(hh * 0.33, hh, 5, col, { x, z, y: -1 }));
  }
  return out;
}
export { box, cyl, cone, ball, tint, place, merge, shade };

// The whole backdrop as one mesh.
export function farMesh(geos, sky) {
  const g = bake(merge(geos), sky);
  const m = new THREE.Mesh(g, ps1ify(new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide })));
  m.name = 'site:far'; m.matrixAutoUpdate = false; m.updateMatrix();
  return m;
}
