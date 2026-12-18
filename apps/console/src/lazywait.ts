/**
 * The Lazywait screens' logic (ADR-0120, console step), kept out of .tsx so
 * test/lazywait.test.ts can read it.
 *
 * EVERYTHING IS ORGANISATION-WIDE, as till sales are (ADR-0039 §6): 0120 asks every right with
 * no facility, so the screens send none.
 *
 * THE ADMINISTRATOR CONNECTS (L4). The console makes a PKCE pair and a state, keeps them in the
 * tab's sessionStorage, and sends the administrator to Lazywait's sign-in. Lazywait sends the
 * tab back to this page with a code; the console checks the state is the one it kept, sends
 * the code and the verifier to the edge once, and forgets both. The tokens are the edge's alone:
 * no token ever reaches the browser.
 *
 * THE ACCOUNTANT MATCHES EACH LAZYWAIT BRANCH ONCE (L3): suggested by its English or Arabic name,
 * compared without case, among the brand's branches; confirmed by the person, or left out on
 * purpose. Each decision states the one it read, null for a branch never decided.
 *
 * THE ITEM KEEPER CONFIRMS EACH RAW MATERIAL ONCE (ADR-0141 R1): added as a new item with its
 * unit and a pack, linked to an item the brand has, or skipped; a review is reopened to change
 * it. Each review states the one it read, null where none was made.
 *
 * Requirements: POS-P01 · INV-002 · INV-005 · PRG-014 · ADR-0120 · ADR-0141
 */
import type {
  Failure, LazywaitBranchesAnswer, LazywaitDecidedRow, LazywaitLiveBranch, LazywaitRawMaterialRow, LazywaitStatusRow,
  ReviewRawMaterialInput, SetLazywaitBranchInput, ViewerFacility, ViewerUnit,
} from './api.ts';
import type { Key, Lang } from './i18n.ts';
import { t } from './i18n.ts';
import type { NavItem, Viewer } from './navigation.ts';

/** The capability (0120): read and written by the administrator alone (L4). */
export const LAZYWAIT = 'sales.lazywait';

// --- rights --------------------------------------------------------------------

export interface LazywaitRights {
  /** Holds read on the connection (the menu shows the entry), wherever the person works. */
  readonly holds: boolean;
  /** Reads the connection: organisation-wide only, as 0120 asks. */
  readonly sees: boolean;
  /** Connects and disconnects: write too. */
  readonly connects: boolean;
}

export const NO_LAZYWAIT_RIGHTS: LazywaitRights = { holds: false, sees: false, connects: false };

export function lazywaitRights(facilityId: string | null, viewer: Viewer, entry: NavItem,
                               visible: (i: NavItem, v: Viewer) => boolean,
                               writable: (i: NavItem, v: Viewer) => boolean): LazywaitRights {
  const holds = visible(entry, viewer);
  const sees = holds && facilityId === null;
  return { holds, sees, connects: sees && writable(entry, viewer) };
}

// --- the sign-in -----------------------------------------------------------------

/** What the tab keeps while the administrator is at Lazywait's sign-in. Never a token. */
export interface PendingConnect {
  readonly state: string;
  readonly verifier: string;
  readonly client_id: string;
  readonly brand_id: string;
  readonly decision_id: string;
  readonly redirect_uri: string;
}

/** The sessionStorage key a pending sign-in is kept under. */
export const PENDING_KEY = 'erp.lazywait.pending';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A PKCE verifier (43 characters from 32 random bytes), its S256 challenge, and a state. */
export async function newPkce(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): Promise<{
  verifier: string; challenge: string; state: string;
}> {
  const verifier = base64url(random(32));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return { verifier, challenge: base64url(digest), state: base64url(random(16)) };
}

/**
 * Where Lazywait sends the tab back: this console's own page, without its hash or query, which
 * the edge admits only for an origin it already serves.
 */
export function redirectUriOf(location: { origin: string; pathname: string }): string {
  return `${location.origin}${location.pathname}`;
}

export function savePending(storage: StorageLike, pending: PendingConnect): void {
  storage.setItem(PENDING_KEY, JSON.stringify(pending));
}

function readPending(storage: StorageLike): PendingConnect | null {
  const raw = storage.getItem(PENDING_KEY);
  if (raw === null) return null;
  try {
    const p = JSON.parse(raw) as Record<string, unknown>;
    const keys = ['state', 'verifier', 'client_id', 'brand_id', 'decision_id', 'redirect_uri'] as const;
    return keys.every((k) => typeof p[k] === 'string' && p[k] !== '') ? (p as unknown as PendingConnect) : null;
  } catch {
    return null;
  }
}

