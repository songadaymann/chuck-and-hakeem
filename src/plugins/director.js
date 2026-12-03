import * as THREE from 'three';
import { CFG } from '../config.js';
import { load } from '../assets.js';
import { ps1ify, canvasTex, noiseTex, FONT } from '../ps1.js';
import { at } from '../base.js';
import { rng } from '../scenery/plan.js';
import { legacyDef, mockRow } from '../piles/mock.js';
import { PILES as REGISTRY } from '../../shared/piles.js';
import { orbitKeys, near } from '../shots.js';

// The camera director: stages and frames every shot of the launch video, and can fake a busy server.
//   ?solo&autostart&shot=NAME   stage that shot and play it (&guide draws the framing guide, &hud=full|clean, &card=0)
//   ?director                   a list of every shot, to click through
//   ?crowd=N                    N simulated players digging the piles here, in any mode (bodies stay capped by CFG.net.shown)
//   ?solo&autostart&site=ny&shot=site-face   the site-* shots work at any site, on its first pile (src/shots.js framings)
// Every other shot is staged at the Capitol with the old pair, Chuck (pile 0) and Hakeem (pile 1): if the hub is showing
// other piles, the pair is put back for the shot (piles are kept in wire order, so they come first).
// The video is upright (1080 x 1920) and the author stands in front of its bottom quarter, so every shot keeps its
// subject in the top 60% of the frame and leaves only ground at the bottom (game.view lifts the picture).
// tools/shots.mjs records the shots one exact frame at a time (?capture); tools/SHOTS.md is the list.
// Staging goes through the game's own code: the player's tool and input, real dirt, real mounds and lobbyists, and
// remote players fed in the way the server reports them. Nothing here reads the wall clock.
const q = new URLSearchParams(location.search), PI = Math.PI, G = CFG.giants, TOOLS = CFG.tools, L = CFG.lobby;
const NOW = Date.parse('2026-11-12T12:00:00-05:00');   // the moment every shot pretends it is: under six days on Hakeem's clock
const HERO = { char: q.get('char') || 'Construction_Female_01', name: q.get('name') || 'Fed-Up Digger 26' };
const ZIP = /^\d{5}$/.test(q.get('zip') || '') ? q.get('zip') : '11239';   // typed into the reps panel (Brooklyn: Jeffries' own district)
const $ = (id) => document.getElementById(id);
const LOOK = (q.get('cam') || '').split(',').map(Number);   // &cam=x,y,z,lookX,lookY,lookZ[,fov] replaces any shot's camera (for finding a framing)
const SETTLE = 6;   // seconds the game runs before a shot is staged, so whatever greets a new arrival has been and gone
// The centre-screen lines that tell the story (new tool, a lobby mobilising, a nest flattened, a milestone, a man out,
// a lobby's effect landing). Everything else (coaching, statistics) stays off the screen during a shot.
const STORY = /^NEW TOOL|IS MOBILISING|NEST FLATTENED|^(CHUCK|HAKEEM)( IS OUT|: )|^[A-Z ]+! /;
const mix = (a, b, u) => a + (b - a) * u;
const sat = (u) => Math.max(0, Math.min(1, u));
const ease = (u) => { u = sat(u); return u * u * (3 - 2 * u); };
const due = (S, key, T, when) => T >= when && !S[key] && (S[key] = true);   // true once, the first frame at or after `when`
const seedOf = (s) => { let h = 7; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 2147483646; return h + 1; };
// let finished downloads land between frames, without a timer (the recorder runs timers on game time)
const breathe = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });

// ---- camera: every helper fills the same object, so a shot costs nothing per frame
const CAM = { pos: [0, 0, 0], look: [0, 0, 0], fov: 55 };
// A 16:9 window shows far more to either side at the same lens, so every staged lens is tightened there to keep the subject as big.
const LENS = innerWidth > innerHeight ? 0.78 : 1, TALL = LENS === 1;
function view(px, py, pz, lx, ly, lz, fov = 55) { const p = CAM.pos, l = CAM.look; p[0] = px; p[1] = py; p[2] = pz; l[0] = lx; l[1] = ly; l[2] = lz; CAM.fov = fov * LENS; return CAM; }
// Look at a point from `r` metres away at height `h`. `a` is the compass bearing the camera stands on: 0 = west of the
// point (the Mall side), positive = round toward the south (the House side).
const orbit = (x, y, z, r, h, a, fov) => view(x + Math.sin(a) * r, h, z + Math.cos(a) * r, x, y, z, fov);
// A straight move between two set-ups [camX, camY, camZ, lookX, lookY, lookZ, fov], at a steady speed so it cuts anywhere.
const glide = (A, B, u) => view(mix(A[0], B[0], u), mix(A[1], B[1], u), mix(A[2], B[2], u), mix(A[3], B[3], u), mix(A[4], B[4], u), mix(A[5], B[5], u), mix(A[6] || 55, B[6] || 55, u));
// Ride with the player: `back` metres behind and `side` beside the heading `yaw`, `up` above their feet, looking at a
// point `ahead` of them and `lift` above their feet. Never under the dirt.
function chase(g, yaw, back, side, up, ahead, lift, fov) {
  const p = g.player.pos, s = Math.sin(yaw), c = Math.cos(yaw), x = p.x - s * back + c * side, z = p.z - c * back - s * side;
  return view(x, Math.max(p.y + up, g.surface(x, z) + 0.7), z, p.x + s * ahead, p.y + lift, p.z + c * ahead, fov);
}

// ---- staging
function put(g, x, z, yaw, tier = 0) {
  const p = g.player;
  p.tier = tier; p.dug = TOOLS[tier].need;   // exactly this tool's threshold, so the tool sticks
  p.pos.set(x, g.surface(x, z), z); p.vel.set(0, 0, 0); p.vy = 0; p.yaw = p.camYaw = yaw; p.phase = 0; p.camDist = TOOLS[tier].cam;
}
// Dig a pile down to `frac` of the way out with scattered bites, as a crowd would have left it.
function wear(f, frac, R) { for (let n = 0; n < 4000 && f.progress < frac; n++) { const a = R() * 2 * PI, d = Math.sqrt(R()) * 31; f.dig(f.giant.x + Math.sin(a) * d, f.giant.z + Math.cos(a) * d, 6, 2.2); } }
// Cut a working face into the west foot of a pile, so machines stand on the lawn against a wall of dirt.
function bench(f, x) { for (let k = -16; k <= 16; k += 4) f.dig(x + k, f.giant.z + 37, 10, 60); }
// The mound a shot uses for a lobby: its first, unless the view of that one is blocked (a cherry tree, at Big Tech's).
const NTH = { tech: 1 };
const finger = (el, type, id, x, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true }));
const moundOf = (g, id) => g.lobby.mounds.filter((m) => m.lobby.id === id)[NTH[id] || 0];
// One more lobbyist out of this mound, stood at (x, z) instead of in its doorway. `cd` = seconds until they may throw.
async function suit(g, m, x, z, cd = 99) {
  const n = g.lobby.agents.length;
  window.__capture?.begin(2 + n);   // the same face says the same line in every take
  await g.lobby.spawn(m);
  const a = g.lobby.agents[n];
  if (a) { a.pos.set(x, g.surface(x, z), z); a.cd = cd; }
  return a;
}

// ---- the world today, for the update vlog of 2026-11-25 (tools/SHOTS.md, "The update vlog"): Hakeem dug out and gone
// since November 18, Chuck four fifths out with six days on his clock. A shot asks for it with `today: true`.
const TODAY = Date.parse('2026-11-25T10:30:00-05:00');
// The two piles as the live server had them that morning (read off the live dig on a look-only visit): the dirt
// left on every cell, row by row, in half metres (a = bare, b = 0.5 m ... Z = 25.5 m); a number is that many cells alike.
const PILES = [
  '392ae46aci46afk13ab31adhm44abgmo44aeinq43acglms5aDzAC2Axwvtusuw2xwxvt18aeimqu5azywy2vsqlkl2jm3rqro17acginrx5aAy2xtuokhg2cdfl3o2p17aehklsv5aAzw2upjfde3cejlnoqo17afikmrx5aByxwtpif2d3' +
  'cgjnqtst17agilnrw5aABxAxsj4e2dilsvxvy16abgjkmrz5aCz2Axpe2cghfghkpv2yC16acgjmory4abFDCzv10aiquBC16acfjkprx5aBAC14atzC16abgjkosw5axu16awA16abgimnux5a2p16auB16abfhkntx5aljl14apvC16abg' +
  'hmotx5a2ihie10aijpvB16abfjlotz5akg2f2gjoqmjkifhjlrvz17afhlmrz5akhefgfjkl2if2ghjlq2y17adgjorx5alh2efghjgh2fcefhkqtu17acginsw5alj2dfef3da2b2agjmqu18afjmpt5ajg2d2eb9abemp18adgmpq5ajie' +
  'dc13abi18abfinmr2sqpmiec15achebc2f2ec10aefl2nmpmlfd2b16abefacedcb10abd3i2k2hbcb19acgfd2c12abfhigife3b19abc2gec13adeh2gc5b19abfedb13acd2efc6b19a2ec15acdecdca6b16a3cb16a2cbc2bab2c2b1' +
  '4acb2cb19ab2cbcd4c2b9a2b2dcb22aba2d3ed2e2dbcabde2fg2e2c24ab3cdegfgfgifd2ghghifecb26a2d2f2g2hih2i2gh2igfd29ace2gi2hih2ji2hgfdb31abd3g2hghfhfedb64a',
  '423ad47agb46age46ajf46aif46aed21atoligb2fgf2dbcecfhor5ahb21apld14afjp5afd21ang15abfl5aidb20ald16aej5ah22ahb16acl5aie21agb17al5ahc21agb4abcde8adk5aie21ah2b14acfk5aid21ajfd14aegm5ajc' +
  '21aih16agl5ahc21ajg16agi5agb21ah2e14afef5ag22agdbde10afc2be5ae22af3a2bgko2mlkhgc2abf5aeb21ad6acbf3ec5ac5ad22ab9a3b6ac5ac22ac24ab109a4ba2b389ab146acb2c4ab39ab2cbc43ab2c2b71a',
];
// Set the clocks to read as they did at `when` (they read Date.now(), which under the recorder is game time).
const clockAt = (g, when, only = -1) => { g.deadlines = G.map((c, i) => (only < 0 || only === i ? Date.parse(c.deadline) + Date.now() - when : g.deadlines[i])); };
function today(g) {
  g.fields.forEach((f, i) => {   // the server's own way in: a snapshot, the lower value wins
    const cm = new Uint16Array(f.h.length); let k = 0;
    for (const [, n, ch] of PILES[i].matchAll(/(\d*)([a-zA-Z])/g)) cm.fill((ch.charCodeAt(0) - (ch < 'a' ? 39 : 97)) * 50, k, k += +n || 1);
    f.applySnapshot(cm);
  });
  g.dn = [false, true];   // the server's word on Hakeem: done. His sign reads DUG OUT, and he is not there:
  const h = g.giants[1]; h.was = 'dug'; h.root.visible = false;   // "he was already gone when you arrived" (main.js)
  for (const b of g.hud.says || []) if (b.el.dataset.who === G[1].name) b.t = 0;   // and whatever he was saying a moment ago goes with him
  g.rate = G.map(() => 0.04);   // and the dig is paced as it is live: a bite takes a sliver off the pile, the rest is a dent that slumps back
  clockAt(g, TODAY);
}

