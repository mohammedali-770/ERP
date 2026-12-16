/**
 * The change log's database seam (0036's erp.change_log(), ADR-0045). Plain TypeScript, so
 * Node typechecks and tests the router; ../_deno/db.ts is the one implementation.
 */

/** The sources 0036 knows, in the order the console lists them. */
export const CHANGE_LOG_SOURCES = [
  'item', 'supplier', 'transfer_price', 'facility', 'stock', 'stock_minimum', 'purchase_order', 'purchase_limit',
  'production', 'recipe', 'lot_rule', 'replenishment_source', 'order_cutoff',
] as const;
export type ChangeLogSource = (typeof CHANGE_LOG_SOURCES)[number];

/** One recorded decision, as erp.change_log() answers it. */
export interface ChangeLogRow {
  readonly source: ChangeLogSource;
  readonly decision_id: string;
  readonly kind: string;
  readonly decided_at: string;
  /**
   * decided_at to the microsecond, as ISO text in UTC: what a next page resumes after. A
   * JavaScript Date keeps milliseconds only, so a cursor taken from decided_at would skip or
   * repeat rows decided within the same millisecond (as the bell's, ADR-0030's step 2 addendum).
   */
  readonly cursor_at: string;
  /** An id; names are read on the console, as every history does (SUP-007). */
  readonly actor_id: string;
  /** What a row links to: the item, supplier, order, batch… or the stock decision itself. */
  readonly record_id: string;
  readonly record_code: string | null;
  readonly record_name_en: string | null;
  readonly record_name_ar: string | null;
  readonly facility_id: string | null;
  readonly reason: string | null;
}

export interface ChangeLogQuery {
  /** The facility worked at, or null for the organisation. */
  readonly facilityId: string | null;
  readonly source: ChangeLogSource;
  /** The first day, and the day after the last. */
  readonly from: string;
  readonly to: string;
  readonly search: string | null;
  readonly mineOnly: boolean;
  /** The last row read, or both null for the first page. */
  readonly beforeAt: string | null;
  readonly beforeId: string | null;
  readonly limit: number;
}

export interface ChangeLogDb {
  changeLog(actor: string, query: ChangeLogQuery): Promise<readonly ChangeLogRow[]>;
}
