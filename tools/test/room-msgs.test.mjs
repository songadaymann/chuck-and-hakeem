// S2: the Room's message handling (worker/room/msgs.js), call caps (calls.js), inventory stub (inv.js), watch rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CFG } from '../../shared/config.js';
import { siteById } from '../../shared/piles.js';
import { CALLS, PLAYER } from '../../shared/proto.js';
import { joinParams, roomSite, seatOf, siteSpots, spawnOf, makePlayer, readMessage, tuple, posRow, worldPayload, knownW } from '../../worker/room/msgs.js';
import { takeCall, takeOutcomes } from '../../worker/room/calls.js';
import { makeInv, invOf, eqOf } from '../../worker/room/inv.js';
import { watchRefusal, staleWatchers, watchRoom, WATCH } from '../../worker/room/watch.js';
import { makeVoice } from '../../worker/room/voice.js';
import { localOf } from '../../worker/room/crew.js';

const u = (q) => new URL('http://localhost/ws?' + q);

test('joinParams: no v or v<2 is not current; site defaults to the hub; watch flag', () => {
  assert.deepEqual(joinParams(u('')), { v: 1, site: 'capitol', watch: false, current: false });
  assert.equal(joinParams(u('v=1&site=pa')).current, false);
  assert.equal(joinParams(u('v=abc')).current, false);
  assert.deepEqual(joinParams(u('v=2&site=pa&watch=1')), { v: 2, site: 'pa', watch: true, current: true });
  assert.equal(joinParams(u('v=2&site=narnia')).site, 'capitol');
  assert.equal(joinParams(u('v=3&site=hi')).current, true);
});

test('room names carry the site; seats from any World answer shape', () => {
  assert.equal(roomSite('pa:r3'), 'pa');
  assert.equal(roomSite('r1'), 'capitol');
  assert.equal(roomSite('zz:r1'), 'capitol');
  assert.deepEqual(seatOf('pa:r2', 'pa'), { room: 'pa:r2', site: 'pa' });
  assert.deepEqual(seatOf('r1', 'ny'), { room: 'ny:r1', site: 'ny' });
  assert.deepEqual(seatOf({ room: 'capitol:r4', site: 'capitol' }, 'oh'), { room: 'capitol:r4', site: 'capitol' });
  assert.equal(seatOf(null, 'pa'), null);
  assert.equal(seatOf({}, 'pa'), null);
});

test('mounds and spawn come from the site (the hub keeps the legacy 18)', () => {
  assert.equal(siteSpots('capitol').length, 18);
  assert.deepEqual(siteSpots('pa'), siteById.get('pa').mounds.map(([x, z]) => ({ x, z })));
  assert.deepEqual(spawnOf('capitol'), CFG.spawn);
  assert.deepEqual(spawnOf('pa'), siteById.get('pa').spawn);
  const p = makePlayer(1, 'C', 'n', 'c', 0, '', 'ny');
  assert.deepEqual([p.x, p.z], [siteById.get('ny').spawn.x, siteById.get('ny').spawn.z]);
});

test('tuple has the 11 PLAYER fields with local and eq; posRow unchanged', () => {
  const p = makePlayer(7, 'CODE', 'Tired Voter 42', 'Male_Adult_01', 2000, '', 'pa');
  p.local = 123; p.eq = [1, 2, 0, 0, 0, 0, 0, 3];
  const t = tuple(p);
  assert.equal(t.length, PLAYER.length);
  assert.equal(t[PLAYER.indexOf('local')], 123);
  assert.deepEqual(t[PLAYER.indexOf('eq')], [1, 2, 0, 0, 0, 0, 0, 3]);
  assert.notEqual(t[10], p.eq, 'eq is copied');
  assert.deepEqual(posRow(p), [7, p.x, p.z, p.yaw, p.flags, p.tier, p.stars]);
});

