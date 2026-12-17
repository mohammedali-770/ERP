import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createApi, type Fetch, type Notification, type ViewerFacility } from '../src/api.ts';
import { asKey } from '../src/i18n.ts';
import { itemIsVisible } from '../src/navigation.ts';
import {
  badge, BELL, BRANCH_ORDER_NOTIFICATION_KINDS, bellVisible, DELIVERY_NOTIFICATION_KINDS, kindKey, kindVars, MAX_MARK, markOf, NOTIFICATION_KINDS, openTarget,
  unreadIds,
} from '../src/notifications.ts';
import { t } from '../src/i18n.ts';
import { formatRoute, navIdOf, parseRoute } from '../src/route.ts';
import { toViewer } from '../src/viewer.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261006000200_notifications.sql');
// 0022 widens 0021's kinds (module 7): the latest check is the authority.
const MINIMUMS = read('supabase/migrations/20261007000200_stock_minimums.sql');
// Every migration, in order: whichever widens the kinds last is the authority, so the next
// module's kinds cannot arrive unworded unseen (HANDOVER §5, row 20).
const MIGRATIONS = readdirSync(new URL('supabase/migrations/', root)).filter((f) => f.endsWith('.sql')).sort()
  .map((f) => read(`supabase/migrations/${f}`)).join('\n');
const ALERTS = read('supabase/migrations/20261216001000_branch_order_alerts.sql');
const BELL_LATEST = read('supabase/migrations/20261218003000_payment_paid_on_the_bell.sql');
const BELL_LOADED = read('supabase/migrations/20261217009000_delivery_loaded_on_the_bell.sql');
const EDGE = read('supabase/functions/_shared/notifications.ts');
const APP = read('apps/console/src/App.tsx');
const SCREEN = read('apps/console/src/screens/Notifications.tsx');
const LOGIC = read('apps/console/src/notifications.ts');

const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';
const FACTORY = '01936f00-0000-7000-8000-000000000404';
const ELSEWHERE = '01936f00-0000-7000-8000-000000000409';
const DECISION = '01936f00-0000-7000-8000-000000005708';
const BRANCH = '01936f00-0000-7000-8000-000000000401';
const ORDER = '01936f00-0000-7000-8000-000000006402';
const N1 = '01936f00-0000-7000-8000-0000000c0001';
const N2 = '01936f00-0000-7000-8000-0000000c0002';

const facility = (id: string, code: string, type = 'warehouse'): ViewerFacility =>
  ({ facility_id: id, code, facility_type: type, name_en: code, name_ar: code, brand_id: 'b' });
const FACILITIES = [facility(WAREHOUSE, 'WH-1'), facility(FACTORY, 'FA-1', 'factory')];

const note = (over: Partial<Notification> = {}): Notification => ({
  notification_id: N1, seq: '9007199254740993', kind: 'stock_below_zero', facility_id: FACTORY, facility_code: 'FA-1',
  stock_decision_id: DECISION, created_at: '2026-10-06T08:00:00.123Z', read_at: null, items: [], branch_order: null, conversation: null, request: null, approval: null, calendar: null, ...over,
});

/** BR-001's order to the warehouse, approved: told at the branch (0032). */
const orderNote = (over: Partial<Notification> = {}): Notification => note({
  kind: 'branch_order_approved', facility_id: BRANCH, facility_code: 'BR-1', stock_decision_id: null,
  branch_order: {
    branch_order_id: ORDER, number: 'WH-1-BO-20261005-0001', branch_id: BRANCH, branch_code: 'BR-1',
    supplier_id: WAREHOUSE, supplier_code: 'WH-1',
  },
  ...over,
});

function fake(answer: Record<string, unknown> = { status: 'ok', notifications: [], next_before: null, unread: 4, marked: 2 }) {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify(answer), { status: 200 });
  };
  return { sent, fetch, api: createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) }) };
}
const keys = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap(keys)
  : typeof v === 'object' && v !== null ? Object.entries(v).flatMap(([k, x]) => [k, ...keys(x)]) : []);

// --- the client ----------------------------------------------------------------

