// r-passport (C10): a stamp for every site visited, every site finished and every vote attended. The room grants the
// facts (worker/room/inv.js `visit:<site>` on join, worker/room/calls.js `vote:<w>` after enough minutes digging a vote
// pile; `done:<w>` is the pile you helped finish, once a package grants it) and says so with
// `{ t:'stamp', kind:'visit', key, n }` / `{ t:'stamp', kind:'vote', w, k }`. A new stamp slides in as a slip; the
// whole book opens from the "Your progress" section of the menu, or by tapping a slip or the shift card.
// Plain DOM in #cards (shift.js host). No draw calls.
import './passport.css';
import { SITES, PILES } from '../../shared/piles.js';
import { cardsFor, el, keysWith, own, quiet } from './shift.js';

// OWNER: wording, and whether "finished" means the player helped finish a pile there (done:<w>, as written here).
const COPY = {
  title: 'PASSPORT',
  visited: 'VISITED',
  finished: 'DUG OUT',
  sealed: 'PERMIT PENDING',
  notYet: 'not yet',
  founder: 'DUG BEFORE THE REOPEN',   // OWNER: founder wording (BUILD-SPEC §5.4)
  votes: 'VOTES ATTENDED',
  noVotes: 'Dig a vote pile on the Capitol floor to stamp one here.',
  shifts: (n) => `${n} shift ${n === 1 ? 'stamp' : 'stamps'}`,
  sites: (a, b) => `${a} of ${b} sites`,
  solo: 'Practice mode stamps nothing. Dig online to fill it.',
  stampVisit: 'PASSPORT STAMPED',
  stampVote: 'VOTE ATTENDED',
  tapOpen: 'tap to open your passport',
  close: 'BACK TO WORK',
  button: 'passport',
  vote: (w) => `FLOOR VOTE ${w}`,
};

const siteName = (id) => SITES.find((s) => s.id === id)?.name || String(id).toUpperCase();

export function init(game) {
  if (quiet()) return {};
  const cards = cardsFor(game);
  const voteTitle = (w) => {
    const d = game.piles?.reg?.def?.(w);
    return (d?.prop?.title || d?.title || d?.name || COPY.vote(w)).toUpperCase();
  };

  // ---- the book
  function book() {
    const f = cards.facts, box = el('div', 'box passbook');
    box.append(el('h3', '', COPY.title));
    const sum = el('p', 'sum'), grid = el('div', 'pages');
    let seen = 0;
    for (const s of SITES) {
      const visited = (f[`visit:${s.id}`] || 0) > 0;
      const ws = PILES.filter((p) => p.site === s.id && !p.archived).map((p) => p.w);
      const dug = ws.some((w) => (f[`done:${w}`] || 0) > 0);
      const founder = s.hub && game.me?.founder;
      const state = game.piles?.reg?.siteState?.(s.id) || (s.hub ? 'open' : 'sealed');
      if (visited) seen++;
      const page = el('div', 'page' + (visited ? ' in' : '') + (s.hub ? ' hub' : ''));
      page.append(el('b', 'name', s.name), el('small', 'st', s.st || 'DC'));
      const marks = el('div', 'marks');
      if (visited) marks.append(el('i', 'mk visit', COPY.visited));
      if (dug) marks.append(el('i', 'mk dug', COPY.finished));
      if (founder) marks.append(el('i', 'mk founder', COPY.founder));
      if (!visited) marks.append(el('i', 'mk none', state === 'sealed' ? COPY.sealed : COPY.notYet));
      page.append(marks);
      grid.append(page);
    }
    const shifts = keysWith(f, 'shift:').length;
    sum.textContent = `${COPY.sites(seen, SITES.length)} · ${COPY.shifts(shifts)}`;
    box.append(sum, grid, el('h4', '', COPY.votes));
    const votes = keysWith(f, 'vote:').map((k) => k.slice(5));
    if (votes.length) { const ul = el('ul', 'votes'); for (const v of votes) ul.append(el('li', '', Number.isInteger(+v) ? voteTitle(+v) : v.toUpperCase())); box.append(ul); }
    else box.append(el('p', 'fine', COPY.noVotes));
    if (game.solo) box.append(el('p', 'fine', COPY.solo));
    box.append(el('button', 'go', COPY.close));
    return box;
  }
  function open() {
    if (cards.has('passbook')) return;
    cards.modal(book());
  }

  // ---- slips for a new stamp
  function slip(head, name, cls) {
    const box = el('div', 'box passslip ' + cls);
    box.append(el('h3', '', head), el('div', 'bigstamp', name), el('p', 'fine', COPY.tapOpen));
    cards.slip(box, { secs: 6, tap: open });
    if (game.started) game.plugins.audio?.play?.('thunk');
  }
  game.bus.on('msg', (m) => {
    if (!m || m.t !== 'stamp') return;
    if (m.kind === 'visit' && typeof m.key === 'string') { cards.merge(m.key, 1); slip(COPY.stampVisit, siteName(m.key.slice(6)), 'visit'); }
    else if (m.kind === 'vote' && Number.isInteger(m.w)) { cards.merge(typeof m.k === 'string' ? m.k : `vote:${m.w}`, 1); slip(COPY.stampVote, voteTitle(m.w), 'vote'); }
  });

  // ---- the way in: a line under "Your progress" on the menu
  const line = el('p', 'keys passline'), what = el('span'), btn = own(el('button', 'alt', COPY.button));
  btn.type = 'button'; btn.addEventListener('click', open);
  line.append(what, ' ', btn);
  const anchor = document.getElementById('record') || document.getElementById('codeline');
  anchor?.after(line);
  // Hidden until the server's facts (`me`) have come: before that a returning code would read "0 of 8 sites" (player
  // review, Wave 4). Any stamp counts as having them too.
  let known = false;
  const draw = () => {
    const f = cards.facts, v = SITES.filter((s) => f[`visit:${s.id}`] > 0).length;
    line.hidden = !known;
    what.textContent = `${COPY.sites(v, SITES.length)} · ${COPY.shifts(keysWith(f, 'shift:').length)}`;
  };
  for (const e of ['me', 'msg', 'online', 'start']) game.bus.on(e, (m) => { if (e === 'msg' && m?.t !== 'stamp') return; if (e === 'me' || e === 'msg') known = true; draw(); });
  draw();

  return { open, update(dt) { cards.tick(dt); } };
}
