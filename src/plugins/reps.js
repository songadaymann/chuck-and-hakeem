import './reps.css';
import { svg as qrSvg } from './qr.js';
import { modalFocus } from '../focus.js';
import { FLAG, ST } from '../../shared/proto.js';

// "CALL YOUR REPS": type a ZIP, get your member of the House and your two senators, tap to ring their Washington office.
// The phone book is our own static files (public/data/reps, built by tools/build_reps.mjs; sources in tools/REPS-DATA.md).
// The ZIP never leaves this device: a lookup asks this site for zip<first digit>.json and members.json; opening a
// member's district offices asks for offices/<ST>.json and the deadlines civic/<ST>.json (the state, never the ZIP).
//
// Keep Digging (BUILD-SPEC C7):
// - What to say comes only from owner-stamped text: a senator's own `call.ask` / `call.other` (public/content/people),
//   an event card's own script, else the fallbacks in public/data/reps/scripts.json. With nothing stamped for the
//   situation the card shows the number and no script.
// - On a desktop each card can show a QR code (our own encoder, ./qr.js) for public/call.html on this site: the phone
//   looks the office up by Bioguide id. The ZIP is not in the code.
// - "I CALLED" sends the office's Bioguide id (the server counts one call per office per day, three per player per day),
//   then three outcome buttons report how it went against the pile the call was about (`co`).
// - Registration and primary deadlines for the ZIP's state, when the owner has stamped them (civic/<ST>.json).

// ====================================================================================================================
// EVERY WORD THE CALLER SEES. Edit the wording here and nowhere else.
// {who} = "Representative Clarke" / "Senator Gillibrand", {zip} = the ZIP typed in, {n} = a number, {place} = a state,
// {start} = the first three digits of the ZIP, {pile} = a pile's name ("SCHUMER").
// OWNER: the lines marked "new" below are drafts for the Keep Digging build and want Jonathan's wording.
// ====================================================================================================================
const COPY = {
  button: 'CALL YOUR REPS',
  startLine: 'Digging is half of it. The other half is a phone call:',
  keyHint: ' · C call your reps',
  title: 'Call your reps',
  intro: 'They work for you. Type your ZIP, ring the office, say two sentences. Offices keep a tally of what callers ask for.',
  zipLabel: 'Your ZIP',
  zipHint: 'Your ZIP stays on this device.',
  looking: 'looking it up...',
  sayThis: 'Say this:',
  call: 'CALL {n}',
  called: 'I CALLED',
  calledDone: 'CALLED',
  count: 'calls made: {n}', countAll: ' · everyone: {n}',
  house: 'Your House member', senate: 'Your senators',
  split: 'ZIP {zip} is split between {n} House districts. Yours is one of these:',
  share: 'about {n}% of this ZIP', shareTiny: 'under 1% of this ZIP', shareMost: 'nearly all of this ZIP',
  twoStates: 'This ZIP crosses a state line, so here are the senators for both sides.',
  vacant: '{place}: this seat is empty right now. Nobody to call until it is filled.',
  noSenators: '{place}: no senators, no vote in the Senate. That is not a glitch in the game.',
  delegate: 'non-voting: no vote on the House floor',
  viaBoard: 'no direct line on file: this is the Capitol switchboard, ask for the office by name',
  atLarge: 'at large', district: 'district {n}', senator: 'senator',
  party: { D: 'Democrat', R: 'Republican', I: 'Independent' },
  sitsWith: { D: 'sits with the Democrats', R: 'sits with the Republicans' },
  notFound: 'ZIP {zip} is not in our phone book (ZIPs that are only PO boxes are missing). Try the ZIP where you live, or ring the switchboard and ask for your member by name.',
  // a ZIP the phone book lacks, in a run of ZIPs that all lie in one state: enough for the senators, not for a House district
  nearby: 'ZIP {zip} is not in our phone book (PO-box ZIPs are not). Every ZIP we do have that starts {start} is in one place: {place}. If that is where you live:',
  nearbyHouse: 'A ZIP we do not have cannot tell us your House district. Look up your street address at',
  // new: a ZIP in a state whose district lines changed for the new Congress (the phone book gives the state only)
  newLines: '{place} has new House district lines, so a ZIP cannot tell us your member. Look up your street address at',
  noBook: 'Our phone book did not load. The Capitol switchboard will put you through to any office.',
  switchboard: 'Capitol switchboard, any office:',
  wrongRep: 'ZIP codes do not follow district lines exactly. Not who you expected? Check your street address at',
  finderLink: 'house.gov/representatives/find-your-representative',
  current: 'These are the people in office today. The Congress elected on November 3 does not start until January 3.',
  source: 'Phone book: Clerk of the House, senate.gov, Census Bureau. Built {n}.',
  close: 'close',
  // new: district offices (f-district)
  offices: 'District offices',
  officesNone: 'No district offices on file.',
  officesSrc: 'District offices: unitedstates/congress-legislators (CC0), built {n}.',
  // new: the QR code on a desktop (f-qr)
  phone: 'ON YOUR PHONE',
  phoneHide: 'HIDE CODE',
  qrNote: 'Point your phone\'s camera here. It opens this office\'s number, ready to dial. Your ZIP is not in the code.',
  // new: how it went (f-outcome). The labels follow worker/room/calls.js: 0 no answer, 1 left a message, 2 spoke to someone.
  howWent: 'How did it go?',
  outcome: ['COULD NOT GET THROUGH', 'LEFT A MESSAGE', 'SPOKE TO SOMEONE'],
  outcomeOrder: [2, 1, 0],   // the order the buttons are shown in
  outcomeDone: 'Thanks. It counts on the {pile} board.',
  tally3: '{pile} board: {a} spoke to someone · {b} left a message · {c} could not get through',
  // new: your state (f-more)
  yourState: 'Your state: {place}',
  register: 'Register to vote:',
  registerNote: 'That is the deadline for the mail-in form. Online and in person can be later.',
  primary: 'Primary:',
  primaryGuess: '(expected; not set yet)',
  srcWord: 'source',
  // the big centre-screen line after I CALLED, picked in turn
  thanks: ['CALL LOGGED.\nSOMEWHERE A STAFFER SIGHED', 'ONE MORE TALLY MARK\nON A LEGAL PAD', 'THE PHONES ARE RINGING.\nKEEP DIGGING', 'DEMOCRACY,\nNOW WITH HOLD MUSIC'],
};

