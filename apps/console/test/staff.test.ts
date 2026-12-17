// The staff list (0321, ADR-0322): the Spicy Meal ERP's Staff page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { StaffRow } from '../src/api.ts';
import { parseCsv } from '../src/csv.ts';
import { failureMessage } from '../src/messages.ts';
import { NAVIGATION, type Viewer } from '../src/navigation.ts';
import { formatRoute, parseRoute } from '../src/route.ts';
import {
  MAX_STAFF_NOTE, MAX_STAFF_ROWS, MAX_STAFF_TEXT, countBy, filterStaff, placeOf, prepareStaffImport, previewStaffImport,
  staffBody, staffHolds, staffImportBody, staffRights,
} from '../src/staff.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261219502100_staff_list.sql');
const SCREEN = read('apps/console/src/screens/Staff.tsx');

const row = (over: Partial<StaffRow>): StaffRow => ({
  person_id: 'p1', employee_number: '1001', full_name_en: 'Sara Ali', full_name_ar: 'سارة علي', status: 'active',
  facility_id: null, facility_code: null, facility_en: null, facility_ar: null,
  job_title: null, department: null, workplace: null, note: null, last_day: null, as_of_decision_id: null, ...over,
});
const viewer = (state: string, perms: string[], preview = false): Viewer =>
  ({ states: new Map([['hr.staff', state as never]]), permissions: new Set(perms), preview });

test('the bounds are 0321\'s, read from the migration', () => {
  assert.match(MIGRATION, new RegExp(`> ${MAX_STAFF_TEXT}\\b`));
  assert.match(MIGRATION, new RegExp(`> ${MAX_STAFF_NOTE}\\b`));
  assert.match(MIGRATION, new RegExp(`between 1 and ${MAX_STAFF_ROWS}\\b`));
});

test('the list is read organisation-wide with read, and changed only with write where it admits new work', () => {
  assert.deepEqual(staffRights(null, viewer('pilot', ['hr.staff:read', 'hr.staff:write'])), { reads: true, sets: true });
  assert.deepEqual(staffRights(null, viewer('pilot', ['hr.staff:read'])), { reads: true, sets: false });
  assert.deepEqual(staffRights('f1', viewer('pilot', ['hr.staff:read', 'hr.staff:write'])), { reads: false, sets: false }, 'never at a facility');
  assert.deepEqual(staffRights(null, viewer('hidden', ['hr.staff:read', 'hr.staff:write'])), { reads: false, sets: false });
  assert.deepEqual(staffRights(null, viewer('pilot', ['hr.staff:read', 'hr.staff:write'], true)), { reads: true, sets: false }, 'a preview changes nothing');
  const entry = NAVIGATION.flatMap((g) => g.items).find((i) => i.id === 'staff')!;
  assert.equal(entry.planned, undefined, 'built, so no longer Soon');
  assert.equal(entry.capability, 'hr.staff');
  assert.equal(formatRoute(parseRoute('#staff')), '#staff');
});

test('a filter keeps by status, job, department and place, and a search finds a number or either name', () => {
  const rows = [
    row({ person_id: 'a', employee_number: '1001', job_title: 'Cashier', department: 'Sales', facility_id: 'f1', facility_en: 'Olaya', facility_ar: 'العليا' }),
    row({ person_id: 'b', employee_number: '1002', full_name_en: 'Omar', full_name_ar: 'عمر', job_title: 'Driver', workplace: 'Warehouse' }),
    row({ person_id: 'c', employee_number: '1003', full_name_en: 'Huda', full_name_ar: 'هدى', status: 'terminated', job_title: 'Cashier' }),
  ];
  const f = { search: '', status: 'active' as const, job: '', department: '', place: '' };
  assert.deepEqual(filterStaff('en', rows, f).map((r) => r.person_id), ['a', 'b']);
  assert.deepEqual(filterStaff('en', rows, { ...f, status: 'left' }).map((r) => r.person_id), ['c']);
  assert.deepEqual(filterStaff('en', rows, { ...f, status: 'all', job: 'Cashier' }).map((r) => r.person_id), ['a', 'c']);
  assert.deepEqual(filterStaff('en', rows, { ...f, place: 'Warehouse' }).map((r) => r.person_id), ['b']);
  assert.deepEqual(filterStaff('en', rows, { ...f, search: 'عمر' }).map((r) => r.person_id), ['b']);
  assert.deepEqual(filterStaff('en', rows, { ...f, search: 'sara' }).map((r) => r.person_id), ['a']);
  assert.equal(placeOf('ar', rows[0]!), 'العليا', 'a facility before a workplace typed');
  assert.deepEqual(countBy(rows, (r) => r.job_title), [{ name: 'Cashier', n: 1 }, { name: 'Driver', n: 1 }], 'only the active counted');
});

