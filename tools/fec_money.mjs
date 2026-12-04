#!/usr/bin/env node
// K3: FEC "big money" for each senator pile (DECISIONS 10, BUILD-SPEC §2.1, §2.7, §3 K3).
//
// Big money = business-PAC dollars + individual cheques of $2,000 or more, to the campaign that won the seat, over the
// pile's money window (shared/piles.js money.window). Both halves are the FEC's own categories:
//   business PACs  Schedule B line F3X-23 gifts to the senator's principal campaign committee from PACs whose connected
//                  organisation type is C (corporation), T (trade association), V (cooperative) or W (corporation
//                  without capital stock). Memo rows are not counted twice; refunds (negative rows) net off; conduits,
//                  unions and party committees that self-report as a business type are dropped (see EXCLUDE below).
//   big cheques    the $2,000+ bucket of /schedules/schedule_a/by_size/by_candidate/ (election_full=true).
//
// The script never edits shared/piles.js: `--diff` prints the lines to change, and a person reviews and applies them.
//
// No donor names are ever written. Committee and candidate names from the API are read in memory only (to spot a
// conduit or a union by name) and dropped before anything is cached; the cache and the output hold committee ids,
// org-type letters, line numbers, dates and dollar sums. `--check` scans both for anything that looks like a name.
//
// Usage
//   node tools/fec_money.mjs --offline --check          offline: compute from the fixture cache, compare with research
//   node tools/fec_money.mjs --offline --write          offline: also write content/fec/<id>.json (basis 'offline-fixture')
//   FEC_API_KEY=… node tools/fec_money.mjs [--check]    live (owner's api.data.gov key): fetch, cache, write
//   options: --only id,id   --cache <dir>   --out <dir>   --diff   --quiet
//
// Live runs need the owner's own api.data.gov key (BUILD-SPEC §5.10). DEMO_KEY is refused: it allows about 10 calls an
// hour on api.open.fec.gov, and a run takes about 25 calls (7 piles × ~3, plus Schedule B pages).
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PILES } from '../shared/piles.js';
import { sizeFor, lFor } from '../shared/money.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const FIXTURES = join(ROOT, 'tools/test/fixtures/fec');
export const OUT = join(ROOT, 'content/fec');
export const LIVE_CACHE = join(ROOT, 'content/fec/cache');
const API = 'https://api.open.fec.gov/v1';
export const METHOD = 'big money = business-PAC gifts (Schedule B line F3X-23, sponsor type C/T/V/W, net of refunds, '
  + 'conduits/unions/parties dropped) + the $2,000+ individual-cheque bucket (Schedule A by size, election_full)';
export const BUSINESS = new Set(['C', 'T', 'V', 'W']);
export const TOL = 0.01;   // --check: within 1% of the research figures

// FEC ids for each pile (from research/money.json sources, 2026-12-02). cycle = the election the money window ends in.
export const FEC = {
  'schumer-ny':     { cand: 'S8NY00082', cmte: 'C00346312', cycle: 2022 },
  'brown-oh':       { cand: 'S6OH00163', cmte: 'C00916288', cycle: 2026 },
  'fetterman-pa':   { cand: 'S6PA00274', cmte: 'C00765800', cycle: 2022 },
  'cortezmasto-nv': { cand: 'S6NV00200', cmte: 'C00575548', cycle: 2022 },
  'kelly-az':       { cand: 'S0AZ00350', cmte: 'C00696526', cycle: 2022 },
  'blumenthal-ct':  { cand: 'S0CT00177', cmte: 'C00492991', cycle: 2022 },
  'schatz-hi':      { cand: 'S4HI00136', cmte: 'C00540732', cycle: 2022 },
};

