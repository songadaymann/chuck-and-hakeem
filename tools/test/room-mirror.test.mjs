// S2: the Room's pile mirror and frames 11-13 (worker/room/mirror.js), and crediting (credit.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DirtGrid } from '../../shared/grid.js';
import { pileById, sizeOf, lOf, gridOf, NONE_W } from '../../shared/piles.js';
import { FRAME, ST } from '../../shared/proto.js';
import { Mirror, byW, framed } from '../../worker/room/mirror.js';
import { hidOf, pcOf, creditOps, unsaved, takeSave, settleSave, topRows, hereRows } from '../../worker/room/credit.js';
import { makePlayer } from '../../worker/room/msgs.js';

export function defOf(id, extra = {}) {
  const r = pileById.get(id), L = lOf(sizeOf(r)), g = gridOf(L);
  return { id, w: r.w, kind: r.kind, site: r.site, slot: 0, name: r.name, x: 0, z: 0, facing: 0, L, cells: g.cells, size: g.size, peak: g.peak, radius: g.radius, seed: r.seed, bust: { ...r.bust, scale: L }, st: ST.open, ...extra };
}
const u16 = (buf) => new Uint16Array(buf);

test('framed: w >= 2, not archived', () => {
  assert.equal(framed({ w: 0 }), false);
  assert.equal(framed({ w: 1 }), false);
  assert.equal(framed(defOf('fetterman-pa')), true);
  assert.equal(framed(defOf('fetterman-pa', { st: ST.archived })), false);
  assert.equal(framed({ w: NONE_W }), false);
});

test('byW reads both shapes', () => {
  assert.deepEqual([...byW([[4, 'a'], [5, 'b']])], [[4, 'a'], [5, 'b']]);
  assert.deepEqual([...byW({ 4: 'a' })], [[4, 'a']]);
  assert.equal(byW(null).size, 0);
});

test('join frames are [11, w, gen, ...every cell] of the untouched pile', () => {
  const d = defOf('fetterman-pa'), m = new Mirror();
  assert.deepEqual(m.setDefs([d, { w: 0, site: 'capitol' }]), [4]);
  const [f] = m.joinFrames(), a = u16(f), want = new DirtGrid(d).toCm();
  assert.equal(a[0], FRAME.full); assert.equal(a[1], 4); assert.equal(a[2], 0);
  assert.equal(a.length, d.cells * d.cells + 3);
  assert.deepEqual([...a.subarray(3)], [...want]);
  // the same def again keeps the copy; a resized one starts fresh
  assert.deepEqual(m.setDefs([d]), []);
  assert.deepEqual(m.setDefs([{ ...d, L: 1, cells: 48 }]), [4]);
});

test('cells merge lower-wins and go out as [12, w, cell, cm, ...]', () => {
  const d = defOf('fetterman-pa'), m = new Mirror();
  m.setDefs([d]);
  const k = 40 * d.cells + 40, was = m.piles.get(4).cm[k];
  const out = m.apply([[4, new Uint16Array([k, 5, 999999 % 65536, 1])]], [[4, 0]]);
  assert.equal(out.length, 1);
  assert.deepEqual([...u16(out[0])], [FRAME.cells, 4, k, 5], 'a cell past the grid is dropped');
  assert.equal(m.piles.get(4).cm[k], 5);
  m.apply({ 4: [k, was] }, { 4: 0 });
  assert.equal(m.piles.get(4).cm[k], 5, 'never back up by merging');
  assert.deepEqual(m.gens(), [[4, 0]]);
});

test('a refilled pile is rebuilt from untouched plus cells and goes out as [13, w, gen, ...every cell]', () => {
  const d = defOf('fetterman-pa'), m = new Mirror();
  m.setDefs([d]);
  const k = 40 * d.cells + 40;
  m.apply([[4, [k, 0]]], [[4, 0]]);
  assert.equal(m.piles.get(4).cm[k], 0);
  const regrown = m.regrown([[4, 1]]);
  assert.deepEqual([...regrown], [4]);
  const j = 30 * d.cells + 30, out = m.apply([[4, [j, 7]]], [[4, 1]], regrown);
  const a = u16(out[0]), fresh = new DirtGrid(d).toCm();
  assert.equal(a[0], FRAME.regrow); assert.equal(a[1], 4); assert.equal(a[2], 1);
  assert.equal(a[3 + k], fresh[k], 'the dug cell is back');
  assert.equal(a[3 + j], 7);
  assert.equal(m.regrown([[4, 1]]).size, 0);
});

test('a pile new to the room: no 12 frame (skipped), then a whole 11 frame', () => {
  const d = defOf('fetterman-pa'), m = new Mirror();
  const added = new Set(m.setDefs([d]));
  const k = 10 * d.cells + 10;
  assert.equal(m.apply([[4, [k, 3]]], [[4, 2]], new Set(), added).length, 0);
  const a = u16(m.fullFrame(4));
  assert.deepEqual([a[0], a[1], a[2], a[3 + k]], [FRAME.full, 4, 2, 3]);
});

