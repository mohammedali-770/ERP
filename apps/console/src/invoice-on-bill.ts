/**
 * A supplier invoice that stands on a contractor's bill (0108, ADR-0116; owner answer Q7): the
 * supervisor recorded the bill on the maintenance job, and the accountant records it here as a
 * supplier invoice, from which a payment request is raised as for any invoice.
 *
 * The bill decides the supplier, the number and the day; none is sent. The accountant types the
 * VAT rate, the VAT and the total as the paper prints them. 0108 checks the VAT against the
 * subtotal (the total less the VAT) at the rate typed, and the total against the bill's amount:
 * matched where neither differs, pending otherwise. The preview shows the same check, in BigInt,
 * before sending.
 *
 * Finance is organisation-wide (ADR-0060 F4): nothing here names a facility.
 */
import type { RecordInvoiceOnBillInput } from './api.ts';
import { expectedVat } from './supplier-invoices.ts';

/** What 0108 will find, worked out as it works it out. */
export interface BillInvoicePreview {
  readonly subtotal: bigint;
  readonly expectedVat: bigint;
  /** The VAT printed is not the subtotal at the rate typed. */
  readonly vatDiffers: boolean;
  /** The total printed is not the bill's amount. */
  readonly billDiffers: boolean;
  /** The total is less than its VAT: 0108 refuses it (supplier_invoice_subtotal_is_minor_units). */
  readonly impossible: boolean;
}

export function previewOnBill(billAmountMinor: number, vatRateBp: number, vatMinor: number, totalMinor: number): BillInvoicePreview {
  const subtotal = BigInt(totalMinor) - BigInt(vatMinor);
  if (subtotal < 0n) return { subtotal, expectedVat: 0n, vatDiffers: true, billDiffers: true, impossible: true };
  const expected = expectedVat(subtotal, vatRateBp);
  return {
    subtotal,
    expectedVat: expected,
    vatDiffers: BigInt(vatMinor) !== expected,
    billDiffers: totalMinor !== billAmountMinor,
    impossible: false,
  };
}

/** The request as sent: a due day left empty is null, for the contractor's terms; the reason trimmed. */
export function onBillBody(ids: { decision_id: string; supplier_invoice_id: string }, f: {
  dueDate: string;
  vatRateBp: number;
  vatMinor: number;
  totalMinor: number;
  reason: string;
}): RecordInvoiceOnBillInput {
  const due = f.dueDate.trim();
  return {
    decision_id: ids.decision_id,
    supplier_invoice_id: ids.supplier_invoice_id,
    due_date: due === '' ? null : due,
    vat_rate_bp: f.vatRateBp,
    vat_minor: f.vatMinor,
    total_minor: f.totalMinor,
    reason: f.reason.trim(),
  };
}

/** 0108's refusals, each worded in both languages (rule_si_bill_*). */
export const ON_BILL_REFUSALS = [
  'supplier_invoice_bill_once', 'supplier_invoice_bill_is_voided', 'maintenance_bill_is_invoiced',
] as const;
