// Room v2: proximity voice (V1, BUILD-SPEC §2.6, §3; owner decision 16). No `cloudflare:` import (V10).
//
// Voice ships dark: while the World says voice is off (the default, CFG.voice.on = false) every `vo` is refused with
// `vx` and nothing is relayed. Media never touches the Room: it goes browser -> Cloudflare Realtime SFU -> browser
// (worker/sfu.js). The Room only decides who may hear whom, and signs for it.
//
// Browser -> Room (on the game socket):
//   vo: 1                  ask to join voice   -> { t:'vs', on:1, rid, sid, exp, tk, talk, cfg:{range,full,most,ptt} }
//   vo: [sess, mid, own]   "this relay session is mine" (from POST /api/voice op:new) -> { t:'vs', on:1, sess }
//   vo: 2                  send my `vn` again with fresh grants          vo: 0   leave voice -> { t:'vx', why:'bye' }
//   vb: sid                block (mutual: neither hears the other)       vu: sid  unblock
//   rp: sid                report (also blocks); goes to the World as `rp` with hids, never names or text
// Room -> browser:
//   vs  voice state (above; also { t:'vs', blk:[sid] } after a block change)
//   vn  { t:'vn', n:[[sid, talkerSess, exp, grant]] }: everyone you may hear now, nearest first, at most `most`.
//       Sent when that list changes (an empty list only after a non-empty one). Pull each with POST /api/voice op:pull.
//   vx  { t:'vx', why }: refused or stopped (off | muted | bad | bye | <World why: spend, busy, noprov>).
// Mute of yourself and push-to-talk are the browser's (V2): it stops sending; flag bit 8 (talking) says when it sends.
//
// The Room shell calls makeVoice() with no arguments today. Without `env` it can only sign in fake mode (the World says
// `fake` when VOICE_FAKE is set); real mode needs makeVoice({ env }) so it can read VOICE_SECRET (refused 'off' otherwise).
// fromWorld() runs once per World sync (~1 s) and is this module's tick; tick(now) may also be called by the shell.
import { CFG } from '../../shared/config.js';
import { sign, keyFor, makeSfu, randomId, TICKET_MS, GRANT_MS } from '../sfu.js';

export const TALK_BIT = 1 << 8;     // flags bit 8: talking (BUILD-SPEC §2.6)
const isSid = (v) => Number.isInteger(v) && v >= 1 && v <= 1e9;
const send = (p, msg) => { try { p.ws?.send(JSON.stringify(msg)); } catch (e) { /* closing */ } };
const who = (p) => p.hid || `sid:${p.sid}`;   // blocks and reports are kept by hid (server-only), never by name

