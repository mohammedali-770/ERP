import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type BranchClosingRow, type BranchTransferLineRow, type BranchTransferRow, type Fetch } from '../src/api.ts';
import { preparePhoto } from '../src/delivery-photos.ts';
import { adjustmentBody } from '../src/stock.ts';
import {
  branchWasteBody, readyPhotos, wasteNeedsPhoto, WASTE_PHOTO_KINDS, WASTE_PHOTOS_MAX,
  cancelTransferBody, receiveBody, receivedInput, seesTransfers, sendTransferBody, transferEnded, transferOffers, transferSent,
  transfersWritable, openingUsagePeriod, seesUsage, USAGE_MAX_DAYS, usagePeriod,
  setTillDeductionBody, tillDeductionEditable, tillDeductionRecorded, tillStartInput,
  closingCountBody, closingCountOffer, CLOSING_PATTERN, closesAfterMidnight, closingEditable, closingInput, closingRecorded, seesClosings, setClosingBody, setsClosings,
} from '../src/branch-stock.ts';
import { asKey, STRINGS } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION, itemIsVisible } from '../src/navigation.ts';
import { formatRoute, navIdOf, parseRoute } from '../src/route.ts';
import { toViewer } from '../src/viewer.ts';

/**
 * Wave 3, step 1 (ADR-0080): a branch's closing time, which ends its business day (Q-06).
 * The page's rules are 0070's, read from the migration, so a drift fails here.
 */

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216007000_branch_closing_and_stock.sql');
const EDGE = read('supabase/functions/_shared/branch-stock.ts');
const SCREEN = read('apps/console/src/screens/BranchClosings.tsx');
const COUNTS = read('supabase/migrations/20261216007100_branch_closing_counts.sql');
const ENTRY = read('apps/console/src/screens/StockEntry.tsx');
const APP = read('apps/console/src/App.tsx');
const WASTE = read('supabase/migrations/20261216007200_branch_waste_photos.sql');
const DECISION = read('apps/console/src/screens/StockDecision.tsx');
const TRANSFERS = read('supabase/migrations/20261216007300_branch_transfers.sql');
const TRANSFER_SCREEN = read('apps/console/src/screens/BranchTransfers.tsx');
const USAGE = read('supabase/migrations/20261216007500_branch_usage.sql');
const USAGE_SCREEN = read('apps/console/src/screens/BranchUsage.tsx');
const TILL = read('supabase/migrations/20261216007600_till_sales_off_branch_stock.sql');

const BRANCH = '01936f00-0000-7000-8000-000000000401';
const D = '01936f00-0000-7000-8000-0000000f7001';
const STAMP = '01936f00-0000-7000-8000-0000000e7900';

const viewerWith = (permissions: string[], preview = false, state = 'pilot') => ({
  ...toViewer({
    person: { person_id: 'p', employee_number: '1', full_name_en: null, full_name_ar: null, primary_facility_id: null, status: 'active' },
    facility_id: null, org_wide: true, facilities: [], brands: [], units: [], permissions,
    states: { 'inventory.branch_stock': state },
  }),
  preview,
});

const row = (over: Partial<BranchClosingRow> = {}): BranchClosingRow => ({
  facility_id: BRANCH, code: 'BR-001', name_en: 'Branch', name_ar: 'فرع', status: 'open', tz_name: 'Asia/Riyadh',
  closing: '02:00', as_of_decision_id: STAMP, effective_at: '2026-10-01T00:00:00+00:00', business_day: '2026-12-15', ...over,
});

function fake() {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ status: 'ok', decision_id: D, closings: [] }), { status: 200 });
  };
  return { sent, fetch };
}

test('a closing time is typed on the 24-hour clock and sent as 0070\'s HH:MM, checked by its own pattern', () => {
  const sql = /p_closing !~ '([^']+)' then\s+raise exception[^;]+constraint = 'branch_closing_is_valid'/.exec(MIGRATION);
  assert.ok(sql, '0070 checks the text it is sent');
  assert.equal(CLOSING_PATTERN.source, sql[1]);
  assert.deepEqual(closingInput('02:00'), { ok: true, value: '02:00' });
  assert.deepEqual(closingInput('2:00'), { ok: true, value: '02:00' });
  assert.deepEqual(closingInput('0200'), { ok: true, value: '02:00' });
  assert.deepEqual(closingInput(' 23:59 '), { ok: true, value: '23:59' });
  assert.deepEqual(closingInput('٠٢:٣٠'), { ok: true, value: '02:30' }, 'Arabic-Indic digits are read');
  for (const bad of ['24:00', '23:60', '', '2', '2:0', '02:00:00', '2am', '-1:00', '12:5', '1200pm']) {
    assert.deepEqual(closingInput(bad), { ok: false }, bad);
  }
  // The edge's pattern lets 0070 refuse '24:00' by name; the console's never sends it.
  assert.match(EDGE, /\/\^\\d\{2\}:\\d\{2\}\$\//);
  assert.doesNotMatch(SCREEN, /type="time"|type="number"/, 'never a time input or a number');
});

