import './atlas.css';
import { fmtWhole } from '../piles/board.js';
import { modalFocus } from '../focus.js';
import { CFG } from '../config.js';
import { ST } from '../../shared/proto.js';
import { HUB, RIDE, Ride, rideable, TILE_COLS, TILE_ROWS, OVER_WATER, atlasRows, sortRows, tilesOf, nearStop, siteOf, stateOf, leaveNote, takeNote } from '../travel.js';

// THE DIG BUS (w-bus, w-three; BUILD-SPEC §3 C5). B, or the BUS tab, opens the atlas: every site on a tile map of the
// states and in a list, how far down it is, who is there now. Pick an open one and ride: a short scene, then the page
// reloads at that site (game.relocate). Sealed sites sit behind PERMIT PENDING; the convoy's next stop shows its miles.
// If the stop closes on the way, the bus turns back to the hub. The rules are in src/travel.js; this file draws them.
// Adds nothing to the 3D scene (no draw calls): the bus stops themselves are the hub's and the sites' art (C3, C4).

// ====================================================================================================================
// EVERY WORD THE RIDER SEES. OWNER: wording. {site} a site's name, {who} the people buried there, {n} a number.
// ====================================================================================================================
const COPY = {
  button: 'BUS', keyHint: 'B',
  title: 'The dig bus',
  intro: 'Every site in the country. Pick an open one and ride.',
  introStop: 'Walk to the bus stop to ride.',
  ride: 'RIDE · {n} MI', rideHub: 'RIDE BACK', here: 'YOU ARE HERE', sealed: 'PERMIT PENDING', closed: 'CLOSED',
  walk: 'AT THE BUS STOP',
  resting: 'resting: next layer opens {date}',
  due: 'layer due {date}',
  dug: '{n}% dug', layer: 'layer {k}: {n} dug', digging: '{n} digging', online: '{n} here now', nobody: 'nobody here yet',
  hubLine: 'the vote floor',
  convoy: 'convoy on the way: {n} of {need} mi', convoyParked: 'convoy waiting: a site has to finish first',
  more: '{n} more behind PERMIT PENDING. Tap a state.',
  all: 'all sites', state: 'sites in {st}', none: 'nothing in {st} yet',
  legend: [['here', 'you'], ['ride', 'open'], ['convoy', 'next'], ['sealed', 'permit pending'], ['closed', 'closed']],
  close: 'close',
  // the ride
  bus: 'THE DIG BUS', next: 'NEXT STOP: {site}', left: '{n} MILES TO GO', ferry: 'the last stretch is by ferry', getOff: 'GET OFF',
  arriving: 'ARRIVING: {site}',
  shut: '{site} CLOSED', turnBack: 'the bus turns back to {site}', turnStay: 'the bus turns around',
  // on the other side of the reload
  welcome: 'WELCOME TO {site}\n{who}', welcomeHub: 'BACK AT {site}', buried: '{who} is buried here',
  fell: '{site} CLOSED\nwhile you rode: the bus brought you back', fellStay: '{site} CLOSED\nwhile you rode: the bus turned back',
  stopSay: 'B · THE DIG BUS', stopSayTouch: 'TAP BUS · THE DIG BUS',
};
const LIST_SEALED = 6;   // past this many sealed sites (House members later), the list folds the rest into one line
// ====================================================================================================================

const fill = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (v[k] ?? m));
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const date = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase();
const pct = (p) => Math.floor(Math.max(0, Math.min(1, p)) * 100);
const whoOf = (row) => row.people.map((p) => p.name).join(' · ');
// a 2-colour bus, 24 x 12 pixels, drawn as crisp rectangles
const BUS = '<svg viewBox="0 0 24 12" shape-rendering="crispEdges" aria-hidden="true"><rect x="1" y="1" width="22" height="8" fill="#ffc21a"/><rect x="1" y="1" width="22" height="1" fill="#14110d"/>' +
  '<rect x="0" y="2" width="1" height="7" fill="#14110d"/><rect x="23" y="2" width="1" height="7" fill="#14110d"/><rect x="1" y="9" width="22" height="1" fill="#14110d"/>' +
  [3, 7, 11, 15].map((x) => `<rect x="${x}" y="3" width="3" height="3" fill="#14110d"/>`).join('') + '<rect x="19" y="3" width="3" height="5" fill="#14110d"/><rect x="2" y="6" width="16" height="1" fill="#e2392f"/>' +
  '<rect x="3" y="9" width="4" height="3" fill="#14110d"/><rect x="16" y="9" width="4" height="3" fill="#14110d"/><rect x="4" y="10" width="2" height="1" fill="#ead9b0"/><rect x="17" y="10" width="2" height="1" fill="#ead9b0"/></svg>';

