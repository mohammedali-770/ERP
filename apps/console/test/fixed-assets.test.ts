// The fixed asset register (0318, ADR-0319).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { FixedAssetRow } from '../src/api.ts';
import {
  addAssetBody, ASSET_CATEGORIES, ASSET_FUNDINGS, assetActions, assetHolds, assetTotals, changeAssetBody, disposeAssetBody, lifeInput,
  MAX_ASSET_INVOICE, MAX_ASSET_LIFE, MAX_ASSET_NAME, MAX_ASSET_NOTES, MAX_ASSET_REASON, type AssetDraft,
} from '../src/fixed-assets.ts';
import { t, type Key } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION } from '../src/navigation.ts';
import { formatRoute, parseRoute } from '../src/route.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261219501800_fixed_assets.sql');
const SCREEN = read('apps/console/src/screens/FixedAssets.tsx');

const draft = (over: Partial<AssetDraft> = {}): AssetDraft => ({
  name: ' Oven ', category: 'kitchen', facilityId: 'fa', acquiredOn: '2026-10-01', cost: '1200', vat: '180', salvage: '',
  life: '60', funding: 'paid', paidAccountId: 'cash', supplierId: 'sup', openingAccum: '50', invoiceNo: '', notes: '', ...over,
});

const row = (over: Partial<FixedAssetRow> = {}): FixedAssetRow => ({
  fixed_asset_id: 'a', code: 'FA-0001', name: 'Oven', category: 'kitchen', facility_id: null, facility_code: null, facility_en: null,
  facility_ar: null, acquired_on: '2026-10-01', cost_minor: 120000, vat_minor: 0, salvage_minor: 0, life_months: 12, funding: 'paid',
  paid_account_id: 'cash', supplier_id: null, supplier_code: null, supplier_en: null, supplier_ar: null, opening_accum_minor: 0,
  maintenance_asset_id: 'm', maintenance_asset_code: 'VAN-1', invoice_no: null, notes: null, status: 'in_use', disposed_on: null,
  proceeds_minor: null, proceeds_account_id: null, reason: null, depreciated_minor: 20000, months_booked: 2, book_value_minor: 100000,
  added_by: 'p', as_of_decision_id: 'd', ...over,
});

const rights = (writes: boolean, posts: boolean) => ({ reads: true, writes, posts });

test('the bounds, kinds and ways of paying are 0318\'s, read from the migration', () => {
  assert.match(MIGRATION, new RegExp(`length\\(name\\) between 1 and ${MAX_ASSET_NAME}`));
  assert.match(MIGRATION, new RegExp(`life_months between 1 and ${MAX_ASSET_LIFE}`));
  assert.match(MIGRATION, new RegExp(`length\\(invoice_no\\) between 1 and ${MAX_ASSET_INVOICE}`));
  assert.match(MIGRATION, new RegExp(`length\\(notes\\) between 1 and ${MAX_ASSET_NOTES}`));
  assert.match(MIGRATION, new RegExp(`length\\(reason\\) between 1 and ${MAX_ASSET_REASON}`));
  assert.match(MIGRATION, new RegExp(`category in \\(${ASSET_CATEGORIES.map((c) => `'${c}'`).join(', ')}\\)`));
  assert.match(MIGRATION, new RegExp(`funding in \\(${ASSET_FUNDINGS.map((f) => `'${f}'`).join(', ')}\\)`));
});

test('an addition sends riyals as whole halalas, and only what its way of paying uses', () => {
  const paid = addAssetBody('d', draft(), '2026-12-17');
  assert.ok(paid.ok);
  assert.deepEqual(paid.body, {
    decision_id: 'd', name: 'Oven', category: 'kitchen', facility_id: 'fa', acquired_on: '2026-10-01', cost_minor: 120000,
    vat_minor: 18000, salvage_minor: 0, life_months: 60, funding: 'paid', paid_account_id: 'cash', supplier_id: null,
    opening_accum_minor: 0, maintenance_asset_id: null, invoice_no: null, notes: null,
  });
  const owed = addAssetBody('d', draft({ funding: 'supplier', facilityId: '' }), '2026-12-17');
  assert.ok(owed.ok);
  assert.deepEqual([owed.body.paid_account_id, owed.body.supplier_id, owed.body.facility_id], [null, 'sup', null]);
  const opening = addAssetBody('d', draft({ funding: 'opening' }), '2026-12-17');
  assert.ok(opening.ok);
  assert.deepEqual([opening.body.vat_minor, opening.body.opening_accum_minor], [0, 5000]);
});

test('CONTROL: an addition is refused before sending, naming what is wrong', () => {
  const problem = (over: Partial<AssetDraft>) => { const b = addAssetBody('d', draft(over), '2026-12-17'); return b.ok ? 'none' : b.problem; };
  assert.equal(problem({ name: '  ' }), 'name');
  assert.equal(problem({ acquiredOn: '2026-12-18' }), 'day');
  assert.equal(problem({ cost: '0' }), 'cost');
  assert.equal(problem({ cost: '1,200' }), 'cost');
  assert.equal(problem({ salvage: '1200' }), 'salvage');
  assert.equal(problem({ life: '601' }), 'life');
  assert.equal(problem({ life: '6.5' }), 'life');
  assert.equal(problem({ paidAccountId: '' }), 'account');
  assert.equal(problem({ funding: 'supplier', supplierId: '' }), 'supplier');
  assert.equal(problem({ funding: 'opening', openingAccum: '1300' }), 'opening');
  assert.equal(lifeInput('٦٠'), 60);
});