test('CONTROL: no bell call names an actor; the cursor travels as the text it came as; marking all is said', async () => {
  const f = fake();
  await f.api.listNotifications(WAREHOUSE);
  await f.api.listNotifications(WAREHOUSE, '9223372036854775807');
  await f.api.listNotifications(null);
  await f.api.unreadNotifications(FACTORY);
  await f.api.markNotificationsRead(WAREHOUSE, { notificationIds: [N1, N2] });
  await f.api.markNotificationsRead(null, { all: true });
  assert.deepEqual(f.sent.map((s) => `${s.method} ${s.url.replace('https://edge.test/functions/v1', '')}`), [
    `GET /notifications?facility_id=${WAREHOUSE}`,
    `GET /notifications?facility_id=${WAREHOUSE}&before=9223372036854775807`,
    'GET /notifications',
    `GET /notifications/unread?facility_id=${FACTORY}`,
    'POST /notifications/read',
    'POST /notifications/read',
  ]);
  assert.deepEqual(f.sent[4]!.body, { facility_id: WAREHOUSE, notification_ids: [N1, N2] });
  assert.deepEqual(f.sent[5]!.body, { facility_id: null, all: true }, 'all, said, with no list beside it');
  for (const s of f.sent) {
    assert.ok(!keys(s.body).some((k) => /actor|person|recipient/.test(k)), `${s.url} names nobody`);
    assert.doesNotMatch(s.url, /actor|person|recipient|token/, `${s.url} names nobody`);
  }
});

test('the answers come back as the edge sent them: a page with its cursor as text, a count and a mark as numbers', async () => {
  const page = await fake({ status: 'ok', notifications: [note()], next_before: '9007199254740993' }).api.listNotifications(null);
  assert.ok(page.ok);
  assert.equal(page.value.next_before, '9007199254740993', 'past 2^53, unrounded');
  assert.equal(page.value.notifications[0]!.seq, '9007199254740993');
  const count = await fake().api.unreadNotifications(null);
  assert.deepEqual(count, { ok: true, value: 4 });
  const marked = await fake().api.markNotificationsRead(null, { all: true });
  assert.deepEqual(marked, { ok: true, value: 2 });
});

// --- lots ------------------------------------------------------------------------

test('CONTROL: a lot notification opens its item\'s stock card at the lot\'s facility, and shows its lot and expiry', () => {
  const ITEM = '01936f00-0000-7000-8000-000000004102';
  const lot = note({
    kind: 'lot_due', stock_decision_id: null,
    items: [{ item_id: ITEM, code: 'SF-CHK-STRIPS', name_en: 'Strips', name_ar: 'Strips', base_unit_key: 'piece', on_hand: '40',
      lot_id: '01936f00-0000-7000-8000-000000006807', lot_code: 'SF-CHK-STRIPS-261216-1', expires_on: '2026-12-19' }],
  });
  assert.deepEqual(openTarget(lot, FACTORY, FACILITIES), { kind: 'here', route: { screen: 'stock_item', itemId: ITEM } });
  assert.deepEqual(openTarget({ ...lot, kind: 'lot_expired' }, WAREHOUSE, FACILITIES),
    { kind: 'switch', facility: FACILITIES[1], route: { screen: 'stock_item', itemId: ITEM } }, 'after switching to the lot\'s facility');
  assert.deepEqual(openTarget({ ...lot, items: [] }, FACTORY, FACILITIES), { kind: 'none', reason: 'unsupported' },
    'with no item to open, nothing is offered');
  assert.match(SCREEN, /i\.lot_code !== undefined \?/, 'the lot is named only on a lot notification');
  assert.match(SCREEN, /i\.expires_on !== undefined \?/);
  assert.notEqual(kindKey('lot_due'), null);
  assert.notEqual(kindKey('lot_expired'), null);
});

// --- marking ---------------------------------------------------------------------

test('CONTROL: nothing to mark sends nothing, never an empty list that could be read as all', () => {
  assert.equal(markOf([]), null);
  assert.deepEqual(markOf('all'), { all: true });
  assert.deepEqual(markOf([N1, N1, N2]), { notificationIds: [N1, N2] }, 'each once');
  const many = Array.from({ length: 150 }, (_, i) => `01936f00-0000-7000-8000-${String(i).padStart(12, '0')}`);
  const cut = markOf(many);
  assert.ok(cut !== null && 'notificationIds' in cut);
  assert.equal(cut.notificationIds.length, MAX_MARK);
  assert.deepEqual(cut.notificationIds, many.slice(0, 100), 'the first hundred: the newest, as shown');
  assert.match(EDGE, /ids\.length > 100/, 'the edge\'s own limit');
  assert.match(MIGRATION, /cardinality\(p_notification_ids\) not between 1 and 100/, '0021\'s own limit');
  assert.deepEqual(unreadIds([note(), note({ notification_id: N2, read_at: '2026-10-06T09:00:00Z' })]), [N1]);
});

