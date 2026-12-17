/**
 * The bank statement (0319, ADR-0320), the Spicy Meal ERP's bank page: a file the bank gave, read
 * here into the rows erp.import_bank_statement() takes, and its lines matched by a person to the
 * payments already marked paid.
 *
 * READING THE FILE is his: a bank's CSV names its columns its own way, so each is chosen (and
 * guessed from the header); an amount is read by its digits, its decimal mark worked out once for
 * the whole file, so "1.250" is never guessed; a day is read day first unless the file shows month
 * first. What this file cannot read it names by its line, and nothing is sent. Whether a day is in
 * the future, in a closed month, or a line is already held, is 0319's, which names every line too.
 *
 * Plain TypeScript, so the Node tests drive it.
 */
import type { CsvRecord } from './csv.ts';
import type { Key } from './i18n.ts';

/** The columns a statement may give, in the order the mapping lists them. */
export const BANK_FIELDS = ['date', 'description', 'debit', 'credit', 'amount', 'reference', 'beneficiary', 'balance'] as const;
export type BankField = (typeof BANK_FIELDS)[number];
/** Which column holds each field, by its place in the header; null for none. */
export type BankMapping = Readonly<Record<BankField, number | null>>;
/** Money out and in in two columns, or one signed amount (minus is money out). */
export type AmountLayout = 'separate' | 'signed';
export type DateOrder = 'DMY' | 'MDY';

/** 0319's bounds. */
export const MAX_BANK_ROWS = 3000;
export const MAX_BANK_DESCRIPTION = 500;
export const MAX_BANK_REFERENCE = 120;
export const MAX_BANK_BENEFICIARY = 200;
export const MAX_BANK_REASON = 300;

const DIGITS: Readonly<Record<string, string>> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9', '٫': '.', '٬': ',',
};
/** Arabic and Persian digits and marks as Latin ones, trimmed. */
export const western = (v: string): string => v.replace(/[٠-٩۰-۹٫٬]/g, (c) => DIGITS[c]!).trim();

export type Amount =
  | { readonly minor: number; readonly negative: boolean }
  | { readonly error: 'empty' | 'invalid' | 'decimals' | 'ambiguous' };

/**
 * "1,234.50", "(1,234.50)", "-1234.5", "1.234,50", "SAR 1 234.50 DR" as whole halalas. One mark
 * with exactly three digits after it ("1.250") is read only where the file's mark says which.
 */
