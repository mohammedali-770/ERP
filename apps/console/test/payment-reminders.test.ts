// Payment reminders (0307, ADR-0307) and the payables calendar file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { PayablesCalendarLine, PaymentReminderRow } from '../src/api.ts';
import {
  byStage, foldLine, icsStamp, icsText, MAX_MARKS, payablesIcs, REMINDER_STAGES, reminderCounts, reminderHref, unseenMarks,
} from '../src/payment-reminders.ts';
import { asKey } from '../src/i18n.ts';

const migration = readFileSync(new URL('../../../supabase/migrations/20261219500700_payment_reminders.sql', import.meta.url), 'utf8');
const screen = readFileSync(new URL('../src/screens/PaymentsDashboard.tsx', import.meta.url), 'utf8');

const row = (over: Partial<PaymentReminderRow> = {}): PaymentReminderRow => ({
  subject: 'request', subject_id: '01936f00-0000-7000-8000-000000000001', stage: 'd7', due_on: '2026-12-22', days: 5,
  amount_minor: 1000, supplier_id: 's', supplier_code: 'SUP-1', supplier_name_en: 'One', supplier_name_ar: 'واحد',
  invoice_number: 'INV-1', recurring_title: null, request_state: 'approved', seen: false, ...over,
});

test('the stages and the most marked at once are 0307\'s, each worded in both languages', () => {
  const checked = /stage in \(([^)]*)\)/.exec(migration)![1]!.match(/'(\w+)'/g)!.map((s) => s.slice(1, -1));
  assert.deepEqual([...REMINDER_STAGES].sort(), [...checked].sort());
  assert.match(migration, new RegExp(`not between 1 and ${MAX_MARKS}`));
  for (const stage of REMINDER_STAGES) assert.notEqual(asKey(`rem_stage_${stage}`), null, stage);
});

test('a reminder opens its request, or the invoice still to request', () => {
  assert.equal(reminderHref(row()), '#payment_requests/01936f00-0000-7000-8000-000000000001');
  assert.equal(reminderHref(row({ subject: 'invoice' })), '#supplier_invoices/01936f00-0000-7000-8000-000000000001');
});

test('Mark all read names the unseen ones listed, by subject and stage, and nothing for none', () => {
  const rows = [row({ subject_id: 'a', stage: 'overdue' }), row({ subject_id: 'b', seen: true }), row({ subject_id: 'c', stage: 'd0' })];
  assert.deepEqual(unseenMarks(rows), [{ subject_id: 'a', stage: 'overdue' }, { subject_id: 'c', stage: 'd0' }]);
  assert.deepEqual(unseenMarks([row({ seen: true })]), []);
  assert.equal(unseenMarks(Array.from({ length: 450 }, (_, i) => row({ subject_id: String(i) }))).length, MAX_MARKS);
  assert.deepEqual(reminderCounts(rows), { unseen: 2, overdue: 1 });
  assert.deepEqual(byStage(rows).map((g) => g.stage), ['overdue', 'd0', 'd7']);
});

test('the reminders page holds no timer and marks only on the person\'s doing', () => {
  const page = screen.slice(screen.indexOf('export function PaymentReminders'));
  assert.doesNotMatch(page, /setInterval|setTimeout/);
  assert.match(page, /onClick=\{\(\) => void mark\(unseenMarks\(rows\)\)\}/);
  assert.match(page, /if \(items\.length === 0\) return;/);
});

const line = (over: Partial<PayablesCalendarLine> = {}): PayablesCalendarLine => ({
  due_on: '2026-12-31', line_kind: 'request', supplier_id: 's', supplier_code: 'SUP-1', supplier_name_en: 'One',
  supplier_name_ar: 'واحد', currency: 'SAR', amount_minor: 1000, supplier_invoice_id: null, invoice_number: 'INV-1',
  payment_request_id: 'r1', request_state: 'approved', recurring_payment_id: null, recurring_title: null, overdue: false,
  ...over,
} as PayablesCalendarLine);

test('the calendar file is one all-day event a line, with alarms 7, 3 and 1 day before and on the day', () => {
  const ics = payablesIcs([line(), line({ line_kind: 'recurring', payment_request_id: null, recurring_payment_id: 'rp', due_on: '2027-01-01' })],
    (l) => `${l.supplier_code}, ${l.invoice_number ?? 'rent'}; due`, '20261217T090000Z');
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.doesNotMatch(ics.replace(/\r\n/g, ''), /\n/, 'every line ends CRLF');
  assert.match(ics, /UID:request-r1-20261231@erp\.first-taste\r\nDTSTAMP:20261217T090000Z\r\nDTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101\r\n/);
  assert.match(ics, /DTSTART;VALUE=DATE:20270101\r\nDTEND;VALUE=DATE:20270102/, 'a year turns over');
  assert.match(ics, /SUMMARY:SUP-1\\, INV-1\\; due/, 'text escaped');
  assert.deepEqual([...ics.matchAll(/TRIGGER:(\S+)/g)].slice(0, 4).map((m) => m[1]), ['-P6DT15H', '-P2DT15H', '-PT15H', 'PT9H']);
  assert.equal(ics.match(/BEGIN:VEVENT/g)!.length, 2);
});

test('a long line folds at 75 octets, never inside an Arabic character', () => {
  const folded = foldLine(`SUMMARY:${'دفعة '.repeat(30)}`);
  const parts = folded.split('\r\n');
  assert.ok(parts.length > 1);
  for (const p of parts) assert.ok(new TextEncoder().encode(p).length <= 75, p);
  assert.equal(parts.map((p, i) => (i === 0 ? p : p.slice(1))).join(''), `SUMMARY:${'دفعة '.repeat(30)}`);
  assert.equal(icsText('a\\b\nc'), 'a\\\\b\\nc');
  assert.equal(icsStamp(new Date('2026-12-17T09:05:07.123Z')), '20261217T090507Z');
});
