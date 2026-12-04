// r-clockin, the shift card (C10). The room stamps a shift card on your first join of each UTC day, and again at
// midnight for anyone still digging (worker/room/inv.js `stamp`, `tick`); it says so with
// `{ t:'stamp', kind:'shift', key:'shift:<YYYY-MM-DD>', n, prize? }` just after the hi. This shows that card: a row of
// five slots, the new stamp thumped into its slot, and a small prize every five stamps. Stamps never expire.
//
// This file also holds the little card host that shift.js, passport.js and away.js share, in the `#cards` container
// (index.html): one card at a time. A "slip" slides in at the side and goes by itself (game time, never a wall-clock
// timer); a "modal" waits for its button. Slips wait while a modal is up. No three.js, no draw calls.
//
//   cardsFor(game)  ->  { slip(node, { secs, tap }), modal(node, { close }), facts, learn(inv), merge(k, n), tick(dt) }
//   facts: what this page knows of your inventory (hi.me.inv plus every stamp since), k -> n
import './shift.css';

export const STAMP_ROW = 5;   // must match worker/room/inv.js STAMP_PRIZE_EVERY
const SLIP_SECS = 7;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

// OWNER: the wording on the card, and what the five-stamp prize is (the room stores only the fact prize:shift<n>).
export const COPY = {
  title: 'SHIFT CARD',
  clocked: (n) => `SHIFT ${n} · CLOCKED IN`,
  toGo: (k) => `${k} more ${k === 1 ? 'stamp' : 'stamps'} to a prize`,
  prize: (n) => `${n} STAMPS: PRIZE EARNED`,
  fine: 'Stamps never expire. A missed day costs nothing.',
};

export const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
export const dayLabel = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); return m ? `${MONTHS[+m[2] - 1] || ''} ${+m[3]}` : ''; };
export const keysWith = (inv, prefix) => Object.keys(inv || {}).filter((k) => k.startsWith(prefix) && inv[k] > 0);
export const quiet = () => new URLSearchParams(location.search).has('capture');
// a press on a card is not the start of a dig, a look around or a walk (as update.js and the sound card do)
export const own = (node) => { for (const t of ['pointerdown', 'mousedown', 'touchstart']) node.addEventListener(t, (e) => e.stopPropagation(), { passive: true }); return node; };

