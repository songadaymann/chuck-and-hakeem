// Players shard logic (BUILD-SPEC §2.5). Pure functions over a Durable Object `sql` handle, with no Cloudflare runtime
// import (V10), so tools/test/players.test.mjs runs them on node:sqlite. worker/players.js is the thin DO shell.
//
// Everything here is additive on the live table: columns are added NOT NULL DEFAULT to tables that already hold
// players, and new tables sit beside `p`. The R0 build (live commit + F1), which is also the rollback build, lists its
// columns by name in every SELECT and INSERT, so it keeps working on a table migrate() has upgraded.
import { CALLS } from '../../shared/proto.js';
import { NEEDS, tierOf } from '../../shared/ladder.js';
import { validCode } from '../../shared/config.js';
import { eqShape, eqAllowed, ownsMachine, EQ_NONE } from '../../shared/unlocks.js';

// R1 columns on p: [name, SQL type and default]. shovelDug = m3 dug with a hand tool after owning a machine (m-golden).
export const COLUMNS = [
  ['local', "INTEGER NOT NULL DEFAULT 0"],
  ['eq', "TEXT NOT NULL DEFAULT ''"],
  ['st2', "TEXT NOT NULL DEFAULT ''"],
  ['shifts', "INTEGER NOT NULL DEFAULT 0"],
  ['shiftDay', "TEXT NOT NULL DEFAULT ''"],
  ['shovelDug', "REAL NOT NULL DEFAULT 0"],
];
export const TABLES = [
  'CREATE TABLE IF NOT EXISTS pc (code TEXT NOT NULL, w INTEGER NOT NULL, dug REAL NOT NULL DEFAULT 0, PRIMARY KEY (code, w))',
  'CREATE TABLE IF NOT EXISTS inv (code TEXT NOT NULL, k TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (code, k))',
  'CREATE TABLE IF NOT EXISTS blk (code TEXT NOT NULL, other TEXT NOT NULL, PRIMARY KEY (code, other))',
];

// Two-letter states a plate / home-state bonus may name (w-plates): the 50 states, DC and the five inhabited territories.
export const STATES = new Set(('AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY ' +
  'DC AS GU MP PR VI').split(' '));
// Locals are numbered 100-9999 (§2.6); 0 = in none.
export const LOCAL_MIN = 100, LOCAL_MAX = 9999;
// inv keys: '<kind>:<rest>' (visit:<site>, vote:<evId>, done:<w>, callday:<date>, call:<date>:<office>, prize:<id>, ...).
// Room packages (S6, S8) may add kinds through inv.grant; the shard only checks the shape.
export const INV_KEY = /^[a-z][a-z0-9]{0,15}:[A-Za-z0-9:_.\-]{1,64}$/;
// Most an inv key may reach, by kind (f-shovel call caps, BUILD-SPEC §2.6): one logged call per office per day, three
// calls per player per day. Enforced here as well as in the Room, so two rooms on one code cannot both count.
export const INV_CAP = { call: CALLS.perOfficeDay, callday: CALLS.perDay };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86400000;
// A real calendar day ('2027-02-30' and '9999-99-99' are not) no later than tomorrow (UTC) as of `now`: a day key from
// any US time zone is never ahead of the UTC date, so one day of slack is plenty, and a bad key cannot stop every later
// day from counting a new shift.
const realDay = (s, now) => {
  if (typeof s !== 'string' || !DAY.test(s)) return false;
  const t = Date.parse(s + 'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s && t <= now + DAY_MS;
};
const MAX_ROWS = 64;   // most pc or inv rows one save may carry

const cols = (sql) => new Set(sql.exec('PRAGMA table_info(p)').toArray().map((c) => c.name));

// Run in the Players constructor. The first part is the R0 (F1) code exactly as it shipped, in the same order: the
// founder snapshot must run before anything can add to the shard, and only once.
export function migrate(sql, now = Date.now()) {
  sql.exec('CREATE TABLE IF NOT EXISTS p (code TEXT PRIMARY KEY, dug REAL NOT NULL, char TEXT, name TEXT, seen INTEGER)');
  let have = cols(sql);
  for (const c of ['kills', 'nests', 'saves']) if (!have.has(c)) sql.exec(`ALTER TABLE p ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 0`);
  if (!have.has('founder')) sql.exec('ALTER TABLE p ADD COLUMN founder INTEGER NOT NULL DEFAULT 0');
  sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v)');
  if (!sql.exec("SELECT 1 FROM meta WHERE k = 'founders'").toArray().length) {
    sql.exec('UPDATE p SET founder = 1 WHERE dug > 0');
    sql.exec("INSERT INTO meta (k, v) VALUES ('founders', ?)", now);
  }
  // R1 (S4)
  have = cols(sql);
  for (const [c, type] of COLUMNS) if (!have.has(c)) sql.exec(`ALTER TABLE p ADD COLUMN ${c} ${type}`);
  for (const t of TABLES) sql.exec(t);
}

