/**
 * Today's count list (gap 6 of the feature comparison): the items at the facility worked at
 * that have gone longest without a count, so a stock-taker counts a few each day and every
 * item comes round. Kept out of .tsx so test/count-list.test.ts can read it; the list is drawn
 * by screens/StockList.tsx.
 *
 * NOTHING NEW IS ASKED OF THE DATABASE. 0020's erp.stock_on_hand() already answers every
 * balance with its last count (stock_balance.last_counted_at, written by the seam); the console
 * reads every page of it, as the person may already, and orders it here. A facility holds
 * hundreds of items, not hundreds of thousands, and a page is 500, so this is one or two reads.
 *
 * What is listed: every item held here whose balance is not nothing, above or below zero; an
 * item standing at nothing has nothing to count, and a count recorded for it would find what
 * the book already says unless something arrived unrecorded, which a movement, not a count,
 * puts right. Never counted comes first, then the oldest count, then by code, so two people
 * reading the list on the same day see the same items in the same order.
 *
 * No quantity is parsed: a balance is compared with nothing by its text (stock.ts, isZero).
 *
 * Requirements: INV-009
 */
import type { StockBalance } from './api.ts';
import { isZero } from './stock.ts';

/** How many items the list may show: a day's counting, never the whole store. */
export const COUNT_LIST_SIZES = [10, 20, 50] as const;
export type CountListSize = (typeof COUNT_LIST_SIZES)[number];

/** The page asked for while reading every balance: the edge's largest (fields.ts, listLimit). */
export const COUNT_LIST_PAGE = 500;

/** Never more pages than this: 10,000 items is far past any warehouse, and a loop must end. */
export const COUNT_LIST_MAX_PAGES = 20;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Never counted first, then the oldest count, then by item code (as 0020 orders codes: byte order). */
export function compareForCount(a: StockBalance, b: StockBalance): number {
  if (a.last_counted_at === null && b.last_counted_at !== null) return -1;
  if (a.last_counted_at !== null && b.last_counted_at === null) return 1;
  if (a.last_counted_at !== null && b.last_counted_at !== null) {
    const d = Date.parse(a.last_counted_at) - Date.parse(b.last_counted_at);
    if (d !== 0) return d;
  }
  return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
}

/** The list: the `size` items held here, not at nothing, longest without a count first. */
export function countList(balances: readonly StockBalance[], size: number): StockBalance[] {
  return balances.filter((b) => !isZero(b.on_hand)).sort(compareForCount).slice(0, size);
}

/** Whole days since the last count, at `now`; null for never counted. Never below 0. */
export function daysSinceCount(lastCountedAt: string | null, now: number): number | null {
  if (lastCountedAt === null) return null;
  return Math.max(0, Math.floor((now - Date.parse(lastCountedAt)) / DAY_MS));
}
