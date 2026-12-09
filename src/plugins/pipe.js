// THE PIPE: an orange drainage pipe dug up on the Senate-side lawn at the hub. It goes to BANG BANG BALLROOM, the
// ballroom demolition game set at the White House construction site, "an alternate universe version of the same
// place", and the ballroom's own pipe comes back here.
//   Walk into its mouth, or press E / tap TAKE THE PIPE beside it -> the camera dives in, a pixel tunnel, NEXT STOP:
//   THE BALLROOM, your dig is saved, the page goes to <ballroom>?pipe=chuck-and-hakeem.
//   Arriving with ?pipe=ballroom: the usual start screen (a line says where you came from); press Play and you pop
//   out of this pipe.
// Contract and URLs: ./pipe/link.js. Only at the hub (the Capitol); other sites have no pipe.
import * as THREE from 'three';
import './pipe.css';
import { buildPipe, PIPE } from './pipe/prop.js';
import { pipeDest, arrivedFrom, forgetArrival } from './pipe/link.js';

const SPOT = { x: -38, z: 92 };      // the middle of the mouth (west of the placards by the centre walk); the pipe runs west into its pile
const NEAR = 5;
const POP_OUT = -3.8;                // he lands this far out of the mouth (m)
const T_DIVE = 0.9, T_TUNNEL = 1.6, T_WHITE = 0.4;