test('"after midnight" is 0070\'s own reading: a closing time before noon', () => {
  assert.match(MIGRATION, /when p_closing < time '12:00'\s+then \(p_at at time zone p_tz_name\)::date\s+- case when/);
  assert.equal(closesAfterMidnight('00:00'), true);
  assert.equal(closesAfterMidnight('02:00'), true);
  assert.equal(closesAfterMidnight('11:59'), true);
  assert.equal(closesAfterMidnight('12:00'), false);
  assert.equal(closesAfterMidnight('23:30'), false);
});

test('a set sends the decision, the time, the stamp read and the reason, and never names its branch or an actor', async () => {
  const body = setClosingBody({ decision_id: D }, { closing: '01:30', expectedDecisionId: STAMP, reason: '  later  ' });
  assert.deepEqual(body, { decision_id: D, closing: '01:30', expected_decision_id: STAMP, reason: 'later' });
  assert.equal(setClosingBody({ decision_id: D }, { closing: '23:00', expectedDecisionId: null, reason: 'first' }).expected_decision_id, null,
    'null says the branch never had one');
  const f = fake();
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });
  await api.setBranchClosing(BRANCH, body);
  await api.branchClosings(null);
  await api.branchClosings(BRANCH);
  assert.equal(f.sent[0]!.url, `https://edge.test/functions/v1/branch-stock/closings/${BRANCH}`);
  assert.equal(f.sent[0]!.method, 'POST');
  assert.deepEqual(Object.keys(f.sent[0]!.body as object).sort(), ['closing', 'decision_id', 'expected_decision_id', 'reason']);
  assert.equal(f.sent[1]!.url, 'https://edge.test/functions/v1/branch-stock/closings');
  assert.equal(f.sent[2]!.url, `https://edge.test/functions/v1/branch-stock/closings?facility_id=${BRANCH}`);
  // The form states the stamp its list read: the row's, never anything else.
  assert.match(SCREEN, /expectedDecisionId: row\.as_of_decision_id/);
});

test('the page is read with branch stock\'s read, and closing times set only organisation-wide, with write, never in a preview', () => {
  const entry = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'branch_closings')!;
  assert.equal(entry.capability, 'inventory.branch_stock');
  assert.equal(entry.action, 'read');
  assert.match(MIGRATION, /\('inventory\.branch_stock', /, 'the key 0070 registers');
  assert.match(MIGRATION, /erp\.branch_closings\([^)]*\)[\s\S]+?assert_permitted\(p_actor_id, 'inventory\.branch_stock', 'read', p_facility_id\)/);
  assert.match(MIGRATION, /erp\.set_branch_closing\([\s\S]+?assert_permitted\(p_actor_id, 'inventory\.branch_stock', 'write', null\)/);
  const reader = viewerWith(['inventory.branch_stock:read']);
  const writer = viewerWith(['inventory.branch_stock:read', 'inventory.branch_stock:write']);
  assert.equal(itemIsVisible(entry, reader), true);
  assert.equal(itemIsVisible(entry, viewerWith(['inventory.stock:read'])), false, 'the warehouse\'s right is not branch stock\'s');
  assert.equal(seesClosings(reader), true);
  assert.equal(setsClosings(writer, null), true);
  assert.equal(setsClosings(writer, BRANCH), false, 'at a branch: 0070 asks write with no facility');
  assert.equal(setsClosings(reader, null), false);
  assert.equal(setsClosings({ ...writer, preview: true }, null), false);
  // Permissions are collected apart from the capability's state: hidden shows nothing, and only
  // pilot or enabled takes a closing time.
  const both = ['inventory.branch_stock:read', 'inventory.branch_stock:write'];
  assert.equal(seesClosings(viewerWith(both, false, 'hidden')), false, 'a hidden capability shows nothing');
  assert.equal(itemIsVisible(entry, viewerWith(both, false, 'hidden')), false);
  for (const state of ['hidden', 'read_only', 'withdrawn']) assert.equal(setsClosings(viewerWith(both, false, state), null), false, state);
  assert.equal(seesClosings(viewerWith(both, false, 'read_only')), true);
  assert.equal(setsClosings(viewerWith(both, false, 'enabled'), null), true);
  assert.equal(closingEditable(true, row()), true);
  assert.equal(closingEditable(true, row({ status: 'closed' })), false, 'a closed branch admits no new work');
  assert.equal(closingEditable(false, row()), false);
  assert.match(APP, /seesClosings\(ctx\.viewer\) \? <BranchClosings ctx=\{ctx\} \/>/);
});

test('a lost set is known to have landed only when the branch\'s stamp is the decision it carried', () => {
  assert.equal(closingRecorded([row({ as_of_decision_id: D })], BRANCH, D), true);
  assert.equal(closingRecorded([row()], BRANCH, D), false);
  assert.equal(closingRecorded([row({ facility_id: 'other', as_of_decision_id: D })], BRANCH, D), false);
});

test('the route parses and formats both ways and marks its own entry', () => {
  assert.deepEqual(parseRoute(formatRoute({ screen: 'branch_closings' })), { screen: 'branch_closings' });
  assert.equal(navIdOf({ screen: 'branch_closings' }), 'branch_closings');
  assert.deepEqual(parseRoute('#branch_closings/x'), { screen: 'unknown', id: 'branch_closings/x' });
});

