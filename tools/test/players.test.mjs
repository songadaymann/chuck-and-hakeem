// S4: Players v2 and unlocks (BUILD-SPEC §2.5, §3 S4), on node:sqlite through F0's adapter.
// The schema logic (worker/players/schema.js) is tested directly; the DO shell (worker/players.js) is loaded with
// `cloudflare:workers` stood in by a bare base class, and so is the R0 build's Players (the rollback build).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { makeSql } from './lib/sqlite.mjs';
import * as S from '../../worker/players/schema.js';
import { unlocksFor, eqAllowed, eqShape, MACHINE_TIER, GOLDEN_M3, EQ_NONE } from '../../shared/unlocks.js';
import { NEEDS, tierOf } from '../../shared/ladder.js';
import { CFG } from '../../shared/config.js';

const STUB = 'export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }';
const HOOKS = `export async function resolve(s, c, next) {
  if (s === 'cloudflare:workers') return { url: 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(STUB)}), shortCircuit: true };
  return next(s, c);
}`;
register('data:text/javascript,' + encodeURIComponent(HOOKS));
const { Players } = await import('../../worker/players.js');

// The R0 build's worker/players.js (live commit + F1, commit 166202a), verbatim. It is the rollback build, so it must
// keep reading and writing a shard this package has upgraded. Checked against git below when git has the commit.
const R0_COMMIT = '166202ad633bd1f60a793ccfda9b6d3360352468';
const R0_SRC = `import { DurableObject } from 'cloudflare:workers';

// Saved progress, keyed by the player's code. There are many of these objects (one per first two characters of
// the code), each a tiny SQLite table, so no single one is ever busy.
export class Players extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    sql.exec('CREATE TABLE IF NOT EXISTS p (code TEXT PRIMARY KEY, dug REAL NOT NULL, char TEXT, name TEXT, seen INTEGER)');
    // the player's other counts (CFG.badges), added 2026-11-13 to tables that may already hold players
    const have = new Set(sql.exec('PRAGMA table_info(p)').toArray().map((c) => c.name));
    for (const c of ['kills', 'nests', 'saves']) if (!have.has(c)) sql.exec(\`ALTER TABLE p ADD COLUMN \${c} INTEGER NOT NULL DEFAULT 0\`);
    // Founders (added at the R0 deploy, 2026-12): everyone who had dug anything before this code first ran on this shard.
    // It runs here, before any add() can reach the shard, and only once (meta 'founders' records when), so later diggers
    // are never founders. It only sets the new column; dug and the other totals are not touched.
    if (!have.has('founder')) sql.exec('ALTER TABLE p ADD COLUMN founder INTEGER NOT NULL DEFAULT 0');
    sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v)');
    if (!sql.exec("SELECT 1 FROM meta WHERE k = 'founders'").toArray().length) {
      sql.exec('UPDATE p SET founder = 1 WHERE dug > 0');
      sql.exec("INSERT INTO meta (k, v) VALUES ('founders', ?)", Date.now());
    }
  }
  load(code) {
    const rows = this.ctx.storage.sql.exec('SELECT dug, char, name, kills, nests, saves FROM p WHERE code = ?', code).toArray();
    return rows[0] || null;
  }
  // How many codes are saved here, and how many of them have dug at least a cubic metre (for the admin page's count).
  count() {
    const r = this.ctx.storage.sql.exec('SELECT COUNT(*) AS n, COALESCE(SUM(dug >= 1), 0) AS d FROM p').toArray()[0];
    return { codes: r.n, digging: r.d };
  }
  // Adds what was dug since the last save and returns the new total. Adding (rather than overwriting) means two
  // connections on one code, or a reconnect that raced a stale one, can never erase each other's digging.
  // st: what was added to the other counts since the last save, [kills, nests, saves]. Returns every total.
  add(code, delta, char, name, st) {
    const d = Number.isFinite(delta) && delta > 0 ? delta : 0;
    const [k, n, s] = [0, 1, 2].map((i) => (Array.isArray(st) && Number.isInteger(st[i]) && st[i] > 0 ? st[i] : 0));
    const rows = this.ctx.storage.sql.exec(
      'INSERT INTO p (code, dug, char, name, seen, kills, nests, saves) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(code) DO UPDATE SET dug = dug + excluded.dug, char = excluded.char, name = excluded.name, seen = excluded.seen, kills = kills + excluded.kills, nests = nests + excluded.nests, saves = saves + excluded.saves RETURNING dug, kills, nests, saves',
      code, d, char, name, Date.now(), k, n, s).toArray();
    return rows[0] || { dug: d, kills: k, nests: n, saves: s };
  }
}
`;
const { Players: PlayersR0 } = await import('data:text/javascript,' + encodeURIComponent(R0_SRC));