export function init(game) {
  if (!game.site?.hub || new URLSearchParams(location.search).has('nopipe')) return {};
  const prop = buildPipe(game, SPOT);
  // the walls and the pile are solid; you walk into the middle of the mouth, about a metre and a half
  const W = PIPE.rIn, D = PIPE.len;
  game.solids.push(
    { x0: SPOT.x - D, x1: SPOT.x + 0.05, z0: SPOT.z + 0.85, z1: SPOT.z + 1.35 },
    { x0: SPOT.x - D, x1: SPOT.x + 0.05, z0: SPOT.z - 1.35, z1: SPOT.z - 0.85 },
    { x0: SPOT.x - D, x1: SPOT.x - 1.7, z0: SPOT.z - 1, z1: SPOT.z + 1 },
    { x0: SPOT.x - PIPE.mound.d - 3.4, x1: SPOT.x - PIPE.mound.d + 3.2, z0: SPOT.z - 3.6, z1: SPOT.z + 3.6 },
  );
  void W;

  // ---------------------------------------------------------------- DOM: prompt, tunnel, chyron, white-out
  const hud = document.getElementById('hud') || document.body;
  const prompt = document.createElement('button');
  prompt.id = 'pipe-prompt'; prompt.hidden = true;
  hud.appendChild(prompt);
  let promptKey = '';
  const setPrompt = (k) => {
    if (k === promptKey) return;
    promptKey = k; prompt.hidden = !k;
    const touch = document.body.classList.contains('touch');
    prompt.classList.toggle('tap', touch);
    prompt.innerHTML = k ? `<b>${touch ? 'TAP' : 'E'}</b><span>TAKE THE PIPE<small>TO THE WHITE HOUSE LAWN · THE OTHER DIG</small></span>` : '';
  };
  // a tap acts on pointerup (the canvas eats synthetic clicks on phones)
  prompt.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); });
  prompt.addEventListener('pointerup', (e) => { e.stopPropagation(); e.preventDefault(); go(); });

  const layer = document.createElement('div');
  layer.id = 'pipe-trip'; layer.hidden = true;
  layer.innerHTML = '<canvas width="160" height="100"></canvas><div class="chy"><b>NEXT STOP: THE BALLROOM</b><span>VIA PIPE · THE WHITE HOUSE CONSTRUCTION SITE · LIVE</span></div><div class="white"></div>';
  document.body.appendChild(layer);
  const cv = layer.querySelector('canvas'), cx = cv.getContext('2d');

  const S = { phase: 'idle', t: 0, near: false, from: null, pop: null, saidNo: 0, rest: false };
  const P = () => game.player;
  const open = () => game.started && !game.watching && S.phase === 'idle' && !S.pop && !(P()?.dead > 0) && !document.querySelector('.modal-open');

  function go() {
    if (!open()) return false;
    const p = P();
    S.phase = 'dive'; S.t = 0;
    S.from = { pos: game.camera.position.toArray(), look: p ? [p.pos.x, p.pos.y + 1.4, p.pos.z] : [SPOT.x, 1, SPOT.z] };
    game.testInput = { x: 0, z: 0, run: false, dig: false };
    document.exitPointerLock?.();
    setPrompt('');
    try { game.save?.(); } catch (e) { /* the page still goes */ }
    whoosh(0.5, 1.2);
    return true;
  }

  // E beside the pipe (before the cheer)
  addEventListener('keydown', (e) => {
    if (e.code !== 'KeyE' || e.repeat || !S.near || document.querySelector('.modal-open')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    go();
  }, true);

  // ---------------------------------------------------------------- sound: a filtered-noise whoosh on the game's own context
  function whoosh(gain = 0.6, secs = 1) {
    const ac = game.audio?.ctx, a = game.plugins.audio;
    if (!ac || (a && a.muted)) return;
    try {
      const n = Math.floor(ac.sampleRate * secs), buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      const src = ac.createBufferSource(); src.buffer = buf;
      const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.4;
      const g = ac.createGain(); const t = ac.currentTime;
      f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(2400, t + secs * 0.7);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + secs * 0.35); g.gain.exponentialRampToValueAtTime(0.0001, t + secs);
      src.connect(f).connect(g).connect(ac.destination); src.start(); src.stop(t + secs + 0.05);
    } catch (e) { /* no sound */ }
  }

  // ---------------------------------------------------------------- the tunnel, drawn small and blown up (pixels)
  function drawTunnel(t) {
    const w = cv.width, h = cv.height, ox = w / 2 + Math.sin(t * 5) * 6, oy = h / 2 + 8 + Math.sin(t * 8) * 2;
    cx.fillStyle = '#000'; cx.fillRect(0, 0, w, h);
    const speed = 3 + t * 6, ph = (t * speed) % 1;
    for (let i = 0; i <= 22; i++) {            // near (big) first, the far ones painted over them: bands
      const z = i + 1 - ph;                     // ring distance
      const r = 120 / z;
      const k = Math.max(0, 1 - z / 20);
      const rib = i % 2 === 0;
      cx.fillStyle = rib ? `rgb(${(230 * k) | 0},${(100 * k) | 0},${(20 * k) | 0})` : `rgb(${(120 * k) | 0},${(45 * k) | 0},${(8 * k) | 0})`;
      cx.beginPath();
      for (let s = 0; s <= 10; s++) { const a = (s / 10) * Math.PI * 2 + t * 0.6; const px = ox + Math.cos(a) * r * 1.3, py = oy + Math.sin(a) * r; if (s) cx.lineTo(px, py); else cx.moveTo(px, py); }
      cx.fill();
    }
    const end = Math.min(1, t / T_TUNNEL);
    cx.fillStyle = '#fff6dc';
    cx.beginPath(); cx.arc(ox, oy, 2 + end * end * 40, 0, Math.PI * 2); cx.fill();
  }

  // ---------------------------------------------------------------- arriving from the ballroom
  const from = arrivedFrom();
  if (from) {
    const box = document.querySelector('#start .box');
    if (box) {
      const note = document.createElement('p');
      note.className = 'pipe-note';
      note.textContent = 'You came through the pipe from the White House lawn. Press play and you pop out on Capitol Hill.';
      box.insertBefore(note, box.firstChild);
    }
    const arrive = () => {
      forgetArrival();
      document.querySelector('.pipe-note')?.remove();
      const p = P(); if (!p) return;
      S.pop = { t: 0 };
      S.rest = true;                       // no prompt until he has walked clear of the mouth once
      game.testInput = { x: 0, z: 0, run: false, dig: false };
      // facing out of the mouth (+x); the camera swung 45 degrees off the pipe's axis, or it sits right over the pipe
      // and the ridges fill a portrait screen
      p.yaw = Math.PI / 2; p.camYaw = Math.PI / 2 + 0.78;
      whoosh(0.7, 0.9);
    };
    if (game.started) arrive(); else game.bus.on('start', arrive);
  }

  const L = [0, 0];
  return {
    get state() { return { phase: S.phase, near: S.near, pop: !!S.pop, dest: pipeDest('ballroom') }; },
    go, prop, spot: SPOT,
    update(dt) {
      const p = P();
      // the pop-out: from inside the pipe, up and out over the spill
      if (S.pop && p) {
        S.pop.t += dt;
        const k = Math.min(1, S.pop.t / 0.8), e = k * k * (3 - 2 * k);
        const [x, , z] = prop.toWorld(0, 0, 1.1 + (POP_OUT - 1.1) * e);
        p.pos.set(x, prop.y0 + Math.max(0, Math.sin(Math.min(1, k * 1.08) * Math.PI) * 1.2), z);
        p.vel.set(0, 0, 0); p.vy = 0;
        if (k >= 1) {
          S.pop = null; game.testInput = null;
          game.puff?.(x, prop.y0 + 0.3, z, 18, 2);
          game.shake = Math.max(game.shake || 0, 0.25);
          game.plugins.audio?.play?.('thunk', { x, y: prop.y0, z });
          game.hud?.toast?.('BACK ON CAPITOL HILL\nvia the pipe', 4, 3);
        }
        return;
      }
      if (S.phase === 'idle') {
        if (!p || !game.started) { S.near = false; setPrompt(''); return; }
        prop.toLocal(p.pos.x, p.pos.z, L); const ax = L[0], d = L[1];   // (no garbage per frame)
        S.near = d > -NEAR && d < 1.8 && Math.abs(ax) < 3.6 && Math.hypot(ax, Math.min(0, d)) < NEAR;
        if (S.rest && !S.near) S.rest = false;
        setPrompt(S.near && !S.rest && open() ? 'go' : '');
        if (d > 0.6 && Math.abs(ax) < 0.85 && open()) go();
        return;
      }
      S.t += dt;
      if (S.phase === 'dive') {
        // the camera swoops to the mouth and in; he walks in ahead of it
        const k = Math.min(1, S.t / T_DIVE), e = k * k * (3 - 2 * k);
        const [mx, my, mz] = prop.toWorld(0, PIPE.cy + 0.1, -3.5 + 3.3 * e);   // (stops at the mouth: the pile fills the pipe further in)
        const [lx, ly, lz] = prop.toWorld(0, PIPE.cy - 0.1, 6);
        const f = S.from;
        game.cam = { pos: [f.pos[0] + (mx - f.pos[0]) * e, f.pos[1] + (my - f.pos[1]) * e, f.pos[2] + (mz - f.pos[2]) * e], look: [f.look[0] + (lx - f.look[0]) * e, f.look[1] + (ly - f.look[1]) * e, f.look[2] + (lz - f.look[2]) * e] };
        if (p) { const [x, , z] = prop.toWorld(0, 0, Math.min(3, 0.4 + e * 3)); p.pos.x += (x - p.pos.x) * Math.min(1, dt * 6); p.pos.z += (z - p.pos.z) * Math.min(1, dt * 6); }
        if (k >= 1) { S.phase = 'tunnel'; S.t = 0; layer.hidden = false; whoosh(0.8, 1.4); setTimeout(() => layer.classList.add('chy-on'), 250); }
      } else if (S.phase === 'tunnel') {
        drawTunnel(S.t);
        if (S.t >= T_TUNNEL) { S.phase = 'white'; S.t = 0; layer.classList.add('white-on'); }
      } else if (S.phase === 'white') {
        drawTunnel(T_TUNNEL + S.t);
        if (S.t >= T_WHITE && !S.gone) { S.gone = true; try { game.save?.(); } catch (e) { /* */ } location.assign(pipeDest('ballroom')); }
      }
    },
  };
}

// a page brought back by the back button (bfcache) after a trip: show the game again
addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  const l = document.getElementById('pipe-trip');
  if (l && !l.hidden) location.reload();
});