function fakeRoom(site = 'pa', health = null) {
  const r = { ops: [], hits: [], ls: [], lk: [], spots: siteSpots(site), health, defs: [], callN: 0, coRows: [], kills: 0, eqs: [], st2s: [], voices: [], crews: [],
    sids: () => new Set([1, 2]), calls: (p, c, now) => { const n = takeCall(p, c, now, { inv: r.inv, callers: r.callers }); r.callN += n; return n; },
    co: (p, l, now) => { const o = takeOutcomes(p, l, now, r.defs, { inv: r.inv }); r.coRows.push(...o); return o.length; },
    eq: (p, e) => r.eqs.push(e), st2: (p, v) => r.st2s.push(v), crew: (p, o) => r.crews.push(o), voice: (p, m) => r.voices.push(m), kill: (n) => { r.kills += n; },
    players: new Map(), callers: new Map() };
  r.inv = makeInv(r);
  return r;
}
const seat = (r, site = 'pa', dug = 0) => { const p = makePlayer(1, 'AAAAAAAAAAAA', 'Tired Voter 42', 'Male_Adult_01', dug, '1.2.3.4', site); r.inv.load(p, null); r.players.set({}, p); return p; };

test('positions: flags are 16 bits, clamped to ±400', () => {
  const r = fakeRoom(), p = seat(r), now = Date.now();
  assert.equal(readMessage(r, p, JSON.stringify({ p: [10, -20, 1, 0x1_8481] }), now), true);
  assert.equal(p.flags, 0x8481, 'bit 16 and up dropped, bits 8-15 kept');
  readMessage(r, p, JSON.stringify({ p: [999, -999, 0, 3] }), now);
  assert.deepEqual([p.x, p.z], [400, -400]);
});

test('digs: within reach, budgeted by the tool', () => {
  const r = fakeRoom(), p = seat(r), tool = CFG.tools[0];
  p.x = 0; p.z = 0; p.last = Date.now() - 60000;
  const now = Date.now();
  readMessage(r, p, JSON.stringify({ d: [[0, 1, 1], [200, 200, 1], [0, 1, 0.1], [0, 2, 0.5]] }), now);
  assert.equal(r.ops.length, 2, 'far bite and tiny bite refused');
  assert.deepEqual(r.ops[0].slice(0, 4), [0, 1, tool.r, tool.depth]);
  assert.equal(r.ops[0][4], p);
  assert.equal(r.ops[1][3], tool.depth * 0.5);
});

test('mound hits are checked against this site\'s mounds', () => {
  const spots = siteSpots('pa'), r = fakeRoom('pa', spots.map(() => 100)), p = seat(r);
  p.x = spots[0].x; p.z = spots[0].z; p.last = Date.now() - 60000;
  readMessage(r, p, JSON.stringify({ h: [0, spots.length, 5] }), Date.now());
  assert.deepEqual(r.hits.map((h) => h[0]), [0], 'an index past this site\'s list and a far mound are refused');
  assert.ok(p.dug > 0, 'battering an open mound pays');
  // the hub has 18: index 17 is valid there and not at pa
  const hub = fakeRoom('capitol', siteSpots('capitol').map(() => 1)), q = seat(hub, 'capitol'), s = siteSpots('capitol')[17];
  q.x = s.x; q.z = s.z; q.last = Date.now() - 60000;
  readMessage(hub, q, JSON.stringify({ h: [17] }), Date.now());
  assert.equal(hub.hits.length, 1);
});

test('floods and junk', () => {
  const r = fakeRoom(), p = seat(r);
  assert.equal(readMessage(r, p, 'x'.repeat(1501), Date.now()), 'kick:1008:bad message');
  p.msgs = 40;
  assert.equal(readMessage(r, p, '{}', Date.now()), 'kick:1008:slow down');
  p.msgs = 0;
  assert.equal(readMessage(r, p, 'not json', Date.now()), false);
});

test('kills counted for the World; eq, st2, crew and voice routed', () => {
  const r = fakeRoom(), p = seat(r);
  readMessage(r, p, JSON.stringify({ k: [[2, 5], [1, 6]], eq: [0, 0, 0, 0, 0, 0, 0, 0], st2: 'PA', crew: { op: 'make' }, vo: 1 }), Date.now());
  assert.equal(r.kills, 2);
  assert.equal(p.st[0], 2); assert.equal(p.st[2], 1, 'a save when it was after someone else here');
  assert.equal(r.eqs.length, 1); assert.deepEqual(r.st2s, ['PA']); assert.equal(r.crews.length, 1); assert.equal(r.voices.length, 1);
});

