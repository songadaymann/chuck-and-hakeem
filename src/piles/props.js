// The thing under an event pile: a vote prop (K4's models in public/models/events), at L = 1 (the pile's root group
// is scaled by L). Its title is painted on the spot the model marks (sidecar `title_spot`). A prop with no model yet
// (pen and receipt come with K8) is drawn as plain blocks in exactly the shape the dirt floor gives it
// (shared/props.js PROP_SHAPES), so where you stand always matches what you see. No ballot box, ever.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ps1ify, FONT } from '../ps1.js';
import { load } from '../assets.js';
import { PROP_SHAPES } from '../../shared/props.js';

// Props that have a model and a sidecar in public/models/events (K4). Nothing else is asked for, so nothing 404s.
export const PROP_ART = new Set(['bill', 'chair', 'gavel', 'can']);
export const propUrl = (id) => `/models/events/${id}.glb`;
const sidecars = new Map();
const sidecar = (id) => {
  if (!sidecars.has(id)) sidecars.set(id, fetch(propUrl(id).replace(/\.glb$/, '.json')).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  return sidecars.get(id);
};
export function preloadProp(prop) { if (PROP_ART.has(prop?.id)) { load(propUrl(prop.id)); sidecar(prop.id); } }

// Height of the prop's top at L = 1 (for the sign over it).
export function propHeight(id) { return Math.max(0, ...(PROP_SHAPES[id]?.parts || []).map((p) => p.h)); }

let BLOCK = null;
const blocks = new Map();
function blocksOf(id) {
  if (blocks.has(id)) return blocks.get(id);
  const parts = (PROP_SHAPES[id]?.parts || []).map((p) => {
    if (p.box) { const [x0, x1, z0, z1] = p.box; return new THREE.BoxGeometry(x1 - x0, p.h, z1 - z0).translate((x0 + x1) / 2, p.h / 2, (z0 + z1) / 2); }
    const [cx, cz, r] = p.cyl; return new THREE.CylinderGeometry(r, r, p.h, 12).toNonIndexed().translate(cx, p.h / 2, cz);
  }).map((g) => (g.index ? g.toNonIndexed() : g));
  const geo = parts.length ? mergeGeometries(parts, false) : null;
  blocks.set(id, geo);
  return geo;
}

// The title, painted on a small board at the sidecar's title_spot (one draw). Event titles come from admin, never
// from players.
function titleBoard(text, spot) {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = Math.max(32, Math.round(256 * spot.h / spot.w));
  const c = cv.getContext('2d');
  c.fillStyle = '#f2ead6'; c.fillRect(0, 0, cv.width, cv.height);
  c.fillStyle = '#14110d'; c.textAlign = 'center'; c.textBaseline = 'middle';
  let px = 40;
  do { c.font = `${px}px ${FONT.big}`; } while (c.measureText(text).width > cv.width - 16 && (px -= 2) > 10);
  c.fillText(text, cv.width / 2, cv.height / 2);
  const tex = new THREE.CanvasTexture(cv); tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false; tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(spot.w, spot.h), ps1ify(new THREE.MeshLambertMaterial({ map: tex })));
  const n = new THREE.Vector3(...(spot.normal || [0, 0, 1])).normalize();
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
  m.position.set(...spot.at).addScaledVector(n, 0.05);
  m.name = 'TitleBoard';
  m.userData.dispose = () => { tex.dispose(); m.geometry.dispose(); m.material.dispose(); };
  return m;
}

// { root, kind: 'model' | 'blocks' }
export async function makeProp(prop) {
  const id = prop?.id, title = prop?.title || PROP_SHAPES[id]?.title || '';
  const g = PROP_ART.has(id) ? await load(propUrl(id)) : null;
  if (g) {
    const root = g.scene.clone(true), side = await sidecar(id);
    if (side?.title_spot && title) root.add(titleBoard(title, side.title_spot));
    return { root, kind: 'model' };
  }
  BLOCK ||= ps1ify(new THREE.MeshLambertMaterial({ color: 0xe8dfc8 }));
  const root = new THREE.Group(), geo = blocksOf(id);
  if (geo) root.add(new THREE.Mesh(geo, BLOCK));
  return { root, kind: 'blocks' };
}