test('a change states its stamp and keeps the link to a vehicle or piece of equipment', () => {
  const c = changeAssetBody('d', row(), { name: 'Big oven', facilityId: '', salvage: '100', life: '48', invoiceNo: '', notes: '' });
  assert.ok(c.ok);
  assert.deepEqual(c.body, { decision_id: 'd', name: 'Big oven', facility_id: null, salvage_minor: 10000, life_months: 48,
    maintenance_asset_id: 'm', invoice_no: null, notes: null, expected_decision_id: 'd' });
  const bad = changeAssetBody('d', row(), { name: 'x', facilityId: '', salvage: '1200', life: '48', invoiceNo: '', notes: '' });
  assert.equal(bad.ok, false);
});

test('a sale names where the money went only when there is money, and says why', () => {
  const sold = disposeAssetBody('d', row(), '2026-12-17', '1000', 'cash', ' Sold ', '2026-12-17');
  assert.ok(sold.ok);
  assert.deepEqual(sold.body, { decision_id: 'd', disposed_on: '2026-12-17', proceeds_minor: 100000, proceeds_account_id: 'cash',
    reason: 'Sold', expected_decision_id: 'd' });
  const scrapped = disposeAssetBody('d', row(), '2026-12-17', '', 'cash', 'Scrapped', '2026-12-17');
  assert.ok(scrapped.ok);
  assert.equal(scrapped.body.proceeds_account_id, null);
  const fail = (day: string, money: string, acc: string, why: string) => {
    const b = disposeAssetBody('d', row(), day, money, acc, why, '2026-12-17'); return b.ok ? 'none' : b.problem;
  };
  assert.equal(fail('2026-09-30', '', '', 'x'), 'day');
  assert.equal(fail('2026-12-18', '', '', 'x'), 'day');
  assert.equal(fail('2026-12-17', '10', '', 'x'), 'account');
  assert.equal(fail('2026-12-17', '', '', ' '), 'reason');
});

test('each step is offered only to whom 0318 takes it from, only on an asset in use', () => {
  assert.deepEqual(assetActions(row(), rights(true, false)), ['change', 'dispose']);
  assert.deepEqual(assetActions(row(), rights(false, true)), ['cancel']);
  assert.deepEqual(assetActions(row({ status: 'disposed' }), rights(true, true)), []);
  assert.match(MIGRATION, /function erp\.cancel_fixed_asset[\s\S]*?'finance\.ledger', 'approve'/);
  assert.match(MIGRATION, /function erp\.dispose_fixed_asset[\s\S]*?'finance\.ledger', 'write'/);
});

test('a lost write is known by its own stamp or asset; totals are BigInt over the assets in use', () => {
  assert.equal(assetHolds([row()], 'd', null), true);
  assert.equal(assetHolds([row()], 'x', 'a'), true);
  assert.equal(assetHolds([row()], 'x', null), false);
  assert.deepEqual(assetTotals([row(), row({ status: 'cancelled' }), row({ opening_accum_minor: 5000, book_value_minor: 95000 })]),
    { cost: 240000n, depreciated: 45000n, book: 195000n });
});

test('the page is a real entry on the books\' right, routed, worded in both languages, with no timer', () => {
  const entry = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'fixed_assets')!;
  assert.deepEqual([entry.capability, entry.planned ?? false], ['finance.ledger', false]);
  assert.equal(formatRoute(parseRoute('#fixed_assets')), '#fixed_assets');
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout|actor/);
  for (const lang of ['en', 'ar'] as const) {
    for (const key of SCREEN.matchAll(/t\(lang, '([a-z_]+)'/g)) assert.notEqual(t(lang, key[1] as Key), key[1], key[1]);
    for (const c of ASSET_CATEGORIES) assert.notEqual(t(lang, `fa_category_${c}` as Key), `fa_category_${c}`);
    for (const f of ASSET_FUNDINGS) assert.notEqual(t(lang, `fa_funding_${f}` as Key), `fa_funding_${f}`);
    for (const p of ['name', 'day', 'cost', 'vat', 'salvage', 'life', 'account', 'supplier', 'opening', 'invoice', 'notes', 'reason']) {
      assert.notEqual(t(lang, `fa_problem_${p}` as Key), `fa_problem_${p}`);
    }
  }
});

test('every refusal 0318 raises by name is worded in both languages', () => {
  const raised = new Set([...MIGRATION.matchAll(/constraint = '(fixed_asset_[a-z_]+)'/g)].map((m) => m[1]!));
  const silent = new Set(['fixed_asset_decision_pkey', 'fixed_asset_pkey', 'fixed_asset_exists', 'fixed_asset_stale',
    'fixed_asset_category_is_known', 'fixed_asset_funding_is_known', 'fixed_asset_facility_exists', 'fixed_asset_maintenance_asset_exists',
    'fixed_asset_is_kept', 'fixed_asset_is_fixed']);
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of raised) {
      if (silent.has(c)) continue;
      const text = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null }).text;
      assert.notEqual(text, generic, `${lang} ${c}`);
    }
  }
});
