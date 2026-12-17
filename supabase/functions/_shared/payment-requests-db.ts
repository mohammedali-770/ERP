/**
 * What the payment-requests function asks the database: 0051's three write routes and three
 * reads, and 0052's two write routes and two reads over payment changes, one method each
 * (module 21, ADR-0061, ADR-0062); 0054's statements; and 0055's recurring payments and payables
 * calendar (ADR-0065); and 0056's expense categories and cost centres (ADR-0066); 0059's budgets
 * (ADR-0067); and 0220's petty cash boxes (ADR-0068), the one part that names a facility: a box is
 * at one, and its keeper reads it there.
 *
 * As ./supplier-invoices-db.ts: every method takes the actor FIRST and as its own argument,
 * never inside an input object. The only caller is ./payment-requests.ts, which passes
 * `session.personId` there and nothing else (ADR-0025). The decision time is not a parameter:
 * the driver passes the database's now().
 *
 * FINANCE IS ORGANISATION-WIDE (ADR-0060 F4): no method takes a facility, but for petty cash,
 * whose boxes are kept at one (0220). NOTHING IS PAID
 * HERE (F3): marking paid records a payment made by hand, outside the ERP.
 *
 * A DAY IS 'YYYY-MM-DD' TEXT, A SEQ IS DECIMAL TEXT, and AN AMOUNT IS A WHOLE NUMBER OF
 * HALALAS (F1): never a float, never a Date.
 */

export type PaymentRequestState = 'requested' | 'approved' | 'rejected' | 'cancelled' | 'paid';

/** One request as erp.payment_requests() lists it, newest first. */
export interface PaymentRequestRow {
  readonly payment_request_id: string;
  /** Decimal text: the page cursor. */
  readonly seq: string;
  /** The invoice it pays, or null for a recurring payment's request (0055). */
  readonly supplier_invoice_id: string | null;
  readonly invoice_number: string | null;
  /** 0055: the recurring payment it was raised for, its title and the day due; null for an invoice's. */
  readonly recurring_payment_id: string | null;
  readonly recurring_title: string | null;
  readonly due_on: string | null;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly currency: string;
  readonly amount_minor: number;
  /** 'YYYY-MM-DD'. */
  readonly pay_by: string;
  readonly state: PaymentRequestState;
  readonly requested_by: string;
  readonly requested_at: string;
  /** 'YYYY-MM-DD', once marked paid. */
  readonly paid_on: string | null;
  /** 0056: the expense category and cost centre it is spent on. */
  readonly expense_category_id: string;
  readonly expense_category_code: string;
  readonly cost_centre_id: string;
  readonly cost_centre_code: string;
}

/** An invoice a request may be raised for: matched or approved, with something left to request. */
export interface InvoiceToPayRow {
  readonly supplier_invoice_id: string;
  readonly number: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  /** 'YYYY-MM-DD'. */
  readonly invoice_date: string;
  readonly due_date: string;
  readonly currency: string;
  readonly total_minor: number;
  readonly requested_minor: number;
  readonly left_minor: number;
  readonly state: 'matched' | 'approved';
  /** 0053: the invoice's possible repeats — same supplier and total, within 30 days. */
  readonly possible_repeats: readonly PossibleRepeat[];
}

/** Another invoice that may be the same bill (0053, ADR-0063). */
export interface PossibleRepeat {
  readonly supplier_invoice_id: string;
  readonly number: string;
  /** 'YYYY-MM-DD'. */
  readonly invoice_date: string;
  readonly state: string;
}

export interface PaymentRequestQuery {
  readonly state: string | null;
  /** Decimal text, or null for the newest page. */
  readonly beforeSeq: string | null;
  readonly limit: number;
}

export interface RaisePaymentRequest {
  readonly decisionId: string;
  readonly paymentRequestId: string;
  readonly supplierInvoiceId: string;
  readonly amountMinor: number;
  /** 'YYYY-MM-DD', or null for the invoice's due date. */
  readonly payBy: string | null;
  readonly reason: string;
  /** 0056: every request names what it is spent on (the owner, 2026-12-17). */
  readonly expenseCategoryId: string;
  readonly costCentreId: string;
}

export interface DecidePaymentRequest {
  readonly decisionId: string;
  /** Named in the path. */
  readonly paymentRequestId: string;
  readonly kind: 'request_approved' | 'request_rejected' | 'request_cancelled';
  /** On an approval, whether a possible repeat was checked (0053); false otherwise. */
  readonly repeatChecked: boolean;
  readonly reason: string;
}

