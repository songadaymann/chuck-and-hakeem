import * as THREE from 'three';
import { FONT, ps1ify } from '../../ps1.js';

// The lettering on the DIG SITE SIGN (K4 site_sign: its sidecar's title_spot { at, normal, w, h } at scale 1).
// Lines come from the registry (the senator's name, the state), never from a player. One draw.
// OWNER: the wording ("<NAME> DIG" over the state name) is a placeholder.
export function titleBoard(spot, lines, { bg = '#f2c230', fg, s = 1 } = {}) {
  const c = new THREE.Color(bg), light = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b > 0.35;   // dark accents (CT navy) get white letters
  fg ??= light ? '#1a1610' : '#f4f0e6';
  const W = 256, H = Math.round(W * spot.h / spot.w), cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const tex = new THREE.CanvasTexture(cv);
  tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false; tex.colorSpace = THREE.SRGBColorSpace;
  const draw = () => {
    const g = cv.getContext('2d');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    g.fillStyle = fg; g.fillRect(0, 0, W, 5); g.fillRect(0, H - 5, W, 5);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const fit = (text, font, size, y) => {
      let k = size;
      g.font = `${k}px ${font}`;
      while (k > 8 && g.measureText(text).width > W - 18) { k--; g.font = `${k}px ${font}`; }
      g.fillText(text, W / 2, y);
    };
    fit(lines[0] || '', FONT.big, Math.round(H * 0.42), H * 0.4);
    if (lines[1]) fit(lines[1], FONT.px, Math.round(H * 0.16), H * 0.77);
    tex.needsUpdate = true;
  };
  draw();
  document.fonts?.ready?.then(draw).catch(() => {});   // again once the dirt face has loaded
  const m = new THREE.Mesh(new THREE.PlaneGeometry(spot.w * 0.96, spot.h * 0.94), ps1ify(new THREE.MeshLambertMaterial({ map: tex })));
  m.position.set(spot.at[0] * s, spot.at[1] * s, spot.at[2] * s + 0.03);
  m.name = 'site:sign-title';
  return m;
}
