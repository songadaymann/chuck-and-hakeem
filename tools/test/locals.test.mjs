// S7: Locals (worker/room/crew.js: the book the Locals object keeps, and the Room's crew ops and dug hand-off).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSql } from './lib/sqlite.mjs';
import { CODE_ALPHABET } from '../../shared/config.js';
import { PLAYER } from '../../shared/proto.js';
import { makePlayer, tuple, readMessage } from '../../worker/room/msgs.js';
import * as B from '../../worker/room/crew.js';

const T0 = Date.parse('2027-01-10T12:00:00Z');
const book = () => { const sql = makeSql(); B.migrateLocals(sql); return sql; };
const hid = (i) => 'hid' + String(i).padStart(7, '0');
// a seeded rand so numbers and join codes are repeatable
const seeded = (s = 1) => () => ((s = (s * 16807) % 2147483647) / 2147483647);

test('make: a number 100-9999, an 8-char join code, the chosen emblem, the maker as first member', () => {
  const sql = book();
  const a = B.makeLocal(sql, hid(1), 37, T0, seeded(7));
  assert.ok(a.n >= 100 && a.n <= 9999);
  assert.equal(a.join.length, 8);
  assert.ok([...a.join].every((c) => CODE_ALPHABET.includes(c)));
  assert.equal(a.emblem, 37);
  assert.equal(a.members, 1);
  assert.equal(a.dug, 0);
  assert.deepEqual(B.mineLocal(sql, hid(1)), a);
  assert.deepEqual(B.makeLocal(sql, hid(2), B.EMBLEMS, T0), { err: 'emblem' });
  assert.deepEqual(B.makeLocal(sql, hid(2), -1, T0), { err: 'emblem' });
  assert.deepEqual(B.makeLocal(sql, hid(2), 'red', T0), { err: 'emblem' });
  assert.equal(B.EMBLEMS, 192);
  // two Locals never share a number or join code
  const b = B.makeLocal(sql, hid(2), 0, T0, seeded(7));
  assert.notEqual(b.n, a.n); assert.notEqual(b.join, a.join);
});

test('join: 25 members fit, the 26th is refused; a bad code is refused; rejoining is a no-op', () => {
  const sql = book();
  const a = B.makeLocal(sql, hid(0), 5, T0);
  for (let i = 1; i < 25; i++) assert.equal(B.joinLocal(sql, hid(i), a.join, T0).members, i + 1);
  assert.deepEqual(B.joinLocal(sql, hid(25), a.join, T0), { err: 'full' });
  assert.equal(B.mineLocal(sql, hid(25)).n, 0);
  assert.equal(B.joinLocal(sql, hid(3), a.join, T0).members, 25);   // already in: fine even when full
  assert.deepEqual(B.joinLocal(sql, hid(30), 'ZZZZZZZZ', T0), { err: 'nope' });
  assert.deepEqual(B.joinLocal(sql, hid(30), 'abc', T0), { err: 'nope' });
  assert.deepEqual(B.joinLocal(sql, hid(30), 'I0O1I0O1', T0), { err: 'nope' });   // not in the alphabet
  // one leaves, then the 26th fits
  assert.deepEqual(B.leaveLocal(sql, hid(7)), { n: 0, was: a.n });
  assert.equal(B.joinLocal(sql, hid(25), a.join, T0).members, 25);
});

test('leave, and moving between Locals keeps both member counts right; an empty Local keeps its number', () => {
  const sql = book();
  const a = B.makeLocal(sql, hid(1), 1, T0), b = B.makeLocal(sql, hid(2), 2, T0);
  assert.equal(B.joinLocal(sql, hid(1), b.join, T0).members, 2);
  assert.deepEqual(B.lookLocals(sql, [a.n, b.n, 5, 'x']).sort((x, y) => x[0] - y[0]), [[a.n, 1, 0, 0], [b.n, 2, 2, 0]].sort((x, y) => x[0] - y[0]));
  assert.deepEqual(B.leaveLocal(sql, hid(1)), { n: 0, was: b.n });
  assert.deepEqual(B.leaveLocal(sql, hid(1)), { n: 0, was: 0 });
  assert.equal(B.mineLocal(sql, hid(1)).n, 0);
  assert.equal(B.joinLocal(sql, hid(1), a.join, T0).members, 1);   // back into the empty one
});