/** A part of an approved request marked paid by hand (0305). */
export interface RecordPaymentPart {
  readonly partId: string;
  readonly paymentRequestId: string;
  readonly amountMinor: number;
  readonly paidOn: string;
  readonly method: string;
  readonly reference: string | null;
  readonly reason: string | null;
}

/** What a part left (0305): paid so far, left, and the request's state after it. */
export interface PaymentPartResult {
  readonly paid_minor: number;
  readonly left_minor: number;
  readonly state: 'approved' | 'paid';
}

export interface VoidPaymentPart {
  readonly partId: string;
  readonly reason: string;
}

/** One part as erp.payment_request_parts() lists it, oldest first (0305). */
export interface PaymentPartRow {
  readonly part_id: string;
  readonly amount_minor: number;
  readonly paid_on: string;
  readonly method: string;
  readonly reference: string | null;
  readonly reason: string | null;
  readonly actor_id: string;
  readonly decided_at: string;
  readonly voided: boolean;
  readonly void_reason: string | null;
  /** Not voided, and of the request's round: a payment taken back ends the round before it. */
  readonly counts: boolean;
}

export interface MarkPaymentRequestPaid {
  readonly decisionId: string;
  /** Named in the path. */
  readonly paymentRequestId: string;
  /** 'YYYY-MM-DD'. */
  readonly paidOn: string;
  readonly method: string;
  /** The transfer's or cheque's reference, or null where there is none. */
  readonly reference: string | null;
  readonly reason: string;
}

export type PaymentChangeState = 'requested' | 'approved' | 'rejected' | 'cancelled';

/** One change as erp.payment_changes() lists it, newest first. */
export interface PaymentChangeRow {
  readonly payment_change_id: string;
  /** Decimal text: the page cursor. */
  readonly seq: string;
  readonly change_kind: 'invoice_adjustment' | 'payment_reversal';
  /** Null on a payment taken back from a recurring payment's request (0055). */
  readonly supplier_invoice_id: string | null;
  readonly invoice_number: string | null;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly currency: string;
  /** An adjustment's kind, or null for a payment taken back. */
  readonly adjustment: string | null;
  /** An adjustment's halalas, or null for a payment taken back. */
  readonly amount_minor: number | null;
  /** The request a payment taken back names, or null for an adjustment. */
  readonly payment_request_id: string | null;
  readonly state: PaymentChangeState;
  readonly requested_by: string;
  readonly requested_at: string;
}

export interface PaymentChangeQuery {
  readonly state: string | null;
  /** One invoice's changes, or null for every one. */
  readonly supplierInvoiceId: string | null;
  readonly beforeSeq: string | null;
  readonly limit: number;
}

/** A change asked: an adjustment names its invoice, kind and amount; a payment taken back, its request. */
export type RequestPaymentChange = {
  readonly decisionId: string;
  readonly paymentChangeId: string;
  readonly reason: string;
} & (
  | { readonly changeKind: 'invoice_adjustment'; readonly supplierInvoiceId: string; readonly adjustment: string;
      readonly amountMinor: number }
  | { readonly changeKind: 'payment_reversal'; readonly paymentRequestId: string }
);

export interface DecidePaymentChange {
  readonly decisionId: string;
  /** Named in the path. */
  readonly paymentChangeId: string;
  readonly kind: 'change_approved' | 'change_rejected' | 'change_cancelled';
  readonly reason: string;
}

/** One statement as erp.supplier_statements() lists it, newest first (0054, ADR-0064). */
export interface SupplierStatementRow {
  readonly supplier_statement_id: string;
  /** Decimal text: the page cursor. */
  readonly seq: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly statement_date: string;
  readonly period_from: string;
  readonly period_to: string;
  readonly currency: string;
  /** As printed, or null where the statement prints none. */
  readonly closing_balance_minor: number | null;
  readonly line_count: number;
  readonly statement_total_minor: number;
  readonly recorded_by: string;
  readonly recorded_at: string;
}

export interface SupplierStatementQuery {
  /** One supplier's statements, or null for every one. */
  readonly supplierId: string | null;
  readonly beforeSeq: string | null;
  readonly limit: number;
}

/** A statement line as typed: the number as printed, its halalas, and its day where printed. */
export interface SupplierStatementLine {
  readonly number: string;
  readonly amount_minor: number;
  readonly invoice_date: string | null;
}

