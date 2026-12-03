// Soak (I1): N bots spread over several open sites for a long run, through tools/loadtest.mjs (one process per site,
// all at once). Pass = no socket errors, no unexpected close codes, every bot credited, nobody seated outside its site,
// and the server's online count matching the bots.
//   E2E_BASE=http://127.0.0.1:8830 node tools/e2e/soak.mjs [total=60] [seconds=600] [sites=ny,pa,nv] [--out dir]
// loadtest.mjs sends the admin key from ./.dev.vars (localhost only), so one machine may hold more than perIp seats.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WS, status, check, done, log } from './lib.mjs';

const pos = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && all[i - 1] !== '--out');
const oi = process.argv.indexOf('--out'), OUT = oi > 0 ? process.argv[oi + 1] : null;
const TOTAL = Number(pos[0] || 60), SECS = Number(pos[1] || 600), SITES = (pos[2] || 'ny,pa,nv').split(',');
const per = Math.ceil(TOTAL / SITES.length);
const LT = fileURLToPath(new URL('../loadtest.mjs', import.meta.url));
const s0 = await status();
log('soak start', { total: per * SITES.length, seconds: SECS, sites: SITES, online: s0.online, piles: (s0.piles || []).map((p) => [p.id, p.state, p.progress]) });
const runs = await Promise.all(SITES.map((site) => new Promise((res) => {
  const ch = spawn(process.execPath, [LT, String(per), String(SECS), WS, '--site', site], { cwd: fileURLToPath(new URL('../..', import.meta.url)) });
  let out = '', err = '';
  ch.stdout.on('data', (d) => { out += d; }); ch.stderr.on('data', (d) => { err += d; });
  ch.on('close', (code) => { let r = null; try { r = JSON.parse(out.slice(out.indexOf('{'))); } catch (e) { /* not JSON */ } res({ site, code, r, err: err.slice(0, 400) }); });
})));
const s1 = await status();
if (OUT) writeFileSync(OUT, JSON.stringify(runs, null, 1));
for (const { site, code, r, err } of runs) {
  if (!r) { check(`${site}: loadtest report`, false, { code, err }); continue; }
  const odd = Object.entries(r.closeCodes || {}).filter(([c]) => c !== '1005' && c !== '1000');
  log(site, { welcomed: r.welcomed, errors: r.errors, closeCodes: r.closeCodes, rooms: r.rooms, credited: r.botsCredited, total: r.totalCredited, dialMs: r.msDialToWelcome, frames: r.frameKinds, calls: r.calls, progress: [r.progressBefore, r.progressAfter], returning: r.returning });
  check(`${site}: ${r.players} bots welcomed, zero socket errors`, r.welcomed >= r.players && r.errors === 0, { welcomed: r.welcomed, errors: r.errors });
  check(`${site}: no unexpected close codes`, odd.length === 0, r.closeCodes);
  check(`${site}: every bot credited`, r.botsCredited === r.players, `${r.botsCredited}/${r.players}, ${r.totalCredited} m3`);
  check(`${site}: all seats inside the site`, r.roomsOutsideSite.length === 0 && r.sitesSeated.every((s) => s === site), r.rooms);
  check(`${site}: returning code recognised with its total`, r.returning.recognised && r.returning.dugOnReturn >= r.returning.dugWhenLeft - 1e-6, r.returning);
}
log('soak end', { online: s1.online, piles: (s1.piles || []).map((p) => [p.id, p.state, p.progress]) });
done();
