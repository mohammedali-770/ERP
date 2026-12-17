/**
 * A database refusal, and the HTTP answer each kind of refusal gets.
 *
 * The ERP's write routes refuse by raising an SQLSTATE and, for every domain rule, a
 * named constraint (0012 names one for each). A refusal is an answer, not a failure: the
 * person at the till needs to read "the code ITM-001 is already used", not "error". So
 * the driver turns the refusal classes below into a `Refusal`, and `endpoint()` answers
 * it. Anything else — a broken connection, a missing function, a syntax error — stays an
 * error, is logged, and is answered 500 with nothing in it.
 *
 * What a refusal carries back depends on who raised it:
 *
 *   RAISED BY A ROUTE (plpgsql RAISE): its message, detail and hint, written for the
 *   person reading them, and its constraint name. They can name ids and codes the caller
 *   sent, and the capability a person may not use; never a credential, since no route
 *   that touches one raises with it.
 *
 *   RAISED BY POSTGRESQL ITSELF (a unique index, a CHECK, a NOT NULL): the constraint
 *   name, which the console can match, and a generic message. PostgreSQL's own words are
 *   not for people — "duplicate key value violates unique constraint", and a detail that
 *   prints the whole failing row, stamps and sequence numbers included (found in review).
 */
import type { Reply } from './http.ts';

/** The SQLSTATE classes the routes use to refuse. */
const REFUSAL = /^(22|23|P0002$)/;

export class Refusal extends Error {
  readonly sqlstate: string;
  readonly constraint: string | null;
  readonly detail: string | null;
  readonly hint: string | null;
  /** True when a route raised it with RAISE; false when PostgreSQL raised it itself. */
  readonly raised: boolean;

  constructor(sqlstate: string, message: string, constraint: string | null, detail: string | null, hint: string | null,
              raised = true) {
    super(message);
    this.name = 'Refusal';
    this.sqlstate = sqlstate;
    this.constraint = constraint;
    this.detail = detail;
    this.hint = hint;
    this.raised = raised;
  }
}

/**
 * The driver's error as a Refusal, or null when it is not one. Reads the fields
 * postgres.js puts on a PostgresError: `code`, `constraint_name`, `detail`, `hint`.
 */
export function asRefusal(error: unknown): Refusal | null {
  if (!(error instanceof Error)) return null;
  const e = error as Error & {
    code?: unknown; constraint_name?: unknown; detail?: unknown; hint?: unknown; routine?: unknown;
  };
  if (typeof e.code !== 'string' || !REFUSAL.test(e.code)) return null;
  const text = (v: unknown) => (typeof v === 'string' && v.length > 0 ? v : null);
  // exec_stmt_raise is the server routine behind plpgsql's RAISE: a route's own words.
  return new Refusal(e.code, e.message, text(e.constraint_name), text(e.detail), text(e.hint),
    e.routine === 'exec_stmt_raise');
}

