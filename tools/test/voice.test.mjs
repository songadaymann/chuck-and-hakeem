// V1: proximity voice, server side. Room voice (worker/room/voice.js), the relay endpoint (worker/sfu.js) and the
// World's switch, mutes and cost (worker/world/voice.js). No network: VOICE_FAKE, or an injected fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeVoice, TALK_BIT } from '../../worker/room/voice.js';
import { handleVoice, makeSfu, sign, verify, keyFor, FAKE_KEY, TRACK, TICKET_MS } from '../../worker/sfu.js';
import { voiceIn, voiceOut, voiceState, voiceOf, voiceAdmin, VOICE_COST } from '../../worker/world/voice.js';
import { applyAdmin } from '../../worker/world/admin.js';
import { makeStorage } from './lib/storage.mjs';

const FAKE = { VOICE_FAKE: '1' };
const ON = { on: true, fake: true, range: 30, full: 6, most: 8, pushToTalk: true, minDug: 0 };
const sock = () => ({ out: [], send(s) { this.out.push(JSON.parse(s)); } });
const player = (sid, x, z, hid) => ({ sid, x, z, flags: 0, dug: 10, saved: 10, hid: hid ?? 'abcdefghi' + 'abcdefghijklmnopqrstuvwxyz234567'[sid], ws: sock(), left: false });
const of = (p, t) => p.ws.out.filter((m) => m.t === t);
const post = (body) => new Request('http://localhost/api/voice', { method: 'POST', body: JSON.stringify(body) });

// A player joins voice the way a browser would: vo:1 -> ticket, POST op:new -> session, vo:[sess,mid,own].
async function join(v, p, env = FAKE, talk = true) {
  assert.equal(v.message(p, { vo: 1 }), null);
  await v.idle();
  const t = of(p, 'vs').at(-1);
  assert.ok(t && t.tk && t.rid === v.rid && t.sid === p.sid, 'got a ticket');
  const res = await handleVoice(post({ op: 'new', rid: t.rid, sid: t.sid, exp: t.exp, tk: t.tk, ...(talk ? { sdp: 'v=0 offer', mid: '0' } : {}) }), env, { now: t.exp - TICKET_MS });
  assert.equal(res.status, 200);
  const s = await res.json();
  v.message(p, { vo: [s.sess, s.mid, s.own] });
  await v.idle();
  assert.equal(of(p, 'vs').at(-1).sess, s.sess, 'session accepted');
  return s;
}

test('accept: with VOICE_FAKE, two sockets in range get vn, the one out of range gets none', async () => {
  let now = 1_000_000;
  const v = makeVoice({ now: () => now });
  v.fromWorld(ON, []);
  assert.equal(v.on, true);
  const a = player(1, 0, 0), b = player(2, 10, 0), c = player(3, 200, 0);
  const sa = await join(v, a), sb = await join(v, b); await join(v, c);
  now += 1000; v.fromWorld(ON, []); await v.idle();
  const va = of(a, 'vn').at(-1), vb = of(b, 'vn').at(-1);
  assert.deepEqual(va.n.map((r) => r[0]), [2]); assert.equal(va.n[0][1], sb.sess);
  assert.deepEqual(vb.n.map((r) => r[0]), [1]); assert.equal(vb.n[0][1], sa.sess);
  assert.equal(of(c, 'vn').length, 0, 'out of range: no vn at all');
  // the grant in vn lets a pull through the relay endpoint; the same grant for another session is refused
  const [, talker, exp, g] = va.n[0];
  const pull = { op: 'pull', rid: v.rid, sid: 1, sess: sa.sess, mid: sa.mid, own: sa.own, pulls: [[talker, exp, g]] };
  const ok = await handleVoice(post(pull), FAKE, { now });
  assert.equal(ok.status, 200);
  assert.deepEqual((await ok.json()).tracks.map((t) => t.sess), [sb.sess]);
  const sc = c.ws.out.find((m) => m.sess && m.t === 'vs').sess;
  const stolen = await handleVoice(post({ ...pull, sess: sc, sid: 3, own: await sign(FAKE_KEY, 'own', v.rid, 3, sc, '0'), mid: '0' }), FAKE, { now });
  assert.equal(stolen.status, 403, 'a grant is for one listener only');
  // b walks away: a's list empties (one vn with n:[]), b's too
  b.x = 100; now += 1000; v.fromWorld(ON, []); await v.idle();
  assert.deepEqual(of(a, 'vn').at(-1).n, []); assert.deepEqual(of(b, 'vn').at(-1).n, []);
  // nothing new when nothing changed
  const before = a.ws.out.length; now += 1000; v.fromWorld(ON, []); await v.idle();
  assert.equal(a.ws.out.length, before);
});

