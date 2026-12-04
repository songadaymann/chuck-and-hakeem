// What the World would say about a site, made up in the browser: for ?solo (nothing is ever sent), and as the warm-up
// piles shown online before the server's `hi` arrives (the server's defs then replace these if they differ).
//
// Pure (shared/ only), so node scripts can run it. Defs follow BUILD-SPEC §2.3; `pl` rows follow proto.js PL.
//   - The hub under ?solo keeps the legacy pair (Chuck, Hakeem) diggable on a 7-day clock, so it plays as the game
//     always has until the vote piles (C3) take the notches. Online they are archived and not built.
//   - Every other site gets its senator pile, sized as the World would size it the day the site opens
//     (sizeOf -> lOf -> gridOf). A pile still waiting on the owner (`confirm: true`) is shown sealed.
import { SITES, PILES, siteById, sizeOf, lOf, gridOf, layersFor, deliveriesFor } from '../../shared/piles.js';
import { ST } from '../../shared/proto.js';
import { CFG } from '../../shared/config.js';
import { DirtGrid } from '../../shared/grid.js';

const DAY = 86400e3;
// The sites the World opens by default (S1's sites.js stub): the hub, ny, pa and the next confirmed one (nv).
export const MOCK_OPEN = ['capitol', 'ny', 'pa', 'nv'];

export function legacyDef(rec, now, { solo = true, deadlineMs } = {}) {
  const g = CFG.giants[rec.w];
  return { id: rec.id, w: rec.w, kind: 'person', site: 'capitol', name: rec.name, title: g?.title || '', legacy: rec.legacy,
    x: rec.legacy.x, z: rec.legacy.z, facing: 0, ...gridOf(1), seed: rec.legacy.seed, bust: { ...rec.bust, scale: 1 }, size0: 1,
    layers: [], deliveries: [], dir: 'dig', mode: 'deadline', st: solo ? ST.open : ST.archived,
    deadline: deadlineMs ?? now + 7 * DAY, lobbies: [], note: '', voice: g?.id };
}

export function personDef(rec, now, openedAt = now) {
  const site = siteById.get(rec.site), slot = site?.slots?.[rec.slot ?? 0] || { x: 0, z: 0, facing: 0 };
  const size0 = sizeOf(rec), L = lOf(size0), geo = gridOf(L);
  const def = { id: rec.id, w: rec.w, kind: 'person', site: rec.site, slot: rec.slot ?? 0, chamber: rec.chamber, name: rec.name, title: rec.title || '',
    x: slot.x, z: slot.z, facing: slot.facing || 0, ...geo, seed: rec.seed ?? rec.w, bust: rec.bust ? { ...rec.bust, scale: L } : undefined,
    size0, money: rec.money, primary: rec.primary, dir: 'dig', mode: 'quota', st: rec.confirm ? ST.sealed : ST.open,
    lobbies: rec.lobbies || [], note: '', voice: rec.voice };
  def.layers = layersFor(rec, openedAt).map((l) => [l.dueMs, l.to]);
  def.deliveries = deliveriesFor(rec, new DirtGrid(def).total, openedAt);
  return def;
}

// A pl row (proto.js PL) for a def: nobody digging, the solo pace, the clock at the current layer (or its deadline).
export function mockRow(def, now) {
  const next = (def.layers || []).find(([t]) => t > now), dueMs = next ? next[0] : Date.parse(def.primary) || 0;
  const deadlineMs = def.mode === 'deadline' ? def.deadline || 0 : dueMs;
  return [def.w, def.st, CFG.pace.solo, 0, 0, 0, 0, dueMs, 0, 0, deadlineMs];
}

// The `hi` a site would send (only the fields the client reads from it). `deadlineSecs` (?deadline=) moves every clock.
export function mockHi(siteId, now = Date.now(), { solo = true, deadlineSecs } = {}) {
  const site = siteById.get(siteId) ? siteId : 'capitol';
  const deadlineMs = Number(deadlineSecs) > 0 ? now + Number(deadlineSecs) * 1000 : undefined;
  const piles = PILES.filter((p) => p.site === site).map((p) => (p.legacy ? legacyDef(p, now, { solo, deadlineMs }) : personDef(p, now)));
  if (deadlineMs) for (const d of piles) if (d.mode !== 'deadline') { d.mode = 'deadline'; d.deadline = deadlineMs; }
  const sites = SITES.map((s) => {
    const here = PILES.filter((p) => p.site === s.id && !p.legacy);
    const st = s.hub || (MOCK_OPEN.includes(s.id) && !here.some((p) => p.confirm)) ? 'open' : 'sealed';
    return [s.id, st, 0, 0, st === 'open' ? now : 0, 0, here.length];
  });
  return { t: 'hi', v: 2, site, rv: 0, mock: true, piles, sites, pl: piles.map((d) => mockRow(d, now)), pm: [CFG.pace.min, CFG.pace.max, CFG.pace.boost] };
}