export interface RecordSupplierStatement {
  readonly decisionId: string;
  readonly supplierStatementId: string;
  readonly supplierId: string;
  readonly statementDate: string;
  readonly periodFrom: string;
  readonly periodTo: string;
  /** As printed, or null where the statement prints none. */
  readonly closingBalanceMinor: number | null;
  readonly lines: readonly SupplierStatementLine[];
  readonly reason: string;
}

/** One recurring payment as erp.recurring_payments() lists it (0055, ADR-0065). */
export interface RecurringPaymentRow {
  readonly recurring_payment_id: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly title: string;
  readonly currency: string;
  readonly amount_minor: number;
  readonly every_months: number;
  /** 'YYYY-MM-DD'. */
  readonly starts_on: string;
  readonly next_due: string;
  readonly ends_on: string | null;
  readonly status: 'active' | 'retired';
  /** Past its last day: it raises nothing more. */
  readonly ended: boolean;
  readonly set_by: string;
  readonly as_of_decision_id: string;
  readonly last_request_id: string | null;
  readonly last_due_on: string | null;
  readonly last_request_state: PaymentRequestState | null;
  /** 0056: the expense category and cost centre it is spent on. */
  readonly expense_category_id: string;
  readonly expense_category_code: string;
  readonly cost_centre_id: string;
  readonly cost_centre_code: string;
}

export interface SetRecurringPayment {
  readonly decisionId: string;
  readonly recurringPaymentId: string;
  readonly supplierId: string;
  readonly title: string;
  readonly amountMinor: number;
  readonly everyMonths: number;
  /** 'YYYY-MM-DD'. */
  readonly nextDue: string;
  /** 'YYYY-MM-DD', or null for no last day. */
  readonly endsOn: string | null;
  /** The decision read, or null for a recurring payment not yet set. */
  readonly expectedDecisionId: string | null;
  readonly reason: string | null;
  /** 0056: what each request it raises is spent on. */
  readonly expenseCategoryId: string;
  readonly costCentreId: string;
}

export interface RetireRecurringPayment {
  readonly decisionId: string;
  readonly recurringPaymentId: string;
  readonly expectedDecisionId: string;
  readonly reason: string;
}

/** The payments dashboard's figures (0306, ADR-0306), on Riyadh's today. */
export interface PaymentsOverview {
  /** 'YYYY-MM-DD'. */
  readonly today: string;
  readonly overdue_count: number;
  readonly overdue_minor: number;
  readonly waiting_count: number;
  readonly waiting_minor: number;
  readonly due_7_count: number;
  readonly due_7_minor: number;
  readonly due_15_count: number;
  readonly due_15_minor: number;
  readonly due_30_count: number;
  readonly due_30_minor: number;
  readonly to_request_count: number;
  readonly to_request_minor: number;
  readonly month_due_minor: number;
  readonly month_paid_minor: number;
}

/** 0350: what else waits for the CFO. Petty cash figures are null to whoever does not read it. */
export interface PaymentsApprovalsWaiting {
  readonly changes_waiting: number;
  readonly budgets_waiting: number;
  readonly boxes_waiting: number | null;
  readonly top_ups_waiting: number | null;
  readonly top_ups_waiting_minor: number | null;
  readonly boxes_low: number | null;
}

export const PAYMENTS_REPORT_GROUPS = ['category', 'cost_centre', 'supplier'] as const;
export type PaymentsReportGroup = (typeof PAYMENTS_REPORT_GROUPS)[number];

/** One group of a period (0306): what fell due, and what was paid (null for a cost centre). */
export interface PaymentsBreakdownRow {
  readonly group_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly requests: number;
  readonly due_minor: number;
  readonly paid_minor: number | null;
}

/** One expense alert (0306): a fact, or a possible worth a look. */
export interface ExpenseAlertRow {
  readonly kind: 'not_paid' | 'not_requested' | 'possible_repeat' | 'above_usual' | 'cost_centre_high';
  readonly certainty: 'fact' | 'possible';
  /** 'YYYY-MM-DD'. */
  readonly day: string;
  readonly payment_request_id: string | null;
  readonly supplier_invoice_id: string | null;
  readonly recurring_payment_id: string | null;
  readonly cost_centre_id: string | null;
  readonly code: string | null;
  readonly name_en: string | null;
  readonly name_ar: string | null;
  readonly amount_minor: number;
  readonly compare_minor: number | null;
  readonly periods: number | null;
  readonly days: number | null;
}

