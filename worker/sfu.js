// Proximity voice: the relay side (V1, BUILD-SPEC §1, §3; owner decision 16). Voice goes through Cloudflare Realtime's
// SFU, never peer to peer, so no player ever sees another's IP address. The Room decides who hears whom; this file only
// does what the Room has signed for. No `cloudflare:` import (V10): it is unit-tested in plain Node.
//
// Signalling is HTTP (`POST /api/voice`, JSON) because an SDP is several KB and the game socket caps messages at 1,500
// characters. Every call carries proof from the Room:
//   new     { op, rid, sid, exp, tk, sdp?, mid? }      tk = sig('new', rid, sid, exp), from the Room's `vs` message.
//           -> { sess, mid, own, sdp? }               own = sig('own', rid, sid, sess, mid): the caller owns `sess`.
//           sdp + mid publish the microphone as track TRACK; without them the session only listens.
//   pull    { op, rid, sid, sess, mid, own, pulls:[[talkerSess, exp, g]] }   g = sig('pull', sess, talkerSess, exp), from `vn`
//           -> { sdp (an offer to answer with renego), tracks:[{mid, sess}], refused }
//   renego  { op, rid, sid, sess, mid, own, sdp }      -> { ok }
//   close   { op, rid, sid, sess, mid, own, mids:[], sdp? }   -> { ok, sdp? }
//
// Modes (env NAMES only; values live in .dev.vars or Worker secrets, never in the repo):
//   VOICE_FAKE=1                fake relay: no network at all, made-up sessions and SDP. For local tests only.
//   CF_REALTIME_APP_ID          Cloudflare Realtime app id                          (OWNER: create the app)
//   CF_REALTIME_APP_TOKEN       its API token (a Worker secret)                     (OWNER)
//   VOICE_SECRET                >= 16 random chars, signs tickets and grants (a Worker secret, also read by Rooms)
// With neither fake mode nor all three set, /api/voice answers 503 and the World keeps voice off.

export const TRACK = 'mic';                       // every published microphone track has this name
export const FAKE_KEY = 'voice-fake-local-only';  // signing key in fake mode only (nothing is relayed then)
export const TICKET_MS = 60000;                   // how long a `vs` ticket may be used to open a session
export const GRANT_MS = 30000;                    // how long a `vn` grant may be used to pull a voice
export const BODY_MAX = 32768, SDP_MAX = 16000, PULLS_MAX = 16;
const API = 'https://rtc.live.cloudflare.com/v1/apps/';

const truthy = (v) => !!v && v !== '0' && v !== 'false';
export const isFake = (env) => truthy(env?.VOICE_FAKE);
export const hasProvider = (env) => !!(env?.CF_REALTIME_APP_ID && env?.CF_REALTIME_APP_TOKEN && keyFor(env, false));
// The signing key: the fixed fake key in fake mode, else VOICE_SECRET (null when missing or too short).
export function keyFor(env, fake = isFake(env)) {
  if (fake) return FAKE_KEY;
  const s = env?.VOICE_SECRET;
  return typeof s === 'string' && s.length >= 16 ? s : null;
}

// ---- signatures (HMAC-SHA256, first 16 bytes, base64url: 22 characters)
const enc = new TextEncoder();
const keyCache = new Map();
function hkey(secret) {
  let k = keyCache.get(secret);
  if (!k) { k = crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); keyCache.set(secret, k); }
  return k;
}
const b64url = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export async function sign(secret, ...parts) {
  const mac = await crypto.subtle.sign('HMAC', await hkey(secret), enc.encode(parts.map(String).join('|')));
  return b64url(new Uint8Array(mac).slice(0, 16));
}
export async function verify(secret, mac, ...parts) {
  if (!secret || typeof mac !== 'string' || mac.length !== 22) return false;
  const want = await sign(secret, ...parts);
  let d = 0;
  for (let i = 0; i < 22; i++) d |= want.charCodeAt(i) ^ mac.charCodeAt(i);
  return d === 0;
}
export const randomId = (n = 12) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');

