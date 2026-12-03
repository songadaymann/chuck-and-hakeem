// Live tuning (shared/tunables.js) end to end, on a local server only. Two phases, with a server restart between them:
//   E2E_BASE=http://127.0.0.1:8795 node tools/e2e/tune.mjs set     read admin, set quotaQ and crewMost, see them in the
//                                                                   admin read and in a player's `hi`; a bad value is
//                                                                   refused whole; the voice kill switch answers
//   (stop the server, start it again on the same --persist-to folder)
//   E2E_BASE=http://127.0.0.1:8795 node tools/e2e/tune.mjs after   the overrides are still there (admin read and `hi`),
//                                                                   then everything is put back to default
import WebSocket from 'ws';
import { PROTO } from '../../shared/proto.js';
import { WS, KEY, admin, check, done } from './lib.mjs';

const phase = process.argv[2] || 'set';
const WANT = { quotaQ: 0.0016, crewMost: 30 };

// One player joins the NY site and reports the `hi` it was sent, plus the tuning it holds `stay` ms later (`last`):
// a room that sat idle answers `hi` from its last sync and sends the new numbers in a `w` within about a second.
function hello(stay = 0) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`${WS}/ws?v=${PROTO}&site=ny&name=${encodeURIComponent('Tired Voter 42')}&char=Male_Adult_01`, { headers: { authorization: 'Bearer ' + KEY } });
    let hi = null;
    const end = () => { try { ws.close(); } catch (e) { /* gone */ } resolve(hi); };
    const t = setTimeout(end, 20000);
    ws.on('message', (d, bin) => {
      if (bin) return;
      const s = d.toString();
      if (s === '!') return;
      const m = JSON.parse(s);
      if (m.t === 'hi') { hi = { ...m, last: m.tune }; clearTimeout(t); setTimeout(end, stay); }
      if (m.t === 'w' && hi && m.tune) hi.last = m.tune;
    });
    ws.on('error', () => { clearTimeout(t); resolve(null); });
  });
}
const row = (d, k) => (d.tuning?.rows || []).find((r) => r.k === k);

if (phase === 'set') {
  let d = await admin();
  check('admin read has the tuning table', Array.isArray(d.tuning?.rows) && d.tuning.rows.length > 50, { rows: d.tuning?.rows?.length, tune: d.tuning?.tune });
  const q0 = row(d, 'quotaQ')?.def;
  check('quotaQ starts at its default', row(d, 'quotaQ')?.value === q0 && !row(d, 'quotaQ')?.set, row(d, 'quotaQ'));
  d = await admin({ tune: WANT });
  check('the change is applied', d.applied?.includes('tune'), { applied: d.applied, errors: d.tuning?.errors });
  check('admin read shows it, marked as set, with the default beside it', row(d, 'quotaQ')?.value === 0.0016 && row(d, 'quotaQ')?.set && row(d, 'quotaQ')?.def === q0 && row(d, 'crewMost')?.value === 30, [row(d, 'quotaQ'), row(d, 'crewMost')]);
  check('the audit trail has it', (d.news || []).some((n) => n[1] === 'tune' && n[2] === 'quotaQ=0.0016'), (d.news || []).filter((n) => n[1] === 'tune'));
  const ny = (d.piles || []).find((p) => p.id === 'schumer-ny');
  check('a quota pile uses the new q at once', ny && Math.abs(ny.q - 0.0016) < 1e-9, ny && { q: ny.q, mode: ny.mode });
  const hi = await hello();
  check('a player\'s first message carries it', hi && hi.tune && hi.tune.quotaQ === 0.0016 && hi.tune.crewMost === 30, hi && hi.tune);
  d = await admin({ tune: { quotaQ: 5, homeMul: 2 } });
  check('a bad value is refused whole', !d.applied?.includes('tune') && d.tuning?.tune?.homeMul === undefined && d.tuning?.tune?.quotaQ === 0.0016, { applied: d.applied, errors: d.tuning?.errors });
  const was = d.voiceAdmin?.cfg?.on;
  d = await admin({ voice: { on: false } });
  check('the voice kill switch answers on the admin API', d.applied?.includes('voice') && d.voiceAdmin?.on === false && d.voiceAdmin?.cfg?.on === false, { applied: d.applied, on: d.voiceAdmin?.on, why: d.voiceAdmin?.why, was });
  d = await admin({ voice: { blockMax: 150 } });
  check('a voice number from the Tuning list saves through the voice settings', row(d, 'blockMax')?.value === 150 && row(d, 'blockMax')?.set, row(d, 'blockMax'));
  done();
} else {
  let d = await admin();
  check('after the restart the overrides are still stored', d.tuning?.tune?.quotaQ === 0.0016 && d.tuning?.tune?.crewMost === 30, d.tuning?.tune);
  check('and in force', row(d, 'quotaQ')?.value === 0.0016 && row(d, 'crewMost')?.value === 30, [row(d, 'quotaQ')?.value, row(d, 'crewMost')?.value]);
  const hi = await hello();
  check('a player joining after the restart is sent them', hi && hi.tune?.quotaQ === 0.0016, hi && hi.tune);
  d = await admin({ tune: null, voice: { blockMax: null } });
  check('everything back to default', d.applied?.includes('tune') && Object.keys(d.tuning?.tune || {}).length === 0 && row(d, 'quotaQ')?.value === row(d, 'quotaQ')?.def && !row(d, 'blockMax')?.set, d.tuning?.tune);
  const hi2 = await hello(3000);
  check('players then hold no overrides (in hi, or the w that follows within a second or two)', hi2 && hi2.last && Object.keys(hi2.last).length === 0, hi2 && { hi: hi2.tune, last: hi2.last });
  done();
}
