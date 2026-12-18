/**
 * What the lazywait function asks the database: 0120's routes (ADR-0120), 0160's (ADR-0121), 0200's
 * (ADR-0140) and 0210's (ADR-0141).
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
  | 'employee_number_unreadable' | 'employee_number_taken' | 'name_missing' | 'keeps_a_protected_role'
  // 0360: an 'added' line whose number the ERP gave, and a skip once its range is used up.
  | 'employee_number_given' | 'employee_numbers_used_up';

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

/** One active supplier as Lazywait lists it (ADR-0140): its id, its names and its terms, nothing more. */
export interface PulledSupplier {
  readonly lazywait_supplier_id: string;
  readonly name_en: string | null;
  readonly name_ar: string | null;
  /** Whole days 0 to 365 where Lazywait states them so; null where it does not. */
  readonly payment_terms_days: number | null;
}

export interface SyncSuppliers {
  /** Minted by the edge for this brand and night: the retry key. */
  readonly syncId: string;
  readonly brandId: string;
  readonly connectionDecisionId: string;
  readonly suppliers: readonly PulledSupplier[];
}

export interface SuppliersSynced {
  readonly outcome: 'synced' | 'failed';
  readonly reason?: 'too_many_leavers';
  readonly added?: number;
  readonly linked?: number;
  readonly retired?: number;
  readonly reinstated?: number;
  readonly skipped?: number;
}

/** 0200's words for why a supplier sync failed. */
export type SupplierFailure =
  | 'signed_out' | 'lazywait_unreachable' | 'lazywait_refused' | 'lazywait_answer_unreadable'
  | 'too_many_suppliers' | 'refused_by_suppliers';

export const SUPPLIER_FAILURES: readonly (SupplierFailure | 'too_many_leavers')[] = [
  'signed_out', 'lazywait_unreachable', 'lazywait_refused', 'lazywait_answer_unreadable', 'too_many_suppliers',
  'too_many_leavers', 'refused_by_suppliers',
];

export interface SupplierSyncFailed {
  readonly syncId: string;
  readonly brandId: string;
  readonly connectionDecisionId: string;
  readonly reason: SupplierFailure;
}

export interface LazywaitSupplierSyncRow {
  readonly seq: string;
  readonly sync_id: string;
  readonly outcome: 'synced' | 'failed';
  readonly reason: SupplierFailure | 'too_many_leavers' | null;
  readonly supplier_count: number;
  readonly added_count: number;
  readonly linked_count: number;
  readonly retired_count: number;
  readonly reinstated_count: number;
  readonly skipped_count: number;
  readonly actor_id: string;
  readonly started_at: string;
  readonly recorded_at: string;
}

export type SupplierLineOutcome = 'added' | 'linked' | 'retired' | 'reinstated' | 'skipped';
export type SupplierLineReason = 'name_missing' | 'name_taken' | 'payment_terms_assumed';

export interface LazywaitSupplierLineRow {
  readonly line_no: number;
  readonly lazywait_supplier_id: string;
  readonly outcome: SupplierLineOutcome;
  readonly reason: SupplierLineReason | null;
  readonly supplier_id: string | null;
  readonly code: string | null;
  readonly name_en: string | null;
  readonly name_ar: string | null;
}

/** One menu item as Lazywait lists it (ADR-0146): its id, names, category and menu price. */
export interface PulledMenuItem {
  readonly menu_item_id: string;
  readonly name_en: string | null;
  readonly name_ar: string | null;
  readonly category_name: string | null;
  /** As Lazywait states it, VAT included, in whole halalas; null where it states none of its own. */
  readonly price_minor: number | null;
}

export interface SyncMenu {
  /** Minted by the edge for this brand and night: the retry key. */
  readonly syncId: string;
  readonly brandId: string;
  readonly connectionDecisionId: string;
  readonly items: readonly PulledMenuItem[];
  /** A search answered its full 100, so some items may wait for their first sale. */
  readonly capped: boolean;
}

export interface MenuSynced {
  readonly outcome: 'synced';
  readonly new: number;
  readonly changed: number;
  readonly products_added: number;
}

/** 0240's words for why a menu sync failed. */
export type MenuFailure = 'signed_out' | 'lazywait_unreachable' | 'lazywait_refused' | 'lazywait_answer_unreadable';

export const MENU_FAILURES: readonly MenuFailure[] = [
  'signed_out', 'lazywait_unreachable', 'lazywait_refused', 'lazywait_answer_unreadable',
];

export interface MenuSyncFailed {
  readonly syncId: string;
  readonly brandId: string;
  readonly connectionDecisionId: string;
  readonly reason: MenuFailure;
}

export interface LazywaitMenuSyncRow {
  readonly seq: string;
  readonly sync_id: string;
  readonly outcome: 'synced' | 'failed';
  readonly reason: MenuFailure | null;
  readonly item_count: number;
  readonly capped: boolean;
  readonly new_count: number;
  readonly changed_count: number;
  readonly products_added: number;
  readonly actor_id: string;
  readonly started_at: string;
  readonly recorded_at: string;
}

