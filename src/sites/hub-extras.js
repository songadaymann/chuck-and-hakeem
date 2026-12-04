// The hub's own extras (C3): the commons in front of the House-floor pile (w-commons: the season and calendar board,
// the dig bus stop, the photo spot, the phone booth) and the labels and pins on the map of the country painted on the
// Mall (w-map). The ground under all of it (the commons' gravel, the map itself) is painted by
// src/scenery/mods/10-ground.js and laid out in src/scenery/plan.js (COMMONS, MAP_STATES), so it costs no draw call.
//
// src/sites/index.js calls build() when the page is the hub. Two meshes, one material and one 1024 x 512 canvas
// texture: `commons` (props and their lettering) and `mall` (map labels, pins, the map's title). Each is culled on
// its own, so at most +2 draw calls, and none when you face the Capitol from the Mall or stand behind it.
//
// What other code may read: game.hub (also returned) =
//   { spots: COMMONS, photo, siteAt(x, z), here, refresh(), update(dt) }
//   here: the spot you are standing in now ('bus' | 'booth' | 'photo' | 'map' | null) and, on the map, `here.site`.
// Events (game.bus): `spot` { id: 'bus' | 'booth' | 'photo' | 'map', on, site? } when you walk into or out of one; on
// the map, `site` is the state's site id (shared/piles.js SITES). The bus (C5), the call panel (C7) and the postcard
// button (w-postcards) open from these; this file only says where you are.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CFG } from '../config.js';
import { ps1ify, canvasTex, FONT } from '../ps1.js';
import * as K from '../scenery/kit.js';
import { COMMONS, MAP_STATES, MAP_BOX, mapSiteAt } from '../scenery/plan.js';
import { PILES, DUES, dueMs, siteById } from '../../shared/piles.js';
import { ST, PL } from '../../shared/proto.js';

const W = 1024, H = 512;
const STEEL = 0x9aa0a6, DARK = 0x2c3036, GREEN = 0x1f5a3a, BLUE = 0x1b4fa8, RED = 0xc8201a, WOOD = 0xa9763f, GLASS = 0x27323d, CREAM = 0xf1eee4, ORANGE = 0xf2701c;
// Where each piece of lettering lives on the canvas: [x, y, w, h] in pixels.
const LABEL = { w: 256, h: 80 };   // seven map labels, four to a row, from the top-left
const R = {
  title: [0, 160, 512, 56], board: [0, 224, 512, 288],
  bus: [512, 160, 256, 64], busPanel: [768, 160, 256, 112], booth: [512, 224, 192, 48], boothCard: [704, 272, 128, 96],
  photoTop: [512, 280, 192, 48], photoFoot: [512, 336, 192, 32], stand: [832, 272, 128, 48], white: [1016, 504, 8, 8],
};
// OWNER: every line of wording on the props below (sign text, toasts, the board's headings).
const WORDS = {
  bus: ['DIG BUS', 'EVERY SITE · ONE RIDE'], busPanel: ['THE DIG BUS', 'STOPS AT EVERY', 'OPEN DIG SITE', 'STAND HERE TO RIDE'],
  booth: 'PHONE', boothCard: ['CALL', 'YOUR', 'SENATORS'], photoTop: 'GREETINGS FROM', photoFoot: 'THE CAPITOL DIG', stand: 'STAND HERE',
  title: 'THE DIG MAP · WALK ONTO A STATE',
  toast: { booth: 'PHONE BOOTH · CALL YOUR SENATORS', photo: 'PHOTO SPOT · SAY DIG' },
  noGoals: 'GOALS TO BE ANNOUNCED', noVote: 'NO VOTE ON THE FLOOR',
};
const GOAL_NAMES = { tot: 'M³ DUG', calls: 'CALLS MADE', nests: 'NESTS FLATTENED', kills: 'LOBBYISTS SWATTED', sites: 'SITES OPENED', peak: 'DIGGERS AT ONCE' };

const DAY = 86400e3;
const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const dateOf = (ms) => { const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value])); return `${p.weekday} ${p.day} ${p.month} ${p.year}`.toUpperCase(); };
const shortOf = (ms) => dateOf(ms).split(' ').slice(1, 3).join(' '), longOf = (ms) => dateOf(ms).split(' ').slice(1).join(' ');
const daysTo = (ms, now) => Math.max(0, Math.ceil((ms - now) / DAY));
const rowOf = (a) => { if (!Array.isArray(a)) return null; const r = {}; PL.forEach((k, i) => { r[k] = a[i]; }); return r; };

