// r-away, "While you were away" (C10). Back after TUNE.awayDays or more, the room sends hi.me.away =
// { since, news:[[at, kind, ref]], mul, until } (worker/room/inv.js): this shows what happened since `since` and starts
// the boost: your first hour back counts `mul` times (TUNE.awayMul). A reconnect within that hour sends
// { since:null, news:[], mul, until }: no card again, only the timer. The timer is a chip in the "you" corner
// (#bottom), counting down to `until`.
// In practice mode (?solo) there is no room: a save on this device last seen awayDays ago gets a plain welcome back.
// Plain DOM. No draw calls.
import './away.css';
import { SITES, PILES } from '../../shared/piles.js';
import { ST } from '../../shared/proto.js';
import { TUNE } from '../../shared/tune.js';
import { CFG } from '../../shared/config.js';
import { cardsFor, el, quiet } from './shift.js';

const DAY = 86400000;
const MAX_LINES = 8;
const siteName = (id) => SITES.find((s) => s.id === id)?.name || String(id || '').toUpperCase();
const pileName = (id) => PILES.find((p) => p.id === id)?.name || String(id || '').toUpperCase();
const lobbyName = (id) => CFG.lobbies?.find?.((l) => l.id === id)?.name || String(id || '').toUpperCase();
const cubic = (v) => `${Math.round(v).toLocaleString()} m³`;

// OWNER: all wording here, and the away threshold (TUNE.awayDays, 7) that decides when the card shows.
export const COPY = {
  title: 'WHILE YOU WERE AWAY',
  gone: (d) => `You were gone ${d} ${d === 1 ? 'day' : 'days'}.`,
  quiet: 'Nothing big came through the site office. The piles are still there.',
  boost: (m, min = TUNE.awayMin) => `YOUR FIRST ${min === 60 ? 'HOUR' : min % 60 === 0 ? `${min / 60} HOURS` : `${Math.round(min)} MINUTES`} BACK DIGS ${m}×`,   // min: TUNE.awayMin, tunable live
  chip: (m, t) => `${m}× DIGGING · ${t}`,
  go: 'BACK TO WORK',
  solo: 'Welcome back. The piles are still there.',
  more: (n) => `and ${n} more`,
  bombs: (n) => `${n} dirt ${n === 1 ? 'bomb' : 'bombs'} dropped`,
};

// One news row [at, kind, ref] as a line, or null for rows a player would not care about.
export function lineOf([, kind, ref], game) {
  const r = String(ref ?? ''), [a, b] = r.split(':');
  const vote = (w) => { const d = game?.piles?.reg?.def?.(+w); return (d?.prop?.title || d?.title || `A floor vote`); };
  switch (kind) {
    case 'v2': return 'The dig reopened, with new piles across the country.';
    case 'site': return b === 'open' ? `${siteName(a)} opened.` : b === 'resting' ? `${siteName(a)} is resting.` : b === 'closed' ? `${siteName(a)} closed.` : null;
    case 'open': return `${pileName(r)}'s pile opened.`;
    case 'st': {
      const st = +b, n = pileName(a);
      return st === ST.dug ? `${n} was dug out.` : st === ST.out ? `${n} is out.` : st === ST.in ? `${n} is in.` : st === ST.final ? `${n}'s last layer is waiting for the primary.` : null;
    }
    case 'changed': return `${pileName(r)}'s pile was cut in half.`;
    case 'delivery': return `A delivery of ${cubic(+b || 0)} landed on ${pileName(a)}.`;
    case 'missed': return `${cubic(+b || 0)} more landed on ${pileName(a)} for a missed layer.`;
    case 'event': return b === 'open' ? `${vote(a)}: the vote pile opened.` : b === 'won' ? `${vote(a)}: won.` : b === 'lost' ? `${vote(a)}: lost.` : b === 'ducked' ? `${vote(a)}: they ducked the vote.` : null;
    case 'convoy': return b === 'arrived' ? `The convoy reached ${siteName(a)}.` : b === 'parked' ? `The convoy is parked at ${siteName(a)}, waiting for a free site.` : null;
    case 'season': return b === 'over' ? `Season ${a} ended.` : null;
    case 'openMax': return `${r} sites can be open at once now.`;
    case 'bomb': return `${lobbyName(b)} bombed ${pileName(a)}'s pile.`;
    default: return null;
  }
}
// The digest: newest first, dirt bombs folded into one line, at most MAX_LINES.
export function digest(news, game) {
  const rows = (Array.isArray(news) ? news : []).filter((x) => Array.isArray(x)).slice().sort((p, q) => q[0] - p[0]);
  const out = [], seen = new Set();
  let bombs = 0;
  for (const x of rows) {
    if (x[1] === 'bomb') { bombs++; continue; }
    const t = lineOf(x, game);
    if (t && !seen.has(t)) { seen.add(t); out.push(t); }
  }
  if (bombs) out.push(COPY.bombs(bombs));
  return out;
}
const clock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)), m = Math.floor(s / 60); return `${m}:${String(s % 60).padStart(2, '0')}`; };

