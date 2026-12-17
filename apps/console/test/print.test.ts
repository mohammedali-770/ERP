import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { BranchOrder, BranchOrderSummaryRow, PurchaseOrder, ViewerFacility, ViewerUnit } from '../src/api.ts';
import { STRINGS } from '../src/i18n.ts';
import {
  branchOrderDoc, branchStatementDoc, deliveryNoteDoc, dispatchedAt, goodsReceivedDoc, hasDeliveryNote, orderStamp, PRINT_KINDS, printTitle,
  purchaseOrderDoc, type Cell, type PrintDoc,
} from '../src/print.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const CSS = read('apps/console/src/style.css');
const SHEET = read('apps/console/src/screens/Print.tsx');
const LOGIC = read('apps/console/src/print.ts');
const PO_SCREEN = read('apps/console/src/screens/PurchaseOrders.tsx');
const BO_SCREEN = read('apps/console/src/screens/BranchOrders.tsx');

const PERSON = '01936f00-0000-7000-8000-0000000000aa';
const OTHER = '01936f00-0000-7000-8000-0000000000bb';
const NOW = '2026-12-16T09:30:00Z';

const units: ViewerUnit[] = [
  { unit_key: 'kg', dimension: 'mass', name_en: 'Kilogram', name_ar: 'كيلوغرام', symbol_en: 'kg', symbol_ar: 'كغ' },
  { unit_key: 'box', dimension: 'pack', name_en: 'Box', name_ar: 'صندوق', symbol_en: 'box', symbol_ar: 'صندوق' },
];
const en = { lang: 'en' as const, units, now: NOW };
const ar = { lang: 'ar' as const, units, now: NOW };

const warehouse: ViewerFacility = {
  facility_id: '01936f00-0000-7000-8000-000000000403', code: 'WH01', facility_type: 'warehouse',
  name_en: 'Central warehouse', name_ar: 'المستودع المركزي', brand_id: '01936f00-0000-7000-8000-000000000001',
};

function po(state: PurchaseOrder['state'] = 'approved'): PurchaseOrder {
  return {
    purchase_order_id: '01936f00-0000-7000-8000-000000000501', number: 'PO-WH01-000012', business_date: '2026-12-15',
    state, progress: 'partial', supplier_id: '01936f00-0000-7000-8000-000000000601', supplier_code: 'SUP7',
    supplier_name_en: 'Fresh Farms', supplier_name_ar: 'المزارع الطازجة', supplier_status: 'active', currency: 'SAR', vat_rate_bp: 1500,
    subtotal_minor: 123_457, vat_minor: 18_519, total_minor: 141_976, raised_by: PERSON, raised_at: '2026-12-15T07:00:00Z',
    as_of_decision_id: OTHER,
    lines: [{
      line_no: 1, item_id: 'i1', code: 'RM-001', name_en: 'Chicken breast', name_ar: 'صدر دجاج', base_unit_key: 'kg',
      item_unit_id: 'u1', unit_key: 'box', factor: '10.000000', supplier_item_id: 's1', quantity: '12.500000',
      price_minor: 9_876, amount_minor: 123_450, received: '5.000000', remaining: '7.500000',
    }],
    decisions: [],
    receipts: [{
      decision_id: 'r1', occurred_at: '2026-12-15T21:30:00Z', business_date: '2026-12-16', delivery_note: 'DN-88',
      actor_id: OTHER, decided_at: '2026-12-15T21:31:00Z', recorded_at: '2026-12-15T21:31:00Z',
      reversed_by_decision_id: null, reversed_by: null, reversed_at: null, lines: [{ order_line_no: 1, quantity: '5.000000' }],
    }],
  };
}

