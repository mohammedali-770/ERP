/**
 * The till-sales screens' logic (module 18, step 3), kept out of .tsx so
 * test/till-sales.test.ts can read it.
 *
 * EVERYTHING IS ORGANISATION-WIDE (ADR-0039 §6). The figures are finance's: 0031 asks every
 * right with no facility, so the screens send none, wherever the person works.
 *
 * A FILE IS READ HERE, AND JUDGED THERE. The tills' export is a CSV whose columns this
 * console has not seen yet (S1: a sample is awaited), so the person says which column is
 * which, guessed from the header where its words are known. Each cell is turned into what
 * 0031 takes — a day as 'YYYY-MM-DD', a quantity as decimal text, an amount as whole
 * halalas — and a cell that cannot be is refused by its line before anything is sent.
 * Every other rule (a branch of one brand, a day not yet over, a code named twice) is
 * 0031's, which refuses the whole file by its line.
 *
 * EVERY BRANCH THE FILE NAMES IS MATCHED OR LEFT OUT ON PURPOSE (S6). A label the person
 * has not decided refuses Upload; a label left out is sent with its row count and kept on
 * the import's record. Nothing is skipped unseen, as the warehouse skipped it.
 *
 * A DAY IS NEVER A DATE OBJECT, an amount never a float: riyals are read digit by digit
 * into halalas, so 0.29 is 29, and "23.505" is refused rather than rounded.
 *
 * Requirements: INV-010 · POS-P01 · PRG-014 · ADR-0039
 */
import type {
  ClearTillMappingInput, ImportTillSalesInput, SetTillMappingInput, TillBranchRow, TillMappingLineInput, TillMappingRow,
  TillProductSalesRow, TillUsageRow, ViewerFacility,
} from './api.ts';
import { lastDay, riyals, textField, toCsv, type Period } from './branch-order-reports.ts';
import { localName, t, type Lang } from './i18n.ts';
import { formatQuantity } from './stock.ts';
import { latinDigits } from './format.ts';
import type { CsvRecord } from './csv.ts';
import type { NavItem, Viewer } from './navigation.ts';

/** The capability (0031): read organisation-wide by the accountant and the general manager, written by the accountant. */
export const TILL_SALES = 'sales.till_sales';

/** 0031's bound on a file's rows (till_sales_import_row_count_is_bounded). */
export const MAX_TILL_ROWS = 50_000;

/** 0031's bound on a mapping's lines (till_mapping_lines_are_stated). */
export const MAX_MAPPING_LINES = 50;

/** The VAT the tills' amounts include unless the person says otherwise: 15%, in basis points (S2). */
export const DEFAULT_VAT_BP = 1500;

/** The time zone "today" is read in: Riyadh's, every facility's (0019). */
export const TILL_TIME_ZONE = 'Asia/Riyadh';

/** 0031's own patterns for a row's quantity and amount, read by the tests from the migration. */
export const ROW_QUANTITY = /^-?[0-9]{1,12}(\.[0-9]{1,6})?$/;
export const ROW_AMOUNT = /^-?[0-9]{1,15}$/;

/** A mapping's quantity: more than nothing, twelve digits and six places at most (0031 by recipe_quantity). */
const MAPPING_QUANTITY = /^[0-9]{1,12}(\.[0-9]{1,6})?$/;

// --- rights --------------------------------------------------------------------

export interface TillSalesRights {
  /** Holds read on till sales (and the menu shows the entry), wherever the person works. */
  readonly holds: boolean;
  /** Reads the imports, the products and the sales: organisation-wide only, as 0031 asks. */
  readonly sees: boolean;
  /** Reads a product's mappings: read on items too, as 0031's erp.till_product_mappings() asks. */
  readonly readsMappings: boolean;
  /** Reads what a branch's sales should have used: read on items and branch order reports too, as erp.till_sales_usage() asks. */
  readonly readsUsage: boolean;
  /** Imports files: write too. */
  readonly imports: boolean;
  /** Maps products: write, and read on items, as 0031's mapping route asks. */
  readonly maps: boolean;
}

