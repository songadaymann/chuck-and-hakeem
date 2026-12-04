// Film the LIVE dig: real piles, real players. Joins the live server as one hidden "camera" player, flies scripted
// camera moves over the dig sites and records the game's own canvas in real time (MediaRecorder), then upscales with
// nearest-neighbour so the pixels stay crisp.
//   node tools/livefilm.mjs [--tall] [--only a,b] [--stills] [--presenter] [--url https://...] [--site ny] [--list] [--out shots/live/DATE]
// --site: which site to film (the Capitol if left out). The moves come from the piles the page actually shows there
// (src/shots.js: a grand orbit and an overhead of the site, then a dive, orbit, rise and face move for each pile). At
// the Capitol, while the old Chuck and Hakeem piles are on show, the named moves below are used instead.
// --list: print the moves for that site and stop.  --url: e.g. http://localhost:8795 for a local wrangler dev.
// --tall: 1080 x 1920 instead of 1920 x 1080.  --stills: also save a PNG at the start, middle and end of each move.
// --presenter: leave room for somebody keyed over the picture, as the staged shots do (tools/SHOTS.md, "The framing
// rule"): upright, the picture is lifted so the subject sits in the top half; in 16:9 it slides into the left two thirds.
// Needs Chrome and ffmpeg. The page is muted. Everything lands in shots/live/ (git-ignored).
import { chromium } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { siteMoves } from '../src/shots.js';

const a = process.argv.slice(2), has = (k) => a.includes('--' + k), opt = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const tall = has('tall'), stills = has('stills'), presenter = has('presenter');
const VW = tall ? 540 : 960, VH = tall ? 960 : 540, SCALE = 2;
const day = new Date().toISOString().slice(0, 10);
const out = opt('out', join('shots', 'live', day)); mkdirSync(out, { recursive: true });
const site = opt('url', 'https://dig-them-out.novox-robot.workers.dev/'), siteId = opt('site', ''), list = has('list');
const FFMPEG = process.env.FFMPEG || 'ffmpeg';

