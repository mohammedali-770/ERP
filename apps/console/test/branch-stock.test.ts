import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type BranchClosingRow, type Fetch } from '../src/api.ts';
import {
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
