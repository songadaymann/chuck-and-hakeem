import * as THREE from 'three';
import { ps1ify, noiseTex } from '../../ps1.js';
import { patch, ribbon, merge, mesh, decal, tint, place } from '../../scenery/kit.js';
import { shade } from './paint.js';

// The ground, the light and the air of a flat site: what has to be there before the game can start.
// Draws: the land (1) and everything painted flat on it (1).

const hex = (c) => new THREE.Color(c);
const rgb = (c) => { const k = hex(c); return [k.r, k.g, k.b].map((v) => Math.round(v * 255)); };

// One sheet of land out to the far plane, its grid fine near the middle (where vertex snapping would show) and coarse
// far out, where the fog has it anyway. Textured like the hub's lawn: 4 m to a tile.
function land(color, R = 1450, n = 72) {
  const g = new THREE.PlaneGeometry(2, 2, n, n).rotateX(-Math.PI / 2), p = g.attributes.position, uv = g.attributes.uv;
  const f = (u) => Math.sign(u) * R * Math.abs(u) ** 1.9;
  for (let i = 0; i < p.count; i++) {
    const x = f(p.getX(i)), z = f(p.getZ(i));
    p.setXYZ(i, x, 0, z); uv.setXY(i, x / 720, -z / 720);
  }
  g.computeVertexNormals(); g.computeBoundingSphere();
  const m = new THREE.Mesh(g, ps1ify(new THREE.MeshLambertMaterial({ map: noiseTex(rgb(color), 0.22, 180, 3) })));
  m.name = 'site:land'; m.matrixAutoUpdate = false; m.updateMatrix();
  return m;
}

// Lights and fog (the hub's set-up in world.js, with this site's colours), the land, and the flat paint:
//   - the worked ground round the pile, the walk in from the spawn, pads under the bus stop and the phone booth;
//   - whatever the site's def adds (def.flat(kit) -> geometries: water, sand, a road...).
export function buildGround(game, site, def, sky, pal, L) {
  const scene = game.scene;
  scene.background = hex(sky.horizon);
  scene.fog = new THREE.Fog(sky.horizon, sky.fogNear, sky.fogFar);
  scene.add(new THREE.HemisphereLight(def.light?.sky ?? 0xffffff, def.light?.ground ?? shade(pal.ground, 0.8), def.light?.hemi ?? 1.5));
  const sun = new THREE.DirectionalLight(def.light?.sun ?? 0xfff2dd, def.light?.sunK ?? 1.5);
  sun.position.set(...sky.sunDir);
  scene.add(sun);
  scene.add(land(pal.ground));

  const s = site.slots?.[0] || { x: 0, z: 0 }, half = 32 * L, sp = site.spawn, dirt = def.dirt ?? 0x6e5236, walk = pal.stone;
  const flat = [
    patch(half * 2 + 22, half * 2 + 22, shade(dirt, 1.05), { x: s.x, y: 0.03, z: s.z }, 0.5),                          // the worked ground round the pile
    patch(half * 2 + 8, half * 2 + 8, dirt, { x: s.x, y: 0.05, z: s.z }, 0.5),
    ribbon([[sp.x, sp.z + 26], [s.x, s.z + half + 4]], 7, walk, 0.06, 12),                                                // the walk in
  ];
  if (site.busStop) flat.push(ribbon([[sp.x, sp.z + 18], [site.busStop.x, site.busStop.z + 3]], 4, walk, 0.06), patch(10, 6, shade(walk, 0.9), { x: site.busStop.x, y: 0.07, z: site.busStop.z + 1 }));
  if (site.booth) flat.push(ribbon([[sp.x, sp.z + 10], [site.booth.x, site.booth.z]], 3, walk, 0.06), patch(4, 4, shade(walk, 0.9), { x: site.booth.x, y: 0.07, z: site.booth.z }));
  if (def.flat) flat.push(...def.flat({ patch, ribbon, tint, place, shade }, pal, sky));
  scene.add(Object.assign(mesh(merge(flat), decal), { name: 'site:flat' }));
}
