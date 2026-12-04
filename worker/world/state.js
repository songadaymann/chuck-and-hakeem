// The World v2 core (BUILD-SPEC §1, §2.4, §2.6). worker/world.js is a thin Durable Object shell around this class;
// everything here takes `storage` (and a clock) as arguments and has no cloudflare: import (V10), so it is unit-tested
// in plain Node on tools/test/lib/storage.mjs.
//
// One World, `world:launch`, upgraded in place: the one-time migration (migrate.js) runs on the first boot of v2 code.
// It holds, in memory, only the piles at sites that hold a slot (and the hub), and ticks only those. Rooms belong to a
// site: ops, hits, mounds, spawn and bombs are routed only within the room's site.
//
// Mixed versions during a deploy: sync() and assign() act only when called with { v: 2, ... }; anything else throws an
// error with `stale: true` and writes nothing.
import { CFG, validName } from '../../shared/config.js';
import { siteById, PILES } from '../../shared/piles.js';
import { NONE_W } from '../../shared/proto.js';
import { migrate } from './migrate.js';
import { callsIn, callsFull } from './callcap.js';
import { initSites, openMaxOf, openMaxAuto, convoyTargets, openIds, isOpen, knownSite, tickSites, convoyOf, seasonOf, HUB } from './sites.js';
import { ensurePiles, tunePile, tickPile, activeOf, digAt, cellsSince, healPile, plRow, clientDef, offerTop, saveEntries, ctlOf } from './piles.js';
import { bombTick, storming, siteStorm, bombNews } from './bombs.js';
import { makeMounds, mKey, saveOf, shown, hit, openWaves } from './mounds.js';
import { nextDue, runDue, upcoming, SAVE_MS } from './calendar.js';
import { status, siteRows } from './status.js';
import { applyAdmin, legacyAdmin, adminKeys, pileRows, kindsAdmin } from './admin.js';
import { event as eventCall, evRows, resRows, loadEvents, ringIn, adminEvents } from './events.js';
import { voiceIn, voiceOut, voiceAdmin } from './voice.js';
import { loadTune, tuneOf, tuneAdmin, ownTune } from './tune.js';

const N = CFG.net, C = CFG.cost, P = CFG.pace;
const FOLD = { under: 12, settleMs: 60000, everyMs: 3000, spare: 4, startMs: 90000 };
const MAP_MS = 5000;
export const MAX_KEYS = 128;   // Cloudflare's limit on keys in one get/put/delete
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const fin = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
// w-plates state board (S9): per-state m3 the rooms report (`sx: [[ST, m3]]`), kept in storage key `states`.
const ST2 = /^[A-Z]{2}$/;
export const STATE_MAX = 60;   // most rows taken from one sync (50 states, DC, territories)
// News a player may see (away digest): never an event draft, a dropped draft, or a draft pile's state.
export const publicNews = (news) => (news || []).filter((x) => Array.isArray(x) && x[1] !== 'tune' && !(x[1] === 'event' && /:(draft|dropped)$/.test(x[2])) && !(x[1] === 'st' && /:8$/.test(x[2])));   // 'tune': the owner's audit trail, never shown to players
export const NEWS_OUT = 30;    // news lines sent to a room with the map (the away digest shows at most 20)

// The error an old caller gets (no `v: 2`). Across RPC the message survives; `stale` survives where properties do.
export function staleError() { return Object.assign(new Error('stale: this World speaks v2 only'), { stale: true }); }

export class WorldCore {
  constructor({ storage, env = {}, now = () => Date.now(), epoch, floor = null } = {}) {
    this.storage = storage; this.env = env; this.now = now;
    this.floorOf = floor;   // async () -> {nextW, rv} kept outside the World before a restore (world.js), or null
    this.epoch = epoch || (globalThis.crypto?.randomUUID?.() ?? String(Math.random()).slice(2));
    this.born = now();
    this.tick = 1;
    this.rooms = new Map();     // name -> { site, count, seen, at, born, shut, heard, mapAt }
    this.piles = new Map();     // id -> Pile (piles.js), only those at sites that hold a slot
    this.byW = new Map();       // w -> Pile
    this.mounds = new Map();    // site -> mounds (mounds.js)
    this.bombs = new Map();     // site -> bomb in flight
    this.bomb2 = { n: 0, last: 0 };
    this.reg = { nextW: 32768, rv: 1 };
    this.ctl2 = { kind: { event: {}, person: {} }, pile: {}, site: {}, voice: {} };
    this.sites = {}; this.convoy = null; this.hist = { piles: [], events: [] }; this.news = []; this.states = {};
    this.tot = 0; this.calls = 0; this.peak = { n: 0, at: 0 }; this.spend = { day: dayOf(this.born), usd: 0 }; this.counted = null;
    this.ctr = { kills: 0, nests: 0 }; this.peaks = {};
    this.flush = 0; this.foldAt = 0; this.lastCharge = this.born;
    this.dirty = false; this.alarmAt = null; this.loaded = false;
  }

