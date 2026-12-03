import { CFG } from './config.js';

const C = CFG.capitol;
// The two dig notches cut into the Capitol's front, where Chuck and Hakeem stood and the vote piles now stand.
// Fixed here, not read from CFG.giants, so the hub's ground never depends on the pile list.
export const CAPITOL_NOTCHES = [-50, 50];

// Height of everything solid that is not dirt: lawn, terrace, stairs, roofs. Walls are just cliffs in this map.
// Pure maths, shared by the browser and the server.
export function worldH(x, z) {
  const ax = Math.abs(x), az = Math.abs(z);
  if (ax <= C.halfX && az <= C.halfZ) {
    for (const nx of CAPITOL_NOTCHES) if (Math.abs(x - nx) <= C.notchHalfX && z >= C.notchBackZ) return C.terraceH;
    return ax <= C.centerHalfX ? C.centerRoof : C.wingRoof;
  }
  const dx = Math.max(0, ax - C.terraceHalfX), dz = Math.max(0, az - C.terraceHalfZ);
  let h = C.terraceH * Math.max(0, 1 - Math.hypot(dx, dz) / C.berm);
  if (ax <= C.stairsHalfX && z > C.terraceHalfZ && z < C.stairsZ1) h = Math.max(h, C.terraceH * (1 - (z - C.terraceHalfZ) / (C.stairsZ1 - C.terraceHalfZ)));
  return h;
}

// The ground of a site, by its terrain: the Capitol's map at the hub, level ground everywhere else (for now).
export function siteH(terrain, x, z) { return terrain === 'capitol' ? worldH(x, z) : 0; }
