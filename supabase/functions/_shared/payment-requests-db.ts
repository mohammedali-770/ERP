/**
 * What the payment-requests function asks the database: 0051's three write routes and three
 * reads, one method each (module 21, ADR-0061).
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

export interface PaymentRequestsDb {
  paymentRequests(actor: string, query: PaymentRequestQuery): Promise<readonly PaymentRequestRow[]>;
  getPaymentRequest(actor: string, paymentRequestId: string): Promise<Record<string, unknown>>;
  supplierInvoicesToPay(actor: string): Promise<readonly InvoiceToPayRow[]>;
  raisePaymentRequest(actor: string, input: RaisePaymentRequest): Promise<void>;
  decidePaymentRequest(actor: string, input: DecidePaymentRequest): Promise<void>;
  markPaymentRequestPaid(actor: string, input: MarkPaymentRequestPaid): Promise<void>;
}