export function parseAmount(raw: string, mark: '.' | ',' | null): Amount {
  let s = western(raw);
  if (s === '') return { error: 'empty' };
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (/\bDR\b/i.test(s)) negative = true;
  s = s.replace(/[A-Za-z\u0600-\u06ff\ufdfc\s'’]/g, '');
  if (/^[-−–]/.test(s) || /[-−–]$/.test(s)) {
    negative = true;
    s = s.replace(/^[-−–]|[-−–]$/g, '');
  }
  s = s.replace(/^\+/, '');
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return { error: 'invalid' };
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  const one = /^\d+([.,])\d{3}$/.exec(s);
  if (one && mark === null) return { error: 'ambiguous' };
  let dec = -1;
  if (one) dec = one[1] === mark ? s.indexOf(mark) : -1;
  else if (lastDot >= 0 && lastComma >= 0) dec = Math.max(lastDot, lastComma);
  else if (lastDot >= 0) dec = s.indexOf('.') !== lastDot ? -1 : lastDot;
  else if (lastComma >= 0) dec = s.indexOf(',') !== lastComma || s.length - lastComma - 1 === 3 ? -1 : lastComma;
  const whole = (dec < 0 ? s : s.slice(0, dec)).replace(/[.,]/g, '') || '0';
  let frac = dec < 0 ? '' : s.slice(dec + 1);
  if (/[.,]/.test(frac)) return { error: 'invalid' };
  frac = frac.replace(/0+$/, '');
  if (frac.length > 2) return { error: 'decimals' };
  if (whole.length > 11) return { error: 'invalid' };
  return { minor: Number(whole) * 100 + Number((frac + '00').slice(0, 2)), negative };
}

/** The file's decimal mark: the one seen before the last one or two digits of its amounts; null when none or both. */
export function decimalMark(values: readonly string[]): '.' | ',' | null {
  const seen = new Set<string>();
  for (const v of values) {
    const m = /([.,])\d{1,2}$/.exec(western(v).replace(/[^\d.,]/g, ''));
    if (m) seen.add(m[1]!);
  }
  return seen.size === 1 ? ([...seen][0] as '.' | ',') : null;
}

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
  january: 1, february: 2, march: 3, april: 4, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  'يناير': 1, 'فبراير': 2, 'مارس': 3, 'ابريل': 4, 'أبريل': 4, 'مايو': 5, 'يونيو': 6, 'يوليو': 7, 'اغسطس': 8, 'أغسطس': 8,
  'سبتمبر': 9, 'اكتوبر': 10, 'أكتوبر': 10, 'نوفمبر': 11, 'ديسمبر': 12,
};

function ymd(y: number, m: number, d: number): string | null {
  const year = y < 100 ? y + 2000 : y;
  if (!(year >= 1900 && year <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const t = new Date(Date.UTC(year, m - 1, d));
  if (t.getUTCMonth() !== m - 1) return null;
  return `${String(year).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** A day as a statement writes it, as 'YYYY-MM-DD'; null when not understood. 03/04/2026 is read by `order`. */
export function parseDate(raw: string, order: DateOrder): string | null {
  const s = western(raw).replace(/[\u200e\u200f]/g, '');
  if (s === '') return null;
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (m) return ymd(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (m) return ymd(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:[,\s].*)?$/.exec(s);
  if (m) return order === 'MDY' ? ymd(+m[3]!, +m[1]!, +m[2]!) : ymd(+m[3]!, +m[2]!, +m[1]!);
  m = /^(\d{1,2})[-/.\s]+([^\d\s\-/.,]+)[-/.,\s]+(\d{2}|\d{4})(?:[,\s].*)?$/.exec(s);
  if (m && MONTHS[m[2]!.toLowerCase()]) return ymd(+m[3]!, MONTHS[m[2]!.toLowerCase()]!, +m[1]!);
  m = /^([^\d\s\-/.,]+)[-/.\s]+(\d{1,2})[,\s]+(\d{4})(?:[,\s].*)?$/.exec(s);
  if (m && MONTHS[m[1]!.toLowerCase()]) return ymd(+m[3]!, MONTHS[m[1]!.toLowerCase()]!, +m[2]!);
  return null;
}

/** 25/03 can only be day first, 03/25 only month first; day first when nothing tells. */
export function guessOrder(values: readonly string[]): DateOrder {
  let dmy = 0;
  let mdy = 0;
  for (const v of values) {
    const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/.exec(western(v));
    if (!m) continue;
    if (+m[1]! > 12) dmy++;
    else if (+m[2]! > 12) mdy++;
  }
  return mdy > dmy ? 'MDY' : 'DMY';
}

const norm = (v: string): string => v.toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ').trim();

/** Words a bank writes over each column, English and Arabic. */
const HEADER_WORDS: Readonly<Record<BankField, readonly string[]>> = {
  date: ['date', 'transaction date', 'value date', 'posting date', 'تاريخ', 'التاريخ', 'تاريخ العمليه'],
  description: ['description', 'details', 'narrative', 'particulars', 'البيان', 'الوصف', 'التفاصيل'],
  debit: ['debit', 'withdrawal', 'withdrawals', 'money out', 'out', 'مدين', 'سحب', 'خصم'],
  credit: ['credit', 'deposit', 'deposits', 'money in', 'in', 'دائن', 'ايداع'],
  amount: ['amount', 'المبلغ', 'مبلغ'],
  reference: ['reference', 'ref', 'ref no', 'reference no', 'المرجع', 'رقم المرجع'],
  beneficiary: ['beneficiary', 'payee', 'المستفيد'],
  balance: ['balance', 'running balance', 'الرصيد'],
};

/** Each field's column guessed from the header, by the words banks write; null where none fits. */
export function guessMapping(header: readonly string[]): BankMapping {
  const names = header.map(norm);
  const out = {} as Record<BankField, number | null>;
  const used = new Set<number>();
  for (const f of BANK_FIELDS) {
    const i = names.findIndex((n, k) => !used.has(k) && HEADER_WORDS[f].includes(n));
    out[f] = i >= 0 ? i : null;
    if (i >= 0) used.add(i);
  }
  return out;
}

/** Two columns of money out and in where the header has them, else one signed amount. */
export const guessLayout = (m: BankMapping): AmountLayout => (m.debit !== null || m.credit !== null ? 'separate' : 'signed');

/** A row as 0319 takes it. */
export interface BankRow {
  readonly line: number;
  readonly date: string;
  readonly direction: 'out' | 'in';
  readonly amount_minor: number;
  readonly description: string;
  readonly reference: string | null;
  readonly beneficiary: string | null;
  readonly balance_minor: number | null;
}

export type RowProblem =
  | 'date_missing' | 'date_unread' | 'amount_missing' | 'amount_unread' | 'amount_ambiguous' | 'amount_decimals' | 'amount_both'
  | 'description_missing' | 'description_long' | 'reference_long' | 'beneficiary_long' | 'balance_unread' | 'width' | 'quote';

export type ReadStatement =
  | { readonly ok: true; readonly rows: readonly BankRow[] }
  | { readonly ok: false; readonly problems: readonly { readonly line: number; readonly problem: RowProblem }[] }
  | { readonly ok: false; readonly file: 'empty' | 'too_many' | 'no_date' | 'no_amount' | 'no_description' };

/**
 * The file's rows read by the mapping chosen: every row checked, every problem named by its
 * physical line (the header is line 1), nothing returned unless all read.
 */
export function readStatement(records: readonly CsvRecord[], mapping: BankMapping, layout: AmountLayout, order: DateOrder): ReadStatement {
  const [, ...all] = records;
  const body = all.filter((r) => !r.fields.every((f) => f.trim() === ''));
  if (records.length === 0 || body.length === 0) return { ok: false, file: 'empty' };
  if (body.length > MAX_BANK_ROWS) return { ok: false, file: 'too_many' };
  if (mapping.date === null) return { ok: false, file: 'no_date' };
  if (layout === 'separate' ? mapping.debit === null && mapping.credit === null : mapping.amount === null) {
    return { ok: false, file: 'no_amount' };
  }
  if (mapping.description === null && mapping.reference === null && mapping.beneficiary === null) {
    return { ok: false, file: 'no_description' };
  }
  const width = records[0]!.fields.length;
  const cell = (r: CsvRecord, f: BankField) => {
    const i = mapping[f];
    return i === null ? '' : (r.fields[i] ?? '').trim();
  };
  const amountCells = layout === 'separate' ? (['debit', 'credit', 'balance'] as const) : (['amount', 'balance'] as const);
  const mark = decimalMark(body.flatMap((r) => amountCells.map((f) => cell(r, f))));
  const problems: { line: number; problem: RowProblem }[] = [];
  const rows: BankRow[] = [];
  for (const r of body) {
    const fail = (problem: RowProblem) => problems.push({ line: r.line, problem });
    if (r.malformed) {
      fail('quote');
      continue;
    }
    if (r.fields.length !== width) {
      fail('width');
      continue;
    }
    const before = problems.length;
    const rawDate = cell(r, 'date');
    const date = parseDate(rawDate, order);
    if (rawDate === '') fail('date_missing');
    else if (date === null) fail('date_unread');

    let amount: { minor: number; direction: 'out' | 'in' } | null = null;
    const amountProblem = (a: Amount): RowProblem | null =>
      'error' in a ? (a.error === 'empty' ? 'amount_missing' : a.error === 'ambiguous' ? 'amount_ambiguous'
        : a.error === 'decimals' ? 'amount_decimals' : 'amount_unread') : null;
    if (layout === 'separate') {
      const d: Amount = cell(r, 'debit') === '' ? { minor: 0, negative: false } : parseAmount(cell(r, 'debit'), mark);
      const c: Amount = cell(r, 'credit') === '' ? { minor: 0, negative: false } : parseAmount(cell(r, 'credit'), mark);
      const p = amountProblem(d) ?? amountProblem(c);
      if (p !== null) fail(p);
      else if ('minor' in d && 'minor' in c) {
        if (d.minor > 0 && c.minor > 0) fail('amount_both');
        else if (d.minor > 0) amount = { minor: d.minor, direction: 'out' };
        else if (c.minor > 0) amount = { minor: c.minor, direction: 'in' };
        else fail('amount_missing');
      }
    } else {
      const a = parseAmount(cell(r, 'amount'), mark);
      const p = amountProblem(a);
      if (p !== null) fail(p);
      else if ('minor' in a) {
        if (a.minor === 0) fail('amount_missing');
        else amount = { minor: a.minor, direction: a.negative ? 'out' : 'in' };
      }
    }

    const reference = cell(r, 'reference').replace(/\s+/g, ' ');
    const beneficiary = cell(r, 'beneficiary').replace(/\s+/g, ' ');
    const description = (cell(r, 'description') || beneficiary || reference).replace(/\s+/g, ' ');
    if (description === '') fail('description_missing');
    else if ([...description].length > MAX_BANK_DESCRIPTION) fail('description_long');
    if ([...reference].length > MAX_BANK_REFERENCE) fail('reference_long');
    if ([...beneficiary].length > MAX_BANK_BENEFICIARY) fail('beneficiary_long');
    let balance: number | null = null;
    if (cell(r, 'balance') !== '') {
      const b = parseAmount(cell(r, 'balance'), mark);
      if ('error' in b) fail('balance_unread');
      else balance = b.negative ? -b.minor : b.minor;
    }
    if (problems.length > before || date === null || amount === null) continue;
    rows.push({
      line: r.line, date, direction: amount.direction, amount_minor: amount.minor, description,
      reference: reference === '' ? null : reference, beneficiary: beneficiary === '' ? null : beneficiary, balance_minor: balance,
    });
  }
  return problems.length > 0 ? { ok: false, problems: problems.slice(0, 50) } : { ok: true, rows };
}

/** The import's request, built once: each row stated whole, `keep` true only on the lines chosen to keep. */
export function bankImportBody(fileName: string, fileSha256: string, accountId: string, rows: readonly BankRow[],
                               keepLines: ReadonlySet<number>, keptReason: string): {
  gl_account_id: string; file_name: string; file_sha256: string; kept_reason: string | null;
  rows: Array<BankRow & { keep: boolean }>;
} {
  const r = keptReason.trim();
  // A statement written newest first is sent oldest first: 0319 records lines in the order sent,
  // and a day's closing balance is the last line recorded on it.
  const newestFirst = rows.length > 1 && rows[0]!.date > rows[rows.length - 1]!.date;
  const ordered = newestFirst ? [...rows].reverse() : rows;
  return {
    gl_account_id: accountId,
    file_name: fileName.trim().slice(0, 200) || 'statement.csv',
    file_sha256: fileSha256,
    kept_reason: keepLines.size > 0 && r !== '' ? r : null,
    rows: ordered.map((row) => ({ ...row, keep: keepLines.has(row.line) })),
  };
}

/** 0319's reasons for a failing row, in the order its loop names them, each worded in both languages. */
export const BANK_ROW_REASONS: Readonly<Record<string, Key>> = {
  line: 'bank_row_line',
  date: 'bank_row_date',
  date_range: 'bank_row_date_range',
  month_closed: 'bank_row_month_closed',
  direction: 'bank_row_direction',
  amount: 'bank_row_amount',
  description: 'bank_row_description',
  reference: 'bank_row_reference',
  beneficiary: 'bank_row_beneficiary',
  balance: 'bank_row_balance',
};

/** 0319's detail, 'line 3: date; line 4: amount', as lines and reasons; a reason not known is kept as written. */
export function rowFailures(detail: string | null): Array<{ line: number | null; reason: string; key: Key | null }> {
  if (detail === null) return [];
  return detail.split('; ').map((part) => {
    const m = /^line (\d+): (\w+)$/.exec(part);
    if (m) return { line: Number(m[1]), reason: m[2]!, key: BANK_ROW_REASONS[m[2]!] ?? null };
    const n = /^a row: (\w+)$/.exec(part);
    return { line: null, reason: n ? n[1]! : part, key: n ? BANK_ROW_REASONS[n[1]!] ?? null : null };
  });
}

export type BankLineStatus = 'to_match' | 'partly' | 'matched' | 'aside' | 'money_in' | 'voided' | 'booked';
export type BankAction = 'match' | 'aside' | 'bring_back' | 'book' | 'void';

/**
 * What may be done to a line, as 0319 and 0327 allow it: match and set aside money out, bring back,
 * book a whole line with nothing matched to an account, and void one with nothing matched or booked.
 */
export function bankLineActions(line: { status: BankLineStatus; matched_minor: number },
                                rights: { writes: boolean; posts: boolean }): BankAction[] {
  const out: BankAction[] = [];
  if (rights.writes && (line.status === 'to_match' || line.status === 'partly')) out.push('match', 'aside');
  if (rights.writes && line.status === 'aside') out.push('bring_back');
  if (rights.writes && line.matched_minor === 0 && (line.status === 'to_match' || line.status === 'aside' || line.status === 'money_in')) {
    out.push('book');
  }
  if (rights.posts && line.status !== 'voided' && line.status !== 'booked' && line.matched_minor === 0) out.push('void');
  return out;
}

/** 0327's rule bounds: 3 to 80 letters the bank's description contains, money in, out or either. */
export const MIN_BANK_RULE = 3;
export const MAX_BANK_RULE = 80;
export const BANK_RULE_DIRECTIONS = ['out', 'in', 'any'] as const;

/** A rule's letters as 0327 keeps them: trimmed, its spaces run together; null where too few or too many. */
export function ruleText(raw: string): string | null {
  const v = raw.trim().replace(/\s+/g, ' ');
  const n = [...v].length;
  return n < MIN_BANK_RULE || n > MAX_BANK_RULE ? null : v;
}

/** Whether a rule fits a line, as 0327's sweep reads it: its letters in the description, in any case. */
export function ruleFits(rule: { contains: string; direction: 'in' | 'out' | 'any'; active: boolean },
                         line: { description: string; direction: 'in' | 'out' }): boolean {
  return rule.active && (rule.direction === 'any' || rule.direction === line.direction)
    && line.description.replace(/\s+/g, ' ').toLowerCase().includes(rule.contains.toLowerCase());
}

/** Whether a line read holds the lost booking: the booking standing on it is it. */
export function bookingHolds(seen: unknown, decisionId: string): boolean {
  const rows = seen as readonly { booking_id: string | null }[] | null;
  return rows !== null && rows.some((r) => r.booking_id === decisionId);
}

/** Whether a line's bookings read hold the lost taking back. */
export function unbookingHolds(seen: unknown, decisionId: string): boolean {
  const rows = seen as readonly { undo_decision_id: string | null }[] | null;
  return rows !== null && rows.some((r) => r.undo_decision_id === decisionId);
}

/** Whether the rules read hold the lost decision: a rule stands at it. */
export function ruleHolds(seen: unknown, decisionId: string): boolean {
  const rows = seen as readonly { as_of_decision_id: string }[] | null;
  return rows !== null && rows.some((r) => r.as_of_decision_id === decisionId);
}

/** Whether what was read holds the lost decision: a line's latest decision is it. */
export function bankHolds(seen: unknown, decisionId: string): boolean {
  const rows = seen as readonly { last_decision_id: string | null }[] | null;
  return rows !== null && rows.some((r) => r.last_decision_id === decisionId);
}

/** A month's period: its first day to the first of the next, as 0319's reads take it. */
export function monthPeriod(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  return { from: month, to: next };
}
