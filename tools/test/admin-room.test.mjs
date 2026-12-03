// S9: the real Room (worker/room.js, `cloudflare:workers` stood in by a bare base) against the real World core and a
// real Players shard: a site closed by hand sends its people to the hub (4302, then the World seats them there), and
// the room's per-state totals (inv.stateRows) reach the World's state board.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { makeSql } from './lib/sqlite.mjs';
import { makeStorage } from './lib/storage.mjs';
import * as S from '../../worker/players/schema.js';
import { pileById } from '../../shared/piles.js';
import { WorldCore } from '../../worker/world/state.js';

const STUB = 'export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }';
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  if (s === 'cloudflare:workers') return { url: 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(STUB)}), shortCircuit: true };
  return next(s, c);
}`));
class FakeWS {
  constructor() { this.sent = []; this.closed = null; this.att = null; }
  accept() {}
  send(m) { if (this.closed) throw new Error('closed'); this.sent.push(m); }
  close(code, why) { if (!this.closed) this.closed = [code, why]; }
  serializeAttachment(a) { this.att = structuredClone(a); }
  deserializeAttachment() { return this.att; }
}
globalThis.WebSocketPair = class { constructor() { this[0] = new FakeWS(); this[1] = new FakeWS(); } };
globalThis.WebSocketRequestResponsePair = class { constructor(a, b) { this.a = a; this.b = b; } };
const RealResponse = globalThis.Response;
globalThis.Response = class {
  constructor(body, init = {}) { if (init.status === 101) { this.status = 101; this.webSocket = init.webSocket; return; } return new RealResponse(body, init); }
  static json(...a) { return RealResponse.json(...a); }
};
const { Room } = await import('../../worker/room.js');

async function setup(site = 'pa') {
  const core = new WorldCore({ storage: makeStorage() });
  await core.load();
  const sql = makeSql(); S.migrate(sql);
  const shard = { load: (code) => S.load(sql, code), add: (...a) => S.add(sql, ...a), count: () => ({ codes: 0, digging: 0 }) };
  const waits = [], sockets = [];
  const ctx = { storage: {}, getWebSockets: () => [], acceptWebSocket: (ws) => sockets.push(ws), setWebSocketAutoResponse() {}, waitUntil: (p) => waits.push(p) };
  const env = { WORLD: { idFromName: (n) => n, get: () => core }, PLAYERS: { idFromName: (n) => n, get: () => shard }, LOCALS: { idFromName: (n) => n, get: () => ({}) } };
  const room = new Room(ctx, env);
  room.stop(); room.start = () => {};
  const seat = core.assign({ v: 2, site });
  const res = await room.fetch(new Request(`http://localhost/ws?v=2&site=${site}&name=Tired%20Voter%2042&char=Male_Adult_01`, { headers: { 'x-room': seat.room, 'x-site': site, 'x-ip': '' } }));
  assert.equal(res.status, 101);
  const ws = sockets.at(-1);
  return { core, room, ws, p: room.players.get(ws), settle: async () => { while (waits.length) await waits.shift().catch(() => {}); } };
}

test('a site closed by hand: its room saves everyone and closes their seats with 4302; the redial lands at the hub', async () => {
  const { core, room, ws, settle } = await setup('pa');
  await room.syncWorld(false);
  assert.equal(ws.closed, null);
  await core.control({ site: { pa: 'closed' } });
  await room.syncWorld(false);
  await settle();
  assert.deepEqual(ws.closed, [4302, 'site closed']);
  assert.equal(room.players.size, 0);
  assert.equal(core.assign({ v: 2, site: 'pa' }).site, 'capitol', 'the redial is seated at the hub (its hi names capitol: the page reloads there)');
});

test('per-state totals go from the room to the World (sx) and onto the state board', async () => {
  const { core, room, p } = await setup('pa');
  p.st2 = 'PA';
  room.inv.credit(p, pileById.get('fetterman-pa').w, 7.25);
  await room.syncWorld(false);
  assert.deepEqual(core.stateBoard(), [['PA', 7]]);
  assert.equal(core.states.PA, 7.3);
});
