#!/usr/bin/env node
// Checks the hand-written content in content/ against the registry (shared/piles.js, shared/wire-lock.json) and its
// own rules (BUILD-SPEC §2.1, §2.7, K1). Pure Node, no network.
//
//   node tools/content/check.mjs                  exit 1 on any error; drafts (ok:null) are counted, not errors
//   node tools/content/check.mjs --strict         drafts are errors too (the release gate, once the owner has stamped)
//   node tools/content/check.mjs --content <dir> --lock <file> --base-lock <file> --public <dir>   (tests, fixtures)
//
// What it checks:
// - wire lock: wire-lock.json equals piles.js; append-only against the file at `git merge-base HEAD origin/main`
//   (a missing base file is tolerated only when wire-lock.json is itself new in this branch); persons below EVENT_W0;
//   no w reused. Every people file's piles[].w equals the registry and the lock (a moved w fails).
// - people: one file per person (Schumer's file covers schumer-ny and the archived chuck-capitol); every person pile
//   covered exactly once; bioguide well-formed, known (public/data/reps/members.json or KNOWN_FORMER below) and equal
//   to piles.js; state, name, head path and primary date agree with piles.js; the money receipt equals piles.js money.
// - every fact, receipt, primary note, way out, call text and caucus entry has an `ok` key: an owner stamp, or null
//   (a draft). Facts, receipts, primary notes and caucus entries need at least one https source (a missing src fails).
// - every block of spoken lines, duets and finds carries a stamp (an unstamped line fails) and passes lint-lines.mjs.
// - caucus: public statements only (said-yes | said-no | not-said), each with a source and a date; no inferred vote.
// - calendar: content/calendar/fec-reports.json lists exactly shared/piles.js DUES.
// - sites: one file per site in SITES; palette colours are #rrggbb.
// - no ballot box anywhere in content/.
// - public/content/people/*.json is exactly what `build.mjs` (no --draft) makes from content/ (so nothing stale and
//   nothing unstamped is published).
// - content/fec/<id>.json (K3), when present, agrees with piles.js money (a warning: piles.js changes only by a
//   reviewed diff).
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PILES, SITES, EVENT_W0, NONE_W, DUES, siteById } from '../../shared/piles.js';
import { lintSet, lintDuets, lintFinds, lintText, BALLOT } from './lint-lines.mjs';
import { loadContent, stampProblem, buildAll, ROOT } from './build.mjs';

export { ROOT };
export const LOCK_PATH = 'shared/wire-lock.json';

// Bioguide ids that are real but not in the current-Congress phone book (public/data/reps/members.json).
// Each needs a source. Brown served 2007-2025 and returns on 2026-12-15.
export const KNOWN_FORMER = {
  B000944: { name: 'Sherrod Brown', src: 'https://bioguide.congress.gov/search/bio/B000944' },
};

export const SAID = ['said-yes', 'said-no', 'not-said'];
export const WAYS = ['retire', 'primary', 'stepaside', 'changed', 'in', 'out'];
const DATE = /^\d{4}-\d{2}-\d{2}$/, MONTH = /^\d{4}-\d{2}(-\d{2})?$/;
const INFER = /\b(PROBABL\w*|LIKELY|PRESUM\w*|INFER\w*|MUST HAVE|BELIEVED TO|THOUGHT TO|REPORTEDLY|SOURCES SAY|SILENT SIXTEEN)\b/i;
const CAUCUS_KEYS = ['pile', 'said', 'date', 'text', 'src', 'verify', 'ok'];

const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const jsonFiles = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : []);
const isUrl = (s) => typeof s === 'string' && /^https:\/\/[^\s]+\.[^\s]+$/.test(s);
const localDate = (iso) => (typeof iso === 'string' ? iso.slice(0, 10) : null);   // primary is written with its own offset


// Every string anywhere in a JSON value, with its path.
function* strings(v, path = '') {
  if (typeof v === 'string') yield [path, v];
  else if (Array.isArray(v)) for (let i = 0; i < v.length; i++) yield* strings(v[i], `${path}[${i}]`);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (BALLOT.test(k)) yield [`${path}.${k}`, k]; yield* strings(x, `${path}.${k}`); }
}