test('the badge: nothing at none, the count up to 99, then 99+', () => {
  assert.equal(badge(0), '');
  assert.equal(badge(-1), '');
  assert.equal(badge(Number.NaN), '');
  assert.equal(badge(1), '1');
  assert.equal(badge(99), '99');
  assert.equal(badge(100), '99+');
});

// --- opening --------------------------------------------------------------------

test('CONTROL: a notification opens at its own facility: here, after switching to it, or not at all', () => {
  assert.deepEqual(openTarget(note(), FACTORY, FACILITIES),
    { kind: 'here', route: { screen: 'stock_decision', decisionId: DECISION } }, 'worked at already');
  const away = openTarget(note(), WAREHOUSE, FACILITIES);
  assert.equal(away.kind, 'switch', 'from the warehouse, the factory\'s is opened by working there first');
  assert.ok(away.kind === 'switch' && away.facility.facility_id === FACTORY);
  assert.equal(openTarget(note(), null, FACILITIES).kind, 'switch', 'organisation-wide too: a stock screen reads one facility');
  assert.deepEqual(openTarget(note({ facility_id: ELSEWHERE, facility_code: 'WH-9' }), WAREHOUSE, FACILITIES),
    { kind: 'none', reason: 'elsewhere' }, 'a facility the person may not work at is not opened, and says so');
  assert.deepEqual(openTarget(note({ kind: 'po_pending' }), FACTORY, FACILITIES), { kind: 'none', reason: 'unsupported' },
    'a kind not built yet offers nothing');
  assert.deepEqual(openTarget(note({ stock_decision_id: null }), FACTORY, FACILITIES), { kind: 'none', reason: 'unsupported' });
  assert.match(SCREEN, /target\.reason === 'elsewhere' \?/, '"you do not work at" only when that is why');
  // The screen goes only where openTarget says, by navigate or workAt: it builds no stock route itself.
  assert.match(SCREEN, /openTarget\(n, facilityId, data\.facilities\)/);
  assert.match(SCREEN, /ctx\.workAt\(target\.facility\.facility_id, target\.route\)/);
  assert.doesNotMatch(SCREEN, /current_stock/);
});

test('CONTROL: a branch order notification opens its order: at its side, organisation-wide, or after switching to its side', () => {
  const branch = facility(BRANCH, 'BR-1', 'branch');
  const route = { screen: 'branch_order', branchOrderId: ORDER };
  assert.deepEqual(openTarget(orderNote(), BRANCH, [...FACILITIES, branch]), { kind: 'here', route }, 'worked at the side told');
  assert.deepEqual(openTarget(orderNote(), null, FACILITIES), { kind: 'here', route },
    'organisation-wide, where 0026 reads every order: nothing to switch to');
  const away = openTarget(orderNote(), WAREHOUSE, [...FACILITIES, branch]);
  assert.ok(away.kind === 'switch' && away.facility.facility_id === BRANCH && away.route.screen === 'branch_order',
    'from another facility, by working at the branch first');
  assert.deepEqual(openTarget(orderNote(), WAREHOUSE, FACILITIES), { kind: 'none', reason: 'elsewhere' },
    'a branch the person may not work at is not opened from there');
  assert.deepEqual(openTarget(orderNote({ branch_order: null }), BRANCH, [branch]), { kind: 'none', reason: 'unsupported' },
    'an order that could not be read offers nothing');
  assert.deepEqual(openTarget(note({ branch_order: orderNote().branch_order }), FACTORY, FACILITIES),
    { kind: 'here', route: { screen: 'stock_decision', decisionId: DECISION } }, 'a stock kind still opens its decision');
});

test('a branch order notification names the order by number and both sides by code, in both languages', () => {
  const vars = kindVars(orderNote());
  assert.deepEqual(vars, { code: 'BR-1', number: 'WH-1-BO-20261005-0001', branch: 'BR-1', supplier: 'WH-1' });
  for (const kind of BRANCH_ORDER_NOTIFICATION_KINDS) {
    const key = kindKey(kind);
    assert.notEqual(key, null, kind);
    for (const lang of ['en', 'ar'] as const) {
      const words = t(lang, key!, vars);
      assert.match(words, /WH-1-BO-20261005-0001/, `${kind} ${lang} names the order`);
      assert.doesNotMatch(words, /\{\w+\}/, `${kind} ${lang} fills every placeholder`);
    }
  }
  assert.deepEqual(kindVars(note()), { code: 'FA-1' }, 'a stock kind is filled as before');
  assert.match(SCREEN, /t\(lang, kind, kindVars\(n, lang\)\)/, 'the page words every kind through kindVars');
});

