/**
 * The console's navigation, driven by capability state and permission.
 *
 * Plain TypeScript on purpose, not .tsx — Node cannot load .tsx at all (see
 * shell.ts), so this is the only form in which `npm test` can exercise it. The
 * .tsx side attaches icons and screens through the `P` payload without this file
 * importing React.
 *
 * THIS IS NOT A CONTROL. It decides what the menu shows, and nothing else. Every
 * rule here mirrors `erp.assert_permitted()` in
 * supabase/migrations/20261002000100_identity.sql, and the database refuses
 * regardless of what any menu shows — CAP-P04: "the removal of a menu entry or a
 * screen shall never be the only control". supabase/tests/070_identity_test.sql is
 * where that refusal is proved. A bug here can show a user a door; it cannot open
 * one.
 *
 * Shape, carried from the warehouse system's src/navigation.tsx: groups of items,
 * each with an id and a translation key. What changes is the key. The warehouse
 * keyed its menu by role — `Record<role, NavGroup[]>`, 59 entries over 33 pages,
 * the same page written out under several roles. Here there is one list, and each
 * item names the capability and action it needs. A role is just a set of
 * permissions, so the per-role copies disappear.
 *
 * Requirements: CAP-P02 · CAP-P04 · CAP-P06 · CAP-P11 · IAM-003 · IAM-004
 */

/**
 * The capability states, in the order 0010 declares them. The database's
 * `check (state in (…))` is the authority; test/navigation.test.ts reads the
 * migration and fails if this list drifts from it.
 */
export const CAPABILITY_STATES = ['hidden', 'pilot', 'enabled', 'read_only', 'withdrawn'] as const;
export type CapabilityState = (typeof CAPABILITY_STATES)[number];

export type Action = 'read' | 'write' | 'approve';

export interface NavItem<P = unknown> {
  /** Unique across the console; also the URL hash, as in the warehouse system. */
  readonly id: string;
  /** Translation key for the label. */
  readonly labelKey: string;
  /** The capability this screen belongs to. */
  readonly capability: string;
  /** The action needed to see the screen at all. Usually 'read'. */
  readonly action: Action;
  /**
   * Other capabilities the screen reads, each needing read too. A route that asks for
   * read on two capabilities is a door only someone holding both can open, so the entry
   * is shown only to them: shown on one alone, it led to "forbidden" (found in review).
   */
  readonly alsoReads?: readonly string[];
  /**
   * Entries this one follows: it is shown when any of them is, and its own capability is not
   * asked. The change log has no right of its own (the owner, 2026-12-16): each source it
   * lists is asked with its own page's rights, so it is a door exactly where one of those is.
   */
  readonly followsAny?: readonly string[];
  /** Whatever the rendering side needs — an icon, a screen. Never inspected here. */
  readonly payload?: P;
}

export interface NavGroup<P = unknown> {
  readonly labelKey: string;
  readonly items: readonly NavItem<P>[];
}

/** What the menu is computed from. */
export interface Viewer {
  /** Resolved state per capability key. An absent key is hidden (CAP-P02). */
  readonly states: ReadonlyMap<string, CapabilityState>;
  /** Granted permissions, as `capability:action`. */
  readonly permissions: ReadonlySet<string>;
  /**
   * True when an administrator is previewing the console as a role (CAP-P11).
   * The warehouse system's "View as" was screen-only and actions ran with admin
   * rights (src/contexts/AuthContext.tsx:42-43); a preview here is read-only.
   */
  readonly preview: boolean;
}

/** Default-deny, as erp.capability_state_for() is: no recorded state is hidden. */
export function stateOf(viewer: Viewer, capability: string): CapabilityState {
  return viewer.states.get(capability) ?? 'hidden';
}

export function holds(viewer: Viewer, capability: string, action: Action): boolean {
  return viewer.permissions.has(`${capability}:${action}`);
}