/** 0307 (ADR-0307): a reminder stage — 7, 3 and 1 days before, the day, and overdue. */
export const PAYMENT_REMINDER_STAGES = ['d7', 'd3', 'd1', 'd0', 'overdue'] as const;
export type PaymentReminderStage = (typeof PAYMENT_REMINDER_STAGES)[number];

/** One payment reminder (0307): a request not yet paid, or an invoice with something still to request. */
export interface PaymentReminderRow {
  readonly subject: 'request' | 'invoice';
  readonly subject_id: string;
  readonly stage: PaymentReminderStage;
  /** 'YYYY-MM-DD'. */
  readonly due_on: string;
  readonly days: number;
  readonly amount_minor: number;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly invoice_number: string | null;
  readonly recurring_title: string | null;
  readonly request_state: string | null;
  readonly seen: boolean;
}

export interface PaymentReminderMark {
  readonly subjectId: string;
  readonly stage: PaymentReminderStage;
}

/** 0308 (ADR-0308): the limit above which an approved payment needs a second approval. */
export interface SecondApprovalLimitRow {
  readonly decision_id: string;
  /** null: switched off. */
  readonly limit_minor: number | null;
  readonly actor_id: string;
  readonly actor_name_en: string;
  readonly actor_name_ar: string;
  readonly decided_at: string;
}

export interface SetSecondApprovalLimit {
  readonly decisionId: string;
  readonly limitMinor: number | null;
  readonly expectedDecisionId: string | null;
  readonly reason: string | null;
}

/** A request whose latest approval needed a second approval (0308). */
export interface SecondApprovalRow {
  readonly payment_request_id: string;
  readonly state: 'waiting' | 'given' | 'refused';
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly invoice_number: string | null;
  readonly amount_minor: number;
  /** 'YYYY-MM-DD'. */
  readonly pay_by: string;
  readonly limit_minor: number;
  readonly total_minor: number;
  readonly approved_by: string;
  readonly approved_by_name_en: string;
  readonly approved_by_name_ar: string;
  readonly needed_at: string;
  readonly answered_by: string | null;
  readonly answered_by_name_en: string | null;
  readonly answered_by_name_ar: string | null;
  readonly answered_at: string | null;
  readonly reason: string | null;
}

export interface DecideSecondApproval {
  readonly decisionId: string;
  /** Named in the path. */
  readonly paymentRequestId: string;
  readonly kind: 'given' | 'refused';
  readonly reason: string | null;
}

/** 0309 (ADR-0309): the purchase budget areas. */
export const PURCHASE_BUDGET_AREAS = ['warehouse', 'factory', 'maintenance'] as const;
export type PurchaseBudgetArea = typeof PURCHASE_BUDGET_AREAS[number];

/** One area of a month's purchase budgets (0309). */
export interface PurchaseBudgetRow {
  readonly area: PurchaseBudgetArea;
  /** This month's own decision, the stamp to set against; null for none. */
  readonly decision_id: string | null;
  /** The figure in force, this month's or carried; null for none. */
  readonly budget_minor: number | null;
  /** 'YYYY-MM-DD', the month the figure was set for. */
  readonly budget_month: string | null;
  readonly set_by: string | null;
  readonly set_by_en: string | null;
  readonly set_by_ar: string | null;
  readonly set_at: string | null;
  readonly spent_minor: number;
  /** The month in progress alone, never maintenance. */
  readonly on_order_minor: number | null;
  readonly left_minor: number | null;
}

export interface SetPurchaseBudget {
  readonly decisionId: string;
  /** 'YYYY-MM-DD', a first of the month. */
  readonly month: string;
  readonly area: PurchaseBudgetArea;
  /** null clears this month's own figure. */
  readonly amountMinor: number | null;
  readonly expectedDecisionId: string | null;
  readonly reason: string | null;
}

/** One line of the payables calendar (0055 §3). */
export interface PayablesCalendarLine {
  /** 'YYYY-MM-DD'. */
  readonly due_on: string;
  readonly line_kind: 'invoice' | 'request' | 'recurring';
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly currency: string;
  readonly amount_minor: number;
  readonly supplier_invoice_id: string | null;
  readonly invoice_number: string | null;
  readonly payment_request_id: string | null;
  readonly request_state: PaymentRequestState | null;
  readonly recurring_payment_id: string | null;
  readonly recurring_title: string | null;
  readonly overdue: boolean;
}

/** One expense category as erp.expense_categories() lists it (0056, ADR-0066). */
export interface ExpenseCategoryRow {
  readonly expense_category_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly status: 'active' | 'retired';
  readonly as_of_decision_id: string;
}