/**
 * The answer a refusal gets:
 *
 *   409 already_recorded  23505 on a decision log's primary key — item_decision_pkey,
 *                         supplier_decision_pkey, transfer_price_decision_pkey,
 *                         facility_decision_pkey, stock_decision_pkey,
 *                         stock_minimum_decision_pkey, purchase_order_decision_pkey,
 *                         purchase_limit_decision_pkey, replenishment_source_decision_pkey,
 *                         order_cutoff_decision_pkey, par_level_decision_pkey,
 *                         branch_order_decision_pkey, recipe_decision_pkey,
 *                         production_decision_pkey, lot_rule_decision_pkey,
 *                         till_sales_import_decision_pkey,
 *                         till_mapping_decision_pkey,
 *                         stock_cost_decision_pkey,
 *                         person_preference_decision_pkey,
 *                         role_decision_pkey, identity_decision_pkey,
 *                         supplier_invoice_decision_pkey,
 *                         payment_request_decision_pkey,
 *                         payment_change_decision_pkey, supplier_statement_decision_pkey,
 *                         recurring_payment_decision_pkey,
 *                         expense_category_decision_pkey, cost_centre_decision_pkey,
 *                         supplier_invoice_copy_pkey, payment_proof_pkey,
 *                         budget_decision_pkey, petty_cash_box_decision_pkey,
 *                         petty_cash_top_up_decision_pkey, petty_cash_spend_pkey,
 *                         petty_cash_spend_void_pkey,
 *                         delivery_photo_pkey, branch_closing_decision_pkey,
 *                         branch_transfer_outcome_pkey, till_deduction_decision_pkey,
 *                         team_decision_pkey, conversation_pkey, message_pkey, request_decision_pkey,
 *                         maintenance_job_decision_pkey, maintenance_schedule_decision_pkey,
 *                         maintenance_license_decision_pkey,
 *                         maintenance_asset_decision_pkey,
 *                         maintenance_license_copy_pkey, maintenance_contractor_bill_pkey,
 *                         maintenance_contractor_bill_void_pkey,
 *                         driver_route_decision_pkey, delivery_decision_pkey — RAISED by that log's
 *                         assert_*_decision_is_new(), or re-raised whole by its import:
 *                         a retry of a write that already succeeded. The console reads the
 *                         record's history to confirm. The same constraint raised natively
 *                         is a conflict, not a retry: nothing was recorded (found in
 *                         review).
 *   409 conflict          any other 23505: a code or a name already taken, a stock
 *                         decision already reversed (stock_already_reversed), or an order id
 *                         already raised under another decision (purchase_order_raised_once).
 *   409 stale             the form was loaded before someone else changed the record
 *                         (item_stale, supplier_stale, supplier_item_stale, facility_stale,
 *                         stock_minimum_stale, purchase_limit_stale, replenishment_source_stale,
 *                         order_cutoff_stale, par_level_stale, branch_order_stale, lot_rule_stale,
 *                         stock_cost_stale, branch_closing_stale, till_deduction_stale,
 *                         driver_route_stale).
 *   403 forbidden         23001 with no constraint: erp.assert_permitted() refused — the
 *                         capability is hidden or closed, or the person may not act here.
 *                         Every other 23001 a route reachable here raises names a
 *                         constraint. A future trigger raising restrict_violation without
 *                         one would be answered 403 too: name the constraint.
 *   422 refused           23001 naming a rule: the request breaks one (a retired item, a
 *                         fixed base unit, a final retirement, a price already in effect,
 *                         stock that would go below zero, a movement dated before a count,
 *                         an order approved by its raiser, a receipt past what is still to
 *                         come, a limit set to what it already is, a par set from a facility
 *                         that does not supply its item).
 *   422 invalid           22xxx, 23502, 23503, 23514: the request is malformed or names
 *                         something that does not exist in a way a form can correct.
 *   404 not_found         P0002: no such item, conversion, facility or stock decision — or
 *                         one of another brand, or a stock decision at another facility,
 *                         which the routes answer exactly as a missing one. Also no such
 *                         purchase order or receipt at the facility asked
 *                         (purchase_order_exists, purchase_receipt_exists), and no such line
 *                         on an order that does exist (purchase_order_line_exists): the
 *                         console reads `constraint` to tell the two apart.
 *
 * A retry's hint names the read its route's author meant. A purchase receipt or its
 * reversal is a stock decision, so its hint names erp.get_stock_decision(); the console
 * confirms it through the order instead, whose receipts carry both ids (ADR-0032).
 */
const GENERIC: Readonly<Record<string, string>> = {
  conflict: 'a value that must be unique is already in use',
  invalid: 'a value breaks a rule of the record',
  refused: 'the request breaks a rule of the record',
  not_found: 'no such record',
  forbidden: 'not permitted',
  stale: 'the record has changed since it was read',
  already_recorded: 'this decision is already recorded',
};

