// STUB (C1); C2 takes this file over (pile objects, LOD, props, signs). The exports and their shapes stay:
//
//   build(game, views)   -> { fields, giants, ready }
//       views: pile views from registry.js viewOf(def), already filtered to this site, in game.fields order.
//       fields[i]: a DirtField for views[i] (its `giant` is the view). giants[i]: { cfg: view, root, head, sign, cv,
//       tex, last } with `root` added to the scene now and the bust model put inside it when it has loaded.
//       ready: resolves once every bust has loaded (or given up) and its HUD portrait is drawn.
//   update(game, dt)     every frame: dirt swell / slump / redraw, head sway, a dug-out man floating away
//   drawSigns(game)      every half second: the sign over each pile
//   dispose(game, list)  take a built set out of the scene (the facade calls it before a rebuild)
//
// What is here today is the old main.js code, generalised from the two Capitol men to any pile with a bust:
// position and scale from the def (x, z, L, facing; standing on the site's ground), and the dirt sheet stretched
// to the def's size. Props, LOD and 'bury' piles are C2's.
import * as THREE from 'three';
import { CFG } from '../config.js';
import { snap, ps1ify, FONT } from '../ps1.js';
import { model, load } from '../assets.js';
import { DirtField } from '../dirt.js';
import { siteH } from '../../shared/terrain.js';
import { pctText } from '../hud.js';

const G = CFG.giant, D = CFG.dirt;
// v: raise it whenever tools/models/busts.py output changes (the files are cached for a day under the same name)
export const bustUrl = (bust) => `/models/world/${bust.id}.glb?v=${bust.v ?? 2}`;
export function preload(views) { for (const v of views) if (v.bust) load(bustUrl(v.bust)); }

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

// dirt.js draws a sheet D.size wide; a pile of another L is wider. Stretch it about the pile's middle (C2 owns dirt.js).
function fitSheet(f) {
  if (Math.abs(f.size - D.size) < 1e-6) return;
  const g = f.mesh.geometry, cx = f.x0 + f.size / 2, cz = f.z0 + f.size / 2, k = f.size / D.size;
  g.translate(-cx, 0, -cz); g.scale(k, 1, k); g.translate(cx, 0, cz);
  f.refresh();
}

export function build(game, views) {
  const fields = [], giants = [], waits = [];
  for (const v of views) {
    const f = new DirtField(v);
    fitSheet(f); tuckUnderGiant(f);
    f.shown = f.progress;
    fields.push(f); game.scene.add(f.mesh);
    const L = f.L, base = f.geo.base ?? siteH(f.geo.terrain, v.x, v.z);
    const root = new THREE.Group();
    root.position.set(v.x, base, v.z); root.rotation.y = v.facing || 0; root.scale.setScalar(L);
    root.userData.baseY = base;
    game.scene.add(root);
    // the sign, floating over his head: name, how far out he is, and his clock
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 96;
    const tex = new THREE.CanvasTexture(cv); tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false; tex.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, fog: false }));
    sign.scale.set(36, 13.5, 1); sign.position.set(v.x, base + G.height * L + 11, v.z);
    game.scene.add(sign);
    const gi = { cfg: v, root, head: null, sign, cv, tex, last: '' };
    giants.push(gi);
    waits.push((async () => {
      const m = v.bust ? await model(bustUrl(v.bust)) : null;
      if (m) root.add(m.root);
      else { const box = new THREE.Mesh(new THREE.BoxGeometry(22, G.height, 9), ps1ify(new THREE.MeshLambertMaterial({ color: 0x223355 }))); box.geometry.translate(0, G.height / 2, 0); root.add(box); }
      gi.head = root.getObjectByName('Head') || null;
      const face = game.hud?.face?.(v.id);
      if (face && root.parent) portrait(game, gi, face);
    })());
  }
  return { fields, giants, ready: Promise.all(waits) };
}

export function dispose(game, list) {
  for (const p of list || []) {
    if (p.field) { game.scene.remove(p.field.mesh); p.field.mesh.geometry.dispose(); }
    if (p.giant) { game.scene.remove(p.giant.root); game.scene.remove(p.giant.sign); p.giant.tex.dispose(); p.giant.sign.material.dispose(); }
  }
}

