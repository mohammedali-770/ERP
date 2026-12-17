/**
 * The branch-order report screens' logic (module 12, step 3), kept out of .tsx so
 * test/branch-order-reports.test.ts can read it.
 *
 * WHERE A REPORT IS READ FROM (ADR-0035 R3). A warehouse or a factory reads the orders it
 * supplied; organisation-wide reads every one. A branch and an office are no place to read
 * a report from: 0027 refuses them (branch_order_report_scope), so nothing is offered there.
 *
 * A PERIOD IS TWO CALENDAR DAYS AS TEXT, 'YYYY-MM-DD': the first day, and the day after the
 * last, which is what the edge takes. A day is never a JavaScript Date, which is a moment.
 * All the arithmetic below is done on UTC calendar dates, where a day is always 24 hours
 * long; "this month" alone is read off a clock, in Riyadh, the time zone every facility
 * keeps (0019) and the one transfer prices are entered in. How long a period may be is
 * 0027's: the check here is a courtesy that says so before asking.
 *
 * A QUANTITY STAYS DECIMAL TEXT, AND AN AMOUNT WHOLE HALALAS. Totals are added in BigInt,
 * riyals are written from BigInt, and no figure passes through a float on its way to the
 * screen or into a file.
 *
 * THE DOWNLOAD IS WHAT IS SHOWN (R4): the same rows, the same period, the same branch,
 * in the reader's language, amounts in riyals to two decimals, UTF-8 with a byte-order
 * mark so Excel opens the Arabic as Arabic. A name that starts like a formula is written
 * with a leading apostrophe, so a spreadsheet shows it rather than runs it.
 *
 * Requirements: RPT-001 · RPT-003 · INV-016 · IAM-003 · PRG-014
 */
import type { BranchOrderSummaryRow, BranchOrderTotalRow, BranchScoreRow, BranchScorecardRow, ViewerFacility, ViewerUnit } from './api.ts';
import { latinDigits } from './format.ts';
import { localName, t, type Lang } from './i18n.ts';
import { unitName } from './items.ts';
import { formatQuantity } from './stock.ts';

/** The capability: read only, held organisation-wide and at a supplying facility (R3). */
export const BRANCH_ORDER_REPORTS = 'ordering.branch_order_reports';

/** 0027's longest period, in days (branch_order_report_period). */
export const MAX_PERIOD_DAYS = 366;

/** The time zone "this month" is read in: every facility's (0019), and the one prices are entered in. */
export const REPORT_TIME_ZONE = 'Asia/Riyadh';

// --- where -------------------------------------------------------------------

export type ReportPlace =
  | { readonly kind: 'org'; readonly facilityId: null }
  | { readonly kind: 'supplier'; readonly facilityId: string; readonly facility: ViewerFacility }
  | { readonly kind: 'none' };

/** A warehouse or a factory, or the organisation; never a branch, an office, or a facility not in the session. */
export function reportPlace(facilityId: string | null, facility: ViewerFacility | undefined): ReportPlace {
  if (facilityId === null) return { kind: 'org', facilityId: null };
  if (facility === undefined) return { kind: 'none' };
  if (facility.facility_type === 'warehouse' || facility.facility_type === 'factory') return { kind: 'supplier', facilityId, facility };
  return { kind: 'none' };
}


