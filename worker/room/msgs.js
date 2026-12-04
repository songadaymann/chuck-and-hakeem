// Room v2: what goes in and out of a room's sockets, as plain functions (no `cloudflare:` import, BUILD-SPEC V10), so
// the Room shell (worker/room.js) stays thin and all of this is unit-tested in Node (tools/test/room-*.test.mjs).
//
// ---- The Room <-> World contract (BUILD-SPEC §2.6), as this package sends and reads it ----------------------------
// Room -> World   world.sync({ v:2, room, site, count, since, rv, ops, hits, calls, co, kills, newDay, here, tp, rp })
//   room    '<site>:r<i>'                    site   SITES id
//   count   players seated here (watchers are never counted)
//   since   the World's tick we last heard; 0 asks for every changed cell of every pile at the site
//   rv      registry version we hold (0 = none yet): the World adds `reg` to its reply when ours is not current
//   ops     [[x, z, r, depth, tier]]         bites, already checked against the player's tool and reach
//   hits    [[mound, dmg]]                   mound = index into this site's mound list (siteSpots)
//   calls   logged calls that counted (calls.js caps applied)      co  [[w, outcome 0|1|2]], one count per row
//   kills   lobbyists stopped since last time                      newDay  saves that were a player's first today
//   here    [[w, n]] players standing on each pile at the site     tp  [[w, hid, name, pcTotal]] for top:<w>
//   rp      voice reports (V3; [] until then)
// world.assign({ v:2, site })  -> { v:2, room, site } (site may differ: a sealed site seats at 'capitol'), a room name, or null
// world.release(room) when a room turns a seated player away at the door.
// World -> Room   { v:2, tick, epoch, rv, reg?:{ piles:[def], sites? }, vols:[m3 per op], vw:[w per op, NONE_W = none],
//   cells:[[w, Uint16 pairs cell,cm,...]] | {w: pairs}, gen:[[w, gen]] | {w: gen}, pl:[[...PL]], mounds:[hp per site mound],
//   online, so, tot, calls, nests, kills, perIp, fl, fold, bomb:[{id,w,lobby,kind,hit,end,vol}], pm, notice, ev, res,
//   map?:{ sites, piles, openMax, convoy, cal, season }, voice, vmute }
// Anything without v === 2 is dropped whole (a World from another build mid-deploy), and its ops are kept for next time.
// world.heal({ v:2, site, piles:[[w, gen, Uint16Array cm]] }) after the World restarted (optional; failures ignored).
// --------------------------------------------------------------------------------------------------------------------
import { CFG, moundSpots, tierFor, starsFor } from '../../shared/config.js';
import { SITES, siteById, pileByW, EVENT_W0, NONE_W, PROTO } from '../../shared/piles.js';
import { FLAG_MASK, MSG_MAX } from '../../shared/proto.js';

export const HUB = 'capitol';
export const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null);
export const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
export const validSite = (s) => typeof s === 'string' && siteById.has(s);
export const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

// What a browser asks for on /ws. v is 1 when missing or unreadable (an old tab: it is closed with 4426).
export function joinParams(url) {
  const q = url.searchParams, v = Number.parseInt(q.get('v') || '', 10);
  const site = q.get('site');
  return { v: Number.isFinite(v) ? v : 1, site: validSite(site) ? site : HUB, watch: q.get('watch') === '1', current: Number.isFinite(v) && v >= PROTO };
}

// The site part of a room name ('pa:r3' -> 'pa'); a bare name ('r1', from a World of the old build) is the hub's.
export function roomSite(name) {
  const s = String(name || '').split(':')[0];
  return String(name || '').includes(':') && validSite(s) ? s : HUB;
}
// A World's answer to assign(), in one shape: { room: '<site>:r<i>', site } or null.
export function seatOf(a, asked) {
  if (!a) return null;
  if (typeof a === 'string') { const site = a.includes(':') ? roomSite(a) : asked; return { room: a.includes(':') ? a : `${site}:${a}`, site }; }
  if (typeof a === 'object' && typeof a.room === 'string' && a.room) { const site = validSite(a.site) ? a.site : roomSite(a.room); return { room: a.room.includes(':') ? a.room : `${site}:${a.room}`, site }; }
  return null;
}

