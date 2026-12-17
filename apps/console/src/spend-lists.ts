/**
 * Expense categories and cost centres: the two lists every payment names (module 21, gap 47,
 * ADR-0066), kept out of .tsx so test/spend-lists.test.ts can read it.
 *
 * EVERY PAYMENT NAMES WHAT IT IS SPENT ON (the owner, 2026-12-17): a payment request raised on
 * an invoice, and every request a recurring payment raises, names one expense category and one
 * cost centre, both active. The console offers only active ones, and asks for both before it
 * sends; whether each is active when it arrives is 0056's to say.
 *
 * THE ACCOUNTANT KEEPS BOTH LISTS (the owner, 2026-12-17): whoever holds write on payment
 * requests adds, renames and retires a category or a cost centre, with no approval of its own.
 * A cost centre sits at a facility, or the organisation's, and names a department only where
 * its facility has one (the owner, 2026-12-17). Its code and its place never change, as 0056's
 * guard holds; a change renames it.
 *
 * Requirements: FIN-009 · PRG-014
 */
import type {
  CostCentreDepartmentRow, CostCentreRow, ExpenseCategoryRow, SetCostCentreInput, SetExpenseCategoryInput,
} from './api.ts';
import type { PaymentRequestRights } from './payment-requests.ts';

/** 0056's code pattern, the same for both lists: upper case letters, digits and hyphens, up to 20. */
export const CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{0,19}$/;
/** 0056's name bound, for both languages. */
export const MAX_NAME = 120;

/** What the person may do: read both lists with the requests; keep them with write, no approval. */
export function spendRights(payments: PaymentRequestRights): { reads: boolean; keeps: boolean } {
  return { reads: payments.sees, keeps: payments.sees && payments.raises };
}

/** A code as typed: trimmed and upper-cased, as 0056 reads it, then held to its pattern. */
export function codeInput(raw: string): { ok: true; value: string } | { ok: false } {
  const v = raw.trim().toUpperCase();
  return CODE_PATTERN.test(v) ? { ok: true, value: v } : { ok: false };
}

/** A name: trimmed, 1 to 120 characters counted by code point, as PostgreSQL counts them. */
export function nameInput(raw: string): { ok: true; value: string } | { ok: false } {
  const v = raw.trim();
  const n = [...v].length;
  return n >= 1 && n <= MAX_NAME ? { ok: true, value: v } : { ok: false };
}

/** A category or cost centre as typed. */
export interface ListDraft {
  readonly code: string;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly reason: string;
}

/** A cost centre adds where it sits: a facility id or '' for the organisation, and a department or ''. */
export interface CostCentreDraft extends ListDraft {
  readonly facilityId: string;
  readonly departmentId: string;
}

export type ListProblem = 'code' | 'name_en' | 'name_ar' | 'department';

/** What cannot be sent, each named; none when the draft is whole. */
export function listProblems(d: ListDraft): ListProblem[] {
  const out: ListProblem[] = [];
  if (!codeInput(d.code).ok) out.push('code');
  if (!nameInput(d.nameEn).ok) out.push('name_en');
  if (!nameInput(d.nameAr).ok) out.push('name_ar');
  return out;
}

/** As listProblems, and a department only at a facility, of that facility. */
export function costCentreProblems(d: CostCentreDraft, departments: readonly CostCentreDepartmentRow[]): ListProblem[] {
  const out = listProblems(d);
  if (d.departmentId !== '') {
    const dept = departments.find((x) => x.department_id === d.departmentId);
    if (d.facilityId === '' || dept === undefined || dept.facility_id !== d.facilityId) out.push('department');
  }
  return out;
}

/** A category's body: against the decision read, null for a new one; a reason left empty is null. */
export function categoryBody(ids: { decision_id: string; expense_category_id: string }, d: ListDraft,
                             expected: string | null): SetExpenseCategoryInput {
  const code = codeInput(d.code);
  const en = nameInput(d.nameEn);
  const ar = nameInput(d.nameAr);
  if (!code.ok || !en.ok || !ar.ok) throw new Error('categoryBody: check listProblems first');
  const reason = d.reason.trim();
  return {
    decision_id: ids.decision_id, expense_category_id: ids.expense_category_id, code: code.value,
    name_en: en.value, name_ar: ar.value, expected_decision_id: expected, reason: reason === '' ? null : reason,
  };
}

/** A cost centre's body: its place stated, null for the organisation and for no department. */
export function costCentreBody(ids: { decision_id: string; cost_centre_id: string }, d: CostCentreDraft,
                               expected: string | null): SetCostCentreInput {
  const code = codeInput(d.code);
  const en = nameInput(d.nameEn);
  const ar = nameInput(d.nameAr);
  if (!code.ok || !en.ok || !ar.ok) throw new Error('costCentreBody: check costCentreProblems first');
  const reason = d.reason.trim();
  return {
    decision_id: ids.decision_id, cost_centre_id: ids.cost_centre_id,
    cost_centre_facility_id: d.facilityId === '' ? null : d.facilityId,
    department_id: d.departmentId === '' ? null : d.departmentId,
    code: code.value, name_en: en.value, name_ar: ar.value, expected_decision_id: expected,
    reason: reason === '' ? null : reason,
  };
}

/** What a payment may name: active ones only, by code. */
export function activeOnly<T extends ExpenseCategoryRow | CostCentreRow>(rows: readonly T[]): T[] {
  return rows.filter((r) => r.status === 'active').sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}

/** The departments a cost centre at a facility may name: that facility's alone. */
export function departmentsOf(departments: readonly CostCentreDepartmentRow[], facilityId: string): CostCentreDepartmentRow[] {
  return facilityId === '' ? [] : departments.filter((d) => d.facility_id === facilityId);
}

/** Both chosen, or the payment is not sent. */
export function spendChosen(expenseCategoryId: string, costCentreId: string): boolean {
  return expenseCategoryId !== '' && costCentreId !== '';
}
