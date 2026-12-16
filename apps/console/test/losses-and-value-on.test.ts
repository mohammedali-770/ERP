import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type LossRow } from '../src/api.ts';
import { LOSS_REASONS, lossTotals, riyadhToday, valueDay } from '../src/costing.ts';
import { t } from '../src/i18n.ts';

/**
 * The losses and the value on a day (0040, ADR-0050): the console asks for a stated period or
 * day, organisation-wide with no facility, never names an actor, and totals halalas in BigInt.
 */

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216004000_losses_and_value_on_a_day.sql');
const SCREEN = read('apps/console/src/screens/Costing.tsx');

const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';

function fake() {
  const sent: string[] = [];
  const fetch: Fetch = async (url) => {
    sent.push(url);
    return new Response(JSON.stringify({ status: 'ok', losses: [], values: [] }), { status: 200 });
  };
  return { sent, fetch };
}

const loss = (over: Partial<LossRow>): LossRow => ({
  facility_id: WAREHOUSE, facility_code: 'WH-001', item_id: 'i', code: 'RM-RICE', name_en: 'Rice', name_ar: 'أرز',
  base_unit_key: 'kg', reason: 'waste', entries: 1, base_quantity: '2', value_minor: 1000, unpriced_base_quantity: '0', ...over,
});

test('losses and the value on a day are asked at a stated period or day, organisation-wide with none, naming no actor', async () => {
  const f = fake();
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });
  await api.stockLosses(WAREHOUSE, '2026-12-01', '2027-01-01');
  await api.stockLosses(null, '2026-12-01', '2027-01-01');
  await api.stockValueOn(WAREHOUSE, '2026-12-15');
  await api.stockValueOn(null, '2026-12-15');
  assert.deepEqual(f.sent.map((u) => u.replace('https://edge.test/functions/v1', '')), [
    `/costing/losses?facility_id=${WAREHOUSE}&from=2026-12-01&to=2027-01-01`,
    '/costing/losses?from=2026-12-01&to=2027-01-01',
    `/costing/on?facility_id=${WAREHOUSE}&day=2026-12-15`,
    '/costing/on?day=2026-12-15',
  ]);
  for (const u of f.sent) assert.doesNotMatch(u, /actor|person/);
});

test('today is Riyadh\'s, never UTC\'s, and a day after it is refused before asking', () => {
  assert.equal(riyadhToday(new Date('2026-12-15T21:30:00Z')), '2026-12-16', '00:30 in Riyadh is already the 16th');
  assert.equal(valueDay('2026-12-16', '2026-12-16'), '2026-12-16');
  assert.equal(valueDay('٢٠٢٦-١٢-١٥', '2026-12-16'), '2026-12-15', 'Arabic digits are read');
  assert.equal(valueDay('2026-12-17', '2026-12-16'), null);
  assert.equal(valueDay('2026-02-30', '2026-12-16'), null);
  assert.equal(valueDay('', '2026-12-16'), null);
});

test('losses total per reason and together in BigInt, and count lines with stock that had no cost', () => {
  const rows = [
    loss({ value_minor: 9_007_199_254_740_991 }), loss({ reason: 'damage', value_minor: 2500 }),
    loss({ reason: 'count_shortfall', value_minor: 0, unpriced_base_quantity: '1.5' }), loss({ value_minor: 1 }),
  ];
  const totals = lossTotals(rows);
  assert.equal(totals.byReason.get('waste'), 9_007_199_254_740_992n, 'past 2^53 without a float');
  assert.equal(totals.total, 9_007_199_254_743_492n);
  assert.equal(totals.unpricedLines, 1, '"0" and "0.000" are no cost missing; "1.5" is');
  assert.equal(lossTotals([loss({ unpriced_base_quantity: '0.000' })]).unpricedLines, 0);
});

test('every reason 0040 reports is listed and worded in both languages', () => {
  for (const r of LOSS_REASONS) {
    assert.match(MIGRATION, new RegExp(r === 'count_shortfall' ? "'count_shortfall'" : `'${r}'`), r);
    for (const lang of ['en', 'ar'] as const) assert.notEqual(t(lang, `loss_reason_${r}`), `loss_reason_${r}`, `${lang} ${r}`);
  }
});

test('the screens ask on the person\'s doing, never on a timer, and send the day they show', () => {
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout/);
  assert.match(SCREEN, /api\.stockValueOn\(facilityId, day\)/);
  assert.match(SCREEN, /api\.stockLosses\(facilityId, p\.from, p\.to\)/);
});