// The key listener goes on at import, before any plugin's init, so that it runs ahead of the other panels' listeners
// (all on window, capture phase) and stopImmediatePropagation keeps their keys out while the atlas or the ride is up.
// Plugin init order follows import resolution, so a panel that loaded first can still see the key: reps.js and crew.js
// should also refuse to open while a .modal-open is up (receipts.js and board.js already do).
let onKey = null;
addEventListener('keydown', (e) => onKey?.(e), true);
// Storage can be blocked outright (Chrome throws SecurityError on the getter): then there is no arrival toast, nothing worse.
const store = (() => { try { return sessionStorage; } catch (e) { return null; } })();

export function init(game) {
  const site = game.site, here = site.id, reg = () => game.piles.reg;
  const touch = () => document.body.classList.contains('touch');
  let convoy = null, filter = null, ride = null, held = false, openedAt = 0, nearT = 0, wasNear = false;

  // ---- the BUS tab
  const btn = el('button', '', COPY.button);
  btn.id = 'busbtn'; btn.setAttribute('aria-label', 'the dig bus: travel to another site'); btn.setAttribute('aria-controls', 'atlas');
  btn.append(el('i', '', COPY.keyHint));
  document.getElementById('hud')?.append(btn);

  // ---- the atlas
  const root = document.getElementById('atlas') || document.body.appendChild(Object.assign(el('div'), { id: 'atlas', hidden: true }));
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', COPY.title);
  const box = el('div', 'box'), x = el('button', 'alt x', COPY.close), h = el('h2', '', COPY.title), intro = el('p', 'intro');
  const map = el('div', 'amap'), legend = el('div', 'alegend'), head = el('h3'), list = el('div', 'alist');
  map.style.setProperty('--cols', TILE_COLS); map.style.setProperty('--rows', TILE_ROWS);
  for (const [k, t] of COPY.legend) { const s = el('span', 't-' + k); s.append(el('i'), document.createTextNode(t)); legend.append(s); }
  box.append(x, h, intro, map, legend, head, list);
  root.replaceChildren(box);
  const focus = modalFocus(root, () => x);

  // ---- the ride
  const trip = document.getElementById('travel') || document.body.appendChild(Object.assign(el('div'), { id: 'travel', hidden: true }));
  const road = el('div', 'road'), bus = el('div', 'bus'), card = el('div', 'card'), tBus = el('small', '', COPY.bus), tNext = el('b'), tLeft = el('span', 'left'),
    tWho = el('span', 'who'), tFerry = el('span', 'ferry', COPY.ferry), bar = el('div', 'bar'), barI = el('i'), off = el('button', 'alt', COPY.getOff), stamp = el('div', 'tstamp');
  bus.innerHTML = BUS; bar.append(barI); road.append(bus);
  card.append(tBus, tNext, tLeft, tWho, tFerry, bar, off);
  trip.replaceChildren(road, card, stamp);

  // a pile's World row, here (the registry's) or at another open site (an `m.piles` pl array): { st, k, layerProg1e5 }
  const layerRow = (w) => { const R = reg(), r = R?.row?.(w); if (r) return r; const a = (R?.siteRows || []).find((x) => Array.isArray(x) && x[0] === w); return a ? { st: a[1], k: a[6], layerProg1e5: a[9] } : null; };
  const canRideFromHere = () => RIDE.anywhere || nearStop(site, game.player.pos.x, game.player.pos.z);
  const rowsNow = () => atlasRows(reg(), here, { convoy });

  function siteLine(r) {
    if (r.hub) return [COPY.hubLine, r.online ? fill(COPY.online, { n: r.online }) : ''].filter(Boolean).join(' · ');
    const bits = [whoOf(r)];
    if (r.verdict === 'ride' || r.verdict === 'here') {
      // the layer in force (that is what moves under the long clock), else the whole pile with enough decimals to move
      const one = r.people?.length === 1 ? r.people[0] : null, row = one && layerRow(one.w);
      if (row && Number.isFinite(row.layerProg1e5) && (row.st === ST.open || row.st === ST.rest || row.st === ST.final)) bits.push(fill(COPY.layer, { k: (row.k | 0) + 1, n: fmtWhole(row.layerProg1e5 / 1e5) }));
      else if (r.prog != null) bits.push(fill(COPY.dug, { n: fmtWhole(r.prog / CFG.dirt.doneAt).replace('%', '') }));
      bits.push(r.online ? fill(COPY.online, { n: r.online }) : COPY.nobody);
    }
    return bits.filter(Boolean).join(' · ');
  }
  function subLine(r) {
    if (r.convoy) return r.convoy.parked ? COPY.convoyParked : fill(COPY.convoy, { n: r.convoy.miles.toLocaleString('en-US'), need: r.convoy.need.toLocaleString('en-US') });
    if (r.hub || !r.nextDueMs || (r.verdict !== 'ride' && r.verdict !== 'here')) return '';
    return fill(r.state === 'resting' ? COPY.resting : COPY.due, { date: date(r.nextDueMs) });
  }
  function rowEl(r, fromStop) {
    const kind = r.convoy && r.verdict === 'sealed' ? 'convoy' : r.verdict;
    const d = el('div', `site t-${kind}${r.state === 'resting' ? ' resting' : ''}`), nm = el('div', 'nm');
    nm.append(el('b', '', r.name), el('span', '', siteLine(r)));
    const sub = subLine(r); if (sub) nm.append(el('em', '', sub));
    if (r.convoy && !r.convoy.parked && r.convoy.need > 0) { const cb = el('div', 'bar'), ci = el('i'); ci.style.width = pct(r.convoy.miles / r.convoy.need) + '%'; cb.append(ci); nm.append(cb); }
    d.append(nm);
    if (r.verdict === 'ride') {
      const b = el('button', 'go', r.hub ? COPY.rideHub : fill(COPY.ride, { n: r.miles.toLocaleString('en-US') }));
      if (!fromStop) { b.disabled = true; b.textContent = COPY.walk; }
      else tap(b, () => depart(r.id));
      d.append(b);
    } else d.append(el('span', 'tag', r.verdict === 'here' ? COPY.here : r.verdict === 'closed' ? COPY.closed : COPY.sealed));
    return d;
  }

  function render() {
    const rows = rowsNow(), tiles = tilesOf(rows), fromStop = canRideFromHere();
    intro.textContent = fromStop ? COPY.intro : COPY.introStop;
    // the map: built once, then only classes and badges change
    if (!map.children.length) for (const t of tiles) {
      const b = el('button', 'tile'); b.dataset.st = t.st; b.style.gridColumn = t.c + 1; b.style.gridRow = t.r + 1;
      b.append(el('span', '', t.st), el('i'));
      tap(b, () => { filter = filter === t.st || !t.sites.length ? null : t.st; render(); });
      map.append(b);
    }
    const byState = new Map(tiles.map((t) => [t.st, t]));
    for (const b of map.children) {
      const t = byState.get(b.dataset.st);
      b.className = `tile t-${t.best}${filter === t.st ? ' sel' : ''}`;
      b.lastChild.textContent = t.sites.length > 1 ? String(t.sites.length) : '';
      b.title = t.sites.map((s) => s.name).join(', ');
      b.setAttribute('aria-label', t.sites.length ? `${t.st}: ${t.sites.map((s) => `${s.name} ${s.verdict}`).join(', ')}` : t.st);
      b.disabled = !t.sites.length;
    }
    // the list: one state's sites, or everything with the sealed tail folded
    let show = sortRows(filter ? rows.filter((r) => r.st === filter) : rows), folded = 0;
    if (!filter) {
      const sealed = show.filter((r) => r.verdict === 'sealed' && !r.convoy);
      if (sealed.length > LIST_SEALED) { const cut = new Set(sealed.slice(LIST_SEALED)); folded = cut.size; show = show.filter((r) => !cut.has(r)); }
    }
    head.textContent = filter ? fill(show.length ? COPY.state : COPY.none, { st: filter }) : COPY.all;
    head.onclick = filter ? () => { filter = null; render(); } : null;
    head.classList.toggle('back', !!filter);
    const kids = show.map((r) => rowEl(r, fromStop));
    if (folded) kids.push(el('p', 'more', fill(COPY.more, { n: folded })));
    list.replaceChildren(...kids);
  }

  function open() {
    if (ride || !game.started || !root.hidden) return;
    filter = null; render();
    root.hidden = false; root.classList.add('modal-open');
    document.exitPointerLock?.(); game.clearInput?.();
    btn.classList.add('seen');
    focus.opened();
  }
  // back to the game: re-lock the mouse on desktop, as the other panels do (not when another panel is still up)
  const relock = () => { if (game.started && document.getElementById('start')?.hidden && !document.body.classList.contains('touch') && !document.querySelector('.modal-open')) game.lock?.(); };
  function close(again = true) { const was = !root.hidden; root.hidden = true; root.classList.remove('modal-open'); if (was) focus.closed(); if (was && again) relock(); }

  // ---- riding
  const nameOf = (id) => siteOf(id).name;
  function depart(to) {
    if (ride || to === here || (to !== HUB && !rideable(reg().siteState(to)))) return false;
    close(false);
    ride = new Ride(here, to);
    const r = rowsNow().find((s) => s.id === to);
    tNext.textContent = fill(COPY.next, { site: nameOf(to) });
    tWho.textContent = r && !r.hub ? siteLine(r) : COPY.hubLine;
    tFerry.hidden = !(OVER_WATER.has(stateOf(site)) || OVER_WATER.has(stateOf(siteOf(to))));
    stamp.hidden = true; off.hidden = false; trip.className = ''; trip.hidden = false; trip.classList.add('modal-open');
    document.exitPointerLock?.(); game.clearInput?.();
    draw();
    return true;
  }
  function getOff() { const was = !!ride; ride?.cancel(); ride = null; trip.hidden = true; trip.classList.remove('modal-open'); if (was) relock(); }
  function draw() {
    if (!ride) return;
    const p = ride.p, turned = ride.phase !== 'go' && ride.fell;
    // the road slides under the bus (faster than the miles, for the look); turning back runs it the other way
    const run = turned ? -ride.t * 260 : ride.t * 420;
    trip.style.setProperty('--x', run.toFixed(1));
    bus.style.transform = `translateY(${Math.round(Math.sin(ride.t * 11) * 1.5)}px)${turned ? ' scaleX(-1)' : ''}`;
    trip.classList.toggle('sea', !tFerry.hidden && p > 0.6 && !turned);
    if (!turned) { tLeft.textContent = p >= 1 ? fill(COPY.arriving, { site: nameOf(ride.to) }) : fill(COPY.left, { n: ride.milesLeft.toLocaleString('en-US') }); barI.style.width = pct(p) + '%'; }
  }
  function step(dt) {
    const ev = ride.step(dt, (id) => reg().siteState(id));
    draw();
    if (ev === 'arrive') {
      off.hidden = true;
      leaveNote(store, { from: here, to: ride.to });
      game.relocate(ride.to, 'travel');   // the page reloads; the scene stays up until it does
    } else if (ev === 'turned') {
      stamp.textContent = fill(COPY.shut, { site: nameOf(ride.fell) }); stamp.hidden = false; off.hidden = true;
      trip.classList.add('turned');
      tNext.textContent = ride.back ? fill(COPY.next, { site: nameOf(ride.back) }) : COPY.turnStay;
      tLeft.textContent = ride.back ? fill(COPY.turnBack, { site: nameOf(ride.back) }) : '';
      tWho.textContent = ''; tFerry.hidden = true;
    } else if (ev === 'home') {
      const fell = ride.fell, back = ride.back;
      if (back) { leaveNote(store, { from: here, to: back, fell }); game.relocate(back, 'travel'); }
      else { getOff(); game.hud.toast(fill(COPY.fellStay, { site: nameOf(fell), hub: site.name }), 6, 3); }
    }
  }

  // ---- on arrival (the other side of the reload)
  const note = takeNote(store);
  if (note && note.to === here) {
    const say = () => {
      if (note.fell) { game.hud.toast(fill(COPY.fell, { site: nameOf(note.fell), hub: site.name }), 6, 3); return; }
      const r = rowsNow().find((s) => s.id === here);
      game.hud.toast(site.hub ? fill(COPY.welcomeHub, { site: site.name }) : fill(COPY.welcome, { site: site.name, who: r?.people.length ? fill(COPY.buried, { who: whoOf(r) }) : '' }).trim(), 5, 2);
    };
    // Online, wait for the room's hello: if the site closed in the meantime the server sends us on and the core says so.
    if (note.fell || game.solo) { if (game.started) say(); else { const un = game.bus.on('start', () => { un(); say(); }); } }
    else { const un = game.bus.on('online', ({ back }) => { if (back) return; un(); say(); }); }
  }

  // ---- input. Inside the atlas a plain click (a press that turns into a scroll of the list is no click). The BUS tab
  // opens on the press itself: phones send no click while another thumb is still down on the stick. The click that
  // follows that press must not land on whatever the atlas put under the thumb.
  function tap(b, fn) { b.onclick = (e) => { if (held || performance.now() - openedAt < 450) return; fn(e); }; }
  btn.onclick = () => { if (performance.now() - openedAt < 450) return; root.hidden ? open() : close(); };
  btn.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') return; e.preventDefault(); held = true; root.hidden ? open() : close(); });
  x.onclick = close; off.onclick = getOff;
  addEventListener('pointerup', () => { if (held) { held = false; openedAt = performance.now(); } }, true);
  addEventListener('pointercancel', () => { if (held) { held = false; openedAt = performance.now(); } }, true);
  root.addEventListener('click', (e) => { if (held || performance.now() - openedAt < 450) { e.preventDefault(); e.stopImmediatePropagation(); } else if (e.target === root) close(); }, true);
  // While the atlas or the ride is up no key reaches the game. B opens and closes the atlas, Esc closes it.
  const PANELS = '#start:not([hidden]), #reps:not([hidden]), #tos:not([hidden]), .modal-open:not(#atlas):not(#travel)';
  onKey = (e) => {
    if (ride) { e.stopImmediatePropagation(); if (e.code === 'Escape' && ride.phase === 'go') getOff(); return; }
    if (!root.hidden) { e.stopImmediatePropagation(); focus.key(e); if (e.code === 'Escape' || (e.code === 'KeyB' && !e.repeat)) close(); return; }
    if (e.code !== 'KeyB' || e.repeat || e.metaKey || e.ctrlKey || e.altKey || game.typing?.() || document.querySelector(PANELS)) return;
    e.stopImmediatePropagation(); open();
  };
  // the atlas follows the World's site news (every 5 s online) while it is open
  game.bus.on('sites', (m) => { convoy = m.convoy ?? null; if (!root.hidden) render(); });

  return {
    open, close, depart, getOff,
    get ride() { return ride; },
    rows: rowsNow,
    update(dt) {
      if (ride) { step(dt); if (game.player) game.player.safe = Math.max(game.player.safe, 1); return; }
      if (!root.hidden && game.player) game.player.safe = Math.max(game.player.safe, 1);   // nobody gets lobbied while reading the map
      if (!game.started || !site.busStop || (nearT += dt) < 0.25) return;
      nearT = 0;
      const p = game.player.pos, near = nearStop(site, p.x, p.z);
      btn.classList.toggle('near', near);
      if (near && !wasNear) game.hud.say(touch() ? COPY.stopSayTouch : COPY.stopSay, site.busStop.x, game.surface(site.busStop.x, site.busStop.z) + 4, site.busStop.z, 4);
      wasNear = near;
    },
  };
}