test('a player may start at most makesPerDay Locals a day', () => {
  const sql = book();
  for (let i = 0; i < B.CREW.makesPerDay; i++) assert.ok(B.makeLocal(sql, hid(1), i, T0).n);
  assert.deepEqual(B.makeLocal(sql, hid(1), 0, T0 + 3600e3), { err: 'later' });
  assert.ok(B.makeLocal(sql, hid(1), 0, T0 + 86400e3).n);
});

test('crew dug rises with what members dig, and goes to the Local the book says they are in', () => {
  const sql = book();
  const a = B.makeLocal(sql, hid(1), 1, T0), b = B.makeLocal(sql, hid(2), 2, T0);
  B.joinLocal(sql, hid(3), a.join, T0);
  assert.equal(B.addDug(sql, [[hid(1), 10], [hid(3), 2.5], [hid(2), 4], [hid(9), 100], ['x', 5], [hid(1), -3], [hid(1), NaN]]), 16.5);
  assert.equal(B.mineLocal(sql, hid(1)).dug, 12.5);
  assert.equal(B.mineLocal(sql, hid(2)).dug, 4);
  assert.deepEqual(B.topLocals(sql), [[a.n, 1, 2, 12.5], [b.n, 2, 1, 4]]);
  // dug stays with the Local after a member leaves
  B.leaveLocal(sql, hid(1));
  assert.equal(B.mineLocal(sql, hid(3)).dug, 12.5);
});

