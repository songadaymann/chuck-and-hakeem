import * as THREE from 'three';
import { CFG } from './config.js';
import { Board, stateOf, layerOf, layerNow, nextDelivery, fmtDay, fmtM3, fmtLayer, fmtWhole, aheadPace, LIVE } from './piles/board.js';
import { pileByW } from '../shared/piles.js';
import { FONT } from './ps1.js';

const $ = (id) => document.getElementById(id);
const PHRASES = ["IT'S COMPLICATED", 'UNWAVERING SUPPORT', 'NOW IS NOT THE TIME', 'HAVE YOU SEEN OUR BROCHURE?', 'FREE TRIP FOR YOUR CONGRESSMAN', 'WE JUST WANT TO TALK', 'THINK OF YOUR DONORS'];
const TOS = ['We have updated our terms. By continuing to dig you agree to binding arbitration.', 'Your shovel now collects usage data to improve your experience.', 'This lawn is a premium feature. Start your free trial?'];
// Five decimals: one shovel bite on a pile built to last weeks is about a hundred-thousandth of a percent, and you should see it land.
export const pctText = (p) => p.toFixed(5) + '%';

// What a placard's square shows before (or instead of) a portrait: a vote pile gets a card naming its chamber, a person
// the initials of the registry name. pile.js paints the real portrait over it once a bust has loaded. OWNER: wording.
function card(cv, def) {
  const x = cv.getContext('2d'), S = cv.width, event = def.kind === 'event';
  x.fillStyle = event ? '#14110d' : '#4f7fb5'; x.fillRect(0, 0, S, S);
  x.textAlign = 'center'; x.textBaseline = 'middle';
  if (event) {
    for (let i = -S; i < S * 2; i += 16) { x.fillStyle = '#ffc21a'; x.beginPath(); x.moveTo(i, 0); x.lineTo(i + 8, 0); x.lineTo(i - 4, 12); x.lineTo(i - 12, 12); x.fill(); }
    x.fillStyle = '#ead9b0'; x.font = `bold 15px ${FONT.px}`; x.fillText((def.chamber || 'floor').toUpperCase(), S / 2, 40);
    x.fillStyle = '#ffc21a'; x.font = `28px ${FONT.big}`; x.fillText('VOTE', S / 2, 68);
  } else {
    const ini = String(def.name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2);
    x.fillStyle = '#ead9b0'; x.font = `44px ${FONT.big}`; x.fillText(ini, S / 2, S / 2 + 2);
  }
}

export class Hud {
  constructor(game) {
    this.game = game; this.toastT = 0; this.toastPri = 0; this.acc = 0; this.bubbleT = 0; this.dying = []; this.says = []; this.moundsHtml = '';
    // one placard per pile here: his face (or the prop's), how far along it is; its clock and bar float over the pile.
    // Built on every `piles` event, after the core's own listeners have run (see placards()).
    $('giants').replaceChildren();
    this.shownPct = new Map(); this.pendT = new Map(); this.lastSrv = new Map();
    game.bus.on('piles', () => queueMicrotask(() => this.placards()));
    this.board = new Board(game);
    this.hereCard();
    this.v = new THREE.Vector3();
    const agree = () => { game.player.fx.tos = 0; if (!game.over) game.lock(); };
    $('tosbtn').onclick = agree;
    // phones send no click while another thumb is still down on the stick
    $('tosbtn').addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') { e.preventDefault(); agree(); } });
  }

  face(id) { return $('face-' + id); }

