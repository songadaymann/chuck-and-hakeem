// Live tuning when several Durable Objects share one isolate (they share shared/tunables.js): the World puts its own
// numbers back at every call, a Room re-applies whenever the numbers in force are not the World's (and always on its
// first reply, even when that is every default), and Players and Locals use a Room's copy for one call only.
// Also the admin-side rules: a number saved at its default is not kept as a change, '__proto__' is refused, an old
// refusal is cleared by an unrelated change, stored numbers that break a rule are dropped on wake, and the older
// "Most open at once" setting is named on the rows it overrides.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { makeStorage } from './lib/storage.mjs';
import * as T from '../../shared/tunables.js';
import { TUNE } from '../../shared/tune.js';
import { TOOLS } from '../../shared/ladder.js';
import { CREW } from '../../worker/room/crew.js';
import { WorldCore } from '../../worker/world/state.js';

const STUB = 'export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }';
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  if (s === 'cloudflare:workers') return { url: 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(STUB)}), shortCircuit: true };
  return next(s, c);
}`));
globalThis.WebSocketRequestResponsePair ??= class { constructor(a, b) { this.a = a; this.b = b; } };
const { Room } = await import('../../worker/room.js');
const { Players } = await import('../../worker/players.js');

const T0 = Date.parse('2026-12-10T17:00:00Z');
async function boot(storage = makeStorage()) {
  const core = new WorldCore({ storage, now: () => T0 });
  await core.load();
  return { core, storage };
}
const q0 = TUNE.quotaQ;

test('the World puts its own tuning back after another object in the isolate applied an older copy', async () => {
  T.reset();
  const { core } = await boot();
  await core.control({ tune: { quotaQ: 0.002 } });
  assert.equal(TUNE.quotaQ, 0.002);
  T.apply({});   // what a Room one sync behind would do here
  assert.equal(TUNE.quotaQ, q0);
  const r = await core.sync({ v: 2, room: 'ny:r1', site: 'ny', count: 1, since: 0, rv: 0 });
  assert.equal(TUNE.quotaQ, 0.002, 'back at the start of the sync');
  assert.deepEqual(r.tune, { quotaQ: 0.002 });
  assert.equal(core.piles.get('schumer-ny').q, 0.002, 'and the piles run on it');
  T.apply({ quotaQ: 0.003 });
  await core.alarm();
  assert.equal(TUNE.quotaQ, 0.002, 'the alarm too');
  T.apply({});
  const st = await core.control(null);
  assert.equal(TUNE.quotaQ, 0.002, 'and the admin read');
  assert.ok(st.tuning.rows.some((x) => x.k === 'quotaQ' && x.value === 0.002 && x.set));
  T.reset();
});

test('a Room applies its first reply even when it is every default, and re-applies when the isolate was changed', () => {
  T.reset();
  const def10 = TOOLS[10].need;
  T.apply({ need10: 3e6, awayMul: 3 });   // left behind in a warm isolate
  const room = new Room({ storage: {}, getWebSockets: () => [], acceptWebSocket() {}, setWebSocketAutoResponse() {}, waitUntil() {} },
    { WORLD: { idFromName: (n) => n, get: () => ({}) }, PLAYERS: { idFromName: (n) => n, get: () => ({}) } });
  assert.equal(room.crewCtx.tune(), undefined, 'before any reply the Room passes nothing on to Locals');
  room.takeTune({});
  assert.equal(TOOLS[10].need, def10, 'the first reply {} put the defaults back');
  assert.equal(TUNE.awayMul, T.defaultOf('awayMul'));
  assert.deepEqual(room.crewCtx.tune(), {}, 'and now Locals are told it is every default');
  room.takeTune({ crewMost: 30 });
  assert.equal(CREW.most, 30);
  T.apply({});   // another object in this isolate
  room.takeTune({ crewMost: 30 });   // the same tuning as before
  assert.equal(CREW.most, 30, 're-applied, though the World\'s tuning did not change');
  T.reset();
});

test('Players and Locals use a Room\'s tuning for that one call only', () => {
  T.reset();
  T.apply({ crewMost: 40, quotaQ: 0.002 });   // say, the World's numbers in this isolate
  assert.equal(T.withTune({ crewMost: 30 }, () => CREW.most), 30);
  assert.equal(CREW.most, 40, 'put back after the call');
  assert.equal(TUNE.quotaQ, 0.002);
  assert.deepEqual(T.current(), { crewMost: 40, quotaQ: 0.002 });
  assert.equal(T.withTune(undefined, () => CREW.most), 40, 'nothing passed: the numbers in force');
  assert.throws(() => T.withTune({}, () => { throw new Error('x'); }));
  assert.equal(CREW.most, 40, 'put back after a throw too');
  // the real shell, with a stand-in for the schema call
  const seen = [];
  const p = Object.create(Players.prototype);
  p.ctx = { storage: { sql: { exec() { seen.push(T.current()); return { toArray: () => [], one: () => null }; } } } };
  try { p.add('AAAAAAAAAAAA', 1, 'x', 'n', [0, 0, 0], { eq: '0,0,0,0,0,0,0,0', tune: {} }); } catch (e) { /* the stand-in sql is not a real table */ }
  assert.ok(seen.length > 0 && seen.every((c) => JSON.stringify(c) === '{}'), 'the call ran with the Room\'s tuning');
  assert.deepEqual(T.current(), { crewMost: 40, quotaQ: 0.002 }, 'and the isolate keeps its own afterwards');
  T.reset();
});

test('admin: a number saved at its default is not kept as a change; __proto__ is refused; an old refusal clears', async () => {
  T.reset();
  const { core, storage } = await boot();
  let r = await core.control({ tune: { quotaQ: 0.002 } });
  r = await core.control({ tune: { quotaQ: q0 } });
  assert.deepEqual(r.tuning.tune, {}, 'saving the default is the same as back to default');
  assert.ok(!r.tuning.rows.find((x) => x.k === 'quotaQ').set);
  assert.ok(core.news.some((x) => x[1] === 'tune' && x[2] === 'quotaQ=default'));
  const n = core.news.length;
  r = await core.control({ tune: { quotaQ: q0 } });
  assert.equal(core.news.length, n, 'and saving it again writes nothing');
  await core.control({ tune: { aheadMul: 0.3 } });
  r = await core.control(JSON.parse('{"tune":{"__proto__":{"aheadMul":0.3},"aheadMul":null,"quotaQ":0.002}}'));
  assert.ok(!r.applied.includes('tune'), 'refused whole');
  assert.match(r.tuning.errors.join(' '), /__proto__: no such number/);
  assert.deepEqual(storage.data.get('ctl2').tune, { aheadMul: 0.3 });
  assert.equal(Object.getPrototypeOf(core.ctl2.tune), Object.prototype);
  r = await core.control({ notice: 'hi' });
  assert.deepEqual(r.tuning.errors, [], 'an unrelated change clears the old refusal');
  T.reset();
});

test('admin: stored numbers that break a rule are all dropped on wake, with the reason in the read', async () => {
  T.reset();
  const storage = makeStorage();
  await boot(storage);
  await storage.put('ctl2', { ...(storage.data.get('ctl2') || {}), tune: { need10: 3e7, quotaQ: 0.002 } });   // need11 is 2e7
  const { core } = await boot(storage);
  assert.equal(TOOLS[10].need, T.defaultOf('need10'));
  assert.equal(TUNE.quotaQ, q0);
  assert.equal(storage.data.get('ctl2').tune, undefined);
  const r = await core.control(null);
  assert.match(r.tuning.errors.join(' '), /no longer fits/);
  T.reset();
});

test('admin: the crowd-rule rows say when "Most open at once" overrides them', async () => {
  T.reset();
  const { core } = await boot();
  let r = await core.control(null);
  assert.doesNotMatch(r.tuning.rows.find((x) => x.k === 'openMax').note, /Not in use/);
  r = await core.control({ openMax: 2, tune: { openMax: 5 } });
  for (const k of ['openMax', 'openMaxCap', 'perOpen', 'sustainDays']) assert.match(r.tuning.rows.find((x) => x.k === k).note, /Most open at once" is set to 2/, k);
  T.reset();
});