/**
 * Where the console opens when the tab comes back from Lazywait's sign-in: the Lazywait page,
 * where the return is read, when this tab started one; otherwise wherever the hash says. It
 * takes nothing: the page reads the return once, itself.
 */
export function signInReturnHash(search: string, storage: StorageLike | null): string | null {
  const q = new URLSearchParams(search);
  if (storage === null || q.get('state') === null || (q.get('code') === null && q.get('error') === null)) return null;
  return storage.getItem(PENDING_KEY) === null ? null : '#lazywait';
}

export type SignInReturn =
  | { readonly kind: 'code'; readonly code: string; readonly pending: PendingConnect }
  | { readonly kind: 'problem'; readonly problem: 'state' | 'denied' };

/**
 * What the tab came back from Lazywait with, read once: the pending sign-in is forgotten
 * whatever it says, so a code is never sent twice and a stale one is never reused. Null when
 * the address holds no answer from a sign-in at all.
 */
export function takeSignInReturn(search: string, storage: StorageLike): SignInReturn | null {
  const q = new URLSearchParams(search);
  const code = q.get('code');
  const error = q.get('error');
  const state = q.get('state');
  if (state === null || (code === null && error === null)) return null;
  const pending = readPending(storage);
  storage.removeItem(PENDING_KEY);
  if (pending === null || pending.state !== state) return { kind: 'problem', problem: 'state' };
  if (code === null || code === '' || code.length > 512) return { kind: 'problem', problem: 'denied' };
  return { kind: 'code', code, pending };
}

// --- branches ------------------------------------------------------------------

/** One Lazywait branch on the page: Lazywait's own name for it, beside what was decided. */
export interface BranchRow {
  readonly lazywait_branch_id: string;
  readonly name_en: string;
  readonly name_ar: string | null;
  /** Still in Lazywait's list now. */
  readonly live: boolean;
  readonly decided: LazywaitDecidedRow | null;
}

/** Lazywait's list beside the decisions, Lazywait's order first, then any it no longer lists. */
export function branchRows(answer: LazywaitBranchesAnswer): BranchRow[] {
  const decided = new Map(answer.decided.map((d) => [d.lazywait_branch_id, d]));
  const rows: BranchRow[] = answer.lazywait.map((b: LazywaitLiveBranch) => ({
    lazywait_branch_id: b.lazywait_branch_id, name_en: b.name_en, name_ar: b.name_ar, live: true,
    decided: decided.get(b.lazywait_branch_id) ?? null,
  }));
  const seen = new Set(rows.map((r) => r.lazywait_branch_id));
  for (const d of answer.decided) {
    if (!seen.has(d.lazywait_branch_id)) {
      rows.push({ lazywait_branch_id: d.lazywait_branch_id, name_en: d.name_en, name_ar: d.name_ar, live: false, decided: d });
    }
  }
  return rows;
}

/** The brand's open branches a Lazywait branch may be matched to. */
export function brandBranches(facilities: readonly ViewerFacility[], brandId: string): ViewerFacility[] {
  return facilities.filter((f) => f.facility_type === 'branch' && f.brand_id === brandId);
}

const fold = (s: string) => s.trim().toLowerCase();

/**
 * The branch of ours a Lazywait branch is suggested as (L3): the one branch of the brand whose
 * English or Arabic name is its English or Arabic name, compared without case. None when no
 * branch or more than one has it: then the person chooses.
 */
export function suggestBranch(row: { name_en: string; name_ar: string | null }, branches: readonly ViewerFacility[]): string | null {
  const names = [row.name_en, row.name_ar ?? ''].map(fold).filter((n) => n !== '');
  const found = branches.filter((b) => [b.name_en, b.name_ar].map(fold).some((n) => n !== '' && names.includes(n)));
  return found.length === 1 ? found[0]!.facility_id : null;
}

/** The choice on a branch's form: a branch of ours, or left out on purpose. */
export type BranchChoice = { readonly kind: 'branch'; readonly facilityId: string } | { readonly kind: 'left_out' };

/** The request 0120 takes: built once, at Save, against the decision the form read (null for none). */
export function branchBody(ids: { decision_id: string }, brandId: string, row: BranchRow, choice: BranchChoice): SetLazywaitBranchInput {
  return {
    decision_id: ids.decision_id,
    brand_id: brandId,
    name_en: row.name_en,
    name_ar: row.name_ar,
    facility_id: choice.kind === 'branch' ? choice.facilityId : null,
    expected_decision_id: row.decided?.as_of_decision_id ?? null,
  };
}

