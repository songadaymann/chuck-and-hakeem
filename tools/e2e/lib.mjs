// Shared helpers for the Wave 4 (I1) end-to-end scripts in tools/e2e/. They only ever talk to a local server
// (`wrangler dev` on a port you give), never to the live game. The admin key is read from a .dev.vars file and sent as
// a header to localhost only.
//   BASE   http://127.0.0.1:<port> (env E2E_BASE, default http://127.0.0.1:8795)
//   VARS   path to the .dev.vars holding ADMIN_KEY (env E2E_VARS, default ./.dev.vars)
//   CHROME a Chrome/Chromium binary for the headless scripts (env E2E_CHROME; default: the installed Chrome channel)
import { readFileSync } from 'node:fs';

export const BASE = (process.env.E2E_BASE || 'http://127.0.0.1:8795').replace(/\/$/, '');
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) { console.error('tools/e2e only runs against a local server: ' + BASE); process.exit(2); }
export const WS = BASE.replace(/^http/, 'ws');
export const PORT = Number(new URL(BASE).port || 80);
const VARS = process.env.E2E_VARS || '.dev.vars';
export const KEY = (() => { try { return readFileSync(VARS, 'utf8').match(/^ADMIN_KEY\s*=\s*"?([^"\n]+)"?/m)[1].trim(); } catch (e) { return ''; } })();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const log = (...a) => console.log(...a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))));
export const status = () => fetch(BASE + '/api/status').then((r) => r.json());
export async function admin(body) {
  if (!KEY) throw new Error('no ADMIN_KEY in ' + VARS);
  const r = await fetch(BASE + '/api/admin', { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + KEY, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return r.json();
}
// pass / fail lines the scripts end with; exit code 1 if any failed
const results = [];
export function check(name, ok, evidence) { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${evidence !== undefined ? '  ' + (typeof evidence === 'string' ? evidence : JSON.stringify(evidence)) : ''}`); return !!ok; }
export function done() { const bad = results.filter((r) => !r.ok); console.log(bad.length ? `${bad.length} of ${results.length} checks FAILED` : `all ${results.length} checks pass`); process.exit(bad.length ? 1 : 0); }

// Headless browser (playwright-core). WebGL runs on SwiftShader so it works with no GPU.
export async function launch() {
  const { chromium } = await import('playwright-core');
  const args = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio', '--autoplay-policy=no-user-gesture-required'];
  return process.env.E2E_CHROME ? chromium.launch({ executablePath: process.env.E2E_CHROME, args }) : chromium.launch({ channel: 'chrome', headless: true, args });
}
export const DESK = { viewport: { width: 1280, height: 800 } };
export async function open(browser, path, opts = DESK) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message.slice(0, 200)));
  page.on('response', (r) => { if (r.status() >= 400) errs.push('http ' + r.status() + ' ' + new URL(r.url()).pathname); });
  page.errs = () => errs.filter((e) => !/WebGL|GPU stall|swiftshader|favicon|ReadPixels|GL Driver|ERR_CONNECTION_REFUSED|WebSocket connection/i.test(e));
  if (path) await page.goto(BASE + path);
  return page;
}
export const ready = (page, online = true, timeout = 120000) => page.waitForFunction((o) => { const g = window.__game; return g?.started && g.player?.body && (!o || g.net?.online); }, online, { timeout });
export const where = (page) => page.evaluate(() => [window.__game.site.id, window.__game.net.room]);
export const toast = (page) => page.evaluate(() => document.getElementById('toast')?.textContent || '');
