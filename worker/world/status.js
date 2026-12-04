// /api/status v2 and the per-site summary (BUILD-SPEC §2.6). No cloudflare: import (V10).
//
// `giants` is the legacy pair forever, in the frozen shape { name, progress, done, state, deadline, active } (V13):
// old open tabs read it by position, and the uptime check and the admin page read it. It is built from `hist`, which
// the migration wrote, so it never changes again. Everything new is in `piles`.
import { CFG } from '../../shared/config.js';
import { SITES } from '../../shared/piles.js';
import { ST_NAMES } from '../../shared/proto.js';
import { siteSt, openMaxOf, convoyOf, isLive, seasonOf } from './sites.js';
import { stOf } from './piles.js';
import { statusEvents } from './events.js';
import { nextDue } from './calendar.js';

const iso = (ms) => (Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null);

export function giantsOf(core) {
  return (core.hist?.piles || []).slice(0, 2).map((h) => ({ name: h.name, progress: h.progress, done: !!h.done, state: h.state, deadline: iso(h.deadline), active: false }));
}

// `m` / status rows: [id, st, online, nextDueMs, openedAt, done, total]
export function siteRows(core, now) {
  return SITES.map((s) => {
    const ps = [...core.piles.values()].filter((rt) => rt.site === s.id);
    const done = ps.filter((rt) => rt.grid.done).length;
    let next = 0;
    if (isLive(core, s.id)) {
      const t = nextDue(core, now, ps, false);
      next = Number.isFinite(t) ? t : 0;
    }
    return [s.id, siteSt(core, s.id), core.siteOnline(s.id), next, core.sites?.[s.id]?.openedAt || 0, done, ps.length];
  });
}

export function pileStatus(core, rt) {
  const st = stOf(core, rt);
  return { id: rt.id, w: rt.w, name: rt.def.name, site: rt.site, kind: rt.kind, st, state: ST_NAMES[st] ?? String(st), progress: +rt.grid.progress.toFixed(6),
    done: rt.grid.done, L: +rt.def.L.toFixed(3), size: +rt.def.size.toFixed(3), dg: Math.round(rt.diggers), here: rt.here, gen: rt.gen, co: rt.s.co.slice() };
}

export function status(core, now) {
  return {
    v: 2, online: core.online(now), rooms: core.rooms.size, tot: Math.round(core.tot), calls: core.calls, nests: core.ctr.nests, kills: core.ctr.kills,
    limited: core.limited(now), peak: core.peak.n, peakAt: iso(core.peak.at), openMax: openMaxOf(core),
    sites: siteRows(core, now), convoy: convoyOf(core),
    piles: [...core.piles.values()].sort((a, b) => a.w - b.w).map((rt) => pileStatus(core, rt)),
    giants: giantsOf(core),
    events: statusEvents(core, now),
    season: seasonOf(core, now),
    states: typeof core.stateBoard === 'function' ? core.stateBoard() : [],   // w-plates state board: [[ST, m3]], most first
    moundsOpen: [...core.mounds.values()].reduce((n, m) => n + m.hp.filter((h) => h > 0).length, 0),
  };
}
