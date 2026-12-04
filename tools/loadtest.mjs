// Simulated players against a running server (protocol v2: every bot dials /ws?v=2&site=<site>).
//   node tools/loadtest.mjs [players] [seconds] [ws://host] [--site <id>] [--storm] [--nodig] [--calls] [--nokey] [--gate] [--watch]
// --site   which site the bots ask for (default capitol); they dig at its first pile slot and hit its own mounds.
//          The report says which rooms they were seated in and whether any landed outside the site.
// --gate   also open one socket without v: it should be closed 4426 and leave the admin room count unchanged (needs the key)
// --watch  also open one watch=1 socket: it should see the room and leave `online` unchanged (needs the key)
// --storm  after the run, hang up every bot at once, redial them all 2 s later (retrying with a browser's back-off)
//          and report how many were turned away and how long it took until everyone was back in
// --nodig  positions only: for a run against the live game, where digging would move the real piles and mounds
// --calls  also log phone calls to Congress. Always on against localhost; elsewhere they would add to the real count
// --nokey  do not send the admin key. By default the key in .dev.vars goes along as a header (never in the URL), so
//          the server lets one machine past its per-network cap. It is only ever sent to localhost or over wss.
import WebSocket from 'ws';
import fs from 'fs';
import { CFG } from '../shared/config.js';
import { siteById, PROTO } from '../shared/piles.js';
import { PLAYER, FRAME } from '../shared/proto.js';
import { siteSpots } from '../worker/room/msgs.js';

const raw = process.argv.slice(2), opt = (k) => { const i = raw.indexOf('--' + k); return i >= 0 && raw[i + 1] && !raw[i + 1].startsWith('--') ? raw[i + 1] : null; };
const args = raw.filter((a, i) => !(raw[i - 1] === '--site')), flag = (k) => args.includes('--' + k), pos = args.filter((a) => !a.startsWith('--'));
const N = Number(pos[0] || 200), SECS = Number(pos[1] || 20), BASE = pos[2] || `ws://localhost:${process.env.DEV_PORT || 8795}`;
const SITE = opt('site') || 'capitol', SLOT = siteById.get(SITE)?.slots?.[0];
if (!SLOT) { console.error('no such site: ' + SITE); process.exit(2); }
const http = BASE.replace(/^ws/, 'http'), LOCAL = /^ws:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(BASE);
const DIG = !flag('nodig'), CALLS = DIG && (LOCAL || flag('calls')), MOUNDS = siteSpots(SITE), WARM = CFG.tools[1].need;
let KEY = '';
if (!flag('nokey') && (LOCAL || BASE.startsWith('wss:'))) try { KEY = fs.readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8').match(/ADMIN_KEY=(.*)/)[1].trim().replace(/^"|"$/g, ''); } catch (e) { /* no key: the cap applies */ }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (a, p) => (a.length ? Math.round([...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))]) : null);
const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };
const status = async () => (await fetch(http + '/api/status')).json();
const admin = async () => (KEY ? (await fetch(http + '/api/admin', { headers: { authorization: 'Bearer ' + KEY } })).json() : null);
// this site's piles in /api/status (v2 `piles`), else the legacy pair (a v1 server)
const progressOf = (s) => (Array.isArray(s.piles) ? s.piles.filter((p) => !p.site || p.site === SITE).map((p) => [p.id ?? p.w, p.progress ?? p.prog ?? null]) : (s.giants || []).map((g) => g.progress));
const stat = { open: 0, errors: 0, hi: 0, posMsgs: 0, cellFrames: 0, cellBytes: 0, credits: 0, sent: 0, rooms: new Set(), maxSeen: 0, sites: new Set(), kinds: {},
  codes: {}, dialToHi: [], openToHi: [], pings: 0, pongs: 0, wideFlags: 0, tierNews: 0, warmAsked: 0, warmGiven: 0, callsSent: 0, joinTuples: [], v: new Set(), roomCount: {} };
const bots = [];
const before = await status();

