import type { GlAccountRow, GlExportLineRow } from './api.ts';
import { riyals, shiftMonth, textField, toCsv } from './branch-order-reports.ts';
import { aboutKeys, MAX_GL_PERIOD_DAYS } from './general-ledger.ts';
import { latinDigits } from './format.ts';
import { t, type Key, type Lang } from './i18n.ts';

/**
 * The auditor export (the Spicy Meal merge plan, Phase F5c; ADR-0321): every line the books hold
 * for a period, and the chart, as CSV files an auditor opens in a spreadsheet. His ERP's "export
 * all lines". Money is written from BigInt, never a float; nothing is added up here but the totals
 * that say the file balances.
 */

const MONTH = /^(\d{4})-(\d{2})$/;

export type ExportPeriodInput =
  | { readonly ok: true; readonly from: string; readonly to: string }
  | { readonly ok: false; readonly problem: 'month' | 'reversed' | 'too_long' };

/** The months from `first` to `last`, both counted, sent as the first day and the day after the last. */
export function exportPeriod(firstRaw: string, lastRaw: string): ExportPeriodInput {
  const first = latinDigits(firstRaw).trim();
  const last = latinDigits(lastRaw).trim();
  const a = MONTH.exec(first);
  const b = MONTH.exec(last);
  if (a === null || b === null || Number(a[2]) < 1 || Number(a[2]) > 12 || Number(b[2]) < 1 || Number(b[2]) > 12) {
    return { ok: false, problem: 'month' };
  }
  if (last < first) return { ok: false, problem: 'reversed' };
  const from = `${first}-01`;
  const to = `${shiftMonth(last, 1)}-01`;
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (days > MAX_GL_PERIOD_DAYS) return { ok: false, problem: 'too_long' };
  return { ok: true, from, to };
}

/** What a line books, in the reader's language, as the general ledger page words it. */
export function lineWhat(lang: Lang, l: Pick<GlExportLineRow, 'about' | 'reverses_kind' | 'source_kind'>): string {
  const about = aboutKeys(l);
  if (about.key === null) return l.about;
  if (about.key === 'gl_about_reversal') {
    return t(lang, 'gl_about_reversal', { what: about.reverses === null ? (l.reverses_kind ?? '') : t(lang, about.reverses as Key) });
  }
  return t(lang, about.key as Key);
}

export interface ExportTotals {
  readonly entries: number;
  readonly lines: number;
  readonly debit: bigint;
  readonly credit: bigint;
}

/** How many entries and lines, and the debits and credits, in BigInt: equal when the file balances. */
export function exportTotals(lines: readonly GlExportLineRow[]): ExportTotals {
  let debit = 0n;
  let credit = 0n;
  const entries = new Set<string>();
  for (const l of lines) {
    entries.add(l.entry_id);
    const v = BigInt(l.amount_minor);
    if (v > 0n) debit += v;
    else credit -= v;
  }
  return { entries: entries.size, lines: lines.length, debit, credit };
}

/** Every line, one row each, in the order the books keep them, then the totals. */
export function linesCsv(lang: Lang, lines: readonly GlExportLineRow[]): string {
  const head = [
    'ax_col_entry', 'ax_col_date', 'ax_col_what', 'ax_col_reference', 'ax_col_line', 'ax_col_account_code',
    'ax_col_account', 'ax_col_type', 'ax_col_debit', 'ax_col_credit', 'ax_col_facility', 'ax_col_branch',
    'ax_col_supplier', 'ax_col_cost_centre', 'ax_col_entry_id',
  ] as const;
  const rows: string[][] = [head.map((k) => textField(t(lang, k)))];
  for (const l of lines) {
    const v = BigInt(l.amount_minor);
    rows.push([
      String(l.entry_seq),
      l.entry_date,
      textField(lineWhat(lang, l)),
      textField(l.reference ?? ''),
      String(l.line_no),
      textField(l.account_code),
      textField(lang === 'ar' ? l.account_ar : l.account_en),
      textField(t(lang, `coa_type_${l.account_type}` as Key)),
      v > 0n ? riyals(v) : '',
      v < 0n ? riyals(-v) : '',
      textField(l.facility_code ?? ''),
      textField(l.branch_code ?? ''),
      textField(l.supplier_code ?? ''),
      textField(l.cost_centre_code ?? ''),
      l.entry_id,
    ]);
  }
  const totals = exportTotals(lines);
  rows.push(['', '', textField(t(lang, 'ax_total')), '', '', '', '', '', riyals(totals.debit), riyals(totals.credit), '', '', '', '', '']);
  return toCsv(rows);
}

/** The chart as it stands, one row per account, in code order. */
export function chartCsv(lang: Lang, accounts: readonly GlAccountRow[]): string {
  const rows: string[][] = [
    ['ax_col_account_code', 'ax_col_name_en', 'ax_col_name_ar', 'ax_col_type', 'ax_col_group', 'ax_col_key', 'ax_col_active']
      .map((k) => textField(t(lang, k as Key))),
  ];
  for (const a of [...accounts].sort((x, y) => x.code.localeCompare(y.code))) {
    rows.push([
      textField(a.code),
      textField(a.name_en),
      textField(a.name_ar),
      textField(t(lang, `coa_type_${a.account_type}` as Key)),
      textField(t(lang, `coa_group_${a.statement_group}` as Key)),
      textField(a.sys_key ?? ''),
      t(lang, a.active ? 'ax_yes' : 'ax_no'),
    ]);
  }
  return toCsv(rows);
}

/** A file name that says what and when: books-lines-2026-01-to-2026-03.csv. */
export function exportFileName(kind: 'lines' | 'chart', first: string, last: string): string {
  return kind === 'chart' ? 'chart-of-accounts.csv' : `books-lines-${first}-to-${last}.csv`;
}
