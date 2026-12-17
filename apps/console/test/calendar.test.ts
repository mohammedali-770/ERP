import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type CalendarDetail, type Fetch, type Notification } from '../src/api.ts';
import {
  ALL_DAY_SPAN_MAX, NOTES_MAX, PEOPLE_MAX, PLACE_MAX, REASON_MAX, TIMED_HOURS_MAX, TITLE_MAX, calendarDecisionRecorded, calendarMonth,
  calendarRights, dayOfEntry, entryMade, firstDayOf, invitable, makeBody, optionalReason, riyadhParts, stepsOffered, whatInput, whatOf,
} from '../src/calendar.ts';
import { asKey, STRINGS } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import { CALENDAR_NOTIFICATION_KINDS, NOTIFICATION_TOPICS, kindVars, openTarget } from '../src/notifications.ts';
import { formatRoute, navIdOf, parseRoute } from '../src/route.ts';
import { toViewer } from '../src/viewer.ts';

/**
 * Wave 7, step 4 (ADR-0104): the calendar. The bounds are 0095's and the bell's kinds and topics
 * 0096's, read from the migrations, and the routes the edge's, so a drift fails here.
 */

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216009500_calendar.sql');
const BELL = read('supabase/migrations/20261216009600_calendar_on_the_bell.sql');
const COMPANY = read('supabase/migrations/20261218003100_company_calendar.sql');
const EDGE = read('supabase/functions/_shared/calendar.ts');
const SCREEN = read('apps/console/src/screens/Calendar.tsx');
const LOGIC = read('apps/console/src/calendar.ts');
const APP = read('apps/console/src/App.tsx');

const ME = '01936f00-0000-7000-8000-000000000904';
const OTHER = '01936f00-0000-7000-8000-000000000901';
const ENTRY = '01936f00-0000-7000-8000-0000000f9501';
const D = '01936f00-0000-7000-8000-0000000f9502';

const viewerWith = (permissions: string[], preview = false) => ({
  ...toViewer({
    person: { person_id: ME, employee_number: '904', full_name_en: null, full_name_ar: null, primary_facility_id: null, status: 'active' },
    facility_id: null, org_wide: true, facilities: [], brands: [], units: [], permissions,
    states: { 'people.calendar': 'pilot' },
  }),
  preview,
});
const WRITER = calendarRights(viewerWith(['people.calendar:read', 'people.calendar:write']));

const entry = (over: Partial<CalendarDetail> = {}): CalendarDetail => ({
  entry_id: ENTRY, title: 'Supplier visit', place: null, all_day: false,
  starts_at: '2026-12-20T06:00:00+00:00', ends_at: '2026-12-20T07:30:00+00:00', first_day: null, last_day: null,
  status: 'active', owner_id: ME, owner_name_en: null, owner_name_ar: null, team_id: null, team_name_en: null, team_name_ar: null, company: false,
  mine: true, my_answer: null, invited: 0, as_of_decision_id: D, notes: null, invitations: [], history: [], ...over,
});

const TIMED = { title: ' Supplier visit ', notes: '', place: 'Office', allDay: false,
  startDate: '2026-12-20', startTime: '09:00', endDate: '2026-12-20', endTime: '10:30' };

test('the bounds a person hears before sending are 0095\'s own', () => {
  assert.match(MIGRATION, new RegExp(`length\\(btrim\\(title\\)\\) between 1 and ${TITLE_MAX}`));
  assert.match(MIGRATION, new RegExp(`length\\(btrim\\(notes\\)\\) between 1 and ${NOTES_MAX}`));
  assert.match(MIGRATION, new RegExp(`length\\(btrim\\(place\\)\\) between 1 and ${PLACE_MAX}`));
  assert.match(MIGRATION, new RegExp(`length\\(btrim\\(reason\\)\\) between 1 and ${REASON_MAX}`));
  assert.match(MIGRATION, new RegExp(`last_day between first_day and first_day \\+ ${ALL_DAY_SPAN_MAX}`));
  assert.match(MIGRATION, new RegExp(`ends_at <= starts_at \\+ interval '${TIMED_HOURS_MAX / 24} days'`));
  assert.match(MIGRATION, new RegExp(`if v_count > ${PEOPLE_MAX} then`));
  assert.match(EDGE, /v\.length > 50/, 'and the edge\'s');
});

