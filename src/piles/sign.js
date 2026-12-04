// The sign floating over each pile: its name, how far along it is, and its clock (or why there is none).
// A senator's pile is dug one layer at a time (k-layers): its number and bar are the layer in force, with the layer's
// number and due date and the whole pile's figure in a small row under the bar. Vote piles and the Capitol's deadline
// piles keep the whole pile.
import * as THREE from 'three';
import { CFG } from '../config.js';
import { FONT } from '../ps1.js';
import { ST } from '../../shared/proto.js';
import { pctText } from '../hud.js';
import { isAhead, layerNow, fmtLayer, fmtWhole, fmtDay } from './board.js';

const W = 256, H = 112;

// One sprite per pile (one draw). `top` is the height above the pile's base, at its L, of what it buries.
export function makeSign(x, y, z) {
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const tex = new THREE.CanvasTexture(cv); tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false; tex.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, fog: false }));
  sign.scale.set(36, 36 * H / W, 1); sign.position.set(x, y, z);
  return { sign, cv, tex };
}

// The layer in force on pile i, or null where the sign shows the whole pile (see the top of this file).
export function signLayer(game, i) {
  const p = game.piles?.list[i];
  if (!p || game.status(i) !== 'buried' || game.supercharged(i)) return null;   // out in real life: the whole pile is the job
  return layerNow(p.def, game.piles.reg.row(p.w), game.fields[i]?.progress);
}

const pad = (n) => String(n).padStart(2, '0');
const clockTo = (ms) => { const s = Math.max(0, Math.floor((ms - Date.now()) / 1000)); return `${Math.floor(s / 86400)}d ${pad(Math.floor(s / 3600) % 24)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`; };

// The big line under the bar. OWNER: the wording of LAYER DONE, BURIED, PERMIT PENDING and OUT! DIG! is a placeholder.
// No line here names or guesses at anyone's gender: the name is on the sign already.
export function signText(game, i, gi, L = signLayer(game, i)) {
  const st = game.status(i), bury = gi.cfg.dir === 'bury', code = game.st?.[i];
  if (st === 'dug') return bury ? 'BURIED' : 'DUG OUT';
  if (st === 'lost') return 'TOO LATE';
  if (st === 'closed') return 'PERMIT PENDING';
  if (game.supercharged(i)) return 'OUT! DIG!';
  if (code === ST.rest) return 'LAYER DONE';   // resting until the next layer is due; the clock is on the board
  { const p = game.piles?.list[i]; if (p && isAhead(game.piles.reg.row(p.w), p.def)) return 'DIGGING AHEAD'; }   // OWNER: wording (C6's state)
  if (L && Number.isFinite(L.due) && L.due > 0) return clockTo(L.due);   // the countdown to this layer's date
  return game.clock(i);
}

export function drawSign(game, i, gi) {
  const st = game.status(i), whole = Math.min(100, game.fields[i].progress / CFG.dirt.doneAt * 100), L = signLayer(game, i), text = signText(game, i, gi, L);
  const big = st === 'dug' ? '100%' : L ? fmtLayer(L.prog) : pctText(whole);
  const small = L ? [`LAYER ${L.k + 1}/${L.n} · ${fmtDay(L.due, true)}`, `PILE ${fmtWhole(whole / 100)}`] : null;   // OWNER: wording
  // the last day runs red, the last hour flashes: of a vote's clock, or of the layer in force
  const due = L ? L.due : game.deadlines[i], left = due - Date.now(), hot = st === 'buried' && !game.supercharged(i) && game.st?.[i] !== ST.rest && left < 86400e3, flash = hot && left < 3600e3 && Math.floor(game.time * 2) % 2 === 0;
  const key = text + big + (small ? small.join() : '') + hot + flash + gi.cfg.name;
  if (key === gi.last) return false;
  gi.last = key;
  const c = gi.cv.getContext('2d'), col = st === 'dug' ? '#5fd07a' : st === 'lost' ? '#ff5a4f' : flash ? '#ffffff' : hot ? '#ff5a4f' : '#ffc21a';
  const y = small ? { name: 19, bar: 33, bh: 14, text: 91, max: 26 } : { name: 22, bar: 40, bh: 18, text: 84, max: 30 };
  c.clearRect(0, 0, W, H);
  c.fillStyle = '#14110d'; c.fillRect(0, 0, W, H);
  c.fillStyle = col; c.fillRect(0, 0, W, 4); c.fillRect(0, H - 4, W, 4);
  c.textBaseline = 'middle';
  // the name gets what the percentage leaves (a long name and a 0.00000% both fit on a phone)
  c.font = `bold 16px ${FONT.px}`;
  const room = W - 32 - c.measureText(big).width;
  let np = small ? 22 : 24;
  do { c.font = `${np}px ${FONT.big}`; } while (c.measureText(gi.cfg.name).width > room && (np -= 2) > 10);
  c.fillStyle = '#ead9b0'; c.textAlign = 'left'; c.fillText(gi.cfg.name, 12, y.name);
  c.fillStyle = col; c.font = `bold 16px ${FONT.px}`; c.textAlign = 'right'; c.fillText(big, W - 12, y.name);
  // the bar: hazard stripes for what has been dug away (or heaped on)
  const b0 = y.bar, bh = y.bh;
  c.fillStyle = '#ead9b0'; c.fillRect(10, b0, W - 20, bh);
  c.fillStyle = '#3a2a18'; c.fillRect(12, b0 + 2, W - 24, bh - 4);
  const share = st === 'dug' ? 1 : L ? L.prog : whole / 100, fill = Math.round((W - 24) * Math.max(0, Math.min(1, share)));
  if (fill > 0) {
    c.save(); c.beginPath(); c.rect(12, b0 + 2, Math.max(2, fill), bh - 4); c.clip();
    c.fillStyle = col; c.fillRect(12, b0 + 2, W, bh - 4);
    c.fillStyle = '#14110d'; for (let x = 0; x < W + 20; x += 12) { c.beginPath(); c.moveTo(x, b0 + 2); c.lineTo(x + 5, b0 + 2); c.lineTo(x - 7, b0 + bh - 2); c.lineTo(x - 12, b0 + bh - 2); c.fill(); }
    c.restore();
  }
  if (small) {   // the layer and its date on the left, the whole pile on the right
    let sp = 15;
    do { c.font = `bold ${sp}px ${FONT.px}`; } while (c.measureText(small[0]).width + c.measureText(small[1]).width > W - 34 && --sp > 10);
    if (sp <= 10) { small[0] = small[0].replace('LAYER ', 'L'); sp = 12; c.font = `bold ${sp}px ${FONT.px}`; }
    c.fillStyle = '#ead9b0';
    c.textAlign = 'left'; c.fillText(small[0], 12, b0 + bh + 13);
    c.textAlign = 'right'; c.fillText(small[1], W - 12, b0 + bh + 13);
  }
  let px = y.max;
  if (text) {
    do { c.font = `bold ${px}px ${FONT.px}`; } while (c.measureText(text).width > W - 16 && (px -= 2) > 14);
    c.fillStyle = col; c.textAlign = 'center'; c.fillText(text, W / 2, y.text);
  }
  gi.tex.needsUpdate = true;
  return true;
}
