/**
 * The console's routes, in the URL hash as the warehouse system kept them (#items), so a
 * page survives a reload and the back button works, with no server routing to configure.
 *
 * A route names a screen and, at most, the item, supplier or facility it shows (a par's
 * page names its branch and its item). It never
 * carries a person or a token, and never where someone is working: who is asking comes
 * from the session, and where they are working from the facility picker. A facility in a
 * route is the one the page SHOWS, a different thing.
 */

export type Route =
  | { readonly screen: 'home' }
  | { readonly screen: 'items' }
  | { readonly screen: 'item_new' }
  | { readonly screen: 'item_import' }
  | { readonly screen: 'item'; readonly itemId: string }
  | { readonly screen: 'item_edit'; readonly itemId: string }
  | { readonly screen: 'suppliers' }
  | { readonly screen: 'supplier_new' }
  | { readonly screen: 'supplier_import' }
  | { readonly screen: 'supplier'; readonly supplierId: string }
  | { readonly screen: 'supplier_edit'; readonly supplierId: string }
  | { readonly screen: 'supplier_contact'; readonly supplierId: string }
  | { readonly screen: 'transfer_prices' }
  | { readonly screen: 'item_prices'; readonly itemId: string }
  | { readonly screen: 'facilities' }
  | { readonly screen: 'facility_new' }
  | { readonly screen: 'facility'; readonly targetId: string }
  | { readonly screen: 'facility_edit'; readonly targetId: string }
  | { readonly screen: 'current_stock' }
  | { readonly screen: 'stock_item'; readonly itemId: string }
  | { readonly screen: 'stock_decision'; readonly decisionId: string }
  | { readonly screen: 'stock_adjust' }
  | { readonly screen: 'stock_count' }
  | { readonly screen: 'stock_opening' }
  | { readonly screen: 'notifications' }
  | { readonly screen: 'stock_alerts' }
  | { readonly screen: 'stock_alert_item'; readonly itemId: string }
  | { readonly screen: 'costing' }
  | { readonly screen: 'invoices' }
  | { readonly screen: 'invoice_new' }
  | { readonly screen: 'invoice'; readonly supplierInvoiceId: string }
  | { readonly screen: 'invoice_bills' }
  | { readonly screen: 'invoice_on_bill'; readonly billId: string }
  | { readonly screen: 'payment_requests' }
  | { readonly screen: 'payment_request_new' }
  | { readonly screen: 'payment_request'; readonly paymentRequestId: string }
  | { readonly screen: 'payment_changes' }
  | { readonly screen: 'payment_change_new'; readonly supplierInvoiceId: string | null }
  | { readonly screen: 'payment_change'; readonly paymentChangeId: string }
  | { readonly screen: 'supplier_statements' }
  | { readonly screen: 'supplier_statement_new' }
  | { readonly screen: 'supplier_statement'; readonly supplierStatementId: string }
  | { readonly screen: 'recurring_payments' }
  | { readonly screen: 'recurring_payment_new' }
  | { readonly screen: 'recurring_payment'; readonly recurringPaymentId: string }
  | { readonly screen: 'payables_calendar' }
  | { readonly screen: 'payments_dashboard' }
  | { readonly screen: 'expense_alerts' }
  | { readonly screen: 'payment_reminders' }
  | { readonly screen: 'second_approval' }
  | { readonly screen: 'purchase_budgets' }
  | { readonly screen: 'spend_lists' }
  | { readonly screen: 'budgets' }
  | { readonly screen: 'petty_cash' }
  | { readonly screen: 'petty_cash_box'; readonly boxId: string }
  | { readonly screen: 'maintenance_jobs' }
  | { readonly screen: 'maintenance_job_new' }
  | { readonly screen: 'maintenance_job'; readonly maintenanceJobId: string }
  | { readonly screen: 'maintenance_schedules' }
  | { readonly screen: 'maintenance_schedule_new' }
  | { readonly screen: 'maintenance_schedule'; readonly maintenanceScheduleId: string }
  | { readonly screen: 'maintenance_licenses' }
  | { readonly screen: 'maintenance_license_new' }
  | { readonly screen: 'maintenance_license'; readonly maintenanceLicenseId: string }
  | { readonly screen: 'maintenance_assets' }
  | { readonly screen: 'maintenance_costs' }
  | { readonly screen: 'maintenance_asset_new' }
  | { readonly screen: 'maintenance_asset'; readonly maintenanceAssetId: string }
  | { readonly screen: 'my_jobs' }
  | { readonly screen: 'my_job'; readonly maintenanceJobId: string }
  | { readonly screen: 'delivery_board' }
  | { readonly screen: 'delivery_routes' }
  | { readonly screen: 'picking_sheet' }
  | { readonly screen: 'driver_performance' }
  | { readonly screen: 'my_deliveries' }
  | { readonly screen: 'costing_item'; readonly itemId: string }
  | { readonly screen: 'purchase_orders' }
  | { readonly screen: 'purchase_order_new' }
  | { readonly screen: 'purchase_limits' }
  | { readonly screen: 'branch_closings' }
  | { readonly screen: 'branch_transfers' }
  | { readonly screen: 'branch_usage' }
  | { readonly screen: 'branch_transfer'; readonly transferId: string }
  | { readonly screen: 'messages' }
  | { readonly screen: 'message_new' }
  | { readonly screen: 'conversation'; readonly conversationId: string }
  | { readonly screen: 'teams' }
  | { readonly screen: 'team'; readonly teamId: string }
  | { readonly screen: 'requests' }
  /** A new request, and the page it is about ("Ask someone about this screen"), without its '#', or null. */
  | { readonly screen: 'request_new'; readonly about: string | null }
  | { readonly screen: 'request'; readonly requestId: string }
  | { readonly screen: 'calendar' }
  | { readonly screen: 'calendar_new' }
  | { readonly screen: 'calendar_entry'; readonly entryId: string }
  | { readonly screen: 'purchase_order'; readonly purchaseOrderId: string }
  | { readonly screen: 'replenishment_sources' }
  | { readonly screen: 'replenishment_source'; readonly itemId: string }
  | { readonly screen: 'order_cutoffs' }
  | { readonly screen: 'order_cutoff'; readonly targetId: string }
  | { readonly screen: 'par_levels' }
  | { readonly screen: 'par_branch'; readonly branchId: string }
  | { readonly screen: 'par_item'; readonly branchId: string; readonly itemId: string }
  | { readonly screen: 'branch_orders' }
  | { readonly screen: 'branch_order_new' }
  | { readonly screen: 'branch_order'; readonly branchOrderId: string }
  | { readonly screen: 'branch_order_reports' }
  | { readonly screen: 'change_log' }
  | { readonly screen: 'production' }
  | { readonly screen: 'production_recipe'; readonly itemId: string }
  | { readonly screen: 'production_batches' }
  | { readonly screen: 'production_plan' }
  | { readonly screen: 'production_batch_new' }
  | { readonly screen: 'production_batch'; readonly batchId: string }
  | { readonly screen: 'till_sales' }
  | { readonly screen: 'till_sales_import' }
  | { readonly screen: 'till_sales_products' }
  | { readonly screen: 'till_sales_lazywait' }
  | { readonly screen: 'lazywait' }
  | { readonly screen: 'chart_of_accounts' }
  | { readonly screen: 'general_ledger' }
  | { readonly screen: 'journals' }
  | { readonly screen: 'month_end' }
  | { readonly screen: 'books_check' }
  | { readonly screen: 'books_dashboard' }
  | { readonly screen: 'financial_statements' }
  | { readonly screen: 'profit_plan' }
  | { readonly screen: 'vat_return' }
  | { readonly screen: 'fixed_assets' }
  | { readonly screen: 'bank_reconciliation' }
  | { readonly screen: 'auditor_export' }
  | { readonly screen: 'staff' }
  | { readonly screen: 'scheduling' }
  | { readonly screen: 'staff_schedules' }
  | { readonly screen: 'staff_schedule'; readonly staffScheduleId: string }
  | { readonly screen: 'settings' }
  | { readonly screen: 'help' }
  | { readonly screen: 'cash_purchases' }
  | { readonly screen: 'cash_purchase_new' }
  | { readonly screen: 'cash_purchase'; readonly decisionId: string }
  | { readonly screen: 'stock_day' }
  | { readonly screen: 'capabilities' }
  | { readonly screen: 'capability'; readonly capabilityKey: string }
  | { readonly screen: 'roles' }
  | { readonly screen: 'role_new' }
  | { readonly screen: 'role'; readonly roleKey: string }
  | { readonly screen: 'users' }
  | { readonly screen: 'user'; readonly personId: string }
  | { readonly screen: 'unknown'; readonly id: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 0091's `request_about_path_is_a_page`, without its '#'. */
export const ABOUT_PATH = /^[a-z0-9_/-]{1,199}$/;

export function parseRoute(hash: string): Route {
  let path: string[];
  try {
    path = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map((s) => decodeURIComponent(s));
  } catch {
    // A malformed escape (#%E0) threw out of the first render and blanked the console.
    return { screen: 'unknown', id: hash.replace(/^#/, '') };
  }
  if (path.length === 0) return { screen: 'home' };
  const unknown: Route = { screen: 'unknown', id: path.join('/') };
  if (path[0] === 'items') {
    if (path.length === 1) return { screen: 'items' };
    if (path.length === 2 && path[1] === 'new') return { screen: 'item_new' };
    if (path.length === 2 && path[1] === 'import') return { screen: 'item_import' };
    const id = path[1]!;
    if (!UUID.test(id)) return unknown;
    if (path.length === 2) return { screen: 'item', itemId: id.toLowerCase() };
    if (path.length === 3 && path[2] === 'edit') return { screen: 'item_edit', itemId: id.toLowerCase() };
    return unknown;
  }
  if (path[0] === 'suppliers') {
    if (path.length === 1) return { screen: 'suppliers' };
    if (path.length === 2 && path[1] === 'new') return { screen: 'supplier_new' };
    if (path.length === 2 && path[1] === 'import') return { screen: 'supplier_import' };
    const id = path[1]!;
    if (!UUID.test(id)) return unknown;
    if (path.length === 2) return { screen: 'supplier', supplierId: id.toLowerCase() };
    if (path.length === 3 && path[2] === 'edit') return { screen: 'supplier_edit', supplierId: id.toLowerCase() };
    if (path.length === 3 && path[2] === 'contact') return { screen: 'supplier_contact', supplierId: id.toLowerCase() };
    return unknown;
  }
  if (path[0] === 'facilities') {
    if (path.length === 1) return { screen: 'facilities' };
    if (path.length === 2 && path[1] === 'new') return { screen: 'facility_new' };
    const id = path[1]!;
    if (!UUID.test(id)) return unknown;
    if (path.length === 2) return { screen: 'facility', targetId: id.toLowerCase() };
    if (path.length === 3 && path[2] === 'edit') return { screen: 'facility_edit', targetId: id.toLowerCase() };
    return unknown;
  }
  // Stock is always the facility worked at's (ADR-0029 D4): no route names a facility.
  if (path[0] === 'current_stock') {
    if (path.length === 1) return { screen: 'current_stock' };
    if (path.length === 2 && path[1] === 'adjust') return { screen: 'stock_adjust' };
    if (path.length === 2 && path[1] === 'count') return { screen: 'stock_count' };
    if (path.length === 2 && path[1] === 'opening') return { screen: 'stock_opening' };
    const id = path[2];
    if (path.length !== 3 || id === undefined || !UUID.test(id)) return unknown;
    if (path[1] === 'items') return { screen: 'stock_item', itemId: id.toLowerCase() };
    if (path[1] === 'decisions') return { screen: 'stock_decision', decisionId: id.toLowerCase() };
    return unknown;
  }
  // Minimums are the facility worked at's too (ADR-0031 A1): no route names a facility.
  if (path[0] === 'stock_alerts') {
    if (path.length === 1) return { screen: 'stock_alerts' };
    const id = path[2];
    if (path.length === 3 && path[1] === 'items' && id !== undefined && UUID.test(id)) {
      return { screen: 'stock_alert_item', itemId: id.toLowerCase() };
    }
    return unknown;
  }
  // A value is the facility worked at's, or the organisation's (ADR-0042 C1): no route names a facility.
  if (path[0] === 'costing') {
    if (path.length === 1) return { screen: 'costing' };
    const id = path[2];
    if (path.length === 3 && path[1] === 'items' && id !== undefined && UUID.test(id)) {
      return { screen: 'costing_item', itemId: id.toLowerCase() };
    }
    return unknown;
  }
  // Finance is organisation-wide (ADR-0060 F4): no route names a facility.
  if (path[0] === 'supplier_invoices') {
    if (path.length === 1) return { screen: 'invoices' };
    if (path.length === 2 && path[1] === 'new') return { screen: 'invoice_new' };
    // 0108 (ADR-0116): a contractor's bill waiting for its invoice.
    if (path.length === 2 && path[1] === 'bills') return { screen: 'invoice_bills' };
    const bill = path[2];
    if (path.length === 3 && path[1] === 'bills' && bill !== undefined && UUID.test(bill)) {
      return { screen: 'invoice_on_bill', billId: bill.toLowerCase() };
    }
    const id = path[1];
    if (path.length === 2 && id !== undefined && UUID.test(id)) return { screen: 'invoice', supplierInvoiceId: id.toLowerCase() };
    return unknown;
  }
  // Petty cash boxes (0220): a list, and one box.
  if (path[0] === 'petty_cash') {
    if (path.length === 1) return { screen: 'petty_cash' };
    const box = path[1];
    if (path.length === 2 && box !== undefined && UUID.test(box)) return { screen: 'petty_cash_box', boxId: box.toLowerCase() };
    return unknown;
  }
  if (path[0] === 'payment_requests') {
    if (path.length === 1) return { screen: 'payment_requests' };
    // A payment change (0052) is about a request's invoice or a request: under the same entry.
    if (path[1] === 'changes') {
      if (path.length === 2) return { screen: 'payment_changes' };
      if (path.length === 3 && path[2] === 'new') return { screen: 'payment_change_new', supplierInvoiceId: null };
      const of = path[3];
      if (path.length === 4 && path[2] === 'new' && of !== undefined && UUID.test(of)) {
        return { screen: 'payment_change_new', supplierInvoiceId: of.toLowerCase() };
      }
      const change = path[2];
      if (path.length === 3 && change !== undefined && UUID.test(change)) return { screen: 'payment_change', paymentChangeId: change.toLowerCase() };
      return unknown;
    }
    // A supplier's statement (0054) is checked against invoices and payments: under the same entry.
    if (path[1] === 'statements') {
      if (path.length === 2) return { screen: 'supplier_statements' };
      if (path.length === 3 && path[2] === 'new') return { screen: 'supplier_statement_new' };
      const statement = path[2];
      if (path.length === 3 && statement !== undefined && UUID.test(statement)) {
        return { screen: 'supplier_statement', supplierStatementId: statement.toLowerCase() };
      }
      return unknown;
    }
    // Recurring payments and the payables calendar (0055) raise and show requests: under the same entry.
    if (path[1] === 'recurring') {
      if (path.length === 2) return { screen: 'recurring_payments' };
      if (path.length === 3 && path[2] === 'new') return { screen: 'recurring_payment_new' };
      const recurring = path[2];
      if (path.length === 3 && recurring !== undefined && UUID.test(recurring)) {
        return { screen: 'recurring_payment', recurringPaymentId: recurring.toLowerCase() };
      }
      return unknown;
    }
    if (path.length === 2 && path[1] === 'calendar') return { screen: 'payables_calendar' };
    // The payments dashboard and its reports, and the expense alerts (0306).
    if (path.length === 2 && path[1] === 'dashboard') return { screen: 'payments_dashboard' };
    if (path.length === 2 && path[1] === 'alerts') return { screen: 'expense_alerts' };
    if (path.length === 2 && path[1] === 'reminders') return { screen: 'payment_reminders' };
    if (path.length === 2 && path[1] === 'second-approval') return { screen: 'second_approval' };
    if (path.length === 2 && path[1] === 'purchase-budgets') return { screen: 'purchase_budgets' };
    // Expense categories and cost centres (0056): the lists every payment names.
    if (path.length === 2 && path[1] === 'lists') return { screen: 'spend_lists' };
    // Monthly budgets (0059): by cost centre and category.
    if (path.length === 2 && path[1] === 'budgets') return { screen: 'budgets' };
    if (path.length === 2 && path[1] === 'new') return { screen: 'payment_request_new' };
    const id = path[1];
    if (path.length === 2 && id !== undefined && UUID.test(id)) return { screen: 'payment_request', paymentRequestId: id.toLowerCase() };
    return unknown;
  }
  // A job is reported at the facility worked at (ADR-0110): no route names a facility.
  if (path[0] === 'maintenance') {
    if (path.length === 1) return { screen: 'maintenance_jobs' };
    if (path.length === 2 && path[1] === 'new') return { screen: 'maintenance_job_new' };
    // What maintenance cost, at the facility worked at or organisation-wide (ADR-0117).
    if (path.length === 2 && path[1] === 'costs') return { screen: 'maintenance_costs' };
    // Vehicles and equipment are registered at the facility worked at too (ADR-0113).
    if (path[1] === 'assets') {
      if (path.length === 2) return { screen: 'maintenance_assets' };
      if (path.length === 3 && path[2] === 'new') return { screen: 'maintenance_asset_new' };
      const aid = path[2];
      if (path.length === 3 && aid !== undefined && UUID.test(aid)) return { screen: 'maintenance_asset', maintenanceAssetId: aid.toLowerCase() };
      return unknown;
    }
    // A license too is recorded at the facility worked at (ADR-0112).
    if (path[1] === 'licenses') {
      if (path.length === 2) return { screen: 'maintenance_licenses' };
      if (path.length === 3 && path[2] === 'new') return { screen: 'maintenance_license_new' };
      const lid = path[2];
      if (path.length === 3 && lid !== undefined && UUID.test(lid)) return { screen: 'maintenance_license', maintenanceLicenseId: lid.toLowerCase() };
      return unknown;
    }
    // A schedule is made at the facility worked at, and named by its id after (ADR-0111).
    if (path[1] === 'schedules') {
      if (path.length === 2) return { screen: 'maintenance_schedules' };
      if (path.length === 3 && path[2] === 'new') return { screen: 'maintenance_schedule_new' };
      const sid = path[2];
      if (path.length === 3 && sid !== undefined && UUID.test(sid)) return { screen: 'maintenance_schedule', maintenanceScheduleId: sid.toLowerCase() };
      return unknown;
    }
    const id = path[1];
    if (path.length === 2 && id !== undefined && UUID.test(id)) return { screen: 'maintenance_job', maintenanceJobId: id.toLowerCase() };
    return unknown;
  }
  // A technician's own jobs: the token is the technician, never the path.
  if (path[0] === 'my_jobs') {
    if (path.length === 1) return { screen: 'my_jobs' };
    const id = path[1];
    if (path.length === 2 && id !== undefined && UUID.test(id)) return { screen: 'my_job', maintenanceJobId: id.toLowerCase() };
    return unknown;
  }
  // The dispatcher's board, usual routes, picking sheets and performance (ADR-0090): the day is
  // chosen on the page, never in the path.
  if (path[0] === 'deliveries') {
    if (path.length === 1) return { screen: 'delivery_board' };
    if (path.length === 2 && path[1] === 'routes') return { screen: 'delivery_routes' };
    if (path.length === 2 && path[1] === 'picking') return { screen: 'picking_sheet' };
    if (path.length === 2 && path[1] === 'performance') return { screen: 'driver_performance' };
    return unknown;
  }
  // A driver's own stops: the token is the driver, never the path.
  if (path[0] === 'my_deliveries') return path.length === 1 ? { screen: 'my_deliveries' } : unknown;
  // An order goes to the facility worked at (ADR-0032 P1): no route names a facility.
  if (path[0] === 'purchase_orders') {
    if (path.length === 1) return { screen: 'purchase_orders' };
    if (path.length === 2 && path[1] === 'new') return { screen: 'purchase_order_new' };
    const id = path[1]!;
    if (path.length === 2 && UUID.test(id)) return { screen: 'purchase_order', purchaseOrderId: id.toLowerCase() };
    return unknown;
  }
  // An item's source is a master's setting: the item is the one the page shows.
  if (path[0] === 'replenishment_sources') {
    if (path.length === 1) return { screen: 'replenishment_sources' };
    const id = path[1]!;
    if (path.length === 2 && UUID.test(id)) return { screen: 'replenishment_source', itemId: id.toLowerCase() };
    return unknown;
  }
  // A cut-off is a supplying facility's: the facility in the route is the one the page shows.
  if (path[0] === 'order_cutoffs') {
    if (path.length === 1) return { screen: 'order_cutoffs' };
    const id = path[1]!;
    if (path.length === 2 && UUID.test(id)) return { screen: 'order_cutoff', targetId: id.toLowerCase() };
    return unknown;
  }
  // A par is a branch's: the branch in the route is the one the page shows, never where the
  // person works, which the picker says.
  if (path[0] === 'par_levels') {
    if (path.length === 1) return { screen: 'par_levels' };
    const branch = path[1]!;
    if (!UUID.test(branch)) return unknown;
    if (path.length === 2) return { screen: 'par_branch', branchId: branch.toLowerCase() };
    const item = path[3];
    if (path.length === 4 && path[2] === 'items' && item !== undefined && UUID.test(item)) {
      return { screen: 'par_item', branchId: branch.toLowerCase(), itemId: item.toLowerCase() };
    }
    return unknown;
  }
  // A report is read from where the person works (ADR-0035 R3), and its period is the page's,
  // never the route's: no route names a facility or a day.
  if (path[0] === 'branch_order_reports') return path.length === 1 ? { screen: 'branch_order_reports' } : unknown;
  // The change log is read where the person works (ADR-0045); its period and search are the page's.
  if (path[0] === 'change_log') return path.length === 1 ? { screen: 'change_log' } : unknown;
  // A branch order is read from where the person works (ADR-0034 §7): no route names a facility.
  if (path[0] === 'branch_orders') {
    if (path.length === 1) return { screen: 'branch_orders' };
    if (path.length === 2 && path[1] === 'new') return { screen: 'branch_order_new' };
    const id = path[1]!;
    if (path.length === 2 && UUID.test(id)) return { screen: 'branch_order', branchOrderId: id.toLowerCase() };
    return unknown;
  }
  // A cash purchase is bought at the facility worked at (ADR-0041 D3): no route names a facility.
  if (path[0] === 'cash_purchases') {
    if (path.length === 1) return { screen: 'cash_purchases' };
    if (path.length === 2 && path[1] === 'new') return { screen: 'cash_purchase_new' };
    const id = path[1]!;
    if (path.length === 2 && UUID.test(id)) return { screen: 'cash_purchase', decisionId: id.toLowerCase() };
    return unknown;
  }
  // The day's sheet is read at the facility worked at, and its day is the page's: no route names either.
  if (path[0] === 'stock_day') return path.length === 1 ? { screen: 'stock_day' } : unknown;
  // Recipes are read at a factory or organisation-wide, and batches at the factory worked at
  // (ADR-0036 §6): no route names a facility. A recipe's page names its item.
  if (path[0] === 'production') {
    if (path.length === 1) return { screen: 'production' };
    if (path[1] === 'recipes') {
      const id = path[2];
      return path.length === 3 && id !== undefined && UUID.test(id) ? { screen: 'production_recipe', itemId: id.toLowerCase() } : unknown;
    }
    if (path[1] === 'plan') return path.length === 2 ? { screen: 'production_plan' } : unknown;
    if (path[1] === 'batches') {
      if (path.length === 2) return { screen: 'production_batches' };
      if (path.length === 3 && path[2] === 'new') return { screen: 'production_batch_new' };
      const id = path[2];
      return path.length === 3 && id !== undefined && UUID.test(id) ? { screen: 'production_batch', batchId: id.toLowerCase() } : unknown;
    }
    return unknown;
  }
  // Till sales are organisation-wide (ADR-0039 §6): no route names a facility, a branch or a day.
  if (path[0] === 'till_sales') {
    if (path.length === 1) return { screen: 'till_sales' };
    if (path.length === 2 && path[1] === 'import') return { screen: 'till_sales_import' };
    if (path.length === 2 && path[1] === 'products') return { screen: 'till_sales_products' };
    if (path.length === 2 && path[1] === 'lazywait') return { screen: 'till_sales_lazywait' };
    return unknown;
  }
  // The Lazywait connection is the organisation's, and the administrator's (ADR-0120, L4).
  if (path[0] === 'lazywait') return path.length === 1 ? { screen: 'lazywait' } : unknown;
  if (path[0] === 'chart_of_accounts') return path.length === 1 ? { screen: 'chart_of_accounts' } : unknown;
  if (path[0] === 'general_ledger') return path.length === 1 ? { screen: 'general_ledger' } : unknown;
  if (path[0] === 'journals') return path.length === 1 ? { screen: 'journals' } : unknown;
  if (path[0] === 'month_end') return path.length === 1 ? { screen: 'month_end' } : unknown;
  if (path[0] === 'books_check') return path.length === 1 ? { screen: 'books_check' } : unknown;
  if (path[0] === 'books_dashboard') return path.length === 1 ? { screen: 'books_dashboard' } : unknown;
  if (path[0] === 'financial_statements') return path.length === 1 ? { screen: 'financial_statements' } : unknown;
  if (path[0] === 'profit_plan') return path.length === 1 ? { screen: 'profit_plan' } : unknown;
  if (path[0] === 'vat_return') return path.length === 1 ? { screen: 'vat_return' } : unknown;
  if (path[0] === 'fixed_assets') return path.length === 1 ? { screen: 'fixed_assets' } : unknown;
  if (path[0] === 'bank_reconciliation') return path.length === 1 ? { screen: 'bank_reconciliation' } : unknown;
  if (path[0] === 'auditor_export') return path.length === 1 ? { screen: 'auditor_export' } : unknown;
  if (path[0] === 'staff') return path.length === 1 ? { screen: 'staff' } : unknown;
  if (path[0] === 'scheduling') return path.length === 1 ? { screen: 'scheduling' } : unknown;
  // A staff schedule is the organisation's (0324, ADR-0325), named by its id.
  if (path[0] === 'staff_schedules') {
    if (path.length === 1) return { screen: 'staff_schedules' };
    const sid = path[1];
    if (path.length === 2 && sid !== undefined && UUID.test(sid)) return { screen: 'staff_schedule', staffScheduleId: sid.toLowerCase() };
    return unknown;
  }
  if (path[0] === 'settings') return path.length === 1 ? { screen: 'settings' } : unknown;
  if (path[0] === 'help') return path.length === 1 ? { screen: 'help' } : unknown;
  // Roles and the people holding them are the organisation's (0060, ADR-0070): a role's page
  // names its key, a person's page the person.
  // The capability switches are the organisation's (0172, ADR-0130 §6): a capability's page names its key.
  if (path[0] === 'capabilities') {
    if (path.length === 1) return { screen: 'capabilities' };
    const key = path[1]!;
    if (path.length === 2 && /^[a-z][a-z0-9_]{0,31}\.[a-z][a-z0-9_]{0,63}$/.test(key)) return { screen: 'capability', capabilityKey: key };
    return unknown;
  }
  if (path[0] === 'roles') {
    if (path.length === 1) return { screen: 'roles' };
    if (path.length === 2 && path[1] === 'new') return { screen: 'role_new' };
    const key = path[1]!;
    if (path.length === 2 && /^[a-z][a-z0-9_]{0,63}$/.test(key)) return { screen: 'role', roleKey: key };
    return unknown;
  }
  if (path[0] === 'users') {
    if (path.length === 1) return { screen: 'users' };
    const id = path[1]!;
    if (path.length === 2 && UUID.test(id)) return { screen: 'user', personId: id.toLowerCase() };
    return unknown;
  }
  // A facility's approval limit: its own entry, read without orders (0023).
  if (path[0] === 'purchase_limits') return path.length === 1 ? { screen: 'purchase_limits' } : unknown;
  if (path[0] === 'branch_closings') return path.length === 1 ? { screen: 'branch_closings' } : unknown;
  if (path[0] === 'branch_usage') return path.length === 1 ? { screen: 'branch_usage' } : unknown;
  // Transfers between branches (0073): the list, or one transfer by its id.
  if (path[0] === 'branch_transfers') {
    if (path.length === 1) return { screen: 'branch_transfers' };
    const id = path[1]!;
    if (path.length === 2 && UUID.test(id)) return { screen: 'branch_transfer', transferId: id.toLowerCase() };
    return unknown;
  }
  // A person's conversations, and teams (0090, ADR-0100): a page names its conversation or team.
  if (path[0] === 'messages') {
    if (path.length === 1) return { screen: 'messages' };
    if (path.length === 2 && path[1] === 'new') return { screen: 'message_new' };
    const id = path[1]!;
    if (path.length === 2 && UUID.test(id)) return { screen: 'conversation', conversationId: id.toLowerCase() };
    return unknown;
  }
  if (path[0] === 'teams') {
    if (path.length === 1) return { screen: 'teams' };
    const id = path[1]!;
    if (path.length === 2 && UUID.test(id)) return { screen: 'team', teamId: id.toLowerCase() };
    return unknown;
  }
  // A person's requests (0091, ADR-0101). A new one may carry the page it is about after `new`,
  // kept to 0091's own pattern and never another request page, so it survives a reload.
  if (path[0] === 'requests') {
    if (path.length === 1) return { screen: 'requests' };
    if (path[1] === 'new') {
      if (path.length === 2) return { screen: 'request_new', about: null };
      const about = path.slice(2).join('/');
      return ABOUT_PATH.test(about) && path[2] !== 'requests' ? { screen: 'request_new', about } : unknown;
    }
    const id = path[1]!;
    if (path.length === 2 && UUID.test(id)) return { screen: 'request', requestId: id.toLowerCase() };
    return unknown;
  }
  // A person's calendar (0095, ADR-0104): the month shown is the page's own, never the route's.
  if (path[0] === 'calendar') {
    if (path.length === 1) return { screen: 'calendar' };
    if (path.length === 2 && path[1] === 'new') return { screen: 'calendar_new' };
    const id = path[1]!;
    if (path.length === 2 && UUID.test(id)) return { screen: 'calendar_entry', entryId: id.toLowerCase() };
    return unknown;
  }
  // The bell's page: the person's own, from every facility they may open.
  if (path[0] === 'notifications') return path.length === 1 ? { screen: 'notifications' } : unknown;
  if (path[0] === 'transfer_prices') {
    if (path.length === 1) return { screen: 'transfer_prices' };
    const id = path[1]!;
    if (path.length === 2 && UUID.test(id)) return { screen: 'item_prices', itemId: id.toLowerCase() };
    return unknown;
  }
  return unknown;
}

export function formatRoute(route: Route): string {
  switch (route.screen) {
    case 'home': return '#';
    case 'items': return '#items';
    case 'item_new': return '#items/new';
    case 'item_import': return '#items/import';
    case 'item': return `#items/${route.itemId}`;
    case 'item_edit': return `#items/${route.itemId}/edit`;
    case 'suppliers': return '#suppliers';
    case 'supplier_new': return '#suppliers/new';
    case 'supplier_import': return '#suppliers/import';
    case 'supplier': return `#suppliers/${route.supplierId}`;
    case 'supplier_edit': return `#suppliers/${route.supplierId}/edit`;
    case 'supplier_contact': return `#suppliers/${route.supplierId}/contact`;
    case 'transfer_prices': return '#transfer_prices';
    case 'item_prices': return `#transfer_prices/${route.itemId}`;
    case 'facilities': return '#facilities';
    case 'facility_new': return '#facilities/new';
    case 'facility': return `#facilities/${route.targetId}`;
    case 'facility_edit': return `#facilities/${route.targetId}/edit`;
    case 'current_stock': return '#current_stock';
    case 'stock_item': return `#current_stock/items/${route.itemId}`;
    case 'stock_decision': return `#current_stock/decisions/${route.decisionId}`;
    case 'stock_adjust': return '#current_stock/adjust';
    case 'stock_count': return '#current_stock/count';
    case 'stock_opening': return '#current_stock/opening';
    case 'notifications': return '#notifications';
    case 'stock_alerts': return '#stock_alerts';
    case 'stock_alert_item': return `#stock_alerts/items/${route.itemId}`;
    case 'costing': return '#costing';
    case 'costing_item': return `#costing/items/${route.itemId}`;
    case 'invoices': return '#supplier_invoices';
    case 'invoice_new': return '#supplier_invoices/new';
    case 'invoice': return `#supplier_invoices/${route.supplierInvoiceId}`;
    case 'invoice_bills': return '#supplier_invoices/bills';
    case 'invoice_on_bill': return `#supplier_invoices/bills/${route.billId}`;
    case 'payment_requests': return '#payment_requests';
    case 'payment_request_new': return '#payment_requests/new';
    case 'payment_request': return `#payment_requests/${route.paymentRequestId}`;
    case 'payment_changes': return '#payment_requests/changes';
    case 'payment_change_new':
      return route.supplierInvoiceId === null ? '#payment_requests/changes/new' : `#payment_requests/changes/new/${route.supplierInvoiceId}`;
    case 'payment_change': return `#payment_requests/changes/${route.paymentChangeId}`;
    case 'supplier_statements': return '#payment_requests/statements';
    case 'supplier_statement_new': return '#payment_requests/statements/new';
    case 'supplier_statement': return `#payment_requests/statements/${route.supplierStatementId}`;
    case 'recurring_payments': return '#payment_requests/recurring';
    case 'recurring_payment_new': return '#payment_requests/recurring/new';
    case 'recurring_payment': return `#payment_requests/recurring/${route.recurringPaymentId}`;
    case 'payables_calendar': return '#payment_requests/calendar';
    case 'payments_dashboard': return '#payment_requests/dashboard';
    case 'expense_alerts': return '#payment_requests/alerts';
    case 'payment_reminders': return '#payment_requests/reminders';
    case 'second_approval': return '#payment_requests/second-approval';
    case 'purchase_budgets': return '#payment_requests/purchase-budgets';
    case 'spend_lists': return '#payment_requests/lists';
    case 'budgets': return '#payment_requests/budgets';
    case 'petty_cash': return '#petty_cash';
    case 'petty_cash_box': return `#petty_cash/${route.boxId}`;
    case 'maintenance_jobs': return '#maintenance';
    case 'maintenance_job_new': return '#maintenance/new';
    case 'maintenance_job': return `#maintenance/${route.maintenanceJobId}`;
    case 'maintenance_schedules': return '#maintenance/schedules';
    case 'maintenance_schedule_new': return '#maintenance/schedules/new';
    case 'maintenance_schedule': return `#maintenance/schedules/${route.maintenanceScheduleId}`;
    case 'maintenance_licenses': return '#maintenance/licenses';
    case 'maintenance_license_new': return '#maintenance/licenses/new';
    case 'maintenance_license': return `#maintenance/licenses/${route.maintenanceLicenseId}`;
    case 'maintenance_assets': return '#maintenance/assets';
    case 'maintenance_costs': return '#maintenance/costs';
    case 'maintenance_asset_new': return '#maintenance/assets/new';
    case 'maintenance_asset': return `#maintenance/assets/${route.maintenanceAssetId}`;
    case 'my_jobs': return '#my_jobs';
    case 'my_job': return `#my_jobs/${route.maintenanceJobId}`;
    case 'delivery_board': return '#deliveries';
    case 'delivery_routes': return '#deliveries/routes';
    case 'picking_sheet': return '#deliveries/picking';
    case 'driver_performance': return '#deliveries/performance';
    case 'my_deliveries': return '#my_deliveries';
    case 'purchase_orders': return '#purchase_orders';
    case 'purchase_order_new': return '#purchase_orders/new';
    case 'purchase_limits': return '#purchase_limits';
    case 'branch_closings': return '#branch_closings';
    case 'branch_transfers': return '#branch_transfers';
    case 'branch_usage': return '#branch_usage';
    case 'branch_transfer': return `#branch_transfers/${route.transferId}`;
    case 'messages': return '#messages';
    case 'message_new': return '#messages/new';
    case 'conversation': return `#messages/${route.conversationId}`;
    case 'teams': return '#teams';
    case 'team': return `#teams/${route.teamId}`;
    case 'requests': return '#requests';
    case 'request_new': return route.about === null ? '#requests/new' : `#requests/new/${route.about}`;
    case 'request': return `#requests/${route.requestId}`;
    case 'calendar': return '#calendar';
    case 'calendar_new': return '#calendar/new';
    case 'calendar_entry': return `#calendar/${route.entryId}`;
    case 'purchase_order': return `#purchase_orders/${route.purchaseOrderId}`;
    case 'replenishment_sources': return '#replenishment_sources';
    case 'replenishment_source': return `#replenishment_sources/${route.itemId}`;
    case 'order_cutoffs': return '#order_cutoffs';
    case 'order_cutoff': return `#order_cutoffs/${route.targetId}`;
    case 'par_levels': return '#par_levels';
    case 'par_branch': return `#par_levels/${route.branchId}`;
    case 'par_item': return `#par_levels/${route.branchId}/items/${route.itemId}`;
    case 'branch_orders': return '#branch_orders';
    case 'branch_order_new': return '#branch_orders/new';
    case 'branch_order': return `#branch_orders/${route.branchOrderId}`;
    case 'branch_order_reports': return '#branch_order_reports';
    case 'change_log': return '#change_log';
    case 'production': return '#production';
    case 'production_recipe': return `#production/recipes/${route.itemId}`;
    case 'production_batches': return '#production/batches';
    case 'production_plan': return '#production/plan';
    case 'production_batch_new': return '#production/batches/new';
    case 'production_batch': return `#production/batches/${route.batchId}`;
    case 'till_sales': return '#till_sales';
    case 'till_sales_import': return '#till_sales/import';
    case 'till_sales_products': return '#till_sales/products';
    case 'till_sales_lazywait': return '#till_sales/lazywait';
    case 'lazywait': return '#lazywait';
    case 'chart_of_accounts': return '#chart_of_accounts';
    case 'general_ledger': return '#general_ledger';
    case 'journals': return '#journals';
    case 'month_end': return '#month_end';
    case 'books_check': return '#books_check';
    case 'books_dashboard': return '#books_dashboard';
    case 'financial_statements': return '#financial_statements';
    case 'profit_plan': return '#profit_plan';
    case 'vat_return': return '#vat_return';
    case 'fixed_assets': return '#fixed_assets';
    case 'bank_reconciliation': return '#bank_reconciliation';
    case 'auditor_export': return '#auditor_export';
    case 'staff': return '#staff';
    case 'scheduling': return '#scheduling';
    case 'staff_schedules': return '#staff_schedules';
    case 'staff_schedule': return `#staff_schedules/${route.staffScheduleId}`;
    case 'settings': return '#settings';
    case 'help': return '#help';
    case 'cash_purchases': return '#cash_purchases';
    case 'cash_purchase_new': return '#cash_purchases/new';
    case 'cash_purchase': return `#cash_purchases/${route.decisionId}`;
    case 'stock_day': return '#stock_day';
    case 'capabilities': return '#capabilities';
    case 'capability': return `#capabilities/${route.capabilityKey}`;
    case 'roles': return '#roles';
    case 'role_new': return '#roles/new';
    case 'role': return `#roles/${route.roleKey}`;
    case 'users': return '#users';
    case 'user': return `#users/${route.personId}`;
    case 'unknown': return `#${route.id}`;
  }
}

/** The menu entry a route belongs to, for marking it current. */
export function navIdOf(route: Route): string | null {
  if (route.screen === 'home' || route.screen === 'unknown') return null;
  if (route.screen === 'notifications') return 'notifications';
  if (route.screen === 'petty_cash' || route.screen === 'petty_cash_box') return 'petty_cash';
  if (route.screen === 'capabilities' || route.screen === 'capability') return 'capabilities';
  if (route.screen === 'roles' || route.screen === 'role_new' || route.screen === 'role') return 'roles';
  if (route.screen === 'users' || route.screen === 'user') return 'users';
  if (route.screen === 'costing' || route.screen === 'costing_item') return 'costing';
  if (route.screen === 'invoices' || route.screen === 'invoice_new' || route.screen === 'invoice'
      || route.screen === 'invoice_bills' || route.screen === 'invoice_on_bill') return 'supplier_invoices';
  if (route.screen === 'payment_requests' || route.screen === 'payment_request_new' || route.screen === 'payment_request'
      || route.screen === 'payment_changes' || route.screen === 'payment_change_new' || route.screen === 'payment_change'
      || route.screen === 'supplier_statements' || route.screen === 'supplier_statement_new'
      || route.screen === 'supplier_statement' || route.screen === 'recurring_payments'
      || route.screen === 'recurring_payment_new' || route.screen === 'recurring_payment'
      || route.screen === 'payables_calendar' || route.screen === 'spend_lists'
      || route.screen === 'payments_dashboard' || route.screen === 'expense_alerts' || route.screen === 'payment_reminders' || route.screen === 'second_approval' || route.screen === 'purchase_budgets'
      || route.screen === 'budgets') return 'payment_requests';
  if (route.screen === 'maintenance_jobs' || route.screen === 'maintenance_job_new' || route.screen === 'maintenance_job'
      || route.screen === 'maintenance_schedules' || route.screen === 'maintenance_schedule_new' || route.screen === 'maintenance_schedule'
      || route.screen === 'maintenance_licenses' || route.screen === 'maintenance_license_new' || route.screen === 'maintenance_license'
      || route.screen === 'maintenance_assets' || route.screen === 'maintenance_costs' || route.screen === 'maintenance_asset_new' || route.screen === 'maintenance_asset') return 'maintenance';
  if (route.screen === 'my_jobs' || route.screen === 'my_job') return 'my_jobs';
  if (route.screen === 'delivery_board' || route.screen === 'delivery_routes' || route.screen === 'picking_sheet'
      || route.screen === 'driver_performance') return 'deliveries';
  if (route.screen === 'my_deliveries') return 'my_deliveries';
  if (route.screen === 'change_log') return 'change_log';
  if (route.screen === 'production' || route.screen.startsWith('production_')) return 'production';
  if (route.screen === 'till_sales' || route.screen.startsWith('till_sales_')) return 'till_sales';
  if (route.screen === 'lazywait') return 'lazywait';
  if (route.screen === 'chart_of_accounts') return 'chart_of_accounts';
  if (route.screen === 'general_ledger') return 'general_ledger';
  if (route.screen === 'journals') return 'journals';
  if (route.screen === 'month_end') return 'month_end';
  if (route.screen === 'books_check') return 'books_check';
  if (route.screen === 'books_dashboard') return 'books_dashboard';
  if (route.screen === 'financial_statements') return 'financial_statements';
  if (route.screen === 'profit_plan') return 'profit_plan';
  if (route.screen === 'vat_return') return 'vat_return';
  if (route.screen === 'fixed_assets') return 'fixed_assets';
  if (route.screen === 'bank_reconciliation') return 'bank_reconciliation';
  if (route.screen === 'auditor_export') return 'auditor_export';
  if (route.screen === 'staff') return 'staff';
  if (route.screen === 'scheduling') return 'scheduling';
  if (route.screen === 'staff_schedules' || route.screen === 'staff_schedule') return 'staff_schedules';
  if (route.screen === 'settings') return 'settings';
  if (route.screen === 'help') return 'help';
  if (route.screen === 'purchase_limits') return 'purchase_limits';
  // Before branch orders': both begin `branch_`.
  if (route.screen === 'branch_closings') return 'branch_closings';
  if (route.screen === 'branch_usage') return 'branch_usage';
  if (route.screen === 'branch_transfers' || route.screen === 'branch_transfer') return 'branch_transfers';
  if (route.screen === 'messages' || route.screen === 'message_new' || route.screen === 'conversation') return 'messages';
  if (route.screen === 'teams' || route.screen === 'team') return 'teams';
  if (route.screen === 'requests' || route.screen === 'request_new' || route.screen === 'request') return 'requests';
  if (route.screen === 'calendar' || route.screen === 'calendar_new' || route.screen === 'calendar_entry') return 'calendar';
  if (route.screen === 'cash_purchases' || route.screen === 'cash_purchase_new' || route.screen === 'cash_purchase') return 'cash_purchases';
  // Before stock's: both begin `stock_`.
  if (route.screen === 'stock_day') return 'stock_day';
  if (route.screen === 'replenishment_sources' || route.screen === 'replenishment_source') return 'replenishment_sources';
  if (route.screen === 'order_cutoffs' || route.screen === 'order_cutoff') return 'order_cutoffs';
  if (route.screen === 'par_levels' || route.screen === 'par_branch' || route.screen === 'par_item') return 'par_levels';
  if (route.screen.startsWith('purchase_')) return 'purchase_orders';
  // Before branch orders': both begin `branch_order`.
  if (route.screen === 'branch_order_reports') return 'branch_order_reports';
  if (route.screen.startsWith('branch_order')) return 'branch_orders';
  // Before stock's: both begin `stock_`.
  if (route.screen === 'stock_alerts' || route.screen === 'stock_alert_item') return 'stock_alerts';
  if (route.screen === 'transfer_prices' || route.screen === 'item_prices') return 'transfer_prices';
  if (route.screen === 'facilities' || route.screen.startsWith('facility')) return 'facilities';
  if (route.screen === 'current_stock' || route.screen.startsWith('stock_')) return 'current_stock';
  return route.screen === 'suppliers' || route.screen === 'supplier' || route.screen.startsWith('supplier_')
    ? 'suppliers' : 'items';
}
