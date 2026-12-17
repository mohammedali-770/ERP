/**
 * The side panel (Spicy Meal merge plan, Phase B, 2026-12-17): on a wide screen, a record opened
 * from its list is shown in a panel beside that list, as the Spicy Meal ERP's "peek" does, so
 * the list keeps its place, its search and its filters. On a narrower screen the record is a
 * page of its own, as before.
 *
 * Only reading a record opens beside its list: a new record, an edit or an import is a page of
 * its own on every screen size, so a half-filled form never sits beside a list it could be lost
 * behind. The address is the record's own, so a link, a refresh or Back still opens it.
 *
 * Plain TypeScript, as route.ts is, so `npm test` exercises it.
 */
import type { Route } from './route.ts';

/** The narrowest window, in CSS pixels, that shows a record beside its list. */
export const PEEK_MIN_WIDTH = 1100;

type ListScreen = Route['screen'];

/** Each record screen that opens beside its list, and that list. */
export const PEEK_LISTS: Readonly<Partial<Record<ListScreen, ListScreen>>> = {
  item: 'items',
  supplier: 'suppliers',
  facility: 'facilities',
  stock_item: 'current_stock',
  stock_alert_item: 'stock_alerts',
  costing_item: 'costing',
  invoice: 'invoices',
  payment_request: 'payment_requests',
  payment_change: 'payment_changes',
  supplier_statement: 'supplier_statements',
  recurring_payment: 'recurring_payments',
  petty_cash_box: 'petty_cash',
  maintenance_job: 'maintenance_jobs',
  maintenance_schedule: 'maintenance_schedules',
  maintenance_license: 'maintenance_licenses',
  maintenance_asset: 'maintenance_assets',
  my_job: 'my_jobs',
  branch_transfer: 'branch_transfers',
  purchase_order: 'purchase_orders',
  branch_order: 'branch_orders',
  cash_purchase: 'cash_purchases',
  production_batch: 'production_batches',
  request: 'requests',
  team: 'teams',
  role: 'roles',
  user: 'users',
  capability: 'capabilities',
};

/**
 * The list a record screen opens beside, on a window at least `width` wide; null where the
 * route is no record that opens beside its list, or the window is too narrow.
 */
export function peekList(route: Route, width: number): Route | null {
  if (width < PEEK_MIN_WIDTH) return null;
  const list = PEEK_LISTS[route.screen];
  return list === undefined ? null : ({ screen: list } as Route);
}