/** The logs whose route-raised 23505 is a retry. A module adds its log here. */
const DECISION_LOGS: ReadonlySet<string> = new Set([
  'item_decision_pkey', 'supplier_decision_pkey', 'transfer_price_decision_pkey', 'facility_decision_pkey',
  'stock_decision_pkey', 'stock_minimum_decision_pkey', 'purchase_order_decision_pkey', 'purchase_limit_decision_pkey',
  'replenishment_source_decision_pkey', 'order_cutoff_decision_pkey', 'par_level_decision_pkey',
  'branch_order_decision_pkey', 'recipe_decision_pkey', 'production_decision_pkey', 'lot_rule_decision_pkey',
  'branch_order_decision_pkey', 'recipe_decision_pkey', 'production_decision_pkey',
  'till_sales_import_decision_pkey', 'till_mapping_decision_pkey',
  'stock_cost_decision_pkey',
  'person_preference_decision_pkey',
  'role_decision_pkey', 'identity_decision_pkey',
  'supplier_invoice_decision_pkey',
  'payment_request_decision_pkey',
  'payment_change_decision_pkey',
  // 0054: a supplier statement as typed (ADR-0064).
  'supplier_statement_decision_pkey',
  'recurring_payment_decision_pkey',
  // 0056: an expense category and a cost centre (ADR-0066).
  'expense_category_decision_pkey',
  'cost_centre_decision_pkey',
  // 0057: an invoice's scanned copy and a payment's proof, each its own record (ADR-0066).
  'supplier_invoice_copy_pkey', 'payment_proof_pkey',
  'budget_decision_pkey', 'payment_split_decision_pkey', 'cost_centre_import_log_pkey', 'payment_part_pkey', 'payment_part_void_pkey',
  // 0220: a petty cash box's and a top-up's decisions, a spend and its voiding (ADR-0068).
  'petty_cash_box_decision_pkey', 'petty_cash_top_up_decision_pkey', 'petty_cash_spend_pkey',
  'petty_cash_spend_void_pkey',
  // 0308, 0309: a second approval, its limit and a purchase budget (ADR-0308, ADR-0309), found
  // missing when 0313 was added: their retries were answered as a bare conflict.
  'payment_second_approval_decision_pkey', 'payment_second_approval_limit_decision_pkey', 'purchase_budget_decision_pkey',
  // 0313: an account of the chart (ADR-0313).
  'gl_account_decision_pkey',
  // 0317: a journal's and a month's decisions (ADR-0317).
  'gl_journal_decision_pkey', 'gl_period_decision_pkey',
  // 0318: a fixed asset's decisions (ADR-0319).
  'fixed_asset_decision_pkey',
  // 0319: a bank statement imported and a bank line's decisions (ADR-0320).
  'bank_import_log_pkey', 'bank_line_decision_pkey',
  // 0327: a bank line booked and a bank rule set (ADR-0328).
  'bank_booking_decision_pkey', 'bank_rule_decision_pkey',
  // 0328: a VAT return filed, paid or cancelled (ADR-0329).
  'vat_return_decision_pkey',
  'staff_profile_decision_pkey', 'staff_import_log_pkey',
  // 0322: scheduling facts (ADR-0323).
  'staff_facts_decision_pkey', 'workplace_facts_decision_pkey', 'scheduling_rules_decision_pkey', 'staff_schedule_decision_pkey',
  // 0326: a customer, its invoices and credit notes, money received and a cancellation (ADR-0327).
  'customer_decision_pkey', 'customer_invoice_pkey', 'customer_receipt_pkey', 'customer_cancel_log_pkey',
  // 0045: a photo is its own record, named by its id, so a retry collides on its key (ADR-0054).
  'delivery_photo_pkey',
  // 0070: a branch's closing time (ADR-0080).
  'branch_closing_decision_pkey',
  // 0073: how a transfer between branches ended, keyed by its own decision (ADR-0080 step 2c).
  'branch_transfer_outcome_pkey',
  // 0076: a branch's till sales switch (ADR-0080 step 4).
  'till_deduction_decision_pkey',
  // 0090: a team's log, and a conversation and a message, each keyed by its own id (ADR-0100).
  'team_decision_pkey', 'conversation_pkey', 'message_pkey',
  // 0091: a request's log (ADR-0101).
  'request_decision_pkey', 'notification_choice_decision_pkey',
  // 0095: the calendar's log (ADR-0104).
  'calendar_decision_pkey',
  // 0100: a maintenance job (ADR-0110); 0102: a maintenance schedule (ADR-0111); 0103: a license (ADR-0112);
  // 0104: a vehicle or piece of equipment (ADR-0113).
  'maintenance_job_decision_pkey', 'maintenance_schedule_decision_pkey', 'maintenance_license_decision_pkey',
  'maintenance_asset_decision_pkey',
  // 0105: a license's scanned copy (ADR-0112's scanned copy addendum).
  'maintenance_license_copy_pkey', 'maintenance_contractor_bill_pkey', 'maintenance_contractor_bill_void_pkey',
  // 0080: a driver's usual route and a delivery (ADR-0090).
  'driver_route_decision_pkey', 'delivery_decision_pkey',
  // 0120: Lazywait's connection and branch logs, and the pull log (ADR-0120).
  'lazywait_connection_decision_pkey', 'lazywait_branch_decision_pkey', 'lazywait_pull_log_pkey',
  'lazywait_staff_sync_log_pkey',
  'lazywait_supplier_sync_log_pkey',
  // 0210: Lazywait's raw materials, read each night and reviewed (ADR-0141).
  'lazywait_raw_material_sync_log_pkey', 'lazywait_raw_material_decision_pkey',
  // 0240: Lazywait's menu, read each night into till products (ADR-0146).
  'lazywait_menu_sync_log_pkey',
  // 0172: a capability decision taken from the console (ADR-0130 §6).
  'capability_decision_pkey',
  // 0300: an item's barcode (ADR-0300).
  'item_barcode_decision_pkey',
]);

