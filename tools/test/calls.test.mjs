// S6: the Room's calls, outcomes, vote-pile stamps and rings (worker/room/calls.js), with S2's inventory (inv.js) and
// a fake shard that adds increases the way S4's Players.add does (worker/players/schema.js: n = MIN(cap, n + d)).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CFG } from '../../shared/config.js';
import { CALLS, EVENT_W0 } from '../../shared/proto.js';
import { makePlayer } from '../../worker/room/msgs.js';
import { makeInv } from '../../worker/room/inv.js';
import { takeSave, settleSave, topRows } from '../../worker/room/credit.js';
import { INV_CAP } from '../../worker/players/schema.js';
import { takeCall, takeOutcomes, stampOps, ringRows, pileUnder, isVotePile, PER_IP_HOUR } from '../../worker/room/calls.js';

const T = Date.parse('2027-01-05T15:00:00Z');
const EVW = EVENT_W0 + 3;
// def.size is the volume multiple (sizeOf), not metres; the footprint comes from L (gridOf(L).size = 64 L metres).
const DEFS = [{ w: 2, kind: 'person', x: 150, z: 0, size: 105, L: 4.72 }, { w: EVW, kind: 'event', x: -50, z: 10, size: 1, L: 1 }];

function room() {
  const r = { players: new Map() };
  r.inv = makeInv(r);
  r.callers = new Map();
  return r;
}
function seat(r, code, ip = '1.2.3.4', t = T - 60000) {
  const p = makePlayer(r.players.size + 1, code, 'Tired Voter', CFG.people[0], 0, ip, 'capitol', t);
  p.inv = {}; p.ws = {};
  r.players.set(p.ws, p);
  return p;
}
// a shard that adds increases, capped as S4 caps them
function shard() {
  const inv = new Map();
  return {
    inv,
    add(x) {
      const out = {};
      for (const [k, d] of x?.inv || []) { const cap = INV_CAP[k.slice(0, k.indexOf(':'))] ?? Infinity; inv.set(k, Math.min(cap, (inv.get(k) || 0) + d)); out[k] = inv.get(k); }
      return { dug: 0, inv: out };
    },
  };
}
const save = (p, sh) => { const { args, sent } = takeSave(p, T); settleSave(p, sh.add(args[5]), sent); };

test('call caps: one per office per day, three per player per day, across saves and a reconnect', () => {
  const r = room(), sh = shard(), ctx = { inv: r.inv, callers: r.callers };
  let p = seat(r, 'AAAAAAAAAAAA');
  assert.equal(takeCall(p, 'S000148-dc', T, ctx), 1);
  assert.equal(takeCall(p, 'S000148-dc', T, ctx), 0, 'same office again today');
  save(p, sh);
  assert.equal(takeCall(p, 'F000479-dc', T, ctx), 1);
  save(p, sh);
  // reconnect: a new seat loads what the shard has
  r.players.clear(); r.callers.clear();
  p = seat(r, 'AAAAAAAAAAAA');
  p.inv = Object.fromEntries(sh.inv);
  assert.equal(takeCall(p, 'F000479-dc', T, ctx), 0, 'office cap holds after a reconnect');
  assert.equal(takeCall(p, 'B000944-oh1', T, ctx), 1);
  assert.equal(takeCall(p, 'K000377-dc', T, ctx), 0, 'the fourth call of the day does not count');
  save(p, sh);
  assert.equal(sh.inv.get(`callday:2027-01-05`), CALLS.perDay);
  // the next day starts again
  assert.equal(takeCall(p, 'S000148-dc', T + 86400e3, ctx), 1);
});

test('the per-address guard, and no call before someone is really there', () => {
  const r = room(), ctx = { inv: r.inv, callers: r.callers };
  const fresh = seat(r, 'BBBBBBBBBBBB', '9.9.9.9', T - 1000);
  assert.equal(takeCall(fresh, 'S000148-dc', T, ctx), 0, 'joined a second ago and dug nothing');
  let n = 0;
  for (let i = 0; i < 4; i++) { const p = seat(r, `C${i}CCCCCCCCCC`, '5.5.5.5'); for (const o of ['a', 'b', 'c']) n += takeCall(p, o, T, ctx); }
  assert.equal(n, PER_IP_HOUR);
});

