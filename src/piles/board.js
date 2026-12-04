// Pile boards (C6; BUILD-SPEC §3 C6, cards s-receipts, p-delivery, k-layers, k-board, w-plates).
//
// One board per pile: how far it is dug, what state it is in (digging ahead, resting, the final layer), the layer it
// is on and when that is due, the next delivery (date and size), the primary, the money it was sized by, the ways out,
// and for vote piles the vote, its clock and the call outcomes. Every line carries where it comes from: a link to the
// published source, or GAME for numbers the game itself keeps. A "STATE AGAINST STATE" table shows the per-state
// totals once the server sends them (`m.states`, S8/S2; R1.1).
//
// The top half (lines, dates, states) is pure so node scripts can run it; the Board class at the bottom is the DOM.
// Content (facts, receipts, primary text) is the stamped build in public/content/people/<id>.json (K1): drafts are
// never in it, so they never show. `?solo&mockboard` (or `&mockboard` on the dev server) fills every board with
// obviously fake lines instead, for 7 senators and 2 vote piles, so the layout can be checked.
import { ST } from '../../shared/proto.js';
import { modalFocus } from '../focus.js';
import { PILES, pileByW, siteById, EVENT_W0 } from '../../shared/piles.js';
import { CFG } from '../../shared/config.js';
import { personDef } from './mock.js';
import { TUNE } from '../../shared/tune.js';

// how fast a pile that is digging ahead goes, in words: tune.js aheadMul (0.25 -> 'A QUARTER', 1/3 -> 'A THIRD', else 'NN%')
export const aheadPace = (m = TUNE.aheadMul) => (Math.abs(m - 0.25) < 1e-9 ? 'A QUARTER' : Math.abs(m - 1 / 3) < 1e-9 ? 'A THIRD' : Math.abs(m - 0.5) < 1e-9 ? 'HALF' : `${Math.round(m * 100)}%`);

// ====================================================================================================================
// EVERY WORD ON THE BOARDS. OWNER: all of this wording is a placeholder for Jonathan to rewrite.
// ====================================================================================================================
export const COPY = {
  game: 'GAME',                         // the source tag for numbers the game keeps itself
  gameRule: 'GAME RULE',
  fecDates: 'FEC FILING DATES',         // OWNER: the filing calendar is unconfirmed (BUILD-SPEC §5.6)
  fecDatesUrl: 'https://www.fec.gov/help-candidates-and-committees/dates-and-deadlines/',
  fec: 'FEC',
  stateRule: 'STATE RULE (INFERRED)',
  asOf: 'AS OF',
  pile: 'THE PILE', ways: 'WAYS OUT', vote: 'THE VOTE', elsewhere: 'OTHER PILES', states: 'STATE AGAINST STATE',
  dug: (pct) => `${pct} DUG`,
  wholeDug: (pct) => `WHOLE PILE: ${pct} DUG`,
  diggers: (n) => `${n.toLocaleString('en-US')} DIGGING RIGHT NOW`,
  // Every line that names the person on the pile uses the name from the registry (def.name), never a pronoun.
  st: {
    open: 'OPEN: DIG',
    ahead: () => `DIGGING AHEAD: THIS LAYER IS DONE EARLY, SO EVERY BITE NOW GOES INTO THE NEXT ONE, AT ${aheadPace()} OF THE PACE`,
    rest: (d) => `LAYER DONE. RESTING UNTIL ${d}, WHEN THE NEXT LAYER OPENS`,
    final: (d) => `FINAL LAYER: THE LAST OF IT CANNOT COME OFF BEFORE THE PRIMARY (${d})`,
    closed: 'PERMIT PENDING: THIS SITE IS NOT OPEN YET',
    dug: 'DUG OUT', buried: 'BURIED', lost: (name, event) => (event ? 'LOST: THE VOTE WENT THE OTHER WAY' : `TOO LATE: ${name} IS IN`),
    out: (name) => `${name} IS OUT IN REAL LIFE: SUPERCHARGED TOOLS, FINISH IT`,
    changed: 'CHANGED: THE PILE WAS HALVED (SEE THE NOTE)', scheduled: 'SCHEDULED', won: 'WON', ducked: 'DUCKED: THE VOTE NEVER CAME',
  },
  layer: (k, n, p, d) => `LAYER ${k} OF ${n}: ${p} OF IT DUG · DUE ${d}`,
  elsewhereLayer: (name, k, n, p, whole) => `${name}: LAYER ${k}/${n} ${p} · WHOLE PILE ${whole}`,
  delivery: (d, v) => `NEXT DELIVERY ${d}: ${v} OF DIRT DROPPED BACK ON`,
  deliveryWhy: 'SIZED FROM ONE QUARTER OF BIG MONEY',
  deliveriesLeft: (n) => `THEN ${n} MORE BEFORE THE PRIMARY`,
  noDelivery: 'NO MORE DELIVERIES BEFORE THE PRIMARY',
  primary: (d, inferred) => `PRIMARY ${d}${inferred ? ' (EXPECTED)' : ''}`,
  money: (w, usd) => `BIG MONEY ${w}: $${usd.toLocaleString('en-US')}`,
  lobbies: (names) => `LOBBIES DUG IN HERE: ${names}`,
  note: (t) => `NOTE: ${t}`,
  closes: (d) => `VOTE CLOSES ${d}`,
  dirDig: 'DIG IT AWAY TO WIN', dirBury: 'HEAP IT ON TO WIN (THIS ONE IS BURIED, NOT DUG)',
  calls: (a) => `CALLS LOGGED: ${a[2]} SPOKE TO SOMEONE · ${a[1]} LEFT A MESSAGE · ${a[0]} NO ANSWER`,
  song: (t) => `SONG: ${t}`,
  receipts: (n) => (n ? `RECEIPTS (${n})` : 'RECEIPTS'),
  noReceipts: 'NO RECEIPTS ON THIS BOARD YET: EVERY LINE WAITS FOR A SOURCE CHECK',
  loading: 'loading...',
  close: 'close', prev: '<', next: '>',
  mock: 'MOCK CONTENT: NOT REAL',
  stateRow: (st, m3) => `${st}: ${m3}`,
  statesSrc: 'GAME: LIFETIME m³ BY HOME STATE',
};

