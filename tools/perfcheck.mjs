// Frame cost at fixed camera poses, on an emulated phone (375 x 812, touch, 4x CPU throttle) and on desktop.
//   node tools/perfcheck.mjs [--url 'http://localhost:8914/?solo&autostart'] [--profiles phone,desktop] [--poses spawn,front,...]
//                            [--warm 2500] [--sample 3000] [--windows 3] [--rounds 3] [--no-seed] [--write [tools/fixtures/perf-baseline.json]]
//                            [--gate [tools/fixtures/perf-baseline.json]] [--slack 0.10] [--json]
// Serve a build first (numbers from `vite` dev are not comparable: unbundled modules, no minifying):
//   npx vite build --outDir <scratch> --emptyOutDir && npx vite preview --outDir <scratch> --port 8914 --strictPort
// The page is opened with &perf=quiet (src/plugins/perf.js) and &deadline=604800 unless given; each pose sets game.cam, waits --warm ms, then samples
// --sample ms of real frames. Per pose: draw calls and triangles (median and max), work ms (main-thread time of the
// frame callback, render included) and frame ms (time between rendered frames), median and p95. Per profile: bytes
// downloaded until the last pose (CDP encodedDataLength), and what the GPU holds. busy ms is all main-thread task time
// (CDP TaskDuration) per rendered frame. Chrome's CPU throttle suspends the main thread in slices, so a short frame
// often escapes it: the phone numbers are a floor, and a run on a real phone is still the real test.
// Steady numbers (Wave 3): the scene has things that come and go at random (the walkers of 60-people, up to 8 rigged
// people on a phone and 16 on desktop, each a few draw calls; traffic; birds), so one 4-second max swung by 5-8 calls
// from run to run. Now Math.random is seeded in the page (unless --no-seed), each pose settles --warm ms, and the
// --sample ms are cut into --windows windows; the poses are visited --rounds times over (the walkers move on between
// visits, and a pose's figure no longer hangs on where they happened to be on one visit). calls.max is the MEDIAN of
// all the windows' maxima (calls.peak keeps the single highest frame, for information), and the other figures are
// medians of the windows' figures.
// --write  saves the run as the baseline later packages gate against.
// --gate   compares this run with a baseline (BUILD-SPEC §4): draw calls per pose at most baseline x (1 + slack)
//          (slack 0.10 at the hub, 0 at any other ?site=), phone work ms median <= 16.7 and p95 <= 33, bytes per
//          profile at most baseline + 3 MB. Exits 1 if anything fails.
// Poses at the hub are the ones measured by hand on 2026-12-02 (research/code-client.json); at any other site the
// same names are placed around the site's first slot and spawn (shared/piles.js SITES).
import { chromium } from 'playwright-core';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { SITES } from '../shared/piles.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = resolve(ROOT, 'tools/fixtures/perf-baseline.json');
const a = process.argv.slice(2);
const has = (k) => a.includes('--' + k);
const opt = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 && a[i + 1] && !a[i + 1].startsWith('--') ? a[i + 1] : d; };

export const PROFILES = {
  phone: { viewport: { width: 375, height: 812 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, throttle: 4 },
  desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false, throttle: 1 },
};
// workP50/workP95 are §4's 16.7/33 ms, applied to the frame's own work. frameP50/frameP95 check the phone keeps up with
// the display: an interval is a whole number of refreshes (16.7, 33.3) plus jitter, so they sit just above those.
export const BUDGET = { hubSlack: 0.10, siteSlack: 0, workP50: 16.7, workP95: 33, frameP50: 17.5, frameP95: 34, extraBytes: 3 * 1024 * 1024 };

// Camera poses. y is metres above the ground under (x, z) unless abs is set; look is [x, y above ground there, z].
export function posesFor(siteId) {
  const site = SITES.find((s) => s.id === siteId) || SITES[0];
  if (site.hub) return [
    { name: 'spawn', pos: [0, 5, 95], look: [0, 20, 10] },
    { name: 'front', pos: [0, 6, 170], look: [0, 15, 0] },
    { name: 'pilefoot', pos: [-50, 2, 42], look: [-50, 30, 10] },
    { name: 'aerial', pos: [0, 300, 120], look: [0, 0, 0], abs: true },
    { name: 'piletop', pos: [-50, 3, 10], look: [-50, 0, 200] },
    { name: 'away', pos: [0, 4, -110], look: [0, 4, -400] },
  ];
  const s = site.slots[0], sp = site.spawn;
  let dx = sp.x - s.x, dz = sp.z - s.z;
  const n = Math.hypot(dx, dz) || 1; dx /= n; dz /= n;
  const at = (d) => [s.x + dx * d, s.z + dz * d];
  const [fx, fz] = at(170), [px, pz] = at(32), [bx, bz] = at(-110), [ax, az] = at(-400), [mx, mz] = at(190);
  return [
    { name: 'spawn', pos: [sp.x, 5, sp.z], look: [s.x, 20, s.z] },
    { name: 'front', pos: [fx, 6, fz], look: [s.x, 15, s.z] },
    { name: 'pilefoot', pos: [px, 2, pz], look: [s.x, 30, s.z] },
    { name: 'aerial', pos: [s.x + dx * 120, 300, s.z + dz * 120], look: [s.x, 0, s.z], abs: true },
    { name: 'piletop', pos: [s.x, 3, s.z], look: [mx, 0, mz] },
    { name: 'away', pos: [bx, 4, bz], look: [ax, 4, az] },
  ];
}