// ---- the relay client. fetchImpl is injectable so tests never touch the network.
export function makeSfu(env, { fetch: fetchImpl = globalThis.fetch } = {}) {
  if (isFake(env)) return fakeSfu();
  if (!hasProvider(env)) return null;
  const base = API + encodeURIComponent(env.CF_REALTIME_APP_ID);
  const call = async (method, path, body) => {
    const res = await fetchImpl(base + path, { method, headers: { Authorization: `Bearer ${env.CF_REALTIME_APP_TOKEN}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const out = await res.json().catch(() => null);
    if (!res.ok || !out || out.errorCode) throw Object.assign(new Error(`relay ${res.status} ${out?.errorCode || ''}`.trim()), { status: res.status });
    return out;
  };
  return {
    fake: false,
    async open(sdp, mid) {
      const s = await call('POST', '/sessions/new');
      const sess = s.sessionId;
      if (!sdp) return { sess };
      const t = await call('POST', `/sessions/${sess}/tracks/new`, { sessionDescription: { type: 'offer', sdp }, tracks: [{ location: 'local', mid, trackName: TRACK }] });
      return { sess, sdp: t.sessionDescription?.sdp };
    },
    async pull(sess, talkers) {
      const t = await call('POST', `/sessions/${sess}/tracks/new`, { tracks: talkers.map((s) => ({ location: 'remote', sessionId: s, trackName: TRACK })) });
      return { sdp: t.sessionDescription?.sdp, renego: !!t.requiresImmediateRenegotiation, tracks: (t.tracks || []).map((x) => ({ mid: x.mid, sess: x.sessionId, error: x.errorCode })) };
    },
    async renego(sess, sdp) { await call('PUT', `/sessions/${sess}/renegotiate`, { sessionDescription: { type: 'answer', sdp } }); return { ok: true }; },
    async close(sess, mids, sdp, force = false) {
      const t = await call('PUT', `/sessions/${sess}/tracks/close`, { tracks: mids.map((mid) => ({ mid })), force: !!force, ...(sdp ? { sessionDescription: { type: 'offer', sdp } } : {}) });
      return { ok: true, sdp: t.sessionDescription?.sdp };
    },
  };
}

// No network: what the relay would answer, made up. `log` records every call for tests.
export function fakeSfu() {
  const log = [];
  return {
    fake: true, log,
    async open(sdp, mid) { const sess = 'f' + randomId(); log.push(['open', sess, mid || '']); return sdp ? { sess, sdp: 'v=0 fake-answer' } : { sess }; },
    async pull(sess, talkers) { log.push(['pull', sess, talkers]); return { sdp: 'v=0 fake-offer', renego: true, tracks: talkers.map((s, i) => ({ mid: String(i + 1), sess: s })) }; },
    async renego(sess) { log.push(['renego', sess]); return { ok: true }; },
    async close(sess, mids, sdp, force) { log.push(['close', sess, mids, !!force]); return { ok: true }; },
  };
}

// ---- POST /api/voice
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const isRid = (s) => typeof s === 'string' && /^[0-9a-f]{8,32}$/.test(s);
const isSess = (s) => typeof s === 'string' && /^[\w-]{1,64}$/.test(s);
const isMid = (s) => typeof s === 'string' && /^[\w-]{0,16}$/.test(s);
const isSdp = (s) => typeof s === 'string' && s.length > 0 && s.length <= SDP_MAX;

// gate (the Room this request is for: worker/room/voice.js gateFor) closes the replay holes a stateless check leaves
// (abuse review, Wave 4): ask() -> refusal or null (switch on, per-address rate); ticket(b) -> refusal or null (each
// ticket opens one session); own(b) -> refusal or null (the session is the one this seat claimed, now); take(b, sessList)
// -> the talker sessions not yet pulled on this grant (marks them); give(b, sessList) unmarks ones the relay did not
// deliver. The Worker always routes /api/voice through the Room (worker/index.js); without a gate only the signatures hold.
export async function handleVoice(req, env, { sfu = null, now = Date.now(), gate = null } = {}) {
  if (req.method !== 'POST') return json({ error: 'post only' }, 405);
  const fake = isFake(env), key = keyFor(env, fake);
  const relay = sfu || makeSfu(env);
  if (!key || !relay) return json({ error: 'voice off' }, 503);
  const text = await req.text();
  if (text.length > BODY_MAX) return json({ error: 'too big' }, 413);
  let b;
  try { b = JSON.parse(text); } catch (e) { return json({ error: 'bad json' }, 400); }
  if (!b || typeof b !== 'object' || !isRid(b.rid) || !Number.isInteger(b.sid) || b.sid < 1 || b.sid > 1e9) return json({ error: 'bad request' }, 400);
  const no = gate?.ask?.();
  if (no) return json({ error: no }, no === 'slow' ? 429 : 403);
  try {
    if (b.op === 'new') {
      const mid = b.mid ?? '';
      if (!Number.isFinite(b.exp) || b.exp < now || b.exp > now + TICKET_MS + 5000 || !isMid(mid) || (b.sdp !== undefined && !isSdp(b.sdp)) || (!!b.sdp !== !!mid)) return json({ error: 'bad request' }, 400);
      if (!(await verify(key, b.tk, 'new', b.rid, b.sid, b.exp))) return json({ error: 'no ticket' }, 403);
      const used = gate?.ticket?.(b);
      if (used) return json({ error: used }, 403);
      const s = await relay.open(b.sdp, mid);
      return json({ sess: s.sess, mid, own: await sign(key, 'own', b.rid, b.sid, s.sess, mid), ...(s.sdp ? { sdp: s.sdp } : {}) });
    }
    const mid = b.mid ?? '';
    if (!isSess(b.sess) || !isMid(mid)) return json({ error: 'bad request' }, 400);
    if (!(await verify(key, b.own, 'own', b.rid, b.sid, b.sess, mid))) return json({ error: 'not yours' }, 403);
    const gone = gate?.own?.(b);
    if (gone) return json({ error: gone }, 403);
    if (b.op === 'pull') {
      if (!Array.isArray(b.pulls) || !b.pulls.length || b.pulls.length > PULLS_MAX) return json({ error: 'bad request' }, 400);
      const ok = [];
      for (const g of b.pulls) {
        if (!Array.isArray(g) || !isSess(g[0]) || g[0] === b.sess || !Number.isFinite(g[1]) || g[1] < now || g[1] > now + GRANT_MS + 5000) continue;
        if (!ok.includes(g[0]) && (await verify(key, g[2], 'pull', b.sess, g[0], g[1]))) ok.push(g[0]);
      }
      const fresh = gate?.take ? gate.take(b, ok) : ok;
      if (!fresh.length) return json({ error: 'no grant', refused: b.pulls.length }, 403);
      let r;
      try { r = await relay.pull(b.sess, fresh); } catch (e) { gate?.give?.(b, fresh); throw e; }
      const got = new Set((r.tracks || []).filter((t) => t && !t.error && t.mid).map((t) => t.sess));
      gate?.give?.(b, fresh.filter((t) => !got.has(t)));
      return json({ ...r, refused: b.pulls.length - fresh.length });
    }
    if (b.op === 'renego') { if (!isSdp(b.sdp)) return json({ error: 'bad request' }, 400); return json(await relay.renego(b.sess, b.sdp)); }
    if (b.op === 'close') {
      if (!Array.isArray(b.mids) || !b.mids.length || b.mids.length > PULLS_MAX || !b.mids.every((m) => isMid(m) && m) || (b.sdp !== undefined && !isSdp(b.sdp))) return json({ error: 'bad request' }, 400);
      return json(await relay.close(b.sess, b.mids, b.sdp, false));
    }
    return json({ error: 'bad op' }, 400);
  } catch (e) {
    return json({ error: 'relay failed' }, 502);
  }
}
