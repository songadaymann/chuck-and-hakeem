// V3: voice safety. Saved mutual blocks (Players shard `blk`), re-publish after a block, reports -> 3-reporter mute
// through the World and back to the Room, the kill switch, and the admin page's report and mute rows. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeSql } from './lib/sqlite.mjs';
import { makeStorage } from './lib/storage.mjs';
import * as S from '../../worker/players/schema.js';
import { makeVoice, BLOCK_MAX } from '../../worker/room/voice.js';
import { handleVoice, fakeSfu, TICKET_MS } from '../../worker/sfu.js';
import { voiceIn, voiceOut, voiceAdmin } from '../../worker/world/voice.js';
import { applyAdmin } from '../../worker/world/admin.js';

const FAKE = { VOICE_FAKE: '1' };
const ON = { on: true, fake: true, range: 30, full: 6, most: 8, pushToTalk: true, minDug: 0 };
const A_CODE = 'AAAAAAAAAAAA', B_CODE = 'BBBBBBBBBBBB', C_CODE = 'CCCCCCCCCCCC';
const sock = () => ({ out: [], send(s) { this.out.push(JSON.parse(s)); } });
const hidOf = (code) => code.slice(0, 10).toLowerCase().replace(/[^a-z2-7]/g, 'z');
const player = (sid, x, code, name = 'DIGGER ' + sid) => ({ sid, x, z: 0, flags: 0, dug: 10, saved: 10, code, hid: hidOf(code), name, ws: sock(), left: false });
const of = (p, t) => p.ws.out.filter((m) => m.t === t);
const post = (body) => new Request('http://localhost/api/voice', { method: 'POST', body: JSON.stringify(body) });

// One Players shard on node:sqlite, shaped like the Durable Object stub the Room calls (only block() is used).
function shards() {
  const sql = makeSql(); S.migrate(sql, Date.now());
  for (const c of [A_CODE, B_CODE, C_CODE]) S.add(sql, c, 1, 'chuck', 'X', [0, 0, 0]);
  const calls = [];
  const stub = { block: async (code, other, on) => { calls.push([code, other, on]); return S.block(sql, code, other, on); } };
  return { sql, calls, shard: () => stub };
}

async function join(v, p, talk = true) {
  v.message(p, { vo: 1 }); await v.idle();
  const t = of(p, 'vs').findLast((m) => m.tk);
  const res = await handleVoice(post({ op: 'new', rid: t.rid, sid: t.sid, exp: t.exp, tk: t.tk, ...(talk ? { sdp: 'v=0 offer', mid: '0' } : {}) }), FAKE, { now: t.exp - TICKET_MS });
  const s = await res.json();
  v.message(p, { vo: [s.sess, s.mid, s.own] }); await v.idle();
  return s;
}
const hears = (p) => (of(p, 'vn').at(-1)?.n || []).map((r) => r[0]);

test('accept: a block is mutual, is saved, and survives a reconnect and a Room restart', async () => {
  let now = 1_000_000;
  const db = shards();
  const v = makeVoice({ now: () => now, shard: db.shard }); v.fromWorld(ON, []);
  const a = player(1, 0, A_CODE), b = player(2, 4, B_CODE);
  await join(v, a); await join(v, b);
  now += 1000; v.tick(now); await v.idle();
  assert.deepEqual(hears(a), [2]); assert.deepEqual(hears(b), [1]);
  assert.deepEqual(v.message(a, { vb: 2 }), { t: 'vs', blk: [2] }); await v.idle();
  assert.deepEqual(S.block(db.sql, A_CODE, '', false), [B_CODE], 'saved in the blocker\'s shard, by code');
  assert.deepEqual(hears(a), []); assert.deepEqual(hears(b), [], 'mutual');
  assert.ok(of(a, 'vs').some((m) => m.re === 1), 'a publishing blocker is asked to open a fresh session');

  // b reconnects (a new player object, new sid) into the same Room: still apart
  b.left = true; v.tick(now);
  const b2 = player(3, 4, B_CODE); await join(v, b2);
  now += 1000; v.tick(now); await v.idle();
  assert.deepEqual(hears(b2), []); assert.ok(!hears(a).includes(3));
  assert.deepEqual(of(a, 'vs').at(-1).blk, [3], 'the blocker sees the new seat as blocked (UNBLOCK row)');
  assert.equal(of(b2, 'vs').filter((m) => m.blk?.length).length, 0, 'the blocked player is not told who blocked them');

  // a Room restart: a fresh voice module, both reconnect, the block is read back from the shard
  const v2 = makeVoice({ now: () => now, shard: db.shard }); v2.fromWorld(ON, []);
  const a3 = player(1, 0, A_CODE), b3 = player(2, 3, B_CODE), c3 = player(4, 2, C_CODE);
  await join(v2, b3); await join(v2, c3); await join(v2, a3);
  now += 1000; v2.tick(now); await v2.idle();
  assert.deepEqual(hears(a3), [4]); assert.deepEqual(hears(b3), [4]); assert.deepEqual(hears(c3).sort(), [1, 2]);
  assert.deepEqual(of(a3, 'vs').filter((m) => m.blk).at(-1).blk, [2]);

  // unblock: saved too
  v2.message(a3, { vu: 2 }); await v2.idle();
  assert.deepEqual(S.block(db.sql, A_CODE, '', false), []);
  assert.deepEqual(hears(a3).sort(), [2, 4]); assert.deepEqual(hears(b3).sort(), [1, 4]);
});