function bo(state: BranchOrder['state']): BranchOrder {
  const decisions: BranchOrder['decisions'] = [
    { decision_id: 'd1', seq: 1, kind: 'order_placed', state: 'pending', lines_stated: true, stock_decision_id: null, reverses_decision_id: null, note: null, actor_id: PERSON, decided_at: '2026-12-15T06:00:00Z', recorded_at: '2026-12-15T06:00:00Z' },
    { decision_id: 'd2', seq: 2, kind: 'order_dispatched', state: 'dispatched', lines_stated: false, stock_decision_id: 's1', reverses_decision_id: null, note: null, actor_id: OTHER, decided_at: '2026-12-15T10:00:00Z', recorded_at: '2026-12-15T10:00:00Z' },
    { decision_id: 'd3', seq: 3, kind: 'dispatch_reversed', state: 'approved', lines_stated: false, stock_decision_id: 's2', reverses_decision_id: 'd2', note: null, actor_id: OTHER, decided_at: '2026-12-15T11:00:00Z', recorded_at: '2026-12-15T11:00:00Z' },
    { decision_id: 'd4', seq: 4, kind: 'order_dispatched', state: 'dispatched', lines_stated: false, stock_decision_id: 's3', reverses_decision_id: null, note: null, actor_id: OTHER, decided_at: '2026-12-15T12:00:00Z', recorded_at: '2026-12-15T12:00:00Z' },
  ];
  return {
    branch_order_id: 'b1', number: 'BO-WH01-000034', business_date: '2026-12-15', for_date: '2026-12-16', cutoff_decision_id: null, state,
    branch_id: 'br', branch_code: 'BR03', branch_name_en: 'Olaya branch', branch_name_ar: 'فرع العليا',
    supplier_id: warehouse.facility_id, supplier_code: 'WH01', supplier_name_en: 'Central warehouse', supplier_name_ar: 'المستودع المركزي',
    total_minor: 49_900, currency: 'SAR', placed_by: PERSON, placed_at: '2026-12-15T06:00:00Z', lines_decision_id: 'd1', as_of_decision_id: 'd4',
    lines: [
      { line_no: 1, item_id: 'i1', code: 'RM-001', name_en: 'Chicken breast', name_ar: 'صدر دجاج', base_unit_key: 'kg', item_unit_id: 'u1', unit_key: 'box', factor: '10.000000', quantity: '4.000000', base_quantity: '40.000000', price_minor: 9_900, amount_minor: 39_600 },
      { line_no: 2, item_id: 'i2', code: 'RM-002', name_en: 'Rice', name_ar: 'أرز', base_unit_key: 'kg', item_unit_id: 'u2', unit_key: 'kg', factor: '1.000000', quantity: '2.500000', base_quantity: '2.500000', price_minor: 4_120, amount_minor: 10_300 },
    ],
    decisions,
    receipts: [],
  };
}

const text = (c: Cell) => c.map((r) => r.text).join('');
const factOf = (doc: PrintDoc, label: string) => doc.facts.find((f) => f.label === label);

test('a purchase order prints the figures the order recorded, never sums of its own', () => {
  const doc = purchaseOrderDoc(en, po(), warehouse);
  assert.equal(doc.kind, 'purchase_order');
  assert.equal(doc.number, 'PO-WH01-000012');
  assert.equal(doc.stamp, null);
  assert.deepEqual(doc.totals.map((x) => [x.label, x.value, x.strong]), [
    [STRINGS.en.po_subtotal, 'SAR 1,234.57', false],
    [`${STRINGS.en.po_vat} (15%)`, 'SAR 185.19', false],
    [STRINGS.en.po_total, 'SAR 1,419.76', true],
  ]);
  // The line's amount is the order's (123450), not 12.5 × 98.76 worked out again.
  const row = doc.rows[0]!;
  assert.equal(text(row[3]!), '12.5');
  assert.equal(text(row[4]!), 'SAR 98.76');
  assert.equal(text(row[5]!), 'SAR 1,234.50');
  assert.equal(text(row[2]!), 'Box (10 Kilogram)');
  assert.equal(doc.columns.length, row.length);
});

test('codes, quantities and amounts are isolated left to right; names are not', () => {
  const doc = purchaseOrderDoc(ar, po(), warehouse);
  const row = doc.rows[0]!;
  assert.deepEqual(row[1], [{ text: 'RM-001', ltr: true }, { text: ' — صدر دجاج' }]);
  assert.equal(row[3]![0]!.ltr, true);
  assert.equal(row[5]![0]!.ltr, true);
  assert.equal(text(row[5]!), '1,234.50 ر.س');
  assert.equal(text(factOf(doc, STRINGS.ar.supplier)!.value), 'SUP7 — المزارع الطازجة');
});