// Piles: Chuck at (-50, 10), Hakeem at (50, 10); +z is the west front (the Mall side), the dome is at the origin.
// Each key: [camX, camY, camZ, lookX, lookY, lookZ, fov]. The move runs through the keys on a smooth curve.
const C = [-50, 10], H = [50, 10];
const orbitKeys = (cx, cz, r, h, ly, a0, a1, fov, n = 7) => Array.from({ length: n }, (_, i) => { const t = a0 + (a1 - a0) * i / (n - 1); return [cx + Math.sin(t) * r, h, cz + Math.cos(t) * r, cx, ly, cz, fov]; });
// The old Capitol pair's moves (the live dig of November 2026).
const LEGACY = [
  { name: 'grand-orbit', secs: 14, near: H, keys: orbitKeys(0, 10, 165, 95, 12, -0.9, 0.9, 50) },
  { name: 'dive-hakeem', secs: 11, near: H, keys: [[190, 150, 230, 50, 15, 10, 55], [130, 80, 150, 50, 18, 10, 55], [80, 30, 75, 50, 22, 10, 58], [62, 20, 52, 48, 26, 8, 62]] },
  { name: 'dive-chuck', secs: 11, near: C, keys: [[-190, 150, 230, -50, 15, 10, 55], [-130, 80, 150, -50, 18, 10, 55], [-80, 30, 75, -50, 22, 10, 58], [-62, 20, 52, -48, 26, 8, 62]] },
  { name: 'low-flyby', secs: 12, near: H, keys: [[-130, 9, 78, -50, 18, 10, 60], [-40, 11, 70, -30, 18, 10, 60], [40, 11, 70, 30, 18, 10, 60], [130, 9, 78, 50, 18, 10, 60]] },
  { name: 'crane-reveal', secs: 12, near: H, keys: [[50, 3, 52, 50, 14, 10, 62], [52, 20, 80, 45, 16, 8, 60], [40, 70, 140, 10, 14, 5, 56], [0, 120, 190, 0, 10, 0, 52]] },
  { name: 'overhead', secs: 12, near: C, keys: [[-60, 170, 60, -10, 0, 8, 55], [0, 185, 62, 0, 0, 9, 55], [60, 170, 60, 10, 0, 8, 55]] },
  { name: 'hakeem-orbit', secs: 14, near: H, keys: orbitKeys(H[0], H[1], 70, 38, 16, -0.3, 1.9, 58) },
  { name: 'chuck-orbit', secs: 14, near: C, keys: orbitKeys(C[0], C[1], 70, 38, 16, 0.3, -1.9, 58) },
  { name: 'hakeem-push', secs: 9, near: H, keys: [[62, 22, 78, 50, 30, 10, 58], [58, 28, 52, 50, 31, 10, 52], [54, 32, 30, 50, 32, 10, 46]] },
  { name: 'behind-dome', secs: 12, near: H, keys: [[-40, 80, -190, 0, 30, 20, 60], [0, 100, -165, 0, 28, 35, 60], [40, 115, -140, 0, 24, 45, 60]] },
  // Since November 18 Hakeem's side is a bare notch under a DUG OUT sign, and what there is to see is Chuck's. Three moves for that:
  // up from the lawn at his feet to the whole west front; round his head and shoulders; and along the front from the empty notch to him.
  { name: 'chuck-rise', secs: 13, near: C, keys: [[-46, 5, 64, -50, 24, 10, 62], [-40, 24, 96, -48, 24, 10, 60], [-20, 62, 150, -14, 18, 8, 56], [0, 105, 205, 0, 12, 4, 52]] },
  { name: 'chuck-halo', secs: 12, near: C, keys: orbitKeys(C[0], C[1], 52, 36, 30, 0.95, -0.95, 55) },
  { name: 'empty-to-chuck', secs: 13, near: C, keys: [[104, 14, 84, 50, 22, 8, 60], [44, 16, 92, 30, 22, 8, 60], [-20, 18, 92, -36, 24, 10, 60], [-78, 20, 78, -50, 28, 10, 58]] },
];
const only = opt('only', '') ? opt('only').split(',') : null;

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu', '--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: VW, height: VH }, deviceScaleFactor: SCALE });
page.on('pageerror', (e) => console.error('page error:', e.message));
const u = new URL(site); u.searchParams.set('rh', VH); if (siteId) u.searchParams.set('site', siteId);
await page.goto(u.href, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game && !document.getElementById('play').disabled, null, { timeout: 90000 });
await page.evaluate(() => document.getElementById('play').click());
await page.waitForFunction(() => window.__game.started && window.__game.net.online, null, { timeout: 60000 });
// a clean picture: nothing but the world (name tags float in it and stay)
await page.addStyleTag({ content: 'body > *:not(#c) { display: none !important; } #c { display: block !important; }' });
await page.evaluate((view) => {
  const g = window.__game;
  if (view) { g.view = view; g.resize(); }
  g.player.avatar.setVisible(false);
  g.testInput = { x: 0, z: 0, run: false, dig: false };
  // the camera driver: a Catmull-Rom curve through the keys, eased at both ends
  const CAM = { pos: [0, 0, 0], look: [0, 0, 0], fov: 55 };
  const cr = (p0, p1, p2, p3, t) => 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
  window.__fly = (keys, secs) => new Promise((done) => {
    const n = keys.length - 1, t0 = performance.now();
    const step = () => {
      let u = Math.min(1, (performance.now() - t0) / 1000 / secs); u = u * u * (3 - 2 * u);
      const s = u * n, i = Math.min(n - 1, Math.floor(s)), t = s - i, k = (j) => keys[Math.max(0, Math.min(n, j))];
      const v = Array.from({ length: 7 }, (_, c) => cr(k(i - 1)[c], k(i)[c], k(i + 1)[c], k(i + 2)[c], t));
      CAM.pos = v.slice(0, 3); CAM.look = v.slice(3, 6); CAM.fov = v[6] * (innerWidth < innerHeight ? 1.3 : 1); g.cam = CAM;
      if (u < 1) requestAnimationFrame(step); else done();
    };
    step();
  });
  window.__rec = () => {
    const stream = document.getElementById('c').captureStream(30), chunks = [];
    const r = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp9', videoBitsPerSecond: 30e6 });
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    r.start(500);
    return () => new Promise((res) => { r.onstop = async () => { const b = new Blob(chunks, { type: 'video/webm' }); const buf = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000)); res(btoa(s)); }; r.stop(); });
  };
}, presenter ? (tall ? [0, 0.16] : [0.14, 0.05]) : null);
// what is here: the piles as this page shows them (src/shots.js pilesOf, inlined: the page has its own copy of that module)
const here = await page.evaluate(() => {
  const g = window.__game;
  return { site: g.site.id, piles: (g.piles?.list || []).map((p) => ({ id: p.id, name: p.giant?.cfg?.name, x: p.giant?.x ?? 0, z: p.giant?.z ?? 0, L: p.giant?.L || 1, facing: p.giant?.root?.userData.facing ?? 0, base: p.giant?.root?.userData.baseY ?? 0 })) };
});
const legacy = here.site === 'capitol' && here.piles.some((p) => p.id === 'chuck-capitol') && here.piles.some((p) => p.id === 'hakeem-capitol');
const SHOTS = legacy ? LEGACY : siteMoves(here.piles, { site: here.site });
const todo = SHOTS.filter((s) => !only || only.includes(s.name));
if (only && here.site === 'capitol') for (const l of LEGACY) if (only.includes(l.name) && !todo.includes(l)) todo.push(l);   // the old moves on request, whatever is on show
console.log(JSON.stringify({ online: true, site: here.site, piles: here.piles.map((p) => p.id), room: await page.evaluate(() => window.__game.net.room), remotes: await page.evaluate(() => window.__game.net.remotes.size), moves: todo.map((s) => s.name) }));
if (list) { await browser.close(); process.exit(0); }