// What the research pass read from fec.gov on 2026-12-02 (shots/expansion-plan/research/money.json): the figures
// `--check` holds the computed numbers to. usd = businessPac + bigCheques as research printed them.
export const RESEARCH = {
  'schumer-ny':     { usd: 29234027, businessPac: 2843009, bigCheques: 26391018, receipts: 41884545 },
  'brown-oh':       { usd: 14057819, businessPac: 30000,   bigCheques: 14027819, receipts: 68409200 },
  'fetterman-pa':   { usd: 6753925,  businessPac: 26500,   bigCheques: 6727425,  receipts: 76336561 },
  'cortezmasto-nv': { usd: 13716952, businessPac: 1865552, bigCheques: 11851399, receipts: 67150989 },
  'kelly-az':       { usd: 13640055, businessPac: 245600,  bigCheques: 13394456, receipts: 92771344 },
  'blumenthal-ct':  { usd: 4967813,  businessPac: 773423,  bigCheques: 4194390,  receipts: 9358057 },
  'schatz-hi':      { usd: 2144310,  businessPac: 1132784, bigCheques: 1011525,  receipts: 4719780 },
};
export const RESEARCH_SRC = 'shots/expansion-plan/research/money.json (2026-12-02)';

// Committees that self-report a business sponsor type but are not business money. Matched by name in memory only;
// the cache keeps the committee id and the reason. Owner-added ids go in content/fec/exclude.json {ids:{C…:'why'}}.
export const EXCLUDE = [
  [/DEMOCRACY ENGINE|ACTBLUE|WINRED/i, 'conduit'],
  [/NATIONAL EDUCATION ASSOCIATION|\bNEA\b.*FUND|FUND FOR CHILDREN AND PUBLIC EDUCATION/i, 'union'],
  [/DEMOCRATIC PARTY|REPUBLICAN PARTY|DEMOCRATIC (STATE|COUNTY|SENATORIAL) COMMITTEE|\bDSCC\b|\bNRSC\b/i, 'party'],
];
export const tagFor = (committeeName) => {
  for (const [re, why] of EXCLUDE) if (re.test(String(committeeName || ''))) return why;
  return undefined;
};

// '2017-22' → [2018, 2020, 2022]; '2026' → [2026]; '2021-22' → [2022]. FEC two-year periods end on even years.
export function periodsFor(window) {
  const m = /^(\d{4})(?:-(\d{2}|\d{4}))?$/.exec(String(window || ''));
  if (!m) throw new Error(`bad money window ${window}`);
  const a = +m[1], b = m[2] ? (m[2].length === 2 ? Math.floor(a / 100) * 100 + +m[2] : +m[2]) : a;
  const out = [];
  for (let y = a + (a % 2); y <= b + (b % 2); y += 2) out.push(y);
  return out;
}

// ---- normalising API rows into the cache (whitelisted fields only; names dropped here) -------------------------

const num = (v) => (Number.isFinite(+v) ? +v : 0);
const lineOf = (r) => {
  const l = String(r.line_number ?? '');
  if (/^F\d\w*-/.test(l)) return l;
  return `${r.filing_form || 'F3X'}-${l}`;
};
// One Schedule B result row → { cm, t, line, amt, per, date?, memo?, x? }
export function normSchedB(r) {
  const row = {
    cm: String(r.committee_id || ''),
    t: String(r.committee?.organization_type ?? r.spender_committee_org_type ?? r.organization_type ?? ''),
    line: lineOf(r),
    amt: num(r.disbursement_amount),
    per: num(r.two_year_transaction_period),
  };
  if (r.disbursement_date) row.date = String(r.disbursement_date).slice(0, 10);
  if (r.memoed_subtotal === true || r.memo_code === 'X') row.memo = true;
  const x = tagFor(r.committee?.name ?? r.committee_name);
  if (x) row.x = x;
  return row;
}
// /schedules/schedule_a/by_size/by_candidate/ results → [[size, total]]
export const normSizes = (results) => results.map((r) => [num(r.size), num(r.total)]);
// /candidate/{id}/totals/ results[0] → { receipts, pacs, unitemized, coverageEnd }
export function normTotals(t = {}) {
  return {
    receipts: num(t.receipts),
    pacs: num(t.other_political_committee_contributions),
    unitemized: num(t.individual_unitemized_contributions),
    coverageEnd: t.coverage_end_date ? String(t.coverage_end_date).slice(0, 10) : null,
  };
}

