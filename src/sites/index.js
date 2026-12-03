// STUB (C1); C4 takes this file over (site kit, site defs in src/sites/defs/<id>.js, sky per site).
//
//   buildSite(game, site) -> Promise<{ scenery: Promise<{ update(dt) } | null>, extras }>
//       site: a record from shared/piles.js SITES. Puts the ground, light, fog and anything solid in the scene.
//       Resolves once the ground is there (the game can start); `scenery` resolves when the dressing is in.
//   groundAt(site) -> (x, z) => metres: what you stand on away from any pile (shared/terrain.js siteH).
//
// The hub is the Capitol exactly as before (src/world.js and src/scenery), plus hub-extras.js (C3). Every other site,
// until C4, is level grass under the same sky: enough to boot, walk and dig.
import * as THREE from 'three';
import { CFG } from '../config.js';
import { ps1ify, noiseTex } from '../ps1.js';
import { buildWorld } from '../world.js';
import { buildScenery } from '../scenery/index.js';
import { SKY } from '../scenery/plan.js';
import { siteH } from '../../shared/terrain.js';
import { build as buildHubExtras } from './hub-extras.js';

export const groundAt = (site) => (x, z) => siteH(site.terrain, x, z);

// The models a site needs before it can be shown; main.js asks for them first so they download in parallel.
export function preloads(site) { return site.hub ? ['/models/world/capitol.glb'] : []; }

export async function buildSite(game, site) {
  if (site.hub) {
    await buildWorld(game.scene);
    const scenery = buildScenery(game);
    const extras = await buildHubExtras(game, site).catch((e) => { console.warn('hub extras failed:', e); return null; });
    return { scenery, extras };
  }
  const scene = game.scene;
  scene.background = new THREE.Color(SKY.horizon);
  scene.fog = new THREE.Fog(SKY.horizon, SKY.fogNear, SKY.fogFar);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x556644, 1.5));
  const sun = new THREE.DirectionalLight(0xfff2dd, 1.5);
  sun.position.set(...SKY.sunDir);
  scene.add(sun);
  const R = Math.max(site.radius || CFG.worldRadius, 300);
  const lawn = new THREE.Mesh(new THREE.PlaneGeometry(R * 2.4, R * 2.4, 48, 48), ps1ify(new THREE.MeshLambertMaterial({ map: noiseTex([78, 120, 62], 0.22, 180, 3) })));
  lawn.rotation.x = -Math.PI / 2;
  scene.add(lawn);
  return { scenery: Promise.resolve(null), extras: null };
}
