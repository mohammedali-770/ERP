/**
 * What the production function asks the database: 0028's nine runtime routes, one method
 * each.
 *
 * As ./branch-orders-db.ts: every method takes the actor FIRST and as its own argument,
 * never inside an input object. The only caller is ./production.ts, which passes
 * `session.personId` there and nothing else (ADR-0025). The decision time is not a
 * parameter: the driver passes the database's now().
 *
 * WHERE A WRITE ACTS FROM is stated. A recipe is set from a factory or, null, the
 * organisation (ADR-0036 §6); a batch is recorded and reversed at its factory, always
 * named, as every stock write's (ADR-0029's step 2 addendum).
 *
 * A QUANTITY IS DECIMAL TEXT, both ways: "4.5", never the number 4.5. 0028 answers its
 * quantities as text already, and inside its jsonb too.
 *
 * A MOMENT is text with its offset, or null for the database's own clock. A DAY is
 * 'YYYY-MM-DD' text, never a Date: a date read as a JavaScript Date is UTC midnight, a day
 * early in Riyadh.
 */

/** One line a recipe or a batch states: a pack by id and a quantity as decimal text. */
export interface ProductionLine {
  readonly item_unit_id: string;
  /** Decimal text, in the pack. Above nothing on a recipe; "0" allowed on a batch's recipe item. 0028's rules. */
  readonly quantity: string;
}

/** One item with a recipe, as erp.recipes() lists it: the version in force, and the next set ahead. */
export interface RecipeRow {
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  readonly item_status: string;
  /** The version in force, or null where only one set ahead stands. */
  readonly recipe_id: string | null;
  readonly yield_unit_id: string | null;
  readonly unit_key: string | null;
  readonly factor: string | null;
  readonly yield_quantity: string | null;
  readonly yield_base: string | null;
  readonly effective_from: string | null;
  /** 0 where no version is in force. */
  readonly line_count: number;
  readonly next_recipe_id: string | null;
  readonly next_effective_from: string | null;
}

/** One version of an item's recipe, as erp.item_recipes() lists it, newest first. */
export interface RecipeVersion {
  readonly recipe_id: string;
  readonly yield_unit_id: string;
  readonly unit_key: string;
  readonly factor: string;
  readonly yield_quantity: string;
  readonly yield_base: string;
  readonly effective_from: string;
  readonly status: 'active' | 'withdrawn';
  readonly in_force: boolean;
  readonly as_of_decision_id: string;
  readonly set_by: string;
  readonly set_at: string;
  readonly set_reason: string;
  readonly set_decision_id: string;
  /** The version's lines, as 0028's jsonb: each its pack, item and quantities as text. */
  readonly lines: unknown;
}

/** What a quantity of an item needs, per recipe line, as erp.production_requirements() answers. */
export interface RequirementRow {
  readonly recipe_id: string;
  readonly line_no: number;
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  /** The pack the recipe states the line in. */
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly factor: string;
  /** In the base unit, as decimal text. */
  readonly expected_base: string;
  /** What the factory holds now, in the base unit, as decimal text. */
  readonly on_hand: string;
}

/** One batch, as erp.production_batches() lists it. */
export interface BatchRow {
  readonly batch_id: string;
  readonly business_date: string;
  readonly produced_at: string;
  readonly state: 'recorded' | 'reversed';
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly quantity: string;
  readonly base_quantity: string;
  readonly recipe_id: string;
  readonly line_count: number;
  readonly recorded_by: string;
  readonly as_of_decision_id: string;
}

/**
 * One batch of a period with how far its use strayed from its recipe, as 0036's
 * erp.production_yield() answers it (ADR-0044). Percentages are decimal text to one place.
 */
export interface YieldRow {
  readonly batch_id: string;
  readonly business_date: string;
  readonly produced_at: string;
  readonly state: 'recorded' | 'reversed';
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  /** Decimal text, in the item's base unit. */
  readonly base_quantity: string;
  readonly line_count: number;
  /** Lines past the tolerance either way, or naming an item the recipe does not. */
  readonly lines_off: number;
  readonly unplanned_lines: number;
  /** The line that strayed furthest, or null where no line said anything. */
  readonly worst_line_no: number | null;
  readonly worst_item_code: string | null;
  /** Signed decimal text such as '6.7' or '-10.0'; null for an item the recipe does not name. */
  readonly worst_percent: string | null;
  /** The tolerance the database checked against, in percent, as text. */
  readonly tolerance_percent: string;
  readonly flagged: boolean;
}