// Open (or reopen) a bot's connection. b.onhi / b.onclose let the storm watch what becomes of it.
function dial(b) {
  const q = new URLSearchParams({ v: String(PROTO), site: SITE, name: 'Tired Voter 42', char: 'Male_Adult_01' });
  if (b.code) q.set('code', b.code); else if (b.warm) { q.set('warm', String(b.warm)); stat.warmAsked++; }
  const ws = b.ws = new WebSocket(`${BASE}/ws?${q}`, KEY ? { headers: { authorization: 'Bearer ' + KEY } } : undefined), dialAt = performance.now();
  let openAt = 0;
  b.hangup = false; b.in = false;
  ws.binaryType = 'arraybuffer';
  ws.on('open', () => { stat.open++; openAt = performance.now(); });
  ws.on('error', () => { stat.errors++; });
  ws.on('close', (code) => { if (b.ws !== ws) return; b.in = false; if (!b.hangup) bump(stat.codes, code); b.onclose?.(code); });
  ws.on('message', (data, isBinary) => {
    if (isBinary) { const k = new Uint16Array(data.slice(0, 2))[0]; stat.cellFrames++; stat.cellBytes += data.byteLength; bump(stat.kinds, k); if (k === FRAME.full) b.snap++; return; }
    const text = data.toString();
    if (text === '!') { stat.pongs++; return; }
    const m = JSON.parse(text);
    if (m.t === 'hi') {
      const now = performance.now();
      stat.hi++; stat.dialToHi.push(now - dialAt); stat.openToHi.push(now - openAt);
      if (!b.code && b.warm && m.dug === WARM) stat.warmGiven++;
      b.in = true; b.code = m.code; b.dug = m.dug; b.known = m.known; b.hp = m.mounds; b.world = m; b.room = m.room;
      stat.rooms.add(m.room); stat.sites.add(m.site); stat.v.add(m.v); bump(stat.roomCount, m.room);
      for (const p of m.players) b.seen.add(p[0]);
      b.onhi?.();
    } else if (m.t === 'p') { stat.posMsgs++; for (const p of m.ps) { if (p[4] > 15) stat.wideFlags++; if (p[5] > 0) stat.tierNews++; } }
    else if (m.t === 'j') { b.seen.add(m.p[0]); if (stat.joinTuples.length < 5) stat.joinTuples.push(m.p); if (b.watchJ) b.watchJ(m); }
    else if (m.t === 'c') { stat.credits++; b.dug = m.dug; }
    else if (m.t === 'w') { b.hp = m.mounds; b.world = m; }
    stat.maxSeen = Math.max(stat.maxSeen, b.seen.size);
  });
}

// One in twenty batters an open lobby mound instead of the pile, one in ten arrives with a warm-up to keep (it asks for
// more than the first tool costs and should be given exactly that much, so it shows up holding a pickaxe), one in
// twenty-five logs phone calls (eight, of which the server should accept six), and everyone asks '?' every five seconds.
function bot(i, code) {
  const b = { i, code, dug: 0, seen: new Set(), x: SLOT.x + (Math.random() - 0.5) * 30, z: SLOT.z + 20 + Math.random() * 10, snap: 0, n: 0, calls: 0,
    warm: !code && i % 10 === 3 ? WARM + 150 : 0, hitter: DIG && i % 20 === 7, caller: CALLS && i % 25 === 4 };
  dial(b);
  b.t = setInterval(() => {
    const ws = b.ws;
    if (ws.readyState !== 1 || !b.in) return;
    if (++b.n % 10 === 0) { ws.send('?'); stat.pings++; }
    const mi = b.hitter && b.hp ? b.hp.findIndex((h) => h > 0) : -1, m = {};
    if (mi >= 0) { b.x = MOUNDS[mi].x + 3; b.z = MOUNDS[mi].z + 3; m.h = [mi]; b.hits = (b.hits || 0) + 1; }
    else { b.x += (Math.random() - 0.5) * 2; b.z += (Math.random() - 0.5) * 2; if (DIG) m.d = [[+b.x.toFixed(2), +(b.z - 1.2).toFixed(2), 1]]; }
    // the flags: moving and digging, a lobby effect (bits 4-6) on some, a cheer (bit 7) now and then, and on a call (bit 9)
    m.p = [+b.x.toFixed(1), +b.z.toFixed(1), 3.1, 3 | (i % 4 === 0 ? ((i % 6) + 1) << 4 : 0) | (b.n % 16 === 0 ? 128 : 0) | (b.caller ? 512 : 0)];
    // calls name an office: at most one per office per day and three per player per day count (worker/room/calls.js)
    if (b.caller && b.calls < 8 && b.n % 2 === 0) { m.c = 'office-' + (b.calls % 4); b.calls++; stat.callsSent++; }
    ws.send(JSON.stringify(m));
    stat.sent++;
  }, 500);
  return b;
}