const store = () => { const db = new DatabaseSync(':memory:'); return { db, sql: makeSql(db) }; };
const openV2 = (s) => new Players({ storage: { sql: s.sql } }, {});
const openR0 = (s) => new PlayersR0({ storage: { sql: s.sql } }, {});
const rowsOf = (s) => s.db.prepare('SELECT * FROM p ORDER BY code').all().map((r) => ({ ...r }));

// A shard as the R0 build leaves it: the 2026-11-13 table, founder column and meta, with players in it.
function r0Shard() {
  const s = store();
  s.db.exec('CREATE TABLE p (code TEXT PRIMARY KEY, dug REAL NOT NULL, char TEXT, name TEXT, seen INTEGER)');
  for (const c of ['kills', 'nests', 'saves']) s.db.exec(`ALTER TABLE p ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 0`);
  const ins = s.db.prepare('INSERT INTO p (code, dug, char, name, seen, kills, nests, saves) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  ins.run('AAAAAAAAAAAA', 1234.5, 'Male_Adult_01', 'Tired Voter 42', 1763000000000, 3, 1, 0);
  ins.run('AABBBBBBBBBB', 0.25, 'Female_Adult_02', 'Dirt Fan 7', 1763000000001, 0, 0, 2);
  ins.run('AACCCCCCCCCC', 0, 'Male_Adult_01', 'Lurker 1', 1763000000002, 0, 0, 0);
  ins.run('AADDDDDDDDDD', 98765432.125, null, null, 1763000000003, 99, 12, 7);
  openR0(s);   // the R0 constructor: founder column, meta, snapshot
  return s;
}
const OLD = ['code', 'dug', 'char', 'name', 'seen', 'kills', 'nests', 'saves', 'founder'];
const pick = (r, ks) => Object.fromEntries(ks.map((k) => [k, r[k]]));

test('the embedded R0 Players is the one in git (commit 166202a)', (t) => {
  let src;
  try { src = execFileSync('git', ['show', `${R0_COMMIT}:worker/players.js`], { cwd: fileURLToPath(new URL('../..', import.meta.url)), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); }
  catch (e) { t.skip('git or the R0 commit is not available here'); return; }
  assert.equal(src, R0_SRC);
});

test('R1 columns are added NOT NULL DEFAULT to a table that has rows, and nothing old changes', () => {
  const s = r0Shard(), before = rowsOf(s);
  openV2(s);
  const info = Object.fromEntries(s.db.prepare('PRAGMA table_info(p)').all().map((c) => [c.name, c]));
  for (const [c] of S.COLUMNS) {
    assert.ok(info[c], `column ${c}`);
    assert.equal(info[c].notnull, 1, `${c} NOT NULL`);
    assert.notEqual(info[c].dflt_value, null, `${c} has a default`);
  }
  const after = rowsOf(s);
  assert.equal(after.length, 4);
  assert.deepEqual(after.map((r) => pick(r, OLD)), before.map((r) => pick(r, OLD)), 'old columns byte-for-byte');
  for (const r of after) assert.deepEqual(pick(r, ['local', 'eq', 'st2', 'shifts', 'shiftDay', 'shovelDug']), { local: 0, eq: '', st2: '', shifts: 0, shiftDay: '', shovelDug: 0 });
  for (const t of ['pc', 'inv', 'blk', 'meta']) assert.ok(s.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t), `table ${t}`);
  // founders were snapshotted by R0 and the v2 constructor leaves them (and the snapshot time) alone
  assert.deepEqual(after.map((r) => r.founder), [1, 1, 0, 1]);
  const at = s.db.prepare("SELECT v FROM meta WHERE k='founders'").get().v;
  openV2(s); openV2(s);
  assert.equal(s.db.prepare("SELECT v FROM meta WHERE k='founders'").get().v, at);
  assert.deepEqual(rowsOf(s), after, 'reconstructing is a no-op');
});

test('a pre-R0 shard opened straight by v2 gets the founder snapshot before anything else', () => {
  const s = store();
  s.db.exec('CREATE TABLE p (code TEXT PRIMARY KEY, dug REAL NOT NULL, char TEXT, name TEXT, seen INTEGER)');
  s.db.prepare('INSERT INTO p (code, dug, char, name, seen) VALUES (?, ?, ?, ?, ?)').run('ZZAAAAAAAAAA', 5, 'c', 'n', 1);
  const a = openV2(s);
  a.add('ZZBBBBBBBBBB', 9, 'c', 'n', [0, 0, 0]);
  assert.deepEqual(rowsOf(s).map((r) => [r.code, r.founder]), [['ZZAAAAAAAAAA', 1], ['ZZBBBBBBBBBB', 0]]);
});

test('primary keys make pc and inv upserts: one row per (code, w) and (code, k), values added', () => {
  const s = r0Shard(), a = openV2(s), C = 'AAAAAAAAAAAA';
  const pk = (t) => s.db.prepare(`PRAGMA table_info(${t})`).all().filter((c) => c.pk).sort((x, y) => x.pk - y.pk).map((c) => c.name);
  assert.deepEqual(pk('pc'), ['code', 'w']);
  assert.deepEqual(pk('inv'), ['code', 'k']);
  assert.deepEqual(pk('blk'), ['code', 'other']);
  a.add(C, 10, 'c', 'n', [0, 0, 0], { pc: [[2, 6], [4, 4]], inv: [['visit:ny', 1]] }, 1000);
  const r = a.add(C, 5, 'c', 'n', [0, 0, 0], { pc: [[2, 5]], inv: [['visit:ny', 1], ['visit:pa', 1]] });
  assert.deepEqual(r.inv, { 'visit:ny': 2, 'visit:pa': 1 }, 'returns the new value of each key touched');
  assert.deepEqual(r.pc, { 2: 11 }, 'and the new total of each pile touched');
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM pc').get().n, 2);
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM inv').get().n, 2);
  const got = a.load(C);
  assert.deepEqual(got.pc, { 2: 11, 4: 4 });
  assert.deepEqual(got.inv, { 'visit:ny': 2, 'visit:pa': 1 });
  assert.equal(got.dug, 1234.5 + 15);
  // pile credit never moves another code's rows, and bad rows are skipped
  a.add('AABBBBBBBBBB', 1, 'c', 'n', [0, 0, 0], { pc: [[2, 1], [-1, 5], [0xffff, 5], [3, -2], [3, NaN], ['x', 1], 7, null], inv: [['Bad Key', 1], 'visit:ny', null, ['visit:', 1], ['prize:x', 0], ['prize:x', 1.5]] });
  assert.deepEqual(a.load('AABBBBBBBBBB').pc, { 2: 1 });
  assert.deepEqual(a.load('AABBBBBBBBBB').inv, {});
  assert.deepEqual(a.load(C).pc, { 2: 11, 4: 4 });
});

test('inv keeps the first time a key was earned', () => {
  const s = store(); S.migrate(s.sql);
  S.add(s.sql, 'AAAAAAAAAAAA', 1, 'c', 'n', [0, 0, 0], { inv: [['visit:ny', 1]] }, 111);
  S.add(s.sql, 'AAAAAAAAAAAA', 1, 'c', 'n', [0, 0, 0], { inv: [['visit:ny', 1]] }, 222);
  assert.deepEqual({ ...s.db.prepare('SELECT n, at FROM inv').get() }, { n: 2, at: 111 });
});

test('call caps hold in the shard: one per office per day, three per day', () => {
  const s = store(); S.migrate(s.sql);
  const C = 'AAAAAAAAAAAA', day = '2027-01-05';
  let r = S.add(s.sql, C, 0, 'c', 'n', [0, 0, 0], { inv: [[`call:${day}:S000148-dc`, 1], [`callday:${day}`, 1]] });
  assert.deepEqual(r.inv, { [`call:${day}:S000148-dc`]: 1, [`callday:${day}`]: 1 });
  r = S.add(s.sql, C, 0, 'c', 'n', [0, 0, 0], { inv: [[`call:${day}:S000148-dc`, 1], [`callday:${day}`, 5]] });
  assert.equal(r.inv[`call:${day}:S000148-dc`], 1, 'same office same day stays at 1');
  assert.equal(r.inv[`callday:${day}`], 3, 'callday capped at 3');
  r = S.add(s.sql, C, 0, 'c', 'n', [0, 0, 0], { inv: [[`callday:${day}`, 1]] });
  assert.equal(r.inv[`callday:${day}`], 3);
});

test('the old 5-argument add works on v2 and returns every total', () => {
  const s = r0Shard(), a = openV2(s);
  const r = a.add('AAAAAAAAAAAA', 10, 'Male_Adult_01', 'Tired Voter 42', [1, 2, 3]);
  assert.equal(r.dug, 1244.5);
  assert.deepEqual([r.kills, r.nests, r.saves], [4, 3, 3]);
  assert.equal(r.founder, 1);
  assert.equal(r.firstToday, false);
  const fresh = a.add('AAEEEEEEEEEE', 7, 'Female_Adult_02', 'New One 11', [0, 0, 0]);
  assert.deepEqual(pick(fresh, ['dug', 'kills', 'nests', 'saves', 'founder', 'local', 'st2', 'shifts', 'shovelDug']), { dug: 7, kills: 0, nests: 0, saves: 0, founder: 0, local: 0, st2: '', shifts: 0, shovelDug: 0 });
  assert.deepEqual(fresh.eq, [...EQ_NONE]);
  // garbage in st/delta still counts as nothing, as in R0
  const g = a.add('AAEEEEEEEEEE', -5, 'Female_Adult_02', 'New One 11', ['x', 1.5, -1]);
  assert.deepEqual([g.dug, g.kills, g.nests, g.saves], [7, 0, 0, 0]);
  // a name/char refresh (Room: add(code, 0, char, name)) with no st
  assert.equal(a.add('AAEEEEEEEEEE', 0, 'Male_Adult_01', 'New One 11').char, 'Male_Adult_01');
});

test('load returns the whole row, inv, pc and blk; unknown code is null; count is unchanged', () => {
  const s = r0Shard(), a = openV2(s);
  const got = a.load('AAAAAAAAAAAA');
  assert.equal(got.code, undefined);
  assert.deepEqual(pick(got, ['dug', 'char', 'name', 'kills', 'nests', 'saves', 'founder']), { dug: 1234.5, char: 'Male_Adult_01', name: 'Tired Voter 42', kills: 3, nests: 1, saves: 0, founder: 1 });
  assert.deepEqual(got.eq, [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual([got.inv, got.pc, got.blk], [{}, {}, []]);
  assert.equal(a.load('nobody'), null);
  assert.deepEqual(a.count(), { codes: 4, digging: 2 });
});

test('the R0 build (rollback) still SELECTs and INSERTs on a v2 shard, and v2 reads what it wrote', () => {
  const s = r0Shard(), v2 = openV2(s);
  v2.add('AAAAAAAAAAAA', 1, 'Male_Adult_01', 'Tired Voter 42', [0, 0, 0], { pc: [[2, 1]], st2: 'NY', local: 123, inv: [['visit:ny', 1]] });
  const r0 = openR0(s);   // rollback: the R0 constructor runs on the upgraded table
  assert.deepEqual({ ...r0.load('AAAAAAAAAAAA') }, { dug: 1235.5, char: 'Male_Adult_01', name: 'Tired Voter 42', kills: 3, nests: 1, saves: 0 });
  assert.deepEqual({ ...r0.add('AAAAAAAAAAAA', 2, 'Male_Adult_01', 'Tired Voter 42', [1, 0, 0]) }, { dug: 1237.5, kills: 4, nests: 1, saves: 0 });
  assert.deepEqual({ ...r0.add('AAFFFFFFFFFF', 3, 'Male_Adult_01', 'Rolled Back 12', [0, 0, 0]) }, { dug: 3, kills: 0, nests: 0, saves: 0 });
  assert.deepEqual(r0.count(), { codes: 5, digging: 3 });
  // forward again: nothing the rollback did was lost, and the R1 facts survived it
  const again = openV2(s), a = again.load('AAAAAAAAAAAA');
  assert.equal(a.dug, 1237.5);
  assert.deepEqual([a.st2, a.local, a.pc, a.inv], ['NY', 123, { 2: 1 }, { 'visit:ny': 1 }]);
  const f = again.load('AAFFFFFFFFFF');
  assert.deepEqual(pick(f, ['dug', 'founder', 'local', 'st2', 'shifts', 'shovelDug']), { dug: 3, founder: 0, local: 0, st2: '', shifts: 0, shovelDug: 0 });
});

test('invalid eq is refused and nothing is stored; an earned eq is stored', () => {
  const s = r0Shard(), a = openV2(s);
  const C = 'AAAAAAAAAAAA';   // 1234.5 m3: tier 2 (needs from ladder.js), no stars, founder
  const tier = NEEDS.filter((n) => 1234.5 >= n).length - 1;
  const bad = [
    [tier + 1, 0, 0, 0, 0, 0, 0, 0],   // a tool not earned
    [0, 1, 0, 0, 0, 0, 0, 0],          // a paint not earned (no stars)
    [0, 0, 1, 0, 0, 0, 0, 0],          // no patterns yet
    [0, 0, 0, 1, 0, 0, 0, 0],          // no attachments yet
    [0, 0, 0, 0, 1, 0, 0, 0],          // no hats yet
    [0, 0, 0, 0, 0, 1, 0, 0],          // no pets yet
    [0, 0, 0, 0, 0, 0, 1, 0],          // reserved
    [0, 0, 0, 0, 0, 0, 0, 1],          // state plate without st2
    [0, 0, 0, 0, 0, 0, 0, 3],          // no such plate
    [0, 0, 0, 0, 0, 0, 0],             // 7 long
    [0, 0, 0, 0, 0, 0, 0, 0, 0],       // 9 long
    [0, 0, 0, 0.5, 0, 0, 0, 0], [0, 0, 0, -1, 0, 0, 0, 0], ['0', 0, 0, 0, 0, 0, 0, 0], '[0,0,0,0,0,0,0,0]', null, { 0: 0 },
  ];
  for (const eq of bad) {
    const r = a.add(C, 0, 'c', 'n', [0, 0, 0], { eq });
    assert.equal(r.eqRefused, true, `refused: ${JSON.stringify(eq)}`);
    assert.equal(s.db.prepare('SELECT eq FROM p WHERE code = ?').get(C).eq, '', 'nothing stored');
  }
  let r = a.add(C, 0, 'c', 'n', [0, 0, 0], { eq: [tier, 0, 0, 0, 0, 0, 0, 2] });   // founder plate, own top tool
  assert.equal(r.eqRefused, undefined);
  assert.deepEqual(r.eq, [tier, 0, 0, 0, 0, 0, 0, 2]);
  r = a.add(C, 0, 'c', 'n', [0, 0, 0], { st2: 'NY', eq: [0, 0, 0, 0, 0, 0, 0, 1] });   // st2 set in the same save, then the state plate
  assert.deepEqual(r.eq, [0, 0, 0, 0, 0, 0, 0, 1]);
  r = a.add(C, 0, 'c', 'n', [0, 0, 0], { eq: [0, 0, 0, 0, 0, 0, 0, 9] });
  assert.equal(r.eqRefused, true);
  assert.deepEqual(a.load(C).eq, [0, 0, 0, 0, 0, 0, 0, 1], 'a refused eq leaves the last good one');
  // a non-founder may not use the founder plate
  r = a.add('AACCCCCCCCCC', 0, 'c', 'n', [0, 0, 0], { eq: [0, 0, 0, 0, 0, 0, 0, 2] });
  assert.equal(r.eqRefused, true);
});

test('shovelDug accumulates only for players who already own a machine, and never more than was dug', () => {
  const s = store(); S.migrate(s.sql);
  const machine = NEEDS[MACHINE_TIER];
  const small = 'AAAAAAAAAAAA', big = 'AABBBBBBBBBB';
  S.add(s.sql, small, machine - 10, 'c', 'n', [0, 0, 0]);
  S.add(s.sql, big, machine, 'c', 'n', [0, 0, 0]);
  // small: dug 5 by shovel, still short of a machine -> nothing; then crosses with this very save -> still nothing
  assert.equal(S.add(s.sql, small, 5, 'c', 'n', [0, 0, 0], { shovel: 5 }).shovelDug, 0);
  assert.equal(S.add(s.sql, small, 20, 'c', 'n', [0, 0, 0], { shovel: 20 }).shovelDug, 0, 'counts from the save after owning one');
  assert.equal(S.add(s.sql, small, 4, 'c', 'n', [0, 0, 0], { shovel: 4 }).shovelDug, 4);
  // big: owns a machine
  assert.equal(S.add(s.sql, big, 30, 'c', 'n', [0, 0, 0], { shovel: 30 }).shovelDug, 30);
  assert.equal(S.add(s.sql, big, 10, 'c', 'n', [0, 0, 0], { shovel: 99 }).shovelDug, 40, 'clamped to delta');
  assert.equal(S.add(s.sql, big, 10, 'c', 'n', [0, 0, 0]).shovelDug, 40, 'machine digging adds nothing');
  assert.equal(S.add(s.sql, big, 10, 'c', 'n', [0, 0, 0], { shovel: -3 }).shovelDug, 40);
  assert.equal(S.add(s.sql, 'AACCCCCCCCCC', 50, 'c', 'n', [0, 0, 0], { shovel: 50 }).shovelDug, 0, 'a brand-new code owns nothing');
});

test('shiftDay starts a shift once per new day (firstToday), never for an earlier or the same day', () => {
  const s = store(); S.migrate(s.sql);
  const C = 'AAAAAAAAAAAA';
const NOW = Date.UTC(2027, 0, 5, 12);   // noon UTC on the 5th: the 6th is tomorrow
    let r = S.add(s.sql, C, 1, 'c', 'n', [0, 0, 0], { shiftDay: '2027-01-05' }, NOW);
  assert.deepEqual([r.firstToday, r.shifts, r.shiftDay], [true, 1, '2027-01-05']);
  r = S.add(s.sql, C, 1, 'c', 'n', [0, 0, 0], { shiftDay: '2027-01-05' }, NOW);
  assert.deepEqual([r.firstToday, r.shifts], [false, 1]);
  r = S.add(s.sql, C, 1, 'c', 'n', [0, 0, 0], { shiftDay: '2027-01-04' }, NOW);
  assert.deepEqual([r.firstToday, r.shifts, r.shiftDay], [false, 1, '2027-01-05']);
  r = S.add(s.sql, C, 1, 'c', 'n', [0, 0, 0], { shiftDay: '2027-01-06' }, NOW);
  assert.deepEqual([r.firstToday, r.shifts], [true, 2]);
  r = S.add(s.sql, C, 1, 'c', 'n', [0, 0, 0], { shiftDay: 'tomorrow' }, NOW);
  assert.deepEqual([r.firstToday, r.shifts], [false, 2]);
  // impossible or too-far dates are ignored, so they cannot block every later day
  for (const d of ['9999-99-99', '2027-02-30', '2027-13-01', '2027-01-08', '2030-01-01']) {
    r = S.add(s.sql, C, 1, 'c', 'n', [0, 0, 0], { shiftDay: d }, NOW);
    assert.deepEqual([r.firstToday, r.shifts, r.shiftDay], [false, 2, '2027-01-06'], d);
  }
  r = S.add(s.sql, C, 1, 'c', 'n', [0, 0, 0], { shiftDay: '2027-01-07' }, NOW + 86400000);
  assert.deepEqual([r.firstToday, r.shifts], [true, 3]);
});

test('pile credit in one save is limited to the save\'s delta', () => {
  const s = store(); S.migrate(s.sql);
  const C = 'AAAAAAAAAAAA';
  const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} vs ${b}`);
  let r = S.add(s.sql, C, 1, 'c', 'n', [0, 0, 0], { pc: [[2, 5e6]] });
  assert.equal(r.dug, 1);
  assert.deepEqual(Object.keys(r.pc), ['2']);
  near(r.pc[2], 1, 'one save credits a pile no more than its delta');
  r = S.add(s.sql, C, 3, 'c', 'n', [0, 0, 0], { pc: [[2, 1e308], [2, 1e308], [4, 1]] });
  assert.deepEqual(Object.keys(r.pc), ['2'], 'the budget is spent in order; later piles get nothing once it is gone');
  near(r.pc[2], 4, 'never overflows');
  r = S.add(s.sql, C, 0, 'c', 'n', [0, 0, 0], { pc: [[4, 2]] });
  assert.deepEqual(r.pc, {});
  r = S.add(s.sql, C, 2, 'c', 'n', [0, 0, 0], { pc: [[4, 0.5], [6, 1.5]] });
  assert.deepEqual(r.pc, { 4: 0.5, 6: 1.5 }, 'credit that fits is stored exactly');
  assert.deepEqual(Object.keys(S.load(s.sql, C).pc), ['2', '4', '6']);
});

test('local and st2 are checked before they are stored', () => {
  const s = store(); S.migrate(s.sql);
  const C = 'AAAAAAAAAAAA';
  S.add(s.sql, C, 1, 'c', 'n', [0, 0, 0], { local: 4521, st2: 'PA' });
  for (const x of [{ local: 99 }, { local: 10000 }, { local: 1.5 }, { local: '123' }, { st2: 'XX' }, { st2: 'pa' }, { st2: 'Pennsylvania' }]) S.add(s.sql, C, 0, 'c', 'n', [0, 0, 0], x);
  let r = S.load(s.sql, C);
  assert.deepEqual([r.local, r.st2], [4521, 'PA']);
  S.add(s.sql, C, 0, 'c', 'n', [0, 0, 0], { local: 0, st2: '' });
  r = S.load(s.sql, C);
  assert.deepEqual([r.local, r.st2], [0, '']);
});

test('blocks: per pair, idempotent, never yourself or a bad code', () => {
  const s = r0Shard(), a = openV2(s), C = 'AAAAAAAAAAAA';
  assert.deepEqual(a.block(C, 'ZZZZZZZZZZZZ'), ['ZZZZZZZZZZZZ']);
  assert.deepEqual(a.block(C, 'ZZZZZZZZZZZZ'), ['ZZZZZZZZZZZZ']);
  assert.deepEqual(a.block(C, C), ['ZZZZZZZZZZZZ']);
  assert.deepEqual(a.block(C, 'lowercase!!!'), ['ZZZZZZZZZZZZ']);
  assert.deepEqual(a.load(C).blk, ['ZZZZZZZZZZZZ']);
  assert.deepEqual(a.block(C, 'ZZZZZZZZZZZZ', false), []);
});

test('hist: tier histogram by the ladder (or given needs) and the top ten totals', () => {
  const s = r0Shard(), a = openV2(s);
  const h = a.hist();
  assert.equal(h.codes, 4);
  assert.equal(h.tiers.length, NEEDS.length);
  assert.equal(h.tiers.reduce((x, y) => x + y, 0), 4);
  assert.equal(h.tiers[tierOf(98765432.125)], 1, '98.7M sits at its tier');
  assert.deepEqual(h.top, [98765432.125, 1234.5, 0.25, 0]);
  const h2 = a.hist([0, 1, 1e6]);
  assert.deepEqual(h2.tiers, [2, 1, 1]);
});

test('unlocks: derived from facts only', () => {
  assert.equal(unlocksFor({}).tier, 0);
  assert.deepEqual(unlocksFor({}).drives, [0]);
  assert.deepEqual(unlocksFor({}).plates, [0]);
  const top = unlocksFor({ dug: 25e6, founder: 1, st2: 'NY', inv: { 'done:2': 1, 'visit:ny': 3, 'vote:abc': 1, 'visit:pa': 0 } });
  assert.equal(top.tier, tierOf(25e6));
  assert.equal(top.stars, CFG.paints.length);
  assert.deepEqual(top.paints, [...Array(CFG.paints.length + 1).keys()]);
  assert.deepEqual(top.plates, [0, 1, 2]);
  assert.deepEqual(top.bobbles, [0, 1, 2]);
  assert.deepEqual(top.visits, ['ny']);
  assert.deepEqual(top.votes, ['abc']);
  assert.equal(top.golden, false);
  assert.equal(unlocksFor({ dug: 25e6, shovelDug: GOLDEN_M3 }).golden, true);
  assert.equal(unlocksFor({ dug: 10, shovelDug: GOLDEN_M3 }).golden, false, 'golden needs a machine');
  assert.ok(eqShape([0, 0, 0, 0, 0, 0, 0, 0]));
  assert.ok(eqAllowed([0, 0, 0, 0, 0, 0, 0, 0], {}));
  assert.ok(eqAllowed([tierOf(25e6), CFG.paints.length, 0, 0, 0, 0, 0, 0], { dug: 25e6 }));
  assert.ok(!eqAllowed([0, CFG.paints.length, 0, 0, 0, 0, 0, 0], { dug: CFG.paints.at(-1).at - 1 }), 'the last paint needs its total');
  assert.ok(!eqAllowed([1, 0, 0, 0, 0, 0, 0, 0], { dug: NEEDS[1] - 1 }), 'a tool needs its total');
});
