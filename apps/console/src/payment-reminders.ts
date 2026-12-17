/**
 * Payment reminders (0307, ADR-0307) and the payables calendar as a calendar file.
 *
 * The Spicy Meal ERP reminds 7, 3 and 1 day before a payment falls due, on the day and when
 * overdue, inside the system only. The database works the stage out when asked and keeps each
 * reader's own marks; this file only words, links and counts what it answered, and writes the
 * calendar file a person may add to their own calendar. Nothing is sent anywhere.
 */
import type { PayablesCalendarLine, PaymentReminderRow, PaymentReminderStage } from './api.ts';

/** 0307's stages, nearest first. */
export const REMINDER_STAGES: readonly PaymentReminderStage[] = ['overdue', 'd0', 'd1', 'd3', 'd7'];

/** 0307's most marked at once. */
export const MAX_MARKS = 400;

/** What a reminder opens: its request, or the invoice still to request. */
export function reminderHref(r: Pick<PaymentReminderRow, 'subject' | 'subject_id'>): string {
  return r.subject === 'request' ? `#payment_requests/${r.subject_id}` : `#supplier_invoices/${r.subject_id}`;
}

/** The marks for the reminders listed and not yet seen, at most 0307's 400; none for none. */
export function unseenMarks(rows: readonly PaymentReminderRow[]): { subject_id: string; stage: PaymentReminderStage }[] {
  return rows.filter((r) => !r.seen).slice(0, MAX_MARKS).map((r) => ({ subject_id: r.subject_id, stage: r.stage }));
}

/** How many are unseen, and how many of those overdue. */
export function reminderCounts(rows: readonly PaymentReminderRow[]): { unseen: number; overdue: number } {
  let unseen = 0;
  let overdue = 0;
  for (const r of rows) {
    if (r.seen) continue;
    unseen += 1;
    if (r.stage === 'overdue') overdue += 1;
  }
  return { unseen, overdue };
}

/** The rows grouped by stage, nearest first, each group kept in the database's order. */
export function byStage(rows: readonly PaymentReminderRow[]): { stage: PaymentReminderStage; rows: PaymentReminderRow[] }[] {
  return REMINDER_STAGES.map((stage) => ({ stage, rows: rows.filter((r) => r.stage === stage) }))
    .filter((g) => g.rows.length > 0);
}

// --- the calendar file (RFC 5545) ----------------------------------------------------------

/** Text as RFC 5545 §3.3.11 escapes it. */
export function icsText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** A content line folded at 75 octets, never inside a character (§3.1). */
export function foldLine(line: string): string {
  const bytes = new TextEncoder();
  const out: string[] = [];
  let current = '';
  let size = 0;
  for (const ch of line) {
    const n = bytes.encode(ch).length;
    const limit = out.length === 0 ? 75 : 74;
    if (size + n > limit) {
      out.push(current);
      current = '';
      size = 0;
    }
    current += ch;
    size += n;
  }
  out.push(current);
  return out.join('\r\n ');
}

function compact(day: string): string {
  return day.replace(/-/g, '');
}

function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * The payables calendar as an .ics file: one all-day event a line, with alarms at 9 in the
 * morning 7, 3 and 1 day before and on the day, as the Spicy Meal ERP reminds. `summary` words
 * a line in the reader's language; `stamp` is when the file was written, as UTC 'YYYYMMDDTHHMMSSZ'.
 * The same line always has the same UID, so a calendar given the file again updates it.
 */
export function payablesIcs(lines: readonly PayablesCalendarLine[], summary: (l: PayablesCalendarLine) => string,
                            stamp: string): string {
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//First Taste//ERP payables//EN', 'CALSCALE:GREGORIAN',
               'METHOD:PUBLISH'];
  for (const l of lines) {
    const id = l.payment_request_id ?? l.supplier_invoice_id ?? l.recurring_payment_id ?? '';
    out.push('BEGIN:VEVENT', `UID:${l.line_kind}-${id}-${compact(l.due_on)}@erp.first-taste`, `DTSTAMP:${stamp}`,
             `DTSTART;VALUE=DATE:${compact(l.due_on)}`, `DTEND;VALUE=DATE:${compact(nextDay(l.due_on))}`,
             `SUMMARY:${icsText(summary(l))}`, 'TRANSP:TRANSPARENT');
    for (const trigger of ['-P6DT15H', '-P2DT15H', '-PT15H', 'PT9H']) {
      out.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(summary(l))}`, `TRIGGER:${trigger}`, 'END:VALARM');
    }
    out.push('END:VEVENT');
  }
  out.push('END:VCALENDAR');
  return out.map(foldLine).join('\r\n') + '\r\n';
}

/** A moment as an .ics UTC stamp. */
export function icsStamp(at: Date): string {
  return at.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}
