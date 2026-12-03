// S8: room inventory (worker/room/inv.js). The real Room (worker/room.js, `cloudflare:workers` stood in by a bare base)
// against a fake World and a REAL Players shard (worker/players/schema.js on node:sqlite through F0's adapter), under
// a fake clock (Date.now replaced). Plus the pure inv functions: eq, st2, boosts, per-state totals, restart, rollover.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { makeSql } from './lib/sqlite.mjs';
import * as S from '../../worker/players/schema.js';
import { pileById, sizeOf, lOf, gridOf, siteById } from '../../shared/piles.js';
import { ST } from '../../shared/proto.js';
import { TUNE } from '../../shared/tune.js';
import { CFG } from '../../shared/config.js';
import { makeInv, carryInv, stampsOf, awayStart, STAMP_PRIZE_EVERY } from '../../worker/room/inv.js';
import { makePlayer } from '../../worker/room/msgs.js';
import { creditOps, takeSave } from '../../worker/room/credit.js';

const STUB = 'export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }';
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  if (s === 'cloudflare:workers') return { url: 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(STUB)}), shortCircuit: true };
  return next(s, c);
}`));

class FakeWS {
  constructor() { this.sent = []; this.closed = null; this.att = null; }
  accept() {}
  send(m) { if (this.closed) throw new Error('closed'); this.sent.push(m); }
  close(code, why) { this.closed = [code, why]; }
  serializeAttachment(a) { this.att = structuredClone(a); }
  deserializeAttachment() { return this.att; }
  json() { return this.sent.filter((m) => typeof m === 'string').map((m) => JSON.parse(m)); }
  clear() { this.sent = []; }
}
globalThis.WebSocketPair = class { constructor() { this[0] = new FakeWS(); this[1] = new FakeWS(); } };
globalThis.WebSocketRequestResponsePair = class { constructor(a, b) { this.a = a; this.b = b; } };
const RealResponse = globalThis.Response;
globalThis.Response = class {
  constructor(body, init = {}) { if (init.status === 101) { this.status = 101; this.webSocket = init.webSocket; return; } return new RealResponse(body, init); }
  static json(...a) { return RealResponse.json(...a); }
};
const { Room } = await import('../../worker/room.js');

// ---- fake clock
const realNow = Date.now;
let clock = 0;
const at = (iso) => { clock = Date.parse(iso); Date.now = () => clock; };
const later = (ms) => { clock += ms; };
test.afterEach(() => { Date.now = realNow; });
const MIN = 60000, DAY = 86400000;

function defOf(id) {
  const r = pileById.get(id), L = lOf(sizeOf(r)), g = gridOf(L);
  return { id, w: r.w, kind: r.kind, site: r.site, slot: 0, name: r.name, x: 0, z: 0, facing: 0, L, cells: g.cells, size: g.size, peak: g.peak, radius: g.radius, seed: r.seed, bust: { ...r.bust, scale: L }, st: ST.open };
}
const PA = defOf('fetterman-pa'), NY = defOf('schumer-ny');
function fakeWorld(site = 'pa', map = null) {
  const W = { tick: 1, map,
    async sync(a) {
      const r = { v: 2, tick: ++W.tick, epoch: 'e1', rv: 3, vols: a.ops.map(() => 1.5), vw: a.ops.map(() => PA.w), cells: [], gen: [[PA.w, 0]], pl: [], mounds: siteById.get(site).mounds.map(() => 0),
        online: a.count, tot: 0, calls: 0, nests: 0, kills: 0, perIp: 40, fl: 0, fold: false, bomb: [], pm: [], notice: '' };
      if (a.rv !== 3) r.reg = { piles: [PA, NY], sites: [] };
      if (W.map) r.map = W.map;
      return r;
    },
    async heal() { return true; }, release() {},
  };
  return W;
}
// one real shard (S4's schema on node:sqlite) shared by every room in a test: it outlives the rooms, as on Cloudflare
function realShard() {
  const sql = makeSql();
  S.migrate(sql);
  return { sql, load: (code) => S.load(sql, code), add: (...a) => S.add(sql, ...a) };
}
function makeRoom(shard, site = 'pa', map = null, sockets0 = []) {
  const waits = [], sockets = [];
  const ctx = { storage: {}, getWebSockets: () => sockets0, acceptWebSocket: (ws) => sockets.push(ws), setWebSocketAutoResponse() {}, waitUntil: (p) => waits.push(p) };
  const env = { WORLD: { idFromName: (n) => n, get: () => fakeWorld(site, map) }, PLAYERS: { idFromName: (n) => n, get: () => shard } };
  const room = new Room(ctx, env);
  room.stop(); room.start = () => {};   // a restart with sockets starts the timer in the constructor
  return { room, sockets, site, settle: async () => { while (waits.length) await waits.shift(); } };
}
async function join(t, code, q = '') {
  const res = await t.room.fetch(new Request(`http://localhost/ws?v=2&site=${t.site}&code=${code}&name=Tired%20Voter%2042&char=Male_Adult_01${q}`,
    { headers: { 'x-room': `${t.site}:r1`, 'x-site': t.site, 'x-ip': '' } }));
  assert.equal(res.status, 101);
  const ws = t.sockets.at(-1);
  return { ws, p: t.room.players.get(ws), hi: ws.json()[0], stamps: () => ws.json().filter((m) => m.t === 'stamp') };
}
// dig a little and leave (the leave saves)
async function digAndLeave(t, s, m3 = 2) {
  s.p.dug += m3; s.p.pc.set(PA.w, (s.p.pc.get(PA.w) || 0) + m3); s.p.pcNew.set(PA.w, (s.p.pcNew.get(PA.w) || 0) + m3);
  t.room.webSocketClose(s.ws);
  await t.settle();
}
async function leave(t, s) { t.room.webSocketClose(s.ws); await t.settle(); }
const CODE = 'AAAAAAAAAAAA';

