/**
 * What a person reads when the edge says no: sign-in's answers, a refusal, an import's
 * problems. Plain TypeScript so test/logic.test.ts reads every branch.
 *
 * A refusal is shown in two parts: a sentence in the reader's language for its kind
 * (`refusal_conflict`…), and, under it, the database's own words when a route wrote them
 * (refusal.ts passes a RAISE's message through and withholds PostgreSQL's). Those words
 * are English and name the code or line at fault, which is what a person needs to fix
 * an import. An opening stock file's failing lines are the exception: the owner asked for
 * them in the reader's language (ADR-0038, answer E), so each of 0030's reasons is read back
 * from its English into a sentence of the reader's, and the rule's name stays for support.
 *
 * Requirements: PRG-014 · IAM-P02
 */
import type { Failure, SignInResult } from './api.ts';
import type { ImportProblem } from './csv.ts';
import { label, t, type Key, type Lang } from './i18n.ts';
import { COST_CENTRE_LINE_REASONS } from './cost-centre-import.ts';
import { rowFailures } from './bank.ts';
import { STAFF_LINE_REASONS } from './staff.ts';

export interface Message {
  readonly text: string;
  /** The database's own words, when there are any worth showing. */
  readonly detail: string | null;
  /** An opening file's failing lines, in the reader's language (0030); absent otherwise. */
  readonly lines?: readonly string[];
}

/**
 * 0030's failing-line reasons, in the order its loop raises them, each read back from the
 * English the migration writes ('line <n>: <reason>'). A line no pattern reads is shown as
 * the database wrote it, so a reason added later is never lost, only left untranslated;
 * test/stock.test.ts counts 0030's reasons against this list, so that fails `npm test`.
 */