/** Whether a lost decision is recorded: the branches read again name it as some branch's latest. */
export function holdsBranchDecision(seen: unknown, decisionId: string): boolean {
  const a = seen as LazywaitBranchesAnswer | null;
  return a !== null && Array.isArray(a?.decided) && a.decided.some((d) => d.as_of_decision_id === decisionId);
}

/** Whether a lost connection or disconnection is recorded: the status read again names it. */
export function holdsConnection(seen: unknown, decisionId: string): boolean {
  return Array.isArray(seen) && (seen as LazywaitStatusRow[]).some((r) => r.as_of_decision_id === decisionId);
}

// --- words ---------------------------------------------------------------------

const REASON_KEY: Readonly<Record<string, Key>> = {
  signed_out: 'lw_reason_signed_out',
  lazywait_unreachable: 'lw_reason_unreachable',
  lazywait_refused: 'lw_reason_refused',
  lazywait_answer_unreadable: 'lw_reason_unreadable',
  too_many_items: 'lw_reason_too_many_items',
  refused_by_import: 'lw_reason_refused_by_import',
};

/** Every reason 0120 records for a failed pull, and the edge for Lazywait failing, worded. */
export const PULL_REASONS: readonly string[] = Object.keys(REASON_KEY);

export function reasonText(lang: Lang, reason: string | null): string {
  if (reason === null) return '';
  const key = REASON_KEY[reason];
  return key === undefined ? reason : t(lang, key);
}

/** Lazywait failing behind the edge (502 lazywait_failed), in the reader's language; null for any other failure. */
export function lazywaitFailureText(lang: Lang, f: Failure): string | null {
  if (f.status !== 'lazywait_failed') return null;
  return t(lang, 'lw_failed', { reason: reasonText(lang, f.detail) });
}

const OUTCOME_KEY: Readonly<Record<string, Key>> = {
  imported: 'lw_outcome_imported',
  nothing_sold: 'lw_outcome_nothing_sold',
  nothing_matched: 'lw_outcome_nothing_matched',
  failed: 'lw_outcome_failed',
};

/** Every outcome 0120 records, worded. */
export const PULL_OUTCOMES: readonly string[] = Object.keys(OUTCOME_KEY);

export function outcomeText(lang: Lang, outcome: string): string {
  const key = OUTCOME_KEY[outcome];
  return key === undefined ? outcome : t(lang, key);
}

// --- staff (0160, ADR-0121) ---------------------------------------------------------

const STAFF_REASON_KEY: Readonly<Record<string, Key>> = {
  signed_out: 'lw_reason_signed_out',
  lazywait_unreachable: 'lw_reason_unreachable',
  lazywait_refused: 'lw_reason_refused',
  lazywait_answer_unreadable: 'lw_reason_unreadable',
  too_many_staff: 'lw_staff_reason_too_many_staff',
  too_many_leavers: 'lw_staff_reason_too_many_leavers',
  refused_by_identity: 'lw_staff_reason_refused_by_identity',
  employee_number_unreadable: 'lw_staff_reason_number_unreadable',
  employee_number_taken: 'lw_staff_reason_number_taken',
  name_missing: 'lw_staff_reason_name_missing',
  keeps_a_protected_role: 'lw_staff_reason_protected_role',
  // 0360: the ERP gives the next number in its Lazywait range where Lazywait gives none usable.
  employee_number_given: 'lw_staff_reason_number_given',
  employee_numbers_used_up: 'lw_staff_reason_numbers_used_up',
};

/** Every reason 0160 and 0360 record, for a night or a line, worded. */
export const STAFF_REASONS: readonly string[] = Object.keys(STAFF_REASON_KEY);

export function staffReasonText(lang: Lang, reason: string | null): string {
  if (reason === null) return '';
  const key = STAFF_REASON_KEY[reason];
  return key === undefined ? reason : t(lang, key);
}

const STAFF_OUTCOME_KEY: Readonly<Record<string, Key>> = {
  synced: 'lw_staff_outcome_synced',
  failed: 'lw_outcome_failed',
  added: 'lw_staff_outcome_added',
  linked: 'lw_staff_outcome_linked',
  switched_off: 'lw_staff_outcome_switched_off',
  switched_on: 'lw_staff_outcome_switched_on',
  skipped: 'lw_staff_outcome_skipped',
};

/** Every outcome 0160 records, for a night or a line, worded. */
export const STAFF_OUTCOMES: readonly string[] = Object.keys(STAFF_OUTCOME_KEY);