test('accept: a second-day join (fake clock) gets stamp n=2; a new code\'s first day counts once it has dug', async () => {
  const shard = realShard();
  at('2027-02-01T15:00:00Z');
  let t = makeRoom(shard), s = await join(t, CODE);
  assert.deepEqual(s.stamps(), [], 'a brand-new code writes nothing at join');
  assert.equal(s.hi.me.away, null);
  await digAndLeave(t, s);
  assert.equal(shard.load(CODE).shiftDay, '2027-02-01');
  assert.deepEqual(shard.load(CODE).inv, {}, 'no inventory row for day one yet');
  at('2027-02-02T09:00:00Z');
  t = makeRoom(shard); s = await join(t, CODE);
  const st = s.stamps();
  assert.deepEqual(st.find((m) => m.kind === 'shift'), { t: 'stamp', kind: 'shift', key: 'shift:2027-02-02', n: 2 });
  assert.deepEqual(st.find((m) => m.kind === 'visit'), { t: 'stamp', kind: 'visit', key: 'visit:pa', n: 1 });
  assert.equal(s.ws.json().findIndex((m) => m.t === 'stamp') > 0, true, 'stamps follow the hi');
  assert.equal(s.hi.me.inv['shift:2027-02-02'], 1, 'hi.me shows the facts');
  await leave(t, s);
  assert.deepEqual(shard.load(CODE).inv, { 'shift:2027-02-01': 1, 'shift:2027-02-02': 1, 'visit:pa': 1 }, 'written on leave');
  // the same day again: nothing new
  later(10 * MIN);
  t = makeRoom(shard); s = await join(t, CODE);
  assert.deepEqual(s.stamps(), []);
  assert.equal(s.p.invNew.size, 0);
  await leave(t, s);
  // a third day at another site: stamp 3 and a second visit
  at('2027-02-03T20:00:00Z');
  t = makeRoom(shard, 'ny'); s = await join(t, CODE);
  assert.deepEqual(s.stamps().map((m) => [m.key, m.n]), [['shift:2027-02-03', 3], ['visit:ny', 2]]);
});