export function init(game) {
  if (quiet()) return {};
  const cards = cardsFor(game);
  let end = 0, mul = 1, shownFor = null, chip = null, chipText = '', timer = null;

  // The chip rides at the top of the here-card stack (C6's #here: a column anchored at its bottom, so it grows upward and
  // moves nothing); with no here-card showing, above the top right corner of "you" (#bottom).
  function ensureChip() {
    if (!chip) { chip = el('div'); chip.id = 'boostchip'; chip.hidden = true; }
    const here = document.getElementById('here'), home = here && !here.hidden ? here : document.getElementById('bottom') || document.getElementById('hud');
    if (home && chip.parentElement !== home) { if (home === here) home.prepend(chip); else home.append(chip); }
    return chip;
  }
  function paint() {
    const left = end - Date.now(), c = ensureChip();
    if (left <= 0) { if (!c.hidden) { c.hidden = true; end = 0; } if (timer) timer.textContent = clock(0); return; }
    const t = COPY.chip(mul, clock(left));
    if (t !== chipText) { chipText = t; c.textContent = t; }
    c.hidden = false;
    if (timer) timer.textContent = clock(left);
  }
  // the boost: `until` is the room's clock; count from what is left of it now, never more than the full hour
  function boost(a) {
    if (!(a?.until > 0) || !(a.mul > 1)) return;
    const left = Math.min(a.until - Date.now(), TUNE.awayMin * 60000);
    if (left <= 0) return;
    end = Date.now() + left; mul = a.mul;
    paint();
  }

  function card({ since, news, mul: m, until }) {
    const box = el('div', 'box awaycard');
    box.append(el('h3', '', COPY.title));
    const days = Math.max(1, Math.floor((Date.now() - since) / DAY));
    box.append(el('p', 'gone', COPY.gone(days)));
    const lines = digest(news, game);
    if (lines.length) {
      const ul = el('ul', 'news');
      for (const t of lines.slice(0, MAX_LINES)) ul.append(el('li', '', t));
      if (lines.length > MAX_LINES) ul.append(el('li', 'more', COPY.more(lines.length - MAX_LINES)));
      box.append(ul);
    } else box.append(el('p', 'news', COPY.quiet));
    if (m > 1 && until > Date.now()) {
      const b = el('div', 'boost');
      timer = el('b', 'timer');
      b.append(el('span', '', COPY.boost(m)), timer);
      box.append(b);
    }
    box.append(el('button', 'go', COPY.go));
    return box;
  }

  game.bus.on('me', ({ me }) => {
    const a = me?.away;
    if (!a || typeof a !== 'object') return;
    boost(a);
    // the card once per absence (a reconnect inside the hour sends since:null and gets the timer only)
    if (Number.isFinite(a.since) && a.since > 0 && shownFor !== a.since) {
      shownFor = a.since;
      cards.modal(card(a), { close: () => { timer = null; } });
      paint();
    }
  });

  // practice mode: no room to ask, so the save on this device decides
  if (game.solo && game.lastVisit?.seen && Date.now() - game.lastVisit.seen >= TUNE.awayDays * DAY) {
    const since = game.lastVisit.seen;
    const show = () => {
      const box = el('div', 'box awaycard');
      box.append(el('h3', '', COPY.title), el('p', 'gone', COPY.gone(Math.floor((Date.now() - since) / DAY))), el('p', 'news', COPY.solo), el('button', 'go', COPY.go));
      cards.modal(box);
    };
    if (game.started) show(); else game.bus.on('start', show);
  }

  let acc = 0;
  return {
    get boost() { return end > Date.now() ? { mul, left: end - Date.now() } : null; },
    update(dt) { cards.tick(dt); if (end && (acc += dt) >= 0.25) { acc = 0; paint(); } },
  };
}
