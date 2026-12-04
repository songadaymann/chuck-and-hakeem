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
//   rp: sid                report (also blocks); goes to the World as `rp` [0, fromHid, toHid, name] (name: the game's
//                          own generated name, for the moderators' page), never any text the player typed
// Room -> browser:
//   vs  voice state (above; also { t:'vs', blk:[sid] }: the people in voice here you blocked, sent when that changes,
//       so a reconnect shows UNBLOCK again; and { t:'vs', re:1 }: open your session again, see "V3" below)
//   vn  { t:'vn', n:[[sid, talkerSess, exp, grant]] }: everyone you may hear now, nearest first, at most `most`.
//       Sent when that list changes (an empty list only after a non-empty one). Pull each with POST /api/voice op:pull.
//   vx  { t:'vx', why }: refused or stopped (off | muted | bad | bye | <World why: spend, busy, noprov>).
// Mute of yourself and push-to-talk are the browser's (V2): it stops sending; flag bit 8 (talking) says when it sends.
//
// V3 (voice safety):
//   - Blocks are saved in the blocker's Players shard (`blk` table: code, other code) and read back when the player next
//     asks to join voice (vo:1), so a block survives reconnects and Room restarts. They are mutual: a pair is kept apart
//     when either one blocked the other. At most BLOCK_MAX per player.
//   - After a block or report, a blocker who is publishing is told { t:'vs', re:1 }: the browser opens a fresh session,
//     and when it is claimed the old published track is force-closed at the relay. So a dishonest listener who kept
//     pulling the old track (grants only gate the start of a pull) loses it.
//   - Report-mutes come from the World (`vmute`, 3 different reporters in a day by default): a muted talker's track is
//     force-closed at the relay and they are sent vx 'muted'; they may come back to listen only.
//   - The kill switch (World voice off) reaches each Room on its next sync (~1 s) and drops everyone at once.
// The Room shell calls makeVoice() with no arguments today. Without `env` it can only sign in fake mode (the World says
// `fake` when VOICE_FAKE is set); real mode needs makeVoice({ env }) so it can read VOICE_SECRET (refused 'off' otherwise).
// fromWorld() runs once per World sync (~1 s) and is this module's tick; tick(now) may also be called by the shell.
import { CFG } from '../../shared/config.js';
import { sign, keyFor, makeSfu, fakeSfu, randomId, TICKET_MS, GRANT_MS } from '../sfu.js';
import { shardName } from '../era.js';

export const TALK_BIT = 1 << 8;     // flags bit 8: talking (BUILD-SPEC §2.6)
const isSid = (v) => Number.isInteger(v) && v >= 1 && v <= 1e9;
const send = (p, msg) => { try { p.ws?.send(JSON.stringify(msg)); } catch (e) { /* closing */ } };
const who = (p) => p.hid || `sid:${p.sid}`;   // reports are kept by hid (server-only), never by name
const ident = (p) => p.code || who(p);         // blocks are kept by code (as the Players shard stores them)
export const BLOCK_MAX = 200;                  // most blocks one player keeps
export const REPORT_MIN_DUG = 1;               // m3 a reporter must have saved before their report counts toward a mute
export const HTTP_PER_MIN = 240;               // POST /api/voice calls one network address may make a minute (all its seats)