export function staffOutcomeText(lang: Lang, outcome: string): string {
  const key = STAFF_OUTCOME_KEY[outcome];
  return key === undefined ? outcome : t(lang, key);
}

// --- suppliers (0200, ADR-0140) -----------------------------------------------------

const SUPPLIER_REASON_KEY: Readonly<Record<string, Key>> = {
  signed_out: 'lw_reason_signed_out',
  lazywait_unreachable: 'lw_reason_unreachable',
  lazywait_refused: 'lw_reason_refused',
  lazywait_answer_unreadable: 'lw_reason_unreadable',
  too_many_suppliers: 'lw_sup_reason_too_many_suppliers',
  too_many_leavers: 'lw_sup_reason_too_many_leavers',
  refused_by_suppliers: 'lw_sup_reason_refused_by_suppliers',
  name_missing: 'lw_sup_reason_name_missing',
  name_taken: 'lw_sup_reason_name_taken',
  payment_terms_assumed: 'lw_sup_reason_terms_assumed',
};

/** Every reason 0200 records, for a night or a line, worded. */
export const SUPPLIER_REASONS: readonly string[] = Object.keys(SUPPLIER_REASON_KEY);

export function supplierReasonText(lang: Lang, reason: string | null): string {
  if (reason === null) return '';
  const key = SUPPLIER_REASON_KEY[reason];
  return key === undefined ? reason : t(lang, key);
}

const SUPPLIER_OUTCOME_KEY: Readonly<Record<string, Key>> = {
  synced: 'lw_staff_outcome_synced',
  failed: 'lw_outcome_failed',
  added: 'lw_staff_outcome_added',
  linked: 'lw_sup_outcome_linked',
  retired: 'lw_sup_outcome_retired',
  reinstated: 'lw_sup_outcome_reinstated',
  skipped: 'lw_staff_outcome_skipped',
};

/** Every outcome 0200 records, for a night or a line, worded. */
export const SUPPLIER_OUTCOMES: readonly string[] = Object.keys(SUPPLIER_OUTCOME_KEY);

export function supplierOutcomeText(lang: Lang, outcome: string): string {
  const key = SUPPLIER_OUTCOME_KEY[outcome];
  return key === undefined ? outcome : t(lang, key);
}

// --- raw materials (0210, ADR-0141) -------------------------------------------------

/** The kinds a raw material may be added as (0210's lazywait_raw_material_kind_is_a_material). */
export const RAW_MATERIAL_KINDS = ['raw_ingredient', 'packaging', 'cleaning_supply', 'operating_supply'] as const;

/** 0012's item code pattern (item_code_is_canonical), as erp.normalise_item_code() leaves a code. */
export const ITEM_CODE = /^[A-Z0-9][A-Z0-9._-]{0,23}$/;

/** A pack's size: more than nothing, up to six decimal places, as erp.item_unit.factor holds, and the edge's FACTOR. */
export const PACK_FACTOR = /^\d{1,12}(\.\d{1,6})?$/;

/**
 * A code to start from: 'RM-' and the English name's letters and digits, upper-cased, others as
 * '-', within 24 characters. The keeper changes it as they like; 0012 checks it is free.
 */
export function suggestItemCode(row: LazywaitRawMaterialRow): string {
  const from = (row.name_en ?? row.lazywait_raw_material_id).toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `RM-${from}`.slice(0, 24).replace(/-+$/, '');
}

/**
 * The storage unit Lazywait's unit name reads as, by key, symbol or name in either language,
 * without case; '' where none does, so the keeper chooses.
 */
export function suggestBaseUnit(unitName: string | null, units: readonly ViewerUnit[]): string {
  if (unitName === null) return '';
  const n = unitName.trim().toLowerCase();
  const u = units.find((x) => [x.unit_key, x.symbol_en, x.symbol_ar, x.name_en, x.name_ar].some((v) => v.toLowerCase() === n));
  return u?.unit_key ?? '';
}

/** What the keeper chose for one raw material. */
export type RawMaterialChoice =
  | { readonly kind: 'skip' }
  | { readonly kind: 'reopen' }
  | { readonly kind: 'link'; readonly itemId: string }
  | {
      readonly kind: 'add'; readonly itemId: string; readonly code: string; readonly itemKind: string;
      readonly baseUnitKey: string; readonly nameEn: string; readonly nameAr: string;
      readonly packUnitKey: string; readonly packFactor: string;
    };

/**
 * Why an addition cannot be sent as typed, or null. A pack is chosen with its size or not at all,
 * and is not the storage unit; whether its size fits is 0012's to say.
 */