  // The placards in #giants, one per pile here (giant.cfg.id). A face canvas that already exists for a pile is moved
  // into the new placard, not made again, so a portrait drawn into it stays. Runs again whenever someone else rewrote
  // #giants (until main.js stops writing its own; see the C6 report).
  placards() {
    const g = this.game, box = $('giants'), list = g.piles?.list || [];
    const key = list.map((p) => p.giant?.cfg.id + ':' + p.w).join('|');
    if (box.dataset.key === key && box.querySelector('.man .pend')) return;
    const old = new Map([...box.querySelectorAll('canvas.face')].map((c) => [c.id, c]));
    for (const [id, c] of this.faces ||= new Map()) if (!old.has(id)) old.set(id, c);   // ours, if someone else replaced them
    this.faces = new Map();
    box.replaceChildren();
    for (const p of list) {
      const id = p.giant?.cfg.id; if (!id) continue;
      const man = document.createElement('div'); man.className = 'man'; man.id = 'man-' + id; man.dataset.w = p.w;
      let cv = old.get('face-' + id);
      if (!cv) { cv = document.createElement('canvas'); cv.className = 'face'; cv.id = 'face-' + id; cv.width = cv.height = 96; card(cv, p.def); }
      this.faces.set(cv.id, cv);
      if (p.def.kind === 'event') man.classList.add('event');
      const b = document.createElement('b'); b.id = 'pct-' + id;
      const lk = document.createElement('i'); lk.className = 'lk'; const n = document.createElement('i'); n.className = 'n'; const pend = document.createElement('i'); pend.className = 'pend'; pend.setAttribute('aria-hidden', 'true');
      b.append(lk, n, pend);
      const name = document.createElement('span'); name.textContent = p.def.kind === 'event' ? p.def.prop?.title || p.def.name : p.def.name;
      const whole = document.createElement('small'); whole.className = 'whole';
      const tag = document.createElement('em'); tag.id = 'tag-' + id;
      man.append(cv, b, name, whole, tag);
      man.onclick = () => this.board.toggle(p.w);
      box.append(man);
    }
    box.dataset.key = key;
  }

  // The here-card: the pile you are nearest (its layer and when it is due, the next delivery) and the way into its
  // board. The strip: the other open sites' piles, one chip each (wide screens only).
  hereCard() {
    const here = $('here'); if (!here) return;
    here.replaceChildren();
    this.hereLines = document.createElement('div'); this.hereLines.className = 'lines';
    const btn = document.createElement('button'), key = document.createElement('i'); btn.id = 'boardbtn'; btn.textContent = 'BOARD'; key.textContent = 'N'; btn.append(key);   // OWNER: button wording
    btn.onclick = () => this.board.toggle(this.hereW ?? undefined);
    here.append(this.hereLines, btn);
    $('strip')?.addEventListener('click', (e) => { const w = Number(e.target.closest?.('[data-w]')?.dataset.w); if (Number.isInteger(w)) this.board.open(w); });
  }

  // Take an element off the screen after this many seconds of game time (not wall time, so recordings stay in step).
  later(el, secs) { this.dying.push({ el, t: secs }); }

  // The big line in the middle of the screen. pri: 0 status effects, 1 lobby news, 2 milestones, 3 a new tool, 4 one of
  // the men coming out (or not). Something lesser never talks over something bigger that is still showing.
  toast(msg, secs = 2.5, pri = 1) {
    const el = $('toast');
    if (msg && this.toastT > 0 && pri < this.toastPri) return;
    el.textContent = msg; this.toastT = secs; this.toastPri = pri;
    el.className = pri >= 3 ? 'big' : ''; void el.offsetWidth; if (msg) el.classList.add('in');
    if (msg) this.game.bus?.emit('toast', { msg, secs, pri });
  }

