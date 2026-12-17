/**
 * The stock screens' logic, kept out of .tsx so test/stock.test.ts can read it.
 *
 * A QUANTITY IS NEVER A FLOAT. It is typed ("12.5", or "١٢٫٥"), checked here as the edge
 * and 0020 check it, and sent as the decimal text typed; it comes back as text and is
 * shown from that text. Nothing on the way parses it into a JavaScript number.
 *
 * STOCK IS HELD AT ONE FACILITY (ADR-0029 D4), so these screens are the masters'
 * inverse: the item, supplier, price and facility screens change things only while
 * working organisation-wide, and these only while working AT a warehouse or a factory,
 * where 0020 asks permission (erp.assert_permitted(…, 'inventory.stock', 'write', the
 * facility)). Since 0070 a branch holds counts, adjustments and write-offs too, under
 * inventory.branch_stock, dated by its closing time (ADR-0080); an office holds none.
 *
 * WHAT IS CHECKED HERE IS A COURTESY. 0020 decides every rule: that stock does not go
 * below zero without an override, that nothing is dated at or before a count, that a
 * quantity is exact in the base unit. The form asks a few before sending only so a
 * person is told which line.
 *
 * Requirements: INV-009 · INV-P01 · INV-P02 · PRG-014
 */
import type {
  Answer, Failure, OpeningStockInput, StockAdjustmentInput, StockBalance, StockCountInput, StockLineInput, StockList, StockReversalInput,
  ViewerFacility,
} from './api.ts';
import { latinDigits } from './format.ts';
import { holds, stateOf, type Viewer } from './navigation.ts';
import { momentInput } from './transfer-prices.ts';

/** What an adjustment form records, write-offs first: the commonest entry is a waste. 0020's kinds, less count and reversal. */
export const ADJUSTMENT_KINDS = ['waste', 'damage', 'expiry', 'adjustment'] as const;
export type AdjustmentKind = (typeof ADJUSTMENT_KINDS)[number];

/**
 * Every kind a stock decision records (stock_decision_kind_is_known), for labels: 0020's;
 * 0023's receipt, which only a purchase order posts; and 0026's dispatch and return, which
 * only a branch order posts. Each of the last three is reversed only through its order.
 * 0028's production, which only a production batch posts and only its batch reverses.
 * 0042's supplier_return, which only a return against a purchase receipt posts, and which
 * the stock route reverses as it does a write-off (ADR-0052).
 * 0073's transfer_out, transfer_in and transfer_back, which only a transfer between branches
 * posts, and which nothing reverses: a count or an adjustment corrects one (ADR-0080 step 2c).
 * 0074's delivery_in, what a branch order brought into a branch, which only its receipt posts
 * and only the receipt's reversal takes back out (ADR-0080 step 3a).
 * 0076's till_sale, what a branch's till sales took, which only an import of its day posts,
 * and which nothing reverses: a re-import corrects it by the difference (ADR-0080 step 4).
 */
export const STOCK_KINDS = [
  'count', 'adjustment', 'waste', 'damage', 'expiry', 'reversal', 'receipt', 'dispatch', 'return', 'production', 'supplier_return',
  'transfer_out', 'transfer_in', 'transfer_back', 'delivery_in', 'till_sale',
] as const;

/** The kinds the stock route reverses: the write-offs and adjustments, and 0042's returns to a supplier. */
const REVERSIBLE_KINDS: ReadonlySet<string> = new Set([...ADJUSTMENT_KINDS, 'supplier_return']);

/**
 * The facility types that hold stock for purchasing, minimums and costing (0020:
 * stock_facility_holds_no_stock; 0070: stock_kind_not_at_branch). A branch holds counts,
 * adjustments and write-offs only, under a right of its own: BRANCH_STOCK_TYPES.
 */
export const STOCK_FACILITY_TYPES: ReadonlySet<string> = new Set(['warehouse', 'factory']);

