// Watch mode (r-watch, BUILD-SPEC C11): ?watch=<site> shows that site's dig as it is, live, without taking a seat. For
// a screen in a window, a stream, a phone left on a desk. The page never presses Play, so the core never opens its own
// socket; this add-on opens a watch socket (`watch=1`: worker/room/watch.js) instead. The server puts it in the site's
// first room, never counts it (so /api/status `online` does not change), never lists it as a player, and closes it if
// it says anything at all, so nothing is ever sent on it but the '?' keep-alive the server answers without waking.
//   ?watch=pa       reloads onto ?site=pa (keeping ?watch) and watches there
//   ?watch / ?watch=1 / ?watch=<unknown>   watches the site this page already shows
// The camera tours the site on its own: a slow orbit of each pile, a wide shot, a digger close up. A tap or click
// moves on to the next shot. Lobbyists sent after players are not drawn here (they would stand frozen: nobody plays).
// Adds no meshes, so no draw calls: one small DOM panel.
import './watch.css';
import { at } from '../base.js';
import { CFG } from '../config.js';
import { siteById } from '../../shared/piles.js';
import { PROTO, CLOSE_UPDATE } from '../../shared/proto.js';
import { CLIENT } from '../../shared/tunables.js';   // CLIENT.watchShot: OWNER, how long each camera shot holds (tunable live)

const HIDDEN_SECS = 60;  // a tab out of sight this long lets go of its socket; coming back dials again
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// What ?watch asks for: null (not watching), or the site id to watch.
export function watchTarget(search, here) {
  const q = new URLSearchParams(search);
  if (!q.has('watch')) return null;
  const s = String(q.get('watch') || '').toLowerCase();
  return siteById.has(s) ? s : here;
}

