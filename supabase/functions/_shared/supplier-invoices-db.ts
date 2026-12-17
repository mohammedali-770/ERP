/**
 * What the supplier-invoices function asks the database: 0050's two write routes and four
 * reads, one method each (module 21, ADR-0060).
 *
 * As ./cash-purchases-db.ts: every method takes the actor FIRST and as its own argument, never
 * inside an input object. The only caller is ./supplier-invoices.ts, which passes
 * `session.personId` there and nothing else (ADR-0025). The decision time is not a parameter:
 * the driver passes the database's now().
 *
 * FINANCE IS ORGANISATION-WIDE (ADR-0060 F4): no method takes a facility.
 *
 * A QUANTITY IS DECIMAL TEXT, A DAY IS 'YYYY-MM-DD' TEXT, A SEQ IS DECIMAL TEXT, and AN AMOUNT
 * IS A WHOLE NUMBER OF HALALAS (F1): never a float, never a Date.
 */

/** One line of an invoice as sent: the order line it bills, a quantity of its pack, the supplier's price. */
export interface SupplierInvoiceLine {
  readonly line_no: number;
  /** Decimal text. */
  readonly quantity: string;
  /** Whole halalas per pack, before VAT. */
  readonly price_minor: number;
}

/** One invoice as erp.supplier_invoices() lists it, newest first. */
export interface SupplierInvoiceRow {
  readonly supplier_invoice_id: string;
  /** Decimal text: the page cursor. */
  readonly seq: string;
  readonly number: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  /** Null for an invoice that stands on a contractor's bill (0108, ADR-0116). */
  readonly purchase_order_id: string | null;
  readonly purchase_order_number: string | null;
  readonly facility_id: string;
  /** 'YYYY-MM-DD'. */
  readonly invoice_date: string;
  readonly due_date: string;
  readonly currency: string;
  readonly subtotal_minor: number;
  readonly vat_minor: number;
  readonly total_minor: number;
  /** Whether its three-way check found any difference. */
  readonly differs: boolean;
  readonly state: 'matched' | 'pending' | 'approved' | 'rejected' | 'voided';
  readonly recorded_by: string;
  readonly recorded_at: string;
  /** The contractor's bill, and its job, where it stands on one instead of an order (0108). */
  readonly maintenance_contractor_bill_id: string | null;
  readonly maintenance_job_id: string | null;
  readonly maintenance_job_title: string | null;
}

/** An order with something received that standing invoices have not billed. */
export interface OrderToInvoiceRow {
  readonly purchase_order_id: string;
  readonly number: string;
  readonly facility_id: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly state: string;
  /** 'YYYY-MM-DD'. */
  readonly business_date: string;
  readonly vat_rate_bp: number;
  readonly total_minor: number;
  readonly lines_to_bill: number;
}

export interface SupplierInvoiceQuery {
  readonly state: string | null;
  readonly supplierId: string | null;
  /** Decimal text, or null for the newest page. */
  readonly beforeSeq: string | null;
  readonly limit: number;
}

export interface RecordSupplierInvoice {
  readonly decisionId: string;
  readonly supplierInvoiceId: string;
  readonly purchaseOrderId: string;
  readonly number: string;
  /** 'YYYY-MM-DD'. */
  readonly invoiceDate: string;
  /** 'YYYY-MM-DD', or null for the supplier's payment terms after the invoice date. */
  readonly dueDate: string | null;
  readonly vatMinor: number;
  readonly totalMinor: number;
  readonly lines: readonly SupplierInvoiceLine[];
  readonly reason: string;
}

export interface DecideSupplierInvoice {
  readonly decisionId: string;
  /** Named in the path. */
  readonly supplierInvoiceId: string;
  readonly kind: 'invoice_approved' | 'invoice_rejected' | 'invoice_voided';
  readonly reason: string;
}

export interface SupplierInvoicesDb {
  supplierInvoices(actor: string, query: SupplierInvoiceQuery): Promise<readonly SupplierInvoiceRow[]>;
  getSupplierInvoice(actor: string, supplierInvoiceId: string): Promise<Record<string, unknown>>;
  purchaseOrdersToInvoice(actor: string, supplierId: string | null): Promise<readonly OrderToInvoiceRow[]>;
  purchaseOrderForInvoice(actor: string, purchaseOrderId: string): Promise<Record<string, unknown>>;
  recordSupplierInvoice(actor: string, input: RecordSupplierInvoice): Promise<void>;
  decideSupplierInvoice(actor: string, input: DecideSupplierInvoice): Promise<void>;
}
