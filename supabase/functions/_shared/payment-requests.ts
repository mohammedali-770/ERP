/**
 * The payment-requests function: 0051's three write routes and three reads over HTTP (module
 * 21, ADR-0061).
 *
 *   GET   /payment-requests                             erp.payment_requests()
 *   GET   /payment-requests/invoices                    erp.supplier_invoices_to_pay()
 *   GET   /payment-requests/{payment_request_id}        erp.get_payment_request()
 *   POST  /payment-requests                             erp.raise_payment_request()
 *   POST  /payment-requests/{id}/approve                erp.decide_payment_request(), request_approved
 *   POST  /payment-requests/{id}/reject                 erp.decide_payment_request(), request_rejected
 *   POST  /payment-requests/{id}/cancel                 erp.decide_payment_request(), request_cancelled
 *   POST  /payment-requests/{id}/paid                   erp.mark_payment_request_paid()
 *   GET   /payment-requests/changes                     erp.payment_changes()
 *   GET   /payment-requests/changes/{payment_change_id} erp.get_payment_change()
 *   POST  /payment-requests/changes                     erp.request_payment_change()
 *   POST  /payment-requests/changes/{id}/approve        erp.decide_payment_change(), change_approved
 *   POST  /payment-requests/changes/{id}/reject         erp.decide_payment_change(), change_rejected
 *   POST  /payment-requests/changes/{id}/cancel         erp.decide_payment_change(), change_cancelled
 *   GET   /payment-requests/statements                  erp.supplier_statements()
 *   GET   /payment-requests/statements/{id}             erp.get_supplier_statement()
 *   POST  /payment-requests/statements                  erp.record_supplier_statement()
 *   GET   /payment-requests/recurring                   erp.recurring_payments()
 *   GET   /payment-requests/recurring/{id}              erp.get_recurring_payment()
 *   POST  /payment-requests/recurring                   erp.set_recurring_payment()
 *   POST  /payment-requests/recurring/{id}/retire       erp.retire_recurring_payment()
 *   GET   /payment-requests/calendar?from=&to=          erp.payables_calendar()
 *   GET   /payment-requests/dashboard                   erp.payments_overview()
 *   GET   /payment-requests/dashboard/waiting           erp.payments_approvals_waiting()
 *   GET   /payment-requests/report?from=&to=&by=        erp.payments_breakdown()
 *   GET   /payment-requests/alerts                      erp.expense_alerts()
 *   GET   /payment-requests/reminders                   erp.payment_reminders() (0307)
 *   POST  /payment-requests/reminders/read              erp.mark_payment_reminders_read() (0307)
 *   GET   /payment-requests/purchase-budgets?month=     erp.purchase_budgets() (0309)
 *   POST  /payment-requests/purchase-budgets            erp.set_purchase_budget() (0309)
 *   GET   /payment-requests/second-approval-limit       erp.payment_second_approval_limit() (0308)
 *   POST  /payment-requests/second-approval-limit       erp.set_payment_second_approval_limit() (0308)
 *   GET   /payment-requests/second-approvals            erp.payment_second_approvals() (0308)
 *   GET   /payment-requests/{id}/second-approval        erp.payment_second_approvals() (0308)
 *   POST  /payment-requests/{id}/second-approval/give   erp.decide_payment_second_approval() (0308)
 *   POST  /payment-requests/{id}/second-approval/refuse erp.decide_payment_second_approval() (0308)
 *   GET   /payment-requests/categories                  erp.expense_categories()
 *   POST  /payment-requests/categories                  erp.set_expense_category()
 *   POST  /payment-requests/categories/{id}/retire      erp.retire_expense_category()
 *   GET   /payment-requests/cost-centres                erp.cost_centres()
 *   GET   /payment-requests/cost-centres/departments    erp.cost_centre_departments()
 *   POST  /payment-requests/cost-centres                erp.set_cost_centre()
 *   POST  /payment-requests/cost-centres/{id}/retire    erp.retire_cost_centre()
 *   GET   /payment-requests/cost-centres/imports        erp.cost_centre_imports() (0304)
 *   POST  /payment-requests/cost-centres/import         erp.import_cost_centres() (0304)
 *
 * A COST CENTRE FILE (0304, ADR-0304) crosses as rows of text: each carries on only its `line`, a
 * whole JSON number, its `code`, `name_en` and `name_ar`, and `facility_code` and
 * `department_code`, text or `null`; 1 to 500 rows in up to 128 KiB. The import names itself by
 * `import_id`, its file by `file_name`, and states `reason`, `null` for none. Every failing line
 * is 0304's to name, at once, in the refusal's detail; nothing is saved unless all pass. A retry
 * is 409 on cost_centre_import_log_pkey.
 *   GET   /payment-requests/{id}/proofs                 erp.payment_proofs() (0057), no bytes
 *   GET   /payment-requests/{id}/proofs/{copy_id}       erp.payment_proof_content(), whole as base64
 *   POST  /payment-requests/{id}/proofs                 erp.add_payment_proof() (0057)
 *
 * A PAYMENT'S PROOF (0057, ADR-0066's documents addendum) is added one at a time, its copy_id
 * minted by the console, stating expected_decision_id — the paid decision the page read —
 * content_type and content_base64, standard padded base64 of 1 byte to 2 MiB, in a body of up to
 * 3 MB. That the request is paid, and how many its payment holds, are 0057's. A proof is read
 * only under its own request: another request's is 404. A retry is 409 on payment_proof_pkey.
 *   GET   /payment-requests/budgets?month=              erp.budgets()
 *   GET   /payment-requests/budgets/{budget_id}         erp.get_budget()
 *   POST  /payment-requests/budgets                     erp.propose_budget()
 *   POST  /payment-requests/budgets/{id}/approve        erp.decide_budget(), budget_approved
 *   POST  /payment-requests/budgets/{id}/reject         erp.decide_budget(), budget_rejected
 *   POST  /payment-requests/budgets/{id}/withdraw       erp.decide_budget(), budget_withdrawn
 *   GET   /payment-requests/{payment_request_id}/budget erp.payment_request_budget()
 *   GET   /payment-requests/{id}/parts                  erp.payment_request_parts() (0305)
 *   POST  /payment-requests/{id}/parts                  erp.record_payment_part() (0305)
 *   POST  /payment-requests/{id}/parts/{part_id}/void   erp.void_payment_part() (0305)
 *
 * A PART PAID (0305, ADR-0305) states `part_id`, `amount_minor` as a whole JSON number more than
 * nothing, `paid_on` as calendar text, `method`, and `reference` and `reason`, `null` for none. That
 * it is no more than is left, and that the part paying the rest marks the request paid, are
 * 0305's. A void states its `reason`. A retry is 409 on payment_part_pkey or payment_part_void_pkey.
 *   GET   /payment-requests/{payment_request_id}/split  erp.payment_request_split() (0303)
 *   POST  /payment-requests/{payment_request_id}/split  erp.set_payment_split() (0303)
 *
 * A SPLIT (0303, ADR-0303) states its parts, an empty list to clear it, each carrying on only
 * its cost_centre_id and amount_minor, a whole JSON number more than nothing; 0 to 30 parts.
 * expected_decision_id and reason are stated, null for none. That the parts add up, and that
 * the request still waits for approval, are 0303's. A retry is 409 on payment_split_decision_pkey.
 *   GET|POST /payment-requests/petty-cash/...           0220's petty cash boxes: see ./petty-cash.ts
 *
 * The changes are 0052's (ADR-0062): an adjustment to what an invoice costs, or a payment
 * taken back, asked by the accountant and decided by the CFO, under the same capability.
 *
 * As ./supplier-invoices.ts, line for line where the routes allow:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed as its
 *   own argument (ADR-0025). No field of any body or query is read as an actor.
 *
 *   SHAPE ONLY is checked here (./fields.ts). Whether an invoice has that much left, who may
 *   approve, whether a payment's day or way is one — every rule is 0051's, and its refusal
 *   comes back through ./refusal.ts.
 *
 *   THE DECISION IS THE PATH: approve, reject, cancel and paid are four paths, so no body
 *   names a kind or a state, and the request decided is named only in the path.
 *
 *   FINANCE IS ORGANISATION-WIDE (ADR-0060 F4): no route names a facility, and a facility_id
 *   sent anywhere is never passed on. Petty cash alone is kept at a facility (0220, ADR-0068):
 *   a box's place is box_facility_id, or the facility named in the path of a list read there.
 *
 *   A RETRY is 409 already_recorded on payment_request_decision_pkey, or
 *   payment_change_decision_pkey for a change.
 *
 * TWO THINGS OF ITS OWN:
 *
 *   AN AMOUNT IS A WHOLE JSON NUMBER OF HALALAS, MORE THAN NOTHING (F1). Sent as text, as a
 *   fraction or past a safe integer, it is refused, never guessed at. The day to pay by is
 *   stated: a calendar day, or null for the invoice's due date; missing is a 400.
 *
 *   AN APPROVAL STATES WHETHER A POSSIBLE REPEAT WAS CHECKED (0053, ADR-0063): repeat_checked,
 *   a JSON boolean, on /approve alone; missing or not a boolean is a 400, never read as no.
 *   Whether the invoice has a possible repeat is 0053's to say, and its refusal names them.
 *
 *   A SUPPLIER STATEMENT IS TYPED AS ITS LINES (0054, ADR-0064, the owner 2026-12-17): 1 to 500
 *   of {number, amount_minor, invoice_date}, the number as text, the amount a whole JSON number
 *   of halalas, the day calendar text or null (absent is null: a statement need not print one).
 *   Anything else on a line is dropped. Its closing balance is stated, a whole JSON number of
 *   halalas (a credit is negative) or null where none is printed. A retry is 409 on
 *   supplier_statement_decision_pkey. The check itself is a read, 0054's.
 *
 *   A RECURRING PAYMENT (0055, ADR-0065, the owner 2026-12-17) is set as a whole: its supplier,
 *   title, amount_minor (a whole JSON number of halalas), every_months (a JSON integer),
 *   next_due (calendar text), and ends_on, expected_decision_id and reason, each stated, null for
 *   none. A retirement states its stamp and why. It raises its own payment requests when the
 *   payables are read; no route raises one. A retry is 409 on recurring_payment_decision_pkey.
 *   The calendar's period is two calendar days, from and up to, never defaulted.
 *
 *   EVERY PAYMENT NAMES WHAT IT IS SPENT ON (0056, ADR-0066, the owner 2026-12-17): a raise and a
 *   recurring payment's set state expense_category_id and cost_centre_id, both uuids; missing is
 *   a 400. Whether each is one, and active, is 0056's to say. The accountant keeps both lists:
 *   a category is set whole (code, name_en, name_ar, and expected_decision_id and reason stated,
 *   null for none); a cost centre too, with where it sits as cost_centre_facility_id (a facility,
 *   or null for the organisation) and department_id (null for none), both stated. The cost
 *   centre's place is a field of its own name, never facility_id, which is still never passed on.
 *   A retirement states its stamp and why. A retry is 409 on expense_category_decision_pkey or
 *   cost_centre_decision_pkey.
 *
 *   A MONTHLY BUDGET (0059, ADR-0067, the owner 2026-12-17) is for one cost centre and expense
 *   category in one month, named by its first day. The accountant proposes a figure, amount_minor
 *   a whole JSON number of halalas, nothing or more, against expected_decision_id (null for a
 *   budget not yet set) with reason stated, null for none; the CFO approves or rejects it, and
 *   whoever proposed may withdraw it: three paths, each stating its stamp and reason (a reject's
 *   why is 0059's to require). Over budget never stops a request: /{id}/budget only says how far
 *   over it would go, for the CFO to read. The month read is stated, never defaulted. A retry is
 *   409 on budget_decision_pkey.
 *
 *   NOTHING IS PAID (F3, CLAUDE.md §6). /paid records a payment made by hand: its day, its way
 *   and its reference, stated, null where there is none. No route talks to a bank or a
 *   provider, and none ever will from here.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import {
  form, listLimit, Malformed, noSuchRoute, ok, optionalText, routeOf, shaped, text, uuid, type Source,
} from './fields.ts';
import { day } from './branch-order-reports.ts';
import { base64Of } from './branch-orders.ts';
import { COPY_BODY_LIMIT, copyBytes } from './maintenance.ts';
import { readPettyCash, writePettyCash } from './petty-cash.ts';
import { PAYMENT_REMINDER_STAGES, PAYMENTS_REPORT_GROUPS, PURCHASE_BUDGET_AREAS } from './payment-requests-db.ts';
import type {
  PaymentSplitShare,
  DecideBudget, DecidePaymentChange, DecidePaymentRequest, ProposeBudget, RecordSupplierStatement, RequestPaymentChange,
  CostCentreImportRow, ImportCostCentres, PaymentReminderMark, PaymentReminderStage, PaymentsReportGroup, PurchaseBudgetArea,
  RetireListEntry, SetCostCentre, SetExpenseCategory, SetRecurringPayment, SupplierStatementLine,
} from './payment-requests-db.ts';

/** 400 marks of a uuid and a stage, with room: 64 KiB. */
export const REMINDER_MARK_LIMIT = 64 * 1024;

