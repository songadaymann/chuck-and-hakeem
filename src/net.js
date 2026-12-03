import * as THREE from 'three';
import { CFG, tierFor, starsFor, rankFor, validCode } from './config.js';
import { Avatar } from './avatar.js';
import { at } from './base.js';
import { reportTotal, reportStats } from './board.js';
import { PROTO, CLOSE_UPDATE, FRAME, FLAG, FLAG_MASK, MSG_MAX, fxOf, withFx } from '../shared/proto.js';
import { apply as applyTune } from '../shared/tunables.js';

const N = CFG.net;
const CORE = new Set(['p', 'd', 'h', 'b', 'c', 's', 'k']);   // the core's own fields in a message to the room
const CODE_KEY = 'dig-them-out-code';
const TOUCH = matchMedia('(pointer: coarse)').matches;
// What a player's flags say (16 bits, shared/proto.js FLAG): bit 0 moving, 1 digging, 2 down, 3 swatting, bits 4-6
// (and 10, later) which lobby effect they are under (index into FX, 0 = none), 7 cheering, 8 talking, 9 on a call.
export const FX = ['', 'hasbara', 'deductible', 'pricehike', 'slick', 'buyout', 'tos'];

// The shared world, protocol v2 (BUILD-SPEC §2.6). One WebSocket to a room of one site (up to 80 players); the room
// relays positions and feeds every dig into the World's copy of that site's piles. Piles are addressed by their wire
// number `w` (shared/piles.js), never by position. If the server is unreachable the game simply runs solo.
export class Net {
  constructor(game) {
    this.game = game;
    this.ws = null; this.online = false; this.everOnline = false; this.full = false; this.asleep = false;
    this.sid = 0; this.count = 0; this.room = '';
    this.digs = []; this.hits = []; this.calls = 0;
    this.ls = []; this.lk = [];   // lobbyists we sent after ourselves, and ones we swatted, for the room (see Lobby)
    this.remotes = new Map();
    this.lastPos = ''; this.sendAcc = 0; this.pickAcc = 0; this.retryIn = 0; this.backoff = 2; this.waitT = 0; this.offT = 0;
    this.code = null; this.pendingCode = null; this.replaced = false; this.notice = ''; this.chose = false; this.bought = false;
    this.extra = {};     // fields add-ons hand to the room with the next message (put): co, crew, eq, st2, vo ...
    this.flagBits = 0;   // flag bits 8-15 add-ons set (talking, on a call); bits 0-7 are the core's
    this.stale = false;  // the server closed us with 4426: this page is older than the protocol it speaks
    try { this.code = localStorage.getItem(CODE_KEY); } catch (e) { /* private window */ }
    this.callQ = []; game.bus.on('called', (e) => { this.calls++; this.callQ.push(typeof e?.office === 'string' ? e.office : 1); });   // each call names its office (Bioguide id) so the room counts one per office
  }

  setCode(code) { this.code = code; try { localStorage.setItem(CODE_KEY, code); } catch (e) { /* ignore */ } }