/** One cost centre as erp.cost_centres() lists it: at a facility, or the organisation's (0056). */
export interface CostCentreRow {
  readonly cost_centre_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  /** Null for the organisation's. */
  readonly facility_id: string | null;
  readonly facility_code: string | null;
  /** Null where it names no department. */
  readonly department_id: string | null;
  readonly department_code: string | null;
  readonly status: 'active' | 'retired';
  readonly as_of_decision_id: string;
}

/** A department a cost centre may name, with the facility it is of (0056). */
export interface CostCentreDepartmentRow {
  readonly department_id: string;
  readonly facility_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
}

/** One row of a cost centre file, as read from it (0304): codes as text, the file's own line. */
export interface CostCentreImportRow {
  readonly line: number;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  /** Null for the organisation's. */
  readonly facility_code: string | null;
  /** Null where it names no department. */
  readonly department_code: string | null;
}

export interface ImportCostCentres {
  readonly importId: string;
  readonly fileName: string;
  readonly rows: readonly CostCentreImportRow[];
  readonly reason: string | null;
}

/** What an import did (0304). */
export interface CostCentreImportResult {
  readonly added: number;
  readonly renamed: number;
  readonly unchanged: number;
}

/** One import as erp.cost_centre_imports() lists it, newest first (0304). */
export interface CostCentreImportLogRow {
  readonly import_id: string;
  readonly file_name: string;
  readonly rows_read: number;
  readonly added: number;
  readonly renamed: number;
  readonly unchanged: number;
  readonly reason: string | null;
  readonly actor_id: string;
  readonly decided_at: string;
}

export interface SetExpenseCategory {
  readonly decisionId: string;
  readonly expenseCategoryId: string;
  readonly code: string;
  readonly nameEn: string;
  readonly nameAr: string;
  /** The decision read, or null for a category not yet set. */
  readonly expectedDecisionId: string | null;
  readonly reason: string | null;
}

export interface SetCostCentre {
  readonly decisionId: string;
  readonly costCentreId: string;
  /** Where it sits: a facility, or null for the organisation. Not the actor's scope (F4). */
  readonly facilityId: string | null;
  readonly departmentId: string | null;
  readonly code: string;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly expectedDecisionId: string | null;
  readonly reason: string | null;
}

/** A category or cost centre retired, against the stamp read, saying why. */
export interface RetireListEntry {
  readonly decisionId: string;
  /** Named in the path. */
  readonly id: string;
  readonly expectedDecisionId: string;
  readonly reason: string;
}

/** One proof of a payment, as erp.payment_proofs() lists it, without its bytes (0057). */
export interface PaymentProofRow {
  readonly copy_id: string;
  /** The request_paid decision it shows: a payment taken back and paid again is a new one. */
  readonly paid_decision_id: string;
  readonly seq: number;
  readonly content_type: string;
  readonly byte_size: number;
  readonly sha256: string;
  readonly added_by: string;
  readonly added_at: string;
  /** Whether it shows the payment as the request stands. */
  readonly current: boolean;
}

/** One proof whole (0057). */
export interface PaymentProofContent {
  readonly copy_id: string;
  readonly payment_request_id: string;
  readonly content_type: string;
  readonly content: Uint8Array;
  readonly sha256: string;
}

/** A proof added to a payment marked paid, against the stamp the page read (0057). */
export interface AddPaymentProof {
  /** Minted by the console; a retry is answered on payment_proof_pkey. */
  readonly copyId: string;
  readonly paymentRequestId: string;
  readonly expectedDecisionId: string;
  readonly contentType: string;
  readonly content: Uint8Array;
}

/**
 * One budget line of a month as erp.budgets() lists it (0059, ADR-0067): a budget set for a cost
 * centre and expense category, or spending with none (budget_id null). Spent is what approved
 * and paid requests ask whose day to pay by falls in the month.
 */
export interface BudgetRow {
  readonly budget_id: string | null;
  readonly month: string;
  readonly expense_category_id: string;
  readonly expense_category_code: string;
  readonly expense_category_name_en: string;
  readonly expense_category_name_ar: string;
  readonly cost_centre_id: string;
  readonly cost_centre_code: string;
  readonly cost_centre_name_en: string;
  readonly cost_centre_name_ar: string;
  /** The figure in force, the CFO's approval; null where none is. */
  readonly approved_minor: number | null;
  /** A figure waiting for the CFO; null where none waits. */
  readonly proposed_minor: number | null;
  readonly proposed_by: string | null;
  readonly spent_minor: number;
  readonly as_of_decision_id: string | null;
}

