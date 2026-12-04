// The man under a pile: his bust, its far look, or a plain stand-in when his head has not been made yet.
//
// Which heads exist is read from private-assets.json at build time (the busts are private files that
// scripts/assets.mjs syncs into public/models/world). A pile whose head is not listed never asks for it, so a missing
// head (K6 is waiting on the owner) costs no 404 and no console noise: it gets the stand-in, a plain block body and
// head, with the name sign over it as usual. A listed head that still fails to load (a clone without the private
// files) gets the stand-in too.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CFG } from '../config.js';
import { ps1ify } from '../ps1.js';
import { load } from '../assets.js';
import { files } from '../../private-assets.json';

const G = CFG.giant;
const DIR = 'public/models/world/';
const HAVE = new Set(Object.keys(files || {}).filter((p) => p.startsWith(DIR)).map((p) => p.slice(DIR.length)));

// v: raise it whenever tools/models/busts.py output changes (the files are cached for a day under the same name)
export const bustUrl = (bust) => `/models/world/${bust.id}.glb?v=${bust.v ?? 2}`;
export const farUrl = (bust) => `/models/world/${bust.id}_far.glb?v=${bust.v ?? 2}`;
export const hasHead = (bust) => !!bust?.id && HAVE.has(`${bust.id}.glb`);
export const hasFar = (bust) => !!bust?.id && HAVE.has(`${bust.id}_far.glb`);

export function preloadBust(bust) { if (hasHead(bust)) load(bustUrl(bust)); }

// The body and both arms share one material, so they are drawn as one mesh (two draws fewer per bust than the file
// has); the head stays its own mesh so it can turn. Made once per file and shared by every copy.
const merged = new Map();
function mergedOf(url, scene) {
  if (merged.has(url)) return merged.get(url);
  let out = null;
  const body = scene.children.find((o) => o.isMesh) || null;
  if (body) {
    const parts = [body.geometry.clone()], head = body.children.find((o) => o.name === 'Head') || null;
    body.updateMatrixWorld(true);
    for (const o of body.children) if (o.isMesh && o !== head && o.material?.map === body.material?.map) { const g = o.geometry.clone(); g.applyMatrix4(o.matrix); parts.push(g); }
    const same = parts.every((g) => Object.keys(g.attributes).join() === Object.keys(parts[0].attributes).join() && !!g.index === !!parts[0].index);
    const geo = same && parts.length > 1 ? mergeGeometries(parts, false) : null;
    out = { body, head, geo, merged: geo ? parts.length : 0 };
  }
  merged.set(url, out);
  return out;
}

// The near model: a Group holding the merged body, and the head as its own mesh (named 'Head', as add-ons expect).
function nearOf(url, g) {
  const m = mergedOf(url, g.scene);
  if (!m?.geo) { const root = g.scene.clone(true); return { root, head: root.getObjectByName('Head') || null }; }
  const root = new THREE.Group(), body = new THREE.Mesh(m.geo, m.body.material);
  body.name = m.body.name; body.position.copy(m.body.position); body.quaternion.copy(m.body.quaternion); body.scale.copy(m.body.scale);
  root.add(body);
  let head = null;
  if (m.head) { head = new THREE.Mesh(m.head.geometry, m.head.material); head.name = 'Head'; head.position.copy(m.head.position); head.quaternion.copy(m.head.quaternion); head.scale.copy(m.head.scale); body.add(head); }
  return { root, head };
}

// The stand-in: a dark suit block (torso and shoulders, the size the dirt floor gives him) and a plain block head.
let STAND = null;
function standIn() {
  STAND ||= {
    body: new THREE.BoxGeometry(G.torsoRX * 2, G.shoulderY, G.torsoRZ * 2).translate(0, G.shoulderY / 2, 0),
    head: new THREE.BoxGeometry(G.headR * 2, G.height - G.shoulderY, G.headR * 2).translate(0, (G.height - G.shoulderY) / 2, 0),
    suit: ps1ify(new THREE.MeshLambertMaterial({ color: 0x223355 })),
    skin: ps1ify(new THREE.MeshLambertMaterial({ color: 0xb89478 })),
  };
  const root = new THREE.Group(), body = new THREE.Mesh(STAND.body, STAND.suit), head = new THREE.Mesh(STAND.head, STAND.skin);
  body.name = 'StandIn'; head.name = 'Head'; head.position.y = G.shoulderY;
  root.add(body, head);
  return { root, head };
}

// Everything the pile shows of him, at L = 1 (the pile's root group is scaled by L): { near, far, head, kind }.
// kind: 'model' (his bust), 'stand-in' (no head yet). far is null unless his `_far.glb` exists and loaded.
export async function makeBust(bust) {
  const g = hasHead(bust) ? await load(bustUrl(bust)) : null;
  if (!g) { const s = standIn(); return { near: s.root, far: null, head: s.head, kind: 'stand-in' }; }
  const n = nearOf(bustUrl(bust), g);
  let far = null;
  if (hasFar(bust)) { const f = await load(farUrl(bust)); if (f) { far = f.scene.clone(true); far.visible = false; } }
  return { near: n.root, far, head: n.head, kind: 'model' };
}
