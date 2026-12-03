import * as THREE from 'three';
import { CFG } from './config.js';
import { ps1ify, noiseTex } from './ps1.js';
import { DirtGrid } from '../shared/grid.js';

const D = CFG.dirt, F = CFG.feel;
let dirtTex = null;

// How long a cell we dug ourselves keeps our own (lower) height before the server's word on it wins. Covers one send
// (net.sendMs), one room-to-World sync (net.syncMs) and the trip back, with room to spare.
export const HOLD = (CFG.net.sendMs + CFG.net.syncMs) / 1000 + 1.5;
const SETTLE_EVERY = 0.25;   // seconds between two passes that pull the drawn pile back to the server's

// The browser's view of a pile: the shared grid plus the mesh you see and walk on.
//
// Online, the server's copy is the truth. `srv` holds the height of every cell as the server last said (whole-pile
// frames 11 and 13 set every cell, frame 12 the cells it lists). A bite of ours lowers `h` at once, so digging feels
// immediate, and marks its cells; once a cell has gone HOLD seconds without a bite of ours and is still lower than
// the server says, it is put back to the server's height (the difference becomes a dent that slumps away, so nothing
// pops). So the pile you see, and its progress, can only run ahead of the server for a moment, whatever the pace:
// quota piles, a resting layer, a layer gate, or a tool the browser's sum gets wrong. Under ?solo (no server) there is
// no `srv` and the browser's own pile is the truth, as before.
//
// dir 'bury' (BUILD-SPEC §2.2): the server's pile is the same; only what is drawn and walked on is turned over. Every
// cubic metre dug off the server's pile is a cubic metre heaped onto the prop: drawn thickness = h0 - h.
export class DirtField extends DirtGrid {
  constructor(giant, seed) {
    super(giant, seed);
    const n = this.n, g = this.geo;
    this.bury = giant?.dir === 'bury';
    // the sheet is the pile's own size (64 L), its texture repeating every 4 m whatever the L
    const geo = new THREE.PlaneGeometry(this.size, this.size, n - 1, n - 1);
    geo.rotateX(-Math.PI / 2);
    geo.translate(g.x, 0, g.z);
    const uv = geo.attributes.uv, rep = 16 * this.L;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * rep, uv.getY(k) * rep);
    dirtTex ||= noiseTex([112, 84, 54], 0.35, 1, 9);
    dirtTex.wrapS = dirtTex.wrapT = THREE.RepeatWrapping;
    // dent: how far each cell is scooped out for show (see CFG.feel); freshly dug dirt is drawn darker
    this.dent = new Float32Array(n * n); this.dented = false; this.rest = 0; this.slumpT = 0;
    // the server's heights (null until its first whole-pile frame), and when we last bit each cell (our clock)
    this.srv = null; this.pend = new Float32Array(n * n).fill(-1e9); this.clock = 0; this.settleT = 0;
    this.follow = true;   // false: never pulled back to the server (a film rig that digs for show only)
    this.srvLeft = 0; this.srvDirty = true;   // what the server's pile has left (m³), worked out again when `srv` changes
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * n * 3).fill(1), 3));
    this.mesh = new THREE.Mesh(geo, ps1ify(new THREE.MeshLambertMaterial({ map: dirtTex, vertexColors: true })));
    this.mesh.frustumCulled = false;
    this.stale = false;
    this.refresh();
  }

  // What counts. Online (following the server), progress and `done` are the server's pile, not the drawn one: the drawn
  // pile runs ahead of the server by our latest bites and can be pulled back (settle), and a count that went back down
  // would fire the same milestone, or "IS OUT", again and again. The server's pile only goes back up for a dirt bomb,
  // as before. Mid-swell, and under ?solo or `follow = false`, it is the drawn pile, as before.
  get progress() {
    if (!this.srv || !this.follow || this.grow) return super.progress;
    if (this.srvDirty) {
      const s = this.srv, fl = this.floor; let v = 0;
      for (let k = 0; k < s.length; k++) v += s[k] - fl[k];
      this.srvLeft = v * this.cell * this.cell; this.srvDirty = false;
    }
    return 1 - this.srvLeft / this.total;
  }
  get done() { return this.progress >= D.doneAt; }

  dig(x, z, r, depth, touched) {
    const pend = this.pend, now = this.clock;
    const removed = super.dig(x, z, r, depth, (k) => { pend[k] = now; if (touched) touched(k); });
    if (removed > 0) this.stale = true;
    return removed;
  }

  // Thickness of dirt drawn at a cell: what is left (dig), or what has been heaped on so far (bury).
  thick(k) { return this.bury ? Math.max(0, this.h0[k] - this.h[k]) : this.h[k] - this.floor[k]; }
  top(k) {
    if (this.bury) return this.floor[k] + this.thick(k);
    const t = this.h[k] - this.floor[k];
    return Math.max(this.floor[k] + Math.min(t, 0.1), this.h[k] - this.dent[k]);
  }
  // The surface you see and stand on (shared/grid.js, with bury turned over).
  heightAt(x, z) {
    if (!this.bury) return super.heightAt(x, z);
    const fx = (x - this.x0) / this.cell, fz = (z - this.z0) / this.cell, n = this.n;
    const i = Math.max(0, Math.min(n - 2, Math.floor(fx))), j = Math.max(0, Math.min(n - 2, Math.floor(fz)));
    const u = Math.max(0, Math.min(1, fx - i)), v = Math.max(0, Math.min(1, fz - j)), k = j * n + i;
    const f = this.floorAt(x, z), c = (q) => (this.thick(q) > 0.05 ? this.top(q) : f);
    return Math.max(f, (c(k) * (1 - u) + c(k + 1) * u) * (1 - v) + (c(k + n) * (1 - u) + c(k + n + 1) * u) * v);
  }

  // A hole for show: the part of a bite the shared pile did not take. It never reaches the floor and never counts.
  scuff(x, z, r, depth) {
    if (this.bury) return;   // a heap that is growing has nothing to scoop
    const n = this.n, c = this.cell;
    const i0 = Math.max(1, Math.floor((x - r - this.x0) / c)), i1 = Math.min(n - 2, Math.ceil((x + r - this.x0) / c));
    const j0 = Math.max(1, Math.floor((z - r - this.z0) / c)), j1 = Math.min(n - 2, Math.ceil((z + r - this.z0) / c));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = Math.hypot(this.x0 + i * c - x, this.z0 + j * c - z);
      if (d >= r) continue;
      const k = j * n + i, most = Math.min(F.dentMax, this.h[k] - this.floor[k] - 0.15);
      if (most > this.dent[k]) { this.dent[k] = Math.min(most, this.dent[k] + depth * (1 - (d / r) ** 2)); this.dented = this.stale = true; }
    }
    this.rest = 0;
  }
  // The dents slump back once nobody has dug here for a moment.
  slump(dt) {
    if (!this.dented || (this.rest += dt) < F.slumpAfter || (this.slumpT += dt) < 0.05) return;
    const k = Math.exp(-this.slumpT / F.slump * 4.6), drop = this.slumpT * 0.02; let any = false;   // 4.6 = ln(100): 1% left after `slump` seconds
    this.slumpT = 0;
    for (let i = 0; i < this.dent.length; i++) if (this.dent[i] > 0) { const v = this.dent[i] * k - drop; this.dent[i] = v > 0 ? v : 0; any ||= v > 0; }
    this.dented = any; this.stale = true;
  }

  // Put a cell back up to the server's height. What we had dug past it becomes a dent (so the sheet eases back up
  // rather than jumping), never deeper than a dent can be.
  raise(k, to) {
    const d = to - this.h[k];
    if (!(d > 0)) return false;
    if (!this.bury) { const dent = Math.min(F.dentMax, this.dent[k] + d, Math.max(0, to - this.floor[k] - 0.15)); if (dent > this.dent[k]) { this.dent[k] = dent; this.dented = true; } }
    this.h[k] = to;
    return true;
  }
  // Every frame (pileset.update): our own bites older than HOLD give way to the server's heights.
  settle(dt) {
    this.clock += dt;
    if (!this.srv || !this.follow || this.grow || (this.settleT += dt) < SETTLE_EVERY) return false;
    this.settleT = 0;
    const s = this.srv, h = this.h, pend = this.pend, old = this.clock - HOLD;
    let changed = false;
    for (let k = 0; k < h.length; k++) if (h[k] < s[k] - 0.004 && pend[k] < old && this.raise(k, s[k])) changed = true;
    if (changed) { this.recount(); this.stale = true; }
    return changed;
  }
  // How far the drawn pile is ahead of the server's, in cubic metres (0 under ?solo). For tests and the perf overlay.
  ahead() {
    if (!this.srv) return 0;
    let v = 0;
    for (let k = 0; k < this.h.length; k++) if (this.h[k] < this.srv[k]) v += this.srv[k] - this.h[k];
    return v * this.cell * this.cell;
  }

  // The server's word on one cell. A cell we bit in the last HOLD seconds keeps the lower of the two (the server may
  // not have our bite yet); any other cell takes the server's height, up or down.
  take(k, cm) {
    const v = this.floor[k] + cm / 100;
    if (this.srv[k] !== v) { this.srv[k] = v; this.srvDirty = true; }
    if (v < this.h[k] - 0.004) { this.h[k] = v; return true; }
    if (this.follow && v > this.h[k] + 0.004 && this.pend[k] < this.clock - HOLD) return this.raise(k, v);
    return false;
  }
  // Server data: a list of changed cells (frame 12).
  applyCells(pairs) {
    if (this.grow) {   // mid-swell: aim at the server's heights instead
      const to = this.grow.to;
      for (let i = 0; i < pairs.length; i += 2) { const k = pairs[i]; if (k >= to.length) continue; to[k] = Math.min(to[k], this.floor[k] + pairs[i + 1] / 100); if (this.srv) { this.srv[k] = to[k]; this.srvDirty = true; } }
      return;
    }
    let changed = false;
    if (!this.srv) { for (let i = 0; i < pairs.length; i += 2) if (pairs[i] < this.h.length && this.mergeCm(pairs[i], pairs[i + 1])) changed = true; }
    else for (let i = 0; i < pairs.length; i += 2) if (pairs[i] < this.h.length && this.take(pairs[i], pairs[i + 1])) changed = true;
    if (changed) { this.recount(); this.stale = true; }
  }
  // A whole pile. From the server (frame 11) it becomes the truth; `server: false` (a practice pile saved in this
  // browser) only merges, lower wins.
  applySnapshot(cm, server = true) {
    let changed = false;
    if (server) {
      if (!this.srv) { this.srv = Float64Array.from(this.h0); this.srvDirty = true; }
      for (let k = 0; k < cm.length && k < this.h.length; k++) if (this.take(k, cm[k])) changed = true;
    } else for (let k = 0; k < cm.length && k < this.h.length; k++) if (this.mergeCm(k, cm[k])) changed = true;
    if (changed) { this.recount(); this.stale = true; }
  }

  reset() { this.grow = null; this.resetHeights(); this.dent.fill(0); this.dented = false; this.srv = null; this.srvDirty = true; this.pend.fill(-1e9); this.stale = true; }

  // A dirt bomb landed: the server's whole pile replaces ours (it is higher now, so it cannot be merged). It swells up
  // over `secs` rather than popping, with a wobble on the way, like a soufflé that has been lobbied.
  regrow(cm, secs = 2.6) {
    const to = new Float64Array(this.h.length);
    for (let k = 0; k < to.length; k++) to[k] = this.floor[k] + (k < cm.length ? cm[k] : 0) / 100;
    this.grow = { from: Float64Array.from(this.h), to, t: 0, secs };
    if (this.srv) { this.srv = to; this.srvDirty = true; }   // online: this is the server's pile now (a practice bomb under ?solo has no server)
    this.dent.fill(0); this.dented = false;
  }
  growStep(dt) {
    const gr = this.grow;
    if (!gr) return;
    const x = Math.min(1, (gr.t += dt) / gr.secs), u = 1 - (1 - x) ** 3 + 0.14 * Math.sin(x * Math.PI * 3) * (1 - x);
    for (let k = 0; k < this.h.length; k++) this.h[k] = Math.min(this.h0[k], Math.max(this.floor[k], gr.from[k] + (gr.to[k] - gr.from[k]) * u));   // the wobble never pokes above the untouched pile
    if (x >= 1) { this.h.set(gr.to); this.grow = null; if (this.srv && this.srv !== gr.to) this.srv.set(gr.to); this.srvDirty = true; }
    this.recount(); this.stale = true;
  }

  // Rebuild the visible sheet at most once a frame, however many digs landed.
  refreshIfStale() { if (this.stale) { this.stale = false; this.refresh(); } }
  refresh() {
    const p = this.mesh.geometry.attributes.position;
    // where no dirt is left (or none heaped yet), tuck the sheet just under whatever it was covering
    const col = this.mesh.geometry.attributes.color;
    for (let k = 0; k < this.h.length; k++) {
      p.setY(k, this.thick(k) < 0.05 ? this.floor[k] - 0.4 : this.top(k));
      const v = 1 - (1 - F.fresh) * Math.min(1, this.dent[k] / 1.2); col.setXYZ(k, v, v, v);
    }
    p.needsUpdate = col.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }

  save() { return Array.from(this.toCm()); }
  restore(a) { if (Array.isArray(a) && a.length === this.h.length) this.applySnapshot(a, false); }
}
