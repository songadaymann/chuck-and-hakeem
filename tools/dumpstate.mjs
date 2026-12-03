#!/usr/bin/env node
// Dump a local Durable Object's stored state from a `wrangler dev --persist-to <dir>` directory, read-only (BUILD-SPEC
// §3 S1 Accept 2: the migration rehearsal; C1: `--shard`). Nothing here talks to Cloudflare or writes to the store.
//
//   node tools/dumpstate.mjs <persist dir> [--out v1.json]            the World (world:launch): every key
//   node tools/dumpstate.mjs <persist dir> --check-v1                  ...and assert t0/t1 are dug (non-zero, not h0)
//   node tools/dumpstate.mjs <persist dir> --compare v1.json [--keys t0,t1,over,left]
//                                                                      assert those keys are byte-identical to an older dump
//   node tools/dumpstate.mjs <persist dir> --shard <code>              a player's row (and pc/inv rows) from their Players shard
//   options: --script dig-them-out (the Worker's name), --name world:launch
//
// How: wrangler keeps each object as <dir>/v3/do/<script>-<Class>/<hash>.sqlite, with its name in __miniflare_do_name
// and its key-value storage in _cf_KV (values in V8's serialisation format, which node:v8 reads). A dump records, per
// key, the sha256 of the stored bytes (so "unchanged" is exact) and the value as JSON (ArrayBuffers summarised).
import { DatabaseSync } from 'node:sqlite';
import { deserialize } from 'node:v8';
import { createHash } from 'node:crypto';
import { readdirSync, existsSync, writeFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CFG } from '../shared/config.js';
import { DirtGrid } from '../shared/grid.js';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const flag = (k) => args.includes(k);
const dir = args[0] && !args[0].startsWith('--') ? resolve(args[0]) : null;
if (!dir) { console.error('usage: node tools/dumpstate.mjs <persist dir> [--out f.json] [--check-v1] [--compare f.json --keys a,b] [--shard CODE]'); process.exit(2); }
const SCRIPT = opt('--script', 'dig-them-out');
const sha = (b) => createHash('sha256').update(b).digest('hex');

// The sqlite file of the object of this class with this name.
function objectDb(cls, name) {
  const base = join(dir, 'v3', 'do', `${SCRIPT}-${cls}`);
  if (!existsSync(base)) throw new Error(`no ${cls} objects under ${base}`);
  for (const f of readdirSync(base)) {
    if (!f.endsWith('.sqlite') || f === 'metadata.sqlite') continue;
    const db = new DatabaseSync(join(base, f), { readOnly: true });
    try {
      const n = db.prepare('SELECT name FROM __miniflare_do_name').all()[0]?.name;
      if (n === name) return db;
    } catch (e) { /* not an object file */ }
    db.close();
  }
  return null;
}

function summarise(v) {
  if (v instanceof ArrayBuffer) {
    const f = v.byteLength % 4 === 0 ? new Float32Array(v) : null;
    let nz = 0, sum = 0;
    if (f) for (const x of f) { if (x !== 0) nz++; sum += x; }
    return { arrayBuffer: v.byteLength, nonzero: nz, sum: Math.round(sum * 1000) / 1000 };
  }
  if (ArrayBuffer.isView(v)) return { view: v.constructor.name, length: v.length };
  return v;
}

export function dumpKv(db) {
  const out = {};
  for (const r of db.prepare('SELECT key, value FROM _cf_KV ORDER BY key').all()) {
    const raw = Buffer.from(r.value);
    let value;
    try { value = summarise(deserialize(raw)); } catch (e) { value = { undecodable: e.message }; }
    out[r.key] = { sha256: sha(raw), bytes: raw.length, value };
  }
  return out;
}

const fail = (m) => { console.error('FAIL ' + m); process.exitCode = 1; };

if (opt('--shard')) {
  const code = opt('--shard'), name = 'launch:' + code.slice(0, 2);
  const db = objectDb('Players', name);
  if (!db) { console.error(`no Players shard ${name}`); process.exit(1); }
  const q = (sql) => { try { return db.prepare(sql).all(code); } catch (e) { return { error: e.message }; } };
  console.log(JSON.stringify({ shard: name, p: q('SELECT * FROM p WHERE code = ?'), pc: q('SELECT * FROM pc WHERE code = ?'), inv: q('SELECT * FROM inv WHERE code = ?') }, null, 1));
  process.exit(0);
}

const name = opt('--name', 'world:launch');
const db = objectDb('World', name);
if (!db) { console.error(`no World object named ${name} under ${dir}`); process.exit(1); }
const dump = { at: new Date().toISOString(), dir, name, keys: dumpKv(db) };
if (opt('--out')) writeFileSync(opt('--out'), JSON.stringify(dump, null, 1));

if (flag('--check-v1')) {
  for (const i of [0, 1]) {
    const k = dump.keys['t' + i];
    if (!k || !k.value?.arrayBuffer) { fail(`t${i} missing`); continue; }
    const g = new DirtGrid(CFG.giants[i], i + 1);
    const fresh = Buffer.from(Float32Array.from(g.h0, (v, j) => v - g.floor[j]).buffer);
    if (!(k.value.nonzero > 0)) fail(`t${i} is all zero`);
    else if (sha(fresh) === k.sha256) fail(`t${i} equals a fresh h0 (nothing was dug)`);
    else console.log(`ok t${i}: ${k.value.nonzero} cells of dirt, dug (differs from a fresh h0)`);
  }
}
if (opt('--compare')) {
  const old = JSON.parse(readFileSync(opt('--compare'), 'utf8'));
  const keys = (opt('--keys') || 't0,t1,over,left').split(',');
  for (const k of keys) {
    const a = old.keys[k]?.sha256, b = dump.keys[k]?.sha256;
    if (!a || !b) fail(`${k}: missing (${a ? 'now' : 'before'})`);
    else if (a !== b) fail(`${k}: bytes changed`);
    else console.log(`ok ${k}: bytes unchanged (${dump.keys[k].bytes} B)`);
  }
}
if (!opt('--out') && !flag('--check-v1') && !opt('--compare')) console.log(JSON.stringify(dump, null, 1));
else console.log(`${Object.keys(dump.keys).length} keys: ${Object.keys(dump.keys).join(' ')}`);
