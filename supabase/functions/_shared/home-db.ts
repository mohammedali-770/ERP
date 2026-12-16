/**
 * What the home function asks the database: 0037's cards, one method (module 19, step 2).
 *
 * As ./branch-order-reports-db.ts: the actor comes FIRST and as its own argument, never
 * inside a query object. The only caller is ./home.ts, which passes `session.personId`
 * there and nothing else (ADR-0025).
 *
 * WHERE THE HOME IS READ FROM is the facility worked at, or null for the organisation. Which
 * cards come back is 0037's: each is asked exactly as the page it opens asks, and one that
 * page would refuse is left out, never sent as nought (ADR-0040 H1). The edge passes the
 * list on as it came, in 0037's order.
 *
 * THE MONTH IS TEXT, 'YYYY-MM-DD', its first day, or null to leave the month's receipts out.
 * It is never a JavaScript Date, and never the edge's own clock, which is UTC (ADR-0040 §4).
 *
 * AN AMOUNT IS A WHOLE NUMBER OF HALALAS, through ./transfer-prices-db.ts's withMinor(), or
 * null on a card that has none.
 */

/** The cards 0037 answers, and nothing else: one the edge does not know is an error. */
export const HOME_CARDS = [
  'branch_orders_pending', 'branch_orders_approved', 'branch_orders_dispatched', 'branch_orders_placed_today',
  'purchase_orders_pending', 'purchase_orders_approved', 'stock_low', 'lots_due', 'lots_expired',
  'production_today', 'branch_orders_received', 'items_unorderable', 'items_unsupplied',
] as const;

export type HomeCardKey = (typeof HOME_CARDS)[number];

/** One card, as erp.home_cards() answers it. */
export interface HomeCard {
  readonly card: HomeCardKey;
  /** How many things are waiting. Nought is an answer; a card not shown is not in the list. */
  readonly total: number;
  /** The oldest of them, a moment with its offset, or null where the card has none. */
  readonly oldest_at: string | null;
  /** Whole halalas, or null where the card has no value. */
  readonly value_minor: number | null;
  readonly currency: string | null;
}

export interface HomeQuery {
  /** The facility worked at, or null for the organisation. */
  readonly facilityId: string | null;
  /** The month's first day, 'YYYY-MM-DD', or null. */
  readonly month: string | null;
}

/** The figures 0044 answers, in its order: one the edge does not know is an error (ADR-0053). */
export const MANAGEMENT_FIGURES = ['sales', 'branch_orders_received', 'purchases', 'losses', 'stock_value'] as const;

export type ManagementFigureKey = (typeof MANAGEMENT_FIGURES)[number];

/**
 * One figure, as erp.management_figures() answers it: this month to the day stated, against the
 * same days last month. A figure the person may not open is not in the list (ADR-0053 M1).
 */
export interface ManagementFigure {
  readonly figure: ManagementFigureKey;
  /** Whole halalas, this month so far. */
  readonly this_minor: number;
  /** Whole halalas, the same days last month. */
  readonly last_minor: number;
  /** True where the figure leaves out something its page would point to (M3). */
  readonly partial: boolean;
  /** The two periods, 'YYYY-MM-DD', each from its first day up to the day after its last. */
  readonly this_from: string;
  readonly this_to: string;
  readonly last_from: string;
  readonly last_to: string;
  readonly currency: string;
}

export interface HomeDb {
  homeCards(actor: string, query: HomeQuery): Promise<readonly HomeCard[]>;
  /** 0044, organisation-wide. The day is text, 'YYYY-MM-DD', never the edge's clock. */
  managementFigures(actor: string, day: string): Promise<readonly ManagementFigure[]>;
}
