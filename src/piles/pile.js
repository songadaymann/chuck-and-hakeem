// One pile as you see it: its dirt (src/dirt.js), what it buries (a bust or a prop) and the sign over it.
//
// giant = { cfg: view, root, head, sign, cv, tex, last, kind, lod, ready }
//   root   a Group at the pile's base, turned by `facing` and scaled by L; the bust or prop goes inside when loaded.
//          root.userData.baseY is the ground under it, root.userData.facing the way it faces.
//   kind   'model' | 'stand-in' (a bust with no head yet) | 'prop' | 'blocks' (a prop with no model yet) | null
//   lod    { near, far, level } when a far look exists (src/piles/lod.js), else null
import * as THREE from 'three';
import { CFG } from '../config.js';
import { snap } from '../ps1.js';
import { DirtField } from '../dirt.js';
import { siteH } from '../../shared/terrain.js';
import { makeBust } from './bust.js';
import { makeProp, propHeight } from './props.js';
import { makeSign } from './sign.js';

const G = CFG.giant;

// Over a man, a pile's floor is where the server lets you stand on him (shared/grid.js: a cylinder for the head, an
// ellipse for the shoulders), and both are wider than he is. The pile draws a bare cell just under its floor, which
// over him made a brown lid with skirts round his head, neck and chest. Those cells are drawn just under the dirt next
// to them instead, or at the ground once none is left there, so the sheet runs on through him out of sight.
// Only what is drawn changes: where you can stand is untouched.
function tuckUnderGiant(f) {
  const n = f.n, over = [], ground = [], draw = f.refresh, t = f.geo.terrain;
  for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
    const k = j * n + i, w = siteH(t, f.x0 + i * f.cell, f.z0 + j * f.cell);
    if (f.floor[k] > w + 1) { over.push(k); ground.push(w - 0.4); }
  }
  const near = [-n - 1, -n, -n + 1, -1, 1, n - 1, n, n + 1];
  f.refresh = function () {
    draw.call(this);
    const p = this.mesh.geometry.attributes.position; let any = false;
    for (let a = 0; a < over.length; a++) {
      const k = over[a];
      if (this.h[k] - this.floor[k] >= 0.05) continue;
      let y = Infinity;
      for (const d of near) if (this.h[k + d] - this.floor[k + d] >= 0.05) y = Math.min(y, this.top(k + d) - 0.3);
      p.setY(k, y === Infinity ? ground[a] : Math.min(y, this.floor[k] - 0.4)); any = true;
    }
    if (any) this.mesh.geometry.computeVertexNormals();
  };
  f.refresh();
}

// Height of what the pile buries, above its base, at its L.
export const topOf = (v, L) => (v.prop ? propHeight(v.prop.id) : G.height) * L;

export function buildPile(game, v) {
  const f = new DirtField(v);
  if (!v.prop && !f.bury) tuckUnderGiant(f);
  f.shown = f.progress;
  game.scene.add(f.mesh);
  const L = f.L, base = f.geo.base ?? siteH(f.geo.terrain, f.geo.x, f.geo.z);
  const root = new THREE.Group();
  root.position.set(f.geo.x, base, f.geo.z); root.rotation.y = f.geo.facing || 0; root.scale.setScalar(L);
  root.userData.baseY = base; root.userData.facing = root.rotation.y;
  game.scene.add(root);
  const s = makeSign(f.geo.x, base + topOf(v, L) + 11, f.geo.z);
  game.scene.add(s.sign);
  const gi = { cfg: v, root, head: null, sign: s.sign, cv: s.cv, tex: s.tex, last: '', kind: null, lod: null, x: f.geo.x, z: f.geo.z, L };
  gi.ready = (async () => {
    if (v.prop) { const p = await makeProp(v.prop); root.add(p.root); gi.kind = p.kind === 'model' ? 'prop' : 'blocks'; return; }
    if (!v.bust && v.kind === 'event') return;
    const b = await makeBust(v.bust);
    root.add(b.near); gi.kind = b.kind; gi.head = b.head;
    if (b.far) { root.add(b.far); gi.lod = { near: b.near, far: b.far, level: 0 }; }
    const face = game.hud?.face?.(v.id);
    if (face && root.parent) portrait(game, gi, face);
  })().catch((e) => { console.warn('pile', v.id, e); });
  return { field: f, giant: gi };
}

// His face for the HUD, photographed off the real model (or the stand-in) so it changes when the model does.
export function portrait(game, gi, cv) {
  const renderer = game.renderer, S = cv.width, rt = new THREE.WebGLRenderTarget(S, S), tmp = new THREE.Scene(), cam = new THREE.PerspectiveCamera(30, 1, 1, 400);
  const lod = gi.lod, farWas = lod?.far.visible, nearWas = lod?.near.visible;
  if (lod) { lod.near.visible = true; lod.far.visible = false; }
  gi.root.updateMatrixWorld(true);
  const parent = gi.root.parent, box = new THREE.Box3().setFromObject(gi.head || gi.root), c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  if (!gi.head) { c.y = box.max.y - 5; size.set(9, 9, 9); }
  tmp.background = new THREE.Color(0x4f7fb5);
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(0.5, 0.6, 1);
  tmp.add(new THREE.HemisphereLight(0xffffff, 0x554433, 1.5), sun, gi.root);
  cam.position.set(c.x, c.y + size.y * 0.05, c.z + size.z / 2 + Math.max(size.x, size.y) * 0.62 / Math.tan(15 * Math.PI / 180));
  cam.lookAt(c);
  const keep = snap.value.clone(), px = new Uint8Array(S * S * 4);
  snap.value.set(S / 2, S / 2);
  renderer.setRenderTarget(rt); renderer.render(tmp, cam); renderer.readRenderTargetPixels(rt, 0, 0, S, S, px); renderer.setRenderTarget(null);
  snap.value.copy(keep); parent.add(gi.root); rt.dispose();
  if (lod) { lod.near.visible = nearWas; lod.far.visible = farWas; }
  const x = cv.getContext('2d'), img = x.createImageData(S, S);
  for (let row = 0; row < S; row++) for (let k = 0; k < S * 4; k++) {   // flip upright, and from linear light to screen colour
    const val = px[(S - 1 - row) * S * 4 + k];
    img.data[row * S * 4 + k] = k % 4 === 3 ? 255 : Math.round(255 * Math.pow(val / 255, 1 / 2.2));
  }
  x.putImageData(img, 0, 0);
}

export function disposePile(game, p) {
  if (p.field) { game.scene.remove(p.field.mesh); p.field.mesh.geometry.dispose(); p.field.mesh.material.dispose(); }
  if (p.giant) {
    const g = p.giant;
    game.scene.remove(g.root); game.scene.remove(g.sign); g.tex.dispose(); g.sign.material.dispose();
    g.root.traverse((o) => o.userData.dispose?.());
  }
}
