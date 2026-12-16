/**
 * The production screens' logic (module 13, step 3), kept out of .tsx so
 * test/production.test.ts can read it.
 *
 * WHERE PRODUCTION IS READ AND DECIDED FROM (ADR-0036 §6). A recipe is read and set at a
 * factory or organisation-wide; 0028 refuses a warehouse, a branch and an office
 * (recipe_at_a_factory), so nothing is offered there. A batch is a stock movement: it is
 * recorded, read and reversed only AT a factory, named on every call, as every stock
 * write's (ADR-0029's step 2 addendum); organisation-wide shows recipes alone.
 *
 * A QUANTITY IS NEVER A FLOAT. It is typed, checked by 0028's own rule (twelve digits, six
 * decimal places, read from the migration by the test), and sent as the decimal text typed.
 * The one sum the console makes — what the recipe expects, shown in the recipe's own pack —
 * is an exact division in BigInt, offered only when it ends within six places; otherwise the
 * line starts blank, with what was expected beside it in the base unit.
 *
 * WHAT THE RECIPE EXPECTED IS NEVER SENT (P3, MFG-006). 0028 works it out from the version in
 * force when the batch was made and keeps it beside what was used. The form starts from it
 * only so the person corrects figures rather than types them.
 *
 * WHAT IS CHECKED HERE IS A COURTESY. 0028 decides every rule: a loop between recipes, a
 * backdated version, a recipe item left unstated, stock going below zero.
 *
 * Requirements: MFG-003 · MFG-005 · MFG-006 · MNU-011 · PRG-014
 */
import type {
  BatchDecision, ProductionBatch, ProductionLineInput, RecipeVersion, RecordBatchInput, ReverseBatchInput, SetRecipeInput,
  ViewerFacility, WithdrawRecipeInput,
} from './api.ts';
import { latinDigits } from './format.ts';
import { holds, stateOf, type NavItem, type Viewer } from './navigation.ts';

/** The capability (0028): read, write; approve is held but asks nothing yet. */
export const PRODUCTION = 'factory.production';

/** What a recipe makes, and a batch: 0028's erp.assert_item_active(…, array['semi_finished', 'finished_product']). */
export const OUTPUT_KINDS: ReadonlySet<string> = new Set(['semi_finished', 'finished_product']);

/** What a recipe or a batch uses (INV-002): 0028's `item_kind not in ('raw_ingredient', 'semi_finished', 'packaging')`. */
export const INPUT_KINDS: ReadonlySet<string> = new Set(['raw_ingredient', 'semi_finished', 'packaging']);

/** 0028's line limit, on a recipe and a batch alike (recipe_lines_are_stated, production_lines_are_stated). */
export const MAX_PRODUCTION_LINES = 100;

/** A note or a reason: 0028's production_note_is_canonical, and every decision log's 500. */
export const MAX_NOTE = 500;

// --- where -------------------------------------------------------------------

export type ProductionPlace =
  | { readonly kind: 'org'; readonly facilityId: null }
  | { readonly kind: 'factory'; readonly facilityId: string; readonly facility: ViewerFacility }
  | { readonly kind: 'none' };

/** A factory, or the organisation; never a warehouse, a branch, an office, or a facility not in the session. */
export function productionPlace(facilityId: string | null, facility: ViewerFacility | undefined): ProductionPlace {
  if (facilityId === null) return { kind: 'org', facilityId: null };
  if (facility === undefined || facility.facility_type !== 'factory') return { kind: 'none' };
  return { kind: 'factory', facilityId, facility };
}

export interface ProductionRights {
  /** Recipes are read here: 0028's read on production and items, at a factory or organisation-wide. */
  readonly seesRecipes: boolean;
  /** A version is set or withdrawn here: write on production, where it admits new work. */
  readonly setsRecipes: boolean;
  /** Batches are read here: at a factory only. */
  readonly seesBatches: boolean;
  /**
   * A batch is recorded or reversed here: write on production and on stock, at a factory,
   * and read on stock, which the form's first figures — what the factory holds — ask.
   */
  readonly recordsBatches: boolean;
}

export const NO_PRODUCTION_RIGHTS: ProductionRights = { seesRecipes: false, setsRecipes: false, seesBatches: false, recordsBatches: false };

function admits(viewer: Viewer, capability: string, action: 'write'): boolean {
  const state = stateOf(viewer, capability);
  return !viewer.preview && (state === 'enabled' || state === 'pilot') && holds(viewer, capability, action);
}

/**
 * The rights where the person works, from a viewer computed there, as 0028 asks there. `entry`
 * is the menu's, whose visibility is every production read's gate: production and items.
 */
export function productionRights(place: ProductionPlace, viewer: Viewer, entry: NavItem,
                                 itemIsVisible: (item: NavItem, viewer: Viewer) => boolean): ProductionRights {
  if (place.kind === 'none') return NO_PRODUCTION_RIGHTS;
  const seesRecipes = itemIsVisible(entry, viewer);
  const seesBatches = seesRecipes && place.kind === 'factory';
  return {
    seesRecipes,
    setsRecipes: seesRecipes && admits(viewer, PRODUCTION, 'write'),
    seesBatches,
    recordsBatches: seesBatches && admits(viewer, PRODUCTION, 'write') && admits(viewer, 'inventory.stock', 'write')
      && holds(viewer, 'inventory.stock', 'read'),
  };
}

