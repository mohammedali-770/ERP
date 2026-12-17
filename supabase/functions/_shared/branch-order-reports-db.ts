/**
 * What the branch-order-reports function asks the database: 0027's two reports, one method
 * each (module 12, step 2), and 0077's branch scorecard (ADR-0080's step 5 addendum).
 *
 * As ./branch-orders-db.ts: every method takes the actor FIRST and as its own argument,
 * never inside a query object. The only caller is ./branch-order-reports.ts, which passes
 * `session.personId` there and nothing else (ADR-0025).
 *
 * WHERE A REPORT IS READ FROM is the facility worked at: a warehouse or factory, for the
 * orders it supplied, or null for the organisation. A branch is refused by 0027, not here
 * (ADR-0035 R3).
 *
 * A PERIOD IS TWO DAYS AS TEXT, 'YYYY-MM-DD', from the first day to the day after the last.
 * A day is never a JavaScript Date, which is a moment: read in Riyadh, UTC midnight is
 * 3 a.m., and written from one it can land a day early. How long a period may be is 0027's.
 *
 * TWO KINDS OF NUMBER, kept apart, as module 10's:
 *
 *   A QUANTITY IS DECIMAL TEXT: "1.666667", never the number, which a float would round.
 *
 *   AN AMOUNT IS A WHOLE NUMBER OF HALALAS: the driver turns 0027's bigint values into
 *   numbers through ./transfer-prices-db.ts's withMinor(), which refuses one past
 *   Number.MAX_SAFE_INTEGER rather than rounding it.
 */

/** One branch's receipts of one pack from one supplier, as erp.branch_order_item_summary() reads them. */
export interface ItemSummaryRow {
  readonly branch_id: string;
  readonly branch_code: string;
  readonly branch_name_en: string;
  readonly branch_name_ar: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly item_id: string;
  readonly item_code: string;
  readonly item_name_en: string;
  readonly item_name_ar: string;
  readonly base_unit_key: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  /** Decimal text: base units in one pack. */
  readonly factor: string;
  /** How many orders the rows were received on. */
  readonly order_count: number;
  /** Decimal text, in the pack: sent less short less damaged (R2). */
  readonly received_quantity: string;
  /** Decimal text, in the item's base unit, so packs of one item add up. */
  readonly received_base_quantity: string;
  /** Whole halalas, at each line's own price. */
  readonly value_minor: number;
  readonly currency: string;
}

/** One branch's orders received, as erp.branch_order_branch_totals() reads them. */
export interface BranchTotalRow {
  readonly branch_id: string;
  readonly branch_code: string;
  readonly branch_name_en: string;
  readonly branch_name_ar: string;
  readonly order_count: number;
  readonly line_count: number;
  /** Lines priced at nothing: a total made of them says less than it seems to. */
  readonly unpriced_line_count: number;
  readonly value_minor: number;
  readonly currency: string;
}

/** One branch's stock figures, side by side, as erp.branch_scorecard() reads them (0077, W3-G). */
export interface ScorecardRow {
  readonly branch_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  /** 'open' or 'closed': a closed branch keeps its row for the days it traded. */
  readonly status: string;
  /** Business days of the period that have closed under a closing time. */
  readonly days_closed: number;
  /** Closing counts made on those days. */
  readonly closing_counts: number;
  /** Whole halalas at the transfer price (W3-H): waste, damage and expiry, net of reversals. */
  readonly written_off_minor: number;
  /** Whole halalas: usage between closing counts that nothing recorded explains. */
  readonly unexplained_minor: number;
  /** Whole halalas, at each order line's own price: short and damaged on deliveries. */
  readonly shortfall_minor: number;
  /** Items counted at nothing because no pack of theirs had a transfer price. */
  readonly unpriced_items: number;
  readonly currency: string;
}

/** One branch's 100-point score, as erp.branch_scores() reads it (0310, ADR-0310). */
export interface BranchScoreRow {
  readonly branch_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly status: string;
  readonly orders: number;
  /** Whole halalas: what its orders brought usable, at each line's own price. */
  readonly received_minor: number;
  readonly written_off_minor: number;
  /** Waste as a share of received, in tenths of a percent; null where nothing was received. */
  readonly waste_permille: number | null;
  readonly deliveries: number;
  readonly deliveries_with_difference: number;
  readonly closing_counts: number;
  readonly counts_needed: number;
  readonly rejected: number;
  readonly lost_waste: number;
  readonly lost_differences: number;
  readonly lost_no_count: number;
  readonly lost_rejected: number;
  /** null: nothing happened at the branch in the period. */
  readonly score: number | null;
}

/** A period organisation-wide: the scorecard names no facility (W3-I). */
export interface ScorecardPeriod {
  readonly from: string;
  readonly to: string;
}

export interface ReportPeriod {
  /** Where the report is read from: a warehouse or factory, or null for the organisation. */
  readonly facilityId: string | null;
  /** The first day, 'YYYY-MM-DD'. */
  readonly from: string;
  /** The day after the last, 'YYYY-MM-DD'. */
  readonly to: string;
}

export interface ItemSummaryQuery extends ReportPeriod {
  /** One branch, or null for every branch the report reaches. */
  readonly branchId: string | null;
}

export interface BranchOrderReportsDb {
  branchOrderItemSummary(actor: string, query: ItemSummaryQuery): Promise<readonly ItemSummaryRow[]>;
  branchOrderBranchTotals(actor: string, query: ReportPeriod): Promise<readonly BranchTotalRow[]>;
  branchScorecard(actor: string, query: ScorecardPeriod): Promise<readonly ScorecardRow[]>;
  /** 0310: each branch's 100-point score. */
  branchScores(actor: string, query: ScorecardPeriod): Promise<readonly BranchScoreRow[]>;
}
