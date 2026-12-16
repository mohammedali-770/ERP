import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createApi, type ChangeLogRow, type Fetch } from '../src/api.ts';
import {
  CHANGE_LOG_PAGE, CHANGE_LOG_SOURCES, changeLogSources, cursorAfter, KINDS, kindKey, mergePages, newestFirst, recordHref,
  SOURCE_KEY, type ChangeLogHere, type ChangeLogSource,
} from '../src/change-log.ts';
import { asKey, STRINGS } from '../src/i18n.ts';
import { NAVIGATION, itemIsVisible, itemIsWritable } from '../src/navigation.ts';
import { formatRoute, navIdOf, parseRoute } from '../src/route.ts';
import { toViewer } from '../src/viewer.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216002200_change_log.sql');
const EDGE = read('supabase/functions/_shared/change-log-db.ts');
const SCREEN = read('apps/console/src/screens/ChangeLog.tsx');
const APP = read('apps/console/src/App.tsx');
const MIGRATIONS = readdirSync(new URL('supabase/migrations/', root)).filter((f) => f.endsWith('.sql')).sort()
  .map((f) => read(`supabase/migrations/${f}`)).join('\n');

const ENTRY = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'change_log')!;
const ME = '01936f00-0000-7000-8000-000000000900';

function viewerWith(perms: string[], states: Record<string, string>) {
  return toViewer({
    person: { person_id: 'p', employee_number: '1', full_name_en: 'x', full_name_ar: 'س' }, facility_id: null, org_wide: false, facilities: [],
    permissions: perms, states, brands: [], units: [],
  } as never);
}

const NOTHING: ChangeLogHere = {
  items: false, suppliers: false, transferPrices: false, facilities: false, stock: false, stockAlerts: false,
  purchaseOrders: false, purchaseLimits: false, batches: false, recipes: false, replenishmentSources: false, cutoffs: false,
};

function row(source: ChangeLogSource, id: string, at: string, over: Partial<ChangeLogRow> = {}): ChangeLogRow {
  return {
    source, decision_id: id, kind: KINDS[source][0]!, decided_at: at, cursor_at: at, actor_id: ME, record_id: `r-${id}`,
    record_code: 'RM-RICE', record_name_en: 'Rice', record_name_ar: 'أرز', facility_id: null, reason: null, ...over,
  };
}

// --- the sources ----------------------------------------------------------------

test('the console knows the sources the edge and 0037 know, in the same order', () => {
  const edge = /CHANGE_LOG_SOURCES = \[([^\]]*)\]/.exec(EDGE)![1]!.match(/'[a-z_]+'/g)!.map((s) => s.slice(1, -1));
  assert.deepEqual([...CHANGE_LOG_SOURCES], edge);
  const sql = /change_log_sources\(\)[\s\S]*?array\[([^\]]*)\]/.exec(MIGRATION)![1]!.match(/'[a-z_]+'/g)!.map((s) => s.slice(1, -1));
  assert.deepEqual([...CHANGE_LOG_SOURCES].sort(), sql.sort());
});

test('every kind each log records is the one its migration\'s check states, and has a word in both languages', () => {
  for (const source of CHANGE_LOG_SOURCES) {
    const first = KINDS[source][0]!;
    // The last check naming the first kind is the one in force: stock's grew module by module.
    const checks = [...MIGRATIONS.matchAll(/check \(kind in \(([^)]*)\)\)/g)].map((m) => m[1]!.match(/'[a-z_]+'/g)!.map((s) => s.slice(1, -1)))
      .filter((kinds) => kinds[0] === first);
    assert.ok(checks.length > 0, `${source}: a check names ${first}`);
    assert.deepEqual([...KINDS[source]], checks[checks.length - 1], source);
    for (const kind of KINDS[source]) {
      const key = asKey(kindKey(source, kind));
      assert.notEqual(key, null, `${source} ${kind} has a word`);
      assert.ok(STRINGS.en[key!].length > 0 && STRINGS.ar[key!].length > 0, `${source} ${kind}`);
    }
    assert.ok(STRINGS.ar[SOURCE_KEY[source]].length > 0, `${source} is named`);
  }
});

test('CONTROL: a source is asked only where its own page would be shown; nothing is asked of nothing', () => {
  assert.deepEqual(changeLogSources(NOTHING), []);
  assert.deepEqual(changeLogSources({ ...NOTHING, items: true }), ['item', 'lot_rule']);
  assert.deepEqual(changeLogSources({ ...NOTHING, stock: true, purchaseOrders: true }), ['stock', 'purchase_order']);
  assert.deepEqual(changeLogSources({ ...NOTHING, batches: true, recipes: true, cutoffs: true }), ['production', 'recipe', 'order_cutoff']);
  const all = Object.fromEntries(Object.keys(NOTHING).map((k) => [k, true])) as unknown as ChangeLogHere;
  assert.deepEqual(changeLogSources(all), [...CHANGE_LOG_SOURCES]);
});