export const NO_TILL_SALES_RIGHTS: TillSalesRights = {
  holds: false, sees: false, readsMappings: false, readsUsage: false, imports: false, maps: false,
};

/**
 * What the person may do, by the menu entry's own checks (navigation.ts). Every 0031 route
 * asks its rights with no facility, so nothing is read or offered while working at a
 * facility: the page says to choose the organisation, as the masters' changes do (viewer.ts).
 */
export function tillSalesRights(facilityId: string | null, viewer: Viewer, entry: NavItem,
                                visible: (i: NavItem, v: Viewer) => boolean, writable: (i: NavItem, v: Viewer) => boolean,
                                readsItems: boolean, readsReports: boolean): TillSalesRights {
  const holds = visible(entry, viewer);
  const sees = holds && facilityId === null;
  const imports = sees && writable(entry, viewer);
  return {
    holds, sees, readsMappings: sees && readsItems, readsUsage: sees && readsItems && readsReports, imports, maps: imports && readsItems,
  };
}

// --- days ----------------------------------------------------------------------

/** Today in Riyadh, 'YYYY-MM-DD'. */
export function riyadhToday(now: Date, timeZone: string = TILL_TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Whether 'YYYY-MM-DD' is a day on the calendar. */
function realDay(y: number, m: number, d: number): boolean {
  if (y < 2000 || y > 2999 || m < 1 || m > 12 || d < 1) return false;
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
}

/** How the file writes its days. The person chooses; the first rows suggest one. */
export type DayFormat = 'ymd' | 'dmy' | 'mdy';
export const DAY_FORMATS: readonly DayFormat[] = ['ymd', 'dmy', 'mdy'];

const DAY_PARTS = /^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/;

/**
 * A cell as 'YYYY-MM-DD', read in the format chosen, or null. A time after the day, which
 * a spreadsheet adds to a date it formats itself, is dropped; Arabic-Indic digits are read.
 * 30 February is null, never 2 March.
 */
export function readDay(raw: string, format: DayFormat): string | null {
  const m = DAY_PARTS.exec(latinDigits(raw).trim());
  if (m === null) return null;
  const [a, b, c] = [m[1]!, m[2]!, m[3]!];
  let y: string;
  let mo: string;
  let d: string;
  if (format === 'ymd') [y, mo, d] = [a, b, c];
  else if (format === 'dmy') [d, mo, y] = [a, b, c];
  else [mo, d, y] = [a, b, c];
  if (y.length !== 4) return null;
  if (!realDay(Number(y), Number(mo), Number(d))) return null;
  return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
}

/**
 * The format the first days suggest: year first when a cell starts with four digits; day
 * first when a first part is past 12; otherwise day first, as Saudi Arabia writes it.
 */
export function guessDayFormat(samples: readonly string[]): DayFormat {
  const parts = samples.map((s) => DAY_PARTS.exec(latinDigits(s).trim())).filter((m) => m !== null);
  if (parts.some((m) => m[1]!.length === 4)) return 'ymd';
  if (parts.some((m) => Number(m[2]) > 12)) return 'mdy';
  return 'dmy';
}

// --- numbers -------------------------------------------------------------------

/** A number cell, cleaned: Latin digits, the Arabic separators read, spaces and thousands commas gone. */
function cleanNumber(raw: string): string {
  let v = latinDigits(raw).replace(/٫/g, '.').replace(/٬/g, ',').replace(/[\s ]/g, '');
  v = v.replace(/^(-?)(?:SAR|ر\.س)/i, '$1').replace(/(?:SAR|ر\.س)$/i, '');
  // An accountant's negative: (12.50).
  const bracket = /^\((.*)\)$/.exec(v);
  if (bracket !== null) v = `-${bracket[1]}`;
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(v)) v = v.replace(/,/g, '');
  return v;
}

