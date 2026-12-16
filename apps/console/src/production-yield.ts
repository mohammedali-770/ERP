/**
 * The yield check (gap 7 of the feature comparison): beside each batch on the factory's list,
 * the line that strayed furthest from its recipe, and a flag past the tolerance. Kept out of
 * .tsx so test/production-yield.test.ts can read it; the list is screens/Production.tsx's.
 *
 * EVERY FIGURE IS 0036'S. The database works out each line's deviation, picks the worst, applies
 * the tolerance and says whether the batch is flagged (erp.production_yield(), ADR-0044); the
 * console shows what it was told, the percentage as the text it came as, and states the
 * tolerance the database used, never one of its own. Nothing here divides.
 *
 * Requirements: MFG-006 · INV-011
 */
import type { ProductionBatchRow, YieldRow } from './api.ts';

export type YieldCell =
  | { readonly kind: 'none' }
  | { readonly kind: 'unplanned'; readonly code: string; readonly flagged: boolean }
  | { readonly kind: 'percent'; readonly code: string; readonly percent: string; readonly flagged: boolean };

/** A signed percentage for display: '6.7' is '+6.7%', '-10.0' stays '-10.0%', '0.0' is '0.0%'. */
export function signedPercent(text: string): string {
  if (text.startsWith('-')) return `${text}%`;
  return /^0+(\.0+)?$/.test(text) ? `${text}%` : `+${text}%`;
}

/** What a batch's yield column says. */
export function yieldCell(row: YieldRow | undefined): YieldCell {
  if (row === undefined || row.worst_item_code === null) return { kind: 'none' };
  if (row.worst_percent === null) return { kind: 'unplanned', code: row.worst_item_code, flagged: row.flagged };
  return { kind: 'percent', code: row.worst_item_code, percent: signedPercent(row.worst_percent), flagged: row.flagged };
}

/** The yield rows by batch, to sit beside the batches list. */
export function yieldByBatch(rows: readonly YieldRow[]): ReadonlyMap<string, YieldRow> {
  return new Map(rows.map((r) => [r.batch_id, r]));
}

/** The batches shown: every one, or only those the database flagged. */
export function batchesShown(batches: readonly ProductionBatchRow[], yields: ReadonlyMap<string, YieldRow> | null,
                             flaggedOnly: boolean): readonly ProductionBatchRow[] {
  if (!flaggedOnly || yields === null) return batches;
  return batches.filter((b) => yields.get(b.batch_id)?.flagged === true);
}

/** The tolerance the database stated, the same on every row; null when there is no row. */
export function toleranceOf(rows: readonly YieldRow[]): string | null {
  return rows[0]?.tolerance_percent ?? null;
}
