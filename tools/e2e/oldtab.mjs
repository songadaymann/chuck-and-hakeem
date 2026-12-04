// Old-tab test (BUILD-SPEC V8, C1, I1): an R0 tab open while the server is swapped to the v2 build must be turned away
// (close 4426, back-off) and show the new-version banner (#newbuild) once it checks version.json again.
//   1. serve the R0 build on E2E_BASE      2. node tools/e2e/oldtab.mjs <flagfile> [screenshot.png]
//   3. when <flagfile>.ready appears, stop R0 and start the v2 build on the same port and store, then touch <flagfile>
// Headless tabs never change visibility on their own, so the script dispatches one `visibilitychange` (update.js checks then).
import fs from 'node:fs';
import { BASE, launch, open, check, done, log } from './lib.mjs';

const FLAG = process.argv[2], OUT = process.argv[3];
if (!FLAG) { console.error('usage: node tools/e2e/oldtab.mjs <flagfile> [shot.png]'); process.exit(2); }
const browser = await launch();
const page = await open(browser, null, { viewport: { width: 960, height: 540 } });
const socks = [];
page.on('websocket', (w) => { const e = { url: w.url().replace(/code=[^&]+/, 'code=…'), t: Date.now() }; socks.push(e); w.on('close', () => { e.closed = Date.now(); }); });
await page.goto(BASE + '/?autostart');
await page.waitForFunction(() => window.__game?.started && window.__game?.net?.online, null, { timeout: 120000 });
const v0 = await page.evaluate(() => fetch('version.json', { cache: 'no-store' }).then((r) => r.json()).catch(() => null));
log('R0 tab online', { giants: await page.evaluate(() => window.__game.giants?.length ?? null), build: v0, banner: (await page.$('#newbuild')) !== null });
fs.writeFileSync(FLAG + '.ready', '1');
while (!fs.existsSync(FLAG)) await page.waitForTimeout(500);
// v2 is up on the same port: let the old tab redial, and get past update.js's quiet window after load
await page.waitForTimeout(25000);
const before = (await page.$('#newbuild')) !== null;
await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
await page.waitForTimeout(3000);
const after = (await page.$('#newbuild')) !== null;
const v1 = await page.evaluate(() => fetch('version.json', { cache: 'no-store' }).then((r) => r.json()).catch(() => null));
if (OUT) await page.screenshot({ path: OUT });
const redials = socks.slice(1);
log('sockets after the swap', redials.map((s) => ({ url: s.url.split('?')[1]?.slice(0, 40), openMs: s.closed ? s.closed - s.t : null })));
check('server build changed under the old tab', v0?.build && v1?.build && v0.build !== v1.build, `${v0?.build} -> ${v1?.build}`);
check('old tab redials are turned away quickly (4426 before any World call)', redials.length > 0 && redials.every((s) => s.closed && s.closed - s.t < 2000), `${redials.length} redials`);
check('new-version banner shown on the next visibility check', after, { bannerBeforeToggle: before, bannerAfterToggle: after });
log('console', page.errs().slice(0, 10));
await browser.close();
done();
