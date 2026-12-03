// Wave 4 review fixes: voice reports and the /api/voice gate (abuse 1, 2), Locals numbers (abuse 3), the per-address
// call cap across Rooms (abuse 4), the restore floor (data 1) and stored voice reports after a restart (data 3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSql } from './lib/sqlite.mjs';
import { makeStorage } from './lib/storage.mjs';
import { makeVoice } from '../../worker/room/voice.js';
import { handleVoice, fakeSfu, TICKET_MS } from '../../worker/sfu.js';
import { voiceIn, voiceOut } from '../../worker/world/voice.js';
import * as B from '../../worker/room/crew.js';
import { takeCall, ipTag, PER_IP_HOUR } from '../../worker/room/calls.js';
import { callsIn, callsFull } from '../../worker/world/callcap.js';
import { migrate } from '../../worker/world/migrate.js';
import { EVENT_W0 } from '../../shared/piles.js';

const FAKE = { VOICE_FAKE: '1' };
const ON = { on: true, fake: true, range: 30, full: 6, most: 8, pushToTalk: true, minDug: 0 };
const sock = () => ({ out: [], send(s) { this.out.push(JSON.parse(s)); } });
const H = 'abcdefghijklmnopqrstuvwxyz234567';
const player = (sid, x, extra = {}) => ({ sid, x, z: 0, flags: 0, dug: 10, saved: 10, ip: 'ip' + sid, hid: 'abcdefghi' + H[sid], ws: sock(), left: false, ...extra });
const of = (p, t) => p.ws.out.filter((m) => m.t === t);
const post = (body) => new Request('http://localhost/api/voice', { method: 'POST', body: JSON.stringify(body) });

async function join(v, p, gate = null) {
  v.message(p, { vo: 1 }); await v.idle();
  const t = of(p, 'vs').at(-1);
  const res = await handleVoice(post({ op: 'new', rid: t.rid, sid: t.sid, exp: t.exp, tk: t.tk, sdp: 'v=0 offer', mid: '0' }), FAKE, { now: t.exp - TICKET_MS, gate });
  const s = await res.json();
  v.message(p, { vo: [s.sess, s.mid, s.own] }); await v.idle();
  return { ...s, ticket: t };
}

test('abuse 1: only a nearby voice member with saved dirt, once per address, counts toward a mute', async () => {
  let now = 1_000_000;
  const v = makeVoice({ now: () => now }); v.fromWorld(ON, []);
  const t = player(1, 0), near = player(2, 5), far = player(3, 100), fresh = player(4, 5, { saved: 0 }), twin = player(5, 6, { ip: 'ip2' });
  const outsider = player(6, 1);   // never joined voice
  for (const p of [t, near, far, fresh, twin]) await join(v, p);
  now += 1000; v.tick(now); await v.idle();
  for (const p of [near, far, fresh, twin, outsider]) v.message(p, { rp: 1 });
  assert.deepEqual(v.reports().filter((r) => r[0] === 0).map((r) => r[1]), [near.hid], 'far, unsaved, same-address and outsider reports do not count');
  // three throwaway sockets that never joined voice cannot mute anyone
  const w = { env: FAKE, storage: makeStorage(), ctl2: { kind: { event: {}, person: {} }, pile: {}, site: {}, voice: { on: true } }, charge() {}, limited: () => 0 };
  for (let i = 7; i < 10; i++) v.message(player(i, 0, { saved: 0 }), { rp: 1 });
  voiceIn(w, { site: 'pa', rp: v.reports() }, now);
  assert.deepEqual(voiceOut(w, 'pa', now).vmute, []);
});

test('abuse 2: through the Room gate a ticket opens one session, a grant pulls once, a gone seat or a switched-off voice gets nothing', async () => {
  let now = 2_000_000;
  const sfu = fakeSfu();
  const v = makeVoice({ now: () => now, sfu }); v.fromWorld(ON, []);
  const a = player(1, 0), b = player(2, 5);
  const gate = () => v.gateFor('1.2.3.4', now);
  const sa = await join(v, a, gate()); const sb = await join(v, b, gate());
  // the same ticket again: refused
  const t = sa.ticket;
  const again = await handleVoice(post({ op: 'new', rid: t.rid, sid: t.sid, exp: t.exp, tk: t.tk }), FAKE, { now, gate: gate(), sfu });
  assert.equal(again.status, 403);
  now += 1000; v.tick(now); await v.idle();
  const [, talker, exp, g] = of(a, 'vn').at(-1).n[0];
  assert.equal(talker, sb.sess);
  const pull = { op: 'pull', rid: v.rid, sid: 1, sess: sa.sess, mid: sa.mid, own: sa.own, pulls: [[talker, exp, g]] };
  assert.equal((await handleVoice(post(pull), FAKE, { now, gate: gate(), sfu })).status, 200);
  const replays = await Promise.all([1, 2, 3, 4].map(() => handleVoice(post(pull), FAKE, { now, gate: gate(), sfu })));
  assert.deepEqual(replays.map((r) => r.status), [403, 403, 403, 403], 'a replayed grant pulls nothing more');
  assert.equal(sfu.log.filter((l) => l[0] === 'pull').length, 1);
  // b walks away and back: a fresh grant may pull again
  b.x = 100; now += 1000; v.tick(now); await v.idle();
  b.x = 5; now += 1000; v.tick(now); await v.idle();
  const n2 = of(a, 'vn').at(-1).n[0];
  assert.equal((await handleVoice(post({ ...pull, pulls: [[n2[1], n2[2], n2[3]]] }), FAKE, { now, gate: gate(), sfu })).status, 200);
  // a leaves: its `own` proof no longer works
  v.message(a, { vo: 0 });
  assert.equal((await handleVoice(post({ ...pull, op: 'renego', sdp: 'v=0' }), FAKE, { now, gate: gate(), sfu })).status, 403);
  // the kill switch reaches /api/voice
  v.fromWorld({ ...ON, on: false, why: 'off' }, []);
  const off = await handleVoice(post({ op: 'pull', rid: v.rid, sid: 2, sess: sb.sess, mid: sb.mid, own: sb.own, pulls: [[sa.sess, exp, g]] }), FAKE, { now, gate: gate(), sfu });
  assert.equal(off.status, 403);
  // per-address rate
  v.fromWorld(ON, []);
  const g2 = v.gateFor('9.9.9.9', now);
  let slow = 0;
  for (let i = 0; i < 300; i++) if (g2.ask()) slow++;
  assert.ok(slow > 0);
});