const parseEq = (s) => { try { const e = JSON.parse(s); return eqShape(e) ? e : [...EQ_NONE]; } catch (e) { return [...EQ_NONE]; } };
const shape = (row) => { if (!row) return row; const { code, ...r } = row; r.eq = parseEq(r.eq); return r; };

const invOf = (sql, code) => Object.fromEntries(sql.exec('SELECT k, n FROM inv WHERE code = ?', code).toArray().map((r) => [r.k, r.n]));
const pcOf = (sql, code) => Object.fromEntries(sql.exec('SELECT w, dug FROM pc WHERE code = ?', code).toArray().map((r) => [r.w, r.dug]));
const blkOf = (sql, code) => sql.exec('SELECT other FROM blk WHERE code = ? ORDER BY other', code).toArray().map((r) => r.other);
// The facts shared/unlocks.js works from.
export const factsOf = (sql, code, row) => ({ dug: row.dug, founder: row.founder, st2: row.st2, shovelDug: row.shovelDug, inv: invOf(sql, code), pc: pcOf(sql, code) });

// Everything saved for a code: the whole row (eq as an array of 8), plus inv {k:n}, pc {w:dug} and blk [codes].
export function load(sql, code) {
  const row = sql.exec('SELECT * FROM p WHERE code = ?', code).toArray()[0];
  if (!row) return null;
  return { ...shape(row), inv: invOf(sql, code), pc: pcOf(sql, code), blk: blkOf(sql, code) };
}

// How many codes are saved here, and how many of them have dug at least a cubic metre (admin count; unchanged).
export function count(sql) {
  const r = sql.exec('SELECT COUNT(*) AS n, COALESCE(SUM(dug >= 1), 0) AS d FROM p').toArray()[0];
  return { codes: r.n, digging: r.d };
}

// For ladder calibration: how many codes sit at each tier of `needs` (default: the ladder's own), and the ten largest
// totals. Callers fan this out across shards and add it up, as they do with count().
export function hist(sql, needs = NEEDS) {
  const n = Array.isArray(needs) && needs.length && needs.every(Number.isFinite) ? needs : NEEDS;
  const tierAt = n === NEEDS ? tierOf : (dug) => { let t = 0; while (t + 1 < n.length && dug >= n[t + 1]) t++; return t; };
  const tiers = Array(n.length).fill(0);
  let codes = 0;
  for (const r of sql.exec('SELECT dug FROM p').toArray()) { tiers[tierAt(r.dug)]++; codes++; }
  const top = sql.exec('SELECT dug FROM p ORDER BY dug DESC LIMIT 10').toArray().map((r) => r.dug);
  return { codes, needs: n, tiers, top };
}