const DAY = 86400e3;

// ---- formatting
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
// A date as the Capitol's calendar has it (US Eastern): "31 JAN 2027". Short: "31 JAN".
export function fmtDay(ms, short = false) {
  if (!Number.isFinite(ms) || ms <= 0) return '?';
  const p = {}; for (const x of new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date(ms))) p[x.type] = x.value;
  return `${+p.day} ${MONTHS[+p.month - 1]}${short ? '' : ' ' + p.year}`;
}
export const fmtM3 = (v) => `${Math.round(Math.max(0, v)).toLocaleString('en-US')} m³`;
export const fmtPct = (p) => `${(Math.max(0, Math.min(1, p)) * 100).toFixed(p >= 0.1 ? 1 : 2)}%`;
// The whole pile as a small secondary figure (p = 0..1 of done): enough decimals to see it move over a day, not so many
// that it reads as noise. 0.048%, 3.21%, 51.6%.
export const fmtWhole = (p) => { const v = Math.max(0, Math.min(1, p)) * 100; return `${v.toFixed(v >= 10 ? 1 : v >= 1 ? 2 : 3)}%`; };
// The current layer (f = 0..1 of it): the big number. Four decimals under 1%, so one person's bites still tick it
// over at the start of a layer (a layer is about an eighth of the pile, and quota pacing takes a thousandth of a bite
// off the pile itself), fewer as it fills: 0.0012%, 4.217%, 42.17%.
export const fmtLayer = (f) => { const v = Math.max(0, Math.min(1, f)) * 100; return v >= 100 ? '100%' : `${v.toFixed(v >= 10 ? 2 : v >= 1 ? 3 : 4)}%`; };
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return String(u || ''); } };
// A source: { label, url? }. A content src list (urls) becomes one per url.
export const srcOf = (urls) => (Array.isArray(urls) ? urls : [urls]).filter(Boolean).map((u) => (typeof u === 'string' ? { label: host(u), url: u } : { label: u.label || host(u.url), url: u.url }));
const GAME = [{ label: COPY.game }];

