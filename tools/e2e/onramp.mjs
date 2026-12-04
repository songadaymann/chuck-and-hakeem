// r-onramp (I1; idea card "A first hour that still works"): measured on the merged build's own World code.
//   node tools/e2e/onramp.mjs [pile=schumer-ny] [duty=1]
// The real WorldCore (worker/world/state.js) on the Map storage adapter with a fake clock, as tools/e2e/clock.mjs.
// A Room turns a dig message into an op [x, z, tool.r, tool.depth, tier] and allows one bite per tool.period seconds
// (worker/room/msgs.js); this script sends ops in exactly that form and at that rate.
// 1. Per bite on the loose top of a fresh pile (the first bites, on the untouched top surface): the m3 a player is
//    credited, and the m3 the real pile loses, for each tier 0-3 against tier 9 (the target: hand tools out-dig tier 9).
// 2. A fresh code digging steadily (one bite per period x duty) from tier 0: minutes until tier 3 (target <= 60).
import { makeStorage } from '../test/lib/storage.mjs';
import { WorldCore } from '../../worker/world/state.js';
import { CFG, tierFor } from '../../shared/config.js';
import { TUNE } from '../../shared/tune.js';
import { check, done, log } from './lib.mjs';

const ID = process.argv[2] || 'schumer-ny', DUTY = Number(process.argv[3] || 1);
async function fresh() {
  const clock = { t: Date.parse('2026-12-20T17:00:00Z') };
  const core = new WorldCore({ storage: makeStorage(), now: () => clock.t });
  await core.load();
  const rt = core.piles.get(ID), a = core.assign({ v: 2, site: rt.site });
  return { core, rt, clock, room: a.room, site: rt.site };
}
// a spot on the pile's top: near the middle of the grid, off the bust (the bust is at the slot; dirt rises around it)
const spot = (rt, i = 0) => { const s = rt.def.x ?? 0, z = rt.def.z ?? 0; const a = i * 2.399; return [s + 6 * Math.cos(a), z + 8 + 6 * Math.sin(a)]; };

// 1. per bite on the loose top
const rows = [];
for (const tier of [0, 1, 2, 3, 9]) {
  const w = await fresh(), tool = CFG.tools[tier];
  let cred = 0, real = 0;
  for (let i = 0; i < 5; i++) {
    const [x, z] = spot(w.rt, i), left = w.rt.grid.left;
    w.clock.t += tool.period * 1000;
    const r = await w.core.sync({ v: 2, room: w.room, site: w.site, count: 1, since: 0, ops: [[x, z, tool.r, tool.depth, tier]], hits: [] });
    cred += r.vols[0] || 0; real += left - w.rt.grid.left;
  }
  rows.push({ tier, tool: tool.id, kind: tool.kind, creditPerBite: +(cred / 5).toFixed(3), realPerBite: +(real / 5).toExponential(3), creditPerSec: +(cred / 5 / tool.period).toFixed(3) });
}
console.table(rows);
const hand = rows.filter((r) => r.tier <= 3), t9 = rows.find((r) => r.tier === 9);
check('hand tools (tiers 0-3) out-dig tier 9 per bite on the loose top (credited m3)', hand.every((r) => r.creditPerBite > t9.creditPerBite), hand.map((r) => `${r.tool} ${r.creditPerBite}`).join(', ') + ` vs ${t9.tool} ${t9.creditPerBite}`);
check('hand tools out-dig tier 9 per bite on the loose top (real pile m3)', hand.every((r) => Number(r.realPerBite) > Number(t9.realPerBite)), hand.map((r) => `${r.tool} ${r.realPerBite}`).join(', ') + ` vs ${t9.tool} ${t9.realPerBite}`);

// 2. a fresh code from tier 0, steady digging, bites spread over the pile
const w = await fresh();
let dug = 0, sec = 0, i = 0;
const reached = {};
while (tierFor(dug) < TUNE.onrampTier && sec < 4 * 3600) {
  const tier = tierFor(dug), tool = CFG.tools[tier], [x, z] = spot(w.rt, i++);
  const step = tool.period / DUTY;
  sec += step; w.clock.t += step * 1000;
  const r = await w.core.sync({ v: 2, room: w.room, site: w.site, count: 1, since: 0, ops: [[x, z, tool.r, tool.depth, tier]], hits: [] });
  dug += r.vols[0] || 0;
  const t = tierFor(dug); if (!(t in reached)) reached[t] = +(sec / 60).toFixed(1);
}
log('fresh code, steady digging', { pile: ID, duty: DUTY, minutesToTier: reached, dug: Math.round(dug), needs: CFG.tools.slice(0, 4).map((t) => t.need) });
check(`a fresh code reaches tier ${TUNE.onrampTier} within ${TUNE.onrampMin} min of steady digging`, reached[TUNE.onrampTier] != null && reached[TUNE.onrampTier] <= TUNE.onrampMin, `${reached[TUNE.onrampTier]} min at duty ${DUTY}`);
done();