// --- quantities --------------------------------------------------------------

/**
 * A quantity as typed: up to twelve digits and six decimal places, 0028's rule
 * (erp.recipe_quantity()), with Arabic-Indic digits read. More than nothing, unless `zero`
 * allows "0": a batch states a recipe item it used none of.
 */
export function productionQuantity(raw: string, zero: boolean): { ok: true; value: string } | { ok: false } {
  const v = latinDigits(raw).trim();
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(v)) return { ok: false };
  if (!zero && /^0+(\.0+)?$/.test(v)) return { ok: false };
  return { ok: true, value: v };
}

/** A non-negative decimal as a BigInt scaled by 10^scale, or null when it is not one or has more places. */
function scaled(v: string, scale: number): bigint | null {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(v.trim());
  if (m === null) return null;
  const frac = m[2] ?? '';
  if (frac.length > scale) {
    if (!/^0*$/.test(frac.slice(scale))) return null;
  }
  return BigInt(m[1]!) * 10n ** BigInt(scale) + BigInt((frac.slice(0, scale)).padEnd(scale, '0') || '0');
}

function decimalOf(n: bigint, scale: number): string {
  const s = n.toString().padStart(scale + 1, '0');
  const whole = s.slice(0, s.length - scale);
  const frac = s.slice(s.length - scale).replace(/0+$/, '');
  return frac === '' ? whole : `${whole}.${frac}`;
}

/**
 * `numerator / denominator` as decimal text, when it ends within `places` decimal places;
 * null when it does not, or either is not a non-negative decimal, or the denominator is 0.
 * In BigInt: 4.5 / 0.3 is 15, never 14.999999999999998.
 */
export function divideExact(numerator: string, denominator: string, places = 6): string | null {
  const SCALE = 12;
  const a = scaled(numerator, SCALE);
  const b = scaled(denominator, SCALE);
  if (a === null || b === null || b === 0n) return null;
  const top = a * 10n ** BigInt(places);
  if (top % b !== 0n) return null;
  return decimalOf(top / b, places);
}

/**
 * What a recipe line expects, in its own pack: the base quantity over the pack's factor,
 * when that is exact to six places (0028's rule for a quantity); otherwise blank, for the
 * person to state in the pack they used.
 */
export function expectedInPack(expectedBase: string, factor: string): string {
  const q = divideExact(expectedBase, factor);
  return q === null ? '' : q;
}

// --- lines -------------------------------------------------------------------

/** One line as a form holds it: the item, the pack chosen, the quantity as typed. */
export interface DraftProductionLine {
  readonly itemId: string;
  readonly itemUnitId: string;
  readonly quantity: string;
}

export type ProductionLineProblem =
  | { readonly kind: 'no_lines' }
  | { readonly kind: 'too_many' }
  | { readonly kind: 'pack'; readonly line: number }
  | { readonly kind: 'quantity'; readonly line: number }
  | { readonly kind: 'output'; readonly line: number }
  | { readonly kind: 'repeat'; readonly line: number; readonly first: number };

export type ProductionLines = { ok: true; value: ProductionLineInput[] } | { ok: false; problem: ProductionLineProblem };

/**
 * The lines a form sends: each a chosen pack and a quantity as decimal text, and nothing
 * else. One line per ITEM, whatever its pack (recipe_line_item_once,
 * production_line_item_once); never the item made (…_line_is_its_output). On a recipe
 * every line is more than nothing; on a batch, a line of the recipe may be "0" — it was
 * stated, and none was used — and any other is more than nothing, or left out.
 * A problem names its line, counted from 1 as a person reads it.
 */
export function productionLines(drafts: readonly DraftProductionLine[], outputItemId: string,
                                zeroAllowed: (itemId: string) => boolean): ProductionLines {
  if (drafts.length === 0) return { ok: false, problem: { kind: 'no_lines' } };
  if (drafts.length > MAX_PRODUCTION_LINES) return { ok: false, problem: { kind: 'too_many' } };
  const seen = new Map<string, number>();
  const lines: ProductionLineInput[] = [];
  for (const [i, d] of drafts.entries()) {
    const line = i + 1;
    if (d.itemId === outputItemId) return { ok: false, problem: { kind: 'output', line } };
    const first = seen.get(d.itemId);
    if (first !== undefined) return { ok: false, problem: { kind: 'repeat', line, first } };
    seen.set(d.itemId, line);
    if (d.itemUnitId === '') return { ok: false, problem: { kind: 'pack', line } };
    const q = productionQuantity(d.quantity, zeroAllowed(d.itemId));
    if (!q.ok) return { ok: false, problem: { kind: 'quantity', line } };
    lines.push({ item_unit_id: d.itemUnitId, quantity: q.value });
  }
  return { ok: true, value: lines };
}

