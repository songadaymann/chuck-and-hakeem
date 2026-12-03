// The R0 founder snapshot in worker/players.js, run on node:sqlite. The real Players class is loaded, with
// `cloudflare:workers` stood in by a bare DurableObject base, so the constructor under test is the one that ships.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const STUB = 'export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }';
const HOOKS = `export async function resolve(s, c, next) {
  if (s === 'cloudflare:workers') return { url: 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(STUB)}), shortCircuit: true };
  return next(s, c);
}`;
register('data:text/javascript,' + encodeURIComponent(HOOKS));
const { Players } = await import('../../worker/players.js');

// Durable Object SQL on node:sqlite through F0's adapter (tools/test/lib/sqlite.mjs). The R0 build is the live commit
// plus F1 only, which has no adapter yet, so there a minimal one stands in: exec(q, ...a).toArray(), no BEGIN.
const makeSql = await import('./lib/sqlite.mjs').then((m) => m.makeSql, () => (db) => ({
  db,
  exec(q, ...a) {
    if (/^\s*(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)/i.test(q)) throw new Error('no BEGIN in Durable Object SQL');
    const st = db.prepare(q), rows = st.columns().length ? st.all(...a) : (st.run(...a), []);
    return { toArray: () => rows.map((r) => ({ ...r })) };
  },
}));
function sqlStore(db = new DatabaseSync(':memory:')) { return { db, sql: makeSql(db) }; }
const open = (store) => new Players({ storage: { sql: store.sql } }, {});

// a shard as the live code (before R0) leaves it: the 2026-11-13 table with players in it
function preR0Shard() {
  const s = sqlStore();
  s.db.exec('CREATE TABLE p (code TEXT PRIMARY KEY, dug REAL NOT NULL, char TEXT, name TEXT, seen INTEGER)');
  for (const c of ['kills', 'nests', 'saves']) s.db.exec(`ALTER TABLE p ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 0`);
  const ins = s.db.prepare('INSERT INTO p (code, dug, char, name, seen, kills, nests, saves) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  ins.run('AAAAAAAA', 1234.5, 'Male_Adult_01', 'Tired Voter 42', 1763000000000, 3, 1, 0);
  ins.run('AABBBBBB', 0.25, 'Female_Adult_02', 'Dirt Fan 7', 1763000000001, 0, 0, 2);
  ins.run('AACCCCCC', 0, 'Male_Adult_01', 'Lurker 1', 1763000000002, 0, 0, 0);   // joined, never dug
  ins.run('AADDDDDD', 98765432.125, null, null, 1763000000003, 99, 12, 7);
  return s;
}
const all = (s) => s.db.prepare('SELECT * FROM p ORDER BY code').all().map((r) => ({ ...r }));
const totals = (rows) => rows.map(({ code, dug, char, name, seen, kills, nests, saves }) => ({ code, dug, char, name, seen, kills, nests, saves }));

test('the founder column is added NOT NULL DEFAULT 0 to a table that already has rows, and no total changes', () => {
  const s = preR0Shard(), before = all(s);
  open(s);
  const col = s.db.prepare('PRAGMA table_info(p)').all().find((c) => c.name === 'founder');
  assert.ok(col, 'founder column exists');
  assert.equal(col.notnull, 1);
  assert.equal(String(col.dflt_value), '0');
  const after = all(s);
  assert.deepEqual(totals(after), totals(before), 'dug, kills, nests, saves, name, char, seen are byte-for-byte the same');
  assert.equal(after.length, before.length);
});

test('founder is set for every dug>0 row at first construct, and only those', () => {
  const s = preR0Shard();
  open(s);
  const f = Object.fromEntries(all(s).map((r) => [r.code, r.founder]));
  assert.deepEqual(f, { AAAAAAAA: 1, AABBBBBB: 1, AACCCCCC: 0, AADDDDDD: 1 });
  const meta = s.db.prepare("SELECT v FROM meta WHERE k = 'founders'").all();
  assert.equal(meta.length, 1);
  assert.ok(Number(meta[0].v) > 1.7e12, 'records when the snapshot ran');
});

test('runs once: later diggers, and the never-dug player who digs later, are not founders after any restart', () => {
  const s = preR0Shard();
  const a = open(s);
  const at = s.db.prepare("SELECT v FROM meta WHERE k = 'founders'").get().v;
  const got = a.add('AAEEEEEE', 50, 'Male_Adult_01', 'New Here', [1, 0, 0]);   // a brand-new player after R0
  assert.equal(got.dug, 50);
  a.add('AACCCCCC', 10, 'Male_Adult_01', 'Lurker 1', [0, 0, 0]);               // the lurker digs after R0
  a.add('AAAAAAAA', 5, 'Male_Adult_01', 'Tired Voter 42', [0, 0, 0]);          // a founder keeps digging
  for (let i = 0; i < 3; i++) open(s);                                          // the shard restarts (deploys, eviction)
  const rows = Object.fromEntries(all(s).map((r) => [r.code, r]));
  assert.equal(rows.AAEEEEEE.founder, 0);
  assert.equal(rows.AACCCCCC.founder, 0);
  assert.equal(rows.AAAAAAAA.founder, 1);
  assert.equal(rows.AAAAAAAA.dug, 1239.5, 'add() still adds to the old total');
  assert.equal(rows.AADDDDDD.dug, 98765432.125);
  assert.equal(s.db.prepare("SELECT v FROM meta WHERE k = 'founders'").get().v, at, 'the snapshot time is not rewritten');
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM meta').get().n, 1);
});

test('a shard first created after R0 has no founders, even once it has diggers and restarts', () => {
  const s = sqlStore();
  const a = open(s);
  a.add('ZZAAAAAA', 12, 'Male_Adult_01', 'Late', [0, 0, 0]);
  open(s);
  assert.equal(all(s)[0].founder, 0);
  assert.equal(all(s)[0].dug, 12);
});

test('the existing calls are unchanged: load() and count() answer as before', () => {
  const s = preR0Shard(), a = open(s);
  // R1 (S4) adds inv/pc/blk and new columns to load(); the six R0 fields keep their values.
  const r = a.load('AAAAAAAA');
  const six = ({ dug, char, name, kills, nests, saves }) => ({ dug, char, name, kills, nests, saves });
  assert.deepEqual(six(r), { dug: 1234.5, char: 'Male_Adult_01', name: 'Tired Voter 42', kills: 3, nests: 1, saves: 0 });
  assert.equal(a.load('nobody'), null);
  assert.deepEqual(a.count(), { codes: 4, digging: 2 });
});
