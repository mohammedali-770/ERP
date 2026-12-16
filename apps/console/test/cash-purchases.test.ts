import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type ViewerFacility } from '../src/api.ts';
import {
  amountInput, cashLines, cashPurchaseRights, cashReversible, dayIn, MAX_CASH_LINES, MAX_SLIP, NO_CASH_PURCHASE_RIGHTS,
  purchaseHoldsReversal, recordCashBody, reverseCashBody, type DraftCashLine,
} from '../src/cash-purchases.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION, itemIsVisible } from '../src/navigation.ts';
import { formatRoute, navIdOf, parseRoute, type Route } from '../src/route.ts';
import { toViewer } from '../src/viewer.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216001500_cash_purchases.sql');
const EDGE = read('supabase/functions/_shared/cash-purchases.ts');
const SCREEN = read('apps/console/src/screens/CashPurchases.tsx');
const LOGIC = read('apps/console/src/cash-purchases.ts');
const APP = read('apps/console/src/App.tsx');

const BRANCH = '01936f00-0000-7000-8000-000000000401';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const FACTORY = '01936f00-0000-7000-8000-000000000404';
const SUPPLIER = '01936f00-0000-7000-8000-000000005101';
const RICE_KG = '01936f00-0000-7000-8000-000000004225';
const RICE_BAG = '01936f00-0000-7000-8000-000000004226';
const PURCHASE = '01936f00-0000-7000-8000-0000000c0015';
const D = '01936f00-0000-7000-8000-0000000c0001';

function fake() {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ status: 'ok', decision_id: 'd', purchases: [], purchase: {}, items: [] }), { status: 200 });
  };
  return { sent, fetch };
}
const api = (f: ReturnType<typeof fake>) => createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });
const keys = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(keys)
  : typeof v === 'object' && v !== null ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]) : []);
const line = (over: Partial<DraftCashLine> = {}): DraftCashLine => ({ itemUnitId: RICE_KG, quantity: '5', amount: '22.50', expiry: '', vat: false, ...over });

// --- the client ----------------------------------------------------------------

test('CONTROL: no cash purchase call names an actor, a kind, a total or a VAT rate; what is reversed is the path', async () => {
  const f = fake();
  const a = api(f);
  const built = cashLines([line(), line({ itemUnitId: RICE_BAG, quantity: '2', amount: '40', expiry: '2027-03-01', vat: true })]);
  assert.ok(built.ok);
  await a.recordCashPurchase(recordCashBody({ decision_id: D }, {
    facilityId: WAREHOUSE, supplierId: SUPPLIER, boughtAt: '2026-12-16T08:00:00+03:00', lines: built.value, slip: '  SLIP-7 ',
  }));
  await a.reverseCashPurchase(PURCHASE, reverseCashBody({ decision_id: D }, { facilityId: WAREHOUSE, reason: ' Wrong supplier. ', overrideReason: ' ' }));
  for (const s of f.sent) {
    const k = keys(s.body);
    for (const banned of ['actor_id', 'person_id', 'actor', 'kind', 'state', 'total_minor', 'vat_rate_bp', 'price_minor', 'purchase_decision_id']) {
      assert.ok(!k.includes(banned), `${s.url} carries ${banned}`);
    }
    assert.equal(s.method, 'POST');
  }
  assert.deepEqual(f.sent.map((s) => s.url.replace('https://edge.test/functions/v1', '')), ['/cash-purchases', `/cash-purchases/${PURCHASE}/reverse`]);
  const [record, reverse] = f.sent.map((s) => s.body as Record<string, unknown>);
  assert.deepEqual(record, {
    decision_id: D, facility_id: WAREHOUSE, supplier_id: SUPPLIER, bought_at: '2026-12-16T08:00:00+03:00',
    lines: [
      { item_unit_id: RICE_KG, quantity: '5', amount_minor: 2250, vat_included: false },
      { item_unit_id: RICE_BAG, quantity: '2', amount_minor: 4000, vat_included: true, expiry_date: '2027-03-01' },
    ],
    slip_number: 'SLIP-7',
  }, 'a purchase names its facility; an expiry only where typed; what was paid in whole halalas; whether each slip showed VAT, always; the slip trimmed');
  assert.deepEqual(reverse, { decision_id: D, facility_id: WAREHOUSE, reason: 'Wrong supplier.', override_reason: null },
    'the purchase is named only in the path; a blank override is null');
  assert.equal(recordCashBody({ decision_id: D }, { facilityId: FACTORY, supplierId: SUPPLIER, boughtAt: null, lines: built.value, slip: ' ' })
    .slip_number, null, 'no slip is null, never ""');
  for (const s of f.sent) {
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (typeof v === 'object' && v !== null) {
        for (const [k, x] of Object.entries(v)) {
          if (/quantity/.test(k)) assert.equal(typeof x, 'string', `${s.url}: ${k}`);
          if (/_minor$/.test(k)) assert.ok(Number.isSafeInteger(x), `${s.url}: ${k}`);
          walk(x);
        }
      }
    };
    walk(s.body);
  }
});