test('every refusal 0070 raises is worded in both languages, and the page\'s words exist in both', () => {
  const raised = [...new Set([...MIGRATION.matchAll(/constraint = '(branch_closing_\w+|stock_kind_not_at_branch)'/g)].map((m) => m[1]!))]
    .filter((c) => !['branch_closing_decision_pkey', 'branch_closing_never_deleted', 'branch_closing_fixed'].includes(c));
  assert.ok(raised.length >= 8, raised.join(', '));
  const unknown = (lang: 'en' | 'ar') =>
    failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
  for (const c of raised) {
    for (const lang of ['en', 'ar'] as const) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null });
      assert.notEqual(m.text, unknown(lang), `${c} (${lang})`);
    }
  }
  const messages = read('apps/console/src/messages.ts');
  assert.doesNotMatch(messages, /branch_closing_decision_pkey:/, 'a native collision is no "already saved"');
  for (const key of [...SCREEN.matchAll(/t\(lang, '(\w+)'/g)].map((m) => m[1]!)) {
    assert.notEqual(asKey(key), null, key);
    for (const lang of ['en', 'ar'] as const) assert.ok((STRINGS[lang] as Record<string, string>)[key], `${key} (${lang})`);
  }
});

// --- the closing count (0071, W3-A) ------------------------------------------------------

test('a closing count is offered until six hours after the close, 0071\'s window, and not once the day has one', () => {
  assert.match(COUNTS, /select interval '6 hours'/);
  const due = { business_day: '2026-12-15', closes_at: '2026-12-15T23:00:00.000Z', open_until: '2026-12-16T05:00:00.000Z', decision_id: null };
  assert.equal(closingCountOffer(due, Date.parse('2026-12-16T04:59:00Z')), 'open');
  assert.equal(closingCountOffer(due, Date.parse('2026-12-16T05:00:00Z')), 'open', 'to the moment, as 0071\'s "> closes_at + window"');
  assert.equal(closingCountOffer(due, Date.parse('2026-12-16T05:00:01Z')), 'closed');
  assert.equal(closingCountOffer({ ...due, decision_id: D }, Date.parse('2026-12-16T01:00:00Z')), 'done');
  assert.equal(closingCountOffer(null, Date.now()), null, 'no closing time when it last closed');
  assert.match(COUNTS, /if v_now > v_at \+ erp\.branch_closing_count_window\(\) then/);
});

test('a closing count states no branch, day or moment, and each line only its pack and quantity', async () => {
  const body = closingCountBody({ decision_id: D }, [{ item_unit_id: 'u', quantity: '3', direction: 'in', lot_id: 'x' }], '  after closing ');
  assert.deepEqual(body, { decision_id: D, lines: [{ item_unit_id: 'u', quantity: '3' }], reason: 'after closing' });
  const f = fake();
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });
  await api.recordClosingCount(BRANCH, body);
  await api.closingCountDue(BRANCH);
  assert.equal(f.sent[0]!.url, `https://edge.test/functions/v1/branch-stock/closing-counts/${BRANCH}`);
  assert.equal(f.sent[0]!.method, 'POST');
  assert.equal(f.sent[1]!.url, `https://edge.test/functions/v1/branch-stock/closing-counts/${BRANCH}`);
  // The count screen sends a closing count without a moment, and an ordinary one with it.
  assert.match(ENTRY, /closing: true, branchId, body: closingCountBody\(ids, built\.value, reason\)/);
  assert.match(ENTRY, /\{closing \? null : \(\s*<MomentFields/);
  // The switch stays while it is on, so a count begun in the window can still be made ordinary
  // once the window has passed (found in review).
  assert.match(ENTRY, /due !== null && \(offer === 'open' \|\| closing\) \?/);
});

test('every refusal 0071 raises is worded in both languages', () => {
  const raised = [...new Set([...COUNTS.matchAll(/constraint = '(branch_closing_count_\w+)'/g)].map((m) => m[1]!))];
  assert.deepEqual(raised.sort(), ['branch_closing_count_is_a_branchs', 'branch_closing_count_taken', 'branch_closing_count_too_late']);
  for (const c of [...raised, 'branch_closing_time_unset']) {
    for (const lang of ['en', 'ar'] as const) {
      const none = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
      assert.notEqual(failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null }).text, none, `${c} (${lang})`);
    }
  }
  for (const key of [...ENTRY.matchAll(/t\(lang, '(closing_count\w*)'/g)].map((m) => m[1]!)) {
    for (const lang of ['en', 'ar'] as const) assert.ok((STRINGS[lang] as Record<string, string>)[key], `${key} (${lang})`);
  }
});

// --- waste and damage with a photo (0072, W3-B) --------------------------------------------

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