/**
 * 0307 (ADR-0307): the reminders marked read, 1 to 400, each its `subject_id` and `stage` and
 * nothing else; nothing to mark is a 400, never read as every one.
 */
export function reminderMarks(b: Record<string, unknown>): PaymentReminderMark[] {
  const v = b['items'];
  if (!Array.isArray(v) || v.length < 1 || v.length > 400) throw new Malformed('items');
  return v.map((item, i) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) throw new Malformed(`items[${i}]`);
    const x = item as Record<string, unknown>;
    const stage = x['stage'];
    if (typeof stage !== 'string' || !(PAYMENT_REMINDER_STAGES as readonly string[]).includes(stage)) {
      throw new Malformed(`items[${i}].stage`);
    }
    return { subjectId: uuid(x, 'subject_id'), stage: stage as PaymentReminderStage };
  });
}

/** 500 lines of a 64-character number, an amount and a day, with room: 128 KiB. */
export const STATEMENT_LIMIT = 128 * 1024;

const CHANGE_DECISIONS: Readonly<Record<string, DecidePaymentChange['kind']>> = {
  approve: 'change_approved',
  reject: 'change_rejected',
  cancel: 'change_cancelled',
};

const BUDGET_DECISIONS: Readonly<Record<string, DecideBudget['kind']>> = {
  approve: 'budget_approved',
  reject: 'budget_rejected',
  withdraw: 'budget_withdrawn',
};