test('hid: 10 base32 characters, stable, differs by code', async () => {
  const a = await hidOf('AAAAAAAAAAAA'), b = await hidOf('AAAAAAAAAAAB');
  assert.match(a, /^[a-z2-7]{10}$/);
  assert.equal(a, await hidOf('AAAAAAAAAAAA'));
  assert.notEqual(a, b);
});

test('vw credits the pile; a save carries pc as x; a failed save is undone', async () => {
  const p = makePlayer(1, 'AAAAAAAAAAAA', 'n', 'c', 100, '', 'pa'), q = makePlayer(2, 'BBBBBBBBBBBB', 'n', 'c', 0, '', 'pa');
  p.hid = 'hidp000000';
  q.left = true;
  const list = [[0, 0, 1, 1, p, 0], [0, 0, 1, 1, p, 0], [0, 0, 1, 1, q, 0], [0, 0, 1, 1, p, 0]];
  const gone = creditOps(list, [1.5, 0.5, 2, 0], [4, NONE_W, 4, 4]);
  assert.equal(p.dug, 102); assert.equal(p.pc.get(4), 1.5); assert.equal(p.pcNew.get(4), 1.5);
  assert.deepEqual([...gone], [q], 'left in flight: saved once');
  assert.ok(unsaved(p));
  assert.deepEqual(topRows([p, q]), [[4, 'hidp000000', 'n', 1.5]]);
  assert.deepEqual(topRows([p]), [], 'only once');
  const s = takeSave(p, Date.parse('2027-02-01T15:00:00Z'));
  assert.deepEqual(s.args, ['AAAAAAAAAAAA', 2, 'c', 'n', [0, 0, 0], { pc: [[4, 1.5]], shiftDay: '2027-02-01' }]);
  assert.ok(!unsaved(p));
  s.undo();
  assert.ok(unsaved(p)); assert.equal(p.pcNew.get(4), 1.5); assert.equal(p.saved, 100);
  // nothing v2 to say: the five-argument form R0's Players.add knows
  const r = makePlayer(3, 'CCCCCCCCCCCC', 'n', 'c', 0, '', 'pa'); r.dug = 1; r.day = new Date().toISOString().slice(0, 10);
  assert.equal(takeSave(r).args.length, 5);
});

test('settleSave: another seat saved more; per-pile totals from the shard', () => {
  const p = makePlayer(1, 'A', 'n', 'c', 10, '', 'pa');
  p.pc.set(4, 3);
  assert.equal(settleSave(p, { dug: 15, kills: 2, nests: 0, saves: 0, pc: { 4: 5 } }, 10), true);
  assert.equal(p.dug, 15); assert.equal(p.st[0], 2); assert.equal(p.pc.get(4), 5);
  assert.equal(settleSave(p, 15, 15), false);
  assert.deepEqual([...pcOf([{ w: 4, dug: 2 }, { w: 'x', dug: 1 }])], [[4, 2]]);
  assert.deepEqual([...pcOf([[4, 2], [5, NaN]])], [[4, 2]]);
});

test('here: players standing on each pile', () => {
  const d = defOf('fetterman-pa'), a = makePlayer(1, 'A', 'n', 'c', 0, '', 'pa'), b = makePlayer(2, 'B', 'n', 'c', 0, '', 'pa');
  a.x = 5; a.z = -5; b.x = 0; b.z = 200;
  assert.deepEqual(hereRows([a, b], [d, { w: 0 }]), [[4, 1]]);
});

test('shiftDay rides once a day on a save with digging; undone with a failed save', () => {
  const p = makePlayer(1, 'A', 'n', 'c', 0, '', 'pa'), t0 = Date.parse('2027-02-01T15:00:00Z');
  p.dug = 1;
  const a = takeSave(p, t0);
  assert.equal(a.args[5].shiftDay, '2027-02-01');
  a.undo(); assert.equal(p.day, null);
  takeSave(p, t0); p.dug = 2;
  assert.equal(takeSave(p, t0 + 1000).args.length, 5, 'not again that day');
  p.dug = 3;
  assert.equal(takeSave(p, t0 + 86400000).args[5].shiftDay, '2027-02-02');
  p.st2 = ''; p.xNew.st2 = 'PA';
  assert.equal(takeSave(p, t0 + 86400000).args[5].shiftDay, undefined, 'no digging, no shiftDay');
});

test('settleSave folds the shard inventory totals back (increases still pending are kept on top)', () => {
  const p = makePlayer(1, 'A', 'n', 'c', 10, '', 'pa');
  p.inv = { 'callday:2027-02-01': 1 }; p.invNew.set('callday:2027-02-01', 1); p.inv['callday:2027-02-01'] = 2;
  settleSave(p, { dug: 10, inv: { 'callday:2027-02-01': 2 } }, 10);
  assert.equal(p.inv['callday:2027-02-01'], 3, 'shard 2 + 1 pending');
  settleSave(p, { dug: 10, inv: { 'callday:2027-02-01': 1 } }, 10);
  assert.equal(p.inv['callday:2027-02-01'], 3, 'never down');
});
