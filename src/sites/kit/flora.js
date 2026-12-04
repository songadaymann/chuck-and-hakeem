import * as THREE from 'three';
import { cyl, cone, ball, tint, place, merge, instances, paintBoth, paint } from '../../scenery/kit.js';

// Trees the K4 kit does not have, made from the scenery kit's painted shapes. Each kind is one geometry drawn as
// instances (one draw per kind). OWNER: a K4 palm and a broadleaf model would match the rest of the kit better.

// A coconut palm: a leaning, tapering trunk and a crown of drooping fronds. About 70 triangles.
export function palmGeo(trunk = 0x8a6a48, leaf = 0x3f8a3a, dark = 0x2c6a2e) {
  const parts = [], H = 11, lean = 0.22;
  for (let i = 0; i < 4; i++) {
    const y0 = (i / 4) * H, y1 = ((i + 1) / 4) * H, r = 0.42 - i * 0.06;
    parts.push(cyl(r - 0.05, r, y1 - y0, 5, i % 2 ? trunk : 0x7a5c3e, { x: Math.sin(lean) * y0 * 0.35, y: y0, rz: -lean * 0.4 }));
  }
  const tx = Math.sin(lean) * H * 0.35, ty = H;
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2, L = 5.2, g = new THREE.BufferGeometry();
    // a frond: a long thin diamond that arches up then droops
    const v = [[0, 0, 0], [0.9, 0.6, L * 0.45], [0, -1.6, L], [-0.9, 0.6, L * 0.45]];
    const P = [...v[0], ...v[1], ...v[2], ...v[0], ...v[2], ...v[3]];
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    parts.push(place(tint(g, i % 2 ? leaf : dark), { x: tx, y: ty, ry: a, rx: -0.15 }));
  }
  parts.push(ball(0.7, 0x4a3a22, { x: tx, y: ty - 1.1 }));
  return merge(parts);
}

// A round-headed broadleaf (maple, oak, buckeye): trunk and two faceted blobs. About 60 triangles.
export function broadleafGeo(leaf = 0x4d6e34, dark = 0x3b5a2a, trunk = 0x5a4632) {
  return merge([cyl(0.35, 0.5, 4.5, 5, trunk), ball(3.6, leaf, { y: 3.4, sy: 0.95 }, 0, 0.35), ball(2.4, dark, { x: 1.6, y: 5.4, z: 0.6 }, 0, 0.3)]);
}

// A flowering shrub or hedge lump.
export function shrubGeo(leaf = 0x3f6a34, flower) {
  const parts = [ball(1.3, leaf, { sy: 0.75 }, 0, 0.3)];
  if (flower !== undefined) parts.push(ball(0.45, flower, { x: 0.6, y: 1.2, z: 0.5 }), ball(0.4, flower, { x: -0.7, y: 1.0, z: -0.2 }));
  return merge(parts);
}

// list: { x, z, ry, s, color? } -> one InstancedMesh (fronds need both faces).
export function grove(geo, list, both = false) {
  const m = instances(geo, list.map((o) => ({ x: o.x, z: o.z, ry: o.ry, s: o.s, color: o.color })), both ? paintBoth : paint);
  m.name = 'site:flora';
  return m;
}
export { cone };