/** A payment request set against its month's budget (0059): over_minor null where no budget is. */
export interface PaymentRequestBudget {
  readonly month: string;
  readonly budget_id: string | null;
  readonly approved_minor: number | null;
  readonly spent_minor: number;
  readonly amount_minor: number;
  readonly over_minor: number | null;
}

/** One part of a payment request's split (0303): the cost centre that bears it, in whole halalas. */
export interface PaymentSplitShare {
  readonly cost_centre_id: string;
  readonly amount_minor: number;
}

/** A split set, or cleared with no parts, against the split read: null where it had none (0303). */
export interface SetPaymentSplit {
  readonly decisionId: string;
  readonly paymentRequestId: string;
  readonly shares: readonly PaymentSplitShare[];
  readonly expectedDecisionId: string | null;
  readonly reason: string | null;
}

export interface PaymentSplitRow {
  readonly split_decision_id: string;
  readonly line_no: number;
  readonly cost_centre_id: string;
  readonly cost_centre_code: string;
  readonly cost_centre_name_en: string;
  readonly cost_centre_name_ar: string;
  readonly amount_minor: number;
}

export interface ProposeBudget {
  readonly decisionId: string;
  readonly budgetId: string;
  /** The month's first day. */
  readonly month: string;
  readonly expenseCategoryId: string;
  readonly costCentreId: string;
  /** Whole halalas, nothing or more. */
  readonly amountMinor: number;
  /** The decision read, or null for a budget not yet set. */
  readonly expectedDecisionId: string | null;
  readonly reason: string | null;
}

export interface DecideBudget {
  readonly decisionId: string;
  /** Named in the path. */
  readonly budgetId: string;
  readonly kind: 'budget_approved' | 'budget_rejected' | 'budget_withdrawn';
  readonly expectedDecisionId: string;
  readonly reason: string | null;
}

/** One petty cash box as erp.petty_cash_boxes() lists it (0220, ADR-0068). */
export interface PettyCashBoxRow {
  readonly box_id: string;
  readonly facility_id: string;
  readonly facility_code: string;
  readonly code: string;
  readonly name: string;
  /** In force; null until the CFO first approves. */
  readonly keeper_id: string | null;
  readonly keeper_name_en: string | null;
  readonly keeper_name_ar: string | null;
  readonly float_minor: number | null;
  readonly cap_minor: number | null;
  /** What is in it: top-ups handed over less spends not voided. */
  readonly balance_minor: number;
  readonly proposed_keeper_id: string | null;
  readonly proposed_float_minor: number | null;
  readonly proposed_cap_minor: number | null;
  readonly proposed_by: string | null;
  readonly status: 'active' | 'retired';
  readonly standing_top_up_id: string | null;
  readonly standing_top_up_state: 'requested' | 'approved' | null;
  readonly standing_top_up_minor: number | null;
  readonly as_of_decision_id: string;
}

/** Someone who may keep a box at a facility (0220). */
export interface PettyCashKeeperRow {
  readonly person_id: string;
  readonly employee_number: string | null;
  readonly full_name_en: string;
  readonly full_name_ar: string;
}

/** An active category or cost centre a spend from a box may name (0220). */
export interface PettyCashSpendListRow {
  readonly list: 'category' | 'cost_centre';
  readonly id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
}

/** A top-up waiting for a decision or to be handed over (0220). */
export interface PettyCashTopUpRow {
  readonly top_up_id: string;
  readonly box_id: string;
  readonly box_code: string;
  readonly facility_code: string;
  readonly amount_minor: number;
  readonly state: 'requested' | 'approved';
  readonly requested_by: string;
  readonly requested_at: string;
  readonly as_of_decision_id: string;
}

/** A receipt photo of a spend, without its bytes (0220). */
export interface PettyCashReceiptRow {
  readonly seq: number;
  readonly content_type: string;
  readonly byte_size: number;
  readonly sha256: string;
}

export interface PettyCashReceiptContent {
  readonly content_type: string;
  readonly content: Uint8Array;
}

export interface ProposePettyCashBox {
  readonly decisionId: string;
  readonly boxId: string;
  /** Where the box is: its facility, stated on every proposal. */
  readonly boxFacilityId: string;
  readonly code: string;
  readonly name: string;
  readonly keeperId: string;
  readonly floatMinor: number;
  readonly capMinor: number;
  /** The decision read, or null for a new box. */
  readonly expectedDecisionId: string | null;
  readonly reason: string | null;
}

