// The browser's registry of piles (BUILD-SPEC §2.1, §2.3, §2.6) and the `game.piles` facade.
//
// Pure: no three.js, no DOM, so it can be imported by node scripts and tests. What a pile *looks* like is built by
// src/piles/pileset.js (C2), which the facade calls through `build`; main.js never builds a pile itself.
//
// Where the numbers come from:
//   defs  the server's pile records (hi.piles, §2.3), or src/piles/mock.js under ?solo and before the first hi.
//         Geometry always comes from def.L, never from sizeOf(registry): a written def's L is frozen.
//   rows  the World's per-pile row `pl` (proto.js PL), sent in `hi` and `w`: state, pace, diggers, clock.
//   sites the per-site summary from `hi.sites` / `m.sites`: [id, st, online, nextDueMs, openedAt, done, total].
import { SITES, siteById, pileById } from '../../shared/piles.js';
import { ST, PL } from '../../shared/proto.js';
import { CFG } from '../../shared/config.js';

export const HUB = 'capitol';
export const siteOf = (id) => siteById.get(id) || siteById.get(HUB);
// ?site=<id> picks the site this page shows; anything unknown is the hub. Travel is a page reload (C5).
export function siteFromQuery(q) { const s = String(q.get('site') || '').toLowerCase(); return siteById.has(s) ? s : HUB; }

// The words the add-ons have always used for a pile (game.status): 'buried' can be dug, 'dug' is out, 'lost' is
// settled the other way, 'closed' is not in play here (sealed, draft, scheduled, archived).
// 'out' (he is out in real life) stays diggable, supercharged, until the dirt is gone, as in v1.
export function statusOfSt(st) {
  switch (st) {
    case ST.open: case ST.rest: case ST.final: case ST.changed: case ST.out: return 'buried';
    case ST.dug: case ST.won: return 'dug';
    case ST.in: case ST.lost: case ST.ducked: return 'lost';
    default: return 'closed';
  }
}

// A `pl` row as an object. Unknown or missing fields are left undefined.
export function rowOf(a) {
  if (!Array.isArray(a)) return null;
  const r = {};
  PL.forEach((k, i) => { r[k] = a[i]; });
  r.prog = Number.isFinite(r.prog1e5) ? r.prog1e5 / 1e5 : undefined;
  r.layerProg = Number.isFinite(r.layerProg1e5) ? r.layerProg1e5 / 1e5 : undefined;
  return r;
}

// The legacy pair's v1 ids ('chuck', 'hakeem'), which the add-ons key voices and placards by. Every other pile is
// known by its pile id.
const LEGACY_IDS = CFG.giants.map((g) => g.id);
export const viewIdOf = (def) => (def.legacy && LEGACY_IDS[def.w]) || def.id;

// What a pile's field and giant carry as `giant` / `cfg`: the def itself, plus `pid` (the pile id) and, for the
// legacy pair only, its v1 `id`. x and z are always filled in (from the legacy record or the site slot).
export function viewOf(def) {
  const site = siteOf(def.site), slot = site.slots?.[def.slot ?? 0];
  const x = def.x ?? def.legacy?.x ?? slot?.x ?? 0, z = def.z ?? def.legacy?.z ?? slot?.z ?? 0;
  return { ...def, x, z, id: viewIdOf(def), pid: def.id };
}

// Two def lists describe the same piles if the same wire numbers sit in the same places at the same size.
const shapeKey = (d) => [d.w, d.id, d.site, d.L ?? 1, d.x ?? '', d.z ?? '', d.facing ?? 0, d.seed ?? '', d.bust?.id ?? '', d.prop?.id ?? '', d.dir ?? 'dig'].join(':');

export class Registry {
  constructor(site = HUB) {
    this.site = siteOf(site).id;
    this.defs = new Map();    // w -> def
    this.rows = new Map();    // w -> row (rowOf)
    this.sites = [];          // [[id, st, online, nextDueMs, openedAt, done, total]]
    this.siteRows = [];       // `m.piles`: pl rows for piles at open sites (anywhere), for the atlas and boards
    this.rv = 0;
  }
  get siteDef() { return siteOf(this.site); }
  // Replace every def (a `hi`), or merge some in (`merge`).
  setDefs(list, merge = false) {
    if (!merge) this.defs.clear();
    for (const d of list || []) if (d && Number.isInteger(d.w)) this.defs.set(d.w, d);
  }
  def(w) { return this.defs.get(w) || null; }
  byId(id) { for (const d of this.defs.values()) if (d.id === id) return d; return null; }
  // The registry record a def came from (shared/piles.js), for money, lobbies and the like; null for event piles.
  rec(w) { const d = this.defs.get(w); return d ? pileById.get(d.id) || null : null; }
  // The piles to build on this page: this site's, not archived, in wire order. (The archived pair is drawn by the
  // hub's own art, C3, if at all; a def may set `show: true` to be built anyway.)
  here() {
    return [...this.defs.values()].filter((d) => d.site === this.site && (this.st(d.w) !== ST.archived || d.show)).sort((a, b) => a.w - b.w);
  }
  applyPl(rows) {
    for (const a of rows || []) {
      const r = rowOf(a);
      if (!r || !Number.isInteger(r.w)) continue;
      this.rows.set(r.w, r);
      const d = this.defs.get(r.w);
      if (d && Number.isInteger(r.st)) d.st = r.st;
    }
  }
  row(w) { return this.rows.get(w) || null; }
  // Change some fields of a pile's row (e.g. from /api/status before the socket is open).
  patch(w, fields) {
    const r = this.rows.get(w) || { w };
    Object.assign(r, fields); this.rows.set(w, r);
    const d = this.defs.get(w);
    if (d && Number.isInteger(r.st)) d.st = r.st;
  }
  st(w) { const r = this.rows.get(w); return Number.isInteger(r?.st) ? r.st : this.defs.get(w)?.st ?? ST.sealed; }
  setSites(rows) { if (Array.isArray(rows)) this.sites = rows; }
  siteRow(id) { return this.sites.find((s) => s[0] === id) || null; }
  siteState(id) { return this.siteRow(id)?.[1] ?? (id === HUB ? 'open' : 'sealed'); }
}

