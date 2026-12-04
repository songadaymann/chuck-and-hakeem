// Sites, the convoy, openMax, the season and site news (BUILD-SPEC §1, §2.3, §2.4, §3 S5). No cloudflare: import (V10).
//
// A site's record in storage key `sites`: { [id]: { st: 'sealed'|'open'|'resting'|'closed', openedAt, pausedMs, closedAt } }.
//   sealed   never opened (PERMIT PENDING). Its piles have no def yet.
//   open     people dig there; holds a slot toward openMax.
//   resting  nothing to dig there: every pile is at its layer gate (rest, or the final layer before the primary) or
//            finished. People can still go there; it KEEPS its slot so its next layer always has room, and its layer
//            clock keeps running (a resting site is not paused: its next layer comes due on its date).
//   closed   the owner closed it by hand (admin `site`). Frees its slot; rooms send newcomers to the hub. Its layer
//            clock is paused while closed (pausedMs grows; due dates move later when it reopens).
// Slots: a site holds one while open or resting, until every pile there is finished (dug, in, out or archived). A
// finished site stays visitable (resting, its piles shown as they ended) but no longer counts toward openMax. It is not
// closed, because in/out are owner holds that can be lifted again.
// The hub (capitol) is always open and never counts toward openMax.
// Default when nothing is stored: NY and PA, then the next confirmed site by primary date (NV) up to openMax. A site
// with any pile still marked `confirm: true` never opens.
//
// openMax (w-three): admin override (ctl2.openMax), else pace.js sites.openMax of the crowd average: pace.js
// sites.crowdAvg, an exponential average of everyone online over TUNE.sustainDays (the same rule as tools/simweek.mjs).
// The average is saved in the convoy record (avg, avgAt) so a restart does not reset it; it starts from 0 (a crowd has
// to be sustained to raise openMax), and time the World was asleep counts as nobody online. Lowering openMax never
// closes a site; it only stops new openings.
//
// The convoy (t-convoy), storage key `convoy`: { to, miles, need, parked, parkedAt, since, n, season, avg, avgAt }
// (n: sites the convoy has opened; season: the last season whose end is in the news; avg/avgAt: the crowd average).
// One national meter, aimed at the next sealed, confirmed site by primary date (admin may aim it elsewhere). It moves
// by pace.js sites.convoyMiles: person-seconds spent at the senator sites that hold a slot (open or resting, digging or
// not), plus real cubic metres dug there and calls logged, at the TUNE rates. When `miles` reaches the site's road miles
// (`SITES[].miles`), the site opens at once if a slot is free; otherwise the convoy parks there (still counting) and the
// site opens the moment a slot frees (a site finishing, or openMax rising). Miles past a stop carry over to the next
// leg. Convoy numbers are always read from shared/tune.js (through pace.js) by name, never copied here.
//
// News (`core.note(kind, ref)`, the ring of 50 in storage key `news`): 'site' `<id>:<st>`, 'convoy' `<id>:next|parked|
// arrived`, 'openMax' `<n>`, 'season' `<n>:over`.
//
// Admin keys (registered through registerAdmin):
//   convoy:  { miles?: number >= 0, to?: '<site id>' } | null (null: aim at the default next site, miles 0)
//   openMax: integer 0..7 | null (null: back to the crowd rule)
//   site:    { '<id>': 'open' | 'closed' | { st: 'open', force: true } }  (open needs a free slot unless force; a
//            site with an unconfirmed pile never opens)
// Each takes effect in the same call: a site the convoy reaches is opened, its piles made and its mounds loaded before
// the admin reply.
import { CFG } from '../../shared/config.js';
import { SITES, PILES, siteById } from '../../shared/piles.js';
import { holdsSlot, ST, ST_FINISHED } from '../../shared/proto.js';
import { sites as paceSites } from '../../shared/pace.js';
import { TUNE } from '../../shared/tune.js';
import { registerAdmin } from './admin.js';
import { ensurePiles, stOf, tickPile, sKey } from './piles.js';

