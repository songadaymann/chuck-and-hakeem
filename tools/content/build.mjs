#!/usr/bin/env node
// Publishes content/ to public/content/people/<id>.json, one file per person (BUILD-SPEC §1 "Content", §2.7, K1).
//
//   node tools/content/build.mjs                      stamped items only, into public/content (this is what ships)
//   node tools/content/build.mjs --draft              drafts too (each marked draft:true), into a scratch folder
//   node tools/content/build.mjs [--draft] --out <dir> [--content <dir>]
//
// A build without --draft leaves out every item whose `ok` is null, so nothing unstamped reaches players.
// A --draft build is for the owner's review and for client work; it refuses to write into public/content, and
// check.mjs fails if a draft file is ever found there. Output is compact JSON with a trailing newline, in a fixed
// key order, so check.mjs can compare it byte for byte.
//
// Published shape (v1):
//   { v, id, piles:[{id,w}], name, short, state, district?, chamber, party, bioguide, head,
//     primary:{date,inferred,text,src}|{date,inferred}|null, facts:[{k,text,src,asOf}], receipts:[{k,text,src,at?,usd?,window?,asOf?}],
//     waysOut:[{k,text,src?}], call:{ask?,silent?,other?}, caucus:{said,date,text,src}|null,
//     lines:{situation:[text]}, shared:{situation:[text]}, duets:[{with,voices,set}], draft? }
// `head` is the served path (/models/world/<bust>.glb). Sites, finds and the calendar are not published here: the
// client imports content/sites and content/calendar at build time (C4, C6, C8).
import { mkdirSync, writeFileSync, readdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const STAMPERS = ['jonathan', 'live'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const jsonFiles = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : []);

// A stamp: { by: 'jonathan'|'live', at: 'YYYY-MM-DD', ref? }. 'live' = shipped in the live game at commit `ref`.
export function stampProblem(ok) {
  if (ok === undefined) return 'unstamped (no ok key)';
  if (ok === null) return null;
  if (typeof ok !== 'object' || Array.isArray(ok)) return `bad stamp ${JSON.stringify(ok)}`;
  if (!STAMPERS.includes(ok.by)) return `stamp by "${ok.by}" (must be ${STAMPERS.join(' or ')})`;
  if (!DATE.test(ok.at || '')) return `stamp date "${ok.at}"`;
  if (ok.by === 'live' && !/@[0-9a-f]{7,40}$/.test(ok.ref || '')) return 'a live stamp needs ref "<file>@<commit>"';
  return null;
}
// Load everything under a content directory.
export function loadContent(dir) {
  const people = {}, sites = {}, voices = {};
  for (const f of jsonFiles(join(dir, 'people'))) people[f.replace(/\.json$/, '')] = readJson(join(dir, 'people', f));
  for (const f of jsonFiles(join(dir, 'sites'))) sites[f.replace(/\.json$/, '')] = readJson(join(dir, 'sites', f));
  for (const f of jsonFiles(join(dir, 'voices'))) voices[f.replace(/\.json$/, '')] = readJson(join(dir, 'voices', f));
  const opt = (p) => (existsSync(join(dir, p)) ? readJson(join(dir, p)) : null);
  return { people, sites, voices, caucus: opt('caucus/2026-leader-vote.json'), calendar: opt('calendar/fec-reports.json'), dir };
}


export const V = 1;
const ok = (x) => x && x.ok != null && stampProblem(x.ok) === null;

// Keep an item if it is stamped, or (draft build) if it is a draft. Strips `ok`; marks drafts.
function keep(x, draft, fields) {
  if (!x) return null;
  const isOk = ok(x);
  if (!isOk && !(draft && x.ok === null)) return null;
  const o = {};
  for (const f of fields) if (x[f] !== undefined) o[f] = x[f];
  if (!isOk) o.draft = true;
  return o;
}
// Merge the sets of all stamped blocks (or drafts too) into one { situation: [text] }.
function merge(blocks, draft) {
  const out = {};
  for (const b of blocks || []) {
    if (!(ok(b) || (draft && b?.ok === null))) continue;
    for (const [k, list] of Object.entries(b.set || {})) (out[k] ||= []).push(...list);
  }
  return out;
}

export function buildPerson(p, C, { draft = false } = {}) {
  const FACT = ['k', 'text', 'src', 'asOf'], REC = ['k', 'text', 'src', 'at', 'usd', 'window', 'asOf'];
  let primary = null;
  if (p.primary) {
    const t = keep(p.primary, draft, ['date', 'inferred', 'text', 'src']);
    primary = t || { date: p.primary.date, inferred: !!p.primary.inferred };   // the date itself is registry data
  }
  const call = {};
  for (const [k, x] of Object.entries(p.call || {})) { const t = keep(x, draft, ['text', 'src']); if (t) call[k] = t; }
  const c = (C.caucus?.entries || []).find((e) => p.piles.some((x) => x.id === e.pile));
  const shared = {}, duets = [];
  for (const v of Object.values(C.voices || {})) {
    for (const [k, list] of Object.entries(merge(v.lines, draft))) (shared[k] ||= []).push(...list);
    for (const b of v.duets || []) {
      if (!(ok(b) || (draft && b?.ok === null))) continue;
      if (!Object.values(b.voices || {}).includes(p.id)) continue;
      duets.push({ with: Object.values(b.voices).filter((id) => id !== p.id), voices: b.voices, set: b.set, ...(ok(b) ? {} : { draft: true }) });
    }
  }
  const o = {
    v: V, id: p.id, piles: p.piles.map(({ id, w }) => ({ id, w })), name: p.name, short: p.short, state: p.state,
    ...(p.district ? { district: p.district } : {}), chamber: p.chamber, party: p.party, bioguide: p.bioguide,
    head: p.head ? p.head.replace(/^public\//, '/') : null,
    primary,
    facts: (p.facts || []).map((x) => keep(x, draft, FACT)).filter(Boolean),
    receipts: (p.receipts || []).map((x) => keep(x, draft, REC)).filter(Boolean),
    waysOut: (p.waysOut || []).map((x) => keep(x, draft, ['k', 'text', 'src'])).filter(Boolean),
    call,
    caucus: c ? keep(c, draft, ['said', 'date', 'text', 'src']) : null,
    lines: merge(p.lines, draft),
    shared,
    duets,
  };
  if (draft) o.draft = true;
  return o;
}

export function buildAll(C, opts = {}) {
  const out = {};
  for (const [id, p] of Object.entries(C.people)) out[id] = buildPerson(p, C, opts);
  return out;
}

// Write the files; returns the list of paths written.
export function writeBuild(outDir, built) {
  const dir = join(outDir, 'people');
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(dir)) if (f.endsWith('.json') && !(f.replace(/\.json$/, '') in built)) rmSync(join(dir, f));
  const paths = [];
  for (const [id, o] of Object.entries(built)) {
    const p = join(dir, `${id}.json`);
    writeFileSync(p, JSON.stringify(o) + '\n');
    paths.push(p);
  }
  return paths;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2);
  const arg = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  const draft = a.includes('--draft');
  const pub = resolve(ROOT, 'public/content');
  const out = resolve(arg('--out') || (draft ? join(tmpdir(), 'keep-digging-content-draft') : pub));
  if (draft && (out === pub || out.startsWith(pub + '/'))) {
    console.error('build: a --draft build never goes into public/content (unstamped text would ship). Use --out <scratch dir>.');
    process.exit(2);
  }
  const C = loadContent(resolve(arg('--content') || join(ROOT, 'content')));
  const paths = writeBuild(out, buildAll(C, { draft }));
  for (const p of paths) console.log('wrote ' + p);
  console.log(`build: ${paths.length} file(s)${draft ? ' (DRAFT: not for publishing)' : ''} in ${out}`);
}
