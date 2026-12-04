// Room v2: the room's copy of the piles at its site, for people who join, and the binary frames that keep browsers'
// copies in step (BUILD-SPEC §2.6). No `cloudflare:` import (V10).
//
// Frames (Uint16, keyed by the pile's permanent wire number w; kinds 1-3 and w 0/1 are never sent again):
//   [11, w, gen, ...every cell]   a whole pile (on join, or a pile this room has just been told of)
//   [12, w, cell, cm, cell, cm…]  cells that went down: browsers keep the lower of the two
//   [13, w, gen, ...every cell]   a pile whose dirt went back UP (bomb, delivery): browsers replace, never merge
import { DirtGrid } from '../../shared/grid.js';
import { FRAME, ST, NONE_W } from '../../shared/proto.js';

// Piles that travel as frames: real (w >= 2) and not archived. The legacy pair (w 0/1) and archived event piles are
// only ever described by their def.
export const framed = (d) => !!d && Number.isInteger(d.w) && d.w >= 2 && d.w < NONE_W && d.st !== ST.archived;

// The World may send per-pile data as [[w, x], ...] or as { w: x }; both become a Map w -> x.
export function byW(v) {
  const m = new Map();
  if (Array.isArray(v)) { for (const e of v) if (Array.isArray(e) && Number.isInteger(e[0])) m.set(e[0], e[1]); }
  else if (v && typeof v === 'object') for (const k of Object.keys(v)) { const w = Number(k); if (Number.isInteger(w)) m.set(w, v[k]); }
  return m;
}

const frame = (kind, w, gen, cm) => { const f = new Uint16Array(cm.length + 3); f[0] = kind; f[1] = w; f[2] = gen; f.set(cm, 3); return f.buffer; };

export class Mirror {
  constructor() { this.piles = new Map(); }   // w -> { def, cm: Uint16Array, fresh: Uint16Array, gen: number|null }

  // Take the site's defs. A pile already mirrored with the same geometry keeps its copy; a new one starts untouched.
  // Returns the wire numbers that are new here (their browsers need a whole frame).
  setDefs(defs) {
    const next = new Map(), added = [];
    for (const d of defs || []) {
      if (!framed(d)) continue;
      const old = this.piles.get(d.w);
      if (old && old.def.L === d.L && old.def.cells === d.cells && old.def.x === d.x && old.def.z === d.z && old.def.facing === d.facing && old.def.seed === d.seed) { old.def = d; next.set(d.w, old); continue; }
      const fresh = new DirtGrid(d).toCm();
      next.set(d.w, { def: d, fresh, cm: fresh.slice(), gen: null });
      added.push(d.w);
    }
    this.piles = next;
    return added;
  }

  has(w) { return this.piles.has(w); }
  // Whole frames of every pile (kind 11), for one socket joining.
  joinFrames() { return [...this.piles].map(([w, p]) => frame(FRAME.full, w, p.gen ?? 0, p.cm)); }
  fullFrame(w) { const p = this.piles.get(w); return p ? frame(FRAME.full, w, p.gen ?? 0, p.cm) : null; }
  // What we hold, for World.heal after it restarted: [[w, gen, cm]], only piles whose generation we know.
  healRows() { return [...this.piles].filter(([, p]) => p.gen !== null).map(([w, p]) => [w, p.gen, p.cm]); }
  gens() { return [...this.piles].filter(([, p]) => p.gen !== null).map(([w, p]) => [w, p.gen]); }

  // Piles the World has refilled since our copy (its generation moved on). Only once we know a generation at all.
  regrown(gen) {
    const g = byW(gen), out = new Set();
    for (const [w, p] of this.piles) if (p.gen !== null && g.has(w) && g.get(w) !== p.gen) out.add(w);
    return out;
  }

  // Apply a reply's cells. `regrown`: piles to rebuild from untouched + these cells (the reply must then hold every
  // changed cell, i.e. it answered since = 0). Returns the frames to send everyone, in order.
  apply(cells, gen, regrown = new Set(), skip = new Set()) {
    const c = byW(cells), g = byW(gen), out = [];
    for (const [w, p] of this.piles) {
      const pairs = c.get(w) || [], gw = g.has(w) && Number.isInteger(g.get(w)) ? g.get(w) : p.gen;
      if (regrown.has(w)) {
        const cm = p.cm = p.fresh.slice();
        for (let j = 0; j + 1 < pairs.length; j += 2) if (pairs[j] < cm.length) cm[pairs[j]] = pairs[j + 1];
        p.gen = gw ?? 0;
        if (!skip.has(w)) out.push(frame(FRAME.regrow, w, p.gen, cm));
        continue;
      }
      p.gen = gw ?? p.gen;
      if (!pairs.length) continue;
      const keep = [];
      for (let j = 0; j + 1 < pairs.length; j += 2) {
        const k = pairs[j];
        if (k >= p.cm.length) continue;
        p.cm[k] = Math.min(p.cm[k], pairs[j + 1]);
        keep.push(k, pairs[j + 1]);
      }
      if (!keep.length || skip.has(w)) continue;
      const f = new Uint16Array(keep.length + 2); f[0] = FRAME.cells; f[1] = w; f.set(keep, 2);
      out.push(f.buffer);
    }
    return out;
  }
}