  // ---- boot
  async load() {
    const t = this.now(), st = this.storage;
    const mig = await migrate(st, t, { floor: this.floorOf });
    const g = await st.get(['reg', 'ctl2', 'sites', 'convoy', 'bomb2', 'news', 'hist', 'tot', 'calls', 'peak', 'spend', 'counted', 'ctr', 'peaks', 'states']);
    if (g.get('reg')) this.reg = { nextW: 32768, rv: 1, ...g.get('reg') };
    const c = g.get('ctl2');
    if (c && typeof c === 'object') this.ctl2 = { ...this.ctl2, ...c, kind: { event: {}, person: {}, ...(c.kind || {}) }, pile: c.pile || {}, site: c.site || {}, voice: c.voice || {} };
    // the owner's live tuning (tune.js), before anything below reads a number
    loadTune(this);
    if (this.tuneDirty) { this.tuneDirty = false; await st.put('ctl2', this.ctl2); }
    this.convoy = g.get('convoy') ?? null;
    if (g.get('bomb2')) this.bomb2 = { n: fin(g.get('bomb2').n, 0, 1e9) ?? 0, last: fin(g.get('bomb2').last, 0, 1e14) ?? 0 };
    if (Array.isArray(g.get('news'))) this.news = g.get('news').slice(-50);
    if (g.get('hist')) this.hist = g.get('hist');
    this.tot = fin(g.get('tot'), 0, 1e15) ?? 0; this.calls = fin(g.get('calls'), 0, 1e12) ?? 0;
    const pk = g.get('peak');
    if (pk && typeof pk === 'object') this.peak = { n: fin(pk.n, 0, 1e7) ?? 0, at: fin(pk.at, 0, 1e14) ?? 0 };
    const sp = g.get('spend');
    if (sp && sp.day === this.spend.day) this.spend.usd = fin(sp.usd, 0, 1e9) ?? 0;
    this.counted = g.get('counted') || null;
    if (g.get('ctr')) this.ctr = { kills: fin(g.get('ctr').kills, 0, 1e15) ?? 0, nests: fin(g.get('ctr').nests, 0, 1e15) ?? 0 };
    if (g.get('peaks') && typeof g.get('peaks') === 'object') this.peaks = g.get('peaks');
    const sx = g.get('states');
    if (sx && typeof sx === 'object') for (const [k, v] of Object.entries(sx)) if (ST2.test(k) && fin(v, 0, 1e15) !== null) this.states[k] = v;
    const s = initSites(g.get('sites'), t, openMaxOf(this));
    this.sites = s.sites;
    if (s.changed) await st.put('sites', this.sites);
    await ensurePiles(this, t, true);
    await loadEvents(this, t);   // W2 integration: event records and their piles, before the first tick
    await this.loadMounds();
    this.tick = 2; this.loaded = true;
    for (const rt of this.piles.values()) tunePile(this, rt, t, true);
    await this.schedule(t);
    return { migrated: mig.migrated };
  }

  async loadMounds() {
    const want = openIds(this).filter((id) => !this.mounds.has(id));
    if (!want.length) return;
    const got = await this.storage.get(want.map(mKey));
    for (const id of want) this.mounds.set(id, makeMounds(id, got.get(mKey(id)), lobbiesAt(id)));
  }

  // ---- small helpers the modules call
  bump() { return ++this.tick; }
  rvBump() { this.reg.rv = (this.reg.rv | 0) + 1; this.regDirty = true; this.dirty = true; }
  note(kind, ref, now) { this.news.push([now, kind, String(ref)]); if (this.news.length > 50) this.news.splice(0, this.news.length - 50); this.newsDirty = true; this.dirty = true; }
  saveSoon(now) { if (now === true) { this.save().catch(() => {}); return; } this.dirty = true; }
  maxPlayers() { return Math.floor(this.ctl2.maxPlayers ?? N.maxPlayers); }
  perIp() { return Math.floor(this.ctl2.perIp ?? N.perIp); }
  perDay() { return this.ctl2.perDay ?? C.perDay; }
  pilesAt(site) { return [...this.piles.values()].filter((rt) => rt.site === site); }

