// The piles of this page, as you see them (C2). main.js reaches this only through these exports, whose shapes stay:
//
//   build(game, views)   -> { fields, giants, ready }
//       views: pile views from registry.js viewOf(def), already filtered to this site, in game.fields order.
//       fields[i]: a DirtField for views[i] (its `giant` is the view). giants[i]: see src/piles/pile.js (cfg, root,
//       head, sign, cv, tex, last, kind, lod), with `root` added to the scene now and the bust or prop put inside it
//       when it has loaded. ready: resolves once every bust/prop has loaded (or given up) and its portrait is drawn.
//   update(game, dt)     every frame: dirt swell / slump / follow the server / redraw, LOD, head sway, a dug-out man
//                        floating away
//   drawSigns(game)      every half second: the sign over each pile
//   dispose(game, list)  take a built set out of the scene (the facade calls it before a rebuild)
//   preload(views), bustUrl(bust)
//
// Draw calls per pile: dirt 1, sign 1, and a bust 2 (body and arms merged, head) or its far look 1, a stand-in 2,
// a prop 1 (+1 for its title board). The hub's legacy pair used to cost 4 per bust.
import { buildPile, disposePile } from './pile.js';
import { drawSign } from './sign.js';
import { updateLods } from './lod.js';
import { preloadBust, bustUrl } from './bust.js';
import { preloadProp } from './props.js';
import { CFG } from '../config.js';

export { bustUrl };
const G = CFG.giant;

export function preload(views) { for (const v of views) { if (v.prop) preloadProp(v.prop); else if (v.bust) preloadBust(v.bust); } }

// What a pile followed from the server (its `srv` heights and our recent bites) survives a rebuild of the same pile:
// registry.js copies `h` across by itself, and this carries the rest, keyed like its shape.
const carryKey = (v) => [v.w, v.id, v.L ?? 1, v.x, v.z, v.facing ?? 0, v.seed ?? '', v.bust?.id ?? '', v.prop?.id ?? '', v.dir ?? 'dig'].join(':');
let carry = new Map();

export function build(game, views) {
  const fields = [], giants = [];
  for (const v of views) {
    const { field, giant } = buildPile(game, v);
    const c = carry.get(carryKey(v));
    if (c && c.n === field.h.length) { field.srv = c.srv; field.pend.set(c.pend); field.clock = c.clock; field.dent.set(c.dent); field.dented = c.dented; field.follow = c.follow; }
    fields.push(field); giants.push(giant);
  }
  carry = new Map();
  return { fields, giants, ready: Promise.all(giants.map((g) => g.ready)) };
}

export function dispose(game, list) {
  carry = new Map();
  for (const p of list || []) {
    const f = p.field;
    if (f && p.giant) carry.set(carryKey(p.giant.cfg), { n: f.h.length, srv: f.srv, pend: f.pend, clock: f.clock, dent: f.dent, dented: f.dented, follow: f.follow });
    disposePile(game, p);
  }
}

export function drawSigns(game) {
  game.giants.forEach((gi, i) => { if (game.fields[i]) drawSign(game, i, gi); });
}

export function update(game, dt) {
  for (const f of game.fields) { f.growStep(dt); f.slump(dt); f.settle(dt); f.refreshIfStale(); }
  const cam = game.camera?.position;
  if (cam) updateLods(game.giants, cam.x, cam.z);
  for (const g of game.giants) {
    if (g.head) g.head.rotation.y = Math.sin(game.time * 0.35 + g.cfg.x) * 0.35 + (g.turn || 0);   // g.turn / g.nod: add-ons make him look round or flinch
    if (g.head) g.head.rotation.x = g.nod || 0;
    // a man who has been dug out floats off like a parade balloon (a prop stays where it is)
    if (g.cfg.prop) continue;
    const base = g.root.userData.baseY ?? G.baseY;
    if (g.was === 'dug') { if (g.root.visible) { g.root.position.y += dt * (g.root.position.y < base + 28 * g.L ? 2.5 : 9); g.root.rotation.y += dt * 0.8; if (g.root.position.y > 420) g.root.visible = false; } }   // slowly at first, so you can turn and look
    // back in the ground (a dirt bomb on a pile that was out): back on his base, facing the way he did
    else if (g.was && (g.root.position.y !== base || !g.root.visible)) { g.root.position.y = base; g.root.rotation.y = g.root.userData.facing ?? 0; g.root.visible = true; }
  }
}