test('at a branch, a waste or a damage needs a photo, as 0072 refuses it without; nothing else does', () => {
  const kinds = /if p_kind in \(([^)]+)\) and erp\.stock_right_at\(p_facility_id\) = 'inventory\.branch_stock' then/.exec(WASTE);
  assert.ok(kinds, '0070\'s route refuses a branch write-off without its photo');
  assert.deepEqual([...WASTE_PHOTO_KINDS].sort(), kinds[1]!.split(',').map((k) => k.trim().replace(/'/g, '')).sort());
  assert.match(WASTE, /if v_n not between 1 and (\d) or/);
  assert.equal(WASTE_PHOTOS_MAX, Number(/if v_n not between 1 and (\d) or/.exec(WASTE)![1]));
  const branch = { facility_type: 'branch' as const };
  assert.equal(wasteNeedsPhoto(branch, 'waste'), true);
  assert.equal(wasteNeedsPhoto(branch, 'damage'), true);
  assert.equal(wasteNeedsPhoto(branch, 'expiry'), false, 'an expiry, which the answer did not cover');
  assert.equal(wasteNeedsPhoto(branch, 'adjustment'), false);
  assert.equal(wasteNeedsPhoto({ facility_type: 'warehouse' }, 'waste'), false, 'nor anything at a warehouse');
  assert.equal(wasteNeedsPhoto(null, 'waste'), false);
});

test('CONTROL: a branch\'s waste names no branch in its body, and carries only its photos\' types and bytes', async () => {
  const adjustment = adjustmentBody({ decision_id: D }, {
    facilityId: BRANCH, kind: 'waste', occurredAt: null, lines: [{ item_unit_id: 'u', quantity: '1.5', lot_id: 'l' }],
    reason: ' dropped ', overrideReason: '',
  });
  const photo = preparePhoto(JPEG);
  assert.ok(photo.ok);
  const body = branchWasteBody(adjustment, readyPhotos([photo, preparePhoto(new Uint8Array([1, 2, 3]))]));
  assert.deepEqual(body, {
    decision_id: D, kind: 'waste', occurred_at: null, lines: [{ item_unit_id: 'u', quantity: '1.5', lot_id: 'l' }],
    reason: 'dropped', override_reason: null, photos: [{ content_type: 'image/jpeg', content_base64: Buffer.from(JPEG).toString('base64') }],
  });
  assert.equal(Object.hasOwn(body, 'facility_id'), false, 'the branch is the path');
  assert.throws(() => branchWasteBody({ ...adjustment, kind: 'expiry' }, []));
  assert.equal(readyPhotos([photo, photo, photo, photo]).length, 3, 'never more than three');
  const f = fake();
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });
  await api.recordBranchWaste(BRANCH, body);
  await api.wastePhotos(BRANCH, D);
  await api.wastePhoto(BRANCH, D, 2);
  assert.deepEqual(f.sent.map((x) => [x.method, x.url]), [
    ['POST', `https://edge.test/functions/v1/branch-stock/waste/${BRANCH}`],
    ['GET', `https://edge.test/functions/v1/branch-stock/waste/${BRANCH}/${D}/photos`],
    ['GET', `https://edge.test/functions/v1/branch-stock/waste/${BRANCH}/${D}/photos/2`],
  ]);
});

test('the movement form sends a branch\'s waste with its photos to 0072\'s route, and refuses one with none', () => {
  assert.match(ENTRY, /const needsPhoto = wasteNeedsPhoto\(place\.facility, kind\);/);
  assert.match(ENTRY, /if \(needsPhoto && ready\.length === 0\) return setProblem\(t\(lang, 'waste_photo_required'\)\);/);
  assert.match(ENTRY, /\? \{ photo: true, branchId: facilityId, body: branchWasteBody\(adjustment, ready\) \}\s+: \{ photo: false, body: adjustment \}/);
  assert.match(ENTRY, /body\.photo\s+\? await ctx\.api\.recordBranchWaste\(body\.branchId, body\.body\)\s+: await ctx\.api\.recordStockAdjustment\(body\.body\)/);
  assert.match(ENTRY, /shrinkPhoto\(file\)/, 'a photo is shrunk and re-drawn before sending, as a delivery photo is');
  assert.match(DECISION, /wasteNeedsPhoto\(place\.facility, decision\.kind\)\s+\? <WastePhotos/, 'and shown with its write-off');
});

test('every refusal 0072 raises is worded in both languages, and every word the screens use exists', () => {
  const raised = [...new Set([...WASTE.matchAll(/constraint = '(branch_waste_\w+)'/g)].map((m) => m[1]!))];
  assert.deepEqual(raised.sort(), [
    'branch_waste_exists', 'branch_waste_has_one_to_three_photos', 'branch_waste_is_a_branchs', 'branch_waste_needs_a_photo',
    'branch_waste_photo_exists', 'branch_waste_photo_is_an_image', 'branch_waste_photo_is_fixed', 'branch_waste_photo_is_kept_90_days',
    'branch_waste_photo_is_small',
  ].sort());
  // The guard's two are the owner's, never a route's answer, so the console words neither.
  const guard = new Set(['branch_waste_photo_is_fixed', 'branch_waste_photo_is_kept_90_days']);
  const none = (lang: 'en' | 'ar') =>
    failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
  for (const c of raised.filter((c) => !guard.has(c))) {
    for (const lang of ['en', 'ar'] as const) {
      assert.notEqual(failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null }).text,
        none(lang), `${c} (${lang})`);
    }
  }
  for (const src of [ENTRY, DECISION]) {
    for (const key of [...src.matchAll(/t\(lang, '(waste_\w+)'/g)].map((m) => m[1]!)) {
      for (const lang of ['en', 'ar'] as const) assert.ok((STRINGS[lang] as Record<string, string>)[key], `${key} (${lang})`);
    }
  }
});

