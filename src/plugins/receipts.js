import './receipts.css';
import { loadContent, mockContent, sourcesEl, srcOf, shown, fmtDay, COPY as BOARD } from '../piles/board.js';

// The receipts board (s-receipts): what a senator has said and done, each line with its source. It reads the stamped
// build of public/content/people/<id>.json (K1), so a draft line never shows. Opened from a pile board's RECEIPTS
// button (game.plugins.receipts.open(w)), or R on a keyboard for the pile you are nearest. Under `?mockboard` (see
// src/piles/board.js) it shows the board's obviously fake lines instead.

// OWNER: every word here is a placeholder.
const COPY = {
  title: (name) => `${name}: RECEIPTS`,
  facts: 'WHERE THEY STAND', money: 'THE MONEY', votes: 'THE RECORD', caucus: 'IN THEIR WORDS', other: 'MORE',   // no pronoun guessed for anyone
  asOf: (d) => `AS OF ${d}`, on: (d) => `ON ${d}`,
  none: 'NOTHING HERE HAS BEEN SOURCE-CHECKED YET. RECEIPTS GO UP ONCE EVERY LINE IS.',
  noFile: 'NO RECEIPTS FOR THIS PILE.',
  fine: 'Every line links to where it comes from. Tap a source to check it.',
  close: 'close',
};
const SECTION = { status: 'facts', seat: 'facts', plans: 'facts', money: 'money', vote: 'votes' };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
// '2025-03-14' -> '14 MAR 2025'; '2025-03' (month only) -> 'MAR 2025'
const day = (s) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return fmtDay(Date.parse(s + 'T12:00:00Z'));
  if (/^\d{4}-\d{2}$/.test(s || '')) return fmtDay(Date.parse(s + '-15T12:00:00Z')).replace(/^15 /, '');
  return s || '';
};

// The sections of one person's receipts: [{ h, lines: [{ text, src, when }] }]. Pure: only stamped items (ok set).
export function receiptSections(c) {
  if (!c) return [];
  const sec = { facts: [], money: [], votes: [], caucus: [], other: [] };
  // The built content has no `ok` (the build strips it and leaves unstamped items out), so: in the file, not a
  // draft, with text and a source. Lines with no source are dropped before empty sections, so none is left blank.
  const push = (where, x) => {
    if (!shown(x)) return;
    const src = srcOf(x.src || []);
    if (src.length) sec[where].push({ text: x.text, src, when: x.at ? COPY.on(day(x.at)) : x.asOf ? COPY.asOf(day(x.asOf)) : '' });
  };
  for (const f of c.facts || []) push(SECTION[f.k] || 'facts', f);
  for (const r of c.receipts || []) push(SECTION[r.k] || 'other', r);
  if (c.caucus) push('caucus', { ...c.caucus, text: c.caucus.text || c.caucus.said });
  return Object.entries(sec).filter(([, l]) => l.length).map(([k, lines]) => ({ h: COPY[k], lines }));
}

export function init(game) {
  const root = document.getElementById('receipts') || document.body.appendChild(Object.assign(el('div'), { id: 'receipts', hidden: true }));
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'receipts');
  const box = el('div', 'box'), x = el('button', 'alt x', 'X'), h = el('h2'), out = el('div', 'lines'), foot = el('div', 'foot'), shut = el('button', 'alt', COPY.close);
  x.setAttribute('aria-label', COPY.close);
  foot.append(el('small', 'fine', COPY.fine), shut);
  box.append(x, h, out, foot); root.replaceChildren(box);
  let w = null;
  const board = () => game.hud?.board;

  function render(def, c) {
    h.textContent = COPY.title(def?.name || '');
    out.replaceChildren();
    if (c?.mock) out.append(el('p', 'mock', BOARD.mock));
    const secs = receiptSections(c);
    if (!secs.length) { out.append(el('p', 'none', c ? COPY.none : COPY.noFile)); return; }
    for (const s of secs) {
      if (!s.lines.length) continue;
      out.append(el('h3', '', s.h));
      const ul = out.appendChild(el('ul'));
      for (const l of s.lines) { const li = el('li'); li.append(el('p', '', l.text)); const cite = sourcesEl(l.src); if (l.when) cite.append(' · ', l.when); li.append(cite); ul.append(li); }
    }
  }

  async function open(want) {
    const all = board()?.list() || [];
    const it = all.find((p) => p.w === want) || all.find((p) => p.w === board()?.w) || all.find((p) => p.here && p.def.kind !== 'event');
    if (!it || it.def.kind === 'event') return;
    w = it.w;
    if (root.hidden) { root.hidden = false; root.classList.add('modal-open'); document.exitPointerLock?.(); game.touch?.clear?.(); dispatchEvent(new Event('blur')); }
    h.textContent = COPY.title(it.def.name); out.replaceChildren(el('p', 'none', BOARD.loading)); box.scrollTop = 0;
    const c = board()?.mock ? mockContent(it.def) : await loadContent(it.def.id);
    if (w === it.w && !root.hidden) render(it.def, c);
  }
  function close() {
    if (root.hidden) return;
    root.hidden = true; root.classList.remove('modal-open');
    if (game.started && document.getElementById('start')?.hidden && !document.body.classList.contains('touch') && !document.querySelector('.modal-open')) game.lock?.();
  }
  x.onclick = shut.onclick = close;
  root.addEventListener('pointerdown', (e) => { if (e.target === root) close(); });
  addEventListener('keydown', (e) => {
    if (!root.hidden) { e.stopPropagation(); if (e.code === 'Escape' || e.code === 'KeyR') close(); return; }
    if (e.code === 'KeyR' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat && game.started && !game.typing?.() && !document.querySelector('.modal-open')) open();
  }, true);
  return { open, close, get isOpen() { return !root.hidden; } };
}
