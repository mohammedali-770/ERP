/**
 * The change log page's logic (Phase 1, gap 16; ADR-0045): which sources it asks, how their
 * answers are laid side by side, and where each row links.
 *
 * Plain TypeScript so `npm test` exercises it (Node cannot load .tsx).
 *
 * NO RIGHT OF ITS OWN. By the owner's decision (2026-12-16) anyone may search the change log,
 * for what they may already see. So the page asks only the sources whose own pages the person
 * would be shown HERE, at the facility worked at, and 0037 asks each with that page's gates.
 * This list hides a door; it does not lock one (CAP-P04).
 *
 * ONE SOURCE A CALL. "Everything" is every source here, each asked for a page after the same
 * row, merged newest first and cut to a page. The rows left over are asked again on the next
 * page, so none is skipped or shown twice: the newest `limit` rows of the union are always
 * among the newest `limit` of each source.
 *
 * Requirements: SUP-007 (names are read here, never kept in a log)
 */
import { CHANGE_LOG_SOURCES, type ChangeLogRow, type ChangeLogSource } from './api.ts';
import type { Key } from './i18n.ts';
import { formatRoute, type Route } from './route.ts';

export { CHANGE_LOG_SOURCES, type ChangeLogSource };

/** A page: 0037 answers at most 200, and this page asks for 50. */
export const CHANGE_LOG_PAGE = 50;

/** What the person may read where they work, as each source's own page decides it. */
export interface ChangeLogHere {
  /** The items list: read on items. Item and lot rule changes. */
  readonly items: boolean;
  readonly suppliers: boolean;
  readonly transferPrices: boolean;
  readonly facilities: boolean;
  /** Stock and its minimums are read only at a warehouse or a factory (0020, 0022). */
  readonly stock: boolean;
  readonly stockAlerts: boolean;
  /** Orders and limits are read only at a warehouse or a factory (0023). */
  readonly purchaseOrders: boolean;
  readonly purchaseLimits: boolean;
  /** Batches at a factory; recipes at a factory or organisation-wide (0028). */
  readonly batches: boolean;
  readonly recipes: boolean;
  readonly replenishmentSources: boolean;
  /** A cut-off is read at its own warehouse or factory (0024). */
  readonly cutoffs: boolean;
}

const OFFERED: Readonly<Record<ChangeLogSource, (h: ChangeLogHere) => boolean>> = {
  item: (h) => h.items,
  supplier: (h) => h.suppliers,
  transfer_price: (h) => h.transferPrices,
  facility: (h) => h.facilities,
  stock: (h) => h.stock,
  stock_minimum: (h) => h.stockAlerts,
  purchase_order: (h) => h.purchaseOrders,
  purchase_limit: (h) => h.purchaseLimits,
  production: (h) => h.batches,
  recipe: (h) => h.recipes,
  lot_rule: (h) => h.items,
  replenishment_source: (h) => h.replenishmentSources,
  order_cutoff: (h) => h.cutoffs,
};

/** The sources asked here, in the page's order. */
export function changeLogSources(here: ChangeLogHere): ChangeLogSource[] {
  return CHANGE_LOG_SOURCES.filter((s) => OFFERED[s](here));
}

export const SOURCE_KEY: Readonly<Record<ChangeLogSource, Key>> = {
  item: 'items',
  supplier: 'suppliers',
  transfer_price: 'transfer_prices',
  facility: 'facilities',
  stock: 'current_stock',
  stock_minimum: 'stock_alerts',
  purchase_order: 'purchase_orders',
  purchase_limit: 'purchase_limits',
  production: 'cl_source_batches',
  recipe: 'pr_recipes',
  lot_rule: 'cl_source_lot_rules',
  replenishment_source: 'replenishment_sources',
  order_cutoff: 'order_cutoffs',
};

/**
 * Every kind each source's log records, as its migration's check states it. The console test
 * reads the migrations, so a kind added there without a word here fails `npm test`.
 */