test('a document is titled in both languages, the reader\'s first', () => {
  const a = purchaseOrderDoc(ar, po(), warehouse);
  assert.equal(a.title, STRINGS.ar.print_purchase_order);
  assert.equal(a.titleOther, STRINGS.en.print_purchase_order);
  const e = branchOrderDoc(en, bo('approved'));
  assert.equal(e.title, 'Branch order');
  assert.equal(e.titleOther, STRINGS.ar.print_branch_order);
});

test('an order that is not one is stamped so on paper', () => {
  for (const s of ['pending', 'rejected', 'cancelled'] as const) {
    assert.notEqual(purchaseOrderDoc(en, po(s), warehouse).stamp, null, s);
    assert.notEqual(branchOrderDoc(en, bo(s)).stamp, null, s);
  }
  assert.equal(purchaseOrderDoc(en, po('approved'), warehouse).stamp, null);
  assert.equal(purchaseOrderDoc(en, po('closed'), warehouse).stamp, null);
  for (const s of ['approved', 'dispatched', 'received'] as const) assert.equal(branchOrderDoc(en, bo(s)).stamp, null, s);
  assert.equal(orderStamp('ar', 'pending'), STRINGS.ar.print_stamp_pending);
});

test('a goods received note states what that receipt took in, and a reversed one says so', () => {
  const order = po();
  const doc = goodsReceivedDoc(en, order, order.receipts[0]!, warehouse);
  assert.equal(doc.kind, 'goods_received');
  assert.equal(doc.stamp, null);
  assert.equal(doc.rows.length, 1);
  assert.equal(text(doc.rows[0]![3]!), '12.5');
  assert.equal(text(doc.rows[0]![4]!), '5');
  assert.equal(text(factOf(doc, 'Delivery note')!.value), 'DN-88');
  assert.deepEqual(doc.totals, []);
  const reversed = { ...order.receipts[0]!, reversed_by_decision_id: 'x', reversed_by: OTHER, reversed_at: NOW };
  assert.equal(goodsReceivedDoc(en, order, reversed, warehouse).stamp, STRINGS.en.print_stamp_reversed);
});

test('a branch order prints its lines at the prices it was placed at, and its own total', () => {
  const doc = branchOrderDoc(en, bo('approved'));
  assert.equal(doc.rows.length, 2);
  assert.equal(text(doc.rows[1]![4]!), 'SAR 41.20');
  assert.deepEqual(doc.totals.map((x) => x.value), ['SAR 499.00']);
  assert.ok(doc.notes.includes(STRINGS.en.bo_priced_when_placed));
});

test('a delivery note exists only once goods have left', () => {
  for (const s of ['pending', 'approved', 'rejected', 'cancelled'] as const) {
    assert.equal(hasDeliveryNote({ state: s }), false, s);
    assert.equal(deliveryNoteDoc(en, bo(s), null), null, s);
  }
  assert.equal(hasDeliveryNote({ state: 'dispatched' }), true);
  assert.equal(hasDeliveryNote({ state: 'received' }), true);
});

test('a delivery note carries no price, every line sent, and blanks for the branch to write', () => {
  const doc = deliveryNoteDoc(en, bo('dispatched'), null)!;
  assert.equal(doc.kind, 'delivery_note');
  assert.deepEqual(doc.totals, []);
  assert.ok(!doc.columns.some((c) => c.label === STRINGS.en.bo_price || c.label === STRINGS.en.bo_amount));
  assert.equal(doc.rows.length, 2);
  for (const row of doc.rows) {
    assert.equal(row.length, doc.columns.length);
    assert.deepEqual(row.slice(4), [[], [], []]);
  }
  assert.equal(text(doc.rows[0]![3]!), '4');
  assert.ok(doc.notes.includes(STRINGS.en.print_delivery_hint));
  assert.equal(doc.signatures.length, 3);
});