/** The stamps an edit form sends back, whose 23001 means someone changed the record since. */
const STALE: ReadonlySet<string> = new Set([
  'item_stale', 'supplier_stale', 'supplier_item_stale', 'facility_stale', 'stock_minimum_stale', 'purchase_limit_stale',
  'replenishment_source_stale', 'order_cutoff_stale', 'par_level_stale', 'branch_order_stale', 'lot_rule_stale',
  'stock_cost_stale', 'branch_closing_stale', 'till_deduction_stale', 'notification_choice_is_current', 'maintenance_schedule_stale',
  'maintenance_license_stale',
  'maintenance_asset_stale',
  'calendar_entry_stale',
  'lazywait_raw_material_review_stale',
  'driver_route_stale',
  'lazywait_branch_stale', 'lazywait_connection_stale',
  'capability_stale',
  'item_barcode_stale',
  'payment_split_stale', 'payment_second_approval_limit_stale', 'purchase_budget_stale',
  'gl_account_stale',
  'fixed_asset_stale',
  'staff_profile_stale',
  'staff_facts_stale', 'workplace_facts_stale', 'scheduling_rules_stale', 'staff_schedule_stale',
  'customer_stale',
  'bank_rule_stale',
]);

export function refusalReply(r: Refusal): Reply {
  const body = (status: string) => ({
    status,
    message: r.raised ? r.message : GENERIC[status]!,
    ...(r.constraint === null ? {} : { constraint: r.constraint }),
    ...(!r.raised || r.detail === null ? {} : { detail: r.detail }),
    ...(!r.raised || r.hint === null ? {} : { hint: r.hint }),
  });
  if (r.sqlstate === '23505') {
    const retry = r.raised && r.constraint !== null && DECISION_LOGS.has(r.constraint);
    return { http: 409, body: body(retry ? 'already_recorded' : 'conflict') };
  }
  if (r.sqlstate === '23001') {
    if (r.constraint === null) return { http: 403, body: body('forbidden') };
    if (STALE.has(r.constraint)) return { http: 409, body: body('stale') };
    return { http: 422, body: body('refused') };
  }
  if (r.sqlstate === 'P0002') return { http: 404, body: body('not_found') };
  return { http: 422, body: body('invalid') };
}