/** One raw material as Lazywait lists it (ADR-0141): its id, its names and its unit's name. */
export interface PulledRawMaterial {
  readonly lazywait_raw_material_id: string;
  readonly name_en: string | null;
  readonly name_ar: string | null;
  readonly unit_name: string | null;
}

export interface SyncRawMaterials {
  /** Minted by the edge for this brand and night: the retry key. */
  readonly syncId: string;
  readonly brandId: string;
  readonly connectionDecisionId: string;
  readonly materials: readonly PulledRawMaterial[];
}

export interface RawMaterialsSynced {
  readonly outcome: 'synced';
  readonly new: number;
  readonly changed: number;
  readonly gone: number;
  readonly back: number;
}

/** 0210's words for why a raw-material sync failed. */
export type RawMaterialFailure =
  | 'signed_out' | 'lazywait_unreachable' | 'lazywait_refused' | 'lazywait_answer_unreadable'
  | 'too_many_raw_materials';

export const RAW_MATERIAL_FAILURES: readonly RawMaterialFailure[] = [
  'signed_out', 'lazywait_unreachable', 'lazywait_refused', 'lazywait_answer_unreadable', 'too_many_raw_materials',
];

export interface RawMaterialSyncFailed {
  readonly syncId: string;
  readonly brandId: string;
  readonly connectionDecisionId: string;
  readonly reason: RawMaterialFailure;
}

export interface LazywaitRawMaterialSyncRow {
  readonly seq: string;
  readonly sync_id: string;
  readonly outcome: 'synced' | 'failed';
  readonly reason: RawMaterialFailure | null;
  readonly material_count: number;
  readonly new_count: number;
  readonly changed_count: number;
  readonly gone_count: number;
  readonly back_count: number;
  readonly actor_id: string;
  readonly started_at: string;
  readonly recorded_at: string;
}

export type RawMaterialState = 'pending' | 'added' | 'linked' | 'skipped';
export type RawMaterialOutcome = 'added' | 'linked' | 'skipped' | 'reopened';

export interface LazywaitRawMaterialRow {
  readonly lazywait_raw_material_id: string;
  readonly name_en: string | null;
  readonly name_ar: string | null;
  readonly unit_name: string | null;
  readonly listed: boolean;
  readonly state: RawMaterialState;
  /** The latest review, which the next one states; null where none was made. */
  readonly decision_id: string | null;
  readonly item_id: string | null;
  readonly item_code: string | null;
  readonly item_name_en: string | null;
  readonly item_name_ar: string | null;
  readonly decided_by: string | null;
  readonly decided_at: string | null;
}

/** An item added from a review (0012's fields), and the one pack it is bought in, or none. */
export interface RawMaterialItem {
  readonly code: string;
  readonly itemKind: string;
  readonly baseUnitKey: string;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly packUnitKey: string | null;
  /** Decimal text, as every quantity crosses the edge. */
  readonly packFactor: string | null;
}

export interface ReviewRawMaterial {
  readonly decisionId: string;
  readonly brandId: string;
  readonly lazywaitRawMaterialId: string;
  readonly expectedDecisionId: string | null;
  readonly outcome: RawMaterialOutcome;
  readonly itemId: string | null;
  readonly item: RawMaterialItem | null;
  readonly reason: string | null;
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
  // ADR-0140: the night's supplier sync, and its reads for whoever reads suppliers.
  syncLazywaitSuppliers(input: SyncSuppliers): Promise<SuppliersSynced>;
  recordLazywaitSupplierFailure(input: SupplierSyncFailed): Promise<void>;
  lazywaitSupplierSyncs(actor: string, query: PullsQuery): Promise<LazywaitSupplierSyncRow[]>;
  lazywaitSupplierLines(actor: string, syncId: string): Promise<LazywaitSupplierLineRow[]>;
  // ADR-0141: the night's read of raw materials, the review list, and the item keeper's review.
  syncLazywaitRawMaterials(input: SyncRawMaterials): Promise<RawMaterialsSynced>;
  recordLazywaitRawMaterialFailure(input: RawMaterialSyncFailed): Promise<void>;
  lazywaitRawMaterialSyncs(actor: string, query: PullsQuery): Promise<LazywaitRawMaterialSyncRow[]>;
  lazywaitRawMaterials(actor: string, brandId: string): Promise<LazywaitRawMaterialRow[]>;
  reviewLazywaitRawMaterial(actor: string, input: ReviewRawMaterial): Promise<void>;
  syncLazywaitMenu(input: SyncMenu): Promise<MenuSynced>;
  recordLazywaitMenuFailure(input: MenuSyncFailed): Promise<void>;
  lazywaitMenuSyncs(actor: string, query: PullsQuery): Promise<LazywaitMenuSyncRow[]>;
}
