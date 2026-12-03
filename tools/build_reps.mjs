// Builds the data behind "CALL YOUR REPS" (src/plugins/reps.js): who sits in Congress today, their Washington and
// district office phones, which congressional district(s) each ZIP code touches, the civic deadlines per state and the
// stamped call scripts. Sources, licences and caveats: tools/REPS-DATA.md.
//   node tools/build_reps.mjs              download the source files into assets-src/reps/ and rebuild public/data/reps/
//   node tools/build_reps.mjs --offline    rebuild from the copies already downloaded
//   node tools/build_reps.mjs --raw <dir>  keep the downloads in <dir> instead of assets-src/reps/
//   node tools/build_reps.mjs --congress 120   after 2027-01-03 (see REBUILD below and content/reps/redistricted-120.json)
//   node tools/build_reps.mjs --draft <dir>    also write civic and script DRAFTS to <dir> (never into public/), for review
//   node tools/build_reps.mjs --lint       no network: check content/civic, content/calls, content/reps and the built files
//   node tools/build_reps.mjs --check [zip,zip,...|random:N] [--min N]   compare with house.gov's own ZIP lookup
// Node 22, no dependencies. Every request carries a generic user agent and nothing else: no key, no names, no cookies.
// Run it again whenever a seat changes hands, and on the REBUILD dates below.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : ''; };
const RAW = opt('--raw') ? path.resolve(opt('--raw')) : path.join(ROOT, 'assets-src/reps');
const OUT = opt('--out') ? path.resolve(opt('--out')) : path.join(ROOT, 'public/data/reps');   // --out <dir>: trial builds
const CONTENT = path.join(ROOT, 'content');
const CONGRESS = Number(opt('--congress') || 119);
// Census ZCTA x congressional district relationship files published so far. When the 120th one appears, add it here.
const CD_FILES = { 119: 'tab20_cd11920_zcta520_natl.txt' };
const CD_CONGRESS = CD_FILES[CONGRESS] ? CONGRESS : Math.max(...Object.keys(CD_FILES).map(Number));
const CD_FILE = CD_FILES[CD_CONGRESS];
// Dates after which a build made earlier is stale. --lint warns once the date has passed and the build predates it.
const REBUILD = [
  { date: '2026-12-15', why: 'Sherrod Brown (OH) takes the seat Jon Husted holds by appointment (Ohio law: the appointee serves until December 15)' },
  { date: '2027-01-03', why: 'the 120th Congress is seated: rebuild with --congress 120 (redistricted states lose their ZIP -> district rows until a 120th Census file exists)' },
];
const UA = { 'user-agent': 'Mozilla/5.0 (compatible; public-data-build)' };
const SOURCES = {
  'MemberData.xml': 'https://clerk.house.gov/xml/lists/MemberData.xml',                           // Clerk of the House: every seat, vacancies included
  'senators_cfm.xml': 'https://www.senate.gov/general/contact_information/senators_cfm.xml',      // Secretary of the Senate
  'legislators-current.json': 'https://unitedstates.github.io/congress-legislators/legislators-current.json',   // second opinion on every phone; who caucuses with whom
  'legislators-district-offices.json': 'https://unitedstates.github.io/congress-legislators/legislators-district-offices.json',   // CC0: offices back home
  [CD_FILE]: `https://www2.census.gov/geo/docs/maps-data/data/rel2020/cd-sld/${CD_FILE}`,         // Census: 2020 ZCTAs x districts
  'state.txt': 'https://www2.census.gov/geo/docs/reference/state.txt',                            // Census: FIPS code -> postal code, name
};
const EAC = 'https://www.eac.gov/sites/default/files/eac_assets/1/6/Federal_Voter_Registration_ENG.pdf';
const read = (f) => fs.readFileSync(path.join(RAW, f), 'utf8').replace(/^﻿/, '');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const tag = (s, t) => { const m = s.match(new RegExp(`<${t}(?: [^>]*)?>([\\s\\S]*?)</${t}>`)); return m ? m[1].replace(/&amp;/g, '&').replace(/&apos;|&#39;/g, "'").replace(/\s+/g, ' ').trim() : ''; };
const digits = (p) => (p || '').replace(/\D/g, '');
const dash = (d) => `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
// Only a number that looks like a Capitol Hill line is ever published as a Washington number; anything else falls back to the switchboard.
const phone = (p) => { const d = digits(p); return /^20222[456]\d{4}$/.test(d) ? dash(d) : ''; };
// A district office number: any well-formed North American number (area code and exchange cannot start with 0 or 1).
const localPhone = (p) => { const d = digits(p).replace(/^1(?=\d{10}$)/, ''); return /^[2-9]\d\d[2-9]\d{6}$/.test(d) ? dash(d) : ''; };
const today = () => new Date().toLocaleDateString('en-CA');
const DATE = /^\d{4}-\d\d-\d\d$/;
const warn = [];

if (args.includes('--check')) { await check(opt('--check')); process.exit(0); }
if (args.includes('--lint')) process.exit(lint() ? 0 : 1);

fs.mkdirSync(RAW, { recursive: true }); fs.mkdirSync(OUT, { recursive: true });
const fetched = {};
if (!args.includes('--offline')) for (const [file, url] of Object.entries(SOURCES)) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  fs.writeFileSync(path.join(RAW, file), Buffer.from(await r.arrayBuffer()));
  fetched[file] = r.headers.get('last-modified') || '';
  console.log('downloaded', file, fetched[file] && `(last modified ${fetched[file]})`);
}

// ---- states
const fips = {}, states = {};
for (const l of read('state.txt').trim().split('\n').slice(1)) { const [code, usps, name] = l.split('|'); fips[code] = usps; states[usps] = name; }

// ---- the second opinion: congress-legislators, by Bioguide id
const second = new Map(readJson(path.join(RAW, 'legislators-current.json')).map((p) => [p.id.bioguide, p.terms.at(-1)]));
const letter = (party) => ({ Democrat: 'D', Republican: 'R', Independent: 'I' }[party] || '');
function crossCheck(who, id, ph) {
  const t = second.get(id);
  if (!t) { warn.push(`${who} (${id}) is not in legislators-current: phone taken from the official list alone`); return ph; }
  if (digits(t.phone) !== digits(ph)) { warn.push(`${who} (${id}): phone differs between sources (${ph} / ${t.phone}): NOT published, the switchboard is offered instead`); return ''; }
  return ph;
}

// ---- House: one entry per seat, keyed like "NY08" ("AK00" at large, "DC00" delegate)
const xml = read('MemberData.xml'), house = {};
const published = (xml.match(/publish-date="([^"]+)"/) || [])[1] || '';
if (tag(xml, 'congress-num') !== String(CONGRESS)) throw new Error(`the Clerk file is for Congress ${tag(xml, 'congress-num')}, not ${CONGRESS}: pass --congress ${tag(xml, 'congress-num')} (see REBUILD)`);
for (const m of xml.split('<member>').slice(1)) {
  const st = (m.match(/postal-code="([A-Z]{2})"/) || [])[1], sd = tag(m, 'statedistrict'), id = tag(m, 'bioguideID'), kind = tag(m, 'district');
  const key = (st || sd.slice(0, 2)) + sd.slice(2);
  if (!/^[A-Z]{2}\d\d$/.test(key)) throw new Error('unreadable House seat: ' + sd);
  if (!id) { house[key] = { vacant: 1 }; continue; }
  const name = tag(m, 'official-name'), ph = crossCheck(name, id, phone(tag(m, 'phone')));
  if (!ph) warn.push(`${name} (${key}) has no usable phone`);
  house[key] = { n: name, l: tag(m, 'lastname'), p: tag(m, 'party'), c: tag(m, 'caucus') || tag(m, 'party'), ph, id };
  if (/Delegate|Commissioner/.test(kind)) house[key].t = kind;   // sits and speaks, no vote on the House floor
}

// ---- Senate: two per state, senior first
const senate = {};
for (const m of read('senators_cfm.xml').split('<member>').slice(1)) {
  const st = tag(m, 'state'), id = tag(m, 'bioguide_id'), t = second.get(id), party = tag(m, 'party');
  // senate.gov files a suffix under the first name: "Angus S., Jr." + "King"
  const [first, suffix] = tag(m, 'first_name').split(/,\s*/), name = `${first} ${tag(m, 'last_name')}${suffix ? ', ' + suffix : ''}`;
  const ph = crossCheck(name, id, phone(tag(m, 'phone')));
  if (!ph) warn.push(`${name} (${st}) has no usable phone`);
  (senate[st] ||= []).push({ n: name, l: tag(m, 'last_name'), p: party, c: letter(t?.caucus) || party, ph, id, junior: t?.state_rank === 'junior' ? 1 : 0 });
}
for (const st in senate) { senate[st].sort((a, b) => a.junior - b.junior || a.n.localeCompare(b.n)); for (const s of senate[st]) delete s.junior; if (senate[st].length !== 2) warn.push(`${st} has ${senate[st].length} senator(s) listed`); }
for (const [id, t] of second) if (!Object.values(house).some((h) => h.id === id) && !Object.values(senate).flat().some((s) => s.id === id)) warn.push(`${id} (${t.state} ${t.type}) is in legislators-current but not in the official lists`);

// ---- district offices (congress-legislators, CC0): filed under the member's own state, only for members in the book
const stateOf = new Map();
for (const [k, h] of Object.entries(house)) if (h.id) stateOf.set(h.id, k.slice(0, 2));
for (const [st, list] of Object.entries(senate)) for (const s of list) stateOf.set(s.id, st);
const offices = {};
let nOffices = 0, nOfficePhones = 0, skippedMembers = 0;
for (const rec of readJson(path.join(RAW, 'legislators-district-offices.json'))) {
  const id = rec.id?.bioguide, st = stateOf.get(id);
  if (!st) { skippedMembers++; continue; }
  const list = [];
  for (const o of rec.offices || []) {
    const ph = localPhone(o.phone);
    if (o.phone && !ph) warn.push(`district office ${o.id}: unreadable phone "${o.phone}": office kept, number left out`);
    const row = { c: o.city || '', a: [o.address, o.suite, o.building].filter(Boolean).join(', '), z: o.zip || '', ph };
    if (o.hours) row.h = o.hours;
    if (!row.c && !row.a && !ph) continue;
    list.push(row); nOffices++; if (ph) nOfficePhones++;
  }
  list.sort((a, b) => (b.ph ? 1 : 0) - (a.ph ? 1 : 0) || a.c.localeCompare(b.c));
  if (list.length) (offices[st] ||= {})[id] = list;
}

// ---- ZIP -> district(s). The Census file has one line per ZCTA x district overlap; "ZZ" is water outside every district.
// When the Congress is newer than the Census file, a state whose map changed gets the state alone ("TX"): enough for the
// senators, and the panel sends the caller to house.gov for the House member. Never a district number that has moved.
const redrawn = new Set();
if (CONGRESS > CD_CONGRESS) {
  const r = readJson(path.join(CONTENT, 'reps', `redistricted-${CONGRESS}.json`));
  for (const s of r.states) if (s.map !== 'same') redrawn.add(s.st);
  warn.push(`Congress ${CONGRESS} with the ${CD_CONGRESS}th Census ZIP file: ${[...redrawn].join(' ')} get the state only (content/reps/redistricted-${CONGRESS}.json)`);
}
const zips = new Map();
for (const l of read(CD_FILE).trim().split('\n').slice(1)) {
  const c = l.split('|'), geo = c[1], zip = c[8], land = Number(c[15]);
  if (!zip || geo.endsWith('ZZ')) continue;
  const st = fips[geo.slice(0, 2)], d = geo.slice(2), key = st + (d === '98' ? '00' : d);
  if (!st || !house[key]) throw new Error(`ZIP ${zip}: district ${geo} has no seat in the Clerk's list`);
  if (!zips.has(zip)) zips.set(zip, []);
  zips.get(zip).push({ key, land });
}
const files = Array.from({ length: 10 }, () => ({}));
let split = 0, stateOnly = 0;
for (const [zip, parts] of zips) {
  // an overlap with no land in it is open water: nobody votes from there. (If that is all there is, keep it.)
  const dry = parts.filter((p) => p.land > 0), keep = (dry.length ? dry : parts).sort((a, b) => b.land - a.land), total = keep.reduce((s, p) => s + p.land, 0);
  const shown = keep.map((p) => ({ ...p, key: redrawn.has(p.key.slice(0, 2)) ? p.key.slice(0, 2) : p.key }))
    .filter((p, i, a) => a.findIndex((q) => q.key === p.key) === i);
  if (shown.some((p) => p.key.length === 2)) stateOnly++;
  // one district: "NY12". Several: "CA32:62,CA36:38,CA30:0" = each with its share of the ZIP's land, biggest first.
  files[zip[0]][zip] = shown.length === 1 ? shown[0].key : shown.map((p) => p.key.length === 2 ? p.key : `${p.key}:${total ? Math.round(p.land / total * 100) : 0}`).join(',');
  if (shown.length > 1) split++;
}
// ZIPs the Census does not draw (PO boxes, single buildings) still start like their neighbours. "008": "VI" means every
// drawn ZIP that starts 008 lies wholly in one state: enough to name the senators, never a House district.
const starts = {};
for (const [zip, parts] of zips) for (const p of parts) (starts[zip.slice(0, 3)] ||= new Set()).add(p.key.slice(0, 2));
const oneState = Object.entries(starts).filter(([, set]) => set.size === 1);
for (const [start, set] of oneState) files[start[0]][start] = [...set][0];

// ---- write
const built = today();
const members = { built, congress: CONGRESS, cdCongress: CD_CONGRESS, clerkPublished: published, rebuild: REBUILD.map((r) => r.date).filter((d) => d > built), states, house, senate };
for (const f of fs.readdirSync(OUT)) if (/^(zip\d|members|scripts)\.json$/.test(f)) fs.rmSync(path.join(OUT, f));
for (const d of ['offices', 'civic']) fs.rmSync(path.join(OUT, d), { recursive: true, force: true });
fs.writeFileSync(path.join(OUT, 'members.json'), JSON.stringify(members));
files.forEach((o, d) => fs.writeFileSync(path.join(OUT, `zip${d}.json`), JSON.stringify(Object.fromEntries(Object.entries(o).sort()))));
fs.mkdirSync(path.join(OUT, 'offices'));
for (const st of Object.keys(offices).sort()) {
  const m = Object.fromEntries(Object.entries(offices[st]).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(path.join(OUT, 'offices', `${st}.json`), JSON.stringify({ built, src: SOURCES['legislators-district-offices.json'], licence: 'CC0-1.0', m }));
}
const pub = publishContent(OUT, false);
const draftDir = opt('--draft');
if (draftDir) {
  const d = path.resolve(draftDir);
  if (d.startsWith(path.join(ROOT, 'public') + path.sep) || d === path.join(ROOT, 'public')) throw new Error('--draft must not write into public/');
  fs.mkdirSync(d, { recursive: true }); publishContent(d, true); console.log('drafts written to', d);
}

const seats = Object.values(house), size = (f) => (fs.statSync(path.join(OUT, f)).size / 1024).toFixed(1) + ' KB';
console.log(`House: ${seats.filter((h) => h.id).length} members, ${seats.filter((h) => h.vacant).length} vacant (${Object.keys(house).filter((k) => house[k].vacant).join(', ') || 'none'}); Clerk file published ${published}`);
console.log(`Senate: ${Object.values(senate).flat().length} senators in ${Object.keys(senate).length} states`);
console.log(`District offices: ${nOffices} (${nOfficePhones} with a phone) for ${Object.values(offices).reduce((s, o) => s + Object.keys(o).length, 0)} members in ${Object.keys(offices).length} states/territories; ${skippedMembers} records for people not in the book left out`);
console.log(`ZIPs: ${zips.size} (${split} touch more than one district${stateOnly ? `, ${stateOnly} state only` : ''}); ${oneState.length} of ${Object.keys(starts).length} three-digit starts lie in one state`);
console.log(`civic: ${pub.civic} files, ${pub.stampedCivic} stamped items published, ${pub.draftCivic} drafts held back; scripts: ${pub.stampedScripts} stamped, ${pub.draftScripts} drafts held back`);
console.log(`members.json ${size('members.json')}; ` + files.map((_, d) => `zip${d} ${size(`zip${d}.json`)}`).join(', '));
for (const r of REBUILD) if (r.date > built) console.log(`rebuild after ${r.date}: ${r.why}`);
console.log(warn.length ? `\n${warn.length} WARNING(S):\n  ` + warn.join('\n  ') : 'both member sources agree on every phone number');

// ---- civic deadlines and call scripts: content/ -> <dir>. Only stamped items unless drafts=true (review copies, never public/).
function publishContent(dir, drafts) {
  const stamped = (x) => x && (drafts || isStamp(x.ok));
  const n = { civic: 0, stampedCivic: 0, draftCivic: 0, stampedScripts: 0, draftScripts: 0 };
  fs.mkdirSync(path.join(dir, 'civic'), { recursive: true });
  for (const f of fs.readdirSync(path.join(CONTENT, 'civic')).filter((f) => /^[A-Z]{2}\.json$/.test(f)).sort()) {
    const c = readJson(path.join(CONTENT, 'civic', f)), out = { st: c.st, name: c.name };
    for (const k of ['registration', 'primary']) {
      if (c[k]) n[isStamp(c[k].ok) ? 'stampedCivic' : 'draftCivic']++;
      out[k] = stamped(c[k]) ? c[k] : null;
    }
    fs.writeFileSync(path.join(dir, 'civic', f), JSON.stringify(out)); n.civic++;
  }
  const s = readJson(path.join(CONTENT, 'calls', 'scripts.json')), scripts = {};
  for (const x of s.scripts) { n[isStamp(x.ok) ? 'stampedScripts' : 'draftScripts']++; if (stamped(x)) scripts[x.k] = x.text; }
  fs.writeFileSync(path.join(dir, 'scripts.json'), JSON.stringify({ built: today(), drafts: !!drafts, scripts }));
  return n;
}

function isStamp(ok) { return !!ok && ok.by === 'jonathan' && DATE.test(ok.at || ''); }

// ---- --lint: no network. Checks the hand-written content (every civic deadline carries a src, every script is a
// draft or stamped, placeholders known) and that the built files are internally consistent. Exit 1 on any error.
function lint() {
  const errs = [], notes = [];
  const err = (s) => errs.push(s);
  const https = (src) => Array.isArray(src) && src.length > 0 && src.every((u) => /^https:\/\/\S+$/.test(u));
  const okShape = (ok) => ok === null || isStamp(ok);
  const mem = readJson(path.join(OUT, 'members.json'));
  const withSeats = new Set(Object.keys(mem.house).map((k) => k.slice(0, 2)));
  // civic
  const people = {};
  const pdir = path.join(CONTENT, 'people');
  if (fs.existsSync(pdir)) for (const f of fs.readdirSync(pdir).filter((f) => f.endsWith('.json'))) { const p = readJson(path.join(pdir, f)); people[p.id] = p; }
  const civicFiles = fs.readdirSync(path.join(CONTENT, 'civic')).filter((f) => f.endsWith('.json'));
  for (const st of withSeats) if (!civicFiles.includes(`${st}.json`)) err(`content/civic/${st}.json is missing`);
  let deadlines = 0;
  for (const f of civicFiles) {
    const at = `content/civic/${f}`, c = readJson(path.join(CONTENT, 'civic', f));
    if (`${c.st}.json` !== f || !withSeats.has(c.st)) err(`${at}: st "${c.st}" does not match the file name or has no seat`);
    if (c.name !== mem.states[c.st]) err(`${at}: name "${c.name}" is not the Census name "${mem.states[c.st]}"`);
    const r = c.registration;
    if (r) {
      deadlines++;
      if (typeof r.text !== 'string' || !r.text.trim()) err(`${at}: registration.text is empty`);
      if (!https(r.src)) err(`${at}: registration has no src`);
      if (!DATE.test(r.asOf || '') || !DATE.test(r.srcUpdated || '')) err(`${at}: registration asOf/srcUpdated must be YYYY-MM-DD`);
      if (r.daysBefore !== null && !(Number.isInteger(r.daysBefore) && r.daysBefore >= 0 && r.daysBefore <= 60)) err(`${at}: registration.daysBefore out of range`);
      if (!('ok' in r) || !okShape(r.ok)) err(`${at}: registration.ok must be null (draft) or the owner's stamp`);
    } else if (!c.registrationNote) err(`${at}: no registration and no registrationNote`);
    const p = c.primary;
    if (p) {
      deadlines++;
      if (!DATE.test(p.date || '')) err(`${at}: primary.date must be YYYY-MM-DD`);
      if (!https(p.src)) err(`${at}: primary has no src`);
      if (typeof p.inferred !== 'boolean') err(`${at}: primary.inferred must be true or false`);
      if (!('ok' in p) || !okShape(p.ok)) err(`${at}: primary.ok must be null (draft) or the owner's stamp`);
      const person = p.pile && people[p.pile];
      if (p.pile && !person) err(`${at}: primary.pile ${p.pile} has no content/people file`);
      if (person && person.primary?.date !== p.date) err(`${at}: primary.date ${p.date} differs from content/people/${p.pile}.json (${person.primary?.date})`);
    }
  }
  // scripts
  const s = readJson(path.join(CONTENT, 'calls', 'scripts.json')), known = new Set(Object.keys(s.placeholders || {})), seen = new Set();
  for (const x of s.scripts || []) {
    const at = `content/calls/scripts.json ${x.k}`;
    if (!x.k || seen.has(x.k)) err(`${at}: missing or repeated k`); seen.add(x.k);
    if (typeof x.text !== 'string' || !x.text.trim()) err(`${at}: empty text`);
    for (const m of (x.text || '').matchAll(/\{[a-z]+\}/g)) if (!known.has(m[0])) err(`${at}: unknown placeholder ${m[0]}`);
    if (/ballot\s*box/i.test(x.text)) err(`${at}: ballot box (DECISIONS 1)`);
    if (!('ok' in x) || !okShape(x.ok)) err(`${at}: ok must be null (draft) or the owner's stamp`);
    if (x.ok === null && x.draft !== true) err(`${at}: an unstamped script must say draft: true`);
    if (x.ok === null) notes.push(`${x.k} is a draft`);
  }
  // redistricted
  const rpath = path.join(CONTENT, 'reps', 'redistricted-120.json');
  if (fs.existsSync(rpath)) {
    const r = readJson(rpath);
    if (!https(r.src)) err('content/reps/redistricted-120.json: no src');
    for (const x of r.states || []) { if (!withSeats.has(x.st)) err(`redistricted-120: unknown state ${x.st}`); if (!['new', 'same', 'unknown'].includes(x.map)) err(`redistricted-120 ${x.st}: map must be new, same or unknown`); }
  }
  // built files
  const ids = new Set([...Object.values(mem.house).map((h) => h.id), ...Object.values(mem.senate).flat().map((x) => x.id)].filter(Boolean));
  const odir = path.join(OUT, 'offices');
  let nOff = 0;
  if (!fs.existsSync(odir)) err('public/data/reps/offices/ is missing: run the build');
  else for (const f of fs.readdirSync(odir)) {
    const o = readJson(path.join(odir, f)), st = f.slice(0, 2);
    if (o.licence !== 'CC0-1.0' || !/^https:/.test(o.src || '')) err(`offices/${f}: licence and src must be set`);
    for (const [id, list] of Object.entries(o.m)) {
      if (!ids.has(id)) err(`offices/${f}: ${id} is not in members.json`);
      const inState = (mem.house && Object.entries(mem.house).some(([k, h]) => h.id === id && k.startsWith(st))) || (mem.senate[st] || []).some((x) => x.id === id);
      if (!inState) err(`offices/${f}: ${id} does not sit for ${st}`);
      for (const x of list) { nOff++; if (x.ph && !/^[2-9]\d\d-[2-9]\d\d-\d{4}$/.test(x.ph)) err(`offices/${f} ${id}: bad phone ${x.ph}`); }
    }
  }
  const cdir = path.join(OUT, 'civic');
  if (fs.existsSync(cdir)) for (const f of fs.readdirSync(cdir)) {
    const c = readJson(path.join(cdir, f));
    for (const k of ['registration', 'primary']) if (c[k] && !isStamp(c[k].ok)) err(`public/data/reps/civic/${f}: unstamped ${k} was published`);
  }
  const sp = path.join(OUT, 'scripts.json');
  if (fs.existsSync(sp) && readJson(sp).drafts) err('public/data/reps/scripts.json holds drafts');
  // freshness
  for (const r of REBUILD) if (r.date <= today() && mem.built < r.date) notes.push(`STALE: built ${mem.built}, but ${r.date} has passed: ${r.why}`);
  console.log(`lint: ${civicFiles.length} civic files, ${deadlines} deadlines, all with a src unless listed below; ${(s.scripts || []).length} scripts; ${nOff} district offices; members built ${mem.built} (Congress ${mem.congress})`);
  if (notes.length) console.log('  ' + notes.join('\n  '));
  console.log(errs.length ? `${errs.length} ERROR(S):\n  ` + errs.join('\n  ') : 'lint passed');
  return !errs.length;
}

// ---- --check: ask house.gov's "find your representative" about some ZIPs and compare the names it gives with ours.
// "random:N" picks N ZIPs from the built files. house.gov is one more opinion, not the truth: see tools/REPS-DATA.md.
// --min N: exit 1 when fewer than N ZIPs are identical (for an accept line).
async function check(list) {
  const mem = readJson(path.join(OUT, 'members.json')), all = {};
  for (let d = 0; d < 10; d++) Object.assign(all, readJson(path.join(OUT, `zip${d}.json`)));
  let want = (list || '10001,11216,90210,60614,33139,78701,99501,82001,05401,20001,00901,96910,96799,00802,96950,30303,59601,73301,10004,80202').split(',');
  if (want[0].startsWith('random:')) { const keys = Object.keys(all).filter((k) => k.length === 5); want = Array.from({ length: Number(want[0].slice(7)) }, () => keys[Math.floor(Math.random() * keys.length)]); }
  // names only: accents, punctuation and "Jr." differ between the two sites
  const plain = (n) => n.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b/g, '').replace(/[^a-z]/g, '');
  const tally = { same: 0, weListMore: 0, theyListMore: 0, other: 0, notOnFile: 0 };
  for (const zip of want) {
    const ours = (all[zip] || '').split(',').filter(Boolean).map((s) => s.split(':')[0]).filter((k) => mem.house[k]?.n);
    const html = await (await fetch('https://ziplook.house.gov/htbin/findrep_house?ZIP=' + zip, { headers: UA })).text();
    const theirs = [...(html.split('id="PossibleReps"')[1] || '').matchAll(/<a href="[^"]*">([^<\d]+?)\s*<\/a>/g)].map((m) => m[1]);
    const a = new Set(ours.map((k) => plain(mem.house[k].n))), b = new Set(theirs.map(plain));
    const aInB = [...a].every((n) => b.has(n)), bInA = [...b].every((n) => a.has(n));
    const verdict = !all[zip] ? 'notOnFile' : aInB && bInA ? 'same' : bInA ? 'weListMore' : aInB ? 'theyListMore' : 'other';
    tally[verdict]++;
    console.log(`${verdict.padEnd(12)} ${zip}  ours: ${ours.map((k) => `${k} ${mem.house[k].n}`).join(' | ') || (all[zip] ? '(vacant seat or state only)' : '(not on file)')}   house.gov: ${theirs.join(' | ') || '(none)'}`);
    await new Promise((r) => setTimeout(r, 400));
  }
  console.log(JSON.stringify(tally));
  const min = Number(opt('--min') || 0);
  if (min && tally.same < min) { console.log(`FAIL: ${tally.same} identical, fewer than ${min}`); process.exit(1); }
}