// (202) 224-3121 is the one switchboard for both chambers: read off senate.gov/general/contacting.htm and house.gov/contact on 2026-11-11.
const SWITCHBOARD = '202-224-3121';
const FINDER = 'https://www.house.gov/representatives/find-your-representative';
const KEY = 'chuck-hakeem-reps';
const CONFETTI = [0xffc21a, 0x3fae5a, 0xe2392f, 0xead9b0];
const BASE = import.meta.env.BASE_URL, DATA = BASE + 'data/reps/', PEOPLE = BASE + 'content/people/';
const NEAR_VOTE = 60;   // metres: at the hub, a vote pile this close is what a call is about
const RESOLVED = new Set([ST.won, ST.lost, ST.ducked]);

const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');
// a script is shown only if every placeholder in it has a value
const fillAll = (s, v) => { let ok = true; const t = s.replace(/\{(\w+)\}/g, (_, k) => { if (v[k] == null || v[k] === '') ok = false; return v[k] ?? ''; }); return ok ? t : null; };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const tel = (ph) => 'tel:+1' + ph.replace(/\D/g, '');
const ext = (href, text) => { const a = el('a', '', text); Object.assign(a, { href, target: '_blank', rel: 'noopener noreferrer' }); return a; };
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
// stamped text only: a published item is { text, src? }; anything marked as a draft is never shown
const stampedText = (x) => (typeof x === 'string' ? x : x && !x.draft && typeof x.text === 'string' ? x.text : null);
const shortDate = (d) => { const t = Date.parse(d + 'T12:00:00Z'); return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : d; };

