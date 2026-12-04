import './crew.css';
import { CFG, CODE_ALPHABET } from '../config.js';
import { modalFocus } from '../focus.js';
import { LOCALS, bind } from '../../shared/tunables.js';

bind('crew', LOCALS);   // crewMost and crewMakeMin can be tuned live: the wording below shows the numbers in force

// LOCALS (t-locals): numbered crews with a flag. Nobody types anything another player reads: a Local is a number the
// server picks (100-9999), an emblem picked from a fixed set (public/ui/emblems.png: 24 icons, times 8 colours here),
// and an 8-character join code passed round however people like (a link, or typed in the same way as a progress code).
// At most 25 members; everything a member digs also counts for their Local (worker/room/crew.js, worker/locals.js).
//
// Wire (BUILD-SPEC §2.6, S7): we send `crew:{op}` through game.net.put, one op at a time and at most one a second:
//   {op:'make', emblem} {op:'join', code} {op:'leave'} {op:'mine'} {op:'look', ns:[n...]} {op:'top'}
// and get back {t:'crew', op, ok, me:{n, emblem, members, dug, join}} | {t:'crew', op, err} | {t:'crew', op, rows}
// plus, cast to the room, {t:'crew', sid, local} when anyone's Local changes (field 10 of their player tuple).
//
// What it shows: a third line on the name tag over everybody in a Local ("LOCAL 412" beside its flag) through C9's
// avatar.setLine3 hook, drawn into the tag's own texture, so it costs no draw call. A small HUD chip and a placard (key L) to start, join, share or leave
// one, and the crew board.

// ====================================================================================================================
// EVERY WORD THE PLAYER SEES. Edit the wording here and nowhere else. {n} = a Local's number, {m} = members, {d} = m³,
// {most} = most diggers in a Local, {min} = m³ to dig before starting one (both from LOCALS, tunable live).
// OWNER: all of this wording is a first draft.
// ====================================================================================================================
const COPY = {
  chip: 'LOCALS', chipIn: 'LOCAL {n}',
  title: 'Locals',
  intro: 'A Local is a crew: a number, a flag and up to {most} diggers. Everything you dig also counts for your Local. Pass its code round however you like.',
  startHint: 'Find a crew, or start one:',
  tag: 'LOCAL {n}',
  make: 'Start a Local', makeHint: 'Pick a flag. The number is drawn for you, and the flag cannot be changed later.',
  icon: 'Sign', colour: 'Colour', makeBtn: 'START IT',
  join: 'Join a Local', joinHint: 'Type in the 8-character code a member gave you.', joinBtn: 'JOIN',
  linkAsk: 'Somebody sent you a Local’s join link.', linkBtn: 'JOIN THAT LOCAL', linkNo: 'not now',
  members: '{m} of {most} diggers', dug: '{d} m³ dug together',
  code: 'Join code', share: 'SHARE LINK', copy: 'COPY CODE', copied: 'COPIED', shareText: 'Dig with Local {n}. Grab a shovel:',
  leave: 'LEAVE', leaveSure: 'REALLY LEAVE?',
  board: 'Top Locals', boardNone: 'No Local has dug anything yet.', boardRow: '{m} · {d} m³',
  offline: 'Locals need the shared dig. Press START, and they open once you are connected.',
  wait: 'one moment...',
  close: 'close',
  keyHint: ' · L your Local',
  // toasts and feed lines
  made: 'YOU STARTED LOCAL {n}\nPASS THE CODE ROUND', joined: 'YOU JOINED LOCAL {n}', left: 'YOU LEFT LOCAL {n}',
  someoneJoined: '{name} joined Local {n}',
  err: {
    nope: 'No Local has that code.', full: 'That Local is full: {most} diggers.', emblem: 'Pick a sign and a colour first.',
    later: 'Not now: try again tomorrow. (New Locals a day are limited.)', 'none left': 'Every Local number is taken.',
    dig: 'Dig {min} m³ first, then start a Local. Anyone can join one now.',
    busy: 'Busy: try again in a moment.', who: 'Not connected yet: try again in a moment.',
  },
};