// ---- a pile's state, from its def and the World's row (proto.js PL as registry.js rowOf)
// Digging ahead (S3b): a quota pile whose current layer is already met is dug on into the next layer at
// TUNE.aheadMul of the pace. The World keeps it at st 1 (open) with the layer at 100%; the rate factor itself is not on
// the wire, but "open, and this layer already done" is exactly that branch of shared/pace.js tickLayered.
export function isAhead(row, def) {
  if (!row || row.st !== ST.open) return false;
  if (def && (def.mode === 'deadline' || def.kind === 'event')) return false;
  const n = def?.layers?.length;
  if (n && (row.k | 0) >= n - 1) return false;
  return Number.isFinite(row.layerProg1e5) && row.layerProg1e5 >= 1e5;
}

// One word for what a pile is doing: open, ahead, rest, final, closed, dug, lost, out, changed, scheduled, won, ducked.
// States whose pile is still being dug at a live site: only these get layer and delivery lines.
export const LIVE = new Set(['open', 'ahead', 'rest', 'final']);
// An item from the built content (tools/content/build.mjs) is shown when it is there, has text and is not a draft.
// The build strips `ok` from stamped items and leaves unstamped ones out (or marks them draft in a draft build).
export const shown = (x) => !!(x && !x.draft && x.text);

export function stateOf(def, row) {
  const st = Number.isInteger(row?.st) ? row.st : def?.st;
  switch (st) {
    case ST.open: return isAhead(row, def) ? 'ahead' : 'open';
    case ST.rest: return 'rest';
    case ST.final: return 'final';
    case ST.dug: return def?.dir === 'bury' ? 'buried' : 'dug';
    case ST.won: return 'won';
    case ST.in: case ST.lost: return 'lost';
    case ST.ducked: return 'ducked';
    case ST.out: return 'out';
    case ST.changed: return 'changed';
    case ST.scheduled: return 'scheduled';
    default: return 'closed';
  }
}

// The layer in force: k (0-based), how many, its due date, how much of it is dug (0..1).
export function layerOf(def, row, now = Date.now()) {
  const L = def?.layers || [];
  if (!L.length) return null;
  const k = Number.isInteger(row?.k) ? Math.min(row.k, L.length - 1) : Math.max(0, L.findIndex(([t]) => t > now));
  const due = row?.dueMs || L[k][0];
  const lp = Number.isFinite(row?.layerProg1e5) ? row.layerProg1e5 / 1e5 : 0;
  return { k, n: L.length, due, prog: lp, final: k === L.length - 1 };
}

// The layer a person pile is being dug through, for the big number and bar (placard, sign, board, strip): layerOf, but
// with `prog` worked out from `whole` (the pile's progress as this page has it, g.progress units, so your own bites show
// before the server's row comes back) where that is given. While a pile digs ahead, the layer it is digging into.
// null for piles without layers (vote piles, the Capitol's deadline piles): those keep whole-pile progress.
export function layerNow(def, row, whole, now = Date.now()) {
  if (!def || def.kind === 'event' || def.mode === 'deadline') return null;
  const L = layerOf(def, row, now);
  if (!L) return null;
  const lay = def.layers, span = (k) => [k > 0 ? lay[k - 1][1] : 0, lay[k][1]];
  // never below the server's own figure for the layer (the atlas and strip show that one): the page's copy of the field
  // can lag it, and one layer must not read two numbers (player review, Wave 4)
  if (Number.isFinite(whole)) { const [a, b] = span(L.k); if (b > a) L.prog = Math.max(L.prog, Math.max(0, Math.min(1, (whole - a) / (b - a)))); }
  if (L.prog >= 1 && !L.final && stateOf(def, row) === 'ahead') {
    const k = L.k + 1, [a, b] = span(k);
    return { k, n: L.n, due: lay[k][0], prog: Number.isFinite(whole) && b > a ? Math.max(0, Math.min(1, (whole - a) / (b - a))) : 0, final: k === L.n - 1, ahead: true };
  }
  return L;
}

// The next delivery still to come ([dueMs, m3]) and how many more after it.
export function nextDelivery(def, now = Date.now()) {
  const d = (def?.deliveries || []).filter(([t]) => t > now).sort((a, b) => a[0] - b[0]);
  return d.length ? { at: d[0][0], vol: d[0][1], more: d.length - 1 } : null;
}