function knownBioguides(root) {
  const ids = new Set(Object.keys(KNOWN_FORMER));
  const p = join(root, 'public/data/reps/members.json');
  if (existsSync(p)) {
    const m = readJson(p);
    for (const r of Object.values(m.house || {})) if (r?.id) ids.add(r.id);
    for (const list of Object.values(m.senate || {})) for (const r of list || []) if (r?.id) ids.add(r.id);
  }
  return ids;
}

function baseLockFromGit(root) {
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  let base;
  try { base = git('merge-base', 'HEAD', 'origin/main'); } catch (e) { return { skip: 'no origin/main merge base' }; }
  try { return { lock: JSON.parse(git('show', `${base}:${LOCK_PATH}`)) }; } catch (e) { /* fall through */ }
  let inBase = true;
  try { git('cat-file', '-e', `${base}:${LOCK_PATH}`); } catch (e) { inBase = false; }
  return inBase ? { error: 'wire-lock.json exists at the merge base but could not be read' } : { skip: 'wire-lock.json is new in this branch' };
}

// opts: { root, content (dir), lock (object|path), baseLock (object|path|false), publicDir, strict, piles, buildPerson }
export async function checkContent(opts = {}) {
  const root = opts.root || ROOT;
  const dir = opts.content || join(root, 'content');
  const piles = opts.piles || PILES;
  const E = [], W = [], drafts = [];
  const err = (m) => E.push(m), warn = (m) => W.push(m);
  const pileById = new Map(piles.map((p) => [p.id, p]));

  // ---- wire lock
  const lock = typeof opts.lock === 'object' && opts.lock ? opts.lock : readJson(opts.lock || join(root, LOCK_PATH));
  const ws = piles.map((p) => p.w);
  if (new Set(ws).size !== ws.length) err('registry: a wire number is used twice');
  for (const p of piles) {
    if (!Number.isInteger(p.w) || p.w < 0 || p.w >= NONE_W) err(`registry: ${p.id} has a bad w ${p.w}`);
    if (p.kind === 'person' && !(p.w < EVENT_W0)) err(`registry: person ${p.id} w ${p.w} must be < ${EVENT_W0}`);
    if (!(p.id in lock)) err(`wire-lock: ${p.id} missing`);
    else if (lock[p.id] !== p.w) err(`wire-lock: ${p.id} is w ${lock[p.id]} in the lock but w ${p.w} in piles.js (moved w)`);
  }
  for (const id of Object.keys(lock)) if (!pileById.has(id)) err(`wire-lock: ${id} is locked but not in piles.js (a w is never removed)`);
  if (new Set(Object.values(lock)).size !== Object.keys(lock).length) err('wire-lock: a wire number is used twice');
  let base = opts.baseLock;
  if (base === undefined) base = baseLockFromGit(root);
  else if (typeof base === 'string') base = { lock: readJson(base) };
  else if (base && !base.lock && !base.skip && !base.error) base = { lock: base };
  if (base && base.error) err(`wire-lock: ${base.error}`);
  if (base && base.lock) {
    for (const [id, w] of Object.entries(base.lock)) if (lock[id] !== w) err(`wire-lock: ${id} moved from w ${w} (base) to ${lock[id]}`);
    const oldW = new Set(Object.values(base.lock));
    for (const [id, w] of Object.entries(lock)) if (!(id in base.lock) && oldW.has(w)) err(`wire-lock: ${id} reuses w ${w}`);
  }

  const C = loadContent(dir);

  // ---- no ballot box, anywhere
  for (const [name, obj] of [['people', C.people], ['sites', C.sites], ['voices', C.voices], ['caucus', C.caucus], ['calendar', C.calendar]]) {
    for (const [path, s] of strings(obj, name)) if (BALLOT.test(s)) err(`${path}: ballot box`);
  }

  // ---- people
  const known = knownBioguides(root);
  const covered = new Map();
  const item = (where, x, { needSrc = true, needText = true } = {}) => {
    if (!x || typeof x !== 'object') { err(`${where}: missing`); return; }
    const sp = stampProblem(x.ok);
    if (sp) err(`${where}: ${sp}`);
    else if (x.ok === null) drafts.push(where);
    if (needText && !(typeof x.text === 'string' && x.text.trim())) err(`${where}: no text`);
    if (needSrc) {
      if (!Array.isArray(x.src) || !x.src.length) err(`${where}: missing src`);
      else x.src.forEach((u, i) => { if (!isUrl(u)) err(`${where}: src[${i}] is not an https URL: ${JSON.stringify(u)}`); });
    } else if (x.src !== undefined && (!Array.isArray(x.src) || x.src.some((u) => !isUrl(u)))) err(`${where}: bad src`);
    if (typeof x.text === 'string' && /[a-z]/.test(x.text)) warn(`${where}: text is not all capitals`);
  };
  const lineBlocks = (where, blocks, lint) => {
    if (!Array.isArray(blocks)) { err(`${where}: must be an array of { ok, set } blocks`); return; }
    blocks.forEach((b, i) => {
      const w = `${where}[${i}]`;
      const sp = stampProblem(b?.ok);
      if (b?.ok == null || sp) err(`${w}: ${sp || 'unstamped line block (lines are only added once stamped)'}`);
      E.push(...lint(b?.set, w, b));
    });
  };

  for (const [fileId, p] of Object.entries(C.people)) {
    const at = `people/${fileId}.json`;
    if (p.id !== fileId) err(`${at}: id "${p.id}" must equal the file name`);
    if (!Array.isArray(p.piles) || !p.piles.length) { err(`${at}: piles must list { id, w }`); continue; }
    if (!p.piles.some((x) => x.id === p.id)) err(`${at}: its own id must be one of its piles`);
    for (const x of p.piles) {
      const r = pileById.get(x.id);
      if (!r) { err(`${at}: pile ${x.id} is not in piles.js`); continue; }
      if (r.kind !== 'person') err(`${at}: pile ${x.id} is not a person pile`);
      if (x.w !== r.w) err(`${at}: pile ${x.id} has w ${x.w}, piles.js says ${r.w} (moved w)`);
      if (x.id in lock && x.w !== lock[x.id]) err(`${at}: pile ${x.id} has w ${x.w}, wire-lock says ${lock[x.id]} (moved w)`);
      if (covered.has(x.id)) err(`${at}: pile ${x.id} is also in people/${covered.get(x.id)}.json`);
      covered.set(x.id, fileId);
    }
    const rec = pileById.get(p.id);
    if (!rec) continue;
    if (p.short !== rec.name) err(`${at}: short "${p.short}" must equal the pile's name "${rec.name}"`);
    const site = siteById.get(rec.site);
    if (site?.st && p.state !== site.st) err(`${at}: state ${p.state} but the pile is at ${site.id} (${site.st})`);
    if (!/^[A-Z][0-9]{6}$/.test(p.bioguide || '')) err(`${at}: bioguide "${p.bioguide}" is not well-formed`);
    else if (!known.has(p.bioguide)) err(`${at}: unknown bioguide ${p.bioguide} (not in members.json or KNOWN_FORMER)`);
    if (rec.bioguide && p.bioguide !== rec.bioguide) err(`${at}: bioguide ${p.bioguide} but piles.js says ${rec.bioguide}`);
    for (const x of p.piles) { const r = pileById.get(x.id); if (r?.bioguide && r.bioguide !== p.bioguide) err(`${at}: pile ${x.id} has bioguide ${r.bioguide}`); }
    if (rec.bust && p.head !== `public/models/world/${rec.bust.id}.glb`) err(`${at}: head "${p.head}" must be public/models/world/${rec.bust.id}.glb`);
    if (rec.primary) {
      if (!p.primary) err(`${at}: piles.js has a primary but the file has none`);
      else {
        if (p.primary.date !== localDate(rec.primary)) err(`${at}: primary ${p.primary.date} but piles.js says ${localDate(rec.primary)}`);
        item(`${at} primary`, p.primary);
      }
    } else if (p.primary) err(`${at}: primary given but piles.js has none for ${p.id}`);
    for (const k of ['facts', 'receipts', 'waysOut']) if (!Array.isArray(p[k])) err(`${at}: ${k} must be an array`);
    (p.facts || []).forEach((x, i) => {
      item(`${at} facts[${i}]`, x);
      if (x?.asOf !== undefined && !DATE.test(x.asOf)) err(`${at} facts[${i}]: asOf "${x.asOf}"`);
    });
    let sawMoney = false;
    (p.receipts || []).forEach((x, i) => {
      const w = `${at} receipts[${i}]`;
      item(w, x);
      if (x?.at !== undefined && !MONTH.test(x.at)) err(`${w}: at "${x.at}" (YYYY-MM or YYYY-MM-DD)`);
      if (x?.k === 'money') {
        sawMoney = true;
        if (!rec.money) err(`${w}: money receipt but piles.js has no money for ${p.id}`);
        else {
          if (x.usd !== rec.money.usd) err(`${w}: usd ${x.usd} but piles.js says ${rec.money.usd}`);
          if (x.window !== rec.money.window) err(`${w}: window ${x.window} but piles.js says ${rec.money.window}`);
        }
      }
    });
    if (rec.money && !sawMoney) err(`${at}: no money receipt for a pile sized by money`);
    (p.waysOut || []).forEach((x, i) => {
      if (!WAYS.includes(x?.k)) err(`${at} waysOut[${i}]: kind "${x?.k}" (one of ${WAYS.join(' ')})`);
      item(`${at} waysOut[${i}]`, x, { needSrc: false });
    });
    if (!p.call || typeof p.call !== 'object') err(`${at}: call must be an object { ask, silent, other }`);
    else for (const [k, x] of Object.entries(p.call)) {
      if (!['ask', 'silent', 'other'].includes(k)) err(`${at} call.${k}: unknown key`);
      if (x !== null) item(`${at} call.${k}`, x, { needSrc: false });
    }
    lineBlocks(`${at} lines`, p.lines || [], (set, w) => lintSet(set, w));
  }
  for (const r of piles) if (r.kind === 'person' && !covered.has(r.id)) err(`people: no file covers pile ${r.id}`);

  // ---- shared voices and duets
  for (const [vid, v] of Object.entries(C.voices)) {
    const at = `voices/${vid}.json`;
    lineBlocks(`${at} lines`, v.lines || [], (set, w) => lintSet(set, w));
    lineBlocks(`${at} duets`, v.duets || [], (set, w, b) => {
      const out = [];
      if (!b?.voices || typeof b.voices !== 'object') return [`${w}: voices must map each voice name to a people id`];
      for (const [name, id] of Object.entries(b.voices)) if (!C.people[id]) out.push(`${w}: voice ${name} -> ${id} has no people file`);
      return out.concat(lintDuets(set, w, Object.keys(b.voices)));
    });
  }

  // ---- caucus: public statements only
  if (!C.caucus) err('caucus/2026-leader-vote.json is missing');
  else {
    const seen = new Set();
    (C.caucus.entries || []).forEach((x, i) => {
      const w = `caucus entries[${i}]`;
      for (const k of Object.keys(x || {})) if (!CAUCUS_KEYS.includes(k)) err(`${w}: field "${k}" is not allowed (public statements only: ${CAUCUS_KEYS.join(' ')})`);
      if (!SAID.includes(x?.said)) err(`${w}: said "${x?.said}" is not a public statement (${SAID.join(' | ')})`);
      if (!pileById.has(x?.pile)) err(`${w}: pile ${x?.pile} is not in piles.js`);
      if (seen.has(x?.pile)) err(`${w}: ${x?.pile} listed twice`);
      seen.add(x?.pile);
      if (!DATE.test(x?.date || '')) err(`${w}: needs the date of the statement`);
      item(w, x);
      if (INFER.test(x?.text || '') || INFER.test(x?.verify || '')) err(`${w}: reads as an inferred vote, not a public statement`);
    });
  }

  // ---- calendar
  if (!C.calendar) err('calendar/fec-reports.json is missing');
  else {
    const dates = (C.calendar.dues || []).map((d) => d.date);
    if (JSON.stringify(dates) !== JSON.stringify(DUES)) err(`calendar: dues ${JSON.stringify(dates)} must equal piles.js DUES ${JSON.stringify(DUES)}`);
    (C.calendar.dues || []).forEach((d, i) => {
      if (d.checked && (!Array.isArray(d.src) || !d.src.length || d.src.some((u) => !isUrl(u)))) err(`calendar dues[${i}]: checked needs an https src`);
      if (!d.checked) drafts.push(`calendar dues[${i}] ${d.date} (not checked)`);
    });
  }

  // ---- sites
  for (const s of SITES) if (!C.sites[s.id]) err(`sites/${s.id}.json is missing`);
  for (const [sid, s] of Object.entries(C.sites)) {
    const at = `sites/${sid}.json`;
    if (!siteById.has(sid)) err(`${at}: no such site in piles.js`);
    if (s.id !== sid) err(`${at}: id must equal the file name`);
    for (const [k, c] of Object.entries(s.palette || {})) if (!/^#[0-9a-f]{6}$/i.test(c)) err(`${at} palette.${k}: "${c}"`);
    if (s.postcard) {
      const sp = stampProblem(s.postcard.ok);
      if (sp) err(`${at} postcard: ${sp}`); else if (s.postcard.ok === null) drafts.push(`${at} postcard`);
      for (const p of lintText(s.postcard.text)) err(`${at} postcard: ${p}`);
    }
    (s.finds || []).forEach((b, i) => {
      const sp = stampProblem(b?.ok);
      if (sp) err(`${at} finds[${i}]: ${sp}`); else if (b.ok === null) drafts.push(`${at} finds[${i}]`);
      E.push(...lintFinds(b?.set, `${at} finds[${i}]`));
    });
  }

  // ---- K3's FEC output, when present: a warning, since piles.js changes only by a reviewed diff
  for (const r of piles) {
    const f = join(root, 'content/fec', `${r.id}.json`);
    if (!r.money || !existsSync(f)) continue;
    try {
      const x = readJson(f), usd = x.usd ?? x.score ?? x.money?.usd;
      // up to $1 apart is cents rounding
      if (typeof usd === 'number' && Math.abs(usd - r.money.usd) > 1) warn(`fec/${r.id}.json says $${usd}, piles.js says $${r.money.usd}: review a piles.js diff`);
    } catch (e) { warn(`fec/${r.id}.json: ${e.message}`); }
  }

  // ---- what is published must be exactly the stamped build of what is here
  const pub = opts.publicDir === undefined ? join(root, 'public/content') : opts.publicDir;
  if (pub && E.length === 0) {
    const want = buildAll(C, { draft: false });
    const have = jsonFiles(join(pub, 'people'));
    for (const id of Object.keys(want)) {
      const f = join(pub, 'people', `${id}.json`);
      if (!existsSync(f)) { err(`public/content/people/${id}.json missing: run node tools/content/build.mjs`); continue; }
      const text = readFileSync(f, 'utf8');
      if (/"draft"\s*:\s*true/.test(text)) err(`public/content/people/${id}.json holds drafts: only a build without --draft may be published`);
      else if (text !== JSON.stringify(want[id]) + '\n') err(`public/content/people/${id}.json is stale: run node tools/content/build.mjs`);
    }
    for (const f of have) if (!(f.replace(/\.json$/, '') in want)) err(`public/content/people/${f} has no source in content/people`);
  }

  if (opts.strict) for (const d of drafts) err(`draft, not stamped: ${d}`);
  return { errors: E, warnings: W, drafts };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2);
  const arg = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  const r = await checkContent({
    content: arg('--content'), lock: arg('--lock'), publicDir: arg('--public'), strict: a.includes('--strict'),
    baseLock: a.includes('--no-base') ? false : arg('--base-lock'),
  });
  for (const w of r.warnings) console.log('WARN  ' + w);
  for (const e of r.errors) console.log('ERROR ' + e);
  console.log(`content check: ${r.errors.length} error(s), ${r.warnings.length} warning(s), ${r.drafts.length} draft item(s) awaiting an owner stamp`);
  process.exit(r.errors.length ? 1 : 0);
}