/** Where the stock screens themselves read and record: 0070 admits a branch (ADR-0080). */
export const BRANCH_STOCK_TYPES: ReadonlySet<string> = new Set(['warehouse', 'factory', 'branch']);

/** 0070's capability: a branch's stock is its own right, so a branch worker records it without the warehouse's. */
export const BRANCH_STOCK = 'inventory.branch_stock';

/**
 * Whether the stock screens offer movements here. At a warehouse or a factory, as
 * stockWritable; at a branch, write on branch stock there (erp.stock_right_at(), 0070), never
 * in a preview. 0070 refuses a branch with no closing time, and that refusal is worded.
 */
export function stockMovesHere(facility: ViewerFacility | undefined, viewer: Viewer, writable: (v: Viewer) => boolean): boolean {
  if (facility?.facility_type === 'branch') return branchStockAdmits(viewer, 'write');
  return stockWritable(facility, viewer, writable);
}

/**
 * Whether branch stock takes new work from this person: the capability pilot or enabled, as
 * erp.capability_admits_new_work() asks, the right held, and not a preview. Permissions are
 * collected apart from a capability's state (0010's viewer), so holding write alone would
 * offer forms that a hidden, read-only or withdrawn capability refuses (found in review).
 */
export function branchStockAdmits(viewer: Viewer, action: 'write' | 'approve'): boolean {
  const state = stateOf(viewer, BRANCH_STOCK);
  return !viewer.preview && (state === 'pilot' || state === 'enabled') && holds(viewer, BRANCH_STOCK, action);
}

/** 0020's line limit (stock_lines_are_stated). */
export const MAX_LINES = 500;

/**
 * A quantity as typed: up to twelve digits and six decimal places, 0020's rule
 * (stock_quantity_is_valid), with Arabic-Indic digits and the Arabic decimal separator
 * read. A count may find none; nothing else moves none. Grouping commas are refused, since
 * "1,250" could be read two ways.
 */
export function quantityInput(raw: string, zeroAllowed: boolean): { ok: true; value: string } | { ok: false } {
  const v = latinDigits(raw).trim();
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(v)) return { ok: false };
  if (!zeroAllowed && /^0+(\.0+)?$/.test(v)) return { ok: false };
  return { ok: true, value: v };
}

/**
 * A quantity as the database answered it, without trailing zeros: "12.500" reads "12.5",
 * "-10" stays "-10". Text throughout.
 */
export function formatQuantity(q: string | null): string {
  if (q === null) return '';
  return q.includes('.') ? q.replace(/0+$/, '').replace(/\.$/, '') : q;
}

/** True when a balance stands below zero: read from the text's sign, never parsed. */
export function isNegative(q: string): boolean {
  return /^-(?!0+(\.0+)?$)/.test(q.trim());
}

/** True when a quantity is nothing at all: "0", "0.000". */
export function isZero(q: string): boolean {
  return /^-?0+(\.0+)?$/.test(q.trim());
}

/**
 * When something happened: now, or a stated Riyadh date and time, sent with its offset
 * (transfer-prices.ts, momentInput). A late entry states its moment (D3); a blank or
 * half-typed one is refused, never read as now.
 */
export function stockMoment(when: 'now' | 'stated', date: string, time: string, badInput = false):
  { ok: true; value: string | null } | { ok: false } {
  return momentInput(when === 'now' ? 'now' : 'later', date, time, badInput);
}

/** The facility the person is working at, from the session's list; undefined organisation-wide. */
export function workingFacility(facilities: readonly ViewerFacility[], facilityId: string | null): ViewerFacility | undefined {
  return facilityId === null ? undefined : facilities.find((f) => f.facility_id === facilityId);
}

/**
 * Whether the stock screens offer changes: working at a warehouse or a factory, where the
 * viewer — computed for that facility, as 0020's gate asks there — admits the write.
 */
export function stockWritable(facility: ViewerFacility | undefined, viewer: Viewer, writable: (v: Viewer) => boolean): boolean {
  return facility !== undefined && STOCK_FACILITY_TYPES.has(facility.facility_type) && writable(viewer);
}