// The lines of one board: [{ h }] headings and [{ text, src:[{label,url}], cls? }] lines. Pure.
//   v: { def, row, ev (the `ev` row of a vote pile), content (people json or null), now, prog (0..1, the pile's
//        progress as this page counts it), elsewhere: [[name, prog, state]], states: [[st, m3]] }
export function boardLines(v) {
  const { def, row, ev, content: c, now = Date.now() } = v, out = [];
  if (!def) return out;
  const state = stateOf(def, row), event = def.kind === 'event' || def.w >= EVENT_W0;
  const prog = Number.isFinite(v.prog) ? v.prog : Number.isFinite(row?.prog1e5) ? row.prog1e5 / 1e5 : 0;
  const L = layerOf(def, row, now), primaryMs = Date.parse(def.primary) || 0;
  const line = (text, src = GAME, cls) => out.push({ text, src, ...(cls ? { cls } : {}) });
  if (event) {
    out.push({ h: COPY.vote });
    line(ev?.title || def.prop?.title || def.name, srcOf((ev?.src || []).filter((s) => s && s.url)).length ? srcOf(ev.src.filter((s) => s && s.url)) : GAME);
  } else out.push({ h: COPY.pile });
  // A person pile at a live site leads with the layer it is on (that is the number that moves); the whole pile follows,
  // smaller. Vote piles and finished or sealed piles lead with the whole.
  const LN = !event && LIVE.has(state) ? layerNow(def, row, Number.isFinite(v.prog) ? v.prog : undefined, now) : null;
  const crowd = row?.dg > 0 ? ' · ' + COPY.diggers(row.dg) : '';
  if (LN) {
    line(COPY.layer(LN.k + 1, LN.n, fmtLayer(LN.prog), fmtDay(LN.due)), [{ label: COPY.fecDates, url: COPY.fecDatesUrl }], 'layer');
    line(COPY.wholeDug(fmtWhole(prog / CFG.dirt.doneAt)) + crowd);
  } else line(COPY.dug(event ? fmtPct(prog / CFG.dirt.doneAt) : fmtWhole(prog / CFG.dirt.doneAt)) + crowd);
  const S = COPY.st[state];
  if (state === 'rest') line(S(fmtDay(L?.due || row?.dueMs)), GAME, 'rest');
  else if (state === 'final') line(S(fmtDay(primaryMs || row?.dueMs)), GAME, 'final');
  else if (S && state !== 'open') line(typeof S === 'function' ? S(def.name, event) : S, GAME, state);
  if (event) {
    const dl = row?.deadlineMs || ev?.deadline || def.deadline;
    if (dl) line(COPY.closes(fmtDay(dl) + ' ' + new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(new Date(dl)) + ' ET'));
    line(def.dir === 'bury' ? COPY.dirBury : COPY.dirDig, [{ label: COPY.gameRule }]);
    const co = ev?.co || row?.co;
    if (Array.isArray(co) && co.length === 3) line(COPY.calls(co.map((n) => (n | 0).toLocaleString('en-US'))));
    if (def.song?.title || ev?.song?.title) { const s = def.song || ev.song; line(COPY.song(s.title), s.url ? srcOf([s.url]) : GAME); }
  } else {
    // The World only delivers to piles at live sites (worker/world/calendar.js): no date or size for a sealed or
    // finished pile, since that load will not come.
    const nd = LIVE.has(state) ? nextDelivery(def, now) : null;
    if (nd) {
      line(COPY.delivery(fmtDay(nd.at), fmtM3(nd.vol)), [{ label: COPY.fecDates, url: COPY.fecDatesUrl }, { label: COPY.deliveryWhy }], 'delivery');
      line(nd.more ? COPY.deliveriesLeft(nd.more) : COPY.noDelivery, [{ label: COPY.gameRule }]);
    } else if (def.money && LIVE.has(state)) line(COPY.noDelivery, [{ label: COPY.gameRule }], 'delivery');
    if (primaryMs) {
      const p = c?.primary, src = p?.src?.length ? srcOf(p.src) : [{ label: COPY.stateRule }];
      line(COPY.primary(fmtDay(primaryMs), p ? p.inferred !== false : true), src);
    }
    if (def.money?.usd > 0) {
      const r = (c?.receipts || []).find((x) => x.k === 'money' && x.src?.length);
      line(COPY.money(def.money.window || '', def.money.usd), r ? srcOf(r.src) : [{ label: `${COPY.fec}, ${COPY.asOf} ${def.money.asOf || '?'}` }]);
    }
    const lob = (def.lobbies || []).map((id) => CFG.lobbies.find((l) => l.id === id)?.name).filter(Boolean);
    // OWNER: which lobbies sit on which pile is the game's pick; the receipts board carries the evidence
    if (lob.length) line(COPY.lobbies(lob.join(', ')), [{ label: COPY.gameRule }]);
  }
  if (def.note || ev?.note) line(COPY.note(def.note || ev.note), [{ label: `${COPY.game}, ${fmtDay(now)}` }], 'note');
  const ways = (c?.waysOut || []).filter(shown);
  if (ways.length) { out.push({ h: COPY.ways }); for (const w of ways) line(w.text, w.src?.length ? srcOf(w.src) : [{ label: COPY.gameRule }]); }
  if (v.elsewhere?.length) {
    out.push({ h: COPY.elsewhere });
    for (const [name, p, st, lay] of v.elsewhere) line((lay ? COPY.elsewhereLayer(name, lay.k + 1, lay.n, fmtLayer(lay.prog), fmtWhole(p / CFG.dirt.doneAt)) : `${name}: ${fmtWhole(p / CFG.dirt.doneAt)}`) + (st && st !== 'open' ? ' · ' + st.toUpperCase() : ''));
  }
  if (v.states?.length) {
    out.push({ h: COPY.states });
    [...v.states].sort((a, b) => b[1] - a[1]).slice(0, 10).forEach(([st, m3], i) => line(`${i + 1}. ${COPY.stateRow(st, fmtM3(m3))}`, [{ label: COPY.statesSrc }]));
  }
  return out;
}