test('outcomes: at most as many as calls counted today; only known piles; 0..2', () => {
  const r = room(), ctx = { inv: r.inv, callers: r.callers };
  const p = seat(r, 'DDDDDDDDDDDD');
  assert.deepEqual(takeOutcomes(p, [[2, 2]], T, DEFS, ctx), [], 'no call, no outcome');
  takeCall(p, 'S000148-dc', T, ctx); takeCall(p, 'S000148-ny', T, ctx);
  assert.deepEqual(takeOutcomes(p, [[2, 2], [2, 9], [EVW, 1], [2, 0]], T, DEFS, ctx), [[2, 2], [EVW, 1]]);
  assert.deepEqual(takeOutcomes(p, [[2, 0]], T, DEFS, ctx), [], 'two calls, two outcomes');
});

test('stamps: stampMin separate minutes of digging a vote pile grant vote:<w> once, through inv.grant', () => {
  const r = room(), sh = shard();
  const p = seat(r, 'EEEEEEEEEEEE'), q = seat(r, 'FFFFFFFFFFFF');
  const op = (who) => [-50, 10, 1.5, 0.3, who, 0];
  let got = [];
  for (let m = 0; m < CFG.stampMin; m++) {
    const t = T + m * 60000;
    // three bites in the same minute count once; q digs the senator pile only; a zero bite counts nothing
    const list = [op(p), op(p), op(p), op(q), op(p)];
    got = got.concat(stampOps(list, [0.1, 0.1, 0.1, 0.1, 0], [EVW, EVW, EVW, 2, EVW], DEFS, t, { inv: r.inv }));
    if (m < CFG.stampMin - 1) assert.deepEqual(got, [], `not before ${CFG.stampMin} minutes (minute ${m + 1})`);
  }
  assert.equal(got.length, 1);
  assert.equal(got[0][0], p);
  assert.deepEqual(got[0][1], { t: 'stamp', kind: 'vote', w: EVW, k: `vote:${EVW}` });
  assert.equal(p.inv[`vote:${EVW}`], 1);
  assert.deepEqual([...p.invNew], [[`vote:${EVW}`, 1]], 'written with the next save as an increase');
  assert.equal(q.inv[`vote:${EVW}`], undefined);
  // more digging never stamps twice
  for (let m = 0; m < CFG.stampMin + 2; m++) assert.deepEqual(stampOps([op(p)], [1], [EVW], DEFS, T + (20 + m) * 60000, { inv: r.inv }), []);
  save(p, sh);
  assert.equal(sh.inv.get(`vote:${EVW}`), 1);
  assert.ok(isVotePile(EVW, DEFS) && !isVotePile(2, DEFS));
});

test('rings: a counted call rings the pile its caller stands on, without saying who', () => {
  const r = room(), rang = [], ctx = { inv: r.inv, callers: r.callers, rang };
  const p = seat(r, 'GGGGGGGGGGGG'), q = seat(r, 'HHHHHHHHHHHH', '7.7.7.7');
  p.x = -45; p.z = 12;          // on the senate floor pile
  q.x = 200; q.z = 200;         // nowhere
  takeCall(p, 'S000148-dc', T, ctx); takeCall(p, 'S000148-dc', T, ctx); takeCall(q, 'S000148-dc', T, ctx);
  assert.equal(rang.length, 2, 'only counted calls ring');
  assert.equal(pileUnder(p, DEFS), EVW);
  assert.equal(pileUnder({ x: -50 + 31, z: 10 - 31 }, DEFS), EVW, 'anywhere on the 64 m square of an L 1 pile');
  assert.equal(pileUnder({ x: -50 + 33, z: 10 }, DEFS), null, 'off the square');
  assert.deepEqual(ringRows(rang, DEFS), [EVW]);
  assert.equal(rang.length, 0);
});

test('no per-player call figure reaches top lists', () => {
  const r = room(), ctx = { inv: r.inv, callers: r.callers };
  const p = seat(r, 'IIIIIIIIIIII');
  p.hid = 'abcdefghij';
  takeCall(p, 'S000148-dc', T, ctx);
  p.pc.set(2, 5); p.pcTop.add(2);
  const rows = topRows([p]);
  assert.deepEqual(rows, [[2, 'abcdefghij', 'Tired Voter', 5]], 'top rows carry pile, hid, name and dirt only');
});
