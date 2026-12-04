// Floor event (I1): the admin makes a small vote event on a hub floor slot, approves and opens it, and bots at the
// Capitol dig it out before its deadline. Pass = the event ends `won` (not lost or ducked), the result reaches the
// hub's rooms (`res`), and /api/event/<w> answers with it.
//   E2E_BASE=http://127.0.0.1:8830 E2E_VARS=.dev.vars node tools/e2e/event.mjs [bots=12] [minutes to deadline=12] [slot=0]
import WebSocket from 'ws';
import { siteById, PROTO } from '../../shared/piles.js';
import { BASE, WS, KEY, admin, sleep, log, check, done } from './lib.mjs';

const NB = Number(process.argv[2] || 12), MIN = Number(process.argv[3] || 12), SLOT = Number(process.argv[4] || 0);
const slot = siteById.get('capitol').slots[SLOT];
const deadline = Date.now() + MIN * 60e3;
const before = new Set(((await admin()).adminEvents || []).map((e) => e.w));
await admin({ event: { op: 'create', title: 'E2E TEST BILL', prop: 'gavel', slot: SLOT, dir: 'dig', deadline, size: 0.3, buzz: 50, src: [{ url: 'https://example.org/e2e', label: 'test' }] } });
let ev = ((await admin()).adminEvents || []).find((e) => !before.has(e.w));
if (!check('draft created', ev && ev.state === 'draft', ev && { w: ev.w, state: ev.state })) done();
await admin({ event: { op: 'approve', w: ev.w } });
await sleep(1500);
ev = (await admin()).adminEvents.find((e) => e.w === ev.w);
if (ev.state !== 'open') { await admin({ event: { op: 'open', w: ev.w } }); await sleep(1500); ev = (await admin()).adminEvents.find((e) => e.w === ev.w); }
check('approved and open on the floor slot', ev.state === 'open', { w: ev.w, state: ev.state, slot: ev.slot, size: ev.size });

// bots at the hub that dig where the dirt is, as people do: they keep the event pile's cells from the binary frames
// (11 = full snapshot, 12 = changed cells, as cm of dirt per cell) and walk to a cell that still has dirt.
// (Wave 4 found that bots wandering at random leave the last 5-10% of a pile in places nobody reaches, and lose.)
const pile = { def: null, cm: null };
function geo(def) { const L = def.L ?? Math.cbrt(def.size ?? 1), size = 64 * L, n = def.cells ?? Math.round(47 * L) + 1; return { n, cell: size / (n - 1), x0: (def.x ?? slot.x) - size / 2, z0: (def.z ?? slot.z) - size / 2 }; }
function target(b) {
  if (!pile.cm || !pile.g) return null;
  const { n, cell, x0, z0 } = pile.g;
  let best = null, bs = -1;
  for (let k = 0; k < 24; k++) {
    const i = 1 + Math.floor(Math.random() * (n - 2)), j = 1 + Math.floor(Math.random() * (n - 2)), c = pile.cm[j * n + i];
    if (c < 5) continue;
    const x = x0 + i * cell, z = z0 + j * cell, s = c - 3 * Math.hypot(x - b.x, z - b.z);
    if (s > bs) { bs = s; best = [x, z]; }
  }
  return best;
}
const bots = [], res = [];
for (let i = 0; i < NB; i++) {
  const b = { dug: 0, x: slot.x + (Math.random() - 0.5) * 30, z: slot.z + (Math.random() - 0.5) * 30, tgt: null };
  const ws = new WebSocket(`${WS}/ws?v=${PROTO}&site=capitol&name=${encodeURIComponent('Tired Voter 42')}&char=Male_Adult_01`, { headers: { authorization: 'Bearer ' + KEY } });
  ws.binaryType = 'arraybuffer';
  ws.on('message', (d, bin) => {
    if (bin) {
      const a = new Uint16Array(d);
      if (a[1] !== ev.w) return;
      if (a[0] === 11 && pile.def) { pile.cm = a.slice(3); }
      else if (a[0] === 12 && pile.cm) for (let k = 2; k + 1 < a.length; k += 2) pile.cm[a[k]] = a[k + 1];
      return;
    }
    const t = d.toString(); if (t === '!') return; const m = JSON.parse(t);
    if (m.t === 'hi') { b.dug = m.dug; b.room = m.room; const def = (m.piles || []).find((p) => p.w === ev.w); if (def && !pile.def) { pile.def = def; pile.g = geo(def); } }
    if (m.t === 'c') b.dug = m.dug;
    if (m.t === 'w' && Array.isArray(m.res) && m.res.length) res.push(...m.res);
  });
  ws.on('error', () => { b.err = true; });
  b.t = setInterval(() => {
    if (ws.readyState !== 1) return;
    if (!b.tgt || Math.random() < 0.15) b.tgt = target(b) || [slot.x + (Math.random() - 0.5) * 30, slot.z + (Math.random() - 0.5) * 30];
    const dx = b.tgt[0] - b.x, dz = b.tgt[1] - b.z, dd = Math.hypot(dx, dz), step = Math.min(dd, 3);
    if (dd > 0.01) { b.x += dx / dd * step; b.z += dz / dd * step; }
    ws.send(JSON.stringify({ p: [+b.x.toFixed(1), +b.z.toFixed(1), 3.1, 3], d: [[+b.tgt[0].toFixed(2), +b.tgt[1].toFixed(2), 1]] }));
  }, 400);
  b.ws = ws; bots.push(b);
}
const t0 = Date.now();
while (Date.now() < deadline + 30e3) {
  await sleep(10e3);
  ev = (await admin()).adminEvents.find((e) => e.w === ev.w);
  log(`${Math.round((Date.now() - t0) / 1000)}s`, { state: ev.state, progress: ev.progress, bots: bots.filter((b) => b.room).length, dug: Math.round(bots.reduce((s, b) => s + b.dug, 0)) });
  if (ev.state !== 'open') break;
}
await sleep(3000);
for (const b of bots) { clearInterval(b.t); b.ws.close(); }
const pub = await fetch(`${BASE}/api/event/${ev.w}`).then((r) => r.json()).catch(() => null);
check('event won before its deadline', ev.state === 'won' && (ev.resolvedAt || Date.now()) < deadline, { state: ev.state, result: ev.result, minutes: +((Date.now() - t0) / 60e3).toFixed(1) });
check('result announced to the hub rooms (res)', res.some((r) => r[0] === ev.w), res.slice(0, 3));
check('/api/event/<w> answers with the same result', pub && pub.result === ev.result, pub && { w: pub.w, result: pub.result, state: pub.state });
check('the bots learned the pile from hi and the cell frames', !!(pile.def && pile.cm), { def: !!pile.def, cells: pile.cm?.length });
check('every event bot credited', bots.every((b) => b.dug > 0), bots.map((b) => Math.round(b.dug)));
done();