  // ---- rooms and seats (world.js, per site)
  online(now = this.now()) {
    let n = 0;
    for (const [name, r] of this.rooms) { if (now - r.seen > (r.heard ? 20000 : 4000)) this.rooms.delete(name); else n += r.count; }
    return n;
  }
  siteOnline(site, now = this.now()) {
    this.online(now);
    let n = 0;
    for (const r of this.rooms.values()) if (r.site === site) n += r.count;
    return n;
  }

  // Which room should a new player join? The fullest room at that site that still has space. A site that is not open
  // (or unknown) sends them to the hub; the answer says where they went.
  assign(arg) {
    if (arg?.v !== 2) throw staleError();
    const now = this.now();
    const site = knownSite(arg.site) && isOpen(this, arg.site) ? arg.site : HUB;
    if (this.online(now) >= this.maxPlayers() || this.limited(now) > 0) return null;
    this.charge(now, C.join);
    let best = null;
    for (const [name, r] of this.rooms) if (r.site === site && r.count < N.roomSize && now >= r.shut && (!best || r.count > this.rooms.get(best).count)) best = name;
    if (!best) { let i = 1; while (this.rooms.has(`${site}:r${i}`)) i++; best = `${site}:r${i}`; this.rooms.set(best, { site, count: 0, seen: now, at: 0, born: now, shut: 0, mapAt: 0 }); }
    const r = this.rooms.get(best);
    r.count++; r.at = now;
    return { v: 2, room: best, site };
  }

  report(room, site, count, now) {
    let r = this.rooms.get(room);
    const held = !!r && now - r.at < 3000;
    if (count <= 0 && !held) { this.rooms.delete(room); return null; }
    if (!r) this.rooms.set(room, r = { site, count: 0, seen: now, at: 0, born: now, shut: 0, mapAt: 0 });
    else this.charge(now, clamp((now - r.seen) / 1000, 0, 5) * (C.roomSec + Math.max(0, count) * C.playerSec));
    r.count = held ? Math.max(count, r.count) : count; r.seen = now; r.heard = true;
    return r;
  }

  release(arg) {
    const room = typeof arg === 'string' ? arg : arg?.room;
    const r = this.rooms.get(room);
    if (!r) return;
    r.count = Math.max(0, r.count - 1);
    if (!r.heard && !r.count) this.rooms.delete(room);
  }

  charge(now, usd) {
    const day = dayOf(now);
    if (day !== this.spend.day) this.spend = { day, usd: 0 };
    this.spend.usd += usd;
  }
  limited(now = this.now()) {
    const per = this.perDay();
    if (!(per > 0) || dayOf(now) !== this.spend.day) return 0;
    return this.spend.usd >= per * C.stopMul ? 2 : this.spend.usd >= per ? 1 : 0;
  }

  // After the peak: should this thin room close, so its people land in fuller ones at the same site?
  fold(room, r, now) {
    if (r.count >= FOLD.under || now < r.shut || now - this.born < FOLD.startMs || now - this.foldAt < FOLD.everyMs || now - r.born < FOLD.settleMs || now - r.at < FOLD.settleMs) return false;
    if (this.online(now) > this.maxPlayers() - 2 * N.roomSize) return false;
    let free = 0;
    for (const [name, o] of this.rooms) if (o !== r && o.site === r.site && now >= o.shut && now - o.seen < 5000 && (o.count > r.count || (o.count === r.count && name < room))) free += Math.max(0, N.roomSize - o.count);
    if (free < r.count + FOLD.spare) return false;
    this.foldAt = now; r.shut = now + 10000;
    return true;
  }