test('a delivery note is dated by the standing dispatch, not one reversed before it', () => {
  const order = bo('dispatched');
  assert.equal(dispatchedAt(order), '2026-12-15T12:00:00Z');
  assert.equal(dispatchedAt({ decisions: [] }), null);
});

test('a received order\'s delivery note carries the standing receipt\'s figures', () => {
  const order = bo('received');
  const receipt = {
    decision_id: 'rc', actor_id: OTHER, decided_at: '2026-12-16T05:00:00Z', stock_decision_id: 's9', note: 'One box wet',
    reversed_by_decision_id: null, reversed_by: null, reversed_at: null,
    lines: [
      { line_no: 1, quantity: '4.000000', short_quantity: '0.000000', damaged_quantity: '1.000000', received_quantity: '3.000000' },
      { line_no: 2, quantity: '2.500000', short_quantity: '0.500000', damaged_quantity: '0.000000', received_quantity: '2.000000' },
    ],
  };
  const doc = deliveryNoteDoc(en, order, receipt)!;
  assert.deepEqual(doc.rows.map((r) => r.slice(3).map(text)), [['4', '3', '0', '1'], ['2.5', '2', '0.5', '0']]);
  assert.deepEqual(doc.notes, ['One box wet']);
  assert.ok(factOf(doc, STRINGS.en.print_received_on));
});

