// Dirt bombs in the World v2: per pile, and only ever heard of at the pile's own site (BUILD-SPEC §1). No cloudflare:
// import (V10).
//
// One bomb at a time per site. The automatic trigger is today's (CFG.bomb, world.js bombTick) for piles paced in
// `deadline` mode: a pile further ahead of its schedule than bombAt, no sooner than bombEvery minutes after its own
// last bomb, nor sooner than that after the last bomb anywhere. Quota piles are held back by their layer gates instead
// (S3), so they are bombed only by hand (admin `drop`).
// The storm (warning to end) stops digging on that pile only, and mound hits at that site.
// Storage: `bomb2` = { n: bombs ever, last: ms of the last one }. A bomb in flight is not stored (as v1).
import { CFG } from '../../shared/config.js';
import * as pace from '../../shared/pace.js';
import { ctlOf, modeOf, autoOf, activeOf, paceState } from './piles.js';

const B = CFG.bomb, D = CFG.dirt;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// How far ahead of its schedule a pile is (share of the pile); -Infinity where that has no meaning (quota/layers).
export function aheadOf(core, rt, now) {
  if (modeOf(core, rt) !== 'deadline') return -Infinity;
  return pace.deadline.ahead(paceState(core, rt, now), ctlOf(core, rt), now);
}

// The lobby that drops it: the pile's own donors in turn, else every lobby in turn.
function lobbyFor(core, rt) {
  const own = (rt.def.lobbies || []).filter((id) => CFG.lobbies.some((l) => l.id === id));
  const list = own.length ? own : CFG.lobbies.map((l) => l.id);
  return list[core.bomb2.n % list.length];
}

export function startBomb(core, rt, now, byHand) {
  const share = byHand ? B.most : clamp(aheadOf(core, rt, now) - B.to, 0, B.most);
  const b = { id: core.bomb2.n + 1, w: rt.w, site: rt.site, lobby: lobbyFor(core, rt), kind: byHand ? 'hand' : 'lead',
    hit: now + B.warnSec * 1000, end: now + B.stormSec * 1000, vol: share * rt.grid.total * D.doneAt, done: false };
  core.bombs.set(rt.site, b);
  core.bomb2.n++; core.bomb2.last = now;
  rt.s.bombs = (rt.s.bombs | 0) + 1; rt.s.lastBomb = now; rt.dirty = true; core.dirty = true;
  core.note('bomb', `${rt.id}:${b.lobby}`, now);
  return b;
}

// Impact: dirt back on, generation on, written at once.
function impact(core, b, now) {
  const rt = core.byW.get(b.w);
  if (!rt || rt.grid.done) return;
  const t = core.bump();
  b.poured = rt.grid.refill(b.vol, rt.mark(t));
  rt.s.gen = (rt.s.gen + 1) % 65536; rt.s.left = rt.grid.left;
  rt.dirty = true; core.dirty = true; core.saveSoon(true);
}

// Once a sync from a room at this site (and on every alarm, for every open site).
export function bombTick(core, site, list, now) {
  const b = core.bombs.get(site);
  if (b) {
    if (!b.done && now >= b.hit) { b.done = true; impact(core, b, now); }
    if (now >= b.end) core.bombs.delete(site);
    return;
  }
  if (core.siteOnline(site) === 0) return;
  let pick = null, most = -Infinity;
  for (const rt of list) {
    if (!autoOf(core, rt) || !activeOf(core, rt, now)) continue;
    const c = ctlOf(core, rt);
    if (!(c.bombAt > 0) || now - core.bomb2.last < c.bombEvery * 60000 || now - (rt.s.lastBomb || 0) < c.bombEvery * 60000) continue;
    const a = aheadOf(core, rt, now);
    if (a > c.bombAt && a > most) { pick = rt; most = a; }
  }
  if (pick) startBomb(core, pick, now, false);
}

// Is this pile under a storm right now?
export const storming = (core, rt, now) => { const b = core.bombs.get(rt.site); return !!b && b.w === rt.w && now < b.end; };
export const siteStorm = (core, site, now) => { const b = core.bombs.get(site); return !!b && now < b.end; };

// `bomb` in the reply: times in ms from now, so nobody's clock has to agree with ours.
export function bombNews(core, site, now) {
  const b = core.bombs.get(site);
  return b && now < b.end ? [{ id: b.id, w: b.w, lobby: b.lobby, kind: b.kind, hit: b.hit - now, end: b.end - now, vol: Math.round(b.vol) }] : [];
}
