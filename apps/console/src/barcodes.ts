/**
 * An item's barcode and scanning on the console (Spicy Meal merge, Phase E; 0300, ADR-0300),
 * kept out of .tsx so test/barcodes.test.ts can read it.
 *
 * A BARCODE IS THE ITEM'S, ORGANISATION-WIDE, as a lot rule is (lots.ts): the item page offers
 * setting and clearing it where it offers every item change. One per item, 3 to 60 printable
 * characters with no spaces (B1, 0300's pattern, read from the migration by the test); no two
 * items share one and none is another item's code (B2), which only 0300 can tell.
 *
 * THE STAMP IS THE HISTORY'S: a set states the newest decision the history marks, null only
 * where the item never had one; a clear states the barcode in force.
 *
 * A SCAN (B3) is a barcode, an item code or a batch label's lot code. A handheld scanner types
 * its code and presses Enter, so the item finder asks 0300 first and searches names only when
 * nothing matched. A phone's camera reads one through the browser's own BarcodeDetector where
 * it has one; elsewhere the person types it. Nothing is kept: no picture leaves the phone.
 */
import type { ClearItemBarcodeInput, ItemBarcodeDecision, SetItemBarcodeInput } from './api.ts';

/** 0300's item_barcode_is_well_formed. */
export const BARCODE_PATTERN = /^[!-~]{3,60}$/;

/** The formats a camera is asked to read: what cartons and our own batch labels carry. */
export const SCAN_FORMATS: readonly string[] = [
  'ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'qr_code', 'data_matrix',
];

/** The barcode in force, or null where there is none: the current decision, if it is a set. */
export function barcodeInForce(history: readonly ItemBarcodeDecision[]): ItemBarcodeDecision | null {
  const current = history.find((d) => d.is_current);
  return current !== undefined && current.kind === 'barcode_set' ? current : null;
}

/** What a set is stated against: the newest decision the history marks, or null where none ever was. */
export function barcodeStamp(history: readonly ItemBarcodeDecision[]): string | null {
  return history.find((d) => d.is_current)?.decision_id ?? history[0]?.decision_id ?? null;
}

/** A set's body, from what was typed or scanned, trimmed and in its own case; null where it is no barcode. */
export function setBarcodeBody(ids: { decision_id: string }, f: {
  barcode: string; history: readonly ItemBarcodeDecision[]; reason: string;
}): SetItemBarcodeInput | null {
  const barcode = f.barcode.trim();
  if (!BARCODE_PATTERN.test(barcode)) return null;
  return { decision_id: ids.decision_id, barcode, expected_decision_id: barcodeStamp(f.history), reason: f.reason.trim() };
}

/** A clear's body: against the barcode in force, which the caller has checked there is. */
export function clearBarcodeBody(ids: { decision_id: string }, inForce: ItemBarcodeDecision, reason: string): ClearItemBarcodeInput {
  return { decision_id: ids.decision_id, expected_decision_id: inForce.decision_id, reason: reason.trim() };
}

/** Whether what was typed into an item finder may be a scan worth asking 0300 about: one word of printable text. */
export function mayBeScan(typed: string): boolean {
  return /^[!-~]{1,60}$/.test(typed.trim());
}

/** Whether this browser can read a barcode with its camera: BarcodeDetector, a camera, and a secure page. */
export function cameraScanAvailable(w: { BarcodeDetector?: unknown; isSecureContext?: boolean; navigator?: { mediaDevices?: unknown } }): boolean {
  return typeof w.BarcodeDetector === 'function' && w.isSecureContext === true && w.navigator?.mediaDevices !== undefined;
}