test('a set is built once: trimmed, blank as null, bounded by code point, against the stamp the list read', () => {
  const r = row({ as_of_decision_id: 'd0' });
  const ok = staffBody('d1', r, { job: ' Cashier ', department: '', workplace: '', note: '', lastDay: '' });
  assert.deepEqual(ok, { ok: true, body: { decision_id: 'd1', job_title: 'Cashier', department: null, workplace: null, note: null, last_day: null, expected_decision_id: 'd0' } });
  assert.deepEqual(staffBody('d1', r, { job: 'ع'.repeat(MAX_STAFF_TEXT), department: '', workplace: '', note: '', lastDay: '' }).ok, true, 'Arabic counted by code point');
  assert.deepEqual(staffBody('d1', r, { job: 'x'.repeat(MAX_STAFF_TEXT + 1), department: '', workplace: '', note: '', lastDay: '' }), { ok: false, problem: 'too_long' });
  assert.deepEqual(staffBody('d1', r, { job: '', department: '', workplace: '', note: 'x'.repeat(MAX_STAFF_NOTE + 1), lastDay: '' }), { ok: false, problem: 'note_too_long' });
  assert.deepEqual(staffBody('d1', r, { job: '', department: '', workplace: '', note: '', lastDay: '31/12' }), { ok: false, problem: 'last_day' });
  assert.equal(staffHolds([row({ as_of_decision_id: 'd1' })], 'd1'), true);
  assert.equal(staffHolds([row({ as_of_decision_id: 'd0' })], 'd1'), false);
});

test('a file is read as its text, previewed against the list, and refused before sending for an unknown or doubled number', () => {
  const prepared = prepareStaffImport(parseCsv('employee_number,job_title,department,name\n1001,Cashier,,Sara\n1002,,Kitchen,\n9999,Cook,,\n1001,Chef,,\n'));
  assert.equal(prepared.ok, true);
  if (!prepared.ok) return;
  const list = [row({ person_id: 'a', employee_number: '1001', job_title: 'Cashier' }), row({ person_id: 'b', employee_number: '1002' })];
  const p = previewStaffImport(prepared.rows, list);
  assert.equal(p.unchanged, 1, 'a blank cell keeps what is there, so 1001 already says so');
  assert.deepEqual(p.changes.map((c) => [c.line, c.fields]), [[3, [{ field: 'department', from: null, to: 'Kitchen' }]]]);
  assert.deepEqual(p.unknown, [{ line: 4, number: '9999' }]);
  assert.deepEqual(p.twice, [{ line: 5, number: '1001' }]);
  const body = staffImportBody('i1', ' staff.csv ', prepared.rows.slice(0, 1));
  assert.deepEqual(body, { import_id: 'i1', file_name: 'staff.csv', rows: [{ line: 2, employee_number: '1001', job_title: 'Cashier', department: null, workplace: null, note: null }] });
  assert.match(SCREEN, /disabled=\{[^}]*refused/, 'Import is held while a line would be refused');
});

test('a refused file names each failing line in the reader\'s language', () => {
  const m = failureMessage('ar', { ok: false, field: null, 
    http: 422, status: 'invalid', constraint: 'staff_import_refused', message: 'staff import refused',
    detail: 'line 4: there is no employee 9999\nline 5: employee 1001 is listed twice\nline 6: a note is at most 500 characters',
  } as never);
  assert.deepEqual(m.lines, ['السطر 4: لا يوجد موظف برقم 9999.', 'السطر 5: الموظف 1001 مذكور مرتين.', 'السطر 6: الملاحظة 500 حرف على الأكثر.']);
  for (const c of MIGRATION.matchAll(/constraint = '(staff_[a-z_]+)'/g)) {
    if (c[1]!.endsWith('_pkey') || c[1] === 'staff_profile_is_kept') continue;
    const msg = failureMessage('en', { ok: false, field: null,  http: 422, status: 'invalid', constraint: c[1]!, message: 'x', detail: null } as never);
    assert.notEqual(msg.text, failureMessage('en', { ok: false, field: null,  http: 422, status: 'invalid', constraint: 'nothing_known', message: 'x', detail: null } as never).text, `${c[1]} is worded`);
  }
});

test('a stamp that moved is never said to be saved', () => {
  const screen = readFileSync(new URL('apps/console/src/screens/Staff.tsx', root), 'utf8');
  assert.match(screen, /outcome === 'stale' \? t\(lang, 'rule_staff_stale'\)/);
  assert.match(screen, /outcome === 'checked' \? null/);
});
