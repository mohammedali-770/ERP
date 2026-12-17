/**
 * The staff list (0321, ADR-0322): the Spicy Meal ERP's staff screens on our people. Each
 * employee's job, department, workplace, note and last day; the company's file imported with a
 * preview first; and every change kept.
 *
 * THIS IS NOT A CONTROL. erp.set_staff_profile() and erp.import_staff_profiles() ask write on
 * hr.staff, check the stamp and refuse a number nobody has. This file only offers what those will
 * take, builds what is sent, previews a file against the list read, and sorts what is shown.
 *
 * Plain TypeScript, so the Node tests drive it.
 */
import type { ImportStaffInput, SetStaffProfileInput, StaffRow } from './api.ts';
import type { CsvRecord, Prepared } from './csv.ts';
import { prepareRows } from './csv.ts';
import { holds, stateOf, type Viewer } from './navigation.ts';
import { localName, type Key, type Lang } from './i18n.ts';
import { textField, toCsv } from './branch-order-reports.ts';

export const STAFF = 'hr.staff';

/** 0321's bounds. */
export const MAX_STAFF_TEXT = 80;
export const MAX_STAFF_NOTE = 500;
export const MAX_STAFF_ROWS = 2000;

export interface StaffRights {
  /** Reads the list: read, organisation-wide, where the capability is not hidden. */
  readonly reads: boolean;
  /** Sets details and imports: write, where the capability admits new work, outside a preview. */
  readonly sets: boolean;
}

export function staffRights(facilityId: string | null, viewer: Viewer): StaffRights {
  const state = stateOf(viewer, STAFF);
  const shown = facilityId === null && state !== 'hidden';
  const open = shown && !viewer.preview && (state === 'enabled' || state === 'pilot');
  return { reads: shown && holds(viewer, STAFF, 'read'), sets: open && holds(viewer, STAFF, 'write') };
}

/** Where someone works, as his list shows it: their facility, else the workplace typed, else nothing. */
export function placeOf(lang: Lang, r: StaffRow): string | null {
  if (r.facility_id !== null) return localName(lang, { name_en: r.facility_en ?? '', name_ar: r.facility_ar ?? '' });
  return r.workplace;
}

export type StaffStatusFilter = 'active' | 'left' | 'all';

export interface StaffFilter {
  readonly search: string;
  readonly status: StaffStatusFilter;
  readonly job: string;
  readonly department: string;
  readonly place: string;
}

/** The rows the filters keep, by number. A search finds a number or either name, any case. */
export function filterStaff(lang: Lang, rows: readonly StaffRow[], f: StaffFilter): StaffRow[] {
  const q = f.search.trim().toLowerCase();
  return rows.filter((r) => {
    if (f.status === 'active' && r.status !== 'active') return false;
    if (f.status === 'left' && r.status === 'active') return false;
    if (f.job !== '' && r.job_title !== f.job) return false;
    if (f.department !== '' && r.department !== f.department) return false;
    if (f.place !== '' && placeOf(lang, r) !== f.place) return false;
    if (q === '') return true;
    return r.employee_number.toLowerCase().includes(q) || r.full_name_en.toLowerCase().includes(q) || r.full_name_ar.includes(q);
  });
}

/** The choices each filter offers: the values the list holds, sorted, none blank. */
export function staffOptions(lang: Lang, rows: readonly StaffRow[]): { jobs: string[]; departments: string[]; places: string[] } {
  const sorted = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => x !== null && x !== ''))].sort((a, b) => a.localeCompare(b));
  return {
    jobs: sorted(rows.map((r) => r.job_title)),
    departments: sorted(rows.map((r) => r.department)),
    places: sorted(rows.map((r) => placeOf(lang, r))),
  };
}