// The 4426 gate: a socket without v is closed before it is seated, so the admin room count does not move.
async function gateCheck() {
  const a0 = await admin();
  const code = await new Promise((done) => { const s = new WebSocket(`${BASE}/ws?name=x`, KEY ? { headers: { authorization: 'Bearer ' + KEY } } : undefined); s.on('close', (c) => done(c)); s.on('error', () => {}); setTimeout(() => done('timeout'), 5000); });
  const a1 = await admin();
  return { closeCode: code, ok: code === 4426, adminRoomsBefore: a0?.rooms ?? null, adminRoomsAfter: a1?.rooms ?? null, adminOnlineBefore: a0?.online ?? null, adminOnlineAfter: a1?.online ?? null };
}
// A watcher: sees the site, takes no seat. `online` (from the admin GET, which is not cached) must not move.
async function watchCheck() {
  const a0 = await admin();
  const got = { hi: null, frames: 0, positions: 0 };
  const s = new WebSocket(`${BASE}/ws?v=${PROTO}&site=${SITE}&watch=1`);
  s.binaryType = 'arraybuffer';
  s.on('message', (d, bin) => { if (bin) { got.frames++; return; } const t = d.toString(); if (t === '!') return; const m = JSON.parse(t); if (m.t === 'hi') got.hi = m; if (m.t === 'p') got.positions++; });
  s.on('error', () => {});
  await sleep(3000);
  const a1 = await admin();
  s.close();
  return { welcomed: !!got.hi, watchFlag: got.hi?.watch ?? null, room: got.hi?.room ?? null, playersListed: got.hi?.players?.length ?? null, frames: got.frames, positionBroadcasts: got.positions,
    onlineBefore: a0?.online ?? null, onlineAfter: a1?.online ?? null, ok: !!got.hi && a0?.online === a1?.online };
}

const t0 = Date.now();
const gate = flag('gate') ? await gateCheck() : null;
for (let i = 0; i < N; i++) { bots.push(bot(i)); if (i % 25 === 24) await sleep(100); }
await sleep(SECS * 1000);
const mid = await status();
const watch = flag('watch') ? await watchCheck() : null;
const run = { dialToHi: [...stat.dialToHi], openToHi: [...stat.openToHi], sent: stat.sent, codes: { ...stat.codes }, hi: stat.hi, open: stat.open, errors: stat.errors };

// The storm: what a deploy or a hiccup does. Everyone is cut off in the same instant and knocks again together.
let storm = null;
if (flag('storm')) {
  const refused = {}, times = [];
  let back = 0;
  for (const b of bots) { b.hangup = true; b.ws.close(); }
  await sleep(2000);
  const at = performance.now();
  await new Promise((done) => {
    const giveUp = setTimeout(done, 120000);
    for (const b of bots) {
      let wait = 2;
      const knock = () => {
        b.onhi = () => { b.onhi = b.onclose = null; times.push(performance.now() - at); if (++back === bots.length) { clearTimeout(giveUp); done(); } };
        b.onclose = (code) => { bump(refused, code); setTimeout(knock, wait * (0.5 + Math.random()) * 1000); wait = Math.min(60, wait * 2); };
        dial(b);
      };
      knock();
    }
  });
  for (const b of bots) b.onhi = b.onclose = null;
  await sleep(1500);
  const after = await status();
  storm = { bots: bots.length, backIn: back, neverBack: bots.length - back, turnedAway: refused, turnedAwayTotal: Object.values(refused).reduce((s, n) => s + n, 0),
    msUntilAllBack: back === bots.length ? Math.round(Math.max(...times)) : null, msMedian: pct(times, 0.5), ms95th: pct(times, 0.95), serverOnline: after.online, serverRooms: after.rooms };
}

