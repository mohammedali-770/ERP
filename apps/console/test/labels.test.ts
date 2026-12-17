import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type LotRow, type ProductionBatch } from '../src/api.ts';
import { code128Bars, code128Modules, code128Values, PATTERNS } from '../src/barcode.ts';
import { STRINGS } from '../src/i18n.ts';
import { batchLabel, batchLot, LABEL_COPIES_MAX, labelsOffered, parseCopies, recordingDecision } from '../src/labels.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

// ---------------------------------------------------------------------------
// Code 128
// ---------------------------------------------------------------------------

test('the symbol table is ISO 15417 shaped: 107 patterns, each 11 modules (the stop 13), bars even, all distinct', () => {
  assert.equal(PATTERNS.length, 107);
  PATTERNS.forEach((p, v) => {
    const widths = [...p].map(Number);
    const total = widths.reduce((a, b) => a + b, 0);
    assert.equal(total, v === 106 ? 13 : 11, `pattern ${v}`);
    const bars = widths.filter((_, k) => k % 2 === 0).reduce((a, b) => a + b, 0);
    // Every symbol's bars add to an even number of modules: a typo in the table breaks it.
    assert.equal(bars % 2, 0, `pattern ${v} bars`);
    assert.ok(widths.every((w) => w >= 1 && w <= 4), `pattern ${v} widths`);
  });
  assert.equal(new Set(PATTERNS).size, 107);
});

test('code set B and its checksum: "Wikipedia" checks to 88, as the standard\'s worked example', () => {
  const v = code128Values('Wikipedia');
  assert.deepEqual(v, [104, 55, 73, 75, 73, 80, 69, 68, 73, 65, 88]);
});

test('a run of four or more digits is packed into code set C, an odd run leaving its first digit in B', () => {
  // CHK-261216-1: B for "CHK-", C for 26 12 16, B again for "-1".
  assert.deepEqual(code128Values('CHK-261216-1')?.slice(0, -1),
    [104, 35, 40, 43, 13, 99, 26, 12, 16, 100, 13, 17]);
  // An odd run of five: the first digit in B, then two pairs in C.
  assert.deepEqual(code128Values('A12345')?.slice(0, -1), [104, 33, 17, 99, 23, 45]);
  // Three digits stay in B: switching would cost more than it saves.
  assert.deepEqual(code128Values('A123')?.slice(0, -1), [104, 33, 17, 18, 19]);
  // Starting with an even run starts in C.
  assert.deepEqual(code128Values('1234-A')?.slice(0, -1), [105, 12, 34, 100, 13, 33]);
});

test('the checksum weights each symbol by its place, the start by one', () => {
  for (const text of ['CHK-261216-1', 'SHAWARMA.MIX_2-261231-12', '1234-A', 'A']) {
    const v = code128Values(text)!;
    let sum = v[0]!;
    for (let k = 1; k < v.length - 1; k++) sum += v[k]! * k;
    assert.equal(v[v.length - 1], sum % 103, text);
  }
});

test('what code set B cannot carry is never drawn: no bars rather than bars that say something else', () => {
  assert.equal(code128Values(''), null);
  assert.equal(code128Values('دجاج'), null);
  assert.equal(code128Values('A\tB'), null);
  assert.equal(code128Bars('é'), null);
});

test('the modules run bar, space, bar from start to the stop\'s last bar, with the quiet zone the drawer\'s', () => {
  const widths = code128Modules('CHK-261216-1')!;
  const symbols = code128Values('CHK-261216-1')!.length;
  assert.equal(widths.length, symbols * 6 + 7);
  assert.equal(widths.reduce((a, b) => a + b, 0), symbols * 11 + 13);
  const drawn = code128Bars('CHK-261216-1', 10)!;
  assert.equal(drawn.width, symbols * 11 + 13 + 20);
  assert.equal(drawn.bars[0]!.x, 10);
  assert.equal(drawn.bars.length, Math.ceil(widths.length / 2));
});