/**
 * Whether an item appears. A hidden capability never appears, whatever the viewer
 * holds. read_only and withdrawn DO appear: CAP-P06 says their history stays
 * readable, and hiding it would be the same control that stops new work doing a
 * second job it must not do.
 */
export function itemIsVisible(item: NavItem, viewer: Viewer): boolean {
  if (item.followsAny !== undefined) {
    const followed = item.followsAny;
    return NAVIGATION.some((g) => g.items.some((i) => followed.includes(i.id) && i.followsAny === undefined && itemIsVisible(i, viewer)));
  }
  return stateOf(viewer, item.capability) !== 'hidden' && holds(viewer, item.capability, item.action)
    && (item.alsoReads ?? []).every((c) => stateOf(viewer, c) !== 'hidden' && holds(viewer, c, 'read'));
}

/**
 * Whether an item may start new work: the capability admits it (enabled or pilot,
 * as erp.capability_admits_new_work() says), the viewer holds write, and this is
 * not a preview.
 */
export function itemIsWritable(item: NavItem, viewer: Viewer): boolean {
  if (viewer.preview || item.followsAny !== undefined) return false;
  const state = stateOf(viewer, item.capability);
  return (state === 'enabled' || state === 'pilot') && holds(viewer, item.capability, 'write');
}

/** The menu: invisible items removed, then groups left empty removed. */
export function visibleNavigation<P>(groups: readonly NavGroup<P>[], viewer: Viewer): NavGroup<P>[] {
  return groups
    .map((group) => ({ ...group, items: group.items.filter((item) => itemIsVisible(item, viewer)) }))
    .filter((group) => group.items.length > 0);
}

/**
 * The capabilities the console knows about, as registered by 0010, 0011, 0012, 0016, 0018,
 * 0019, 0020, 0022, 0023, 0024, 0026, 0027, 0028, 0031 and 0034. The screens arrive in Phase 4, module by module, each
 * behind its capability: items (module 1), suppliers (module 2), transfer prices (module 3),
 * facilities (module 4), stock (module 5), stock alerts (module 7), purchase orders
 * (module 8), ordering setup (module 9), branch orders (module 10), branch order reports (module 12), production (module 13), till sales (module 18) and cash purchases and the
 * day's sheet (module 15) have screens; the rest are entries with nothing
 * behind them yet, and stay hidden until their capability is recorded open.
 */