test('the reads ask at the facility worked at, a period as two calendar days and the day stated', async () => {
  const f = fake();
  const a = api(f);
  await a.cashPurchases({ facilityId: FACTORY, from: '2026-12-01', to: '2027-01-01' });
  await a.getCashPurchase(FACTORY, PURCHASE);
  await a.stockDay(FACTORY, '2026-12-16');
  assert.deepEqual(f.sent.map((s) => s.url.replace('https://edge.test/functions/v1', '')), [
    `/cash-purchases?facility_id=${FACTORY}&from=2026-12-01&to=2027-01-01`,
    `/cash-purchases/${PURCHASE}?facility_id=${FACTORY}`,
    `/cash-purchases/day?facility_id=${FACTORY}&day=2026-12-16`,
  ]);
  for (const s of f.sent) assert.equal(s.method, 'GET');
  // The edge's own paths, read from its source: the console asks nothing it does not serve.
  for (const p of ["path[0] === 'day'", "path[1] === 'reverse'", "ok({ purchases:", "ok({ purchase:", "ok({ items:"]) assert.ok(EDGE.includes(p), p);
});

// --- who and where -----------------------------------------------------------------

const ENTRIES = {
  purchases: NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'cash_purchases')!,
  day: NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'stock_day')!,
};

function viewerWith(perms: string[], state = 'pilot', preview = false) {
  const v = toViewer({
    person: { person_id: 'p', employee_number: '1', full_name_en: 'x', full_name_ar: 'س' }, facility_id: null, org_wide: false, facilities: [],
    permissions: perms,
    states: { 'procurement.cash_purchases': state, 'procurement.suppliers': 'enabled', 'inventory.items': 'enabled', 'inventory.stock': 'enabled' },
    brands: [], units: [],
  } as never);
  return { ...v, preview };
}

const fac = (id: string, type: string): ViewerFacility => ({ facility_id: id, code: 'X', facility_type: type, name_en: 'x', name_ar: 'س', brand_id: 'b' });
const MANAGER = ['procurement.cash_purchases:read', 'procurement.cash_purchases:write', 'procurement.suppliers:read', 'inventory.items:read',
  'inventory.stock:read', 'inventory.stock:write'];