test('a lot code of a usual item fits a 60 mm label at a module a 203 dpi printer draws in two dots or more', () => {
  // 56 mm of bars and quiet zone. An item code of up to 12 characters gives a module of
  // 0.2 mm or more; the longest the catalogue allows (24) still prints, at about 0.13 mm,
  // which needs a good scanner: said in ADR-0046, not hidden.
  const usual = code128Bars('SHAWARMA-MIX-261216-1')!;
  assert.ok(56 / usual.width >= 0.2, `module ${(56 / usual.width).toFixed(3)} mm`);
  const longest = code128Bars(`${'A'.repeat(24)}-261216-12`)!;
  assert.ok(56 / longest.width >= 0.13, `module ${(56 / longest.width).toFixed(3)} mm`);
});

// ---------------------------------------------------------------------------
// The label
// ---------------------------------------------------------------------------

const FACTORY = '01936f00-0000-7000-8000-000000000404';
const ITEM = '01936f00-0000-7000-8000-000000000701';
const STOCK_DECISION = '01936f00-0000-7000-8000-000000000901';

function batch(state: ProductionBatch['state'] = 'recorded'): ProductionBatch {
  return {
    batch_id: '01936f00-0000-7000-8000-000000000801', facility_id: FACTORY, business_date: '2026-12-16',
    produced_at: '2026-12-16T06:00:00Z', state, item_id: ITEM, code: 'SHAWARMA-MIX', name_en: 'Shawarma mix',
    name_ar: 'خلطة شاورما', base_unit_key: 'kg', item_unit_id: '01936f00-0000-7000-8000-000000000711', unit_key: 'kg',
    factor: '1', quantity: '40', base_quantity: '40', recipe_id: '01936f00-0000-7000-8000-000000000721',
    recipe_effective_from: '2026-12-01T00:00:00Z', recorded_by: '01936f00-0000-7000-8000-0000000000aa',
    as_of_decision_id: STOCK_DECISION, lines: [],
    decisions: [
      ...(state === 'reversed' ? [{
        decision_id: '01936f00-0000-7000-8000-000000000902', seq: 8, kind: 'batch_reversed' as const, state: 'reversed' as const,
        stock_decision_id: '01936f00-0000-7000-8000-000000000902', reverses_decision_id: STOCK_DECISION, note: 'wrong',
        actor_id: '01936f00-0000-7000-8000-0000000000aa', decided_at: '2026-12-16T07:00:00Z', recorded_at: '2026-12-16T07:00:00Z',
      }] : []),
      {
        decision_id: STOCK_DECISION, seq: 7, kind: 'batch_recorded', state: 'recorded', stock_decision_id: STOCK_DECISION,
        reverses_decision_id: null, note: null, actor_id: '01936f00-0000-7000-8000-0000000000aa',
        decided_at: '2026-12-16T06:00:00Z', recorded_at: '2026-12-16T06:00:00Z',
      },
    ],
  };
}

function lot(over: Partial<LotRow> = {}): LotRow {
  return {
    lot_id: '01936f00-0000-7000-8000-000000000a01', code: 'SHAWARMA-MIX-261216-1', item_id: ITEM, item_code: 'SHAWARMA-MIX',
    name_en: 'Shawarma mix', name_ar: 'خلطة شاورما', base_unit_key: 'kg', begun_on: '2026-12-16', expires_on: '2026-12-19',
    on_hand: '40', expiry_state: 'in_date', days_left: 3, warning_days: 1, begun_kind: 'production',
    begun_decision_id: STOCK_DECISION, as_of_decision_id: STOCK_DECISION, supplier_lot: null, ...over,
  };
}

