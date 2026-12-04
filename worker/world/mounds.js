// Lobby mounds per site (BUILD-SPEC §1: hits and mounds are routed only within the room's site). No cloudflare:
// import (V10).
//
// The hub keeps today's 18 spots (config.js moundSpots, unchanged) and today's rules. Every other site has its own
// spots (piles.js SITES[].mounds), owned in turn by the lobbies of the piles there. Waves open on the progress of the
// site's own live piles, and the hive cap and hit scaling count only the people at that site.
// Storage: `m:<site>` = { hp: [...], waves, quiet }.
import { CFG, moundSpots, wavesWanted, hivesOpen } from '../../shared/config.js';
import { siteById } from '../../shared/piles.js';

const L = CFG.lobby, D = CFG.dirt;
export const mKey = (site) => `m:${site}`;

// The spots at a site: [{ i, lobby, x, z }].
export function spotsFor(site, lobbies = []) {
  const s = siteById.get(site);
  if (!s) return [];
  if (s.mounds === 'legacy') return moundSpots();
  const own = lobbies.map((id) => CFG.lobbies.find((l) => l.id === id)).filter(Boolean);
  const list = own.length ? own : CFG.lobbies;
  return (s.mounds || []).map(([x, z], i) => ({ i, lobby: list[i % list.length], x, z }));
}

export function makeMounds(site, saved, lobbies) {
  const spots = spotsFor(site, lobbies);
  const m = { site, spots, hp: spots.map(() => 0), waves: 0, quiet: 0, waveAt: 0, dirty: false };
  if (saved && Array.isArray(saved.hp)) {
    saved.hp.forEach((h, i) => { if (i < m.hp.length && Number.isFinite(h)) m.hp[i] = h; });
    m.waves = saved.waves | 0; m.quiet = Number.isFinite(saved.quiet) ? saved.quiet : 0;
  }
  return m;
}
export const saveOf = (m) => ({ hp: m.hp.slice(), waves: m.waves, quiet: m.quiet });

// Mound health to one decimal, never 0 while it stands (as v1).
export const shown = (m) => m.hp.map((h) => (h > 0 ? Math.max(0.1, Math.round(h * 10) / 10) : 0));

// Hits from a room at this site: [index, damage]. Returns how many mounds fell.
export function hit(m, hits, online) {
  const ms = L.hitMul / Math.max(1, online / L.perMound);
  let fell = 0;
  for (const h of hits) {
    if (!Array.isArray(h)) continue;
    const [i, dmg] = h;
    if (!Number.isInteger(i) || !(m.hp[i] > 0) || !Number.isFinite(dmg) || dmg <= 0) continue;
    m.hp[i] = Math.max(0, m.hp[i] - Math.min(dmg, 1000) * ms); m.dirty = true;
    if (m.hp[i] === 0) fell++;
  }
  return fell;
}

// The lobbies answer the danger their piles are in (world.js openWaves, for one site). `live`: progress (0..1 of the
// whole pile) of the site's piles that can be dug now.
export function openWaves(m, live, online, now) {
  const n = m.hp.length;
  if (!live.length || !n) { m.waveAt = now; return; }
  const parts = live.map((p) => Math.min(1, p / D.doneAt));
  const prog = parts.reduce((a, b) => a + b, 0) / parts.length;
  const cap = hivesOpen(Math.max(...parts), online);
  let want = wavesWanted(prog);
  if (want - m.waves > 3) m.waves = want - 3;
  const dt = Math.min(5000, now - (m.waveAt || now));
  m.waveAt = now;
  if (m.hp.some((h) => h > 0)) m.quiet = 0;
  else if (online > 0 && (m.quiet += dt) > L.quietSec * 1000 && want <= m.waves) want = m.waves + 1;
  while (m.waves < want && m.hp.filter((h) => h > 0).length < cap) {
    let i = m.waves % n, tries = 0;
    while (m.hp[i] > 0 && tries++ < n) i = (i + 1) % n;
    m.hp[i] = L.moundHp; m.waves++; m.quiet = 0; m.dirty = true;
  }
}
