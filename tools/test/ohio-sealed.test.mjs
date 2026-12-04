// c-brown: the owner left Brown out on 2026-12-03, so Ohio stays sealed. Brown's pile, head and content stay where they
// are (ids and wire numbers do not move), but `confirm: true` keeps Ohio from opening by any path and keeps his name off
// the maps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeStorage } from './lib/storage.mjs';
import { PILES, pileById } from '../../shared/piles.js';
import { WorldCore } from '../../worker/world/state.js';
import { tickSites, nextConvoySite, convoyTargets, defaultOpen, initSites, confirmed } from '../../worker/world/sites.js';
import { wanted } from '../../worker/world/piles.js';
import { atlasRows } from '../../src/travel.js';
import { labelOf } from '../../src/sites/hub-extras.js';

const T0 = Date.parse('2026-12-10T17:00:00Z');
async function boot(storage = makeStorage()) {
  const clock = { t: T0 };
  const core = new WorldCore({ storage, now: () => clock.t });
  await core.load();
  return { core, storage, clock };
}

test('Brown stays in the registry, waiting, at w 3', () => {
  const b = pileById.get('brown-oh');
  assert.equal(b.w, 3); assert.equal(b.site, 'oh'); assert.equal(b.confirm, true);
  assert.equal(PILES.indexOf(b), 3);
  assert.equal(confirmed('oh'), false);
});

test('Ohio is never in the opening set, whatever openMax is', () => {
  for (let n = 0; n <= 7; n++) assert.ok(!defaultOpen(n).includes('oh'), `openMax ${n}`);
});

test('a stored record that says Ohio is open is sealed on load', () => {
  const saved = { ny: { st: 'open', openedAt: 1 }, oh: { st: 'open', openedAt: 1 }, pa: { st: 'resting', openedAt: 1 } };
  const { sites, changed } = initSites(saved, T0, 7);
  assert.equal(sites.oh.st, 'sealed'); assert.equal(changed, true);
});

test('the convoy, a forced open and a big crowd never open Ohio', async () => {
  const { core, clock } = await boot();
  await core.control({ openMax: 7 });
  assert.ok(!convoyTargets(core).includes('oh'));
  // drive the convoy to every site it can reach, one leg at a time
  for (let k = 0; k < 8 && nextConvoySite(core); k++) {
    assert.notEqual(nextConvoySite(core), 'oh');
    await core.control({ convoy: { miles: 1e6 } });
  }
  assert.equal(core.sites.oh.st, 'sealed');
  assert.equal(nextConvoySite(core), null, 'nothing left to drive to: Ohio is not a stop');
  await core.control({ site: { oh: { st: 'open', force: true } } });
  assert.equal(core.sites.oh.st, 'sealed');
  await core.control({ openMax: null });
  core.convoy.avg = 1e6; clock.t += 60e3; tickSites(core, clock.t);
  assert.equal(core.sites.oh.st, 'sealed');
  assert.ok(!wanted(core).some((p) => p.id === 'brown-oh'), 'no def is made for Brown');
  assert.ok(!core.piles.has('brown-oh'));
});

test('neither the travel map nor the hub map names Brown', () => {
  const oh = atlasRows(null, 'capitol').find((r) => r.id === 'oh');
  assert.deepEqual(oh.people, []);
  const [name] = labelOf('oh', null, T0);
  assert.doesNotMatch(name, /BROWN/);
  assert.equal(name, 'OH · OHIO');
  assert.match(labelOf('ny', null, T0)[0], /SCHUMER/);
});