// ---- the sum ---------------------------------------------------------------------------------------------------

// cache = { id, cand, cmte, cycle, periods, sizes:[[size,total]], sb:[row], totals:{receipts,…} }
// exclude = { committeeId: why } (content/fec/exclude.json ids)
export function compute(cache, exclude = {}) {
  const periods = new Set(cache.periods);
  const corp = new Map(), trade = new Map();
  const dropped = { wrongLine: 0, notBusiness: 0, memo: 0, outOfWindow: 0, excluded: [] };
  const ex = new Map();
  for (const r of cache.sb || []) {
    if (r.memo) { dropped.memo += r.amt; continue; }
    if (r.line !== 'F3X-23') { dropped.wrongLine += r.amt; continue; }
    if (!BUSINESS.has(r.t)) { dropped.notBusiness += r.amt; continue; }
    if (periods.size && r.per && !periods.has(r.per)) { dropped.outOfWindow += r.amt; continue; }
    const why = r.x || exclude[r.cm];
    if (why) { const e = ex.get(r.cm) || { cm: r.cm, usd: 0, why }; e.usd += r.amt; ex.set(r.cm, e); continue; }
    const m = r.t === 'C' ? corp : trade;
    m.set(r.cm, (m.get(r.cm) || 0) + r.amt);
  }
  dropped.excluded = [...ex.values()].map((e) => ({ ...e, usd: round2(e.usd) })).sort((a, b) => b.usd - a.usd);
  for (const k of ['wrongLine', 'notBusiness', 'memo', 'outOfWindow']) dropped[k] = round2(dropped[k]);
  const sum = (m) => [...m.values()].reduce((a, b) => a + b, 0);
  // a PAC counts as a giver if its net gift is above zero (a full refund leaves it out)
  const givers = (m) => [...m.values()].filter((v) => v > 0).length;
  const c = sum(corp), t = sum(trade);
  const big = (cache.sizes || []).filter(([s]) => s >= 2000).reduce((a, [, v]) => a + v, 0);
  const businessPac = c + t;
  const usd = Math.round(businessPac + big);
  const receipts = cache.totals?.receipts || 0;
  return {
    usd,
    parts: { businessPac: round2(businessPac), corp: round2(c), trade: round2(t), bigCheques: round2(big) },
    pacCount: { corp: givers(corp), trade: givers(trade) },
    receipts: round2(receipts),
    share: receipts > 0 ? Math.round((usd / receipts) * 1000) / 1000 : null,
    dropped,
  };
}
const round2 = (v) => Math.round(v * 100) / 100;

// The content file for one pile.
export function outputFor(pile, cache, res, basis) {
  const f = FEC[pile.id];
  const size = sizeFor(res.usd);
  const periods = cache.periods;
  const tp = periods.map((p) => `two_year_transaction_period=${p}`).join('&');
  return {
    v: 1,
    id: pile.id,
    bioguide: pile.bioguide,
    fec: { candidate: f.cand, committee: f.cmte, cycle: f.cycle, periods },
    window: pile.money?.window,
    basis,                                     // 'live' or 'offline-fixture'
    fetched: cache.fetched,
    coverageEnd: cache.totals?.coverageEnd ?? null,
    usd: res.usd,
    parts: res.parts,
    // fixture rows are synthetic splits of the research sums, so their PAC counts mean nothing
    pacCount: basis === 'live' ? res.pacCount : null,
    receipts: res.receipts,
    share: res.share,
    dropped: res.dropped,
    size: Math.round(size * 1000) / 1000,
    L: Math.round(lFor(size) * 1000) / 1000,
    method: METHOD,
    urls: [
      `https://www.fec.gov/data/candidate/${f.cand}/?cycle=${f.cycle}&election_full=true`,
      `https://www.fec.gov/data/disbursements/?data_type=processed&recipient_name=${f.cmte}&spender_committee_org_type=C&spender_committee_org_type=T&spender_committee_org_type=V&spender_committee_org_type=W&line_number=F3X-23&${tp}`,
    ],
  };
}

