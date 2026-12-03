// V2 voice client: the pure parts, and the relay session against the real /api/voice handler in fake mode.
// Run: node --test src/voice/voice.test.mjs  (it lives with the client because tools/test/ is not V2's folder)
import test from 'node:test';
import assert from 'node:assert/strict';
import { distGain, panOf, planPulls, whyText, voiceAllowed, OFF_WHY } from './math.js';
import { Relay } from './rtc.js';
import { handleVoice, sign, FAKE_KEY, TICKET_MS, GRANT_MS } from '../../worker/sfu.js';

test('distGain: full up close, silent past range, falls in between', () => {
  assert.equal(distGain(0, 6, 30), 1);
  assert.equal(distGain(6, 6, 30), 1);
  assert.equal(distGain(30, 6, 30), 0);
  assert.equal(distGain(200, 6, 30), 0);
  const a = distGain(10, 6, 30), b = distGain(20, 6, 30);
  assert.ok(a < 1 && b > 0 && a > b, `${a} > ${b}`);
  assert.equal(distGain(NaN), 0);
  assert.equal(distGain(5, 10, 10), 1);
  assert.equal(distGain(11, 10, 10), 0);
});

test('panOf: right of the camera is positive, clamped', () => {
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  assert.ok(panOf(I, 5, 0, 0, 5) > 0);
  assert.ok(panOf(I, -5, 0, 0, 5) < 0);
  assert.equal(panOf(I, 1000, 0, 0, 0), 0.8);
  assert.equal(panOf(null, 1, 1, 1, 1), 0);
});

test('planPulls: pulls the new, drops the gone, ignores junk', () => {
  const have = new Map([['A', { sid: 1 }], ['B', { sid: 2 }]]);
  const p = planPulls(have, [[2, 'B', 9, 'g'], [3, 'C', 9, 'g'], ['x'], [4, 5, 6, 7]]);
  assert.deepEqual(p.pull.map((x) => x.sess), ['C']);
  assert.deepEqual(p.drop, ['A']);
  assert.deepEqual(planPulls(have, null).drop, ['A', 'B']);
  const many = Array.from({ length: 20 }, (_, i) => [i + 1, 's' + i, 9, 'g']);
  assert.equal(planPulls(new Map(), many).pull.length, 16);
});

test('nothing is allowed while the server says off', () => {
  assert.equal(voiceAllowed({ ok: false, capture: false, online: true }), false);
  assert.equal(voiceAllowed({ ok: true, capture: true, online: true }), false);
  assert.equal(voiceAllowed({ ok: true, capture: false, online: false }), false);
  assert.equal(voiceAllowed({ ok: true, capture: false, online: true }), true);
  for (const w of OFF_WHY) assert.match(whyText(w), /OFF/);
  assert.equal(whyText('bye'), '');
});

// The client's relay session against worker/sfu.js handleVoice with VOICE_FAKE: tickets and grants signed the way the
// Room signs them (worker/room/voice.js), no network.
test('Relay: listen-only session, pull by grant, drop, against the fake relay', async () => {
  const env = { VOICE_FAKE: '1' }, rid = 'abcdef0123456789', calls = [];
  const post = async (body) => {
    calls.push(body.op);
    const r = await handleVoice(new Request('http://x/api/voice', { method: 'POST', body: JSON.stringify(body) }), env);
    const out = await r.json();
    if (!r.ok) throw Object.assign(new Error(out.error), { status: r.status });
    return out;
  };
  const ticket = async (sid) => { const exp = Date.now() + TICKET_MS - 1000; return { rid, sid, exp, tk: await sign(FAKE_KEY, 'new', rid, sid, exp) }; };
  const fakes = [], gone = [];
  // talker: sid 2 opens a session (no RTCPeerConnection in Node, so listen-only; its sess stands in for a talker's)
  const talker = new Relay({ post, RTC: null });
  const t = await talker.open(await ticket(2), null);
  assert.match(t.sess, /^f/);
  const me = new Relay({ post, RTC: null, onFake: (s, sid) => fakes.push([s, sid]), onGone: (s) => gone.push(s) });
  const m = await me.open(await ticket(1), null);
  assert.ok(m.own && m.sess);
  // a bad ticket is refused
  await assert.rejects(new Relay({ post, RTC: null }).open({ ...(await ticket(3)), tk: 'x'.repeat(22) }, null), (e) => e.status === 403);
  // the Room's grant for listener 1 to hear talker 2
  const exp = Date.now() + GRANT_MS - 1000, g = await sign(FAKE_KEY, 'pull', m.sess, t.sess, exp);
  const plan = planPulls(me.talkers, [[2, t.sess, exp, g]]);
  const got = await me.pull(plan.pull);
  assert.deepEqual(got, [t.sess]);
  assert.equal(me.fake, true);
  assert.deepEqual(fakes, [[t.sess, 2]]);
  // a grant signed for someone else's session is refused
  await assert.rejects(me.pull([{ sid: 3, sess: 'fzzz', exp, g }]), (e) => e.status === 403);
  // the talker walks out of range: the next vn leaves them out
  const p2 = planPulls(me.talkers, []);
  assert.deepEqual(p2.drop, [t.sess]);
  await me.drop(p2.drop);
  assert.deepEqual(gone, [t.sess]);
  assert.equal(me.talkers.size, 0);
  assert.deepEqual(calls, ['new', 'new', 'new', 'pull', 'pull', 'close']);
  me.close(); talker.close();
});