/**
 * Whether changes are offered now: the session allows them here, and the facility is not
 * known to be closed. The session's list of facilities carries no status, so a screen
 * reads it (erp.get_facility()) where the person may; 0020 refuses a closed facility's
 * writes regardless (facility_admits_no_new_work), and that refusal is worded.
 */
export function writableHere(stockWritable: boolean, status: 'open' | 'closed' | null): boolean {
  return stockWritable && status !== 'closed';
}

/** How many pages of balances an item card reads before it gives up and says so. */
export const MAX_BALANCE_PAGES = 20;

/**
 * One item's balance at the facility, from the balances list searched by its code. The
 * search also matches names, so other items can come first, and a page holds 500: the
 * pages are read in code order until the item is found, or a code past its own shows it
 * has none. Codes are canonical ASCII, so JavaScript's order is 0020's `collate "C"`.
 * A search that runs past MAX_BALANCE_PAGES is a failure, never "nothing recorded".
 */
export async function findBalance(
  page: (after: string | null) => Promise<Answer<StockList>>, itemId: string, code: string,
): Promise<{ ok: true; value: StockBalance | null } | Failure> {
  let after: string | null = null;
  for (let n = 0; n < MAX_BALANCE_PAGES; n++) {
    const answer = await page(after);
    if (!answer.ok) return answer;
    const hit = answer.value.balances.find((b) => b.item_id === itemId);
    if (hit !== undefined) return { ok: true, value: hit };
    const last = answer.value.balances[answer.value.balances.length - 1];
    if (answer.value.next_after === null || last === undefined || last.code > code) return { ok: true, value: null };
    after = answer.value.next_after;
  }
  return { ok: false, http: 500, status: 'error', message: null, constraint: null, detail: null, field: null };
}

/**
 * Whether the person may let stock go below zero here (D1): approve on the capability at
 * this facility, which 0020 asks only when a movement would. Never in a preview.
 */
export function holdsOverride(viewer: Viewer, facility?: ViewerFacility): boolean {
  // 0070: at a branch the override is branch stock's approve.
  if (facility?.facility_type === 'branch') return branchStockAdmits(viewer, 'approve');
  return !viewer.preview && holds(viewer, 'inventory.stock', 'approve');
}

/** Whether a decision is offered for reversal: a movement, not a count or a reversal, not reversed yet. */
export function reversible(d: { readonly kind: string; readonly reversed_by_decision_id: string | null }): boolean {
  return REVERSIBLE_KINDS.has(d.kind) && d.reversed_by_decision_id === null;
}

/** One line as a form holds it: the pack chosen, the quantity as typed, the direction on an adjustment. */
export interface DraftLine {
  readonly itemUnitId: string;
  readonly quantity: string;
  readonly direction: 'in' | 'out' | '';
  /** On a write-off, the lot chosen; '' or absent takes first expiry first out. */
  readonly lotId?: string;
}

/** The kinds that may name the lot they take from: 0029's write-offs, and nothing else. */
export const LOT_KINDS: ReadonlySet<string> = new Set(['waste', 'damage', 'expiry']);

export type LineProblem =
  | { readonly kind: 'no_lines' }
  | { readonly kind: 'too_many' }
  | { readonly kind: 'pack'; readonly line: number }
  | { readonly kind: 'quantity'; readonly line: number }
  | { readonly kind: 'direction'; readonly line: number }
  | { readonly kind: 'repeat'; readonly line: number; readonly first: number };

/**
 * The lines a form sends: each a chosen pack and a quantity as decimal text, with a
 * direction on an adjustment and none on a write-off or a count. A problem names its line,
 * counted from 1 as a person reads it. One line per pack: 0020 refuses a repeated one
 * (stock_line_repeats), so the form says which before sending.
 */