// --- days --------------------------------------------------------------------

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH = /^(\d{4})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/** The UTC midnight a calendar day names, or null for one off the calendar, such as 2026-02-30. */
function utcOf(day: string): number | null {
  const m = DAY.exec(day);
  if (m === null) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const at = Date.UTC(y, mo - 1, d);
  const check = new Date(at);
  if (y < 1 || check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return at;
}

function dayOf(utc: number): string {
  const d = new Date(utc);
  return `${String(d.getUTCFullYear()).padStart(4, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/** A calendar day as the edge's own check takes it. */
export function isDay(s: string): boolean {
  return utcOf(s) !== null;
}

/** `day` moved by `n` calendar days. */
export function addDays(day: string, n: number): string {
  const at = utcOf(day);
  if (at === null) throw new Error(`not a day: ${day}`);
  return dayOf(at + n * MS_PER_DAY);
}

/** Days from `from` up to, not including, `to`. */
export function daysBetween(from: string, to: string): number {
  const a = utcOf(from);
  const b = utcOf(to);
  if (a === null || b === null) throw new Error(`not a day: ${from} or ${to}`);
  return Math.round((b - a) / MS_PER_DAY);
}

/** The month a moment falls in, read in `timeZone`: 'YYYY-MM'. */
export function monthOf(now: Date, timeZone: string = REPORT_TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')!.value;
  const month = parts.find((p) => p.type === 'month')!.value;
  return `${year}-${month}`;
}

/** A month moved by `n` months. */
export function shiftMonth(month: string, n: number): string {
  const m = MONTH.exec(month);
  if (m === null) throw new Error(`not a month: ${month}`);
  const index = Number(m[1]) * 12 + (Number(m[2]) - 1) + n;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** A period as the edge takes it: the first day, and the day after the last. */
export interface Period {
  readonly from: string;
  readonly to: string;
}

export type PeriodProblem = 'month' | 'first' | 'last' | 'order' | 'too_long';
export type PeriodInput = { readonly ok: true; readonly period: Period } | { readonly ok: false; readonly problem: PeriodProblem };

/** A whole month, 'YYYY-MM' as <input type=month> gives it: its first day to the first of the next. */
export function monthPeriod(raw: string): PeriodInput {
  const month = latinDigits(raw).trim();
  const m = MONTH.exec(month);
  if (m === null || Number(m[1]) < 1 || Number(m[2]) < 1 || Number(m[2]) > 12) return { ok: false, problem: 'month' };
  return { ok: true, period: { from: `${month}-01`, to: `${shiftMonth(month, 1)}-01` } };
}

/**
 * The days from `first` to `last`, both counted, as a person picks them. Sent as the first
 * day and the day after the last. A half-typed date is refused, never read as "since ever"
 * or "until now"; so is a last day before the first, and a period longer than 0027 reads.
 */
export function rangePeriod(rawFirst: string, rawLast: string): PeriodInput {
  const first = latinDigits(rawFirst).trim();
  const last = latinDigits(rawLast).trim();
  if (!isDay(first)) return { ok: false, problem: 'first' };
  if (!isDay(last)) return { ok: false, problem: 'last' };
  if (daysBetween(first, last) < 0) return { ok: false, problem: 'order' };
  const to = addDays(last, 1);
  if (daysBetween(first, to) > MAX_PERIOD_DAYS) return { ok: false, problem: 'too_long' };
  return { ok: true, period: { from: first, to } };
}

/** The last day a period counts, as a person reads it. */
export function lastDay(period: Period): string {
  return addDays(period.to, -1);
}

// --- amounts -----------------------------------------------------------------

/** Whole halalas as riyals to two decimals, from BigInt: 23750 → "237.50". No grouping, as a file wants it. */
export function riyals(minor: number | bigint): string {
  const v = BigInt(minor);
  const negative = v < 0n;
  const abs = negative ? -v : v;
  return `${negative ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/** The sum of the rows' values, in BigInt: no total is a float. */
export function totalMinor(rows: readonly { readonly value_minor: number }[]): bigint {
  return rows.reduce((sum, r) => sum + BigInt(r.value_minor), 0n);
}

/** A total as the screen shows it, grouped, with the currency in the reader's language, as formatMinor's. */
export function formatTotal(lang: Lang, minor: bigint, currency: string): string {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const grouped = new Intl.NumberFormat('en-GB', { useGrouping: true }).format(abs / 100n);
  const amount = `${negative ? '-' : ''}${grouped}.${String(abs % 100n).padStart(2, '0')}`;
  const unit = lang === 'ar' ? (currency === 'SAR' ? 'ر.س' : currency) : currency;
  return lang === 'ar' ? `${amount} ${unit}` : `${unit} ${amount}`;
}

/** Whether any line counted was priced at nothing: the total then says less than it seems to. */
export function unpricedLines(rows: readonly BranchOrderTotalRow[]): number {
  return rows.reduce((n, r) => n + r.unpriced_line_count, 0);
}

/**
 * The unpriced lines among what is shown: in the item view, the branch chosen, if any; in the
 * branch view, every branch, as its table shows them. A branch chosen in the item view is not
 * the branch view's filter, and must not hide another branch's unpriced lines (found in review).
 */
export function unpricedShown(totals: readonly BranchOrderTotalRow[], view: 'items' | 'branches', branchId: string | null): number {
  return unpricedLines(view === 'items' && branchId !== null ? totals.filter((r) => r.branch_id === branchId) : totals);
}

/** The currency the rows are in: 0027 answers one, SAR. */
export function currencyOf(rows: readonly { readonly currency: string }[]): string {
  return rows[0]?.currency ?? 'SAR';
}

// --- the file ----------------------------------------------------------------

/** One field: quoted where a delimiter, a quote or a line break would split it. */
function field(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** Text a person typed somewhere, such as a name: never read by a spreadsheet as a formula. */
export function textField(v: string): string {
  return field(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
}

/** The rows as CSV: a byte-order mark first, so Excel reads UTF-8, and CRLF, as RFC 4180 says. */
export function toCsv(rows: readonly (readonly string[])[]): string {
  return `﻿${rows.map((r) => r.join(',')).join('\r\n')}\r\n`;
}

const branchName = (lang: Lang, r: { branch_name_en: string; branch_name_ar: string }) =>
  localName(lang, { name_en: r.branch_name_en, name_ar: r.branch_name_ar });
const supplierName = (lang: Lang, r: { supplier_name_en: string; supplier_name_ar: string }) =>
  localName(lang, { name_en: r.supplier_name_en, name_ar: r.supplier_name_ar });
const itemName = (lang: Lang, r: { item_name_en: string; item_name_ar: string }) =>
  localName(lang, { name_en: r.item_name_en, name_ar: r.item_name_ar });

/** The summary as shown: one row per branch, supplier, item and pack, then the total. */
export function summaryCsv(lang: Lang, units: readonly ViewerUnit[], rows: readonly BranchOrderSummaryRow[]): string {
  const header = [
    'bor_branch_code', 'bor_branch', 'bor_supplier_code', 'bor_supplier', 'bor_item_code', 'bor_item', 'bor_pack', 'bor_factor',
    'bor_orders', 'bor_received', 'bor_received_base', 'bor_base_unit', 'bor_value',
  ] as const;
  const body = rows.map((r) => [
    textField(r.branch_code), textField(branchName(lang, r)), textField(r.supplier_code), textField(supplierName(lang, r)),
    textField(r.item_code), textField(itemName(lang, r)), textField(unitName(lang, units, r.unit_key)), formatQuantity(r.factor),
    String(r.order_count), formatQuantity(r.received_quantity), formatQuantity(r.received_base_quantity),
    textField(unitName(lang, units, r.base_unit_key)), riyals(r.value_minor),
  ]);
  const total = ['', textField(t(lang, 'bor_total')), '', '', '', '', '', '', '', '', '', '', riyals(totalMinor(rows))];
  return toCsv([header.map((k) => textField(t(lang, k, { currency: currencyOf(rows) }))), ...body, total]);
}

/** The branches' totals as shown, then the total of them all. */
export function totalsCsv(lang: Lang, rows: readonly BranchOrderTotalRow[]): string {
  const header = ['bor_branch_code', 'bor_branch', 'bor_orders', 'bor_lines', 'bor_unpriced_lines', 'bor_value'] as const;
  const body = rows.map((r) => [
    textField(r.branch_code), textField(branchName(lang, r)), String(r.order_count), String(r.line_count),
    String(r.unpriced_line_count), riyals(r.value_minor),
  ]);
  const sum = (k: 'order_count' | 'line_count' | 'unpriced_line_count') => String(rows.reduce((n, r) => n + r[k], 0));
  const total = ['', textField(t(lang, 'bor_total')), sum('order_count'), sum('line_count'), sum('unpriced_line_count'),
    riyals(totalMinor(rows))];
  return toCsv([header.map((k) => textField(t(lang, k, { currency: currencyOf(rows) }))), ...body, total]);
}

// --- the scorecard (0077) -------------------------------------------------------

/** The scorecard's money columns, each its own figure: never added into one score (W3-G). */
export const SCORE_MONEY = ['written_off_minor', 'unexplained_minor', 'shortfall_minor'] as const;
export type ScoreMoney = typeof SCORE_MONEY[number];

/** One money column summed over every branch, in BigInt. */
export function scoreTotal(rows: readonly BranchScorecardRow[], key: ScoreMoney): bigint {
  return rows.reduce((sum, r) => sum + BigInt(r[key]), 0n);
}

/** Items counted at nothing on any branch's row: a figure then says less than it seems to. */
export function unpricedItems(rows: readonly BranchScorecardRow[]): number {
  return rows.reduce((n, r) => n + r.unpriced_items, 0);
}

const scoreName = (lang: Lang, r: BranchScorecardRow) => localName(lang, r);

/** The scorecard as shown: one row per branch, then the totals of each column. */
export function scorecardCsv(lang: Lang, rows: readonly BranchScorecardRow[]): string {
  const header = [
    'bor_branch_code', 'bor_branch', 'score_days_closed', 'score_closing_counts', 'score_written_off', 'score_unexplained',
    'score_shortfall', 'score_unpriced_items',
  ] as const;
  const body = rows.map((r) => [
    textField(r.code), textField(scoreName(lang, r)), String(r.days_closed), String(r.closing_counts),
    riyals(r.written_off_minor), riyals(r.unexplained_minor), riyals(r.shortfall_minor), String(r.unpriced_items),
  ]);
  const sum = (k: 'days_closed' | 'closing_counts' | 'unpriced_items') => String(rows.reduce((n, r) => n + r[k], 0));
  const total = ['', textField(t(lang, 'bor_total')), sum('days_closed'), sum('closing_counts'),
    ...SCORE_MONEY.map((k) => riyals(scoreTotal(rows, k))), sum('unpriced_items')];
  return toCsv([header.map((k) => textField(t(lang, k, { currency: currencyOf(rows) }))), ...body, total]);
}

// --- the 100-point score (0310) ----------------------------------------------------

/** The average of the branches scored, rounded half up in whole points; null where none was. */
export function averageScore(rows: readonly BranchScoreRow[]): number | null {
  const scored = rows.filter((r) => r.score !== null);
  if (scored.length === 0) return null;
  const sum = scored.reduce((n, r) => n + BigInt(r.score!), 0n);
  const n = BigInt(scored.length);
  return Number((sum * 2n + n) / (2n * n));
}

/** Waste as a share of received, from tenths of a percent: 25 → "2.5%"; null → null. */
export function wastePercent(permille: number | null): string | null {
  if (permille === null) return null;
  const sign = permille < 0 ? '-' : '';
  const a = Math.abs(permille);
  return `${sign}${Math.floor(a / 10)}.${a % 10}%`;
}

/** Highest score first, those not scored last, then by code: his page's order. */
export function rankScores(rows: readonly BranchScoreRow[]): readonly BranchScoreRow[] {
  return [...rows].sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}

/** The file's name: what it is, where it was read from, and the days it counts, both included. */
export function reportFileName(kind: 'items' | 'branches' | 'scorecard', place: ReportPlace, period: Period, branchCode: string | null = null): string {
  const where = place.kind === 'supplier' ? place.facility.code : 'all';
  const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_');
  const branch = branchCode === null ? '' : `_${safe(branchCode)}`;
  return `branch-orders-${kind}_${safe(where)}${branch}_${period.from}_${lastDay(period)}.csv`;
}