// Where a site's lobby mounds stand ({x, z} by index) and where its players arrive.
export function siteSpots(site) {
  const s = siteById.get(site) || siteById.get(HUB);
  return s.mounds === 'legacy' ? moundSpots().map(({ x, z }) => ({ x, z })) : (s.mounds || []).map(([x, z]) => ({ x, z }));
}
export const spawnOf = (site) => ({ ...(siteById.get(site) || siteById.get(HUB)).spawn });

// The 11-field player tuple of hi.players and j.p (proto.js PLAYER), and the 7-field position row of `p` (unchanged).
export const EQ0 = () => [0, 0, 0, 0, 0, 0, 0, 0];
export const tuple = (p) => [p.sid, p.name, p.char, p.tier, p.x, p.z, p.yaw, p.flags, p.stars, p.local | 0, (p.eq || EQ0()).slice()];
export const posRow = (p) => [p.sid, p.x, p.z, p.yaw, p.flags, p.tier, p.stars];

// A pile wire number a call outcome may name: a registry person pile, a pile this room knows, or an event pile.
export const knownW = (w, defs) => isInt(w, 0, NONE_W - 1) && (pileByW.has(w) || w >= EVENT_W0 || !!defs?.some((d) => d.w === w));

// One message from a seated player. `room` is the slice of the Room this needs:
//   { ops, hits, ls, lk, spots, health, sids(), defs, calls: (p, c, now) -> n counted, co: (p, list, now) -> n accepted,
//     eq: (p, eq) -> void, st2: (p, v) -> void, crew: (p, op) -> void, voice: (p, m) -> void, kill: (n) -> void }
// Mutates the player (position, budget, counts) and the room's queues. Returns 'kick:<code>:<why>' to drop them,
// or true when this was real play (keeps the seat), false otherwise.
export function readMessage(room, p, raw, now) {
  if (typeof raw !== 'string' || raw.length > MSG_MAX) return 'kick:1008:bad message';   // an honest browser never sends these
  const n = ++p.msgs;
  if (n > 40) return 'kick:1008:slow down';   // forty in half a second is a flood, not a game
  if (n > 8) return false;
  let m;
  try { m = JSON.parse(raw); } catch (e) { return false; }
  if (!m || typeof m !== 'object') return false;
  let real = false;
  if (Array.isArray(m.p)) {
    const x = num(m.p[0], -400, 400), z = num(m.p[1], -400, 400), yaw = num(m.p[2], -10, 10);
    if (x !== null && z !== null && yaw !== null) { p.x = x; p.z = z; p.yaw = yaw; p.flags = (m.p[3] | 0) & FLAG_MASK; p.moved = true; real = true; }
  }
  // m.b: the player is under a Wall Street buyout, so they are digging with the tool one step down
  const ti = m.b === 1 && p.tier > 0 ? p.tier - 1 : p.tier, tool = CFG.tools[ti];
  // You can only swing as fast as your tool does: one pot of seconds for dirt and mounds alike (see the v1 notes).
  if (Array.isArray(m.d) || Array.isArray(m.h)) { p.budget = Math.min(Math.max(4 * tool.period, 4), p.budget + (now - p.last) / 1000); p.last = now; }
  if (Array.isArray(m.d)) {
    for (const d of m.d.slice(0, 12)) {
      if (p.budget < tool.period || !Array.isArray(d)) break;
      const x = num(d[0], -400, 400), z = num(d[1], -400, 400), k = num(d[2], 0, 1);
      if (x === null || z === null || k === null || k < 0.2 || Math.hypot(x - p.x, z - p.z) > Math.abs(tool.reach) + 6) continue;
      p.budget -= tool.period; real = true;
      room.ops.push([x, z, tool.r, tool.depth * k, p, ti]);
    }
  }
  const spots = room.spots, health = room.health;
  if (Array.isArray(m.h)) {
    const far = Math.abs(tool.reach) + Math.max(tool.r, 2.6) + 4.5 + 6;
    for (const i of m.h.slice(0, 4)) {
      if (p.budget < tool.period) break;
      if (!isInt(i, 0, spots.length - 1) || Math.hypot(spots[i].x - p.x, spots[i].z - p.z) > far) continue;
      p.budget -= tool.period; real = true;
      room.hits.push([i, tool.dmg]);
      if (health?.[i] > 0) { p.hit.set(i, now); p.dug += Math.PI * tool.r * tool.r * tool.depth / 2; p.credit = true; }
    }
  }
  if (m.c !== undefined && room.calls(p, m.c, now) > 0) real = true;
  if (Array.isArray(m.co) && room.co(p, m.co, now) > 0) real = true;
  if (Array.isArray(m.s) && room.ls.length < 600) {
    for (const s of m.s.slice(0, 6)) if (Array.isArray(s) && isInt(s[0], 1, 65535) && isInt(s[1], 0, spots.length - 1) && isInt(s[2], 0, CFG.suits.length - 1) && health?.[s[1]] > 0) room.ls.push([p.sid, s[0], s[1], s[2]]);
  }
  if (Array.isArray(m.k) && room.lk.length < 1200) {
    const S = CFG.stats;
    p.kb = Math.min(S.killBank, p.kb + (now - p.kbAt) / 1000 * S.killRate); p.kbAt = now;
    let sids = null, got = 0;
    for (const k of m.k.slice(0, 12)) {
      if (!Array.isArray(k) || !isInt(k[0], 1, 1e9) || !isInt(k[1], 1, 65535)) continue;
      room.lk.push([k[0], k[1], p.sid]); real = true;
      if (p.kb < 1) continue;
      p.kb--; p.st[0]++; p.stNew = true; got++;
      if (k[0] !== p.sid && (sids ||= room.sids()).has(k[0])) p.st[2]++;
    }
    if (got) room.kill(got);
  }
  if (m.crew && typeof m.crew === 'object') room.crew(p, m.crew);
  if (Array.isArray(m.eq)) room.eq(p, m.eq);
  if (m.st2 !== undefined) room.st2(p, m.st2);
  if (m.vo !== undefined || m.vb !== undefined || m.vu !== undefined || m.rp !== undefined) room.voice(p, m);
  return real;
}