export interface DecidePettyCashBox {
  readonly decisionId: string;
  /** Named in the path. */
  readonly boxId: string;
  readonly kind: 'box_approved' | 'box_rejected' | 'box_withdrawn' | 'box_retired';
  readonly expectedDecisionId: string;
  readonly reason: string | null;
}

export type PettyCashPhotoType = 'image/jpeg' | 'image/png' | 'image/webp';

export interface RecordPettyCashSpend {
  /** Minted by the console; a retry is answered on petty_cash_spend_pkey. */
  readonly spendId: string;
  readonly boxId: string;
  readonly amountMinor: number;
  readonly spentOn: string;
  readonly expenseCategoryId: string;
  readonly costCentreId: string;
  readonly description: string;
  readonly photos: readonly { readonly contentType: PettyCashPhotoType; readonly content: Uint8Array }[];
}

export interface VoidPettyCashSpend {
  /** Named in the path; a retry is answered on petty_cash_spend_void_pkey. */
  readonly spendId: string;
  readonly reason: string;
}

export interface RaisePettyCashTopUp {
  readonly decisionId: string;
  readonly topUpId: string;
  readonly boxId: string;
}

export interface DecidePettyCashTopUp {
  readonly decisionId: string;
  /** Named in the path. */
  readonly topUpId: string;
  readonly kind: 'top_up_approved' | 'top_up_rejected' | 'top_up_cancelled' | 'top_up_handed_over';
  /** A handing over's day, way and reference; null on every other kind. */
  readonly handedOn: string | null;
  readonly way: 'cash' | 'bank_transfer' | null;
  readonly reference: string | null;
  readonly reason: string | null;
}