// ---- game.piles: the one way main.js and the add-ons reach the piles of this page.
//   list            [{ i, w, id, def, field, giant }] in the order of game.fields / game.giants
//   byW(w), byId(id), indexOf(w), fieldOf(w)
//   at(x, z)        the field under a point, or null (a coarse bucket grid, so it stays cheap with many piles)
//   sync(defs)      new defs from the server: rebuilds through pileset.build only if the piles here changed
// `build(game, defs)` is pileset.build: it returns { fields, giants, ready } index-aligned with defs.
const BUCKET = 32;
export class Piles {
  constructor(game, reg, build) {
    this.game = game; this.reg = reg; this.buildFn = build;
    this.list = []; this.key = null; this.buckets = new Map(); this.ready = Promise.resolve();
  }
  get site() { return this.reg.site; }
  byW(w) { return this.list.find((p) => p.w === w) || null; }
  byId(id) { return this.list.find((p) => p.id === id) || null; }
  indexOf(w) { return this.list.findIndex((p) => p.w === w); }
  fieldOf(w) { return this.byW(w)?.field || null; }
  row(i) { const p = this.list[i]; return p ? this.reg.row(p.w) : null; }
  st(i) { const p = this.list[i]; return p ? this.reg.st(p.w) : ST.sealed; }

  // Build this site's piles from the registry (first time) or again if they changed. Returns true if rebuilt.
  // key starts null, so the first sync always builds and emits `piles`, even for a site with no piles.
  sync(defs) {
    if (defs) this.reg.setDefs(defs);
    const here = this.reg.here(), key = here.map(shapeKey).join('|');
    if (key === this.key && this.list.length === here.length) { for (const p of this.list) p.def = this.reg.def(p.w) || p.def; return false; }
    this.key = key;
    const g = this.game, old = this.list;
    g.bus?.emit('pilesGone', { list: old });
    this.onDispose?.(old);
    const built = this.buildFn(g, here.map(viewOf)), keep = new Map(old.map((p) => [p.key, p]));
    this.list = here.map((def, i) => ({ i, w: def.w, id: def.id, key: shapeKey(def), def, field: built.fields[i], giant: built.giants[i] }));
    // a pile that is still here, the same shape, keeps its dirt and fill generation (no whole-pile frame follows an `r`)
    for (const p of this.list) {
      const o = keep.get(p.key)?.field, f = p.field;
      if (!o || !f || o.h?.length !== f.h?.length) continue;
      f.h.set(o.h); f.gen = o.gen; f.recount?.(); f.shown = o.shown ?? f.progress; f.stale = true;
      if (p.giant && keep.get(p.key).giant) p.giant.was = keep.get(p.key).giant.was;
    }
    g.fields = built.fields; g.giants = built.giants;
    this.ready = built.ready || Promise.resolve();
    this.index();
    g.bus?.emit('piles', { list: this.list, site: this.site });
    return true;
  }

  index() {
    this.buckets.clear();
    for (const p of this.list) {
      const f = p.field; if (!f) continue;
      const b0 = Math.floor(f.x0 / BUCKET), b1 = Math.floor((f.x0 + f.size) / BUCKET), c0 = Math.floor(f.z0 / BUCKET), c1 = Math.floor((f.z0 + f.size) / BUCKET);
      for (let a = b0; a <= b1; a++) for (let c = c0; c <= c1; c++) {
        const k = a * 65536 + c;
        if (!this.buckets.has(k)) this.buckets.set(k, []);
        this.buckets.get(k).push(f);
      }
    }
  }
  at(x, z) {
    const fs = this.buckets.get(Math.floor(x / BUCKET) * 65536 + Math.floor(z / BUCKET));
    if (fs) for (const f of fs) if (f.inside(x, z)) return f;
    return null;
  }
}

export { SITES };