test('the lot labelled is the one the batch\'s own recording began, never another of its item', () => {
  assert.equal(recordingDecision(batch('reversed')), STOCK_DECISION);
  const other = lot({ lot_id: 'x', code: 'SHAWARMA-MIX-261216-2', begun_decision_id: '01936f00-0000-7000-8000-000000000999' });
  const bought = lot({ lot_id: 'y', code: 'SHAWARMA-MIX-261216-3', begun_kind: 'receipt' });
  assert.equal(batchLot(batch(), [other, bought, lot()])?.lot_id, lot().lot_id);
  assert.equal(batchLot(batch(), [other, bought]), null);
  assert.equal(batchLot(batch(), [lot({ item_id: 'z' })]), null);
});

test('a label carries the lot\'s own code, day and expiry, worked out nowhere here', () => {
  const l = batchLabel(batch(), lot());
  assert.deepEqual(l, {
    lotCode: 'SHAWARMA-MIX-261216-1', itemCode: 'SHAWARMA-MIX', nameEn: 'Shawarma mix', nameAr: 'خلطة شاورما',
    madeOn: '2026-12-16', useBy: '2026-12-19', barcode: true,
  });
  assert.equal(batchLabel(batch(), lot({ expires_on: null })).useBy, null);
  const LOGIC = read('apps/console/src/labels.ts');
  assert.doesNotMatch(LOGIC, /shelf_life|new Date|Date\.|setDate/, 'a label computes no date of its own');
});

test('a reversed batch is offered no label', () => {
  assert.equal(labelsOffered(batch()), true);
  assert.equal(labelsOffered(batch('reversed')), false);
});

test('copies are a whole number from 1 to the cap', () => {
  assert.equal(parseCopies('1'), 1);
  assert.equal(parseCopies(' 12 '), 12);
  assert.equal(parseCopies(String(LABEL_COPIES_MAX)), LABEL_COPIES_MAX);
  assert.equal(parseCopies('١٢'), 12, 'Arabic-Indic digits, as an Arabic keyboard types them');
  for (const bad of ['', '0', '100', '1.5', '-1', 'a']) assert.equal(parseCopies(bad), null, bad);
});

test('the lots are read through GET /lots with the item, the factory and emptied lots too', async () => {
  const calls: string[] = [];
  const fetch: Fetch = async (url) => {
    calls.push(String(url));
    return new Response(JSON.stringify({ lots: [lot()] }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) });
  const answer = await api.stockLots(FACTORY, ITEM, false);
  assert.ok(answer.ok);
  assert.equal(calls[0], `https://edge.test/functions/v1/lots?facility_id=${FACTORY}&item_id=${ITEM}&held=false`);
});

test('the batch page offers labels only to a reader of stock, and the label is read when Print is pressed', () => {
  const PAGE = read('apps/console/src/screens/Production.tsx');
  assert.match(PAGE, /ctx\.seesStock && labelsOffered\(batch\) \? <BatchLabels/);
  const SCREEN = read('apps/console/src/screens/BatchLabel.tsx');
  assert.match(SCREEN, /const press = async[\s\S]*api\.stockLots\(facilityId, batch\.item_id, false\)/);
  assert.doesNotMatch(SCREEN, /useEffect\([^)]*stockLots/, 'no lot read on opening the page');
  assert.doesNotMatch(SCREEN, /recorded_by|actor_id|person_id|personLabel/, 'a label names nobody');
});

test('a label is its own 60 x 40 mm named page, so A4 documents keep theirs', () => {
  const CSS = read('apps/console/src/style.css');
  assert.match(CSS, /@page label \{ size: 60mm 40mm; margin: 0; \}/);
  assert.match(CSS, /\.label \{[^}]*page: label;/);
  assert.match(CSS, /@page \{ size: A4;/);
});

test('every label string is in both languages', () => {
  for (const key of Object.keys(STRINGS.en).filter((k) => k.startsWith('label_'))) {
    assert.ok((STRINGS.ar as Record<string, string>)[key]?.length, key);
  }
});
