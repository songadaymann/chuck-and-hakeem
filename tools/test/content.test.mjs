// K1: content schema, checks and build (BUILD-SPEC §2.7, K1 Accept).
// - the real content/ passes check.mjs (and public/content is its stamped build);
// - each fixture in fixtures/content (a moved w, a missing src, an unstamped line, an unknown bioguide, a caucus entry
//   that is not a sourced public statement, a ballot box, ...) makes check.mjs fail with the expected message;
// - build.mjs --draft writes 8 files, never into public/content;
// - Chuck's and Hakeem's lines are the live game's, verbatim and stamped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, cpSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { checkContent } from '../content/check.mjs';
import { loadContent, buildAll } from '../content/build.mjs';
import { lintText } from '../content/lint-lines.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FIX = join(ROOT, 'tools/test/fixtures/content');
const LIVE = '90df100';   // the live commit whose COPY blocks the content copies

function applyOps(dir, ops) {
  for (const op of ops) {
    const f = join(dir, op.file), o = JSON.parse(readFileSync(f, 'utf8'));
    let at = o;
    const path = op.path.slice(), last = path.pop();
    for (const k of path) at = at[k];
    if (op.delete) delete at[last];
    else if ('push' in op) at[last].push(op.push);
    else at[last] = op.set;
    writeFileSync(f, JSON.stringify(o, null, 2));
  }
}

test('content/ passes check.mjs, and public/content is its stamped build', async () => {
  const r = await checkContent({});
  assert.deepEqual(r.errors, []);
  assert.ok(r.drafts.length > 0, 'the senator drafts are counted as awaiting a stamp');
  const strict = await checkContent({ strict: true, publicDir: false });
  assert.ok(strict.errors.some((e) => /^draft, not stamped/.test(e)), '--strict fails while drafts remain');
});