test('the app asks stock, minimums and cut-offs only at a facility that holds or supplies stock', () => {
  assert.match(APP, /stock: ctx\.seesStock && holdsStock/);
  assert.match(APP, /stockAlerts: ctx\.seesStockAlerts && holdsStock/);
  assert.match(APP, /cutoffs: ctx\.ordering\.seesCutoffs && supplies/);
  // Orders, limits and batches carry their own place in their rights already.
  assert.match(APP, /purchaseOrders: ctx\.purchase\.sees,/);
  assert.match(APP, /batches: ctx\.production\.seesBatches,/);
});

// --- the menu: no right of its own -------------------------------------------------

test('the entry is shown wherever one of the pages it lists is, and never offers a change', () => {
  const items = viewerWith(['inventory.items:read'], { 'inventory.items': 'enabled' });
  const facilities = viewerWith(['org.facilities:read'], { 'org.facilities': 'read_only' });
  const limits = viewerWith(['procurement.purchase_limits:read'], { 'procurement.purchase_limits': 'enabled' });
  for (const v of [items, facilities, limits]) assert.equal(itemIsVisible(ENTRY, v), true);
  assert.equal(itemIsWritable(ENTRY, viewerWith(['inventory.items:read', 'inventory.items:write'], { 'inventory.items': 'enabled' })), false);
});

test('CONTROL: without any of them it is not shown, whatever its own capability says', () => {
  assert.equal(itemIsVisible(ENTRY, viewerWith([], {})), false);
  assert.equal(itemIsVisible(ENTRY, viewerWith(['inventory.items:read'], { 'inventory.items': 'hidden' })), false);
  // Payroll is not a source: holding it shows no change log.
  assert.equal(itemIsVisible(ENTRY, viewerWith(['hr.payroll:read'], { 'hr.payroll': 'enabled' })), false);
  // Without followsAny the same entry would have been decided by items alone.
  const { followsAny: _, ...plain } = ENTRY;
  assert.equal(itemIsVisible(plain, viewerWith(['org.facilities:read'], { 'org.facilities': 'enabled' })), false);
});

test('every entry the change log follows exists, and every source\'s page is one of them', () => {
  const ids = new Set(NAVIGATION.flatMap((g) => g.items).map((i) => i.id));
  for (const id of ENTRY.followsAny!) assert.ok(ids.has(id), id);
  for (const source of CHANGE_LOG_SOURCES) {
    const href = recordHref(row(source, '01936f00-0000-7000-8000-000000005706', '2026-12-16T09:00:00.000000Z', { record_id: '01936f00-0000-7000-8000-000000004101' }))!;
    assert.ok(ENTRY.followsAny!.includes(navIdOf(parseRoute(href))!), `${source} opens ${href}`);
  }
});

test('the page has its own route', () => {
  assert.deepEqual(parseRoute('#change_log'), { screen: 'change_log' });
  assert.equal(formatRoute({ screen: 'change_log' }), '#change_log');
  assert.equal(navIdOf({ screen: 'change_log' }), 'change_log');
  assert.equal(parseRoute('#change_log/x').screen, 'unknown');
});

// --- merging pages --------------------------------------------------------------------

test('rows are newest first, by the moment to the microsecond, then by the decision', () => {
  const a = row('item', '00000000-0000-7000-8000-00000000000a', '2026-12-16T09:00:00.000002Z');
  const b = row('stock', '00000000-0000-7000-8000-00000000000b', '2026-12-16T09:00:00.000001Z');
  const c = row('supplier', '00000000-0000-7000-8000-00000000000c', '2026-12-16T09:00:00.000001Z');
  assert.deepEqual([b, a, c].sort(newestFirst).map((r) => r.decision_id.slice(-1)), ['a', 'c', 'b']);
});

test('CONTROL: two sources merged in pages lose no row and repeat none', () => {
  // Two sources' rows, interleaved in time, some at the same microsecond.
  const at = (n: number) => `2026-12-16T09:00:00.${String(n).padStart(6, '0')}Z`;
  const id = (s: string, n: number) => `00000000-0000-7000-8000-${s}${String(n).padStart(11, '0')}`;
  const items = Array.from({ length: 23 }, (_, n) => row('item', id('a', n), at(Math.floor(n / 2))));
  const stock = Array.from({ length: 17 }, (_, n) => row('stock', id('b', n), at(n)));
  const ask = (rows: ChangeLogRow[], before: { at: string; id: string } | null, limit: number) =>
    rows.slice().sort(newestFirst).filter((r) => before === null || r.cursor_at < before.at
      || (r.cursor_at === before.at && r.decision_id < before.id)).slice(0, limit);
  const shown: ChangeLogRow[] = [];
  let before: { at: string; id: string } | null = null;
  for (let guard = 0; guard < 20; guard++) {
    const page = mergePages([ask(items, before, 5), ask(stock, before, 5)], 5);
    shown.push(...page.rows);
    before = cursorAfter(shown);
    if (!page.more) break;
  }
  const expected = [...items, ...stock].sort(newestFirst).map((r) => r.decision_id);
  assert.deepEqual(shown.map((r) => r.decision_id), expected);
  // The control: taking each source's page whole, rather than cutting the union to a page, skips rows.
  const greedy = [...ask(items, null, 5), ...ask(stock, null, 5)].sort(newestFirst);
  const next = mergePages([ask(items, cursorAfter(greedy), 5), ask(stock, cursorAfter(greedy), 5)], 5).rows;
  assert.notDeepEqual([...greedy, ...next].map((r) => r.decision_id), expected.slice(0, 15));
});