  // A speech bubble pinned to a point in the world (a giant's head, a lobbyist) for a few seconds.
  say(text, x, y, z, secs = 3, cls = '') {
    const el = document.createElement('div'); el.className = 'say ' + cls; el.textContent = text;
    $('pops').append(el); this.says.push({ el, x, y, z, t: secs });
    this.place(this.says[this.says.length - 1]);
    return el;
  }
  place(s) {
    const v = this.v.set(s.x, s.y, s.z).project(this.game.camera), on = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
    s.el.style.display = on ? '' : 'none';
    const half = on ? (s.el.offsetWidth / 2 + 6) / innerWidth * 100 : 0;   // keep the whole bubble on screen
    if (!on) return;
    const left = Math.max(half, Math.min(100 - half, (v.x + 1) * 50)); let top = Math.max(8, Math.min(80, (1 - v.y) * 50));
    // under mann.cool's shell the top corners are its buttons: a bubble that would sit behind one hangs below it instead
    const taken = this.game.shellRects?.();
    if (taken && taken.length) {
      const w = s.el.offsetWidth / 2, h = s.el.offsetHeight, x = left / 100 * innerWidth, y = top / 100 * innerHeight;
      for (const r of taken) if (x + w > r.left && x - w < r.right && y > r.top && y - h < r.bottom) top = Math.max(top, (r.bottom + h + 6) / innerHeight * 100);
    }
    s.el.style.left = left + '%'; s.el.style.top = top + '%';
  }

  // Small news from the crowd, stacked under the lobby list: who got a tool, who arrived, what fell.
  feed(text) {
    const box = $('feed'), el = document.createElement('div'); el.textContent = text;
    box.append(el); while (box.children.length > 4) box.firstChild.remove();
    this.later(el, 6);
  }

  // A little number that floats up from where the dirt came out.
  pop(text, x, y, z, cls = '') {
    const g = this.game, v = this.v.set(x, y, z).project(g.camera);
    if (v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) return;
    const el = document.createElement('span');
    el.textContent = text; if (cls) el.className = cls;
    el.style.left = (v.x + 1) * 50 + '%'; el.style.top = (1 - v.y) * 50 + '%';
    $('pops').append(el); this.later(el, 0.9);
  }

  stamp(text) {
    const el = document.createElement('div'); el.className = 'stamp'; el.textContent = text;
    $('fx').append(el); this.later(el, 0.7);
  }

  effectStarted(lobby, player) {
    const say = { hasbara: 'TALKING POINTS! digging at half strength', deductible: `DEDUCTIBLE! your next ${player.deductible} digs are denied`, pricehike: 'PRICE HIKE! it hurts for a while',
      slick: 'OIL SLICK! slippery', buyout: player.tier === 0 ? 'LEVERAGED BUYOUT! shovel weakened' : 'LEVERAGED BUYOUT! tool downgraded', tos: '' }[lobby.effect];
    if (say) this.toast(say, 2, 0);
    // the pop-up takes the mouse (clicking it away is the joke) but leaves a phone player's thumbs where they are
    if (lobby.effect === 'tos') { $('tostext').textContent = TOS[Math.floor(Math.random() * TOS.length)]; document.exitPointerLock?.(); }
  }

