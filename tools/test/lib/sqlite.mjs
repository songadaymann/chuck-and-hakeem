// A stand-in for a Durable Object's `ctx.storage.sql`, on Node's built-in `node:sqlite` (BUILD-SPEC V10), so worker
// logic that takes `sql` as an argument can be unit-tested in plain Node.
//
//   import { makeSql } from './lib/sqlite.mjs';
//   const sql = makeSql();                       // fresh in-memory database
//   sql.exec('CREATE TABLE p (code TEXT PRIMARY KEY, dug REAL)');
//   sql.exec('INSERT INTO p VALUES (?, ?)', 'ABC', 1.5);
//   sql.exec('SELECT * FROM p').toArray();       // [{ code: 'ABC', dug: 1.5 }]
//
// What it copies from the real thing:
// - `exec(query, ...bindings)` returns a cursor: `toArray()`, `one()`, `raw()`, `next()`, iteration, `columnNames`,
//   `rowsRead`, `rowsWritten`. The statement runs at once (as on Cloudflare), not when the cursor is read.
// - Several statements in one query string run in order; the cursor is the last one's. Bindings are only allowed
//   with a single statement.
// - Durable Object SQL has no transactions you open yourself: BEGIN, COMMIT, ROLLBACK, SAVEPOINT and RELEASE throw.
//   (Cloudflare wraps each request in its own implicit transaction; `transactionSync(sql, fn)` below, or
//   `storage.transactionSync(fn)` from storage.mjs, stands in for `ctx.storage.transactionSync`.)
// - Numbers come back as JavaScript numbers (not BigInt) and blobs as ArrayBuffer.
// - A binding of `undefined` throws, a boolean is stored as 1/0, and an ArrayBuffer/typed array as a blob.
import { DatabaseSync } from 'node:sqlite';

const NO_TXN = /^\s*(BEGIN|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE)\b/i;

// Split a query string into statements on top-level semicolons (outside quotes and comments).
export function splitStatements(q) {
  const out = [];
  let cur = '', i = 0;
  while (i < q.length) {
    const ch = q[i], nx = q[i + 1];
    if (ch === "'" || ch === '"' || ch === '`' || ch === '[') {
      const close = ch === '[' ? ']' : ch;
      let j = i + 1;
      for (;;) {
        if (j >= q.length) break;
        if (q[j] === close) { if (close !== ']' && q[j + 1] === close) { j += 2; continue; } break; }
        j++;
      }
      cur += q.slice(i, j + 1); i = j + 1; continue;
    }
    if (ch === '-' && nx === '-') { const j = q.indexOf('\n', i); const e = j < 0 ? q.length : j; cur += q.slice(i, e); i = e; continue; }
    if (ch === '/' && nx === '*') { const j = q.indexOf('*/', i + 2); const e = j < 0 ? q.length : j + 2; cur += q.slice(i, e); i = e; continue; }
    if (ch === ';') { if (cur.trim()) out.push(cur); cur = ''; i++; continue; }
    cur += ch; i++;
  }
  if (cur.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, '').trim()) out.push(cur);
  return out;
}

function bind(v) {
  if (v === undefined) throw new TypeError('sql.exec: a binding is undefined (Durable Object SQL refuses it too)');
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'bigint') return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  return v;
}

function outVal(v) {
  if (typeof v === 'bigint') return Number(v);
  if (v instanceof Uint8Array) return v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength);
  return v;
}

class Cursor {
  constructor(columnNames, rows, rowsRead, rowsWritten) {
    this.columnNames = columnNames;
    this._rows = rows;   // arrays of values
    this._i = 0;
    this.rowsRead = rowsRead;
    this.rowsWritten = rowsWritten;
  }
  _obj(r) { const o = {}; this.columnNames.forEach((c, k) => { o[c] = r[k]; }); return o; }
  next() { return this._i < this._rows.length ? { done: false, value: this._obj(this._rows[this._i++]) } : { done: true, value: undefined }; }
  [Symbol.iterator]() { return this; }
  toArray() { const out = []; for (const r of this) out.push(r); return out; }
  one() {
    const left = this._rows.length - this._i;
    if (left !== 1) throw new Error(left ? 'Expected exactly one result from SQL query, but got multiple.' : 'Expected exactly one result from SQL query, but got no results.');
    return this.next().value;
  }
  *raw() { while (this._i < this._rows.length) yield this._rows[this._i++].slice(); }
}

export function makeSql(db = new DatabaseSync(':memory:')) {
  const run = (q, args) => {
    if (NO_TXN.test(q.replace(/^(\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)*/, ''))) throw new Error('sql.exec: transactions are not allowed here (Durable Object SQL has no BEGIN/COMMIT/SAVEPOINT; use transactionSync)');
    const st = db.prepare(q);
    st.setReadBigInts(true);
    const cols = st.columns().map((c) => c.name);
    const before = db.prepare('SELECT total_changes() AS n').get().n;
    let rows = [];
    if (cols.length) {
      st.setReturnArrays(true);
      rows = st.all(...args.map(bind)).map((r) => r.map(outVal));
    } else st.run(...args.map(bind));
    const written = Number(db.prepare('SELECT total_changes() AS n').get().n - before);
    return new Cursor(cols, rows, rows.length, written);
  };
  const sql = {
    exec(query, ...bindings) {
      if (typeof query !== 'string') throw new TypeError('sql.exec: query must be a string');
      const parts = splitStatements(query);
      if (!parts.length) return new Cursor([], [], 0, 0);
      if (parts.length > 1 && bindings.length) throw new Error('sql.exec: bindings are only supported with a single statement in this adapter');
      let cur;
      for (const p of parts) cur = run(p, parts.length > 1 ? [] : bindings);
      return cur;
    },
    get databaseSize() {
      const pc = Number(db.prepare('PRAGMA page_count').get().page_count), ps = Number(db.prepare('PRAGMA page_size').get().page_size);
      return pc * ps;
    },
    // The adapter's own handle, for tests that want to look underneath.
    db,
  };
  return sql;
}

// Like `ctx.storage.transactionSync(fn)`: everything inside commits together or not at all.
export function transactionSync(sql, fn) {
  const db = sql.db;
  db.exec('SAVEPOINT txn');
  try { const r = fn(); db.exec('RELEASE txn'); return r; } catch (e) { db.exec('ROLLBACK TO txn'); db.exec('RELEASE txn'); throw e; }
}
