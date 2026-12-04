// S2: the real Room (worker/room.js) against a fake World and a fake Players shard. `cloudflare:workers` is stood in by
// a bare DurableObject base (as in players-founder.test.mjs); sockets, WebSocketPair and a Response that allows 101
// are small fakes. Nothing here needs a server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { CFG } from '../../shared/config.js';
import { pileById, sizeOf, lOf, gridOf, siteById } from '../../shared/piles.js';
import { FRAME, ST, PLAYER } from '../../shared/proto.js';

const STUB = 'export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }';
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  if (s === 'cloudflare:workers') return { url: 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(STUB)}), shortCircuit: true };
  return next(s, c);
}`));

// ---- fakes for the Workers runtime
class FakeWS {
  constructor() { this.sent = []; this.closed = null; this.att = null; }
  accept() {}
  send(m) { if (this.closed) throw new Error('closed'); this.sent.push(m); }
  close(code, why) { this.closed = [code, why]; }
  serializeAttachment(a) { this.att = structuredClone(a); }
  deserializeAttachment() { return this.att; }
  json() { return this.sent.filter((m) => typeof m === 'string').map((m) => JSON.parse(m)); }
  frames() { return this.sent.filter((m) => m instanceof ArrayBuffer).map((m) => new Uint16Array(m)); }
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

function defOf(id, extra = {}) {
  const r = pileById.get(id), L = lOf(sizeOf(r)), g = gridOf(L);
  return { id, w: r.w, kind: r.kind, site: r.site, slot: 0, name: r.name, x: 0, z: 0, facing: 0, L, cells: g.cells, size: g.size, peak: g.peak, radius: g.radius, seed: r.seed, bust: { ...r.bust, scale: L }, st: ST.open, ...extra };
}
const PA = defOf('fetterman-pa'), NY = defOf('schumer-ny');

// A World that speaks v2 (or, with v1: true, answers like the old build). It credits each op 1.5 m3 off pile w=4.
function fakeWorld(o = {}) {
  const W = { syncs: [], heals: [], releases: [], tick: 10, epoch: 'e1', rv: 3, gen: 0, cells: [], mounds: siteById.get('pa').mounds.map(() => 0), fold: false, v1: false, fl: 0, map: null, ...o,
    async sync(a) {
      W.syncs.push(structuredClone({ ...a, ops: a.ops }));
      if (W.v1) return { tick: ++W.tick, epoch: W.epoch, vols: a.ops.map(() => 9), cells: [[]], gen: [0, 0], mounds: [], online: 1 };
      const r = { v: 2, tick: ++W.tick, epoch: W.epoch, rv: W.rv, vols: a.ops.map(() => 1.5), vw: a.ops.map(() => 4), cells: a.since === 0 ? W.cells : W.cells.filter(() => false),
        gen: [[4, W.gen]], pl: [[4, ST.open, 1, 0.02, 0, 1, 0, 0, 100, 50, 0]], mounds: W.mounds, online: a.count, tot: 5, calls: 0, nests: 0, kills: 0, perIp: 40, fl: W.fl, fold: W.fold, bomb: [], pm: [], notice: '' };
      if (a.rv !== W.rv) r.reg = { piles: [PA, NY, { id: 'chuck-capitol', w: 0, site: 'capitol', st: ST.archived }], sites: [['pa', 'open']] };
      if (W.map) r.map = W.map;
      return r;
    },
    async heal(a) { W.heals.push(a); return true; },
    release(n) { W.releases.push(n); },
  };
  return W;
}
function fakeShard() {
  const S = { rows: new Map(), adds: [],
    load(code) { return S.rows.get(code) || null; },
    add(...a) { S.adds.push(a); const [code, d] = a, r = S.rows.get(code) || { dug: 0, kills: 0, nests: 0, saves: 0 }; r.dug += d; S.rows.set(code, r); return { ...r, firstToday: S.adds.length === 1 }; },
  };
  return S;
}
function makeRoom(world = fakeWorld(), shard = fakeShard()) {
  const waits = [], sockets = [];
  const ctx = { storage: {}, getWebSockets: () => [], acceptWebSocket: (ws) => sockets.push(ws), setWebSocketAutoResponse() {}, waitUntil: (p) => waits.push(p) };
  const env = { WORLD: { idFromName: (n) => n, get: () => world }, PLAYERS: { idFromName: (n) => n, get: () => shard } };
  const room = new Room(ctx, env);
  room.start = () => {};   // no timer: the tests drive tickOnce / syncWorld by hand
  return { room, world, shard, sockets, settle: async () => { while (waits.length) await waits.shift(); } };
}
const join = async (t, q = '', h = {}) => {
  const res = await t.room.fetch(new Request('http://localhost/ws?v=2&site=pa&name=Tired%20Voter%2042&char=Male_Adult_01&' + q,
    { headers: { 'x-room': 'pa:r1', 'x-site': 'pa', 'x-ip': h.ip ?? '', ...(h.watch ? { 'x-watch': '1' } : {}) } }));
  assert.equal(res.status, 101);
  return t.sockets[t.sockets.length - 1];
};
const msg = (t, ws, m) => t.room.webSocketMessage(ws, JSON.stringify(m));
const playerOf = (t, ws) => t.room.players.get(ws);

test('join: v2 hello with the site, only this site\'s defs, me, and a whole frame per framed pile', async () => {
  const t = makeRoom(), ws = await join(t);
  const [hi] = ws.json();
  assert.equal(hi.t, 'hi'); assert.equal(hi.v, 2); assert.equal(hi.site, 'pa'); assert.equal(hi.room, 'pa:r1'); assert.equal(hi.rv, 3);
  assert.deepEqual(hi.piles.map((d) => d.id), ['fetterman-pa'], 'ny and capitol defs are not this room\'s');
  assert.deepEqual(hi.pl, [[4, ST.open, 1, 0.02, 0, 1, 0, 0, 100, 50, 0]]);
  assert.ok(hi.me && Array.isArray(hi.me.eq) && hi.me.eq.length === 8);
  assert.deepEqual([hi.players.length, hi.mounds.length], [0, siteById.get('pa').mounds.length]);
  const fr = ws.frames();
  assert.equal(fr.length, 1);
  assert.deepEqual([fr[0][0], fr[0][1]], [FRAME.full, 4]);
  assert.equal(fr[0].length, PA.cells * PA.cells + 3);
  const p = playerOf(t, ws);
  assert.deepEqual([p.x, p.z], [siteById.get('pa').spawn.x, siteById.get('pa').spawn.z], 'arrives at the site\'s spawn');
  const s = t.world.syncs[0];
  assert.deepEqual([s.v, s.room, s.site, s.count, s.since, s.rv], [2, 'pa:r1', 'pa', 1, 0, 0]);
  for (const k of ['ops', 'hits', 'calls', 'co', 'kills', 'newDay', 'here', 'tp', 'rp']) assert.ok(k in s, k);
  assert.match(p.hid, /^[a-z2-7]{10}$/);
  assert.ok(!JSON.stringify(hi).includes(p.hid), 'hid never goes to a browser');
});

test('a late joiner sees local and eq in j and in hi.players (11 fields)', async () => {
  const t = makeRoom();
  t.shard.rows.set('AAAAAAAAAAAA', { dug: 50, char: 'Male_Adult_01', name: 'Tired Voter 42', kills: 0, nests: 0, saves: 0, local: 321, eq: '0,0,0,0,0,0,0,0' });
  const a = await join(t, 'code=AAAAAAAAAAAA');
  a.clear();
  const b = await join(t, 'code=BBBBBBBBBBBB');
  const j = a.json().find((m) => m.t === 'j');
  assert.equal(j.p.length, PLAYER.length);
  assert.deepEqual(j.p[10], [0, 0, 0, 0, 0, 0, 0, 0]);
  const hi = b.json()[0];
  assert.equal(hi.players[0].length, PLAYER.length);
  assert.equal(hi.players[0][PLAYER.indexOf('local')], 321);
});

test('digs go to the World with the site; vw credits p.pc; the save carries it', async () => {
  const t = makeRoom(), ws = await join(t, 'code=AAAAAAAAAAAA'), p = playerOf(t, ws);
  p.last = Date.now() - 60000;
  msg(t, ws, { p: [0, 5, 0, 0x8403], d: [[0, 4, 1]] });
  ws.clear();
  await t.room.syncWorld(false);
  const s = t.world.syncs.at(-1);
  assert.equal(s.ops.length, 1);
  assert.deepEqual(s.ops[0].slice(0, 2), [0, 4]);
  assert.equal(s.ops[0][4], 0, 'tier');
  assert.deepEqual(s.here, [[4, 1]], 'standing on the pile');
  assert.deepEqual(s.tp, [], 'nothing credited yet');
  assert.equal(p.pc.get(4), 1.5);
  assert.ok(ws.json().some((m) => m.t === 'c' && m.dug === 1.5));
  await t.room.syncWorld(false);
  assert.deepEqual(t.world.syncs.at(-1).tp, [[4, p.hid, p.name, 1.5]], 'top-list row once credited');
  t.room.persist(ws, p);
  await t.settle();
  const add = t.shard.adds.at(-1);
  assert.deepEqual(add.slice(0, 2), ['AAAAAAAAAAAA', 1.5]);
  assert.deepEqual(add[5], { pc: [[4, 1.5]], shiftDay: new Date().toISOString().slice(0, 10) }, 'first dug save of the day carries shiftDay');
  assert.equal(t.room.newDay, 1, 'first save today is counted for the World');
  t.room.tickOnce();
  const pos = ws.json().find((m) => m.t === 'p');
  assert.equal(pos.ps[0][4], 0x8403, '16-bit flags relayed');
});

test('a non-v2 World reply is dropped whole: no credit, no frames, ops kept for next time', async () => {
  const t = makeRoom(), ws = await join(t), p = playerOf(t, ws);
  t.world.v1 = true;
  p.last = Date.now() - 60000;
  msg(t, ws, { p: [0, 5, 0, 3], d: [[0, 4, 1]] });
  ws.clear();
  const dug = p.dug, since = t.room.since;
  await t.room.syncWorld(false);
  assert.equal(p.dug, dug);
  assert.equal(ws.sent.length, 0);
  assert.equal(t.room.ops.length, 1, 'requeued');
  assert.equal(t.room.since, since);
  t.world.v1 = false;
  await t.room.syncWorld(false);
  assert.equal(p.dug, dug + 1.5, 'credited once a v2 World answers');
});

test('a watcher takes no seat, is not counted, not listed, and is closed if it speaks', async () => {
  const t = makeRoom(), a = await join(t);
  a.clear();
  const w = await join(t, 'watch=1', { watch: true });
  const hi = w.json()[0];
  assert.equal(hi.watch, 1); assert.equal(hi.players.length, 1); assert.equal(hi.code, undefined);
  assert.equal(w.frames().length, 1);
  assert.equal(t.room.players.size, 1); assert.equal(t.room.watchers.size, 1);
  assert.ok(!a.json().some((m) => m.t === 'j'), 'nobody is told a watcher arrived');
  t.room.webSocketMessage(w, JSON.stringify({ p: [1, 1, 0, 3], d: [[1, 1, 1]], c: 'x' }));
  assert.equal(t.room.ops.length, 0);
  assert.deepEqual(w.closed, [1008, 'bad message'], 'any message from a watcher closes it (no billed wake-ups)');
  assert.equal(t.room.watchers.size, 0);
  const w2 = await join(t, 'watch=1', { watch: true });
  await t.room.syncWorld(false);
  assert.equal(t.world.syncs.at(-1).count, 1, 'count is players only');
  w2.clear(); t.room.tickOnce();
  msg(t, a, { p: [3, 3, 0, 1] }); t.room.tickOnce();
  assert.ok(w2.json().some((m) => m.t === 'p'), 'but it sees the positions');
  // a room with only watchers left reports 0
  t.room.webSocketClose(a);
  await t.settle();
  assert.equal(t.world.syncs.at(-1).count, 0);
});

test('World restart: heal offered, then everything again from tick 0', async () => {
  const t = makeRoom(), ws = await join(t);
  await t.room.syncWorld(false);
  t.world.epoch = 'e2';
  const n = t.world.syncs.length;
  await t.room.syncWorld(false);
  assert.equal(t.world.heals.length, 1);
  assert.deepEqual(t.world.heals[0].piles.map(([w, g, cm]) => [w, g, cm.length]), [[4, 0, PA.cells * PA.cells]]);
  assert.equal(t.world.heals[0].site, 'pa');
  assert.equal(t.world.syncs[n + 1].since, 0);
});

test('a refilled pile (gen moved) goes out as one [13] frame', async () => {
  const t = makeRoom(), ws = await join(t);
  await t.room.syncWorld(false);
  ws.clear();
  t.world.gen = 1;
  t.world.cells = [[4, [100, 0]]];
  await t.room.syncWorld(false);
  const f = ws.frames();
  assert.equal(f.length, 1);
  assert.deepEqual([f[0][0], f[0][1], f[0][2], f[0][3 + 100]], [FRAME.regrow, 4, 1, 0]);
  assert.equal(t.world.syncs.at(-1).since, 0);
});

test('registry change: r message and a whole frame for a pile new to the room', async () => {
  const t = makeRoom(), ws = await join(t);
  await t.room.syncWorld(false);
  ws.clear();
  const E = { id: 'ev-1', w: 32768, kind: 'event', site: 'pa', name: 'EVENT', x: 60, z: 0, facing: 0, L: 1, cells: 48, size: 64, seed: 32768, prop: { id: 'bill' }, st: ST.open };
  t.world.rv = 4;
  const sync = t.world.sync;
  t.world.sync = async (a) => { const r = await sync(a); if (r.reg) r.reg.piles.push(E); return r; };
  await t.room.syncWorld(false);
  const r = ws.json().find((m) => m.t === 'r');
  assert.deepEqual(r.piles.map((d) => d.w), [4, 32768]);
  assert.deepEqual(ws.frames().map((f) => [f[0], f[1]]), [[FRAME.full, 32768]]);
  assert.equal(t.room.rv, 4);
});

test('m is relayed when it changes; fold closes players and watchers', async () => {
  const t = makeRoom(), ws = await join(t), w = await join(t, 'watch=1', { watch: true });
  t.world.map = { sites: [['pa', 'open', 1]], openMax: 3 };
  ws.clear();
  await t.room.syncWorld(false);
  await t.room.syncWorld(false);
  assert.equal(ws.json().filter((m) => m.t === 'm').length, 1);
  t.world.fold = true; t.room.bornAt = 0;
  await t.room.syncWorld(false);
  assert.deepEqual(ws.closed, [4302, 'folding into a fuller room']);
  assert.deepEqual(w.closed, [4302, 'folding into a fuller room']);
});

test('restart: players and watchers are picked back up from their sockets', async () => {
  const t = makeRoom(), ws = await join(t, 'code=AAAAAAAAAAAA'), w = await join(t, 'watch=1', { watch: true });
  const p = playerOf(t, ws); p.eq = [0, 0, 0, 0, 0, 0, 0, 0]; t.room.pin(ws, p);
  const ctx = { storage: {}, getWebSockets: () => [ws, w], acceptWebSocket() {}, setWebSocketAutoResponse() {}, waitUntil() {} };
  const room = new Room(ctx, { WORLD: { idFromName: (n) => n, get: () => fakeWorld() }, PLAYERS: { idFromName: (n) => n, get: () => fakeShard() } });
  room.stop();
  assert.equal(room.site, 'pa'); assert.equal(room.players.size, 1); assert.equal(room.watchers.size, 1);
  assert.equal(room.players.get(ws).hid, p.hid);
});

test('per-site mounds: a hit on index 13 at pa (12 mounds) is refused', async () => {
  const t = makeRoom(fakeWorld({ mounds: siteById.get('pa').mounds.map(() => 100) })), ws = await join(t), p = playerOf(t, ws);
  await t.room.syncWorld(false);
  const [x, z] = siteById.get('pa').mounds[0];
  p.x = x; p.z = z; p.last = Date.now() - 60000;
  msg(t, ws, { h: [0, 13, 17] });
  assert.deepEqual(t.room.hits.map((h) => h[0]), [0]);
  assert.ok(CFG.tools[0].dmg > 0);
});

test('eq changes go out once per tick, the latest only', async () => {
  const t = makeRoom(), a = await join(t, 'code=AAAAAAAAAAAA'), b = await join(t, 'code=BBBBBBBBBBBB'), p = playerOf(t, a);
  t.room.inv.eq = (q, eq) => { q.eq = eq.slice(); return true; };   // let every eq through (the stub unlocks nothing)
  b.clear();
  for (let i = 0; i < 8; i++) msg(t, a, { eq: [i % 2, 0, 0, 0, 0, 0, 0, 0] });
  assert.equal(b.json().filter((m) => m.t === 'e').length, 0, 'nothing per message');
  t.room.tickOnce();
  const es = b.json().filter((m) => m.t === 'e');
  assert.deepEqual(es, [{ t: 'e', sid: p.sid, eq: [1, 0, 0, 0, 0, 0, 0, 0] }]);
  b.clear(); t.room.tickOnce();
  assert.equal(b.json().filter((m) => m.t === 'e').length, 0, 'and not again');
});

test('inventory goes to the shard as increases: two saves of calls add up to two, not three', async () => {
  const t = makeRoom(), inv = new Map();
  t.shard.add = (...a) => {   // S4's rule: n = MIN(cap, n + d), and it answers the totals it touched
    t.shard.adds.push(a);
    const out = { dug: 0, kills: 0, nests: 0, saves: 0, firstToday: false };
    if (a[5]?.inv) { out.inv = {}; for (const [k, d] of a[5].inv) { inv.set(k, Math.min(k.startsWith('callday:') ? 3 : 99, (inv.get(k) || 0) + d)); out.inv[k] = inv.get(k); } }
    return out;
  };
  const ws = await join(t, 'code=AAAAAAAAAAAA'), p = playerOf(t, ws), day = new Date().toISOString().slice(0, 10);
  p.dug = 5; p.saved = 5;
  msg(t, ws, { c: 'S000148-dc' }); t.room.persist(ws, p); await t.settle();
  p.msgs = 0; msg(t, ws, { c: 'F000479-dc' }); t.room.persist(ws, p); await t.settle();
  assert.deepEqual(t.shard.adds.map((a) => a[5].inv.find(([k]) => k === `callday:${day}`)), [[`callday:${day}`, 1], [`callday:${day}`, 1]]);
  assert.equal(inv.get(`callday:${day}`), 2);
  assert.equal(p.inv[`callday:${day}`], 2);
  // another seat on this code raised it meanwhile: the shard's total comes back
  inv.set(`callday:${day}`, 2);
  p.msgs = 0; msg(t, ws, { c: 'K000377-dc' }); inv.set(`call:${day}:X`, 0);
  t.room.persist(ws, p); await t.settle();
  assert.equal(p.inv[`callday:${day}`], 3);
});