  // ---- the once-a-second call from every room
  // arg: { v:2, room, site, count, since, rv, ops:[[x,z,r,depth,tier]], hits:[[i,dmg]], calls, co:[[w,0|1|2]], kills,
  //        newDay, here:[[w,n]], tp:[[w,hid,name,dug]], rp }
  async sync(arg) {
    if (arg?.v !== 2) throw staleError();
    ownTune(this);   // another object in this isolate may have applied an older copy of the tuning (tune.js)
    const now = this.now();
    const site = arg.site, room = arg.room;
    if (!knownSite(site) || typeof room !== 'string' || !room.startsWith(site + ':')) throw new Error('sync: bad room or site');
    const count = Math.max(0, Math.floor(+arg.count || 0)), since = Math.max(0, Math.floor(+arg.since || 0));
    let ops = Array.isArray(arg.ops) ? arg.ops : [], hits = Array.isArray(arg.hits) ? arg.hits : [];
    const here = this.report(room, site, count, now);
    const on = this.online(now), so = this.siteOnline(site, now);
    if (on > this.peak.n) { this.peak = { n: on, at: now }; this.dirty = true; }
    if (so > (this.peaks[site]?.n || 0)) { this.peaks[site] = { n: so, at: now }; this.dirty = true; }
    const cap = 3 * N.roomSize;
    const ipCalls = callsIn(this, arg.ci, now);   // the per-address hourly cap across every Room (world/callcap.js)
    if (fin(arg.calls, 1, 1e9) !== null) { const n = Math.min(Math.floor(arg.calls), cap, ipCalls ?? Infinity); if (n > 0) { this.calls += n; this.dirty = true; } }
    if (fin(arg.kills, 1, 1e9) !== null) { this.ctr.kills += Math.min(Math.floor(arg.kills), 30 * N.roomSize); this.dirty = true; }
    if (now - this.lastCharge >= P.tuneSec * 1000) { if (this.rooms.size) this.charge(now, Math.min((now - this.lastCharge) / 1000, 60) * C.worldSec); this.lastCharge = now; }
    if (tickSites(this, now)) { this.dirty = true; await ensurePiles(this, now); await this.loadMounds(); }
    voiceIn(this, arg, now);
    ringIn(this, site, arg.rings, now);   // f-shovel: piles a counted call rang
    const list = this.pilesAt(site);
    // what the room tells us about its people: call outcomes, who stands at which pile, top-list offers
    if (Array.isArray(arg.co)) {
      let n = 0;
      for (const c of arg.co) { if (n >= cap || !Array.isArray(c)) break; const rt = this.byW.get(c[0]); if (rt && rt.site === site && Number.isInteger(c[1]) && c[1] >= 0 && c[1] <= 2) { rt.s.co[c[1]]++; rt.dirty = true; n++; } }
    }
    if (Array.isArray(arg.sx)) for (const x of arg.sx.slice(0, STATE_MAX)) {   // w-plates: real m3 dug by players of each home state
      if (Array.isArray(x) && ST2.test(x[0]) && fin(x[1], 0, 1e6) !== null && x[1] > 0) { this.states[x[0]] = (this.states[x[0]] || 0) + x[1]; this.dirty = true; }
    }
    if (Array.isArray(arg.here)) for (const h of arg.here.slice(0, 64)) { const rt = Array.isArray(h) && this.byW.get(h[0]); if (rt && rt.site === site && fin(h[1], 0, 1e5) !== null) { rt.here = Math.floor(h[1]); rt.hereAt = now; } }
    if (Array.isArray(arg.tp)) for (const x of arg.tp.slice(0, 200)) {
      const rt = Array.isArray(x) && this.byW.get(x[0]);
      if (rt && rt.site === site && fin(x[3], 0, 1e15) !== null) offerTop(rt, x[1], validName(x[2]) ? x[2] : '', x[3]);
    }
    for (const rt of list) { tunePile(this, rt, now); tickPile(this, rt, now); }
    bombTick(this, site, list, now);
    if (siteStorm(this, site, now)) hits = [];
    if (ops.length || hits.length) this.tick++;
    const live = new Map(list.map((rt) => [rt, activeOf(this, rt, now) && !storming(this, rt, now)]));
    const vols = new Array(ops.length).fill(0), vw = new Array(ops.length).fill(NONE_W);
    ops.forEach((op, oi) => {
      if (!Array.isArray(op) || op.length < 5) return;
      const [x, z, r, depth, tier] = op;
      if (!Number.isInteger(tier) || !CFG.tools[tier] || fin(x, -400, 400) === null || fin(z, -400, 400) === null || fin(r, 0.01, 50) === null || fin(depth, 0, 50) === null) return;
      const got = digAt(this, list, [x, z, r, depth, tier], live, now);
      if (got.vol > 0) { vols[oi] = got.vol; vw[oi] = got.w; this.tot += got.vol; this.dirty = true; }
    });
    const m = this.mounds.get(site);
    if (m) {
      if (hits.length) { const fell = hit(m, hits, so); if (fell) { this.ctr.nests += fell; this.dirty = true; } }
      openWaves(m, list.filter((rt) => live.get(rt)).map((rt) => rt.grid.progress), so, now);
      if (m.dirty) this.dirty = true;
    }
    await this.schedule(now);
    const cells = [], gen = [], pl = [];
    for (const rt of list) {
      gen.push([rt.w, rt.gen]);
      pl.push(plRow(this, rt, now));
      const c = cellsSince(rt, since);
      if (c.length) cells.push([rt.w, c]);
    }
    const ev = this.ctl2.kind.event || {};
    const out = {
      v: 2, tick: this.tick, epoch: this.epoch, rv: this.reg.rv, vols, vw, cells, gen, pl,
      mounds: m ? shown(m) : [], online: on, so, tot: Math.round(this.tot), calls: this.calls, nests: this.ctr.nests, kills: this.ctr.kills,
      perIp: this.perIp(), fl: this.flush,
      fold: !!here && count > 0 && (this.limited(now) > 1 || this.fold(room, here, now)),
      bomb: bombNews(this, site, now), pm: [ev.min ?? P.min, ev.max ?? P.max, ev.boost ?? P.boost], notice: this.ctl2.notice || '',
      ev: evRows(this, site, now), res: resRows(this, site, now), ...voiceOut(this, site, now),
      shut: !isOpen(this, site),   // the site was closed: the room sends its people to the hub (S9)
      cfull: callsFull(this, now),   // address tags at the hourly call cap: refused in every Room
      tune: tuneOf(this),   // the owner's live tuning: Rooms apply it and pass it on (tune.js)
    };
    if (arg.rv !== this.reg.rv) out.reg = list.map((rt) => clientDef(this, rt));
    if (here && now - (here.mapAt || 0) >= MAP_MS) { here.mapAt = now; out.map = this.map(now); }
    return out;
  }