/** A quantity cell as 0031's decimal text, a refund's negative included, or null. */
export function readQuantity(raw: string): string | null {
  let v = cleanNumber(raw);
  if (!/^-?\d+(\.\d+)?$/.test(v)) return null;
  // Trailing zeros after the point say nothing: 3.000000000 is 3, within 0031's six places.
  if (v.includes('.')) v = v.replace(/0+$/, '').replace(/\.$/, '');
  v = v.replace(/^(-?)0+(?=\d)/, '$1');
  if (v === '-0') v = '0';
  return ROW_QUANTITY.test(v) ? v : null;
}

/**
 * An amount cell in riyals as whole halalas, or null: "23.5" is 2350, "0.29" is 29, and a
 * third decimal place is refused, never rounded. Read digit by digit: no float.
 */
export function readAmount(raw: string): number | null {
  const v = cleanNumber(raw);
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(v);
  if (m === null) return null;
  const digits = `${m[2]!}${(m[3] ?? '').padEnd(2, '0')}`.replace(/^0+(?=\d)/, '');
  const text = `${digits === '0' ? '' : m[1]!}${digits}`;
  return ROW_AMOUNT.test(text) ? Number(text) : null;
}

/** A VAT rate typed in percent, "15" or "15.5", as basis points; null outside 0 to 100. */
export function vatBasisPoints(raw: string): number | null {
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(latinDigits(raw).trim());
  if (m === null) return null;
  const bp = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return bp <= 10000 ? bp : null;
}

// --- columns -------------------------------------------------------------------

export const ROLES = ['day', 'branch', 'code', 'name', 'quantity', 'amount'] as const;
export type Role = (typeof ROLES)[number];
/** A column's index in the header, per role; null for none. Only the name may be none. */
export type Columns = Readonly<Record<Role, number | null>>;

/** The words a header may use for each role, compared without case, spaces or punctuation. */
const ROLE_WORDS: Readonly<Record<Role, readonly string[]>> = {
  day: ['day', 'date', 'saleday', 'saledate', 'businessdate', 'orderdate', 'التاريخ', 'اليوم'],
  branch: ['branch', 'branchname', 'branchcode', 'store', 'storename', 'location', 'outlet', 'الفرع', 'اسمالفرع', 'الموقع'],
  code: ['code', 'sku', 'productcode', 'itemcode', 'barcode', 'plu', 'الكود', 'الرمز', 'رمزالمنتج', 'كودالمنتج'],
  name: ['name', 'product', 'productname', 'item', 'itemname', 'description', 'المنتج', 'اسمالمنتج', 'الصنف'],
  quantity: ['quantity', 'qty', 'count', 'sold', 'soldqty', 'quantitysold', 'الكمية', 'العدد'],
  amount: ['amount', 'total', 'sales', 'netsales', 'grosssales', 'totalsales', 'value', 'revenue', 'المبلغ', 'الإجمالي', 'المبيعات', 'القيمة'],
};

const squash = (s: string) => s.toLowerCase().replace(/[\s_\-./()]/g, '');

/** Each role's column guessed from the header: the first column whose words are that role's, each column once. */
export function guessColumns(header: readonly string[]): Columns {
  const words = header.map(squash);
  const taken = new Set<number>();
  const out: Record<Role, number | null> = { day: null, branch: null, code: null, name: null, quantity: null, amount: null };
  for (const role of ROLES) {
    const i = words.findIndex((w, k) => !taken.has(k) && ROLE_WORDS[role].includes(w));
    if (i !== -1) {
      out[role] = i;
      taken.add(i);
    }
  }
  return out;
}