  connect() {
    if (this.ws || this.game.solo || this.game.watching) return;   // a ?watch page opens its own socket (plugins/watch.js)
    if (this.stale) return;
    const p = this.game.player, q = new URLSearchParams({ v: String(PROTO), site: this.game.site.id, name: p.name || '', char: p.char || '' });
    this.replaced = false; this.waitT = 0; this.heard = 0; this.pingT = 0;
    if (this.pendingCode) { q.set('code', this.pendingCode); q.set('try', '1'); } else if (validCode(this.code)) q.set('code', this.code);
    else if (p.dug > 1) q.set('warm', String(Math.floor(Math.min(p.dug, CFG.tools[1].need))));   // a newcomer who warmed up while the dig was full keeps a little of it
    if (this.chose) q.set('set', '1');   // the look on the start screen was picked on purpose this time
    let ws;
    try { ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${at('/ws')}?${q}`); } catch (e) { return; }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onmessage = (e) => { this.heard = 0; if (e.data === '!') return; if (typeof e.data === 'string') this.onJson(JSON.parse(e.data)); else this.onCells(new Uint16Array(e.data)); };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this.ws = null; this.online = false;
      this.full = e.code === 4503;
      if (e.code === 4001) { this.replaced = true; this.notice = 'you are playing in another window: click here to play in this one'; }
      if (e.code === 4000) { this.replaced = true; this.notice = 'you dozed off: tap to rejoin the dig'; }
      if (e.code === 4404) { this.pendingCode = null; this.notice = 'nobody has dug with that code: carrying on as you were'; this.game.hud.toast('NOBODY HAS DUG WITH THAT CODE\ncarrying on as you were. MENU to try it again', 7, 3); this.retryIn = 0.5; this.backoff = 2; return; }
      if (e.code === 4429) this.notice = 'too many players from your network at once';
      if (e.code === 4302) { this.retryIn = 0.5 + Math.random() * 1.5; this.backoff = 2; return; }   // our room is being folded into a fuller one
      // This page speaks an older protocol than the server: knocking again cannot help. update.js puts its banner up.
      if (e.code === CLOSE_UPDATE) { this.stale = true; this.notice = 'a new version is out: reload the page'; this.game.bus.emit('protoOld', { code: e.code }); return; }
      // Everyone dropped at once (a deploy, a hiccup) must not all knock again at the same instant: spread out, more so in a big crowd.
      this.retryIn = this.backoff * (0.5 + Math.random()) + Math.random() * Math.min(30, this.count / 150);
      this.backoff = Math.min(60, this.backoff * 2);
    };
    ws.onerror = () => { /* onclose follows */ };
  }

  // A tab in the background gives up its seat; coming back takes one again.
  sleep() { if (this.ws) { this.asleep = true; this.hangUp(); } }
  // Let go of the socket now, without waiting for the server to agree: the next connect() starts clean.
  hangUp() { const ws = this.ws; if (!ws) return; this.ws = null; this.online = false; this.full = false; ws.onclose = null; try { ws.close(); } catch (e) { /* gone */ } }
  // Connect again at once (a code typed in from the menu, a new look or name).
  redial() { this.hangUp(); this.replaced = false; this.retryIn = 0; this.backoff = 2; this.connect(); }
  wake() { if (this.asleep) { this.asleep = false; this.retryIn = 0; this.backoff = 2; } }

  clearRemotes() { for (const r of this.remotes.values()) r.avatar?.dispose(); this.remotes.clear(); this.game.lobby?.dropMirrors(); }

  // the owner's live tuning (shared/tunables.js), in `hi` and every `w`. Watch mode handles its own `hi` and calls this.
  takeTune(t) {
    if (!t || typeof t !== 'object' || Array.isArray(t)) return;
    const k = JSON.stringify(t);
    if (k !== this.tuneKey) { this.tuneKey = k; applyTune(t); this.game.bus.emit('tune', { tune: t }); }
  }

  onJson(m) {
    const g = this.game, p = g.player;
    // set before anything below reads a number
    if (m.t === 'hi' || m.t === 'w') this.takeTune(m.tune);
    if (m.t === 'hi') {
      if (m.v !== PROTO) return;   // a room of another protocol: the close that follows says what to do
      // the server put us somewhere else (a sealed or closed site goes to the hub): this page shows one site, so reload there
      if (m.site && m.site !== g.site.id) { g.relocate?.(m.site, 'bounced'); this.hangUp(); this.replaced = true; return; }
      const was = this.everOnline;
      this.online = this.everOnline = true; this.backoff = 2; this.notice = ''; this.offT = 0;
      this.pendingCode = null; this.chose = false;
      this.sid = m.sid; this.room = m.room; this.count = m.online;
      this.lastPos = ''; this.sendAcc = N.sendMs / 1000;   // tell the room where we really are straight away
      // Reconnecting with the same code: never go backwards. Otherwise (first arrival, or a different code) the server's
      // total is the truth, and anything dug before it answered was only a warm-up on a private pile.
      const same = was && m.code === this.code;
      this.setCode(m.code);
      p.serverDug = Math.max(m.dug, 0);
      p.dug = same ? Math.max(p.dug, p.serverDug) : p.serverDug;
      p.tier = same ? Math.max(p.tier, tierFor(p.serverDug)) : tierFor(p.serverDug);
      p.setStars(starsFor(p.serverDug));   // quietly: what you had already earned is not news
      if (Array.isArray(m.stats)) { p.stats = m.stats.slice(); g.bus.emit('stats', { st: p.stats, prev: null }); }
      // The server's piles for this site. Built again only if they differ from the ones we have (the warm-up piles
      // usually match); the whole-pile frames (kind 11) follow this message, each with its fill generation.
      g.piles.reg.rv = m.rv | 0;
      g.piles.reg.setSites(m.sites);
      const rebuilt = Array.isArray(m.piles) && g.piles.sync(m.piles);
      if (!was || rebuilt) {   // the shared piles replace the warm-up ones, and each pile's state is news from here on, not a change to announce
        for (const f of g.fields) { f.reset(); f.gen = undefined; }
        for (const gi of g.giants) gi.was = gi.left = undefined;
      }
      if (m.me && typeof m.me === 'object') { g.me = m.me; g.bus.emit('me', { me: m.me, first: !was }); }
      g.world(m, true);
      {   // the server has settled which look and name this code carries
        if (m.name) p.name = m.name;
        p.refreshTag();
        if (m.char && m.char !== p.char) p.setCharacter(m.char);
      }
      reportTotal(m.code, p.name, p.serverDug);
      if (p.stats) reportStats(m.code, p.name, p.stats);
      this.clearRemotes();
      for (const r of m.players) this.addRemote(r);
      g.onIdentity?.();
      g.bus.emit('online', { count: this.count, room: this.room, back: was });
    } else if (m.t === 'p') {
      const now = performance.now();
      for (const [sid, x, z, yaw, f16, tier, stars] of m.ps) {
        const flags = f16 & FLAG_MASK;
        const r = this.remotes.get(sid);
        if (!r) continue;
        // glide from where they are drawn now to the new spot over about the time between two reports
        r.span = now - r.at > 900 ? 0.5 : Math.min(1.1, Math.max(0.4, (now - r.at) / 1000)); r.at = now;
        r.fx0 = r.pos.x; r.fz0 = r.pos.z; r.u = 0; r.tx = x; r.tz = z; r.tyaw = yaw;
        if (tier > r.tier) g.bus.emit('remoteTool', { remote: r, sid, name: r.name, tier, tool: CFG.tools[tier] });
        if ((flags & 4) && !(r.flags & 4)) g.bus.emit('remoteDown', { remote: r, sid, name: r.name });
        if ((flags & FLAG.cheer) && !(r.flags & FLAG.cheer)) { r.avatar?.cheer(2.5); g.bus.emit('remoteCheer', { remote: r, sid }); }
        if (fxOf(flags) !== fxOf(r.flags)) g.bus.emit('remoteFx', { remote: r, sid, effect: FX[fxOf(flags)] || '' });
        r.flags = flags; r.tier = tier; if (Number.isInteger(stars)) r.stars = stars;
      }
      // the shared swarm: [sid, id, mound, suit] sent after player sid; [owner, id, by] swatted by player by
      if (Array.isArray(m.ls)) for (const [sid, id, mi, suit] of m.ls) g.lobby.mirror(sid, id, mi, suit);
      if (Array.isArray(m.lk)) for (const [owner, id, by] of m.lk) g.lobby.netKill(owner, id, by);
    } else if (m.t === 'j') { this.addRemote(m.p); g.bus.emit('join', { sid: m.p[0], name: m.p[1] }); }
    else if (m.t === 'l') { g.lobby.dropMirrors(m.sid); const r = this.remotes.get(m.sid); if (r) { r.avatar?.dispose(); this.remotes.delete(m.sid); g.bus.emit('leave', { sid: m.sid, name: r.name }); } }
    else if (m.t === 'c') { p.serverDug = m.dug; p.dug = Math.max(m.dug, Math.min(p.dug, m.dug + 80)); p.checkTier(); reportTotal(this.code, p.name, m.dug); }   // our own running count may lead the server's by a few bites, never by much
    else if (m.t === 's' && Array.isArray(m.stats)) { const prev = p.stats; p.stats = m.stats.slice(); reportStats(this.code, p.name, p.stats); g.bus.emit('stats', { st: p.stats, prev }); }   // lobbyists stopped, nests, saves (CFG.badges)
    // the registry changed (a pile confirmed, an event pile made or settled): the piles here are rebuilt if they differ
    else if (m.t === 'r') { g.piles.reg.rv = m.rv | 0; g.piles.reg.setSites(m.sites); if (Array.isArray(m.piles) && g.piles.sync(m.piles)) g.syncArrays(); }
    else if (m.t === 'w') { if (Number.isFinite(m.online)) this.count = m.online; g.world(m, false); }
    // every 5 s: how every site is doing (sites), pl rows for piles at open sites anywhere (piles), openMax, convoy, cal, season
    else if (m.t === 'm') { g.piles.reg.setSites(m.sites); if (Array.isArray(m.piles)) g.piles.reg.siteRows = m.piles; g.bus.emit('sites', m); }
    // anything else (r, e, stamp, crew, vs, vn, vx, ...) is for the add-ons that know it
    if (m.t !== 'p') g.bus.emit('msg', m);
  }

  // Hand the room a field with the next message (co, crew, eq, st2, vo, vb, vu, rp ...). The latest value wins.
  put(key, value) { if (key && !CORE.has(key)) this.extra[key] = value; }

  // Binary frames (Uint16), keyed by the pile's wire number w (shared/proto.js FRAME; kinds 1-3 are never sent now):
  //   [11, w, gen, ...every cell's dirt thickness in cm]   the whole pile (on joining)
  //   [12, w, ...(cell, cm) pairs]                         cells other people dug
  //   [13, w, gen, ...every cell]                          dirt went back up (bomb, delivery): replace ours outright
  onCells(a) {
    const g = this.game, w = a[1], i = g.piles.indexOf(w), f = i >= 0 ? g.fields[i] : null;
    if (!f) return;
    if (a[0] === FRAME.regrow) { f.gen = a[2]; f.regrow(a.subarray(3)); g.bus.emit('regrow', { giant: i, w, field: f }); return; }   // replace, do not merge
    if (a[0] === FRAME.full) {
      if (f.gen !== undefined && f.gen !== a[2]) f.reset();   // refilled while we were away: our copy is lower than the truth, so start over
      f.gen = a[2]; f.applySnapshot(a.subarray(3)); f.shown = f.progress;
    } else if (a[0] === FRAME.cells) { f.applyCells(a.subarray(2)); g.bus.emit('cells', { giant: i, w, field: f, pairs: a.subarray(2) }); }
  }

  // [sid, name, char, tier, x, z, yaw, flags, stars, local, eq] (shared/proto.js PLAYER), in hi.players and j.p
  addRemote([sid, name, char, tier, x, z, yaw, flags, stars, local, eq]) {
    if (sid === this.sid || this.remotes.has(sid)) return;
    this.remotes.set(sid, { sid, name, char, tier, flags: (flags | 0) & FLAG_MASK, stars: stars | 0, local: local | 0, eq: Array.isArray(eq) ? eq : null, look: '', yaw, tx: x, tz: z, tyaw: yaw, fx0: x, fz0: z, u: 1, span: 0.5, at: 0, gap: 0, pos: new THREE.Vector3(x, 0, z), avatar: null });
  }

  dig(x, z, k, bought) { if (this.online) { this.digs.push([+x.toFixed(2), +z.toFixed(2), +k.toFixed(2)]); if (bought) this.bought = true; } }
  spawned(id, mound, suit) { if (this.online) { this.ls.push([id, mound, suit]); if (this.ls.length > 24) this.ls.shift(); } }
  killed(owner, id) { if (this.online && owner) { this.lk.push([owner, id]); if (this.lk.length > 48) this.lk.shift(); } }
  hitMound(i, bought) { if (this.online) { this.hits.push(i); if (bought) this.bought = true; } }
  // Take this window's seat back after another window took it, or after dozing off.
  reclaim() { if (this.replaced) { this.replaced = false; this.notice = ''; this.retryIn = 0; this.backoff = 2; this.connect(); } }

  update(dt) {
    const g = this.game, p = g.player;
    if (!this.ws && !this.replaced && !this.asleep && g.started && g.over !== 'won' && (this.retryIn -= dt) <= 0) { this.retryIn = this.backoff; this.connect(); }
    // a connection that opened but never got its greeting is not a connection: hang up and try again
    if (this.ws && !this.online && (this.waitT += dt) > 12) { this.waitT = 0; this.hangUp(); this.retryIn = this.backoff * (0.5 + Math.random()); this.backoff = Math.min(60, this.backoff * 2); }
    // A phone between Wi-Fi and cellular can hold a dead socket open for minutes while you dig into the void. Ask the
    // server '?' every few seconds (it answers '!' without waking the room) and hang up if nothing at all comes back.
    if (this.online) {
      if ((this.pingT += dt) > 5 && this.ws.readyState === 1) { this.pingT = 0; this.ws.send('?'); }
      if ((this.heard += dt) > 14) { this.hangUp(); this.retryIn = 0.5; }
    }
    // a blip freezes the crowd where it stood; only a long silence clears the lawn
    if (!this.online && this.remotes.size && (this.offT += dt) > 12) this.clearRemotes();
    if (this.online && this.ws.readyState === 1 && (this.sendAcc += dt) >= N.sendMs / 1000) {
      this.sendAcc %= N.sendMs / 1000;
      const fx = p.fx.hasbara > 0 ? 1 : p.deductible > 0 ? 2 : p.fx.pricehike > 0 ? 3 : p.fx.slick > 0 ? 4 : p.fx.buyout > 0 ? 5 : p.fx.tos > 0 ? 6 : 0;
      const flags = (withFx((p.moving ? FLAG.moving : 0) | (p.digging ? FLAG.digging : 0) | (p.dead > 0 ? FLAG.down : 0) | (p.fighting ? FLAG.swatting : 0), fx)
        | (p.avatar.cheerT > 0 ? FLAG.cheer : 0) | (this.flagBits & (FLAG.talking | FLAG.onCall))) & FLAG_MASK;
      const pos = [+p.pos.x.toFixed(1), +p.pos.z.toFixed(1), +p.yaw.toFixed(2), flags];
      const key = pos.join(), m = {};
      if (key !== this.lastPos) { m.p = pos; this.lastPos = key; }   // standing still costs nothing
      if (this.digs.length) { m.d = this.digs.splice(0, 12); }
      if (this.hits.length) { m.h = this.hits.splice(0, 4); }
      if (this.bought && (m.d || m.h)) m.b = 1;
      if (this.callQ.length) { m.c = this.callQ.shift(); this.calls = 0; }   // one call per message: the room counts each office once a day
      if (this.ls.length) m.s = this.ls.splice(0, 6);
      if (this.lk.length) m.k = this.lk.splice(0, 12);
      this.bought = false;
      let out = JSON.stringify(m);
      const keys = Object.keys(this.extra);
      if (keys.length) {   // add-ons' fields ride along while the message stays under the room's cap; the rest wait a tick
        const more = { ...m };
        for (const k of keys) {
          more[k] = this.extra[k]; const s = JSON.stringify(more);
          if (s.length > MSG_MAX) {
            delete more[k];
            // a value that could never fit on its own is dropped, not retried every tick
            if (JSON.stringify({ [k]: this.extra[k] }).length > MSG_MAX) { console.warn(`net.put: ${k} is over ${MSG_MAX} chars; dropped`); delete this.extra[k]; }
            continue;
          }
          out = s; delete this.extra[k];
        }
      }
      if (out !== '{}' && out.length <= MSG_MAX) this.ws.send(out);
    }
    // everyone else: only the nearest few get a full body (fewer on a phone). Bodies arrive a couple at a time, nearest
    // first, and one is kept until its owner is clearly out of range so two people swapping places do not flicker.
    if ((this.pickAcc += dt) > 0.3) {
      this.pickAcc = 0;
      const shown = TOUCH ? N.shownTouch : N.shown;
      const near = [...this.remotes.values()].sort((a, b) => a.pos.distanceToSquared(p.pos) - b.pos.distanceToSquared(p.pos));
      let fresh = 0;
      near.forEach((r, i) => {
        if (i < shown && !r.avatar && fresh < 2) { fresh++; const a = r.avatar = new Avatar(g.scene); a.setTier(r.tier); a.setChar(r.char); r.look = ''; }
        if (i >= shown + 6 && r.avatar) { r.avatar.dispose(); r.avatar = null; }
      });
    }
    const k = Math.min(1, dt * 6), cam = g.camera.position;
    for (const r of this.remotes.values()) {
      // straight-line glide between the last two reports, at a steady speed
      r.u = Math.min(1, r.u + dt / r.span);
      r.gap = Math.hypot(r.tx - r.fx0, r.tz - r.fz0);
      if (r.gap > 30) r.u = 1;   // respawned or teleported: do not slide across the lawn
      r.pos.x = r.fx0 + (r.tx - r.fx0) * r.u; r.pos.z = r.fz0 + (r.tz - r.fz0) * r.u;
      r.yaw += Math.atan2(Math.sin(r.tyaw - r.yaw), Math.cos(r.tyaw - r.yaw)) * k;
      r.pos.y = g.surface(r.pos.x, r.pos.z);
      // their digging lands on the beat of their tool, like yours does
      const tool = CFG.tools[r.tier];
      if ((r.flags & 2) && !(r.flags & 12) && tool) { if ((r.beat = (r.beat ?? Math.random()) + dt / tool.period) >= 1) { r.beat -= 1; g.remoteBite(r, tool); } }
      if (!r.avatar) continue;
      { const paint = Array.isArray(r.eq) ? r.eq[1] : r.stars, look = r.tier + ':' + r.stars + ':' + paint; if (r.look !== look) { r.look = look; r.avatar.setName(r.name, rankFor(r.tier, r.stars)); r.avatar.setPaint(paint); } }   // their rank and chosen paint job   // their rank and paint job
      const fxi = fxOf(r.flags);
      r.avatar.setVisible(!(r.flags & 4));
      r.avatar.setTier(Math.max(0, r.tier - (fxi === 5 ? 1 : 0)));   // bought out: one tool down, like the owner sees
      r.avatar.update(dt, { pos: r.pos, yaw: r.yaw, moving: !!(r.flags & 1) && r.u < 1, digging: !!(r.flags & 2), speed: r.gap / r.span || tool?.speed || 6,
        clip: r.flags & 8 ? 'swing' : null, period: CFG.lobby.whack, far: Math.hypot(r.pos.x - cam.x, r.pos.z - cam.z) });
    }
  }
}
