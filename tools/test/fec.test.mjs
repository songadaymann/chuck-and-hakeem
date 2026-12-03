// K3: FEC big-money script (tools/fec_money.mjs). Offline only: fixtures and a fake fetch, never the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  main, compute, normSchedB, normSizes, normTotals, cacheRecord, nameLeaks, periodsFor, fetchPile, diffLines,
  FEC, RESEARCH, FIXTURES, tagFor,
} from '../fec_money.mjs';
import { PILES, pileById } from '../../shared/piles.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const tmp = () => mkdtempSync(join(tmpdir(), 'fec-'));
const quiet = () => { const lines = []; return [lines, (s) => lines.push(String(s))]; };

test('every FEC-sourced pile has ids, a research figure and a fixture', () => {
  const fecPiles = PILES.filter((p) => p.money?.src === 'fec');
  assert.equal(fecPiles.length, 7);
  for (const p of fecPiles) {
    assert.ok(FEC[p.id], p.id);
    assert.match(FEC[p.id].cand, /^S\d[A-Z]{2}\d{5}$/);
    assert.match(FEC[p.id].cmte, /^C\d{8}$/);
    assert.ok(RESEARCH[p.id], p.id);
    assert.ok(existsSync(join(FIXTURES, `${p.id}.json`)), p.id);
  }
});