test('call caps: one per office per day, three per player per day, recorded as inventory facts', () => {
  const r = fakeRoom(), p = seat(r, 'pa', 5), now = Date.parse('2027-02-01T15:00:00Z');
  const call = (c) => readMessage(r, (p.msgs = 0, p), JSON.stringify({ c }), now);
  call('S000148-dc'); call('S000148-dc');
  assert.equal(r.callN, 1, 'same office twice is one');
  call('F000479-dc'); call('F000479-pgh'); call('K000377-dc');
  assert.equal(r.callN, CALLS.perDay, 'three a day');
  assert.equal(p.inv['callday:2027-02-01'], 3);
  assert.equal(p.inv['call:2027-02-01:S000148-dc'], 1);
  assert.deepEqual([...p.invNew.keys()].sort(), ['call:2027-02-01:F000479-dc', 'call:2027-02-01:F000479-pgh', 'call:2027-02-01:S000148-dc', 'callday:2027-02-01']);
  // the next day starts again
  const later = now + 86400000;
  readMessage(r, (p.msgs = 0, p), JSON.stringify({ c: 'S000148-dc' }), later);
  assert.equal(r.callN, 4);
  // a legacy integer is the unnamed office: at most one a day
  const q = seat(r, 'pa', 5); q.code = 'BBBBBBBBBBBB'; q.ip = '5.6.7.8';
  readMessage(r, q, JSON.stringify({ c: 3 }), now); q.msgs = 0; readMessage(r, q, JSON.stringify({ c: 1 }), now);
  assert.equal(r.callN, 5);
  // someone who just arrived and has dug nothing: not counted
  const z = seat(r, 'pa', 0); z.code = 'CCCCCCCCCCCC'; z.ip = '9.9.9.9';
  readMessage(r, z, JSON.stringify({ c: 'x-dc' }), z.joined + 1000);
  assert.equal(r.callN, 5);
  assert.deepEqual(['junk!!', {}].map((c) => takeCall(q, c, later, { inv: r.inv, callers: r.callers })), [0, 0]);
});

test('six calls an hour per network address, whatever the codes', () => {
  const r = fakeRoom(), now = Date.parse('2027-02-01T15:00:00Z');
  let n = 0;
  for (let i = 0; i < 4; i++) { const p = seat(r, 'pa', 5); p.code = 'D' + i; for (const o of ['a', 'b', 'c']) n += takeCall(p, o, now, { inv: r.inv, callers: r.callers }); }
  assert.equal(n, 6);
});

test('call outcomes: only as many as calls that counted today, known piles only', () => {
  const r = fakeRoom(), p = seat(r, 'pa', 5), now = Date.parse('2027-02-01T15:00:00Z');
  readMessage(r, p, JSON.stringify({ co: [[2, 1]] }), now);
  assert.equal(r.coRows.length, 0, 'no call yet');
  p.msgs = 0; readMessage(r, p, JSON.stringify({ c: 'S000148-dc' }), now);
  p.msgs = 0; readMessage(r, p, JSON.stringify({ c: 'F000479-dc' }), now);
  p.msgs = 0; readMessage(r, p, JSON.stringify({ co: [[4, 7], [2, 1], [9999, 1]] }), now);
  assert.deepEqual(r.coRows, [[2, 1]], 'a bad outcome and an unknown pile are refused');
  p.msgs = 0; readMessage(r, p, JSON.stringify({ co: [[4, 2], [4, 0]] }), now);
  assert.deepEqual(r.coRows, [[2, 1], [4, 2]], 'two calls, two outcomes');
  assert.equal(p.inv['co:2027-02-01'], 2); assert.equal(p.invNew.get('co:2027-02-01'), 2);
  assert.ok(knownW(40000, []), 'event piles are known'); assert.ok(!knownW(65535, []));
});