test('what and when are stated whole: two moments with Riyadh\'s offset, or two days and no moment', () => {
  const timed = whatInput(TIMED);
  assert.deepEqual(timed, { ok: true, value: {
    title: 'Supplier visit', notes: null, place: 'Office', all_day: false,
    starts_at: '2026-12-20T09:00:00+03:00', ends_at: '2026-12-20T10:30:00+03:00', first_day: null, last_day: null,
  } });
  const day = whatInput({ ...TIMED, allDay: true, startDate: '2026-12-20', endDate: '2026-12-21', startTime: '09:00' });
  assert.deepEqual(day, { ok: true, value: {
    title: 'Supplier visit', notes: null, place: 'Office', all_day: true,
    starts_at: null, ends_at: null, first_day: '2026-12-20', last_day: '2026-12-21',
  } });
  assert.deepEqual(whatInput({ ...TIMED, title: '  ' }), { ok: false, problem: 'title' });
  assert.deepEqual(whatInput({ ...TIMED, startTime: '' }), { ok: false, problem: 'when' }, 'a blank time is never midnight');
  assert.deepEqual(whatInput({ ...TIMED, endTime: '09:00' }), { ok: false, problem: 'order' });
  assert.deepEqual(whatInput({ ...TIMED, endDate: '2026-12-27', endTime: '09:01' }), { ok: false, problem: 'too_long' });
  assert.equal(whatInput({ ...TIMED, endDate: '2026-12-27', endTime: '09:00' }).ok, true, 'seven days exactly');
  assert.deepEqual(whatInput({ ...TIMED, allDay: true, startDate: '2026-12-01', endDate: '2027-01-01' }), { ok: false, problem: 'too_long' });
  assert.equal(whatInput({ ...TIMED, allDay: true, startDate: '2026-12-01', endDate: '2026-12-31' }).ok, true, '31 days');
  assert.deepEqual(whatInput({ ...TIMED, allDay: true, startDate: '2026-02-30', endDate: '2026-03-01' }), { ok: false, problem: 'when' });
  assert.deepEqual(whatInput({ ...TIMED, title: 'x'.repeat(TITLE_MAX + 1) }), { ok: false, problem: 'title' });
  // Every moment the console sends matches the edge's own pattern.
  const edgeMoment = new RegExp(/const MOMENT = (\/.*\/);/.exec(read('supabase/functions/_shared/fields.ts'))![1]!.slice(1, -1));
  assert.match((timed as { value: { starts_at: string } }).value.starts_at, edgeMoment);
});

test('a change starts from the entry as Riyadh\'s wall clock reads it, and sends its stamp', () => {
  assert.deepEqual(riyadhParts('2026-12-20T22:30:00+00:00'), { date: '2026-12-21', time: '01:30' }, 'past midnight in Riyadh');
  assert.deepEqual(whatOf(entry()), { title: 'Supplier visit', notes: '', place: '', allDay: false,
    startDate: '2026-12-20', startTime: '09:00', endDate: '2026-12-20', endTime: '10:30' });
  assert.equal(dayOfEntry(entry({ starts_at: '2026-12-20T21:00:00+00:00' })), '2026-12-21');
  assert.match(SCREEN, /expected_decision_id: entry\.as_of_decision_id/);
});

test('an entry is made with where it is written from and never an owner; a lost one is read back on its first day', () => {
  const what = (whatInput(TIMED) as { value: Parameters<typeof makeBody>[2] }).value;
  const body = makeBody({ decision_id: D, entry_id: ENTRY }, null, what, null, false, [OTHER]);
  assert.deepEqual(Object.keys(body).sort(), ['all_day', 'company', 'decision_id', 'ends_at', 'entry_id', 'facility_id', 'first_day',
    'last_day', 'notes', 'people', 'place', 'starts_at', 'team_id', 'title']);
  assert.equal(body.company, false);
  assert.deepEqual(firstDayOf(what), { from: '2026-12-20', to: '2026-12-21' });
  assert.equal(entryMade({ from: '2026-12-20', to: '2026-12-21', entries: [entry()] }, ENTRY), true);
  assert.equal(entryMade({ from: '2026-12-20', to: '2026-12-21', entries: [] }, ENTRY), false);
  assert.equal(calendarDecisionRecorded(entry({ history: [{ decision_id: D, kind: 'made', answer: null, reason: null, people: 0,
    actor_id: ME, actor_name_en: null, actor_name_ar: null, decided_at: '2026-12-16T10:00:00+03:00' }] }), D), true);
});