export const OPENING_LINE_REASONS: ReadonlyArray<{ readonly re: RegExp; readonly key: Key; readonly vars: readonly string[] }> = [
  { re: /^a row is an object$/, key: 'opening_line_not_object', vars: [] },
  { re: /^the item code is missing$/, key: 'opening_line_no_code', vars: [] },
  { re: /^no item (\S+) in (.+)'s brand$/, key: 'opening_line_no_item', vars: ['code', 'facility'] },
  { re: /^item (\S+) is retired and admits no new work$/, key: 'opening_line_retired', vars: ['code'] },
  { re: /^(\S+) expires: state the expiry on its label, as YYYY-MM-DD$/, key: 'opening_line_no_expiry', vars: ['code'] },
  { re: /^(\S+) has no lot rule, and states no expiry$/, key: 'opening_line_no_rule', vars: ['code'] },
  { re: /^an expiry is a calendar day written YYYY-MM-DD$/, key: 'opening_line_bad_expiry', vars: [] },
  { re: /^the pack is missing: write (\S+) for the base unit$/, key: 'opening_line_no_pack', vars: ['base'] },
  { re: /^(\S+) has no pack (\S+) in use\. In use: (.*)$/, key: 'opening_line_pack_unknown', vars: ['code', 'pack', 'packs'] },
  { re: /^(\S+) in (\S+) is already on line (.+): add the quantities together$/, key: 'opening_line_repeated', vars: ['code', 'pack', 'first'] },
  { re: /^(\S+) in (\S+) expiring (\S+) is already on line (.+): add the quantities together$/, key: 'opening_line_lot_repeated', vars: ['code', 'pack', 'expiry', 'first'] },
  { re: /^a quantity is a number with up to twelve digits and six decimal places, written with a point$/, key: 'opening_line_quantity', vars: [] },
  { re: /^(\S+) (\S+) is past six decimal places in (\S+): enter it in a larger pack, or in the base unit$/, key: 'opening_line_inexact', vars: ['quantity', 'pack', 'base'] },
  { re: /^(\S+) (\S+) is more than any store holds$/, key: 'opening_line_too_much', vars: ['quantity', 'pack'] },
  { re: /^(\S+) expires, so each line is a lot found, more than nothing$/, key: 'opening_line_lot_nothing', vars: ['code'] },
  { re: /^(\S+) expired on (\S+): expired stock is thrown away, not loaded$/, key: 'opening_line_expired', vars: ['code', 'expiry'] },
  { re: /^(\S+) is already held at (.+): count it on the count form instead$/, key: 'opening_line_held', vars: ['code', 'facility'] },
];

/** One of 0030's failing lines in the reader's language, or as written when unknown. */
export function openingLine(lang: Lang, raw: string): string {
  return fileLine(lang, raw, OPENING_LINE_REASONS);
}

/** A file's failing line ('line <n>: <reason>') in the reader's language, or as written when unknown. */
export function fileLine(lang: Lang, raw: string,
                         reasons: ReadonlyArray<{ readonly re: RegExp; readonly key: Key; readonly vars: readonly string[] }>): string {
  const m = /^line (.+?): (.*)$/.exec(raw);
  if (m === null) return raw;
  const [, line, reason] = m as unknown as [string, string, string];
  for (const r of reasons) {
    const hit = r.re.exec(reason);
    if (hit === null) continue;
    const vars: Record<string, string> = { line };
    r.vars.forEach((name, i) => { vars[name] = hit[i + 1] ?? ''; });
    return t(lang, r.key, vars);
  }
  return raw;
}

const REFUSAL_KEY: Readonly<Record<string, Key>> = {
  forbidden: 'refusal_forbidden',
  conflict: 'refusal_conflict',
  stale: 'refusal_stale',
  refused: 'refusal_refused',
  invalid: 'refusal_invalid',
  not_found: 'refusal_not_found',
  no_such_route: 'refusal_not_found',
  too_large: 'refusal_too_large',
  already_recorded: 'already_recorded',
  idle: 'session_idle',
  unauthenticated: 'session_ended',
  ended: 'session_ended',
  expired: 'session_ended',
  disabled: 'signin_account_disabled',
};

/**
 * The rules a person is likeliest to meet, by the constraint 0012, 0016, 0018, 0019, 0020, 0022, 0023, 0024, 0026 or 0027 names for each. Some are
 * PostgreSQL's own checks, whose words the edge withholds (refusal.ts), so without this a
 * missing Arabic description read only "a value is not valid" (found running the screens).
 */
const RULE_KEY: Readonly<Record<string, Key>> = {
  // 0060's, for roles and who holds them (ADR-0070). Not role_decision_pkey or
  // identity_decision_pkey, for the reason given below for supplier_decision_pkey.
  role_key_is_taken: 'rule_role_key_taken',
  role_key_is_well_formed: 'rule_role_key',
  role_decision_names_are_short: 'rule_role_names',
  role_decision_reason_is_stated: 'rule_reason_required',
  role_unchanged: 'rule_role_unchanged',
  role_permission_unchanged: 'rule_role_permission_unchanged',
  role_permission_named_once: 'rule_role_permission_once',
  role_keeps_its_administration: 'rule_role_keeps_admin',
  role_is_held: 'rule_role_is_held',
  role_is_retired: 'rule_role_is_retired',
  role_exists: 'rule_no_role',
  // 0172's, for the capability switches (ADR-0130 §6). Not capability_decision_pkey, as above.
  capability_exists: 'rule_no_capability',
  capability_stale: 'rule_capability_stale',
  capability_state_unchanged: 'rule_capability_unchanged',
  capability_needs_its_dependencies: 'rule_capability_needs',
  capability_is_needed: 'rule_capability_needed',
  capability_is_protected: 'rule_capability_protected',
  capability_facility_is_open: 'rule_capability_facility',
  capability_state_is_known: 'rule_capability_state',
  person_role_unchanged: 'rule_person_role_unchanged',
  item_code_key: 'rule_code_taken',
  item_code_is_canonical: 'rule_code_canonical',
  item_description_is_bilingual: 'rule_descriptions_paired',
  item_decision_reason_is_stated: 'rule_reason_required',
  item_unit_factor_required: 'rule_factor_required',
  item_unit_factor_inexact: 'rule_factor_inexact',
  item_unit_agrees_with_its_dimension: 'rule_unit_disagrees',
  // 0016's, for suppliers and what they sell. Stale and missing are named per record, so
  // a supplier's refusal does not speak of "this item".
  // Not supplier_decision_pkey: a route's retry answer is already_recorded, which every
  // screen treats as saved; the same constraint reaching here is PostgreSQL's own
  // collision, where nothing was recorded, and "already saved" would be false (review).
  supplier_code_key: 'rule_supplier_code_taken',
  supplier_code_is_canonical: 'rule_supplier_code_canonical',
  supplier_active_name_en_key: 'rule_supplier_name_taken',
  supplier_active_name_ar_key: 'rule_supplier_name_taken',
  supplier_names_are_bilingual: 'rule_supplier_names',
  supplier_names_are_canonical: 'rule_supplier_names',
  supplier_vat_number_is_valid: 'rule_vat',
  supplier_cr_number_is_valid: 'rule_cr',
  supplier_payment_terms_are_days: 'rule_terms',
  supplier_contacts_are_canonical: 'rule_contact',
  supplier_decision_reason_is_stated: 'rule_reason_required',
  supplier_stale: 'rule_supplier_stale',
  supplier_exists: 'rule_no_supplier',
  supplier_is_retired: 'rule_supplier_retired',
  supplier_status_unchanged: 'rule_supplier_status_unchanged',
  supplier_item_one_active: 'rule_supply_one_active',
  supplier_item_one_preferred: 'rule_one_preferred',
  supplier_item_conversion_is_active: 'rule_pack_retired',
  item_admits_no_new_work: 'rule_item_retired',
  supplier_item_retirement_final: 'rule_supply_final',
  supplier_item_already_retired: 'rule_supply_already_retired',
  supplier_item_code_is_canonical: 'rule_supply_code',
  supplier_item_stale: 'rule_supply_stale',
  supplier_item_exists: 'rule_no_supply',
  // 0018's, for transfer prices. Not transfer_price_decision_pkey, for the reason given
  // above for supplier_decision_pkey.
  transfer_price_is_minor_units: 'rule_price_amount',
  transfer_price_currency_is_known: 'rule_price_currency',
  transfer_price_not_backdated: 'rule_price_backdated',
  transfer_price_one_per_moment: 'rule_price_one_per_moment',
  transfer_price_unchanged: 'rule_price_unchanged',
  transfer_price_same_as_next: 'rule_price_same_as_next',
  transfer_price_conversion_is_active: 'rule_price_pack_retired',
  transfer_price_in_effect: 'rule_price_in_effect',
  transfer_price_already_withdrawn: 'rule_price_already_withdrawn',
  transfer_price_withdrawal_repeats: 'rule_price_withdrawal_repeats',
  transfer_price_decision_reason_is_stated: 'rule_reason_required',
  transfer_price_exists: 'rule_no_price',
  // 0019's, for facilities. Not facility_decision_pkey, for the reason given above for
  // supplier_decision_pkey.
  facility_code_key: 'rule_facility_code_taken',
  facility_code_is_canonical: 'rule_facility_code_canonical',
  facility_type_is_known: 'rule_facility_type',
  facility_names_are_bilingual: 'rule_facility_names',
  facility_names_are_canonical: 'rule_facility_names',
  facility_addresses_are_canonical: 'rule_facility_addresses',
  facility_area_is_whole: 'rule_area_whole',
  facility_area_is_on_earth: 'rule_area_on_earth',
  facility_radius_is_metres: 'rule_radius',
  facility_is_not_the_organisation: 'rule_facility_is_org',
  facility_decision_reason_is_stated: 'rule_reason_required',
  facility_stale: 'rule_facility_stale',
  facility_is_closed: 'rule_facility_closed',
  facility_status_unchanged: 'rule_facility_status_unchanged',
  facility_exists: 'rule_no_facility',
  operating_unit_exists: 'rule_no_operating_unit',
  facility_admits_no_new_work: 'rule_facility_no_new_work',
  // 0020's, for stock. Not stock_decision_pkey, for the reason given above for
  // supplier_decision_pkey.
  stock_would_go_negative: 'rule_stock_negative',
  stock_backdated_before_count: 'rule_stock_backdated',
  stock_count_moment_taken: 'rule_stock_count_moment',
  // 0030's: an opening file whose lines failed. Its detail names each line.
  opening_stock_import_refused: 'rule_opening_refused',
  // 0304's (ADR-0304). Not cost_centre_import_log_pkey: a retry's answer.
  cost_centre_import_refused: 'rule_cc_import_refused',
  // 0321's (ADR-0322). Not staff_import_log_pkey nor staff_profile_decision_pkey: a retry's answer.
  staff_import_refused: 'rule_staff_import_refused',
  staff_import_shape: 'rule_staff_import_shape',
  staff_import_file_name_is_canonical: 'rule_staff_import_shape',
  staff_person_exists: 'rule_staff_no_person',
  staff_job_title_is_canonical: 'staff_problem_too_long',
  staff_department_is_canonical: 'staff_problem_too_long',
  staff_workplace_is_canonical: 'staff_problem_too_long',
  staff_note_is_canonical: 'staff_problem_note_too_long',
  staff_profile_stale: 'rule_staff_stale',
  // 0322's (ADR-0323). Not the three decision pkeys: a retry's answer.
  staff_facts_shape: 'rule_sch_facts_shape',
  workplace_facts_shape: 'rule_sch_facts_shape',
  scheduling_rules_shape: 'rule_sch_facts_shape',
  scheduling_place_unknown: 'rule_sch_place_unknown',
  staff_facts_stale: 'rule_sch_stale',
  workplace_facts_stale: 'rule_sch_stale',
  scheduling_rules_stale: 'rule_sch_stale',
  cost_centre_import_shape: 'rule_cc_import_shape',
  cost_centre_import_file_name_is_canonical: 'rule_cc_import_shape',
  cost_centre_import_reason_is_canonical: 'rule_spend_reason',
  opening_lots_item_holds_stock: 'rule_opening_lots_held',
  stock_reversal_counted_since: 'rule_stock_counted_since',
  stock_decision_is_not_reversible: 'rule_stock_not_reversible',
  stock_already_reversed: 'rule_stock_already_reversed',
  // Still raised by the routes 0070 left: a receipt or a lot read is a warehouse's or factory's.
  stock_branch_business_day_undecided: 'rule_stock_branch',
  // 0070's (ADR-0080): a branch holds stock only once it has a closing time, and only for
  // counts, adjustments, write-offs and their reversals.
  branch_closing_time_unset: 'rule_branch_closing_unset',
  stock_kind_not_at_branch: 'rule_stock_kind_branch',
  // 0070's closing times. Not branch_closing_decision_pkey, for the reason given above for
  // supplier_decision_pkey.
  branch_closing_facility_required: 'rule_branch_closing_facility',
  branch_closing_is_a_branchs: 'rule_branch_closing_branch',
  branch_closing_is_valid: 'rule_branch_closing_valid',
  branch_closing_reason_is_stated: 'rule_reason_required',
  branch_closing_stale: 'rule_branch_closing_stale',
  branch_closing_unchanged: 'rule_branch_closing_unchanged',
  branch_closing_moves_the_day: 'rule_branch_closing_moves_day',
  // 0076's till sales switch (W3-F). Not till_deduction_decision_pkey, as above.
  till_deduction_facility_required: 'rule_till_deduction_facility',
  till_deduction_is_a_branchs: 'rule_till_deduction_branch',
  till_deduction_reason_is_stated: 'rule_reason_required',
  till_deduction_stale: 'rule_till_deduction_stale',
  till_deduction_unchanged: 'rule_till_deduction_unchanged',
  till_deduction_starts_ahead: 'rule_till_deduction_starts_ahead',
  till_sale_through_its_import: 'rule_till_sale_through_its_import',
  // 0071's closing count (W3-A).
  branch_closing_count_too_late: 'rule_closing_count_too_late',
  branch_closing_count_taken: 'rule_closing_count_taken',
  // 0072 (W3-B): a waste or a damage at a branch is recorded with its photos.
  branch_waste_needs_a_photo: 'rule_waste_needs_a_photo',
  branch_waste_has_one_to_three_photos: 'rule_waste_photo_count',
  branch_waste_is_a_branchs: 'rule_waste_is_a_branchs',
  branch_waste_photo_is_small: 'rule_photo_is_small',
  branch_waste_photo_is_an_image: 'rule_photo_is_an_image',
  branch_waste_photo_exists: 'rule_waste_photo_exists',
  branch_waste_exists: 'rule_waste_exists',
  // 0073's transfers between branches (W3-C). Not branch_transfer_outcome_pkey, a retry.
  branch_transfer_is_between_branches: 'rule_transfer_between_branches',
  branch_transfer_to_another_branch: 'rule_transfer_to_another_branch',
  branch_transfer_within_brand: 'rule_transfer_within_brand',
  branch_transfer_ended: 'rule_transfer_ended',
  branch_transfer_exists: 'rule_transfer_exists',
  branch_transfer_lines_are_stated: 'rule_transfer_lines_stated',
  branch_transfer_received_within_sent: 'rule_transfer_received_within_sent',
  branch_closing_count_is_a_branchs: 'rule_closing_count_branch',
  // 0075's usage between closing counts (W3-E).
  branch_usage_at_a_branch: 'rule_usage_at_a_branch',
  branch_usage_period: 'rule_usage_period',
  stock_facility_holds_no_stock: 'rule_stock_office',
  stock_facility_required: 'rule_stock_facility_required',
  stock_quantity_is_valid: 'rule_stock_quantity',
  stock_quantity_inexact: 'rule_stock_inexact',
  stock_line_repeats: 'rule_stock_line_repeats',
  stock_direction_is_known: 'rule_stock_direction',
  stock_lines_are_stated: 'rule_stock_lines',
  stock_not_in_future: 'rule_stock_future',
  stock_moment_before_facility: 'rule_stock_before_facility',
  stock_override_reason_is_stated: 'rule_stock_override_reason',
  stock_decision_reason_is_stated: 'rule_reason_required',
  stock_decision_exists: 'rule_no_stock_decision',
  item_unit_exists: 'rule_no_pack',
  // 0022's, for minimums. Not stock_minimum_decision_pkey, for the reason given above.
  stock_minimum_stale: 'rule_minimum_stale',
  stock_minimum_unchanged: 'rule_minimum_unchanged',
  stock_minimum_not_set: 'rule_minimum_not_set',
  stock_minimum_pack_is_retired: 'rule_minimum_pack_retired',
  stock_minimum_is_valid: 'rule_minimum_quantity',
  stock_minimum_inexact: 'rule_minimum_inexact',
  stock_minimum_reason_is_stated: 'rule_reason_required',
  // 0033's, for costs. Not stock_cost_decision_pkey, for the reason given above.
  stock_cost_stale: 'rule_cost_stale',
  stock_cost_decision_price_is_minor_units: 'rule_cost_price',
  stock_cost_decision_reason_is_stated: 'rule_reason_required',
  // 0023's, for purchase orders, receipts and limits. Not purchase_order_decision_pkey or
  // purchase_limit_decision_pkey, for the reason given above for supplier_decision_pkey.
  purchase_order_self_approval: 'rule_po_self_approval',
  purchase_order_not_pending: 'rule_po_not_pending',
  purchase_order_is_finished: 'rule_po_finished',
  purchase_order_has_receipts: 'rule_po_has_receipts',
  purchase_order_not_approved: 'rule_po_not_approved',
  purchase_order_nothing_received: 'rule_po_nothing_received',
  purchase_order_received_in_full: 'rule_po_received_in_full',
  purchase_order_line_not_supplied: 'rule_po_not_supplied',
  purchase_order_line_pack_is_retired: 'rule_po_pack_retired',
  purchase_order_line_pack_once: 'rule_po_pack_once',
  purchase_order_line_quantity_is_exact: 'rule_po_quantity',
  purchase_order_line_base_is_exact: 'rule_po_base_inexact',
  purchase_order_line_price_is_minor_units: 'rule_po_price',
  purchase_order_line_amount_is_minor_units: 'rule_po_line_amount',
  purchase_order_subtotal_is_minor_units: 'rule_po_subtotal',
  purchase_order_vat_rate_is_known: 'rule_po_vat',
  purchase_order_lines_are_stated: 'rule_po_lines',
  purchase_order_reason_is_stated: 'rule_reason_required',
  purchase_order_raised_once: 'rule_po_raised_once',
  purchase_order_exists: 'rule_no_order',
  purchase_order_line_exists: 'rule_no_order_line',
  purchase_receipt_exists: 'rule_no_receipt',
  purchase_receipt_exceeds_order: 'rule_receipt_exceeds',
  purchase_receipt_before_order: 'rule_receipt_before_order',
  purchase_receipt_delivery_note_is_canonical: 'rule_delivery_note',
  purchase_receipt_line_supplier_lot_is_canonical: 'rule_supplier_lot',
  purchase_receipt_line_once: 'rule_receipt_line_once',
  purchase_receipt_lines_are_stated: 'rule_receipt_lines',
  stock_receipt_reversed_through_its_order: 'rule_stock_receipt_through_order',
  // 0042's, for returns to a supplier.
  supplier_return_within_receipt: 'rule_return_exceeds',
  supplier_return_of_a_reversed_receipt: 'rule_return_of_reversed_receipt',
  purchase_receipt_has_supplier_returns: 'rule_receipt_has_returns',
  purchase_receipt_line_exists: 'rule_no_receipt_line',
  supplier_return_period: 'rule_return_period',
  // 0034's, for cash purchases and the day's sheet. Not stock_decision_pkey, for the reason
  // given above for supplier_decision_pkey; cash_purchase_is_fixed is the owner's, never a person's.
  cash_purchase_lines_are_stated: 'rule_cp_lines',
  cash_purchase_line_pack_once: 'rule_cp_pack_once',
  cash_purchase_line_pack_is_retired: 'rule_cp_pack_retired',
  cash_purchase_line_amount_is_minor_units: 'rule_cp_amount',
  cash_purchase_total_is_minor_units: 'rule_cp_total',
  cash_purchase_slip_number_is_canonical: 'rule_cp_slip',
  cash_purchase_exists: 'rule_cp_no_purchase',
  cash_purchase_period: 'rule_cp_period',
  stock_day_is_stated: 'rule_sd_day',
  // 0050's, for supplier invoices. Not supplier_invoice_decision_pkey, for the reason given
  // above for supplier_decision_pkey; the guards (fixed, never deleted, moves forward,
  // recorded once) are the owner's, never a person's.
  supplier_invoice_order_not_invoiceable: 'rule_si_not_invoiceable',
  supplier_invoice_order_nothing_received: 'rule_si_nothing_received',
  supplier_invoice_date_is_stated: 'rule_si_date',
  supplier_invoice_decision_shape: 'rule_si_due_before_date',
  supplier_invoice_lines_are_stated: 'rule_si_lines',
  supplier_invoice_line_against_its_order_line: 'rule_si_line_against_order',
  supplier_invoice_line_order_line_once: 'rule_si_line_once',
  supplier_invoice_line_quantity_is_exact: 'rule_si_line_quantity',
  supplier_invoice_line_price_is_minor_units: 'rule_si_line_price',
  supplier_invoice_line_amount_is_minor_units: 'rule_si_line_amount',
  supplier_invoice_subtotal_is_minor_units: 'rule_si_amount',
  supplier_invoice_vat_is_minor_units: 'rule_si_amount',
  supplier_invoice_total_is_minor_units: 'rule_si_amount',
  supplier_invoice_number_is_canonical: 'rule_si_number',
  supplier_invoice_number_once: 'rule_si_number_once',
  supplier_invoice_reason_is_stated: 'rule_reason_required',
  supplier_invoice_not_pending: 'rule_si_not_pending',
  supplier_invoice_self_approval: 'rule_si_self_approval',
  supplier_invoice_is_finished: 'rule_si_finished',
  supplier_invoice_exists: 'rule_si_no_invoice',
  supplier_invoice_decision_kind_is_known: 'rule_si_kind',
  supplier_invoice_state_is_known: 'rule_si_state',
  supplier_invoice_page: 'rule_si_page',
  supplier_invoice_has_payment_requests: 'rule_si_has_requests',
  // 0051's, for payment requests. Not payment_request_decision_pkey, for the same reason; the
  // guards (fixed, never deleted, moves forward) are the owner's, never a person's.
  payment_request_invoice_not_payable: 'rule_pay_not_payable',
  payment_request_more_than_left: 'rule_pay_more_than_left',
  payment_request_amount_is_minor_units: 'rule_pay_amount',
  payment_request_reason_is_stated: 'rule_reason_required',
  payment_request_raised_once: 'rule_pay_raised_once',
  payment_request_decision_kind_is_known: 'rule_pay_kind',
  payment_request_not_requested: 'rule_pay_not_requested',
  payment_request_self_approval: 'rule_pay_self_approval',
  payment_request_is_finished: 'rule_pay_finished',
  payment_request_exists: 'rule_pay_no_request',
  payment_request_not_approved: 'rule_pay_not_approved',
  payment_request_paid_on_is_stated: 'rule_pay_paid_on',
  payment_request_method_is_known: 'rule_pay_method',
  payment_request_reference_is_canonical: 'rule_pay_reference',
  payment_request_state_is_known: 'rule_pay_state',
  payment_request_page: 'rule_pay_page',
  // 0053's: a possible repeat, and an approval that did not say whether it was checked.
  payment_request_possible_repeat: 'rule_pay_possible_repeat',
  payment_request_repeat_check_is_stated: 'rule_pay_repeat_check_stated',
  // 0100's, for maintenance jobs. Not maintenance_job_decision_pkey; the guards are the owner's.
  maintenance_job_assignment_unchanged: 'rule_mnt_assignment_unchanged',
  maintenance_job_category_is_known: 'rule_mnt_category',
  maintenance_job_decision_kind_is_known: 'rule_mnt_kind',
  maintenance_job_description_is_stated: 'rule_mnt_description',
  maintenance_job_due_on_is_stated: 'rule_mnt_due_on',
  maintenance_job_exists: 'rule_mnt_exists',
  maintenance_job_facility_is_named: 'rule_mnt_facility_named',
  maintenance_job_facility_is_open: 'rule_mnt_facility_open',
  maintenance_job_is_finished: 'rule_mnt_finished',
  maintenance_job_not_assignable: 'rule_mnt_not_assignable',
  maintenance_job_not_assigned: 'rule_mnt_not_assigned',
  maintenance_job_not_done: 'rule_mnt_not_done',
  maintenance_job_not_in_hand: 'rule_mnt_not_in_hand',
  maintenance_job_page: 'rule_mnt_page',
  maintenance_job_priority_is_known: 'rule_mnt_priority',
  maintenance_job_reason_is_canonical: 'rule_mnt_reason',
  maintenance_job_reason_is_stated: 'rule_reason_required',
  maintenance_job_reported_once: 'rule_mnt_reported_once',
  maintenance_job_resolution_is_stated: 'rule_mnt_resolution',
  maintenance_job_self_close: 'rule_mnt_self_close',
  maintenance_job_state_is_known: 'rule_mnt_state',
  maintenance_job_technician_may_work_there: 'rule_mnt_technician',
  // 0080's, for drivers and deliveries (ADR-0090). Not the decision logs' keys; the guards are the owner's.
  delivery_assignment_unchanged: 'rule_dlv_assignment_unchanged',
  delivery_driver_delivers: 'rule_dlv_driver_delivers',
  delivery_exists: 'rule_dlv_exists',
  delivery_is_on_its_way: 'rule_dlv_on_its_way',
  delivery_not_assigned: 'rule_dlv_not_assigned',
  delivery_unload_reason_is_stated: 'rule_dlv_unload_reason',
  delivery_order_not_on_its_way: 'rule_dlv_not_on_its_way',
  delivery_not_loaded: 'rule_dlv_not_loaded',
  delivery_note_is_canonical: 'rule_dlv_note',
  delivery_order_is_going_out: 'rule_dlv_going_out',
  delivery_order_not_dispatched: 'rule_dlv_not_dispatched',
  delivery_period: 'rule_dlv_period',
  delivery_run_date_is_stated: 'rule_dlv_run_date',
  delivery_stop_is_stated: 'rule_dlv_stop_stated',
  delivery_stop_no_is_positive: 'rule_dlv_stop_no',
  driver_route_is_a_drivers: 'rule_dlv_route_driver',
  driver_route_stale: 'rule_dlv_route_stale',
  driver_route_stop_count: 'rule_dlv_route_count',
  driver_route_stop_is_an_open_branch: 'rule_dlv_route_open_branch',
  driver_route_stop_once_per_branch: 'rule_dlv_route_once',
  driver_route_stops_are_a_list: 'rule_dlv_route_list',
  driver_route_unchanged: 'rule_dlv_route_unchanged',
  maintenance_job_title_is_canonical: 'rule_mnt_title',
  // 0102's, for maintenance schedules. Not maintenance_schedule_decision_pkey; the guards are the owner's.
  maintenance_schedule_category_is_known: 'rule_mnt_sched_category',
  maintenance_schedule_description_is_stated: 'rule_mnt_sched_description',
  maintenance_schedule_every_days_in_range: 'rule_mnt_sched_every',
  maintenance_schedule_exists: 'rule_mnt_sched_exists',
  maintenance_schedule_facility_is_named: 'rule_mnt_sched_facility_named',
  maintenance_schedule_facility_is_open: 'rule_mnt_sched_facility_open',
  maintenance_schedule_fixed: 'rule_mnt_sched_fixed',
  maintenance_schedule_lead_days_in_range: 'rule_mnt_sched_lead',
  maintenance_schedule_next_due_is_stated: 'rule_mnt_sched_next_due',
  maintenance_schedule_priority_is_known: 'rule_mnt_sched_priority',
  maintenance_schedule_retired_is_final: 'rule_mnt_sched_retired',
  maintenance_schedule_stale: 'rule_mnt_sched_stale',
  maintenance_schedule_title_is_canonical: 'rule_mnt_sched_title',
  // 0103's, for licenses. Not maintenance_license_decision_pkey; the guards are the owner's.
  maintenance_license_exists: 'rule_mnt_lic_exists',
  maintenance_license_expires_on_is_stated: 'rule_mnt_lic_expires',
  maintenance_license_facility_is_named: 'rule_mnt_lic_facility_named',
  maintenance_license_facility_is_open: 'rule_mnt_lic_facility_open',
  maintenance_license_fixed: 'rule_mnt_lic_fixed',
  maintenance_license_issued_before_expiry: 'rule_mnt_lic_issued',
  maintenance_license_issuer_is_canonical: 'rule_mnt_lic_issuer',
  maintenance_license_kind_is_known: 'rule_mnt_lic_kind',
  maintenance_license_number_is_canonical: 'rule_mnt_lic_number',
  maintenance_license_renew_lead_days_in_range: 'rule_mnt_lic_lead',
  maintenance_license_retired_is_final: 'rule_mnt_lic_retired',
  maintenance_license_stale: 'rule_mnt_lic_stale',
  maintenance_license_title_is_canonical: 'rule_mnt_lic_title',
  // 0105's, for a license's scanned copy. Not maintenance_license_copy_pkey; the guards are the owner's.
  maintenance_license_copy_at_most_three: 'rule_mnt_copy_three',
  maintenance_license_copy_is_a_scan: 'rule_mnt_copy_scan',
  maintenance_job_part_job_is_open: 'rule_mnt_parts_job_open',
  maintenance_bill_number_once: 'rule_mnt_bill_number_once',
  maintenance_bill_contractor_is_active: 'rule_mnt_bill_contractor_active',
  maintenance_bill_job_not_cancelled: 'rule_mnt_bill_job_cancelled',
  maintenance_bill_billed_on_is_stated: 'rule_mnt_bill_billed_on',
  maintenance_bill_amount_is_positive: 'rule_mnt_bill_amount',
  maintenance_bill_copy_is_a_scan: 'rule_mnt_bill_copy',
  maintenance_bill_copy_is_small: 'rule_mnt_bill_copy',
  maintenance_bill_number_is_stated: 'mnt_bill_bad_number',
  maintenance_bill_work_is_stated: 'mnt_bill_bad_work',
  maintenance_bill_void_reason_is_stated: 'rule_mnt_bill_void_reason',
  // 0108's, for a supplier invoice that stands on a contractor's bill (ADR-0116).
  supplier_invoice_bill_once: 'rule_si_bill_once',
  supplier_invoice_bill_is_voided: 'rule_si_bill_voided',
  supplier_invoice_vat_rate_is_known: 'rule_si_vat_rate',
  maintenance_bill_is_invoiced: 'rule_mnt_bill_invoiced',
  maintenance_costs_period: 'rule_mnt_costs_period',
  maintenance_license_copy_is_small: 'rule_mnt_copy_small',
  maintenance_license_copy_exists: 'rule_mnt_copy_exists',
  // 0104's, for vehicles and equipment. Not maintenance_asset_decision_pkey; the guards are the owner's.
  maintenance_asset_code_is_canonical: 'rule_mnt_asset_code',
  maintenance_asset_code_is_unique: 'rule_mnt_asset_code_taken',
  maintenance_asset_exists: 'rule_mnt_asset_exists',
  maintenance_asset_facility_is_named: 'rule_mnt_asset_facility_named',
  maintenance_asset_facility_is_open: 'rule_mnt_asset_facility_open',
  maintenance_asset_fixed: 'rule_mnt_asset_fixed',
  maintenance_asset_in_service_not_ahead: 'rule_mnt_asset_in_service',
  maintenance_asset_kind_is_known: 'rule_mnt_asset_kind',
  maintenance_asset_make_model_is_canonical: 'rule_mnt_asset_make_model',
  maintenance_asset_name_is_canonical: 'rule_mnt_asset_name',
  maintenance_asset_plate_is_a_vehicles: 'rule_mnt_asset_plate_vehicle',
  maintenance_asset_plate_is_canonical: 'rule_mnt_asset_plate',
  maintenance_asset_retired_is_final: 'rule_mnt_asset_retired',
  maintenance_asset_serial_is_canonical: 'rule_mnt_asset_serial',
  maintenance_asset_stale: 'rule_mnt_asset_stale',
  // 0054's, for supplier statements. Not supplier_statement_decision_pkey; the guards are the owner's.
  supplier_statement_recorded_once: 'rule_stm_recorded_once',
  supplier_statement_reason_is_stated: 'rule_stm_reason',
  supplier_statement_supplier_exists: 'rule_stm_supplier',
  supplier_statement_period: 'rule_stm_period',
  supplier_statement_balance_is_minor_units: 'rule_stm_balance',
  supplier_statement_lines: 'rule_stm_lines',
  supplier_statement_line_number: 'rule_stm_line_number',
  supplier_statement_line_repeated: 'rule_stm_line_repeated',
  supplier_statement_line_amount: 'rule_stm_line_amount',
  supplier_statement_line_date: 'rule_stm_line_date',
  supplier_statement_page: 'rule_stm_page',
  supplier_statement_exists: 'rule_stm_exists',
  // 0055's, for recurring payments and the payables calendar. Not recurring_payment_decision_pkey (a retry, answered
  // as one) nor recurring_payment_never_deleted (the owner's).
  recurring_payment_stale: 'rule_rec_stale',
  recurring_payment_occurrence_raised: 'rule_rec_raised',
  recurring_payment_retired_is_final: 'rule_rec_retired',
  recurring_payment_fixed: 'rule_rec_fixed',
  recurring_payment_supplier_is_active: 'rule_rec_supplier',
  recurring_payment_title_is_canonical: 'rule_rec_title',
  recurring_payment_amount_is_minor_units: 'rule_rec_amount',
  recurring_payment_every_months_in_range: 'rule_rec_every',
  recurring_payment_next_due_is_stated: 'rule_rec_next_due',
  recurring_payment_ends_after_it_starts: 'rule_rec_ends',
  recurring_payment_reason_is_canonical: 'rule_rec_reason',
  recurring_payment_exists: 'rule_rec_exists',
  recurring_payment_pkey: 'rule_rec_set_once',
  payables_calendar_period: 'rule_paycal_period',
  // 0056's, for expense categories and cost centres. Not their _decision_pkey (a retry, answered as one) nor
  // their never_deleted (the owner's).
  expense_category_exists: 'rule_spend_category_missing',
  expense_category_is_active: 'rule_spend_category_retired',
  cost_centre_exists: 'rule_spend_centre_missing',
  cost_centre_is_active: 'rule_spend_centre_retired',
  expense_category_stale: 'rule_spend_stale',
  cost_centre_stale: 'rule_spend_stale',
  expense_category_retired_is_final: 'rule_spend_retired_final',
  cost_centre_retired_is_final: 'rule_spend_retired_final',
  expense_category_fixed: 'rule_spend_fixed',
  cost_centre_fixed: 'rule_spend_fixed',
  expense_category_code_is_canonical: 'rule_spend_code',
  cost_centre_code_is_canonical: 'rule_spend_code',
  expense_category_code_is_unique: 'rule_spend_code_taken',
  cost_centre_code_is_unique: 'rule_spend_code_taken',
  expense_category_name_en_is_canonical: 'rule_spend_name',
  expense_category_name_ar_is_canonical: 'rule_spend_name',
  cost_centre_name_en_is_canonical: 'rule_spend_name',
  cost_centre_name_ar_is_canonical: 'rule_spend_name',
  expense_category_reason_is_canonical: 'rule_spend_reason',
  cost_centre_reason_is_canonical: 'rule_spend_reason',
  cost_centre_department_is_its_facilitys: 'rule_spend_department',
  expense_category_pkey: 'rule_spend_set_once',
  cost_centre_pkey: 'rule_spend_set_once',
  // 0058's: an entry is not retired under an active recurring payment.
  expense_category_in_recurring_use: 'rule_spend_in_recurring_use',
  cost_centre_in_recurring_use: 'rule_spend_in_recurring_use',
  // 0057's, for an invoice's scanned copy and a payment's proof. Not their _pkey: a retry is the lifecycle's.
  supplier_invoice_copy_at_most_three: 'rule_pdoc_three',
  payment_proof_at_most_three: 'rule_pdoc_three',
  supplier_invoice_copy_is_a_scan: 'rule_pdoc_scan',
  payment_proof_is_a_scan: 'rule_pdoc_scan',
  supplier_invoice_copy_is_small: 'rule_pdoc_small',
  payment_proof_is_small: 'rule_pdoc_small',
  supplier_invoice_copy_invoice_stands: 'rule_pdoc_invoice_stands',
  payment_proof_request_is_paid: 'rule_pdoc_not_paid',
  payment_proof_stale: 'rule_pdoc_stale',
  supplier_invoice_copy_exists: 'rule_pdoc_missing',
  payment_proof_exists: 'rule_pdoc_missing',
  payables_document_is_kept: 'rule_pdoc_kept',
  payables_document_is_fixed: 'rule_pdoc_kept',
  // 0059's, for budgets. Not budget_decision_pkey (a retry, answered as one) nor budget_never_deleted (the owner's).
  budget_stale: 'rule_bud_stale',
  budget_month_is_a_first: 'rule_bud_month',
  budget_amount_is_whole: 'rule_bud_amount',
  budget_reason_is_canonical: 'rule_bud_reason',
  budget_exists: 'rule_bud_exists',
  budget_fixed: 'rule_bud_fixed',
  budget_key_once: 'rule_bud_key_once',
  budget_nothing_waiting: 'rule_bud_nothing_waiting',
  budget_self_approval: 'rule_bud_self_approval',
  budget_decision_kind_is_known: 'rule_bud_kind',
  budget_pkey: 'rule_bud_set_once',
  // 0303's, for a payment split. Not payment_split_decision_pkey (a retry, answered as one) nor
  // payment_split_share_written_once (the owner's).
  payment_split_stale: 'rule_split_stale',
  payment_split_while_requested: 'rule_split_while_requested',
  payment_split_parts_are_stated: 'rule_split_parts',
  payment_split_reason_is_canonical: 'rule_split_reason',
  payment_split_nothing_to_clear: 'rule_split_nothing_to_clear',
  payment_split_two_to_thirty: 'rule_split_parts',
  payment_split_part_is_stated: 'rule_split_part',
  payment_split_share_more_than_nothing: 'rule_split_part',
  payment_split_share_centre_once: 'rule_split_centre_once',
  payment_split_adds_up: 'rule_split_adds_up',
  // 0305's, for a payment paid in parts. Not payment_part_pkey or payment_part_void_pkey
  // (retries, answered as ones) nor payment_part_is_kept / payment_part_is_fixed (the owner's).
  payment_part_exists: 'rule_part_exists',
  payment_part_more_than_left: 'rule_part_more_than_left',
  payment_part_more_than_nothing: 'rule_part_amount',
  payment_part_paid_on_is_stated: 'rule_part_paid_on',
  payment_part_method_is_known: 'rule_part_method',
  payment_part_reference_is_canonical: 'rule_part_reference',
  payment_part_reason_is_canonical: 'rule_part_reason',
  payment_part_void_reason_is_canonical: 'rule_part_reason',
  payment_part_still_open: 'rule_part_still_open',
  payment_second_approval_waiting: 'rule_second_waiting',
  payment_second_approval_refused: 'rule_second_refused',
  payment_second_approval_not_waiting: 'rule_second_not_waiting',
  payment_second_approval_self: 'rule_second_self',
  payment_second_approval_kind_is_known: 'rule_second_kind',
  payment_second_approval_reason_is_canonical: 'rule_second_reason',
  payment_second_approval_limit_is_minor_units: 'rule_second_limit',
  payment_second_approval_limit_stale: 'rule_second_limit_stale',
  // 0313's, for the chart of accounts. Not its decision pkey (a retry, answered as one), nor
  // gl_account_never_deleted (the owner's).
  gl_account_stale: 'rule_gla_stale',
  gl_period_is_bounded: 'rule_gl_period',
  gl_account_is_switched_off: 'rule_gla_off',
  gl_account_fixed: 'rule_gla_fixed',
  gl_account_code_is_canonical: 'rule_gla_code',
  gl_account_code_is_unique: 'rule_gla_code_taken',
  gl_account_unchanged: 'rule_gla_unchanged',
  gl_account_is_the_books_own: 'rule_gla_books_own',
  gl_account_switch_is_stated: 'rule_gla_switch',
  gl_account_missing: 'rule_gla_missing',
  gl_account_reason_is_canonical: 'rule_gla_reason',
  gl_account_group_fits_its_type: 'rule_gla_group',
  gl_account_name_en_is_canonical: 'rule_gla_name',
  gl_account_name_ar_is_canonical: 'rule_gla_name',
  gl_account_type_is_known: 'rule_gla_type',
  // 0317's, for journals and month close. Not their decision pkeys (a retry), nor gl_journal_is_fixed,
  // gl_journal_is_kept and gl_journal_line_is_written_once (the owner's).
  gl_journal_balances: 'rule_jv_balances',
  gl_journal_day_is_stated: 'rule_jv_day',
  gl_journal_decided_by_another: 'rule_jv_another',
  gl_journal_decision_kind_is_known: 'rule_jv_kind',
  gl_journal_exists: 'rule_jv_missing',
  gl_journal_pkey: 'rule_jv_exists',
  gl_journal_line_account_is_active: 'rule_jv_account',
  gl_journal_line_branch_exists: 'rule_jv_branch',
  gl_journal_line_is_a_debit_or_a_credit: 'rule_jv_one_side',
  gl_journal_lines_are_bounded: 'rule_jv_lines',
  gl_journal_memo_is_canonical: 'rule_jv_memo',
  gl_journal_not_reversible: 'rule_jv_not_reversible',
  gl_journal_not_waiting: 'rule_jv_not_waiting',
  gl_journal_reason_is_canonical: 'rule_jv_reason',
  gl_journal_returned_says_why: 'rule_jv_returned_why',
  gl_journal_reversed_says_why: 'rule_jv_reversed_why',
  gl_journal_withdrawn_by_its_writer: 'rule_jv_writer',
  gl_month_closed: 'rule_jv_month_closed',
  // 0318: the fixed asset register (ADR-0319).
  fixed_asset_name_is_canonical: 'fa_problem_name',
  fixed_asset_life_is_bounded: 'fa_problem_life',
  fixed_asset_salvage_is_minor_units: 'fa_problem_salvage',
  fixed_asset_invoice_no_is_canonical: 'fa_problem_invoice',
  fixed_asset_notes_are_canonical: 'fa_problem_notes',
  fixed_asset_cost_is_something: 'fa_problem_cost',
  fixed_asset_vat_is_minor_units: 'fa_problem_vat',
  fixed_asset_proceeds_are_minor_units: 'fa_problem_cost',
  fixed_asset_reason_is_canonical: 'fa_problem_reason',
  fixed_asset_supplier_exists: 'fa_problem_supplier',
  fixed_asset_salvage_below_cost: 'rule_fixed_asset_salvage_below_cost',
  fixed_asset_opening_within_cost: 'rule_fixed_asset_opening_within_cost',
  fixed_asset_funding_holds_together: 'rule_fixed_asset_funding_holds_together',
  fixed_asset_account_is_cash: 'rule_fixed_asset_account_is_cash',
  fixed_asset_not_in_use: 'rule_fixed_asset_not_in_use',
  fixed_asset_day_is_stated: 'rule_fixed_asset_day_is_stated',
  fixed_asset_disposal_day_is_stated: 'rule_fixed_asset_disposal_day_is_stated',
  // 0319's, for the bank statement (ADR-0320).
  bank_account_is_cash: 'rule_bank_account_is_cash',
  bank_import_file_name_is_canonical: 'rule_bank_import_file_name_is_canonical',
  bank_import_file_sha256_is_hex: 'rule_bank_import_file_sha256_is_hex',
  bank_import_has_something_new: 'rule_bank_import_has_something_new',
  bank_import_kept_reason_is_canonical: 'rule_bank_import_kept_reason_is_canonical',
  bank_import_kept_says_why: 'rule_bank_import_kept_says_why',
  bank_statement_rows_are_bounded: 'rule_bank_statement_rows_are_bounded',
  bank_statement_rows_are_valid: 'rule_bank_statement_rows_are_valid',
  bank_line_aside_is_stated: 'rule_bank_line_aside_is_stated',
  bank_line_aside_unchanged: 'rule_bank_line_aside_unchanged',
  bank_line_has_matches: 'rule_bank_line_has_matches',
  bank_line_is_aside: 'rule_bank_line_is_aside',
  bank_line_is_matched: 'rule_bank_line_is_matched',
  bank_line_is_money_in: 'rule_bank_line_is_money_in',
  bank_line_is_voided: 'rule_bank_line_is_voided',
  bank_line_reason_is_canonical: 'rule_bank_line_reason_is_canonical',
  bank_match_is_standing: 'rule_bank_match_is_standing',
  bank_match_payment_is_free: 'rule_bank_match_payment_is_free',
  bank_match_payment_stands: 'rule_bank_match_payment_stands',
  bank_match_within_the_line: 'rule_bank_match_within_the_line',
  gl_period_close_is_stated: 'rule_mc_stated',
  gl_period_month_is_a_first: 'rule_mc_month',
  gl_period_not_yet: 'rule_mc_not_yet',
  gl_period_reason_is_canonical: 'rule_jv_reason',
  gl_period_reopened_says_why: 'rule_mc_reopen_why',
  gl_period_unchanged: 'rule_mc_unchanged',
  purchase_budget_stale: 'rule_pbud_stale',
  purchase_budget_unchanged: 'rule_pbud_unchanged',
  purchase_budget_month_is_a_first: 'rule_pbud_month',
  purchase_budget_area_is_known: 'rule_pbud_area',
  purchase_budget_amount_is_minor_units: 'rule_pbud_amount',
  purchase_budget_reason_is_canonical: 'rule_pbud_reason',
  payment_second_approval_limit_unchanged: 'rule_second_limit_unchanged',
  payment_second_approval_limit_reason_is_canonical: 'rule_second_reason',
  payment_request_part_paid: 'rule_part_cancel_paid',
  // 0220's, for petty cash. Not its decision, spend or void pkeys (retries, answered as one), nor
  // petty_cash_box_fixed/_never_deleted, petty_cash_top_up_fixed/_never_deleted or petty_cash_record_is_* (the owner's).
  petty_cash_box_at_an_open_facility: 'rule_pc_open_facility',
  petty_cash_box_cap_within_float: 'rule_pc_cap_within_float',
  petty_cash_box_code_is_canonical: 'rule_pc_code',
  petty_cash_box_code_once: 'rule_pc_code_once',
  petty_cash_box_decision_kind_is_known: 'rule_pc_kind',
  petty_cash_box_exists: 'rule_pc_box_missing',
  petty_cash_box_figures_hold: 'rule_pc_figures',
  petty_cash_box_is_full: 'rule_pc_full',
  petty_cash_box_keeper_may_keep_it: 'rule_pc_keeper',
  petty_cash_box_name_is_canonical: 'rule_pc_name',
  petty_cash_box_not_empty: 'rule_pc_not_empty',
  petty_cash_box_not_in_use: 'rule_pc_in_use',
  petty_cash_box_nothing_waiting: 'rule_pc_nothing_waiting',
  petty_cash_box_pkey: 'rule_pc_box_once',
  petty_cash_box_retired: 'rule_pc_retired',
  petty_cash_box_self_approval: 'rule_pc_self_approval',
  petty_cash_box_stale: 'rule_pc_stale',
  petty_cash_box_unchanged: 'rule_pc_unchanged',
  petty_cash_period_is_stated: 'rule_pc_period',
  petty_cash_reason_is_stated: 'rule_pc_reason',
  petty_cash_receipt_exists: 'rule_pc_receipt_missing',
  petty_cash_receipt_is_a_photo: 'rule_pc_receipt_photo',
  petty_cash_spend_amount_is_whole: 'rule_pc_amount',
  petty_cash_spend_by_its_keeper: 'rule_pc_by_keeper',
  petty_cash_spend_day_is_stated: 'rule_pc_day',
  petty_cash_spend_description_is_canonical: 'rule_pc_description',
  petty_cash_spend_exists: 'rule_pc_spend_missing',
  petty_cash_spend_has_one_to_three_photos: 'rule_pc_photos',
  petty_cash_spend_over_balance: 'rule_pc_over_balance',
  petty_cash_spend_over_cap: 'rule_pc_over_cap',
  petty_cash_top_up_decision_kind_is_known: 'rule_pc_top_up_kind',
  petty_cash_top_up_decision_shape: 'rule_pc_top_up_shape',
  petty_cash_top_up_exists: 'rule_pc_top_up_missing',
  petty_cash_top_up_handed_on_is_stated: 'rule_pc_handed_on',
  petty_cash_top_up_not_in_that_state: 'rule_pc_top_up_state',
  petty_cash_top_up_one_standing: 'rule_pc_one_top_up',
  petty_cash_top_up_pkey: 'rule_pc_top_up_once',
  petty_cash_top_up_reference_is_canonical: 'rule_pc_reference',
  petty_cash_top_up_self_approval: 'rule_pc_self_approval',
  petty_cash_top_up_way_is_known: 'rule_pc_way',
  // 0052's, for payment changes. Not payment_change_decision_pkey; the guards are the owner's.
  payment_change_more_than_left: 'rule_pch_more_than_left',
  payment_change_invoice_not_payable: 'rule_pch_invoice_not_payable',
  payment_change_request_not_paid: 'rule_pch_request_not_paid',
  payment_change_reversal_once: 'rule_pch_reversal_once',
  payment_change_not_requested: 'rule_pch_not_requested',
  payment_change_self_approval: 'rule_pch_self_approval',
  payment_change_reason_is_stated: 'rule_reason_required',
  payment_change_adjustment_is_known: 'rule_pch_adjustment',
  payment_change_amount_is_minor_units: 'rule_pch_amount',
  payment_change_exists: 'rule_pch_exists',
  payment_change_kind_is_known: 'rule_pch_kind',
  payment_change_decision_shape: 'rule_pch_kind',
  payment_change_decision_kind_is_known: 'rule_pch_kind',
  payment_change_requested_once: 'rule_pch_asked_once',
  payment_change_state_is_known: 'rule_pay_state',
  payment_change_page: 'rule_pay_page',
  // 0029's lot seam, which a cash purchase's receipt meets line by line (ADR-0037 §2).
  lot_expiry_stated_iff_rule: 'rule_lot_expiry_stated',
  lot_expiry_already_passed: 'rule_lot_expiry_passed',
  lot_expiry_is_a_date: 'rule_lot_expiry_date',
  // A write-off naming its lot, and stock taken first expiry first out (ADR-0037 §4, L3).
  stock_lot_holds_less: 'rule_lot_holds_less',
  stock_lot_exists: 'rule_lot_missing',
  stock_lot_only_expired_left: 'rule_lot_only_expired',
  // 0029's lot rule routes (module 14, step 3b), and a batch of an item with no shelf life.
  lot_rule_reason_is_stated: 'rule_reason_required',
  lot_rule_stale: 'rule_lot_rule_stale',
  lot_rule_unchanged: 'rule_lot_rule_unchanged',
  lot_rule_not_set: 'rule_lot_rule_not_set',
  // 0300's barcode routes and the scan (ADR-0300).
  item_barcode_reason_is_stated: 'rule_reason_required',
  item_barcode_stale: 'barcode_stale',
  item_barcode_unchanged: 'rule_barcode_unchanged',
  item_barcode_not_set: 'rule_barcode_not_set',
  item_barcode_is_well_formed: 'rule_barcode',
  item_barcode_is_one_items: 'rule_barcode_taken',
  item_barcode_is_no_items_code: 'rule_barcode_is_a_code',
  item_code_is_no_barcode: 'rule_code_is_a_barcode',
  scan_matches_an_item: 'rule_scan_no_match',
  lot_rule_warning_days_is_valid: 'rule_lot_warning_days',
  lot_rule_shelf_life_is_valid: 'rule_lot_shelf_life',
  lot_rule_shelf_life_is_for_what_is_made: 'rule_lot_shelf_life_kind',
  lot_rule_has_no_shelf_life: 'rule_lot_no_shelf_life',
  purchase_limit_stale: 'rule_limit_stale',
  purchase_limit_unchanged: 'rule_limit_unchanged',
  purchase_limit_not_set: 'rule_limit_not_set',
  purchase_limit_is_minor_units: 'rule_limit_amount',
  purchase_limit_currency_is_known: 'rule_price_currency',
  purchase_limit_reason_is_stated: 'rule_reason_required',
  // 0016's seam, which 0023's raise and approval call: a supplier stopped since it was chosen.
  supplier_admits_no_new_work: 'rule_supplier_retired',
  // 0024's, for sources, cut-offs and pars. Not replenishment_source_decision_pkey,
  // order_cutoff_decision_pkey or par_level_decision_pkey, for the reason given above for
  // supplier_decision_pkey.
  ordering_facility_required: 'rule_ordering_facility_required',
  ordering_facility_supplies_nothing: 'rule_ordering_supplies_nothing',
  replenishment_source_brand_differs: 'rule_source_brand',
  replenishment_source_reason_is_stated: 'rule_reason_required',
  replenishment_source_stale: 'rule_source_stale',
  replenishment_source_unchanged: 'rule_source_unchanged',
  replenishment_source_not_set: 'rule_source_not_set',
  order_cutoff_is_valid: 'rule_cutoff_valid',
  order_cutoff_reason_is_stated: 'rule_reason_required',
  order_cutoff_stale: 'rule_cutoff_stale',
  order_cutoff_unchanged: 'rule_cutoff_unchanged',
  order_cutoff_not_set: 'rule_cutoff_not_set',
  par_level_branch_required: 'rule_par_branch_required',
  par_level_at_a_branch: 'rule_par_at_branch',
  par_level_item_has_no_source: 'rule_par_no_source',
  par_level_not_its_source: 'rule_par_not_its_source',
  par_level_reason_is_stated: 'rule_reason_required',
  par_level_stale: 'rule_par_stale',
  par_level_not_set: 'rule_par_not_set',
  par_level_unchanged: 'rule_par_unchanged',
  par_level_pack_is_retired: 'rule_par_pack_retired',
  par_level_is_valid: 'rule_par_quantity',
  par_level_inexact: 'rule_par_inexact',
  par_level_read_scope: 'rule_par_read_scope',
  // 0019's position check, which 0026 asks of whoever acts at a branch (B5).
  position_required: 'rule_position_required',
  position_outside_facility: 'rule_position_outside',
  position_too_vague: 'rule_position_vague',
  facility_has_no_area: 'rule_facility_no_area',
  // 0026's, for branch orders. Not branch_order_decision_pkey, for the reason given above
  // for supplier_decision_pkey.
  branch_order_acted_at_its_branch: 'rule_bo_at_branch',
  // 0045's, for delivery photos. Not delivery_photo_pkey, for the reason given above for
  // supplier_decision_pkey; delivery_photo_is_fixed and _kept_90_days are the owner's, never a person's.
  delivery_photo_receipt_stands: 'rule_photo_receipt_stands',
  delivery_photo_of_a_problem: 'rule_photo_of_a_problem',
  delivery_photo_is_small: 'rule_photo_is_small',
  delivery_photo_is_an_image: 'rule_photo_is_an_image',
  delivery_photo_at_most_three: 'rule_photo_at_most_three',
  delivery_photo_exists: 'rule_photo_exists',
  delivery_photo_is_named: 'rule_photo_is_named',
  branch_order_acted_at_its_supplier: 'rule_bo_at_supplier',
  branch_order_branch_required: 'rule_bo_branch_required',
  branch_order_for_a_branch: 'rule_bo_for_a_branch',
  branch_order_is_finished: 'rule_bo_finished',
  branch_order_is_received: 'rule_bo_is_received',
  branch_order_is_sent: 'rule_bo_is_sent',
  branch_order_line_amount_is_minor_units: 'rule_bo_line_too_much',
  branch_order_line_base_is_exact: 'rule_bo_line_inexact',
  branch_order_line_exists: 'rule_bo_line_exists',
  branch_order_line_not_supplied: 'rule_bo_line_not_supplied',
  branch_order_line_pack_once: 'rule_bo_line_once',
  branch_order_line_quantity_is_exact: 'rule_bo_line_quantity',
  branch_order_lines_are_stated: 'rule_bo_lines_stated',
  branch_order_not_approved: 'rule_bo_not_approved',
  branch_order_not_dispatched: 'rule_bo_not_dispatched',
  branch_order_not_pending: 'rule_bo_not_pending',
  branch_order_not_received: 'rule_bo_not_received',
  branch_order_note_is_canonical: 'rule_bo_note_long',
  branch_order_note_is_stated: 'rule_reason_required',
  branch_order_one_pending: 'rule_bo_one_pending',
  branch_order_placed_once: 'rule_bo_placed_once',
  branch_order_read_scope: 'rule_bo_read_scope',
  branch_order_receipt_line_once: 'rule_bo_receipt_line_once',
  branch_order_receipt_lines_are_stated: 'rule_bo_receipt_lines',
  branch_order_receipt_not_more_than_sent: 'rule_bo_receipt_more_than_sent',
  branch_order_receipt_quantity_is_exact: 'rule_bo_receipt_quantity',
  branch_order_stale: 'rule_bo_stale',
  stock_dispatch_reversed_through_its_order: 'rule_stock_dispatch_through_order',
  // 0028's, when a production batch's stock is reversed from the stock screen.
  stock_production_reversed_through_its_batch: 'rule_stock_production_through_batch',
  // 0028's, for recipes and production batches.
  recipe_at_a_factory: 'rule_pr_recipe_at_a_factory',
  production_at_a_factory: 'rule_pr_at_a_factory',
  recipe_contains_itself: 'rule_pr_contains_itself',
  recipe_not_backdated: 'rule_pr_not_backdated',
  recipe_one_per_moment: 'rule_pr_one_per_moment',
  recipe_in_effect: 'rule_pr_in_effect',
  recipe_already_withdrawn: 'rule_pr_already_withdrawn',
  recipe_line_is_its_output: 'rule_pr_line_is_output',
  production_line_is_its_output: 'rule_pr_line_is_output',
  recipe_line_item_once: 'rule_pr_line_item_once',
  production_line_item_once: 'rule_pr_line_item_once',
  recipe_lines_are_stated: 'rule_pr_lines_stated',
  production_lines_are_stated: 'rule_pr_lines_stated',
  recipe_conversion_is_active: 'rule_pr_pack_retired',
  production_conversion_is_active: 'rule_pr_pack_retired',
  recipe_yield_quantity_is_exact: 'rule_pr_quantity',
  recipe_yield_base_is_exact: 'rule_pr_quantity',
  recipe_line_quantity_is_exact: 'rule_pr_quantity',
  recipe_line_base_is_exact: 'rule_pr_quantity',
  production_quantity_is_exact: 'rule_pr_quantity',
  production_base_is_exact: 'rule_pr_quantity',
  production_line_quantity_is_exact: 'rule_pr_line_quantity',
  production_line_base_is_exact: 'rule_pr_quantity',
  recipe_decision_reason_is_stated: 'rule_reason_required',
  production_note_is_stated: 'rule_reason_required',
  production_note_is_canonical: 'rule_pr_note_long',
  production_recipe_exists: 'rule_pr_no_recipe',
  production_recipe_line_stated: 'rule_pr_recipe_line_stated',
  production_recipe_moved: 'rule_pr_recipe_moved',
  production_batch_already_reversed: 'rule_pr_already_reversed',
  production_period: 'rule_pr_period',
  item_kind_not_allowed: 'rule_pr_kind_not_allowed',
  // 0027's, for branch order reports.
  branch_order_report_period: 'rule_bor_period',
  branch_order_report_scope: 'rule_bor_scope',
  // 0031's, for till sales. The retry keys are not here: a route's is already_recorded.
  till_sales_one_brand: 'rule_ts_one_brand',
  till_sales_at_a_branch: 'rule_ts_at_a_branch',
  till_sales_not_in_future: 'rule_ts_not_in_future',
  till_sale_day_is_a_date: 'rule_ts_day',
  till_sales_import_days_are_a_period: 'rule_ts_period',
  till_sales_period: 'rule_ts_period',
  till_sales_import_row_count_is_bounded: 'rule_ts_rows',
  till_sale_row_is_stated: 'rule_ts_row',
  till_product_code_is_canonical: 'rule_ts_code',
  till_sale_line_quantity_is_exact: 'rule_ts_quantity',
  till_sale_line_amount_is_bounded: 'rule_ts_amount',
  till_sales_import_file_name_is_canonical: 'rule_ts_file_name',
  till_sales_import_vat_is_known: 'rule_ts_vat',
  till_sales_import_note_is_canonical: 'rule_ts_note',
  till_sales_import_left_out_is_a_list: 'rule_ts_left_out',
  till_sales_day_moves_forward: 'rule_ts_day_replaced',
  till_mapping_lines_are_stated: 'rule_ts_map_lines',
  till_mapping_line_item_once: 'rule_ts_map_item_once',
  till_mapping_conversion_is_active: 'rule_ts_map_pack_retired',
  till_mapping_effective_from_is_a_day: 'rule_ts_map_day',
  till_mapping_none_to_clear: 'rule_ts_map_none_to_clear',
  // 0120's, for the Lazywait connection and its branches. The retry keys are not here.
  lazywait_branch_is_ours: 'rule_lw_branch_is_ours',
  ux_lazywait_branch_facility: 'rule_lw_branch_taken',
  lazywait_branch_facility_is_open: 'rule_lw_branch_closed',
  lazywait_is_connected: 'rule_lw_not_connected',
  lazywait_branch_name_en_is_canonical: 'rule_lw_name',
  lazywait_branch_name_ar_is_canonical: 'rule_lw_name',
  // 0210's, for the raw-material review list (ADR-0141). Not its retry keys, nor its stale stamp.
  lazywait_raw_material_exists: 'rule_lw_rm_missing',
  lazywait_raw_material_review_order: 'rule_lw_rm_order',
  lazywait_raw_material_item_is_the_brands: 'rule_lw_rm_item',
  lazywait_raw_material_kind_is_a_material: 'lw_rm_choose_kind',
  lazywait_raw_material_decision_shape: 'rule_lw_rm_shape',
  lazywait_raw_material_decision_outcome_is_known: 'rule_lw_rm_shape',
  ux_item_active_name_en: 'rule_item_name_taken',
  ux_item_active_name_ar: 'rule_item_name_taken',
  till_mapping_line_quantity_is_exact: 'rule_ts_map_quantity',
  till_mapping_line_base_is_exact: 'rule_ts_map_quantity',
  till_mapping_decision_reason_is_stated: 'rule_reason_required',
  till_product_exists: 'rule_ts_product_missing',
  // 0090's teams and messages (ADR-0100). Not team_decision_pkey, conversation_pkey or
  // message_pkey: each is a retry's answer, already recorded.
  team_name_is_taken: 'rule_team_name_taken',
  team_decision_names_are_short: 'rule_team_names',
  team_decision_names_its_names: 'rule_team_names',
  team_name_en_is_short: 'rule_team_names',
  team_name_ar_is_short: 'rule_team_names',
  team_unchanged: 'rule_team_unchanged',
  team_member_is_active: 'rule_team_member_inactive',
  team_member_person_exists: 'rule_team_member_inactive',
  team_is_retired: 'rule_team_retired',
  team_exists: 'rule_team_missing',
  team_created_once: 'rule_team_created_once',
  team_fixed: 'rule_team_fixed',
  team_retired_is_final: 'rule_team_fixed',
  conversation_exists: 'rule_conversation_missing',
  conversation_kind_is_known: 'rule_conversation_kind',
  conversation_subject_is_short: 'rule_conversation_subject',
  conversation_names_its_team: 'rule_conversation_team',
  conversation_people_named_once: 'rule_conversation_people_once',
  conversation_people_are_few: 'rule_conversation_people_few',
  conversation_names_others: 'rule_conversation_others',
  conversation_person_is_active: 'rule_conversation_person_inactive',
  message_body_is_stated: 'rule_message_body',
  message_exists: 'rule_message_missing',
  message_page_is_bounded: 'rule_message_page',
  conversation_page_is_bounded: 'rule_conversation_page',
  // 0091's requests (ADR-0101). Not request_decision_pkey: a retry's answer, already recorded.
  request_exists: 'rule_request_missing',
  request_owner_is_active: 'rule_request_owner_inactive',
  request_due_is_ahead: 'rule_request_due_ahead',
  request_is_open: 'rule_request_is_open',
  request_is_done: 'rule_request_is_done',
  request_done_by_its_owner: 'rule_request_done_by_owner',
  request_decided_by_its_raiser: 'rule_request_decided_by_raiser',
  request_unchanged: 'rule_request_unchanged',
  request_title_is_short: 'rule_request_title',
  request_body_is_short: 'rule_request_body',
  request_decision_reason_is_short: 'rule_request_reason',
  request_decision_reason_is_stated: 'rule_request_reason',
  request_about_names_a_screen: 'rule_request_about',
  request_about_screen_is_a_menu_id: 'rule_request_about',
  request_about_path_is_a_page: 'rule_request_about',
  request_pkey: 'rule_request_raised_once',
  request_raised_once: 'rule_request_raised_once',
  request_fixed: 'rule_request_fixed',
  request_never_deleted: 'rule_request_fixed',
  request_cancelled_is_final: 'rule_request_fixed',
  request_status_is_known: 'rule_request_kind',
  request_decision_about: 'rule_request_kind',
  request_decision_names_its_owner: 'rule_request_kind',
  request_decision_names_its_day: 'rule_request_kind',
  request_decision_seq_key: 'rule_request_kind',
  request_list_is_stated: 'rule_request_list',
  // 0095's calendar (ADR-0104). Not calendar_decision_pkey: a retry's answer, already recorded.
  calendar_entry_exists: 'rule_calendar_missing',
  calendar_decided_by_its_owner: 'rule_calendar_by_owner',
  calendar_answered_by_its_invitee: 'rule_calendar_by_invitee',
  calendar_entry_is_active: 'rule_calendar_inactive_entry',
  calendar_entry_stale: 'rule_calendar_stale',
  calendar_entry_unchanged: 'rule_calendar_unchanged',
  calendar_invitation_unchanged: 'rule_calendar_invitation_unchanged',
  calendar_entry_title_is_short: 'rule_calendar_title',
  calendar_entry_notes_are_short: 'rule_calendar_notes',
  calendar_entry_place_is_short: 'rule_calendar_place',
  calendar_entry_when_is_whole: 'rule_calendar_when',
  calendar_entry_ends_after_it_starts: 'rule_calendar_order',
  calendar_entry_is_not_too_long: 'rule_calendar_too_long',
  calendar_invitation_names_people: 'rule_calendar_people',
  calendar_owner_is_not_invited: 'rule_calendar_owner_invited',
  calendar_invitee_is_active: 'rule_calendar_invitee_inactive',
  calendar_team_is_the_owners: 'rule_calendar_team',
  calendar_entry_company_shares_no_team: 'rule_calendar_company_team',
  calendar_entry_company_is_stated: 'rule_calendar_company_stated',
  calendar_decision_answer_is_known: 'rule_calendar_answer',
  calendar_invitation_answer_is_known: 'rule_calendar_answer',
  calendar_decision_reason_is_short: 'rule_calendar_reason',
  calendar_decision_reason_when_cancelled: 'rule_calendar_reason',
  calendar_period_is_bounded: 'rule_calendar_period',
  calendar_entry_pkey: 'rule_calendar_made_once',
  calendar_entry_made_once: 'rule_calendar_made_once',
  calendar_entry_fixed: 'rule_calendar_fixed',
  calendar_invitation_fixed: 'rule_calendar_fixed',
  calendar_never_deleted: 'rule_calendar_fixed',
  calendar_entry_cancelled_is_final: 'rule_calendar_fixed',
  calendar_entry_status_is_known: 'rule_calendar_kind',
  calendar_invitation_status_is_known: 'rule_calendar_kind',
  calendar_decision_about: 'rule_calendar_kind',
  calendar_decision_seq_key: 'rule_calendar_kind',
  calendar_decision_kind_is_known: 'rule_calendar_kind',
  calendar_decision_states_its_answer: 'rule_calendar_kind',
  calendar_decision_states_its_time: 'rule_calendar_when',
  calendar_decision_names_its_people: 'rule_calendar_people',
  calendar_decision_team_when_made: 'rule_calendar_team',
  // 0092's bell choices (ADR-0102). Not notification_choice_decision_pkey: a retry's answer.
  notification_choice_is_current: 'rule_choice_stale',
  notification_choice_unchanged: 'rule_choice_unchanged',
  notification_choice_topic_is_known: 'rule_choice_topic',
  notification_choice_is_stated: 'rule_choice_topic',
};

export function failureMessage(lang: Lang, f: Failure): Message {
  if (f.http === 0) return { text: t(lang, 'network_error'), detail: null };
  // The field's label in the reader's language where the console has one, its name otherwise.
  if (f.status === 'malformed') return { text: t(lang, 'refusal_malformed', { field: label(lang, f.field ?? '?') }), detail: null };
  // A 401 'invalid' is a session the token no longer names, not a form value.
  const key = f.http === 401 && f.status === 'invalid' ? 'session_ended' : REFUSAL_KEY[f.status];
  if (key === undefined || f.http >= 500) return { text: t(lang, 'unexpected_error'), detail: null };
  const rule = f.constraint === null ? undefined : RULE_KEY[f.constraint];
  // An opening file's failing lines, one per line of the detail, in the reader's language;
  // the rule's name stays, which is what a person quotes when they ask for help.
  if (f.constraint === 'opening_stock_import_refused' && rule !== undefined && f.detail !== null && f.detail !== '') {
    const lines = f.detail.split('\n').filter((l) => l !== '').map((l) => openingLine(lang, l));
    return { text: t(lang, rule), detail: `[${f.constraint}]`, lines };
  }
  // A cost centre file's failing lines, the same way (0304).
  if (f.constraint === 'cost_centre_import_refused' && rule !== undefined && f.detail !== null && f.detail !== '') {
    const lines = f.detail.split('\n').filter((l) => l !== '').map((l) => fileLine(lang, l, COST_CENTRE_LINE_REASONS));
    return { text: t(lang, rule), detail: `[${f.constraint}]`, lines };
  }
  // A staff file's failing lines, the same way (0321).
  if (f.constraint === 'staff_import_refused' && rule !== undefined && f.detail !== null && f.detail !== '') {
    const lines = f.detail.split('\n').filter((l) => l !== '').map((l) => fileLine(lang, l, STAFF_LINE_REASONS));
    return { text: t(lang, rule), detail: `[${f.constraint}]`, lines };
  }
  // A bank statement's failing rows, the same way (0319).
  if (f.constraint === 'bank_statement_rows_are_valid' && rule !== undefined && f.detail !== null && f.detail !== '') {
    const lines = rowFailures(f.detail).map((r) => r.key === null ? (r.line === null ? r.reason : t(lang, 'bank_row', { line: r.line, reason: r.reason }))
      : r.line === null ? t(lang, r.key) : t(lang, 'bank_row', { line: r.line, reason: t(lang, r.key) }));
    return { text: t(lang, rule), detail: `[${f.constraint}]`, lines };
  }
  // The database's words, then the rule's name: what a person quotes when they ask for help.
  const words = [f.message, f.detail, f.constraint === null ? null : `[${f.constraint}]`]
    .filter((s): s is string => s !== null && s !== '').join('\n');
  return { text: t(lang, rule ?? key), detail: words === '' ? null : words };
}

/**
 * Sign-in's answer as a sentence. An unknown number and a wrong PIN read the same, as
 * the database answers them the same (IAM-P02).
 */
export function signInMessage(lang: Lang, r: SignInResult, formatTime: (iso: string) => string): string | null {
  switch (r.status) {
    case 'ok': return null;
    case 'wrong':
      return r.attempts_left === undefined
        ? t(lang, 'signin_wrong_pin')
        : `${t(lang, 'signin_wrong_pin')} ${t(lang, 'signin_attempts_left', { n: r.attempts_left })}`;
    case 'locked': return t(lang, 'signin_locked', { time: formatTime(r.locked_until) });
    case 'disabled': return t(lang, 'signin_account_disabled');
    case 'throttled': return t(lang, 'signin_throttled');
    case 'malformed': return t(lang, 'signin_malformed');
  }
}

export function importProblem(lang: Lang, p: ImportProblem): string {
  switch (p.kind) {
    case 'empty': return t(lang, 'import_empty');
    case 'too_many': return t(lang, 'import_too_many', { rows: p.rows });
    case 'missing_column': return t(lang, 'import_missing_column', { column: p.column });
    case 'unknown_column': return t(lang, 'import_unknown_column', { column: p.column });
    case 'duplicate_column': return t(lang, 'import_duplicate_column', { column: p.column });
    case 'width': return t(lang, 'import_width', { line: p.line, found: p.found, expected: p.expected });
    case 'unknown_brand': return t(lang, 'import_unknown_brand', { line: p.line, brand: p.brand });
    case 'quote': return t(lang, 'import_quote', { line: p.line });
  }
}
