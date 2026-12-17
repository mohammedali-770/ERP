/**
 * What the branch-stock function asks the database: 0070's closing time route and its read
 * (Wave 3, ADR-0080). Plain TypeScript, so Node typechecks and tests the router;
 * ../_deno/db.ts is the one implementation.
 *
 * As ./ordering-setup-db.ts: every method takes the actor FIRST and as its own argument, never
 * inside an input object (ADR-0025). The decision time is not a parameter: the driver passes
 * the database's now().
 *
 * A branch's counts, adjustments, expiries and reversals are 0020's routes, served by the
 * stock function at a branch as at a warehouse. The stock routes here are 0071's closing
 * count, which posts a count at the moment the branch last closed, and 0072's waste and
 * damage, which a branch records only with one to three photos (W3-B), and 0073's transfers
 * between branches, confirmed by the receiver (W3-C). 0076's switch says from which business
 * day a branch's till sales come off its stock (W3-F); the import posts them, never this function.
 */
import type { PhotoType } from './branch-orders-db.ts';
import type { StockLine } from './stock-db.ts';

/** One branch, with the closing time in force, as erp.branch_closings() answers it. */
export interface BranchClosing {
  readonly facility_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly status: 'open' | 'closed';
  readonly tz_name: string;
  /** 'HH:MM' in the branch's own zone, or null: no closing time, so no stock there yet. */
  readonly closing: string | null;
  readonly as_of_decision_id: string | null;
  readonly effective_at: string | null;
  /** 'YYYY-MM-DD', the business day the branch is in now; null with no closing time. */
  readonly business_day: string | null;
}

export interface SetBranchClosing {
  readonly decisionId: string;
  readonly facilityId: string;
  /** 'HH:MM' in shape; that it is a time of day is 0070's rule. */
  readonly closing: string;
  /** The decision read, or null for a branch that never had one: stated, never assumed. */
  readonly expectedDecisionId: string | null;
  readonly reason: string;
}

/** The day a closing count is due for at one branch, as erp.branch_closing_count_due() answers it (0071). */
export interface ClosingCountDue {
  /** 'YYYY-MM-DD', the last business day the branch closed. */
  readonly business_day: string;
  /** When it closed, and until when a closing count is taken: moments with their offset. */
  readonly closes_at: string;
  readonly open_until: string;
  /** The count that closed it, or null. */
  readonly decision_id: string | null;
}

/** A closing count's line: a conversion and what was found, as decimal text. Nothing else goes on. */
export interface ClosingCountLine {
  readonly item_unit_id: string;
  readonly quantity: string;
}

export interface RecordClosingCount {
  readonly decisionId: string;
  readonly facilityId: string;
  readonly lines: readonly ClosingCountLine[];
  readonly reason: string;
}

/** A photo of a waste or a damage, its bytes as sent (0072, W3-B). */
export interface WastePhoto {
  readonly contentType: PhotoType;
  readonly content: Uint8Array;
}

export interface RecordBranchWaste {
  readonly decisionId: string;
  readonly facilityId: string;
  /** 'waste' or 'damage' in shape; which kinds a branch records with a photo is 0072's rule. */
  readonly kind: string;
  /** Stated late with its offset, or null for now: 0020's moment. */
  readonly occurredAt: string | null;
  readonly lines: readonly StockLine[];
  readonly reason: string;
  readonly overrideReason: string | null;
  /** One to three, in the order they were sent. */
  readonly photos: readonly WastePhoto[];
}

/** A write-off's photo without its bytes, as erp.branch_waste_photos() answers it. */
export interface WastePhotoRow {
  readonly seq: number;
  readonly content_type: PhotoType;
  readonly byte_size: number;
  readonly sha256: string;
  readonly added_at: string;
}

/** One photo whole, as erp.branch_waste_photo_content() answers it. */
export interface WastePhotoContent {
  readonly seq: number;
  readonly content_type: PhotoType;
  readonly sha256: string;
  readonly content: Uint8Array;
}

/** A transfer a branch sent or was sent, as erp.branch_transfers() answers it (0073). */
export interface BranchTransfer {
  readonly transfer_id: string;
  /** 'out' where the branch read sent it, 'in' where it was sent to it. */
  readonly direction: 'out' | 'in';
  readonly other_facility_id: string;
  readonly other_code: string;
  readonly other_name_en: string;
  readonly other_name_ar: string;
  readonly state: 'sent' | 'received' | 'cancelled';
  readonly reason: string;
  readonly sent_at: string;
  /** 'YYYY-MM-DD', the sender's business day. */
  readonly sent_on: string;
  readonly line_count: number;
  readonly outcome_decision_id: string | null;
  readonly ended_at: string | null;
  readonly cancel_reason: string | null;
}