export function makeVoice(opts = {}) {
  const env = opts.env || null, clock = opts.now || Date.now;
  let sfu = opts.sfu || null;
  const v = {
    on: false, fake: false, why: 'off', cfg: { ...CFG.voice }, mute: [],
    rid: randomId(8),              // this Room instance: tickets and session proofs are bound to it
    members: new Map(),            // sid -> { p, sess, mid, sent:'' }
    blocks: new Map(),             // hid -> Set(hid) this person blocked (kept while this Room lives; V3 persists in `blk`)
    rp: [], reported: new Set(), pairSec: 0, lastTick: 0,
    work: Promise.resolve(),       // async sends (signing) in order; tests await idle()

    key() { return keyFor(env || {}, this.fake); },
    later(fn) { this.work = this.work.then(fn).catch(() => {}); return this.work; },
    idle() { return this.work; },
    blocked(a, b) { return !!(this.blocks.get(who(a))?.has(who(b)) || this.blocks.get(who(b))?.has(who(a))); },
    muted(p) { return !!p.hid && this.mute.includes(p.hid); },
    canTalk(p) { return !this.muted(p) && (p.dug || 0) >= (this.cfg.minDug || 0); },

    // The World's `voice` / `vmute` from each sync. Turning off (kill switch, spend cap) drops everyone at once.
    fromWorld(voice, vmute) {
      const was = this.on;
      this.mute = Array.isArray(vmute) ? vmute.filter((h) => typeof h === 'string') : [];
      this.fake = !!voice?.fake;
      if (voice && typeof voice === 'object') for (const k of ['range', 'full', 'most', 'pushToTalk', 'minDug']) if (voice[k] !== undefined) this.cfg[k] = voice[k];
      this.on = voice?.on === true && !!this.key();
      this.why = this.on ? '' : (voice?.on === true ? 'off' : voice?.why || 'off');
      if (was && !this.on) this.dropAll(this.why);
      if (!this.on) return;
      for (const m of [...this.members.values()]) if (this.muted(m.p) && m.mid) this.leave(m.p, 'muted');
      this.tick(clock());
    },

    message(p, m) {
      let out = null;
      if (m.vo !== undefined) out = this.join(p, m.vo);
      if (!this.on) return m.vo !== undefined ? { t: 'vx', why: this.why || 'off' } : null;
      if (isSid(m.vb)) out = this.block(p, m.vb, true);
      if (isSid(m.vu)) out = this.block(p, m.vu, false);
      if (isSid(m.rp)) out = this.report(p, m.rp);
      return out;
    },

    join(p, vo) {
      if (!this.on) return { t: 'vx', why: this.why || 'off' };
      if (vo === 0) { this.leave(p, null); return { t: 'vx', why: 'bye' }; }
      if (vo === 1) {
        const key = this.key(), exp = clock() + TICKET_MS, sid = p.sid, rid = this.rid, talk = this.canTalk(p);
        const cfg = { range: this.cfg.range, full: this.cfg.full, most: this.cfg.most, ptt: !!this.cfg.pushToTalk };
        this.later(async () => send(p, { t: 'vs', on: 1, rid, sid, exp, tk: await sign(key, 'new', rid, sid, exp), talk, cfg }));
        return null;
      }
      if (vo === 2) { const mm = this.members.get(p.sid); if (mm && mm.p === p) mm.sent = ''; this.tick(clock()); return null; }
      if (Array.isArray(vo) && typeof vo[0] === 'string' && typeof vo[1] === 'string' && typeof vo[2] === 'string' && vo[0].length <= 64 && vo[1].length <= 16) {
        const [sess, mid, own] = vo, key = this.key(), rid = this.rid;
        this.later(async () => {
          const ok = this.on && !p.left && own === (await sign(key, 'own', rid, p.sid, sess, mid));
          if (!ok) return send(p, { t: 'vx', why: 'bad' });
          const old = this.members.get(p.sid);
          if (old && old.p !== p) this.members.delete(p.sid);
          // a muted or not-yet-allowed speaker may still listen: their track is never offered to anyone
          this.members.set(p.sid, { p, sess, mid: this.canTalk(p) ? mid : '', sent: '' });
          send(p, { t: 'vs', on: 1, sess });
          this.tick(clock());
        });
        return null;
      }
      return { t: 'vx', why: 'bad' };
    },

    leave(p, why) {
      const m = this.members.get(p.sid);
      if (!m || m.p !== p) return;
      this.members.delete(p.sid);
      if (why) send(p, { t: 'vx', why });
      if (m.mid && sfu) this.later(() => sfu.close(m.sess, [m.mid], undefined, true));   // the relay stops it for everyone
    },

    dropAll(why) {
      if (!sfu && env && !this.fake) sfu = makeSfu(env);
      for (const m of [...this.members.values()]) this.leave(m.p, why || 'off');
    },

    block(p, sid, on) {
      const t = this.members.get(sid)?.p;
      if (!t || t === p) return null;
      const mine = this.blocks.get(who(p)) || new Set();
      if (on) mine.add(who(t)); else mine.delete(who(t));
      if (mine.size) this.blocks.set(who(p), mine); else this.blocks.delete(who(p));
      this.tick(clock());
      return { t: 'vs', blk: [...this.members.values()].filter((m) => mine.has(who(m.p))).map((m) => m.p.sid) };
    },

    report(p, sid) {
      const t = this.members.get(sid)?.p;
      if (!t || t === p) return null;
      const pair = who(p) + '>' + who(t);
      if (!this.reported.has(pair) && p.hid && t.hid && this.rp.length < 200) { this.reported.add(pair); this.rp.push([0, p.hid, t.hid]); }
      return this.block(p, sid, true);
    },

    // Who hears whom. Each listener gets the talkers within range, not blocked either way and not muted, nearest
    // first, at most `most`. Also counts listener-talker seconds while the talker's talking bit is set (the cost).
    tick(now = clock()) {
      if (!this.on) return;
      for (const [sid, m] of this.members) if (m.p.left || !m.p.ws) this.members.delete(sid);
      const dt = this.lastTick ? Math.min(now - this.lastTick, 5000) / 1000 : 0;
      this.lastTick = now;
      const range = Number(this.cfg.range) || 0, most = Math.max(1, Math.floor(this.cfg.most || 1)), all = [...this.members.values()];
      for (const L of all) {
        const hear = [];
        for (const T of all) {
          if (T === L || !T.mid || this.muted(T.p) || this.blocked(L.p, T.p)) continue;
          const d = Math.hypot(T.p.x - L.p.x, T.p.z - L.p.z);
          if (d <= range) hear.push([d, T]);
        }
        hear.sort((a, b) => a[0] - b[0] || a[1].p.sid - b[1].p.sid);
        const list = hear.slice(0, most).map(([, T]) => T);
        for (const T of list) if (T.p.flags & TALK_BIT) this.pairSec += dt;
        const key = list.map((T) => `${T.p.sid}:${T.sess}`).join(',');
        if (key === L.sent) continue;
        L.sent = key;
        if (!key && !L.everSent) continue;   // nobody in range, and nobody ever was: nothing to say
        L.everSent = true;
        const sk = this.key(), exp = now + GRANT_MS, sess = L.sess;
        this.later(async () => send(L.p, { t: 'vn', n: await Promise.all(list.map(async (T) => [T.p.sid, T.sess, exp, await sign(sk, 'pull', sess, T.sess, exp)])) }));
      }
    },

    // `rp` for the World's sync: [0, fromHid, toHid] per report, then [1, listener-talker seconds] since last time.
    reports() {
      const out = this.rp.splice(0);
      if (this.pairSec > 0) { out.push([1, Math.round(this.pairSec)]); this.pairSec = 0; }
      return out;
    },
  };
  return v;
}
