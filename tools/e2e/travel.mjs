// Travel and site closing in a real headless client (I1).
//   E2E_BASE=http://127.0.0.1:8830 E2E_VARS=.dev.vars node tools/e2e/travel.mjs [travel|close|all] [--shots dir]
// travel: a new player boots at the hub, opens the atlas (B), rides to Pennsylvania by the RIDE button, digs there and
//         is credited, then rides back to the Capitol.
// close:  a player at a site; the admin closes that site; the player is moved to the hub with a toast; the site is
//         reopened afterwards (force), so a shared test server is left as it was. Default site nv (--site to change).
import { launch, open, ready, where, toast, admin, status, check, done, log } from './lib.mjs';

const arg = (k) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
const want = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'all';
const SHOTS = arg('shots'), CLOSE = arg('site') || 'nv';
const browser = await launch();
const shot = (p, n) => (SHOTS ? p.screenshot({ path: `${SHOTS}/${n}.png` }) : null);

if (want === 'travel' || want === 'all') {
  const p = await open(browser, '/?autostart');
  await ready(p); await p.waitForTimeout(1500);
  check('new player boots at the hub', (await where(p))[0] === 'capitol', await where(p));
  await p.evaluate(() => window.__game.hud.board?.close?.());
  await p.waitForFunction(() => window.__game.piles.reg.sites.length > 0, null, { timeout: 15000 });
  await p.keyboard.press('KeyB'); await p.waitForTimeout(600);
  const rows = await p.evaluate(() => [...document.querySelectorAll('#atlas .site')].map((e) => e.querySelector('b')?.textContent + ' | ' + (e.querySelector('.go,.tag')?.textContent || '')));
  log('atlas', rows);
  await shot(p, 'travel-atlas');
  await p.locator('#atlas .site', { hasText: 'PENNSYLVANIA' }).locator('.go').click();
  await p.waitForURL(/site=pa/, { timeout: 30000 }); await ready(p); await p.waitForTimeout(1500);
  const at = await where(p);
  check('rode the bus to pa (reload into a pa room)', at[0] === 'pa' && String(at[1]).startsWith('pa:'), { at, toast: await toast(p) });
  const d0 = await p.evaluate(() => window.__game.player.dug);
  await p.evaluate(async () => {
    const g = window.__game, pl = g.piles.list[0];
    g.player.pos.set(pl.giant.cfg.x + 8, 0, pl.giant.cfg.z + 16);
    for (let k = 0; k < 40; k++) { g.digAt(pl.giant.cfg.x + 8, pl.giant.cfg.z + 12, 3, 2); await new Promise((r) => setTimeout(r, 200)); }
  });
  await p.waitForTimeout(4000);
  const d1 = await p.evaluate(() => window.__game.player.dug);
  check('dug at pa and was credited by the server', d1 > d0, { before: d0, after: d1 });
  await shot(p, 'travel-pa');
  await p.evaluate(() => window.__game.plugins.atlas.depart('capitol'));
  await p.waitForURL(/site=capitol/, { timeout: 30000 }); await ready(p); await p.waitForTimeout(1000);
  const back = await where(p), d2 = await p.evaluate(() => window.__game.player.dug);
  check('rode back to the hub with the same total', back[0] === 'capitol' && d2 >= d1 - 1e-6, { back, toast: await toast(p), dug: d2 });
  check('no console errors on the trip', p.errs().length === 0, p.errs().slice(0, 6));
  await p.context().close();
}

if (want === 'close' || want === 'all') {
  const p = await open(browser, `/?site=${CLOSE}&autostart`);
  await ready(p); await p.waitForTimeout(1500);
  check(`player seated at ${CLOSE}`, (await where(p))[0] === CLOSE, await where(p));
  await admin({ site: { [CLOSE]: { st: 'closed' } } });
  await p.waitForURL(/site=capitol/, { timeout: 45000 }).catch(() => {});
  await ready(p).catch(() => {}); await p.waitForTimeout(1500);
  const moved = await where(p).catch(() => null), t = await toast(p).catch(() => '');
  await shot(p, 'close-moved');
  const st = (await status()).sites.find((s) => s[0] === CLOSE);
  check('closing the site moved the player to the hub, with a toast', moved && moved[0] === 'capitol' && /NOT OPEN/i.test(t), { moved, toast: t, site: st });
  await admin({ site: { [CLOSE]: { st: 'open', force: true } } });
  await new Promise((r) => setTimeout(r, 2000));
  check(`${CLOSE} reopened afterwards`, (await status()).sites.find((s) => s[0] === CLOSE)?.[1] === 'open');
  check('no console errors around the close', p.errs().length === 0, p.errs().slice(0, 6));
  await p.context().close();
}
await browser.close();
done();
