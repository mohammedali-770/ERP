/**
 * The home page's logic (module 19, step 3), kept out of .tsx so test/home.test.ts can read it.
 *
 * ONE HOME, MADE OF CARDS (ADR-0040 H1). Which cards a person is shown is 0032's: each is
 * asked as the page it opens asks, where the person is working, and one that page would
 * refuse never comes back. So nothing here decides who sees what. The console only words a
 * card, links it to its page, and shows its count, its oldest moment and its value.
 *
 * A CARD COUNTS, IT DOES NOT LIST (H2). Its link opens the list where the things counted are
 * named, with that page's own right.
 *
 * THE MONTH IS RIYADH'S, its first day as 'YYYY-MM-DD', read off the clock here as the report
 * page reads it (branch-order-reports.ts, monthOf), never left to the edge's UTC clock.
 *
 * ASKED ON THE PERSON'S DOING, NEVER ON A TIMER: when the home opens, when the facility worked
 * at changes, and when they press Refresh. Every request moves the session's idle clock
 * (0014), so a home that polled would keep an unattended console signed in, as the bell would
 * (ADR-0030's step 3 addendum).
 *
 * Requirements: RPT-P02 · IAM-004 · RPT-006 · PRG-014
 */
import type { HomeCard, HomeCardKey } from './api.ts';
import type { Key } from './i18n.ts';
import { monthOf, REPORT_TIME_ZONE } from './branch-order-reports.ts';

/** 0032's cards, in its order: the edge refuses any other, and test/home.test.ts reads them from the migration. */
export const HOME_CARD_KEYS: readonly HomeCardKey[] = [
  'branch_orders_pending', 'branch_orders_approved', 'branch_orders_dispatched', 'branch_orders_placed_today',
  'purchase_orders_pending', 'purchase_orders_approved', 'stock_low', 'lots_due', 'lots_expired',
  'production_today', 'branch_orders_received', 'items_unorderable', 'items_unsupplied',
];

export interface CardView {
  /** What the card counts. */
  readonly title: Key;
  /** What its count means, said under it. */
  readonly hint: Key;
  /** The page that lists what it counts, as a hash route. */
  readonly href: string;
  /** Whether a count above nought is work waiting, shown as such. */
  readonly attention: boolean;
}

/**
 * How each card is worded and where it leads. Lots have no page of their own yet (module 14,
 * step 3): their cards open the stock page, which holds the items they are of.
 */
export const CARD_VIEWS: Readonly<Record<HomeCardKey, CardView>> = {
  branch_orders_pending: { title: 'home_branch_orders_pending', hint: 'home_branch_orders_pending_hint', href: '#branch_orders', attention: true },
  branch_orders_approved: { title: 'home_branch_orders_approved', hint: 'home_branch_orders_approved_hint', href: '#branch_orders', attention: true },
  branch_orders_dispatched: { title: 'home_branch_orders_dispatched', hint: 'home_branch_orders_dispatched_hint', href: '#branch_orders', attention: true },
  branch_orders_placed_today: { title: 'home_branch_orders_placed_today', hint: 'home_branch_orders_placed_today_hint', href: '#branch_orders', attention: false },
  purchase_orders_pending: { title: 'home_purchase_orders_pending', hint: 'home_purchase_orders_pending_hint', href: '#purchase_orders', attention: true },
  purchase_orders_approved: { title: 'home_purchase_orders_approved', hint: 'home_purchase_orders_approved_hint', href: '#purchase_orders', attention: true },
  stock_low: { title: 'home_stock_low', hint: 'home_stock_low_hint', href: '#stock_alerts', attention: true },
  lots_due: { title: 'home_lots_due', hint: 'home_lots_due_hint', href: '#current_stock', attention: true },
  lots_expired: { title: 'home_lots_expired', hint: 'home_lots_expired_hint', href: '#current_stock', attention: true },
  production_today: { title: 'home_production_today', hint: 'home_production_today_hint', href: '#production/batches', attention: false },
  branch_orders_received: { title: 'home_branch_orders_received', hint: 'home_branch_orders_received_hint', href: '#branch_order_reports', attention: false },
  items_unorderable: { title: 'home_items_unorderable', hint: 'home_items_unorderable_hint', href: '#transfer_prices', attention: true },
  items_unsupplied: { title: 'home_items_unsupplied', hint: 'home_items_unsupplied_hint', href: '#replenishment_sources', attention: true },
};

/** The month the home asks about: Riyadh's, by its first day. */
export function homeMonth(now: Date, timeZone: string = REPORT_TIME_ZONE): string {
  return `${monthOf(now, timeZone)}-01`;
}

/** Whether a card is work waiting now: something counted, on a card that counts work. */
export function needsAttention(card: HomeCard): boolean {
  return CARD_VIEWS[card.card].attention && card.total > 0;
}

/** The cards as the edge answered them, in 0032's order, any unknown one dropped. */
export function cardsInOrder(cards: readonly HomeCard[]): HomeCard[] {
  const known = cards.filter((c) => Object.hasOwn(CARD_VIEWS, c.card));
  return HOME_CARD_KEYS.flatMap((k) => known.filter((c) => c.card === k));
}