// ---- the simulated crowd: remote players, joined and reported exactly as the server would
const MIX = [0, 1, 0, 2, 1, 4, 0, 3, 1, 5, 0, 2, 6, 1, 0, 7, 3, 0, 1, 8];   // mostly hand tools, a few machines
function makeCrowd(game, n, o = {}) {
  const R = rng(o.seed || 77), net = game.net, piles = (o.piles || game.fields.map((f, i) => i)).filter((i) => game.fields[i]), list = [], msg = { t: 'p', ps: [] }, every = CFG.net.sendMs / 1000;
  if (!piles.length) return { list, update() {} };   // nothing here to dig
  let acc = 0, check = 0, wheels = 0;
  const thick = (f, x, z) => (f.inside(x, z) ? f.heightAt(x, z) - f.floorAt(x, z) : 0);
  const room = (c) => (c.kind === 'hand' ? 0.9 : c.cam * 0.33);   // elbow room, by the size of the thing they drive
  // Somewhere new to dig: on the hillside for hand tools, at the foot of the pile for machines.
  function pick(a) {
    const f = game.fields[a.pile], g = f.giant, c = a.cfg, hand = c.kind === 'hand', lim = hand ? 1.35 : 0.95;
    for (let tries = 0; tries < 12; tries++) {
      const th = Math.max(-lim, Math.min(lim, a.th + (R() * 2 - 1) * (tries < 4 ? 0.4 : 1.4))), sx = Math.sin(th), cz = Math.cos(th);
      let d = 42 * (f.L || 1); while (d > 3 && thick(f, g.x + sx * d, g.z + cz * d) < 0.5) d -= 1.5;   // walk in from the lawn until there is dirt underfoot
      if (d <= 3) continue;
      const at = hand ? d - 0.5 - R() * (d - 6) * 0.9 : d + Math.abs(c.reach) - 1.5, x = g.x + sx * at, z = g.z + cz * at;
      if (hand ? thick(f, x, z) < 0.3 : game.surface(x, z) > 1.2) continue;
      if (list.some((b) => b !== a && Math.hypot(b.gx - x, b.gz - z) < room(c) + room(b.cfg))) continue;
      a.th = th; a.gx = x; a.gz = z; a.gyaw = Math.atan2(g.x - x, g.z - z) + (c.reach < 0 ? PI : 0); a.idle = false;
      return;
    }
    a.gx = a.x; a.gz = a.z; a.gyaw = a.yaw; a.idle = true;   // nothing left to dig within reach: stand and watch
  }
  const burst = (a) => (a.cfg.kind === 'hand' ? 3 + R() * 5 : 8 + R() * 10);
  const join = (a) => { net.addRemote([a.sid, a.name, a.char, a.tier, a.x, a.z, a.yaw, a.row[4], a.stars]); a.r = net.remotes.get(a.sid); };
  for (let i = 0; i < n; i++) {
    const tier = o.tiers ? o.tiers[i % o.tiers.length] : i % 40 === 29 ? 9 : MIX[i % MIX.length];
    const a = { sid: 900000 + i, name: `${CFG.nameA[Math.floor(R() * CFG.nameA.length)]} ${CFG.nameB[Math.floor(R() * CFG.nameB.length)]} ${10 + Math.floor(R() * 90)}`,
      char: CFG.people[Math.floor(R() * CFG.people.length)], tier, cfg: TOOLS[tier], pile: piles[i % piles.length], th: (R() * 2 - 1) * 1.2,
      x: 0, z: 0, yaw: 0, gx: 1e9, gz: 1e9, gyaw: 0, idle: false, walking: false, t: 0, wait: 0, r: null, row: null,
      stars: tier === 9 && o.stars ? o.stars[wheels++ % o.stars.length] : 0 };   // o.stars: paint jobs (CFG.paints) for the Bucket-Wheels, in turn
    a.row = [a.sid, 0, 0, 0, 0, tier];   // this player's line in a position report, reused
    list.push(a);
    if (o.from === 'spawn') {   // arriving: standing about where new players appear, setting off a few at a time
      a.x = a.gx = CFG.spawn.x + (R() - 0.5) * 36; a.z = a.gz = CFG.spawn.z - 5 + R() * 15; a.yaw = PI; a.wait = R() * (o.stagger ?? 4); a.walking = true;
    } else {
      const f = game.fields[a.pile], g = f.giant; a.x = g.x + Math.sin(a.th) * 48 * (f.L || 1); a.z = g.z + Math.cos(a.th) * 48 * (f.L || 1); a.yaw = a.th + PI;   // on the lawn, if there is nowhere to dig
      pick(a); a.x = a.gx; a.z = a.gz; a.yaw = a.gyaw; a.t = R() * burst(a); a.row[4] = a.idle ? 0 : 2;
    }
    join(a);
  }
  if (o.from === 'spawn') for (const a of list) pick(a);
  if (o.lower) game.bus.on('remoteDig', (e) => { for (const f of game.fields) if (f.inside(e.x, e.z)) f.dig(e.x, e.z, e.tool.r, e.tool.depth * o.lower); });
  return {
    list,
    update(dt) {
      net.offT = 0;   // this server never goes quiet (without a socket, the game clears the lawn after a long silence)
      for (const a of list) {
        if (a.wait > 0) { a.wait -= dt; continue; }
        if (a.walking) {
          const dx = a.gx - a.x, dz = a.gz - a.z, d = Math.hypot(dx, dz), step = a.cfg.speed * (a.cfg.kind === 'hand' ? CFG.player.runMul : 1) * dt;
          if (d <= step) { a.x = a.gx; a.z = a.gz; a.yaw = a.gyaw; a.walking = false; a.t = burst(a); }
          else { a.x += dx / d * step; a.z += dz / d * step; a.yaw = Math.atan2(dx, dz); }
        } else if ((a.t -= dt) <= 0) { pick(a); a.walking = !a.idle; a.t = 2; }
      }
      if ((acc += dt) < every) return;
      acc %= every; msg.ps.length = 0;
      for (const a of list) {
        const row = a.row, flags = a.walking && a.wait <= 0 ? 1 : a.idle || a.wait > 0 ? 0 : 2;
        if (row[1] === a.x && row[2] === a.z && row[3] === a.yaw && row[4] === flags) continue;   // standing still costs nothing, as on the wire
        row[1] = a.x; row[2] = a.z; row[3] = a.yaw; row[4] = flags; msg.ps.push(row);
      }
      if (msg.ps.length) net.onJson(msg);
      if ((check += every) > 3) { check = 0; for (const a of list) if (!net.remotes.has(a.sid)) join(a); }   // a reconnect cleared the lawn
    },
  };
}

// ---- shot families
// Where the hand-held and machine shots are staged: the inner (Capitol steps) side of Hakeem's west slope, on the open
// ground in front of the steps, clear of the site compound on the far side.
const WX = G[1].x - 14, WZ = G[1].z + 27.5;
// The one framing every tool shares, scaled by the size of the tool (its own camera distance in the game).
const toolCam = (d, z, T) => orbit(WX, 0.3 + d * 0.14, (z + WZ) / 2, d * 1.2, 0.8 + d * 0.25, 0.72 + T * 0.02);
const toolShot = (i) => {
  const c = TOOLS[i], z0 = WZ + Math.abs(c.reach);
  return { name: 'tool-' + c.id, beat: 4, secs: 3, pre: 1.5, fy: 0.2, top: `the ${c.name.toLowerCase()} biting into a wall of dirt at Hakeem's pile (same framing for all ten)`,
    setup(g) { bench(g.fields[1], WX); put(g, WX, z0, c.reach < 0 ? 0 : PI, i); },
    act(T, g, S) { S.input.dig = T >= 0; },
    cam: (T) => toolCam(c.cam, z0, T) };
};
const faceShot = (i) => ({ name: G[i].id + '-face', beat: 2, secs: 4, fy: 0.22, park: true, top: `${G[i].name}'s head sticking out of the top of his pile, looking about (tight: his sign is out of frame)`,
  cam: (T) => orbit(G[i].x, 33, G[i].z, 54, 30, (i ? -1 : 1) * (0.5 - T * 0.05), 30) });
