/**
 * Delivery photos (0045, ADR-0054): up to three photos of what arrived short or damaged, added
 * by the branch side to the receipt standing on an order. The console offers the add only where
 * 0045 takes it, sends the photo's bytes as base64 with the type its bytes say, and shows a
 * photo only when it is asked for, as the bell reads only on the person's doing.
 *
 * Plain TypeScript, so Node tests it; the canvas that shrinks a photo is the screen's.
 */
import type { AddDeliveryPhotoInput, BranchOrder, BranchReceipt, DeliveryPhoto, DeliveryPhotoRow, PhotoType } from './api.ts';
import type { BranchOrderRights, OrderPlace } from './branch-orders.ts';
import { standingReceipt } from './branch-orders.ts';

/** 0045's types, size cap and count, which the test reads from the migration. */
export const PHOTO_TYPES: readonly PhotoType[] = ['image/jpeg', 'image/png', 'image/webp'];
export const PHOTO_MAX_BYTES = 1048576;
export const PHOTOS_PER_RECEIPT = 3;

/** The longest side a photo is shrunk to before it is sent: plenty to read a label or a dent. */
export const PHOTO_LONG_SIDE = 1600;

/** Whether a quantity stated as decimal text is more than nothing. */
function moreThanNothing(q: string): boolean {
  return !/^0*(\.0*)?$/.test(q.trim());
}

/** Whether a receipt names something short or damaged: only such a receipt takes a photo (P2). */
export function hasProblem(receipt: Pick<BranchReceipt, 'lines'>): boolean {
  return receipt.lines.some((l) => moreThanNothing(l.short_quantity) || moreThanNothing(l.damaged_quantity));
}

/**
 * The receipt a photo may be added to from here, or null: the standing receipt of a received
 * order, with a problem on it, from the branch side with write, at an open place, with fewer
 * than three photos. 0045 refuses each of the rest by name.
 */
export function photoTarget(order: Pick<BranchOrder, 'state' | 'branch_id' | 'receipts'>, place: OrderPlace,
                            rights: Pick<BranchOrderRights, 'writes'>, placeOpen: boolean,
                            photos: readonly Pick<DeliveryPhotoRow, 'receipt_decision_id'>[]): BranchReceipt | null {
  if (place.kind === 'none' || !placeOpen || !rights.writes || order.state !== 'received') return null;
  const branchSide = place.kind === 'org' || (place.kind === 'branch' && place.facilityId === order.branch_id);
  if (!branchSide) return null;
  const receipt = standingReceipt(order);
  if (receipt === null || !hasProblem(receipt)) return null;
  const taken = photos.filter((p) => p.receipt_decision_id === receipt.decision_id).length;
  return taken < PHOTOS_PER_RECEIPT ? receipt : null;
}

/** What a file's first bytes say it is, as 0045 checks them; null for anything else. */
export function sniffType(bytes: Uint8Array): PhotoType | null {
  const at = (i: number, ...b: number[]) => b.every((x, k) => bytes[i + k] === x);
  if (bytes.length >= 3 && at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (bytes.length >= 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (bytes.length >= 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return null;
}

/** A photo's size to draw at: its longest side at most `longSide`, never enlarged, in whole pixels. */
export function fitWithin(width: number, height: number, longSide: number = PHOTO_LONG_SIDE): { width: number; height: number } {
  const long = Math.max(width, height);
  if (long <= longSide) return { width, height };
  const scale = longSide / long;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Bytes to standard base64, a chunk at a time so a large photo never overflows the call stack. */
export function base64Of(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** A photo ready to send, or why it cannot be. */
export type PreparedPhoto =
  | { readonly ok: true; readonly contentType: PhotoType; readonly base64: string; readonly bytes: number }
  | { readonly ok: false; readonly problem: 'not_an_image' | 'too_large' | 'empty' };

/** The bytes the screen made, checked as 0045 will check them, before anything is sent. */
export function preparePhoto(bytes: Uint8Array): PreparedPhoto {
  if (bytes.length === 0) return { ok: false, problem: 'empty' };
  if (bytes.length > PHOTO_MAX_BYTES) return { ok: false, problem: 'too_large' };
  const contentType = sniffType(bytes);
  if (contentType === null) return { ok: false, problem: 'not_an_image' };
  return { ok: true, contentType, base64: base64Of(bytes), bytes: bytes.length };
}

/** The request: the order and photo ids are the screen's; the facility is where it acts from. */
export function addPhotoBody(ids: { photo_id: string }, f: {
  facilityId: string | null; receiptDecisionId: string; photo: Extract<PreparedPhoto, { ok: true }>;
}): AddDeliveryPhotoInput {
  return {
    photo_id: ids.photo_id, facility_id: f.facilityId, receipt_decision_id: f.receiptDecisionId,
    content_type: f.photo.contentType, content_base64: f.photo.base64,
  };
}

/** Whether what Start over read holds the photo in doubt: a photo is known by its own id. */
export function holdsPhoto(seen: unknown, photoId: string): boolean {
  return (seen as readonly DeliveryPhotoRow[]).some((p) => p.photo_id === photoId);
}

/** A photo to show: a data URL of the type the database checked, never one the file claimed. */
export function photoUrl(p: Pick<DeliveryPhoto, 'content_type' | 'content_base64'>): string {
  return `data:${p.content_type};base64,${p.content_base64}`;
}

/** A photo's size for the person: whole kilobytes, rounded up, so nothing reads as 0 KB. */
export function photoSize(bytes: number): string {
  return `${Math.ceil(bytes / 1024)} KB`;
}

/** The JPEG qualities tried in turn when a shrunk photo is still past 0045's cap. */
export const JPEG_QUALITIES = [0.85, 0.75, 0.65, 0.5] as const;
