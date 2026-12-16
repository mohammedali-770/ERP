import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch, type RequestDetail, type RequestRow } from '../src/api.ts';
import { asKey, STRINGS } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION } from '../src/navigation.ts';
import {
  BODY_MAX, REASON_MAX, TITLE_MAX, aboutLink, aboutOf, askHref, dueProblem, optionalReason, raiseBody, raiseProblem, reasonOk,
  requestDecisionRecorded, requestRaised, requestRights, stepsOffered,
} from '../src/requests.ts';
import { formatRoute, navIdOf, parseRoute } from '../src/route.ts';
import { toViewer } from '../src/viewer.ts';

/**
 * Wave 7, step 2 (ADR-0101): requests. The bounds are 0091's, read from the migration, and the
 * routes the edge's, so a drift fails here.
 */

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216009100_requests.sql');
const EDGE = read('supabase/functions/_shared/requests.ts');
const SCREEN = read('apps/console/src/screens/Requests.tsx');
const APP = read('apps/console/src/App.tsx');

const ME = '01936f00-0000-7000-8000-000000000904';
const OTHER = '01936f00-0000-7000-8000-000000000901';
const REQ = '01936f00-0000-7000-8000-0000000f9010';
const D = '01936f00-0000-7000-8000-0000000f9011';
const ITEM = '01936f00-0000-7000-8000-0000000f9012';

const viewerWith = (permissions: string[], preview = false) => ({
  ...toViewer({
    person: { person_id: ME, employee_number: '904', full_name_en: null, full_name_ar: null, primary_facility_id: null, status: 'active' },
    facility_id: null, org_wide: true, facilities: [], brands: [], units: [], permissions,
    states: { 'people.requests': 'pilot' },
  }),
  preview,
});
const WRITER = requestRights(viewerWith(['people.requests:read', 'people.requests:write']));

const row = (over: Partial<RequestRow> = {}): RequestRow => ({
  request_id: REQ, title: 'Count the freezer', about_screen: null, about_path: null,
  raised_by: ME, raised_by_name_en: null, raised_by_name_ar: null, raised_at: '2026-12-16T10:00:00+03:00',
  owner_id: OTHER, owner_name_en: null, owner_name_ar: null, due_on: '2026-12-20', status: 'open', late: false,
  as_of_decision_id: D, ...over,
});

function fake() {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ status: 'ok', decision_id: D, request: row(), people: [], today: '2026-12-16', mine: [], asked: [] }),
      { status: 200 });
  };
  return { sent, fetch, api: createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) }) };
}

test('the bounds a person hears before sending are 0091\'s own', () => {
  assert.match(MIGRATION, new RegExp(`length\\(btrim\\(title\\)\\) between 1 and ${TITLE_MAX}\\)`));
  assert.match(MIGRATION, new RegExp(`length\\(btrim\\(body\\)\\) between 1 and ${BODY_MAX}\\)`));
  assert.match(MIGRATION, new RegExp(`length\\(btrim\\(reason\\)\\) between 1 and ${REASON_MAX}\\)`));
  const f = { title: 'Count', body: '', ownerId: OTHER, dueOn: '2026-12-16' };
  assert.equal(raiseProblem(f, '2026-12-16'), null, 'today is not past');
  assert.equal(raiseProblem({ ...f, title: '  ' }, '2026-12-16'), 'title');
  assert.equal(raiseProblem({ ...f, title: '😀'.repeat(TITLE_MAX) }, '2026-12-16'), null, 'counted as PostgreSQL counts');
  assert.equal(raiseProblem({ ...f, body: 'b'.repeat(BODY_MAX + 1) }, '2026-12-16'), 'body');
  assert.equal(raiseProblem({ ...f, ownerId: '' }, '2026-12-16'), 'owner');
  assert.equal(dueProblem('2026-02-30', '2026-01-01'), 'due', 'off the calendar');
  assert.equal(dueProblem('2026-12-15', '2026-12-16'), 'past');
  assert.equal(reasonOk('  '), false);
  assert.equal(reasonOk('r'.repeat(REASON_MAX)), true);
  assert.equal(optionalReason('  '), null, 'empty is none');
  assert.equal(optionalReason('r'.repeat(REASON_MAX + 1)), false);
});

test('requests are offered where their right is held, and each step only to whom 0091 takes it from (R1)', () => {
  assert.deepEqual(requestRights(viewerWith([])), { sees: false, writes: false });
  assert.deepEqual(requestRights(viewerWith(['people.requests:read'])), { sees: true, writes: false });
  assert.equal(NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'requests')?.capability, 'people.requests');
  assert.match(APP, /if \(!requestRights\(ctx\.viewer\)\.sees\)/);
  const asRaiser = stepsOffered(row(), ME, WRITER);
  assert.deepEqual([...asRaiser].sort(), ['cancel', 'due', 'reassign']);
  const asOwner = stepsOffered(row({ raised_by: OTHER, owner_id: ME }), ME, WRITER);
  assert.deepEqual([...asOwner].sort(), ['done', 'due', 'reassign']);
  assert.deepEqual([...stepsOffered(row({ status: 'done' }), ME, WRITER)], ['reopen'], 'its raiser reopens a done one');
  assert.deepEqual([...stepsOffered(row({ status: 'done', raised_by: OTHER, owner_id: ME }), ME, WRITER)], [], 'its owner does not');
  assert.deepEqual([...stepsOffered(row({ status: 'cancelled' }), ME, WRITER)], [], 'a cancelled request stays cancelled');
  assert.deepEqual([...stepsOffered(row(), ME, requestRights(viewerWith(['people.requests:read'])))], [], 'nothing without write');
  // The rules the console offers by are the migration's own.
  assert.match(MIGRATION, /constraint = 'request_done_by_its_owner'/);
  assert.match(MIGRATION, /constraint = 'request_decided_by_its_raiser'/);
});

