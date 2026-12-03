// Prints the live pacing numbers from the private control endpoint.  node tools/livecheck.mjs
// DEV_PORT=8795 node tools/livecheck.mjs asks the local server (wrangler dev on that port) instead.
// It reads a v2 World (the expansion: sites, piles, events, voice) and a v1 World (the R0 build) alike, prints one
// JSON line, and exits 1 if the answer is not the game's (or the status page fails the uptime check's test).
import fs from 'fs';
const key = fs.readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8').match(/ADMIN_KEY=(.*)/)[1].trim().replace(/^"|"$/g, '');
const base = process.env.DEV_PORT ? `http://localhost:${process.env.DEV_PORT}` : 'https://dig-them-out.novox-robot.workers.dev';
const res = await fetch(base + '/api/admin', { headers: { authorization: 'Bearer ' + key } });
if (!res.ok) { console.error(`admin answered ${res.status}`); process.exit(1); }
const d = await res.json();
const st = await (await fetch(base + '/api/status')).json();
const p3 = (v) => (typeof v === 'number' ? +v.toPrecision(3) : null);
// the uptime check (.github/workflows/uptime.yml), its first jq line in JS
const uptimeOk = ((st.v ?? 1) >= 2 && Array.isArray(st.piles)) || st.giants?.length === 2;
const out = { server: d.v ?? 1, target: d.control?.target, codeDefault: d.defaults?.target, setByHand: d.setByHand?.target ?? null, online: d.online, rooms: d.rooms,
  maxPlayers: d.control?.maxPlayers, perIp: d.control?.perIp, everDug: d.tot, calls: d.calls, moundsOpen: d.moundsOpen, limited: d.limited, uptimeOk };
if ((d.v ?? 1) >= 2) {
  Object.assign(out, {
    openMax: d.openMax, sites: (d.sites || []).filter((r) => r[1] !== 'sealed').map((r) => `${r[0]}:${r[1]}:${r[2]}`),
    convoy: d.convoy ? `${d.convoy.to} ${d.convoy.miles}/${d.convoy.need}${d.convoy.parked ? ' parked' : ''}` : null,
    piles: (d.piles || []).map((p) => ({ id: p.id, st: p.state, prog: +(p.progress * 100).toFixed(3), left: Math.round(p.left), dg: p.diggers, shovel: p3(p.shovelMul), ahead: p3(p.ahead) })),
    events: (d.adminEvents || []).map((e) => `${e.w}:${e.state}`), voice: d.voiceAdmin ? `${d.voiceAdmin.on ? 'on' : 'off'}${d.voiceAdmin.why ? ' (' + d.voiceAdmin.why + ')' : ''}` : null,
    season: d.season ? `${d.season.name}${d.season.over ? ' over' : ''}` : null, states: (d.states || []).slice(0, 5),
  });
} else Object.assign(out, { shovelBite: (d.shovelMul || []).map(p3), dug: (d.giants || []).map((g) => g.progress), onEachPile: d.dg });
console.log(JSON.stringify(out));
const good = uptimeOk && typeof d.online === 'number' && d.control && ((d.v ?? 1) < 2 || (Array.isArray(d.piles) && d.piles.every((p) => typeof p.left === 'number' && typeof p.progress === 'number')));
process.exit(good ? 0 : 1);