test('abuse 3: a Local needs a saved code that has dug; a daily cap for the whole game; stale empty numbers come back', async () => {
  const sql = makeSql(); B.migrateLocals(sql);
  const T0 = Date.parse('2027-01-05T10:00:00Z');
  const sent = [];
  const ctx = { locals: () => ({ make: async (h, e) => B.makeLocal(sql, h, e, T0) }), send: (p, m) => sent.push(m), cast() {}, now: () => T0 };
  const p = { sid: 1, hid: 'abcdefghij', saved: 0, dug: 50, inv: {}, xNew: {} };
  assert.deepEqual(B.crewMessage(p, { op: 'make', emblem: 1 }, ctx), { t: 'crew', op: 'make', err: 'dig' });
  let made = 0;
  for (let i = 0; i < B.CREW.makesAllDay + 5; i++) if (B.makeLocal(sql, 'h' + String(i).padStart(9, '0'), 1, T0).n) made++;
  assert.equal(made, B.CREW.makesAllDay);
  assert.deepEqual(B.makeLocal(sql, 'zzzzzzzzzz', 1, T0), { err: 'later' });
  assert.ok(B.makeLocal(sql, 'zzzzzzzzzz', 1, T0 + 86400e3).n, 'the next day it opens again');
  // every number taken, most of them by empty Locals that never dug: after emptyDays those numbers are free again
  const sql2 = makeSql(); B.migrateLocals(sql2);
  for (let n = B.LOCAL_MIN; n <= B.LOCAL_MAX; n++) sql2.exec('INSERT INTO loc (n, jc, emblem, made, members, dug) VALUES (?, ?, 0, ?, 0, 0)', n, 'J' + n, T0);
  assert.deepEqual(B.makeLocal(sql2, 'aaaaaaaaaa', 1, T0 + 86400e3), { err: 'none left' });
  assert.ok(B.makeLocal(sql2, 'aaaaaaaaaa', 1, T0 + (B.CREW.emptyDays + 1) * 86400e3).n);
});

test('abuse 4: six calls an hour per address across every Room, held by the World', () => {
  const now = Date.parse('2027-01-05T10:00:00Z');
  const core = {};
  const rooms = Array.from({ length: 8 }, () => ({ callers: new Map(), ci: new Map(), full: new Set(callsFull(core, now)) }));
  let counted = 0, i = 0;
  for (const r of rooms) {
    for (let k = 0; k < 6; k++) {
      const p = { sid: ++i, hid: 'h' + i, code: 'C' + i, ip: '5.6.7.8', joined: now - 60000, dug: 1, inv: {} };
      counted += takeCall(p, 'S00' + k, now, { inv: { add: (c, key) => { p.inv[key] = (p.inv[key] || 0) + 1; return true; } }, callers: r.callers, ci: r.ci, full: r.full });
    }
    const n = callsIn(core, [...r.ci], now);
    counted += n - [...r.ci].reduce((s, [, c]) => s + c, 0);   // what the World refused does not count
    r.ci.clear();
    for (const q of rooms) q.full = new Set(callsFull(core, now));
  }
  assert.equal(counted, PER_IP_HOUR);
  assert.ok(callsFull(core, now).includes(ipTag({ ip: '5.6.7.8' })));
  assert.ok(!ipTag({ ip: '5.6.7.8' }).includes('5.6.7.8'), 'the World never sees the address');
});

test('data 1: a migration after a restore starts above the restore floor', async () => {
  const s = makeStorage();
  await migrate(s, 1000, { floor: async () => ({ nextW: EVENT_W0 + 7, rv: 41 }) });
  const reg = await s.get('reg');
  assert.equal(reg.nextW, EVENT_W0 + 7);
  assert.equal(reg.rv, 42);
  const s2 = makeStorage();
  await migrate(s2, 1000, { floor: async () => null });
  assert.equal((await s2.get('reg')).nextW, EVENT_W0);
});

test('data 3: reports stored before a restart are not overwritten by the first new one, and can mute', async () => {
  const now = Date.parse('2027-03-01T12:00:00Z'), day = '2027-03-01';
  const storage = makeStorage();
  const [a, b, c, x] = ['aaaaaaaaaa', 'bbbbbbbbbb', 'cccccccccc', 'xxxxxxxxxx'];
  await storage.put('vrep', { day, rep: { [x]: [a, b] }, info: {} });
  const w = { env: FAKE, storage, ctl2: { kind: { event: {}, person: {} }, pile: {}, site: {}, voice: { on: true } }, charge() {}, limited: () => 0 };
  voiceIn(w, { site: 'pa', rp: [[0, c, x]] }, now);
  await w.vx.loading; await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual((await storage.get('vrep')).rep[x].sort(), [a, b, c]);
  assert.deepEqual(voiceOut(w, 'pa', now).vmute, [x]);
  assert.ok((await storage.get('vmute'))[x] > now);
});