export function makeVoice(opts = {}) {
  const env = opts.env || null, clock = opts.now || Date.now;
  let sfu = opts.sfu || null;
  // The blocker's Players shard (only its block(code, other, on) is used). Injectable for tests.
  const shard = opts.shard || (env?.PLAYERS ? (code) => env.PLAYERS.get(env.PLAYERS.idFromName(shardName(code))) : null);
  const v = {
    on: false, fake: false, why: 'off', cfg: { ...CFG.voice }, mute: [],
    rid: randomId(8),              // this Room instance: tickets and session proofs are bound to it
    members: new Map(),            // sid -> { p, sess, mid, sent:'' }
    blocks: new Map(),             // ident -> Set(ident) this person blocked: the shard's list, plus changes since
    rp: [], reported: new Set(), pairSec: 0, lastTick: 0,
    http: new Map(), used: new Map(),   // gateFor: calls per address this minute; tickets already used (sid|exp -> exp)
    work: Promise.resolve(),       // async sends (signing) in order; tests await idle()

    key() { return keyFor(env || {}, this.fake); },
    later(fn) { this.work = this.work.then(fn).catch(() => {}); return this.work; },
    idle() { return this.work; },
    blocked(a, b) { return !!(this.blocks.get(ident(a))?.has(ident(b)) || this.blocks.get(ident(b))?.has(ident(a))); },
    relay() { if (!sfu) sfu = env ? makeSfu(env) : this.fake ? fakeSfu() : null; return sfu; },
    // The player's saved blocks, read from their shard once per connection (before their first ticket).
    async loadBlocks(p) {
      if (p.vblk || !p.code || !shard) return;
      p.vblk = true;
      try {
        const list = await shard(p.code).block(p.code, '', false);   // an invalid `other` changes nothing: just the list
        if (!Array.isArray(list) || !list.length) return;
        const mine = this.blocks.get(ident(p)) || new Set();
        for (const c of list.slice(0, BLOCK_MAX)) if (typeof c === 'string') mine.add(c);
        if (mine.size) this.blocks.set(ident(p), mine);
      } catch (e) { p.vblk = false; }   // the shard did not answer: try again on the next join
    },
    muted(p) { return !!p.hid && this.mute.includes(p.hid); },
    canTalk(p) { return !this.muted(p) && (p.dug || 0) >= (this.cfg.minDug || 0); },

    // The World's `voice` / `vmute` from each sync. Turning off (kill switch, spend cap) drops everyone at once.
    fromWorld(voice, vmute) {
      const was = this.on;
      this.mute = Array.isArray(vmute) ? vmute.filter((h) => typeof h === 'string') : [];
      this.fake = !!voice?.fake;
      if (voice && typeof voice === 'object') for (const k of ['range', 'full', 'most', 'pushToTalk', 'minDug', 'blockMax']) if (voice[k] !== undefined) this.cfg[k] = voice[k];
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
        this.later(async () => { await this.loadBlocks(p); send(p, { t: 'vs', on: 1, rid, sid, exp, tk: await sign(key, 'new', rid, sid, exp), talk, cfg }); });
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
          // a session replaced by a new one (re-publish after a block, or a mic upgrade): stop its old track for everyone
          if (old && old.sess !== sess && old.mid && this.relay()) this.later(() => this.relay().close(old.sess, [old.mid], undefined, true));
          // a muted or not-yet-allowed speaker may still listen: their track is never offered to anyone
          this.members.set(p.sid, { p, sess, mid: this.canTalk(p) ? mid : '', sent: '', blk: old?.p === p ? old.blk : undefined, grant: new Set(), pulled: new Set() });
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
      if (m.mid && this.relay()) this.later(() => this.relay().close(m.sess, [m.mid], undefined, true));   // the relay stops it for everyone
    },

    dropAll(why) {
      for (const m of [...this.members.values()]) this.leave(m.p, why || 'off');
    },

    block(p, sid, on) {
      const t = this.members.get(sid)?.p;
      if (!t || t === p) return null;
      const mine = this.blocks.get(ident(p)) || new Set(), had = mine.has(ident(t));
      if (on && !had && mine.size >= (Number.isInteger(this.cfg.blockMax) ? this.cfg.blockMax : BLOCK_MAX)) return null;   // tunable live (World voice settings)
      if (on) mine.add(ident(t)); else mine.delete(ident(t));
      if (mine.size) this.blocks.set(ident(p), mine); else this.blocks.delete(ident(p));
      // saved in the blocker's shard, so it holds after a reconnect (codes only; both must have one)
      if (had !== on && shard && p.code && t.code) this.later(() => shard(p.code).block(p.code, t.code, on));
      // a blocker who publishes opens a fresh session, so a listener still holding the old track loses it
      const me = this.members.get(p.sid);
      if (on && !had && me?.p === p && me.mid) send(p, { t: 'vs', re: 1 });
      const blk = this.blkOf(p);
      if (me?.p === p) me.blk = blk.join(',');   // told here, not again by tick
      this.tick(clock());
      return { t: 'vs', blk };
    },
    blkOf(p) { const mine = this.blocks.get(ident(p)); return mine ? [...this.members.values()].filter((m) => m.p !== p && mine.has(ident(m.p))).map((m) => m.p.sid) : []; },

    report(p, sid) {
      const t = this.members.get(sid)?.p;
      if (!t || t === p) return null;
      // A report counts toward a mute only from someone who could hear the talker: in voice here themselves, within
      // range, with something dug and saved (so a throwaway code cannot report), and once per network address per
      // talker (abuse review, Wave 4). Anyone may still block.
      const me = this.members.get(p.sid), range = Number(this.cfg.range) || 0;
      const heard = me?.p === p && Math.hypot(t.x - p.x, t.z - p.z) <= range && (p.saved || 0) >= Math.max(REPORT_MIN_DUG, this.cfg.minDug || 0);
      const pair = who(p) + '>' + who(t), place = p.ip ? 'ip:' + p.ip + '>' + who(t) : '';
      // the reported player's name is the game's own pick (validName), never typed text; the World adds the site
      if (heard && !this.reported.has(pair) && !(place && this.reported.has(place)) && p.hid && t.hid && this.rp.length < 200) {
        this.reported.add(pair); if (place) this.reported.add(place);
        this.rp.push([0, p.hid, t.hid, String(t.name || '').slice(0, 24)]);
      }
      return this.block(p, sid, true);
    },

    // POST /api/voice comes through this Room (worker/index.js -> Room.fetch -> sfu.js handleVoice with this gate), so
    // the relay is only ever asked for what this Room allows right now (abuse review, Wave 4):
    //   - nothing while voice is off here (the kill switch reaches /api/voice on the next sync, ~1 s);
    //   - at most HTTP_PER_MIN calls a minute from one network address;
    //   - a ticket opens one session, once; a session is usable only while it is the one this seat claimed (so `own`
    //     dies with the seat or the next claim);
    //   - each talker is pulled once per grant: a listener cannot stack copies of a stream by replaying the grant.
    gateFor(ip, now = clock()) {
      const v = this;
      return {
        ask() {
          if (!v.on) return 'voice off';
          if (!ip) return null;   // local testing and admin-keyed load tests (as the per-address seat cap)
          let r = v.http.get(ip);
          if (!r || now - r.at > 60000) v.http.set(ip, r = { at: now, n: 0 });
          if (v.http.size > 5000) for (const [k, e] of v.http) if (now - e.at > 60000) v.http.delete(k);
          return ++r.n > HTTP_PER_MIN ? 'slow' : null;
        },
        ticket(b) {
          for (const [k, exp] of v.used) if (exp < now - 5000) v.used.delete(k);
          const k = b.sid + '|' + b.exp;
          if (v.used.has(k)) return 'used';
          v.used.set(k, b.exp);
          return null;
        },
        own(b) {
          const m = v.members.get(b.sid);
          return m && !m.p.left && m.p.ws && m.sess === b.sess ? null : 'not yours';
        },
        take(b, list) {
          const m = v.members.get(b.sid);
          if (!m || m.sess !== b.sess) return [];
          const out = list.filter((t) => m.grant?.has(t) && !m.pulled.has(t));
          for (const t of out) m.pulled.add(t);
          return out;
        },
        give(b, list) { const m = v.members.get(b.sid); if (m && m.sess === b.sess) for (const t of list) m.pulled.delete(t); },
      };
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
        // the people here this listener blocked (their UNBLOCK rows), when that changed: after a reconnect, or as they come and go
        const bk = this.blkOf(L.p).join(',');
        if (bk !== (L.blk ?? '')) { L.blk = bk; send(L.p, { t: 'vs', blk: bk ? bk.split(',').map(Number) : [] }); }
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
        // what this listener may pull now (gateFor.take); a talker who left the list may be pulled again on a later grant
        L.grant = new Set(list.map((T) => T.sess));
        if (L.pulled) for (const t of L.pulled) if (!L.grant.has(t)) L.pulled.delete(t);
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
