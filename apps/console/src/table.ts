/**
 * The shared table's logic: sorting, finding, choosing columns and totals (the feature-gap
 * plan's Phase 1, gaps 23 and 26). screens/DataTable.tsx is the thin component around it,
 * and xlsx.ts writes what it shows to an Excel file.
 *
 * Plain TypeScript, so `npm test` exercises it (shell.ts says why).
 *
 * NO FLOAT TOUCHES A FIGURE. A quantity is decimal text as the database answers it, and is
 * compared and summed as BigInt at its own scale; an amount is whole halalas, summed as
 * BigInt. The rule every screen keeps (CLAUDE.md: "An amount crosses the edge as a whole
 * number of minor units"; "no stock screen does arithmetic on a quantity") holds here too:
 * a total is exact, and two quantities that differ in the sixth decimal sort apart.
 *
 * Requirements: RPT-003 · RPT-006 · PRG-014
 */
import { formatDateTime } from './format.ts';
import { formatTotal } from './branch-order-reports.ts';
import type { Lang } from './i18n.ts';
import { normalise } from './screen-search.ts';
import type { StorageLike } from './session.ts';
import type { XlsxCell, XlsxSheet } from './xlsx.ts';

/**
 * What a column holds, which decides how it sorts, totals, shows and exports:
 * text (sorted by the reader's language), a quantity as decimal text, an amount in whole
 * halalas, a whole count, or a moment as ISO text.
 */
export type ColumnKind = 'text' | 'quantity' | 'money' | 'count' | 'moment';

export type CellValue = string | number | bigint | null;

export interface Column<R> {
  /** Unique within the table; also what a hidden column is remembered by. */
  readonly key: string;
  /** The column's heading, already in the reader's language. */
  readonly label: string;
  readonly kind: ColumnKind;
  /** The cell's value: text, decimal text, whole halalas, a count or an ISO moment; null for none. */
  readonly value: (row: R) => CellValue;
  /** Whether the footer sums it. Only a quantity, an amount or a count can be totalled. */
  readonly total?: boolean;
  /** Whether the person may hide it. The column that names a row stays. */
  readonly hideable?: boolean;
  /** Hidden until the person chooses to show it. */
  readonly hiddenByDefault?: boolean;
  /** For an amount: its currency, as 0018 answers it. SAR when not said. */
  readonly currency?: string;
}

// --- decimal text ------------------------------------------------------------

const DECIMAL = /^-?\d+(\.\d+)?$/;

/** Decimal text as an integer at `scale` places: "1.5" at 3 is 1500n. Null if it is not decimal text. */
function scaled(text: string, scale: number): bigint | null {
  const v = text.trim();
  if (!DECIMAL.test(v)) return null;
  const negative = v.startsWith('-');
  const [whole, frac = ''] = (negative ? v.slice(1) : v).split('.');
  const n = BigInt(whole! + frac.padEnd(scale, '0').slice(0, scale));
  return negative ? -n : n;
}

function places(text: string): number {
  const dot = text.indexOf('.');
  return dot === -1 ? 0 : text.length - dot - 1;
}

/** Two quantities compared as decimal text, never as floats: -1, 0 or 1. Text that is not decimal sorts last. */
export function compareDecimal(a: string, b: string): number {
  const scale = Math.max(places(a), places(b));
  const x = scaled(a, scale);
  const y = scaled(b, scale);
  if (x === null || y === null) return x === null ? (y === null ? 0 : 1) : -1;
  return x < y ? -1 : x > y ? 1 : 0;
}