// --- transfers between branches (0073, W3-C) ------------------------------------------

const T = '01936f00-0000-7000-8000-0000000f7002';
const OTHER = '01936f00-0000-7000-8000-000000000402';
const transfer = (over: Partial<BranchTransferRow> = {}): BranchTransferRow => ({
  transfer_id: T, direction: 'in', other_facility_id: OTHER, other_code: 'BR-002', other_name_en: 'Two', other_name_ar: 'اثنان',
  state: 'sent', reason: 'r', sent_at: '2026-12-17T08:00:00+00:00', sent_on: '2026-12-17', line_count: 2,
  outcome_decision_id: null, ended_at: null, cancel_reason: null, ...over,
});
const tline = (line_no: number, sent: string): BranchTransferLineRow => ({
  line_no, item_unit_id: `u${line_no}`, item_id: 'i', item_code: 'RM', item_name_en: 'n', item_name_ar: 'ن', unit_key: 'kg',
  sent, received: null, returned: null,
});

test('what arrived is 0020\'s quantity, 0 allowed, never more than was sent, compared as decimal text', () => {
  assert.deepEqual(receivedInput('0', '4'), { ok: true, value: '0' }, 'nothing arrived');
  assert.deepEqual(receivedInput('٣٫٥', '4'), { ok: true, value: '3.5' }, 'Arabic-Indic digits and a decimal comma');
  assert.deepEqual(receivedInput('4.000', '4'), { ok: true, value: '4.000' });
  assert.equal(receivedInput('4.0000001', '4').ok, false, 'past six places');
  assert.equal(receivedInput('4.000001', '4').ok, false, 'a millionth more than was sent');
  assert.equal(receivedInput('10', '9.5').ok, false, 'compared as decimals, never as text');
  assert.equal(receivedInput('', '4').ok, false);
  assert.equal(receivedInput('-1', '4').ok, false);
});

test('CONTROL: a receipt states every line sent, by its number; a bad line is named and nothing is built', () => {
  const lines = [tline(1, '4'), tline(2, '2.5')];
  assert.deepEqual(receiveBody({ decision_id: D }, lines, { 1: '3' }), {
    ok: true, value: { decision_id: D, lines: [{ line_no: 1, received: '3' }, { line_no: 2, received: '2.5' }] },
  }, 'a line left as it was is what was sent');
  assert.deepEqual(receiveBody({ decision_id: D }, lines, { 1: '3', 2: '3' }), { ok: false, line: 2 });
  assert.deepEqual(receiveBody({ decision_id: D }, lines, { 1: 'x' }), { ok: false, line: 1 });
});

test('CONTROL: a sending carries on only its branch, packs and quantities; its sender, the transfer and the step are the path', async () => {
  const body = sendTransferBody({ decision_id: D }, OTHER, [{ item_unit_id: 'u', quantity: '4', lot_id: 'l' }], ' they ran out ');
  assert.deepEqual(body, { decision_id: D, to_facility_id: OTHER, lines: [{ item_unit_id: 'u', quantity: '4' }], reason: 'they ran out' });
  assert.deepEqual(cancelTransferBody({ decision_id: D }, ' mistake '), { decision_id: D, reason: 'mistake' });
  const f = fake();
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });
  await api.sendBranchTransfer(BRANCH, body);
  await api.receiveBranchTransfer({ branchId: OTHER, transferId: T }, { decision_id: D, lines: [{ line_no: 1, received: '4' }] });
  await api.cancelBranchTransfer({ branchId: BRANCH, transferId: T }, { decision_id: D, reason: 'r' });
  await api.branchTransfers(BRANCH);
  await api.branchTransferLines(BRANCH, T);
  await api.transferBranches(BRANCH);
  const base = 'https://edge.test/functions/v1/branch-stock';
  assert.deepEqual(f.sent.map((x) => [x.method, x.url]), [
    ['POST', `${base}/transfers/${BRANCH}`],
    ['POST', `${base}/transfers/${OTHER}/${T}/receive`],
    ['POST', `${base}/transfers/${BRANCH}/${T}/cancel`],
    ['GET', `${base}/transfers/${BRANCH}`],
    ['GET', `${base}/transfers/${BRANCH}/${T}`],
    ['GET', `${base}/transfer-branches/${BRANCH}`],
  ]);
  for (const x of f.sent) assert.doesNotMatch(JSON.stringify(x.body ?? {}), /"facility_id"|actor|"state"|"kind"/, 'no body names a sender, an actor, a state or a kind');
});

test('each side is offered only its own step, only while the transfer is on its way', () => {
  assert.deepEqual(transferOffers(transfer(), true), { receive: true, cancel: false }, 'the receiver receives');
  assert.deepEqual(transferOffers(transfer({ direction: 'out' }), true), { receive: false, cancel: true }, 'the sender cancels');
  assert.deepEqual(transferOffers(transfer({ state: 'received' }), true), { receive: false, cancel: false });
  assert.deepEqual(transferOffers(transfer({ direction: 'out', state: 'cancelled' }), true), { receive: false, cancel: false });
  assert.deepEqual(transferOffers(transfer(), false), { receive: false, cancel: false }, 'nothing without write');
});

