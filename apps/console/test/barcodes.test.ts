import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type ItemBarcodeDecision } from '../src/api.ts';
import {
  BARCODE_PATTERN, barcodeInForce, barcodeStamp, cameraScanAvailable, clearBarcodeBody, mayBeScan, setBarcodeBody,
} from '../src/barcodes.ts';
import { asKey, STRINGS } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261219500000_item_barcodes.sql');
const SCREEN = read('apps/console/src/screens/ItemBarcode.tsx');
const SCAN = read('apps/console/src/screens/Scan.tsx');
const DETAIL = read('apps/console/src/screens/ItemDetail.tsx');
const FINDERS = [read('apps/console/src/screens/StockEntry.tsx'), read('apps/console/src/screens/Production.tsx')];

const ITEM = '01936f00-0000-7000-8000-000000004110';
const SET = '01936f00-0000-7000-8000-00000f300001';
const CLEARED = '01936f00-0000-7000-8000-00000f300002';
const NEW = '01936f00-0000-7000-8000-00000f300003';

const decision = (over: Partial<ItemBarcodeDecision>): ItemBarcodeDecision => ({
  decision_id: SET, seq: '1', kind: 'barcode_set', barcode: '6281000000017', reason: 'r', actor_id: 'a',
  decided_at: '2026-12-17T03:00:00Z', recorded_at: '2026-12-17T03:00:00Z', is_current: true, ...over,
});

function fake() {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ status: 'ok', decision_id: 'd', decisions: [], match: { item_id: ITEM, matched_by: 'barcode' } }), { status: 200 });
  };
  return { sent, fetch };
}
const api = (f: ReturnType<typeof fake>) => createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });

test('a barcode\'s shape is 0300\'s', () => {
  assert.ok(MIGRATION.includes(`'${BARCODE_PATTERN.source}'`), 'the console checks the pattern 0300 holds');
  for (const ok of ['6281000000017', 'ABC', 'x'.repeat(60), 'RM-CHK/01']) assert.ok(BARCODE_PATTERN.test(ok), ok);
  for (const bad of ['AB', 'x'.repeat(61), 'AB 12', 'باركود', '']) assert.ok(!BARCODE_PATTERN.test(bad), bad);
});

test('a set states the newest decision its history marks, null only where none ever was; trimmed, in its own case', () => {
  assert.equal(barcodeStamp([]), null);
  assert.equal(barcodeStamp([decision({})]), SET);
  const cleared = [decision({ decision_id: CLEARED, kind: 'barcode_cleared', barcode: null }), decision({ is_current: false })];
  assert.equal(barcodeStamp(cleared), CLEARED, 'set again against the clearing');
  assert.equal(barcodeInForce(cleared), null);
  assert.deepEqual(setBarcodeBody({ decision_id: NEW }, { barcode: '  abc-01 ', history: cleared, reason: ' Carton. ' }),
    { decision_id: NEW, barcode: 'abc-01', expected_decision_id: CLEARED, reason: 'Carton.' });
  assert.equal(setBarcodeBody({ decision_id: NEW }, { barcode: 'a b c', history: [], reason: 'x' }), null, 'CONTROL: no spaces');
  assert.deepEqual(clearBarcodeBody({ decision_id: NEW }, decision({}), ' Gone. '),
    { decision_id: NEW, expected_decision_id: SET, reason: 'Gone.' });
});

test('the routes name the item only in the path, and a scan names only its facility and code', async () => {
  const f = fake();
  const a = api(f);
  await a.setItemBarcode(ITEM, { decision_id: NEW, barcode: 'abc', expected_decision_id: null, reason: 'r' });
  await a.clearItemBarcode(ITEM, { decision_id: NEW, expected_decision_id: SET, reason: 'r' });
  await a.itemBarcodeHistory(null, ITEM);
  const match = await a.findItemByScan('01936f00-0000-7000-8000-000000000401', 'RM-RICE');
  assert.deepEqual(f.sent.map((s) => `${s.method} ${s.url.replace('https://edge.test/functions/v1', '')}`), [
    `POST /items/${ITEM}/barcode`, `POST /items/${ITEM}/barcode/clear`, `GET /items/${ITEM}/barcode`,
    'GET /items/scan?facility_id=01936f00-0000-7000-8000-000000000401&code=RM-RICE',
  ]);
  assert.deepEqual(match, { ok: true, value: { item_id: ITEM, matched_by: 'barcode' } });
  for (const s of f.sent) assert.doesNotMatch(JSON.stringify(s.body ?? {}), /actor|person|facility/, 'no body names an actor or a facility');
});

test('every finder asks a scan first, offers the camera, and holds no timer', () => {
  for (const src of FINDERS) {
    assert.match(src, /await itemByScan\(ctx, /);
    assert.match(src, /<ScanButton ctx=\{ctx\} onCode=/);
  }
  assert.match(DETAIL, /<ItemBarcode ctx=\{ctx\} item=\{item\} canChange=\{canChange\} \/>/);
  for (const src of [SCAN, SCREEN]) assert.doesNotMatch(src, /setInterval|setTimeout/);
  assert.match(SCAN, /getTracks\(\)\.forEach\(\(tr\) => tr\.stop\(\)\)/, 'the camera is closed when the dialog is');
  assert.doesNotMatch(SCAN, /toDataURL|toBlob|fetch\(/, 'no picture is kept or sent');
  assert.ok(mayBeScan(' 6281000000017 '));
  assert.ok(!mayBeScan('frying oil'), 'a name with a space is searched, not scanned');
  assert.equal(cameraScanAvailable({ BarcodeDetector: class {}, isSecureContext: true, navigator: { mediaDevices: {} } }), true);
  assert.equal(cameraScanAvailable({ isSecureContext: true, navigator: { mediaDevices: {} } }), false);
  assert.equal(cameraScanAvailable({ BarcodeDetector: class {}, isSecureContext: false, navigator: { mediaDevices: {} } }), false);
});

test('every refusal 0300 names is worded in both languages, and every word the screens use exists', () => {
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '([a-z_]+)'/g)].map((m) => m[1]!))]
    .filter((c) => !['item_barcode_decision_pkey', 'item_barcode_fixed', 'item_barcode_never_deleted', 'item_exists'].includes(c));
  assert.ok(raised.length >= 7, raised.join());
  const generic = failureMessage('en', { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
  for (const c of raised) {
    for (const lang of ['en', 'ar'] as const) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, lang === 'en' ? generic : '', `${c} (${lang})`);
    }
  }
  for (const src of [SCREEN, SCAN]) {
    for (const [, k] of src.matchAll(/t\((?:ctx\.)?lang, '([a-z_]+)'/g)) {
      assert.notEqual(asKey(k!), null, k);
      assert.ok(STRINGS.ar[asKey(k!)!].length > 0, `${k} in Arabic`);
    }
  }
});