export const HUB = 'capitol';
export const DEFAULT_OPEN = ['ny', 'pa'];
const SITE_IDS = SITES.filter((s) => !s.hub).map((s) => s.id);
const PERSIST_MS = 15000;   // convoy miles are written at most this often (site changes at once)
const STEP_MAX = 60000;     // longest gap between ticks counted as people at the sites (a longer one: the World slept)

// Every person pile at the site is confirmed (and there is at least one).
export function confirmed(id) {
  const ps = PILES.filter((p) => p.site === id && !p.archived);
  return ps.length > 0 && ps.every((p) => !p.confirm);
}
const firstPrimary = (id) => Math.min(...PILES.filter((p) => p.site === id && !p.archived).map((p) => Date.parse(p.primary)).filter(Number.isFinite), Infinity);
// Sites in convoy order: earliest primary first, then registry order. OWNER: the convoy queue (§5 item 3).
const byPrimary = (a, b) => firstPrimary(a) - firstPrimary(b) || SITE_IDS.indexOf(a) - SITE_IDS.indexOf(b);

// ---- openMax
// In memory only: tick bookkeeping (the crowd average itself is saved in the convoy record).
const crowdOf = (core) => (core.siteCrowd ||= { left: new Map(), calls: null, lastAt: 0, persistAt: 0, pending: false, seasonSeen: false });

// The crowd average so far (0 before the first sample).
export const crowdAvgOf = (core) => (Number.isFinite(+core?.convoy?.avg) ? Math.max(0, +core.convoy.avg) : 0);
export const openMaxAuto = (core) => paceSites.openMax(crowdAvgOf(core));
export function openMaxOf(core) {
  const v = core?.ctl2?.openMax;
  return Number.isInteger(v) && v >= 0 ? v : openMaxAuto(core);
}

// Feed the crowd average the online figure at `now` (pace.js sites.crowdAvg). A gap longer than STEP_MAX since the
// last sample counts as nobody online (the World was asleep), then the figure counts for the last STEP_MAX. Returns the
// new average.
export function crowdSample(core, online, now) {
  const cv = convoyRec(core), at = +cv.avgAt || 0, on = Math.max(0, +online || 0);
  let avg = Number.isFinite(+cv.avg) ? +cv.avg : 0;
  if (at > 0 && now > at) {
    const dt = now - at;
    if (dt > STEP_MAX) avg = paceSites.crowdAvg(avg, 0, dt - STEP_MAX);
    avg = paceSites.crowdAvg(avg, on, Math.min(dt, STEP_MAX));
  }
  if (!(at > 0) || now > at) { cv.avg = avg; cv.avgAt = now; }
  return cv.avg;
}

