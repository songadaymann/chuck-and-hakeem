// Sites (STUB, S1). S5 takes this file over (convoy, openMax by crowd, rest, pause) and registers its own admin keys
// (convoy, openMax, site) through registerAdmin. The exports below are the interface the rest of the World uses; S5
// keeps their names and shapes.
//
// A site's record in storage key `sites`: { [id]: { st: 'sealed'|'open'|'resting'|'closed', openedAt, pausedMs, closedAt } }.
// The hub (capitol) is always open and never counts toward openMax.
// Default when nothing is stored: NY and PA, then the next confirmed site by primary date (NV) up to openMax. A site
// with any pile still marked `confirm: true` never opens.
import { SITES, PILES, siteById } from '../../shared/piles.js';
import { holdsSlot } from '../../shared/proto.js';
import { TUNE } from '../../shared/tune.js';

export const HUB = 'capitol';
export const DEFAULT_OPEN = ['ny', 'pa'];

// Every person pile at the site is confirmed (and there is at least one).
export function confirmed(id) {
  const ps = PILES.filter((p) => p.site === id && !p.archived);
  return ps.length > 0 && ps.every((p) => !p.confirm);
}
const firstPrimary = (id) => Math.min(...PILES.filter((p) => p.site === id && !p.archived).map((p) => Date.parse(p.primary)).filter(Number.isFinite), Infinity);

export function openMaxOf(core) {
  const v = core?.ctl2?.openMax;
  return Number.isInteger(v) && v >= 0 ? v : TUNE.openMax;
}

// The opening set when nothing is stored yet.
export function defaultOpen(openMax = TUNE.openMax) {
  const out = DEFAULT_OPEN.filter(confirmed).slice(0, openMax);
  const rest = SITES.filter((s) => !s.hub && !out.includes(s.id) && confirmed(s.id)).sort((a, b) => firstPrimary(a.id) - firstPrimary(b.id));
  for (const s of rest) { if (out.length >= openMax) break; out.push(s.id); }
  return out;
}

// What is stored, or the default; a stored record is cleaned (unknown ids dropped, unconfirmed sites never open).
// Returns { sites, changed } (changed: it has to be written).
export function initSites(saved, now, openMax) {
  const sites = {};
  let changed = !saved || typeof saved !== 'object';
  const open = changed ? defaultOpen(openMax) : [];
  for (const s of SITES) {
    if (s.hub) { sites[s.id] = { st: 'open', openedAt: saved?.[s.id]?.openedAt ?? 0, pausedMs: 0, closedAt: 0 }; continue; }
    const r = saved?.[s.id];
    if (r && typeof r === 'object' && ['sealed', 'open', 'resting', 'closed'].includes(r.st)) {
      sites[s.id] = { st: r.st, openedAt: +r.openedAt || 0, pausedMs: +r.pausedMs || 0, closedAt: +r.closedAt || 0 };
      if (holdsSlot(r.st) && !confirmed(s.id)) { sites[s.id].st = 'sealed'; changed = true; }
    } else {
      sites[s.id] = open.includes(s.id) ? { st: 'open', openedAt: now, pausedMs: 0, closedAt: 0 } : { st: 'sealed', openedAt: 0, pausedMs: 0, closedAt: 0 };
      if (saved) changed = true;
    }
  }
  return { sites, changed };
}

export const siteSt = (core, id) => (id === HUB ? 'open' : core.sites?.[id]?.st ?? 'sealed');
// Can people be there (rooms, digging)? Open or resting. The hub always.
export const isOpen = (core, id) => id === HUB || holdsSlot(siteSt(core, id));
// Is dirt moving there (not resting)?
export const isLive = (core, id) => siteSt(core, id) === 'open';
// Sites that hold a slot (the hub excluded), and the hub.
export const openIds = (core) => SITES.filter((s) => isOpen(core, s.id)).map((s) => s.id);
export const knownSite = (id) => typeof id === 'string' && siteById.has(id);

// Once a second (from sync) and on every alarm. S5: convoy, openMax by crowd, rest and pause. Stub: nothing.
// Returns true if the sites record changed (the caller saves and runs ensurePiles).
export function tickSites(core, now) { return false; }

// The convoy (S5). Stub: none.
export const convoyOf = (core) => core.convoy ?? null;
