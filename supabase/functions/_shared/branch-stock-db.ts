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
 * damage, which a branch records only with one to three photos (W3-B).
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

export interface BranchStockDb {
  branchClosings(actor: string, facilityId: string | null): Promise<readonly BranchClosing[]>;
  setBranchClosing(actor: string, input: SetBranchClosing): Promise<void>;
  /** No row when the branch had no closing time when it last closed. */
  closingCountDue(actor: string, facilityId: string): Promise<ClosingCountDue | null>;
  recordClosingCount(actor: string, input: RecordClosingCount): Promise<void>;
  recordBranchWaste(actor: string, input: RecordBranchWaste): Promise<void>;
  wastePhotos(actor: string, facilityId: string, decisionId: string): Promise<readonly WastePhotoRow[]>;
  wastePhotoContent(actor: string, facilityId: string, decisionId: string, seq: number): Promise<WastePhotoContent>;
}