// A player record, fresh at the site's spawn. `known` is what the shard had (or null), `carry` a seat taken over.
export function makePlayer(sid, code, name, char, dug, ip, site, now = Date.now()) {
  const sp = spawnOf(site);
  return { sid, code, name, char, ip, dug, saved: dug, tier: tierFor(dug), x: sp.x, z: sp.z, yaw: 3.14, flags: 0, moved: true,
    budget: 0, joined: now, last: now, lastMsg: now, msgs: 0, savedAt: now, left: false,
    st: [0, 0, 0], stSaved: [0, 0, 0], stNew: false, kb: CFG.stats.killBank, kbAt: now, hit: new Map(), stars: starsFor(dug),
    // v2: per-pile totals (w -> m3, as stored plus credited) and what of them is unsaved; inventory grants not yet
    // written; the hid used on top lists; Locals number; equipment; home state; today's call log
    pc: new Map(), pcNew: new Map(), pcTop: new Set(), invNew: new Map(), hid: '', local: 0, eq: EQ0(), st2: '', xNew: {}, day: null };
}

// The `w` (world) message: what changes about once a second. key: compared to skip sending an unchanged one.
export function worldPayload(res) {
  // tune: the owner's live tuning (shared/tunables.js); browsers apply it from `hi` and every `w`
  const pace = { pl: res.pl || [], tot: res.tot, calls: res.calls, nests: res.nests, kills: res.kills, bomb: res.bomb || [], pm: res.pm, notice: res.notice, ev: res.ev, res: res.res, so: res.so, tune: res.tune || {} };
  return { pace, key: JSON.stringify([res.mounds, res.online, pace]) };
}
