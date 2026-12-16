/**
 * Batch labels (gap 18 of the feature comparison): a 60 × 40 mm label for what a production
 * batch made, carrying its lot code as a Code 128 barcode (./barcode.ts). Kept out of .tsx so
 * test/labels.test.ts can read it; screens/BatchLabel.tsx lays a label out.
 *
 * A LABEL IS ITS LOT AS READ. The lot is the one the batch's own stock decision began
 * (0029's stock_lot.begun_by_entry_id, listed by erp.stock_lots() as begun_decision_id), so
 * the code, the day made and the expiry are the database's, never worked out here: a shelf
 * life is 0029's to apply, and a label that computed its own could disagree with the lot it
 * names. A reversed batch is not labelled: its lot holds nothing.
 *
 * Nobody is named on a label, as no printed document names its printer (print.ts).
 *
 * Requirements: MFG-007 · MFG-008 · PRG-014
 */
import type { LotRow, ProductionBatch } from './api.ts';
import { code128Values } from './barcode.ts';
import { latinDigits } from './format.ts';

/** How many copies one print may ask for: a tray each, never a runaway roll. */
export const LABEL_COPIES_MAX = 99;

export interface BatchLabel {
  readonly lotCode: string;
  readonly itemCode: string;
  readonly nameEn: string;
  readonly nameAr: string;
  /** 'YYYY-MM-DD', the factory's business day the batch was made on. */
  readonly madeOn: string;
  /** 'YYYY-MM-DD', or null where the lot has none. */
  readonly useBy: string | null;
  /** Whether the code can be drawn as bars; if not, the label shows it as text alone. */
  readonly barcode: boolean;
}

/** The stock decision that recorded the batch: the first decision about it. */
export function recordingDecision(batch: ProductionBatch): string | null {
  const first = [...batch.decisions].sort((a, b) => a.seq - b.seq).find((d) => d.kind === 'batch_recorded');
  return first?.stock_decision_id ?? null;
}

/** The lot the batch began, among the lots of its item at its factory; null if none is. */
export function batchLot(batch: ProductionBatch, lots: readonly LotRow[]): LotRow | null {
  const decision = recordingDecision(batch);
  if (decision === null) return null;
  return lots.find((l) => l.item_id === batch.item_id && l.begun_kind === 'production' && l.begun_decision_id === decision) ?? null;
}

/** Whether a batch is offered a label at all: recorded, not reversed. */
export function labelsOffered(batch: ProductionBatch): boolean {
  return batch.state === 'recorded';
}

export function batchLabel(batch: ProductionBatch, lot: LotRow): BatchLabel {
  return {
    lotCode: lot.code,
    itemCode: batch.code,
    nameEn: batch.name_en,
    nameAr: batch.name_ar,
    madeOn: lot.begun_on,
    useBy: lot.expires_on,
    barcode: code128Values(lot.code) !== null,
  };
}

/** The copies typed, as a whole number from 1 to LABEL_COPIES_MAX; null otherwise. */
export function parseCopies(text: string): number | null {
  const t = latinDigits(text).trim();
  if (!/^[0-9]{1,2}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= LABEL_COPIES_MAX ? n : null;
}