test('RESEARCH matches research/money.json ranking figures', (t) => {
  const p = join(ROOT, 'shots/expansion-plan/research/money.json');
  if (!existsSync(p)) return t.skip('research file not present');
  const rank = JSON.parse(readFileSync(p, 'utf8')).ranking_worst_first;
  const who = { 'schumer-ny': 'Schumer', 'brown-oh': 'Sherrod Brown', 'fetterman-pa': 'Fetterman', 'cortezmasto-nv': 'Cortez Masto',
    'kelly-az': 'Mark Kelly', 'blumenthal-ct': 'Blumenthal', 'schatz-hi': 'Schatz' };
  const n = (s) => +s.replace(/,/g, '');
  for (const [id, name] of Object.entries(who)) {
    const line = rank.find((r) => r.includes(name));
    const m = /\$([\d,]+) \(\$([\d,]+)(?: business PACs)? \+ \$([\d,]+)/.exec(line);
    assert.ok(m, id);
    assert.deepEqual([n(m[1]), n(m[2]), n(m[3])], [RESEARCH[id].usd, RESEARCH[id].businessPac, RESEARCH[id].bigCheques], id);
  }
});

test('periodsFor maps money windows to FEC two-year periods', () => {
  assert.deepEqual(periodsFor('2017-22'), [2018, 2020, 2022]);
  assert.deepEqual(periodsFor('2021-22'), [2022]);
  assert.deepEqual(periodsFor('2026'), [2026]);
  assert.deepEqual(periodsFor('2019-2024'), [2020, 2022, 2024]);
  assert.throws(() => periodsFor('soon'));
});

test('compute: business PACs on line F3X-23 net of refunds, traps dropped, $2,000+ bucket added', () => {
  const cache = {
    periods: [2022], totals: { receipts: 1000000 },
    sizes: [[200, 1], [1000, 2], [2000, 300000]],
    sb: [
      { cm: 'CA0000001', t: 'C', line: 'F3X-23', amt: 10000, per: 2022 },
      { cm: 'CA0000001', t: 'C', line: 'F3X-23', amt: -2500, per: 2022 },          // refund nets off
      { cm: 'CA0000001', t: 'C', line: 'F3X-23', amt: 10000, per: 2022, memo: true }, // memo not counted twice
      { cm: 'CA0000002', t: 'T', line: 'F3X-23', amt: 5000, per: 2022 },
      { cm: 'CA0000003', t: 'V', line: 'F3X-23', amt: 1000, per: 2022 },
      { cm: 'CA0000004', t: 'W', line: 'F3X-23', amt: 1000, per: 2022 },
      { cm: 'CA0000005', t: 'L', line: 'F3X-23', amt: 9000, per: 2022 },           // labor
      { cm: 'CA0000006', t: 'C', line: 'F3X-22', amt: 2000000, per: 2022 },        // party transfer leak
      { cm: 'CA0000007', t: 'C', line: 'F3X-23', amt: 7000, per: 2020 },           // outside the window
      { cm: 'CA0000008', t: 'C', line: 'F3X-23', amt: 3000, per: 2022, x: 'conduit' },
      { cm: 'CA0000009', t: 'C', line: 'F3X-23', amt: 4000, per: 2022 },           // owner exclusion by id
      { cm: 'CA0000010', t: 'C', line: 'F3X-23', amt: 1000, per: 2022 },
      { cm: 'CA0000010', t: 'C', line: 'F3X-23', amt: -1000, per: 2022 },          // full refund: not a giver
    ],
  };
  const r = compute(cache, { CA0000009: 'union' });
  assert.equal(r.parts.corp, 7500);
  assert.equal(r.parts.trade, 7000);
  assert.equal(r.parts.businessPac, 14500);
  assert.equal(r.parts.bigCheques, 300000);
  assert.equal(r.usd, 314500);
  assert.deepEqual(r.pacCount, { corp: 1, trade: 3 });
  assert.equal(r.share, 0.315);
  assert.equal(r.dropped.notBusiness, 9000);
  assert.equal(r.dropped.wrongLine, 2000000);
  assert.equal(r.dropped.memo, 10000);
  assert.equal(r.dropped.outOfWindow, 7000);
  assert.deepEqual(r.dropped.excluded, [{ cm: 'CA0000009', usd: 4000, why: 'union' }, { cm: 'CA0000008', usd: 3000, why: 'conduit' }]);
});

test('normalising drops every name; nameLeaks catches names', () => {
  const raw = {
    committee_id: 'CA0000011', committee: { name: 'TEST DEMOCRACY ENGINE PAC', organization_type: 'C', treasurer_name: 'JANE ROE' },
    recipient_name: 'TEST FOR SENATE', recipient_committee_id: 'C00346312', payee_first_name: 'JANE',
    disbursement_amount: 2500, disbursement_date: '2022-03-01T00:00:00', line_number: '23', filing_form: 'F3X',
    two_year_transaction_period: 2022, disbursement_description: 'CONTRIBUTION', memo_text: 'EARMARKED FROM JOHN DOE',
  };
  const row = normSchedB(raw);
  assert.deepEqual(row, { cm: 'CA0000011', t: 'C', line: 'F3X-23', amt: 2500, per: 2022, date: '2022-03-01', x: 'conduit' });
  assert.equal(tagFor('NEA FUND FOR CHILDREN AND PUBLIC EDUCATION'), 'union');
  assert.equal(tagFor('PENNSYLVANIA DEMOCRATIC PARTY'), 'party');
  assert.equal(tagFor('ACME CORP PAC'), undefined);
  const rec = cacheRecord({ id: 'x', cand: 'S8NY00082', cmte: 'C00346312', cycle: 2022, periods: [2022], fetched: '2026-12-02',
    totals: normTotals({ receipts: 5, coverage_end_date: '2022-12-31T00:00:00', candidate_name: 'SCHUMER' }),
    sizes: normSizes([{ size: 2000, total: 9, candidate_id: 'S8NY00082' }]), sb: [{ ...row, contributor_name: 'JOHN DOE' }] });
  assert.deepEqual(nameLeaks(rec), []);
  assert.ok(!JSON.stringify(rec).match(/JANE|JOHN|DEMOCRACY|SCHUMER|SENATE/));
  // the scanner itself
  assert.ok(nameLeaks({ sb: [{ contributor_name: 'X' }] }).length);
  assert.ok(nameLeaks({ sb: [{ cm: 'JOHN DOE' }] }).length);
  assert.ok(nameLeaks({ totals: { who: 'Acme Holdings' } }).length);
  assert.deepEqual(nameLeaks({ cm: 'C00346312', t: 'T', line: 'F3X-23', date: '2022-01-01', x: 'union' }), []);
});

test('--offline --check passes on the fixtures and the written files carry no names', async () => {
  const out = tmp();
  const [lines, log] = quiet();
  const code = await main(['--offline', '--check', '--write', '--out', out], {}, log);
  assert.equal(code, 0, lines.join('\n'));
  assert.match(lines.join('\n'), /check ok: 7 piles within 1%/);
  const files = readdirSync(out).filter((f) => f.endsWith('.json'));
  assert.equal(files.length, 7);
  for (const f of files) {
    const o = JSON.parse(readFileSync(join(out, f), 'utf8'));
    assert.equal(o.basis, 'offline-fixture');
    assert.deepEqual(nameLeaks(o), [], f);
    const p = pileById.get(o.id);
    assert.ok(Math.abs(o.usd - RESEARCH[o.id].usd) / RESEARCH[o.id].usd <= 0.01);
    assert.equal(o.bioguide, p.bioguide);
  }
  for (const f of readdirSync(FIXTURES)) assert.deepEqual(nameLeaks(JSON.parse(readFileSync(join(FIXTURES, f), 'utf8'))), [], f);
  // fixtures' trap rows were really dropped
  const fet = JSON.parse(readFileSync(join(out, 'fetterman-pa.json'), 'utf8'));
  assert.equal(fet.dropped.wrongLine, 2000000);
  const sch = JSON.parse(readFileSync(join(out, 'schumer-ny.json'), 'utf8'));
  assert.equal(sch.dropped.excluded[0].why, 'conduit');
  assert.ok(Math.abs(sch.size - 4.41) < 0.01);
});

test('--check fails when a figure drifts more than 1% or a name gets in', async () => {
  const cache = tmp();
  cpSync(FIXTURES, cache, { recursive: true });
  const p = join(cache, 'schatz-hi.json');
  const c = JSON.parse(readFileSync(p, 'utf8'));
  c.sizes = c.sizes.map(([s, v]) => [s, s >= 2000 ? v * 1.05 : v]);
  writeFileSync(p, JSON.stringify(c));
  let [lines, log] = quiet();
  assert.equal(await main(['--offline', '--check', '--cache', cache, '--out', tmp(), '--only', 'schatz-hi'], {}, log), 1);
  assert.match(lines.join('\n'), /schatz-hi: usd .* vs research/);
  const q = join(cache, 'kelly-az.json');
  const k = JSON.parse(readFileSync(q, 'utf8'));
  k.sb[0].donor = 'JOHN DOE';
  writeFileSync(q, JSON.stringify(k));
  [lines, log] = quiet();
  assert.equal(await main(['--offline', '--check', '--cache', cache, '--out', tmp(), '--only', 'kelly-az'], {}, log), 1);
  assert.match(lines.join('\n'), /kelly-az cache: .*donor/);
});

test('a live run needs the owner key; DEMO_KEY is refused', async () => {
  let [lines, log] = quiet();
  assert.equal(await main([], {}, log), 2);
  assert.match(lines.join('\n'), /FEC_API_KEY/);
  [lines, log] = quiet();
  assert.equal(await main([], { FEC_API_KEY: 'DEMO_KEY' }, log), 2);
});

test('fetchPile (fake fetch): key in a header only, pages Schedule B, names never cached', async () => {
  const calls = [];
  const page = (n, from) => Array.from({ length: n }, (_, i) => ({
    committee_id: `CB${String(from + i).padStart(7, '0')}`, committee: { name: `ACME ${i} PAC`, organization_type: 'T' },
    recipient_name: 'SOMEONE FOR SENATE', disbursement_amount: 100, line_number: '23', filing_form: 'F3X', two_year_transaction_period: 2022,
  }));
  const fake = async (u, opt) => {
    calls.push([String(u), opt.headers['X-Api-Key']]);
    const path = u.pathname;
    let body;
    if (path.includes('/totals/')) body = { results: [{ receipts: 4719780, coverage_end_date: '2022-12-31T00:00:00' }] };
    else if (path.includes('by_size')) body = { results: [{ candidate_id: 'S4HI00136', size: 2000, total: 1011525 }, { candidate_id: 'S0XX00000', size: 2000, total: 999 }] };
    else if (!u.searchParams.get('last_index')) body = { results: page(100, 0), pagination: { last_indexes: { last_index: '7', last_disbursement_date: '2022-01-01' } } };
    else body = { results: page(20, 100), pagination: { last_indexes: null } };
    return { ok: true, status: 200, json: async () => body };
  };
  const rec = await fetchPile(pileById.get('schatz-hi'), 'SECRET-KEY', fake);
  assert.equal(calls.length, 4);
  for (const [u, k] of calls) { assert.equal(k, 'SECRET-KEY'); assert.ok(!u.includes('SECRET')); }
  const sb1 = new URL(calls[2][0]);
  assert.equal(sb1.searchParams.get('recipient_committee_id'), 'C00540732');
  assert.equal(sb1.searchParams.get('line_number'), 'F3X-23');
  assert.deepEqual(sb1.searchParams.getAll('two_year_transaction_period'), ['2018', '2020', '2022']);
  assert.deepEqual(sb1.searchParams.getAll('spender_committee_org_type').sort(), ['C', 'T', 'V', 'W']);
  assert.equal(new URL(calls[3][0]).searchParams.get('last_index'), '7');
  assert.equal(rec.sb.length, 120);
  assert.deepEqual(rec.sizes, [[2000, 1011525]]);
  assert.equal(rec.totals.coverageEnd, '2022-12-31');
  assert.deepEqual(nameLeaks(rec), []);
  assert.ok(!JSON.stringify(rec).includes('ACME'));
  assert.equal(compute(rec).parts.trade, 12000);
});

test('diffLines proposes a reviewed piles.js change only for real moves', () => {
  const p = pileById.get('schumer-ny');
  assert.deepEqual(diffLines(p, { usd: p.money.usd + 40 }), []);
  const d = diffLines(p, { usd: 30500000 }, '2026-12-31');
  assert.equal(d.length, 3);
  assert.match(d[2], /usd: 30500000, asOf: '2026-12-31'/);
});
