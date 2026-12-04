import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { load } from '../../assets.js';
import { at } from '../../base.js';
import { ps1ify } from '../../ps1.js';

// K4's site art (public/models/sites/<id>.glb and its sidecar <id>.json; tools/models/sites/README.md): every file is
// one material over one 128x128 palette texture, so a whole model folds into one geometry, and many copies of it
// into one InstancedMesh: one draw per kind of thing however many there are. A landmark's `Glow` node (furnace light,
// bulbs, neon) is drawn unlit as a second draw.
export const glbOf = (id) => `/models/sites/${id}.glb`;
const infos = new Map(), pieces = new Map();
export function info(id) {
  if (!infos.has(id)) infos.set(id, fetch(at(`/models/sites/${id}.json`)).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  return infos.get(id);
}

const KEEP = ['position', 'normal', 'uv'];
// { body: geometry, glow: geometry | null, mat, glowMat, info } or null when the file is missing.
export function piece(id) {
  if (!pieces.has(id)) pieces.set(id, Promise.all([load(glbOf(id)), info(id)]).then(([g, meta]) => {
    if (!g) return null;
    g.scene.updateMatrixWorld(true);
    const body = [], glow = [];
    let map = null;
    g.scene.traverse((o) => {
      if (!o.isMesh) return;
      map ||= o.material.map || null;
      let geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
      geo = geo.index ? geo.toNonIndexed() : geo;
      for (const k of Object.keys(geo.attributes)) if (!KEEP.includes(k)) geo.deleteAttribute(k);
      if (!geo.attributes.normal) geo.computeVertexNormals();
      (/^Glow/.test(o.name) ? glow : body).push(geo);
    });
    if (!body.length) return null;
    const one = (list) => { const m = mergeGeometries(list, false); m.computeBoundingBox(); m.computeBoundingSphere(); return m; };
    return {
      id, info: meta, body: one(body), glow: glow.length ? one(glow) : null,
      mat: ps1ify(new THREE.MeshLambertMaterial({ map })), glowMat: glow.length ? ps1ify(new THREE.MeshBasicMaterial({ map })) : null,
    };
  }));
  return pieces.get(id);
}

const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), V = new THREE.Vector3(), S = new THREE.Vector3(), C = new THREE.Color();
const matOf = (o) => { E.set(0, o.ry || 0, 0); return M.compose(V.set(o.x, o.y || 0, o.z), Q.setFromEuler(E), S.set(o.sx ?? o.s ?? 1, o.sy ?? o.s ?? 1, o.sz ?? o.s ?? 1)); };

// Every copy of one model in the list ({ x, y?, z, ry?, s?, sx?, sy?, sz?, color? }) as one draw (two with a glow).
// Returns the meshes, not yet in the scene.
export async function copies(id, list) {
  const p = await piece(id);
  if (!p || !list.length) return [];
  const out = [];
  const make = (geo, mat) => {
    let m;
    if (list.length === 1) { m = new THREE.Mesh(geo, mat); m.matrix.copy(matOf(list[0])); m.matrixAutoUpdate = false; m.matrixWorldNeedsUpdate = true; return m; }
    m = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((o, i) => { m.setMatrixAt(i, matOf(o)); if (o.color !== undefined) m.setColorAt(i, C.set(o.color)); });
    m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere(); m.computeBoundingBox(); m.matrixAutoUpdate = false; m.updateMatrix();
    return m;
  };
  const body = make(p.body, p.mat); body.name = `site:${id}`; out.push(body);
  if (p.glow) { const g = make(p.glow, p.glowMat); g.name = `site:${id}:glow`; out.push(g); }
  return out;
}
