// Fake-clock run of the calendar (I1): one DUES delivery and one layer coming due.
// The Worker has no clock hook (worker/world.js builds WorldCore with the real Date.now), so this drives the World's
// own logic at module level: the real WorldCore (worker/world/state.js) on the Map storage adapter that copies the
// Durable Object rules (tools/test/lib/storage.mjs: 128-key limit, structured clone, alarms), with a clock it moves.
// Rooms are played by core.assign/core.sync calls, the alarm by core.alarm(); a restart is a new WorldCore on the
// same storage. Nothing here touches a server.
//   node tools/e2e/clock.mjs [pile=schumer-ny]
import { makeStorage } from '../test/lib/storage.mjs';
import { WorldCore } from '../../worker/world/state.js';
import { ST_NAMES } from '../../shared/proto.js';
import { check, done, log } from './lib.mjs';

const ID = process.argv[2] || 'schumer-ny';
const T0 = Date.parse('2026-12-20T17:00:00Z');   // the R1 target date
const clock = { t: T0 };
const storage = makeStorage();
let core = new WorldCore({ storage, now: () => clock.t });
await core.load();
let rt = core.piles.get(ID);
const site = rt.site, H = 3600e3, iso = (t) => new Date(t).toISOString().slice(0, 16);
log('schedule', { pile: ID, site, openedAt: iso(rt.s.openedAt), layers: rt.layers.slice(0, 3).map((l) => [iso(l.dueMs), +l.to.toFixed(4)]), deliveries: rt.deliveries.slice(0, 2).map(([t, v]) => [iso(t), Math.round(v)]) });
const L0 = rt.layers[0], D0 = rt.deliveries[0];
check('first layer and first delivery fall on a DUES date after opening', L0 && D0 && L0.dueMs > T0 && D0[0] > T0, { layer: iso(L0.dueMs), delivery: iso(D0[0]) });

// a room at the site digs for an hour of fake time (a bite a second, tier 9), then everyone leaves. The pile is set to
// full-depth bites for that hour (admin `fixed: 1`, as the unit tests do) so there is dirt off for a delivery to put
// back; the setting is cleared again before the clock runs.
await core.control({ pile: { [ID]: { fixed: 1 } } });
const a = core.assign({ v: 2, site });
for (let i = 0; i < 3600; i++) { clock.t += 1000; await core.sync({ v: 2, room: a.room, site, count: 6, since: 0, ops: [[3 + (i % 7), 14 + (i % 5), 1.6, 0.5, 9]], hits: [] }); }
await core.control({ pile: { [ID]: { fixed: null } } });
await core.save();
const prog1 = rt.grid.progress, k1 = rt.s.k ?? 0, gen1 = rt.s.gen, left1 = rt.grid.left;
log('after one hour of digging', { progress: +prog1.toFixed(6), k: k1, st: ST_NAMES[core.status().piles.find((p) => p.id === ID)?.st] ?? core.status().piles.find((p) => p.id === ID)?.state });
check('the room\'s digging moved the pile', prog1 > 0, prog1);

// nobody online: only the alarm runs, every hour of fake time, until just past the first DUES date
let wakes = 0;
while (clock.t < D0[0] + 2 * H) {
  const at = await storage.getAlarm();
  clock.t = Math.min(D0[0] + 2 * H, Math.max(clock.t + H, Number.isFinite(at) ? Math.min(at, clock.t + 24 * H) : clock.t + H));
  await core.alarm(); wakes++;
}
const s = rt.s;
log('past the first DUES date', { at: iso(clock.t), wakes, k: s.k, missed: s.missed, deliveries: s.deliveries, gen: s.gen, left: Math.round(rt.grid.left), was: Math.round(left1) });
check('one DUES delivery landed by the alarm with nobody online', s.deliveries.length === 1 && s.deliveries[0][0] === D0[0], s.deliveries);
check('dirt went back on and the generation moved on', rt.grid.left > left1 && s.gen !== gen1, { left: [Math.round(left1), Math.round(rt.grid.left)], gen: [gen1, s.gen] });
check('the first layer came due: the pile moved to the next layer', (s.k ?? 0) > k1, { k: [k1, s.k], layerDue: iso(L0.dueMs), target: L0.to, progressAtDue: +prog1.toFixed(6) });
check('the missed layer was counted (site open >= missMinDays, target not reached)', (s.missed || 0) >= 1, { missed: s.missed });
const pl = (await core.sync({ v: 2, room: a.room, site, count: 0, since: 0, ops: [], hits: [] })).pl.find((r) => r[0] === rt.w);
check('rooms see the new layer and its due date in the pl row', pl && pl[6] === s.k && pl[7] > clock.t, { k: pl?.[6], dueMs: pl && iso(pl[7]) });

// a restart on the same storage keeps all of it, and the alarm does not deliver twice
await core.save();
core = new WorldCore({ storage, now: () => clock.t });
await core.load();
rt = core.piles.get(ID);
await core.alarm();
check('after a restart: one delivery, same layer, no second pour', rt.s.deliveries.length === 1 && rt.s.k === s.k, { deliveries: rt.s.deliveries.length, k: rt.s.k });
done();