/** A transfer's line: what was sent, and once it ended what arrived and what went back, as decimal text. */
export interface BranchTransferLine {
  readonly line_no: number;
  readonly item_unit_id: string;
  readonly item_id: string;
  readonly item_code: string;
  readonly item_name_en: string;
  readonly item_name_ar: string;
  readonly unit_key: string;
  readonly sent: string;
  /** Null until received, and on a cancelled transfer. */
  readonly received: string | null;
  /** Null until it ended. */
  readonly returned: string | null;
}

/** A branch a transfer may go to, as erp.branch_transfer_branches() answers it. */
export interface TransferBranch {
  readonly facility_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
}

export interface SendBranchTransfer {
  readonly decisionId: string;
  readonly facilityId: string;
  readonly toFacilityId: string;
  /** A conversion and a quantity as decimal text; nothing else goes on. */
  readonly lines: readonly ClosingCountLine[];
  readonly reason: string;
}

/** What arrived of one line sent, as decimal text, 0 to what was sent. */
export interface ReceivedLine {
  readonly line_no: number;
  readonly received: string;
}

export interface ReceiveBranchTransfer {
  readonly decisionId: string;
  readonly facilityId: string;
  readonly transferId: string;
  readonly lines: readonly ReceivedLine[];
}

export interface CancelBranchTransfer {
  readonly decisionId: string;
  readonly facilityId: string;
  readonly transferId: string;
  readonly reason: string;
}

/**
 * One item's usage between two closing counts, as erp.branch_usage() answers it (0075, W3-E).
 * Quantities only, in the item's base unit, as decimal text; never a cost.
 */
export interface BranchUsageRow {
  /** 'YYYY-MM-DD': the first business day after the count before, and the day this count closed. */
  readonly from_day: string;
  readonly to_day: string;
  readonly closing_count_id: string;
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  readonly opening: string;
  readonly received: string;
  readonly sent: string;
  readonly written_off: string;
  readonly adjusted: string;
  readonly closing: string;
  /** opening + received - sent - written_off + adjusted - closing; below zero where more was found. */
  readonly used: string;
  /** What the tills sold on the row's business days, net of a day imported again (0076); "0" with no till sale. */
  readonly sold: string;
  /** used - sold: what neither the records nor the tills explain. */
  readonly unaccounted: string;
}

/** One branch's till sales switch, as erp.till_deductions() answers it (0076, W3-F). */
export interface TillDeduction {
  readonly facility_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  /** 'YYYY-MM-DD', the business day till sales come off from; null while it is off. */
  readonly starts_on: string | null;
  /** The decision in force, or null for a branch whose switch was never set. */
  readonly as_of_decision_id: string | null;
}

export interface SetTillDeduction {
  readonly decisionId: string;
  readonly facilityId: string;
  /** 'YYYY-MM-DD' to switch on from that business day, or null to stop: stated, never assumed. */
  readonly startsOn: string | null;
  /** The decision read, or null for a branch whose switch was never set. */
  readonly expectedDecisionId: string | null;
  readonly reason: string;
}

export interface BranchUsagePeriod {
  readonly facilityId: string;
  /** 'YYYY-MM-DD', both stated: the first and the last business day a closing count closed. */
  readonly from: string;
  readonly to: string;
}

export interface BranchStockDb {
  branchClosings(actor: string, facilityId: string | null): Promise<readonly BranchClosing[]>;
  setBranchClosing(actor: string, input: SetBranchClosing): Promise<void>;
  /** No row when the branch had no closing time when it last closed. */
  closingCountDue(actor: string, facilityId: string): Promise<ClosingCountDue | null>;
  recordClosingCount(actor: string, input: RecordClosingCount): Promise<void>;
  recordBranchWaste(actor: string, input: RecordBranchWaste): Promise<void>;
  wastePhotos(actor: string, facilityId: string, decisionId: string): Promise<readonly WastePhotoRow[]>;
  wastePhotoContent(actor: string, facilityId: string, decisionId: string, seq: number): Promise<WastePhotoContent>;
  branchTransfers(actor: string, facilityId: string): Promise<readonly BranchTransfer[]>;
  transferBranches(actor: string, facilityId: string): Promise<readonly TransferBranch[]>;
  branchTransferLines(actor: string, facilityId: string, transferId: string): Promise<readonly BranchTransferLine[]>;
  sendBranchTransfer(actor: string, input: SendBranchTransfer): Promise<void>;
  receiveBranchTransfer(actor: string, input: ReceiveBranchTransfer): Promise<void>;
  cancelBranchTransfer(actor: string, input: CancelBranchTransfer): Promise<void>;
  branchUsage(actor: string, period: BranchUsagePeriod): Promise<readonly BranchUsageRow[]>;
  tillDeductions(actor: string, facilityId: string | null): Promise<readonly TillDeduction[]>;
  setTillDeduction(actor: string, input: SetTillDeduction): Promise<void>;
}