// His face for the HUD, photographed off the real model so it changes when the model does.
function portrait(game, gi, cv) {
  const renderer = game.renderer, S = cv.width, rt = new THREE.WebGLRenderTarget(S, S), tmp = new THREE.Scene(), cam = new THREE.PerspectiveCamera(30, 1, 1, 400);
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
  const x = cv.getContext('2d'), img = x.createImageData(S, S);
  for (let row = 0; row < S; row++) for (let k = 0; k < S * 4; k++) {   // flip upright, and from linear light to screen colour
    const v = px[(S - 1 - row) * S * 4 + k];
    img.data[row * S * 4 + k] = k % 4 === 3 ? 255 : Math.round(255 * Math.pow(v / 255, 1 / 2.2));
  }
  x.putImageData(img, 0, 0);
}

export function drawSigns(game) {
  game.giants.forEach((gi, i) => {
    const st = game.status(i), pct = Math.min(100, game.fields[i].progress / CFG.dirt.doneAt * 100);
    const text = st === 'dug' ? 'DUG OUT' : st === 'lost' ? 'TOO LATE' : st === 'closed' ? 'PERMIT PENDING' : game.supercharged(i) ? "HE'S OUT! DIG!" : game.clock(i);
    // the last day runs red, the last hour flashes
    const left = game.deadlines[i] - Date.now(), hot = st === 'buried' && !game.supercharged(i) && left < 86400e3, flash = hot && left < 3600e3 && Math.floor(game.time * 2) % 2 === 0;
    const key = text + pctText(pct) + hot + flash;
    if (key === gi.last) return;
    gi.last = key;
    const c = gi.cv.getContext('2d'), W = 256, col = st === 'dug' ? '#5fd07a' : st === 'lost' ? '#ff5a4f' : flash ? '#ffffff' : hot ? '#ff5a4f' : '#ffc21a';
    c.clearRect(0, 0, W, 96);
    c.fillStyle = '#14110d'; c.fillRect(0, 0, W, 96);
    c.fillStyle = col; c.fillRect(0, 0, W, 4); c.fillRect(0, 92, W, 4);
    c.textBaseline = 'middle';
    c.fillStyle = '#ead9b0'; c.font = `24px ${FONT.big}`; c.textAlign = 'left'; c.fillText(gi.cfg.name, 12, 20);
    c.fillStyle = col; c.font = `bold 16px ${FONT.px}`; c.textAlign = 'right'; c.fillText(st === 'dug' ? '100%' : pctText(pct), W - 12, 20);
    // the bar: hazard stripes for what has been dug away
    c.fillStyle = '#ead9b0'; c.fillRect(10, 34, W - 20, 16);
    c.fillStyle = '#3a2a18'; c.fillRect(12, 36, W - 24, 12);
    const fill = Math.round((W - 24) * pct / 100);
    if (fill > 0) {
      c.save(); c.beginPath(); c.rect(12, 36, Math.max(2, fill), 12); c.clip();
      c.fillStyle = col; c.fillRect(12, 36, W, 12);
      c.fillStyle = '#14110d'; for (let x = 0; x < W + 20; x += 12) { c.beginPath(); c.moveTo(x, 36); c.lineTo(x + 5, 36); c.lineTo(x - 7, 48); c.lineTo(x - 12, 48); c.fill(); }
      c.restore();
    }
    let px = 28;
    do { c.font = `bold ${px}px ${FONT.px}`; } while (c.measureText(text).width > W - 16 && (px -= 2) > 14);
    c.fillStyle = col; c.textAlign = 'center'; c.fillText(text, W / 2, 72);
    gi.tex.needsUpdate = true;
  });
}

export function update(game, dt) {
  for (const f of game.fields) { f.growStep(dt); f.slump(dt); f.refreshIfStale(); }
  for (const g of game.giants) {
    if (g.head) g.head.rotation.y = Math.sin(game.time * 0.35 + g.cfg.x) * 0.35 + (g.turn || 0);   // g.turn / g.nod: add-ons make him look round or flinch
    if (g.head) g.head.rotation.x = g.nod || 0;
    // a man who has been dug out floats off like a parade balloon
    const base = g.root.userData.baseY ?? G.baseY;
    if (g.was === 'dug' && g.root.visible) { g.root.position.y += dt * (g.root.position.y < base + 28 ? 2.5 : 9); g.root.rotation.y += dt * 0.8; if (g.root.position.y > 420) g.root.visible = false; }   // slowly at first, so you can turn and look
  }
}
