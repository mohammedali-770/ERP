/**
 * What the payment-requests function asks the database: 0051's three write routes and three
 * reads, and 0052's two write routes and two reads over payment changes, one method each
 * (module 21, ADR-0061, ADR-0062).
 *
 * As ./supplier-invoices-db.ts: every method takes the actor FIRST and as its own argument,
 * never inside an input object. The only caller is ./payment-requests.ts, which passes
 * `session.personId` there and nothing else (ADR-0025). The decision time is not a parameter:
 * the driver passes the database's now().
 *
 * FINANCE IS ORGANISATION-WIDE (ADR-0060 F4): no method takes a facility. NOTHING IS PAID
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
  readonly supplier_invoice_id: string;
  readonly invoice_number: string;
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
  readonly supplier_invoice_id: string;
  readonly invoice_number: string;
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

export interface PaymentRequestsDb {
  paymentRequests(actor: string, query: PaymentRequestQuery): Promise<readonly PaymentRequestRow[]>;
  getPaymentRequest(actor: string, paymentRequestId: string): Promise<Record<string, unknown>>;
  supplierInvoicesToPay(actor: string): Promise<readonly InvoiceToPayRow[]>;
  raisePaymentRequest(actor: string, input: RaisePaymentRequest): Promise<void>;
  decidePaymentRequest(actor: string, input: DecidePaymentRequest): Promise<void>;
  markPaymentRequestPaid(actor: string, input: MarkPaymentRequestPaid): Promise<void>;
  paymentChanges(actor: string, query: PaymentChangeQuery): Promise<readonly PaymentChangeRow[]>;
  getPaymentChange(actor: string, paymentChangeId: string): Promise<Record<string, unknown>>;
  requestPaymentChange(actor: string, input: RequestPaymentChange): Promise<void>;
  decidePaymentChange(actor: string, input: DecidePaymentChange): Promise<void>;
  supplierStatements(actor: string, query: SupplierStatementQuery): Promise<readonly SupplierStatementRow[]>;
  getSupplierStatement(actor: string, supplierStatementId: string): Promise<Record<string, unknown>>;
  recordSupplierStatement(actor: string, input: RecordSupplierStatement): Promise<void>;
}