/** The roles not yet given a column, the name excepted; and a column given twice. */
export function columnProblems(columns: Columns): { missing: Role[]; twice: boolean } {
  const missing = ROLES.filter((r) => r !== 'name' && columns[r] === null);
  const used = ROLES.map((r) => columns[r]).filter((c): c is number => c !== null);
  return { missing, twice: new Set(used).size !== used.length };
}

// --- branches ------------------------------------------------------------------

/** A branch label the file uses, and how many of its rows use it. */
export interface BranchLabel {
  readonly label: string;
  readonly rows: number;
}

/** What the person decided for a label: a branch by id, left out on purpose, or nothing yet. */
export type BranchChoice = { readonly kind: 'branch'; readonly branchId: string } | { readonly kind: 'left_out' } | { readonly kind: 'undecided' };

/** The body rows of a file: every record after the header, the blank ones dropped. */
export function bodyOf(records: readonly CsvRecord[]): CsvRecord[] {
  return records.slice(1).filter((r) => !r.fields.every((f) => f.trim() === ''));
}

/** Every branch label the file uses, in its order, with its row count. A blank label is one too, to be decided like any. */
export function branchLabels(body: readonly CsvRecord[], column: number): BranchLabel[] {
  const counts = new Map<string, number>();
  for (const r of body) {
    const label = (r.fields[column] ?? '').trim();
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts.entries()].map(([label, rows]) => ({ label, rows }));
}

/** A label matched to a branch by its code or either name, compared without case; undecided otherwise. */
export function matchBranch(label: string, branches: readonly ViewerFacility[]): BranchChoice {
  const l = label.trim().toLowerCase();
  if (l === '') return { kind: 'undecided' };
  const found = branches.filter((b) => b.facility_type === 'branch'
    && [b.code, b.name_en, b.name_ar].some((n) => n.trim().toLowerCase() === l));
  return found.length === 1 ? { kind: 'branch', branchId: found[0]!.facility_id } : { kind: 'undecided' };
}

// --- the file ------------------------------------------------------------------

/** One row as 0031 takes it. */
export interface TillRow {
  readonly line: number;
  readonly branch_id: string;
  readonly day: string;
  readonly code: string;
  readonly name?: string;
  readonly quantity: string;
  readonly amount_minor: number;
}

export type TillProblem =
  | { readonly kind: 'empty' }
  | { readonly kind: 'too_many'; readonly rows: number }
  | { readonly kind: 'columns' }
  | { readonly kind: 'undecided'; readonly label: string }
  | { readonly kind: 'nothing_left' }
  | { readonly kind: 'quote'; readonly line: number }
  | { readonly kind: 'width'; readonly line: number }
  | { readonly kind: 'day'; readonly line: number; readonly value: string }
  | { readonly kind: 'code'; readonly line: number }
  | { readonly kind: 'quantity'; readonly line: number; readonly value: string }
  | { readonly kind: 'amount'; readonly line: number; readonly value: string };

export interface PreparedTill {
  readonly rows: readonly TillRow[];
  readonly leftOut: readonly { readonly label: string; readonly rows: number }[];
  /** The first and last day of the rows sent. */
  readonly firstDay: string;
  readonly lastDay: string;
}

export type TillPrepared = { readonly ok: true; readonly value: PreparedTill } | { readonly ok: false; readonly problems: readonly TillProblem[] };

/**
 * The rows 0031 takes, from the file's records, the columns chosen, the day format and the
 * branch decisions. A row of a label left out is counted, never read; every other row's
 * cells must each read, or its line is a problem. At most 20 problems, as the database
 * reports 20 lines.
 */
