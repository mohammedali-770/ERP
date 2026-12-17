// Scheduling facts, workplaces, rules and the facts check (0322, ADR-0323).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { SchedulingPerson, SchedulingPlace, SchedulingRules } from '../src/api.ts';
import { t, type Key } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION, type Viewer } from '../src/navigation.ts';
import { formatRoute, parseRoute } from '../src/route.ts';
import {
  DAYS, factsHold, factsSummary, findingText, MAX_COVERS, MAX_PREFERRED, NEED_ROLES, NEED_SHIFTS, personBody, personDraft, placeBody,
  placeDraft, placeName, ROLES, RULE_CHOICES, RULE_NUMBERS, RULE_TEXTS, RULE_TIMES, rulesBody, rulesDraft, schedulingRights, SHIFTS,
} from '../src/scheduling.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261219502200_scheduling_facts.sql');
const EDGE = read('supabase/functions/_shared/staff.ts');
const SCREEN = read('apps/console/src/screens/Scheduling.tsx');

const list = (xs: readonly string[]) => `array[${xs.map((x) => `'${x}'`).join(', ')}]`;
const edgeList = (name: string) => {
  const m = new RegExp(`export const ${name} = \\[([^\\]]*)\\]`).exec(EDGE);
  assert.ok(m, `${name} is in the edge`);
  return [...m[1]!.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
};

const person = (over: Partial<SchedulingPerson> = {}): SchedulingPerson => ({
  person_id: 'p1', employee_number: '1001', full_name_en: 'Sara Ali', full_name_ar: 'سارة علي', status: 'active', home_ref: null,
  job_title: null, scheduling: null, status_note: null, roles: [], shifts: [], daily_hours: null, day_off: null, cannot_days: [],
  relief: null, preferred: [], covers: [], note: null, checked: false, checked_at: null, as_of_decision_id: null, ...over,
} as SchedulingPerson);
const place = (over: Partial<SchedulingPlace> = {}): SchedulingPlace => ({
  place_ref: 'f:f1', facility_code: 'B01', label_en: 'Olaya', label_ar: 'العليا', is_facility: true, facility_type: 'branch',
  active_staff: 3, shift_pattern: null, day_start: null, day_end: null, eve_start: null, eve_end: null, hours: {}, needs: {}, busy: {},
  support_rank: null, note: null, as_of_decision_id: null, ...over,
});
const rules = (over: Partial<SchedulingRules> = {}): SchedulingRules => ({
  off_per_week: null, no_off_days: [], min_rest_hours: null, max_days_in_row: null, day_before_off: null, fair_day: null,
  double_shift: null, kitchen_as_cashier: null, day_start: null, day_end: null, eve_start: null, eve_end: null, full_start: null,
  full_end: null, cover_order: null, ramadan: null, other: null, as_of_decision_id: null, ...over,
});
const viewer = (state: string, perms: string[], preview = false): Viewer =>
  ({ states: new Map([['hr.scheduling', state as never]]), permissions: new Set(perms), preview });

test('the words and bounds are 0322\'s, read from the migration', () => {
  assert.ok(MIGRATION.includes(`roles <@ ${list(ROLES)}`));
  assert.ok(MIGRATION.includes(`shifts <@ ${list(SHIFTS)}`));
  assert.ok(MIGRATION.includes(`cannot_days <@ ${list(DAYS)}`));
  assert.match(MIGRATION, /status_note is null or length\(status_note\) between 1 and 300/);
  assert.match(MIGRATION, /note is null or length\(note\) between 1 and 1000/);
  for (const k of RULE_TEXTS) assert.ok(MIGRATION.includes(`${k} is null or length(${k}) between 1 and 3000`), k);
  for (const [k, [min, max]] of Object.entries(RULE_NUMBERS)) assert.ok(MIGRATION.includes(`${k} between ${min} and ${max}`), k);
  for (const [k, words] of Object.entries(RULE_CHOICES)) assert.ok(MIGRATION.includes(`${k} in (${words.map((w) => `'${w}'`).join(', ')})`), k);
  assert.match(MIGRATION, /support_rank between 1 and 99/);
  assert.ok(MIGRATION.includes(`${MAX_PREFERRED}`) && MIGRATION.includes(`${MAX_COVERS}`));
  for (const r of NEED_ROLES) assert.ok((ROLES as readonly string[]).includes(r));
  assert.deepEqual([...NEED_SHIFTS], ['day', 'eve']);
});

test('the console states exactly the fields the edge carries on', () => {
  const b = personBody('d1', person(), personDraft(person()));
  assert.ok(b.ok);
  assert.deepEqual(Object.keys(b.body.facts).sort(), edgeList('PERSON_FACTS').sort());
  const p = placeBody('d2', place(), placeDraft(place()));
  assert.ok(p.ok);
  assert.deepEqual(Object.keys(p.body.facts).sort(), edgeList('PLACE_FACTS').sort());
  const d = rulesDraft(rules());
  const r = rulesBody('d3', rules(), d.fields, d.noOffDays);
  assert.ok(r.ok);
  assert.deepEqual(Object.keys(r.body.facts).sort(), edgeList('RULE_FACTS').sort());
});

test('scheduling is read organisation-wide with read, and changed only with write where it admits new work', () => {
  assert.deepEqual(schedulingRights(null, viewer('pilot', ['hr.scheduling:read', 'hr.scheduling:write'])), { reads: true, sets: true });
  assert.deepEqual(schedulingRights(null, viewer('pilot', ['hr.scheduling:read'])), { reads: true, sets: false });
  assert.deepEqual(schedulingRights('f1', viewer('pilot', ['hr.scheduling:read', 'hr.scheduling:write'])), { reads: false, sets: false });
  assert.deepEqual(schedulingRights(null, viewer('hidden', ['hr.scheduling:read', 'hr.scheduling:write'])), { reads: false, sets: false });
  assert.deepEqual(schedulingRights(null, viewer('pilot', ['hr.scheduling:read', 'hr.scheduling:write'], true)), { reads: true, sets: false });
  const entry = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'scheduling')!;
  assert.equal(entry.planned, undefined, 'built, so no longer Soon');
  assert.equal(entry.capability, 'hr.scheduling');
  assert.equal(formatRoute(parseRoute('#scheduling')), '#scheduling');
});