test('inventory stub: grant to a seated code, eq and st2 checks, hi.me shape', () => {
  const r = fakeRoom(), p = seat(r);
  assert.equal(r.inv.grant(p.code, 'visit:pa', 1), true);
  assert.equal(r.inv.grant('NOBODYHERE00', 'visit:pa', 1), false);
  assert.equal(p.invNew.get('visit:pa'), 1);
  assert.equal(r.inv.eq(p, [1, 0, 0, 0, 0, 0, 0, 0]), false, 'the stub unlocks nothing');
  assert.equal(r.inv.eq(p, [0, 0, 0]), false);
  assert.equal(r.inv.st2(p, 'pa'), false); assert.equal(r.inv.st2(p, 'PA'), true); assert.equal(p.xNew.st2, 'PA');
  const me = r.inv.me(p);
  assert.deepEqual(Object.keys(me).sort(), ['away', 'eq', 'founder', 'inv', 'local', 'pc', 'shifts', 'st2', 'voice']);
  assert.deepEqual(invOf([['a', 1], { k: 'b', n: 2 }]), { a: 1, b: 2 });
  assert.deepEqual(eqOf('1,2,3,4,5,6,7,8'), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(eqOf('[1,2]'), [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(localOf({ local: 250 }), 250); assert.equal(localOf({ local: 5 }), 0);
});

test('voice ships dark: vo refused, no reports', () => {
  const v = makeVoice();
  v.fromWorld({ on: true }, []);
  assert.equal(v.on, false);
  assert.deepEqual(v.message({}, { vo: 1 }), { t: 'vx', why: 'off' });
  assert.deepEqual(v.reports(), []);
});

test('watch rules', () => {
  assert.equal(watchRoom('pa'), 'pa:r1');
  const m = new Map();
  for (let i = 0; i < WATCH.perIp; i++) m.set({}, { ip: 'a', at: 0 });
  assert.deepEqual(watchRefusal(m, 'a'), [4429, 'too many connections from one place']);
  assert.equal(watchRefusal(m, 'b'), null);
  assert.equal(staleWatchers(m, WATCH.maxSec * 1000 + 1).length, WATCH.perIp);
});

test('the w payload carries pl rows and changes key with them', () => {
  const a = worldPayload({ pl: [[4, 1]], mounds: [0], online: 3 }), b = worldPayload({ pl: [[4, 2]], mounds: [0], online: 3 });
  assert.deepEqual(a.pace.pl, [[4, 1]]);
  assert.notEqual(a.key, b.key);
});

test('call outcomes cannot be multiplied by reconnecting: the count is an inventory fact', () => {
  const r = fakeRoom(), now = Date.parse('2027-02-01T15:00:00Z');
  const known = { inv: { 'callday:2027-02-01': 3 } };
  let n = 0;
  for (let i = 0; i < 10; i++) {
    r.players.clear();
    const p = makePlayer(i + 1, 'AAAAAAAAAAAA', 'n', 'c', 5, '1.2.3.4', 'pa');
    r.inv.load(p, known); r.players.set({}, p);
    n += takeOutcomes(p, [[2, 2], [2, 2], [2, 2]], now, r.defs, { inv: r.inv }).length;
    // what the shard (or the hibernation attachment, or a takeover) carries into the next seat
    known.inv = { ...p.inv };
  }
  assert.equal(n, 3, 'three calls today, three outcomes in all');
});

test('grant raises a fact and queues the increase; add counts up; facts never go down', () => {
  const r = fakeRoom(), p = seat(r);
  p.inv['callday:2027-02-01'] = 1;
  assert.equal(r.inv.add(p.code, 'callday:2027-02-01'), true);
  assert.equal(p.inv['callday:2027-02-01'], 2); assert.equal(p.invNew.get('callday:2027-02-01'), 1, 'the increase, not the total');
  assert.equal(r.inv.add(p.code, 'callday:2027-02-01'), true);
  assert.equal(p.invNew.get('callday:2027-02-01'), 2);
  assert.equal(r.inv.grant(p.code, 'callday:2027-02-01', 1), false, 'no going down');
  assert.equal(r.inv.grant(p.code, 'visit:pa', 1), true); assert.equal(r.inv.grant(p.code, 'visit:pa', 1), false, 'already so');
  assert.equal(p.invNew.get('visit:pa'), 1);
});