/** A recipe's lines: none may be 0. */
export function recipeLines(drafts: readonly DraftProductionLine[], outputItemId: string): ProductionLines {
  return productionLines(drafts, outputItemId, () => false);
}

/** A batch's lines: an item of the recipe in force may be "0"; any other is more than nothing. */
export function batchLines(drafts: readonly DraftProductionLine[], outputItemId: string, recipeItems: ReadonlySet<string>): ProductionLines {
  return productionLines(drafts, outputItemId, (id) => recipeItems.has(id));
}

// --- versions ----------------------------------------------------------------

export type VersionState = 'in_force' | 'ahead' | 'superseded' | 'withdrawn';

/** How a version stands now: in force, set ahead, superseded by a later one, or withdrawn. */
export function versionState(v: Pick<RecipeVersion, 'status' | 'in_force' | 'effective_from'>, now: number): VersionState {
  if (v.status === 'withdrawn') return 'withdrawn';
  if (v.in_force) return 'in_force';
  return Date.parse(v.effective_from) > now ? 'ahead' : 'superseded';
}

/**
 * Whether a version is offered for withdrawal: only one set ahead, before its moment (P1);
 * 0028 refuses one in effect (recipe_in_effect) and a withdrawal is final.
 */
export function withdrawable(v: Pick<RecipeVersion, 'status' | 'in_force' | 'effective_from'>, now: number): boolean {
  return versionState(v, now) === 'ahead';
}

/** Whether a version list read after a lost answer holds the version that request set, by its own id. */
export function holdsVersion(seen: unknown, recipeId: string): boolean {
  return Array.isArray(seen) && seen.some((v: RecipeVersion) => v.recipe_id === recipeId);
}

/** Whether a version list holds a withdrawal by its decision: the version's stamp is the decision that withdrew it. */
export function holdsWithdrawal(seen: unknown, decisionId: string): boolean {
  return Array.isArray(seen) && seen.some((v: RecipeVersion) => v.status === 'withdrawn' && v.as_of_decision_id === decisionId);
}

/** Whether a batch read after a lost answer holds the decision in doubt. */
export function batchHoldsDecision(seen: unknown, decisionId: string): boolean {
  const decisions = (seen as ProductionBatch | null)?.decisions;
  return Array.isArray(decisions) && decisions.some((d: BatchDecision) => d.decision_id === decisionId);
}

// --- bodies ------------------------------------------------------------------

const optional = (v: string): string | null => (v.trim() === '' ? null : v.trim());

/**
 * A version: the ids the form minted when it opened, where it is decided from (a factory or
 * null for the organisation, always stated), what it yields and its lines.
 */
export function setRecipeBody(ids: { decision_id: string; recipe_id: string }, f: {
  facilityId: string | null; yieldUnitId: string; yieldQuantity: string; lines: readonly ProductionLineInput[];
  effectiveFrom: string | null; reason: string;
}): SetRecipeInput {
  return {
    decision_id: ids.decision_id,
    facility_id: f.facilityId,
    recipe_id: ids.recipe_id,
    yield_unit_id: f.yieldUnitId,
    yield_quantity: f.yieldQuantity,
    lines: f.lines,
    effective_from: f.effectiveFrom,
    reason: f.reason.trim(),
  };
}

/** A withdrawal's body: the version is named in the path, never here. */
export function withdrawRecipeBody(ids: { decision_id: string }, f: { facilityId: string | null; reason: string }): WithdrawRecipeInput {
  return { decision_id: ids.decision_id, facility_id: f.facilityId, reason: f.reason.trim() };
}

/** A batch: at its factory, always named. What the recipe expected is 0028's, and never sent. */
export function recordBatchBody(ids: { decision_id: string; batch_id: string }, f: {
  facilityId: string; itemUnitId: string; quantity: string; lines: readonly ProductionLineInput[];
  producedAt: string | null; note: string; overrideReason: string;
}): RecordBatchInput {
  return {
    decision_id: ids.decision_id,
    facility_id: f.facilityId,
    batch_id: ids.batch_id,
    item_unit_id: f.itemUnitId,
    quantity: f.quantity,
    lines: f.lines,
    produced_at: f.producedAt,
    note: optional(f.note),
    override_reason: optional(f.overrideReason),
  };
}

/** A reversal's body: the batch is named in the path, never here. */
export function reverseBatchBody(ids: { decision_id: string }, f: { facilityId: string; note: string; overrideReason: string }): ReverseBatchInput {
  return { decision_id: ids.decision_id, facility_id: f.facilityId, note: f.note.trim(), override_reason: optional(f.overrideReason) };
}

/** 0028's refusals that say the recipe moved under a write: the page reads it again. */
export const RECIPE_MOVED: ReadonlySet<string> = new Set(['production_recipe_moved', 'production_recipe_exists', 'recipe_in_effect',
  'recipe_already_withdrawn', 'recipe_one_per_moment']);