test('a code known from day one stamps n=1 then n=2; the prize comes every five stamps and none is skipped', async () => {
  const shard = realShard();
  shard.add(CODE, 40, 'Male_Adult_01', 'Tired Voter 42', [0, 0, 0], undefined, Date.parse('2026-11-01T00:00:00Z'));
  at('2027-03-01T12:00:00Z');
  let t = makeRoom(shard), s = await join(t, CODE);
  assert.equal(s.stamps()[0].n, 1);
  await leave(t, s);
  for (let d = 2; d <= 4; d++) { at(`2027-03-0${d}T12:00:00Z`); t = makeRoom(shard); s = await join(t, CODE); assert.equal(s.stamps()[0].n, d); assert.equal(s.stamps()[0].prize, undefined); await leave(t, s); }
  at('2027-03-05T12:00:00Z');
  t = makeRoom(shard); s = await join(t, CODE);
  assert.deepEqual(s.stamps()[0], { t: 'stamp', kind: 'shift', key: 'shift:2027-03-05', n: 5, prize: ['prize:shift5'] });
  await leave(t, s);
  assert.equal(shard.load(CODE).inv['prize:shift5'], 1);
  // two stamps at once (retro day + today) across the 10 mark still award prize:shift10
  const inv = makeInv({ players: new Map(), site: 'pa' }), p = makePlayer(1, CODE, 'n', 'c', 5, '', 'pa');
  const known = { dug: 5, seen: Date.parse('2027-03-08T00:00:00Z'), shiftDay: '2027-03-08', inv: {} };
  for (let d = 1; d <= 8; d++) known.inv[`shift:2027-02-0${d}`] = 1;
  inv.load(p, known, Date.parse('2027-03-09T10:00:00Z'));
  assert.equal(stampsOf(p.inv), 10);
  assert.equal(p.stampQ[0].n, 10);
  assert.deepEqual(p.stampQ[0].prize, ['prize:shift5', 'prize:shift10'], 'a prize never earned before is not skipped');
});