  update(dt) {
    const g = this.game, p = g.player;
    if (this.toastT > 0 && (this.toastT -= dt) <= 0) { $('toast').textContent = ''; this.toastPri = 0; }
    this.totShown = (this.totShown || 0) + (g.tot - (this.totShown || 0)) * Math.min(1, dt * 1.5);   // the national total spins up like an odometer
    for (let i = this.says.length - 1; i >= 0; i--) { const s = this.says[i]; if ((s.t -= dt) <= 0) { s.el.remove(); this.says.splice(i, 1); } else this.place(s); }
    for (let i = this.dying.length - 1; i >= 0; i--) if ((this.dying[i].t -= dt) <= 0) { this.dying[i].el.remove(); this.dying.splice(i, 1); }
    const tosOn = p.fx.tos > 0;
    if (this.tosWas && !tosOn && g.started && !g.over && document.pointerLockElement !== $('c')) g.lock();
    this.tosWas = tosOn; $('tos').hidden = !tosOn;
    // talking points drift across the screen while the effect lasts
    if (p.fx.hasbara > 0 && (this.bubbleT -= dt) <= 0) {
      this.bubbleT = 0.35;
      const el = document.createElement('div'); el.className = 'bubble'; el.textContent = PHRASES[Math.floor(Math.random() * PHRASES.length)];
      el.style.left = Math.random() * 70 + '%'; el.style.top = 10 + Math.random() * 65 + '%';
      $('fx').append(el); this.later(el, 1.4);
    }
    let slick = document.querySelector('#fx .slick');
    if (p.fx.slick > 0 && !slick) { slick = document.createElement('div'); slick.className = 'slick'; $('fx').append(slick); }
    if (p.fx.slick <= 0 && slick) slick.remove();

    this.board.update(dt);
    if ((this.acc += dt) < 0.2) return;
    this.acc = 0;
    const n = g.net;
    const slim = innerWidth < 1000 || innerHeight < 500;   // anything but a wide screen gets the short form, on one line
    const line = n?.notice || (n?.online ? `${n.count.toLocaleString()} digging${slim ? '' : ' right now'}` + (g.tot > 0 ? ` · ${Math.round(this.totShown).toLocaleString()} m³${slim ? '' : ' dug together'}` : '') + (g.calls > 0 ? ` · ${g.calls.toLocaleString()} calls${slim ? '' : ' made'}` : '')
      : n?.full ? (n.everOnline ? `the dig is full right now: you are back in when a spot opens (retry in ${Math.max(0, Math.ceil(n.retryIn))}s)` : `the dig is full: warm up here, you join the real one when a spot opens (retry in ${Math.max(0, Math.ceil(n.retryIn))}s)`) : n?.everOnline ? 'reconnecting...' : g.solo ? 'practice dig: not shared' : g.started ? 'connecting to the shared dig...' : '');
    $('timer').textContent = g.notice ? `${g.notice}\n${line}` : line;
    if ($('giants').dataset.key == null || !$('giants').querySelector('.man .pend') && g.giants.length) this.placards();
    g.giants.forEach((gi, i) => this.placard(gi, i));
    this.here(); this.strip();
    const open = g.lobby.mounds.filter((m) => m.hp > 0);
    const html = open.map((m) => `<div style="--c:${m.lobby.color === '#222222' ? '#777' : m.lobby.color}"><span>${m.lobby.name}</span><div class="bar"><i style="width:${Math.round(Math.min(100, m.hp / CFG.lobby.moundHp * 100))}%"></i></div></div>`).join('');
    if (html !== this.moundsHtml || !this.feedPlaced) { this.feedPlaced = true; $('mounds').innerHTML = this.moundsHtml = html; $('feed').style.top = Math.round(Math.max($('mounds').getBoundingClientRect().bottom, $('menubtn').getBoundingClientRect().bottom) + 6) + 'px'; }   // crowd news sits under the lobby list, however tall that is
    this.stack();   // after the lobby list, which it measures
    const cfg = p.toolCfg, next = CFG.tools[p.tier + 1], cur = CFG.tools[p.tier];
    $('tool').textContent = cfg.name;
    $('next').textContent = next ? `next: ${next.name} at ${next.need.toLocaleString()} m³` : 'top machine';
    $('toolbar').style.width = (next ? Math.min(1, (p.dug - cur.need) / (next.need - cur.need)) * 100 : 100) + '%';
    $('hpbar').style.width = Math.max(0, p.hp) / CFG.player.hp * 100 + '%';
    const on = [];
    if (p.fx.hasbara > 0) on.push('talking points'); if (p.deductible > 0) on.push(`deductible ${p.deductible}`);
    if (p.fx.pricehike > 0) on.push('price hike'); if (p.fx.slick > 0) on.push('oil slick'); if (p.fx.buyout > 0) on.push('bought out');
    $('effects').textContent = on.join(' · ');
    $('digbtn').textContent = p.fighting ? 'SWAT' : 'DIG';
    $('dug').textContent = `you have dug ${Math.floor(p.dug).toLocaleString()} m³`;
    this.map();
  }

