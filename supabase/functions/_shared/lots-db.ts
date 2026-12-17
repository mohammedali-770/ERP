/**
 * What the lots function asks the database: 0029's two write routes and four reads, one
 * method each.
 *
 * As ./stock-alerts-db.ts: every method takes the actor FIRST and as its own argument, never
 * inside an input object. The only caller is ./lots.ts, which passes `session.personId`
 * there and nothing else (ADR-0025). The decision time is not a parameter: the driver passes
 * the database's now().
 *
 * A RULE IS THE ITEM'S, ORGANISATION-WIDE (ADR-0037 §2): set and clear name no facility, and
 * 0029 asks write on items organisation-wide. The reads name the facility they are asked at,
 * as every read does; lots are read at one facility, always.
 *
 * A QUANTITY IS DECIMAL TEXT, and A DAY IS 'YYYY-MM-DD' TEXT, never a Date: a date read as a
 * JavaScript Date is UTC midnight, a day early in Riyadh.
 */

/** One lot at a facility, as erp.stock_lots() lists it, by item code then first expiry first out. */
export interface LotRow {
  readonly lot_id: string;
  /** <item code>-<yymmdd>-<n>. */
  readonly code: string;
  readonly item_id: string;
  readonly item_code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  /** 'YYYY-MM-DD': the business day it began. */
  readonly begun_on: string;
  /** 'YYYY-MM-DD', or null where unknown. */
  readonly expires_on: string | null;
  /** Decimal text, in the item's base unit. */
  readonly on_hand: string;
  /** By the facility's day: 'expired', 'due', 'in_date' or 'unknown'. */
  readonly expiry_state: string;
  /** Days from the facility's day to its expiry: negative once expired; null where unknown. */
  readonly days_left: number | null;
  readonly warning_days: number | null;
  /** The stock decision kind that began it, or 'opening' for stock held when lots began. */
  readonly begun_kind: string;
  readonly begun_decision_id: string | null;
  readonly as_of_decision_id: string;
  /** The supplier's batch number the receipt line that began it stated, or null (0110). */
  readonly supplier_lot: string | null;
}

/** One line of a lot's story, as erp.lot_trace() answers it, oldest first. */
export interface LotTraceRow {
  /** 'movement', 'made_from' or 'went_into' (MFG-008). */
  readonly relation: string;
  /** Decimal text of an int8. */
  readonly lot_entry_id: string;
  readonly direction: 'in' | 'out';
  /** Decimal text, in the item's base unit. */
  readonly base_quantity: string;
  readonly decision_id: string;
  readonly kind: string;
  readonly occurred_at: string;
  /** 'YYYY-MM-DD'. */
  readonly business_date: string;
  readonly purchase_order_id: string | null;
  readonly branch_order_id: string | null;
  readonly batch_id: string | null;
  readonly other_lot_id: string | null;
  readonly other_lot_code: string | null;
}

/** One item with a lot rule in force, as erp.lot_rules() lists it, by item code. */
export interface LotRuleRow {
  readonly item_id: string;
  readonly code: string;
  readonly item_kind: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_status: string;
  readonly warning_days: number;
  /** Only for a kind a recipe makes. */
  readonly shelf_life_days: number | null;
  readonly as_of_decision_id: string;
  readonly decided_at: string;
}

export interface LotQuery {
  /** Where lots are read. 0029 refuses null: lots are read at one facility (ADR-0029 §8). */
  readonly facilityId: string | null;
  readonly itemId: string | null;
  /** False lists empty lots too. */
  readonly heldOnly: boolean;
}

export interface SetLotRule {
  readonly decisionId: string;
  readonly itemId: string;
  /** 0 to 365: 0029's rule. */
  readonly warningDays: number;
  /** 1 to 3650, or null; only for a kind a recipe makes: 0029's rule. */
  readonly shelfLifeDays: number | null;
  /** The stamp the form read, or null where the item has never had a rule. */
  readonly expectedDecisionId: string | null;
  readonly reason: string;
}

export interface ClearLotRule {
  readonly decisionId: string;
  readonly itemId: string;
  /** The rule in force the form read: never null, since a rule cleared is one that was set. */
  readonly expectedDecisionId: string;
  readonly reason: string;
}

export interface LotsDb {
  stockLots(actor: string, query: LotQuery): Promise<readonly LotRow[]>;
  lotTrace(actor: string, facilityId: string | null, lotId: string): Promise<readonly LotTraceRow[]>;
  lotRules(actor: string, facilityId: string | null): Promise<readonly LotRuleRow[]>;
  /** Every decision about one item's rule, newest first: the read that confirms a retry. */
  lotRuleHistory(actor: string, facilityId: string | null, itemId: string): Promise<readonly Record<string, unknown>[]>;
  setLotRule(actor: string, input: SetLotRule): Promise<void>;
  clearLotRule(actor: string, input: ClearLotRule): Promise<void>;
}