// someone who joins late must receive the pile as it is now, and a returning code must get its progress back
const digger = bots.find((b) => b.dug > 0 && b.in) || bots[0];
digger.hangup = true; digger.ws.close();
await sleep(1500);
const back = bot(-1, digger.code);
await sleep(4500);   // /api/status is answered from memory for five seconds: wait it out so the last reading is a fresh one
const end = await status(), hitters = bots.filter((b) => b.hits > 0), callers = bots.filter((b) => b.caller);
const report = {
  players: N, seconds: SECS, opened: run.open, welcomed: run.hi, errors: run.errors, closeCodes: run.codes,
  msDialToWelcome: { median: pct(run.dialToHi, 0.5), p95: pct(run.dialToHi, 0.95), max: pct(run.dialToHi, 1) }, msOpenToWelcome: { median: pct(run.openToHi, 0.5), p95: pct(run.openToHi, 0.95) },
  site: SITE, protocol: [...stat.v], sitesSeated: [...stat.sites], rooms: [...stat.rooms].sort(), seatsPerRoom: stat.roomCount,
  roomsOutsideSite: [...stat.rooms].filter((r) => !String(r).startsWith(SITE + ':')), mostOthersSeenByOneBot: stat.maxSeen, frameKinds: stat.kinds,
  sentPerSec: Math.round(run.sent / SECS), positionBroadcastsReceived: stat.posMsgs, cellFramesReceived: stat.cellFrames, cellKBPerBotPerSec: +(stat.cellBytes / 1024 / N / SECS).toFixed(2),
  botsCredited: bots.filter((b) => b.dug > 0).length, totalCredited: Math.round(bots.reduce((s, b) => s + b.dug, 0)),
  progressBefore: progressOf(before), progressAfter: progressOf(mid), serverOnline: mid.online, serverRooms: mid.rooms,
  // the new paths: '?' answered '!', all eight flag bits relayed, a newcomer's warm-up kept, mound hits paid, calls counted (six an hour each at most)
  pings: { sent: stat.pings, answered: stat.pongs }, relayedWithHighFlagBits: stat.wideFlags, relayedWithATool: stat.tierNews,
  warmUps: { asked: stat.warmAsked, given: stat.warmGiven },
  mounds: { botsHitting: hitters.length, ofThemCredited: hitters.filter((b) => b.dug > 0).length, openBefore: before.moundsOpen, openAfter: end.moundsOpen },
  calls: { bots: callers.length, sent: stat.callsSent, shouldCount: callers.reduce((s, b) => s + Math.min(3, b.calls), 0), countedByServer: (end.calls ?? 0) - (before.calls ?? 0) },
  // a late joiner's tuple: 11 fields, with local (index 9) and eq (index 10, eight numbers)
  joinTuple: stat.joinTuples[0] ? { fields: stat.joinTuples[0].length, ok: stat.joinTuples.every((t) => t.length === PLAYER.length && Number.isInteger(t[9]) && Array.isArray(t[10]) && t[10].length === 8), sample: stat.joinTuples[0] } : null,
  gate, watch,
  everDugBefore: before.tot, everDugAfter: end.tot, diggingEachPile: mid.dg,
  storm,
  returning: { code: digger.code, dugWhenLeft: digger.dug, dugOnReturn: back.dug, recognised: back.known, snapshotsOnJoin: back.snap },
  wallSeconds: +((Date.now() - t0) / 1000).toFixed(1),
};
console.log(JSON.stringify(report, null, 1));
process.exit(0);