test('CONTROL: a page never ends between two logs\' rows of one decision, which share its id and moment', () => {
  // A batch writes production's log and stock's under one decision id at one moment.
  const at = (n: number) => `2026-12-16T09:00:00.${String(n).padStart(6, '0')}Z`;
  const newer = Array.from({ length: 4 }, (_, n) => row('item', `00000000-0000-7000-8000-a0000000000${n}`, at(9 - n)));
  const batch = '00000000-0000-7000-8000-b00000000001';
  const pair = [row('stock', batch, at(1)), row('production', batch, at(1))];
  const page = mergePages([newer, [pair[0]!], [pair[1]!]], 5);
  assert.deepEqual(page.rows.map((r) => r.source).slice(-2).sort(), ['production', 'stock'], 'both of the pair on this page');
  assert.equal(page.rows.length, 6);
  // The control: a plain cut at five leaves one of the pair for a page that resumes after it.
  const cut = [...newer, ...pair].sort(newestFirst).slice(0, 5);
  assert.equal(cut.filter((r) => r.decision_id === batch).length, 1);
});

test('more is offered while any source filled its page', () => {
  assert.equal(mergePages([[], []], 5).more, false);
  const full = Array.from({ length: 5 }, (_, n) => row('item', `id-${n}`, '2026-12-16T09:00:00.000000Z'));
  assert.equal(mergePages([full, []], 5).more, true);
  assert.equal(mergePages([full.slice(0, 3), full.slice(3)], 5).more, false);
  assert.equal(cursorAfter([]), null);
});

// --- links and words ----------------------------------------------------------------------

test('each row opens its record\'s page; a stock change opens the decision itself', () => {
  const R = '01936f00-0000-7000-8000-000000004101';
  const D = '01936f00-0000-7000-8000-000000005706';
  const href = (s: ChangeLogSource) => recordHref(row(s, D, '2026-12-16T09:00:00.000000Z', { record_id: R }));
  assert.equal(href('item'), `#items/${R}`);
  assert.equal(href('lot_rule'), `#items/${R}`);
  assert.equal(href('stock'), `#current_stock/decisions/${D}`);
  assert.equal(href('production'), `#production/batches/${R}`);
  assert.equal(href('purchase_limit'), '#purchase_limits');
});

test('a stock kind reads as stock\'s page says it, the others as their history does', () => {
  assert.equal(kindKey('stock', 'production'), 'stock_kind_production');
  assert.equal(kindKey('production', 'batch_recorded'), 'kind_batch_recorded');
});

// --- the screen and the request ---------------------------------------------------------------

test('the request names one source, the period, and a next page by its cursor text, never an actor', async () => {
  const sent: string[] = [];
  const fetch: Fetch = async (url) => {
    sent.push(url);
    return new Response(JSON.stringify({ status: 'ok', changes: [] }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) });
  await api.changeLog({ facilityId: null, source: 'item', from: '2026-12-01', to: '2027-01-01', search: null, mineOnly: false, before: null, limit: 50 });
  await api.changeLog({
    facilityId: '01936f00-0000-7000-8000-000000000403', source: 'stock', from: '2026-12-01', to: '2027-01-01', search: 'أرز',
    mineOnly: true, before: { at: '2026-12-16T09:00:00.123456Z', id: ME }, limit: 50,
  });
  assert.equal(sent[0], 'https://edge.test/functions/v1/change-log?source=item&from=2026-12-01&to=2027-01-01&limit=50');
  const q = new URL(sent[1]!).searchParams;
  assert.deepEqual([q.get('facility_id'), q.get('source'), q.get('search'), q.get('mine'), q.get('before_at'), q.get('before_id')],
    ['01936f00-0000-7000-8000-000000000403', 'stock', 'أرز', 'true', '2026-12-16T09:00:00.123456Z', ME]);
  assert.doesNotMatch(sent.join(' '), /actor/);
});

test('the screen pages by the cursor text, reads "this month" as Riyadh\'s, and never builds a Date from a cursor', () => {
  assert.match(SCREEN, /cursorAfter\(/);
  assert.match(SCREEN, /monthOf\(new Date\(\)\)/);
  assert.doesNotMatch(SCREEN, /new Date\([^)]/);
  assert.match(SCREEN, /limit: CHANGE_LOG_PAGE/);
  assert.ok(CHANGE_LOG_PAGE >= 1 && CHANGE_LOG_PAGE <= 200, 'within 0037\'s page');
  assert.match(SCREEN, /maxLength=\{100\}/);
});