export function prepareTillImport(records: readonly CsvRecord[], columns: Columns, format: DayFormat,
                                  choices: ReadonlyMap<string, BranchChoice>): TillPrepared {
  const body = bodyOf(records);
  if (records.length === 0 || body.length === 0) return { ok: false, problems: [{ kind: 'empty' }] };
  if (body.length > MAX_TILL_ROWS) return { ok: false, problems: [{ kind: 'too_many', rows: body.length }] };
  const { missing, twice } = columnProblems(columns);
  if (missing.length > 0 || twice) return { ok: false, problems: [{ kind: 'columns' }] };
  const width = records[0]!.fields.length;

  const problems: TillProblem[] = [];
  // A branch left out is recorded by its name in the file, at most 200 characters, and
  // 0031 refuses a blank one and one named twice, compared trimmed and without case. So a
  // blank label is matched to a branch or the file corrected, never left out, and labels
  // that 0031 reads as one name are recorded once, their rows together.
  const left = new Map<string, { label: string; rows: number }>();
  const labels = branchLabels(body, columns.branch!);
  for (const l of labels) {
    const c = choices.get(l.label);
    if (c === undefined || c.kind === 'undecided' || (c.kind === 'left_out' && l.label === '')) {
      problems.push({ kind: 'undecided', label: l.label });
    } else if (c.kind === 'left_out') {
      const label = l.label.slice(0, 200).trim();
      const key = label.toLowerCase();
      const seen = left.get(key);
      left.set(key, { label: seen?.label ?? label, rows: (seen?.rows ?? 0) + l.rows });
    }
  }
  if (problems.length > 0) return { ok: false, problems: problems.slice(0, 20) };

  const rows: TillRow[] = [];
  let first = '';
  let last = '';
  const cell = (r: CsvRecord, role: Role) => {
    const i = columns[role];
    return i === null ? '' : (r.fields[i] ?? '').trim();
  };
  for (const r of body) {
    if (problems.length >= 20) break;
    const choice = choices.get(cell(r, 'branch'))!;
    if (choice.kind !== 'branch') continue;
    if (r.malformed) { problems.push({ kind: 'quote', line: r.line }); continue; }
    if (r.fields.length !== width) { problems.push({ kind: 'width', line: r.line }); continue; }
    const day = readDay(cell(r, 'day'), format);
    if (day === null) { problems.push({ kind: 'day', line: r.line, value: cell(r, 'day') }); continue; }
    const code = cell(r, 'code');
    if (code === '' || code.length > 100) { problems.push({ kind: 'code', line: r.line }); continue; }
    const quantity = readQuantity(cell(r, 'quantity'));
    if (quantity === null) { problems.push({ kind: 'quantity', line: r.line, value: cell(r, 'quantity') }); continue; }
    const amount = readAmount(cell(r, 'amount'));
    if (amount === null) { problems.push({ kind: 'amount', line: r.line, value: cell(r, 'amount') }); continue; }
    const name = cell(r, 'name').slice(0, 200).trim();
    rows.push({
      line: r.line, branch_id: choice.branchId, day, code, ...(name === '' ? {} : { name }), quantity, amount_minor: amount,
    });
    if (first === '' || day < first) first = day;
    if (last === '' || day > last) last = day;
  }
  if (problems.length > 0) return { ok: false, problems };
  if (rows.length === 0) return { ok: false, problems: [{ kind: 'nothing_left' }] };
  return { ok: true, value: { rows, leftOut: [...left.values()], firstDay: first, lastDay: last } };
}

// --- mappings ------------------------------------------------------------------

/** A line of a mapping as the form holds it. */
export interface DraftMappingLine {
  readonly itemId: string;
  readonly itemUnitId: string;
  readonly quantity: string;
}

export type MappingProblem = 'none' | 'too_many' | 'pack' | 'quantity' | 'item_twice';
export type MappingLines = { readonly ok: true; readonly value: TillMappingLineInput[] } | { readonly ok: false; readonly problem: MappingProblem; readonly line?: number };

/** A mapping's quantity typed: Latin digits, a decimal comma read as a point; more than nothing. */
export function mappingQuantity(raw: string): string | null {
  const v = latinDigits(raw).trim().replace(/٫/g, '.');
  if (!MAPPING_QUANTITY.test(v) || /^0+(\.0+)?$/.test(v)) return null;
  return v;
}

