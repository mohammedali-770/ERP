/**
 * What the lazywait function asks the database: 0120's routes (ADR-0120) and 0160's (ADR-0121).
 *
 * Kept apart from ./db.ts's Db, since only the lazywait function asks it: its driver is
 * ../_deno/db.ts's connectLazywait(), and its tests hand it a fake of their own.
 *
 * The console's routes take the actor FIRST and as its own argument (ADR-0025): the person the
 * token resolves to, never a field of a body. The night's routes take none: 0120 asks every
 * right of the person who connected (L1).
 *
 * A TOKEN NEVER CROSSES HERE IN THE CLEAR: what is stored is the edge's seal of it
 * (./lazywait-seal.ts). A DAY is 'YYYY-MM-DD' text, never a Date. A SEQ (int8) is decimal
 * text. An AMOUNT is whole halalas, a number.
 */

export interface ConnectLazywait {
  /** The connection's id, minted by the console (I-1): the retry key. */
  readonly decisionId: string;
  readonly brandId: string;
  /** The OAuth client registered with Lazywait. */
  readonly clientId: string;
  readonly tokenSealed: string;
  /** When the access token runs out, with its offset. */
  readonly accessExpiresAt: string;
}

export interface DisconnectLazywait {
  readonly decisionId: string;
  readonly brandId: string;
}

export interface SetLazywaitBranch {
  readonly decisionId: string;
  readonly brandId: string;
  /** Named in the path, never in the body. */
  readonly lazywaitBranchId: string;
  readonly nameEn: string;
  readonly nameAr: string | null;
  /** The branch of ours it is, or null for left out on purpose. */
  readonly facilityId: string | null;
  /** The decision the form read, or null for a Lazywait branch never decided. */
  readonly expectedDecisionId: string | null;
}

export interface PullsQuery {
  readonly brandId: string;
  readonly beforeSeq: string | null;
  readonly limit: number;
}

/** One brand's connection, as erp.lazywait_status() lists it. Never a token. */
export interface LazywaitStatusRow {
  readonly brand_id: string;
  readonly brand_name_en: string;
  readonly brand_name_ar: string;
  readonly status: 'connected' | 'disconnected';
  readonly client_id: string | null;
  readonly connected_by: string | null;
  readonly connected_by_name_en: string | null;
  readonly connected_by_name_ar: string | null;
  readonly connected_at: string | null;
  readonly as_of_decision_id: string | null;
}

/** A Lazywait branch decided so far, as erp.lazywait_branches() lists it. */
export interface LazywaitBranchRow {
  readonly lazywait_branch_id: string;
  readonly name_en: string;
  readonly name_ar: string | null;
  readonly facility_id: string | null;
  readonly facility_code: string | null;
  readonly facility_name_en: string | null;
  readonly facility_name_ar: string | null;
  readonly as_of_decision_id: string;
  readonly decided_at: string;
}

export interface LazywaitPullRow {
  readonly seq: string;
  readonly pull_id: string;
  readonly sales_day: string;
  readonly outcome: PullOutcome | 'failed';
  readonly import_decision_id: string | null;
  readonly reason: PullFailure | null;
  readonly branch_count: number;
  readonly left_out_count: number;
  readonly actor_id: string;
  readonly started_at: string;
  readonly recorded_at: string;
}

/** A connected brand the night pulls, with its sealed tokens (erp.lazywait_pull_targets()). */
export interface PullTarget {
  readonly brand_id: string;
  readonly connection_decision_id: string;
  readonly client_id: string;
  readonly token_sealed: string;
  readonly access_expires_at: string;
}

export interface StoreTokens {
  readonly brandId: string;
  readonly connectionDecisionId: string;
  readonly tokenSealed: string;
  readonly accessExpiresAt: string;
}

/** One Lazywait branch a pull read. */
export interface PulledBranch {
  readonly lazywait_branch_id: string;
  readonly name_en: string;
}

/** One item a Lazywait branch sold on the day: a row of the import once its branch is matched. */
export interface PulledItem {
  readonly lazywait_branch_id: string;
  readonly code: string;
  readonly name: string;
  /** Decimal text. */
  readonly quantity: string;
  /** Whole halalas, before VAT. */
  readonly amount_minor: number;
}

export interface PullDay {
  /** Minted by the edge for this brand and day: the retry key. */
  readonly pullId: string;
  /** The import's id, minted by the edge. */
  readonly importDecisionId: string;
  readonly brandId: string;
  readonly connectionDecisionId: string;
  readonly salesDay: string;
  readonly branches: readonly PulledBranch[];
  readonly items: readonly PulledItem[];
}

export type PullOutcome = 'imported' | 'nothing_sold' | 'nothing_matched';