export function init(game) {
  const want = watchTarget(location.search, game.site.id);
  if (!want) return {};
  if (want !== game.site.id) { game.relocate(want, 'watch'); return {}; }
  if (game.solo) return {};   // ?solo never connects; a watch page with it is just the start screen

  const net = game.net, site = game.site;
  game.watching = true;
  // the core's own socket must never open on this page: a watcher takes no seat
  net.connect = () => {};
  const startEl = document.getElementById('start');
  if (startEl) startEl.hidden = true;
  game.view = [0, 0];   // no start panel to keep clear of
  game.resize?.();

  const box = document.createElement('div');
  box.id = 'watchbox';
  // OWNER: panel wording ("WATCHING", "people digging here", "GRAB A SHOVEL")
  box.innerHTML = `<b>WATCHING ${esc(site.name)}</b><span class="wn"></span><ul></ul><a class="wgo" href="#">GRAB A SHOVEL</a>`;
  for (const t of ['pointerdown', 'mousedown', 'touchstart']) box.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
  box.querySelector('.wgo').addEventListener('click', (e) => {
    e.preventDefault();
    const u = new URL(location.href); u.searchParams.delete('watch'); u.searchParams.set('site', site.id); location.assign(u.href);
  });
  document.body.appendChild(box);
  const countEl = box.querySelector('.wn'), listEl = box.querySelector('ul');

  // ---- the watch socket
  let ws = null, live = false, retryIn = 0, backoff = 2, heard = 0, pingT = 0, waitT = 0, hiddenT = 0, stopped = false, note = 'connecting...';
  const hangUp = () => { const s = ws; ws = null; live = false; if (s) { s.onclose = null; try { s.close(); } catch (e) { /* gone */ } } };
  const dial = () => {
    if (ws || stopped) return;
    const q = new URLSearchParams({ v: String(PROTO), site: site.id, watch: '1' });
    let s;
    try { s = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${at('/ws')}?${q}`); } catch (e) { retryIn = backoff; return; }
    s.binaryType = 'arraybuffer';
    ws = s; heard = 0; pingT = 0; waitT = 0;
    s.onmessage = (e) => {
      heard = 0;
      if (e.data === '!') return;
      if (typeof e.data === 'string') { let m; try { m = JSON.parse(e.data); } catch (x) { return; } onJson(m); }
      else net.onCells(new Uint16Array(e.data));
    };
    s.onclose = (e) => {
      if (ws !== s) return;
      ws = null; live = false;
      if (e.code === CLOSE_UPDATE) { stopped = true; note = 'a new version is out: reload the page'; game.bus.emit('protoOld', { code: e.code }); return; }
      note = e.code === 4503 ? 'too many watching right now: trying again soon' : e.code === 4429 ? 'too many watching from your network' : 'reconnecting...';
      retryIn = backoff * (0.5 + Math.random()); backoff = Math.min(60, backoff * 2);
    };
    s.onerror = () => { /* onclose follows */ };
  };

  // What a watcher hears: the room's hello (watch:1, no seat, no code), then the same news every player hears.
  const onJson = (m) => {
    const g = game;
    if (m.t === 'hi') {
      if (m.v !== PROTO || !m.watch) return;
      net.takeTune(m.tune);   // the owner's live tuning (watchShot and the rest), before the tour starts
      live = true; backoff = 2; note = '';
      net.everOnline = true;   // the server's word from here on: the start screen's /api/status patches stop
      net.count = m.online | 0;
      g.piles.reg.rv = m.rv | 0;
      g.piles.reg.setSites(m.sites);
      g.piles.sync(Array.isArray(m.piles) ? m.piles : undefined);
      for (const f of g.fields) { f.reset(); f.gen = undefined; }   // the whole-pile frames follow
      for (const gi of g.giants) gi.was = gi.left = undefined;
      g.world(m, true);
      net.clearRemotes();
      if (Array.isArray(m.players)) for (const r of m.players) net.addRemote(r);
      shot = -1; shotT = 0;   // start the tour over with what is really here
      return;
    }
    if (m.t === 'p') { const { ls, lk, ...rest } = m; net.onJson(rest); return; }   // no mirrored lobbyists: nobody here plays
    if (m.t === 'c' || m.t === 's') return;   // a player's own counts: never sent to a watcher, and not ours if they were
    net.onJson(m);   // j, l, w, m, r, and the rest go out on the bus as 'msg' for the add-ons
  };

  document.addEventListener('visibilitychange', () => { if (!document.hidden && !ws && !stopped) retryIn = 0; });
  addEventListener('pagehide', hangUp);

  // ---- the camera tour
  const cur = { pos: null, look: null };
  let shot = -1, shotT = 0, ang = Math.random() * Math.PI * 2, follow = null, listT = 0;
  const shots = () => {
    // each pile here; a site with none (the hub between votes) tours its empty slots instead
    const out = game.fields.length ? game.fields.map((f, i) => ({ kind: 'pile', i })) : (site.slots || []).map((sl) => ({ kind: 'spot', x: sl.x, z: sl.z }));
    out.push({ kind: 'wide' });
    if (net.remotes.size) out.push({ kind: 'crowd' });
    return out;
  };
  const next = () => { shot++; shotT = 0; follow = null; ang += 1.3; };
  const canvas = document.querySelector('canvas');
  canvas?.addEventListener('pointerdown', () => next());

  const target = (dt) => {
    const list = shots(), s = list[((shot % list.length) + list.length) % list.length];
    ang += dt * 0.07;
    // at the hub the Capitol stands behind the slots (-z): swing across its west front (+z) instead of going round
    const a = site.hub ? Math.sin(ang * 0.5) * 1.1 : ang;
    if (s.kind === 'pile') {
      const f = game.fields[s.i], gi = f?.giant || {}, size = f?.size || 60, x = gi.x ?? 0, z = gi.z ?? 0;
      const d = Math.max(45, size * 1.6), top = game.surface(x, z), g0 = game.surface(x + Math.sin(a) * d, z + Math.cos(a) * d);
      return { pos: [x + Math.sin(a) * d, top + d * 0.3, z + Math.cos(a) * d], look: [x, g0 + (top - g0) * 0.6, z] };
    }
    if (s.kind === 'spot') {
      const d = 70, y0 = game.surface(s.x, s.z);
      return { pos: [s.x + Math.sin(a) * d, y0 + 30, s.z + Math.cos(a) * d], look: [s.x, y0 + 6, s.z] };
    }
    if (s.kind === 'crowd') {
      if (!follow || !net.remotes.has(follow)) {
        const all = [...net.remotes.values()], diggers = all.filter((r) => r.flags & 2);
        const pickFrom = diggers.length ? diggers : all;
        follow = pickFrom.length ? pickFrom[Math.floor(Math.random() * pickFrom.length)].sid : null;
      }
      const r = net.remotes.get(follow);
      if (r) {
        const y = game.surface(r.pos.x, r.pos.z), b = r.yaw + Math.PI + Math.sin(ang * 0.5) * 0.6;
        return { pos: [r.pos.x + Math.sin(b) * 13, y + 7, r.pos.z + Math.cos(b) * 13], look: [r.pos.x, y + 1.5, r.pos.z] };
      }
    }
    // wide: the whole site from high on the spawn side, looking at the middle of its piles
    const pts = game.fields.length ? game.fields.map((f) => f.giant) : site.slots?.length ? site.slots : [{ x: 0, z: 0 }];
    const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length, cz = pts.reduce((a, p) => a + p.z, 0) / pts.length;
    const sx = site.spawn?.x ?? cx, sz = site.spawn?.z ?? cz + 120, y0 = game.surface(cx, cz);
    let dx = sx - cx, dz = sz - cz, len = Math.hypot(dx, dz);
    if (len < 40) { dx = 0; dz = 1; len = 1; }   // spawn on top of the middle: look from +z (the hub's west front faces it)
    const d = Math.max(110, len * 1.1), sw = Math.sin(ang * 0.3) * 0.35;
    const ux = dx / len, uz = dz / len, px = ux * Math.cos(sw) - uz * Math.sin(sw), pz = ux * Math.sin(sw) + uz * Math.cos(sw);
    return { pos: [cx + px * d, y0 + 70, cz + pz * d], look: [cx, y0 + 4, cz] };
  };

  const drawList = () => {
    const n = net.remotes.size;
    countEl.textContent = note || `${n} ${n === 1 ? 'person' : 'people'} digging here`;
    listEl.innerHTML = game.piles.list.map((p, i) => {
      const st = game.status(i), pct = Math.min(100, Math.floor(((game.fields[i]?.progress || 0) / CFG.dirt.doneAt) * 100));
      return `<li><span>${esc(p.def.name)}</span><em>${st === 'dug' ? 'OUT' : st === 'closed' ? 'SEALED' : pct + '%'}</em></li>`;
    }).join('');
  };
  drawList();

  return {
    get live() { return live; },
    get socket() { return ws; },
    next,
    update(dt) {
      // keep the socket: dial, keep-alive, a silent one is dead, a hidden tab lets go
      if (document.hidden) { if ((hiddenT += dt) > HIDDEN_SECS && ws) hangUp(); } else hiddenT = 0;
      if (!ws && !stopped && !document.hidden && (retryIn -= dt) <= 0) { retryIn = backoff; dial(); }
      if (ws && !live && (waitT += dt) > 12) { hangUp(); retryIn = backoff; backoff = Math.min(60, backoff * 2); }
      if (live && ws) {
        if ((pingT += dt) > 5 && ws.readyState === 1) { pingT = 0; ws.send('?'); }
        if ((heard += dt) > 14) { hangUp(); retryIn = 0.5; note = 'reconnecting...'; }
        net.offT = 0;   // net.js clears the crowd after 12 s with no seat of its own; ours is the watch socket
      }
      // nobody stands on this page: the player is out of sight, stood where the camera looks so the nearest diggers get bodies
      const p = game.player;
      if (p?.avatar?.visible) p.avatar.setVisible(false);
      if ((shotT += dt) > CLIENT.watchShot || shot < 0) next();
      const t = target(dt);
      if (!cur.pos) { cur.pos = t.pos.slice(); cur.look = t.look.slice(); }
      const k = 1 - Math.exp(-dt * 0.9);
      for (let j = 0; j < 3; j++) { cur.pos[j] += (t.pos[j] - cur.pos[j]) * k; cur.look[j] += (t.look[j] - cur.look[j]) * k; }
      game.cam = { pos: cur.pos, look: cur.look };
      if (p) { p.pos.x = cur.look[0]; p.pos.z = cur.look[2]; }
      if ((listT += dt) > 1) { listT = 0; drawList(); }
    },
  };
}