// Adds what was dug since the last save and returns every total. The first five arguments are exactly the R0 call
// (st = [kills, nests, saves] added since last time). x, optional, carries the R1 facts:
//   pc:[[w, m3]]   credit by pile, added (all piles together at most `delta`)   inv:[[k, n]]  inventory counts, added (capped per INV_CAP)
//   eq:[8]         set if allowed (else refused)   local         Locals number, 0 to leave one
//   st2            home state ('' clears)          shiftDay      'YYYY-MM-DD' of a dig; a later day than the saved one
//   shovel         m3 of `delta` dug with a hand tool (counts toward shovelDug only if they already own a machine)
// Returns the row (as load() has it, without inv/pc/blk) plus firstToday (this shiftDay began a new shift), and,
// when x carried them, pc:{w:dug} and inv:{k:n} with the new total of each pile/key it touched, and eqRefused:true if
// eq was refused.
export function add(sql, code, delta, char, name, st, x, now = Date.now()) {
  const d = Number.isFinite(delta) && delta > 0 ? delta : 0;
  const [k, n, s] = [0, 1, 2].map((i) => (Array.isArray(st) && Number.isInteger(st[i]) && st[i] > 0 ? st[i] : 0));
  const ext = x && typeof x === 'object' ? x : null;
  // owned a machine before this save? (m-golden counts hand-tool digging only after that)
  const shovel = ext && Number.isFinite(ext.shovel) && ext.shovel > 0 ? Math.min(ext.shovel, d) : 0;
  const prior = shovel ? sql.exec('SELECT dug FROM p WHERE code = ?', code).toArray()[0] : null;
  sql.exec(
    'INSERT INTO p (code, dug, char, name, seen, kills, nests, saves) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(code) DO UPDATE SET dug = dug + excluded.dug, char = excluded.char, name = excluded.name, seen = excluded.seen, kills = kills + excluded.kills, nests = nests + excluded.nests, saves = saves + excluded.saves',
    code, d, char ?? null, name ?? null, now, k, n, s);
  const out = { firstToday: false };
  if (ext) {
    if (shovel && prior && ownsMachine(prior.dug)) sql.exec('UPDATE p SET shovelDug = shovelDug + ? WHERE code = ?', shovel, code);
    if (Array.isArray(ext.pc)) {
      out.pc = {};
      // Pile credit in one save never exceeds what the save added to dug. The Room adds each bite to both, but its delta
      // is a difference of running totals, so allow float rounding (a millionth of a litre per m3) before clipping.
      let left = d > 0 ? d * (1 + 1e-9) + 1e-9 : 0;
      for (const e of ext.pc.slice(0, MAX_ROWS)) {
        const [w, m] = Array.isArray(e) ? e : [];
        if (!Number.isInteger(w) || w < 0 || w >= 0xffff || !Number.isFinite(m) || m <= 0 || left <= 0) continue;
        const v = Math.min(m, left);
        left -= v;
        out.pc[w] = sql.exec('INSERT INTO pc (code, w, dug) VALUES (?, ?, ?) ON CONFLICT(code, w) DO UPDATE SET dug = dug + excluded.dug RETURNING dug', code, w, v).toArray()[0].dug;
      }
    }
    if (Array.isArray(ext.inv)) {
      out.inv = {};
      for (const e of ext.inv.slice(0, MAX_ROWS)) {
        const [key, m] = Array.isArray(e) ? e : [];
        if (typeof key !== 'string' || !INV_KEY.test(key) || !Number.isInteger(m) || m <= 0) continue;
        const cap = INV_CAP[key.slice(0, key.indexOf(':'))] ?? Number.MAX_SAFE_INTEGER;
        const r = sql.exec('INSERT INTO inv (code, k, n, at) VALUES (?, ?, ?, ?) ON CONFLICT(code, k) DO UPDATE SET n = MIN(?, n + excluded.n) RETURNING n',
          code, key, Math.min(cap, m), now, cap).toArray()[0];
        out.inv[key] = r.n;
      }
    }
    if (ext.local !== undefined && Number.isInteger(ext.local) && (ext.local === 0 || (ext.local >= LOCAL_MIN && ext.local <= LOCAL_MAX))) {
      sql.exec('UPDATE p SET local = ? WHERE code = ?', ext.local, code);
    }
    if (typeof ext.st2 === 'string' && (ext.st2 === '' || STATES.has(ext.st2))) sql.exec('UPDATE p SET st2 = ? WHERE code = ?', ext.st2, code);
    if (realDay(ext.shiftDay, now)) {
      const r = sql.exec('UPDATE p SET shiftDay = ?, shifts = shifts + 1 WHERE code = ? AND shiftDay < ? RETURNING shifts', ext.shiftDay, code, ext.shiftDay).toArray();
      out.firstToday = r.length > 0;
    }
    if (ext.eq !== undefined) {
      const row = sql.exec('SELECT * FROM p WHERE code = ?', code).toArray()[0];
      if (eqAllowed(ext.eq, factsOf(sql, code, row))) sql.exec('UPDATE p SET eq = ? WHERE code = ?', JSON.stringify(ext.eq), code);
      else out.eqRefused = true;
    }
  }
  const row = shape(sql.exec('SELECT * FROM p WHERE code = ?', code).toArray()[0]);
  return { ...row, ...out };
}

// Block or unblock another code (voice safety, V3). Returns the code's block list.
export function block(sql, code, other, on = true) {
  if (validCode(other) && other !== code) {
    if (on) sql.exec('INSERT OR IGNORE INTO blk (code, other) VALUES (?, ?)', code, other);
    else sql.exec('DELETE FROM blk WHERE code = ? AND other = ?', code, other);
  }
  return blkOf(sql, code);
}