test('accept: invalid eq refused; earned eq accepted and told to everyone once with e', async () => {
  const shard = realShard();
  shard.add(CODE, 50, 'Male_Adult_01', 'Tired Voter 42', [0, 0, 0]);
  shard.add('BBBBBBBBBBBB', 1, 'Male_Adult_01', 'Other', [0, 0, 0]);
  at('2027-03-01T12:00:00Z');
  const t = makeRoom(shard), a = await join(t, CODE), b = await join(t, 'BBBBBBBBBBBB');
  const tier = a.p.tier;
  const msg = (s, m) => { s.p.msgs = 0; t.room.webSocketMessage(s.ws, JSON.stringify(m)); };
  b.ws.clear();
  for (const bad of [[tier + 1, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 1, 0], [0, 0, 0, 0, 0, 0, 0, 1], [0, 0, 0, 0, 0, 0, 0, 2], [0, 0, 0, 1, 0, 0, 0, 0], [0, 0, 0], [0.5, 0, 0, 0, 0, 0, 0, 0]]) msg(a, { eq: bad });
  t.room.tickOnce();
  assert.deepEqual(a.p.eq, [0, 0, 0, 0, 0, 0, 0, 0], 'unearned drive, reserved, state plate without a state, founder plate, attachment, bad shapes: all refused');
  assert.equal(b.ws.json().filter((m) => m.t === 'e').length, 0);
  msg(a, { st2: 'PA' }); msg(a, { eq: [tier, 0, 0, 0, 0, 0, 0, 1] });
  assert.equal(a.p.st2, 'PA');
  t.room.tickOnce();
  assert.deepEqual(b.ws.json().filter((m) => m.t === 'e').map((m) => m.eq), [[tier, 0, 0, 0, 0, 0, 0, 1]], 'state plate once st2 is set');
  msg(a, { st2: 'XX' }); msg(a, { st2: 'pa' });
  assert.equal(a.p.st2, 'PA', 'not a state: refused');
  // clearing the home state takes the plate off, and everyone is told
  b.ws.clear(); msg(a, { st2: '' }); t.room.tickOnce();
  assert.deepEqual(b.ws.json().filter((m) => m.t === 'e').map((m) => m.eq[7]), [0]);
  await t.room.persist(a.ws, a.p);
  assert.equal(shard.load(CODE).st2, '');
  assert.deepEqual(shard.load(CODE).eq, [tier, 0, 0, 0, 0, 0, 0, 0], 'the shard agrees');
  // a founder may wear the founders' plate (the shard checks it again on save)
  shard.sql.exec('UPDATE p SET founder = 1 WHERE code = ?', CODE);
  await leave(t, a);
  const a2 = await join(t, CODE);
  assert.equal(a2.hi.me.founder, true);
  msg(a2, { eq: [0, 0, 0, 0, 0, 0, 0, 2] });
  await t.room.persist(a2.ws, a2.p);
  assert.deepEqual(shard.load(CODE).eq, [0, 0, 0, 0, 0, 0, 0, 2]);
  // a stored eq that is no longer allowed is not worn (and not rewritten)
  shard.sql.exec("UPDATE p SET founder = 0, eq = '[0,0,0,0,0,0,0,2]' WHERE code = ?", CODE);
  await leave(t, a2);
  const a3 = await join(t, CODE);
  assert.deepEqual(a3.hi.me.eq, [0, 0, 0, 0, 0, 0, 0, 0]);
});

test('accept: the away boost applies on return after a week, survives a reconnect, and expires after awayMin', async () => {
  const shard = realShard();
  const seen = Date.parse('2027-03-01T12:00:00Z');
  shard.add(CODE, 50, 'Male_Adult_01', 'Tired Voter 42', [0, 0, 0], { st2: 'PA' }, seen);
  const news = [[seen - DAY, 'open', 'old'], [seen + DAY, 'open', 'oh'], [seen + 2 * DAY, 'st', 'brown-oh:4']];
  at('2027-03-09T12:00:00Z');
  let t = makeRoom(shard, 'pa', { news }), s = await join(t, CODE);
  const until = clock + TUNE.awayMin * MIN;
  assert.deepEqual(s.hi.me.away, { since: seen, news: news.slice(1), mul: TUNE.awayMul, until }, 'digest: news since they left, and the boost timer');
  assert.equal(t.room.inv.mul(s.p, PA.w), Math.min(TUNE.boostCap, TUNE.awayMul * TUNE.homeMul), 'away x home at their own state\'s senator');
  assert.equal(t.room.inv.mul(s.p, NY.w), TUNE.awayMul, 'away only, elsewhere');
  assert.equal(t.room.inv.mul(s.p, 0), TUNE.awayMul, 'no home bonus on an archived giant');
  // reconnect 20 minutes later: seen is fresh now, but the boost is a saved fact and keeps its end time
  later(20 * MIN);
  await leave(t, s);
  assert.ok(Object.keys(shard.load(CODE).inv).some((k) => k === 'away:2027-03-09T12:00'));
  later(MIN);
  t = makeRoom(shard); s = await join(t, CODE);
  assert.deepEqual(s.hi.me.away, { since: null, news: [], mul: TUNE.awayMul, until }, 'resumed, no second digest');
  assert.equal(t.room.inv.mul(s.p, NY.w), TUNE.awayMul);
  // expiry
  later(until - clock + 1);
  assert.equal(t.room.inv.mul(s.p, NY.w), 1, 'expired elsewhere');
  assert.equal(t.room.inv.mul(s.p, PA.w), TUNE.homeMul, 'home bonus stays');
  await leave(t, s);
  t = makeRoom(shard); s = await join(t, CODE);
  assert.equal(s.hi.me.away, null, 'gone after the hour, and a short absence starts nothing');
  assert.equal(Object.keys(s.p.inv).filter((k) => k.startsWith('away:')).length, 1);
});