test('a lost write is settled by the list: a sending by its id, a receipt or cancellation by the transfer\'s outcome', () => {
  assert.equal(transferSent([transfer({ transfer_id: D })], D), true);
  assert.equal(transferSent([transfer()], D), false);
  assert.equal(transferEnded([transfer({ state: 'received', outcome_decision_id: D })], T, D), true);
  assert.equal(transferEnded([transfer({ state: 'received', outcome_decision_id: STAMP })], T, D), false, 'someone else ended it');
});

test('transfers are read on branch stock and items, and made at a branch with write, never in a preview', () => {
  const viewerWith = (permissions: string[], preview = false, state = 'pilot') => ({
    ...toViewer({
      person: { person_id: 'p', employee_number: '1', full_name_en: null, full_name_ar: null, primary_facility_id: null, status: 'active' },
      facility_id: null, org_wide: true, facilities: [], brands: [], units: [], permissions,
      states: { 'inventory.branch_stock': state, 'inventory.items': 'enabled' },
    }),
    preview,
  });
  const branch = { facility_id: BRANCH, code: 'BR-001', name_en: 'b', name_ar: 'ب', facility_type: 'branch' } as never;
  const items = ['inventory.items:read'];
  assert.equal(seesTransfers(viewerWith(['inventory.branch_stock:read', ...items])), true);
  assert.equal(seesTransfers(viewerWith(['inventory.branch_stock:read'])), false, 'a sending finds items');
  assert.equal(transfersWritable(viewerWith(['inventory.branch_stock:read', 'inventory.branch_stock:write', ...items]), branch), true);
  assert.equal(transfersWritable(viewerWith(['inventory.branch_stock:read', 'inventory.branch_stock:write', ...items]), undefined), false,
    'only at a branch');
  assert.equal(transfersWritable(viewerWith(['inventory.branch_stock:read', 'inventory.branch_stock:write', ...items], true), branch), false);
  assert.equal(transfersWritable(viewerWith(['inventory.branch_stock:read', 'inventory.branch_stock:write', ...items], false, 'hidden'), branch), false);
  assert.match(TRANSFERS, /erp\.send_branch_transfer\([\s\S]+?assert_permitted\(p_actor_id, erp\.stock_right_at\(p_facility_id\), 'write', p_facility_id\)/);
  assert.deepEqual(parseRoute(formatRoute({ screen: 'branch_transfer', transferId: T })), { screen: 'branch_transfer', transferId: T });
  assert.deepEqual(parseRoute('#branch_transfers'), { screen: 'branch_transfers' });
  assert.equal(navIdOf({ screen: 'branch_transfer', transferId: T }), 'branch_transfers');
  assert.deepEqual(parseRoute('#branch_transfers/x'), { screen: 'unknown', id: 'branch_transfers/x' });
});

test('every refusal 0073 raises is worded in both languages, and every word the transfer screen uses exists', () => {
  const raised = [...new Set([...TRANSFERS.matchAll(/constraint = '(branch_transfer_\w+)'/g)].map((m) => m[1]!))];
  assert.deepEqual(raised.sort(), [
    'branch_transfer_ended', 'branch_transfer_exists', 'branch_transfer_is_between_branches', 'branch_transfer_is_fixed',
    'branch_transfer_lines_are_stated', 'branch_transfer_outcome_pkey', 'branch_transfer_received_within_sent',
    'branch_transfer_to_another_branch', 'branch_transfer_within_brand',
  ].sort());
  // The guard's is the owner's, and the primary key a retry's, so the console words neither.
  const unworded = new Set(['branch_transfer_is_fixed', 'branch_transfer_outcome_pkey']);
  const none = (lang: 'en' | 'ar') =>
    failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
  for (const c of raised.filter((c) => !unworded.has(c))) {
    for (const lang of ['en', 'ar'] as const) {
      assert.notEqual(failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null }).text,
        none(lang), `${c} (${lang})`);
    }
  }
  for (const key of [...TRANSFER_SCREEN.matchAll(/t\(lang, '(\w+)'/g)].map((m) => m[1]!)) {
    for (const lang of ['en', 'ar'] as const) assert.ok((STRINGS[lang] as Record<string, string>)[key], `${key} (${lang})`);
  }
  for (const k of ['transfer_out', 'transfer_in', 'transfer_back', 'delivery_in']) {
    for (const lang of ['en', 'ar'] as const) assert.ok((STRINGS[lang] as Record<string, string>)[`stock_kind_${k}`], `${k} (${lang})`);
  }
});

test('cancelling a transfer being written asks the leave guard first, since closing the form unmounts it and its guard', () => {
  const cancels = TRANSFER_SCREEN.split('\n').filter((l) => l.includes("{t(lang, 'cancel')}</button>"));
  assert.ok(cancels.length > 0);
  for (const c of cancels) assert.match(c, /if \(ctx\.mayLeave\(\)\) onCancel\(\)/, c);
});

// --- usage between closing counts (0075, W3-E) ----------------------------------------------