// ---- no donor names ------------------------------------------------------------------------------------------

// Keys whose string values are fixed prose written by this script (or by a person in a fixture), not API data.
const PROSE = new Set(['method', 'note', '_note', 'why', 'basis', 'window', 'id', 'bioguide']);
const NAME_KEY = /name|contributor|donor|employer|occupation|address|street|city|zip|payee|recipient|memo_text|purpose/i;
const SAFE = [
  /^[CSHP][0-9A-Z]{8}$/,              // committee / candidate ids
  /^\d{4}-\d{2}-\d{2}/,               // dates
  /^[A-Z]$/,                          // org type letters
  /^F\d\w*-\w+$/,                     // form lines
  /^https:\/\/(www\.)?fec\.gov\//,    // fec.gov links
  /^(conduit|union|party|other)$/,    // exclusion reasons
];
// Returns the paths of anything that could carry a person's or committee's name.
export function nameLeaks(obj, path = '$') {
  const out = [];
  if (Array.isArray(obj)) obj.forEach((v, i) => out.push(...nameLeaks(v, `${path}[${i}]`)));
  else if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      if (NAME_KEY.test(k)) out.push(`${path}.${k} (key)`);
      if (typeof v === 'string') {
        if (!PROSE.has(k) && !SAFE.some((re) => re.test(v))) out.push(`${path}.${k} = ${JSON.stringify(v.slice(0, 40))}`);
      } else out.push(...nameLeaks(v, `${path}.${k}`));
    }
  }
  return out;
}
// Only these keys reach the cache file (normSchedB already reduced rows to them).
export function cacheRecord(c) {
  return {
    v: 1, id: c.id, cand: c.cand, cmte: c.cmte, cycle: c.cycle, periods: c.periods, fetched: c.fetched,
    totals: c.totals ? { receipts: c.totals.receipts, pacs: c.totals.pacs, unitemized: c.totals.unitemized, coverageEnd: c.totals.coverageEnd } : null,
    sizes: (c.sizes || []).map(([s, t]) => [+s, +t]),
    sb: (c.sb || []).map((r) => {
      const o = { cm: r.cm, t: r.t, line: r.line, amt: r.amt, per: r.per };
      if (r.date) o.date = r.date;
      if (r.memo) o.memo = true;
      if (r.x) o.x = r.x;
      return o;
    }),
  };
}

// ---- live fetch ----------------------------------------------------------------------------------------------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function apiGet(path, params, key, fetchImpl = fetch) {
  const u = new URL(API + path);
  for (const [k, v] of Object.entries(params)) for (const x of [].concat(v)) u.searchParams.append(k, String(x));
  for (let attempt = 0; ; attempt++) {
    // the key travels in a header so it never appears in a printed URL
    const res = await fetchImpl(u, { headers: { 'X-Api-Key': key, accept: 'application/json' } });
    if (res.status === 429 && attempt < 4) { await sleep(15000 * (attempt + 1)); continue; }
    if (!res.ok) throw new Error(`FEC ${res.status} on ${path}`);
    await sleep(400);
    return res.json();
  }
}

export async function fetchPile(pile, key, fetchImpl = fetch) {
  const f = FEC[pile.id];
  const periods = periodsFor(pile.money.window);
  const get = (p, q) => apiGet(p, q, key, fetchImpl);
  const tot = await get(`/candidate/${f.cand}/totals/`, { cycle: f.cycle, election_full: true, per_page: 20 });
  const sz = await get('/schedules/schedule_a/by_size/by_candidate/', { candidate_id: f.cand, cycle: f.cycle, election_full: true, per_page: 20 });
  const sb = [];
  let last = {};
  for (let page = 0; page < 200; page++) {
    const r = await get('/schedules/schedule_b/', {
      recipient_committee_id: f.cmte, line_number: 'F3X-23', spender_committee_org_type: [...BUSINESS],
      two_year_transaction_period: periods, per_page: 100, sort: '-disbursement_date', ...last,
    });
    for (const row of r.results || []) sb.push(normSchedB(row));   // names dropped here
    const li = r.pagination?.last_indexes;
    if (!li || !(r.results || []).length || r.results.length < 100) break;
    last = { last_index: li.last_index, last_disbursement_date: li.last_disbursement_date };
  }
  return cacheRecord({
    id: pile.id, cand: f.cand, cmte: f.cmte, cycle: f.cycle, periods, fetched: new Date().toISOString().slice(0, 10),
    totals: normTotals(tot.results?.[0]),
    sizes: normSizes((sz.results || []).filter((r) => !r.candidate_id || r.candidate_id === f.cand)),
    sb,
  });
}