const DECISIONS: Readonly<Record<string, DecidePaymentRequest['kind']>> = {
  approve: 'request_approved',
  reject: 'request_rejected',
  cancel: 'request_cancelled',
};

/** A whole number of halalas, more than nothing, as a JSON number. */
function amount(source: Source, field: string): number {
  const v = source[field];
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1) throw new Malformed(field);
  return v;
}

/** A page ends before a seq: decimal text of a positive int8. */
function beforeSeq(query: Source): string | null {
  const v = query['before'];
  if (v === undefined) return null;
  if (typeof v !== 'string' || !/^[1-9]\d{0,18}$/.test(v) || BigInt(v) > 9223372036854775807n) {
    throw new Malformed('before');
  }
  return v;
}

/** The day to pay by: stated, as a calendar day or null. */
function payBy(source: Source): string | null {
  if (!('pay_by' in source)) throw new Malformed('pay_by');
  return source['pay_by'] === null ? null : day(source, 'pay_by');
}

/** A payment's reference: stated, as text of up to 64 characters or null. */
/** An approval states whether a possible repeat was checked (0053): a JSON boolean, never read as no. */
function repeatChecked(source: Source): boolean {
  const v = source['repeat_checked'];
  if (typeof v !== 'boolean') throw new Malformed('repeat_checked');
  return v;
}

function reference(source: Source): string | null {
  if (!('reference' in source)) throw new Malformed('reference');
  return optionalText(source, 'reference', 64);
}

/**
 * A change asked. The kind says which fields are read: an adjustment's invoice, kind and
 * amount, or a payment taken back's request; the other kind's fields are dropped. Whether the
 * adjustment's kind is one is 0052's to say.
 */