// Person-seconds at the senator sites that hold a slot (open or resting) since the last tick (at most STEP_MAX).
function siteSecSince(core, now) {
  const c = crowdOf(core);
  if (!(c.lastAt > 0) || now <= c.lastAt || typeof core.siteOnline !== 'function') return 0;
  const sec = Math.min(now - c.lastAt, STEP_MAX) / 1000;
  let n = 0;
  for (const id of SITE_IDS) if (holdsSlot(siteSt(core, id))) n += core.siteOnline(id, now) || 0;
  return n * sec;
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
// Does its layer clock run? Open or resting (a resting site waits for its next date, which must come); paused while
// closed or sealed. piles.js passes this to pace.js as `siteOpen`, and the calendar alarm follows it.
export const isLive = (core, id) => isOpen(core, id);
// Sites that hold a slot, and the hub.
export const openIds = (core) => SITES.filter((s) => isOpen(core, s.id)).map((s) => s.id);
export const knownSite = (id) => typeof id === 'string' && siteById.has(id);
// Slots held (the hub excluded; a finished site holds none) and free.
export const slotsUsed = (core) => SITE_IDS.filter((id) => holdsSlot(siteSt(core, id)) && !siteDone(core, id)).length;
export const freeSlots = (core) => Math.max(0, openMaxOf(core) - slotsUsed(core));

// The registry piles at a site that make it up (not archived, confirmed).
const sitePiles = (id) => PILES.filter((p) => p.site === id && !p.archived && !p.confirm && p.kind === 'person');

// The site's piles in memory, or null if any is missing (its piles are not loaded yet).
function siteRts(core, id) {
  const want = sitePiles(id);
  if (!want.length) return null;
  const rts = want.map((p) => core.piles.get(p.id));
  return rts.some((rt) => !rt) ? null : rts;
}
const pileDone = (core, rt) => rt.grid.done || ST_FINISHED.has(stOf(core, rt));
// Every pile at a slot-holding site is finished: it frees its slot.
export function siteDone(core, id) {
  const rts = holdsSlot(siteSt(core, id)) ? siteRts(core, id) : null;
  return !!rts && rts.every((rt) => pileDone(core, rt));
}
// What a slot-holding site should be now from its piles: 'resting' (nothing diggable: every pile at its gate or
// finished), 'open', or null (its piles are not all in memory yet: leave it).
export function siteFromPiles(core, id) {
  const rts = siteRts(core, id);
  if (!rts) return null;
  return rts.every((rt) => pileDone(core, rt) || [ST.rest, ST.final].includes(stOf(core, rt))) ? 'resting' : 'open';
}

// ---- convoy
// Can the convoy go there? A sealed (never opened) site whose piles are all confirmed.
export const convoyCan = (core, id) => knownSite(id) && id !== HUB && siteSt(core, id) === 'sealed' && confirmed(id);
// Every site the convoy may be aimed at now (the admin page lists only these).
export const convoyTargets = (core) => SITE_IDS.filter((id) => convoyCan(core, id));
export const nextConvoySite = (core) => SITE_IDS.filter((id) => convoyCan(core, id)).sort(byPrimary)[0] ?? null;
const needOf = (id) => Math.max(0, +siteById.get(id)?.miles || 0);

function convoyRec(core) {
  const c = core.convoy;
  if (c && typeof c === 'object' && 'miles' in c) return c;
  core.convoy = { to: null, miles: 0, need: 0, parked: false, parkedAt: 0, since: 0, n: 0, season: 0, avg: 0, avgAt: 0 };
  return core.convoy;
}

function aim(core, to, now, why = 'next') {
  const c = convoyRec(core);
  c.to = to; c.miles = 0; c.need = to ? needOf(to) : 0; c.parked = false; c.parkedAt = 0; c.since = now;
  if (to) core.note('convoy', `${to}:${why}`, now);
}

// What clients and status see: { to, name, miles, need, parked, parkedAt } or null when nothing is left to drive to.
export function convoyOf(core) {
  let c = core.convoy;
  if (!c || typeof c !== 'object' || !('miles' in c)) { const to = core.sites ? nextConvoySite(core) : null; c = { to, miles: 0, need: to ? needOf(to) : 0 }; }   // before the first tick
  if (!c.to) return null;
  return { to: c.to, name: siteById.get(c.to)?.name ?? c.to, miles: Math.floor(Math.min(+c.miles || 0, +c.need || 0)), need: +c.need || 0, parked: !!c.parked, parkedAt: +c.parkedAt || 0 };
}

// Real m3 dug at the senator sites since the last call (left going down; dirt poured back is not undone; a st 7 halving
// is not digging).
function dugSince(core) {
  const c = crowdOf(core);
  let v = 0;
  for (const rt of core.piles.values()) {
    if (rt.site === HUB || rt.kind !== 'person') continue;
    const left = rt.grid.left, was = c.left.get(rt.id);
    c.left.set(rt.id, left);
    if (was == null || !(was > left)) continue;
    if (rt.s?.changedAt && rt.s.changedAt >= c.lastAt) continue;
    v += was - left;
  }
  return v;
}

// ---- opening and closing
function setSite(core, id, st, now) {
  const r = core.sites[id] ||= { st: 'sealed', openedAt: 0, pausedMs: 0, closedAt: 0 };
  if (r.st === st) return false;
  const was = r.st;
  if (st === 'closed') r.closedAt = now;
  if (holdsSlot(st) && !holdsSlot(was)) {
    if (!r.openedAt) r.openedAt = now;
    if (was === 'closed' && r.closedAt) { r.pausedMs = (r.pausedMs || 0) + Math.max(0, now - r.closedAt); r.closedAt = 0; }
  }
  r.st = st;
  core.note('site', `${id}:${st}`, now);
  return true;
}

// A closed site opening again: the piles it had keep their layers, moved later by the closed time. Piles still in
// memory are ticked while the site is still closed (pace.js adds the pause); piles not in memory get the closed time
// since their last stored tick added to their stored state before ensurePiles loads them.
async function prepareReopen(core, id, now) {
  const r = core.sites[id];
  for (const rt of core.pilesAt(id)) tickPile(core, rt, now);
  const ids = sitePiles(id).map((p) => p.id).filter((pid) => !core.piles.has(pid));
  if (!ids.length) return;
  const got = await core.storage.get(ids.map(sKey));
  const put = {};
  for (const pid of ids) {
    const s = got.get(sKey(pid));
    if (!s || typeof s !== 'object') continue;
    const from = Math.max(+s.lastTick || 0, +r?.closedAt || 0);
    if (!(from > 0) || from >= now) continue;
    put[sKey(pid)] = { ...s, pausedMs: (+s.pausedMs || 0) + (now - from), lastTick: now };
  }
  if (Object.keys(put).length) await core.storage.put(put);
}

// A site closing by hand: its piles are ticked once more while it is still open, so its open time is counted to now.
function prepareClose(core, id, now) {
  for (const rt of core.pilesAt(id)) { tickPile(core, rt, now); rt.dirty = true; }
}

// Write `sites` and `convoy`. Not awaited from the once-a-second path (Durable Object writes keep their order); a
// failed write is tried again on the next tick.
function persist(core, now) {
  const c = crowdOf(core);
  c.persistAt = now; c.pending = false;
  let p;
  try { p = core.storage.put({ sites: core.sites, convoy: convoyRec(core) }); } catch (e) { c.pending = true; return null; }
  return Promise.resolve(p).catch(() => { c.pending = true; });
}

// ---- the season (k-season)
// CFG.season: { n, name, ends, goals: [{ id, kind, need }] }. Goal kinds the World can count: tot (m3 dug in all),
// calls, nests, kills, sites (sites ever opened, the hub not counted), peak (most people online at once).
// OWNER: the goals list (§5 item 5); none written yet.
const GOAL = {
  tot: (core) => core.tot, calls: (core) => core.calls, nests: (core) => core.ctr?.nests || 0, kills: (core) => core.ctr?.kills || 0,
  sites: (core) => SITE_IDS.filter((id) => (core.sites?.[id]?.openedAt || 0) > 0).length, peak: (core) => core.peak?.n || 0,
};
// Admin may override any of n, name, ends and goals (ctl2.season, S9); the rest stays CFG.season's.
export const SEASON_KINDS = Object.keys(GOAL);
export function seasonOf(core, now) {
  const s = { ...(CFG.season || {}), ...(core?.ctl2?.season || {}) }, ends = Date.parse(s.ends);
  const goals = (Array.isArray(s.goals) ? s.goals : []).filter((g) => g && GOAL[g.kind]).map((g) => {
    const have = Math.floor(GOAL[g.kind](core) || 0), need = Math.max(0, +g.need || 0);
    return { id: String(g.id ?? g.kind), kind: g.kind, need, have, done: have >= need };
  });
  return { n: s.n, name: s.name, ends: s.ends, over: Number.isFinite(ends) && now >= ends, left: Number.isFinite(ends) ? Math.max(0, ends - now) : 0, goals };
}

// News from `since` on (for the away digest and boards): [[at, kind, ref]], newest last.
export const newsSince = (core, since = 0, kinds = null) => (core.news || []).filter((x) => x[0] > since && (!kinds || kinds.includes(x[1])));

// ---- the tick
// Once a second (from sync) and on every alarm: openMax from the crowd, the convoy, open/resting/closed from the piles,
// the season's end. Returns true if any site changed state (the caller saves and runs ensurePiles and loads mounds).
export function tickSites(core, now) {
  if (!core.sites) return false;
  const c = crowdOf(core);
  let changed = false, wrote = false;
  const maxWas = openMaxOf(core);
  const siteSec = siteSecSince(core, now);   // before any site changes state this tick
  if (typeof core.online === 'function') crowdSample(core, core.online(now), now);
  const maxNow = openMaxOf(core);
  if (maxNow !== maxWas && !Number.isInteger(core.ctl2?.openMax)) core.note('openMax', String(maxNow), now);

  // slot holders follow their piles
  for (const id of SITE_IDS) {
    const st = siteSt(core, id);
    if (!holdsSlot(st)) continue;
    const want = siteFromPiles(core, id);
    if (want && want !== st && setSite(core, id, want, now)) changed = true;
  }

  // the convoy (siteDone, which frees slots, is worked out in freeSlots)
  const cv = convoyRec(core);
  if (cv.to ? !convoyCan(core, cv.to) : nextConvoySite(core)) { aim(core, nextConvoySite(core), now); wrote = true; }
  const dug = dugSince(core);
  const calls = Math.max(0, c.calls == null ? 0 : (core.calls || 0) - c.calls);
  c.calls = core.calls || 0;
  if (cv.to) {
    const add = paceSites.convoyMiles({ siteSec, m3: dug, calls });
    if (add > 0 && Number.isFinite(add)) cv.miles += add;
    // arrivals (more than one only if the miles carried over already cover the next leg)
    for (let k = 0; cv.to && cv.miles >= cv.need && k < SITE_IDS.length; k++) {
      if (freeSlots(core) <= 0) {
        if (!cv.parked) { cv.parked = true; cv.parkedAt = now; core.note('convoy', `${cv.to}:parked`, now); wrote = true; }
        break;
      }
      const to = cv.to, carry = Math.max(0, cv.miles - cv.need);
      setSite(core, to, 'open', now);
      core.note('convoy', `${to}:arrived`, now);
      cv.n = (cv.n || 0) + 1;
      changed = true;
      aim(core, nextConvoySite(core), now);
      if (cv.to) cv.miles = carry;   // miles past a stop carry over to the next leg (pace.js)
    }
  }

  // the season's end, once
  if (!c.seasonSeen) {
    const s = seasonOf(core, now);
    if (s.over) {
      c.seasonSeen = true;
      if (cv.season !== s.n) { cv.season = s.n; core.note('season', `${s.n}:over`, now); wrote = true; }
    }
  }

  c.lastAt = now;
  if (changed || wrote || c.pending || now - c.persistAt >= PERSIST_MS) persist(core, now);
  return changed;
}

// After an admin change: tick at once, then make piles and load mounds for any site that opened.
async function settle(core, now, force = false) {
  const changed = tickSites(core, now);
  if (changed || force) { await ensurePiles(core, now); await core.loadMounds(); }
  await persist(core, now);
  core.dirty = true;
  return changed;
}

// ---- admin keys
const fin = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

function register() {
  registerAdmin('convoy', async (core, v, patch, now) => {
    const cv = convoyRec(core);
    if (v === null) { aim(core, nextConvoySite(core), now); await settle(core, now); return true; }
    if (cv.to ? !convoyCan(core, cv.to) : nextConvoySite(core)) aim(core, nextConvoySite(core), now);
    if (!v || typeof v !== 'object') return false;
    let ok = false;
    if ('to' in v) {
      if (!convoyCan(core, v.to)) return false;
      if (v.to !== cv.to) aim(core, v.to, now, 'next');
      ok = true;
    }
    if ('miles' in v) {
      const m = fin(v.miles, 0, 1e9);
      if (m !== null && cv.to) {
        cv.miles = m;
        if (m < cv.need) { cv.parked = false; cv.parkedAt = 0; }
        ok = true;
      }
    }
    if (ok) await settle(core, now);
    return ok;
  });

  // season: { n?, name?, ends?, goals?: [{ id?, kind, need }] } | null (null: back to CFG.season). The owner's text.
  registerAdmin('season', (core, v) => {
    if (v === null) { delete core.ctl2.season; crowdOf(core).seasonSeen = false; return true; }
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    const o = { ...(core.ctl2.season || {}) };
    let any = false;
    if ('n' in v) { if (v.n === null) delete o.n; else if (Number.isInteger(v.n) && v.n >= 1 && v.n <= 999) o.n = v.n; else return false; any = true; }
    if ('name' in v) { if (v.name === null || v.name === '') delete o.name; else if (typeof v.name === 'string') o.name = v.name.replace(/[\u0000-\u001f<>]/g, ' ').slice(0, 40); else return false; any = true; }
    if ('ends' in v) {
      if (v.ends === null) delete o.ends;
      else { const t = typeof v.ends === 'string' ? Date.parse(v.ends) : v.ends; if (fin(t, 1e12, 1e14) === null) return false; o.ends = new Date(t).toISOString(); }
      any = true;
    }
    if ('goals' in v) {
      if (v.goals === null) delete o.goals;
      else if (Array.isArray(v.goals)) {
        const goals = [];
        for (const g of v.goals.slice(0, 8)) {
          if (!g || !SEASON_KINDS.includes(g.kind) || fin(g.need, 0, 1e15) === null) return false;
          const id = typeof g.id === 'string' && /^[a-z0-9-]{1,24}$/.test(g.id) ? g.id : g.kind;
          goals.push({ id, kind: g.kind, need: g.need });
        }
        o.goals = goals;
      } else return false;
      any = true;
    }
    if (!any) return false;
    if (Object.keys(o).length) core.ctl2.season = o; else delete core.ctl2.season;
    crowdOf(core).seasonSeen = false;   // a moved end is checked again
    return true;
  });

  registerAdmin('openMax', async (core, v, patch, now) => {
    if (v === null) delete core.ctl2.openMax;
    else if (Number.isInteger(v) && v >= 0 && v <= SITE_IDS.length) core.ctl2.openMax = v;
    else return false;
    core.note('openMax', String(openMaxOf(core)), now);
    await settle(core, now);
    return true;
  });

  registerAdmin('site', async (core, v, patch, now) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    let any = false, opened = false;
    for (const [id, o] of Object.entries(v)) {
      if (!knownSite(id) || id === HUB) continue;
      const want = typeof o === 'string' ? o : o?.st, force = !!(o && typeof o === 'object' && o.force);
      const st = siteSt(core, id);
      if (want === 'open') {
        if (holdsSlot(st) || !confirmed(id) || (!force && freeSlots(core) <= 0)) continue;
        if (st === 'closed') await prepareReopen(core, id, now);
        setSite(core, id, 'open', now);
        if (convoyRec(core).to === id) aim(core, nextConvoySite(core), now);
        any = opened = true;
      } else if (want === 'closed') {
        if (st === 'closed' || st === 'sealed') continue;
        prepareClose(core, id, now);
        setSite(core, id, 'closed', now);
        any = true;
      }
    }
    if (any) await settle(core, now, opened);
    return any;
  });
}
// sites.js is normally first loaded through state.js (sites -> admin -> piles -> sites). Should admin.js ever be the
// first module loaded, its registry is not ready while this file runs: register once it is.
try { register(); } catch (e) { if (e instanceof ReferenceError) queueMicrotask(register); else throw e; }