test('CONTROL: cash purchases and the day are read and recorded only at a warehouse or a factory, with every right 0034 asks', () => {
  assert.equal(ENTRIES.purchases.capability, 'procurement.cash_purchases');
  assert.deepEqual(ENTRIES.purchases.alsoReads, ['procurement.suppliers', 'inventory.items'], 'every 0034 purchase read asks suppliers and items too');
  assert.match(MIGRATION, /perform erp\.assert_permitted\(p_actor_id, 'procurement\.cash_purchases', 'read', p_facility_id\);\s+perform erp\.assert_permitted\(p_actor_id, 'procurement\.suppliers', 'read', p_facility_id\);\s+perform erp\.assert_permitted\(p_actor_id, 'inventory\.items', 'read', p_facility_id\);/);
  assert.equal(ENTRIES.day.capability, 'inventory.stock');
  assert.deepEqual(ENTRIES.day.alsoReads, ['inventory.items']);
  assert.match(MIGRATION, /erp\.stock_day[\s\S]*?perform erp\.assert_permitted\(p_actor_id, 'inventory\.stock', 'read', p_facility_id\);\s+perform erp\.assert_permitted\(p_actor_id, 'inventory\.items', 'read', p_facility_id\);/);
  for (const [id, type] of [[WAREHOUSE, 'warehouse'], [FACTORY, 'factory']] as const) {
    assert.deepEqual(cashPurchaseRights(fac(id, type), viewerWith(MANAGER), ENTRIES, itemIsVisible), { sees: true, records: true, seesDay: true }, type);
  }
  for (const type of ['branch', 'office']) {
    assert.deepEqual(cashPurchaseRights(fac(BRANCH, type), viewerWith(MANAGER), ENTRIES, itemIsVisible), NO_CASH_PURCHASE_RIGHTS, type);
  }
  assert.deepEqual(cashPurchaseRights(undefined, viewerWith(MANAGER), ENTRIES, itemIsVisible), NO_CASH_PURCHASE_RIGHTS, 'never organisation-wide');
  const at = fac(FACTORY, 'factory');
  // Recording asks write on cash purchases and on stock (0034's routes ask both).
  assert.match(MIGRATION, /'procurement\.cash_purchases', 'write', p_facility_id\);[\s\S]*?'inventory\.stock', 'write', p_facility_id\);/);
  assert.deepEqual(cashPurchaseRights(at, viewerWith(MANAGER.filter((p) => p !== 'inventory.stock:write')), ENTRIES, itemIsVisible),
    { sees: true, records: false, seesDay: true });
  assert.deepEqual(cashPurchaseRights(at, viewerWith(MANAGER.filter((p) => p !== 'procurement.cash_purchases:write')), ENTRIES, itemIsVisible),
    { sees: true, records: false, seesDay: true });
  // Without read on suppliers, no purchase is read; the day still is: it names no supplier.
  assert.deepEqual(cashPurchaseRights(at, viewerWith(MANAGER.filter((p) => p !== 'procurement.suppliers:read')), ENTRIES, itemIsVisible),
    { sees: false, records: false, seesDay: true });
  // The accountant and the general manager read (0035's seed); read-only, withdrawn and a preview admit nothing new.
  assert.deepEqual(cashPurchaseRights(at, viewerWith(['procurement.cash_purchases:read', 'procurement.suppliers:read', 'inventory.items:read']),
    ENTRIES, itemIsVisible), { sees: true, records: false, seesDay: false });
  for (const state of ['read_only', 'withdrawn']) {
    assert.deepEqual(cashPurchaseRights(at, viewerWith(MANAGER, state), ENTRIES, itemIsVisible), { sees: true, records: false, seesDay: true }, state);
  }
  assert.deepEqual(cashPurchaseRights(at, viewerWith(MANAGER, 'pilot', true), ENTRIES, itemIsVisible), { sees: true, records: false, seesDay: true });
  assert.deepEqual(cashPurchaseRights(at, viewerWith(MANAGER, 'hidden'), ENTRIES, itemIsVisible), { sees: false, records: false, seesDay: true });
  assert.match(APP, /cashPurchases: cashPurchaseRights\(workingFacility\(data\.facilities, facilityId\), viewer, CASH, itemIsVisible\),/);
});