/** The sum of quantities as decimal text, exact, at the widest scale among them, without trailing zeros. */
export function sumDecimal(values: readonly string[]): string {
  const ok = values.filter((v) => DECIMAL.test(v.trim()));
  const scale = ok.reduce((m, v) => Math.max(m, places(v.trim())), 0);
  const total = ok.reduce((sum, v) => sum + (scaled(v, scale) ?? 0n), 0n);
  const negative = total < 0n;
  const digits = String(negative ? -total : total).padStart(scale + 1, '0');
  const whole = digits.slice(0, digits.length - scale);
  const frac = digits.slice(digits.length - scale).replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}${frac === '' ? '' : `.${frac}`}`;
}

/** A quantity without trailing zeros, as factors are shown: "12.500000" reads "12.5". */
export function trimDecimal(text: string): string {
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
}

// --- one cell ----------------------------------------------------------------

function toBigInt(v: CellValue): bigint | null {
  if (v === null) return null;
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number') return Number.isSafeInteger(v) ? BigInt(v) : null;
  return /^-?\d+$/.test(v.trim()) ? BigInt(v.trim()) : null;
}

/** A cell as the screen shows it, in the reader's language. Empty for no value. */
export function cellText<R>(lang: Lang, column: Column<R>, row: R): string {
  const v = column.value(row);
  if (v === null) return '';
  switch (column.kind) {
    case 'quantity': return trimDecimal(String(v));
    case 'money': {
      const minor = toBigInt(v);
      return minor === null ? String(v) : formatTotal(lang, minor, column.currency ?? 'SAR');
    }
    case 'moment': return formatDateTime(lang, String(v));
    default: return String(v);
  }
}

// --- sorting -----------------------------------------------------------------

export interface Sort {
  readonly key: string;
  readonly direction: 'asc' | 'desc';
}

/** The next sort when a heading is pressed: ascending, then descending, then the rows' own order. */
export function nextSort(current: Sort | null, key: string): Sort | null {
  if (current === null || current.key !== key) return { key, direction: 'asc' };
  return current.direction === 'asc' ? { key, direction: 'desc' } : null;
}

/**
 * A sort as the value of the phone's sort list, and back: on a phone the headings are hidden,
 * so the list is how a person sorts there. "" is the rows' own order; a value naming a column
 * not shown, or no direction, reads as that too.
 */
export function sortChoice(sort: Sort | null): string {
  return sort === null ? '' : `${sort.key}:${sort.direction}`;
}

export function parseSortChoice(value: string, shown: readonly { key: string }[]): Sort | null {
  const at = value.lastIndexOf(':');
  if (at <= 0) return null;
  const key = value.slice(0, at);
  const direction = value.slice(at + 1);
  if (direction !== 'asc' && direction !== 'desc') return null;
  return shown.some((c) => c.key === key) ? { key, direction } : null;
}

function compareValues(kind: ColumnKind, a: CellValue, b: CellValue, collator: Intl.Collator): number {
  switch (kind) {
    case 'quantity': return compareDecimal(String(a), String(b));
    case 'money':
    case 'count': {
      const x = toBigInt(a);
      const y = toBigInt(b);
      if (x === null || y === null) return x === null ? (y === null ? 0 : 1) : -1;
      return x < y ? -1 : x > y ? 1 : 0;
    }
    // ISO moments with their offset compare as instants.
    case 'moment': return Date.parse(String(a)) - Date.parse(String(b)) || 0;
    default: return collator.compare(String(a), String(b));
  }
}

/**
 * The rows in `sort`'s order. Stable: rows that compare equal keep the order they came in.
 * An empty cell sorts last whichever way, so reversing never puts blanks on top.
 */
export function sortRows<R>(lang: Lang, rows: readonly R[], columns: readonly Column<R>[], sort: Sort | null): R[] {
  const column = sort === null ? undefined : columns.find((c) => c.key === sort.key);
  if (sort === null || column === undefined) return [...rows];
  const collator = new Intl.Collator(lang === 'ar' ? 'ar' : 'en', { numeric: true, sensitivity: 'base' });
  const sign = sort.direction === 'asc' ? 1 : -1;
  return rows
    .map((row, i) => ({ row, i, v: column.value(row) }))
    .sort((a, b) => {
      if (a.v === null || b.v === null) return a.v === null ? (b.v === null ? a.i - b.i : 1) : -1;
      return sign * compareValues(column.kind, a.v, b.v, collator) || a.i - b.i;
    })
    .map((x) => x.row);
}

// --- finding -----------------------------------------------------------------

/**
 * The rows any of whose shown cells hold every word typed, in either script's folding
 * (screen-search.ts's normalise): case, Arabic diacritics and letter forms aside.
 */
export function findRows<R>(lang: Lang, rows: readonly R[], columns: readonly Column<R>[], query: string): R[] {
  const words = normalise(query).split(' ').filter(Boolean);
  if (words.length === 0) return [...rows];
  return rows.filter((row) => {
    const haystack = columns.map((c) => normalise(cellText(lang, c, row))).join(' \u0000 ');
    return words.every((w) => haystack.includes(w));
  });
}

// --- choosing columns --------------------------------------------------------

/** The columns shown: all but those hidden, and never one that may not be hidden. */
export function shownColumns<R>(columns: readonly Column<R>[], hidden: ReadonlySet<string>): Column<R>[] {
  return columns.filter((c) => !(c.hideable === true && hidden.has(c.key)));
}

/** The columns hidden when nothing has been chosen yet. */
export function defaultHidden<R>(columns: readonly Column<R>[]): Set<string> {
  return new Set(columns.filter((c) => c.hideable === true && c.hiddenByDefault === true).map((c) => c.key));
}

const TABLE_ID = /^[a-z][a-z0-9_.-]{0,63}$/;
const COLUMN_KEY = /^[a-z][a-z0-9_]{0,63}$/;

/**
 * The columns a person has chosen to hide, per table, in this browser. A choice is a
 * layout preference, not a record; storage that is missing or throws keeps the default.
 */
export function columnStore(storage: StorageLike | null, tableId: string) {
  const key = TABLE_ID.test(tableId) ? `erp.console.columns.${tableId}` : null;
  return {
    read(): Set<string> | null {
      if (key === null) return null;
      try {
        const raw = storage?.getItem(key) ?? null;
        if (raw === null) return null;
        const v: unknown = JSON.parse(raw);
        return Array.isArray(v) ? new Set(v.filter((x): x is string => typeof x === 'string' && COLUMN_KEY.test(x))) : null;
      } catch {
        return null;
      }
    },
    write(hidden: ReadonlySet<string>): void {
      if (key === null) return;
      try {
        storage?.setItem(key, JSON.stringify([...hidden].sort()));
      } catch {
        // Kept for this page only.
      }
    },
  };
}

// --- totals ------------------------------------------------------------------

/** The footer's figure for a column, as the screen shows it, or null where it is not totalled. */
export function columnTotal<R>(lang: Lang, column: Column<R>, rows: readonly R[]): string | null {
  if (column.total !== true) return null;
  switch (column.kind) {
    case 'quantity': {
      const values = rows.map((r) => column.value(r)).filter((v): v is string => typeof v === 'string');
      return sumDecimal(values);
    }
    case 'money':
    case 'count': {
      const sum = rows.reduce((s, r) => s + (toBigInt(column.value(r)) ?? 0n), 0n);
      return column.kind === 'money' ? formatTotal(lang, sum, column.currency ?? 'SAR') : String(sum);
    }
    default: return null;
  }
}

/** Whether a table has a footer at all: one column at least is totalled. */
export function hasTotals<R>(columns: readonly Column<R>[]): boolean {
  return columns.some((c) => c.total === true && (c.kind === 'quantity' || c.kind === 'money' || c.kind === 'count'));
}

// --- the Excel file ----------------------------------------------------------

/** One cell as the workbook holds it: figures as numbers, everything else as the text shown. */
function sheetCell<R>(lang: Lang, column: Column<R>, row: R): XlsxCell {
  const v = column.value(row);
  if (v === null) return { t: 'empty' };
  switch (column.kind) {
    case 'quantity': return { t: 'number', v: trimDecimal(String(v)) };
    case 'count': return { t: 'number', v: String(v) };
    case 'money': {
      const minor = toBigInt(v);
      return minor === null ? { t: 'text', v: String(v) } : { t: 'money', minor };
    }
    default: return { t: 'text', v: cellText(lang, column, row) };
  }
}

/**
 * The sheet a table downloads: the columns shown, the rows shown in the order shown, and
 * the totals row when it has one, its first cell saying so unless that column is totalled.
 */
export function tableSheet<R>(lang: Lang, name: string, columns: readonly Column<R>[], rows: readonly R[], totalLabel: string): XlsxSheet {
  let footer: XlsxCell[] | undefined;
  if (hasTotals(columns)) {
    footer = columns.map((c): XlsxCell => {
      if (c.total !== true) return { t: 'empty' };
      if (c.kind === 'quantity') return { t: 'number', v: columnTotal(lang, c, rows) ?? '0' };
      const sum = rows.reduce((s, r) => s + (toBigInt(c.value(r)) ?? 0n), 0n);
      return c.kind === 'money' ? { t: 'money', minor: sum } : { t: 'number', v: String(sum) };
    });
    if (footer[0]?.t === 'empty') footer[0] = { t: 'text', v: totalLabel };
  }
  return {
    name,
    rightToLeft: lang === 'ar',
    header: columns.map((c) => c.label),
    rows: rows.map((row) => columns.map((c) => sheetCell(lang, c, row))),
    ...(footer === undefined ? {} : { footer }),
  };
}

/** The file's name: the table's, with the day it was taken, and nothing a file system refuses. */
export function sheetFileName(base: string, day: string): string {
  const safe = base.replace(/[\\/:*?"<>|\u0000-\u001F]/g, '-').replace(/\s+/g, '-').slice(0, 80) || 'table';
  return `${safe}-${day}.xlsx`;
}

/** Today's calendar day in Riyadh, as 'YYYY-MM-DD', for a file's name: never UTC's day. */
export function riyadhDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