const cases = readdirSync(FIX).filter((f) => f.endsWith('.json')).sort();
for (const f of cases) {
  const fx = JSON.parse(readFileSync(join(FIX, f), 'utf8'));
  test(`fixture ${f} fails: ${fx.why}`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'k1-content-'));
    try {
      cpSync(join(ROOT, 'content'), dir, { recursive: true });
      applyOps(dir, fx.ops);
      const r = await checkContent({ content: dir, publicDir: false, baseLock: fx.baseLock ?? false });
      const re = new RegExp(fx.expect);
      assert.ok(r.errors.some((e) => re.test(e)), `expected an error matching ${re}; got:\n${r.errors.join('\n') || '(none)'}`);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

test('the CLI exits 1 on a bad content dir and 0 on the real one', () => {
  const ok = spawnSync(process.execPath, [join(ROOT, 'tools/content/check.mjs')], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const dir = mkdtempSync(join(tmpdir(), 'k1-content-'));
  try {
    cpSync(join(ROOT, 'content'), dir, { recursive: true });
    applyOps(dir, JSON.parse(readFileSync(join(FIX, 'unknown-bioguide.json'), 'utf8')).ops);
    const bad = spawnSync(process.execPath, [join(ROOT, 'tools/content/check.mjs'), '--content', dir, '--public', '', '--no-base'], { encoding: 'utf8' });
    assert.equal(bad.status, 1, bad.stdout);
    assert.match(bad.stdout, /unknown bioguide/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('build.mjs --draft writes 8 files, all marked draft, and refuses public/content', () => {
  const out = mkdtempSync(join(tmpdir(), 'k1-draft-'));
  try {
    const r = spawnSync(process.execPath, [join(ROOT, 'tools/content/build.mjs'), '--draft', '--out', out], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const files = readdirSync(join(out, 'people')).sort();
    assert.equal(files.length, 8, files.join(' '));
    assert.deepEqual(files.map((f) => f.replace('.json', '')).sort(),
      ['blumenthal-ct', 'brown-oh', 'cortezmasto-nv', 'fetterman-pa', 'hakeem-capitol', 'kelly-az', 'schatz-hi', 'schumer-ny']);
    for (const f of files) assert.equal(JSON.parse(readFileSync(join(out, 'people', f), 'utf8')).draft, true, f);
    const fet = JSON.parse(readFileSync(join(out, 'people/fetterman-pa.json'), 'utf8'));
    // every receipt was stamped by the owner on 2026-12-03, so even a draft build marks none of them draft
    assert.ok(fet.receipts.length >= 2 && fet.receipts.every((x) => x.draft === undefined && x.src.length));
    const refuse = spawnSync(process.execPath, [join(ROOT, 'tools/content/build.mjs'), '--draft', '--out', join(ROOT, 'public/content')], { encoding: 'utf8' });
    assert.equal(refuse.status, 2);
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('the published build holds only stamped items', () => {
  const built = buildAll(loadContent(join(ROOT, 'content')), { draft: false });
  assert.equal(Object.keys(built).length, 8);
  for (const [id, o] of Object.entries(built)) {
    assert.equal(JSON.stringify(o).includes('"draft"'), false, id);
    assert.ok(!('ok' in o));
  }
  // the owner stamped every senator fact and primary note on 2026-12-03, so they are published, without their stamps
  assert.equal(built['fetterman-pa'].facts.length, 2);
  assert.ok(built['fetterman-pa'].facts.every((x) => x.text && x.src.length && !('ok' in x)));
  assert.equal(built['fetterman-pa'].primary.date, '2028-04-25');
  assert.equal(built['fetterman-pa'].primary.inferred, true);
  assert.ok(built['fetterman-pa'].primary.text);
  assert.equal(built['schumer-ny'].head, '/models/world/chuck.glb');
  for (const id of ['schumer-ny', 'hakeem-capitol']) assert.equal(built[id].duets[0].set.length, 6, id);
  assert.deepEqual(built['kelly-az'].duets, []);
});

test('a draft item (ok: null) stays out of the published build, and a draft build marks it', () => {
  const C = loadContent(join(ROOT, 'content'));
  const p = structuredClone(C.people['fetterman-pa']);
  p.facts[0].ok = null;
  C.people['fetterman-pa'] = p;
  assert.equal(buildAll(C, { draft: false })['fetterman-pa'].facts.length, p.facts.length - 1);
  const d = buildAll(C, { draft: true })['fetterman-pa'].facts;
  assert.equal(d.length, p.facts.length);
  assert.equal(d[0].draft, true);
});

test('CHUCK and HAKEEM lines are copied verbatim from the live game and stamped', () => {
  let src;
  try { src = execFileSync('git', ['show', `${LIVE}:src/plugins/giants.js`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { src = readFileSync(join(ROOT, 'src/plugins/giants.js'), 'utf8'); }
  const live = vm.runInNewContext(src.slice(src.indexOf('const CHUCK'), src.indexOf('const VOICE')) + ';({CHUCK,HAKEEM,DUETS})');
  const C = loadContent(join(ROOT, 'content'));
  for (const [id, want] of [['schumer-ny', live.CHUCK], ['hakeem-capitol', live.HAKEEM]]) {
    const block = C.people[id].lines[0];
    assert.equal(block.ok.by, 'live'); assert.match(block.ok.ref, /giants\.js@[0-9a-f]{7,}/);
    assert.equal(JSON.stringify(block.set), JSON.stringify(want), `${id} lines verbatim, same keys and order`);
  }
  const duets = C.voices.shared.duets[0];
  assert.equal(duets.ok.by, 'live');
  assert.equal(JSON.stringify(duets.set), JSON.stringify(live.DUETS));
  // and the house-style lint passes every one of them
  for (const t of Object.values(live.CHUCK).flat().concat(Object.values(live.HAKEEM).flat())) assert.deepEqual(lintText(t), [], t);
});

test('the capitol finds are the live game\'s 42, verbatim and stamped', () => {
  let src;
  try { src = execFileSync('git', ['show', `${LIVE}:src/plugins/juice.js`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { src = readFileSync(join(ROOT, 'src/plugins/juice.js'), 'utf8'); }
  const a = src.indexOf('  finds: ['), b = src.indexOf('],', a);
  const finds = vm.runInNewContext('(' + src.slice(a + '  finds: '.length, b + 1) + ')');
  const cap = loadContent(join(ROOT, 'content')).sites.capitol.finds[0];
  assert.equal(finds.length, 42);
  assert.equal(JSON.stringify(cap.set), JSON.stringify(finds));
  assert.equal(cap.ok.by, 'live');
});

test('lint catches the house-style breaks', () => {
  assert.deepEqual(lintText('I AM STAYING, {N} OF YOU.'), []);
  assert.ok(lintText('i am staying').some((p) => /capitals/.test(p)));
  assert.ok(lintText('HELLO {NAME}').some((p) => /placeholder/.test(p)));
  assert.ok(lintText('A' + 'B'.repeat(100)).some((p) => /characters/.test(p)));
  assert.ok(lintText('SEE HTTPS://X.ORG').some((p) => /URL/.test(p)));
  assert.ok(lintText('HE IS TOO OLD, AGE 80').some((p) => /topic/.test(p)));
  assert.ok(lintText('THE BALLOT BOX').some((p) => /ballot/.test(p)));
});