// ---- geometry: every part non-indexed with position, normal, colour and uv, so it all merges into one mesh
const UV = (r) => [r[0] / W, 1 - (r[1] + r[3]) / H, (r[0] + r[2]) / W, 1 - r[1] / H];
const WHITE_UV = (() => { const [u0, v0, u1, v1] = UV(R.white); return [(u0 + u1) / 2, (v0 + v1) / 2]; })();
function painted(geo) {   // a kit shape (tinted, no uv): give every corner the white texel
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (!g.attributes.normal) g.computeVertexNormals();
  const n = g.attributes.position.count, uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { uv[i * 2] = WHITE_UV[0]; uv[i * 2 + 1] = WHITE_UV[1]; }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}
// A plane of lettering `w` wide cut from canvas rect `r` (its height follows the rect's aspect), upright facing +Z with
// its bottom on y = 0, or lying face-up (`flat`) with the text's top toward +Z, read from the Capitol end.
function lettering(r, w, o = {}, flat = false) {
  const h = w * r[3] / r[2], [u0, v0, u1, v1] = UV(r);
  const g = new THREE.PlaneGeometry(w, h).toNonIndexed(), a = g.attributes.uv;
  for (let i = 0; i < a.count; i++) a.setXY(i, u0 + a.getX(i) * (u1 - u0), v0 + a.getY(i) * (v1 - v0));
  if (flat) g.rotateX(-Math.PI / 2).rotateY(Math.PI); else g.translate(0, h / 2, 0);
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(a.count * 3).fill(1), 3));
  return K.place(g, o);
}
function meshOf(parts, mat) {
  const g = mergeGeometries(parts.map((p) => { for (const k of Object.keys(p.attributes)) if (!['position', 'normal', 'color', 'uv'].includes(k)) p.deleteAttribute(k); return p; }), false);
  g.computeBoundingSphere(); g.computeBoundingBox();
  const m = new THREE.Mesh(g, mat);
  m.matrixAutoUpdate = false; m.updateMatrix();
  return m;
}

// ---- the canvas
function painter(ctx) {
  const fill = (c, x, y, w, h) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
  const say = (t, cx, cy, size, c, maxW, font = FONT.px, wt = 'bold', align = 'center') => {
    ctx.fillStyle = c; ctx.textAlign = align; ctx.textBaseline = 'middle';
    let s = size; do ctx.font = `${wt} ${s}px ${font}`; while (ctx.measureText(t).width > maxW && --s > 6);
    ctx.fillText(t, cx, cy + 1);
  };
  const clip = (r, fn) => { ctx.save(); ctx.beginPath(); ctx.rect(...r); ctx.clip(); ctx.translate(r[0], r[1]); fn(r[2], r[3]); ctx.restore(); };
  const plate = (r, bg, fg, lines, edge = fg) => clip(r, (w, h) => {
    fill(edge, 0, 0, w, h); fill(bg, 3, 3, w - 6, h - 6);
    const tot = lines.reduce((s, l) => s + l[1] + 4, 0); let y = (h - tot) / 2;
    for (const [t, s, c] of lines) { say(t, w / 2, y + (s + 4) / 2, s, c || fg, w - 14); y += s + 4; }
  });
  return { fill, say, clip, plate };
}

function drawStatic(P) {
  P.fill('#ffffff', ...R.white);
  P.plate(R.bus, '#1b4fa8', '#ffffff', [[WORDS.bus[0], 26], [WORDS.bus[1], 11, '#ffd23c']], '#ffffff');
  P.plate(R.busPanel, '#f4f1e6', '#14110d', WORDS.busPanel.map((t, i) => [t, i ? 12 : 18, i === 3 ? '#c02a1c' : undefined]), '#1b4fa8');
  P.plate(R.booth, '#c8201a', '#ffffff', [[WORDS.booth, 28]], '#ffd23c');
  P.plate(R.boothCard, '#f4f1e6', '#1b4fa8', WORDS.boothCard.map((t) => [t, 18]), '#1b4fa8');
  P.plate(R.photoTop, '#f6c81f', '#14110d', [[WORDS.photoTop, 22]], '#14110d');
  P.plate(R.photoFoot, '#14110d', '#f6c81f', [[WORDS.photoFoot, 16]], '#14110d');
  P.plate(R.stand, '#f4f1e6', '#c02a1c', [[WORDS.stand, 18]], '#c02a1c');
  P.clip(R.title, (w, h) => { P.fill('#f4f1e6', 0, 0, w, h); P.fill('#14532d', 3, 3, w - 6, h - 6); P.say(WORDS.title, w / 2, h / 2, 28, '#ffffff', w - 20); });
}