export const KINDS: Readonly<Record<ChangeLogSource, readonly string[]>> = {
  item: ['item_created', 'item_amended', 'item_status_changed', 'unit_added', 'unit_retired'],
  supplier: ['supplier_created', 'supplier_amended', 'supplier_status_changed', 'supplier_contact_changed',
    'supply_added', 'supply_amended', 'supply_retired'],
  transfer_price: ['price_set', 'price_withdrawn'],
  facility: ['facility_recorded', 'facility_created', 'facility_amended', 'facility_located', 'facility_status_changed'],
  stock: ['count', 'adjustment', 'waste', 'damage', 'expiry', 'reversal', 'receipt', 'dispatch', 'return', 'production', 'supplier_return',
    'transfer_out', 'transfer_in', 'transfer_back', 'delivery_in', 'till_sale'],
  stock_minimum: ['minimum_set', 'minimum_cleared'],
  purchase_order: ['order_raised', 'order_approved', 'order_rejected', 'order_cancelled', 'order_closed'],
  purchase_limit: ['limit_set', 'limit_cleared'],
  production: ['batch_recorded', 'batch_reversed'],
  recipe: ['recipe_set', 'recipe_withdrawn'],
  lot_rule: ['lot_rule_set', 'lot_rule_cleared'],
  replenishment_source: ['source_set', 'source_cleared'],
  order_cutoff: ['cutoff_set', 'cutoff_cleared'],
};

/**
 * The word for a change, as its own page says it. Stock's kinds are its own table's
 * (`stock_kind_*`); the rest are `kind_*`. A kind not known here is shown as recorded.
 */
export function kindKey(source: ChangeLogSource, kind: string): string {
  return source === 'stock' ? `stock_kind_${kind}` : `kind_${kind}`;
}

/** Newest first: by the moment to the microsecond, then by the decision, as 0037 orders them. */
export function newestFirst(a: ChangeLogRow, b: ChangeLogRow): number {
  // cursor_at is fixed-width UTC text, so it orders as the moment does; a uuid orders as its
  // lower-case text, as PostgreSQL compares it byte by byte.
  if (a.cursor_at !== b.cursor_at) return a.cursor_at < b.cursor_at ? 1 : -1;
  const x = a.decision_id.toLowerCase();
  const y = b.decision_id.toLowerCase();
  return x === y ? 0 : x < y ? 1 : -1;
}

export interface MergedPage {
  readonly rows: readonly ChangeLogRow[];
  /** Whether a source may hold older rows: a next page is offered. */
  readonly more: boolean;
}

/**
 * Each source's answer, asked after the same row for `limit` rows, as one page: the newest
 * `limit` of them all. More is offered when any source filled its page, or the union did.
 */
export function mergePages(answers: readonly (readonly ChangeLogRow[])[], limit: number): MergedPage {
  const all = answers.flat().slice().sort(newestFirst);
  // A batch is one decision in two logs, production's and stock's, with one id and one moment.
  // The next page resumes strictly after the last row's moment and id, so a cut between two
  // such rows would lose the second for good: the page runs on to the end of the tie.
  let end = Math.min(limit, all.length);
  const last = all[end - 1];
  while (last !== undefined && end < all.length && newestFirst(all[end]!, last) === 0) end++;
  return { rows: all.slice(0, end), more: all.length > end || answers.some((a) => a.length >= limit) };
}

/** Where the next page resumes: after the last row shown. */
export function cursorAfter(rows: readonly ChangeLogRow[]): { at: string; id: string } | null {
  const last = rows[rows.length - 1];
  return last === undefined ? null : { at: last.cursor_at, id: last.decision_id };
}

/** The page a row opens: its record's, where the console has one. */
export function recordRoute(row: ChangeLogRow): Route | null {
  switch (row.source) {
    case 'item':
    case 'lot_rule': return { screen: 'item', itemId: row.record_id };
    case 'transfer_price': return { screen: 'item_prices', itemId: row.record_id };
    case 'supplier': return { screen: 'supplier', supplierId: row.record_id };
    case 'facility': return { screen: 'facility', targetId: row.record_id };
    case 'stock': return { screen: 'stock_decision', decisionId: row.decision_id };
    case 'stock_minimum': return { screen: 'stock_alert_item', itemId: row.record_id };
    case 'purchase_order': return { screen: 'purchase_order', purchaseOrderId: row.record_id };
    case 'purchase_limit': return { screen: 'purchase_limits' };
    case 'production': return { screen: 'production_batch', batchId: row.record_id };
    case 'recipe': return { screen: 'production_recipe', itemId: row.record_id };
    case 'replenishment_source': return { screen: 'replenishment_source', itemId: row.record_id };
    case 'order_cutoff': return { screen: 'order_cutoff', targetId: row.record_id };
  }
}

export function recordHref(row: ChangeLogRow): string | null {
  const r = recordRoute(row);
  return r === null ? null : formatRoute(r);
}
