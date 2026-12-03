import '@fontsource/silkscreen/latin-400.css';
import '@fontsource/silkscreen/latin-700.css';
import * as THREE from 'three';
import { CFG, randomName, validName, validCode, digMul, toolShare } from './config.js';
import { snap, ps1ify, FONT } from './ps1.js';
import { load } from './assets.js';
import { DirtGrid } from '../shared/grid.js';
import { ST } from '../shared/proto.js';
import { PILES } from '../shared/piles.js';
import { Registry, Piles, siteFromQuery, siteOf, statusOfSt, viewOf } from './piles/registry.js';
import * as pileset from './piles/pileset.js';
import { mockHi } from './piles/mock.js';
import { buildSite, groundAt, preloads } from './sites/index.js';
import { Player } from './player.js';
import { Lobby } from './lobby.js';
import { Hud, pctText } from './hud.js';
import { Net } from './net.js';
import { Touch } from './touch.js';
import { makeBus } from './bus.js';
import { at } from './base.js';
import { loadPlugins } from './plugins/index.js';

const $ = (id) => document.getElementById(id);
const q = new URLSearchParams(location.search);
// The key keeps its old name so who you are carries over; what is in it is v:3 (pile progress and practice dirt by
// pile id, mounds by site). A v:2 save keeps your look, name, code and last visit; its practice dirt is dropped.
const SAVE = 'dig-them-out-v2';
const MOVED = 'dig-them-out-moved';   // sessionStorage: why this page was reloaded onto another site
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.3, 1500);
const pad = (n) => String(n).padStart(2, '0');
// This page shows one site (?site=<id>, the hub if missing or unknown). Going somewhere else is a page reload.
const site = siteOf(siteFromQuery(q));
// ?deadline=<seconds> puts every pile on a clock that long from now, for testing
const fixedDeadline = Number(q.get('deadline')) > 0 ? Date.now() + Number(q.get('deadline')) * 1000 : null;
const MILESTONES = [[0.1, 'A TENTH OF THE WAY'], [0.25, 'A QUARTER DUG'], [0.5, 'HALFWAY OUT'], [0.75, 'THREE QUARTERS: HE IS WOBBLING'], [0.9, 'NEARLY OUT']];

