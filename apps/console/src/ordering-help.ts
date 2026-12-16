/**
 * Ordering help's logic (0041, ADR-0051), kept out of .tsx so test/ordering-help.test.ts can
 * read it: quick fill for a branch order, suggested purchase orders, the factory's plan.
 *
 * EACH ONLY SUGGESTS. A quick fill fills the form's lines and sends nothing; the person still
 * places the order, which 0026 prices and checks. A suggestion links to the purchase order form;
 * a plan lists what to make. Nothing here writes.
 *
 * A DAY IS STATED. The day an order will be for is worked out as 0024's erp.order_day_for()
 * does — the supplier's calendar day, the next one from its cut-off — and the plan's day is
 * Riyadh's tomorrow until another is picked. Neither is left to the edge's clock.
 *
 * Requirements: INV-015 · MFG-003 · PRG-014
 */
import type { CatalogueRow, QuickFillRow, SuggestionRow } from './api.ts';
import { addDays, isDay } from './branch-order-reports.ts';
import type { DraftBranchLine } from './branch-orders.ts';
import { latinDigits } from './format.ts';

/** The calendar day and time of day at `now` in a time zone, as 'YYYY-MM-DD' and 'HH:MM:SS'. */
function local(now: Date, timeZone: string): { day: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return { day: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}:${get('second')}` };
}

/**
 * The day an order placed now would be for, as 0024's erp.order_day_for(): the supplier's
 * calendar day, or the next one from its cut-off on. A cut-off is 'HH:MM' or 'HH:MM:SS', or null.
 */
export function orderDayFor(now: Date, timeZone: string, cutoff: string | null): string {
  const { day, time } = local(now, timeZone);
  if (cutoff === null) return day;
  const c = cutoff.length === 5 ? `${cutoff}:00` : cutoff;
  return time >= c ? addDays(day, 1) : day;
}

/** Riyadh's tomorrow: the day a factory plans for unless another is picked. */
export function planDayDefault(now: Date): string {
  return addDays(local(now, 'Asia/Riyadh').day, 1);
}

/** A day picked for the plan: any real calendar day. 0041 reads it as stated. */
export function planDay(raw: string): string | null {
  const day = latinDigits(raw).trim();
  return isDay(day) ? day : null;
}

/**
 * A quick fill's lines as the order form's drafts: only packs the supplier's catalogue offers
 * at a price now, since 0026 refuses any other; the rest are counted so the page can say so.
 */
export function quickFillDrafts(rows: readonly QuickFillRow[], catalogue: readonly CatalogueRow[]):
  { lines: DraftBranchLine[]; dropped: number } {
  const priced = new Set(catalogue.filter((c) => c.price_minor !== null).map((c) => c.item_unit_id));
  const lines = rows.filter((r) => priced.has(r.item_unit_id)).map((r) => ({ itemUnitId: r.item_unit_id, quantity: r.quantity }));
  return { lines, dropped: rows.length - lines.length };
}

/** Whether decimal text is more than nothing, without a float. */
export function isPositive(text: string): boolean {
  return /^\d*\.?\d+$/.test(text) && /[1-9]/.test(text);
}

/** The suggestions with something to buy first, as 0041 orders them; or only those. */
export function suggestionsShown(rows: readonly SuggestionRow[], toBuyOnly: boolean): SuggestionRow[] {
  return toBuyOnly ? rows.filter((r) => isPositive(r.suggested)) : [...rows];
}

/** The days use may be read over, as 0041's suggestion_days allows. */
export const SUGGESTION_DAYS = [7, 14, 28, 56, 91] as const;