test('a usage period is the days typed, both counted, within 0075\'s 92, read from the migration', () => {
  assert.match(USAGE, /p_to - p_from >= 92/);
  assert.equal(USAGE_MAX_DAYS, 92);
  assert.deepEqual(usagePeriod('2026-12-01', '2026-12-16'), { ok: true, period: { from: '2026-12-01', to: '2026-12-16' } });
  assert.deepEqual(usagePeriod('2026-12-16', '2026-12-16'), { ok: true, period: { from: '2026-12-16', to: '2026-12-16' } });
  assert.deepEqual(usagePeriod('٢٠٢٦-١٢-٠١', '2026-12-02'), { ok: true, period: { from: '2026-12-01', to: '2026-12-02' } });
  assert.deepEqual(usagePeriod('2026-09-17', '2026-12-17'), { ok: true, period: { from: '2026-09-17', to: '2026-12-17' } });
  assert.deepEqual(usagePeriod('2026-09-16', '2026-12-17'), { ok: false, problem: 'too_long' });
  assert.deepEqual(usagePeriod('', '2026-12-16'), { ok: false, problem: 'first' });
  assert.deepEqual(usagePeriod('2026-12-01', '2026-12-3'), { ok: false, problem: 'last' });
  assert.deepEqual(usagePeriod('2026-02-30', '2026-03-01'), { ok: false, problem: 'first' });
  assert.deepEqual(usagePeriod('2026-12-16', '2026-12-15'), { ok: false, problem: 'order' });
});

test('the page opens on the last seven days to Riyadh\'s today, never UTC\'s', () => {
  // 22:30 UTC on 16 December is 01:30 on the 17th in Riyadh.
  assert.deepEqual(openingUsagePeriod(new Date('2026-12-16T22:30:00Z')), { from: '2026-12-11', to: '2026-12-17' });
  assert.doesNotMatch(USAGE_SCREEN, /toISOString|getUTC|setInterval|setTimeout/);
});

test('usage is read at the branch worked at, as its path, for the days stated, and shown as the edge answers it', async () => {
  const f = fake();
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });
  await api.branchUsage(BRANCH, '2026-12-01', '2026-12-16');
  assert.deepEqual(f.sent, [{ url: `https://edge.test/functions/v1/branch-stock/usage/${BRANCH}?from=2026-12-01&to=2026-12-16`, method: 'GET', body: undefined }]);
  assert.match(USAGE_SCREEN, /workingBranch\(workingFacility\(ctx\.data\.facilities, ctx\.facilityId\)\)/);
  assert.match(USAGE_SCREEN, /api\.branchUsage\(branchId, period\.from, period\.to\)/);
  // Quantities as text, never a cost or a sum: no arithmetic on a quantity, no currency.
  assert.doesNotMatch(USAGE_SCREEN, /Number\(|Math\.|parseFloat|toFixed|formatMinor|value_minor|\.reduce\(/);
});

test('the page is shown with read on branch stock and items, and its route is its own', () => {
  const viewerWith = (permissions: string[], preview = false, state = 'pilot') => ({
    ...toViewer({
      person: { person_id: 'p', employee_number: '1', full_name_en: null, full_name_ar: null, primary_facility_id: null, status: 'active' },
      facility_id: null, org_wide: true, facilities: [], brands: [], units: [], permissions,
      states: { 'inventory.branch_stock': state, 'inventory.items': 'enabled' },
    }),
    preview,
  });
  const items = ['inventory.items:read'];
  assert.equal(seesUsage(viewerWith(['inventory.branch_stock:read', ...items])), true);
  assert.equal(seesUsage(viewerWith(['inventory.branch_stock:read'])), false);
  assert.equal(seesUsage(viewerWith(['inventory.branch_stock:read', ...items], false, 'hidden')), false);
  assert.match(USAGE, /assert_permitted\(p_actor_id, erp\.stock_right_at\(p_facility_id\), 'read', p_facility_id\)/);
  assert.match(USAGE, /assert_permitted\(p_actor_id, 'inventory\.items', 'read', p_facility_id\)/);
  assert.deepEqual(parseRoute(formatRoute({ screen: 'branch_usage' })), { screen: 'branch_usage' });
  assert.equal(navIdOf({ screen: 'branch_usage' }), 'branch_usage');
  assert.deepEqual(parseRoute('#branch_usage/x'), { screen: 'unknown', id: 'branch_usage/x' });
  assert.match(APP, /navIdOf\(route\) === 'branch_usage'\) \{[^}]*seesUsage\(ctx\.viewer\) \? <BranchUsage/);
});

test('every refusal 0075 raises is worded in both languages, and every word the usage screen uses exists', () => {
  const raised = [...new Set([...USAGE.matchAll(/constraint = '(\w+)'/g)].map((m) => m[1]!))];
  assert.deepEqual(raised.sort(), ['branch_usage_at_a_branch', 'branch_usage_period']);
  const none = (lang: 'en' | 'ar') =>
    failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
  for (const c of raised) {
    for (const lang of ['en', 'ar'] as const) {
      assert.notEqual(failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null }).text,
        none(lang), `${c} (${lang})`);
    }
  }
  for (const key of [...USAGE_SCREEN.matchAll(/t\(lang, '(\w+)'/g)].map((m) => m[1]!)) {
    for (const lang of ['en', 'ar'] as const) assert.ok((STRINGS[lang] as Record<string, string>)[key], `${key} (${lang})`);
  }
  for (const key of ['usage_problem_first', 'usage_problem_last', 'usage_problem_order', 'usage_problem_too_long', 'branch_usage']) {
    for (const lang of ['en', 'ar'] as const) assert.ok((STRINGS[lang] as Record<string, string>)[key], `${key} (${lang})`);
  }
});