export const NAVIGATION: readonly NavGroup[] = [
  {
    labelKey: 'nav_setup',
    items: [
      { id: 'capabilities', labelKey: 'capabilities', capability: 'platform.capability_admin', action: 'read' },
      // Identity administration (0060, ADR-0070): who holds which role, and what each role may do.
      { id: 'users', labelKey: 'users', capability: 'platform.identity_admin', action: 'read' },
      { id: 'roles', labelKey: 'roles', capability: 'platform.identity_admin', action: 'read' },
      { id: 'facilities', labelKey: 'facilities', capability: 'org.facilities', action: 'read' },
      // Read only, and no right of its own (ADR-0045): shown wherever one of the pages whose
      // changes it lists is; its capability is never asked, and 0037 asks each source's own.
      {
        id: 'change_log', labelKey: 'change_log', capability: 'inventory.items', action: 'read',
        followsAny: ['items', 'transfer_prices', 'current_stock', 'stock_alerts', 'suppliers', 'purchase_orders',
          'purchase_limits', 'replenishment_sources', 'order_cutoffs', 'production', 'facilities'],
      },
    ],
  },
  {
    labelKey: 'nav_inventory',
    items: [
      { id: 'items', labelKey: 'items', capability: 'inventory.items', action: 'read' },
      // Every 0018 read asks for read on items too: a price names an item.
      { id: 'transfer_prices', labelKey: 'transfer_prices', capability: 'inventory.transfer_prices', action: 'read', alsoReads: ['inventory.items'] },
      // Every 0020 read asks for read on items too: a balance names an item.
      { id: 'current_stock', labelKey: 'current_stock', capability: 'inventory.stock', action: 'read', alsoReads: ['inventory.items'] },
      // 0034's erp.stock_day() asks for read on stock and items: the day's sheet is the ledger's, never a supplier's.
      { id: 'stock_day', labelKey: 'stock_day', capability: 'inventory.stock', action: 'read', alsoReads: ['inventory.items'] },
      // 0070's read asks branch stock alone (ADR-0080): a branch's closing time names no item.
      { id: 'branch_closings', labelKey: 'branch_closings', capability: 'inventory.branch_stock', action: 'read' },
      // 0073's reads ask branch stock alone; sending finds items, so read on items too (ADR-0080 step 2c).
      { id: 'branch_transfers', labelKey: 'branch_transfers', capability: 'inventory.branch_stock', action: 'read', alsoReads: ['inventory.items'] },
      // 0075's read asks branch stock and items at the branch (ADR-0080 step 3b): a row names an item.
      { id: 'branch_usage', labelKey: 'branch_usage', capability: 'inventory.branch_stock', action: 'read', alsoReads: ['inventory.items'] },
      // Every 0022 read asks for read on stock and items too: a minimum stands beside stock on hand.
      { id: 'stock_alerts', labelKey: 'stock_alerts', capability: 'inventory.stock_alerts', action: 'read', alsoReads: ['inventory.stock', 'inventory.items'] },
    ],
  },
  {
    labelKey: 'nav_purchasing',
    items: [
      { id: 'suppliers', labelKey: 'suppliers', capability: 'procurement.suppliers', action: 'read' },
      // Every 0023 order read asks for read on suppliers and items too: an order names both.
      { id: 'purchase_orders', labelKey: 'purchase_orders', capability: 'procurement.purchase_orders', action: 'read', alsoReads: ['procurement.suppliers', 'inventory.items'] },
      // Every 0034 purchase read asks for read on suppliers and items too: a cash purchase names both.
      { id: 'cash_purchases', labelKey: 'cash_purchases', capability: 'procurement.cash_purchases', action: 'read', alsoReads: ['procurement.suppliers', 'inventory.items'] },
      // Its own entry: 0023's limit read asks for limits alone, and a limit-setter need not read orders.
      { id: 'purchase_limits', labelKey: 'purchase_limits', capability: 'procurement.purchase_limits', action: 'read' },
    ],
  },
  {
    labelKey: 'nav_ordering',
    items: [
      // Every 0024 source read asks for read on items too: a source is an item's.
      { id: 'replenishment_sources', labelKey: 'replenishment_sources', capability: 'ordering.setup', action: 'read', alsoReads: ['inventory.items'] },
      // The cut-off list asks for the setup alone: a branch's staff read their suppliers' cut-offs.
      { id: 'order_cutoffs', labelKey: 'order_cutoffs', capability: 'ordering.setup', action: 'read' },
      // Its own capability: managers set pars, and only the administrator the setup (ADR-0033 O5).
      { id: 'par_levels', labelKey: 'par_levels', capability: 'ordering.par_levels', action: 'read', alsoReads: ['inventory.items'] },
      // Every 0026 read asks for read on items too: an order's lines name items.
      { id: 'branch_orders', labelKey: 'branch_orders', capability: 'ordering.branch_orders', action: 'read', alsoReads: ['inventory.items'] },
      // Its own right, read only (ADR-0035 R3): 0027's reports ask for nothing besides, so the
      // accountant reads them without holding a single order.
      { id: 'branch_order_reports', labelKey: 'branch_order_reports', capability: 'ordering.branch_order_reports', action: 'read' },
      // 0080 (ADR-0090, W2): the dispatcher's own right, apart from dispatch. Its reads ask for nothing
      // besides; the board is read at a warehouse or factory, or organisation-wide.
      { id: 'deliveries', labelKey: 'deliveries', capability: 'ordering.driver_routes', action: 'read' },
      // A driver's own stops, read with no facility: the token is the driver (W3).
      { id: 'my_deliveries', labelKey: 'my_deliveries', capability: 'ordering.deliveries', action: 'read' },
    ],
  },
  {
    labelKey: 'nav_factory',
    // Every 0028 read asks for read on items too: a recipe's lines and a batch's name items.
    items: [{ id: 'production', labelKey: 'production', capability: 'factory.production', action: 'read', alsoReads: ['inventory.items'] }],
  },
  {
    labelKey: 'nav_maintenance',
    items: [
      // 0100 (ADR-0110): jobs are read where they were reported, or organisation-wide; a
      // technician's own jobs are their own right, read with no facility.
      { id: 'maintenance', labelKey: 'maintenance_jobs', capability: 'maintenance.jobs', action: 'read' },
      { id: 'my_jobs', labelKey: 'my_jobs', capability: 'maintenance.work', action: 'read' },
    ],
  },
  {
    labelKey: 'nav_sales',
    // 0031: read organisation-wide by the accountant and the general manager, written by the
    // accountant (ADR-0039 S8). Its reads ask for nothing besides; a product's mappings ask
    // read on items too, and a branch's usage reports and items, which the page asks apart.
    items: [
      { id: 'till_sales', labelKey: 'till_sales', capability: 'sales.till_sales', action: 'read' },
      // 0120 (ADR-0120): the administrator connects Lazywait, organisation-wide (L4). Matching its
      // branches and reading its pulls are till sales' own, on that page's Lazywait tab.
      { id: 'lazywait', labelKey: 'lazywait', capability: 'sales.lazywait', action: 'read' },
    ],
  },
  {
    labelKey: 'nav_people',
    items: [
      // 0090 (ADR-0100): a person's own conversations, asked where they work. The list asks
      // messages alone: a conversation is its people's, wherever they work.
      { id: 'messages', labelKey: 'messages', capability: 'people.messages', action: 'read' },
      // Teams are their own right (T1), read and changed organisation-wide.
      { id: 'teams', labelKey: 'teams', capability: 'people.teams', action: 'read' },
      // 0091 (ADR-0101): requests given to the person and asked by them, asked where they work.
      { id: 'requests', labelKey: 'requests', capability: 'people.requests', action: 'read' },
      // 0095 (ADR-0104): a person's own calendar, asked where they work, as requests are.
      { id: 'calendar', labelKey: 'calendar', capability: 'people.calendar', action: 'read' },
    ],
  },
  {
    labelKey: 'nav_finance',
    items: [
      // Every 0033 read asks for read on items too: a value names an item (ADR-0042, C4).
      { id: 'costing', labelKey: 'costing', capability: 'inventory.costing', action: 'read', alsoReads: ['inventory.items'] },
      // Every 0050 read asks read on purchase orders, suppliers and items too, organisation-wide:
      // an invoice bills an order's lines (ADR-0060 §3).
      { id: 'supplier_invoices', labelKey: 'supplier_invoices', capability: 'finance.supplier_invoices', action: 'read',
        alsoReads: ['procurement.purchase_orders', 'procurement.suppliers', 'inventory.items'] },
      // Every 0051 route asks read on supplier invoices and suppliers too, organisation-wide:
      // a request pays an invoice (ADR-0061 §4).
      { id: 'payment_requests', labelKey: 'payment_requests', capability: 'finance.payment_requests', action: 'read',
        alsoReads: ['finance.supplier_invoices', 'procurement.suppliers'] },
      { id: 'month_end', labelKey: 'month_end', capability: 'finance.month_close', action: 'read' },
      { id: 'payroll', labelKey: 'payroll', capability: 'hr.payroll', action: 'read' },
    ],
  },
];

/** Nobody signed in: nothing recorded, nothing granted. Everything resolves hidden. */
export const NO_VIEWER: Viewer = { states: new Map(), permissions: new Set(), preview: false };