export function addProblem(c: Extract<RawMaterialChoice, { kind: 'add' }>): Key | null {
  if (!ITEM_CODE.test(c.code.trim().toUpperCase())) return 'rule_code_canonical';
  if (!(RAW_MATERIAL_KINDS as readonly string[]).includes(c.itemKind)) return 'lw_rm_choose_kind';
  if (c.baseUnitKey === '') return 'lw_rm_choose_unit';
  if (c.nameEn.trim() === '' || c.nameAr.trim() === '' || c.nameEn.trim().length > 120 || c.nameAr.trim().length > 120) {
    return 'lw_rm_names';
  }
  if ((c.packUnitKey === '') !== (c.packFactor.trim() === '')) return 'lw_rm_pack_whole';
  if (c.packUnitKey !== '' && (c.packUnitKey === c.baseUnitKey || !PACK_FACTOR.test(c.packFactor.trim())
      || !/[1-9]/.test(c.packFactor))) return 'lw_rm_pack_bad';
  return null;
}

/** The review as sent: the stamp the list read, and only what the choice names. */
export function reviewBody(ids: { decision_id: string }, brandId: string, row: LazywaitRawMaterialRow,
                           choice: RawMaterialChoice, reason: string): ReviewRawMaterialInput {
  const base = {
    decision_id: ids.decision_id, brand_id: brandId, expected_decision_id: row.decision_id,
    reason: reason.trim() === '' ? null : reason.trim(),
  };
  switch (choice.kind) {
    case 'skip': return { ...base, outcome: 'skipped' };
    case 'reopen': return { ...base, outcome: 'reopened' };
    case 'link': return { ...base, outcome: 'linked', item_id: choice.itemId };
    case 'add': return {
      ...base, outcome: 'added', item_id: choice.itemId, code: choice.code.trim().toUpperCase(), item_kind: choice.itemKind,
      base_unit_key: choice.baseUnitKey, name_en: choice.nameEn.trim(), name_ar: choice.nameAr.trim(),
      pack_unit_key: choice.packUnitKey === '' ? null : choice.packUnitKey,
      pack_factor: choice.packUnitKey === '' ? null : choice.packFactor.trim(),
    };
  }
}

/** Whether a lost review is recorded: the list read again names it as some raw material's latest. */
export function holdsReview(seen: unknown, decisionId: string): boolean {
  return Array.isArray(seen) && (seen as LazywaitRawMaterialRow[]).some((r) => r.decision_id === decisionId);
}

const RAW_STATE_KEY: Readonly<Record<string, Key>> = {
  pending: 'lw_rm_state_pending',
  added: 'lw_rm_state_added',
  linked: 'lw_rm_state_linked',
  skipped: 'lw_rm_state_skipped',
};

/** Every state 0210's list answers, worded. */
export const RAW_STATES: readonly string[] = Object.keys(RAW_STATE_KEY);

export function rawStateText(lang: Lang, state: string): string {
  const key = RAW_STATE_KEY[state];
  return key === undefined ? state : t(lang, key);
}

const RAW_REASON_KEY: Readonly<Record<string, Key>> = {
  signed_out: 'lw_reason_signed_out',
  lazywait_unreachable: 'lw_reason_unreachable',
  lazywait_refused: 'lw_reason_refused',
  lazywait_answer_unreadable: 'lw_reason_unreadable',
  too_many_raw_materials: 'lw_rm_reason_too_many',
};

/** Every reason 0210 records for a failed night, worded. */
export const RAW_REASONS: readonly string[] = Object.keys(RAW_REASON_KEY);

export function rawReasonText(lang: Lang, reason: string | null): string {
  if (reason === null) return '';
  const key = RAW_REASON_KEY[reason];
  return key === undefined ? reason : t(lang, key);
}

// --- the menu (0240, ADR-0146) ------------------------------------------------------

const MENU_REASON_KEY: Readonly<Record<string, Key>> = {
  signed_out: 'lw_reason_signed_out',
  lazywait_unreachable: 'lw_reason_unreachable',
  lazywait_refused: 'lw_reason_refused',
  lazywait_answer_unreadable: 'lw_reason_unreadable',
};

/** Every reason 0240 records for a failed night, worded. */
export const MENU_REASONS: readonly string[] = Object.keys(MENU_REASON_KEY);

export function menuReasonText(lang: Lang, reason: string | null): string {
  if (reason === null) return '';
  const key = MENU_REASON_KEY[reason];
  return key === undefined ? reason : t(lang, key);
}
