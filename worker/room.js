import { DurableObject } from 'cloudflare:workers';
import { CFG, tierFor, starsFor, validName, randomName, CODE_ALPHABET, validCode } from '../shared/config.js';
import { PROTO } from '../shared/proto.js';
import { worldName, shardName } from './era.js';
import { HUB, roomSite, siteSpots, makePlayer, readMessage, tuple, posRow, worldPayload, num, dayOf } from './room/msgs.js';
import { Mirror } from './room/mirror.js';
import { hidOf, pcOf, creditOps, unsaved, takeSave, settleSave, topRows, hereRows } from './room/credit.js';
import { watchRefusal, staleWatchers } from './room/watch.js';
import { makeInv, carryInv } from './room/inv.js';
import { localOf, crewMessage, flushCrew, CREW, localsName } from './room/crew.js';
import { takeCall, takeOutcomes, stampOps, ringRows, ringMsg } from './room/calls.js';
import { makeVoice } from './room/voice.js';
import { handleVoice } from './sfu.js';
import { apply as applyTune, current as tuneNow, keyOf as tuneKeyOf } from '../shared/tunables.js';

const N = CFG.net;
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
const refuse = (code, why) => { const [c, s] = Object.values(new WebSocketPair()); s.accept(); s.close(code, why); return new Response(null, { status: 101, webSocket: c }); };
const send = (ws, msg) => { try { ws.send(typeof msg === 'string' || msg instanceof ArrayBuffer ? msg : JSON.stringify(msg)); } catch (e) { /* closing */ } };
const staleReply = () => Object.assign(new Error('not a v2 World reply'), { stale: true });