test('a company-wide entry is offered only where 0231 says the asker may make one, and shares with no team', () => {
  const what = (whatInput(TIMED) as { value: Parameters<typeof makeBody>[2] }).value;
  const wide = makeBody({ decision_id: D, entry_id: ENTRY }, null, what, 'team-1', true, []);
  assert.deepEqual([wide.company, wide.team_id], [true, null]);
  assert.deepEqual([makeBody({ decision_id: D, entry_id: ENTRY }, null, what, 'team-1', false, []).team_id], ['team-1']);
  // The form offers it only where the people read says so, and sends it only then.
  assert.match(SCREEN, /choices\.company \? \(/);
  assert.match(SCREEN, /choices\.company && company/);
  assert.match(COMPANY, /'company', erp\.capability_state_for\('people\.company_calendar', null\) <> 'hidden'/);
  for (const c of ['calendar_entry_company_shares_no_team', 'calendar_entry_company_is_stated']) {
    assert.match(COMPANY, new RegExp(`constraint = '${c}'`));
    for (const lang of ['en', 'ar'] as const) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'x', detail: null, constraint: c, field: null });
      assert.notEqual(m.text, STRINGS[lang].refusal_refused, `${c} (${lang}) has its own words`);
    }
  }
  assert.ok(asKey('cal_company') && asKey('cal_company_hint'));
});

test('each step is offered only to whom 0095 takes it from', () => {
  assert.deepEqual([...stepsOffered(entry(), WRITER)].sort(), ['cancel', 'change', 'invite']);
  assert.deepEqual([...stepsOffered(entry({ invitations: [{ person_id: OTHER, full_name_en: null, full_name_ar: null, answer: 'waiting' }] }), WRITER)].sort(),
    ['cancel', 'change', 'invite', 'uninvite']);
  assert.deepEqual([...stepsOffered(entry({ mine: false, owner_id: OTHER, my_answer: 'waiting' }), WRITER)], ['answer'], 'an invitee answers');
  assert.deepEqual([...stepsOffered(entry({ mine: false, owner_id: OTHER }), WRITER)], [], 'a team member reads it only');
  assert.deepEqual([...stepsOffered(entry({ status: 'cancelled' }), WRITER)], [], 'a cancelled entry takes nothing');
  assert.deepEqual([...stepsOffered(entry(), calendarRights(viewerWith(['people.calendar:read'])))], [], 'read alone takes nothing');
  assert.deepEqual([...stepsOffered(entry(), calendarRights(viewerWith(['people.calendar:read', 'people.calendar:write'], true)))], [],
    'nothing in a preview');
  for (const c of ['calendar_decided_by_its_owner', 'calendar_answered_by_its_invitee']) assert.match(MIGRATION, new RegExp(`constraint = '${c}'`));
  const people = [{ person_id: ME }, { person_id: OTHER }, { person_id: D }];
  assert.deepEqual(invitable(people, entry({ invitations: [{ person_id: OTHER, full_name_en: null, full_name_ar: null, answer: 'waiting' }] }), ME),
    [{ person_id: D }], 'never the owner, never someone already invited');
  assert.equal(optionalReason('  '), null);
  assert.equal(optionalReason('x'.repeat(REASON_MAX + 1)), false);
});

test('the routes are the edge\'s, and the step is the path', async () => {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ status: 'ok', decision_id: D, entry: entry(), entries: [], people: [], teams: [] }), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) });
  await api.myCalendar(OTHER, '2026-12-01', '2027-01-01');
  await api.getCalendarEntry(null, ENTRY);
  await api.calendarPeople(null);
  await api.decideCalendarEntry(ENTRY, { step: 'answer', body: { facility_id: null, decision_id: D, answer: 'accepted' } });
  assert.deepEqual(sent.map((s) => `${s.method} ${s.url.replace('https://edge.test/functions/v1', '')}`), [
    `GET /calendar?facility_id=${OTHER}&from=2026-12-01&to=2027-01-01`,
    `GET /calendar/${ENTRY}`,
    'GET /calendar/people',
    `POST /calendar/${ENTRY}/answer`,
  ]);
  for (const step of ['change', 'invite', 'uninvite', 'answer', 'cancel']) assert.match(EDGE, new RegExp(`'${step}'`), step);
  for (const s of sent) assert.ok(s.body === undefined || !('actor_id' in (s.body as object)) && !('owner_id' in (s.body as object)));
});

