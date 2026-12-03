import * as THREE from 'three';
import { PILES } from '../../../shared/piles.js';
import { buildSky } from '../../scenery/mods/40-sky.js';
import { buildGround } from './ground.js';
import { copies, piece, info, glbOf } from './models.js';
import { keepOuts, HUB_MOUNDS, rectsOf, boxOf, scatter, ring, pileL, hits, pickSpot, OFFICE_SPOTS, SIGN_SPOTS, SIGN_FOOT } from './layout.js';
import { rng } from './paint.js';
import * as far from './far.js';
import * as flora from './flora.js';
import { titleBoard } from './sign.js';

// The site kit (w-kit): builds any flat site from its def (src/sites/defs/<id>.js). A def says what is different
// about a place: its colours and sky, its landmark, which kit pieces stand around, and what is on the horizon.
// Everything else (the fence on the edge, the site office, the dig-site sign, the bus stop and the phone booth on
// the spots shared/piles.js gives them) every site has.
//
// Draw calls (phone budget, BUILD-SPEC §4: a site at or under the hub's baseline): land 1, flat paint 1, backdrop 1,
// sky 5 (dome, two cloud shells, two flocks), fence 1, office 1, sign 2, bus stop 1, booth 1, landmark 1-2, and one per
// kind of loose dressing (2-4). About 20 in all, before the game's own (pile, sign, players, mounds).

// Content palettes (content/sites/<id>.json, K1): ground, stone, sky, accent. Drafts until the owner stamps them.
const CONTENT = import.meta.glob('../../../content/sites/*.json', { eager: true, import: 'default' });
export const paletteOf = (id) => ({ ground: '#6f7f5a', stone: '#b9b2a6', sky: '#a9c6de', accent: '#f2c230', ...(CONTENT[`../../../content/sites/${id}.json`]?.palette || {}) });

// The air of a site. hazeFull is the hub's (plan.js SKY); the fog starts a little further out than the hub's 150-560 m,
// because a site's landmark stands 200-300 m from where you arrive and has no city round it to read against.
export function skyOf(def, pal) {
  return { horizon: new THREE.Color(def.sky?.horizon ?? pal.sky).getHex(), zenith: def.sky?.zenith ?? 0x3f7fc4, hazeFull: 1500, fogNear: def.sky?.fogNear ?? 180, fogFar: def.sky?.fogFar ?? 640,
    sunDir: def.sky?.sunDir ?? [60, 120, 90], moon: def.sky?.moon };
}

// Every model a def will ask for, so main.js can start them downloading before anything is built.
export function modelsOf(def) {
  const ids = new Set(['fence', 'site_sign', 'site_trailer', 'bus_stop', 'phone_booth']);
  if (def.landmark) ids.add(def.landmark.id);
  for (const l of def.loose || []) if (l.id) ids.add(l.id);
  return [...ids].map(glbOf);
}

const add = (game, list) => { for (const m of list) game.scene.add(m); return list; };
const solid = (game, rects) => { for (const r of rects) game.solids.push({ x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z1 }); };