  // One placard, 5 times a second. Online the percentage is the server's pile (src/dirt.js), so it trails your own
  // bites by a server round trip (1-2 s): while some of your digging is still on its way, a soft marker pulses beside
  // the number ("sending"), and when the server's figure moves the number rolls up to it and ticks, like a ledger
  // taking the entry. Under ?solo nothing is in flight and the number moves at once, as before.
  placard(gi, i) {
    const g = this.game, f = g.fields[i], id = gi.cfg.id, b = $('pct-' + id), man = $('man-' + id), tag = $('tag-' + id);
    if (!f || !b || !man) return;
    const p = g.piles?.list[i], def = p?.def || gi.cfg, row = p ? g.piles.reg.row(p.w) : null, w = p?.w ?? i;
    const target = Math.max(0, Math.min(100, f.progress / CFG.dirt.doneAt * 100)), st = g.status(i), sup = g.supercharged(i), state = stateOf(def, row);
    // roll the shown number toward the server's
    let shown = this.shownPct.get(w);
    const online = !!f.srv && f.follow !== false;
    if (shown == null || !online || target < shown || target - shown < 1e-7) shown = target; else shown += (target - shown) * 0.55;
    this.shownPct.set(w, shown);
    const last = this.lastSrv.get(w);
    if (online && last != null && target > last + 1e-9) { b.classList.remove('tick'); void b.offsetWidth; b.classList.add('tick'); }
    this.lastSrv.set(w, target);
    // your bites the server has not counted yet (m³), held on screen at least 0.6 s so it does not flicker
    const pend = online && st === 'buried' && f.ahead ? f.ahead() : 0;
    let pt = this.pendT.get(w) || 0;
    pt = pend > 0.01 ? 0.6 : Math.max(0, pt - 0.2);   // 0.01 m³: below a hand shovel's bite, above float noise in the sum
    this.pendT.set(w, pt);
    b.classList.toggle('pending', pt > 0);
    // A senator's pile at a live site: the big number is the layer in force (it moves; the whole pile hardly does under
    // the long clock), with the layer's number before it and the whole pile in small under the name. Vote piles and the
    // Capitol's deadline piles keep the whole pile, with five decimals so a bite shows.
    const event = def.kind === 'event', LN = st === 'buried' && !sup ? layerNow(def, row, shown / 100 * CFG.dirt.doneAt) : null;
    const set = (e, t) => { if (e && e.textContent !== t) e.textContent = t; };
    // OWNER: placard wording
    set(b.querySelector('.n'), st === 'dug' ? (def.dir === 'bury' ? 'BURIED' : event ? 'WON' : 'OUT') : st === 'lost' && event ? 'LOST' : LN ? fmtLayer(LN.prog) : pctText(shown));
    set(b.querySelector('.lk'), LN ? `L${LN.k + 1}/${LN.n} ` : '');
    set(man.querySelector('.whole'), LN ? `pile ${fmtWhole(shown / 100)}` : '');
    man.className = 'man ' + (sup ? 'super' : st) + (state === 'ahead' ? ' ahead' : state === 'rest' ? ' rest' : '') + (event ? ' event' : '');
    // the line under the name: the biggest thing true about the pile right now (an event's result is the big word already)
    const L = layerOf(def, row);
    set(tag, st === 'dug' ? (event ? '' : def.dir === 'bury' ? 'buried' : def.legacy ? 'dug out in time' : 'dug out')
      : st === 'lost' ? (event ? '' : 'too late: still in') : sup ? 'out in real life: finish it'
      : st === 'closed' ? 'permit pending'
      : state === 'ahead' ? 'digging ahead'
      : state === 'rest' ? `layer done · next ${fmtDay(L?.due || row?.dueMs, true)}`
      : state === 'final' ? 'final layer: waits for the primary'
      : g.net?.online && g.dg[i] > 0 ? `${g.dg[i].toLocaleString()} digging` : '');
  }