test('boosts multiply credit only, never past boostCap; per-state totals count real m3 and drain', () => {
  const room = { players: new Map(), site: 'pa', defs: [PA, NY] }, inv = makeInv(room), now = Date.parse('2027-03-09T12:00:00Z');
  const p = makePlayer(1, CODE, 'n', 'c', 0, '', 'pa');
  inv.load(p, null, now);
  assert.equal(inv.mul(p, PA.w, now), 1);
  p.st2 = 'PA';
  assert.equal(inv.mul(p, PA.w, now), TUNE.homeMul);
  p.awayUntil = now + MIN;
  const keep = TUNE.awayMul;
  try { TUNE.awayMul = 10; assert.equal(inv.mul(p, PA.w, now), TUNE.boostCap, 'capped'); } finally { TUNE.awayMul = keep; }
  assert.equal(inv.credit(p, PA.w, 2, now), 2 * Math.min(TUNE.boostCap, TUNE.awayMul * TUNE.homeMul));
  const q = makePlayer(2, 'BBBBBBBBBBBB', 'n', 'c', 0, '', 'pa'); inv.load(q, null, now); q.st2 = 'NY';
  inv.credit(q, PA.w, 1, now); inv.credit(q, PA.w, 0.25, now); inv.credit(makePlayer(3, 'C', 'n', 'c', 0, '', 'pa'), PA.w, 5, now);
  assert.deepEqual(inv.stateRows().sort(), [['NY', 1.3], ['PA', 2]]);
  assert.deepEqual(inv.stateRows(), [], 'drained');
  // As the Room would use it (proposed hook in creditOps): the boosted volume reaches dug, pc and the save, and the
  // shard accepts it (pc never more than the delta).
  const list = [[0, 0, 1, 1, p, 0]], vols = [3].map((v) => inv.credit(p, PA.w, v, now));
  creditOps(list, vols, [PA.w]);
  const want = 3 * Math.min(TUNE.boostCap, TUNE.awayMul * TUNE.homeMul);
  assert.equal(p.dug, want); assert.equal(p.pc.get(PA.w), want);
  const sql = makeSql(); S.migrate(sql);
  const r = S.add(sql, ...takeSave(p, now).args, now);
  assert.equal(r.dug, want); assert.equal(r.pc[PA.w], want);
});

test('a room restart picks players up from the socket without stamping, visiting or boosting twice', async () => {
  const shard = realShard();
  shard.add(CODE, 50, 'Male_Adult_01', 'Tired Voter 42', [0, 0, 0], undefined, Date.parse('2027-03-01T12:00:00Z'));
  at('2027-03-09T12:00:00Z');
  const t = makeRoom(shard), s = await join(t, CODE);
  assert.equal(s.stamps().length, 2);
  await t.room.persist(s.ws, s.p);
  // what S2 pins today (todayInv), and what carryInv would add
  const ws = new FakeWS(); ws.att = structuredClone(s.ws.att);
  later(5 * MIN);
  const t2 = makeRoom(shard, 'pa', null, [ws]), p = [...t2.room.players.values()][0];
  assert.equal(p.invNew.size, 0, 'nothing re-granted');
  assert.equal(p.stampDay, '2027-03-09');
  assert.equal(ws.json().length, 0);
  const c = carryInv(s.p.inv, clock);
  assert.deepEqual(Object.keys(c).sort(), ['away:2027-03-09T12:00', 'shift:2027-03-09', 'visit:pa']);
  const inv = makeInv({ players: new Map(), site: 'pa' }), q = makePlayer(1, CODE, 'n', 'c', 50, '', 'pa');
  inv.load(q, { inv: c, eq: [0, 0, 0, 0, 0, 0, 0, 0], st2: '', founder: 0 }, clock);
  assert.equal(q.awayUntil, Date.parse('2027-03-09T12:00:00Z') + TUNE.awayMin * MIN, 'with carryInv pinned, the boost survives a restart');
  assert.deepEqual(Object.keys(carryInv(s.p.inv, clock + DAY)), ['visit:pa'], 'yesterday\'s stamp and an expired boost are not carried');
});