test('a request is raised with where it is written from, never a raiser, and the step is the path', async () => {
  const body = raiseBody({ decision_id: D, request_id: REQ }, {
    facilityId: null, title: ' Count ', body: '  ', ownerId: OTHER, dueOn: '2026-12-20', about: `items/${ITEM}`,
  });
  assert.deepEqual(body, {
    facility_id: null, decision_id: D, request_id: REQ, title: 'Count', body: null, owner_id: OTHER, due_on: '2026-12-20',
    about_screen: 'items', about_path: `#items/${ITEM}`,
  });
  assert.equal(JSON.stringify(body).includes(ME), false, 'no body names its raiser');
  const { sent, api } = fake();
  await api.raiseRequest(body);
  await api.decideRequest(REQ, { step: 'done', body: { facility_id: null, decision_id: D, note: null } });
  await api.decideRequest(REQ, { step: 'reopen', body: { facility_id: null, decision_id: D, reason: 'Not all' } });
  await api.myRequests('01936f00-0000-7000-8000-000000000401', true);
  assert.deepEqual(sent.map((s) => `${s.method} ${s.url.replace('https://edge.test/functions/v1', '')}`), [
    'POST /requests', `POST /requests/${REQ}/done`, `POST /requests/${REQ}/reopen`,
    'GET /requests?facility_id=01936f00-0000-7000-8000-000000000401&closed=true',
  ]);
  assert.deepEqual(sent[1]!.body, { facility_id: null, decision_id: D, note: null }, 'no body names its step');
  for (const step of ['reassign', 'due', 'done', 'reopen', 'cancel']) assert.match(EDGE, new RegExp(`step !== '${step}'`));
});

test('"Ask someone about this screen" carries the page in the route, held to 0091\'s patterns', () => {
  assert.equal(askHref({ screen: 'items' }), '#requests/new/items');
  assert.equal(askHref({ screen: 'home' }), null);
  assert.equal(askHref({ screen: 'requests' }), null, 'never a request about a request page');
  const route = parseRoute(`#requests/new/stock/${ITEM}`);
  assert.deepEqual(route, { screen: 'request_new', about: `stock/${ITEM}` });
  assert.equal(formatRoute(route), `#requests/new/stock/${ITEM}`);
  assert.equal(parseRoute('#requests/new/requests').screen, 'unknown');
  assert.equal(parseRoute('#requests/new/Items').screen, 'unknown', 'only 0091\'s characters');
  assert.equal(aboutOf('no-such-page'), null);
  assert.equal(aboutLink({ about_path: '#items' }), '#items');
  assert.equal(aboutLink({ about_path: '#no-such-page' }), null, 'a page the console does not know is not linked');
  // 0091's own patterns.
  assert.match(MIGRATION, /about_path ~ '\^#\[a-z0-9_\/-\]\{0,199\}\$'/);
  assert.match(MIGRATION, /about_screen ~ '\^\[a-z\]\[a-z0-9_\]\{0,39\}\$'/);
  for (const item of NAVIGATION.flatMap((g) => g.items)) assert.match(item.id, /^[a-z][a-z0-9_]{0,39}$/, item.id);
});

test('a lost raise or step is known by its own id', () => {
  const detail: RequestDetail = { ...row(), body: null, history: [{ decision_id: D, kind: 'raised', owner_id: OTHER, owner_name_en: null,
    owner_name_ar: null, due_on: '2026-12-20', reason: null, actor_id: ME, actor_name_en: null, actor_name_ar: null,
    decided_at: '2026-12-16T10:00:00+03:00' }] };
  assert.equal(requestDecisionRecorded(detail, D), true);
  assert.equal(requestDecisionRecorded(detail, ITEM), false);
  assert.equal(requestRaised({ today: '2026-12-16', mine: [], asked: [row()] }, REQ), true);
  assert.equal(requestRaised({ today: '2026-12-16', mine: [], asked: [] }, REQ), false);
});

test('every refusal 0091 raises by name is worded in both languages', () => {
  const raised = new Set([...MIGRATION.matchAll(/constraint (?:= ')?([a-z_]+)'? (?:check|unique|primary)?/g)].map((m) => m[1]!)
    .concat([...MIGRATION.matchAll(/constraint = '([a-z_]+)'/g)].map((m) => m[1]!)));
  // A retry's answer, and the stamp's key, which no route can break.
  const answered = new Set(['request_decision_pkey', 'request_stamp_is_its_own']);
  for (const c of raised) {
    if (answered.has(c) || !c.startsWith('request')) continue;
    for (const lang of ['en', 'ar'] as const) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'x', detail: null, constraint: c, field: null });
      assert.notEqual(m.text, STRINGS[lang].refusal_refused, `${c} (${lang}) has its own words`);
    }
  }
  for (const kind of ['raised', 'reassigned', 'due_changed', 'done', 'reopened', 'cancelled']) {
    assert.ok(asKey(`request_kind_${kind}`), kind);
    assert.match(MIGRATION, new RegExp(`'${kind}'`));
  }
});

test('the pages have their routes, and no request page asks on a timer', () => {
  for (const r of [{ screen: 'requests' }, { screen: 'request_new', about: null }, { screen: 'request', requestId: REQ }] as const) {
    assert.deepEqual(parseRoute(formatRoute(r)), r);
    assert.equal(navIdOf(r), 'requests');
  }
  assert.equal(parseRoute('#requests/not-an-id').screen, 'unknown');
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout|requestAnimationFrame/);
  // Today is 0091's, never the browser's clock.
  assert.doesNotMatch(SCREEN, /new Date\(/);
});
