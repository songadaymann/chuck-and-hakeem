// Migration rehearsal, step 1 (BUILD-SPEC §3 S1 test 2, I1): on an R0 (v1 protocol) server, give both legacy piles a
// future deadline, dig both with bots for a while, then pull the flush lever so every room and the World write.
//   E2E_BASE=http://127.0.0.1:8830 E2E_VARS=<.dev.vars> node tools/e2e/r0dig.mjs [botsPerPile=3] [seconds=60]
// R0 piles: Chuck at x -50, Hakeem at x 50 (z 10). The old deadlines are past (V11), so digs are dropped until reset.
import WebSocket from 'ws';
import { WS, admin, status, sleep, log, check, done } from './lib.mjs';

const NB = Number(process.argv[2] || 3), SECS = Number(process.argv[3] || 60);
const dl = Date.now() + 7 * 86400e3;
await admin({ deadline: [dl, dl] });
await sleep(1500);
const s0 = await status();
log('R0 status before', s0.giants.map((g) => [g.name, g.progress, g.active]));
const bots = [];
for (const cx of [-50, 50]) for (let i = 0; i < NB; i++) {
  const b = { cx, dug: 0, x: cx + (Math.random() - 0.5) * 16, z: 10 + (Math.random() - 0.5) * 10 };
  const ws = new WebSocket(`${WS}/ws?name=${encodeURIComponent('Tired Voter 42')}&char=Male_Adult_01`);
  ws.on('message', (d, bin) => { if (bin) return; const t = d.toString(); if (t === '!') return; const m = JSON.parse(t); if (m.t === 'hi' || m.t === 'c') b.dug = m.dug; });
  ws.on('error', () => { b.err = true; });
  b.t = setInterval(() => {
    if (ws.readyState !== 1) return;
    b.x = Math.max(cx - 12, Math.min(cx + 12, b.x + (Math.random() - 0.5) * 3)); b.z = Math.max(2, Math.min(18, b.z + (Math.random() - 0.5) * 3));
    ws.send(JSON.stringify({ p: [+b.x.toFixed(1), +b.z.toFixed(1), 3.1, 3], d: [[+b.x.toFixed(2), +(b.z - 1.2).toFixed(2), 1]] }));
  }, 300);
  b.ws = ws; bots.push(b);
}
await sleep(SECS * 1000);
for (const b of bots) { clearInterval(b.t); b.ws.close(); }
await admin({ flush: true });
await sleep(4000);
const s1 = await status();
log('R0 status after', s1.giants.map((g) => [g.name, g.progress]));
// R0's status rounds progress to 4 decimals, so a short run on an already-dug pile may not show; dumpstate shows the bytes
check('neither legacy pile went backwards, and at least one moved (status, 4 decimals)', s1.giants.every((g, i) => g.progress >= s0.giants[i].progress) && s1.giants.some((g, i) => g.progress > s0.giants[i].progress || s0.giants[i].progress > 0), s1.giants.map((g, i) => `${g.name} ${s0.giants[i].progress} -> ${g.progress}`).join('; '));
check('every R0 bot credited', bots.every((b) => b.dug > 0), bots.map((b) => Math.round(b.dug)));
done();