test('no document names a person, by name or by id', () => {
  const order = po();
  const docs = [
    purchaseOrderDoc(en, order, warehouse), goodsReceivedDoc(en, order, order.receipts[0]!, warehouse),
    branchOrderDoc(ar, bo('received')), deliveryNoteDoc(en, bo('dispatched'), null)!,
  ];
  for (const d of docs) {
    const all = JSON.stringify(d);
    assert.ok(!all.includes(PERSON) && !all.includes(OTHER) && !all.includes(PERSON.slice(0, 8)), d.kind);
  }
  assert.ok(!/raised_by|placed_by|actor_id/.test(LOGIC.replace(/\/\*[\s\S]*?\*\//g, '')));
});

test('a document is stamped with the moment it was printed, in Riyadh', () => {
  const doc = branchOrderDoc(en, bo('approved'));
  assert.match(doc.printedAt, /12:30/);
});

test('a saved PDF is named by what it is, in characters every file system takes', () => {
  assert.equal(printTitle({ kind: 'delivery_note', number: 'BO-WH01-000034' }), 'delivery-note-BO-WH01-000034');
  assert.equal(printTitle({ kind: 'purchase_order', number: 'PO/1 2' }), 'purchase-order-PO_1_2');
  assert.deepEqual([...PRINT_KINDS], ['purchase_order', 'goods_received', 'branch_order', 'delivery_note', 'branch_statement', 'picking_sheet', 'staff_schedule']);
});

test('the print stylesheet hides the document on screen, and the console on paper while printing', () => {
  const screenPart = CSS.slice(0, CSS.indexOf('@media print'));
  assert.match(screenPart, /\.print-root \{ display: none; \}/);
  const printPart = CSS.slice(CSS.indexOf('@media print'));
  assert.match(printPart, /body\.printing > :not\(\.print-root\) \{ display: none !important; \}/);
  assert.match(printPart, /body\.printing > \.print-root \{ display: block; \}/);
  // A print from the browser's own menu still leaves the chrome and the forms off the page.
  assert.match(printPart, /\.hud, \.rail, \.actions, \.no-print, form, button/);
  assert.match(printPart, /@page \{ size: A4;/);
  // Logical properties only, so the same rules lay Arabic out right to left.
  const docRules = CSS.slice(CSS.indexOf('.print-doc {'));
  assert.ok(!/(margin|padding|border)-(left|right)|text-align: (left|right)/.test(docRules));
});

test('the sheet is drawn under <body>, prints on the press only, and never on a timer', () => {
  assert.match(SHEET, /createPortal\(/);
  assert.match(SHEET, /document\.body\.classList|body\.classList\.add\(PRINTING\)/);
  assert.match(SHEET, /export const PRINTING = 'printing'/);
  assert.match(SHEET, /addEventListener\('afterprint'/);
  assert.ok(!/setTimeout|setInterval/.test(SHEET));
  assert.equal((SHEET.match(/window\.print\(\)/g) ?? []).length, 1);
});

test('both order pages print, and a delivery note is offered only where one exists', () => {
  assert.match(PO_SCREEN, /purchaseOrderDoc\(/);
  assert.match(PO_SCREEN, /goodsReceivedDoc\(/);
  assert.match(PO_SCREEN, /\{printer\.sheet\}/);
  assert.match(BO_SCREEN, /branchOrderDoc\(/);
  assert.match(BO_SCREEN, /hasDeliveryNote\(order\) \? \(/);
  assert.match(BO_SCREEN, /deliveryNoteDoc\(printing\(\), order, receipt\)/);
  assert.match(BO_SCREEN, /\{printer\.sheet\}/);
  // A document is built on the press, so "printed at" is the moment of printing.
  for (const src of [PO_SCREEN, BO_SCREEN]) assert.match(src, /now: new Date\(\)\.toISOString\(\)/);
});

// --- the monthly branch statement (Wave 2, gap 42) ----------------------------------

function summaryRow(over: Partial<BranchOrderSummaryRow>): BranchOrderSummaryRow {
  return {
    branch_id: '01936f00-0000-7000-8000-000000000401', branch_code: 'BR01', branch_name_en: 'Olaya', branch_name_ar: 'العليا',
    supplier_id: warehouse.facility_id, supplier_code: 'WH01', supplier_name_en: 'Central warehouse', supplier_name_ar: 'المستودع المركزي',
    item_id: '01936f00-0000-7000-8000-000000004101', item_code: 'RM-CHK', item_name_en: 'Chicken', item_name_ar: 'دجاج',
    base_unit_key: 'kg', item_unit_id: '01936f00-0000-7000-8000-000000004203', unit_key: 'box', factor: '10.000',
    order_count: 3, received_quantity: '7.500', received_base_quantity: '75', value_minor: 4_503_000_000_000_001, currency: 'SAR',
    ...over,
  };
}

test('a branch statement prints the items report\'s rows for one branch, totalled in BigInt, and says what is unpriced', () => {
  const rows = [summaryRow({}), summaryRow({ item_code: 'PK-BOX', item_name_en: 'Box', value_minor: 4_503_000_000_000_001 })];
  const doc = branchStatementDoc(en, { code: 'BR01', name: 'Olaya' }, { from: '2026-11-01', to: '2026-12-01' }, rows, warehouse, 2);
  assert.equal(doc.kind, 'branch_statement');
  assert.equal(doc.title, 'Branch statement');
  assert.equal(doc.titleOther, STRINGS.ar.print_branch_statement);
  assert.equal(doc.number, 'BR01-2026-11-01');
  assert.equal(doc.rows.length, 2);
  assert.deepEqual(doc.facts[1]!.value.map((r) => r.text).join(''), '2026-11-01 – 2026-11-30', 'the last day counted, never the day after');
  // 2 × 4,503,000,000,000,001 is past 2^53: a float would lose its last halala.
  assert.match(doc.totals[0]!.value, /90,060,000,000,000\.02/);
  assert.equal(doc.notes.length, 2, 'the rule, and the unpriced lines');
  assert.equal(branchStatementDoc(en, { code: 'BR01', name: 'Olaya' }, { from: '2026-11-01', to: '2026-12-01' }, rows, null, 0).notes.length, 1);
  assert.equal(doc.stamp, null);
});

test('the reports page offers the statement only for one branch whose rows are shown', () => {
  const page = read('apps/console/src/screens/BranchOrderReports.tsx');
  assert.match(page, /view === 'items' && chosen !== null && period !== null && summary !== null && summary\.length > 0/);
  // Codex review of #134: summary answered before totals printed no unpriced warning.
  assert.match(page, /summary\.length > 0\s*&& totals !== null\s*\?/, 'never before the totals that say what is unpriced');
  assert.match(page, /statement\.unpriced\)\)/, 'the unpriced count printed is the one read with the statement');
  assert.match(page, /const printer = usePrint\(lang\);/);
});