// ---- checks --------------------------------------------------------------------------------------------------

const within = (a, b, tol = TOL) => (b === 0 ? a === 0 : Math.abs(a - b) / Math.abs(b) <= tol);

// Compares one pile's result with research and with piles.js. Returns a list of failure strings.
export function checkPile(pile, res) {
  const bad = [];
  const r = RESEARCH[pile.id];
  if (!r) bad.push(`${pile.id}: no research figure`);
  else {
    if (!within(res.usd, r.usd)) bad.push(`${pile.id}: usd ${res.usd} vs research ${r.usd}`);
    if (!within(res.parts.businessPac, r.businessPac)) bad.push(`${pile.id}: business PACs ${res.parts.businessPac} vs research ${r.businessPac}`);
    if (!within(res.parts.bigCheques, r.bigCheques)) bad.push(`${pile.id}: $2,000+ cheques ${res.parts.bigCheques} vs research ${r.bigCheques}`);
    if (r.receipts && res.receipts && !within(res.receipts, r.receipts)) bad.push(`${pile.id}: receipts ${res.receipts} vs research ${r.receipts}`);
  }
  if (!within(res.usd, pile.money?.usd ?? 0)) bad.push(`${pile.id}: usd ${res.usd} vs shared/piles.js ${pile.money?.usd}`);
  return bad;
}

// The reviewed-diff lines for shared/piles.js (never applied by this script). A change under $100 is cents-rounding
// (research printed whole dollars of each half) and moves size by under 0.0002%, so it is not proposed.
export const DIFF_MIN = 100;
export function diffLines(pile, res, asOf) {
  const m = pile.money || {};
  if (Math.abs((m.usd ?? 0) - res.usd) < DIFF_MIN) return [];
  const pct = m.usd ? ((res.usd - m.usd) / m.usd) * 100 : 0;
  return [
    `  ${pile.id} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%, size ${sizeFor(m.usd || 0).toFixed(3)} → ${sizeFor(res.usd).toFixed(3)})`,
    `-   money: { usd: ${m.usd}, asOf: '${m.asOf}', src: BIG, window: '${m.window}' },`,
    `+   money: { usd: ${res.usd}, asOf: '${asOf || m.asOf}', src: BIG, window: '${m.window}' },`,
  ];
}

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
export function loadExclude(dir = OUT) {
  const p = join(dir, 'exclude.json');
  return existsSync(p) ? readJson(p).ids || {} : {};
}

// ---- CLI -----------------------------------------------------------------------------------------------------

function parseArgs(argv) {
  const a = { offline: false, check: false, write: false, diff: false, quiet: false, only: null, cache: null, out: OUT };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--offline') a.offline = true;
    else if (k === '--check') a.check = true;
    else if (k === '--write') a.write = true;
    else if (k === '--diff') a.diff = true;
    else if (k === '--quiet') a.quiet = true;
    else if (k === '--only') a.only = argv[++i].split(',');
    else if (k === '--cache') a.cache = resolve(argv[++i]);
    else if (k === '--out') a.out = resolve(argv[++i]);
    else if (k === '--help' || k === '-h') a.help = true;
    else throw new Error(`unknown option ${k}`);
  }
  return a;
}

