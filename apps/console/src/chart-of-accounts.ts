/**
 * The chart of accounts (0313, ADR-0313): the Spicy Meal ERP's standard chart, kept as the books'
 * first step.
 *
 * THIS IS NOT A CONTROL. erp.set_gl_account() and erp.switch_gl_account() ask write on
 * finance.ledger, check the code, the group against the type and the stamp, and keep the accounts
 * the books post to (a system account) on and in their group. This file only offers what those
 * will take, builds what is sent, and sorts what is shown.
 */
import type { GlAccountRow } from './api.ts';
import { holds, stateOf, type Viewer } from './navigation.ts';

export const LEDGER = 'finance.ledger';

export const ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'income', 'cost', 'expense'] as const;
export type AccountType = typeof ACCOUNT_TYPES[number];

/** 0313's gl_account_group_fits_its_type: the statement groups each type may sit in. */
export const GROUPS_OF: Readonly<Record<AccountType, readonly string[]>> = {
  asset: ['cash', 'receivable', 'inventory', 'other_current_asset', 'fixed_asset', 'accumulated_depreciation', 'other_asset'],
  liability: ['payable', 'tax', 'other_current_liability', 'long_term_liability'],
  equity: ['capital', 'reserves', 'retained', 'owner', 'opening'],
  income: ['sales', 'other_income'],
  cost: ['cost_of_sales'],
  expense: ['operating', 'depreciation', 'finance', 'zakat'],
};

/** 0313's code pattern: 3 to 6 digits, not starting with 0. */
export const CODE_PATTERN = /^[1-9][0-9]{2,5}$/;
/** 0313's name and reason bounds. */
export const MAX_ACCOUNT_NAME = 120;
export const MAX_ACCOUNT_REASON = 500;

export interface LedgerRights {
  /** Reads the chart: read, organisation-wide, where the capability is not hidden. */
  readonly reads: boolean;
  /** Adds, changes and switches accounts: write, where the capability admits new work, outside a preview. */
  readonly sets: boolean;
}

export function ledgerRights(facilityId: string | null, viewer: Viewer): LedgerRights {
  const state = stateOf(viewer, LEDGER);
  const shown = facilityId === null && state !== 'hidden';
  const open = shown && !viewer.preview && (state === 'enabled' || state === 'pilot');
  return { reads: shown && holds(viewer, LEDGER, 'read'), sets: open && holds(viewer, LEDGER, 'write') };
}

/** A code: only its digits, trimmed, and 0313's pattern; null when it does not fit. */
export function codeInput(raw: string): string | null {
  const c = raw.trim();
  return CODE_PATTERN.test(c) ? c : null;
}

/** A name: trimmed, 1 to 120 characters counted as PostgreSQL counts them; null when it does not fit. */
export function nameInput(raw: string): string | null {
  const n = raw.trim();
  const len = [...n].length;
  return len >= 1 && len <= MAX_ACCOUNT_NAME ? n : null;
}

/** The type an account's code starts with in the standard chart, as a hint for a new one. */
export function typeOfCode(code: string): AccountType | null {
  switch (code.trim()[0]) {
    case '1': return 'asset';
    case '2': return 'liability';
    case '3': return 'equity';
    case '4': return 'income';
    case '5': return 'cost';
    case '6': case '7': case '8': case '9': return 'expense';
    default: return null;
  }
}

/** A set: the account is the path; everything else is stated, the stamp read or null for a new one. */
export function setAccountBody(ids: { decision_id: string }, f: {
  code: string; account_type: AccountType; statement_group: string; name_en: string; name_ar: string;
  expected_decision_id: string | null; reason: string;
}) {
  return {
    decision_id: ids.decision_id, code: f.code, account_type: f.account_type, statement_group: f.statement_group,
    name_en: f.name_en, name_ar: f.name_ar, expected_decision_id: f.expected_decision_id,
    reason: f.reason.trim() === '' ? null : f.reason.trim(),
  };
}

/** A switch: off says why; on may. The stamp is always the one read. */
export function switchAccountBody(ids: { decision_id: string }, active: boolean, expectedDecisionId: string, reason: string) {
  return { decision_id: ids.decision_id, active, expected_decision_id: expectedDecisionId,
           reason: reason.trim() === '' ? null : reason.trim() };
}

/** A system account — one the books post to — keeps its group and is never switched off. */
export function isSystem(row: Pick<GlAccountRow, 'sys_key'>): boolean {
  return row.sys_key !== null;
}

/** Offered a switch off only where 0313 would take it: an active account the books do not post to. */
export function maySwitchOff(row: GlAccountRow, rights: LedgerRights): boolean {
  return rights.sets && row.active && !isSystem(row);
}

/** The chart by type, in the standard chart's order, each by code; a filter matches code or either name. */
export function chartByType(rows: readonly GlAccountRow[], filter: string, showOff: boolean):
    ReadonlyArray<{ type: AccountType; rows: readonly GlAccountRow[] }> {
  const q = filter.trim().toLowerCase();
  const kept = rows.filter((r) => (showOff || r.active)
    && (q === '' || r.code.startsWith(q) || r.name_en.toLowerCase().includes(q) || r.name_ar.includes(q)));
  return ACCOUNT_TYPES.map((type) => ({
    type,
    rows: kept.filter((r) => r.account_type === type).sort((a, b) => Number(a.code) - Number(b.code)),
  })).filter((g) => g.rows.length > 0);
}

/**
 * Whether what was read holds the lost decision: the account now stands on it, or, for a new
 * account, an account of the id it was added under exists, even one someone changed since.
 */
export function accountHolds(seen: unknown, decisionId: string, newAccountId: string | null = null): boolean {
  const rows = seen as readonly GlAccountRow[] | null;
  return rows !== null && rows.some((r) => r.as_of_decision_id === decisionId
    || (newAccountId !== null && r.gl_account_id === newAccountId));
}
