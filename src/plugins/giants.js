// The buried giants, alive: every bust on this page (any number of them, at any size L and any facing). They watch you
// cross the ground, flinch when a tool lands by the head, fidget harder as the dirt drops (arms past half way, a real
// wobble past three quarters), shed dirt off their shoulders, peek at their own clocks, and talk: one speech bubble at a
// time, hung under the chin, or docked at the top of the screen with his name on it when he is out of the picture.
// An event pile (a prop, not a person) says nothing, but plays its song (def.song, v-song) to whoever stands near it.
// All of it is for show, in this browser only; nothing here touches the dig. The piles here can be rebuilt at any time
// (the `piles` event): everything held per pile is made again then.
// Other add-ons may call game.plugins.giants.say(i, text) and .react(i, context, fill); each bubble is announced on the
// bus as 'giantSay' { i, w, giant, text, secs }.
import './giants.css';
import { PerspectiveCamera, Vector3 } from 'three';
import { CFG } from '../config.js';
import { at } from '../base.js';

// ---- WORDS: every line a giant says lives in content/ (content/README.md), stamped by the owner, and is published
// to public/content/people/<person>.json by tools/content/build.mjs. This add-on fetches the file of each person who
// has a pile on this page: `lines` (his own, by situation), `shared` (lines any giant may say) and `duets` (spoken in
// turn, only where every voice in one has a pile on this site). A person with no stamped lines stays silent but still
// moves. Situations: idle early mid late flinch milestone moundOpen moundDown toolUp dead called few crowd horde day
// hour ten rest swat cheer otherOut otherIn dug lost won. {N} = people digging right now, {TOOL} = your new tool,
// {LOBBY} = the lobby whose nest opened or fell.
// A pile's person is its pile id, except an archived pile whose man has moved on to a new pile (the file says so in
// its `piles` list): Chuck's old Capitol pile is Schumer's file.
const ALIAS = { 'chuck-capitol': 'schumer-ny' };
const files = new Map();   // person id -> Promise of the published file (or null)
const fileOf = (id) => {
  if (!files.has(id)) files.set(id, fetch(at(`/content/people/${encodeURIComponent(id)}.json`)).then((r) => (r.ok ? r.json() : null)).then((j) => (j && typeof j === 'object' ? j : null)).catch(() => null));
  return files.get(id);
};
// One voice from a person's file: his own lines, then the shared ones, per situation. null when there is nothing to say.
function voiceOf(doc) {
  if (!doc) return null;
  const v = {}, add = (set) => { for (const [k, list] of Object.entries(set || {})) if (Array.isArray(list)) (v[k] ||= []).push(...list.filter((t) => typeof t === 'string' && t)); };
  add(doc.lines); add(doc.shared);
  return Object.keys(v).length ? v : null;
}
// The legacy pair carry no chamber in their defs; their old ids say which side of the building they were on.
const SIDE = { chuck: 'senate', hakeem: 'house' };
// ---- end of WORDS

const G = CFG.giant, DONE = CFG.dirt.doneAt;
// Distances are for an L = 1 pile and grow with each pile's L.
const SEE = 105;      // he watches you inside this many metres (the spawn point is 99 m from either man at the Capitol)...
const FRONT = 1.3;    // ...while you are within this angle of straight ahead of him (radians); NECK = how far the head turns
const NECK = 1.05, HEAR = 115, FAR = 170;   // he talks with you inside HEAR; beyond FAR he is left alone entirely
const OUCH = 13;      // a bite this close to the middle of his head makes him flinch
const GAP = [12, 25]; // seconds of quiet between two bubbles
// Heights above the pile's base, at L = 1. CHIN: the highest a bubble hangs (his nose: with him buried to the eyes that
// is the dirt in front of his face). JAW: the underside of his chin on the models, where it hangs once the dirt is below it.
const CHIN = 27.5, JAW = 22.5, EYE = 30, SIDES = [-1, 1];
const SONG_R = 90, SONG_VOL = 0.7;   // an event's song: heard inside this many metres (times L), this loud at the pile
// bubble states: where it sits (0 under his chin, 1 docked and he is up ahead, 2 docked: he is to the left, 3: to the right) x hidden behind a toast
const CLS = ['', ' gdock', ' gdock gl', ' gdock gr'].flatMap((c) => ['say gsay' + c, 'say gsay' + c + ' ghush']);
const rnd = (a, b) => a + Math.random() * (b - a), unit = (x) => Math.max(0, Math.min(1, x));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const CAPTURE = new URLSearchParams(location.search).has('capture');