// Up to ~80 players at one site who can see each other (BUILD-SPEC §2.6). Its name is '<site>:r<i>'. It relays their
// positions twice a second and passes their digs, mound hits and calls to the World once a second, for this site's
// piles only. It stays awake only while someone is connected. The logic lives in worker/room/*.js; this is the shell.
export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.world = this.worldStub();
    // '?' from a browser is answered '!' by the runtime itself: a free "are you still there" that never reaches our code
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('?', '!'));
    this.players = new Map();          // WebSocket -> player
    this.watchers = new Map();         // WebSocket -> { ip, at }: watch sockets (room/watch.js), never counted
    this.nextSid = 1;
    this.name = '';
    this.setSite(HUB);
    this.mirror = new Mirror();        // our copy of the site's piles, for people who join
    this.defs = []; this.rv = 0; this.sites = null; this.map = null; this.mapKey = '';
    this.since = 0; this.epoch = null; this.ops = []; this.hits = []; this.busy = false; this.ready = false;
    this.mounds = null; this.wpay = null; this.online = 0; this.timer = null; this.ticks = 0;
    this.perIp = N.perIp; this.fl = null; this.bornAt = Date.now(); this.foldAt = 0;
    this.ls = []; this.lk = [];                 // the shared swarm, passed round with the next positions
    this.callN = 0; this.callers = new Map(); this.ci = new Map(); this.cfull = new Set(); this.coRows = []; this.killN = 0; this.newDay = 0;
    this.sx = new Map(); this.shutAt = 0;   // state totals not yet sent to the World, when our site closed
    this.inv = makeInv(this); this.voice = makeVoice({ env }); this.rang = [];
    // Locals (S7): the one Locals object, and how crew.js talks back to players here
    this.crewCtx = { locals: () => this.env.LOCALS.get(this.env.LOCALS.idFromName(localsName)), send: (p, m) => { if (p.ws) send(p.ws, m); },
      cast: (m) => this.cast(JSON.stringify(m)), save: (p) => { if (p.ws) this.persist(p.ws, p); }, tune: () => (this.tuneSeen ? this.tune : undefined) };
    this.tune = {}; this.tuneKey = null; this.tuneSeen = false;   // the owner's live tuning, from the World's sync (takeTune); null: none seen yet
    const room = this;
    // what room/msgs.js readMessage may touch
    this.io = {
      get ops() { return room.ops; }, get hits() { return room.hits; }, get ls() { return room.ls; }, get lk() { return room.lk; },
      get spots() { return room.spots; }, get health() { return room.mounds; }, get defs() { return room.defs; },
      sids: () => new Set([...room.players.values()].map((q) => q.sid)),
      calls: (p, c, now) => { const n = takeCall(p, c, now, { inv: room.inv, callers: room.callers, rang: room.rang, ci: room.ci, full: room.cfull }); room.callN += n; return n; },
      co: (p, list, now) => { const r = takeOutcomes(p, list, now, room.defs, { inv: room.inv }); room.coRows.push(...r); return r.length; },
      eq: (p, eq) => { if (room.inv.eq(p, eq)) p.eqNew = true; },   // told to everyone once per tick (tickOnce), not per message
      st2: (p, v) => room.inv.st2(p, v),
      crew: (p, op) => { const r = crewMessage(p, op, room.crewCtx); if (r && p.ws) send(p.ws, r); },
      voice: (p, m) => { const r = room.voice.message(p, m); if (r && p.ws) send(p.ws, r); },
      kill: (n) => { room.killN += n; },
    };
    // If we were restarted with sockets still attached, pick everyone back up from what was pinned to each socket.
    for (const ws of ctx.getWebSockets()) {
      const a = ws.deserializeAttachment();
      if (!a) { ws.close(1011, 'restart'); continue; }
      this.name = a.room; this.setSite(a.site || roomSite(a.room));
      if (a.watch) { this.watchers.set(ws, { ip: a.ip, at: a.at || Date.now() }); continue; }
      const p = makePlayer(a.sid, a.code, a.name, a.char, a.dug, a.ip, this.site);
      if (typeof a.x === 'number') { p.x = a.x; p.z = a.z; }
      if (Array.isArray(a.st)) { p.st = a.st.slice(0, 3); p.stSaved = p.st.slice(); }
      this.inv.load(p, { eq: a.eq, st2: a.st2, inv: a.inv, founder: a.founder });
      p.hid = a.hid || ''; p.local = a.local | 0; p.ws = ws;
      this.players.set(ws, p);
      this.nextSid = Math.max(this.nextSid, a.sid + 1);
    }
    if (this.players.size || this.watchers.size) this.start();
  }

  setSite(site) { if (site !== this.site) { this.site = site; this.spots = siteSpots(site); } }
  worldStub() { return this.env.WORLD.get(this.env.WORLD.idFromName(worldName)); }
  shard(code) { return this.env.PLAYERS.get(this.env.PLAYERS.idFromName(shardName(code))); }
  // everyone arriving in a cold room waits for the same first answer from the World
  warm(joining) { return this.ready ? null : (this.first ||= this.syncWorld(false, joining).finally(() => { this.first = null; })); }

  async fetch(req) {
    const url = new URL(req.url), ip = req.headers.get('x-ip') || '';
    // POST /api/voice for a seat in this room (worker/index.js routes it here): the Room's gate decides (room/voice.js)
    if (url.pathname.endsWith('/api/voice')) return handleVoice(req, this.env, { sfu: this.voice.relay(), gate: this.voice.gateFor(ip) });
    this.name = req.headers.get('x-room') || this.name || `${HUB}:r1`;
    this.setSite(req.headers.get('x-site') || roomSite(this.name));
    if (req.headers.get('x-watch') === '1') return this.watch(ip);
    const turnAway = (code, why) => { this.ctx.waitUntil(Promise.resolve().then(() => this.world.release(this.name)).catch(() => {})); return refuse(code, why); };   // and give the seat back
    if (this.players.size >= N.roomSize + 20) return turnAway(4503, 'full');   // the World over-filled us in a rush
    let same = 0;
    for (const q of this.players.values()) if (ip && q.ip === ip) same++;
    if (same >= this.perIp) return turnAway(4429, 'too many connections from one place');
    let code = url.searchParams.get('code'), known = null;
    if (validCode(code)) known = await this.shard(code).load(code); else code = newCode();
    // "try" is a code typed in by hand: if nobody has ever saved under it, say so instead of quietly starting a new player
    if (url.searchParams.get('try') === '1' && !known) return turnAway(4404, 'no such code');
    // one seat per code in a room: a newer connection takes over, and inherits what the old one had
    let carry = null;
    for (const [ws, q] of this.players) if (q.code === code) { carry = q; try { ws.close(4001, 'opened elsewhere'); } catch (e) { /* gone */ } this.drop(ws); }
    // The start screen's pick wins when the player actually chose it (set=1) or is new; otherwise the saved look comes back.
    const askedName = url.searchParams.get('name'), askedChar = url.searchParams.get('char');
    const chose = url.searchParams.get('set') === '1' || !known;
    const prevName = carry?.name || known?.name, prevChar = carry?.char || known?.char;
    const name = chose && validName(askedName) ? askedName : validName(prevName) ? prevName : validName(askedName) ? askedName : randomName();
    const char = chose && CFG.people.includes(askedChar) ? askedChar : CFG.people.includes(prevChar) ? prevChar : CFG.people.includes(askedChar) ? askedChar : CFG.people[0];
    const hid = await hidOf(code);
    await this.warm(1);
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    const p = makePlayer(this.nextSid++, code, name, char, Math.max(known?.dug || 0, carry?.dug || 0), ip, this.site);
    p.ws = server; p.hid = hid;
    this.inv.load(p, known);
    p.local = localOf(known);
    p.pc = pcOf(known?.pc);
    if (carry) {
      p.budget = carry.budget; p.last = carry.last;   // a takeover inherits the old seat's swing allowance
      for (const [w, d] of carry.pc) if (d > (p.pc.get(w) || 0)) p.pc.set(w, d);
      for (const k in carry.inv) if (!(k in p.inv) || carry.inv[k] > p.inv[k]) p.inv[k] = carry.inv[k];
      if (!known) { p.eq = carry.eq.slice(); p.st2 = carry.st2; p.local = carry.local; }
    }
    // A brand-new player who warmed up on a practice pile while the dig was full keeps a little of it (see v1 notes).
    if (!known && !carry) { p.dug = num(Number(url.searchParams.get('warm')), 0, CFG.tools[1].need) || 0; p.tier = tierFor(p.dug); }
    p.st = ['kills', 'nests', 'saves'].map((k, i) => Math.max(known?.[k] || 0, carry?.st[i] || 0)); p.stSaved = p.st.slice(); p.stars = starsFor(p.dug);
    this.players.set(server, p);
    this.pin(server, p);
    if (known && (name !== known.name || char !== known.char)) this.ctx.waitUntil(Promise.resolve(this.shard(code).add(code, 0, char, name)).catch(() => {}));
    send(server, { t: 'hi', v: PROTO, site: this.site, rv: this.rv, piles: this.defs, sites: this.sites, sid: p.sid, code, known: !!known, dug: p.dug, stats: p.st, name, char,
      room: this.name, online: Math.max(this.online, this.players.size), mounds: this.mounds, ...(this.wpay || {}),
      players: [...this.players.values()].filter((q) => q !== p).map(tuple), me: this.inv.me(p) });
    for (const f of this.mirror.joinFrames()) send(server, f);
    if (this.map) send(server, { t: 'm', ...this.map });
    this.cast(JSON.stringify({ t: 'j', p: tuple(p) }), server);
    this.start();
    return new Response(null, { status: 101, webSocket: client });
  }

  // A watch socket (room/watch.js): sees everything, takes no seat, is never counted, and is never listed as a player.
  async watch(ip) {
    const no = watchRefusal(this.watchers, ip);
    if (no) return refuse(...no);
    await this.warm(0);
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    const at = Date.now();
    this.watchers.set(server, { ip, at });
    try { server.serializeAttachment({ room: this.name, site: this.site, watch: 1, ip, at }); } catch (e) { /* closed */ }
    send(server, { t: 'hi', v: PROTO, watch: 1, site: this.site, rv: this.rv, piles: this.defs, sites: this.sites, room: this.name, online: this.online,
      mounds: this.mounds, ...(this.wpay || {}), players: [...this.players.values()].map(tuple) });
    for (const f of this.mirror.joinFrames()) send(server, f);
    if (this.map) send(server, { t: 'm', ...this.map });
    this.start();
    return new Response(null, { status: 101, webSocket: client });
  }

  pin(ws, p) {
    try {
      ws.serializeAttachment({ room: this.name, site: this.site, sid: p.sid, code: p.code, name: p.name, char: p.char, dug: p.saved, st: p.stSaved, ip: p.ip, x: p.x, z: p.z,
        hid: p.hid, eq: p.eq, st2: p.st2, local: p.local, founder: p.founder ? 1 : 0, inv: carryInv(p.inv, Date.now()) });
    } catch (e) { /* closed */ }
  }
  cast(msg, except) {
    for (const ws of this.players.keys()) if (ws !== except) send(ws, msg);
    for (const ws of this.watchers.keys()) if (ws !== except) send(ws, msg);
  }
  kick(ws, code, why) { try { ws.close(code, why); } catch (e) { /* gone */ } this.drop(ws); }

  // Write what a player has dug (and the v2 news: per-pile totals, inventory, eq) since their last save. The shard adds
  // it and answers with the totals, which can be higher than ours if another seat on the same code saved meanwhile.
  persist(ws, p) {
    const { args, sent, undo } = takeSave(p);
    // the shard checks a new eq against the tier totals, which the owner can tune live: it gets the tuning with it
    // (once this Room has had a World reply, so it knows the tuning, even when that is every default)
    if (args[5] && args[5].eq !== undefined && this.tuneSeen) args[5] = { ...args[5], tune: this.tune || {} };
    const done = Promise.resolve().then(() => this.shard(p.code).add(...args)).then((r) => {
      if (r && r.firstToday) this.newDay++;
      if (settleSave(p, r, sent)) {
        if (tierFor(p.dug) !== p.tier) { p.tier = tierFor(p.dug); p.moved = true; }
        if (starsFor(p.dug) !== p.stars) { p.stars = starsFor(p.dug); p.moved = true; }
        if (ws) { this.pin(ws, p); send(ws, { t: 'c', dug: Math.round(p.dug * 10) / 10 }); }
      } else if (ws && !p.left) this.pin(ws, p);
    }).catch(undo);   // not written: count it as unsaved again
    this.ctx.waitUntil(done);
    return done;
  }

  webSocketMessage(ws, raw) {
    // A watcher has nothing to say: its '?' keep-alive is answered by the auto-response without waking us, so anything
    // else that arrives is closed at once (each message is a billed wake-up).
    if (this.watchers.has(ws)) return this.kick(ws, 1008, 'bad message');
    const p = this.players.get(ws);
    if (!p) return;   // anyone already dropped is not heard
    const now = Date.now(), r = readMessage(this.io, p, raw, now);
    if (typeof r === 'string') { const [, code, why] = r.split(':'); return this.kick(ws, Number(code), why); }
    if (r) p.lastMsg = now;   // only real play keeps a seat; junk does not hold a room awake
  }

  webSocketClose(ws) { try { ws.close(1000, 'bye'); } catch (e) { /* already closed */ } this.drop(ws); }   // answer the browser's close
  webSocketError(ws) { this.drop(ws); }

  drop(ws) {
    if (this.watchers.delete(ws)) { if (!this.players.size && !this.watchers.size) this.stop(); return; }
    const p = this.players.get(ws);
    if (!p) return;
    this.players.delete(ws);
    if (p.local > 0) this.ctx.waitUntil(flushCrew([p], this.crewCtx));   // their last dirt to their Local
    this.cast(JSON.stringify({ t: 'l', sid: p.sid }));
    if (unsaved(p)) this.persist(null, p);
    p.left = true; p.ws = null;
    if (!this.players.size) { if (!this.watchers.size) this.stop(); this.ctx.waitUntil(this.syncWorld(true)); }
  }

  start() { if (!this.timer) this.timer = setInterval(() => this.tickOnce(), N.sendMs); }
  stop() { if (this.timer) { clearInterval(this.timer); this.timer = null; } }

  tickOnce() {
    const now = Date.now();
    this.ticks++;
    const ps = [], es = [];
    for (const [ws, p] of this.players) {
      p.msgs = 0;
      if (p.moved) { p.moved = false; ps.push(posRow(p)); }
      if (p.stNew) { p.stNew = false; send(ws, { t: 's', stats: p.st }); }
      if (now - p.lastMsg > N.idleKickSec * 1000) { this.kick(ws, 4000, 'idle'); continue; }
      this.inv.tick(p, now);   // the day turned while seated: today's shift stamp
      if (p.eqNew) { p.eqNew = false; es.push({ t: 'e', sid: p.sid, eq: p.eq.slice() }); }
      // save every minute (N.saveEverySec), or sooner once a fifth more has been dug than is safely stored
      const more = p.dug - p.saved;
      if (unsaved(p) && (now - p.savedAt > N.saveEverySec * 1000 || (more > Math.max(6, 0.2 * p.saved) && now - p.savedAt > 10000))) this.persist(ws, p);
    }
    for (const ws of staleWatchers(this.watchers, now)) this.kick(ws, 4000, 'idle');
    if (this.ticks % CREW.flushTicks === 0 && this.players.size) this.ctx.waitUntil(flushCrew(this.players.values(), this.crewCtx));
    for (const e of es) this.cast(JSON.stringify(e));   // the latest eq of each player who changed it this tick
    // ps is always there: older browsers read it without checking
    if (ps.length || this.ls.length || this.lk.length) {
      const msg = { t: 'p', ps };
      if (this.ls.length) msg.ls = this.ls.splice(0);
      if (this.lk.length) msg.lk = this.lk.splice(0);
      this.cast(JSON.stringify(msg));
    }
    if (this.ticks % 1200 === 0) for (const [who, log] of this.callers) if (now - log.at > 3600000) this.callers.delete(who);
    if (this.ticks % Math.max(1, Math.round(N.syncMs / N.sendMs)) === 0 && !this.busy && (this.players.size || this.watchers.size)) this.syncWorld(false);
  }

  // The owner's live tuning from a World reply: applied here at once (before any credit is worked out), and passed on
  // to browsers in the `w` that worldPayload builds. An older World without it means every number at its default.
  // The first reply always applies (even every default), and so does any reply where the numbers in force here are not
  // the World's: other objects in this isolate (another Room, the World) may have applied their own copy meanwhile.
  takeTune(t) {
    const tune = t && typeof t === 'object' && !Array.isArray(t) ? t : {}, k = tuneKeyOf(tune);
    this.tuneSeen = true;
    if (k === this.tuneKey && tuneKeyOf(tuneNow()) === k) return;
    this.tuneKey = k; this.tune = applyTune(tune);
  }

  // The site's piles as the World describes them (`reg`). Returns the wire numbers new to this room.
  takeReg(rv, reg) {
    const all = Array.isArray(reg) ? reg : Array.isArray(reg?.piles) ? reg.piles : null;
    if (!all) return [];
    this.defs = all.filter((d) => d && typeof d === 'object' && (d.site === undefined || d.site === this.site));
    if (reg.sites) this.sites = reg.sites;
    this.rv = rv;
    const added = this.mirror.setDefs(this.defs);
    this.cast(JSON.stringify({ t: 'r', rv, piles: this.defs, sites: this.sites }));
    return added;
  }

  async syncWorld(leaving, joining = 0) {
    if (this.busy && !leaving) return;
    this.busy = true;
    const list = this.ops.splice(0), hits = this.hits.splice(0), calls = this.callN, co = this.coRows.splice(0), kills = this.killN, newDay = this.newDay;
    const ci = [...this.ci], rp = this.voice.reports();
    this.callN = 0; this.killN = 0; this.newDay = 0; this.ci = new Map();
    const seated = [...this.players.values()], count = this.players.size + joining, tp = topRows(seated);
    const rings = ringRows(this.rang, this.defs);   // f-shovel: piles a counted call rang this second
    for (const [st, v] of this.inv.stateRows()) this.sx.set(st, (this.sx.get(st) || 0) + v);   // w-plates: per-state m3 for the state board
    const sx = [...this.sx].map(([st, v]) => [st, Math.round(v * 10) / 10]); this.sx = new Map();
    const ask = (since, first) => ({ v: PROTO, room: this.name, site: this.site, count, since, rv: this.rv,
      ops: first ? list.map((o) => [o[0], o[1], o[2], o[3], o[5]]) : [], hits: first ? hits : [], calls: first ? calls : 0, co: first ? co : [],
      kills: first ? kills : 0, newDay: first ? newDay : 0, here: hereRows(seated, this.defs), tp: first ? tp : [], rp: first ? rp : [], ci: first ? ci : [], rings: first ? rings : [], sx: first ? sx : [] });
    const v2 = (r) => { if (!r || r.v !== PROTO) throw staleReply(); return r; };   // a World from another build: drop its answer whole
    let sent = false;
    try {
      const now0 = Date.now();
      let res = v2(await this.world.sync(ask(this.since, true)));
      sent = true;
      this.takeTune(res.tune);
      for (const p of creditOps(list, res.vols, res.vw, (q, w, v) => this.inv.credit(q, w, v, now0))) this.persist(null, p);   // left while their last bites were on the way: one save
      for (const [p, m] of stampOps(list, res.vols, res.vw, this.defs, now0, { inv: this.inv })) if (p.ws) send(p.ws, m);   // vote stamps
      for (const w of rings) this.cast(JSON.stringify(ringMsg(w)));
      const added = new Set(res.reg ? this.takeReg(res.rv, res.reg) : []);
      const restarted = !!this.epoch && res.epoch !== this.epoch;
      let whole = this.since === 0;
      if (restarted) {
        // The World restarted and may have lost its last few seconds. Offer it our copy of the piles (lower wins, only for
        // piles no refill has touched since), then ask again from the beginning so nothing is missed.
        try { await this.world.heal({ v: PROTO, site: this.site, piles: this.mirror.healRows() }); } catch (e) { /* optional */ }
        res = v2(await this.world.sync(ask(0, false)));
        if (res.reg) for (const w of this.takeReg(res.rv, res.reg)) added.add(w);
        whole = true;
      }
      // Dirt went back UP on a pile (bomb, delivery): our copy of it is rebuilt from the World's whole one, not merged.
      // A pile new to us needs every changed cell too.
      const regrown = this.mirror.regrown(res.gen);
      if ((regrown.size || added.size) && !whole) { res = v2(await this.world.sync(ask(0, false))); whole = true; }
      this.epoch = res.epoch;
      if (Number.isFinite(res.tick)) this.since = res.tick;
      for (const [ws, p] of this.players) {
        if (!p.credit) continue;
        p.credit = false;
        const t = tierFor(p.dug);
        if (t !== p.tier) { p.tier = t; p.moved = true; this.persist(ws, p); }   // a new tool is the one thing nobody should lose
        if (starsFor(p.dug) !== p.stars) { p.stars = starsFor(p.dug); p.moved = true; this.persist(ws, p); }
        send(ws, { t: 'c', dug: Math.round(p.dug * 10) / 10 });
      }
      for (const f of this.mirror.apply(res.cells, res.gen, regrown, added)) this.cast(f);
      for (const w of added) { const f = this.mirror.fullFrame(w); if (f) this.cast(f); }
      // a mound that fell since last time: a nest for everyone here who had a hand in it lately
      if (Array.isArray(this.mounds) && Array.isArray(res.mounds)) res.mounds.forEach((h, i) => {
        if (!(this.mounds[i] > 0) || h > 0) return;
        for (const q of this.players.values()) { const at = q.hit.get(i); if (at && now0 - at < CFG.stats.nestWindowSec * 1000) { q.st[1]++; q.stNew = true; } q.hit.delete(i); }
      });
      if (Array.isArray(res.cfull)) this.cfull = new Set(res.cfull.filter((t) => typeof t === 'string'));
      this.voice.fromWorld(res.voice, res.vmute);   // first, so the w below carries the switch as it is now
      const { pace, key: k0 } = worldPayload(res);
      pace.voice = this.voice.on ? 1 : 0;   // V2: a joined player learns at once when voice is switched on or off
      const key = k0 + '|v' + pace.voice;
      if (key !== this.worldKey) { this.worldKey = key; this.mounds = res.mounds ?? null; this.online = res.online | 0; this.wpay = pace; this.cast(JSON.stringify({ t: 'w', mounds: this.mounds, online: this.online, ...pace })); }
      if (res.map && typeof res.map === 'object') {
        const mk = JSON.stringify(res.map);
        if (mk !== this.mapKey) { this.mapKey = mk; this.map = res.map; if (res.map.sites) this.sites = res.map.sites; this.cast(JSON.stringify({ t: 'm', ...res.map })); }
      }
      this.ready = true;
      if (res.perIp > 0) this.perIp = res.perIp;
      // the "save everyone now" lever on the switch, pulled before a deploy
      if (this.fl !== null && res.fl > this.fl) {
        for (const [ws, p] of this.players) if (unsaved(p)) this.persist(ws, p);
        if (this.players.size) this.ctx.waitUntil(flushCrew(this.players.values(), this.crewCtx));   // and Locals dirt (data review, Wave 4)
      }
      this.fl = res.fl ?? this.fl;
      const now = Date.now();
      // Our site was closed by hand: save everyone, then close each seat as a fold does (4302: redial in a second or
      // two). The World seats them at the hub, whose `hi` names another site, and the page reloads there with its
      // "<site> IS NOT OPEN" toast (net.js, main.js). Watch sockets stay. Not twice in ten seconds.
      if (res.shut && !leaving && this.players.size && now - this.shutAt > 10000) {
        this.shutAt = now;
        await Promise.all([...this.players].filter(([, p]) => unsaved(p)).map(([ws, p]) => this.persist(ws, p)));
        for (const ws of [...this.players.keys()]) this.kick(ws, 4302, 'site closed');
        return;
      }
      // The World says fuller rooms at this site have space for all of us: close up, and everyone redials. Not while
      // anything is unsettled, and not twice in half a minute.
      if (res.fold && !leaving && !joining && !restarted && now - this.bornAt > 60000 && now - this.foldAt > 30000) {
        this.foldAt = now;
        await Promise.all([...this.players].filter(([, p]) => unsaved(p)).map(([ws, p]) => this.persist(ws, p)));
        for (const ws of [...this.players.keys(), ...this.watchers.keys()]) this.kick(ws, 4302, 'folding into a fuller room');
      }
    } catch (e) {
      console.log('world sync failed', e && e.message);
      this.world = this.worldStub();   // a stub that has thrown can stay broken for good; a new one costs nothing
      // The World never got this batch: send it again next second (dirt only goes down, so a repeat is harmless). Not
      // without limit, and not if it said it is overloaded.
      if (!sent && !(e && e.overloaded) && this.ops.length + list.length <= 4000) {
        this.ops.unshift(...list); this.hits.unshift(...hits.slice(-400)); this.callN += calls; this.coRows.unshift(...co); this.killN += kills; this.newDay += newDay;
        for (const [t, n] of ci) this.ci.set(t, (this.ci.get(t) || 0) + n);
        for (const r of rp) if (r[0] === 0) this.voice.rp.push(r); else if (r[0] === 1) this.voice.pairSec += r[1];   // reports and voice seconds go again too
        for (const [st, v] of sx) this.sx.set(st, (this.sx.get(st) || 0) + v);
        const byHid = new Map(seated.map((p) => [p.hid, p]));
        for (const [w, hid] of tp) byHid.get(hid)?.pcTop.add(w);
      }
    } finally { this.busy = false; }
  }
}