test('a person\'s facts are sent whole, sets in their known order, blanks as null, against the stamp read', () => {
  const p = person({ as_of_decision_id: 'old' });
  const d = { ...personDraft(p), scheduling: 'scheduled', roles: ['kitchen', 'cashier'], shifts: ['full', 'day'], dailyHours: '8.5',
    dayOff: 'fri', cannotDays: ['sat', 'sun'], relief: 'yes', preferred: ['f:f1'], statusNote: '  ', note: ' hi ', checked: true };
  const b = personBody('d1', p, d);
  assert.ok(b.ok);
  assert.equal(b.body.expected_decision_id, 'old');
  assert.deepEqual(b.body.facts, {
    scheduling: 'scheduled', status_note: null, roles: ['cashier', 'kitchen'], shifts: ['day', 'full'], daily_hours: 8.5,
    day_off: 'fri', cannot_days: ['sun', 'sat'], relief: 'yes', preferred: ['f:f1'], covers: [], note: 'hi', checked: true,
  });
  for (const h of ['0', '25', '8.25', 'eight']) assert.deepEqual(personBody('d', p, { ...d, dailyHours: h }), { ok: false, problem: 'hours' }, h);
  assert.deepEqual(personBody('d', p, { ...d, statusNote: 'x'.repeat(301) }), { ok: false, problem: 'status_note' });
  assert.ok(personBody('d', p, { ...d, statusNote: 'ع'.repeat(300) }).ok, 'counted in characters, not bytes');
  assert.deepEqual(personBody('d', p, { ...d, note: 'x'.repeat(1001) }), { ok: false, problem: 'note' });
  assert.deepEqual(personBody('d', p, { ...d, preferred: ['a', 'b', 'c', 'd', 'e', 'f'] }), { ok: false, problem: 'too_many_preferred' });
  assert.equal(personDraft(person({ daily_hours: '8.0' })).dailyHours, '8');
});

test('a workplace\'s shifts, hours, needs, busy days and support priority are checked before sending', () => {
  const p = place({ as_of_decision_id: 's1' });
  const d = { ...placeDraft(p), shiftPattern: 'two', dayStart: '08:00', dayEnd: '16:00', eveStart: '16:00', eveEnd: '00:00',
    hours: { ...placeDraft(p).hours, fri: { open: '', close: '', closed: true }, sat: { open: '10:00', close: '23:30', closed: false } },
    needs: { ...placeDraft(p).needs, cashier_day: '2' }, busy: { ...placeDraft(p).busy, thu: '1' }, supportRank: '3' };
  const b = placeBody('d2', p, d);
  assert.ok(b.ok);
  assert.equal(b.body.expected_decision_id, 's1');
  assert.deepEqual(b.body.facts, {
    shift_pattern: 'two', day_start: '08:00', day_end: '16:00', eve_start: '16:00', eve_end: '00:00',
    hours: { fri: { closed: true }, sat: { open: '10:00', close: '23:30' } }, needs: { cashier_day: 2 }, busy: { thu: 1 },
    support_rank: 3, note: null,
  });
  assert.deepEqual(placeBody('d', p, { ...d, dayStart: '8:00' }), { ok: false, problem: 'time' });
  assert.deepEqual(placeBody('d', p, { ...d, dayEnd: '' }), { ok: false, problem: 'shift_pair' });
  assert.deepEqual(placeBody('d', p, { ...d, hours: { ...d.hours, sun: { open: '09:00', close: '', closed: false } } }), { ok: false, problem: 'hours_pair' });
  assert.deepEqual(placeBody('d', p, { ...d, needs: { ...d.needs, kitchen_eve: '41' } }), { ok: false, problem: 'need' });
  assert.deepEqual(placeBody('d', p, { ...d, busy: { ...d.busy, sun: '8' } }), { ok: false, problem: 'busy' });
  assert.deepEqual(placeBody('d', p, { ...d, supportRank: '0' }), { ok: false, problem: 'rank' });
  assert.deepEqual(placeBody('d', p, { ...d, note: 'x'.repeat(1001) }), { ok: false, problem: 'note' });
  const back = placeDraft(place({ hours: { fri: { closed: true }, sat: { open: '10:00', close: '23:30' } }, needs: { cashier_day: 2 } }));
  assert.equal(back.hours['fri']!.closed, true);
  assert.equal(back.hours['sat']!.open, '10:00');
  assert.equal(back.needs['cashier_day'], '2');
  assert.equal(back.needs['driver_eve'], '');
});

