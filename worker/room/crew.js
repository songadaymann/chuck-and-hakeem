// Locals (t-locals): numbered crews with an emblem. No typed text of any kind: a Local is a number 100-9999 picked by
// the server, an emblem picked from a fixed set (icon * colours + colour, CFG.emblems), and an 8-character join code
// from CODE_ALPHABET that members pass round however they like. At most 25 members (BUILD-SPEC §2.6).
//
// No `cloudflare:` import (V10), so all of it is unit-tested on node:sqlite. Two halves:
//   - the book: the Locals Durable Object's tables and rules (worker/locals.js is only the shell round these);
//   - the Room side: the `crew:{op}` message, and the per-player dug that is passed on to each member's Local.
// Members are known to the book by `hid` (the Room's hashed id, §2.5), never by their progress code.
import { CFG, CODE_ALPHABET } from '../../shared/config.js';
import { ERA } from '../era.js';
import { isInt } from './msgs.js';
import { bind, LOCALS } from '../../shared/tunables.js';

export const localOf = (known) => (isInt(known?.local, 100, 9999) ? known.local : 0);

export const LOCAL_MIN = 100, LOCAL_MAX = 9999;
export const EMBLEMS = CFG.emblems.icons * CFG.emblems.colours;   // 192
export const CREW = {
  most: LOCALS.most,         // members in one Local (25); the next is refused. The Locals panel shows the same number
  joinLen: 8,        // join code length
  makesPerDay: 3,    // OWNER: Locals one player may start per UTC day (stops a code from minting numbers)
  makesAllDay: 300,  // OWNER: new Locals per UTC day across the whole game (throwaway codes cannot use the numbers up)
  makeMin: LOCALS.makeMin,   // OWNER: m3 a player must have dug and saved before starting a Local (100, the Pickaxe's need)
  emptyDays: 30,     // a Local nobody is in, with under 1 m3 dug, frees its number after this many days
  opMs: 1000,        // a player's crew ops, at most one a second (each is a call to the Locals object)
  flushTicks: 20,    // Room ticks between passing dug on to the Locals (20 x 500 ms = 10 s)
  look: 30,          // Local numbers one `look` may ask about
  top: 20,           // rows on the crew board
};
bind('crew', CREW);   // most, makeMin, makesPerDay, makesAllDay and emptyDays can be tuned live (shared/tunables.js)
export const localsName = ERA ? 'locals:' + ERA : 'locals';
export const validJoin = (c) => typeof c === 'string' && c.length === CREW.joinLen && [...c].every((ch) => CODE_ALPHABET.includes(ch));
export const validEmblem = (e) => isInt(e, 0, EMBLEMS - 1);
const validHid = (h) => typeof h === 'string' && h.length >= 4 && h.length <= 40;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const ALL_DAY = '*all';   // the mk row counting every new Local today (never a hid: hids have no '*')

// ---------------------------------------------------------------------------------------------------------------------
// The book (runs inside the Locals Durable Object; every call is synchronous, so each is one implicit transaction).