export interface RequirementsQuery {
  readonly facilityId: string | null;
  readonly itemUnitId: string;
  readonly quantity: string;
  /** The moment whose version is asked, or null for now. */
  readonly at: string | null;
}

export interface BatchesQuery {
  readonly facilityId: string | null;
  /** The first day, and the day after the last. */
  readonly from: string;
  readonly to: string;
}

export interface SetRecipe {
  readonly decisionId: string;
  /** A factory, or null for the organisation. */
  readonly facilityId: string | null;
  /** The version's own id, minted by the console with the decision's (I-1). */
  readonly recipeId: string;
  readonly yieldUnitId: string;
  /** Decimal text, in the yield's pack. */
  readonly yieldQuantity: string;
  readonly lines: readonly ProductionLine[];
  /** When it is in force from, or null for now. Never before now: 0028's rule. */
  readonly effectiveFrom: string | null;
  readonly reason: string;
}

export interface WithdrawRecipe {
  readonly decisionId: string;
  readonly facilityId: string | null;
  readonly recipeId: string;
  readonly reason: string;
}

export interface RecordBatch {
  /** A stock decision's id too: a batch is a stock movement (ADR-0036 §5). */
  readonly decisionId: string;
  /** The factory. Always named. */
  readonly facilityId: string;
  readonly batchId: string;
  /** The pack made. */
  readonly itemUnitId: string;
  readonly quantity: string;
  /** What was used: every recipe item, "0" where none was, and anything else besides. */
  readonly lines: readonly ProductionLine[];
  /** When it was made, or null for now. */
  readonly producedAt: string | null;
  readonly note: string | null;
  /** D1: why stock may go below zero; or null. */
  readonly overrideReason: string | null;
}

export interface ReverseBatch {
  readonly decisionId: string;
  readonly facilityId: string;
  readonly batchId: string;
  readonly note: string;
  readonly overrideReason: string | null;
}

/** One product ordered from a factory for a day, as 0041's erp.production_plan() answers it (ADR-0051 §4). */
export interface PlanRow {
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  /** Decimal text, in the base unit. */
  readonly ordered: string;
  readonly orders: number;
  readonly on_hand: string;
  readonly to_make: string;
  /** The recipe in force at the start of the day; null where the item has none. */
  readonly recipe_id: string | null;
}

/** What the plan's products still to make use, per ingredient: erp.production_plan_ingredients(). */
export interface PlanIngredientRow {
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly item_kind: string;
  readonly base_unit_key: string;
  readonly needed: string;
  readonly on_hand: string;
  readonly short: string;
}

export interface ProductionDb {
  recipes(actor: string, facilityId: string | null): Promise<readonly RecipeRow[]>;
  itemRecipes(actor: string, facilityId: string | null, itemId: string): Promise<readonly RecipeVersion[]>;
  productionRequirements(actor: string, query: RequirementsQuery): Promise<readonly RequirementRow[]>;
  productionBatches(actor: string, query: BatchesQuery): Promise<readonly BatchRow[]>;
  productionYield(actor: string, query: BatchesQuery): Promise<readonly YieldRow[]>;
  productionPlan(actor: string, facilityId: string | null, day: string): Promise<{ products: readonly PlanRow[]; ingredients: readonly PlanIngredientRow[] }>;
  getProductionBatch(actor: string, facilityId: string | null, batchId: string): Promise<Record<string, unknown>>;
  setRecipe(actor: string, input: SetRecipe): Promise<void>;
  withdrawRecipe(actor: string, input: WithdrawRecipe): Promise<void>;
  recordProductionBatch(actor: string, input: RecordBatch): Promise<void>;
  reverseProductionBatch(actor: string, input: ReverseBatch): Promise<void>;
}