test('the rules are sent whole, each refusal naming its field', () => {
  const r = rules({ as_of_decision_id: 'r1', off_per_week: 1, double_shift: 'same', no_off_days: ['fri'] });
  const d = rulesDraft(r);
  assert.equal(d.fields['off_per_week'], '1');
  assert.equal(d.fields['double_shift'], 'same');
  const b = rulesBody('d3', r, { ...d.fields, day_start: '08:00', ramadan: '  ' }, ['fri', 'thu']);
  assert.ok(b.ok);
  assert.equal(b.body.expected_decision_id, 'r1');
  assert.equal(b.body.facts['off_per_week'], 1);
  assert.deepEqual(b.body.facts['no_off_days'], ['thu', 'fri']);
  assert.equal(b.body.facts['double_shift'], 'same');
  assert.equal(b.body.facts['fair_day'], null);
  assert.equal(b.body.facts['day_start'], '08:00');
  assert.equal(b.body.facts['ramadan'], null);
  assert.deepEqual(rulesBody('d', r, { ...d.fields, off_per_week: '8' }, []), { ok: false, problem: 'number', field: 'off_per_week' });
  assert.deepEqual(rulesBody('d', r, { ...d.fields, max_days_in_row: '0' }, []), { ok: false, problem: 'number', field: 'max_days_in_row' });
  assert.deepEqual(rulesBody('d', r, { ...d.fields, full_end: '24:00' }, []), { ok: false, problem: 'time', field: 'full_end' });
  assert.deepEqual(rulesBody('d', r, { ...d.fields, other: 'x'.repeat(3001) }, []), { ok: false, problem: 'text', field: 'other' });
});

test('a lost write is known by its own id, and the summary counts only the active', () => {
  assert.equal(factsHold([{ as_of_decision_id: 'a' }, { as_of_decision_id: 'b' }], 'b'), true);
  assert.equal(factsHold([{ as_of_decision_id: 'a' }], 'b'), false);
  assert.equal(factsHold({ as_of_decision_id: 'b' }, 'b'), true);
  assert.equal(factsHold(null, 'b'), false);
  const people = [
    person({ as_of_decision_id: 'x', checked: true, scheduling: 'scheduled' }),
    person({ person_id: 'p2', as_of_decision_id: 'y', scheduling: 'office' }),
    person({ person_id: 'p3' }),
    person({ person_id: 'p4', status: 'terminated', as_of_decision_id: 'z', checked: true, scheduling: 'scheduled' }),
  ];
  assert.deepEqual(factsSummary(people), { active: 3, recorded: 2, confirmed: 1, scheduled: 1 });
});

test('a place is named as listed, a workplace not listed by its own name', () => {
  const places = [place(), place({ place_ref: 'w:Call centre', facility_code: null, label_en: 'Call centre', label_ar: 'مركز الاتصال', is_facility: false })];
  assert.equal(placeName('ar', places, 'f:f1'), 'العليا');
  assert.equal(placeName('en', places, 'w:call centre'), 'Call centre', 'matched in any case');
  assert.equal(placeName('en', places, 'w:Bakery'), 'Bakery');
  assert.equal(placeName('en', places, null), null);
});