test('a replaced session has its old track force-closed at the relay', async () => {
  const sfu = fakeSfu();
  const v = makeVoice({ sfu }); v.fromWorld(ON, []);
  const a = player(1, 0, A_CODE), b = player(2, 4, B_CODE);
  const s1 = await join(v, a); await join(v, b);
  v.message(a, { vb: 2 }); await v.idle();
  const s2 = await join(v, a);   // what the browser does on vs.re
  assert.notEqual(s1.sess, s2.sess);
  assert.deepEqual(sfu.log.filter((l) => l[0] === 'close'), [['close', s1.sess, ['0'], true]]);
});

test('blocks are capped per player', async () => {
  const v = makeVoice(); v.fromWorld(ON, []);
  const a = player(1, 0, A_CODE), b = player(2, 4, B_CODE);
  await join(v, a); await join(v, b);
  v.blocks.set(A_CODE, new Set(Array.from({ length: BLOCK_MAX }, (_, i) => 'X' + i)));
  assert.equal(v.message(a, { vb: 2 }), null);
  assert.ok(!v.blocked(a, b));
});

test('accept: 3 different reporters mute a talker in every Room; they can still listen', async () => {
  let now = Date.parse('2027-03-01T12:00:00Z');
  const sfu = fakeSfu();
  const v = makeVoice({ now: () => now, sfu }); v.fromWorld(ON, []);
  const w = { env: FAKE, storage: makeStorage(), ctl2: { kind: { event: {}, person: {} }, pile: {}, site: {}, voice: { on: true } }, charge() {}, limited: () => 0 };
  const t = player(1, 0, A_CODE, 'LOUD MOLE');
  const rs = [player(2, 2, B_CODE), player(3, 3, C_CODE), player(4, 4, 'DDDDDDDDDDDD'), player(5, 5, 'EEEEEEEEEEEE')];
  const st = await join(v, t); for (const r of rs) await join(v, r);
  now += 1000; v.tick(now); await v.idle();
  assert.ok(hears(rs[3]).includes(1));
  for (const [i, r] of rs.slice(0, 2).entries()) { v.message(r, { rp: 1 }); voiceIn(w, { site: 'pa', rp: v.reports() }, now + i); }
  let out = voiceOut(w, 'pa', now);
  assert.deepEqual(out.vmute, [], 'two reports are not enough');
  const mutedAt = now;
  v.message(rs[2], { rp: 1 }); voiceIn(w, { site: 'pa', rp: v.reports() }, now);
  out = voiceOut(w, 'pa', now);
  assert.deepEqual(out.vmute, [t.hid], 'three different reporters mute');
  now += 1000; v.fromWorld(out.voice, out.vmute); await v.idle();
  assert.equal(of(t, 'vx').at(-1).why, 'muted');
  assert.ok(sfu.log.some((l) => l[0] === 'close' && l[1] === st.sess && l[3] === true), 'their track is closed at the relay');
  assert.ok(!hears(rs[3]).includes(1), 'a bystander no longer hears them');
  // they come back: listen-only
  v.message(t, { vo: 1 }); await v.idle();
  assert.equal(of(t, 'vs').findLast((m) => m.tk).talk, false);
  // the admin page: one row, name from the game, site, 3 of 3, muted
  const ad = voiceAdmin(w, now);
  assert.equal(ad.reports.length, 1);
  assert.deepEqual({ ...ad.reports[0], at: 0 }, { hid: t.hid, n: 3, need: 3, name: 'LOUD MOLE', site: 'pa', at: 0, until: mutedAt + 24 * 3600000 });
  assert.equal(ad.mutes[0].name, 'LOUD MOLE');
  // stored: a restarted World still has today's reports and the mute
  await new Promise((r) => setTimeout(r, 0));
  const w2 = { ...w, vx: null }; voiceOut(w2, 'pa', now); await w2.vx.loading;
  assert.equal(voiceAdmin(w2, now).reports[0].n, 3);
  assert.deepEqual(voiceOut(w2, 'pa', now).vmute, [t.hid]);
  // unmute by hand forgives today's reports: one more report does not mute again
  await applyAdmin(w2, { vmute: { del: [t.hid] } }, now);
  voiceIn(w2, { rp: [[0, hidOf('EEEEEEEEEEEE'), t.hid, 'LOUD MOLE', 'pa']] }, now);
  assert.deepEqual(voiceOut(w2, 'pa', now).vmute, []);
  // names that are not the game's shape are dropped
  voiceIn(w2, { rp: [[0, hidOf('EEEEEEEEEEEE'), hidOf('FFFFFFFFFFFF'), '<b>hi</b>', 'P A']] }, now);
  const row = voiceAdmin(w2, now).reports.find((r) => r.hid === hidOf('FFFFFFFFFFFF'));
  assert.equal(row.name, ''); assert.equal(row.site, '');
});

test('accept: the kill switch drops everyone on the next sync', async () => {
  const w = { env: FAKE, storage: makeStorage(), ctl2: { kind: { event: {}, person: {} }, pile: {}, site: {}, voice: {} }, charge() {}, limited: () => 0 };
  assert.equal(voiceOut(w, 'pa').voice.on, false, 'off by default');
  await applyAdmin(w, { voice: { on: true } }, Date.now());
  const v = makeVoice({ sfu: fakeSfu() });
  let o = voiceOut(w, 'pa'); v.fromWorld(o.voice, o.vmute);
  const a = player(1, 0, A_CODE), b = player(2, 4, B_CODE);
  await join(v, a); await join(v, b);
  await applyAdmin(w, { voice: { on: false } }, Date.now());
  o = voiceOut(w, 'pa'); v.fromWorld(o.voice, o.vmute);
  assert.equal(v.members.size, 0);
  assert.equal(of(a, 'vx').at(-1).why, 'off'); assert.equal(of(b, 'vx').at(-1).why, 'off');
  assert.deepEqual(v.message(a, { vb: 2 }), null);
  assert.deepEqual(v.message(a, { vo: 1 }), { t: 'vx', why: 'off' });
});