// What a map label says about a site: [name line, status line, colours]. A pile left out by the owner (confirm: true,
// Brown: Ohio stays sealed) is not named: the label shows the state's name instead.
export function labelOf(site, reg, now) {
  const s = siteById.get(site), pile = PILES.find((p) => p.site === site && !p.legacy);
  const name = `${s.st || site.toUpperCase()} · ${pile && !pile.confirm ? pile.name : s.name}`;
  if (!pile || pile.confirm) return [name, 'PERMIT PENDING', '#c9c2ad', '#3a2413'];
  const row = reg?.siteRow?.(site), st = row?.[1] || 'sealed', online = row?.[2] || 0;
  const pl = (reg?.siteRows || []).map(rowOf).find((r) => r?.w === pile.w);
  const pct = Number.isFinite(pl?.prog1e5) ? Math.floor(pl.prog1e5 / 1e3) : null;
  if (pl && (pl.st === ST.dug || pl.st === ST.out)) return [name, 'DUG OUT', '#1f7a3d', '#ffffff'];
  if (st === 'open') return [name, `${pct != null ? `${pct}% OUT` : 'OPEN'}${online ? ` · ${online} HERE` : ''}`, '#f6c81f', '#14110d'];
  if (st === 'resting') return [name, `RESTING${pct != null ? ` · ${pct}% OUT` : ''}`, '#e3c489', '#3a2413'];
  if (st === 'closed') return [name, 'CLOSED', '#9aa0a6', '#14110d'];
  const due = row?.[3]; return [name, due && due > now ? `PERMIT PENDING · ${daysTo(due, now)} DAYS` : 'PERMIT PENDING', '#c9c2ad', '#3a2413'];
}