const med = (xs) => { const v = xs.filter(Number.isFinite).sort((x, y) => x - y); return v.length ? v[(v.length - 1) >> 1] : 0; };
// several windows' perf.stats() -> one pose figure: medians of the windows (see the head of this file)
export function steady(win) {
  const pair = (k, a, b) => ({ [a]: med(win.map((w) => w[k][a])), [b]: med(win.map((w) => w[k][b])) });
  return { frames: win.reduce((n, w) => n + w.frames, 0), windows: win.length,
    calls: { ...pair('calls', 'p50', 'max'), peak: Math.max(0, ...win.map((w) => w.calls.max)), each: win.map((w) => w.calls.max) },
    tris: { ...pair('tris', 'p50', 'max'), peak: Math.max(0, ...win.map((w) => w.tris.max)) },
    workMs: pair('workMs', 'p50', 'p95'), frameMs: pair('frameMs', 'p50', 'p95') };
}

async function runProfile(browser, name, url, poses, warm, sample, windows = 1, seed = false, rounds = 1) {
  const P = PROFILES[name];
  const ctx = await browser.newContext({ viewport: P.viewport, deviceScaleFactor: P.deviceScaleFactor, isMobile: P.isMobile, hasTouch: P.hasTouch });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const cdp = await ctx.newCDPSession(page);
  let bytes = 0, files = 0;
  await cdp.send('Network.enable');
  await cdp.send('Performance.enable');
  const taskSec = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration')?.value ?? 0;
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  cdp.on('Network.loadingFinished', (e) => { bytes += e.encodedDataLength; files++; });
  if (P.throttle > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: P.throttle });
  if (seed) await page.addInitScript(() => { let a = 0x9e3779b9; Math.random = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; });
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => { const g = window.__game; return g && g.ready && g.started && g.player?.body && g.perf; }, null, { timeout: 120000 })
    .catch(() => { throw new Error(`${name}: the game never became ready with game.perf (is src/plugins/perf.js loaded?) ${errors.slice(0, 3).join(' | ')}`); });
  const out = { viewport: P.viewport, throttle: P.throttle, poses: {} };
  const wins = Object.fromEntries(poses.map((p) => [p.name, []])), task = Object.fromEntries(poses.map((p) => [p.name, 0]));
  for (let round = 0; round < rounds; round++) for (const pose of poses) {
    await page.evaluate((p) => {
      const g = window.__game, gy = (x, z) => (Number.isFinite(g.surface?.(x, z)) ? g.surface(x, z) : 0);
      g.cam = { pos: [p.pos[0], p.abs ? p.pos[1] : gy(p.pos[0], p.pos[2]) + p.pos[1], p.pos[2]], look: [p.look[0], gy(p.look[0], p.look[2]) + p.look[1], p.look[2]] };
    }, pose);
    await page.waitForTimeout(warm);
    const t0 = await taskSec(), win = wins[pose.name];
    for (let k = 0; k < windows; k++) {
      await page.evaluate(() => window.__game.perf.reset());
      await page.waitForTimeout(sample / windows);
      win.push(await page.evaluate(() => window.__game.perf.stats()));
    }
    task[pose.name] += await taskSec() - t0;
  }
  for (const pose of poses) {
    const s = out.poses[pose.name] = steady(wins[pose.name]);
    s.busyMs = Math.round((task[pose.name] * 1000 / Math.max(1, s.frames)) * 100) / 100;   // all main-thread task time (input, timers, GC too) per rendered frame
  }
  out.gpu = await page.evaluate(() => window.__game.perf.static());
  out.bytes = bytes; out.files = files;
  out.errors = errors.slice(0, 8);
  await ctx.close();
  return out;
}