test('accept: voice.on=false refuses every vo; the kill switch drops everyone', async () => {
  const v = makeVoice();
  v.fromWorld({ ...ON, on: false, why: 'off' }, []);
  for (const vo of [1, 2, 0, ['s', '0', 'x'.repeat(22)]]) assert.deepEqual(v.message(player(1, 0, 0), { vo }), { t: 'vx', why: 'off' });
  assert.deepEqual(v.reports(), []);
  // on without a key (real mode, Room has no env): still refused
  v.fromWorld({ ...ON, fake: false }, []);
  assert.equal(v.on, false);
  assert.deepEqual(v.message(player(1, 0, 0), { vo: 1 }), { t: 'vx', why: 'off' });
  // on, two members, then off: both get vx with the World's reason and later vo is refused
  v.fromWorld(ON, []);
  const a = player(1, 0, 0), b = player(2, 5, 0);
  await join(v, a); await join(v, b);
  v.fromWorld({ ...ON, on: false, why: 'spend' }, []);
  assert.equal(of(a, 'vx').at(-1).why, 'spend'); assert.equal(of(b, 'vx').at(-1).why, 'spend');
  assert.equal(v.members.size, 0);
  assert.deepEqual(v.message(a, { vo: 1 }), { t: 'vx', why: 'spend' });
});

test('kill switch with a real relay closes each talker track at the relay (force)', async () => {
  const calls = [];
  const sfu = { close: async (...a) => { calls.push(a); return { ok: true }; } };
  const env = { VOICE_SECRET: 'x'.repeat(32) };
  const v = makeVoice({ env, sfu });
  v.fromWorld({ ...ON, fake: false }, []);
  assert.equal(v.on, true);
  const a = player(1, 0, 0);
  v.message(a, { vo: [ 'sessA', '0', await sign(env.VOICE_SECRET, 'own', v.rid, 1, 'sessA', '0') ] }); await v.idle();
  assert.equal(v.members.size, 1);
  v.fromWorld({ ...ON, fake: false, on: false, why: 'off' }, []); await v.idle();
  assert.deepEqual(calls, [['sessA', ['0'], undefined, true]]);
});

test('a forged session proof is refused', async () => {
  const v = makeVoice(); v.fromWorld(ON, []);
  const a = player(1, 0, 0);
  v.message(a, { vo: ['fsess', '0', 'A'.repeat(22)] }); await v.idle();
  assert.equal(of(a, 'vx').at(-1).why, 'bad'); assert.equal(v.members.size, 0);
});

test('block is mutual; unblock restores; report blocks and goes to the World by hid', async () => {
  let now = 5_000_000;
  const v = makeVoice({ now: () => now }); v.fromWorld(ON, []);
  const a = player(1, 0, 0), b = player(2, 3, 0);
  await join(v, a); await join(v, b);
  now += 1000; v.fromWorld(ON, []); await v.idle();
  assert.equal(of(a, 'vn').at(-1).n.length, 1);
  assert.deepEqual(v.message(a, { vb: 2 }), { t: 'vs', blk: [2] }); await v.idle();
  assert.deepEqual(of(a, 'vn').at(-1).n, []); assert.deepEqual(of(b, 'vn').at(-1).n, [], 'b no longer hears a either');
  v.message(a, { vu: 2 }); await v.idle();
  assert.equal(of(a, 'vn').at(-1).n.length, 1); assert.equal(of(b, 'vn').at(-1).n.length, 1);
  v.message(b, { rp: 1 }); v.message(b, { rp: 1 }); await v.idle();
  assert.deepEqual(of(b, 'vn').at(-1).n, []);
  assert.deepEqual(v.reports().filter((r) => r[0] === 0).map((r) => r.slice(0, 3)), [[0, b.hid, a.hid]], 'one report per pair, by hid');
});