// How many receipt lines a person has (the board's RECEIPTS button): the same rule as the receipts panel, an item
// in the built file, not a draft, with text and at least one source.
export const receiptCount = (c) => (c ? [...(c.facts || []), ...(c.receipts || []), ...(c.caucus ? [{ ...c.caucus, text: c.caucus.text || c.caucus.said }] : [])].filter((x) => shown(x) && srcOf(x.src || []).length).length : 0);

// ---- mock content (?mockboard): plainly fake, so nobody mistakes it for a claim about anyone
export function mockContent(def) {
  const u = (n) => `https://example.org/mock/${def.id}/${n}`;
  return {
    id: def.id, name: def.name, mock: true, primary: { date: def.primary?.slice(0, 10), inferred: true, src: [u('primary')] },
    facts: [{ k: 'status', text: `MOCK FACT ABOUT ${def.name}: A LINE OF ABOUT THIS LENGTH.`, src: [u('fact')], asOf: '2026-12-02' }],
    receipts: [
      { k: 'money', usd: def.money?.usd, window: def.money?.window, text: `MOCK MONEY LINE FOR ${def.name}.`, src: [u('money')], asOf: '2026-12-02' },
      { k: 'vote', text: 'MOCK VOTE RECEIPT: A LONGER LINE, TO SEE HOW TWO OR THREE ROWS OF TEXT WRAP ON A PHONE AT 375 PIXELS ACROSS.', src: [u('vote'), u('vote-2')], at: '2026-01-01' },
    ],
    waysOut: [{ k: 'retire', text: 'MOCK WAY OUT: ANNOUNCE A RETIREMENT.' }, { k: 'primary', text: 'MOCK WAY OUT: LOSE THE PRIMARY.' }],
    caucus: null,
  };
}