  // An upright phone: one column down the top of the screen, worked out from what is really there. The status line
  // starts under the faces and the lobby list (however many nests and however long the names), the guide's chip under
  // that (plugins/guide.js reads the line's box), then the big line and the crowd news below both. Published as
  // --hudstack (where the status line goes) and --hudnext (under the line and the chip) on <html>.
  stack() {
    const root = document.documentElement, up = innerWidth <= 700 && innerHeight > innerWidth;
    if (!up) { if (this.stackKey) { this.stackKey = ''; root.style.removeProperty('--hudstack'); root.style.removeProperty('--hudnext'); } return; }
    const low = (id) => { const e = $(id), r = e?.getBoundingClientRect(); return r && r.height > 1 && r.top < innerHeight * 0.4 ? r.bottom : 0; };   // only what is up top (under mann.cool's shell MENU moves down by the map)
    const top = Math.round(Math.max(low('giants'), low('mounds'), low('menubtn')) + 6);
    const next = Math.round(Math.max(top, low('timer'), low('guidechip')) + 8);
    const key = top + ':' + next;
    if (key !== this.stackKey) { this.stackKey = key; root.style.setProperty('--hudstack', top + 'px'); root.style.setProperty('--hudnext', next + 'px'); }
    // the crowd news shares the space under the stack with the big line: it waits while the big line is up
    const feed = $('feed'), quiet = this.toastT > 0 && !!$('toast').textContent;
    if (feed && feed.classList.contains('hush') !== quiet) feed.classList.toggle('hush', quiet);
  }

  // the here-card: the pile nearest you on this page
  here() {
    const g = this.game, box = $('here'), lines = this.hereLines;
    if (!box || !lines) return;
    const list = g.piles?.list || [], pos = g.player?.pos;
    let best = null, d = Infinity;
    for (const p of list) { if (!p.giant) continue; const dd = pos ? Math.hypot(pos.x - p.giant.x, pos.z - p.giant.z) : 0; if (dd < d) { d = dd; best = p; } }
    this.hereW = best?.w ?? null;
    box.hidden = !best;
    if (!best) { if (lines.textContent) lines.replaceChildren(); return; }
    const def = best.def, row = g.piles.reg.row(best.w), state = stateOf(def, row), i = best.i, out = [];
    // OWNER: here-card wording
    if (def.kind === 'event' || def.mode === 'deadline') {
      const c = g.clock(i);
      if (c && g.status(i) === 'buried') out.push(['', `${def.kind === 'event' ? 'VOTE CLOSES' : 'CLOCK'} ${c}`]);
      if (def.kind === 'event') out.push(['dim', def.dir === 'bury' ? 'HEAP IT ON' : 'DIG IT AWAY']);
    } else {
      const L = layerNow(def, row, best.field?.progress) || layerOf(def, row);
      if (state === 'ahead') out.push(['ahead', `DIGGING AHEAD · ${aheadPace()} PACE`]);
      else if (state === 'rest') out.push(['rest', 'LAYER DONE: RESTING']);
      else if (state === 'final') out.push(['rest', 'FINAL LAYER']);
      // only a pile still being dug at a live site gets a layer and a next load (the World delivers to nothing else)
      const live = LIVE.has(state) && g.status(i) !== 'dug';
      if (L && live) out.push(['', `LAYER ${L.k + 1}/${L.n} · DUE ${fmtDay(L.due, true)}`]);
      const nd = live ? nextDelivery(def) : null;
      if (nd) out.push(['load', `NEXT LOAD ${fmtDay(nd.at, true)} +${fmtM3(nd.vol)}`]);
    }
    const key = out.map((l) => l.join(':')).join('|');
    if (key === this.hereKey) return;
    this.hereKey = key;
    lines.replaceChildren(...out.map(([cls, t]) => { const e = document.createElement('div'); if (cls) e.className = cls; e.textContent = t; return e; }));
  }