// The season and calendar board (k-season, k-board): what ends when, read from the same data the piles use.
function boardOf(game, season, cal, now) {
  const S = season || CFG.season || {}, ends = Date.parse(S.ends);
  const head = [S.name || 'SEASON', Number.isFinite(ends) ? (now >= ends ? 'SEASON OVER' : `${daysTo(ends, now)} DAYS LEFT`) : '', Number.isFinite(ends) ? `ENDS NOON ET, ${dateOf(ends)}` : ''];
  const goals = (S.goals || []).slice(0, 4).map((g) => [`${GOAL_NAMES[g.kind] || String(g.kind).toUpperCase()}`, g.have != null ? `${g.have.toLocaleString('en-US')} / ${g.need.toLocaleString('en-US')}` : `${(+g.need || 0).toLocaleString('en-US')}`, !!g.done]);
  const rows = [];
  // the vote on each floor
  for (const slot of siteById.get('capitol').slots) {
    const p = (game.piles?.list || []).find((q) => q.def?.kind === 'event' && (q.def.slot === slot.id || q.def.chamber === slot.chamber) && ![ST.archived, ST.draft].includes(q.def.st));
    const floor = slot.chamber === 'house' ? 'HOUSE' : 'SENATE';
    if (!p) { rows.push([`${floor} FLOOR`, WORDS.noVote]); continue; }
    const dl = p.def.deadline || game.deadlines?.[p.i];
    rows.push([`${floor}: ${String(p.def.prop?.title || p.def.name || 'VOTE').toUpperCase()}`, Number.isFinite(dl) && dl > now && dl < Infinity ? shortOf(dl) : '']);
  }
  const next = (Array.isArray(cal) && cal.length ? cal : DUES.map(dueMs)).filter((t) => t > now)[0];
  if (next) rows.push(['NEXT DELIVERY', `${shortOf(next)} · ${daysTo(next, now)} DAYS`]);
  const prim = PILES.filter((p) => p.primary && !p.confirm && Date.parse(p.primary) > now).sort((a, b) => Date.parse(a.primary) - Date.parse(b.primary)).slice(0, 2);
  for (const p of prim) rows.push([`PRIMARY: ${p.name} ${siteById.get(p.site)?.st || ''}`, longOf(Date.parse(p.primary))]);
  return { head, goals, rows };
}
function drawBoard(P, b) {
  P.clip(R.board, (w, h) => {
    P.fill('#f4f1e6', 0, 0, w, h); P.fill('#14532d', 4, 4, w - 8, h - 8);
    // big type: it is read from across the lawn, through nearest-neighbour filtering, on a phone
    P.fill('#f6c81f', 4, 4, w - 8, 50); P.say(b.head[0], 14, 29, 36, '#14110d', 230, FONT.big, '', 'left'); P.say(b.head[1], w - 14, 29, 26, '#c02a1c', 250, FONT.px, 'bold', 'right');
    P.say(b.head[2], w / 2, 68, 15, '#ffd23c', w - 24);
    let y = 84;
    if (!b.goals.length) { P.say(WORDS.noGoals, w / 2, y + 11, 17, '#ffffff', w - 24); y += 26; }
    for (const [t, v, done] of b.goals) { P.say(`${done ? '* ' : '- '}${t}`, 16, y + 11, 17, done ? '#8fe0a0' : '#ffffff', 300, FONT.px, 'bold', 'left'); P.say(v, w - 16, y + 11, 17, '#ffd23c', 180, FONT.px, 'bold', 'right'); y += 24; }
    y += 4; P.fill('#f4f1e6', 14, y, w - 28, 3); y += 7;
    for (const [t, v] of b.rows) { if (y > h - 26) break; P.say(t, 16, y + 11, 16, '#ffffff', 300, FONT.px, 'bold', 'left'); P.say(v, w - 16, y + 11, 16, '#ffd23c', 180, FONT.px, 'bold', 'right'); y += 25; }
  });
}
function drawLabel(P, i, [a, b, bg, fg]) {
  const r = [(i % 4) * LABEL.w, Math.floor(i / 4) * LABEL.h, LABEL.w, LABEL.h];
  P.clip(r, (w, h) => { P.fill(fg, 0, 0, w, h); P.fill(bg, 4, 4, w - 8, h - 8); P.say(a, w / 2, 26, 24, fg, w - 20); P.say(b, w / 2, 56, 18, fg, w - 20); });
}
const labelRect = (i) => [(i % 4) * LABEL.w, Math.floor(i / 4) * LABEL.h, LABEL.w, LABEL.h];

