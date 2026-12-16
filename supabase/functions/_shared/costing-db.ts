/**
 * What the costing function asks the database: 0033's one write route and two reads, one
 * method each.
 *
 * As ./lots-db.ts: every method takes the actor FIRST and as its own argument, never inside an
 * input object. The only caller is ./costing.ts, which passes `session.personId` there and
 * nothing else (ADR-0025). The decision time is not a parameter: the driver passes the
 * database's now().
 *
 * MONEY IS WHOLE HALALAS, as a JSON number; a unit cost, halalas per base unit to six places,
 * is DECIMAL TEXT, as a quantity is: neither passes through a float on the way in or out.
 */

/** One warehouse or factory and item, as erp.stock_valuation() lists them. */
export interface ValuationRow {
  readonly facility_id: string;
  readonly facility_code: string;
  readonly item_id: string;
  readonly code: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_status: string;
  /** Decimal text, in the item's base unit. */
  readonly on_hand: string;
  /** Whole halalas. */
  readonly value_minor: number;
  /** Decimal text, halalas per base unit; null where the item has never had a cost here (C3). */
  readonly unit_cost: string | null;
  readonly has_cost: boolean;
  /** The latest cost a person set here: a set's stamp. Null where none ever was. */
  readonly cost_decision_id: string | null;
  /** Decimal text of an int8. */
  readonly as_of_cost_entry_id: string;
  readonly updated_at: string;
}

/** One line of an item's cost card, as erp.stock_cost_history() answers it, newest first. */
export interface CostEntryRow {
  /** Decimal text of an int8: what a page ends before. */
  readonly cost_entry_id: string;
  /** 'in', 'out' or 'cost_set'. */
  readonly movement: string;
  /** The stock decision's kind, or 'cost_set'. */
  readonly kind: string;
  readonly stock_decision_id: string | null;
  readonly cost_decision_id: string | null;
  readonly occurred_at: string;
  readonly base_quantity: string;
  /** 'purchase', 'production', 'dispatch', 'reversal', 'average', 'last_cost', 'none' or 'cost_set'. */
  readonly basis: string;
  readonly value_minor: number;
  /** Signed whole halalas. */
  readonly adjustment_minor: number;
  readonly on_hand_after: string;
  readonly value_after_minor: number;
  readonly unit_cost_after: string | null;
  /** A cost set's pack and price per pack; null on a stock entry. */
  readonly unit_key: string | null;
  readonly price_minor: number | null;
  readonly reason: string;
  readonly actor_id: string;
  readonly costed_at: string;
}

export interface CostHistoryQuery {
  /** 0033 refuses null: a cost card is one facility's. */
  readonly facilityId: string | null;
  readonly itemId: string;
  /** Decimal text of an int8, or null for the newest. */
  readonly beforeEntryId: string | null;
  readonly limit: number;
}

export interface SetStockCost {
  readonly decisionId: string;
  /** Always a facility: a cost is a warehouse's or a factory's own. */
  readonly facilityId: string;
  /** The pack the cost is per. */
  readonly itemUnitId: string;
  /** Whole halalas per pack, before VAT; 0033's range. */
  readonly priceMinor: number;
  /** The latest cost set here the form read, or null where none ever was. */
  readonly expectedDecisionId: string | null;
  readonly reason: string;
}

/** What one item lost at one facility in a period for one reason, as 0040's erp.stock_losses() answers it. */
export interface LossRow {
  readonly facility_id: string;
  readonly facility_code: string;
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  /** 'waste', 'damage', 'expiry' or 'count_shortfall'. */
  readonly reason: string;
  /** Entries less the reversals of them. */
  readonly entries: number;
  /** Decimal text, in the item's base unit, net of reversals. */
  readonly base_quantity: string;
  /** Whole halalas: what the entries took out at cost. */
  readonly value_minor: number;
  /** Decimal text: the part lost while the item had no cost, counted at nothing (C3). */
  readonly unpriced_base_quantity: string;
}

/** One item's stock at one facility at the end of a day, as known now: 0040's erp.stock_value_on(). */
export interface ValueOnRow {
  readonly facility_id: string;
  readonly facility_code: string;
  readonly item_id: string;
  readonly code: string;
  readonly item_kind: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  /** Decimal text, in the item's base unit. */
  readonly on_hand: string;
  /** Whole halalas. */
  readonly value_minor: number;
  /** False while the item had never had a cost there by that day (C3). */
  readonly has_cost: boolean;
}

export interface LossesQuery {
  readonly facilityId: string | null;
  /** 'YYYY-MM-DD': the first day, and the day after the last. */
  readonly from: string;
  readonly to: string;
}

export interface CostingDb {
  stockValuation(actor: string, facilityId: string | null): Promise<readonly ValuationRow[]>;
  stockCostHistory(actor: string, query: CostHistoryQuery): Promise<readonly CostEntryRow[]>;
  setStockCost(actor: string, input: SetStockCost): Promise<void>;
  stockLosses(actor: string, query: LossesQuery): Promise<readonly LossRow[]>;
  stockValueOn(actor: string, facilityId: string | null, day: string): Promise<readonly ValueOnRow[]>;
}