function changeAsked(b: Source): RequestPaymentChange {
  const decisionId = uuid(b, 'decision_id');
  const paymentChangeId = uuid(b, 'payment_change_id');
  const changeKind = b['change_kind'];
  if (changeKind === 'invoice_adjustment') {
    return {
      decisionId, paymentChangeId, changeKind, supplierInvoiceId: uuid(b, 'supplier_invoice_id'),
      adjustment: text(b, 'adjustment', 16), amountMinor: amount(b, 'amount_minor'), reason: text(b, 'reason', 500),
    };
  }
  if (changeKind === 'payment_reversal') {
    return {
      decisionId, paymentChangeId, changeKind, paymentRequestId: uuid(b, 'payment_request_id'),
      reason: text(b, 'reason', 500),
    };
  }
  throw new Malformed('change_kind');
}

/** A statement's closing balance: stated, as a whole JSON number of halalas (negative for a credit) or null. */
function closingBalance(source: Source): number | null {
  if (!('closing_balance_minor' in source)) throw new Malformed('closing_balance_minor');
  const v = source['closing_balance_minor'];
  if (v === null) return null;
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw new Malformed('closing_balance_minor');
  return v;
}

/** 1 to 500 statement lines; each carries on only its number, its halalas and its day or null. */
function statementLines(source: Source): SupplierStatementLine[] {
  const v = source['lines'];
  if (!Array.isArray(v) || v.length < 1 || v.length > 500) throw new Malformed('lines');
  return v.map((line: unknown, i: number) => {
    if (typeof line !== 'object' || line === null || Array.isArray(line)) throw new Malformed(`lines[${i}]`);
    const l = line as Source;
    const number = l['number'];
    if (typeof number !== 'string' || number.trim().length === 0 || number.length > 64) {
      throw new Malformed(`lines[${i}].number`);
    }
    const amountMinor = l['amount_minor'];
    if (typeof amountMinor !== 'number' || !Number.isSafeInteger(amountMinor) || amountMinor < 1) {
      throw new Malformed(`lines[${i}].amount_minor`);
    }
    const date = l['invoice_date'];
    let invoiceDate: string | null = null;
    if (date !== undefined && date !== null) {
      try {
        invoiceDate = day(l, 'invoice_date');
      } catch {
        throw new Malformed(`lines[${i}].invoice_date`);
      }
    }
    return { number, amount_minor: amountMinor, invoice_date: invoiceDate };
  });
}

/** A JSON integer of months, 1 or more; 0055 says how many at most. */
function months(source: Source, field: string): number {
  const v = source[field];
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1) throw new Malformed(field);
  return v;
}

/** A split's parts: 0 to 30, each carrying on only its cost centre and whole halalas. */
function splitShares(source: Source): PaymentSplitShare[] {
  const v = source['shares'];
  if (!Array.isArray(v) || v.length > 30) throw new Malformed('shares');
  return v.map((part: unknown, i: number) => {
    if (typeof part !== 'object' || part === null || Array.isArray(part)) throw new Malformed(`shares[${i}]`);
    const p = part as Source;
    let costCentreId: string;
    try {
      costCentreId = uuid(p, 'cost_centre_id');
    } catch {
      throw new Malformed(`shares[${i}].cost_centre_id`);
    }
    const amountMinor = p['amount_minor'];
    if (typeof amountMinor !== 'number' || !Number.isSafeInteger(amountMinor) || amountMinor < 1) {
      throw new Malformed(`shares[${i}].amount_minor`);
    }
    return { cost_centre_id: costCentreId, amount_minor: amountMinor };
  });
}

/** 1 to 500 rows of a cost centre file; each carries on only its line, codes and names (0304). */
function costCentreRows(source: Source): CostCentreImportRow[] {
  const v = source['rows'];
  if (!Array.isArray(v) || v.length < 1 || v.length > 500) throw new Malformed('rows');
  return v.map((row: unknown, i: number) => {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) throw new Malformed(`rows[${i}]`);
    const r = row as Source;
    const line = r['line'];
    if (typeof line !== 'number' || !Number.isSafeInteger(line) || line < 1) throw new Malformed(`rows[${i}].line`);
    const field = (name: string, max: number, nullable: boolean): string | null => {
      const x = r[name];
      if (nullable && x === null) return null;
      if (typeof x !== 'string' || x.length > max) throw new Malformed(`rows[${i}].${name}`);
      return x;
    };
    return {
      line, code: field('code', 20, false)!, name_en: field('name_en', 120, false)!,
      name_ar: field('name_ar', 120, false)!, facility_code: field('facility_code', 20, true),
      department_code: field('department_code', 20, true),
    };
  });
}

function costCentreImport(b: Source): ImportCostCentres {
  return {
    importId: uuid(b, 'import_id'), fileName: text(b, 'file_name', 255), rows: costCentreRows(b),
    reason: stated(b, 'reason', () => text(b, 'reason', 500)),
  };
}

/** A field that must be present: null says none. */
function stated<T>(source: Source, field: string, read: () => T): T | null {
  if (!(field in source)) throw new Malformed(field);
  return source[field] === null ? null : read();
}

function recurringSet(b: Source): SetRecurringPayment {
  return {
    decisionId: uuid(b, 'decision_id'), recurringPaymentId: uuid(b, 'recurring_payment_id'),
    supplierId: uuid(b, 'supplier_id'), title: text(b, 'title', 120), amountMinor: amount(b, 'amount_minor'),
    everyMonths: months(b, 'every_months'), nextDue: day(b, 'next_due'),
    endsOn: stated(b, 'ends_on', () => day(b, 'ends_on')),
    expectedDecisionId: stated(b, 'expected_decision_id', () => uuid(b, 'expected_decision_id')),
    reason: stated(b, 'reason', () => text(b, 'reason', 500)),
    ...spend(b),
  };
}