// The 8 flag colours (emblem = icon * 8 + colour). OWNER: the colour set (and the 24 icons in public/ui/emblems.png).
const COLOURS = ['#e2392f', '#ffc21a', '#3fae5a', '#2f6fc4', '#f07c1e', '#8a4fc0', '#1fa7a0', '#ead9b0'];
const ICONS = CFG.emblems?.icons || 24, NCOL = CFG.emblems?.colours || COLOURS.length, EMBLEMS = ICONS * NCOL;
const SHEET_COLS = 8, CELL = 32;
const JOIN_LEN = 8, OP_GAP = 1100, OP_WAIT = 8000, LOOK_GAP = 4000, TOP_GAP = 15000, MINE_GAP = 15000;
const INK = '#14110d', TAG_ICON = 11;

const fill = (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? { most: LOCALS.most, min: Math.round(LOCALS.makeMin).toLocaleString() }[k] ?? '');
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const validJoin = (c) => typeof c === 'string' && c.length === JOIN_LEN && [...c].every((ch) => CODE_ALPHABET.includes(ch));
const validLocal = (n) => Number.isInteger(n) && n >= 100 && n <= 9999;
const validEmblem = (e) => Number.isInteger(e) && e >= 0 && e < EMBLEMS;
const iconOf = (e) => Math.floor(e / NCOL), colourOf = (e) => COLOURS[e % NCOL] || COLOURS[0];
const light = (hex) => { const v = parseInt(hex.slice(1), 16); return (0.3 * (v >> 16) + 0.59 * ((v >> 8) & 255) + 0.11 * (v & 255)) > 150; };
const fmtDug = (d) => (d >= 1e6 ? (d / 1e6).toFixed(1) + 'M' : d >= 1e4 ? Math.round(d / 1e3) + 'k' : Math.floor(d).toLocaleString());

// ---- the emblem sheet: one image, loaded once. Flags are drawn from it into small canvases, cached per emblem.
const sheet = new Image();
let sheetOk = false;
const sheetReady = new Promise((res) => { sheet.onload = () => { sheetOk = true; res(true); }; sheet.onerror = () => res(false); });
sheet.src = import.meta.env.BASE_URL + 'ui/emblems.png';
const TINT = document.createElement('canvas'); TINT.width = TINT.height = CELL;

// A flag: the colour as a field, the icon on it (ink on light colours, white on dark), a hard ink border.
// w x h pixels; emblem -1 draws a blank grey flag (a Local whose flag we have not heard yet).
function drawFlag(g, x, y, w, h, emblem) {
  const known = validEmblem(emblem), bg = known ? colourOf(emblem) : '#7d7468';
  g.fillStyle = INK; g.fillRect(x, y, w, h);
  g.fillStyle = bg; g.fillRect(x + 1, y + 1, w - 2, h - 2);
  if (!known || !sheetOk) return;
  const ic = iconOf(emblem), sx = (ic % SHEET_COLS) * CELL, sy = Math.floor(ic / SHEET_COLS) * CELL;
  const t = TINT.getContext('2d');
  t.globalCompositeOperation = 'source-over'; t.clearRect(0, 0, CELL, CELL); t.drawImage(sheet, sx, sy, CELL, CELL, 0, 0, CELL, CELL);
  t.globalCompositeOperation = 'source-in'; t.fillStyle = light(bg) ? INK : '#ffffff'; t.fillRect(0, 0, CELL, CELL);
  t.globalCompositeOperation = 'source-over';
  const s = Math.min(w - 4, h - 4);
  g.imageSmoothingEnabled = s < CELL / 2;
  g.drawImage(TINT, 0, 0, CELL, CELL, Math.round(x + (w - s) / 2), Math.round(y + (h - s) / 2), s, s);
  g.imageSmoothingEnabled = true;
}
const FLAGS = new Map();   // `${emblem}:${w}x${h}` -> canvas
function flagCanvas(emblem, w = 30, h = 22) {
  const k = `${sheetOk ? emblem : -1}:${w}x${h}`;
  if (FLAGS.has(k)) return FLAGS.get(k);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  drawFlag(c.getContext('2d'), 0, 0, w, h, emblem);
  if (sheetOk || !validEmblem(emblem)) FLAGS.set(k, c);
  return c;
}
// For the DOM: a flag as an <img> (pixelated by crew.css).
const flagImg = (emblem, w = 30, h = 22, cls = 'flag') => { const i = el('img', cls); i.alt = ''; i.width = w; i.height = h; i.src = flagCanvas(emblem, w, h).toDataURL(); return i; };