// A Room seat wired to a book through an async fake of the Locals stub.
function rig() {
  const sql = book(), sent = [], cast = [], saved = [];
  let now = T0;
  const stub = { make: async (h, e) => B.makeLocal(sql, h, e, now), join: async (h, c) => B.joinLocal(sql, h, c, now), leave: async (h) => B.leaveLocal(sql, h),
    mine: async (h) => B.mineLocal(sql, h), look: async (ns) => B.lookLocals(sql, ns), top: async (k) => B.topLocals(sql, k), add: async (rows) => B.addDug(sql, rows) };
  const ctx = { locals: () => stub, send: (p, m) => sent.push([p.sid, m]), cast: (m) => cast.push(m), save: (p) => saved.push(p.sid), now: () => now };
  const seat = (sid) => { const p = makePlayer(sid, 'CODE' + sid, 'P' + sid, 'chuck', 200, '', 'capitol', now); p.hid = hid(sid); return p; };
  return { sql, sent, cast, saved, ctx, seat, tick: (ms) => { now += ms; } };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

test('Room: make over the wire sets local, tells everyone, saves it, and the tuple carries it', async () => {
  const R = rig(), p = R.seat(4);
  const room = { crew: (q, op) => { const r = B.crewMessage(q, op, R.ctx); if (r) R.sent.push([q.sid, r]); } };
  readMessage(room, p, JSON.stringify({ crew: { op: 'make', emblem: 9 } }), T0);
  await settle();
  assert.ok(p.local >= 100);
  assert.equal(p.xNew.local, p.local);
  assert.deepEqual(R.cast, [{ t: 'crew', sid: 4, local: p.local }]);
  assert.deepEqual(R.saved, [4]);
  const me = R.sent.at(-1)[1];
  assert.equal(me.ok, true); assert.equal(me.me.n, p.local); assert.equal(me.me.emblem, 9); assert.equal(me.me.join.length, 8);
  const t = tuple(p);
  assert.equal(t.length, PLAYER.length);
  assert.equal(t[PLAYER.indexOf('local')], p.local);
});

test('Room: join, refusals, throttle, leave', async () => {
  const R = rig(), a = R.seat(1), b = R.seat(2);
  assert.equal(B.crewMessage(a, { op: 'make', emblem: 3 }, R.ctx), null);
  await settle();
  const code = R.sent.at(-1)[1].me.join;
  // b: bad codes are answered at once, without a call
  assert.deepEqual(B.crewMessage(b, { op: 'join', code: 'hello there' }, R.ctx), { t: 'crew', op: 'join', err: 'nope' });
  assert.deepEqual(B.crewMessage(b, { op: 'make', emblem: 999 }, R.ctx), { t: 'crew', op: 'make', err: 'emblem' });
  assert.equal(B.crewMessage(b, { op: 'join', code }, R.ctx), null);
  assert.deepEqual(B.crewMessage(b, { op: 'mine' }, R.ctx), { t: 'crew', op: 'mine', err: 'slow' });   // one op at a time
  await settle();
  assert.equal(b.local, a.local);
  assert.equal(R.sent.at(-1)[1].me.members, 2);
  R.tick(B.CREW.opMs);
  assert.equal(B.crewMessage(b, { op: 'leave' }, R.ctx), null);
  await settle();
  assert.equal(b.local, 0); assert.equal(b.xNew.local, 0);
  assert.deepEqual(R.cast.at(-1), { t: 'crew', sid: 2, local: 0 });
  // unknown ops and a shell without Locals wired: nothing
  assert.equal(B.crewMessage(b, { op: 'rename', name: 'x' }, R.ctx), null);
  assert.equal(B.crewMessage(b, { op: 'make', emblem: 1 }), null);
  // a seat with no hid yet
  const c = R.seat(3); c.hid = '';
  assert.deepEqual(B.crewMessage(c, { op: 'make', emblem: 1 }, R.ctx), { t: 'crew', op: 'make', err: 'later' });
});

test('Room: 26th join over the wire is refused', async () => {
  const R = rig(), seats = Array.from({ length: 26 }, (_, i) => R.seat(i + 1));
  B.crewMessage(seats[0], { op: 'make', emblem: 0 }, R.ctx); await settle();
  const code = R.sent.at(-1)[1].me.join;
  for (const p of seats.slice(1)) B.crewMessage(p, { op: 'join', code }, R.ctx);
  await settle();
  assert.equal(seats.filter((p) => p.local === seats[0].local).length, 25);
  assert.deepEqual(R.sent.at(-1), [26, { t: 'crew', op: 'join', err: 'full' }]);
  assert.equal(seats[25].local, 0);
});

test('Room: crew dug rises through flushCrew; dirt from before joining does not count; a failed call is retried', async () => {
  const R = rig(), a = R.seat(1), b = R.seat(2), loner = R.seat(3);
  a.dug = 50; b.dug = 7; loner.dug = 1;
  B.crewMessage(a, { op: 'make', emblem: 3 }, R.ctx); await settle();
  const code = R.sent.at(-1)[1].me.join;
  B.crewMessage(b, { op: 'join', code }, R.ctx); await settle();
  assert.equal(await B.flushCrew([a, b, loner], R.ctx), 0);   // nothing dug since joining
  a.dug += 3; b.dug += 1.5; loner.dug += 9;
  assert.equal(await B.flushCrew([a, b, loner], R.ctx), 4.5);
  assert.equal(B.mineLocal(R.sql, a.hid).dug, 4.5);
  // the Locals object is down: nothing lost
  a.dug += 2;
  const down = { ...R.ctx, locals: () => ({ add: async () => { throw new Error('gone'); } }) };
  assert.equal(await B.flushCrew([a, b], down), 0);
  assert.equal(await B.flushCrew([a, b], R.ctx), 2);
  assert.equal(B.mineLocal(R.sql, b.hid).dug, 6.5);
  // look and top answer with public rows only (no join code)
  R.tick(B.CREW.opMs);
  B.crewMessage(loner, { op: 'look', ns: [a.local, 42] }, R.ctx); await settle();
  assert.deepEqual(R.sent.at(-1), [3, { t: 'crew', op: 'look', rows: [[a.local, 3, 2, 6.5]] }]);
  R.tick(B.CREW.opMs);
  B.crewMessage(loner, { op: 'top' }, R.ctx); await settle();
  assert.deepEqual(R.sent.at(-1), [3, { t: 'crew', op: 'top', rows: [[a.local, 3, 2, 6.5]] }]);
});

test('no typed text: nothing a player sends is stored except a number, an emblem index and a join code', () => {
  const sql = book();
  const a = B.makeLocal(sql, hid(1), 2, T0);
  const cols = sql.exec('SELECT * FROM loc').toArray()[0];
  assert.deepEqual(Object.keys(cols).sort(), ['dug', 'emblem', 'jc', 'made', 'members', 'n']);
  assert.equal(cols.jc, a.join);
  assert.equal(B.localOf({ local: 412 }), 412);
  assert.equal(B.localOf({ local: 99 }), 0);
  assert.equal(B.localsName, 'locals:launch');
});