/** What a payment is spent on (0056): both named, as uuids. */
function spend(b: Source): { expenseCategoryId: string; costCentreId: string } {
  return { expenseCategoryId: uuid(b, 'expense_category_id'), costCentreId: uuid(b, 'cost_centre_id') };
}

function categorySet(b: Source): SetExpenseCategory {
  return {
    decisionId: uuid(b, 'decision_id'), expenseCategoryId: uuid(b, 'expense_category_id'), code: text(b, 'code', 20),
    nameEn: text(b, 'name_en', 120), nameAr: text(b, 'name_ar', 120),
    expectedDecisionId: stated(b, 'expected_decision_id', () => uuid(b, 'expected_decision_id')),
    reason: stated(b, 'reason', () => text(b, 'reason', 500)),
  };
}

function costCentreSet(b: Source): SetCostCentre {
  return {
    decisionId: uuid(b, 'decision_id'), costCentreId: uuid(b, 'cost_centre_id'),
    facilityId: stated(b, 'cost_centre_facility_id', () => uuid(b, 'cost_centre_facility_id')),
    departmentId: stated(b, 'department_id', () => uuid(b, 'department_id')),
    code: text(b, 'code', 20), nameEn: text(b, 'name_en', 120), nameAr: text(b, 'name_ar', 120),
    expectedDecisionId: stated(b, 'expected_decision_id', () => uuid(b, 'expected_decision_id')),
    reason: stated(b, 'reason', () => text(b, 'reason', 500)),
  };
}

/** A retirement under {id}/retire: its stamp and why. */
async function retirement(request: Request, idField: string, id: string | undefined): Promise<RetireListEntry> {
  const named = uuid({ [idField]: id }, idField);
  const b = await form(request);
  return {
    decisionId: uuid(b, 'decision_id'), id: named, expectedDecisionId: uuid(b, 'expected_decision_id'),
    reason: text(b, 'reason', 500),
  };
}

/** A budget's figure: whole halalas as a JSON number, nothing or more. */
function budgetAmount(source: Source): number {
  const v = source['amount_minor'];
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw new Malformed('amount_minor');
  return v;
}

function budgetProposed(b: Source): ProposeBudget {
  return {
    decisionId: uuid(b, 'decision_id'), budgetId: uuid(b, 'budget_id'), month: day(b, 'month'),
    amountMinor: budgetAmount(b), ...spend(b),
    expectedDecisionId: stated(b, 'expected_decision_id', () => uuid(b, 'expected_decision_id')),
    reason: stated(b, 'reason', () => text(b, 'reason', 500)),
  };
}

async function readBudgets(q: Source, path: string[], actor: string, deps: Deps): Promise<Reply> {
  if (path.length === 0) return ok({ budgets: await deps.db.budgets(actor, day(q, 'month')) });
  if (path.length === 1) {
    const budgetId = uuid({ budget_id: path[0] }, 'budget_id');
    return ok({ budget: await deps.db.getBudget(actor, budgetId) });
  }
  return noSuchRoute;
}

async function readRecurring(path: string[], actor: string, deps: Deps): Promise<Reply> {
  if (path.length === 0) return ok({ recurring: await deps.db.recurringPayments(actor) });
  if (path.length === 1) {
    const recurringPaymentId = uuid({ recurring_payment_id: path[0] }, 'recurring_payment_id');
    return ok({ recurring: await deps.db.getRecurringPayment(actor, recurringPaymentId) });
  }
  return noSuchRoute;
}

function statementRecorded(b: Source): RecordSupplierStatement {
  return {
    decisionId: uuid(b, 'decision_id'), supplierStatementId: uuid(b, 'supplier_statement_id'),
    supplierId: uuid(b, 'supplier_id'), statementDate: day(b, 'statement_date'), periodFrom: day(b, 'period_from'),
    periodTo: day(b, 'period_to'), closingBalanceMinor: closingBalance(b), lines: statementLines(b),
    reason: text(b, 'reason', 500),
  };
}

async function readStatements(q: Source, path: string[], actor: string, deps: Deps): Promise<Reply> {
  if (path.length === 0) {
    const limit = listLimit(q);
    const statements = await deps.db.supplierStatements(actor, {
      supplierId: q['supplier'] === undefined ? null : uuid(q, 'supplier'), beforeSeq: beforeSeq(q), limit,
    });
    const last = statements[statements.length - 1];
    return ok({ statements, next_before: statements.length === limit && last !== undefined ? last.seq : null });
  }
  if (path.length === 1) {
    const supplierStatementId = uuid({ supplier_statement_id: path[0] }, 'supplier_statement_id');
    return ok({ statement: await deps.db.getSupplierStatement(actor, supplierStatementId) });
  }
  return noSuchRoute;
}

async function readChanges(q: Source, path: string[], actor: string, deps: Deps): Promise<Reply> {
  if (path.length === 0) {
    const limit = listLimit(q);
    const changes = await deps.db.paymentChanges(actor, {
      state: optionalText(q, 'state', 16),
      supplierInvoiceId: q['invoice'] === undefined ? null : uuid(q, 'invoice'),
      beforeSeq: beforeSeq(q), limit,
    });
    const last = changes[changes.length - 1];
    return ok({ changes, next_before: changes.length === limit && last !== undefined ? last.seq : null });
  }
  if (path.length === 1) {
    const paymentChangeId = uuid({ payment_change_id: path[0] }, 'payment_change_id');
    return ok({ change: await deps.db.getPaymentChange(actor, paymentChangeId) });
  }
  return noSuchRoute;
}