test('the routes round-trip, belong to their entries, and never name a facility or a day', () => {
  const routes: Array<[Route, string]> = [
    [{ screen: 'cash_purchases' }, 'cash_purchases'], [{ screen: 'cash_purchase_new' }, 'cash_purchases'],
    [{ screen: 'cash_purchase', decisionId: PURCHASE }, 'cash_purchases'], [{ screen: 'stock_day' }, 'stock_day'],
  ];
  for (const [r, nav] of routes) {
    assert.deepEqual(parseRoute(formatRoute(r)), r);
    assert.equal(navIdOf(r), nav);
    assert.ok(!formatRoute(r).includes(FACTORY));
  }
  assert.deepEqual(parseRoute(`#cash_purchases/${PURCHASE.toUpperCase()}`), { screen: 'cash_purchase', decisionId: PURCHASE });
  assert.equal(parseRoute('#cash_purchases/SLIP-1').screen, 'unknown');
  assert.equal(parseRoute(`#cash_purchases/${PURCHASE}/reverse`).screen, 'unknown');
  assert.equal(parseRoute('#stock_day/2026-12-16').screen, 'unknown', 'the day is the page\'s, never the route\'s');
});

// --- amounts and lines ---------------------------------------------------------

test('what was paid is riyals read into whole halalas by their digits, never through a float, within 0034\'s caps', () => {
  assert.deepEqual(amountInput('0.29'), { ok: true, value: 29 }, 'not 28');
  assert.deepEqual(amountInput('22.5'), { ok: true, value: 2250 });
  assert.deepEqual(amountInput('٢٢٫٥'), { ok: true, value: 2250 }, 'Arabic-Indic digits and separator');
  assert.deepEqual(amountInput('0'), { ok: true, value: 0 }, 'something given free still came in');
  assert.deepEqual(amountInput('1000000000000'), { ok: true, value: 100_000_000_000_000 }, '0034\'s line cap, exactly');
  for (const bad of ['1000000000000.01', '', '1,000', '1.234', '-1', '1e3', '.5', 'abc']) assert.deepEqual(amountInput(bad), { ok: false }, bad);
  // 0034's caps, read from the migration.
  assert.match(MIGRATION, /\(v_line ->> 'amount_minor'\)::numeric > 100000000000000 then/);
  assert.match(MIGRATION, /if v_total > 1000000000000000 then/);
  assert.match(LOGIC, /MAX_LINE_MINOR = 100_000_000_000_000n/);
  assert.match(LOGIC, /MAX_TOTAL_MINOR = 1_000_000_000_000_000n/);
  assert.doesNotMatch(LOGIC, /parseFloat|Number\(m\[1\]\) \* 100/, 'no float in an amount');
});

test('lines are 1 to 200, one per pack, each a quantity above nothing, an amount and an expiry only where typed', () => {
  assert.match(MIGRATION, /or jsonb_array_length\(p_lines\) = 0 or jsonb_array_length\(p_lines\) > 200 then/);
  assert.equal(MAX_CASH_LINES, 200);
  assert.equal(MAX_SLIP, 64);
  assert.deepEqual(cashLines([]), { ok: false, problem: { kind: 'no_lines' } });
  assert.deepEqual(cashLines(Array.from({ length: 201 }, () => line())), { ok: false, problem: { kind: 'too_many' } });
  assert.deepEqual(cashLines([line({ itemUnitId: '' })]), { ok: false, problem: { kind: 'pack', line: 1 } });
  assert.deepEqual(cashLines([line(), line({ amount: '1' })]), { ok: false, problem: { kind: 'repeat', line: 2, first: 1 } });
  assert.deepEqual(cashLines([line({ quantity: '0' })]), { ok: false, problem: { kind: 'quantity', line: 1 } }, 'a quantity bought is more than nothing');
  assert.deepEqual(cashLines([line({ amount: '' })]), { ok: false, problem: { kind: 'amount', line: 1 } });
  assert.deepEqual(cashLines([line({ expiry: '2027-02-30' })]), { ok: false, problem: { kind: 'expiry', line: 1 } }, 'off the calendar');
  const big = Array.from({ length: 11 }, (_, i) => line({ itemUnitId: `u${i}`, amount: '1000000000000' }));
  assert.deepEqual(cashLines(big), { ok: false, problem: { kind: 'total' } });
  const ok = cashLines([line(), line({ itemUnitId: RICE_BAG, amount: '0.05' })]);
  assert.ok(ok.ok && ok.total === 2255n);
  assert.ok(ok.ok && !('expiry_date' in ok.value[0]!), 'no expiry key where none was typed: 0020 refuses one for an item with no lot rule');
});

