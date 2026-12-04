import WebSocket from 'ws';
import fs from 'fs';
import { siteById, PROTO } from '../shared/piles.js';
// node tools/pacetest.mjs [bots] [seconds] [port] [path to .dev.vars] [--site <id>]. The port defaults to $DEV_PORT, then 8795.
// Bots dial with v=2 and the site (a v1 server ignores both), and dig the site's first pile slot: at the hub that is
// the House-floor spot, where Hakeem stands on a v1 server. What it reports: on a v2 server, the site's pile from the
// admin page's `piles`; on a v1 server (the R0 build, for the migration rehearsal), the legacy arrays for pile 1.
const raw = process.argv.slice(2), si = raw.indexOf('--site'), SITE = si >= 0 ? raw[si + 1] : 'capitol';
const pos = raw.filter((a, i) => !a.startsWith('--') && !(si >= 0 && i === si + 1));
const NB = Number(pos[0] || 1), SECS = Number(pos[1] || 120);
const PORT = Number(pos[2] || process.env.DEV_PORT || 8795), VARS = pos[3] || '.dev.vars';
const site = siteById.get(SITE);
if (!site) { console.error('no such site: ' + SITE); process.exit(2); }
const slot = site.hub ? site.slots[1] : site.slots[0];
const key = fs.readFileSync(VARS, 'utf8').match(/ADMIN_KEY=(.*)/)[1].trim().replace(/^"|"$/g, '');
const admin = async () => (await fetch(`http://localhost:${PORT}/api/admin`, { headers: { authorization: 'Bearer ' + key } })).json();
// the pile being dug, as the admin page describes it: { left, diggers, mul, ahead, prog, need, speed } (null where unknown).
// On a v2 server the admin reply's `piles` rows (worker/world/admin.js pileRows) carry all of them for every pile.
const pileOf = (a) => {
  const v2 = Array.isArray(a.piles) ? a.piles.find((p) => p.site === SITE && !p.archived && p.st !== 13 && Math.hypot((p.x ?? slot.x) - slot.x, (p.z ?? slot.z) - slot.z) < 1) : null;
  if (v2) return { v: 2, id: v2.id ?? v2.w, left: v2.left ?? null, diggers: v2.diggers ?? v2.dg ?? null, mul: v2.shovelMul ?? v2.mul ?? null, ahead: v2.ahead ?? null, prog: v2.progress ?? v2.prog ?? null, need: v2.need ?? null, speed: v2.speed ?? null };
  if (a.v >= 2) return null;   // a v2 server with nothing on that slot (the hub's floor between events)
  return { v: 1, id: 1, left: a.left?.[1] ?? null, diggers: a.diggers?.[1] ?? null, mul: a.shovelMul?.[1] ?? null, ahead: a.ahead?.[1] ?? null, prog: a.giants?.[1]?.progress ?? null };
};
const fx = (v, f) => (typeof v === 'number' ? f(v) : '?');
const bots = [];
for (let i = 0; i < NB; i++) {
  const b = { dug: 0, x: slot.x + (Math.random() - 0.5) * 16, z: slot.z + (Math.random() - 0.5) * 10 };
  const ws = new WebSocket(`ws://localhost:${PORT}/ws?v=${PROTO}&site=${SITE}&name=` + encodeURIComponent('Tired Voter 42') + '&char=Male_Adult_01');
  ws.on('message', (d, bin) => { if (bin) return; const t = d.toString(); if (t === '!') return; const m = JSON.parse(t); if (m.t === 'hi') b.dug = m.dug; if (m.t === 'c') b.dug = m.dug; });
  ws.on('error', () => {});
  b.t = setInterval(() => { if (ws.readyState !== 1) return; b.x += (Math.random() - 0.5) * 3; b.z += (Math.random() - 0.5) * 3; b.x = Math.max(slot.x - 12, Math.min(slot.x + 12, b.x)); b.z = Math.max(slot.z - 8, Math.min(slot.z + 8, b.z)); ws.send(JSON.stringify({ p: [+b.x.toFixed(1), +b.z.toFixed(1), 3.1, 3], d: [[+b.x.toFixed(2), +(b.z - 1.2).toFixed(2), 1]] })); }, 300);
  b.ws = ws; bots.push(b);
}
const a0 = await admin(), p0 = pileOf(a0);
if (!p0) { console.error(`no pile on ${SITE}'s ${site.hub ? 'House-floor' : 'first'} slot (open an event there, or pass --site <id>)`); for (const b of bots) { clearInterval(b.t); b.ws.close(); } setTimeout(() => process.exit(2), 300); }
else {
let last = p0.left, lastProg = p0.prog;
console.log('start', JSON.stringify({ site: SITE, server: p0.v, pile: p0.id, need: p0.need ?? a0.needPerSec, speed: p0.speed ?? a0.speed, ahead: p0.ahead, prog: p0.prog }));
for (let t = 10; t <= SECS; t += 10) {
  await new Promise((r) => setTimeout(r, 10000));
  const p = pileOf(await admin()) || {};
  const lost = typeof p.left === 'number' && typeof last === 'number' ? ((last - p.left) / 10).toFixed(3) + ' m3/s' : typeof p.prog === 'number' && typeof lastProg === 'number' ? ((p.prog - lastProg) * 100).toFixed(4) + '% of pile' : '?';
  console.log(t + 's', 'bot0 dug', bots[0].dug.toFixed(0), 'pile lost', lost, 'diggers', fx(p.diggers, (v) => v.toFixed(2)), 'shovelMul', fx(p.mul, (v) => v.toPrecision(3)), 'ahead', fx(p.ahead, (v) => (v * 100).toFixed(4) + '%'));
  last = p.left; lastProg = p.prog;
}
for (const b of bots) { clearInterval(b.t); b.ws.close(); }
setTimeout(() => process.exit(0), 500);
}
