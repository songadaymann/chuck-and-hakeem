// The sign floating over each pile: its name, how far along it is, and its clock (or why there is none).
import * as THREE from 'three';
import { CFG } from '../config.js';
import { FONT } from '../ps1.js';
import { ST } from '../../shared/proto.js';
import { pctText } from '../hud.js';
import { isAhead } from './board.js';

const W = 256, H = 96;

// One sprite per pile (one draw). `top` is the height above the pile's base, at its L, of what it buries.
export function makeSign(x, y, z) {
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const tex = new THREE.CanvasTexture(cv); tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false; tex.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, fog: false }));
  sign.scale.set(36, 13.5, 1); sign.position.set(x, y, z);
  return { sign, cv, tex };
}

// The big line under the bar. OWNER: the wording of LAYER DONE, BURIED and PERMIT PENDING is a placeholder.
export function signText(game, i, gi) {
  const st = game.status(i), bury = gi.cfg.dir === 'bury', code = game.st?.[i];
  if (st === 'dug') return bury ? 'BURIED' : 'DUG OUT';
  if (st === 'lost') return 'TOO LATE';
  if (st === 'closed') return 'PERMIT PENDING';
  if (game.supercharged(i)) return "HE'S OUT! DIG!";
  if (code === ST.rest) return 'LAYER DONE';   // resting until the next layer is due; the clock is on his board
  { const p = game.piles?.list[i]; if (p && isAhead(game.piles.reg.row(p.w), p.def)) return 'DIGGING AHEAD'; }   // OWNER: wording (C6's state)
  return game.clock(i);
}

export function drawSign(game, i, gi) {
  const st = game.status(i), pct = Math.min(100, game.fields[i].progress / CFG.dirt.doneAt * 100), text = signText(game, i, gi);
  // the last day runs red, the last hour flashes
  const left = game.deadlines[i] - Date.now(), hot = st === 'buried' && !game.supercharged(i) && game.st?.[i] !== ST.rest && left < 86400e3, flash = hot && left < 3600e3 && Math.floor(game.time * 2) % 2 === 0;
  const key = text + pctText(pct) + hot + flash + gi.cfg.name;
  if (key === gi.last) return false;
  gi.last = key;
  const c = gi.cv.getContext('2d'), col = st === 'dug' ? '#5fd07a' : st === 'lost' ? '#ff5a4f' : flash ? '#ffffff' : hot ? '#ff5a4f' : '#ffc21a';
  c.clearRect(0, 0, W, H);
  c.fillStyle = '#14110d'; c.fillRect(0, 0, W, H);
  c.fillStyle = col; c.fillRect(0, 0, W, 4); c.fillRect(0, H - 4, W, 4);
  c.textBaseline = 'middle';
  // the name gets what the percentage leaves (a long name and a 0.000000% both fit on a phone)
  c.font = `bold 16px ${FONT.px}`;
  const room = W - 32 - c.measureText(st === 'dug' ? '100%' : pctText(pct)).width;
  let np = 24;
  do { c.font = `${np}px ${FONT.big}`; } while (c.measureText(gi.cfg.name).width > room && (np -= 2) > 10);
  c.fillStyle = '#ead9b0'; c.textAlign = 'left'; c.fillText(gi.cfg.name, 12, 20);
  c.fillStyle = col; c.font = `bold 16px ${FONT.px}`; c.textAlign = 'right'; c.fillText(st === 'dug' ? '100%' : pctText(pct), W - 12, 20);
  // the bar: hazard stripes for what has been dug away (or heaped on)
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
  if (text) {
    do { c.font = `bold ${px}px ${FONT.px}`; } while (c.measureText(text).width > W - 16 && (px -= 2) > 14);
    c.fillStyle = col; c.textAlign = 'center'; c.fillText(text, W / 2, 72);
  }
  gi.tex.needsUpdate = true;
  return true;
}