test('nearest `most` only; muted and listen-only players are never offered; talking seconds counted', async () => {
  let now = 9_000_000;
  const v = makeVoice({ now: () => now }); v.fromWorld({ ...ON, most: 2 }, []);
  const L = player(1, 0, 0), ps = [2, 3, 4].map((s) => player(s, s * 2, 0)), quiet = player(5, 1, 0);
  await join(v, L); for (const p of ps) await join(v, p); await join(v, quiet, FAKE, false);
  now += 1000; v.fromWorld({ ...ON, most: 2 }, []); await v.idle();
  assert.deepEqual(of(L, 'vn').at(-1).n.map((r) => r[0]), [2, 3], 'nearest two talkers; the listen-only one is skipped');
  v.fromWorld({ ...ON, most: 2 }, [ps[0].hid]); await v.idle();
  assert.equal(of(ps[0], 'vx').at(-1).why, 'muted');
  assert.deepEqual(of(L, 'vn').at(-1).n.map((r) => r[0]), [3, 4]);
  v.reports();
  for (const p of ps) p.flags = TALK_BIT;
  now += 2000; v.fromWorld({ ...ON, most: 2 }, [ps[0].hid]);
  const usage = v.reports().find((r) => r[0] === 1);
  assert.ok(usage && usage[1] >= 4, `listener-talker seconds counted: ${usage}`);
});

test('relay endpoint: tickets, expiry, sizes, and 503 with no relay configured', async () => {
  const now = 1e12;
  const tk = await sign(FAKE_KEY, 'new', 'abcdef0123456789', 7, now + 1000);
  assert.equal((await handleVoice(post({ op: 'new', rid: 'abcdef0123456789', sid: 7, exp: now + 1000, tk }), FAKE, { now })).status, 200);
  assert.equal((await handleVoice(post({ op: 'new', rid: 'abcdef0123456789', sid: 8, exp: now + 1000, tk }), FAKE, { now })).status, 403, 'ticket is for sid 7');
  assert.equal((await handleVoice(post({ op: 'new', rid: 'abcdef0123456789', sid: 7, exp: now + 1000, tk }), FAKE, { now: now + 2000 })).status, 400, 'expired');
  assert.equal((await handleVoice(post({ op: 'new', rid: 'abcdef0123456789', sid: 7, exp: now + 1000, tk, sdp: 'x'.repeat(20000), mid: '0' }), FAKE, { now })).status, 400);
  assert.equal((await handleVoice(new Request('http://localhost/api/voice'), FAKE)).status, 405);
  assert.equal((await handleVoice(post({ op: 'new' }), {})).status, 503, 'no fake, no provider: off');
  assert.equal((await handleVoice(post({ op: 'new' }), { CF_REALTIME_APP_ID: 'a', CF_REALTIME_APP_TOKEN: 'b' })).status, 503, 'no VOICE_SECRET: off');
  assert.equal(keyFor({ VOICE_SECRET: 'short' }, false), null);
  assert.equal(await verify(FAKE_KEY, tk, 'new', 'abcdef0123456789', 7, now + 1000), true);
});

test('real relay client: request shapes against an injected fetch (no network)', async () => {
  const seen = [];
  const fetch = async (url, init) => {
    seen.push([init.method, url.replace(/^https:\/\/rtc\.live\.cloudflare\.com\/v1\/apps\/APP/, ''), init.headers.Authorization, init.body ? JSON.parse(init.body) : null]);
    if (url.endsWith('/sessions/new')) return Response.json({ sessionId: 'S1' });
    return Response.json({ sessionDescription: { type: 'answer', sdp: 'ans' }, requiresImmediateRenegotiation: true, tracks: [{ mid: '3', sessionId: 'S2' }] });
  };
  const sfu = makeSfu({ CF_REALTIME_APP_ID: 'APP', CF_REALTIME_APP_TOKEN: 'TOKEN', VOICE_SECRET: 'y'.repeat(20) }, { fetch });
  assert.deepEqual(await sfu.open('offer', '0'), { sess: 'S1', sdp: 'ans' });
  await sfu.pull('S1', ['S2']);
  await sfu.close('S1', ['0'], undefined, true);
  assert.deepEqual(seen.map((s) => [s[0], s[1]]), [['POST', '/sessions/new'], ['POST', '/sessions/S1/tracks/new'], ['POST', '/sessions/S1/tracks/new'], ['PUT', '/sessions/S1/tracks/close']]);
  assert.equal(seen[0][2], 'Bearer TOKEN');
  assert.deepEqual(seen[1][3].tracks, [{ location: 'local', mid: '0', trackName: TRACK }]);
  assert.deepEqual(seen[2][3].tracks, [{ location: 'remote', sessionId: 'S2', trackName: TRACK }]);
  assert.equal(seen[3][3].force, true);
  assert.equal(makeSfu({}), null);
});