test('Start over knows a lost reversal by its own id, and a reversal is offered once, where recording is', () => {
  assert.equal(purchaseHoldsReversal({ reversed_by_decision_id: D }, D), true);
  assert.equal(purchaseHoldsReversal({ reversed_by_decision_id: null }, D), false);
  assert.equal(purchaseHoldsReversal(null, D), false);
  const rights = { sees: true, records: true, seesDay: true };
  assert.equal(cashReversible({ reversed_by_decision_id: null }, rights, 'open'), true);
  assert.equal(cashReversible({ reversed_by_decision_id: null }, rights, null), true, 'unknown is offered; 0034 decides');
  assert.equal(cashReversible({ reversed_by_decision_id: D }, rights, 'open'), false, 'already reversed');
  assert.equal(cashReversible({ reversed_by_decision_id: null }, rights, 'closed'), false, 'a closed facility posts nothing');
  assert.equal(cashReversible({ reversed_by_decision_id: null }, { ...rights, records: false }, 'open'), false);
  assert.match(SCREEN, /\(seen\) => purchaseHoldsReversal\(seen, ids\.decision_id\)/);
  // A lost record is looked for by its own id: a cash purchase is the decision that records it.
  assert.match(SCREEN, /const found = await api\.getCashPurchase\(facilityId, ids\.decision_id\);/);
});

test('"today" is Riyadh\'s calendar day, never UTC\'s', () => {
  assert.equal(dayIn(new Date('2026-12-15T21:30:00Z')), '2026-12-16', '00:30 in Riyadh');
  assert.equal(dayIn(new Date('2026-12-15T20:59:00Z')), '2026-12-15');
  assert.match(SCREEN, /useState\(\(\) => dayIn\(new Date\(\)\)\)/);
});

test('the screens read and write only at the facility worked at, and add nothing up on the day\'s sheet', () => {
  assert.doesNotMatch(SCREEN, /ctx\.facilityId\b/, 'every page reads its facility through stockPlace');
  assert.equal([...SCREEN.matchAll(/const place = stockPlace\(ctx\);/g)].length, 4);
  // The sheet shows 0034's figures; a quantity is never summed or parsed as a number.
  const day = SCREEN.slice(SCREEN.indexOf('export function StockDay'));
  assert.doesNotMatch(day, /Number\(|parseFloat|BigInt\(/);
  // The override is offered only to one who holds it.
  assert.match(SCREEN, /overrideReason: ctx\.stockOverride \? override : ''/);
  // No VAT rate or VAT amount is typed: what was paid is the slip's (ADR-0041 §3). Each line only
  // ticks whether its slip showed VAT, which costing takes out (0039).
  assert.doesNotMatch(SCREEN, /vat_?rate|vatRate|vat_minor|vatMinor/i);
  assert.match(SCREEN, /type="checkbox"\s+checked=\{l\.vat\}/);
});

test('every constraint 0034 raises for a person to act on is worded in both languages, and its retry key is not', () => {
  // cash_purchase_is_fixed binds the owner; no route reaches it.
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!))].filter((c) => c !== 'cash_purchase_is_fixed');
  assert.ok(raised.length >= 11, raised.join(', '));
  for (const lang of ['en', 'ar'] as const) {
    const generic = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
    for (const c of [...raised, 'lot_expiry_stated_iff_rule', 'lot_expiry_already_passed', 'lot_expiry_is_a_date', 'supplier_admits_no_new_work',
      'stock_would_go_negative', 'stock_receipt_reversed_through_its_order']) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, generic, `${lang}: ${c}`);
    }
  }
  const messages = read('apps/console/src/messages.ts');
  assert.doesNotMatch(messages, /cash_purchase_pkey:|stock_decision_pkey:/, 'a native collision is no "already saved"');
  for (const c of [...messages.matchAll(/^\s+(cash_purchase_\w+): '/gm)].map((m) => m[1]!)) {
    assert.ok(MIGRATION.includes(`constraint = '${c}'`), `${c} is one 0034 raises`);
  }
});