// ---- the name tag's third line ------------------------------------------------------------------------------------
// C9's hook in src/avatar.js: avatar.setLine3({ text, color, icon: { img, sx, sy, sw, sh } }) or null. It draws the
// line into the tag's own texture (one sprite, no extra draw call) and redraws only when the line changed. Called
// defensively: on a build without the hook the Locals still work, just without the line.
function setLine(a, line, key) {
  if (!a || a.crewKey === key) return;
  a.crewKey = key;
  if (typeof a.setLine3 === 'function') a.setLine3(line);
}

// ====================================================================================================================
export function init(game) {
  const net = game.net;
  const book = new Map();   // Local number -> { emblem, members, dug } as last heard
  let mine = { n: 0 };      // your Local as the book has it: { n, emblem, members, dug, join }
  let queue = [], busy = null, busyAt = 0, lastOp = 0, lastLook = 0, lastTop = 0, lastMine = 0, rows = null, note = '';
  const asked = new Set();  // numbers already asked about (so a Local with no row is not asked for every few seconds)
  const q = new URLSearchParams(location.search), linkCode = (q.get('local') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  let pendingLink = validJoin(linkCode) ? linkCode : '';
  const now = () => performance.now();
  const online = () => !!net?.online;
  const myLocal = () => (validLocal(mine.n) ? mine.n : validLocal(game.me?.local) ? game.me.local : 0);

  // ---- ops: one at a time, a little over a second apart (the Room allows one a second per player)
  function send(op) {
    if (op.op === 'look' || op.op === 'top' || op.op === 'mine') { if (busy?.op === op.op || queue.some((o) => o.op === op.op)) return; }
    queue.push(op);
  }
  function pump() {
    if (busy && now() - busyAt > OP_WAIT) busy = null;   // no answer: let the next one go
    if (busy || !queue.length || !online() || now() - lastOp < OP_GAP) return;
    busy = queue.shift(); busyAt = lastOp = now();
    net.put('crew', busy);
  }

  function heard(m) {
    if (m.sid !== undefined && m.op === undefined) return castHeard(m);
    const op = m.op, sent = busy && busy.op === op ? busy : null;
    if (sent) busy = null;
    if (m.err === 'slow') { if (sent) queue.unshift(sent); return; }   // the Room's one-a-second rule: send it again
    if (op === 'look' || op === 'top') {
      for (const r of Array.isArray(m.rows) ? m.rows : []) if (Array.isArray(r) && validLocal(r[0])) book.set(r[0], { emblem: r[1] | 0, members: r[2] | 0, dug: +r[3] || 0 });
      if (op === 'top') rows = Array.isArray(m.rows) ? m.rows.filter((r) => Array.isArray(r) && validLocal(r[0])) : [];
      tagsDirty = true; render();
      return;
    }
    if (m.err) { note = fill(COPY.err[m.err] || COPY.err.busy); render(); return; }
    if (!m.ok || !m.me) return;
    const was = myLocal(), me = m.me;
    mine = validLocal(me.n) ? { n: me.n, emblem: me.emblem | 0, members: me.members | 0, dug: +me.dug || 0, join: validJoin(me.join) ? me.join : '' } : { n: 0 };
    if (mine.n) book.set(mine.n, { emblem: mine.emblem, members: mine.members, dug: mine.dug });
    if (game.me) game.me.local = mine.n;
    if (op !== 'mine') { note = ''; leaveArmed = false; }   // a background refresh must not undo a half-pressed LEAVE
    if (op === 'make' && mine.n) { game.hud.toast(fill(COPY.made, { n: mine.n }), 4, 3); cheer(); }
    else if (op === 'join' && mine.n && mine.n !== was) { game.hud.toast(fill(COPY.joined, { n: mine.n }), 3.5, 3); cheer(); }
    else if (op === 'leave' && was) game.hud.toast(fill(COPY.left, { n: was }), 3, 2);
    if (op === 'join' && pendingLink) dropLink();
    tagsDirty = true; render();
  }
  // someone in this room (maybe you, from another of your actions) changed Local
  function castHeard(m) {
    const n = validLocal(m.local) ? m.local : 0;
    if (m.sid === net.sid) { if (game.me) game.me.local = n; if (!n) mine = { n: 0 }; else if (n !== mine.n) send({ op: 'mine' }); }
    else {
      const r = net.remotes.get(m.sid);
      if (r) { const before = r.local | 0; r.local = n; if (n && n !== before && n === myLocal()) game.hud.feed(fill(COPY.someoneJoined, { name: r.name, n })); }
    }
    tagsDirty = true;
  }
  function cheer() {
    const p = game.player;
    if (!game.started || p.dead > 0) return;
    p.avatar.cheer(2.5); game.bus.emit('cheer', { x: p.pos.x, y: p.pos.y, z: p.pos.z, self: true });
    if (validEmblem(mine.emblem)) game.puff(p.pos.x, p.pos.y + 2.2, p.pos.z, 12, 0.3, [parseInt(colourOf(mine.emblem).slice(1), 16), 0xead9b0]);
  }

  // ---- name tags: the third line over you and over everyone in a Local
  let tagsDirty = true, tagT = 0;
  const lineFor = (n) => {
    if (!validLocal(n)) return [null, ''];
    const b = book.get(n), e = b ? b.emblem : -1;
    const img = flagCanvas(e, TAG_ICON, TAG_ICON);   // the hook draws the icon as an 11 px square
    return [{ text: fill(COPY.tag, { n }), icon: { img, sx: 0, sy: 0, sw: TAG_ICON, sh: TAG_ICON }, color: n === myLocal() ? '#ffc21a' : '#ead9b0' }, `${n}:${e}:${sheetOk ? 1 : 0}:${n === myLocal() ? 1 : 0}`];
  };
  function tags() {
    const want = [];
    const mineN = myLocal();
    { const [line, key] = lineFor(mineN); setLine(game.player?.avatar, line, key); }
    for (const r of net?.remotes?.values?.() || []) {
      if (validLocal(r.local) && !book.has(r.local) && !asked.has(r.local)) want.push(r.local);
      if (!r.avatar) continue;
      const [line, key] = lineFor(r.local);
      setLine(r.avatar, line, key);
    }
    if (mineN && !book.has(mineN) && !asked.has(mineN)) want.push(mineN);
    if (want.length && online() && now() - lastLook > LOOK_GAP) {
      lastLook = now();
      const ns = [...new Set(want)].slice(0, 30);
      for (const n of ns) asked.add(n);
      send({ op: 'look', ns });
    }
  }

  // ---- the HUD chip
  const chip = el('button', ''); chip.id = 'crewchip'; chip.setAttribute('aria-label', COPY.title);
  const hud = document.getElementById('crew') || document.getElementById('hud');
  hud?.append(chip);
  function drawChip() {
    const n = myLocal(), b = book.get(n);
    chip.replaceChildren();
    if (n) {   // the words before the number drop away on an upright phone, where the chip sits beside MENU (crew.css)
      const t = fill(COPY.chipIn, { n }), at = t.indexOf(String(n)), s = el('span', '');
      if (at > 0) s.append(el('i', 'w', t.slice(0, at)), t.slice(at)); else s.textContent = t;
      chip.append(flagImg(b ? b.emblem : -1, 20, 14, 'flag sm'), s); chip.classList.add('in');
    }
    else { chip.append(el('span', '', COPY.chip)); chip.classList.remove('in'); }
    chip.hidden = !online();
  }

  // ---- the start-screen line
  { const sec = el('section', 'sec crewsec'), h = el('h2', '', COPY.title), p = el('p', 'hint', COPY.startHint + ' '), b = el('button', 'alt', COPY.title); b.onclick = () => open(); p.append(b); sec.append(h, p); (document.getElementById('progress') || document.getElementById('you'))?.before(sec); }
  document.querySelector('#start .keys.kb')?.append(COPY.keyHint);

  // ---- the placard
  const root = el('div'); root.id = 'crewcard'; root.hidden = true; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', COPY.title);
  const box = el('div', 'box'), x = el('button', 'alt x', 'X'), body = el('div', 'body'), shut = el('button', 'alt', COPY.close);
  x.setAttribute('aria-label', COPY.close);
  const focus = modalFocus(root, () => x);
  const foot = el('div', 'foot'); foot.append(shut);
  box.append(x, el('h2', '', COPY.title), body, foot);
  root.append(box); document.body.append(root);

  let pick = { icon: 0, colour: 0 }, joinVal = '', leaveArmed = false, openedAt = 0, held = false;
  const codeIn = el('input', 'joincode');
  Object.assign(codeIn, { type: 'text', maxLength: JOIN_LEN, placeholder: '•'.repeat(JOIN_LEN), autocomplete: 'off', autocapitalize: 'characters', spellcheck: false });
  codeIn.setAttribute('autocorrect', 'off'); codeIn.setAttribute('aria-label', COPY.join);
  codeIn.addEventListener('input', () => {
    const v = codeIn.value.toUpperCase().replace(/[^A-Z0-9]/g, '').split('').filter((c) => CODE_ALPHABET.includes(c)).join('').slice(0, JOIN_LEN);
    if (v !== codeIn.value) codeIn.value = v;
    joinVal = v; joinBtn.disabled = !validJoin(v);
  });
  const joinBtn = el('button', '', COPY.joinBtn); joinBtn.disabled = true;
  joinBtn.onclick = () => { if (validJoin(joinVal)) { note = COPY.wait; send({ op: 'join', code: joinVal }); render(); } };
  codeIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') joinBtn.onclick(); });

  function boardEl() {
    const wrap = el('div', 'crewboard'), h = el('h3', '', COPY.board);
    wrap.append(h);
    if (!rows) { wrap.append(el('p', 'fine', COPY.wait)); return wrap; }
    if (!rows.length) { wrap.append(el('p', 'fine', COPY.boardNone)); return wrap; }
    const ol = el('ol');
    for (const [n, e, m, d] of rows) {
      const li = el('li', n === myLocal() ? 'me' : '');
      li.append(flagImg(e, 20, 14, 'flag sm'), el('b', '', fill(COPY.tag, { n })), el('span', '', fill(COPY.boardRow, { m, d: fmtDug(+d || 0) })));
      ol.append(li);
    }
    wrap.append(ol);
    return wrap;
  }
  function render() {
    drawChip();
    if (root.hidden) return;
    const kids = [];
    if (!online()) { kids.push(el('p', 'intro', fill(COPY.intro)), el('p', 'note', COPY.offline)); body.replaceChildren(...kids); return; }
    const n = myLocal();
    if (pendingLink && !(mine.join && mine.join === pendingLink)) {
      const ask = el('div', 'linkask'), yes = el('button', '', COPY.linkBtn), no = el('button', 'alt', COPY.linkNo);
      yes.onclick = () => { note = COPY.wait; send({ op: 'join', code: pendingLink }); render(); };
      no.onclick = () => { dropLink(); render(); };
      ask.append(el('p', '', COPY.linkAsk), yes, ' ', no);
      kids.push(ask);
    }
    if (n) {
      const b = book.get(n) || {}, mineCard = el('div', 'mine');
      const big = flagImg(validEmblem(mine.emblem) ? mine.emblem : b.emblem ?? -1, 60, 44, 'flag big');
      const who = el('div', 'who');
      who.append(el('b', '', fill(COPY.tag, { n })), el('span', '', fill(COPY.members, { m: mine.members || b.members || 1 })), el('span', '', fill(COPY.dug, { d: fmtDug(mine.dug || b.dug || 0) })));
      mineCard.append(big, who);
      kids.push(mineCard);
      if (mine.join) {
        const code = el('div', 'code'), cv = el('b', '', mine.join), sh = el('button', '', COPY.share), cp = el('button', 'alt', COPY.copy);
        sh.onclick = () => shareLink(sh); cp.onclick = () => navigator.clipboard?.writeText(mine.join).then(() => { cp.textContent = COPY.copied; }).catch(() => {});
        code.append(el('span', 'lbl', COPY.code), cv, el('div', 'btns'));
        code.lastChild.append(sh, cp);
        kids.push(code);
      }
      const lv = el('button', 'alt leave', leaveArmed ? COPY.leaveSure : COPY.leave);
      lv.onclick = () => { if (!leaveArmed) { leaveArmed = true; render(); return; } leaveArmed = false; note = COPY.wait; send({ op: 'leave' }); render(); };
      kids.push(lv);
    } else {
      kids.push(el('p', 'intro', fill(COPY.intro)));
      // join
      const j = el('div', 'part'); j.append(el('h3', '', COPY.join), el('p', 'fine', COPY.joinHint));
      const jr = el('div', 'joinrow'); jr.append(codeIn, joinBtn); j.append(jr); codeIn.value = joinVal; joinBtn.disabled = !validJoin(joinVal);
      kids.push(j);
      // make
      const mk = el('div', 'part'); mk.append(el('h3', '', COPY.make), el('p', 'fine', COPY.makeHint));
      const emblem = pick.icon * NCOL + pick.colour;
      const prev = el('div', 'preview'); prev.append(flagImg(emblem, 60, 44, 'flag big'));
      const icons = el('div', 'icons'); icons.setAttribute('aria-label', COPY.icon);
      for (let i = 0; i < ICONS; i++) {
        const b = el('button', 'ic' + (i === pick.icon ? ' on' : '')); b.setAttribute('aria-label', `${COPY.icon} ${i + 1}`);
        b.append(flagImg(i * NCOL + pick.colour, 30, 22, 'flag'));
        b.onclick = () => { pick.icon = i; render(); };
        icons.append(b);
      }
      const cols = el('div', 'cols'); cols.setAttribute('aria-label', COPY.colour);
      for (let c = 0; c < NCOL; c++) {
        const b = el('button', 'col' + (c === pick.colour ? ' on' : '')); b.style.background = COLOURS[c]; b.setAttribute('aria-label', `${COPY.colour} ${c + 1}`);
        b.onclick = () => { pick.colour = c; render(); };
        cols.append(b);
      }
      const go = el('button', 'go', COPY.makeBtn);
      go.onclick = () => { note = COPY.wait; send({ op: 'make', emblem }); render(); };
      mk.append(prev, icons, cols, go);
      kids.push(mk);
    }
    if (note) kids.push(el('p', 'note', note));
    kids.push(boardEl());
    const keep = box.scrollTop, focused = document.activeElement === codeIn;
    body.replaceChildren(...kids);
    box.scrollTop = keep;
    if (focused && codeIn.isConnected) codeIn.focus();
  }
  function shareLink(btn) {
    if (!mine.join) return;
    const url = location.origin + location.pathname + '?local=' + mine.join, text = fill(COPY.shareText, { n: mine.n });
    if (navigator.share) navigator.share({ title: document.title, text, url }).catch(() => {});
    else navigator.clipboard?.writeText(`${text} ${url}`).then(() => { btn.textContent = COPY.copied; }).catch(() => {});
  }
  function dropLink() {
    pendingLink = '';
    // take ?local= off the address (by hand, so bare flags such as ?solo stay bare)
    const s = location.search.slice(1).split('&').filter((kv) => kv && kv.split('=')[0] !== 'local').join('&');
    try { history.replaceState(history.state, '', location.pathname + (s ? '?' + s : '') + location.hash); } catch (e) { /* ignore */ }
  }

  function open() {
    if (!root.hidden) return;
    root.classList.add('modal-open');
    document.exitPointerLock?.(); game.touch?.clear();
    dispatchEvent(new Event('blur'));   // the core lets go of every held key (see reps.js)
    root.hidden = false; openedAt = now(); note = ''; leaveArmed = false;
    if (online()) {
      if (now() - lastTop > TOP_GAP) { lastTop = now(); send({ op: 'top' }); }
      if (myLocal() && now() - lastMine > MINE_GAP) { lastMine = now(); send({ op: 'mine' }); }
    }
    render(); box.scrollTop = 0; focus.opened();
  }
  function close() {
    if (root.hidden) return;
    root.hidden = true; root.classList.remove('modal-open'); codeIn.blur(); leaveArmed = false; focus.closed();
    if (game.started && document.getElementById('start')?.hidden && !document.body.classList.contains('touch')) game.lock?.();
  }
  const tap = (b, fn) => { b.onclick = fn; b.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') { e.preventDefault(); held = root.hidden; fn(); } }); };
  tap(chip, open); x.onclick = shut.onclick = close;
  const lift = () => { if (held) { held = false; openedAt = now(); } };
  addEventListener('pointerup', lift, true); addEventListener('pointercancel', lift, true);
  root.addEventListener('click', (e) => { if (held || now() - openedAt < 450) { e.preventDefault(); e.stopImmediatePropagation(); } else if (e.target === root) close(); }, true);
  addEventListener('keydown', (e) => {
    if (!root.hidden) { e.stopPropagation(); if (e.code === 'Escape') close(); return; }
    if (e.code === 'KeyL' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && game.started && !game.typing?.() && !document.querySelector('.modal-open')) open();
  }, true);

  // ---- the game's word
  game.bus.on('msg', (m) => { if (m && m.t === 'crew') heard(m); });
  game.bus.on('me', ({ me }) => {
    if (validLocal(me?.local) && me.local !== mine.n) { lastMine = now(); send({ op: 'mine' }); }
    if (!validLocal(me?.local) && mine.n) mine = { n: 0 };
    tagsDirty = true; render();
    if (pendingLink && root.hidden) open();   // arrived by a join link: ask, once connected
  });
  game.bus.on('online', () => { tagsDirty = true; render(); });
  game.bus.on('join', () => { tagsDirty = true; });
  sheetReady.then(() => { FLAGS.clear(); for (const r of net?.remotes?.values?.() || []) if (r.avatar) r.avatar.crewKey = undefined; if (game.player?.avatar) game.player.avatar.crewKey = undefined; tagsDirty = true; render(); });
  drawChip();

  let chipOnline = false;
  return {
    open, close,
    local: () => ({ ...mine, n: myLocal() }),
    emblemOf: (n) => book.get(n)?.emblem ?? -1,
    flag: flagCanvas,
    colours: COLOURS,
    update(dt) {
      pump();
      if (online() !== chipOnline) { chipOnline = online(); render(); }
      if (!root.hidden && game.player && game.player.safe < 1) game.player.safe = 1;   // nobody gets lobbied in the middle of the placard
      if ((tagT += dt) > 0.25 || tagsDirty) { tagT = 0; tagsDirty = false; tags(); }
    },
  };
}