  // The per-site summary for the `m` message: open-site pile rows only.
  map(now) {
    const open = new Set(openIds(this));
    return { sites: siteRows(this, now), piles: [...this.piles.values()].filter((rt) => open.has(rt.site)).map((rt) => plRow(this, rt, now)),
      openMax: openMaxOf(this), convoy: convoyOf(this), cal: upcoming(now), season: { ...seasonOf(this, now), left: undefined },   // left ticks every ms: not in `m`
      states: this.stateBoard(), news: publicNews(this.news).slice(-NEWS_OUT) };   // news: the away digest (inv.js reads room.map.news)
  }

  // The state board (w-plates): [[ST, m3]], most first, m3 rounded.
  stateBoard() { return Object.entries(this.states).map(([k, v]) => [k, Math.round(v)]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)); }

  // A room's copy of its site's piles after we restarted: { v:2, piles: [[w, gen, Uint16Array]] }.
  async heal(arg) {
    if (arg?.v !== 2 || !Array.isArray(arg.piles)) throw staleError();
    let any = false;
    for (const x of arg.piles) { const rt = Array.isArray(x) && this.byW.get(x[0]); if (rt && healPile(this, rt, x[1], x[2])) any = true; }
    if (any) { this.dirty = true; await this.schedule(this.now()); }
    return any;
  }

  // GET /api/event/<w>
  async event(arg) { if (arg?.v !== 2) throw staleError(); ownTune(this); return eventCall(this, arg); }

  // ---- the alarm: saves and the calendar
  async schedule(now) {
    const dirty = this.dirty || [...this.piles.values()].some((rt) => rt.dirty) || [...this.mounds.values()].some((m) => m.dirty);
    const want = Math.min(dirty ? now + SAVE_MS : Infinity, nextDue(this, now));
    if (!Number.isFinite(want)) return;
    if (this.alarmAt != null && this.alarmAt <= want && this.alarmAt > now - 60000) return;
    this.alarmAt = want;
    await this.storage.setAlarm(want);
  }
  async alarm() {
    this.alarmAt = null;
    ownTune(this);
    const now = this.now();
    if (tickSites(this, now)) { this.dirty = true; await ensurePiles(this, now); await this.loadMounds(); }
    runDue(this, now);
    for (const id of openIds(this)) bombTick(this, id, this.pilesAt(id), now);
    await this.save();
    await this.schedule(now);
  }

  // Everything that changed, in chunks of at most 128 keys. Only the piles that changed are written.
  async save() {
    const piles = [...this.piles.values()].filter((rt) => rt.dirty || rt.topDirty);
    const mounds = [...this.mounds.values()].filter((m) => m.dirty);
    // Groups that must land together: one pile's s, t and top always share a put, so a crash between puts can never
    // leave a pile's state without its matching thickness.
    const groups = [];
    const topWas = new Map(piles.map((rt) => [rt, rt.topDirty]));
    for (const rt of piles) { groups.push(saveEntries(rt)); rt.dirty = false; rt.topDirty = false; }
    for (const m of mounds) { groups.push([[mKey(m.site), saveOf(m)]]); m.dirty = false; }
    const wasDirty = this.dirty;
    if (wasDirty) {
      const g = [['tot', this.tot], ['calls', this.calls], ['peak', this.peak], ['spend', this.spend], ['bomb2', this.bomb2], ['ctr', this.ctr], ['peaks', this.peaks], ['states', this.states]];
      // sites.js also writes these itself on a site change; the core's save keeps them with everything else (S9)
      if (this.sites && Object.keys(this.sites).length) g.push(['sites', this.sites]);
      if (this.convoy && typeof this.convoy === 'object') g.push(['convoy', this.convoy]);
      if (this.newsDirty) { g.push(['news', this.news]); this.newsDirty = false; }
      if (this.regDirty) { g.push(['reg', this.reg]); this.regDirty = false; }
      groups.push(g);
    }
    this.dirty = false;
    const chunks = [];
    let cur = [];
    for (const g of groups) {
      if (cur.length + g.length > MAX_KEYS) { chunks.push(cur); cur = []; }
      cur.push(...g);
    }
    if (cur.length) chunks.push(cur);
    let n = 0;
    for (const c of chunks) n += c.length;
    try {
      for (const c of chunks) await this.storage.put(Object.fromEntries(c));
    } catch (e) {
      for (const rt of piles) { rt.dirty = true; if (topWas.get(rt)) rt.topDirty = true; }
      for (const m of mounds) m.dirty = true;
      this.dirty = true; this.newsDirty = true; this.regDirty = true;
      throw e;
    }
    return n;
  }

  // ---- status and the switch
  status() {
    ownTune(this);
    const now = this.now();
    for (const rt of this.piles.values()) tunePile(this, rt, now);
    return status(this, now);
  }

  async control(patch) {
    const now = this.now();
    let done = null;   // the keys the switch took (null on a plain read): the page says which were refused
    if (patch) {
      ownTune(this);
      // a refusal shown on the Tuning list is about the last tune change; any other change clears it
      if (typeof patch === 'object' && !('tune' in patch) && Object.keys(patch).length) this.tuneErrors = [];
      done = await applyAdmin(this, patch, now);
      if (done.length) {
        await this.storage.put('ctl2', this.ctl2);
        this.dirty = true;
        await this.save();
        for (const rt of this.piles.values()) tunePile(this, rt, now, true);
        await this.schedule(now);
      }
    }
    const st = this.status();
    return { ...st, ...legacyAdmin(this, now), flushedAt: this.flush, counted: this.counted,
      spend: { day: this.spend.day, usd: this.spend.usd, limited: this.limited(now), stopAt: this.perDay() * C.stopMul },
      bomb: null, bombs: this.bomb2.n, lastBomb: this.bomb2.last, bombs2: openIds(this).flatMap((id) => bombNews(this, id, now)),
      moundHp: this.mounds.get(HUB)?.hp || [], waves: [...this.mounds.values()].reduce((n, m) => n + m.waves, 0),
      ctl2: this.ctl2, reg: this.reg, sitesState: this.sites, adminKeys: adminKeys(), news: this.news.slice(-20), adminEvents: adminEvents(this, now),
      piles: pileRows(this, now), kinds: kindsAdmin(this), voiceAdmin: voiceAdmin(this, now), states: this.stateBoard(), tuning: tuneAdmin(this),
      applied: done, openMaxAuto: openMaxAuto(this), convoyTargets: convoyTargets(this),
      pileCtl: Object.fromEntries([...this.piles.values()].map((rt) => [rt.id, { ctl: ctlOf(this, rt), pl: plRow(this, rt, now), s: rt.s, layers: rt.layers, deliveries: rt.deliveries }])) };
  }
}

// Lobbies whose mounds stand at a site: those of the registry's piles there.
function lobbiesAt(site) {
  if (siteById.get(site)?.hub) return [];
  return [...new Set(PILES.filter((p) => p.site === site).flatMap((p) => p.lobbies || []))];
}