export async function buildFlatSite(game, site, def, { bare = false } = {}) {
  // A def may move the phone booth off the registry's default spot (it is scenery only at a flat site; nothing on the
  // server reads it), e.g. where one of the site's lobby nests would otherwise stand beside it (Ohio).
  if (def?.booth && site.booth) site = { ...site, booth: { ...site.booth, ...def.booth } };
  const pal = paletteOf(site.id), sky = skyOf(def, pal), L = pileL(site);
  buildGround(game, site, def, sky, pal, L);
  if (bare) return { scenery: Promise.resolve(null), extras: null };
  const map = keepOuts(site), pile = PILES.find((p) => p.site === site.id && p.kind === 'person');

  const scenery = (async () => {
    const rand = rng(def.seed ?? 1000 + site.n), placed = [], extras = { landmark: null, busStop: site.busStop || null, booth: site.booth || null, solids: [] };
    const own = new Map();   // a solid -> the keep-out it is there to fill (the bus stop on its own spot), for the DEV check
    const put = async (id, o, { block = true, pad = 0.4, why } = {}) => {
      const p = await piece(id);
      if (!p) return null;
      const rects = block ? rectsOf(p.info?.footprint || boxOf(p.info || { min: [-1, 0, -1], max: [1, 1, 1] }, pad), o) : [];
      if (block) { solid(game, rects); extras.solids.push(...rects); if (why) for (const r of rects) own.set(r, why); }
      placed.push(...rects);
      return { meshes: add(game, await copies(id, [o])), rects };
    };

    // The landmark first (the biggest download), then the fixed furniture.
    const jobs = [];
    if (def.landmark) jobs.push(put(def.landmark.id, def.landmark).then((r) => { extras.landmark = r && { id: def.landmark.id, ...def.landmark, rects: r.rects }; }));
    // The office and sign spots are picked clear of the landmark too (from its sidecar, which is small and comes before
    // the model), so a landmark added to a def later cannot land on the trailer.
    const [trailer, lmInfo] = await Promise.all([piece('site_trailer').then((p) => p?.info), def.landmark ? info(def.landmark.id) : null]);
    const lmRects = lmInfo ? rectsOf(lmInfo.footprint || boxOf(lmInfo, 0.4), def.landmark) : [];
    const spotMap = { ...map, rects: [...map.rects, ...lmRects.map((r) => ({ ...r, why: 'landmark' }))] };
    const office = def.office ?? (trailer && pickSpot(spotMap, boxOf(trailer, 0.4), OFFICE_SPOTS));
    if (office) jobs.push(put('site_trailer', office));
    // The dig-site sign by the walk in, turned to the people arriving. OWNER: wording.
    const sg = def.sign ?? pickSpot(spotMap, SIGN_FOOT, SIGN_SPOTS) ?? SIGN_SPOTS[0];
    jobs.push(piece('site_sign').then((p) => {
      if (!p) return;
      const g = new THREE.Group(); g.position.set(sg.x, 0, sg.z); g.rotation.y = sg.ry; g.scale.setScalar(sg.s ?? 1);
      const body = new THREE.Mesh(p.body, p.mat); body.name = 'site:site_sign'; g.add(body);
      const spot = p.info?.title_spot;
      if (spot) g.add(titleBoard(spot, [pile ? `${pile.name} DIG` : 'DIG SITE', site.name], { bg: pal.accent }));
      game.scene.add(g);
      const r = rectsOf(SIGN_FOOT, sg); solid(game, r); extras.solids.push(...r); placed.push(...r);
    }));
    if (site.busStop) jobs.push(put('bus_stop', { x: site.busStop.x, z: site.busStop.z, ry: def.busRy ?? -Math.PI / 2 }, { why: 'bus' }));
    if (site.booth) jobs.push(put('phone_booth', { x: site.booth.x, z: site.booth.z, ry: def.boothRy ?? Math.PI / 2 }, { why: 'booth' }));
    await Promise.all(jobs);
    // The fence on the edge: panels twice the tile's length, just outside where you can walk, broken where a landmark
    // runs through it.
    const posts = ring(site.radius + 3, 7).filter((o) => !placed.some((r) => o.x > r.x0 - 3 && o.x < r.x1 + 3 && o.z > r.z0 - 3 && o.z < r.z1 + 3));
    add(game, await copies('fence', posts.map((o) => ({ ...o, sx: 2 }))));

    // Loose dressing: def.loose = [{ id (K4 kit) | geo (flora name), n, rMin, rMax, s, gap, a0, a1, color(s) }]
    const avoid = [...placed.map((r) => ({ x0: r.x0 - 4, x1: r.x1 + 4, z0: r.z0 - 4, z1: r.z1 + 4 })), ...HUB_MOUNDS];
    const taken = [];
    for (const l of def.loose || []) {
      const spots = scatter(rand, map, l.n, { rMin: l.rMin ?? 60, rMax: l.rMax ?? site.radius - 6, gap: l.gap ?? 7, a0: l.a0, a1: l.a1, s: l.s ?? [0.85, 1.25], extra: avoid, taken });
      taken.push(...spots);
      if (l.colors) spots.forEach((o) => { o.color = l.colors[Math.floor(rand() * l.colors.length)]; });
      if (l.id) add(game, await copies(l.id, spots));
      else if (l.geo) game.scene.add(flora.grove(l.geo(flora), spots, l.both));
    }
    // Outside the fence, where nobody walks: a thicker belt of the site's trees, so the edge does not look like the end of the world.
    for (const l of def.belt || []) {
      const spots = scatter(rand, { circles: [], rects: [], radius: l.rMax }, l.n, { rMin: l.rMin ?? site.radius + 10, rMax: l.rMax ?? site.radius + 120, gap: l.gap ?? 9, a0: l.a0, a1: l.a1, s: l.s ?? [0.9, 1.4] });
      if (l.colors) spots.forEach((o) => { o.color = l.colors[Math.floor(rand() * l.colors.length)]; });
      if (l.id) add(game, await copies(l.id, spots));
      else if (l.geo) game.scene.add(flora.grove(l.geo(flora), spots, l.both));
    }

    if (def.far) game.scene.add(far.farMesh(def.far(far, rand, pal, sky).flat(Infinity).filter(Boolean), sky));
    const air = await buildSky(game, { sky, seed: def.seed ?? 4040 + site.n, birds: def.birds });
    game.sceneryMods.sky = air;
    game.sceneryMods.site = extras;
    // DEV layout check. The hub's mound spots are checked too while src/lobby.js still puts mounds there on every site.
    const hubMap = { circles: HUB_MOUNDS.map((c) => ({ ...c, r: 6 })), rects: [] };   // a mound is ~4.5 m across: 6 m keeps a walkable gap
    if (import.meta.env?.DEV) for (const r of extras.solids) { const h = [...hits(map, r), ...hits(hubMap, r)].filter((w) => w !== own.get(r)); if (h.length) console.warn(`site ${site.id}: a solid sits on`, h.join(', '), r); }
    return { update(dt) { air.update(dt); }, extras };
  })();
  return { scenery, extras: null };
}