// --- till sales off branch stock (0076, W3-F) ---------------------------------------------

test('a till sales switch is offered where a closing time is set, at an open branch that has one', () => {
  assert.equal(tillDeductionEditable(true, row()), true);
  assert.equal(tillDeductionEditable(false, row()), false, 'only to whoever sets closing times');
  assert.equal(tillDeductionEditable(true, row({ status: 'closed' })), false, 'never at a closed branch');
  assert.equal(tillDeductionEditable(true, row({ closing: null, business_day: null })), false, '0076 refuses one without a closing time');
  // 0076 asks the right a closing time asks, organisation-wide.
  assert.match(TILL, /perform erp\.assert_permitted\(p_actor_id, 'inventory\.branch_stock', 'write', null\)/);
});

test('a switch starts on a calendar day, never before the branch\'s business day, and a stop is null', () => {
  assert.deepEqual(tillStartInput('2026-12-15', '2026-12-15'), { ok: true, value: '2026-12-15' });
  assert.deepEqual(tillStartInput(' ٢٠٢٦-١٢-٢٠ ', '2026-12-15'), { ok: true, value: '2026-12-20' });
  for (const raw of ['2026-12-14', '2026-02-30', '', '15/12/2026']) {
    assert.deepEqual(tillStartInput(raw, '2026-12-15'), { ok: false }, raw);
  }
  assert.deepEqual(setTillDeductionBody({ decision_id: D }, { startsOn: null, expectedDecisionId: STAMP, reason: ' tills off ' }),
    { decision_id: D, starts_on: null, expected_decision_id: STAMP, reason: 'tills off' });
  const deduction = { facility_id: BRANCH, code: 'BR-001', name_en: 'B', name_ar: 'ف', starts_on: '2026-12-15', as_of_decision_id: D };
  assert.equal(tillDeductionRecorded([deduction], BRANCH, D), true);
  assert.equal(tillDeductionRecorded([deduction], BRANCH, STAMP), false);
});

test('a switch names its branch only in the path, and the list is read where the page is', async () => {
  const f = fake();
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch: f.fetch, token: () => 'ab'.repeat(32) });
  await api.setTillDeduction(BRANCH, setTillDeductionBody({ decision_id: D }, { startsOn: '2026-12-15', expectedDecisionId: null, reason: 'r' }));
  await api.tillDeductions(null);
  await api.tillDeductions(BRANCH);
  assert.equal(f.sent[0]!.url, `https://edge.test/functions/v1/branch-stock/till-deductions/${BRANCH}`);
  assert.deepEqual(f.sent[0]!.body, { decision_id: D, starts_on: '2026-12-15', expected_decision_id: null, reason: 'r' });
  assert.equal(f.sent[1]!.url, 'https://edge.test/functions/v1/branch-stock/till-deductions');
  assert.equal(f.sent[2]!.url, `https://edge.test/functions/v1/branch-stock/till-deductions?facility_id=${BRANCH}`);
  // The form states the stamp its list read, and a stop sends null.
  assert.match(SCREEN, /const stamp = deduction\?\.as_of_decision_id \?\? null;/);
  assert.match(SCREEN, /send\(null\)/);
  assert.match(SCREEN, /tillStartInput\(start, businessDay\)/);
});

test('every refusal 0076 raises is worded in both languages, and the usage page shows what the tills sold', () => {
  const raised = [...new Set([...TILL.matchAll(/constraint = '(till_\w+)'/g)].map((m) => m[1]!))]
    .filter((c) => !['till_deduction_decision_pkey', 'till_deduction_never_deleted', 'till_deduction_fixed'].includes(c));
  assert.deepEqual(raised.sort(), [
    'till_deduction_facility_required', 'till_deduction_is_a_branchs', 'till_deduction_reason_is_stated', 'till_deduction_stale',
    'till_deduction_starts_ahead', 'till_deduction_unchanged', 'till_sale_through_its_import',
  ]);
  const none = (lang: 'en' | 'ar') =>
    failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: null, detail: null, field: null }).text;
  for (const c of raised) {
    for (const lang of ['en', 'ar'] as const) {
      assert.notEqual(failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'm', constraint: c, detail: null, field: null }).text,
        none(lang), `${c} (${lang})`);
    }
  }
  assert.doesNotMatch(read('apps/console/src/messages.ts'), /till_deduction_decision_pkey:/);
  assert.match(TILL, /closing text, used text, sold text, unaccounted text/);
  assert.match(USAGE_SCREEN, /formatQuantity\(r\.sold\)/);
  assert.match(USAGE_SCREEN, /formatQuantity\(r\.unaccounted\)/);
});