test('W6: an order loaded is told at its branch, opens its order as a branch order line does, and names no driver', () => {
  assert.deepEqual([...DELIVERY_NOTIFICATION_KINDS], ['delivery_loaded']);
  assert.match(BELL_LOADED, /'calendar_answered',\s+'delivery_loaded'\)\)/, '0190 widens 0096\'s kinds by the load alone');
  assert.match(BELL_LOADED, /left join erp\.recurring_payment rp/, '0150\'s outer joins are kept');
  const loaded = orderNote({ kind: 'delivery_loaded' });
  const branch = facility(BRANCH, 'BR-1', 'branch');
  const route = { screen: 'branch_order', branchOrderId: ORDER };
  assert.deepEqual(openTarget(loaded, BRANCH, [...FACILITIES, branch]), { kind: 'here', route }, 'at the branch told');
  assert.deepEqual(openTarget(loaded, null, FACILITIES), { kind: 'here', route }, 'organisation-wide');
  assert.deepEqual(openTarget(orderNote({ kind: 'delivery_loaded', branch_order: null }), BRANCH, [branch]),
    { kind: 'none', reason: 'unsupported' }, 'CONTROL: an order that could not be read offers nothing');
  const vars = kindVars(loaded);
  for (const lang of ['en', 'ar'] as const) {
    const words = t(lang, kindKey('delivery_loaded')!, vars);
    assert.match(words, /WH-1-BO-20261005-0001/, `${lang} names the order`);
    assert.match(words, /WH-1/, `${lang} names where it comes from`);
    assert.doesNotMatch(words, /\{\w+\}/, `${lang} fills every placeholder`);
  }
});

test('switching to open asks first while a form holds lines, as the picker does, and marks read only once it has gone', () => {
  const workAt = APP.slice(APP.indexOf('workAt: (id, r) =>'), APP.indexOf('setLeaveGuard: guard.set'));
  assert.match(workAt, /if \(!guard\.allows\(\)\) return false;/);
  assert.ok(workAt.indexOf('guard.allows()') < workAt.indexOf('setFacilityId(id)'), 'asked before anything changes');
  const open = SCREEN.slice(SCREEN.indexOf('function open('), SCREEN.indexOf('const unread ='));
  assert.ok(open.indexOf('went = ctx.workAt(') < open.indexOf('void mark('), 'a refused switch leaves it unread (found in review)');
  assert.match(open, /if \(went && n\.read_at === null\) void mark/);
});

test('CONTROL: "Mark all read" marks the ones listed, by id, never one that arrived after the page was loaded', () => {
  assert.match(SCREEN, /onClick=\{\(\) => void mark\(unread\)\}>\{t\(lang, 'mark_all_read'\)\}/);
  assert.doesNotMatch(SCREEN, /mark\('all'\)|all: true/, 'the page never sends all (found in review)');
  const mark = SCREEN.slice(SCREEN.indexOf('async function mark('), SCREEN.indexOf('function open('));
  assert.match(mark, /ctx\.refreshBell\(\);/, 'and the bell is asked again after a mark');
  assert.ok(mark.indexOf('if (!answer.ok)') < mark.indexOf('ctx.refreshBell()'), 'after the mark is saved');
});

test('a kind is worded only if it is one the console knows: no kind borrows another string', () => {
  assert.equal(kindKey('stock_below_zero'), 'notif_stock_below_zero');
  for (const k of ['unread', 'open', 'open_at', 'cannot_open', 'po_pending']) assert.equal(kindKey(k), null, k);
  assert.match(SCREEN, /const kind = kindKey\(n\.kind\);/);
});

// --- the bell -------------------------------------------------------------------