/** Active people counted by a field, most first: his summary by department, job and place. */
export function countBy(rows: readonly StaffRow[], key: (r: StaffRow) => string | null): { name: string; n: number }[] {
  const m = new Map<string, number>();
  for (const r of rows) {
    if (r.status !== 'active') continue;
    const k = key(r) ?? '';
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}

export interface StaffDraft {
  readonly job: string;
  readonly department: string;
  readonly workplace: string;
  readonly note: string;
  readonly lastDay: string;
}

export type StaffProblem = 'too_long' | 'note_too_long' | 'last_day';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const codePoints = (s: string) => [...s].length;

/** The request, built once: each detail trimmed, blank sent as `null`, the stamp the list read. */
export function staffBody(decisionId: string, row: StaffRow, d: StaffDraft):
    { ok: true; body: SetStaffProfileInput } | { ok: false; problem: StaffProblem } {
  const t = (s: string) => {
    const v = s.trim();
    return v === '' ? null : v;
  };
  const job = t(d.job);
  const department = t(d.department);
  const workplace = t(d.workplace);
  const note = t(d.note);
  for (const v of [job, department, workplace]) if (v !== null && codePoints(v) > MAX_STAFF_TEXT) return { ok: false, problem: 'too_long' };
  if (note !== null && codePoints(note) > MAX_STAFF_NOTE) return { ok: false, problem: 'note_too_long' };
  const lastDay = d.lastDay.trim() === '' ? null : d.lastDay.trim();
  if (lastDay !== null && !DAY.test(lastDay)) return { ok: false, problem: 'last_day' };
  return {
    ok: true,
    body: {
      decision_id: decisionId, job_title: job, department, workplace, note, last_day: lastDay,
      expected_decision_id: row.as_of_decision_id,
    },
  };
}

/** Did the list read after a lost set hold it? */
export function staffHolds(seen: unknown, decisionId: string): boolean {
  const rows = seen as readonly StaffRow[] | null;
  return rows !== null && rows.some((r) => r.as_of_decision_id === decisionId);
}

/** The columns a staff file may name. Names are read past: people are named on the People page. */
export const STAFF_COLUMNS = ['employee_number', 'job_title', 'department', 'workplace', 'note', 'name', 'name_en', 'name_ar'] as const;
export const STAFF_REQUIRED = ['employee_number'] as const;
const DETAILS = ['job_title', 'department', 'workplace', 'note'] as const;

/** The rows erp.import_staff_profiles() takes: each cell as the text in the file, with its line. */
export function prepareStaffImport(records: readonly CsvRecord[]): Prepared {
  return prepareRows(records, STAFF_COLUMNS, STAFF_REQUIRED, (value, line) => {
    const row: Record<string, string | null> = { line: String(line), employee_number: value('employee_number') ?? '' };
    for (const c of DETAILS) row[c] = value(c);
    return { row };
  }, MAX_STAFF_ROWS);
}

/** The request, built once. A blank cell is `null`: 0321 keeps what is there. */
export function staffImportBody(importId: string, fileName: string,
                                rows: readonly Readonly<Record<string, string | null>>[]): ImportStaffInput {
  return {
    import_id: importId,
    file_name: fileName.trim().slice(0, 255) || 'staff.csv',
    rows: rows.map((r) => ({
      line: Number(r['line']),
      employee_number: r['employee_number'] ?? '',
      job_title: r['job_title'] ?? null,
      department: r['department'] ?? null,
      workplace: r['workplace'] ?? null,
      note: r['note'] ?? null,
    })),
  };
}

export interface PreviewChange {
  readonly line: number;
  readonly row: StaffRow;
  readonly fields: readonly { readonly field: typeof DETAILS[number]; readonly from: string | null; readonly to: string }[];
}

export interface StaffPreview {
  readonly changes: readonly PreviewChange[];
  readonly unchanged: number;
  /** Lines whose number nobody has: the database will refuse the file for them. */
  readonly unknown: readonly { readonly line: number; readonly number: string }[];
  readonly twice: readonly { readonly line: number; readonly number: string }[];
}

/** What the file would change, set against the list read: his preview, before anything is saved. */
export function previewStaffImport(rows: readonly Readonly<Record<string, string | null>>[], list: readonly StaffRow[]): StaffPreview {
  const byNumber = new Map(list.map((r) => [r.employee_number, r]));
  const changes: PreviewChange[] = [];
  const unknown: { line: number; number: string }[] = [];
  const twice: { line: number; number: string }[] = [];
  const seen = new Set<string>();
  let unchanged = 0;
  for (const r of rows) {
    const line = Number(r['line']);
    const number = (r['employee_number'] ?? '').trim();
    if (seen.has(number)) {
      twice.push({ line, number });
      continue;
    }
    seen.add(number);
    const person = byNumber.get(number);
    if (person === undefined) {
      unknown.push({ line, number });
      continue;
    }
    const fields = DETAILS.flatMap((field) => {
      const to = (r[field] ?? '').trim();
      return to !== '' && to !== person[field] ? [{ field, from: person[field], to }] : [];
    });
    if (fields.length === 0) unchanged += 1;
    else changes.push({ line, row: person, fields });
  }
  return { changes, unchanged, unknown, twice };
}

/** The list as shown, as CSV: number, names, status, job, department, place, last day. */
export function staffCsv(lang: Lang, head: readonly string[], rows: readonly StaffRow[], status: (r: StaffRow) => string): string {
  return toCsv([
    head.map(textField),
    ...rows.map((r) => [
      textField(r.employee_number), textField(r.full_name_en), textField(r.full_name_ar), textField(status(r)),
      textField(r.job_title ?? ''), textField(r.department ?? ''), textField(placeOf(lang, r) ?? ''), r.last_day ?? '',
    ]),
  ]);
}

/** 0321's failing-line reasons, each read back into the reader's language (messages.ts). */
export const STAFF_LINE_REASONS: ReadonlyArray<{ readonly re: RegExp; readonly key: Key; readonly vars: readonly string[] }> = [
  { re: /^employee (.+) is listed twice$/, key: 'staff_preview_twice', vars: ['number'] },
  { re: /^there is no employee (.+)$/, key: 'staff_preview_unknown', vars: ['number'] },
  { re: /^a (?:job|department|workplace) is at most 80 characters$/, key: 'staff_line_too_long', vars: [] },
  { re: /^a note is at most 500 characters$/, key: 'staff_line_note_too_long', vars: [] },
];
