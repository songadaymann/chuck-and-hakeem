import * as THREE from 'three';

// Colour helpers for a site: every site has its own sky, so haze and baked light are worked out against the site's
// sky record ({ horizon, zenith, hazeFull, sunDir }) instead of the hub's SKY.
const C = new THREE.Color(), H = new THREE.Color(), A = new THREE.Vector3(), B = new THREE.Vector3(), N = new THREE.Vector3(), S = new THREE.Vector3();

// A colour faded `dist` metres into this sky (kit.hazed, for any sky).
export const hazeTo = (sky, color, dist, max = 0.92) => C.set(color).lerp(H.set(sky.horizon), Math.min(max, Math.max(0, dist / sky.hazeFull))).getHex();
// Lighter or darker by a factor (k > 1 lifts it).
export const shade = (color, k) => C.set(color).multiplyScalar(k).getHex();
export const mix = (a, b, t) => C.set(a).lerp(H.set(b), t).getHex();

// Far scenery is drawn unlit and unfogged: paint the sun, the sky light and the haze into its vertex colours once.
// Faces are lit by the way they point; corners fade by their distance from the middle of the site, starting where
// the fog leaves off (`from` metres), reaching `max` at the far plane.
export function bake(g, sky, { from = 420, max = 0.88, pop = 1 } = {}) {
  const p = g.attributes.position, c = g.attributes.color;
  S.set(...sky.sunDir).normalize();
  for (let i = 0; i < p.count; i += 3) {
    A.fromBufferAttribute(p, i); B.fromBufferAttribute(p, i + 1).sub(A); N.fromBufferAttribute(p, i + 2).sub(A); N.crossVectors(B, N).normalize();
    const k = 0.62 + 0.25 * (N.y * 0.5 + 0.5) + 0.38 * Math.max(0, N.dot(S));
    for (let j = i; j < i + 3; j++) {
      const d = Math.hypot(p.getX(j), p.getZ(j)), t = Math.min(max, 0.15 + Math.max(0, d - from) / (sky.hazeFull * 1.4) * pop);
      C.setRGB(c.getX(j) * k, c.getY(j) * k, c.getZ(j) * k).lerp(H.set(sky.horizon), t);
      c.setXYZ(j, C.r, C.g, C.b);
    }
  }
  return g;
}

// Same numbers every visit (the scenery plan's generator), so everyone sees the same site.
export function rng(seed) { let s = seed % 2147483647; if (s <= 0) s += 2147483646; return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646; }
