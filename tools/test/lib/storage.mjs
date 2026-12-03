// A stand-in for a Durable Object's key-value `ctx.storage` (BUILD-SPEC V10), backed by a Map, so worker logic that
// takes `storage` as an argument can be unit-tested in plain Node.
//
//   import { makeStorage } from './lib/storage.mjs';
//   const storage = makeStorage();              // or makeStorage({ sql: true }) to get storage.sql as well
//   await storage.put({ a: 1, b: 2 });
//   await storage.get('a');                     // 1
//   await storage.list({ prefix: 'p:' });       // Map, keys in order
//
// What it copies from the real thing:
// - get(key) / get([keys]) -> value / Map (missing keys left out); put(key, value) / put({...}); delete(key) -> bool /
//   delete([keys]) -> count; list({prefix, start, startAfter, end, reverse, limit}) -> Map sorted by key;
//   deleteAll(); getAlarm / setAlarm / deleteAlarm; sync().
// - **More than 128 keys in one get, put or delete throws**, before anything is written, as Cloudflare does.
// - A multi-key put or delete is all or nothing (it is checked fully before any key changes).
// - Values are structured-cloned in and out, so changing an object after put() does not change what is stored.
// - Keys must be strings; a value of undefined throws.
// Extras for tests: `storage.ops` logs every call as [op, keys]; `storage.data` is the Map underneath;
// `storage.failNext(op)` makes the next call of that op throw (to test retry paths).
import { makeSql, transactionSync } from './sqlite.mjs';

export const MAX_KEYS = 128;

export function makeStorage(opts = {}) {
  const data = new Map();
  const ops = [];
  const fail = new Set();
  let alarm = null;
  const check = (op, keys) => {
    if (fail.has(op)) { fail.delete(op); throw new Error(`storage.${op}: injected failure`); }
    if (keys.length > MAX_KEYS) throw new RangeError(`storage.${op}: ${keys.length} keys in one call; the limit is ${MAX_KEYS}`);
    for (const k of keys) if (typeof k !== 'string') throw new TypeError(`storage.${op}: keys must be strings`);
  };
  const storage = {
    data, ops,
    failNext(op) { fail.add(op); },
    async get(k) {
      const keys = Array.isArray(k) ? k : [k];
      check('get', keys); ops.push(['get', keys]);
      if (!Array.isArray(k)) return data.has(k) ? structuredClone(data.get(k)) : undefined;
      const m = new Map();
      for (const key of [...new Set(keys)].sort()) if (data.has(key)) m.set(key, structuredClone(data.get(key)));
      return m;
    },
    async put(k, v) {
      const entries = typeof k === 'string' ? [[k, v]] : Object.entries(k ?? {});
      check('put', entries.map(([key]) => key));
      for (const [key, val] of entries) if (val === undefined) throw new TypeError(`storage.put: value for ${key} is undefined`);
      const cloned = entries.map(([key, val]) => [key, structuredClone(val)]);   // clone all first: a value that cannot be cloned writes nothing
      ops.push(['put', cloned.map(([key]) => key)]);
      for (const [key, val] of cloned) data.set(key, val);
    },
    async delete(k) {
      const keys = Array.isArray(k) ? k : [k];
      check('delete', keys); ops.push(['delete', keys]);
      let n = 0;
      for (const key of keys) if (data.delete(key)) n++;
      return Array.isArray(k) ? n : n > 0;
    },
    async list(o = {}) {
      check('list', []); ops.push(['list', [o.prefix ?? '']]);
      let keys = [...data.keys()].sort();
      if (o.prefix != null) keys = keys.filter((key) => key.startsWith(o.prefix));
      if (o.start != null) keys = keys.filter((key) => key >= o.start);
      if (o.startAfter != null) keys = keys.filter((key) => key > o.startAfter);
      if (o.end != null) keys = keys.filter((key) => key < o.end);
      if (o.reverse) keys.reverse();
      if (o.limit != null) keys = keys.slice(0, o.limit);
      return new Map(keys.map((key) => [key, structuredClone(data.get(key))]));
    },
    async deleteAll() { ops.push(['deleteAll', []]); data.clear(); alarm = null; },
    async getAlarm() { return alarm; },
    async setAlarm(t) { alarm = t instanceof Date ? t.getTime() : t; ops.push(['setAlarm', [String(alarm)]]); },
    async deleteAlarm() { alarm = null; },
    async sync() {},
  };
  if (opts.sql) {
    storage.sql = opts.sql === true ? makeSql() : opts.sql;
    storage.transactionSync = (fn) => transactionSync(storage.sql, fn);
  }
  return storage;
}

// A minimal `ctx` for code written as `(ctx, env)`: storage plus blockConcurrencyWhile and waitUntil.
export function makeCtx(opts = {}) {
  const storage = makeStorage({ sql: true, ...opts });
  return {
    storage,
    id: { toString: () => opts.id ?? 'test-id', name: opts.id },
    blockConcurrencyWhile: async (fn) => fn(),
    waitUntil: () => {},
  };
}