export function init(game) {
  const { bus, hud } = game, p = game.player, v = new Vector3(), eye = new PerspectiveCamera(), bags = new Map(), cool = {}, todo = [];
  let S = [], who = {}, BOTH = { duet: [] }, rev = 0;
  const cur = { on: false, s: null, el: null, t: 0, w: 0, h: 0, x: 0, y: 0, mode: 0, state: -1, dockY: 0, low: false };   // the one bubble
  let toastT = 0, bigT = 0, idleAt = Infinity, gapAt = 0, tick = 0, lastBite = -1e9, duet = null, bye = null, sx = 0, sy = 0, W = innerWidth, H = innerHeight;
  addEventListener('resize', () => { W = innerWidth; H = innerHeight; });

  // ---- who is here: one record per pile on this page, made again whenever the piles are
  function make(gi, i) {
    const c = gi.cfg, k = gi.L || c.L || 1, face = gi.root.userData.facing ?? c.facing ?? 0;
    const person = c.kind === 'event' || c.prop ? null : ALIAS[c.pid] || c.pid || c.id;
    return { i, gi, f: game.fields[i], person, chamber: c.chamber || SIDE[c.id] || null, voice: null, w: c.w,
      k, face, fx: Math.sin(face), fz: Math.cos(face), cs: Math.cos(face), base: gi.root.userData.baseY ?? G.baseY, x: gi.x ?? c.x, z: gi.z ?? c.z,
      L: undefined, R: undefined, lx: 0, rx: 0, tx: gi.root.rotation.x, tz: gi.root.rotation.z,
      d: Infinity, live: false, arms: false, tilt: false, att: 0, yaw: 0, pitch: 0, up: 0, glance: 0, peek: 0, flinch: 0, jolt: 0, crumbT: -9, ph: Math.random() * 6, wp: 0, band: -1 };
  }
  function rebuild() {
    const gen = ++rev;
    for (const s of S) rest(s);
    drop(); duet = null; bye = null; todo.length = 0;
    S = game.giants.map(make);
    who = {};
    for (const s of S) { who[s.gi.cfg.id] = s; if (s.person) who[s.person] ||= s; }
    BOTH = { duet: [] };
    // the words arrive when they arrive; until then he only moves
    const ids = [...new Set(S.map((s) => s.person).filter(Boolean))];
    Promise.all(ids.map(fileOf)).then((docs) => {
      if (gen !== rev) return;   // the piles changed again meanwhile
      const doc = new Map(ids.map((id, n) => [id, docs[n]])), seen = new Set();
      for (const s of S) if (s.person) s.voice = voiceOf(doc.get(s.person));
      // duets whose every voice has a pile here, each once (both people's files carry the same block)
      for (const d of docs) for (const b of d?.duets || []) {
        const roles = b?.voices || {}, key = JSON.stringify(b?.set);
        if (!Array.isArray(b?.set) || seen.has(key) || !Object.values(roles).every((id) => who[id])) continue;
        seen.add(key);
        for (const lines of b.set) if (Array.isArray(lines) && lines.length) BOTH.duet.push(lines.map(([role, text]) => [roles[role] || role, text]));
      }
    });
  }

  // ---- the body
  const lx = (s, dx, dz) => dx * s.cs - dz * s.fx;   // a world offset from his middle, as metres to his left (-) or right (+)
  // His arms, once his model has loaded (the models will be swapped: nothing here needs them to exist).
  function arms(s) {
    if (s.L !== undefined || !s.gi.root.children.length) return;
    s.L = s.gi.root.getObjectByName('Arm_L') || null; s.R = s.gi.root.getObjectByName('Arm_R') || null;
    s.lx = s.L ? s.L.rotation.x : 0; s.rx = s.R ? s.R.rotation.x : 0;
  }
  // Back exactly as the model was made: head straight, arms down, bust upright.
  function rest(s) {
    s.gi.turn = s.gi.nod = 0; s.live = s.arms = false; s.att = s.flinch = s.jolt = s.up = 0;
    if (s.L) s.L.rotation.x = s.lx;
    if (s.R) s.R.rotation.x = s.rx;
    if (s.tilt) { s.gi.root.rotation.x = s.tx; s.gi.root.rotation.z = s.tz; s.tilt = false; }
  }
  function body(s, dt) {
    const gi = s.gi, c = gi.cfg, root = gi.root, dx = p.pos.x - s.x, dz = p.pos.z - s.z, d = s.d = Math.hypot(dx, dz), aloft = gi.was === 'dug';
    if (c.prop || !root.visible || (d > FAR * s.k && !aloft)) { if (s.live) rest(s); return; }
    s.live = true; arms(s);
    // how rattled he is: 0 buried and comfortable .. 1 nearly out. A man whose clock ran out has nothing left to worry about.
    const a = aloft ? 1 : gi.was === 'lost' ? 0 : unit(s.f.progress / DONE);
    // He watches you while you are in front of him; the core's own idle sway is what he does otherwise.
    const want = wrap(Math.atan2(dx, dz) - s.face), sees = !aloft && d < SEE * s.k && Math.abs(want) < FRONT && p.dead <= 0 && s.glance <= 0;
    s.att += ((sees ? 1 : 0) - s.att) * Math.min(1, dt * 2.5);
    if (sees) {
      s.yaw += (Math.max(-NECK, Math.min(NECK, want)) - s.yaw) * Math.min(1, dt * 4);
      s.pitch += (Math.min(0.22, Math.atan2(s.base + EYE * s.k - p.pos.y, Math.max(8, d)) * 0.45) - s.pitch) * Math.min(1, dt * 4);   // and down at you, a little: his chin is in the dirt
    }
    s.ph += dt * (0.9 + a * 2.8);   // the fidget: faster and wider as the dirt drops
    s.glance -= dt; s.up += ((s.glance > 0 ? -0.5 : 0) - s.up) * Math.min(1, dt * 7);   // a look up at the sign over his head
    const k = Math.max(0, 1 - dt * 5); s.flinch *= k; s.jolt *= k;
    gi.turn = (s.yaw - Math.sin(game.time * 0.35 + c.x) * 0.35) * s.att * 0.9 + Math.sin(s.ph) * 0.3 * a * (1 - s.att * 0.5) + s.jolt;
    gi.nod = s.pitch * s.att + s.up + s.flinch + Math.sin(s.ph * 1.7) * 0.06 * a + (cur.on && cur.s === s ? Math.sin(game.time * 13) * 0.035 : 0);   // and he nods along to his own words
    // past half way the arms come free and start paddling (and they wave all the way up when he floats off)
    const ak = aloft ? 1 : unit((a - 0.5) / 0.25);
    if (ak > 0 || s.arms) {
      s.arms = ak > 0;
      if (s.L) s.L.rotation.x = s.lx - ak * (0.4 + 0.4 * Math.sin(s.ph * 1.9));
      if (s.R) s.R.rotation.x = s.rx - ak * (0.4 + 0.4 * Math.sin(s.ph * 1.9 + 2.6));
    }
    // past three quarters the whole bust rocks in its hole. Upright again, exactly, before the core floats him away.
    const wk = aloft ? 0 : unit((a - 0.75) / 0.2);
    if (wk > 0 || s.tilt) {
      s.tilt = wk > 0; s.wp += dt * (2.2 + wk * 2.4);
      root.rotation.z = s.tz + Math.sin(s.wp) * 0.035 * wk; root.rotation.x = s.tx + Math.sin(s.wp * 0.73 + 1) * 0.02 * wk;
    }
  }
  // A point `side` metres to his right and `front` metres ahead of his middle (both at L = 1), in the world.
  const off = (s, side, front) => [s.x + (side * s.cs + front * s.fx) * s.k, s.z + (-side * s.fx + front * s.fz) * s.k];
  // Dirt slides off his shoulders.
  function shed(s) {
    for (const side of SIDES) { const [x, z] = off(s, side * 9.3, 1); game.puff(x, Math.max(s.base + G.shoulderY * s.k, game.surface(x, z)) + 0.5, z, 7, 3); }
  }
  function flinchAt(x, z, kick, mine) {
    for (const s of S) {
      const dx = x - s.x, dz = z - s.z, r = OUCH * s.k;
      if (!s.live || s.gi.was === 'dug' || dx * dx + dz * dz > r * r) continue;
      s.flinch = -kick; s.jolt = (lx(s, dx, dz) > 0 ? -0.8 : 0.8) * kick;   // the head snaps back and away from the blow
      if (game.time - s.crumbT > 1.5) { s.crumbT = game.time; const [cx, cz] = off(s, 0, 1); game.puff(cx, s.base + G.height * s.k, cz, 4, 5); }   // and loses a few crumbs
      if (mine && Math.random() < 0.5 && ok('flinch', 30)) react('flinch', s, 2, 5);
    }
  }
  // a pile that lives by one clock (a vote pile), as opposed to a senator's layer dates
  const oneClock = (s) => game.piles?.list[s.i]?.def?.mode === 'deadline';
  function slowly() {
    for (const s of S) {
      if (!s.live || s.gi.was !== 'buried') continue;
      const band = Math.floor(unit(s.f.progress / DONE) * 20);   // every twentieth of the pile, a little slides off (a jump is the server catching us up: no show)
      if (s.band >= 0 && band === s.band + 1) shed(s);
      s.band = band;
      // on his last day he keeps checking his own clock; in the last hour, when it flashes, he cannot stop
      const left = game.deadlines[s.i] - Date.now();
      if (Number.isFinite(left) && left < 86400e3 && !game.supercharged(s.i) && (s.peek -= 0.25) <= 0) { s.glance = 0.9; s.peek = left < 3600e3 ? rnd(4, 7) : rnd(16, 30); }
    }
  }

  // ---- the talking
  const able = (s) => !!s && !!s.voice && s.gi.root.visible && s.gi.was !== 'dug';
  const ok = (ctx, secs) => (game.time < (cool[ctx] || 0) ? false : ((cool[ctx] = game.time + secs), true));
  function nearest() { let best = null; for (const s of S) if (able(s) && s.d < HEAR * s.k && (!best || s.d < best.d)) best = s; return best; }
  // The next line from one of his lists, working through the list in a shuffled order so nothing repeats until all are used.
  function line(src, ctx) {
    const pool = src?.[ctx];
    if (!pool || !pool.length) return '';
    let b = bags.get(pool);
    if (!b) bags.set(pool, b = { order: pool.map((_, k) => k), k: pool.length, last: -1 });
    if (b.k >= b.order.length) {
      for (let k = b.order.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)), o = b.order[k]; b.order[k] = b.order[j]; b.order[j] = o; }
      if (b.order.length > 1 && b.order[0] === b.last) { b.order[0] = b.order[1]; b.order[1] = b.last; }
      b.k = 0;
    }
    return pool[b.last = b.order[b.k++]];
  }
  function drop() { if (cur.on) { cur.el.remove(); cur.on = false; } }
  // Where his bubble hangs from: the dirt line in front of his face, between his nose and the underside of his chin, so
  // that it never sits over his mouth once he is dug out (and rises with him when he floats off).
  const chinY = (s) => { const [x, z] = off(s, 0, 7); return Math.max(s.base + JAW * s.k, Math.min(s.base + CHIN * s.k, game.surface(x, z))) + s.gi.root.position.y - s.base; };
  // The camera this frame will be drawn with. The core applies a free camera (game.cam) after the add-ons have run,
  // and its own camera's matrices are a step behind until the picture is drawn.
  function view() {
    const c = game.cam, cam = game.camera;
    if (!c) { cam.updateMatrixWorld(); return cam; }
    eye.position.set(c.pos[0], c.pos[1], c.pos[2]); eye.lookAt(c.look[0], c.look[1], c.look[2]); eye.updateMatrixWorld();
    eye.projectionMatrix.copy(cam.projectionMatrix);
    return eye;
  }
  // One bubble. It hangs under his chin (his sign is over his head and has to stay readable). When that spot is off the
  // screen, under the HUD or too near an edge, the bubble docks at the top instead, with a tail toward where he is.
  // The HUD gives the bubble its lifetime (game time); where it sits is decided here (see giants.css).
  function say(s, text) {
    const c = s.gi.cfg, secs = Math.max(3.2, Math.min(6.5, 2 + text.length * 0.055)), [bx, bz] = off(s, 0, 5);
    drop();
    const el = hud.say?.(text, bx, chinY(s), bz, secs, 'gsay gdock');
    if (!el) return;
    el.dataset.who = c.name;
    // docked: under the notice line (which grows and shrinks), clear of the placards
    cur.dockY = Math.max(H <= 500 ? 44 : W <= 700 ? 216 : 52, (document.getElementById('timer')?.getBoundingClientRect().bottom || 0) + 21);
    // Under mann.cool's shell MENU, SOUND and the placards hang a row lower (style.css), and on a phone on its side the
    // notice line is at the bottom of the screen, which put the dock below it and out of sight: there it docks under
    // whatever of ours the centred bubble would cross (131: half the widest bubble and a little).
    const shell = !!game.shellRects?.().length, box = (sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r && r.width && r.height ? r : null; };
    if (shell) {
      const t = box('#timer');
      cur.dockY = Math.max(H <= 500 ? 44 : W <= 700 ? 216 : 52, t && t.top < H / 2 ? t.bottom + 21 : 0);
      for (const sel of H <= 500 ? ['#guidechip > div', '#sndbtn', '#menubtn'] : W > 700 ? ['#sndbtn', '#menubtn', '#giants'] : []) { const r = box(sel); if (r && r.right > W / 2 - 131 && r.left < W / 2 + 131) cur.dockY = Math.max(cur.dockY, r.bottom + 21); }
    }
    el.style.setProperty('--gy', cur.dockY + 'px');
    cur.on = true; cur.s = s; cur.el = el; cur.t = secs; cur.mode = 0; cur.state = cur.x = cur.y = -1;
    cur.w = el.offsetWidth; cur.h = el.offsetHeight;
    // ... and on a short upright phone the row its buttons take pushes the dock down onto CALL YOUR REPS: nothing is shown there
    const reps = shell && W <= 700 && H >= W ? box('#repsbtn') : null;
    cur.low = !!reps && cur.dockY + cur.h > reps.top && W / 2 + cur.w / 2 > reps.left;
    idleAt = game.time + secs + rnd(GAP[0], GAP[1]) * (s.gi.was === 'lost' ? 2 : 1);
    track();
    bus.emit('giantSay', { i: s.i, w: s.w, giant: c, text, secs });
  }
  // Where a bubble of this size can go for him: 0 = under his chin (at sx, sy), 1-3 = docked.
  function spot(s, w, h) {
    const narrow = W <= 700 && H > 500, half = w / 2, [bx, bz] = off(s, 0, 5);
    v.set(bx, chinY(s), bz).project(view());
    const on = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
    sx = Math.round((v.x + 1) * 0.5 * W); sy = Math.round((1 - v.y) * 0.5 * H) + 14;
    const under = game.shellRects?.().length ? 56 : 0;   // under mann.cool's shell the placards and the list hang that much lower (style.css)
    const clear = narrow ? 222 + under : sx - half < 290 || sx + half > W - 250 ? 180 + under : 44;   // the placards, the lobby list and the news run along the top
    return on && sx - half > 6 && sx + half < W - 6 && sy > clear && sy + h < H * (narrow ? 0.64 : 0.78) ? 0 : on ? 1 : (v.z > 1 ? -v.x : v.x) < 0 ? 2 : 3;
  }
  const toastY = () => (H <= 500 ? 140 : W <= 700 ? Math.max(H * 0.3, 232) : H * 0.2);   // where the core's big line sits (style.css)
  function track() {
    if (cur.mode === 0 && (cur.mode = spot(cur.s, cur.w, cur.h)) === 0) {   // once docked it stays docked: no hopping about as you look round
      if (sx !== cur.x) cur.el.style.setProperty('--gx', (cur.x = sx) + 'px');
      if (sy !== cur.y) cur.el.style.setProperty('--gt', (cur.y = sy) + 'px');
    }
    // never over a new tool or a man coming out; and a docked bubble steps aside for any big line it would sit on
    const hush = bigT > 0 || (cur.mode > 0 && (cur.low || (toastT > 0 && cur.dockY + cur.h + 8 > toastY())));
    const state = cur.mode * 2 + (hush ? 1 : 0);
    if (state !== cur.state) cur.el.className = CLS[cur.state = state];
  }
  // Something happened that he has a view on: he says so when he next gets a word in, if it is still news by then.
  function react(ctx, s, pri, shelf = 12, fill = null, wait = 0.7) {
    if (!game.started || !s || !s.voice || !s.voice[ctx]) return;
    if (todo.length >= 4) todo.shift();
    todo.push({ ctx, s, pri, fill, at: game.time + wait, until: game.time + wait + shelf });
  }
  const put = (text, fill) => (fill == null ? text : text.replace(/\{[A-Z]+\}/g, fill));
  // Two (or more) of them, across the site, to each other. Only giants who share this site, all still buried.
  function startDuet() {
    if (S.length < 2 || !BOTH.duet.length) return false;
    const lines = line(BOTH, 'duet');
    if (!lines || !lines.every(([id]) => able(who[id]) && who[id].gi.was === 'buried')) return false;
    duet = { lines, n: 0 };
    return true;
  }
  // The ordinary chatter, every so often: how the dig is going for him, the crowd, his clock, or another giant here.
  function chat(t) {
    let s = nearest();
    if (!s) { idleAt = t + 4; return; }
    if (S.length > 1 && Math.random() < 0.45) { const o = S[(s.i + 1 + Math.floor(Math.random() * (S.length - 1))) % S.length]; if (o !== s && able(o) && o.d < HEAR * o.k) s = o; }
    const st = s.gi.was, left = game.deadlines[s.i] - Date.now(), hot = st === 'buried' && oneClock(s) && !game.supercharged(s.i) && left < 86400e3;
    const n = game.net?.online ? game.net.count : 0, a = s.f.progress / DONE, idle = t - lastBite, maybe = (k) => Math.random() < k;
    let ctx = maybe(0.5) ? 'idle' : a < 0.1 ? 'early' : a < 0.6 ? 'mid' : 'late';
    if (st === 'lost') ctx = 'won';
    else if (hot && maybe(0.3)) ctx = left < 3600e3 ? 'hour' : 'day';
    else if (maybe(0.12) && startDuet()) return;
    else if (idle > 25 && idle < 150 && maybe(0.4)) ctx = 'rest';
    else if (n >= 2 && maybe(0.2)) ctx = n < 25 ? 'few' : n < 1000 ? 'crowd' : 'horde';
    const text = line(s.voice, ctx) || line(s.voice, 'idle');
    if (text) say(s, put(text, n ? n.toLocaleString() : null)); else idleAt = t + 10;
  }
  function talk(dt) {
    const t = game.time;
    if (toastT > 0) toastT -= dt;
    if (bigT > 0) bigT -= dt;
    if (cur.on) { if ((cur.t -= dt) <= 0) { cur.on = false; gapAt = t + (duet ? 0.5 : 2.5); } else track(); }
    if ((tick += dt) < 0.25) return;
    tick = 0; slowly(); music();
    // His last line, on the way up, once the big news of his going has had the screen to itself. Nobody talks before it.
    if (bye) {
      const s = bye, gone = !s.gi.root.visible;
      if (gone || toastT <= 0) { bye = null; const text = gone ? '' : line(s.voice, 'dug'); if (text) say(s, text); }
      return;
    }
    if (cur.on || t < gapAt || toastT > 0 || (game.over && !game.looking)) return;
    if (duet) {   // the answer from across the site
      const [id, text] = duet.lines[duet.n], s = who[id];
      if (!able(s) || s.gi.was !== 'buried') duet = null;
      else { say(s, text); if (++duet.n >= duet.lines.length) duet = null; }
      return;
    }
    let best = null;
    for (let k = todo.length - 1; k >= 0; k--) if (t > todo[k].until || !able(todo[k].s)) todo.splice(k, 1);
    for (const q of todo) if (t >= q.at && q.s.d < HEAR * q.s.k && (q.pri > 2 || t >= gapAt + 4) && (!best || q.pri > best.pri)) best = q;   // small remarks leave a longer pause
    if (best) { todo.splice(todo.indexOf(best), 1); const text = line(best.s.voice, best.ctx); if (text) say(best.s, put(text, best.fill)); return; }
    if (t >= idleAt) chat(t);
  }

  // ---- an event pile's song (v-song: def.song = { url, title }): it plays while you are near that pile and it is
  // still open, louder as you get closer. Only if the player has the music on (the SOUND tab), never under ?capture.
  // game.plugins.giants.song says what is playing, so the soundtrack can step aside for it (audio.js, C9).
  const song = { el: null, url: '', title: '', w: -1, vol: 0, playing: false };
  // A hidden tab runs no animation frames, so music() would never see it: stop the song here (as audio.js does).
  document.addEventListener('visibilitychange', () => { if (document.hidden && song.el) { song.el.pause(); song.vol = 0; song.playing = false; } });
  function music() {
    if (CAPTURE) return;
    let best = null, want = 0;
    const m = game.plugins.audio?.music, allowed = game.started && document.visibilityState !== 'hidden' && (!m || m.on !== false);
    if (allowed) for (const s of S) {
      const u = s.gi.cfg.song?.url;
      if (typeof u !== 'string' || !/^(https:\/\/|\/)/.test(u) || game.status(s.i) !== 'buried') continue;
      const d = Math.hypot(p.pos.x - s.x, p.pos.z - s.z), r = SONG_R * s.k, k = unit(1 - d / r);
      if (k > want) { want = k; best = s; }
    }
    if (best && best.gi.cfg.song.url !== song.url) {
      song.el?.pause();
      const u = best.gi.cfg.song.url;
      song.el = new Audio(u.startsWith('/') ? at(u) : u); song.el.loop = true; song.el.volume = 0; song.vol = 0;
      song.url = u; song.title = String(best.gi.cfg.song.title || ''); song.w = best.w;
    }
    if (!song.el) return;
    song.vol += ((best ? SONG_VOL * want * want : 0) - song.vol) * 0.35;
    if (song.vol < 0.01 && !best) { song.el.pause(); song.vol = 0; song.playing = false; return; }
    song.el.volume = Math.min(1, Math.max(0, song.vol));
    if (song.el.paused) song.el.play().catch(() => {});
    song.playing = !song.el.paused;
  }

  // ---- what he hears about
  const mine = () => nearest() || S.find((s) => s.voice) || S[0];
  bus.on('piles', rebuild);
  bus.on('pilesGone', () => { for (const s of S) rest(s); drop(); duet = null; bye = null; todo.length = 0; S = []; who = {}; });
  bus.on('start', () => { idleAt = game.time + rnd(5, 8); });
  bus.on('toast', (e) => { toastT = e.secs; if (e.pri >= 3) bigT = e.secs; });
  bus.on('bite', () => { lastBite = game.time; });
  bus.on('dig', (e) => flinchAt(e.x, e.z, 0.16 + Math.min(0.2, e.r * 0.03), true));
  bus.on('remoteDig', (e) => { if (e.near) flinchAt(e.x, e.z, 0.1, false); });
  bus.on('milestone', (e) => { const s = who[e.giant?.id]; if (!s || !s.live) return; s.glance = 1.2; shed(s); react('milestone', s, 6); });
  // The lobby lines are generic jokes about lobbies (lunches, donors, being told what to think). Said about AIPAC in
  // particular, "who will tell me what I think" stops being a joke about lobbying and reads as an old slur, so the men
  // say nothing when that nest opens or falls. The author can write lines for it deliberately if he wants them.
  const plain = (e) => !e.quiet && e.mound?.lobby?.id !== 'aipac';
  bus.on('moundOpen', (e) => { if (plain(e)) react('moundOpen', mine(), 5, 12, e.mound.lobby.name); });
  bus.on('moundDown', (e) => { if (plain(e)) react('moundDown', mine(), 5, 12, e.mound.lobby.name); });
  bus.on('toolUp', (e) => { if (!e.quiet && e.tool) react('toolUp', mine(), 5, 14, e.tool.name.toUpperCase()); });
  bus.on('dead', () => { if (ok('dead', 45)) react('dead', mine(), 4, 6); });
  bus.on('agentDown', () => { if (Math.random() < 0.3 && ok('swat', 40)) react('swat', mine(), 2, 5); });
  bus.on('cheer', (e) => { if (e.self && ok('cheer', 40)) react('cheer', mine(), 2, 5); });
  // you phoned Congress: the giant of that chamber, if one is here, else whoever is nearest
  bus.on('called', (e) => { if (ok('called', 20)) react('called', S.find((s) => s.voice && s.chamber && s.chamber === e.chamber) || mine(), 4, 10); });
  bus.on('clock', (e) => { const s = S[e.i]; if (!s) return; s.glance = 1.4; react(e.secs <= 600 ? 'ten' : e.secs <= 3600 ? 'hour' : 'day', s, 7, 20); });
  bus.on('giant', (e) => {
    const s = S[e.i], dug = e.status === 'dug';
    if (!s || (!dug && e.status !== 'lost')) return;   // (a man can also be reopened: nothing to say about that)
    if (cur.on && cur.s === s) drop();
    duet = null;
    if (dug) bye = s; else react('lost', s, 9, 40, null, 1);
    for (const o of S) if (o !== s) react(dug ? 'otherOut' : 'otherIn', o, 8, 60, null, 10);
  });
  rebuild();
  if (game.started) idleAt = game.time + rnd(5, 8);

  return {
    update(dt) {
      if (!game.started) return;
      for (const s of S) body(s, dt);
      talk(dt);
    },
    say(i, text) { if (S[i] && text) say(S[i], String(text)); },
    react(i, ctx, fill = null) { react(ctx, S[i], 9, 12, fill); },   // fill: what goes in the line's {N} / {TOOL} / {LOBBY}, if it has one
    get song() { return { playing: song.playing, title: song.title, w: song.w, url: song.url }; },
    // for tests: who is here and whether their words have arrived
    get voices() { return S.map((s) => ({ i: s.i, w: s.w, id: s.gi.cfg.id, person: s.person, lines: s.voice ? Object.values(s.voice).reduce((n, l) => n + l.length, 0) : 0 })); },
    get duets() { return BOTH.duet.length; },
  };
}