let HOST = null;
export function cardsFor(game) {
  if (HOST && HOST.game === game) return HOST;
  const root = document.getElementById('cards') || document.body.appendChild(Object.assign(el('div'), { id: 'cards', hidden: true }));
  const queue = [];   // { kind:'slip'|'modal', node, secs, tap, close }
  let cur = null, lastT = -1;
  const facts = {};

  function next() {
    if (cur || !queue.length) { root.hidden = !cur; return; }
    // a modal jumps any waiting slips
    const i = queue.findIndex((c) => c.kind === 'modal');
    cur = queue.splice(i >= 0 ? i : 0, 1)[0];
    root.hidden = false;
    if (cur.kind === 'modal') {
      const veil = own(el('div', 'cardveil'));
      veil.setAttribute('role', 'dialog'); veil.setAttribute('aria-modal', 'true');
      veil.classList.add('modal-open');   // the core's word for "a panel is up"
      document.exitPointerLock?.(); game.touch?.clear?.();
      dispatchEvent(new Event('blur'));   // let go of held keys, so nobody walks or digs on behind the card
      veil.append(cur.node); cur.wrap = veil; root.append(veil);
      cur.node.querySelector('button.go')?.focus({ preventScroll: true });
    } else {
      const wrap = own(el('div', 'cardslip'));
      wrap.append(cur.node); cur.wrap = wrap; root.append(wrap);
      wrap.addEventListener('click', () => { const c = cur; done(); c?.tap?.(); });
    }
  }
  function done() {
    if (!cur) return;
    const c = cur; cur = null;
    c.wrap?.remove();
    if (c.kind === 'modal') {
      c.close?.();
      if (game.started && document.getElementById('start')?.hidden && !document.body.classList.contains('touch') && !document.querySelector('.modal-open')) game.lock?.();
    }
    next();
  }
  addEventListener('keydown', (e) => {
    if (cur?.kind !== 'modal' || (e.code !== 'Escape' && e.code !== 'Enter')) return;
    e.preventDefault(); e.stopPropagation(); done();
  }, { capture: true });

  HOST = {
    game, facts,
    get busy() { return !!cur; },
    get current() { return cur; },
    slip(node, o = {}) { queue.push({ kind: 'slip', node, secs: o.secs || SLIP_SECS, tap: o.tap }); next(); },
    modal(node, o = {}) {
      for (const b of node.querySelectorAll('button.go')) b.addEventListener('click', () => { if (cur?.node === node) done(); });
      queue.push({ kind: 'modal', node, close: o.close });
      // a slip on screen steps aside for it and comes back afterwards with the time it had left
      if (cur?.kind === 'slip') { const s = cur; cur = null; s.wrap?.remove(); queue.unshift(s); }
      next();
    },
    // is a card holding this kind of node up or waiting?
    has(cls) { return [cur, ...queue].some((c) => c?.node?.classList.contains(cls)); },
    dismiss: done,
    learn(inv) { if (inv && typeof inv === 'object') for (const k in inv) if (inv[k] > (facts[k] || 0)) facts[k] = inv[k]; },
    merge(k, n = 1) { if (typeof k === 'string' && n > (facts[k] || 0)) facts[k] = n; },
    // once per frame (any of the three plugins may call it; only the first call in a frame counts)
    tick(dt) {
      const t = game.time;
      if (t === lastT) return;
      lastT = t;
      if (cur?.kind === 'slip' && (cur.secs -= dt) <= 0) done();
    },
  };
  game.bus.on('me', ({ me }) => HOST.learn(me?.inv));
  if (game.me) HOST.learn(game.me.inv);
  return HOST;
}

export function init(game) {
  if (quiet()) return {};
  const cards = cardsFor(game);

  function card(m) {
    const n = Math.max(1, m.n | 0), inRow = ((n - 1) % STAMP_ROW) + 1;
    const days = keysWith(cards.facts, 'shift:').map((k) => k.slice(6)).sort();
    const row = days.slice(-inRow);
    while (row.length < inRow) row.unshift('');   // the room counted a stamp this page never saw: still a stamp
    const box = el('div', 'box shiftcard');
    box.append(el('h3', '', COPY.title));
    const slots = el('div', 'slots');
    for (let i = 0; i < STAMP_ROW; i++) {
      const s = el('span', 'slot');
      if (i < inRow) { s.classList.add('on'); s.append(el('b', '', dayLabel(row[i]) || '✓')); if (i === inRow - 1) s.classList.add('new'); }
      slots.append(s);
    }
    box.append(slots, el('p', 'clocked', COPY.clocked(n)));
    const prize = Array.isArray(m.prize) && m.prize.length;
    box.append(prize ? el('p', 'prize', COPY.prize(n - (n % STAMP_ROW))) : el('p', 'togo', COPY.toGo(STAMP_ROW - inRow)));
    box.append(el('p', 'fine', COPY.fine));
    return box;
  }

  function show(m) {
    cards.merge(m.key, 1);
    cards.slip(card(m), { secs: Array.isArray(m.prize) && m.prize.length ? 10 : 7, tap: () => game.plugins.passport?.open?.() });
    if (game.started) {
      game.plugins.audio?.play?.(Array.isArray(m.prize) && m.prize.length ? 'toolUp' : 'thunk');
      if (Array.isArray(m.prize) && m.prize.length) game.player?.avatar?.cheer?.(2);
    }
  }
  game.bus.on('msg', (m) => { if (m && m.t === 'stamp' && m.kind === 'shift' && typeof m.key === 'string') show(m); });

  return {
    show,
    // the stamps this page knows of
    get stamps() { return keysWith(cards.facts, 'shift:').length; },
    update(dt) { cards.tick(dt); },
  };
}