/** 1 to 50 lines, one per item, each a pack and a quantity more than nothing; nothing else is sent. */
export function mappingLines(drafts: readonly DraftMappingLine[]): MappingLines {
  if (drafts.length === 0) return { ok: false, problem: 'none' };
  if (drafts.length > MAX_MAPPING_LINES) return { ok: false, problem: 'too_many' };
  const seen = new Set<string>();
  const out: TillMappingLineInput[] = [];
  for (const [i, d] of drafts.entries()) {
    if (d.itemUnitId === '') return { ok: false, problem: 'pack', line: i + 1 };
    if (seen.has(d.itemId)) return { ok: false, problem: 'item_twice', line: i + 1 };
    seen.add(d.itemId);
    const q = mappingQuantity(d.quantity);
    if (q === null) return { ok: false, problem: 'quantity', line: i + 1 };
    out.push({ item_unit_id: d.itemUnitId, quantity: q });
  }
  return { ok: true, value: out };
}

/** Whether a product's mappings, read again, hold the decision in doubt: Start over says so. */
export function holdsMapping(seen: unknown, decisionId: string): boolean {
  return Array.isArray(seen) && seen.some((m) => typeof m === 'object' && m !== null && (m as { decision_id?: unknown }).decision_id === decisionId);
}

// --- reports -------------------------------------------------------------------

/** Whether a figure for "should have used" says less than it seems: some of what sold had no mapping. */
export function unmappedShare(rows: readonly { readonly unmapped_amount_minor: number }[]): bigint {
  return rows.reduce((n, r) => n + BigInt(r.unmapped_amount_minor), 0n);
}

/** The sum of amounts, in BigInt. */
export function sumMinor(rows: readonly { readonly amount_minor: number }[]): bigint {
  return rows.reduce((n, r) => n + BigInt(r.amount_minor), 0n);
}

// --- requests ------------------------------------------------------------------

/** 0031's bound on an import's note. */
export const MAX_TILL_NOTE = 500;

/** The edge's bound on a file sent (FILE_LIMIT): 16 MiB. A file read larger is refused before reading. */
export const MAX_TILL_FILE_BYTES = 16 * 1024 * 1024;

/**
 * The import as sent: the file's name, the VAT its amounts include (0 when net), every row
 * matched, the labels left out, and the note. The id is the form's, minted with the file, so
 * a lost answer is retried under it.
 */
export function importBody(ids: { decision_id: string }, f: {
  fileName: string; vatBp: number; prepared: PreparedTill; note: string;
}): ImportTillSalesInput {
  const note = f.note.trim();
  return {
    decision_id: ids.decision_id,
    file_name: f.fileName.trim().slice(0, 255),
    amounts_vat_bp: f.vatBp,
    rows: f.prepared.rows,
    left_out: f.prepared.leftOut,
    note: note === '' ? null : note,
  };
}

/** A mapping set from a sale day: its lines, a pack and a quantity each, and why. */
export function setMappingBody(ids: { decision_id: string }, f: {
  effectiveFrom: string; lines: readonly TillMappingLineInput[]; reason: string;
}): SetTillMappingInput {
  return { decision_id: ids.decision_id, effective_from: f.effectiveFrom, lines: f.lines, reason: f.reason.trim() };
}

/** A mapping cleared from a sale day: the product's sales from then on use nothing of ours, or are not yet known to. */
export function clearMappingBody(ids: { decision_id: string }, f: { effectiveFrom: string; reason: string }): ClearTillMappingInput {
  return { decision_id: ids.decision_id, effective_from: f.effectiveFrom, reason: f.reason.trim() };
}