/** 0120's words for why a pull failed. */
export type PullFailure =
  | 'signed_out' | 'lazywait_unreachable' | 'lazywait_refused' | 'lazywait_answer_unreadable' | 'too_many_items'
  | 'refused_by_import';

export const PULL_FAILURES: readonly PullFailure[] = [
  'signed_out', 'lazywait_unreachable', 'lazywait_refused', 'lazywait_answer_unreadable', 'too_many_items',
  'refused_by_import',
];

export interface PullFailed {
  readonly pullId: string;
  readonly brandId: string;
  readonly connectionDecisionId: string;
  readonly salesDay: string;
  readonly reason: PullFailure;
}

/** One current employee as Lazywait lists them (ADR-0121): ids and names only, nothing more. */
export interface PulledEmployee {
  readonly lazywait_employee_id: string;
  /** As Lazywait states it, trimmed; 0160 decides whether it is readable. */
  readonly employee_number: string | null;
  readonly name_en: string | null;
  readonly name_ar: string | null;
  readonly lazywait_branch_id: string | null;
}

export interface SyncStaff {
  /** Minted by the edge for this brand and night: the retry key. */
  readonly syncId: string;
  readonly brandId: string;
  readonly connectionDecisionId: string;
  readonly staff: readonly PulledEmployee[];
}

export interface StaffSynced {
  readonly outcome: 'synced' | 'failed';
  readonly reason?: 'too_many_leavers';
  readonly added?: number;
  readonly linked?: number;
  readonly switched_off?: number;
  readonly switched_on?: number;
  readonly skipped?: number;
}

/** 0160's words for why a staff sync failed. */
export type StaffFailure =
  | 'signed_out' | 'lazywait_unreachable' | 'lazywait_refused' | 'lazywait_answer_unreadable' | 'too_many_staff'
  | 'refused_by_identity';

export const STAFF_FAILURES: readonly (StaffFailure | 'too_many_leavers')[] = [
  'signed_out', 'lazywait_unreachable', 'lazywait_refused', 'lazywait_answer_unreadable', 'too_many_staff',
  'too_many_leavers', 'refused_by_identity',
];

export interface StaffSyncFailed {
  readonly syncId: string;
  readonly brandId: string;
  readonly connectionDecisionId: string;
  readonly reason: StaffFailure;
}

export interface LazywaitStaffSyncRow {
  readonly seq: string;
  readonly sync_id: string;
  readonly outcome: 'synced' | 'failed';
  readonly reason: StaffFailure | 'too_many_leavers' | null;
  readonly staff_count: number;
  readonly added_count: number;
  readonly linked_count: number;
  readonly switched_off_count: number;
  readonly switched_on_count: number;
  readonly skipped_count: number;
  readonly actor_id: string;
  readonly started_at: string;
  readonly recorded_at: string;
}

export type StaffLineOutcome = 'added' | 'linked' | 'switched_off' | 'switched_on' | 'skipped';
export type StaffSkipReason =
  | 'employee_number_unreadable' | 'employee_number_taken' | 'name_missing' | 'keeps_a_protected_role';

export interface LazywaitStaffLineRow {
  readonly line_no: number;
  readonly lazywait_employee_id: string;
  readonly outcome: StaffLineOutcome;
  readonly reason: StaffSkipReason | null;
  readonly person_id: string | null;
  readonly employee_number: string | null;
  readonly full_name_en: string | null;
  readonly full_name_ar: string | null;
}

export interface LazywaitDb {
  // The console's, each asked of the token's person.
  lazywaitStatus(actor: string): Promise<LazywaitStatusRow[]>;
  connectLazywait(actor: string, input: ConnectLazywait): Promise<void>;
  disconnectLazywait(actor: string, input: DisconnectLazywait): Promise<void>;
  lazywaitBranches(actor: string, brandId: string): Promise<LazywaitBranchRow[]>;
  setLazywaitBranch(actor: string, input: SetLazywaitBranch): Promise<void>;
  lazywaitPulls(actor: string, query: PullsQuery): Promise<LazywaitPullRow[]>;
  // The night's, asked of whoever connected (L1).
  lazywaitPullTargets(): Promise<PullTarget[]>;
  storeLazywaitTokens(input: StoreTokens): Promise<void>;
  pullLazywaitDay(input: PullDay): Promise<{ outcome: PullOutcome; import_decision_id: string | null }>;
  recordLazywaitPullFailure(input: PullFailed): Promise<void>;
  // ADR-0121: the night's staff sync, and its reads for whoever administers people.
  syncLazywaitStaff(input: SyncStaff): Promise<StaffSynced>;
  recordLazywaitStaffFailure(input: StaffSyncFailed): Promise<void>;
  lazywaitStaffSyncs(actor: string, query: PullsQuery): Promise<LazywaitStaffSyncRow[]>;
  lazywaitStaffLines(actor: string, syncId: string): Promise<LazywaitStaffLineRow[]>;
}