  // the strip: other open sites' piles (m.piles rows), so you can see the whole map moving
  strip() {
    const g = this.game, box = $('strip');
    if (!box) return;
    const here = new Set((g.piles?.list || []).map((p) => p.w)), rows = g.piles?.reg.siteRows || [], chips = [];
    for (const a of rows) {
      const w = Array.isArray(a) ? a[0] : a?.w, rec = pileByW.get(w);
      if (!rec || rec.legacy || here.has(w)) continue;
      const r = Array.isArray(a) ? { w, st: a[1], k: a[6], dueMs: a[7], prog1e5: a[8], layerProg1e5: a[9] } : a, state = stateOf({ mode: 'quota', kind: 'person' }, r);
      // the layer in force where the site is live (the board has the rest); the whole pile where it is not
      const whole = fmtWhole((r.prog1e5 || 0) / 1e5 / CFG.dirt.doneAt), live = LIVE.has(state) && Number.isFinite(r.layerProg1e5);
      chips.push([w, rec.name, live ? `L${(r.k | 0) + 1} ${fmtWhole(r.layerProg1e5 / 1e5)}` : whole, state, live ? `layer ${(r.k | 0) + 1}, due ${fmtDay(r.dueMs)} · whole pile ${whole}` : `whole pile ${whole}`]);
    }
    const key = JSON.stringify(chips);
    if (key === this.stripKey) return;
    this.stripKey = key;
    box.replaceChildren(...chips.map(([w, name, pct, state, title]) => {
      const c = document.createElement('span'); c.dataset.w = w; c.className = 'chip ' + state; c.title = (state === 'ahead' ? 'digging ahead' : state) + ' · ' + title;
      const nm = document.createElement('b'); nm.textContent = name; c.append(nm, ' ' + pct); return c;
    }));
  }

  map() {
    const g = this.game, c = $('map'), x = c.getContext('2d'), S = c.width, k = S / 450;
    // Drawn the way you first see it from the lawn: the Capitol at the top, the Mall below, Hakeem's side on the right.
    const at = (wx, wz) => [S / 2 + wx * k, S / 2 + (wz - 40) * k];
    x.clearRect(0, 0, S, S);
    let a, b;
    if (!g.site || g.site.hub) { x.fillStyle = '#ead9b0'; [a, b] = at(-70, -22); x.fillRect(a, b, 140 * k, 44 * k); }   // the Capitol, at the hub only
    for (const f of g.fields) { [a, b] = at(f.giant.x, f.giant.z); x.fillStyle = f.done ? '#3fae5a' : '#8a5a2c'; x.beginPath(); x.arc(a, b, 5 * Math.max(1, f.L || 1), 0, 7); x.fill(); }
    for (const m of g.lobby.mounds) if (m.hp > 0) { [a, b] = at(m.x, m.z); x.fillStyle = '#000'; x.fillRect(a - 4, b - 4, 9, 9); x.fillStyle = m.lobby.color === '#222222' ? '#777' : m.lobby.color; x.fillRect(a - 3, b - 3, 7, 7); }
    x.fillStyle = '#fff'; for (const r of g.net.remotes.values()) if (!(r.flags & 4)) { [a, b] = at(r.pos.x, r.pos.z); x.fillRect(a - 1, b - 1, 2, 2); }   // everyone else in your room
    x.fillStyle = '#f33'; for (const ag of g.lobby.agents) { [a, b] = at(ag.pos.x, ag.pos.z); x.fillRect(a - 1, b - 1, 3, 3); }
    [a, b] = at(g.player.pos.x, g.player.pos.z); x.fillStyle = x.strokeStyle = '#ffc21a'; x.beginPath(); x.arc(a, b, 3, 0, 7); x.fill();
    x.lineWidth = 2; x.beginPath(); x.moveTo(a, b); x.lineTo(a + Math.sin(g.player.camYaw) * 9, b + Math.cos(g.player.camYaw) * 9); x.stroke();   // which way you are looking
  }
}
