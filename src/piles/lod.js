// Level of detail for pile objects. Pure (no three.js), so node can check it.
//
// A bust has up to two looks: the full model (head that turns, about 4k triangles, body and arms merged into one draw)
// and, when its `<id>_far.glb` exists (K2 makes it, under 500 triangles, one draw), a far one. The far one is shown
// once the camera is FAR x L metres away and the near one again inside NEAR x L, so standing at the edge never
// flickers between them. A pile with no far file keeps its near model at every distance.
export const LOD = { near: 150, far: 175 };

// 1 = far, 0 = near. `cur` is the level shown now; d2 the squared distance from the camera to the pile; L its size.
export function levelFor(d2, cur, L = 1) {
  const n = LOD.near * L, f = LOD.far * L;
  if (cur === 1) return d2 < n * n ? 0 : 1;
  return d2 > f * f ? 1 : 0;
}

// Keep a set of { lod: { near, far, level }, x, z, L } in step with the camera. `near`/`far` are objects with
// `visible` (three.js Object3D). Returns how many changed level.
export function updateLods(items, cx, cz) {
  let n = 0;
  for (const it of items) {
    const l = it?.lod;
    if (!l || !l.far || !l.near) continue;
    const dx = it.x - cx, dz = it.z - cz, lv = levelFor(dx * dx + dz * dz, l.level, it.L || 1);
    if (lv === l.level) continue;
    l.level = lv; l.near.visible = lv === 0; l.far.visible = lv === 1; n++;
  }
  return n;
}
