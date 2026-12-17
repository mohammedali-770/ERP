/**
 * An invoice's scanned copies and a payment's proofs (0057, ADR-0066's documents addendum; the
 * owner's answer of 2026-12-17): a photo or a PDF, up to three each, kept for good. Plain
 * TypeScript so test/payables-documents.test.ts reads every branch.
 *
 * A file is read and checked as a license's copy is (maintenance.ts, 0105): the same types by
 * their first bytes, the same 2 MiB, a photo drawn again before sending.
 *
 * Requirements: FIN-009 · PRG-014
 */
import type { AddPaymentProofInput, AddSupplierInvoiceCopyInput, PayablesDocumentRow } from './api.ts';
import type { PreparedCopy } from './maintenance.ts';

/** 0057's count per invoice and per payment, which the test reads from the migration. */
export const DOCUMENTS_PER_RECORD = 3;

/** States in which 0057 refuses an invoice a copy. */
const INVOICE_CLOSED = ['rejected', 'voided'];

/** A copy is offered to whoever records invoices, on one that stands, with fewer than three. */
export function invoiceCopyAdmitted(records: boolean, state: string, copies: readonly PayablesDocumentRow[]): boolean {
  return records && !INVOICE_CLOSED.includes(state) && copies.length < DOCUMENTS_PER_RECORD;
}

/** A proof is offered to whoever marks payments paid, only while paid, with fewer than three on this payment. */
export function proofAdmitted(raises: boolean, state: string, proofs: readonly PayablesDocumentRow[]): boolean {
  return raises && state === 'paid' && proofs.filter((p) => p.current === true).length < DOCUMENTS_PER_RECORD;
}

/** An invoice copy's request: its id is the form's; the invoice is the path. */
export function invoiceCopyBody(ids: { copy_id: string }, copy: Extract<PreparedCopy, { ok: true }>): AddSupplierInvoiceCopyInput {
  return { copy_id: ids.copy_id, content_type: copy.contentType, content_base64: copy.base64 };
}

/** A proof's request: its id is the form's, its stamp the paid decision the page read. */
export function proofBody(ids: { copy_id: string }, expected: string, copy: Extract<PreparedCopy, { ok: true }>): AddPaymentProofInput {
  return { copy_id: ids.copy_id, expected_decision_id: expected, content_type: copy.contentType, content_base64: copy.base64 };
}

/** Whether the documents read after a lost answer hold the one in doubt: each is known by its own id. */
export function holdsDocument(seen: unknown, copyId: string): boolean {
  return ((seen as readonly PayablesDocumentRow[] | null) ?? []).some((d) => d.copy_id === copyId);
}