const clockShot = (i) => ({ name: 'clock-' + G[i].id, beat: 10, secs: 4, fy: 0.2, park: true, top: `${G[i].name}'s countdown sign, readable, over his head`,
  cam: (T) => orbit(G[i].x, 38, G[i].z, 70, 21, (i ? -1 : 1) * (0.42 - T * 0.03), 55) });
// One open mound with its sign readable, seen by whoever its people are coming for: three lobbyists walk out at the
// lens with their briefcases, stop and throw. You stand just in front of the camera, unseen, and nothing lands.
const DOOR = [-2.6, 2.8, 0];   // where each of the three steps out, metres to the side of the doorway
const moundShot = (lobby) => ({ name: 'mound-' + lobby.id, beat: 8, secs: 4.5, pre: 2.4, fy: 0.2, toasts: /^$/,   // no "IS MOBILISING" line: the edit puts its own name card on the nest, and the two collided
  top: `the ${lobby.name} mound, its sign readable, lobbyists walking out with briefcases and throwing "${lobby.shot}" at the lens`,
  setup(g, S) {
    const m = S.m = moundOf(g, lobby.id), fx = S.fx = Math.sin(m.root.rotation.y), fz = S.fz = Math.cos(m.root.rotation.y);   // the way its door faces
    S.k = fx < 0 ? 1 : -1;   // the camera stands a little to the Mall side of the door line (the grounds are a mirror image, north and south)
    put(g, m.x + fx * 13 + fz * 2 * S.k, m.z + fz * 13 - fx * 2 * S.k, m.root.rotation.y + PI, 0); g.player.avatar.setVisible(false);
    g.lobby.set(m, L.moundHp, false); m.timer = 99;   // the director sends them out, one each side of the door, then one down the middle
  },
  act(T, g, S) {
    const m = S.m, n = due(S, 'a', T, -0.5) ? 0 : due(S, 'b', T, 0.4) ? 1 : due(S, 'c', T, 1.5) ? 2 : -1, side = DOOR[n];
    g.player.safe = 1;
    if (n >= 0) suit(g, m, m.x + S.fx * 5.5 + S.fz * side, m.z + S.fz * 5.5 - S.fx * side, 0.4);   // they throw as they come out...
    for (const a of g.lobby.agents) if (a.cd > 2) a.cd = 2;   // ...and keep at it, a little faster than in play
  },
  cam(T, g, S) { const m = S.m, d = 20 - T * 0.4; return view(m.x + S.fx * d + S.fz * 3 * S.k, 2.1, m.z + S.fz * d - S.fx * 3 * S.k, m.x, 4.4, m.z, 50); } });
// You, digging at the foot of Hakeem's pile with the full HUD, seen from beside you, while that lobby's people walk up
// along the pile throwing their attack: the Capitol steps and Chuck's pile are behind them.
const hitShot = (lobby) => {
  // camera and look-at relative to you, and where the three lobbyists start: on foot at the edge of the dirt, or in an excavator on the lawn
  const veh = lobby.effect === 'buyout', x = WX + 4, z = veh ? WZ + TOOLS[6].reach : G[1].z + 29.6;
  const C = veh ? [16.5, 6, -1.2, -9, 4.5, 3.3] : [4.8, 2, 2.9, -3, 1.5, -0.6], FROM = veh ? [[-15, 3], [-18, 7], [-21, 5]] : [[-13, -3.6], [-16, -6.5], [-19, -5.5]];
  return { name: 'hit-' + lobby.id, beat: 8, secs: 5.5, pre: 1.5, hud: 'full', fy: 0.14, top: `${lobby.name} lobbyists hit you with "${lobby.shot}" and its effect shows on screen (${lobby.effect})`,
    async setup(g, S) {
      const m = S.m = moundOf(g, lobby.id);
      wear(g.fields[1], 0.1, S.R); if (veh) bench(g.fields[1], WX);
      put(g, x, z, PI, veh ? 6 : 1);
      g.lobby.set(m, L.moundHp, true); m.timer = 99;   // open, but it sends nobody else during the shot
      for (const [dx, dz] of FROM) await suit(g, m, x + dx, z + dz);
    },
    act(T, g, S) {
      if (due(S, 'go', T, 0)) g.lobby.agents.forEach((a, n) => { a.cd = 0.15 + n * 1.3; });
      S.input.dig = true;
      // an oil slick is only funny on the move
      if (lobby.effect === 'slick' && g.player.fx.slick > 0) { S.input.dig = false; S.input.z = 1; g.player.camYaw += 0.05; }
    },
    cam(T, g) { const p = g.player.pos; return view(p.x + C[0], p.y + C[1], p.z + C[2], p.x + C[3], p.y + C[4], p.z + C[5], 62); } };
};
// A corner of the world for cutaways. These lean on the scenery modules, so check them again when the world changes.
const broll = (name, top, A, B, secs = 5) => ({ name: 'broll-' + name, beat: 'b-roll', secs, fy: 0.16, top, park: true, path: [A, B] });

// ---- the update vlog of 2026-11-25 (tools/SHOTS.md, "The update vlog"). beat: 'vlog2-N' = which beat of that script.
// Today the dirt left to bite into from the lawn is a bank three or four metres high along the front of Chuck's hole
// (FX, FZ: the hero digs there, the man himself right over them), and a taller one against the wing wall on the inner
// side of his notch (CX, CZ), which the hero's Bucket-Wheel reaches from BZ on the open ground in front of the steps.
const FX = G[0].x + 8, FZ = G[0].z + 31, CX = G[0].x + 10, CZ = G[0].z + 11, BZ = CZ + TOOLS[9].reach;
// The crowd at its biggest: nearly all on foot, a machine for one in nine, two mining shovels.
const PEAKMIX = Array.from({ length: 122 }, (_, i) => (i % 61 === 30 ? 8 : i % 9 === 8 ? 4 + Math.floor(i / 9) % 4 : [0, 1, 0, 2, 1, 0, 3, 0][i % 8]));
const PEAK = Date.parse('2026-11-13T15:01:49-05:00');    // when the server counted its most people at once (122)
const NOV18 = Date.parse('2026-11-18T11:50:00-05:00');   // the morning Hakeem came out, as last week's live footage has Chuck's clock
const ZIP2 = /^\d{5}$/.test(q.get('zip') || '') ? q.get('zip') : '80202';   // typed into the reps panel in the new shots: one House district, two senators
const FRONT = TALL ? 76 : 64;   // the lens for the whole west front: an upright frame needs a wider one to hold both dig sites
const toolCamC = (d, z, T) => orbit(FX, 0.3 + d * 0.14, (z + FZ) / 2, d * 1.2, 0.8 + d * 0.25, 0.35 + T * 0.02);
// The hero's Bucket-Wheel at that bank, wearing paint job n (0 = as it comes, else CFG.paints[n - 1]).
const wheel = (g, n) => { put(g, CX, BZ, PI, 9); g.player.setStars(n); };
const slug = (t) => t.toLowerCase().replace(/[^a-z]+/g, '-');
// One framing for every paint job, so they cut as a montage.
const paintCam = (T) => view(14, 30, 96 + T * 0.3, CX, 14.5, 46, TALL ? 60 : 50);   // from a crane over the lawn: his head whole in the top corner, his sign just out
const paintShot = (n) => ({ name: `paint-${n}-${n ? slug(CFG.paints[n - 1].name) : 'stock'}`, beat: 'vlog2-3', secs: 6, pre: 1.5, fy: 0.2, today: true, quiet: true,   // quiet: a different remark from Chuck in each would spoil the cut
  top: `the Bucket-Wheel ${n ? 'in ' + CFG.paints[n - 1].name : 'as it comes, before any paint job'}, digging at what is left of Chuck's pile (same framing for all eight)`,
  setup(g) { wheel(g, n); }, act(T, g, S) { S.input.dig = true; }, cam: paintCam });
// All seven paint jobs in one take, earned the way the game hands them out: your total passes each one's price.
const paintSteps = (name, toasts, top) => ({ name, beat: 'vlog2-3', secs: 15, pre: 1.5, fy: 0.2, today: true, quiet: true, toasts, top,
  setup(g) { wheel(g, 0); },
  act(T, g, S) {
    const p = g.player, job = CFG.paints[p.stars];
    S.input.dig = true;
    if (job && T >= 1.2 + p.stars * 1.5) p.credit(job.at - p.dug);
  },
  cam: paintCam });