export async function main(argv = process.argv.slice(2), env = process.env, log = console.log) {
  const a = parseArgs(argv);
  if (a.help) { log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 25).join('\n')); return 0; }
  const piles = PILES.filter((p) => p.money?.src === 'fec' && FEC[p.id] && (!a.only || a.only.includes(p.id)));
  if (a.only) for (const id of a.only) if (!piles.some((p) => p.id === id)) throw new Error(`no FEC pile ${id}`);
  const key = env.FEC_API_KEY;
  if (!a.offline) {
    if (!key) { log('A live run needs the owner\'s api.data.gov key in FEC_API_KEY (BUILD-SPEC §5.10). Use --offline for the fixtures.'); return 2; }
    if (key === 'DEMO_KEY') { log('DEMO_KEY allows about 10 calls an hour on api.open.fec.gov; a run needs about 25. Use the owner\'s key.'); return 2; }
  }
  const cacheDir = a.cache || (a.offline ? FIXTURES : LIVE_CACHE);
  const exclude = loadExclude(a.out);
  const fails = [];
  const rows = [];
  const diff = [];
  for (const pile of piles) {
    let cache;
    if (a.offline) {
      const p = join(cacheDir, `${pile.id}.json`);
      if (!existsSync(p)) { fails.push(`${pile.id}: no cache file ${p}`); continue; }
      cache = readJson(p);
    } else {
      cache = await fetchPile(pile, key);
      mkdirSync(cacheDir, { recursive: true });
      writeFileSync(join(cacheDir, `${pile.id}.json`), JSON.stringify(cache, null, 1) + '\n');
    }
    const res = compute(cache, exclude);
    const out = outputFor(pile, cache, res, a.offline ? 'offline-fixture' : 'live');
    if (!a.offline || a.write) {
      mkdirSync(a.out, { recursive: true });
      writeFileSync(join(a.out, `${pile.id}.json`), JSON.stringify(out, null, 1) + '\n');
    }
    rows.push([pile.id, res.usd, res.parts.businessPac, res.parts.bigCheques, out.size, out.L, res.share, res.dropped.excluded.length]);
    if (a.check) {
      fails.push(...checkPile(pile, res));
      fails.push(...nameLeaks(cache).map((s) => `${pile.id} cache: ${s}`));
      fails.push(...nameLeaks(out).map((s) => `${pile.id} output: ${s}`));
    }
    if (a.diff) diff.push(...diffLines(pile, res, a.offline ? null : out.coverageEnd || out.fetched));
  }
  if (a.check && existsSync(a.out)) {
    // every file already in the output folder (and the live cache) must be name-free too
    for (const dir of [a.out, join(a.out, 'cache')]) {
      if (!existsSync(dir)) continue;
      for (const f of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
        fails.push(...nameLeaks(readJson(join(dir, f))).map((s) => `${join(dir, f).slice(ROOT.length + 1)}: ${s}`));
      }
    }
  }
  if (!a.quiet) {
    const fmt = (n) => (n == null ? '-' : typeof n === 'number' ? n.toLocaleString('en-US') : n);
    log(`FEC big money (${a.offline ? `offline, ${cacheDir.slice(ROOT.length + 1) || cacheDir}` : 'live'})`);
    log(['pile', 'usd', 'businessPac', '$2000+', 'size', 'L', 'share', 'excluded'].join('\t'));
    for (const r of rows) log(r.map(fmt).join('\t'));
    if (a.diff) log(diff.length ? `\nshared/piles.js (review, then apply by hand):\n${diff.join('\n')}` : '\nshared/piles.js: no change');
  }
  if (a.check) {
    if (fails.length) { log(`\nCHECK FAILED (${fails.length}):\n  ${fails.join('\n  ')}`); return 1; }
    log(`\ncheck ok: ${rows.length} piles within ${TOL * 100}% of research (${RESEARCH_SRC}) and shared/piles.js; no names in cache or output`);
  }
  return fails.length && !a.check ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then((code) => process.exit(code), (e) => { console.error(e.message); process.exit(1); });
}