async function read(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  const q = Object.fromEntries(new URL(request.url).searchParams);
  const db = deps.db;
  if (path[0] === 'petty-cash') return readPettyCash(q, path.slice(1), actor, deps);
  if (path[0] === 'changes') return readChanges(q, path.slice(1), actor, deps);
  if (path[0] === 'statements') return readStatements(q, path.slice(1), actor, deps);
  if (path[0] === 'recurring') return readRecurring(path.slice(1), actor, deps);
  if (path[0] === 'budgets') return readBudgets(q, path.slice(1), actor, deps);
  if (path[0] === 'categories') {
    if (path.length !== 1) return noSuchRoute;
    return ok({ categories: await db.expenseCategories(actor) });
  }
  if (path[0] === 'cost-centres') {
    if (path.length === 1) return ok({ cost_centres: await db.costCentres(actor) });
    if (path.length === 2 && path[1] === 'departments') {
      return ok({ departments: await db.costCentreDepartments(actor) });
    }
    if (path.length === 2 && path[1] === 'imports') {
      return ok({ imports: await db.costCentreImports(actor) });
    }
    return noSuchRoute;
  }
  if (path[0] === 'calendar') {
    if (path.length !== 1) return noSuchRoute;
    return ok({ lines: await db.payablesCalendar(actor, day(q, 'from'), day(q, 'to')) });
  }
  // 0306 (ADR-0306): the dashboard and the alerts read Riyadh's today in the database, as the
  // calendar's overdue does; a report's period is stated, never defaulted, and its grouping named.
  if (path[0] === 'dashboard') {
    // 0350 (ADR-0306's approvals waiting addendum): what else waits for the CFO.
    if (path.length === 2 && path[1] === 'waiting') return ok({ waiting: await db.paymentsApprovalsWaiting(actor) });
    if (path.length !== 1) return noSuchRoute;
    return ok({ overview: await db.paymentsOverview(actor) });
  }
  if (path[0] === 'report') {
    if (path.length !== 1) return noSuchRoute;
    const from = day(q, 'from');
    const to = day(q, 'to');
    const by = q['by'];
    if (typeof by !== 'string' || !(PAYMENTS_REPORT_GROUPS as readonly string[]).includes(by)) throw new Malformed('by');
    return ok({ rows: await db.paymentsBreakdown(actor, from, to, by as PaymentsReportGroup) });
  }
  if (path[0] === 'alerts') {
    if (path.length !== 1) return noSuchRoute;
    return ok({ alerts: await db.expenseAlerts(actor) });
  }
  // 0307 (ADR-0307): reminders are worked out when asked; nothing is sent anywhere.
  if (path[0] === 'reminders') {
    if (path.length !== 1) return noSuchRoute;
    return ok({ reminders: await db.paymentReminders(actor) });
  }
  // 0309 (ADR-0309): a month's purchase budgets, its month stated, never defaulted.
  if (path[0] === 'purchase-budgets') {
    if (path.length !== 1) return noSuchRoute;
    return ok({ budgets: await db.purchaseBudgets(actor, day(q, 'month')) });
  }
  // 0308 (ADR-0308): the second approval's limit, and the requests waiting for one.
  if (path[0] === 'second-approval-limit') {
    if (path.length !== 1) return noSuchRoute;
    return ok({ limit: await db.secondApprovalLimit(actor) });
  }
  if (path[0] === 'second-approvals') {
    if (path.length !== 1) return noSuchRoute;
    return ok({ requests: await db.paymentSecondApprovals(actor, null) });
  }
  if (path.length === 0) {
    const limit = listLimit(q);
    const requests = await db.paymentRequests(actor, {
      state: optionalText(q, 'state', 16), beforeSeq: beforeSeq(q), limit,
    });
    const last = requests[requests.length - 1];
    return ok({ requests, next_before: requests.length === limit && last !== undefined ? last.seq : null });
  }
  if (path.length === 1 && path[0] === 'invoices') {
    return ok({ invoices: await db.supplierInvoicesToPay(actor) });
  }
  if (path.length === 1) {
    const paymentRequestId = uuid({ payment_request_id: path[0] }, 'payment_request_id');
    return ok({ request: await db.getPaymentRequest(actor, paymentRequestId) });
  }
  if ((path.length === 2 || path.length === 3) && path[1] === 'proofs' && path[0] !== 'invoices') {
    const paymentRequestId = uuid({ payment_request_id: path[0] }, 'payment_request_id');
    if (path.length === 2) return ok({ proofs: await db.paymentProofs(actor, paymentRequestId) });
    const proof = await db.paymentProofContent(actor, uuid({ copy_id: path[2] }, 'copy_id'));
    if (proof.payment_request_id !== paymentRequestId) return noSuchRoute;
    return ok({
      proof: { copy_id: proof.copy_id, content_type: proof.content_type, sha256: proof.sha256, content_base64: base64Of(proof.content) },
    });
  }
  if (path.length === 2 && path[1] === 'budget') {
    const paymentRequestId = uuid({ payment_request_id: path[0] }, 'payment_request_id');
    return ok({ budget: await db.paymentRequestBudget(actor, paymentRequestId) });
  }
  if (path.length === 2 && path[1] === 'split') {
    const paymentRequestId = uuid({ payment_request_id: path[0] }, 'payment_request_id');
    return ok({ shares: await db.paymentRequestSplit(actor, paymentRequestId) });
  }
  if (path.length === 2 && path[1] === 'parts') {
    const paymentRequestId = uuid({ payment_request_id: path[0] }, 'payment_request_id');
    return ok({ parts: await db.paymentRequestParts(actor, paymentRequestId) });
  }
  if (path.length === 2 && path[1] === 'second-approval') {
    const paymentRequestId = uuid({ payment_request_id: path[0] }, 'payment_request_id');
    const [row] = await db.paymentSecondApprovals(actor, paymentRequestId);
    return ok({ second_approval: row ?? null });
  }
  return noSuchRoute;
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'payment-requests');
  const actor = s.personId;
  if (request.method === 'GET') return read(request, path, actor, deps);

  // POST. The route is resolved before any field is read, so an unknown path is 404, not 400.
  const db = deps.db;
  if (path[0] === 'petty-cash') return writePettyCash(request, path.slice(1), actor, deps);
  if (path[0] === 'statements') {
    if (path.length !== 1) return noSuchRoute;
    const recorded = statementRecorded(await form(request, STATEMENT_LIMIT));
    await db.recordSupplierStatement(actor, recorded);
    return ok({ decision_id: recorded.decisionId, supplier_statement_id: recorded.supplierStatementId });
  }
  if (path[0] === 'calendar' || path[0] === 'dashboard' || path[0] === 'report' || path[0] === 'alerts') return noSuchRoute;
  if (path[0] === 'second-approval-limit') {
    if (path.length !== 1) return noSuchRoute;
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await db.setSecondApprovalLimit(actor, {
      decisionId, limitMinor: stated(b, 'limit_minor', () => amount(b, 'limit_minor')),
      expectedDecisionId: stated(b, 'expected_decision_id', () => uuid(b, 'expected_decision_id')),
      reason: stated(b, 'reason', () => text(b, 'reason', 500)),
    });
    return ok({ decision_id: decisionId });
  }
  if (path[0] === 'second-approvals') return noSuchRoute;
  if (path[0] === 'purchase-budgets') {
    if (path.length !== 1) return noSuchRoute;
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    const area = b['area'];
    if (typeof area !== 'string' || !(PURCHASE_BUDGET_AREAS as readonly string[]).includes(area)) throw new Malformed('area');
    await db.setPurchaseBudget(actor, {
      decisionId, month: day(b, 'month'), area: area as PurchaseBudgetArea,
      amountMinor: stated(b, 'amount_minor', () => budgetAmount(b)),
      expectedDecisionId: stated(b, 'expected_decision_id', () => uuid(b, 'expected_decision_id')),
      reason: stated(b, 'reason', () => text(b, 'reason', 500)),
    });
    return ok({ decision_id: decisionId });
  }
  if (path.length === 3 && path[1] === 'second-approval') {
    const kind = path[2] === 'give' ? 'given' : path[2] === 'refuse' ? 'refused' : null;
    if (kind === null) return noSuchRoute;
    const paymentRequestId = uuid({ payment_request_id: path[0] }, 'payment_request_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await db.decideSecondApproval(actor, {
      decisionId, paymentRequestId, kind,
      reason: kind === 'refused' ? text(b, 'reason', 500) : stated(b, 'reason', () => text(b, 'reason', 500)),
    });
    return ok({ decision_id: decisionId });
  }
  if (path[0] === 'reminders') {
    if (path.length !== 2 || path[1] !== 'read') return noSuchRoute;
    const items = reminderMarks(await form(request, REMINDER_MARK_LIMIT));
    return ok({ marked: await db.markPaymentRemindersRead(actor, items) });
  }
  if (path[0] === 'categories') {
    if (path.length === 1) {
      const set = categorySet(await form(request));
      await db.setExpenseCategory(actor, set);
      return ok({ decision_id: set.decisionId, expense_category_id: set.expenseCategoryId });
    }
    if (path.length !== 3 || path[2] !== 'retire') return noSuchRoute;
    const retired = await retirement(request, 'expense_category_id', path[1]);
    await db.retireExpenseCategory(actor, retired);
    return ok({ decision_id: retired.decisionId });
  }
  if (path[0] === 'cost-centres') {
    if (path.length === 1) {
      const set = costCentreSet(await form(request));
      await db.setCostCentre(actor, set);
      return ok({ decision_id: set.decisionId, cost_centre_id: set.costCentreId });
    }
    if (path.length === 2 && path[1] === 'import') {
      const imported = costCentreImport(await form(request, STATEMENT_LIMIT));
      const result = await db.importCostCentres(actor, imported);
      return ok({
        import_id: imported.importId, added: result.added, renamed: result.renamed, unchanged: result.unchanged,
      });
    }
    if (path.length !== 3 || path[2] !== 'retire') return noSuchRoute;
    const retired = await retirement(request, 'cost_centre_id', path[1]);
    await db.retireCostCentre(actor, retired);
    return ok({ decision_id: retired.decisionId });
  }
  if (path[0] === 'budgets') {
    if (path.length === 1) {
      const proposed = budgetProposed(await form(request));
      await db.proposeBudget(actor, proposed);
      return ok({ decision_id: proposed.decisionId, budget_id: proposed.budgetId });
    }
    const budgetKind = path.length === 3 ? BUDGET_DECISIONS[path[2]!] : undefined;
    if (budgetKind === undefined) return noSuchRoute;
    const budgetId = uuid({ budget_id: path[1] }, 'budget_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await db.decideBudget(actor, {
      decisionId, budgetId, kind: budgetKind, expectedDecisionId: uuid(b, 'expected_decision_id'),
      reason: stated(b, 'reason', () => text(b, 'reason', 500)),
    });
    return ok({ decision_id: decisionId });
  }
  if (path[0] === 'recurring') {
    if (path.length === 1) {
      const set = recurringSet(await form(request));
      await db.setRecurringPayment(actor, set);
      return ok({ decision_id: set.decisionId, recurring_payment_id: set.recurringPaymentId });
    }
    if (path.length !== 3 || path[2] !== 'retire') return noSuchRoute;
    const recurringPaymentId = uuid({ recurring_payment_id: path[1] }, 'recurring_payment_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await db.retireRecurringPayment(actor, {
      decisionId, recurringPaymentId, expectedDecisionId: uuid(b, 'expected_decision_id'),
      reason: text(b, 'reason', 500),
    });
    return ok({ decision_id: decisionId });
  }
  if (path[0] === 'changes') {
    if (path.length === 1) {
      const asked = changeAsked(await form(request));
      await db.requestPaymentChange(actor, asked);
      return ok({ decision_id: asked.decisionId, payment_change_id: asked.paymentChangeId });
    }
    const changeKind = path.length === 3 ? CHANGE_DECISIONS[path[2]!] : undefined;
    if (changeKind === undefined) return noSuchRoute;
    const paymentChangeId = uuid({ payment_change_id: path[1] }, 'payment_change_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await db.decidePaymentChange(actor, { decisionId, paymentChangeId, kind: changeKind, reason: text(b, 'reason', 500) });
    return ok({ decision_id: decisionId });
  }
  if (path.length === 0) {
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    const paymentRequestId = uuid(b, 'payment_request_id');
    await db.raisePaymentRequest(actor, {
      decisionId, paymentRequestId, supplierInvoiceId: uuid(b, 'supplier_invoice_id'),
      amountMinor: amount(b, 'amount_minor'), payBy: payBy(b), reason: text(b, 'reason', 500), ...spend(b),
    });
    return ok({ decision_id: decisionId, payment_request_id: paymentRequestId });
  }
  if (path.length === 4 && path[1] === 'parts' && path[3] === 'void'
      && !['invoices', 'statements', 'categories', 'cost-centres', 'budgets', 'petty-cash', 'changes', 'recurring'].includes(path[0]!)) {
    uuid({ payment_request_id: path[0] }, 'payment_request_id');
    const partId = uuid({ part_id: path[2] }, 'part_id');
    const b = await form(request);
    await db.voidPaymentPart(actor, { partId, reason: text(b, 'reason', 500) });
    return ok({ part_id: partId });
  }
  if (path.length !== 2 || ['invoices', 'statements', 'categories', 'cost-centres', 'budgets', 'petty-cash'].includes(path[0]!)) return noSuchRoute;
  if (path[1] === 'split') {
    const paymentRequestId = uuid({ payment_request_id: path[0] }, 'payment_request_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await db.setPaymentSplit(actor, {
      decisionId, paymentRequestId, shares: splitShares(b),
      expectedDecisionId: stated(b, 'expected_decision_id', () => uuid(b, 'expected_decision_id')),
      reason: stated(b, 'reason', () => text(b, 'reason', 500)),
    });
    return ok({ decision_id: decisionId });
  }
  if (path[1] === 'parts') {
    const paymentRequestId = uuid({ payment_request_id: path[0] }, 'payment_request_id');
    const b = await form(request);
    const partId = uuid(b, 'part_id');
    const result = await db.recordPaymentPart(actor, {
      partId, paymentRequestId, amountMinor: amount(b, 'amount_minor'), paidOn: day(b, 'paid_on'),
      method: text(b, 'method', 16), reference: reference(b), reason: stated(b, 'reason', () => text(b, 'reason', 500)),
    });
    return ok({ part_id: partId, paid_minor: result.paid_minor, left_minor: result.left_minor, state: result.state });
  }
  if (path[1] === 'proofs') {
    const paymentRequestId = uuid({ payment_request_id: path[0] }, 'payment_request_id');
    const b = await form(request, COPY_BODY_LIMIT);
    const copyId = uuid(b, 'copy_id');
    await db.addPaymentProof(actor, {
      copyId, paymentRequestId, expectedDecisionId: uuid(b, 'expected_decision_id'),
      contentType: text(b, 'content_type', 32), content: copyBytes(b, 'content_base64'),
    });
    return ok({ copy_id: copyId, payment_request_id: paymentRequestId });
  }
  const kind = DECISIONS[path[1]!];
  if (kind === undefined && path[1] !== 'paid') return noSuchRoute;
  const paymentRequestId = uuid({ payment_request_id: path[0] }, 'payment_request_id');
  const b = await form(request);
  const decisionId = uuid(b, 'decision_id');
  if (kind !== undefined) {
    await db.decidePaymentRequest(actor, {
      decisionId, paymentRequestId, kind, repeatChecked: kind === 'request_approved' ? repeatChecked(b) : false,
      reason: text(b, 'reason', 500),
    });
  } else {
    await db.markPaymentRequestPaid(actor, {
      decisionId, paymentRequestId, paidOn: day(b, 'paid_on'), method: text(b, 'method', 16),
      reference: reference(b), reason: text(b, 'reason', 500),
    });
  }
  return ok({ decision_id: decisionId });
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const paymentRequests = endpoint(['GET', 'POST'], shaped(dispatch));
