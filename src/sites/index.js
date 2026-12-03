// Building the site this page shows (C4; the boot path is C1's).
//
//   buildSite(game, site) -> Promise<{ scenery: Promise<{ update(dt) } | null>, extras }>
//       site: a record from shared/piles.js SITES. Puts the ground, light, fog and anything solid in the scene.
//       Resolves once the ground is there (the game can start); `scenery` resolves when the dressing is in.
//   groundAt(site) -> (x, z) => metres: what you stand on away from any pile (shared/terrain.js siteH).
//   preloads(site) -> model URLs to start downloading first.
//
// The hub is the Capitol exactly as before (src/world.js and src/scenery, whose 40-sky.js is the hub's sky), plus
// hub-extras.js (C3). Every other site is level ground dressed by the site kit (src/sites/kit) from its def in
// src/sites/defs/<id>.js: its sky, landmark, kit pieces and horizon. A site with no def gets a plain one (kit only).
import { buildWorld } from '../world.js';
import { buildScenery } from '../scenery/index.js';
import { siteH } from '../../shared/terrain.js';
import { build as buildHubExtras } from './hub-extras.js';
import { buildFlatSite, modelsOf } from './kit/index.js';

const DEFS = import.meta.glob('./defs/*.js', { eager: true, import: 'default' });
export const defOf = (id) => DEFS[`./defs/${id}.js`] || { seed: 1000, loose: [{ id: 'pine', n: 30, rMin: 190, rMax: 290 }] };

export const groundAt = (site) => (x, z) => siteH(site.terrain, x, z);

// The models a site needs before it can be shown; main.js asks for them first so they download in parallel.
export function preloads(site) { return site.hub ? ['/models/world/capitol.glb'] : modelsOf(defOf(site.id)); }

export async function buildSite(game, site) {
  if (site.hub) {
    await buildWorld(game.scene);
    const scenery = buildScenery(game);
    const extras = await buildHubExtras(game, site).catch((e) => { console.warn('hub extras failed:', e); return null; });
    return { scenery, extras };
  }
  // ?mods=none (as at the hub) leaves a site bare: ground and light only
  const bare = new URLSearchParams(location.search).get('mods') === 'none';
  const built = await buildFlatSite(game, site, bare ? { seed: 1 } : defOf(site.id), { bare });
  built.scenery = built.scenery.catch((e) => { console.warn('site dressing failed:', site.id, e); return null; });
  return built;
}
