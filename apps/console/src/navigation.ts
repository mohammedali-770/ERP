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
  readonly followsAny?: readonly string[];  // '*' follows every entry
  /** Whatever the rendering side needs — an icon, a screen. Never inspected here. */
  readonly payload?: P;
  /**
   * The page's own sub-pages, each a button of its own under the entry (2026-12-17). A sub-page
   * is shown only where its entry is, and where every capability it further reads is held.
   */
  readonly subs?: readonly NavSub[];
  /**
   * A feature not built yet: shown to everyone signed in, marked "Soon", opening only the
   * "not built yet" page (owner answer S1, 2026-12-17). itemIsVisible() never shows one.
   */
  readonly planned?: true;
}

/** A sub-page of a menu entry: a link to a hash its page already serves. */
export interface NavSub {
  /** The URL hash, `#page/sub`, exactly as the page's own links write it. */
  readonly hash: string;
  readonly labelKey: string;
  /** Capabilities this sub-page reads besides its entry's, each needing read. */
  readonly alsoReads?: readonly string[];
}

/**
 * One application of the launcher (2026-12-17, owner answer 1 of the Spicy Meal merge plan: his
 * launcher and tabs, no sidebar). Its screens are the tabs under the top bar.
 */
export interface NavGroup<P = unknown> {
  /** The application's id, also the key of its tone (style.css, `.t-<id>`). */
  readonly id: string;
  readonly labelKey: string;
  /** One line under its name on the launcher. */
  readonly descKey: string;
  /** The picture on its tile (screens/Icon.tsx). */
  readonly icon: string;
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
  // A planned entry has no screen behind it: it is drawn by menuGroups(), never counted as a door.
  if (item.planned === true) return false;
  if (item.followsAny !== undefined) {
    const followed = item.followsAny;
    return NAVIGATION.some((g) => g.items.some((i) => (followed.includes('*') || followed.includes(i.id))
      && i.followsAny === undefined && itemIsVisible(i, viewer)));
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
  if (viewer.preview || item.followsAny !== undefined || item.planned === true) return false;
  const state = stateOf(viewer, item.capability);
  return (state === 'enabled' || state === 'pilot') && holds(viewer, item.capability, 'write');
}

/** The menu: invisible items removed, then groups left empty removed. */
export function visibleNavigation<P>(groups: readonly NavGroup<P>[], viewer: Viewer): NavGroup<P>[] {
  return groups
    .map((group) => ({ ...group, items: group.items.filter((item) => itemIsVisible(item, viewer)) }))
    .filter((group) => group.items.length > 0);
}

/** One entry as the launcher and the tabs draw it. */
export interface MenuEntry {
  readonly id: string;
  readonly labelKey: string;
  readonly planned: boolean;
  readonly subs: readonly NavSub[];
}

/** One application as the launcher and the tabs draw it. */
export interface MenuGroup {
  readonly id: string;
  readonly labelKey: string;
  readonly descKey: string;
  readonly icon: string;
  readonly entries: readonly MenuEntry[];
}

/**
 * The launcher and the tabs: in each application, the entries the viewer may open, each with the sub-pages it may
 * open, then the planned entries; groups left empty removed. Drawn only once someone is signed
 * in, so a planned entry is shown to everyone signed in (owner answer S1, 2026-12-17). Like the
 * rest of this file it is NOT A CONTROL: a sub-page's route asks the database as its page does.
 */
export function menuGroups(groups: readonly NavGroup[], viewer: Viewer): MenuGroup[] {
  const reads = (c: string): boolean => stateOf(viewer, c) !== 'hidden' && holds(viewer, c, 'read');
  return groups
    .map((group) => ({
      id: group.id,
      labelKey: group.labelKey,
      descKey: group.descKey,
      icon: group.icon,
      entries: group.items
        .filter((item) => item.planned === true || itemIsVisible(item, viewer))
        .map((item) => ({
          id: item.id,
          labelKey: item.labelKey,
          planned: item.planned === true,
          subs: item.planned === true ? [] : (item.subs ?? []).filter((sub) => (sub.alsoReads ?? []).every(reads)),
        })),
    }))
    .filter((group) => group.entries.length > 0);
}

/** The application whose entry, or one of its sub-pages, is the page shown; null for none. */
export function appOf(groups: readonly MenuGroup[], navId: string | null): MenuGroup | null {
  if (navId === null) return null;
  return groups.find((g) => g.entries.some((e) => e.id === navId)) ?? null;
}

/** An application's built screens, the ones its tile opens and its tabs show first. */
export function builtEntries(group: MenuGroup): readonly MenuEntry[] {
  return group.entries.filter((e) => !e.planned);
}

/** Where an application's tile goes: its first built screen, or its first planned one if none is built. */
export function appHref(group: MenuGroup): string {
  const first = builtEntries(group)[0] ?? group.entries[0];
  return first === undefined ? '#' : `#${first.id}`;
}

/**
 * The sub-page shown, if any: the longest sub-page hash the route's hash is, or begins with
 * followed by '/', so `#maintenance/schedules/<id>` keeps "Repeating work" marked.
 */
export function activeSub(entry: MenuEntry, hash: string): string | null {
  const hit = entry.subs.filter((s) => hash === s.hash || hash.startsWith(`${s.hash}/`));
  return hit.length === 0 ? null : hit.reduce((a, b) => (b.hash.length > a.hash.length ? b : a)).hash;
}

/**
 * The applications filtered by what is typed in the launcher's search: an entry stays when the words match its own name, its
 * group's or one of its sub-pages', in either language, as the screen search matches
 * (`matches` is screen-search.ts's, handed in so this file stays free of the strings). A
 * sub-page stays when it matches or its entry's own name does. An empty filter keeps all.
 */
export function filterMenu(groups: readonly MenuGroup[], query: string,
                           matches: (labelKeys: readonly string[], query: string) => boolean): MenuGroup[] {
  if (query.trim() === '') return [...groups];
  return groups
    .map((group) => ({
      ...group,
      entries: group.entries.flatMap((entry) => {
        const whole = matches([entry.labelKey, group.labelKey], query);
        const subs = whole ? entry.subs : entry.subs.filter((s) => matches([s.labelKey, entry.labelKey], query));
        return whole || subs.length > 0 ? [{ ...entry, subs }] : [];
      }),
    }))
    .filter((group) => group.entries.length > 0);
}

/**
 * The console's applications, as the launcher shows them and the tabs under the top bar list
 * their screens (owner answer 1 of the Spicy Meal merge plan, 2026-12-17: his launcher and tabs,
 * no sidebar). The eleven applications and their order are that system's; every id, capability
 * and right is as it was, so nothing a person may open changed.
 *
 * Three kinds of entry:
 * - a built screen, behind its capability (CAP-P02): shown only where itemIsVisible() says so;
 * - its sub-pages (`subs`), the tabs and lists the page itself links to, shown as a second row
 *   of tabs under it. Shown only where their page is, and where any further capability they
 *   read is held;
 * - a planned feature (`planned`), not built yet: shown to everyone signed in, greyed with a
 *   "Soon" tag (owner answer S1, 2026-12-17). It opens the "not built yet" page and nothing
 *   else, so it shows no door: there is no route behind it to refuse. Its capability is the one
 *   the module is expected to register; itemIsVisible() never shows a planned entry, so the
 *   screen search, the home's "nothing enabled" and the change log do not count it.
 *
 * Planned entries follow docs/program/feature-gap-plan.md: Waves 1, 5, 6, 9 and 10.
 */
export const NAVIGATION: readonly NavGroup[] = [
  {
    id: 'my_day', labelKey: 'app_my_day', descKey: 'app_my_day_desc', icon: 'home',
    items: [
      // 0090 (ADR-0100): a person's own conversations, asked where they work. The list asks
      // messages alone: a conversation is its people's, wherever they work.
      { id: 'messages', labelKey: 'messages', capability: 'people.messages', action: 'read' },
      // 0091 (ADR-0101): requests given to the person and asked by them, asked where they work.
      { id: 'requests', labelKey: 'requests', capability: 'people.requests', action: 'read' },
      // 0095 (ADR-0104): a person's own calendar, asked where they work, as requests are.
      { id: 'calendar', labelKey: 'calendar', capability: 'people.calendar', action: 'read' },
    ],
  },
  {
    id: 'orders', labelKey: 'app_orders', descKey: 'app_orders_desc', icon: 'truck',
    items: [
      // Every 0026 read asks for read on items too: an order's lines name items.
      { id: 'branch_orders', labelKey: 'branch_orders', capability: 'ordering.branch_orders', action: 'read', alsoReads: ['inventory.items'] },
      // 0080 (ADR-0090, W2): the dispatcher's own right, apart from dispatch. Its reads ask for nothing
      // besides; the board is read at a warehouse or factory, or organisation-wide.
      {
        id: 'deliveries', labelKey: 'deliveries', capability: 'ordering.driver_routes', action: 'read',
        subs: [
          { hash: '#deliveries/routes', labelKey: 'dlv_routes' },
          { hash: '#deliveries/picking', labelKey: 'dlv_picking' },
          { hash: '#deliveries/performance', labelKey: 'dlv_performance' },
        ],
      },
      // A driver's own stops, read with no facility: the token is the driver (W3).
      { id: 'my_deliveries', labelKey: 'my_deliveries', capability: 'ordering.deliveries', action: 'read' },
    ],
  },
  {
    id: 'inventory', labelKey: 'app_inventory', descKey: 'app_inventory_desc', icon: 'box',
    items: [
      // Every 0020 read asks for read on items too: a balance names an item.
      { id: 'current_stock', labelKey: 'current_stock', capability: 'inventory.stock', action: 'read', alsoReads: ['inventory.items'] },
      // 0034's erp.stock_day() asks for read on stock and items: the day's sheet is the ledger's, never a supplier's.
      { id: 'stock_day', labelKey: 'stock_day', capability: 'inventory.stock', action: 'read', alsoReads: ['inventory.items'] },
      // Every 0022 read asks for read on stock and items too: a minimum stands beside stock on hand.
      { id: 'stock_alerts', labelKey: 'stock_alerts', capability: 'inventory.stock_alerts', action: 'read', alsoReads: ['inventory.stock', 'inventory.items'] },
      // Every 0033 read asks for read on items too: a value names an item (ADR-0042, C4).
      { id: 'costing', labelKey: 'costing', capability: 'inventory.costing', action: 'read', alsoReads: ['inventory.items'] },
      // 0070's read asks branch stock alone (ADR-0080): a branch's closing time names no item.
      { id: 'branch_closings', labelKey: 'branch_closings', capability: 'inventory.branch_stock', action: 'read' },
      // 0073's reads ask branch stock alone; sending finds items, so read on items too (ADR-0080 step 2c).
      { id: 'branch_transfers', labelKey: 'branch_transfers', capability: 'inventory.branch_stock', action: 'read', alsoReads: ['inventory.items'] },
      // 0075's read asks branch stock and items at the branch (ADR-0080 step 3b): a row names an item.
      { id: 'branch_usage', labelKey: 'branch_usage', capability: 'inventory.branch_stock', action: 'read', alsoReads: ['inventory.items'] },
    ],
  },
  {
    id: 'purchasing', labelKey: 'app_purchasing', descKey: 'app_purchasing_desc', icon: 'file',
    items: [
      // Every 0023 order read asks for read on suppliers and items too: an order names both.
      { id: 'purchase_orders', labelKey: 'purchase_orders', capability: 'procurement.purchase_orders', action: 'read', alsoReads: ['procurement.suppliers', 'inventory.items'] },
      { id: 'suppliers', labelKey: 'suppliers', capability: 'procurement.suppliers', action: 'read' },
      // Every 0034 purchase read asks for read on suppliers and items too: a cash purchase names both.
      { id: 'cash_purchases', labelKey: 'cash_purchases', capability: 'procurement.cash_purchases', action: 'read', alsoReads: ['procurement.suppliers', 'inventory.items'] },
      // Every 0050 read asks read on purchase orders, suppliers and items too, organisation-wide:
      // an invoice bills an order's lines (ADR-0060 §3).
      {
        id: 'supplier_invoices', labelKey: 'supplier_invoices', capability: 'finance.supplier_invoices', action: 'read',
        alsoReads: ['procurement.purchase_orders', 'procurement.suppliers', 'inventory.items'],
        subs: [{ hash: '#supplier_invoices/bills', labelKey: 'nav_contractor_bills' }],
      },
      // Its own entry: 0023's limit read asks for limits alone, and a limit-setter need not read orders.
      { id: 'purchase_limits', labelKey: 'purchase_limits', capability: 'procurement.purchase_limits', action: 'read' },
    ],
  },
  {
    id: 'production', labelKey: 'app_production', descKey: 'app_production_desc', icon: 'cut',
    items: [
      // Every 0028 read asks for read on items too: a recipe's lines and a batch's name items.
      // Batches and the plan are read at a factory; the page says so elsewhere.
      {
        id: 'production', labelKey: 'production', capability: 'factory.production', action: 'read', alsoReads: ['inventory.items'],
        subs: [
          { hash: '#production/batches', labelKey: 'pr_batches' },
          { hash: '#production/plan', labelKey: 'nav_production_plan' },
        ],
      },
    ],
  },
  {
    id: 'finance', labelKey: 'app_finance', descKey: 'app_finance_desc', icon: 'report',
    items: [
      // 0031: read organisation-wide by the accountant and the general manager, written by the
      // accountant (ADR-0039 S8). Its reads ask for nothing besides; a product's mappings ask
      // read on items too, and a branch's usage reports and items, which the page asks apart.
      {
        id: 'till_sales', labelKey: 'till_sales', capability: 'sales.till_sales', action: 'read',
        subs: [
          { hash: '#till_sales/import', labelKey: 'ts_tab_import' },
          { hash: '#till_sales/products', labelKey: 'ts_tab_products' },
        ],
      },
      // Wave 6, the books (gaps 60, 61, 63, 69 to 72, 75, 76), and Wave 10's e-invoicing (78).
      // 0313, the books' first step: the Spicy Meal ERP's standard chart, organisation-wide (ADR-0313).
      { id: 'chart_of_accounts', labelKey: 'nav_chart_of_accounts', capability: 'finance.ledger', action: 'read' },
      // 0314: the trial balance and each account's lines; the books book stock movements on their own.
      { id: 'general_ledger', labelKey: 'nav_general_ledger', capability: 'finance.ledger', action: 'read' },
      // 0317: journals written by hand and the month lock, on the books' own right (ADR-0317).
      { id: 'journals', labelKey: 'nav_journals', capability: 'finance.ledger', action: 'read' },
      // 0329: what is still open before a month is closed, the Spicy Meal ERP's Books Check (ADR-0330).
      // 0332: the books dashboard, the Spicy Meal ERP's finance dashboard (ADR-0333).
      { id: 'books_dashboard', labelKey: 'nav_books_dashboard', capability: 'finance.ledger', action: 'read' },
      { id: 'books_check', labelKey: 'nav_books_check', capability: 'finance.ledger', action: 'read' },
      { id: 'month_end', labelKey: 'month_end', capability: 'finance.ledger', action: 'read' },
      // Phase F4: the statements and the VAT return, drawn from the trial balance on the books' own right.
      { id: 'financial_statements', labelKey: 'nav_financial_statements', capability: 'finance.ledger', action: 'read' },
      // 0331: the profit plan, each income, cost and expense account's budget beside the books (ADR-0332).
      { id: 'profit_plan', labelKey: 'nav_profit_plan', capability: 'finance.ledger', action: 'read' },
      // 0319: the bank statement imported and matched to the payments made, on the books' own right (ADR-0320).
      { id: 'bank_reconciliation', labelKey: 'nav_bank_reconciliation', capability: 'finance.ledger', action: 'read' },
      // 0326: customers who buy on credit, their invoices, credit notes and money received (ADR-0327).
      { id: 'customers', labelKey: 'nav_customers', capability: 'finance.customers', action: 'read' },
      // 0318: the fixed asset register, depreciated by the books month by month (ADR-0319).
      { id: 'fixed_assets', labelKey: 'nav_fixed_assets', capability: 'finance.ledger', action: 'read' },
      { id: 'vat_return', labelKey: 'nav_vat_return', capability: 'finance.ledger', action: 'read' },
      { id: 'e_invoicing', labelKey: 'nav_e_invoicing', capability: 'finance.e_invoicing', action: 'read', planned: true },
      { id: 'auditor_export', labelKey: 'nav_auditor_export', capability: 'finance.ledger', action: 'read' },
    ],
  },
  {
    id: 'payments', labelKey: 'app_payments', descKey: 'app_payments_desc', icon: 'money',
    items: [
      // Every 0051 route asks read on supplier invoices and suppliers too, organisation-wide:
      // a request pays an invoice (ADR-0061 §4).
      {
        id: 'payment_requests', labelKey: 'payment_requests', capability: 'finance.payment_requests', action: 'read',
        alsoReads: ['finance.supplier_invoices', 'procurement.suppliers'],
        subs: [
          { hash: '#payment_requests/dashboard', labelKey: 'nav_payments_dashboard' },
          { hash: '#payment_requests/alerts', labelKey: 'alerts_title' },
          { hash: '#payment_requests/reminders', labelKey: 'rem_title' },
          { hash: '#payment_requests/second-approval', labelKey: 'second_title' },
          { hash: '#payment_requests/purchase-budgets', labelKey: 'pbud_title' },
          { hash: '#payment_requests/changes', labelKey: 'pch_title' },
          { hash: '#payment_requests/statements', labelKey: 'stm_open' },
          { hash: '#payment_requests/recurring', labelKey: 'rec_title' },
          { hash: '#payment_requests/calendar', labelKey: 'paycal_title' },
          { hash: '#payment_requests/lists', labelKey: 'spend_title' },
          { hash: '#payment_requests/budgets', labelKey: 'bud_title' },
        ],
      },
      // Wave 5, step 6 (gap 48).
      // A box is kept at a facility (0220): its keeper reads it there, finance organisation-wide.
      { id: 'petty_cash', labelKey: 'nav_petty_cash', capability: 'finance.petty_cash', action: 'read' },
    ],
  },
  {
    id: 'maintenance', labelKey: 'app_maintenance', descKey: 'app_maintenance_desc', icon: 'tool',
    items: [
      // 0100 (ADR-0110): jobs are read where they were reported, or organisation-wide.
      {
        id: 'maintenance', labelKey: 'maintenance_jobs', capability: 'maintenance.jobs', action: 'read',
        subs: [
          { hash: '#maintenance/schedules', labelKey: 'mnt_schedules' },
          { hash: '#maintenance/licenses', labelKey: 'mnt_licenses' },
          { hash: '#maintenance/assets', labelKey: 'mnt_assets' },
          // The costs read asks the jobs and stock costs both (ADR-0117).
          { hash: '#maintenance/costs', labelKey: 'mnt_costs', alsoReads: ['inventory.costing'] },
        ],
      },
      // A technician's own jobs are their own right, read with no facility (0100, ADR-0110).
      { id: 'my_jobs', labelKey: 'my_jobs', capability: 'maintenance.work', action: 'read' },
    ],
  },
  {
    id: 'reports', labelKey: 'app_reports', descKey: 'app_reports_desc', icon: 'grid',
    items: [
      // Its own right, read only (ADR-0035 R3): 0027's reports ask for nothing besides, so the
      // accountant reads them without holding a single order.
      { id: 'branch_order_reports', labelKey: 'branch_order_reports', capability: 'ordering.branch_order_reports', action: 'read' },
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
    id: 'staff', labelKey: 'app_staff', descKey: 'app_staff_desc', icon: 'cal',
    items: [
      // Waves 9 and 10 (gaps 50, 56, 57, 77).
      { id: 'staff', labelKey: 'nav_staff_list', capability: 'hr.staff', action: 'read' },
      { id: 'scheduling', labelKey: 'nav_scheduling', capability: 'hr.scheduling', action: 'read' },
      // Schedules ride on scheduling's own right (0324, ADR-0325): the administrator's.
      { id: 'staff_schedules', labelKey: 'nav_staff_schedules', capability: 'hr.scheduling', action: 'read' },
      { id: 'attendance', labelKey: 'nav_attendance', capability: 'hr.attendance', action: 'read', planned: true },
      { id: 'leave', labelKey: 'nav_leave', capability: 'hr.leave', action: 'read', planned: true },
      { id: 'payroll', labelKey: 'payroll', capability: 'hr.payroll', action: 'read', planned: true },
    ],
  },
  {
    id: 'admin', labelKey: 'app_admin', descKey: 'app_admin_desc', icon: 'gear',
    items: [
      { id: 'items', labelKey: 'items', capability: 'inventory.items', action: 'read' },
      // Every 0018 read asks for read on items too: a price names an item.
      { id: 'transfer_prices', labelKey: 'transfer_prices', capability: 'inventory.transfer_prices', action: 'read', alsoReads: ['inventory.items'] },
      { id: 'facilities', labelKey: 'facilities', capability: 'org.facilities', action: 'read' },
      // Every 0024 source read asks for read on items too: a source is an item's.
      { id: 'replenishment_sources', labelKey: 'replenishment_sources', capability: 'ordering.setup', action: 'read', alsoReads: ['inventory.items'] },
      // The cut-off list asks for the setup alone: a branch's staff read their suppliers' cut-offs.
      { id: 'order_cutoffs', labelKey: 'order_cutoffs', capability: 'ordering.setup', action: 'read' },
      // Its own capability: managers set pars, and only the administrator the setup (ADR-0033 O5).
      { id: 'par_levels', labelKey: 'par_levels', capability: 'ordering.par_levels', action: 'read', alsoReads: ['inventory.items'] },
      // Identity administration (0060, ADR-0070): who holds which role, and what each role may do.
      { id: 'users', labelKey: 'users', capability: 'platform.identity_admin', action: 'read' },
      { id: 'roles', labelKey: 'roles', capability: 'platform.identity_admin', action: 'read' },
      // Teams are their own right (T1), read and changed organisation-wide.
      { id: 'teams', labelKey: 'teams', capability: 'people.teams', action: 'read' },
      { id: 'capabilities', labelKey: 'capabilities', capability: 'platform.capability_admin', action: 'read' },
      // 0120 (ADR-0120): the administrator connects Lazywait, organisation-wide (L4). Matching its
      // branches and reading its pulls are till sales' own, on that page's Lazywait tab.
      { id: 'lazywait', labelKey: 'lazywait', capability: 'sales.lazywait', action: 'read' },
      // Wave 1 (gaps 9, 11, 22) and Wave 10 (gaps 49, 66).
      // One page of every setting (gap 9, merge Phase E, settings.ts): a map, no right of its own,
      // shown wherever one of the pages it links is. The list is settings.ts's SETTINGS_PAGES,
      // written out because that module reads this one; test/settings.test.ts holds them equal.
      {
        id: 'settings', labelKey: 'nav_settings', capability: 'platform.capability_admin', action: 'read',
        followsAny: ['order_cutoffs', 'par_levels', 'replenishment_sources', 'purchase_limits', 'facilities',
          'branch_closings', 'transfer_prices', 'payment_requests', 'users', 'roles', 'teams', 'capabilities', 'lazywait'],
      },
      { id: 'outside_reminders', labelKey: 'nav_outside_reminders', capability: 'platform.reminders', action: 'read', planned: true },
      // Every guide the person's screens have, on one page (gap 22, merge Phase D/E): shown to
      // anyone who may open any screen at all ('*').
      { id: 'help', labelKey: 'nav_help', capability: 'platform.capability_admin', action: 'read', followsAny: ['*'] },
    ],
  },
];

/** Nobody signed in: nothing recorded, nothing granted. Everything resolves hidden. */
export const NO_VIEWER: Viewer = { states: new Map(), permissions: new Set(), preview: false };