function gate(run, base, slack) {
  const fails = [], lines = [];
  for (const [prof, r] of Object.entries(run.profiles)) {
    const b = base.profiles?.[prof];
    for (const [pose, s] of Object.entries(r.poses)) {
      const bp = b?.poses?.[pose];
      if (bp) {
        const lim = Math.floor(bp.calls.max * (1 + slack));
        const ok = s.calls.max <= lim;
        lines.push(`${ok ? 'ok  ' : 'FAIL'} ${prof}/${pose} draw calls ${s.calls.max} <= ${lim} (baseline ${bp.calls.max} +${Math.round(slack * 100)}%)`);
        if (!ok) fails.push(`${prof}/${pose} calls`);
      } else lines.push(`--   ${prof}/${pose} no baseline pose`);
      if (prof === 'phone') {
        const ok = s.workMs.p50 <= BUDGET.workP50 && s.workMs.p95 <= BUDGET.workP95;
        lines.push(`${ok ? 'ok  ' : 'FAIL'} ${prof}/${pose} work ms p50 ${s.workMs.p50} <= ${BUDGET.workP50}, p95 ${s.workMs.p95} <= ${BUDGET.workP95}`);
        if (!ok) fails.push(`${prof}/${pose} work ms`);
        const okF = s.frameMs.p50 <= BUDGET.frameP50 && s.frameMs.p95 <= BUDGET.frameP95;
        lines.push(`${okF ? 'ok  ' : 'FAIL'} ${prof}/${pose} frame ms p50 ${s.frameMs.p50} <= ${BUDGET.frameP50}, p95 ${s.frameMs.p95} <= ${BUDGET.frameP95}`);
        if (!okF) fails.push(`${prof}/${pose} frame ms`);
      }
    }
    if (b && Number.isFinite(b.bytes)) {
      const lim = b.bytes + BUDGET.extraBytes, ok = r.bytes <= lim;
      lines.push(`${ok ? 'ok  ' : 'FAIL'} ${prof} download ${(r.bytes / 1048576).toFixed(2)} MB <= ${(lim / 1048576).toFixed(2)} MB`);
      if (!ok) fails.push(`${prof} bytes`);
    }
  }
  return { fails, lines };
}

async function main() {
  const raw = opt('url', 'http://localhost:8914/?solo&autostart');
  const u = new URL(raw);
  u.searchParams.set('perf', 'quiet');
  if (!u.searchParams.has('autostart')) u.searchParams.set('autostart', '');
  // a week on the clock, so the 2026 pair are still buried and no end screen covers the view (ignored once the pair logic is gone)
  if (!u.searchParams.has('deadline')) u.searchParams.set('deadline', '604800');
  const url = u.toString().replace(/=(&|$)/g, '$1');
  const site = u.searchParams.get('site') || 'capitol';
  const want = opt('poses', '') ? opt('poses').split(',') : null;
  const poses = posesFor(site).filter((p) => !want || want.includes(p.name));
  const profiles = opt('profiles', 'phone,desktop').split(',').filter((p) => PROFILES[p]);
  const warm = +opt('warm', 2500), sample = +opt('sample', 3000), windows = Math.max(1, +opt('windows', 3) | 0), rounds = Math.max(1, +opt('rounds', 3) | 0), seed = !has('no-seed');

  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu', '--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
  let commit = null; try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT }).toString().trim(); } catch {}
  const run = { at: new Date().toISOString(), commit, url, site, chrome: browser.version(), node: process.version, warmMs: warm, sampleMs: sample, windows, rounds, seeded: seed,
    note: 'work ms = main-thread time of the rendering animation-frame callback; frame ms = interval between rendered frames; busy ms = all main-thread task time per rendered frame (CDP TaskDuration). Chrome CPU throttling suspends the main thread in slices, so short frames often escape it: phone work ms is a floor, not a phone measurement.', profiles: {} };
  try {
    for (const p of profiles) run.profiles[p] = await runProfile(browser, p, url, poses, warm, sample, windows, seed, rounds);
  } finally { await browser.close(); }

  if (has('json')) console.log(JSON.stringify(run, null, 1));
  else {
    for (const [prof, r] of Object.entries(run.profiles)) {
      console.log(`${prof} ${r.viewport.width}x${r.viewport.height} cpu x${r.throttle}  download ${(r.bytes / 1048576).toFixed(2)} MB in ${r.files} files  gpu ${JSON.stringify(r.gpu)}`);
      for (const [pose, s] of Object.entries(r.poses)) {
        console.log(`  ${pose.padEnd(9)} calls ${String(s.calls.p50).padStart(4)} (max ${String(s.calls.max).padStart(4)}${s.calls.peak !== undefined ? `, peak ${s.calls.peak}, windows ${s.calls.each.join('/')}` : ''})  tris ${String(s.tris.p50).padStart(7)}  work ${s.workMs.p50.toFixed(2).padStart(6)} / ${s.workMs.p95.toFixed(2).padStart(6)} ms  frame ${s.frameMs.p50.toFixed(2).padStart(6)} / ${s.frameMs.p95.toFixed(2).padStart(6)} ms  busy ${s.busyMs.toFixed(2).padStart(6)} ms  (${s.frames} frames)`);
      }
      if (r.errors.length) console.log('  errors: ' + r.errors.join(' | '));
    }
  }
  if (has('write')) {
    const path = resolve(ROOT, opt('write', BASELINE));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(run, null, 1) + '\n');
    console.log('wrote ' + path);
  }
  if (has('gate')) {
    const base = JSON.parse(readFileSync(resolve(ROOT, opt('gate', BASELINE)), 'utf8'));
    const slack = Number(opt('slack', site === 'capitol' ? BUDGET.hubSlack : BUDGET.siteSlack));
    const { fails, lines } = gate(run, base, slack);
    for (const l of lines) console.log(l);
    if (fails.length) { console.log('perfcheck gate FAILED: ' + fails.join(', ')); process.exitCode = 1; }
    else console.log('perfcheck gate passed');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.message || e); process.exit(2); });
