// The pipe at the hub, PS1 style: a ten-sided orange corrugated drainage pipe sticking out of a pile of dirt on the
// Senate-side lawn, as if somebody dug it up, and a hand-painted sign pointing down Pennsylvania Ave to the White
// House. The pipe runs along -x (into its pile); its mouth faces +x, toward the centre walk and the spawn.
//   buildPipe(game, spot) -> { root, toLocal(x, z) -> [across, depth], toWorld(across, y, depth) -> [x, y, z], y0, dispose() }
import * as THREE from 'three';
import { ps1ify, canvasTex, FONT } from '../../ps1.js';

export const PIPE = { rOut: 1.06, rIn: 0.95, cy: 0.9, len: 8.5, rib: 0.25, mound: { d: 7.2, r: 4.2, h: 2.9 } };

export function buildPipe(game, spot) {
  const root = new THREE.Group();
  root.name = 'warp-pipe';
  const y0 = game.surface ? game.surface(spot.x, spot.z) : 0;
  root.position.set(spot.x, y0, spot.z);
  root.rotation.y = -Math.PI / 2;    // local +z (into the pipe) -> world -x, local +x -> world +z
  const own = [];
  const mat = (o) => { const m = ps1ify(new THREE.MeshLambertMaterial(o)); own.push(m); return m; };
  const add = (geo, m, pos) => { const me = new THREE.Mesh(geo, m); if (pos) me.position.set(...pos); root.add(me); own.push(geo); return me; };

  // ribs: a stripe texture repeated along the pipe (nearest-filtered, the game's look)
  const ribTex = canvasTex(8, 8, (g) => { g.fillStyle = '#f06a14'; g.fillRect(0, 0, 8, 8); g.fillStyle = '#b04a0c'; g.fillRect(0, 5, 8, 3); g.fillStyle = '#ff8c3a'; g.fillRect(0, 1, 8, 1); });
  ribTex.wrapS = ribTex.wrapT = THREE.RepeatWrapping; ribTex.repeat.set(1, PIPE.len / PIPE.rib);
  own.push(ribTex);
  const tube = (r, side, color) => {
    const geo = new THREE.CylinderGeometry(r, r, PIPE.len, 10, 1, true);
    geo.rotateX(Math.PI / 2); geo.translate(0, PIPE.cy, PIPE.len / 2);
    return add(geo, mat({ map: ribTex, side, color }));
  };
  tube(PIPE.rOut, THREE.FrontSide, 0xffffff);
  tube(PIPE.rIn, THREE.BackSide, 0x40200c);     // the inside: dark
  { const g = new THREE.RingGeometry(PIPE.rIn, PIPE.rOut + 0.04, 10, 1); g.rotateY(Math.PI); g.rotateZ(Math.PI / 10); g.translate(0, PIPE.cy, 0); add(g, mat({ color: 0xff7a22, side: THREE.DoubleSide })); }
  { const g = new THREE.CircleGeometry(PIPE.rIn, 10); g.translate(0, PIPE.cy, PIPE.len - 0.1); add(g, mat({ color: 0x050302, side: THREE.DoubleSide })); }

  // dirt: a lumpy, flat-shaded pile and a spill in front (the game's dirt colour)
  const dirtMat = mat({ color: 0x7a5530, flatShading: true });
  const lump = (x, z, r, h, seed) => {
    const g = new THREE.IcosahedronGeometry(1, 1);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      // noise from the vertex's position, so the copies of one corner (the geometry is not indexed) move together
      const n = Math.sin(Math.round(p.getX(i) * 50) * 12.9898 + Math.round(p.getY(i) * 50) * 4.1414 + Math.round(p.getZ(i) * 50) * 78.233 + seed) * 43758.5453; const k = 0.82 + (n - Math.floor(n)) * 0.36;
      p.setXYZ(i, p.getX(i) * r * k, Math.max(-0.3, p.getY(i)) * h * k, p.getZ(i) * r * k);
    }
    g.computeVertexNormals();
    return add(g, dirtMat, [x, 0, z]);
  };
  lump(0, PIPE.mound.d, PIPE.mound.r, PIPE.mound.h, 1);
  lump(1.8, PIPE.mound.d - 2.4, 2.2, 1.6, 2);
  lump(-1.9, PIPE.mound.d - 2.1, 2.0, 1.5, 3);
  lump(0.2, -0.9, 1.6, 0.18, 4);
  lump(2.6, 0.9, 0.9, 0.55, 5);
  { const g = new THREE.PlaneGeometry(1.5, PIPE.len - 0.4); g.rotateX(-Math.PI / 2); g.translate(0, 0.05, PIPE.len / 2 - 0.2); add(g, mat({ color: 0x4a3018 })); }

  // the sign: a post and two boards, painted on one little canvas (Rubik Dirt, like the rest of the game's signs)
  const signTex = canvasTex(256, 128, (g, w) => {
    g.fillStyle = '#d8b27c'; g.fillRect(0, 0, w, 128);
    g.fillStyle = 'rgba(110,70,30,.25)'; for (let i = 0; i < 14; i++) g.fillRect(0, (i * 37) % 128, w, 1);
    g.fillStyle = '#f4efe2'; g.beginPath(); g.moveTo(4, 36); g.lineTo(40, 6); g.lineTo(40, 18); g.lineTo(250, 18); g.lineTo(250, 56); g.lineTo(40, 56); g.lineTo(40, 66); g.closePath(); g.fill();
    g.fillStyle = '#1d3f8a'; g.font = `28px ${FONT.big}`; g.textBaseline = 'middle'; g.fillText('WHITE HOUSE', 50, 38, 196);
    g.fillStyle = '#14110d'; g.font = `15px ${FONT.big}`; g.fillText('THE OTHER DIG  1 1/2 MI', 10, 88, 236);
    g.font = `10px ${FONT.px}`; g.fillText('BY PIPE. MIND THE BALLROOM', 10, 112, 236);
  });
  own.push(signTex);
  const signMat = mat({ map: signTex });
  const sign = new THREE.Group();
  { const g = new THREE.BoxGeometry(0.12, 2.6, 0.12); g.translate(0, 1.3, 0); own.push(g); sign.add(new THREE.Mesh(g, mat({ color: 0x8a6238 }))); }
  const board = new THREE.PlaneGeometry(2.2, 1.1); own.push(board);
  const bm = new THREE.Mesh(board, signMat); bm.position.set(0.75, 2.05, 0.08); bm.rotation.z = 0.03; sign.add(bm);
  const back = new THREE.Mesh(board, mat({ color: 0xb89462 })); back.position.set(0.75, 2.05, 0.06); back.rotation.set(0, Math.PI, -0.03); sign.add(back);
  // stands beside the mouth (on the right as you walk up), the boards facing the walk; the arrow points down
  // Pennsylvania Ave (to the walker's left)
  sign.position.set(-2.2, 0, 0.4);
  sign.rotation.y = Math.PI;
  root.add(sign);
  game.scene.add(root);
  root.updateMatrixWorld(true);

  // pipe frame <-> world: across = world z offset, depth (into the pipe) = how far west of the mouth
  return {
    root, y0, toLocal: (x, z, out = [0, 0]) => { out[0] = z - spot.z; out[1] = spot.x - x; return out; }, toWorld: (ax, y, d) => [spot.x - d, y0 + y, spot.z + ax],
    dispose() { game.scene.remove(root); for (const o of own) o.dispose?.(); },
  };
}