// More machines at the same dig, as other players: [x, z, the point it digs at, tier, stars]. They stand where they are put and dig.
function fleet(g, S, list) {
  S.fleet = list.map(([x, z, tx, tz, tier, stars], i) => {
    const sid = 800000 + i, name = `${CFG.nameA[Math.floor(S.R() * CFG.nameA.length)]} ${CFG.nameB[Math.floor(S.R() * CFG.nameB.length)]} ${10 + Math.floor(S.R() * 90)}`;
    g.net.addRemote([sid, name, CFG.people[Math.floor(S.R() * CFG.people.length)], tier, x, z, Math.atan2(tx - x, tz - z) + (TOOLS[tier].reach < 0 ? PI : 0), 2, stars]);
    return g.net.remotes.get(sid);
  });
}
// Name tags are drawn only within 30 m and stay small; a Bucket-Wheel fills the frame from far further off. For a wide
// shot of several of them, their tags (name, rank and stars) are held up over each machine at `k` times the size.
function bigTags(g, S, k, lift) {
  g.net.offT = 0;   // nobody is cleared off the lawn for want of a server
  [g.player, ...(S.fleet || [])].forEach((who, i) => {
    const a = who.avatar, t = a?.tag, img = t?.material.map?.image;
    if (!img || a.tier !== 9) return;
    const w = 0.285 * img.width / 24 * k, h = 0.285 * img.height / 24 * k;   // from the picture itself: the social add-on zeroes tagW for whoever stands nearest you
    t.visible = a.visible; t.scale.set(w, h, 1);
    t.position.set(who.pos.x, who.pos.y + lift + (i % 2) * h * 1.2, who.pos.z);   // over its tower, every other one a line higher
    t.material.depthTest = false; t.renderOrder = 9;   // and in front of the steelwork
  });
}
// A fresh pile with nobody in particular under it, for "who is next": a mound of the same dirt and a blank box of a
// head with a question mark on every side, buried to about where its eyes would be. Plain shapes, made for the shot and gone with it.
let DIRT = null, BLANK = null;
function mystery(g, S, x, z, r = 20, h = 20) {
  const n = 28, size = r * 2.3, geo = new THREE.PlaneGeometry(size, size, n - 1, n - 1).rotateX(-PI / 2), pos = geo.attributes.position, uv = geo.attributes.uv;
  for (let k = 0; k < pos.count; k++) {   // the same hill as the real piles (shared/grid.js), lumps and all
    const u = Math.max(0, 1 - (Math.hypot(pos.getX(k), pos.getZ(k) * 0.9) / r) ** 2);
    pos.setY(k, u > 0 ? h * u ** 0.8 + (S.R() - 0.5) * 1.6 * Math.min(1, u * 4) : -0.4);
    uv.setXY(k, uv.getX(k) * size / 4, uv.getY(k) * size / 4);
  }
  geo.computeVertexNormals();
  if (!DIRT) { DIRT = noiseTex([112, 84, 54], 0.35, 1, 9); DIRT.wrapS = DIRT.wrapT = THREE.RepeatWrapping; }
  if (!BLANK) {
    const face = (mark) => ps1ify(new THREE.MeshLambertMaterial({ map: canvasTex(64, 64, (c) => {
      c.fillStyle = '#14110d'; c.fillRect(0, 0, 64, 64); c.fillStyle = '#ead9b0'; c.fillRect(3, 3, 58, 58);
      if (mark) { c.fillStyle = '#14110d'; c.font = `38px ${FONT.big}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('?', 32, 23); }
    }) }));
    const side = face(true), lid = face(false);
    BLANK = [side, side, lid, lid, side, side];
  }
  const k = h / CFG.dirt.peak, head = new THREE.Mesh(new THREE.BoxGeometry(14 * k, 15 * k, 14 * k), BLANK), root = new THREE.Group();   // half as big again as the real heads, so it reads from across the lawn
  head.position.y = h + 2.2 * k;
  root.position.set(x, g.surface(x, z), z); root.add(new THREE.Mesh(geo, ps1ify(new THREE.MeshLambertMaterial({ map: DIRT }))), head);
  g.scene.add(root);
  (S.heads ||= []).push(head);
}
// They look about, as the real two do.
const wonder = (g, S) => S.heads.forEach((h, i) => { h.rotation.y = Math.sin(g.time * 0.35 + i * 1.9) * 0.4; });
const MALL = [[0, 250, 20, 20], [0, 306, 16, 15], [0, 358, 20, 20], [0, 412, 14, 13], [0, 462, 20, 20], [0, 514, 16, 15]];   // the row down the Mall: x, z, radius, height
// The CALL YOUR REPS panel at today's dig. senators: the list is scrolled to "Your senators" once it lands.
const repsShot = (name, beat, secs, senators, top) => ({ name, beat, secs, today: true, hud: 'full', follow: true, fy: 0.12, sheetTop: true, sheetLeft: true, top,
  async setup(g, S) {
    if (!g.plugins.reps?.open || !$('repsbtn') || !$('repszip')) return 'the reps plugin is not loaded';
    await Promise.all(['members.json', `zip${ZIP2[0]}.json`].map((f) => fetch(at(`/data/reps/${f}`)).catch(() => null)));   // warm, so the lookup lands at once
    put(g, FX, FZ + 1.3, PI, 1); g.player.camPitch = -0.1; S.typed = 0;
  },
  act(T, g, S) {
    S.input.dig = T < 0.8;
    if (due(S, 'open', T, 0.8)) $('repsbtn').click();
    const n = Math.min(5, Math.floor((T - 1.4) / 0.3) + 1), zip = $('repszip'), box = document.querySelector('#reps .box'), heads = box?.querySelectorAll('h3');
    if (n > S.typed) { S.typed = n; zip.value = ZIP2.slice(0, n); zip.dispatchEvent(new Event('input', { bubbles: true })); }
    if (heads?.length > 1 && T > (senators ? 3.4 : 4.4)) {   // down the list: at reading speed through everybody, or quickly to the first senator and then on to the second
      S.t0 ??= T;
      const a = heads[1].offsetTop - 10, two = [...box.querySelectorAll('.rep')].filter((r) => r.offsetTop > a)[1], b = two ? two.offsetTop - 10 : a;
      box.scrollTop = Math.round(senators ? a * ease((T - S.t0) / 1.2) + (b - a) * ease((T - S.t0 - 3.4) / 1.2) : a * sat((T - S.t0) / (secs - 6.4)));
    }
  } });
// A corner of the world as it is today, for a text card to sit on.
const nowBroll = (name, top, A, B, secs = 10) => ({ name: 'now-broll-' + name, beat: 'vlog2-6', secs, fy: 0.16, top, park: true, today: true, path: [A, B] });

// ---- shots at any site (any: true), on the first pile there, framed from its own size and facing (src/shots.js)
// S.pile = { x, z, L, facing, base } of that pile, set before setup.
const pileOf = (g) => {
  const gi = g.giants[0], c = gi?.cfg;
  return gi ? { id: c.pid || c.id, name: c.name, x: gi.x ?? c.x, z: gi.z ?? c.z, L: gi.L || 1, facing: gi.root.userData.facing ?? 0, base: gi.root.userData.baseY ?? 0 } : null;
};
// a straight move along a list of src/shots.js keys, at a steady speed
const along = (keys, u) => { const n = keys.length - 1, s = sat(u) * n, i = Math.min(n - 1, Math.floor(s)); return glide(keys[i], keys[i + 1], s - i); };
const SITE_SHOTS = [
  { name: 'site-wide', any: true, beat: 'site', secs: 8, fy: 0.18, park: true, top: "the pile here from out in front, a slow push in: the whole pile, the head, the sign",
    cam: (T, g, S) => { const P = S.pile, a = near(P, 150 - T * 6, 10, 18), l = near(P, 0, 0, 24); return view(a[0], a[1], a[2], l[0], l[1], l[2], 58); } },
  { name: 'site-face', any: true, beat: 'site', secs: 8, fy: 0.22, park: true, top: "the head here, close, looking about (tight: the sign is out of frame)",
    cam: (T, g, S) => along(orbitKeys(S.pile.x, S.pile.z, 85 * S.pile.L, S.pile.base + 37 * S.pile.L, S.pile.base + 31 * S.pile.L, S.pile.facing + 0.5, S.pile.facing - 0.3, 36, 5), T / 8) },
  { name: 'site-crowd', any: true, beat: 'site', secs: 8, fy: 0.16, crowd: { n: 36, piles: [0], lower: 0.5 }, park: true, top: "a crowd at the pile here, every kind of tool, seen from the air",
    cam: (T, g, S) => along(orbitKeys(S.pile.x, S.pile.z, 70 * S.pile.L, S.pile.base + 28 * S.pile.L, S.pile.base + 12 * S.pile.L, S.pile.facing + 0.5, S.pile.facing - 0.1, 62, 5), T / 8) },
];

// Put the old Capitol pair back on show for a shot (a hub showing vote piles instead), as the practice dig always had them.
async function legacyPair(g) {
  const P = g.piles;
  if (!P || (P.list[0]?.id === 'chuck-capitol' && P.list[1]?.id === 'hakeem-capitol')) return;
  const now = Date.now(), defs = REGISTRY.filter((r) => r.legacy).map((r) => ({ ...legacyDef(r, now), show: true }));
  P.reg.setDefs(defs, true); P.reg.applyPl(defs.map((d) => mockRow(d, now)));
  P.sync(); await P.ready; g.syncArrays();
}

// ---- the shot list. beat = which line of the script it covers (tools/SHOTS.md has the script).
// hud: 'clean' (default: only what floats in the world, toasts and pop-ups) or 'full' (the phone HUD). fy lifts the picture.
// pre = seconds the scene runs before the first frame. crowd = { n, piles, tiers, from, lead, lower } simulated players.
// setup(game, S) stages it; act(T, game, S, dt) runs every frame (T < 0 during the pre-roll); cam(T, game, S), or
// path: [from, to] for a straight move, or follow: true for the real player camera. park: the player is out of sight.
const SHOTS = [
  { name: 'title', beat: 1, secs: 5, fy: 0.18, card: 'title', park: true, top: 'the title placard over the Capitol with both piles and both heads',
    path: [[0, 9, 236, 0, 34, 0, 64], [0, 13, 214, 0, 34, 0, 64]] },
  { name: 'heads-wide', beat: 2, secs: 5, fy: 0.2, park: true, top: "both buried giants in one frame: Chuck's head near, Hakeem's beyond, the dome between",
    path: [[-132, 36, 96, -20, 29, 10, 60], [-124, 40, 106, -20, 29, 10, 60]] },
  faceShot(0), faceShot(1),
  { name: 'shovel-walk', beat: 3, secs: 4.5, fy: 0.2, top: "you, with a shovel, running across the lawn at Hakeem's pile and starting to dig: the pile, his head and his clock tower over you",
    setup(g) { put(g, 42, G[1].z + 55, PI - 0.12, 0); },
    act(T, g, S) { const go = T >= 0 && g.surface(g.player.pos.x, g.player.pos.z) < 0.6; S.input.z = go ? 1 : 0; S.input.run = true; S.input.dig = T >= 0 && !go; },
    path: [[41, 2.2, G[1].z + 64, G[1].x - 1, 21, G[1].z, 62], [41.5, 2.8, G[1].z + 60, G[1].x - 1, 21, G[1].z, 62]] },
  { name: 'shovel-dig', beat: 3, secs: 5, fy: 0.14, top: "over your shoulder: you digging into the foot of Hakeem's pile with the shovel, dirt flying",
    setup(g) { put(g, WX + 4, G[1].z + 30, PI - 0.3, 0); },
    act(T, g, S) { S.input.dig = T >= -0.4; },
    cam: (T, g) => chase(g, PI - 0.3, 5.5 - T * 0.1, 2, 2.6, 3, 1, 62) },
  ...TOOLS.map((c, i) => toolShot(i)),
  { name: 'new-tool', beat: 4, secs: 4.5, hud: 'full', fy: 0.12, top: 'the NEW TOOL moment: the shovel bar fills, the toast lands, a pickaxe appears in your hands',
    setup(g) { put(g, WX + 4, G[1].z + 30, PI - 0.3, 0); g.player.dug = TOOLS[1].need - 3.2; },
    act(T, g, S) { S.input.dig = T >= -1.2; },
    cam: (T, g) => chase(g, PI - 0.3, 6, 2.2, 2.8, 3, 1.2, 62) },
  { name: 'tool-ladder', beat: 4, secs: 10.5, pre: 1.5, fy: 0.2, toasts: /^$/,   // a tool a second: the NEW TOOL lines could never keep up
    top: 'the whole ladder in one take: a new tool every second, shovel to bucket-wheel excavator, the camera craning back as they grow',
    setup(g, S) { bench(g.fields[1], WX); put(g, WX, WZ + TOOLS[0].reach, PI, 0); S.d = TOOLS[0].cam; S.z = g.player.pos.z; },
    act(T, g, S, dt) {
      const p = g.player, next = TOOLS[p.tier + 1];
      S.input.dig = true;
      if (next && T >= p.tier + 0.8) {   // earned the way the game does it: your total reaches the next tool's price
        p.credit(next.need - p.dug); p.pos.z = WZ + Math.abs(next.reach); p.yaw = p.camYaw = next.reach < 0 ? 0 : PI;
      }
      const k = Math.min(1, dt * 3.5); S.d += (TOOLS[p.tier].cam - S.d) * k; S.z += (p.pos.z - S.z) * k;
    },
    cam: (T, g, S) => toolCam(S.d, S.z, T) },
  { name: 'play-phone', beat: 5, secs: 6, hud: 'full', touch: true, follow: true, fy: 0.12, top: "the real phone screen: thumb stick, DIG button, HUD, and you running up to Hakeem's pile and digging",
    setup(g, S) { put(g, WX - 3, G[1].z + 49, PI - 0.25, 1); g.player.camPitch = -0.12; S.sx = innerWidth * 0.25; S.sy = innerHeight * 0.8; },
    act(T, g, S) {
      // real touches on the real controls: push the stick all the way (a run), let go, then hold DIG
      const c = $('c');
      g.testInput = null;
      if (due(S, 'down', T, 0.3)) { finger(c, 'pointerdown', 11, S.sx, S.sy); finger(c, 'pointermove', 11, S.sx, S.sy - 60); }
      if (due(S, 'up', T, 2.2)) finger(c, 'pointerup', 11, S.sx, S.sy - 60);
      if (due(S, 'dig', T, 2.5)) { const b = $('digbtn').getBoundingClientRect(); finger($('digbtn'), 'pointerdown', 12, b.left + b.width / 2, b.top + b.height / 2); }
    } },
  { name: 'url-card', beat: 5, secs: 4, fy: 0.2, card: 'url', crowd: { n: 30, piles: [1], lower: 0.5 }, park: true, top: "the mann.cool/leave placard over a busy dig at Hakeem's pile",
    cam: (T) => orbit(G[1].x - 4, 15, G[1].z + 6, 88, 13 + T, -0.42 + T * 0.03, 62) },
  { name: 'crowd-swarm', beat: 6, secs: 6, fy: 0.16, crowd: { n: 44, piles: [1], lower: 0.5 }, top: "dozens of players with name tags and every kind of tool swarming Hakeem's pile, seen from among them",
    setup(g) { put(g, WX + 5, G[1].z + 30, PI - 0.3, 2); },
    act(T, g, S) { S.input.dig = true; },
    path: [[WX - 14, 2.6, G[1].z + 56, G[1].x - 2, 16, G[1].z + 6, 66], [WX - 4, 4.5, G[1].z + 50, G[1].x - 2, 16, G[1].z + 6, 66]] },
  { name: 'crowd-aerial', beat: 6, secs: 7, fy: 0.14, crowd: { n: 56, piles: [0], lower: 0.5 }, top: "from the air: Chuck's pile crawling with diggers and machines, dirt flying everywhere",
    setup(g) { put(g, G[0].x + 9, G[0].z + 30, PI + 0.3, 3); },
    act(T, g, S) { S.input.dig = true; },
    cam: (T) => orbit(G[0].x, 15, G[0].z, 64 - T, 22 + T * 0.5, 0.45 - T * 0.05, 62) },
  { name: 'crowd-join', beat: 6, secs: 6, fy: 0.16, crowd: { n: 40, piles: [0], from: 'spawn', lead: 3, stagger: 6, tiers: [0, 1, 0, 2, 1, 3, 0, 1], lower: 0.5 }, top: "a stream of new players setting off from where they arrive, across the lawn to Chuck's pile",
    setup(g) { put(g, CFG.spawn.x - 6, CFG.spawn.z - 6, PI + 0.6, 0); },
    act(T, g, S) { S.input.z = T >= -1 ? 1 : 0; S.input.run = true; g.player.camYaw = Math.atan2(G[0].x + 14 - g.player.pos.x, G[0].z + 30 - g.player.pos.z); },
    path: [[14, 4.5, CFG.spawn.z + 20, -34, 13, 40, 60], [6, 7.5, CFG.spawn.z + 14, -34, 13, 40, 60]] },
  { name: 'reps-panel', beat: 7, secs: 7, hud: 'full', follow: true, fy: 0.12, sheetTop: true, top: 'the CALL YOUR REPS panel: a ZIP is typed and the House member and senators come up with their numbers',
    async setup(g, S) {
      if (!g.plugins.reps?.open || !$('repsbtn') || !$('repszip')) return 'the reps plugin is not loaded';
      await Promise.all(['members.json', `zip${ZIP[0]}.json`].map((f) => fetch(at(`/data/reps/${f}`)).catch(() => null)));   // warm, so the lookup lands at once
      put(g, WX + 4, G[1].z + 30, PI - 0.3, 1); g.player.camPitch = -0.1; S.typed = 0;
    },
    act(T, g, S) {
      S.input.dig = T < 0.8;
      if (due(S, 'open', T, 0.8)) $('repsbtn').click();
      const n = Math.min(5, Math.floor((T - 1.4) / 0.3) + 1), zip = $('repszip');
      if (n > S.typed) { S.typed = n; zip.value = ZIP.slice(0, n); zip.dispatchEvent(new Event('input', { bubbles: true })); }
    } },
  ...CFG.lobbies.map(moundShot),
  ...CFG.lobbies.map(hitShot),
  { name: 'bonk', beat: 9, secs: 4.5, pre: 1.5, fy: 0.14, top: "you swatting lobbyists with the shovel in front of Chuck's pile: BONK, and they fly off in a flurry of paper",
    async setup(g, S) {
      const m = moundOf(g, 'insurance'), yaw = S.yaw = Math.atan2(G[0].x + 16, G[0].z - 58), s = Math.sin(yaw), c = Math.cos(yaw);
      put(g, -16, 58, yaw, 0);
      g.lobby.set(m, L.moundHp, true); m.timer = 99;
      for (let k = 0; k < 6; k++) { const d = 7 + k * 4.5, w = [1.2, -1.8, 2, -0.8, 1.5, -1.2][k]; await suit(g, m, -16 + s * d + c * w, 58 + c * d - s * w); }
    },
    act(T, g, S) {
      const p = g.player, a = g.lobby.nearest(p.pos, 60), d = a ? Math.hypot(a.pos.x - p.pos.x, a.pos.z - p.pos.z) : 0;
      if (a) p.camYaw = Math.atan2(a.pos.x - p.pos.x, a.pos.z - p.pos.z);
      S.input.z = a && T >= 0 && d > 2.4 ? 1 : 0; S.input.dig = !!a && T >= 0 && d < L.meleeR;
    },
    cam: (T, g, S) => chase(g, S.yaw, 6, -2.6, 3.2, 5, 1.2, 60) },
  { name: 'splat', beat: 9, secs: 5.5, pre: 2, fy: 0.15, top: 'you driving a bulldozer up the centre walk through a line of lobbyists: SPLAT, SPLAT, SPLAT, the Capitol ahead',
    async setup(g, S) {
      const m = moundOf(g, 'oil');
      put(g, -8, 97, PI, 7);
      g.lobby.set(m, L.moundHp, true); m.timer = 99;
      for (let k = 0; k < 6; k++) await suit(g, m, -8 + [1.6, -1.4, 0.6, -2, 2, -0.5][k], 83 - k * 5.5);
    },
    act(T, g, S) { S.input.z = T >= 0 ? 1 : 0; },
    cam: (T, g) => chase(g, PI, 11, 4, 5.5, 8, 1.5, 58) },
  { name: 'mound-smash', beat: 9, secs: 6.5, pre: 1.5, hud: 'full', fy: 0.16, top: 'an excavator battering the Big Pharma mound until it shudders into the ground: MOUND FLATTENED',
    setup(g, S) {
      const m = S.m = moundOf(g, 'pharma'), fx = S.fx = Math.sin(m.root.rotation.y), fz = S.fz = Math.cos(m.root.rotation.y);
      put(g, m.x + fx * 12, m.z + fz * 12, m.root.rotation.y + PI, 6);
      g.lobby.set(m, TOOLS[6].dmg * L.hitMul * 2, true); m.timer = 99;   // two bucketfuls from flat
    },
    act(T, g, S) { S.input.dig = T >= 0; },
    cam(T, g, S) { const m = S.m, a = m.root.rotation.y - 0.55 - T * 0.02; return orbit(m.x + S.fx * 5, 4.5, m.z + S.fz * 5, 26, 6.5, a, 50); } },   // from the open lawn north-west of it
  { name: 'clocks', beat: 10, secs: 5, fy: 0.2, park: true, top: "both countdown signs: Hakeem's (days left) near, Chuck's beyond",
    path: [[152, 42, 64, 22, 40, 10, 50], [148, 44, 78, 22, 40, 10, 50]] },
  clockShot(1), clockShot(0),
  { name: 'closing-wide', beat: 11, secs: 8, fy: 0.15, crowd: { n: 60, lower: 0.5 }, park: true, top: 'the big closing wide from behind the dome: both piles, the crowd, the lawn, the Mall and the Washington Monument',
    path: [[0, 78, -190, 0, 34, 20, 62], [0, 104, -158, 0, 30, 40, 62]] },
  { name: 'capitol-front', beat: 11, secs: 6, fy: 0.18, crowd: { n: 50, tiers: MIX, lower: 0.5 }, park: true, top: 'the west front head on: dome, both piles and heads, crowds on both',
    path: [[-14, 7, 226, 0, 33, 0, 64], [14, 11, 214, 0, 33, 0, 64]] },
  { name: 'timelapse', beat: 11, secs: 9, fy: 0.2, crowd: { n: 34, piles: [1] }, park: true, top: "time-lapse: Hakeem's pile drops away around him until the whole bust stands clear",
    act(T, g, S) {
      const f = g.fields[1], level = 34 * (1 - ease(T / 7.5)) + 0.4;   // a falling waterline: everything above it goes
      for (let k = 0; k < 60 && T >= 0 && f.progress < 0.955; k++) {
        const x = f.x0 + S.R() * CFG.dirt.size, z = f.z0 + S.R() * CFG.dirt.size, h = f.heightAt(x, z);
        if (h > level + 0.3 && f.dig(x, z, 3.6, (h - level) * 0.8) > 2 && k % 12 === 0) g.puff(x, level + 0.5, z, 5, 3);
      }
    },
    cam: (T) => orbit(G[1].x, 25, G[1].z, 92 - T * 1.2, 26 + T * 0.6, -0.5 + T * 0.035, 56) },
  { name: 'win', beat: 11, secs: 9, pre: 2, fy: 0.2, crowd: { n: 40 }, park: true, top: 'the win: the dug-out giants lift off and float away like parade balloons, one after the other',
    setup(g, S) { for (const f of g.fields) wear(f, 0.9, S.R); },
    act(T, g, S) {
      if (due(S, 'h', T, 0.6)) g.fields[1].dig(G[1].x, G[1].z, 80, 99);
      if (due(S, 'c', T, 3.4)) g.fields[0].dig(G[0].x, G[0].z, 80, 99);
    },
    cam: (T) => view(0, 28, 205, 0, 34 + ease(T / 9) * 44, 10, 74) },
  { name: 'win-hakeem', beat: 'b-roll', secs: 9, pre: 2, fy: 0.12, crowd: { n: 40, piles: [1] }, park: true, top: 'Hakeem alone is dug out and floats away; Chuck stays buried',
    setup(g, S) { wear(g.fields[0], 0.35, S.R); wear(g.fields[1], 0.9, S.R); },
    act(T, g, S) { if (due(S, 'h', T, 0.8)) g.fields[1].dig(G[1].x, G[1].z, 80, 99); },
    cam: (T) => view(18, 14, 108, G[1].x, 28 + ease(T / 9) * 62, G[1].z, 68) },
  broll('street', 'First Street in front of the lawn: traffic passing, the dome and a pile behind', [-84, 2.6, 116, 30, 13, 92, 55], [-74, 3, 116, 30, 13, 92, 55]),
  broll('cyclists', 'the path beside the reflecting pool: people and bicycles, the Capitol beyond', [-44.5, 2, 192, -38, 9, 100, 50], [-43, 2.4, 182, -38, 9, 100, 50]),
  broll('mall', 'down the Mall: the elms, the drives and the Washington Monument', [0, 5, 204, 0, 30, 640, 50], [0, 9, 232, 0, 30, 640, 50]),
  broll('pool', 'low over the reflecting pool looking back at the Capitol and both piles', [-6, 1.6, 181, 0, 27, 0, 62], [6, 2.2, 176, 0, 27, 0, 62]),
  broll('people', 'the centre walk up to the west steps: the welcome board, people on the lawn, the dome ahead', [9, 2, 106, -2, 16, 30, 58], [5, 2.3, 92, -2, 16, 30, 58]),
  broll('skyline', "from the top of Chuck's pile: the lawn, the pool, the Mall and the city to the west", [-50, 37, 22, -10, 16, 400, 60], [-44, 38, 26, 10, 16, 400, 60], 6),
  broll('penn', 'Pennsylvania Avenue running off from Peace Circle toward the White House', [-138, 9, 160, -200, 8, 340, 52], [-144, 12, 176, -200, 8, 340, 52]),
  broll('east', 'the east front: the plaza behind the Capitol and the streets beyond it', [18, 5, -128, 0, 30, 0, 62], [-18, 7, -122, 0, 30, 0, 62]),
  // ---- the update vlog of 2026-11-25. today: true = the world as it stood that morning (see today()).
  // beat 1: the dig as it is now
  { name: 'now-wide', beat: 'vlog2-1', secs: 12, fy: 0.2, today: true, crowd: { n: 28, piles: [0], tiers: MIX }, park: true,
    top: "the west front today: Chuck four fifths out with diggers at what is left (left), the dome, and Hakeem's side empty under its DUG OUT sign (right)",
    path: [[-8, 9, 178, 0, 29, 0, FRONT], [8, 20, 160, 0, 27, 0, FRONT]] },
  { name: 'now-aerial', beat: 'vlog2-1', secs: 14, fy: 0.12, today: true, crowd: { n: 30, piles: [0], stars: [2] }, park: true,
    top: 'from the air, a slow arc over the whole dig today: one man left, one hole where the other was',
    cam: (T) => orbit(0, 14, 14, 172 - T * 1.5, 92 - T, -0.5 + T * 0.07, TALL ? 74 : 64) },
  // beat 2: the crowd at its biggest (122 at once, on November 13, when both piles were still mostly there), and the calls
  { name: 'peak-crowd-among', beat: 'vlog2-2', secs: 10, fy: 0.16, crowd: { n: 122, piles: [0], tiers: PEAKMIX, lower: 0.3 }, park: true,
    top: "122 of you digging at once: Chuck's pile as it was then, swarming, seen from on the slope among them (exactly 122 simulated players)",
    setup(g, S) { for (const f of g.fields) wear(f, 0.2, S.R); clockAt(g, PEAK); },
    path: [[G[0].x + 18, 13.5, G[0].z + 37.5, G[0].x - 2, 22.5, G[0].z, 70], [G[0].x + 26, 17, G[0].z + 32, G[0].x - 4, 21, G[0].z, 70]] },
  { name: 'peak-crowd-above', beat: 'vlog2-2', secs: 10, fy: 0.14, crowd: { n: 122, piles: [0], tiers: PEAKMIX, lower: 0.3 }, park: true,
    top: "the same 122 from the air: Chuck's pile crawling with diggers and a few machines",
    setup(g, S) { for (const f of g.fields) wear(f, 0.2, S.R); clockAt(g, PEAK); },
    cam: (T) => orbit(G[0].x, 15, G[0].z + 6, 70 - T * 0.8, 46 + T * 0.6, 0.5 - T * 0.045, 62) },
  repsShot('now-reps-panel', 'vlog2-2', 14, false, 'the CALL YOUR REPS panel in use: a ZIP is typed, the House member comes up with a number to ring, and the list scrolls on to the two senators'),
  // beat 3: the tool ladder, the Bucket-Wheel and its paint jobs
  { name: 'now-tool-ladder', beat: 'vlog2-3', secs: 12, pre: 1.5, fy: 0.2, today: true, toasts: /^$/,
    top: "the whole ladder in one take at today's dig: a new tool every second, shovel to Bucket-Wheel, Chuck out to the waist behind",
    setup(g, S) { put(g, FX, FZ + TOOLS[0].reach, PI, 0); S.d = TOOLS[0].cam; S.z = g.player.pos.z; },
    act(T, g, S, dt) {
      const p = g.player, next = TOOLS[p.tier + 1];
      S.input.dig = true;
      if (next && T >= p.tier + 0.8) { p.credit(next.need - p.dug); p.pos.z = FZ + Math.abs(next.reach); p.yaw = p.camYaw = next.reach < 0 ? 0 : PI; }
      const k = Math.min(1, dt * 3.5); S.d += (TOOLS[p.tier].cam - S.d) * k; S.z += (p.pos.z - S.z) * k;
    },
    cam: (T, g, S) => toolCamC(S.d, S.z, T) },
  { name: 'now-bucket-wheel', beat: 'vlog2-3', secs: 10, pre: 1.5, fy: 0.2, today: true,
    top: 'the Bucket-Wheel Excavator, big in frame, its wheel chewing at the last bank of dirt beside Chuck',
    setup(g) { wheel(g, 0); }, act(T, g, S) { S.input.dig = true; },
    path: [[-14, 6, 88, CX, 16, 48, TALL ? 76 : 56], [-6, 9, 78, CX, 19, 46, TALL ? 76 : 56]] },
  ...[0, ...CFG.paints.map((_, i) => i + 1)].map(paintShot),
  paintSteps('paint-steps', /^$/, 'one take: the Bucket-Wheel goes through all seven paint jobs, a new one every second and a half, ending on Rainbow (which keeps changing)'),
  paintSteps('paint-steps-toast', /^NEW PAINT JOB/, "the same take with the game's own NEW PAINT JOB lines and stars on screen"),
  { name: 'rainbow-hero', beat: 'vlog2-3', secs: 12, pre: 3, fy: 0.2, today: true,
    top: 'the Rainbow Bucket-Wheel from under its wheel boom, every part a different colour and all of them going round',
    setup(g) { wheel(g, CFG.paints.length); }, act(T, g, S) { S.input.dig = true; },
    cam: (T) => orbit(CX + 2, 19 + T * 0.3, BZ - 16, 44 + T * 1.6, 5 + T * 0.9, 0.64 + T * 0.03, 60) },
  { name: 'paint-fleet', beat: 'vlog2-3', secs: 12, pre: 4, fy: 0.16, today: true, crowd: { n: 14, piles: [0], tiers: [0, 1, 2, 0, 3, 1] },
    top: "five painted Bucket-Wheels in a fan (red, green, Rainbow in the middle, pink, gold), all chewing at the bank in front of Chuck, their name tags and stars held up large",
    setup(g, S) {
      const x = G[0].x, z = G[0].z + 28.5, at = (b, stars) => [x + Math.sin(b) * 36, z + Math.cos(b) * 36, x + Math.sin(b) * 4, z, 9, stars];   // each a wheel boom's length from the bank
      put(g, x, z + 36, PI, 9); g.player.setStars(CFG.paints.length);
      fleet(g, S, [at(-1.3, 1), at(-0.65, 3), at(0.65, 5), at(1.3, 6)]);
    },
    act(T, g, S) { S.input.dig = true; bigTags(g, S, 7.5, 45); },
    cam: (T) => orbit(G[0].x, 20, G[0].z + 40, 106 - T, 50 + T * 0.6, 0.14 - T * 0.022, TALL ? 76 : 60) },
  // beat 4: Hakeem out
  { name: 'hakeem-out', beat: 'vlog2-4', secs: 12, pre: 3, fy: 0.12, crowd: { n: 40, piles: [1] }, park: true,
    top: "November 18: Hakeem, dug out, lifts off his pile and floats away, turning (the game's own HAKEEM IS OUT line over him)",
    setup(g, S) { wear(g.fields[0], 0.348, S.R); wear(g.fields[1], 0.9, S.R); clockAt(g, NOV18, 0); },
    act(T, g, S) { if (due(S, 'h', T, -1.2)) g.fields[1].dig(G[1].x, G[1].z, 80, 99); },
    cam: (T) => view(18, 14, 108, G[1].x, 30 + T * 2.3, G[1].z, 68) },
  { name: 'hakeem-out-wide', beat: 'vlog2-4', secs: 12, pre: 3, fy: 0.16, crowd: { n: 50 }, park: true,
    top: 'the same moment from the front: Hakeem rises off the right-hand pile while Chuck stays buried to the neck on the left',
    setup(g, S) { wear(g.fields[0], 0.348, S.R); wear(g.fields[1], 0.9, S.R); clockAt(g, NOV18, 0); },
    act(T, g, S) { if (due(S, 'h', T, -1.2)) g.fields[1].dig(G[1].x, G[1].z, 80, 99); },
    cam: (T) => view(0, 11, 172, 0, 31 + T * 1.5, 5, FRONT) },
  { name: 'now-house-empty', beat: 'vlog2-4', secs: 10, fy: 0.2, today: true, park: true,
    top: 'the House side today: bare ground and a notch in the wing where Hakeem was, a last crust of dirt on the wall, the DUG OUT sign over nobody',
    path: [[42, 9, 80, 50, 30, 8, 64], [58, 11, 74, 50, 30, 8, 64]] },
  // beat 5: Chuck is still in play
  { name: 'now-chuck-face', beat: 'vlog2-5', secs: 8, fy: 0.22, today: true, park: true, top: "Chuck's head and shoulders, big, the dirt down round his waist, looking about (tight: his sign is out of frame)",
    cam: (T) => orbit(G[0].x, 31, G[0].z, 58, 27, 0.45 - T * 0.04, 30) },
  { name: 'now-chuck-dig', beat: 'vlog2-5', secs: 10, fy: 0.18, today: true, crowd: { n: 44, piles: [0], stars: [3, 5] },
    top: 'diggers and machines going at the last of his pile, seen from the lawn among them, Chuck over them all',
    setup(g) { put(g, FX + 3, FZ + 0.9, PI, 2); },
    act(T, g, S) { S.input.dig = true; },
    path: [[G[0].x + 26, 2.6, G[0].z + 64, G[0].x - 2, 17, G[0].z + 4, 66], [G[0].x + 16, 5, G[0].z + 56, G[0].x - 2, 17, G[0].z + 4, 66]] },
  { name: 'now-chuck-clock', beat: 'vlog2-5', secs: 8, fy: 0.2, today: true, park: true, top: "Chuck's countdown sign, readable, over his head: six days and a bit, four fifths dug",
    cam: (T) => orbit(G[0].x, 38, G[0].z, 70, 21, 0.4 - T * 0.02, 55) },
  repsShot('now-reps-senators', 'vlog2-5', 12, true, 'the CALL YOUR REPS panel brought to YOUR SENATORS: the first with a CALL button and what to say (the second under it), then the list moves up to the second'),
  { name: 'next-pile', beat: 'vlog2-5', secs: 10, pre: 2, fy: 0.24, today: true, quiet: true,
    top: 'the joke: a third, fresh pile on the lawn in front of the steps with a blank question-mark head sticking out of it, and you already at its foot with a shovel (clear sky over it for a sign)',
    setup(g, S) {
      mystery(g, S, 0, 66, 21, 21);
      for (const gi of g.giants) gi.sign.visible = false;   // this one picture is about the newcomer: the two real signs would sit right behind its head
      put(g, 20.6, 74.3, Math.atan2(-20.6, -8.3), 0);   // at its foot on the camera's side, clear of the water tent
      g.bus.on('bite', (e) => g.puff(e.x, 1.4, e.z, 9, 1.6));   // the pile is scenery, so the dirt that flies off it is too
    },
    act(T, g, S) { wonder(g, S); S.input.dig = true; },
    path: [[46, 3.5, 90, 0, 26, 65, 62], [53, 5, 78, 0, 25, 64, 62]] },
  // beat 6: who is next
  { name: 'mystery-aerial', beat: 'vlog2-6', secs: 12, fy: 0.14, today: true, park: true,
    top: 'from the air: a row of fresh piles down the middle of the Mall toward the Washington Monument, a question-mark head on each',
    setup(g, S) { for (const m of MALL) mystery(g, S, ...m); },
    act(T, g, S) { wonder(g, S); },
    path: [[-44, 48, 150, 0, 12, 380, 56], [-30, 62, 190, 0, 12, 400, 56]] },
  { name: 'mystery-row', beat: 'vlog2-6', secs: 10, fy: 0.2, today: true, park: true,
    top: 'at eye level on the Mall grass: the nearest question-mark pile towering, the others stepping away behind it',
    setup(g, S) { for (const m of MALL) mystery(g, S, ...m); },
    act(T, g, S) { wonder(g, S); },
    path: [[34, 2.2, 214, 2, 18, 262, 62], [26, 3.2, 210, 2, 18, 262, 62]] },
  nowBroll('pool', 'low over the reflecting pool, looking back at the Capitol: Chuck out to the waist on the left, nobody on the right', [-6, 1.6, 181, 0, 27, 0, 62], [6, 2.2, 176, 0, 27, 0, 62]),
  nowBroll('people', 'the centre walk up to the west steps: the welcome board, people on the lawn, the dome ahead', [9, 2, 106, 11, 16, 30, 58], [5, 2.3, 92, 11, 16, 30, 58]),
  nowBroll('skyline', "from beside Chuck's head: the lawn, the pool, the Mall and the city to the west", [-50, 37, 22, -10, 16, 400, 60], [-44, 38, 26, 10, 16, 400, 60]),
  nowBroll('mall', 'down the Mall: the elms, the drives and the Washington Monument', [0, 5, 204, 0, 30, 640, 50], [0, 9, 232, 0, 30, 640, 50]),
  // beat 7: thanks
  { name: 'now-closing', beat: 'vlog2-7', secs: 14, fy: 0.2, today: true, crowd: { n: 28, piles: [0], tiers: MIX }, park: true,
    top: 'the closing wide: the whole scene as it is today, pulling slowly back and up over the pool, sky above for an end card',
    path: [[0, 12, 166, 0, 30, 0, FRONT], [0, 42, 262, 0, 24, 0, FRONT]] },
  // ---- a look round, for finding a framing: --only scout --at 0 --query 'cam=x,y,z,lookX,lookY,lookZ,fov' (today's world; &world=launch for full piles; &cam= works on every shot)
  { name: 'scout', beat: 'tool', secs: 2, fy: 0, fx: 0, park: true, today: q.get('world') !== 'launch', top: 'a still from any camera position, for scouting (see &cam=)',
    cam: () => view(0, 60, 200, 0, 20, 10, 55) },
  ...SITE_SHOTS,
];

const CSS = `
body.dir-clean #hud > :not(#toast):not(#pops):not(#fx) { display: none !important; }
body.dir-lone #timer { display: none !important; }
body.dir-shot #pops .say.gsay.gdock { display: none !important; }   /* a giant's remark docked at the top because he is out of the picture */
body.dir-quiet #pops .say { display: none !important; }   /* quiet: true = nobody gets a word in: neither man, nor the game's remarks about digging up the lawn */
body.dir-top #reps { align-items: flex-start; }
@media (min-aspect-ratio: 1/1) { body.dir-left #reps { justify-content: flex-start; padding-left: 7vw; } }   /* 16:9: the presenter has the right third */
#dir-card { position: fixed; z-index: 4; left: 50%; top: 5%; width: min(86vw, 430px); padding-bottom: 8px; transform: translateX(-50%) rotate(-2deg); text-align: center; pointer-events: none; }
#dir-card h1 { margin-bottom: 4px; } #dir-card p { margin: 6px 0 0; font-weight: 700; }
#dir-guide { position: fixed; inset: 0; z-index: 9; pointer-events: none; font: 700 11px var(--px); color: #fff; text-shadow: 1px 1px 0 #000; }
#dir-guide i { position: absolute; left: 0; right: 0; top: 60%; border-top: 2px dashed #ffc21a; }
#dir-guide u { position: absolute; left: 0; right: 0; top: 75%; bottom: 0; background: repeating-linear-gradient(-45deg, #e2392f55 0 10px, #0000 10px 20px); border-top: 2px solid #e2392f; }
#dir-guide b { position: absolute; left: 6px; top: calc(60% + 4px); } #dir-guide s { position: absolute; left: 6px; top: calc(75% + 4px); text-decoration: none; }
#dir-list { position: fixed; z-index: 9; left: 8px; top: 8px; bottom: 8px; width: 230px; overflow: auto; background: #14110dee; padding: 8px; font: 12px/1.5 var(--px); }
#dir-list a { display: block; color: #ead9b0; text-decoration: none; } #dir-list a:hover { color: #ffc21a; }`;

export async function init(game) {
  const name = q.get('shot'), crowdN = Math.min(400, Math.max(0, Number(q.get('crowd')) || 0));
  if (name === null && !q.has('director') && !crowdN) return null;
  const el = (tag, id, html) => { const e = document.createElement(tag); e.id = id; if (html) e.innerHTML = html; document.body.append(e); return e; };
  el('style', 'dir-style').textContent = CSS;
  let cur = null, free = null, label = null, only = null;

  if (name !== null) {
    // A shot is always a private practice dig, and it leaves the browser exactly as it found it: no save is written,
    // and anything the game or a plugin stores while it runs is put back when the page goes away.
    game.solo = true; game.save = () => {};
    const toast = game.hud.toast.bind(game.hud);
    game.hud.toast = (msg, secs, pri) => { if (!msg || !only || only.test(msg)) toast(msg, secs, pri); };
    let kept = []; try { kept = Object.entries(localStorage); } catch (e) { /* private window */ }
    addEventListener('pagehide', () => { try { localStorage.clear(); for (const [k, v] of kept) localStorage.setItem(k, v); } catch (e) { /* private window */ } });
  }
  if (q.has('director') && name === null) el('div', 'dir-list', SHOTS.map((s) => `<a href="?solo&autostart&guide&shot=${s.name}">${s.name}</a>`).join(''));

  // One frame of game time. The recorder's clock (CSS animations, timers) moves with it.
  function step(dt) { window.__capture?.begin(); game.frame(dt); window.__capture?.tick(dt * 1000); }
  async function run(n, dt = 1 / 30) { for (let i = 0; i < n && !cur?.error; i++) { step(dt); await breathe(); } return cur?.error || null; }

  async function stage(which = name) {
    const shot = SHOTS.find((s) => s.name === which);
    if (!shot) return { error: `no shot called "${which}"` };
    if (only) return { name: shot.name, error: 'one shot per page: load it again for another' };
    if (!game.started) { window.__capture?.begin(3); $('play').click(); }   // where a newcomer is stood is a roll of the dice too: the same one every take, or a man who watches you cross the lawn never ends up looking quite the same way
    const S = { input: { x: 0, z: 0, run: false, dig: false }, R: rng(seedOf(shot.name)) }, p = game.player, lob = game.lobby;
    if (!shot.any && !game.site?.hub) return { name: shot.name, error: 'this shot is staged at the Capitol: load it without ?site' };
    only = shot.toasts || STORY;
    try {
      if (!shot.any) await legacyPair(game);
      else if (!(S.pile = pileOf(game))) return { name: shot.name, skip: 'no pile here' };
      await run(SETTLE * 30);
      // every model the shot can call for, so nothing pops in late and frames do not depend on the network
      await Promise.all([HERO.char, ...(shot.crowd ? CFG.people : []), ...CFG.suits].map((n) => load(`/models/${n}.glb`, { alpha: true }))
        .concat(TOOLS.map((t) => load(`/models/tools/${t.id}.glb`))));
      // a clean slate: full piles, shut mounds that stay shut, nobody about, both clocks set back from NOW
      // (the clocks read Date.now(), so the offset below cancels it: under the recorder the two are the same moment)
      for (const f of game.fields) { f.reset(); f.follow = false; }   // digs for show are never pulled back to the server's pile
      for (const m of lob.mounds) lob.set(m, 0, true);
      for (const a of lob.agents) a.hp = 0;
      lob.waves = 1e9;
      if (!shot.any) game.deadlines = G.map((g) => Date.parse(g.deadline) + Date.now() - NOW);
      p.hp = CFG.player.hp; p.deductible = 0; for (const k in p.fx) p.fx[k] = 0;
      p.name = HERO.name; p.avatar.setName(HERO.name); await p.setCharacter(HERO.char);
      put(game, game.site?.spawn?.x ?? CFG.spawn.x, game.site?.spawn?.z ?? CFG.spawn.z, PI, 0);
      game.hud.toast('', 0); game.testInput = S.input;
      const hud = q.get('hud') || shot.hud || 'clean', B = document.body.classList;
      B.add('dir-shot'); B.toggle('dir-clean', hud !== 'full'); B.toggle('dir-lone', !shot.crowd); B.toggle('dir-top', !!shot.sheetTop); B.toggle('dir-left', !!shot.sheetLeft); B.toggle('dir-quiet', !!shot.quiet); B.toggle('touch', !!shot.touch && hud === 'full');
      // Upright, the presenter stands across the bottom, so the picture is lifted (fy). In a 16:9 window (tools/shots.mjs
      // --wide) he sits bottom right instead: the picture slides left (fx) so the subject lands in the left two thirds,
      // and is lifted only a little.
      const WIDE = innerWidth > innerHeight;
      game.cam = null; game.view = WIDE ? [q.has('fx') ? Number(q.get('fx')) || 0 : shot.fx ?? 0.16, (shot.fy ?? 0.18) * 0.3] : [0, shot.fy ?? 0.18]; game.resize();   // &fx=0: a wide take with nobody standing in it, subject centred
      if (shot.today) today(game);
      const skip = await shot.setup?.(game, S);
      if (skip) return { name: shot.name, skip };
      if (shot.park) { const far = shot.any ? Math.min(280, (game.site?.radius || 300) - 20) : 300; put(game, 0, -far, 0, 0); p.avatar.setVisible(false); }   // nobody home: behind the Capitol (or the far edge of a site), out of every frame
      if (shot.crowd) {
        CFG.net.shown = CFG.net.shownTouch = Math.max(CFG.net.shown, shot.crowd.n);   // everybody gets a body
        S.crowd = makeCrowd(game, shot.crowd.n, { seed: seedOf(shot.name), ...shot.crowd });
        game.net.notice = `${shot.crowd.n + 1} digging right now`;
      }
      for (const f of game.fields) f.shown = f.progress;   // staging is not a milestone
      if (shot.card && q.get('card') !== '0') el('div', 'dir-card', shot.card === 'title' ? "<h1>Chuck <i>&amp;</i> Hakeem <span>Won't Leave</span></h1>" : '<h1>mann.cool<span>/leave</span></h1><p>play it right now, in your browser</p>').className = 'box';
      if (q.has('guide')) label = el('div', 'dir-guide', '<i></i><u></u><b></b><s>PRESENTER STANDS HERE</s>').querySelector('b');
      // bodies arrive two at a time, so a crowd needs a longer run-up
      cur = { shot, S, T: -Math.max(shot.pre ?? 1, shot.crowd ? shot.crowd.n * 0.16 + 2 : 0), error: null };
      while (cur.T < -1e-6 && !cur.error) await run(1);
    } catch (e) { return { name: shot.name, error: String(e?.message || e) }; }
    return cur.error ? { name: shot.name, error: cur.error } : { name: shot.name, secs: shot.secs, beat: shot.beat, hud: document.body.classList.contains('dir-clean') ? 'clean' : 'full' };
  }

  function update(dt) {
    if (crowdN && !free && !cur && name === null && game.started && game.ready) free = makeCrowd(game, crowdN, { lower: game.solo ? Math.min(0.5, 20 / crowdN) : 0 });   // a practice pile sinks a little; the shared one is the server's
    free?.update(dt);
    if (!cur || cur.error) return;
    const { shot, S } = cur, T = cur.T += dt;
    try {
      shot.act?.(T, game, S, dt);
      if (T >= -(shot.crowd?.lead ?? 1e9)) S.crowd?.update(dt);
      game.cam = LOOK.length >= 6 ? view(...LOOK) : shot.follow ? null : shot.path ? glide(shot.path[0], shot.path[1], sat(T / shot.secs)) : shot.cam(Math.max(0, T), game, S);
    } catch (e) { cur.error = String(e?.message || e); }
    if (label) label.textContent = `${shot.name}  ${Math.max(0, T).toFixed(1)} / ${shot.secs}s  top 60% above this line`;
    window.__capture?.begin(1);
  }

  // played by hand: stage it as soon as the world is built (the recorder calls stage() itself)
  if (name !== null && !q.has('capture')) { const wait = setInterval(() => { if (game.ready) { clearInterval(wait); stage().then((r) => { if (r.error || r.skip) { only = /./; game.hud.toast(`${name}: ${r.error || r.skip}`, 8); } }); } }, 100); }

  return { update, stage, run, shots: SHOTS.map(({ name, beat, secs, hud = 'clean', top }) => ({ name, beat, secs, hud, top })), get error() { return cur?.error || null; } };
}