export function stockLines(kind: AdjustmentKind | 'count', drafts: readonly DraftLine[]):
  { ok: true; value: StockLineInput[] } | { ok: false; problem: LineProblem } {
  if (drafts.length === 0) return { ok: false, problem: { kind: 'no_lines' } };
  if (drafts.length > MAX_LINES) return { ok: false, problem: { kind: 'too_many' } };
  const seen = new Map<string, number>();
  const lines: StockLineInput[] = [];
  for (const [i, d] of drafts.entries()) {
    const line = i + 1;
    if (d.itemUnitId === '') return { ok: false, problem: { kind: 'pack', line } };
    const first = seen.get(d.itemUnitId);
    if (first !== undefined) return { ok: false, problem: { kind: 'repeat', line, first } };
    seen.set(d.itemUnitId, line);
    const q = quantityInput(d.quantity, kind === 'count');
    if (!q.ok) return { ok: false, problem: { kind: 'quantity', line } };
    if (kind === 'adjustment') {
      if (d.direction !== 'in' && d.direction !== 'out') return { ok: false, problem: { kind: 'direction', line } };
      lines.push({ item_unit_id: d.itemUnitId, quantity: q.value, direction: d.direction });
    } else if (LOT_KINDS.has(kind) && d.lotId !== undefined && d.lotId !== '') {
      lines.push({ item_unit_id: d.itemUnitId, quantity: q.value, lot_id: d.lotId });
    } else {
      lines.push({ item_unit_id: d.itemUnitId, quantity: q.value });
    }
  }
  return { ok: true, value: lines };
}

/** Optional text as the routes take it: blank is null. */
const optional = (v: string): string | null => (v.trim() === '' ? null : v.trim());

/** An adjustment or a write-off: the id the form minted when it opened, at the facility worked at. */
export function adjustmentBody(ids: { decision_id: string }, f: {
  facilityId: string; kind: AdjustmentKind; occurredAt: string | null; lines: readonly StockLineInput[];
  reason: string; overrideReason: string;
}): StockAdjustmentInput {
  return {
    decision_id: ids.decision_id,
    facility_id: f.facilityId,
    kind: f.kind,
    occurred_at: f.occurredAt,
    lines: f.lines,
    reason: f.reason.trim(),
    override_reason: optional(f.overrideReason),
  };
}

export function countBody(ids: { decision_id: string }, f: {
  facilityId: string; countedAt: string | null; lines: readonly StockLineInput[]; reason: string;
}): StockCountInput {
  return {
    decision_id: ids.decision_id,
    facility_id: f.facilityId,
    counted_at: f.countedAt,
    lines: f.lines,
    reason: f.reason.trim(),
  };
}

/**
 * An opening import's body (0030): the rows exactly as read from the file, the file's name
 * and digest, and the moment counted. No actor, and no id on a row: a row names its item by
 * code and its pack by key, and the database resolves both in the facility's brand.
 */
export function openingBody(ids: { decision_id: string }, f: {
  facilityId: string; countedAt: string | null; fileName: string | null; fileSha256: string;
  rows: OpeningStockInput['rows']; reason: string;
}): OpeningStockInput {
  return {
    decision_id: ids.decision_id,
    facility_id: f.facilityId,
    counted_at: f.countedAt,
    file_name: f.fileName === null || f.fileName.trim() === '' ? null : f.fileName.slice(0, 255),
    file_sha256: f.fileSha256,
    rows: f.rows,
    reason: f.reason.trim(),
  };
}

/** A reversal's body: the decision reversed is named in the path, never here. */
export function reversalBody(ids: { decision_id: string }, f: {
  facilityId: string; reason: string; overrideReason: string;
}): StockReversalInput {
  return { decision_id: ids.decision_id, facility_id: f.facilityId, reason: f.reason.trim(), override_reason: optional(f.overrideReason) };
}

/** 0020's refusal when a movement would take stock below zero (D1): the form then offers the override, to those who hold it. */
export const WOULD_GO_NEGATIVE = 'stock_would_go_negative';