export function init(game) {
  // called: Bioguide id -> the day of the last call logged (one a day per member); co: Bioguide id -> the day its
  // outcome was reported; n: calls logged, ever
  let mem = { zip: '', called: {}, co: {}, n: 0 };
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.called && typeof s.called === 'object') mem = { zip: /^\d{5}$/.test(s.zip) ? s.zip : '', called: s.called, co: s.co && typeof s.co === 'object' ? s.co : {}, n: s.n >= 0 ? Math.floor(s.n) : Object.keys(s.called).length };
  } catch (e) { /* private window */ }
  const remember = () => { try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch (e) { /* private window */ } };
  const made = () => mem.n, today = () => new Date().toLocaleDateString('en-CA');
  const touch = () => document.body.classList.contains('touch');

  // ---- the files, fetched once each and only when somebody asks
  const cache = {};
  const get = (url) => (cache[url] ||= fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => { if (!j) delete cache[url]; return j; }));
  const file = (name) => get(DATA + name);
  const scripts = () => file('scripts.json').then((j) => (j && !j.drafts && j.scripts && typeof j.scripts === 'object' ? j.scripts : {}));

  // ---- vote-pile rows from the World (`ev` in the `w` message, the hub only): title, state, outcome counts
  const evs = new Map();
  game.bus.on('msg', (m) => { if (m?.t === 'w' && Array.isArray(m.ev)) { evs.clear(); for (const r of m.ev) if (Number.isInteger(r?.w)) evs.set(r.w, r); } });

  // ---- outcomes waiting for the next message to the room (net.put keeps only the latest value of a key)
  const coQueue = [];

  // ---- the placard
  const root = el('div'); root.id = 'reps'; root.hidden = true; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', COPY.title);
  const box = el('div', 'box'), x = el('button', 'alt x', 'X'), zip = el('input'), out = el('div', 'out'), tally = el('p', 'tally'), shut = el('button', 'alt', COPY.close);
  x.setAttribute('aria-label', COPY.close);
  Object.assign(zip, { id: 'repszip', type: 'text', inputMode: 'numeric', pattern: '[0-9]*', maxLength: 5, autocomplete: 'postal-code', placeholder: '00000' });
  const row = el('label', 'ziprow', COPY.zipLabel); row.append(zip, el('small', '', COPY.zipHint));
  const foot = el('div', 'foot'); foot.append(tally, shut);
  box.append(x, el('h2', '', COPY.title), el('p', 'intro', COPY.intro), row, out, foot);
  root.append(box); document.body.append(root);

  // ---- the two ways in: a HUD button (C on a keyboard) and a line on the start screen
  const btn = el('button', '', COPY.button), badge = el('i'); btn.id = 'repsbtn'; btn.append(badge);
  document.getElementById('hud').append(btn);
  const line = el('p', 'repsline', COPY.startLine + ' '), startBtn = el('button', 'alt', COPY.button);
  line.append(startBtn);
  { const sec = el('section', 'sec'), h = el('h2', '', 'Call your reps'); sec.append(h, line); (document.getElementById('you') || document.getElementById('loading'))?.after(sec); }
  document.querySelector('#start .keys.kb')?.append(COPY.keyHint);

  const showTally = () => { const n = made(), all = Math.max(game.calls || 0, n); tally.textContent = fill(COPY.count, { n }) + (all > n ? fill(COPY.countAll, { n: all.toLocaleString() }) : ''); badge.textContent = n || ''; };

  // ---- what a call made now is about: the senator pile at this site, or at the hub a vote pile you stand near
  function context() {
    const P = game.piles, pos = game.player?.pos;
    if (!P?.list?.length) return null;
    const mk = (p) => {
      const d = p.def || {}, rec = P.reg?.rec?.(p.w) || null;
      return { w: p.w, id: p.id, kind: d.kind || (rec ? 'person' : 'event'), name: d.name || rec?.name || '', bioguide: rec?.bioguide || d.bioguide || '' };
    };
    if (!game.site?.hub) { const p = P.list.find((q) => (q.def?.kind || 'person') === 'person'); return p ? mk(p) : null; }
    if (!pos) return null;
    let best = null, bd = NEAR_VOTE;
    for (const p of P.list) {
      if (p.def?.kind !== 'event') continue;
      const under = P.at?.(pos.x, pos.z) === p.field, d = Math.hypot((p.def.x ?? 0) - pos.x, (p.def.z ?? 0) - pos.z);
      if (under) return mk(p);
      if (d < bd) { bd = d; best = p; }
    }
    return best ? mk(best) : null;
  }
  let ctx = null, person = null;   // set when the placard opens; person: the published file of the senator at ctx

  let openedAt = 0, held = false, logged = false;
  const focus = modalFocus(root, () => root.querySelector('button'));
  function open() {
    if (!root.hidden) return;
    root.classList.add('modal-open');   // the core's word for "a panel is up": no "click the game" hint when the mouse comes free
    document.exitPointerLock?.(); game.touch?.clear();
    dispatchEvent(new Event('blur'));   // the core lets go of every held key and button when the window loses focus: say it did, so nobody walks or digs on behind the placard
    root.hidden = false; btn.classList.add('seen'); box.scrollTop = 0; openedAt = performance.now();
    ctx = context(); person = null;
    zip.value = mem.zip; showTally();
    if (mem.zip) lookup(mem.zip); else { out.replaceChildren(); if (!touch()) zip.focus(); }
    focus.opened();
  }
  function close() {
    if (root.hidden) return;
    root.hidden = true; root.classList.remove('modal-open'); zip.blur(); root.querySelector('.cheer')?.remove(); focus.closed();
    if (game.net) game.net.flagBits &= ~FLAG.onCall;
    if (game.started && !game.over && document.getElementById('start').hidden && !touch()) game.lock();
    // back from the phone: arms up and a handful of confetti, where everybody near you can see it
    const p = game.player;
    if (logged && game.started && p.dead <= 0) { p.avatar.cheer(2.5); game.bus.emit('cheer', { x: p.pos.x, y: p.pos.y, z: p.pos.z, self: true }); game.puff(p.pos.x, p.pos.y + 2.2, p.pos.z, 14, 0.3, CONFETTI); }
    logged = false;
  }

  // ---- what to say: the first stamped text for the situation whose every placeholder can be filled, else null
  // returns { text, k, f } (k: the person file's key used or offered, f: the fallback key) so call.html can do the same
  function scriptFor(m, chamber, book, S) {
    const who = `${chamber === 'senate' ? 'Senator' : m.t || 'Representative'} ${m.l}`, v = { zip: mem.zip, who };
    let k = '', f = 'hub', cands;
    if (ctx?.kind === 'person') {
      const s = Object.values(book.senate || {}).flat().find((x) => x.id === ctx.bioguide);
      v.pile = s ? `Senator ${s.l}` : '';
      k = m.id === ctx.bioguide ? 'ask' : 'other'; f = k === 'ask' ? 'pile.own' : 'pile.other';
      cands = [stampedText(person?.call?.[k]), S[f]];
      // OWNER: call.silent (a senator who has said nothing) has no rule for when it applies yet, so it is never shown.
    } else if (ctx?.kind === 'event') {
      const ev = evs.get(ctx.w);
      v.measure = ev?.title || '';
      v.direction = ev?.say || '';   // OWNER/S6: the card has no worded good direction ('YES'/'NO') yet, so vote.for stays hidden
      f = ev && RESOLVED.has(ev.st) ? 'vote.after' : 'vote.for';
      cands = [stampedText(ev?.script), S[f]];
    } else cands = [S.hub];
    for (const c of cands) { if (typeof c !== 'string') continue; const t = fillAll(c, v); if (t) return { text: t, k, f }; }
    return { text: null, k, f };
  }

  // ---- the link inside the QR code: call.html looks the office up itself, so only ids travel (never the ZIP)
  function phoneLink(m, s) {
    const q = new URLSearchParams({ m: m.id });
    if (ctx?.kind === 'person' && s.k) { q.set('p', ctx.id); q.set('k', s.k); }
    if (ctx?.kind === 'event') q.set('e', String(ctx.w));
    q.set('f', s.f);
    return new URL(BASE + 'call.html', location.href).href.replace(/[?#].*$/, '') + '#' + q.toString();
  }

  // the outcome counts the World sends for a vote pile (`ev` rows); senator piles' counts are not on the wire yet
  function boardLine() {
    const r = ctx && evs.get(ctx.w);
    if (!r || !Array.isArray(r.co)) return null;
    return el('p', 'note board3', fill(COPY.tally3, { pile: ctx.name, a: r.co[2] | 0, b: r.co[1] | 0, c: r.co[0] | 0 }));
  }

  // One member's card: who, the number as a tel: link, what to say, the QR on a desktop, district offices, and the
  // button that owns up to it, then how it went.
  function card(m, chamber, state, where, book, note, S) {
    const c = el('div', 'rep ' + (m.c === 'D' ? 'd' : m.c === 'R' ? 'r' : 'i')), who = el('div', 'who');
    const party = COPY.party[m.p] || m.p, sits = m.p !== m.c && COPY.sitsWith[m.c] ? ` (${COPY.sitsWith[m.c]})` : '';
    who.append(el('b', '', m.n), el('span', '', `${party}${sits} · ${book.states[state] || state} · ${where}`));
    for (const n of [note, !m.ph && COPY.viaBoard]) if (n) who.append(el('em', '', n));
    c.append(who);
    const a = el('a', 'call', fill(COPY.call, { n: m.ph || SWITCHBOARD })); a.href = tel(m.ph || SWITCHBOARD);
    a.addEventListener('click', () => { if (game.net) game.net.flagBits |= FLAG.onCall; });   // flag 9: on a call, while the placard is up
    c.append(a);
    const s = scriptFor(m, chamber, book, S);
    if (s.text) {
      c.append(el('small', 'say', COPY.sayThis), el('blockquote', '', s.text));
      for (const h of [S.address, S.message]) if (typeof h === 'string' && !/\{\w+\}/.test(h)) c.append(el('p', 'hint', h));
    }
    // a desktop cannot dial: a code for the phone in the player's pocket
    if (!touch() && m.id) {
      const qb = el('button', 'alt qrbtn', COPY.phone), qw = el('div', 'qr'); qw.hidden = true;
      qb.onclick = () => {
        qw.hidden = !qw.hidden; qb.textContent = qw.hidden ? COPY.phone : COPY.phoneHide;
        if (!qw.hidden && !qw.firstChild) { const link = phoneLink(m, s), code = qrSvg(link); code.setAttribute('aria-label', link); qw.dataset.link = link; qw.append(code, el('small', '', COPY.qrNote)); }
        if (!qw.hidden) qw.scrollIntoView({ block: 'center' });   // clear of the sticky footer
      };
      c.append(qb, qw);
    }
    if (m.id) c.append(offices(m, state));
    const done = el('button', 'did'), how = el('div', 'how');
    const mark = () => {
      const yes = mem.called[m.id] === today(); done.textContent = yes ? COPY.calledDone : COPY.called; done.classList.toggle('yes', yes); c.classList.toggle('done', yes);
      how.replaceChildren();
      const w = coPile(m);
      if (!yes || w == null) return;
      if (mem.co[m.id] === today()) { how.append(el('p', 'note', fill(COPY.outcomeDone, { pile: pileName(w) }))); return; }
      how.append(el('small', 'say', COPY.howWent));
      for (const o of COPY.outcomeOrder) {
        const b = el('button', 'alt oc', COPY.outcome[o]);
        b.onclick = () => { if (mem.co[m.id] === today()) return; mem.co[m.id] = today(); remember(); coQueue.push([w, o]); mark(); };
        how.append(b);
      }
    };
    done.onclick = () => {
      if (mem.called[m.id] === today()) return;
      mem.called[m.id] = today(); mem.n++; logged = true; remember(); mark(); showTally(); c.classList.add('pop');
      if (game.net) game.net.flagBits &= ~FLAG.onCall;
      // office: the Bioguide id, so the server can count one call per office per day (worker/room/calls.js)
      game.bus.emit('called', { chamber, party: m.p, state, office: m.id || '?' });
      // the game's own toast (other add-ons hear it), and the same line on top of the placard, which hides the toast
      const msg = COPY.thanks[(made() - 1) % COPY.thanks.length], cheer = el('div', 'cheer', msg);
      game.hud.toast(msg, 4);
      root.querySelector('.cheer')?.remove(); root.append(cheer); cheer.onanimationend = () => cheer.remove();
    };
    mark();
    c.append(done, how);
    return c;
  }
  // The pile an outcome counts against: this member's own pile here, else the pile the call is about. Only a pile at
  // this site (the World counts outcomes only for piles at the room's site).
  function coPile(m) {
    const own = game.piles?.list?.find((p) => game.piles.reg?.rec?.(p.w)?.bioguide === m.id);
    if (own) return own.w;
    return ctx && game.piles?.byW?.(ctx.w) ? ctx.w : null;
  }
  const pileName = (w) => game.piles?.byW?.(w)?.def?.name || ctx?.name || '';

  // f-district: the member's offices back home, fetched when opened
  function offices(m, state) {
    const d = el('details', 'offices'), body = el('div');
    d.append(el('summary', '', COPY.offices), body);
    d.addEventListener('toggle', async () => {
      if (!d.open || body.dataset.done) return;
      body.dataset.done = '1'; body.replaceChildren(el('p', 'note', COPY.looking));
      const f = /^[A-Z]{2}$/.test(state) ? await file(`offices/${state}.json`) : null, list = f?.m?.[m.id] || [];
      const kids = list.length ? list.map((o) => {
        const p = el('div', 'office');
        p.append(el('b', '', o.c || ''), el('span', '', [o.a, o.z].filter(Boolean).join(', ')));
        if (o.h) p.append(el('em', '', o.h));
        if (o.ph) { const a = el('a', 'call small', fill(COPY.call, { n: o.ph })); a.href = tel(o.ph); p.append(a); }
        return p;
      }) : [el('p', 'note', COPY.officesNone)];
      if (f?.built) kids.push(el('p', 'fine', fill(COPY.officesSrc, { n: f.built })));
      body.replaceChildren(...kids);
    });
    return d;
  }

  // f-more: registration and primary deadlines for a state, only what the owner has stamped
  async function civic(st, book) {
    const c = await file(`civic/${st}.json`);
    const ok = (x) => x && x.ok && !x.draft;
    if (!c || !(ok(c.registration) || ok(c.primary))) return null;
    const sec = el('div', 'civic');
    sec.append(el('h3', '', fill(COPY.yourState, { place: book.states[st] || c.name || st })));
    const src = (x) => { const s = el('span', 'src'); for (const u of [].concat(x.src || []).slice(0, 2)) if (/^https:\/\//.test(u)) s.append(' ', ext(u, `${COPY.srcWord}: ${hostOf(u)}`)); return s; };
    if (ok(c.registration)) {
      const r = c.registration, p = el('p', 'note');
      p.append(el('b', '', COPY.register + ' '), String(r.text || ''), src(r));
      sec.append(p);
      if (r.form) sec.append(el('p', 'fine', COPY.registerNote));
    }
    if (ok(c.primary)) {
      const r = c.primary, p = el('p', 'note');
      p.append(el('b', '', COPY.primary + ' '), shortDate(r.date) + (r.inferred ? ' ' + COPY.primaryGuess : '') + (r.text ? '. ' + r.text : ''), src(r));
      sec.append(p);
    }
    return sec;
  }

  const finder = (cls, why) => { const p = el('p', cls, why + ' '), a = el('a', '', COPY.finderLink); Object.assign(a, { href: FINDER, target: '_blank', rel: 'noopener noreferrer' }); p.append(a); return p; };
  const switchboard = (why) => { const p = el('p', 'board', why + ' '), a = el('a', 'call', fill(COPY.call, { n: SWITCHBOARD })); a.href = tel(SWITCHBOARD); p.append(a); return p; };

  async function lookup(z) {
    out.replaceChildren(el('p', 'note', COPY.looking));
    const [book, zips, S] = await Promise.all([file('members.json'), file(`zip${z[0]}.json`), scripts()]);
    if (zip.value !== z) return;   // they typed on while it loaded
    mem.zip = z; remember();
    if (!book || !zips) { out.replaceChildren(switchboard(COPY.noBook)); return; }
    // person file for the senator at this pile, for a stamped call.ask / call.other
    if (ctx?.kind === 'person' && !person) person = await get(PEOPLE + encodeURIComponent(ctx.id) + '.json');
    if (zip.value !== z) return;
    // "NY12", or "CA32:62,CA36:38,CA30:0" when the ZIP touches several districts (each with its share of the ZIP's land).
    // From the 120th Congress a ZIP in a redistricted state is the bare state ("TX", or "DE00:93,MD"): senators, no member.
    let parts = (zips[z] || '').split(',').filter(Boolean).map((s) => {
      const [key, share] = s.split(':'), state = key.slice(0, 2);
      return { key, share: share ? Number(share) : null, state, bare: key.length === 2, seat: key.length > 2 ? book.house[key] : null };
    }).filter((p) => p.seat || (p.bare && book.states[p.state]));
    // not on file, but "008": "VI" says every ZIP we do have with that start is in one state
    const near = !parts.length && book.states[zips[z.slice(0, 3)]] ? zips[z.slice(0, 3)] : '';
    if (!parts.length && !near) { out.replaceChildren(switchboard(fill(COPY.notFound, { zip: z }))); return; }
    const kids = [];
    const b3 = boardLine(); if (b3) kids.push(b3);
    if (near) {
      kids.push(el('p', 'note', fill(COPY.nearby, { zip: z, start: z.slice(0, 3), place: book.states[near] })));
      const seat = book.house[near + '00'];   // a state with one seat has no districts to tell apart
      if (seat) parts = [{ key: near + '00', state: near, seat }];
    }
    const seats = parts.filter((p) => p.seat), bare = [...new Set(parts.filter((p) => p.bare).map((p) => p.state))];
    kids.push(el('h3', '', COPY.house));
    if (!parts.length) kids.push(finder('note', COPY.nearbyHouse));
    for (const st of bare) kids.push(finder('note', fill(COPY.newLines, { place: book.states[st] || st })));
    if (seats.length > 1) kids.push(el('p', 'note', fill(COPY.split, { zip: z, n: seats.length })));
    for (const p of seats) {
      const n = Number(p.key.slice(2)), where = p.seat.t ? p.seat.t.toLowerCase() : n ? fill(COPY.district, { n }) : COPY.atLarge;
      const share = p.share == null ? '' : p.share < 1 ? COPY.shareTiny : p.share > 99 ? COPY.shareMost : fill(COPY.share, { n: p.share });
      if (p.seat.vacant) kids.push(el('p', 'note', fill(COPY.vacant, { place: `${book.states[p.state] || p.state}, ${where}` }) + (share ? ` (${share})` : '')));
      else kids.push(card(p.seat, 'house', p.state, where, book, [p.seat.t && COPY.delegate, share].filter(Boolean).join(' · '), S));
    }
    const states = near ? [near] : [...new Set(parts.map((p) => p.state))];
    kids.push(el('h3', '', COPY.senate));
    if (states.length > 1) kids.push(el('p', 'note', COPY.twoStates));
    for (const st of states) {
      const pair = book.senate[st] || [];
      if (!pair.length) kids.push(el('p', 'note', fill(COPY.noSenators, { place: book.states[st] || st })));
      for (const s of pair) kids.push(card(s, 'senate', st, COPY.senator, book, '', S));
    }
    const civ = (await Promise.all(states.map((st) => civic(st, book)))).filter(Boolean);
    if (zip.value !== z) return;
    kids.push(...civ);
    kids.push(switchboard(COPY.switchboard), finder('fine', COPY.wrongRep));
    if (book.congress === 119 && Date.now() < Date.parse('2027-01-03T17:00:00Z')) kids.push(el('p', 'fine', COPY.current));
    kids.push(el('p', 'fine', fill(COPY.source, { n: book.built })));
    out.replaceChildren(...kids);
    if (touch()) zip.blur();   // put the phone's keyboard away so the numbers show
  }

  zip.addEventListener('input', () => {
    const z = zip.value.replace(/\D/g, '').slice(0, 5);
    if (z !== zip.value) zip.value = z;
    if (z.length === 5) lookup(z); else out.replaceChildren();
  });
  // phones send no click while another thumb is still down on the stick
  const tap = (b, fn) => { b.onclick = fn; b.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') { e.preventDefault(); held = root.hidden; fn(); } }); };
  tap(btn, open); startBtn.onclick = open; x.onclick = shut.onclick = close;
  // The tap that opens the placard also lands, as a click, on whatever the placard put under the thumb: never let that
  // be a phone number, however long the thumb stays down. (And the dark surround closes on the click, not the press, so
  // nothing behind it gets one.)
  const lift = () => { if (held) { held = false; openedAt = performance.now(); } };
  addEventListener('pointerup', lift, true); addEventListener('pointercancel', lift, true);
  root.addEventListener('click', (e) => { if (held || performance.now() - openedAt < 450) { e.preventDefault(); e.stopImmediatePropagation(); } else if (e.target === root) close(); }, true);
  // While the placard is up no key reaches the game (so nobody digs by accident); Esc closes, C opens.
  addEventListener('keydown', (e) => {
    if (!root.hidden) { e.stopPropagation(); if (e.code === 'Escape') close(); return; }
    if (e.code === 'KeyC' && !e.metaKey && !e.ctrlKey && !e.altKey && document.activeElement?.tagName !== 'INPUT' && !game.typing?.() && !document.querySelector('.modal-open')) open();
  }, true);

  showTally();
  return {
    open, close, lookup: (z) => { zip.value = z; return lookup(z); },
    update() {
      // nobody gets lobbied while they are on the phone to Congress
      if (!root.hidden && game.player.safe < 1) game.player.safe = 1;
      // outcomes ride with the next message once the last batch has gone (the room takes up to three a message)
      const n = game.net;
      if (coQueue.length && n?.put && n.online && !('co' in (n.extra || {}))) n.put('co', coQueue.splice(0, 3));
    },
  };
}