/** Whether the imports, read again, hold the one in doubt. */
export function holdsImport(seen: unknown, decisionId: string): boolean {
  const list = typeof seen === 'object' && seen !== null ? (seen as { imports?: unknown }).imports : undefined;
  return Array.isArray(list) && list.some((m) => typeof m === 'object' && m !== null && (m as { decision_id?: unknown }).decision_id === decisionId);
}

/** The mapping in force today, among a product's decisions: the one 0031 marks, if it is a setting. */
export function mappingInForce(rows: readonly TillMappingRow[]): TillMappingRow | null {
  const now = rows.find((r) => r.in_force_today) ?? null;
  return now !== null && now.kind === 'mapping_set' ? now : null;
}

/** The item kinds a mapping line may name (0031, by erp.assert_item_active()). */
export const MAPPING_KINDS: ReadonlySet<string> = new Set(['raw_ingredient', 'semi_finished', 'finished_product', 'packaging']);

// --- the report as a file (owner's answer C, 2026-12-16) ----------------------------

/**
 * What the report shows, as CSV, built as the branch order reports' are: a byte-order
 * mark, CRLF, headers in the reader's language, amounts in riyals to two decimals written
 * from BigInt, quantities as the decimal text 0031 answered, and every typed name kept
 * from being read as a formula. Nothing is asked again: the file is what is on the screen.
 */
export function tillBranchesCsv(lang: Lang, rows: readonly TillBranchRow[]): string {
  const currency = rows[0]?.currency ?? 'SAR';
  const header = ['bor_branch_code', 'bor_branch', 'ts_days', 'ts_csv_sales_net', 'ts_csv_unmapped_sales'] as const;
  const body = rows.map((r) => [
    textField(r.branch_code), textField(localName(lang, { name_en: r.branch_name_en, name_ar: r.branch_name_ar })),
    String(r.day_count), riyals(r.amount_minor), riyals(r.unmapped_amount_minor),
  ]);
  const total = ['', textField(t(lang, 'ts_total')), '', riyals(sumMinor(rows)), riyals(unmappedShare(rows))];
  return toCsv([header.map((k) => textField(t(lang, k, { currency }))), ...body, total]);
}

/** One branch's products, as the table under it shows them. */
export function tillProductsCsv(lang: Lang, rows: readonly TillProductSalesRow[]): string {
  const currency = rows[0]?.currency ?? 'SAR';
  const header = ['ts_col_code', 'ts_col_name', 'quantity', 'ts_csv_sales_net', 'ts_unmapped_quantity'] as const;
  const body = rows.map((r) => [
    textField(r.code), textField(r.name), formatQuantity(r.quantity), riyals(r.amount_minor), formatQuantity(r.unmapped_quantity),
  ]);
  const total = ['', textField(t(lang, 'ts_total')), '', riyals(sumMinor(rows)), ''];
  return toCsv([header.map((k) => textField(t(lang, k, { currency }))), ...body, total]);
}

/** What one branch's sales should have used, against what it received, in each item's base unit. */
export function tillUsageCsv(lang: Lang, unit: (key: string) => string, rows: readonly TillUsageRow[]): string {
  const header = ['item_code', 'bor_item', 'bor_base_unit', 'ts_expected', 'ts_received', 'ts_difference'] as const;
  const body = rows.map((r) => [
    textField(r.code), textField(localName(lang, r)), textField(unit(r.base_unit_key)),
    formatQuantity(r.expected_base_quantity), formatQuantity(r.received_base_quantity), formatQuantity(r.difference_base_quantity),
  ]);
  return toCsv([header.map((k) => textField(t(lang, k))), ...body]);
}

/** The file's name: what it is, the branch where there is one, and the days it counts, both included. */
export function tillReportFileName(kind: 'branches' | 'products' | 'usage', period: Period, branchCode: string | null = null): string {
  const branch = branchCode === null ? '' : `_${branchCode.replace(/[^A-Za-z0-9_-]/g, '_')}`;
  return `till-sales-${kind}${branch}_${period.from}_${lastDay(period)}.csv`;
}