test('every finding the check gives is worded in both languages, with its details', () => {
  const kinds = [...new Set([...MIGRATION.matchAll(/^--\s{3}([a-z_]+)\s{2,}/gm)].map((m) => m[1]!))]
    .filter((k) => MIGRATION.includes(`'${k}'`));
  for (const k of ['missing', 'off_on_blocked_day', 'off_also_cannot', 'day_at_evening_place', 'support_no_places', 'relief_no_places',
    'place_missing', 'same_support_rank']) {
    assert.ok(kinds.includes(k) || MIGRATION.includes(`'${k}'`), `${k} is 0322's`);
    for (const lang of ['en', 'ar'] as const) assert.notEqual(t(lang, `sch_finding_${k}` as Key), `sch_finding_${k}`, `${lang} ${k}`);
  }
  const places = [place()];
  const f = { person_id: 'p1', employee_number: '1001', full_name_en: 'Sara Ali', full_name_ar: 'سارة علي', place_ref: 'f:f1' };
  assert.equal(findingText('en', { ...f, kind: 'missing', detail: ['roles', 'daily_hours'] }, places),
    'Sara Ali (1001) is on the schedule without: jobs, daily hours.');
  assert.match(findingText('ar', { ...f, kind: 'off_on_blocked_day', detail: ['fri'] }, places), /سارة علي/);
  assert.match(findingText('en', { ...f, kind: 'day_at_evening_place', detail: ['day'] }, places), /Olaya/);
  assert.match(findingText('en', { ...f, person_id: null, kind: 'same_support_rank', detail: ['f:f1', 'w:Bakery'] }, places), /Olaya, Bakery/);
  for (const x of ['roles', 'shifts', 'day_off', 'place', 'daily_hours', 'shift_pattern', 'hours', 'needs']) {
    assert.ok(MIGRATION.includes(`'${x}'`), `${x} is a detail 0322 gives`);
    for (const lang of ['en', 'ar'] as const) assert.notEqual(t(lang, `sch_field_${x}` as Key), `sch_field_${x}`);
  }
});

test('every word the page builds from a key is worded in both languages', () => {
  const keys: string[] = [];
  for (const d of DAYS) keys.push(`sch_day_${d}`);
  for (const r of ROLES) keys.push(`sch_role_${r}`);
  for (const s of SHIFTS) keys.push(`sch_shift_${s}`);
  for (const s of ['scheduled', 'office', 'leave']) keys.push(`sch_scheduling_${s}`);
  for (const s of ['no', 'yes', 'only']) keys.push(`sch_relief_${s}`);
  for (const s of ['two', 'evening']) keys.push(`sch_pattern_${s}`);
  for (const s of NEED_SHIFTS) keys.push(`sch_need_shift_${s}`);
  for (const p of ['hours', 'status_note', 'note', 'too_many_preferred', 'time', 'shift_pair', 'hours_pair', 'need', 'busy', 'rank',
    'rule_number', 'rule_time', 'rule_text']) keys.push(`sch_problem_${p}`);
  for (const k of [...Object.keys(RULE_NUMBERS), ...Object.keys(RULE_CHOICES), ...RULE_TIMES, ...RULE_TEXTS]) keys.push(`sch_rule_${k}`);
  for (const [k, words] of Object.entries(RULE_CHOICES)) for (const w of words) keys.push(`sch_choice_${k}_${w}`);
  for (const x of ['people', 'places', 'rules', 'check']) keys.push(`sch_tab_${x}`);
  for (const k of keys) for (const lang of ['en', 'ar'] as const) assert.notEqual(t(lang, k as Key), k, `${lang} ${k}`);
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout/, 'no timer of its own');
});

test('every 0322 refusal is worded, never the database\'s own words', () => {
  const none = failureMessage('en', { ok: false, field: null, http: 422, status: 'invalid', constraint: 'nothing_known', message: 'x', detail: null } as never).text;
  for (const c of ['staff_facts_shape', 'workplace_facts_shape', 'scheduling_rules_shape', 'scheduling_place_unknown',
    'staff_facts_stale', 'workplace_facts_stale', 'scheduling_rules_stale']) {
    assert.ok(MIGRATION.includes(`'${c}'`), `${c} is 0322's`);
    for (const lang of ['en', 'ar'] as const) {
      const m = failureMessage(lang, { ok: false, field: null, http: 422, status: 'invalid', constraint: c, message: 'x', detail: null } as never);
      assert.notEqual(m.text, lang === 'en' ? none : '', `${lang} ${c}`);
      assert.doesNotMatch(m.text, /^x$/);
    }
  }
});

test('a tab switched away keeps its form, and a write in flight or in doubt, mounted', () => {
  for (const tab of ['people', 'places', 'rules', 'check']) assert.match(SCREEN, new RegExp(`role="tabpanel" hidden=\\{tab !== '${tab}'\\}`), tab);
  assert.doesNotMatch(SCREEN, /\{tab === '(people|places|rules|check)' \?/, 'no tab is rendered only while chosen');
  assert.doesNotMatch(SCREEN, /setTab\(x\); setOpen/, 'choosing a tab closes no form');
  assert.match(SCREEN, /outcome === 'stale' \? t\(lang, 'rule_sch_stale'\)/, 'a stamp that moved is never said to be saved');
});