export interface PaymentRequestsDb {
  paymentRequests(actor: string, query: PaymentRequestQuery): Promise<readonly PaymentRequestRow[]>;
  getPaymentRequest(actor: string, paymentRequestId: string): Promise<Record<string, unknown>>;
  supplierInvoicesToPay(actor: string): Promise<readonly InvoiceToPayRow[]>;
  raisePaymentRequest(actor: string, input: RaisePaymentRequest): Promise<void>;
  decidePaymentRequest(actor: string, input: DecidePaymentRequest): Promise<void>;
  markPaymentRequestPaid(actor: string, input: MarkPaymentRequestPaid): Promise<void>;
  /** 0305: a part paid; the one that pays the rest marks the request paid. */
  recordPaymentPart(actor: string, input: RecordPaymentPart): Promise<PaymentPartResult>;
  voidPaymentPart(actor: string, input: VoidPaymentPart): Promise<void>;
  paymentRequestParts(actor: string, paymentRequestId: string): Promise<readonly PaymentPartRow[]>;
  /** 0306: the dashboard, a period grouped, and the expense alerts. */
  paymentsOverview(actor: string): Promise<PaymentsOverview>;
  paymentsApprovalsWaiting(actor: string): Promise<PaymentsApprovalsWaiting>;
  paymentsBreakdown(actor: string, from: string, to: string, by: PaymentsReportGroup): Promise<readonly PaymentsBreakdownRow[]>;
  expenseAlerts(actor: string): Promise<readonly ExpenseAlertRow[]>;
  /** 0307: what is due within 7 days or overdue, and the reader's own marks. */
  paymentReminders(actor: string): Promise<readonly PaymentReminderRow[]>;
  markPaymentRemindersRead(actor: string, items: readonly PaymentReminderMark[]): Promise<number>;
  /** 0309: purchase budgets, spent, on order and left. */
  purchaseBudgets(actor: string, month: string): Promise<readonly PurchaseBudgetRow[]>;
  setPurchaseBudget(actor: string, input: SetPurchaseBudget): Promise<void>;
  /** 0308: a second approval for large payments. */
  secondApprovalLimit(actor: string): Promise<SecondApprovalLimitRow | null>;
  setSecondApprovalLimit(actor: string, input: SetSecondApprovalLimit): Promise<void>;
  paymentSecondApprovals(actor: string, paymentRequestId: string | null): Promise<readonly SecondApprovalRow[]>;
  decideSecondApproval(actor: string, input: DecideSecondApproval): Promise<void>;
  paymentChanges(actor: string, query: PaymentChangeQuery): Promise<readonly PaymentChangeRow[]>;
  getPaymentChange(actor: string, paymentChangeId: string): Promise<Record<string, unknown>>;
  requestPaymentChange(actor: string, input: RequestPaymentChange): Promise<void>;
  decidePaymentChange(actor: string, input: DecidePaymentChange): Promise<void>;
  supplierStatements(actor: string, query: SupplierStatementQuery): Promise<readonly SupplierStatementRow[]>;
  getSupplierStatement(actor: string, supplierStatementId: string): Promise<Record<string, unknown>>;
  recordSupplierStatement(actor: string, input: RecordSupplierStatement): Promise<void>;
  recurringPayments(actor: string): Promise<readonly RecurringPaymentRow[]>;
  getRecurringPayment(actor: string, recurringPaymentId: string): Promise<Record<string, unknown>>;
  setRecurringPayment(actor: string, input: SetRecurringPayment): Promise<void>;
  retireRecurringPayment(actor: string, input: RetireRecurringPayment): Promise<void>;
  /** From one day up to, not including, another. */
  payablesCalendar(actor: string, from: string, to: string): Promise<readonly PayablesCalendarLine[]>;
  expenseCategories(actor: string): Promise<readonly ExpenseCategoryRow[]>;
  setExpenseCategory(actor: string, input: SetExpenseCategory): Promise<void>;
  retireExpenseCategory(actor: string, input: RetireListEntry): Promise<void>;
  costCentres(actor: string): Promise<readonly CostCentreRow[]>;
  costCentreDepartments(actor: string): Promise<readonly CostCentreDepartmentRow[]>;
  setCostCentre(actor: string, input: SetCostCentre): Promise<void>;
  retireCostCentre(actor: string, input: RetireListEntry): Promise<void>;
  /** 0304: a file's rows whole, through 0056's route, all or nothing. */
  importCostCentres(actor: string, input: ImportCostCentres): Promise<CostCentreImportResult>;
  costCentreImports(actor: string): Promise<readonly CostCentreImportLogRow[]>;
  paymentProofs(actor: string, paymentRequestId: string): Promise<readonly PaymentProofRow[]>;
  paymentProofContent(actor: string, copyId: string): Promise<PaymentProofContent>;
  addPaymentProof(actor: string, input: AddPaymentProof): Promise<void>;
  /** A month, named by its first day. */
  budgets(actor: string, month: string): Promise<readonly BudgetRow[]>;
  getBudget(actor: string, budgetId: string): Promise<Record<string, unknown>>;
  paymentRequestBudget(actor: string, paymentRequestId: string): Promise<PaymentRequestBudget>;
  /** A request's split as it stands, in its order; none where it is not split (0303). */
  paymentRequestSplit(actor: string, paymentRequestId: string): Promise<readonly PaymentSplitRow[]>;
  setPaymentSplit(actor: string, input: SetPaymentSplit): Promise<void>;
  proposeBudget(actor: string, input: ProposeBudget): Promise<void>;
  decideBudget(actor: string, input: DecideBudget): Promise<void>;
  /** Organisation-wide when facilityId is null; at one facility otherwise (0220). */
  pettyCashBoxes(actor: string, facilityId: string | null): Promise<readonly PettyCashBoxRow[]>;
  /** One box whole, its spends from a day. */
  getPettyCashBox(actor: string, boxId: string, from: string): Promise<Record<string, unknown>>;
  proposePettyCashBox(actor: string, input: ProposePettyCashBox): Promise<void>;
  decidePettyCashBox(actor: string, input: DecidePettyCashBox): Promise<void>;
  recordPettyCashSpend(actor: string, input: RecordPettyCashSpend): Promise<void>;
  voidPettyCashSpend(actor: string, input: VoidPettyCashSpend): Promise<void>;
  pettyCashReceipts(actor: string, spendId: string): Promise<readonly PettyCashReceiptRow[]>;
  pettyCashReceiptContent(actor: string, spendId: string, seq: number): Promise<PettyCashReceiptContent>;
  pettyCashTopUps(actor: string): Promise<readonly PettyCashTopUpRow[]>;
  /** Who may keep a box at a facility, for whoever proposes one. */
  pettyCashKeepers(actor: string, facilityId: string): Promise<readonly PettyCashKeeperRow[]>;
  /** What a spend from the box may name, for its keeper. */
  pettyCashSpendLists(actor: string, boxId: string): Promise<readonly PettyCashSpendListRow[]>;
  raisePettyCashTopUp(actor: string, input: RaisePettyCashTopUp): Promise<void>;
  decidePettyCashTopUp(actor: string, input: DecidePettyCashTopUp): Promise<void>;
}