test('tick: someone still seated when the UTC day turns gets the new stamp; a new code that dug gets both days', async () => {
  const room = { players: new Map(), site: 'pa' }, inv = makeInv(room);
  const ws = new FakeWS(), p = makePlayer(1, CODE, 'n', 'c', 10, '', 'pa');
  p.ws = ws;
  inv.load(p, { dug: 10, seen: Date.parse('2027-03-09T20:00:00Z'), inv: {} }, Date.parse('2027-03-09T23:58:00Z'));
  inv.me(p);
  await Promise.resolve();   // the join's stamps go out after the hi
  assert.deepEqual(ws.json().map((m) => [m.key, m.n]), [['shift:2027-03-09', 1], ['visit:pa', 1]]);
  ws.clear();
  assert.equal(inv.tick(p, Date.parse('2027-03-09T23:59:00Z')), false);
  assert.equal(inv.tick(p, Date.parse('2027-03-10T00:01:00Z')), true);
  assert.deepEqual(ws.json().map((m) => [m.key, m.n]), [['shift:2027-03-10', 2]]);
  assert.equal(inv.tick(p, Date.parse('2027-03-10T00:02:00Z')), false, 'once a day');
  // a brand-new code: nothing until it has saved; then the day it dug and the new day
  const n = makePlayer(2, 'BBBBBBBBBBBB', 'n', 'c', 0, '', 'pa'); n.ws = new FakeWS();
  inv.load(n, null, Date.parse('2027-03-09T23:00:00Z'));
  assert.equal(inv.tick(n, Date.parse('2027-03-10T00:01:00Z')), false);
  n.dug = 3; takeSave(n, Date.parse('2027-03-10T00:01:30Z')); n.day = '2027-03-09';
  assert.equal(inv.tick(n, Date.parse('2027-03-10T00:02:00Z')), true);
  // and the passport stamp for this site, which load() could not give an unknown code (player review, Wave 4)
  assert.deepEqual(Object.keys(n.inv).sort(), ['shift:2027-03-09', 'shift:2027-03-10', 'visit:pa']);
  assert.deepEqual(n.ws.json().filter((m) => m.kind === 'visit').map((m) => [m.key, m.n]), [['visit:pa', 1]]);
});

test('grant and add still raise facts as increases; awayStart reads the latest boost', () => {
  const room = { players: new Map() }, inv = makeInv(room), p = makePlayer(1, CODE, 'n', 'c', 0, '', 'pa');
  inv.load(p, null); room.players.set({}, p);
  assert.equal(inv.grant(CODE, 'vote:40000', 1), true);
  assert.equal(inv.add(CODE, 'callday:2027-03-09'), true); assert.equal(inv.add(CODE, 'callday:2027-03-09'), true);
  assert.deepEqual([...p.invNew], [['vote:40000', 1], ['callday:2027-03-09', 2]]);
  assert.equal(awayStart({ 'away:2027-01-01T10:00': 1, 'away:2027-03-01T09:30': 1, 'away:junk': 1 }), Date.parse('2027-03-01T09:30:00Z'));
  assert.ok(S.INV_KEY.test('away:2027-03-01T09:30') && S.INV_KEY.test('shift:2027-03-01') && S.INV_KEY.test(`prize:shift${STAMP_PRIZE_EVERY}`), 'the shard accepts S8\'s keys');
  assert.ok(CFG.tools.length > 1);
});