test('the calendar\'s pages parse and format both ways, under its own menu entry', () => {
  for (const [hash, route] of [
    ['#calendar', { screen: 'calendar' }],
    ['#calendar/new', { screen: 'calendar_new' }],
    [`#calendar/${ENTRY}`, { screen: 'calendar_entry', entryId: ENTRY }],
  ] as const) {
    assert.deepEqual(parseRoute(hash), route, hash);
    assert.equal(formatRoute(route), hash);
    assert.equal(navIdOf(route), 'calendar');
  }
  assert.equal(parseRoute('#calendar/nope').screen, 'unknown');
  assert.match(APP, /calendarRights\(ctx\.viewer\)\.sees/);
});

test('the month is Riyadh\'s, and no calendar page holds a timer or reads the browser\'s day', () => {
  assert.equal(calendarMonth(new Date('2026-11-30T21:30:00Z')), '2026-12', 'already December in Riyadh');
  for (const source of [SCREEN, LOGIC]) {
    assert.doesNotMatch(source, /setInterval|setTimeout|requestAnimationFrame/);
    assert.doesNotMatch(source, /getDate\(\)|getMonth\(\)|toLocaleDateString/);
  }
});

test('the bell\'s calendar kinds and topic are 0096\'s, each worded in both languages, and open the entry where the person is', () => {
  const kinds = [...BELL.matchAll(/'(calendar_[a-z]+)'/g)].map((m) => m[1]!).filter((k) => k !== 'calendar_decision_id');
  assert.deepEqual([...new Set(kinds)].sort(), [...CALENDAR_NOTIFICATION_KINDS].sort());
  for (const k of CALENDAR_NOTIFICATION_KINDS) {
    for (const lang of ['en', 'ar'] as const) assert.ok(STRINGS[lang][`notif_${k}` as keyof typeof STRINGS.en].includes('{title}'), `${k} ${lang}`);
  }
  assert.match(BELL, new RegExp(`topic in \\(${NOTIFICATION_TOPICS.map((t) => `'${t}'`).join(', ')}\\)`), 'the topics are 0096\'s, in its order');
  const n: Notification = {
    notification_id: D, seq: '9', kind: 'calendar_answered', facility_id: null, facility_code: null, stock_decision_id: null,
    created_at: '2026-12-16T10:00:00Z', read_at: null, items: [], branch_order: null, conversation: null, request: null, approval: null,
    calendar: { entry_id: ENTRY, title: 'Visit', all_day: false, starts_at: null, first_day: null, answer: 'declined' },
  };
  assert.deepEqual(openTarget(n, '01936f00-0000-7000-8000-000000000401', []), { kind: 'here', route: { screen: 'calendar_entry', entryId: ENTRY } });
  assert.deepEqual(kindVars(n, 'ar'), { title: 'Visit', answer: STRINGS.ar.cal_answer_declined });
});

test('every refusal 0095 raises by name is worded in both languages', () => {
  const raised = new Set([...MIGRATION.matchAll(/constraint (?:= ')?([a-z_]+)'?\s+(?:check|unique|primary)?/g)].map((m) => m[1]!)
    .concat([...MIGRATION.matchAll(/constraint = '([a-z_]+)'/g)].map((m) => m[1]!)));
  // A retry's answer, and the keys no route can break.
  const answered = new Set(['calendar_decision_pkey', 'calendar_entry_stamp_is_its_own', 'calendar_invitation_stamp_is_its_entrys']);
  for (const c of raised) {
    if (answered.has(c) || !c.startsWith('calendar') || c.endsWith('_exists') && c !== 'calendar_entry_exists' || c.endsWith('_fkey')
        || c.endsWith('_is_a_person')) continue;
    for (const lang of ['en', 'ar'] as const) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'x', detail: null, constraint: c, field: null });
      assert.notEqual(m.text, STRINGS[lang].refusal_refused, `${c} (${lang}) has its own words`);
    }
  }
  for (const kind of ['made', 'changed', 'invited', 'uninvited', 'answered', 'cancelled']) {
    assert.ok(asKey(`cal_kind_${kind}`), kind);
    assert.match(MIGRATION, new RegExp(`'${kind}'`));
  }
});

test('inviting or taking off sends only the people still offered, since neither moves the entry\'s stamp', () => {
  const step = SCREEN.slice(SCREEN.indexOf('function PeopleStep'), SCREEN.indexOf('function CancelStep'));
  assert.match(step, /const chosen = new Set\(\[\.\.\.picked\]\.filter\(\(id\) => people\.some\(\(p\) => p\.person_id === id\)\)\)/);
  assert.match(step, /people: \[\.\.\.chosen\]/);
  assert.doesNotMatch(step, /people: \[\.\.\.picked\]/);
});