// Defs and rows for every pile, made up (?mockboard): the 7 senators as their sites would open 20 days ago, with a mix
// of states (one digging ahead, one resting, Brown sealed), and two vote piles at the Capitol.
export function mockPiles(now = Date.now()) {
  const out = [];
  const pick = { 'schumer-ny': [ST.open, 0, 41e3], 'fetterman-pa': [ST.open, 0, 1e5], 'cortezmasto-nv': [ST.rest, 0, 1e5], 'kelly-az': [ST.final, 99, 99e3], 'blumenthal-ct': [ST.open, 1, 12e3], 'schatz-hi': [ST.dug, 2, 1e5] };
  for (const rec of PILES.filter((p) => !p.legacy)) {
    const def = personDef(rec, now, now - 20 * DAY), [st, k, lp] = pick[rec.id] || [ST.sealed, 0, 0];
    def.st = st;
    const L = def.layers, kk = Math.min(k, L.length - 1), from = kk ? L[kk - 1][1] : 0, to = L[kk]?.[1] ?? CFG.dirt.doneAt;
    const prog = st === ST.dug ? CFG.dirt.doneAt : from + (to - from) * lp / 1e5;
    out.push({ def, row: { w: def.w, st, mul0: 0, q: 0, au: 0, dg: st === ST.sealed ? 0 : 3 + def.w * 7, k: kk, dueMs: L[kk]?.[0] || 0, prog1e5: Math.round(prog * 1e5), layerProg1e5: lp, deadlineMs: 0, prog } });
  }
  const ev = (w, slot, title, prop, dir, hrs, co) => {
    const site = siteById.get('capitol'), s = site.slots[slot];
    const def = { id: `ev-${w}`, w, kind: 'event', site: 'capitol', slot, chamber: s.chamber, name: title, title: prop.toUpperCase(), x: s.x, z: s.z, facing: 0, prop: { id: prop, title }, dir, mode: 'deadline', st: ST.open, deadline: now + hrs * 3600e3, layers: [], deliveries: [], lobbies: [], note: '', song: { title: 'MOCK SONG TITLE', url: 'https://example.org/mock/song' } };
    return { def, row: { w, st: ST.open, mul0: 1, q: 0, au: 1, dg: 40, k: 0, dueMs: def.deadline, prog1e5: 31000, layerProg1e5: 0, deadlineMs: def.deadline, prog: 0.31 },
      ev: { w, title, prop, dir, deadline: def.deadline, co, src: [{ url: 'https://example.org/mock/bill', label: 'example.org (mock)' }], song: def.song, note: '' } };
  };
  out.push(ev(EVENT_W0, 0, 'MOCK VOTE ONE: A BILL WITH A LONG TITLE', 'bill', 'dig', 30, [12, 30, 7]));
  out.push(ev(EVENT_W0 + 1, 1, 'MOCK VOTE TWO: A NOMINEE', 'chair', 'bury', 5, [3, 4, 1]));
  return out;
}
export const MOCK_STATES = [['PA', 412000], ['NY', 388000], ['CA', 351000], ['TX', 120500], ['OH', 98000], ['NV', 76000], ['AZ', 54000], ['CT', 22000], ['HI', 9100], ['VT', 4000], ['WY', 12]];

