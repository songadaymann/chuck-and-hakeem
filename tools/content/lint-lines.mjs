#!/usr/bin/env node
// Lints every spoken line, duet and find in content/ (BUILD-SPEC §2.7, K1).
//
//   node tools/content/lint-lines.mjs            lint content/, exit 1 on any problem
//   node tools/content/lint-lines.mjs --content <dir>
//
// The rules are the house style of the first game's COPY blocks (src/plugins/giants.js, juice.js):
// - all capitals, one line, no URL, at most MAX.line characters (MAX.find for finds);
// - placeholders only {N} (people digging), {TOOL} (your new tool), {LOBBY} (a lobby);
// - situation keys are the ones the giants plugin knows (SITUATIONS);
// - PARODY about a man refusing to leave a pile of dirt: never anything about anyone's body, age, health, religion or
//   ethnicity (TOPICS is a coarse net, not a judge; the owner's stamp is the judge);
// - no ballot box anywhere (DECISIONS 1; BUILD-SPEC §1 "Never in any package").
// Every block of lines must carry an owner stamp; check.mjs enforces that, this file checks the words.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SITUATIONS = ['idle', 'early', 'mid', 'late', 'flinch', 'milestone', 'moundOpen', 'moundDown', 'toolUp', 'dead', 'called',
  'few', 'crowd', 'horde', 'day', 'hour', 'ten', 'rest', 'swat', 'cheer', 'otherOut', 'otherIn', 'dug', 'lost', 'won'];
export const PLACEHOLDERS = ['{N}', '{TOOL}', '{LOBBY}'];
export const MAX = { line: 90, find: 60 };
export const BALLOT = /ballot[\s_-]*box/i;
// Words that usually mean a joke has wandered onto a body, age, health, religion or ethnicity.
export const TOPICS = /\b(AGE|AGED|AGEING|AGING|ELDERLY|SENILE|SENILITY|DEMENTIA|DOTARD|GERIATRIC|DECREPIT|OCTOGENARIAN|SEPTUAGENARIAN|STROKE|CANCER|DISABLED|WHEELCHAIR|FAT|OBESE|SKINNY|BALD|UGLY|JEW|JEWISH|MUSLIM|CHRISTIAN|CATHOLIC|BLACK MAN|BLACK WOMAN|WHITE MAN|WHITE WOMAN|LATINO|LATINA|HISPANIC|ASIAN|IMMIGRANT)\b/;

// Problems with one piece of text; [] when it is fine. kind: 'line' | 'find'.
export function lintText(t, kind = 'line') {
  const out = [];
  if (typeof t !== 'string') return [`not a string: ${JSON.stringify(t)}`];
  const max = MAX[kind] ?? MAX.line;
  if (!t.trim()) out.push('empty');
  if (t !== t.trim()) out.push('leading or trailing space');
  if (/[\n\r\t]/.test(t)) out.push('more than one line');
  if (t.length > max) out.push(`${t.length} characters (max ${max})`);
  if (/[a-z]/.test(t.replace(/\{[A-Z]+\}/g, ''))) out.push('not all capitals');
  if (/https?:|www\./i.test(t)) out.push('has a URL');
  for (const m of t.match(/\{[^}]*\}?/g) || []) if (!PLACEHOLDERS.includes(m)) out.push(`unknown placeholder ${m}`);
  if (/[{}]/.test(t.replace(/\{(N|TOOL|LOBBY)\}/g, ''))) out.push('stray brace');
  if (BALLOT.test(t)) out.push('ballot box');
  const topic = TOPICS.exec(t);
  if (topic) out.push(`off-limits topic word "${topic[1]}"`);
  return out;
}

// Problems with a `set` of lines keyed by situation ({ idle: [...], ... }). `where` prefixes each message.
export function lintSet(set, where, kind = 'line', keys = SITUATIONS) {
  const out = [];
  if (!set || typeof set !== 'object' || Array.isArray(set)) return [`${where}: set must be an object of situation -> [lines]`];
  for (const [k, list] of Object.entries(set)) {
    if (keys && !keys.includes(k)) out.push(`${where}.${k}: unknown situation`);
    if (!Array.isArray(list) || !list.length) { out.push(`${where}.${k}: must be a non-empty array`); continue; }
    const seen = new Set();
    list.forEach((t, i) => {
      for (const p of lintText(t, kind)) out.push(`${where}.${k}[${i}]: ${p}: ${JSON.stringify(t)}`);
      if (seen.has(t)) out.push(`${where}.${k}[${i}]: duplicate`);
      seen.add(t);
    });
  }
  return out;
}

// Problems with a list of finds (plain strings).
export function lintFinds(list, where) {
  if (!Array.isArray(list) || !list.length) return [`${where}: finds must be a non-empty array`];
  const out = [], seen = new Set();
  list.forEach((t, i) => {
    for (const p of lintText(t, 'find')) out.push(`${where}[${i}]: ${p}: ${JSON.stringify(t)}`);
    if (seen.has(t)) out.push(`${where}[${i}]: duplicate`);
    seen.add(t);
  });
  return out;
}

// Problems with duets: [[[voice, text], ...], ...]; `voices` = the voice names allowed.
export function lintDuets(duets, where, voices) {
  if (!Array.isArray(duets)) return [`${where}: duets must be an array`];
  const out = [];
  duets.forEach((d, i) => {
    if (!Array.isArray(d) || d.length < 2) { out.push(`${where}[${i}]: a duet needs at least two turns`); return; }
    d.forEach((turn, j) => {
      if (!Array.isArray(turn) || turn.length !== 2) { out.push(`${where}[${i}][${j}]: a turn is [voice, text]`); return; }
      if (voices && !voices.includes(turn[0])) out.push(`${where}[${i}][${j}]: unknown voice ${turn[0]}`);
      for (const p of lintText(turn[1])) out.push(`${where}[${i}][${j}]: ${p}: ${JSON.stringify(turn[1])}`);
    });
  });
  return out;
}

// Lint every line-bearing file under a content directory. Returns a list of problems.
export function lintContentDir(dir) {
  const out = [];
  const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
  const list = (sub) => (existsSync(join(dir, sub)) ? readdirSync(join(dir, sub)).filter((f) => f.endsWith('.json')).sort() : []);
  for (const f of list('people')) {
    const p = read(join(dir, 'people', f));
    (p.lines || []).forEach((b, i) => out.push(...lintSet(b?.set, `people/${f} lines[${i}]`)));
  }
  for (const f of list('voices')) {
    const v = read(join(dir, 'voices', f));
    (v.lines || []).forEach((b, i) => out.push(...lintSet(b?.set, `voices/${f} lines[${i}]`)));
    (v.duets || []).forEach((b, i) => out.push(...lintDuets(b?.set, `voices/${f} duets[${i}]`, b?.voices ? Object.keys(b.voices) : null)));
  }
  for (const f of list('sites')) {
    const s = read(join(dir, 'sites', f));
    (s.finds || []).forEach((b, i) => out.push(...lintFinds(b?.set, `sites/${f} finds[${i}]`)));
    if (s.postcard?.text != null) for (const p of lintText(s.postcard.text, 'line')) out.push(`sites/${f} postcard: ${p}`);
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), at = a.indexOf('--content');
  const dir = at >= 0 ? a[at + 1] : fileURLToPath(new URL('../../content/', import.meta.url));
  const probs = lintContentDir(dir);
  for (const p of probs) console.log('LINT ' + p);
  console.log(probs.length ? `${probs.length} problem(s)` : 'lint-lines: ok');
  process.exit(probs.length ? 1 : 0);
}
