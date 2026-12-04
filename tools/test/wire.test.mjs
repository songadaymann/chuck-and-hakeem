// F0: the wire lock. Every pile's wire number is permanent: shared/wire-lock.json is append-only and must match
// shared/piles.js; persons stay below EVENT_W0; nothing is reused (BUILD-SPEC §2.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PILES, SITES, EVENT_W0, NONE_W, siteById } from '../../shared/piles.js';
import { CFG } from '../../shared/config.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const LOCK_PATH = 'shared/wire-lock.json';
const lock = JSON.parse(readFileSync(ROOT + LOCK_PATH, 'utf8'));
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

test('wire ids are unique, legacy 0/1 archived, persons below 32768', () => {
  const ws = PILES.map((p) => p.w), ids = PILES.map((p) => p.id);
  assert.equal(new Set(ws).size, ws.length, 'no w reused');
  assert.equal(new Set(ids).size, ids.length, 'no id reused');
  for (const p of PILES) {
    assert.ok(Number.isInteger(p.w) && p.w >= 0 && p.w < NONE_W, `${p.id} w`);
    if (p.kind === 'person') assert.ok(p.w < EVENT_W0, `${p.id}: person w ${p.w} must be < ${EVENT_W0}`);
    assert.ok(siteById.has(p.site), `${p.id} site ${p.site}`);
    for (const l of p.lobbies || []) assert.ok(CFG.lobbies.some((x) => x.id === l), `${p.id} lobby ${l}`);
  }
  for (const [w, legacy] of [[0, CFG.giants[0]], [1, CFG.giants[1]]]) {
    const p = PILES.find((x) => x.w === w);
    assert.ok(p, `w ${w} exists`);
    assert.equal(p.archived, true, `w ${w} archived`);
    assert.equal(p.site, 'capitol');
    assert.deepEqual([p.legacy.x, p.legacy.z, p.legacy.seed], [legacy.x, legacy.z, w + 1]);
  }
  // person piles take w in append order from 2, with no gaps
  const persons = PILES.filter((p) => p.kind === 'person').map((p) => p.w).sort((a, b) => a - b);
  persons.forEach((w, i) => assert.equal(w, i));
  assert.equal(EVENT_W0, 32768); assert.equal(NONE_W, 0xffff);
});

test('wire-lock.json matches piles.js exactly', () => {
  assert.deepEqual(lock, Object.fromEntries(PILES.map((p) => [p.id, p.w])));
  assert.equal(new Set(Object.values(lock)).size, Object.keys(lock).length);
});

test('wire-lock.json is append-only against the merge base with origin/main', () => {
  let base;
  try { base = git('merge-base', 'HEAD', 'origin/main'); } catch (e) { base = null; }
  if (!base) { console.log('# no origin/main merge base here: append-only check skipped'); return; }
  let old = null;
  try { old = JSON.parse(git('show', `${base}:${LOCK_PATH}`)); } catch (e) { old = null; }
  if (old === null) {
    // tolerated only when wire-lock.json is itself new in this branch (not in the base at all)
    let inBase = true;
    try { git('cat-file', '-e', `${base}:${LOCK_PATH}`); } catch (e) { inBase = false; }
    assert.equal(inBase, false, 'wire-lock.json exists at the merge base but could not be read');
    return;
  }
  for (const [id, w] of Object.entries(old)) assert.equal(lock[id], w, `${id} moved from w ${w}`);
  const oldW = new Set(Object.values(old));
  for (const [id, w] of Object.entries(lock)) if (!(id in old)) assert.ok(!oldW.has(w), `${id} reuses w ${w}`);
});

test('sites: unique ids and wire numbers, radius <= 330, capitol is the hub with the two floor slots', () => {
  assert.equal(new Set(SITES.map((s) => s.id)).size, SITES.length);
  SITES.forEach((s, i) => assert.equal(s.n, i));
  for (const s of SITES) {
    assert.ok(s.radius <= 330, s.id);
    if (s.mounds !== 'legacy') { assert.ok(s.mounds.length <= 18); for (const [x, z] of s.mounds) assert.ok(Math.hypot(x, z) < s.radius); }
  }
  const hub = SITES[0];
  assert.equal(hub.id, 'capitol'); assert.equal(hub.hub, true);
  assert.deepEqual(hub.slots.map((s) => [s.id, s.x, s.z]), [['senate-floor', -50, 10], ['house-floor', 50, 10]]);
  assert.deepEqual(SITES.slice(1).map((s) => s.id), ['ny', 'oh', 'pa', 'nv', 'az', 'ct', 'hi']);
  // one senator per home site; Brown was left out by the owner on 2026-12-03; Ohio stays sealed
  for (const s of SITES.slice(1)) assert.equal(PILES.filter((p) => p.site === s.id).length, 1, s.id);
  assert.equal(PILES.find((p) => p.id === 'brown-oh').confirm, true);
});