test('CONTROL: the bell is asked on the person\'s doing and on the one refresh tick, never on a timer of its own', () => {
  // Owner decision 5 (2026-12-16): waiting screens refresh themselves, and an open console stays
  // signed in to the 12-hour limit. The only timer is screens/useRefresh.tsx's (refresh.test.ts).
  for (const [name, source] of [['App.tsx', APP], ['Notifications.tsx', SCREEN], ['notifications.ts', LOGIC]] as const) {
    assert.doesNotMatch(source, /setInterval|setTimeout|requestAnimationFrame/, `${name}: the refresh tick is the one timer`);
  }
  const effect = APP.slice(APP.indexOf('api.unreadNotifications'), APP.indexOf('const toggleLang'));
  assert.match(effect, /\[api, seesBell, facilityId, route, bellAsk, refreshTick, onFailure\]/,
    'read again on another facility, another screen, a mark, and the tick');
  assert.match(SCREEN, /\[api, facilityId, ctx\.bellPage, reload, ctx\.refreshTick\]/, 'the page reads again on the tick');
  assert.match(SCREEN, /if \(quiet && \(paged\.current \|\| paging\.current\)\) return;/,
    'and never folds away the pages the person opened, nor drops one still being read');
  assert.match(APP, /visibilitychange/, 'and on coming back to the tab');
  const bell = APP.slice(APP.indexOf('className="hud-btn bell"'), APP.indexOf('className="hud-btn hud-lang"'));
  assert.match(bell, /if \(current !== 'notifications'\) return;\s+setBellAsk\(\(n\) => n \+ 1\);\s+setBellPage\(\(n\) => n \+ 1\);/,
    'a click on the bell from its own page asks afresh, as the hash does not change');
  assert.match(SCREEN, /\[api, facilityId, ctx\.bellPage, reload, ctx\.refreshTick\]/, 'and the list is read again with it, and when a choice changes (0092)');
});

test('the bell\'s door is 0021\'s capability, asked as its routes ask it: hidden, it is not shown', () => {
  assert.match(MIGRATION, /\('platform\.notifications', 'Notifications', 'الإشعارات'/);
  assert.equal(BELL.capability, 'platform.notifications');
  assert.equal(BELL.action, 'read');
  const gates = [...MIGRATION.matchAll(/erp\.assert_permitted\(p_actor_id, '([a-z_.]+)', '([a-z]+)', p_facility_id\)/g)].map((m) => `${m[1]}:${m[2]}`);
  assert.deepEqual(gates, Array(3).fill(`${BELL.capability}:${BELL.action}`), 'each of 0021\'s three routes asks what the bell shows on');
  const viewer = (state: string, perms: string[]) => toViewer({
    person: { person_id: 'p', employee_number: '1', full_name_en: null, full_name_ar: null, primary_facility_id: null, status: 'active' },
    facility_id: null, org_wide: true, facilities: [], permissions: perms,
    states: { 'platform.notifications': state }, brands: [], units: [],
  });
  assert.equal(bellVisible(viewer('pilot', ['platform.notifications:read'])), true);
  assert.equal(bellVisible(viewer('hidden', ['platform.notifications:read'])), false, 'hidden, as 0021 ships it');
  assert.equal(bellVisible(viewer('pilot', [])), false, 'no grant, no bell');
  assert.equal(bellVisible(viewer('pilot', ['platform.notifications:read'])), itemIsVisible(BELL, viewer('pilot', ['platform.notifications:read'])));
  assert.match(APP, /route\.screen === 'notifications'\) \{\n\s+return ctx\.seesBell \?/, 'a typed URL meets the same answer');
});

test('every kind the database knows has words, and the bell\'s route parses and formats both ways', () => {
  const checks = [...`${MIGRATION}\n${MINIMUMS}`.matchAll(/constraint notification_kind_is_known\s+check \(kind in \(([^)]*)\)\)/g)];
  assert.equal(checks.length, 2, '0021 declares it, 0022 widens it');
  const kindsOf = (check: RegExpMatchArray) => [...check[1]!.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
  const latest = [...MIGRATIONS.matchAll(/constraint notification_kind_is_known\s+check \(kind in \(([^)]*)\)\)/g)].at(-1)!;
  assert.deepEqual(kindsOf(latest), kindsOf([...BELL_LATEST.matchAll(/constraint notification_kind_is_known\s+check \(kind in \(([^)]*)\)\)/g)][0]!),
    'the latest check is 0230\'s, until a later module widens it');
  assert.ok(ALERTS.includes('notification_kind_is_known'), '0032 widened it before');
  assert.deepEqual([...kindsOf(latest)].sort(), [...NOTIFICATION_KINDS].sort(), 'every kind, the lot kinds (0030) included, has words');
  for (const k of NOTIFICATION_KINDS) assert.notEqual(asKey(`notif_${k}`), null, k);
  assert.deepEqual(parseRoute('#notifications'), { screen: 'notifications' });
  assert.equal(formatRoute({ screen: 'notifications' }), '#notifications');
  assert.equal(navIdOf({ screen: 'notifications' }), 'notifications', 'no menu entry is marked current');
  assert.equal(parseRoute(`#notifications/${N1}`).screen, 'unknown', 'a notification has no page of its own');
});