export async function build(game, site) {
  if (!site?.hub) return null;
  const tex = canvasTex(W, H, () => {}), ctx = tex.image.getContext('2d'), P = painter(ctx);
  const mat = ps1ify(new THREE.MeshLambertMaterial({ map: tex, vertexColors: true }));

  // ---- the commons
  const C = [], T = [];
  const add = (g) => { for (let i = T.length - 1; i >= 0; i--) K.place(g, T[i]); C.push(g); return g; };
  const at = (o, fn) => { T.push(o); fn(); T.pop(); };
  const box = (w, h, d, c, o, sh) => add(painted(K.box(w, h, d, c, o, sh)));
  const cyl = (a, b, h, n, c, o) => add(painted(K.cyl(a, b, h, n, c, o)));
  const text = (r, w, o, flat) => add(lettering(r, w, o, flat));

  // The season and calendar board: a big green board on two steel legs, a little roof, the face from the canvas.
  const B = COMMONS.board, bh = B.w * R.board[3] / R.board[2];
  at({ x: B.x, z: B.z, ry: B.ry }, () => {
    for (const k of [-1, 1]) { box(0.34, B.y + bh + 0.6, 0.34, STEEL, { x: k * (B.w / 2 - 0.7), z: -0.25 }); box(0.7, 0.2, 0.7, DARK, { x: k * (B.w / 2 - 0.7), z: -0.25 }); }
    box(B.w + 0.5, bh + 0.5, 0.3, GREEN, { y: B.y - 0.25, z: -0.15 }, 0.15);
    box(B.w + 1.1, 0.22, 1.1, DARK, { y: B.y + bh + 0.3, z: 0.05 });
    text(R.board, B.w, { y: B.y, z: 0.02 });
    box(B.w * 0.6, 0.12, 0.5, WOOD, { y: 0.55, z: 0.9 }); for (const k of [-1, 1]) box(0.12, 0.55, 0.45, DARK, { x: k * B.w * 0.26, z: 0.9 });   // a bench to read it from
  });
  // The photo spot: a walk-in postcard frame; stand inside it and the camera spot is the painted plate in front.
  const F = COMMONS.photo;
  at({ x: F.x, z: F.z, ry: F.ry }, () => {
    for (const k of [-1, 1]) box(0.4, 3.7, 0.4, ORANGE, { x: k * 2.05 }, 0.2);
    box(4.5, 1.05, 0.25, '#14110d', { y: 3.55 }); text(R.photoTop, 4.3, { y: 3.58, z: 0.13 }); text(R.photoTop, 4.3, { y: 3.58, z: -0.13, ry: Math.PI });
    box(4.5, 0.62, 0.25, '#14110d', { y: 0 }); text(R.photoFoot, 4.3, { y: 0.02, z: 0.13 });
    text(R.stand, 1.8, { y: 0.06 }, true);
  });
  text(R.stand, 1.8, { x: F.cam.x, y: 0.06, z: F.cam.z - 1.2 }, true);
  // The dig bus stop: a shelter with its back to the lawn, the sign on a pole, the route panel on the end wall.
  const S = COMMONS.bus;
  at({ x: S.x, z: S.z, ry: S.ry }, () => {
    box(6.4, 0.16, 2.4, 0x3c4650, { y: 2.55 }); box(6, 2, 0.08, 0xa9cbdc, { y: 0.45, z: -1 }); box(0.08, 2, 1.7, 0xa9cbdc, { x: -3, y: 0.45, z: -0.15 });
    for (const [a, b] of [[-3, -1], [3, -1], [-3, 0.9], [3, 0.9]]) cyl(0.06, 0.06, 2.55, 4, DARK, { x: a, z: b });
    box(0.3, 2.2, 1.6, DARK, { x: 3, y: 0.25, z: -0.1 }); text(R.busPanel, 1.5, { x: 3.16, y: 0.55, z: -0.1, ry: Math.PI / 2 }); text(R.busPanel, 1.5, { x: 2.84, y: 0.55, z: -0.1, ry: -Math.PI / 2 });
    box(4, 0.1, 0.5, WOOD, { y: 0.5, z: -0.6 }); for (const k of [-1.6, 1.6]) box(0.1, 0.5, 0.4, DARK, { x: k, z: -0.6 });
    cyl(0.07, 0.07, 3.6, 4, STEEL, { x: -4.4, z: 0.9 }); box(2.3, 0.62, 0.1, BLUE, { x: -4.4, y: 2.95, z: 0.9 });
    text(R.bus, 2.2, { x: -4.4, y: 2.99, z: 0.96 }); text(R.bus, 2.2, { x: -4.4, y: 2.99, z: 0.84, ry: Math.PI });
  });
  game.solids?.push({ x0: S.x - 3.1, x1: S.x + 3.1, z0: S.z - 1.15, z1: S.z - 0.85 });
  // The phone booth (f-booth): blue walls with windows on three sides, the door side open, a phone on the back wall.
  const P0 = COMMONS.booth;
  at({ x: P0.x, z: P0.z, ry: P0.ry }, () => {
    box(1.3, 0.12, 1.3, DARK);
    box(1.3, 2.5, 0.1, BLUE, { y: 0.1, z: -0.6 }, 0.15);
    for (const k of [-1, 1]) { box(0.1, 2.5, 1.3, BLUE, { x: k * 0.6, y: 0.1 }, 0.15); box(0.12, 1.1, 0.9, GLASS, { x: k * 0.6, y: 1.2 }); }
    box(1.45, 0.45, 1.45, BLUE, { y: 2.6 }); text(R.booth, 1.2, { y: 2.62, z: 0.73 }); text(R.booth, 1.2, { y: 2.62, z: -0.73, ry: Math.PI });
    box(0.36, 0.5, 0.16, DARK, { y: 1.3, z: -0.48 }); box(0.1, 0.36, 0.1, 0x111111, { x: -0.12, y: 1.45, z: -0.38 });
    text(R.boothCard, 0.62, { y: 0.55, z: -0.54 });
  });
  for (const [x0, x1, z0, z1] of [[0.55, 0.7, -0.7, 0.7], [-0.7, 0.7, -0.7, -0.55], [-0.7, -0.55, -0.7, 0.7]]) {   // back and side walls (booth faces -x)
    const rx = (v) => P0.x - v, rz = (v) => P0.z + v;   // ry = -pi/2: local +z -> world -x, local +x -> world +z
    game.solids?.push({ x0: Math.min(rx(z0), rx(z1)), x1: Math.max(rx(z0), rx(z1)), z0: Math.min(rz(x0), rz(x1)), z1: Math.max(rz(x0), rz(x1)) });
  }

  // ---- the map's labels and pins (flat plates read from the Capitol end; a pin with a little orange flag at each)
  const M = [];
  const LW = 12;   // metres across; NY and PA sit 4.2 m apart along the Mall, so a label stays under 4 m deep (12 x 3.75)
  MAP_STATES.forEach((s, i) => {
    const [x, z] = s.at;
    M.push(lettering(labelRect(i), LW, { x, y: 0.12, z }, true));
    M.push(painted(K.cyl(0.08, 0.1, 3.2, 4, CREAM, { x: x + LW / 2 + 0.5, z })), painted(K.box(0.06, 0.7, 1.1, ORANGE, { x: x + LW / 2 + 0.5, y: 2.45, z: z + 0.55 })));
  });
  M.push(lettering(R.title, 16, { x: 0, y: 0.12, z: MAP_BOX.z0 - 2.4 }, true));

  const commons = meshOf(C, mat), mall = meshOf(M, mat);
  commons.name = 'hub-commons'; mall.name = 'hub-map';
  commons.renderOrder = mall.renderOrder = 3;   // after the ground sheets (10-ground), whose pulled-forward depth would hide the flat lettering
  game.scene.add(commons, mall);

  // ---- keeping the lettering current
  let season = null, cal = null, last = '', clock = 0;
  function refresh(force = false) {
    const now = Date.now(), reg = game.piles?.reg;
    const labels = MAP_STATES.map((s) => labelOf(s.site, reg, now)), board = boardOf(game, season, cal, now);
    const key = JSON.stringify([labels, board]);
    if (!force && key === last) return false;
    last = key;
    drawStatic(P);
    labels.forEach((l, i) => drawLabel(P, i, l));
    drawBoard(P, board);
    tex.needsUpdate = true;
    return true;
  }
  refresh(true);
  // the fonts may arrive after the first paint: paint again when they do
  Promise.all(['16px "Rubik Dirt"', '16px Silkscreen', 'bold 16px Silkscreen'].map((f) => document.fonts?.load(f))).then(() => refresh(true)).catch(() => {});
  game.bus?.on('sites', (m) => { if (m?.season) season = { ...CFG.season, ...m.season }; if (Array.isArray(m?.cal)) cal = m.cal; refresh(); });
  game.bus?.on('piles', () => refresh());

  // ---- which spot you are in
  const here = { id: null, site: null };
  const near = (s, x, z) => Math.hypot(x - s.x, z - s.z) < s.r;
  function spotAt(x, z) {
    if (near(COMMONS.bus, x, z)) return ['bus', null];
    if (near(COMMONS.booth, x, z)) return ['booth', null];
    if (near(COMMONS.photo, x, z)) return ['photo', null];
    const s = mapSiteAt(x, z);
    return s ? ['map', s] : [null, null];
  }
  let tick = 0;
  function update(dt) {
    if ((clock += dt) > 30) { clock = 0; refresh(); }   // day counts roll over
    if ((tick += dt) < 0.2) return;
    tick = 0;
    const p = game.player?.pos;
    if (!p || !game.started || game.player.dead) return;
    const [id, s] = spotAt(p.x, p.z);
    if (id === here.id && s === here.site) return;
    if (here.id) game.bus?.emit('spot', { id: here.id, on: false, site: here.site || undefined });
    here.id = id; here.site = s;
    if (!id) return;
    game.bus?.emit('spot', { id, on: true, site: s || undefined });
    if (id === 'map') { const l = labelOf(s, game.piles?.reg, Date.now()), full = siteById.get(s)?.name || s, who = l[0].split(' · ')[1]; game.hud?.toast?.(`${full}${who && who !== full ? ` · ${who}` : ''} · ${l[1]}`, 3, 0); }
    else if (WORDS.toast[id]) game.hud?.toast?.(WORDS.toast[id], 2.5, 0);
  }

  const extras = { spots: COMMONS, photo: COMMONS.photo, siteAt: mapSiteAt, here, refresh: () => refresh(true), update, meshes: { commons, mall }, texture: tex };
  game.hub = extras;
  return extras;
}