const W = VW * SCALE, Hh = VH * SCALE;
for (const s of todo) {
  // stand the hidden camera player by the pile in frame, so its diggers are the ones drawn (the old moves name the
  // pile's middle, and stand 42 m in front of it; the site moves name the spot itself)
  await page.evaluate(([[x, z], ahead]) => { const g = window.__game, p = g.player; const zz = z + ahead; p.pos.set(x, g.surface(x, zz), zz); p.vel.set(0, 0, 0); }, [s.near, LEGACY.includes(s) ? 42 : 0]);
  await page.evaluate(([k]) => { const g = window.__game; g.cam = { pos: k.slice(0, 3), look: k.slice(3, 6), fov: k[6] }; }, [s.keys[0]]);
  await page.waitForTimeout(2500);   // let the nearby diggers come into view
  const stop = await page.evaluateHandle(() => window.__rec());
  const flying = page.evaluate(([keys, secs]) => window.__fly(keys, secs), [s.keys, s.secs]);
  if (stills) for (const [tag, wait] of [['a', 0.1], ['b', 0.4], ['c', 0.4]]) { await page.waitForTimeout(s.secs * 1000 * wait); await page.screenshot({ path: join(out, `${s.name}-${tall ? 'tall' : 'wide'}-${tag}.png`) }); }
  await flying;
  const b64 = await stop.evaluate((fn) => fn());
  const webm = join(out, `.${s.name}.webm`), mp4 = join(out, `${s.name}-${tall ? 'tall' : 'wide'}.mp4`);
  writeFileSync(webm, Buffer.from(b64, 'base64'));
  const r = spawnSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', webm, '-vf', `scale=${W}:${Hh}:flags=neighbor,fps=30`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4]);
  rmSync(webm, { force: true });
  console.log(JSON.stringify({ shot: s.name, mp4, ok: r.status === 0, err: r.stderr?.toString().slice(0, 300) || undefined }));
}
await browser.close();