// ---- content: the stamped build, public/content/people/<id>.json (K1). null when there is none (event piles, or a
// legacy pile without a file).
const contentCache = new Map();
const ALIAS = { 'chuck-capitol': 'schumer-ny' };   // Chuck's archived Capitol pile is Schumer's file (as giants.js)
export function loadContent(id, mock) {
  if (!id || String(id).startsWith('ev-')) return Promise.resolve(null);
  id = ALIAS[id] || id;
  if (!contentCache.has(id)) {
    const base = typeof document !== 'undefined' ? new URL('.', document.baseURI).pathname : '/';
    contentCache.set(id, mock ? Promise.resolve(null) : fetch(`${base}content/people/${encodeURIComponent(id)}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  }
  return contentCache.get(id);
}

// ==================================================================================================================
// The DOM: #board (index.html). Opened from the here-card's BOARD button, a placard, or N on a keyboard (B is the bus).
// ==================================================================================================================
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

export function sourcesEl(src) {
  const c = el('cite');
  (src || GAME).forEach((s, i) => {
    if (i) c.append(' · ');
    if (s.url && /^https:\/\//.test(s.url)) { const a = el('a', '', s.label || host(s.url)); a.href = s.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; c.append(a); } else c.append(el('span', '', s.label));
  });
  return c;
}

export class Board {
  constructor(game) {
    this.game = game; this.w = null; this.evs = new Map(); this.states = null; this.t = 0;
    const q = new URLSearchParams(location.search);
    this.mock = q.has('mockboard') && (game.solo || !!import.meta.env?.DEV);
    this.mocks = this.mock ? new Map(mockPiles().map((m) => [m.def.w, m])) : new Map();
    const root = this.root = document.getElementById('board') || document.body.appendChild(Object.assign(el('div'), { id: 'board', hidden: true }));
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'pile board');
    root.replaceChildren();
    const box = this.box = el('div', 'box'), head = this.head = el('header'), body = this.body = el('div', 'lines'), foot = el('div', 'foot');
    const x = el('button', 'alt x', 'X'); x.setAttribute('aria-label', COPY.close); x.onclick = () => this.close();
    this.focus = modalFocus(root, () => x);
    this.prevBtn = el('button', 'alt', COPY.prev); this.nextBtn = el('button', 'alt', COPY.next);
    this.prevBtn.setAttribute('aria-label', 'previous pile'); this.nextBtn.setAttribute('aria-label', 'next pile');
    this.prevBtn.onclick = () => this.step(-1); this.nextBtn.onclick = () => this.step(1);
    this.recBtn = el('button', 'rec', COPY.receipts(0));
    this.recBtn.onclick = () => { const w = this.w; this.game.plugins.receipts?.open?.(w); };
    const shut = el('button', 'alt', COPY.close); shut.onclick = () => this.close();
    foot.append(this.prevBtn, this.nextBtn, this.recBtn, shut);
    box.append(x, head, body, foot); root.append(box);
    root.addEventListener('pointerdown', (e) => { if (e.target === root) this.close(); });
    // what the World says about the vote piles (the `ev` rows on `w`) and the per-state totals (on `m`, when sent)
    game.bus.on('msg', (m) => { if (m && m.t === 'w' && Array.isArray(m.ev)) { this.evs.clear(); for (const e of m.ev) if (e && Number.isInteger(e.w)) this.evs.set(e.w, e); } });
    game.bus.on('sites', (m) => { if (Array.isArray(m?.states)) this.states = m.states; });
    addEventListener('keydown', (e) => {
      if (game.plugins.receipts?.isOpen) return;   // the receipts board on top takes the keys
      if (!this.root.hidden) { e.stopPropagation(); if (e.code === 'Escape' || e.code === 'KeyN') this.close(); else if (e.code === 'ArrowLeft') this.step(-1); else if (e.code === 'ArrowRight') this.step(1); return; }
      if (e.code === 'KeyN' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat && game.started && !game.typing?.() && !document.querySelector('.modal-open')) this.open();
    }, true);
  }
  get isOpen() { return !this.root.hidden; }

  // Every pile a board can show, in order: this site's, then the other open sites' (their World rows), then (mock)
  // every made-up one. [{ w, def, row, ev, prog }]
  list() {
    const g = this.game, P = g.piles, out = [], seen = new Set();
    for (const p of P?.list || []) { seen.add(p.w); out.push({ w: p.w, def: p.def, row: P.reg.row(p.w), ev: this.evs.get(p.w), prog: p.field?.progress, here: true }); }
    for (const a of P?.reg.siteRows || []) {
      const w = a?.[0], rec = pileByW.get(w);
      if (seen.has(w) || !rec || rec.legacy) continue;
      seen.add(w); out.push({ w, def: this.remoteDef(rec), row: rowObj(a) });
    }
    for (const m of this.mocks.values()) if (!seen.has(m.def.w)) { seen.add(m.def.w); out.push({ w: m.def.w, def: m.def, row: m.row, ev: m.ev, prog: m.row.prog, mock: true }); }
    return out;
  }
  // A pile at another site: its def as the World made it when that site opened (same sums: mock.js personDef).
  remoteDef(rec) {
    const opened = this.game.piles?.reg.siteRow(rec.site)?.[4] || 0, key = `${rec.id}:${opened}`;
    const c = (this.rdefs ||= new Map()).get(rec.w);
    if (c?.key === key) return c.def;
    const def = personDef(rec, Date.now(), opened || Date.now());
    this.rdefs.set(rec.w, { key, def });
    return def;
  }

  open(w) {
    const g = this.game, all = this.list();
    if (!all.length) return;
    if (w == null) {   // the pile you are on, or the nearest one here, or the first
      const p = g.player?.pos, here = all.filter((x) => x.here);
      let best = here[0];
      if (p) { let d = Infinity; for (const x of here) { const f = g.piles.fieldOf(x.w); if (!f) continue; const dd = Math.hypot(p.x - f.giant.x, p.z - f.giant.z); if (dd < d) { d = dd; best = x; } } }
      w = (best || all[0]).w;
    }
    this.w = w;
    if (this.root.hidden) {
      this.root.hidden = false; this.root.classList.add('modal-open');
      document.exitPointerLock?.(); g.touch?.clear?.(); dispatchEvent(new Event('blur'));
      this.render(); this.box.scrollTop = 0; this.focus.opened();
      return;
    }
    this.render(); this.box.scrollTop = 0;
  }
  close() {
    if (this.root.hidden) return;
    this.root.hidden = true; this.root.classList.remove('modal-open'); this.focus.closed();
    const g = this.game;
    if (g.started && document.getElementById('start')?.hidden && !document.body.classList.contains('touch') && !document.querySelector('.modal-open')) g.lock?.();
  }
  toggle(w) { if (this.isOpen && (w == null || w === this.w)) this.close(); else this.open(w); }
  step(d) { const all = this.list(), i = all.findIndex((x) => x.w === this.w); if (all.length) this.open(all[(i + d + all.length) % all.length].w); }

  // every second while open (hud.js calls it), and when content lands
  update(dt) { if (this.isOpen && (this.t += dt) >= 1) { this.t = 0; this.render(); } }

  render() {
    const all = this.list(), it = all.find((x) => x.w === this.w) || all[0];
    if (!it) return this.close();
    this.w = it.w;
    const { def } = it, site = siteById.get(def.site), event = def.kind === 'event';
    let content = null;
    if (!event) {
      if (this.mock) content = mockContent(def);
      else { const id = def.id, cached = this.contentFor?.get(id); if (cached !== undefined) content = cached; else { (this.contentFor ||= new Map()).set(id, null); loadContent(id).then((c) => { this.contentFor.set(id, c); if (this.isOpen && this.w === it.w) this.render(); }); } }
    }
    const elsewhere = all.filter((x) => x.w !== it.w && !x.here && x.def.kind !== 'event').map((x) => { const st = stateOf(x.def, x.row); return [x.def.name, Number.isFinite(x.prog) ? x.prog : (x.row?.prog1e5 || 0) / 1e5, st, LIVE.has(st) ? layerNow(x.def, x.row, x.prog) : null]; });
    const lines = boardLines({ def, row: it.row, ev: it.ev, content, now: Date.now(), prog: it.prog, elsewhere: it.here ? elsewhere : [], states: this.states || (this.mock ? MOCK_STATES : null) });
    // header: name, title, where
    const key = JSON.stringify([def.w, lines, content ? receiptCount(content) : -1, all.length]);
    if (key === this.key) return;
    this.key = key;
    const h = this.head; h.replaceChildren();
    if (this.mock) h.append(el('p', 'mock', COPY.mock));
    h.append(el('h2', '', event ? (def.prop?.title || def.name) : def.name), el('p', 'sub', [event ? `${(def.chamber || '').toUpperCase()} FLOOR` : def.title, site?.name].filter((t, i, a) => t && !(i && String(a[0]).toUpperCase().includes(String(t).toUpperCase()))).join(' · ')));
    const b = this.body; b.replaceChildren();
    let ul = null;
    for (const l of lines) {
      if (l.h) { b.append(el('h3', '', l.h)); ul = b.appendChild(el('ul')); continue; }
      const li = el('li', l.cls || ''); li.append(el('p', '', l.text), sourcesEl(l.src)); (ul || b.appendChild(ul = el('ul'))).append(li);
    }
    const n = receiptCount(content);
    this.recBtn.textContent = COPY.receipts(n); this.recBtn.hidden = event || !this.game.plugins.receipts;
    this.prevBtn.hidden = this.nextBtn.hidden = all.length < 2;
  }
}

// a pl array (proto.js PL) as an object, for rows that never went through the registry (m.piles)
function rowOf2(a) { return { w: a[0], st: a[1], mul0: a[2], q: a[3], au: a[4], dg: a[5], k: a[6], dueMs: a[7], prog1e5: a[8], layerProg1e5: a[9], deadlineMs: a[10] }; }
const rowObj = (a) => (Array.isArray(a) ? rowOf2(a) : a);