const game = {
  solo: q.has('solo'),   // ?solo keeps everything in this browser and never connects
  site,                  // the site this page shows: a record of shared/piles.js SITES
  scene, camera, renderer, fields: [], giants: [], started: false, over: null, time: 0,
  piles: null,    // the piles here (src/piles/registry.js Piles): list, byW, byId, indexOf, at(x, z), reg (defs, rows, sites)
  me: null,       // what the server knows about you beyond your total (hi.me: inv, pc, eq, local, founder, st2, shifts, away, voice)
  bus: makeBus(), plugins: {}, sceneryMods: {},   // what happens is announced on the bus (src/EVENTS.md); add-ons in src/plugins listen
  cam: null,      // { pos: [x, y, z], look: [x, y, z], fov? } takes the camera away from the player (trailers, tests)
  shake: 0,       // metres of camera shake right now; set it with Math.max and it dies away by itself
  view: null,     // [fx, fy]: slide the picture by this fraction of the screen (fy > 0 lifts the subject toward the top)
  solids: [],     // buildings the player cannot walk into: { x0, x1, z0, z1 }
  ready: false,
  // Per pile, in game.fields order, from the World's row for it (proto.js PL): its state code (proto.js ST), what one
  // bite counts for right now (rate), the pace (q, au, pm), whether the server calls it dug (dn), its clock, and how
  // many people dig it across every room (dg).
  st: [], rate: [], m0: [], q: [], au: [], pm: [CFG.pace.min, CFG.pace.max, CFG.pace.boost], dn: [], deadlines: [], told: [], notice: '',
  // the numbers that grow with the crowd: cubic metres everyone has dug in total, people on each pile right now, calls made to Congress
  tot: 0, dg: [], calls: 0, nests: 0, kills: 0,
  // the lobbies' dirt bomb in progress here, if any: { id, i, w, lobby, start, hit, end } in this browser's Date.now() (see CFG.bomb);
  // bombs = how many have been dropped in all. While one is on, nobody digs: everything stops for the dirt storm.
  bomb: null, bombs: 0,
  storming() { const b = this.bomb, now = Date.now(); return !!b && now >= b.start && now < b.end; },
  // practice pile / testing: a bomb that only this browser sees (the dirtbomb add-on runs the show; this does the dirt)
  fakeBomb(i = 0, lobby = null) {
    const f0 = this.fields[i];
    if (!f0) return;
    const now = Date.now(), B = CFG.bomb, id = -now, w = this.piles.list[i]?.w;
    this.bomb = { id, i, w, lobby: lobby || CFG.lobbies[this.bombs % CFG.lobbies.length].id, start: now, hit: now + B.warnSec * 1000, end: now + B.stormSec * 1000, fake: true };
    this.bombs++;
    this.bus.emit('dirtBomb', { ...this.bomb, late: false });
    setTimeout(() => { const f = this.fields[i]; if (this.bomb?.id !== id || f !== f0) return; const g = new DirtGrid(f.giant); g.h.set(f.h); g.refill(f.total * B.most); f.regrow(g.toCm()); this.bus.emit('regrow', { giant: i, w, field: f }); }, B.warnSec * 1000);
  },
  out(i) { return !!this.fields[i] && (this.fields[i].done || !!this.dn[i]); },   // the server has the last word on "done", and keeps it through a dropped connection: dirt never goes back up
  // buried (can be dug) / dug (out) / lost (in, lost, ducked, or a deadline pile whose clock ran out) / closed (not in play)
  status(i) {
    if (!this.fields[i]) return 'closed';
    if (this.out(i)) return 'dug';
    const s = statusOfSt(this.st[i]);
    if (s !== 'buried' || this.st[i] === ST.out) return s;
    return this.piles.list[i]?.def.mode === 'deadline' && Date.now() >= this.deadlines[i] ? 'lost' : 'buried';
  },
  // out in real life: everyone's tools are supercharged until the game catches up
  supercharged(i) { return this.st[i] === ST.out && !this.out(i); },
  // The per-pile arrays above, from the registry (after new rows or a rebuilt pile set).
  syncArrays() {
    const P = this.piles, n = P.list.length;
    P.list.forEach((p, i) => {
      const r = P.reg.row(p.w) || {}, d = p.def, st = P.reg.st(p.w);
      this.st[i] = st;
      this.rate[i] = Number.isFinite(r.mul0) && r.mul0 > 0 ? r.mul0 : CFG.pace.solo;
      this.m0[i] = Number.isFinite(r.mul0) ? r.mul0 : null;   // the server's raw tier-0 rate (0: resting or at a layer gate)
      this.q[i] = r.q || 0; this.au[i] = !!r.au; this.dg[i] = r.dg || 0;
      this.dn[i] = st === ST.dug || st === ST.won;
      this.deadlines[i] = fixedDeadline ?? (r.deadlineMs || d.deadline || r.dueMs || Date.parse(d.primary) || Infinity);
    });
    for (const a of [this.st, this.rate, this.m0, this.q, this.au, this.dg, this.dn, this.deadlines, this.told]) a.length = Math.min(a.length, n);
  },
  // News from the server (hi, w): each pile's row, the pace, the crowd's totals, the bomb here, every mound's health.
  world(m, first) {
    const P = this.piles;
    if (Array.isArray(m.pl)) P.reg.applyPl(m.pl);
    if (Array.isArray(m.pm) && m.pm.length === 3) this.pm = m.pm;
    for (const k of ['tot', 'calls', 'nests', 'kills', 'bombs']) if (Number.isFinite(m[k])) this[k] = m[k];
    // bombs: [{ id, w, lobby, kind, hit, end, vol }]; only one on a pile here is ours. A bomb is news once, when its id
    // is new; the times come as "milliseconds from now" so clocks need not agree.
    const list = Array.isArray(m.bomb) ? m.bomb : m.bomb ? [m.bomb] : [], b = list.find((x) => x && P.indexOf(x.w) >= 0);
    if (b && b.id !== this.bomb?.id) {
      const now = Date.now(), i = P.indexOf(b.w);
      this.bomb = { id: b.id, i, w: b.w, lobby: b.lobby, kind: b.kind, hit: now + b.hit, end: now + b.end, start: now + b.hit - CFG.bomb.warnSec * 1000 };
      this.bus.emit('dirtBomb', { ...this.bomb, late: b.hit < CFG.bomb.warnSec * 1000 - 1500 });
    } else if ('bomb' in m && !b && this.bomb && !this.bomb.fake) this.bomb = null;
    this.notice = typeof m.notice === 'string' ? m.notice : '';
    if (m.mounds) this.lobby?.apply(m.mounds, first);
    this.syncArrays();
  },
  // Reload this page onto another site (the server sent us elsewhere, or travel). Progress is saved first.
  relocate(to, why = 'travel') {
    if (this.started) this.save();
    try { sessionStorage.setItem(MOVED, JSON.stringify({ from: this.site.id, to, why, start: this.started })); } catch (e) { /* private window */ }
    const u = new URL(location.href); u.searchParams.set('site', to); location.replace(u.href);
  },
  clock(i) {
    if (!Number.isFinite(this.deadlines[i])) return '';
    const s = Math.max(0, Math.floor((this.deadlines[i] - Date.now()) / 1000));
    return `${Math.floor(s / 86400)}d ${pad(Math.floor(s / 3600) % 24)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
  },
  // height of whatever you would stand on at a point: dirt if there is a pile there, else the site's ground
  // (lawn / terrace / roof at the hub). Piles are found through a coarse bucket grid, so many piles cost no more.
  ground: groundAt(site),
  surface(x, z) { const f = this.piles?.at(x, z); return f ? f.heightAt(x, z) : this.ground(x, z); },
  // k < 1 is a weakened dig (status effects); the server applies the same factor. The pile itself drops by the dig
  // times the current rate, but what comes back (and counts toward your next tool) is the full-strength volume.
  digAt(x, z, r, depth, k = 1, bought = false) {
    let vol = 0;
    const f = this.piles.at(x, z), i = f ? this.fields.indexOf(f) : -1;
    if (f && this.status(i) === 'buried') {
      // same sum as the server: your share of the pile's allowed speed, multiplied up by your tool
      // Online, a layered/quota pile goes at the server's own rate (pl mul0, scaled to this tool); 0 = resting or at a
      // layer gate: a scuff for show, nothing dug and nothing sent (W2 integration, C2's problem-5 root cause).
      const tier = this.player.toolIndex, m0 = this.m0[i];
      const rate = this.au[i] && this.net.online ? digMul(this.q[i] || 0, tier, this.pm)
        : this.net.online && m0 != null ? m0 * toolShare(tier, this.pm[2]) / toolShare(0, this.pm[2]) : this.rate[i] || 1;
      if (rate > 0) vol += f.dig(x, z, r, depth * rate) / rate;
      if (rate < 1) f.scuff(x, z, r, depth * (1 - Math.max(0, rate)));   // the rest of the bite, for show (CFG.feel)
    }
    if (vol > 0) { const y = this.surface(x, z); this.puff(x, y + 0.3, z, Math.min(22, 8 + r * 3), r); this.dirty = true; this.net.dig(x, z, k, bought); this.bus.emit('dig', { x, y, z, r, vol, tier: this.player.toolIndex, tool: CFG.tools[this.player.toolIndex] }); }
    return vol;
  },
  // Somebody else's bite, as seen from here: the same show (a dent, flying dirt) and none of the sums.
  remoteBite(r, tool) {
    if (this.storming()) return;
    const x = r.pos.x + Math.sin(r.yaw) * tool.reach, z = r.pos.z + Math.cos(r.yaw) * tool.reach;
    const f = this.piles.at(x, z), i = f ? this.fields.indexOf(f) : -1;
    if (!f || this.status(i) !== 'buried' || f.heightAt(x, z) - f.floorAt(x, z) < 0.2) return;
    f.scuff(x, z, tool.r, tool.depth * 0.8);
    const y = this.surface(x, z);
    if (r.avatar) this.puff(x, y + 0.3, z, Math.min(10, 4 + tool.r), tool.r);
    this.bus.emit('remoteDig', { x, y, z, tier: r.tier, tool, near: !!r.avatar });
  },
  // A burst of n clods. `color` (optional) tints them: water, paper, confetti.
  puff(x, y, z, n, spread = 1, color = null) {
    for (let i = 0; i < n; i++) {
      const k = clodI++ % CLODS, c = clods[k];
      c.p.set(x + (Math.random() - 0.5) * spread, y, z + (Math.random() - 0.5) * spread);
      c.v.set((Math.random() - 0.5) * 6, 4 + Math.random() * 6, (Math.random() - 0.5) * 6).multiplyScalar(0.6 + spread * 0.25);
      c.sx = Math.random() * 8; c.sz = Math.random() * 8;
      c.s = (0.5 + Math.random() * 0.9) * (0.6 + spread * 0.3); c.life = 5;
      clodMesh.setColorAt(k, color == null ? BROWNS[k % 3] : clodTint.set(Array.isArray(color) ? color[k % color.length] : color));
    }
    clodMesh.instanceColor.needsUpdate = true; clodsLive = 1;
  },
  // Online, the server keeps the dirt, the mounds and your total; the browser only remembers who you are and how far
  // each pile was when you last saw it (by pile id, so other sites' piles keep theirs).
  save() {
    if (!this.player) return;
    const p = this.player, pct = { ...(saved?.pct || {}) };
    for (const x of this.piles.list) pct[x.id] = x.field.progress;
    const d = { v: 3, char: p.char, name: p.name, seen: Date.now(), site: this.site.id, pct };
    if (this.solo) {
      d.dug = p.dug; d.dirt = { ...(saved?.dirt || {}) }; d.mounds = { ...(saved?.mounds || {}), [this.site.id]: this.lobby.save() };
      for (const x of this.piles.list) d.dirt[x.id] = x.field.save();
    }
    saved = d;
    try { localStorage.setItem(SAVE, JSON.stringify(d)); } catch (e) { /* private window */ }
  },
};
window.__game = game;

// Flying dirt clods: one instanced mesh for all of them, each alive until it lands.
const CLODS = 180, BROWNS = [0x6f5334, 0x8a6a45, 0x4f3a24].map((c) => new THREE.Color(c));
const clodMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), ps1ify(new THREE.MeshLambertMaterial()), CLODS);
const clods = Array.from({ length: CLODS }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), rx: 0, rz: 0, sx: 0, sz: 0, s: 1, life: 0 }));
const clodDummy = new THREE.Object3D(), clodTint = new THREE.Color(), NOWHERE = new THREE.Matrix4().makeScale(0, 0, 0);
let clodI = 0, clodsLive = 0;
for (let i = 0; i < CLODS; i++) { clodMesh.setMatrixAt(i, NOWHERE); clodMesh.setColorAt(i, BROWNS[i % 3]); }
clodMesh.frustumCulled = false;
scene.add(clodMesh);
function stepClods(dt) {
  if (!clodsLive) return;
  clodsLive = 0;
  for (let i = 0; i < CLODS; i++) {
    const c = clods[i];
    if (c.life <= 0) continue;
    c.v.y -= 20 * dt; c.p.addScaledVector(c.v, dt); c.rx += c.sx * dt; c.rz += c.sz * dt;
    if ((c.life -= dt) <= 0 || (c.v.y < 0 && c.p.y < game.surface(c.p.x, c.p.z))) { c.life = 0; clodMesh.setMatrixAt(i, NOWHERE); continue; }
    clodDummy.position.copy(c.p); clodDummy.rotation.set(c.rx, 0, c.rz); clodDummy.scale.setScalar(c.s); clodDummy.updateMatrix();
    clodMesh.setMatrixAt(i, clodDummy.matrix); clodsLive++;
  }
  clodMesh.instanceMatrix.needsUpdate = true;
}

let saved = null;   // game.save() above reads and updates it
try { saved = JSON.parse(localStorage.getItem(SAVE) || 'null'); } catch (e) { /* ignore */ }
// v:2 kept progress by the pile's position in the list (0 Chuck, 1 Hakeem); its practice dirt and mounds are dropped
if (saved && saved.v === 2) {
  const pct = {};
  (Array.isArray(saved.pct) ? saved.pct : []).forEach((v, i) => { const id = PILES.find((p) => p.w === i)?.id; if (id && Number.isFinite(v)) pct[id] = v; });
  saved = { v: 3, char: saved.char, name: saved.name, seen: saved.seen, pct, dug: saved.dug };
}
if (saved && (saved.v !== 3 || typeof saved !== 'object')) saved = null;
if (saved && (typeof saved.pct !== 'object' || !saved.pct || Array.isArray(saved.pct))) saved.pct = {};
// for a welcome back: pct is filled in game.fields order whenever the piles here are built (byId keeps every pile's)
game.lastVisit = saved && saved.seen ? { seen: saved.seen, byId: { ...saved.pct }, pct: [] } : null;
let moved = null;   // this page was reloaded onto this site by relocate(): { from, to, why, start }
try { moved = JSON.parse(sessionStorage.getItem(MOVED) || 'null'); sessionStorage.removeItem(MOVED); } catch (e) { /* ignore */ }
if (moved && moved.to !== site.id) moved = null;

// Start every download now, all at once; the awaits further down find them already on their way.
const roster = CFG.people.slice();
let who = roster.indexOf(saved?.char);
if (who < 0) who = Math.floor(Math.random() * roster.length);
for (const u of preloads(site)) load(u);
for (const f of ['world/lobby_mound', 'world/briefcase', 'tools/shovel']) load(`/models/${f}.glb`);
// The piles this site has, as the World would make them, until the server's own arrive: under ?solo for good, online
// as the warm-up piles you can dig while the connection opens (src/piles/mock.js).
const boot = mockHi(site.id, Date.now(), { solo: game.solo, deadlineSecs: q.get('deadline') });
const reg = new Registry(site.id);
reg.setDefs(boot.piles); reg.applyPl(boot.pl); reg.setSites(boot.sites);
pileset.preload(reg.here().map(viewOf));
load(`/models/${roster[who]}.glb`, { alpha: true });
// signs are drawn with these; a font that stalls is not worth waiting more than a few seconds for
const fontsReady = Promise.race([Promise.all(['20px "Rubik Dirt"', '20px Silkscreen', 'bold 20px Silkscreen'].map((f) => document.fonts.load(f))).catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
const LOADING = ['trucking in the dirt...', 'burying the leadership...', 'briefing the lobbyists...', 'sharpening one (1) shovel...', 'asking them nicely one last time...'];
let loadI = 0;
const loadTimer = setInterval(() => { $('loading').textContent = LOADING[loadI++ % LOADING.length]; }, 900);

function resize() {
  // 300 pixels along the short side: a phone held upright gets as many pixels as a desktop (?rh= forces an exact height)
  const w = innerWidth, h = innerHeight, tall = w < h;
  const rh = Math.max(120, Math.min(1080, Number(q.get('rh')) || (tall ? Math.round(300 * h / w) : 300))), rw = Math.round(rh * w / h);
  renderer.setSize(rw, rh, false);
  camera.aspect = w / h;
  camera.fov = game.cam?.fov || (tall ? 72 : 55);   // upright screens see a wider slice, or the two men never fit
  // on the start screen the panel takes the left (or, on a narrow screen, the bottom), so slide the view over to keep you in the clear
  if (game.view) camera.setViewOffset(rw, rh, Math.round(rw * game.view[0]), Math.round(rh * game.view[1]), rw, rh);
  else if (game.started) camera.clearViewOffset(); else if (w < 700) camera.setViewOffset(rw, rh, 0, Math.round(rh * 0.24), rw, rh); else camera.setViewOffset(rw, rh, -Math.round(rw * 0.2), 0, rw, rh);
  camera.updateProjectionMatrix();
  snap.value.set(rw / 2, rh / 2);
}
addEventListener('resize', resize); resize();
game.resize = resize;

// ---- input
const keys = {}; let mouseDig = false, rightDrag = false;
// Is the keyboard busy somewhere else: a field of ours, or one inside mann.cool's shell (its panels live in a shadow
// tree, which document.activeElement does not look into), or the shell's own menu or a panel of its being open.
const typing = () => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return (!!a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable)) || shellBusy(); };
const clearInput = () => { for (const k in keys) keys[k] = false; mouseDig = false; rightDrag = false; touch.clear(); };
const lock = () => { try { canvas.requestPointerLock?.()?.catch?.(() => {}); } catch (e) { /* not allowed here */ } };
game.lock = lock; game.clearInput = clearInput; game.typing = typing;
addEventListener('keydown', (e) => {
  if (typing()) return;
  keys[e.code] = true;
  if (e.code === 'Space') e.preventDefault();
  if (e.code === 'KeyE' && !e.repeat && game.started && game.player?.dead <= 0) { game.player.avatar.cheer(2.5); game.bus.emit('cheer', { x: game.player.pos.x, y: game.player.pos.y, z: game.player.pos.z, self: true }); }   // E: throw your arms up; everyone near you sees it
  if (q.has('debug')) debugKey(e.code);
});
addEventListener('keyup', (e) => { keys[e.code] = false; if (e.code === 'MetaLeft' || e.code === 'MetaRight') clearInput(); });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
const touch = game.touch = new Touch(canvas, game);

// ---- mann.cool's shell. Under mann.cool/leave/ the site lays its own controls over the game: the way back to
// mann.cool at the top left, tip and menu buttons at the top right (worker/index.js adds its script to the page). The
// stylesheets move the HUD out from under them, on seeing its <mann-cool-game-shell> element; this is the rest: where
// its buttons are, for whatever places itself by sums, and who has the keyboard. On the game's own address there is
// no shell and none of this ever runs.
let shellRoot = null, shellBoxes = [];
game.shellRects = () => shellBoxes;   // its buttons (and its menu while open) as screen boxes, hard shadows included
function shellBusy() { return !!shellRoot && !!(shellRoot.querySelector('.backdrop:not([hidden])') || (shellRoot.activeElement && shellRoot.querySelector('.menu:not([hidden])'))); }
customElements.whenDefined('mann-cool-game-shell').then(() => {
  const root = document.querySelector('mann-cool-game-shell')?.shadowRoot;
  if (!root) return;
  shellRoot = root;
  const measure = () => {
    shellBoxes = [];
    for (const [sel, shadow] of [['.home', 4], ['.action', 4], ['.menu', 6]]) for (const el of root.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width && r.height) shellBoxes.push({ left: r.left, top: r.top, right: r.right + shadow, bottom: r.bottom + shadow });
    }
    const home = root.querySelector('.home')?.getBoundingClientRect();
    if (home?.width) document.documentElement.style.setProperty('--mc-home', Math.ceil(home.right) + 12 + 'px');   // where MENU and SOUND start when they sit beside it (a phone on its side)
  };
  let wasOpen = false;
  const changed = () => {
    measure();
    const open = !!root.querySelector('.menu:not([hidden]), .backdrop:not([hidden])');
    if (open && !wasOpen) clearInput();   // nothing stays held down under its menu
    if (!open && wasOpen) root.activeElement?.blur();   // put away again: the keyboard is the game's, and Space does not press its button
    wasOpen = open;
  };
  new MutationObserver(changed).observe(root, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  const sized = new ResizeObserver(measure);
  for (const el of root.querySelectorAll('.home, .actions')) sized.observe(el);
  addEventListener('resize', measure);
  // a press on the game, or on any button of the game's, puts its menu away (a press on the shell itself arrives here as a press on its element)
  addEventListener('pointerdown', (e) => { if (e.target !== root.host) root.querySelector('.menu-button[aria-expanded="true"]')?.click(); }, true);
  changed();
});
// a second mouse button pressed while one is held arrives as a move, not a press, so listen to both
const mouseDown = (e) => { if (e.pointerType !== 'mouse' || !game.started || (game.over && !game.looking) || e.button !== 0 || !(e.buttons & 1)) return; game.net?.reclaim(); if (document.pointerLockElement !== canvas) lock(); mouseDig = true; };
canvas.addEventListener('pointerdown', mouseDown); canvas.addEventListener('pointermove', mouseDown);
addEventListener('mousedown', (e) => { if (e.button === 2) rightDrag = true; });
addEventListener('mouseup', (e) => { if (e.button === 0) mouseDig = false; if (e.button === 2) rightDrag = false; });
addEventListener('blur', clearInput);
// A tab left in the background gives its seat up after half a minute and takes one again when you come back.
let hideT = 0;
document.addEventListener('visibilitychange', () => {
  clearTimeout(hideT);
  if (document.hidden) { clearInput(); hideT = setTimeout(() => game.net?.sleep(), 30000); } else game.net?.wake();
});
addEventListener('pagehide', () => { if (game.started) game.save(); });
// Esc frees the mouse; say how to get it back
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && game.started && !game.over && game.player?.fx.tos <= 0 && $('start').hidden && !document.querySelector('.modal-open')) game.hud?.toast('CLICK THE GAME TO LOOK AROUND', 2.5, 0); });
addEventListener('mousemove', (e) => {
  if ((document.pointerLockElement !== canvas && !rightDrag) || !game.player) return;   // right-drag looks around when the pointer cannot be captured
  game.player.camYaw -= e.movementX * 0.003;
  game.player.camPitch = Math.max(-0.2, Math.min(1.3, game.player.camPitch + e.movementY * 0.003));
});
function debugKey(code) {
  const p = game.player;
  if (code === 'KeyG') { const n = CFG.tools[p.tier + 1]; if (n) p.credit(n.need - p.dug); }
  if (code === 'KeyK') game.lobby.strike(p.pos.x, p.pos.z, 9999, 9999);
  if (code === 'KeyM') { const m = game.lobby.mounds.find((o) => o.hp <= 0); if (m) game.lobby.set(m, CFG.lobby.moundHp, false); }
  if (code === 'KeyJ') for (const f of game.fields) { f.dig(f.giant.x, f.giant.z, 60, 9); }
}

// ---- build everything
const hud = game.hud = new Hud(game);
const net = game.net = new Net(game);
const built = await buildSite(game, site);
let scenery = null;
const sceneryDone = built.scenery.then((s) => { scenery = s; });   // dressing arrives when it is ready; the game does not wait for it
// The piles: pileset.js (C2) builds what you see; the facade keeps game.fields / game.giants in step with the
// registry and rebuilds them when the server's piles here differ from the ones we have.
const piles = game.piles = new Piles(game, reg, pileset.build);
piles.onDispose = (old) => pileset.dispose(game, old);
// One placard per pile on the HUD: its face, how far out it is (hud.js fills them by the giant's cfg.id). Until the
// HUD (C6) makes its own for any pile, the core writes them here whenever the piles change.
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
game.bus.on('piles', ({ list }) => {
  const el = $('giants');
  if (el) el.innerHTML = list.map((p) => { const id = esc(p.giant.cfg.id); return `<div class="man" id="man-${id}"><canvas class="face" id="face-${id}" width="96" height="96"></canvas><b id="pct-${id}"></b><span>${esc(p.def.name)}</span><em id="tag-${id}"></em></div>`; }).join('');
  if (game.lastVisit) game.lastVisit.pct = list.map((p) => game.lastVisit.byId[p.id] || 0);
  game.syncArrays();
});
piles.sync();
if (game.solo && saved?.dirt) for (const p of piles.list) { p.field.restore(saved.dirt[p.id]); p.field.shown = p.field.progress; }
game.world(boot, true);
await piles.ready;
await fontsReady;
const lobby = game.lobby = new Lobby(game);
await lobby.build(game.solo ? saved?.mounds?.[site.id] : null);
const player = game.player = new Player(game);
player.pos.set(site.spawn.x, 0, site.spawn.z);
const plugins = await loadPlugins(game);

// ---- start screen: who you are
if (game.solo && saved?.dug) { player.dug = saved.dug; player.checkTier(); hud.toast('', 0); }
{ let t = player.toolIndex; while (CFG.tools[t].kind !== 'hand') t--; player.avatar.setTier(t); }   // the start screen shows you on foot, tool in hand
player.camPitch = 0.1;
const setName = (n) => { player.name = n; $('name').textContent = n; player.refreshTag(); };
const pick = async (i) => { who = (i + roster.length) % roster.length; $('who').textContent = `${who + 1} of ${roster.length}`; await player.setCharacter(roster[who]); };
setName(validName(saved?.name) ? saved.name : randomName());
await pick(who);
$('prev').onclick = () => { net.chose = true; pick(who - 1); };
$('nextchar').onclick = () => { net.chose = true; pick(who + 1); };
$('rand').onclick = () => { net.chose = true; pick(Math.floor(Math.random() * roster.length)); };
$('rename').onclick = () => { net.chose = true; setName(randomName()); };
$('reset').onclick = () => { if (!confirm('Forget your code and your progress on this device?')) return; localStorage.removeItem(SAVE); localStorage.removeItem('dig-them-out-code'); location.reload(); };
const fmtCode = (c) => (c ? c.match(/.{1,4}/g).join('-') : '');
const showCode = () => { $('codeline').hidden = !net.code || q.has('capture'); $('code').textContent = fmtCode(net.code); };   // the code is a key to your progress: never in a recording
game.onIdentity = () => { showCode(); who = Math.max(0, roster.indexOf(player.char)); $('who').textContent = `${who + 1} of ${roster.length}`; $('name').textContent = player.name; };
$('usecode').onclick = () => {
  const c = $('codein').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!validCode(c)) { $('loading').textContent = 'that does not look like a code (12 characters, never I, L, O, 0 or 1)'; return; }
  // nothing is replaced until the server confirms that code exists
  net.pendingCode = c; net.chose = false; $('loading').textContent = game.started ? 'press KEEP DIGGING to load that code' : 'press START to load that code';
};
showCode();
$('copycode').onclick = () => navigator.clipboard?.writeText(fmtCode(net.code)).then(() => { $('copycode').textContent = 'copied'; }).catch(() => {});
// Pass it on: the phone's own share sheet where there is one, the clipboard otherwise.
const share = (btn) => {
  const url = location.origin + location.pathname, text = player.dug >= 1 ? `I have dug ${Math.floor(player.dug).toLocaleString()} cubic metres to get Chuck and Hakeem out. Grab a shovel.` : 'Chuck and Hakeem are buried at the Capitol and will not leave. Grab a shovel.';
  if (navigator.share) navigator.share({ title: document.title, text, url }).catch(() => {});
  else navigator.clipboard?.writeText(`${text} ${url}`).then(() => { btn.textContent = 'link copied'; }).catch(() => {});
};
game.share = share;
$('sharestart').onclick = () => share($('sharestart'));
$('menubtn').onclick = () => { document.exitPointerLock?.(); clearInput(); $('play').textContent = 'Keep digging'; $('start').hidden = false; };
// the server's word on each pile here, before the socket is even open, so a sign never shows a clock for a pile
// already settled. /api/status v2 lists piles as { w, st, done, deadline } (fields it lacks are left alone).
const crowdLine = () => fetch(at('/api/status')).then((r) => r.json()).then((s) => {
  if (!(s.online >= 0) || game.net.everOnline || (s.v ?? 1) < 2 || !Array.isArray(s.piles)) return;
  for (const e of s.piles) {
    if (!e || piles.indexOf(e.w) < 0) continue;
    const f = {};
    if (Number.isInteger(e.st)) f.st = e.st; else if (e.done) f.st = ST.dug;
    const dl = Number.isFinite(e.deadlineMs) ? e.deadlineMs : Date.parse(e.deadline);
    if (Number.isFinite(dl)) f.deadlineMs = dl;
    reg.patch(e.w, f);
  }
  game.syncArrays();
}).catch(() => {});
if (!game.solo) { crowdLine(); const iv = setInterval(() => (game.started ? clearInterval(iv) : crowdLine()), 10000); }
clearInterval(loadTimer);
$('loading').textContent = '';
$('play').disabled = false; $('play').textContent = 'Start digging';
$('play').onclick = () => {
  if (game.started) {   // back from the menu: a typed code, or a new look or name, takes effect now
    $('start').hidden = true; $('loading').textContent = ''; lock();
    if (!game.solo && (net.pendingCode || net.chose)) net.redial();
    return;
  }
  game.started = true; $('start').hidden = true; $('hud').hidden = false; resize();
  // newcomers do not all stand on one spot, and you start out facing the pile here whose clock runs out first
  // (or the site's first slot when nothing here can be dug)
  player.pos.x += (Math.random() - 0.5) * 30; player.pos.z += (Math.random() - 0.5) * 10;
  const open = game.fields.map((f, i) => i).filter((i) => game.status(i) === 'buried').sort((a, b) => game.deadlines[a] - game.deadlines[b])[0];
  const to = open !== undefined ? game.giants[open].cfg : site.slots?.[0] || { x: 0, z: 0 };
  player.camYaw = player.yaw = Math.atan2(to.x - player.pos.x, to.z - player.pos.z); player.camPitch = innerWidth > innerHeight ? -0.08 : 0.12;   // low enough that his head and clock are in the first frame
  game.save(); if (!game.solo) net.connect(); lock(); game.bus.emit('start');
  if (moved?.why === 'bounced') hud.toast(`${siteOf(moved.from).name} IS NOT OPEN\nyou are at ${site.name}`, 6, 2);
};
if (q.has('autostart') || moved?.start) $('play').onclick();

// ---- loop
const clock = new THREE.Clock();
let saveT = 0, slowT = 0, clockT = 0;
function frame(dt) {
  game.time += dt;
  if (game.started && (!game.over || game.looking)) {
    const input = game.testInput || { x: (keys.KeyA || keys.ArrowLeft ? 1 : 0) - (keys.KeyD || keys.ArrowRight ? 1 : 0) + touch.x, z: (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) + touch.z,
      run: keys.ShiftLeft || keys.ShiftRight || touch.run, dig: keys.Space || mouseDig || touch.dig };
    player.update(dt, input);
    if (!game.storming()) lobby.update(dt);   // in a dirt storm even the lobbyists stop to watch
    if ((saveT += dt) > 10) { saveT = 0; if (game.dirty) { game.dirty = false; game.save(); } }
    if ((slowT += dt) > 0.5) {
      slowT = 0;
      // shared milestones, so the whole crowd sees the pile going down
      game.fields.forEach((f) => { for (const [at, msg] of MILESTONES) if (f.shown < at && f.progress >= at) { hud.toast(`${f.giant.name}: ${msg}`, 4); game.bus.emit('milestone', { giant: f.giant, at, msg }); } f.shown = f.progress; });
      game.giants.forEach((gi, i) => { const sup = game.supercharged(i); if (sup && !game.told[i]) hud.toast(`${gi.cfg.name} IS OUT IN REAL LIFE\nsupercharged tools: finish the job`, 6); game.told[i] = sup; });
      game.giants.forEach((gi, i) => {
        // the moment one of them comes out, or a deadline pile's clock runs out, is the biggest thing that happens here: say so
        const st = game.status(i), name = gi.cfg.name, left = (game.deadlines[i] - Date.now()) / 1000, w = piles.list[i]?.w;
        if (gi.was && st !== gi.was) {
          if (st === 'dug') {
            hud.toast(`${name} IS OUT\nthe country dug him out`, 8, 4);
            for (let k = 0; k < 6; k++) game.puff(gi.cfg.x + Math.cos(k) * 16, game.surface(gi.cfg.x, gi.cfg.z + 20) + 2, gi.cfg.z + 14 + Math.sin(k) * 10, 20, 6);
            game.shake = Math.max(game.shake, 1.2); player.avatar.cheer(4);
          } else if (st === 'lost') hud.toast(`TOO LATE: ${name} IS IN`, 8, 4);
          game.bus.emit('giant', { i, w, giant: gi.cfg, status: st, was: gi.was });
        } else if (!gi.was && st === 'dug') gi.root.visible = false;   // he was already gone when you arrived
        // the countdown toasts are for piles that live by one clock (vote piles); a senator's layer dates are on his board
        if (st === 'buried' && !game.supercharged(i) && piles.list[i]?.def.mode === 'deadline') for (const [secs, word] of [[86400, '24 HOURS'], [3600, 'ONE HOUR'], [600, 'TEN MINUTES']]) {
          if (gi.left > secs && left <= secs) { hud.toast(`${name}: ${word} LEFT\ncall someone`, 6, 2); game.bus.emit('clock', { i, w, giant: gi.cfg, secs }); }
        }
        gi.was = st; gi.left = left;
      });
    }
  } else if (player.body) { player.avatar.update(dt, { pos: player.pos, yaw: player.yaw, moving: false, digging: false, speed: 0, far: 5 }); if (!game.started) player.camYaw += dt * 0.25; }
  if ((clockT += dt) > 0.5) { clockT = 0; pileset.drawSigns(game); }
  net.update(dt);
  pileset.update(game, dt);
  stepClods(dt);
  if (player.body) { if (!game.started) player.pos.y = game.surface(player.pos.x, player.pos.z); player.placeCamera(camera, game.started ? 0 : 5.2); }
  scenery?.update(dt);
  plugins.update(dt);
  if (game.cam) { const c = game.cam; camera.position.set(c.pos[0], c.pos[1], c.pos[2]); camera.lookAt(c.look[0], c.look[1], c.look[2]); if (c.fov && c.fov !== camera.fov) { camera.fov = c.fov; camera.updateProjectionMatrix(); } }
  camera.updateMatrixWorld();   // so anything pinned to the world this frame (bubbles, pops, labels) is projected with the camera as it is now
  if (game.shake > 0.002) { const k = game.shake; camera.position.x += (Math.random() - 0.5) * k; camera.position.y += (Math.random() - 0.5) * k; camera.position.z += (Math.random() - 0.5) * k; game.shake *= Math.max(0, 1 - dt * 9); } else game.shake = 0;
  hud.update(dt);
  renderer.render(scene, camera);
}
game.frame = frame;   // tests can drive time by hand: game.testInput = {...}; game.frame(1 / 30)
pileset.drawSigns(game);
// ?capture: nothing moves unless a script calls game.frame(dt), so a recording can be stepped one exact frame at a time
// Never more than 60 frames a second (a 120 Hz phone would do twice the work for nothing), and a slow phone digs at the same speed as a fast one.
let lastT = 0;
if (!q.has('capture')) renderer.setAnimationLoop((t) => { if (t - lastT < 14) return; lastT = t; frame(Math.min(0.1, clock.getDelta())); });
sceneryDone.then(() => { game.ready = true; });
