// private-assets.json: the owner lifted the hold on the Meshy heads and the preview image (c-licence, 2026-12-03).
// They are recorded with the shared tool's own "hide" decision (keep shipping, Jonathan's call, with a review date),
// so scripts/assets.mjs stays a byte-identical copy of the kit's tool.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { validateManifest, renderAssetsBlock } from '../../scripts/assets.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const manifest = () => JSON.parse(readFileSync(ROOT + 'private-assets.json', 'utf8'));

test('the heads and the preview image: hidden by Jonathan, with a review date, not held', () => {
  const m = manifest();
  for (const id of ['meshy-busts', 'og-image']) {
    assert.equal(m.packs[id].decision, 'hide', id);
    assert.equal(m.packs[id].decidedBy, 'jonathan', id);
    assert.match(m.packs[id].reviewBy, /^\d{4}-\d{2}-\d{2}$/, id);
  }
  assert.deepEqual(validateManifest(m, { today: '2026-12-03' }).errors, []);
});

test('the licence note claims CC BY 4.0 only for the six senator heads', () => {
  const why = manifest().packs['meshy-busts'].why;
  assert.match(why, /six senator heads[^.]*CC BY 4\.0/);
  assert.doesNotMatch(why, /Schumer[^.]*CC BY/);
});

test('ASSETS.md matches the manifest', () => {
  const md = readFileSync(ROOT + 'ASSETS.md', 'utf8');
  assert.ok(md.includes(renderAssetsBlock(manifest()).trim().split('\n').find((l) => l.includes('meshy-busts'))));
});