// ---- World side
const core = (env = {}, ctl2voice = {}) => {
  const c = { env, storage: makeStorage(), ctl2: { kind: { event: {}, person: {} }, pile: {}, site: {}, voice: ctl2voice }, spent: 0, lim: 0,
    charge(now, usd) { this.spent += usd; }, limited() { return this.lim; } };
  return c;
};

test('World: off by default; on needs the switch and a relay; busy and spend turn it off', async () => {
  const now = Date.parse('2027-03-01T12:00:00Z');
  assert.deepEqual(voiceOut(core(FAKE), 'pa', now).voice.on, false, 'CFG.voice.on is false');
  assert.equal(voiceState(core({}, { on: true }), now).why, 'noprov');
  const c = core(FAKE);
  assert.deepEqual(await applyAdmin(c, { voice: { on: true, range: 40, most: 99 } }, now), ['voice']);
  assert.equal(c.ctl2.voice.most, undefined, 'out of range ignored');
  const out = voiceOut(c, 'pa', now);
  assert.equal(out.voice.on, true); assert.equal(out.voice.fake, true); assert.equal(out.voice.range, 40); assert.deepEqual(out.vmute, []);
  c.lim = 1; assert.equal(voiceState(c, now).why, 'busy'); c.lim = 0;
  // cost: an hour of one talking stream at 50 kbps = 0.0225 GB
  voiceIn(c, { rp: [[1, 3600]] }, now);
  const usd = 3600 * VOICE_COST.kbps * 125 / 1e9 * VOICE_COST.usdPerGB;
  assert.ok(Math.abs(c.spent - usd) < 1e-12 && usd > 0.001 && usd < 0.0012, `charged ${c.spent}`);
  await applyAdmin(c, { voice: { perDay: 0.001 } }, now);
  assert.equal(voiceState(c, now).why, 'spend');
  assert.equal(voiceState(c, now + 86400000).on, true, 'a new day resets voice spend');
  // kill switch
  await applyAdmin(c, { voice: { on: false } }, now);
  assert.equal(voiceOut(c, 'pa', now).voice.on, false);
  await applyAdmin(c, { voice: null }, now);
  assert.deepEqual(c.ctl2.voice, {});
  assert.equal(voiceOf(c).range, 30);
});

test('World: reportsToMute different reporters mute a hid for muteHours; stored; admin vmute', async () => {
  const now = Date.parse('2027-03-01T12:00:00Z');
  const c = core(FAKE, { on: true });
  const t = 'tttttttttt';
  voiceIn(c, { rp: [[0, 'aaaaaaaaaa', t], [0, 'aaaaaaaaaa', t], [0, 'bbbbbbbbbb', t]] }, now);
  assert.deepEqual(voiceOut(c, 'pa', now).vmute, [], 'two different reporters are not enough');
  voiceIn(c, { rp: [[0, 'cccccccccc', t], [0, 'not a hid', t]] }, now);
  assert.deepEqual(voiceOut(c, 'pa', now).vmute, [t]);
  await new Promise((r) => setTimeout(r, 0));
  assert.ok((await c.storage.get('vmute'))[t] > now, 'stored');
  assert.deepEqual(voiceOut(c, 'pa', now + 25 * 3600000).vmute, [], 'expires after muteHours');
  await applyAdmin(c, { vmute: { del: [t], add: ['dddddddddd', 'BAD'] } }, now);
  assert.deepEqual(voiceOut(c, 'pa', now).vmute, ['dddddddddd']);
  assert.equal(voiceAdmin(c, now).muted, 1);
  // a fresh World loads them back
  const c2 = core(FAKE); c2.storage = c.storage;
  voiceOut(c2, 'pa', now); await c2.vx.loading;
  assert.deepEqual(voiceOut(c2, 'pa', now).vmute, ['dddddddddd']);
});
