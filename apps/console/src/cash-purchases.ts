/**
 * The cash purchase and day sheet screens' logic (module 15, step 3), kept out of .tsx so
 * test/cash-purchases.test.ts can read it.
 *
 * WHERE (ADR-0041 D3). A cash purchase is a stock receipt: it is recorded, read and reversed
 * only AT a warehouse or a factory, named on every call, as every stock write's. The day's
 * sheet is a stock read, at the same places. Organisation-wide, a branch and an office
 * offer neither.
 *
 * WHAT WAS PAID IS NEVER A FLOAT. It is typed in riyals, read into whole halalas by its digits
 * (BigInt, no multiplication of a float), and checked against 0034's caps: a line at most
 * 1,000,000,000,000.00 riyals, a purchase at most ten times that. It is the amount on the slip,
 * VAT included where the slip had any (ADR-0041 §3); no rate is typed.
 *
 * A QUANTITY IS NEVER A FLOAT. It is typed, checked by 0020's rule and sent as the decimal text
 * typed. The sheet shows what 0034 answers and adds nothing up.
 *
 * WHAT IS CHECKED HERE IS A COURTESY. 0034 decides every rule: an active supplier, an active
 * pack, an expiry stated exactly where the item has a lot rule.
 *
 * Requirements: PRC-P03 · PRC-006 · INV-006 · PRG-014
 */
import type {
  CashPurchase, CashPurchaseLineInput, RecordCashPurchaseInput, ReverseCashPurchaseInput, ViewerFacility,
} from './api.ts';
import { isDay, REPORT_TIME_ZONE } from './branch-order-reports.ts';
import { latinDigits } from './format.ts';
import { holds, stateOf, type NavItem, type Viewer } from './navigation.ts';
import { quantityInput, STOCK_FACILITY_TYPES } from './stock.ts';

/** The capability (0034): read and write. */
export const CASH_PURCHASES = 'procurement.cash_purchases';

/** 0034's line limit (cash_purchase_lines_are_stated). */
export const MAX_CASH_LINES = 200;

/** 0034's slip number (cash_purchase_slip_number_is_canonical). */
export const MAX_SLIP = 64;

/** A reason, as every decision log's. */
export const MAX_REASON = 500;

/** 0034's cap on a line (cash_purchase_line_amount_is_minor_units): 1,000,000,000,000.00 riyals. */
export const MAX_LINE_MINOR = 100_000_000_000_000n;

/** 0034's cap on a purchase (cash_purchase_total_is_minor_units). */
export const MAX_TOTAL_MINOR = 1_000_000_000_000_000n;

// --- where -------------------------------------------------------------------

export interface CashPurchaseRights {
  /** Purchases are read here: read on cash purchases, suppliers and items, at a warehouse or factory. */
  readonly sees: boolean;
  /** A purchase is recorded or reversed here: write on cash purchases and on stock, where each admits new work. */
  readonly records: boolean;
  /** The day's sheet is read here: read on stock and items, at a warehouse or factory. */
  readonly seesDay: boolean;
}

export const NO_CASH_PURCHASE_RIGHTS: CashPurchaseRights = { sees: false, records: false, seesDay: false };

function admits(viewer: Viewer, capability: string): boolean {
  const state = stateOf(viewer, capability);
  return !viewer.preview && (state === 'enabled' || state === 'pilot') && holds(viewer, capability, 'write');
}

/**
 * The rights at the facility worked at, from a viewer computed there, as 0034 asks there.
 * `entries` are the menu's: the purchases entry's visibility is every purchase read's gate, and
 * the sheet's is erp.stock_day()'s.
 */
export function cashPurchaseRights(facility: ViewerFacility | undefined, viewer: Viewer,
                                   entries: { readonly purchases: NavItem; readonly day: NavItem },
                                   itemIsVisible: (item: NavItem, viewer: Viewer) => boolean): CashPurchaseRights {
  if (facility === undefined || !STOCK_FACILITY_TYPES.has(facility.facility_type)) return NO_CASH_PURCHASE_RIGHTS;
  const sees = itemIsVisible(entries.purchases, viewer);
  return {
    sees,
    records: sees && admits(viewer, CASH_PURCHASES) && admits(viewer, 'inventory.stock'),
    seesDay: itemIsVisible(entries.day, viewer),
  };
}

// --- amounts -----------------------------------------------------------------

/**
 * What was paid, typed in riyals, as whole halalas: "22.5" → 2250. Arabic-Indic digits and
 * the Arabic decimal separator are read; grouping commas are not. At most two decimals.
 * "0" is allowed: something given free still came in. Past 0034's line cap is refused here,
 * so the number stays a safe integer.
 */
export function amountInput(raw: string): { ok: true; value: number } | { ok: false } {
  const v = latinDigits(raw).trim();
  const m = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(v);
  if (m === null) return { ok: false };
  const halalas = BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0'));
  if (halalas > MAX_LINE_MINOR) return { ok: false };
  return { ok: true, value: Number(halalas) };
}