export function migrateLocals(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS loc (n INTEGER PRIMARY KEY, jc TEXT NOT NULL UNIQUE, emblem INTEGER NOT NULL,
    made INTEGER NOT NULL, members INTEGER NOT NULL DEFAULT 0, dug REAL NOT NULL DEFAULT 0)`);
  sql.exec('CREATE TABLE IF NOT EXISTS mem (hid TEXT PRIMARY KEY, n INTEGER NOT NULL, at INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS mem_n ON mem (n)');
  sql.exec('CREATE TABLE IF NOT EXISTS mk (hid TEXT PRIMARY KEY, day TEXT NOT NULL, k INTEGER NOT NULL)');
}

const one = (sql, q, ...a) => sql.exec(q, ...a).toArray()[0] || null;
const pub = (r) => (r ? { n: r.n, emblem: r.emblem, members: r.members, dug: Math.round(r.dug * 10) / 10 } : null);
// What a member sees of their own Local: the public row plus the join code to pass on.
const mine = (r) => (r ? { ...pub(r), join: r.jc } : { n: 0 });

function leaveRow(sql, hid) {
  const m = one(sql, 'SELECT n FROM mem WHERE hid = ?', hid);
  if (!m) return 0;
  sql.exec('DELETE FROM mem WHERE hid = ?', hid);
  sql.exec('UPDATE loc SET members = members - 1 WHERE n = ? AND members > 0', m.n);
  return m.n;
}
function joinRow(sql, hid, n, now) {
  sql.exec('INSERT INTO mem (hid, n, at) VALUES (?, ?, ?)', hid, n, now);
  sql.exec('UPDATE loc SET members = members + 1 WHERE n = ?', n);
}

// Start a Local with the given emblem; the starter is its first member (leaving any Local they were in).
// rand() -> [0,1) is injectable for tests. Returns mine() or {err}.
export function makeLocal(sql, hid, emblem, now = Date.now(), rand = Math.random) {
  if (!validHid(hid)) return { err: 'who' };
  if (!validEmblem(emblem)) return { err: 'emblem' };
  const day = dayOf(now), mk = one(sql, 'SELECT day, k FROM mk WHERE hid = ?', hid);
  const k = mk && mk.day === day ? mk.k : 0;
  if (k >= CREW.makesPerDay) return { err: 'later' };
  const all = one(sql, 'SELECT day, k FROM mk WHERE hid = ?', ALL_DAY), kAll = all && all.day === day ? all.k : 0;
  if (kAll >= CREW.makesAllDay) return { err: 'later' };
  const span = LOCAL_MAX - LOCAL_MIN + 1;
  // abuse review (Wave 4): an empty Local that never dug anything gives its number back after CREW.emptyDays
  if ((one(sql, 'SELECT COUNT(*) AS c FROM loc').c | 0) >= span) sql.exec('DELETE FROM loc WHERE members = 0 AND dug < 1 AND made < ?', now - CREW.emptyDays * 86400e3);
  if ((one(sql, 'SELECT COUNT(*) AS c FROM loc').c | 0) >= span) return { err: 'none left' };
  // OWNER: numbers are random free ones ("Local 412"), never reused; sequential from 100 is the alternative.
  let n = 0;
  for (let i = 0; i < 64 && !n; i++) { const c = LOCAL_MIN + Math.floor(rand() * span); if (!one(sql, 'SELECT n FROM loc WHERE n = ?', c)) n = c; }
  if (!n) n = one(sql, `WITH RECURSIVE s(x) AS (SELECT ${LOCAL_MIN} UNION ALL SELECT x + 1 FROM s WHERE x < ${LOCAL_MAX})
    SELECT x FROM s WHERE x NOT IN (SELECT n FROM loc) LIMIT 1`)?.x | 0;
  if (!n) return { err: 'none left' };
  let jc = '';
  for (let i = 0; i < 64 && !jc; i++) {
    const c = Array.from({ length: CREW.joinLen }, () => CODE_ALPHABET[Math.floor(rand() * CODE_ALPHABET.length)]).join('');
    if (!one(sql, 'SELECT n FROM loc WHERE jc = ?', c)) jc = c;
  }
  if (!jc) return { err: 'busy' };
  leaveRow(sql, hid);
  sql.exec('INSERT INTO loc (n, jc, emblem, made, members, dug) VALUES (?, ?, ?, ?, 0, 0)', n, jc, emblem, now);
  joinRow(sql, hid, n, now);
  sql.exec('INSERT INTO mk (hid, day, k) VALUES (?, ?, ?) ON CONFLICT(hid) DO UPDATE SET day = excluded.day, k = excluded.k', hid, day, k + 1);
  sql.exec('INSERT INTO mk (hid, day, k) VALUES (?, ?, ?) ON CONFLICT(hid) DO UPDATE SET day = excluded.day, k = excluded.k', ALL_DAY, day, kAll + 1);
  return mine(one(sql, 'SELECT * FROM loc WHERE n = ?', n));
}

// Join the Local with this join code (leaving any other). Joining the one you are in is a no-op. Refused when full.
export function joinLocal(sql, hid, jc, now = Date.now()) {
  if (!validHid(hid)) return { err: 'who' };
  if (!validJoin(jc)) return { err: 'nope' };
  const r = one(sql, 'SELECT * FROM loc WHERE jc = ?', jc);
  if (!r) return { err: 'nope' };
  const m = one(sql, 'SELECT n FROM mem WHERE hid = ?', hid);
  if (m && m.n === r.n) return mine(r);
  if (r.members >= CREW.most) return { err: 'full' };
  leaveRow(sql, hid);
  joinRow(sql, hid, r.n, now);
  return mine(one(sql, 'SELECT * FROM loc WHERE n = ?', r.n));
}

// Leave whatever Local this player is in. A Local with nobody left keeps its number, emblem, total and join code.
export function leaveLocal(sql, hid) {
  if (!validHid(hid)) return { err: 'who' };
  const was = leaveRow(sql, hid);
  return { n: 0, was };
}

// The player's own Local as the book has it ({n:0} if none).
export function mineLocal(sql, hid) {
  const m = validHid(hid) && one(sql, 'SELECT n FROM mem WHERE hid = ?', hid);
  return mine(m ? one(sql, 'SELECT * FROM loc WHERE n = ?', m.n) : null);
}

// Public rows for some Local numbers (for drawing emblems over other players): [[n, emblem, members, dug]].
export function lookLocals(sql, ns) {
  const want = [...new Set((Array.isArray(ns) ? ns : []).filter((n) => isInt(n, LOCAL_MIN, LOCAL_MAX)))].slice(0, CREW.look);
  if (!want.length) return [];
  return sql.exec(`SELECT * FROM loc WHERE n IN (${want.map(() => '?').join(',')}) ORDER BY n`, ...want).toArray().map((r) => { const o = pub(r); return [o.n, o.emblem, o.members, o.dug]; });
}

// The crew board: Locals with the most dug, [[n, emblem, members, dug]].
export function topLocals(sql, k = CREW.top) {
  return sql.exec('SELECT * FROM loc WHERE dug > 0 ORDER BY dug DESC, n LIMIT ?', Math.max(1, Math.min(CREW.top, k | 0))).toArray()
    .map((r) => { const o = pub(r); return [o.n, o.emblem, o.members, o.dug]; });
}

// Dirt dug by members, [[hid, m3]]: each adds to the Local that hid is in now (the book's word, not the Room's).
// Returns how much was credited.
export function addDug(sql, rows) {
  let got = 0;
  for (const r of (Array.isArray(rows) ? rows : []).slice(0, 400)) {
    if (!Array.isArray(r) || !validHid(r[0]) || !(typeof r[1] === 'number' && r[1] > 0 && r[1] < 1e7)) continue;
    const m = one(sql, 'SELECT n FROM mem WHERE hid = ?', r[0]);
    if (!m) continue;
    sql.exec('UPDATE loc SET dug = dug + ? WHERE n = ?', r[1], m.n);
    got += r[1];
  }
  return got;
}

// ---------------------------------------------------------------------------------------------------------------------
// The Room side.
//
// ctx (from the Room shell): { locals() -> stub with make/join/leave/mine/look/top (RPC to the Locals object),
//   send(p, msg), cast(msg), save(p) (persist and re-pin now), now? () -> ms }.
// Browser -> Room `crew: {op, ...}`:
//   {op:'make', emblem}   {op:'join', code}   {op:'leave'}   {op:'mine'}   {op:'look', ns:[n...]}   {op:'top'}
// Room -> browser `crew`:
//   to the sender: {t:'crew', op, ok:true, me:{n, emblem, members, dug, join}} | {t:'crew', op, err}
//                  {t:'crew', op:'look'|'top', rows:[[n, emblem, members, dug]]}
//   to everyone, when someone's Local changes: {t:'crew', sid, local}  (the 10th field of their tuple)
// Without a ctx (a shell that does not wire Locals yet) nothing is accepted. Returns a message for the sender, or null.
export function crewMessage(p, m, ctx) {
  if (!ctx || typeof ctx.locals !== 'function' || !m || typeof m !== 'object') return null;
  const now = typeof ctx.now === 'function' ? ctx.now() : Date.now();
  const op = m.op;
  let call;
  if (op === 'make') {
    if (!validEmblem(m.emblem)) return { t: 'crew', op, err: 'emblem' };
    if (!((p.saved || 0) >= CREW.makeMin)) return { t: 'crew', op, err: 'dig' };   // a saved code that has really dug
    call = (s) => s.make(p.hid, m.emblem, typeof ctx.tune === 'function' ? ctx.tune() : undefined);   // the book applies the live Locals limits
  }
  else if (op === 'join') { if (!validJoin(m.code)) return { t: 'crew', op, err: 'nope' }; call = (s) => s.join(p.hid, m.code, typeof ctx.tune === 'function' ? ctx.tune() : undefined); }
  else if (op === 'leave') call = (s) => s.leave(p.hid);
  else if (op === 'mine') call = (s) => s.mine(p.hid);
  else if (op === 'look') { if (!Array.isArray(m.ns)) return null; const ns = m.ns.slice(0, CREW.look); call = (s) => s.look(ns); }
  else if (op === 'top') call = (s) => s.top(CREW.top);
  else return null;
  if (!p.hid) return { t: 'crew', op, err: 'later' };
  if (p.crewBusy || now - (p.crewAt || 0) < CREW.opMs) return { t: 'crew', op, err: 'slow' };
  p.crewBusy = true; p.crewAt = now;
  Promise.resolve().then(() => call(ctx.locals())).then((r) => {
    p.crewBusy = false;
    if (p.left) return;
    if (op === 'look' || op === 'top') return ctx.send(p, { t: 'crew', op, rows: Array.isArray(r) ? r : [] });
    if (!r || r.err) return ctx.send(p, { t: 'crew', op, err: r?.err || 'nope' });
    const n = isInt(r.n, LOCAL_MIN, LOCAL_MAX) ? r.n : 0;
    if (n !== (p.local | 0)) {
      p.local = n; p.xNew.local = n;            // saved to the shard with the next save (made now, below)
      p.crewBase = p.dug;                       // dirt dug before joining is not the new Local's
      ctx.cast({ t: 'crew', sid: p.sid, local: n });
      if (typeof ctx.save === 'function') ctx.save(p);
    }
    ctx.send(p, { t: 'crew', op, ok: true, me: n ? { n, emblem: r.emblem, members: r.members, dug: r.dug, join: r.join } : { n: 0 } });
  }).catch(() => { p.crewBusy = false; if (!p.left) ctx.send(p, { t: 'crew', op, err: 'later' }); });
  return null;
}

// What each player in a Local has dug since the last time, [[hid, m3]], marking it as passed on. The first look at a
// player only sets their starting point. A player who left the room is passed on one last time.
export function crewRows(players) {
  const out = [];
  for (const p of players) {
    if (!(p.local > 0) || !p.hid) { p.crewBase = p.dug; continue; }
    if (typeof p.crewBase !== 'number') { p.crewBase = p.dug; continue; }
    const d = p.dug - p.crewBase;
    if (d > 0.001) { out.push([p.hid, Math.round(d * 1000) / 1000]); p.crewBase = p.dug; }
  }
  return out;
}

// Pass crewRows on to the Locals object. If the call fails, the amounts go back on the players for next time.
export async function flushCrew(players, ctx) {
  const list = [...players], rows = crewRows(list);
  if (!rows.length || !ctx || typeof ctx.locals !== 'function') return 0;
  try { return await ctx.locals().add(rows); } catch (e) {
    const by = new Map(rows);
    for (const p of list) if (by.has(p.hid)) p.crewBase -= by.get(p.hid);
    return 0;
  }
}