// --- lines -------------------------------------------------------------------

/** One line as the form holds it: the pack chosen, and the quantity, amount and expiry as typed. */
export interface DraftCashLine {
  readonly itemUnitId: string;
  readonly quantity: string;
  /** In riyals, as typed. */
  readonly amount: string;
  /** 'YYYY-MM-DD' from a date input, or '' for none. */
  readonly expiry: string;
  /** Whether the slip showed VAT on this line, ticked by the person. */
  readonly vat: boolean;
}

export type CashLineProblem =
  | { readonly kind: 'no_lines' }
  | { readonly kind: 'too_many' }
  | { readonly kind: 'pack'; readonly line: number }
  | { readonly kind: 'quantity'; readonly line: number }
  | { readonly kind: 'amount'; readonly line: number }
  | { readonly kind: 'expiry'; readonly line: number }
  | { readonly kind: 'repeat'; readonly line: number; readonly first: number }
  | { readonly kind: 'total' };

/**
 * The lines a purchase sends: each a pack, a quantity above nothing as decimal text, what was
 * paid in whole halalas, whether the slip showed VAT, and the expiry only where one was typed. One line per pack, 0034's
 * cash_purchase_line_pack_once. A problem names its line, counted from 1.
 */
export function cashLines(drafts: readonly DraftCashLine[]):
  { ok: true; value: CashPurchaseLineInput[]; total: bigint } | { ok: false; problem: CashLineProblem } {
  if (drafts.length === 0) return { ok: false, problem: { kind: 'no_lines' } };
  if (drafts.length > MAX_CASH_LINES) return { ok: false, problem: { kind: 'too_many' } };
  const seen = new Map<string, number>();
  const lines: CashPurchaseLineInput[] = [];
  let total = 0n;
  for (const [i, d] of drafts.entries()) {
    const line = i + 1;
    if (d.itemUnitId === '') return { ok: false, problem: { kind: 'pack', line } };
    const first = seen.get(d.itemUnitId);
    if (first !== undefined) return { ok: false, problem: { kind: 'repeat', line, first } };
    seen.set(d.itemUnitId, line);
    const q = quantityInput(d.quantity, false);
    if (!q.ok) return { ok: false, problem: { kind: 'quantity', line } };
    const a = amountInput(d.amount);
    if (!a.ok) return { ok: false, problem: { kind: 'amount', line } };
    const expiry = d.expiry.trim();
    if (expiry !== '' && !isDay(expiry)) return { ok: false, problem: { kind: 'expiry', line } };
    total += BigInt(a.value);
    lines.push(expiry === ''
      ? { item_unit_id: d.itemUnitId, quantity: q.value, amount_minor: a.value, vat_included: d.vat }
      : { item_unit_id: d.itemUnitId, quantity: q.value, amount_minor: a.value, vat_included: d.vat, expiry_date: expiry });
  }
  if (total > MAX_TOTAL_MINOR) return { ok: false, problem: { kind: 'total' } };
  return { ok: true, value: lines, total };
}

// --- bodies ------------------------------------------------------------------

const optional = (v: string): string | null => (v.trim() === '' ? null : v.trim());

/** A purchase: its id is its decision's, minted when the form opened; the facility always named. */
export function recordCashBody(ids: { decision_id: string }, f: {
  facilityId: string; supplierId: string; boughtAt: string | null; lines: readonly CashPurchaseLineInput[]; slip: string;
}): RecordCashPurchaseInput {
  return {
    decision_id: ids.decision_id,
    facility_id: f.facilityId,
    supplier_id: f.supplierId,
    bought_at: f.boughtAt,
    lines: f.lines,
    slip_number: optional(f.slip),
  };
}

/** A reversal's body: the purchase is named in the path, never here. */
export function reverseCashBody(ids: { decision_id: string }, f: { facilityId: string; reason: string; overrideReason: string }):
  ReverseCashPurchaseInput {
  return { decision_id: ids.decision_id, facility_id: f.facilityId, reason: f.reason.trim(), override_reason: optional(f.overrideReason) };
}

/** Whether a purchase read after a lost answer holds the reversal in doubt. */
export function purchaseHoldsReversal(seen: unknown, decisionId: string): boolean {
  return (seen as CashPurchase | null)?.reversed_by_decision_id === decisionId;
}

/** Whether a purchase is offered for reversal: not reversed yet, by one who may record here, at a facility not known to be closed. */
export function cashReversible(p: { readonly reversed_by_decision_id: string | null }, rights: CashPurchaseRights,
                               status: 'open' | 'closed' | null): boolean {
  return rights.records && p.reversed_by_decision_id === null && status !== 'closed';
}

// --- the day -----------------------------------------------------------------

/** The calendar day a moment falls on, read in `timeZone`: 'YYYY-MM-DD'. "Today" is Riyadh's, never UTC's. */
export function dayIn(now: Date, timeZone: string = REPORT_TIME_ZONE): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
