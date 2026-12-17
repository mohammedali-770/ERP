/**
 * The branch-orders function: 0026's twelve runtime routes over HTTP (module 10, step 2).
 *
 *   GET   /branch-orders                                       erp.branch_orders()
 *   GET   /branch-orders/catalogue                             erp.branch_order_catalogue()
 *   GET   /branch-orders/quick-fill                            erp.branch_order_quick_fill() (0041)
 *   GET   /branch-orders/{branch_order_id}                     erp.get_branch_order()
 *   POST  /branch-orders                                       erp.place_branch_order()
 *   POST  /branch-orders/{branch_order_id}/change              erp.change_branch_order()
 *   POST  /branch-orders/{branch_order_id}/approve             erp.approve_branch_order()
 *   POST  /branch-orders/{branch_order_id}/reject              erp.reject_branch_order()
 *   POST  /branch-orders/{branch_order_id}/cancel              erp.cancel_branch_order()
 *   POST  /branch-orders/{branch_order_id}/dispatch            erp.dispatch_branch_order()
 *   POST  /branch-orders/{branch_order_id}/receive             erp.receive_branch_order()
 *   POST  /branch-orders/{branch_order_id}/dispatch/reverse    erp.reverse_branch_order_dispatch()
 *   POST  /branch-orders/{branch_order_id}/receipt/reverse     erp.reverse_branch_order_receipt()
 *   GET   /branch-orders/{branch_order_id}/photos              erp.delivery_photos() (0045)
 *   GET   /branch-orders/{branch_order_id}/photos/{photo_id}   erp.delivery_photo_content() (0045)
 *   POST  /branch-orders/{branch_order_id}/photos              erp.add_delivery_photo() (0045): the photo's
 *                                                              bytes as standard base64, at most 1 MiB
 *
 * As ./purchase-orders.ts, line for line where the routes allow:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed
 *   as its own argument (ADR-0025). No field of any body or query is read as an actor.
 *
 *   SHAPE ONLY is checked here (./fields.ts). Who may act from which side, whether a line
 *   is supplied and priced, whether a receipt finds more than was sent, whether the phone
 *   is inside the branch's area — every rule is 0026's, and its refusal comes back
 *   through ./refusal.ts.
 *
 *   THE DECISION IS THE PATH: change, approve, reject, cancel, dispatch, receive and the
 *   two reversals are eight paths, and no body names a kind or a state. The order is
 *   named only in the path, whatever the body says.
 *
 *   THE DECISION IDS are minted by the console (I-1), and so is a new order's own id. A
 *   retried write is answered 409 already_recorded on branch_order_decision_pkey — 0026
 *   asks its own log first, so a dispatch's or a receipt's retry is never answered on the
 *   stock log's — and the console confirms it through the order's decisions.
 *
 * THREE THINGS OF ITS OWN:
 *
 *   A WRITE STATES WHERE IT ACTS FROM. An order has two sides: its branch places, changes
 *   and receives it; its supplier approves, sends and reverses (ADR-0034 §4). `facility_id`
 *   is always present: a facility, or null for someone acting for the organisation. Absent
 *   or empty is a 400, never read as organisation-wide, which would ask a branch worker's
 *   permission somewhere they have none — or, for an administrator, skip the position.
 *
 *   A POSITION IS STATED WHOLE, on the four writes a branch makes: `position` is always
 *   present, null where none was read, or an object of three decimal texts — latitude,
 *   longitude and the accuracy in metres — never numbers, so nothing passes through a
 *   float (facilities' rule, ADR-0028's step 2 addendum). Whether it is needed (B5), inside
 *   the area and precise enough is 0026's, through erp.assert_at_facility(); none is kept
 *   (B6).
 *
 *   A LINE CARRIES ON ONLY WHAT IT IS: an order line its pack and quantity — no price, which
 *   0026 takes at the moment the order was placed (ADR-0027 §8); a receipt line its line's
 *   number and the short and damaged quantities, both always stated. Anything else a client
 *   puts on a line is dropped, since 0026 refuses a line naming more.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import { day } from './branch-order-reports.ts';
import {
  facilityOf, form, listLimit, Malformed, noSuchRoute, ok, optionalText, routeOf, shaped, text, uuid, UUID,
  type Source,
} from './fields.ts';
import {
  PHOTO_MAX_BYTES, PHOTO_TYPES, type BranchOrderLine, type BranchReceiptLine, type PhotoType, type Position,
} from './branch-orders-db.ts';
import { Refusal } from './refusal.ts';

/** Decimal text, as ./purchase-orders.ts's. How many digits is 0026's rule. */
const QUANTITY = /^\d{1,40}(\.\d{1,40})?$/;

/** A latitude or longitude, as ./facilities.ts's: decimal text, up to 15 places. */
const COORDINATE = /^-?\d{1,3}(\.\d{1,15})?$/;

/** An accuracy in metres: decimal text, never negative. Within 100 is 0019's rule. */
const ACCURACY = /^\d{1,9}(\.\d{1,15})?$/;

/** An order or a receipt is a document of up to 200 lines, as module 8's (./purchase-orders.ts). */
export const DOCUMENT_LIMIT = 64 * 1024;

/** The writes on an order that exists, by their path. */
const ON_AN_ORDER: ReadonlySet<string> = new Set([
  'change', 'approve', 'reject', 'cancel', 'dispatch', 'receive', 'dispatch/reverse', 'receipt/reverse',
]);

/** A photo's body: 1 MiB of image is 1,398,104 characters of base64, with room for the rest. */
export const PHOTO_BODY_LIMIT = 1_500_000;

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** Standard base64, padded, to bytes: anything else, or nothing, or past 1 MiB, is malformed. */
export function photoBytes(source: Source, field: string): Uint8Array {
  const v = source[field];
  if (typeof v !== 'string' || v.length === 0 || !BASE64.test(v)) throw new Malformed(field);
  const binary = atob(v);
  if (binary.length === 0 || binary.length > PHOTO_MAX_BYTES) throw new Malformed(field);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Bytes to standard base64, a chunk at a time so a large photo never overflows the call stack. */
export function base64Of(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function photoType(source: Source): PhotoType {
  const v = source['content_type'];
  if (typeof v !== 'string' || !(PHOTO_TYPES as readonly string[]).includes(v)) throw new Malformed('content_type');
  return v as PhotoType;
}

/** The photos of an order (0045, ADR-0054): listed, one read whole, or one added by the branch side. */
async function photos(request: Request, actor: string, deps: Deps, branchOrderId: string, photoId: string | null): Promise<Reply> {
  if (request.method === 'GET') {
    const facilityId = facilityOf(request);
    if (photoId === null) return ok({ photos: await deps.db.deliveryPhotos(actor, facilityId, branchOrderId) });
    const photo = await deps.db.deliveryPhotoContent(actor, facilityId, photoId);
    // A photo of another order is no photo of this one, answered as 0045 answers a missing one.
    if (photo.branch_order_id !== branchOrderId) {
      throw new Refusal('P0002', `no delivery photo ${photoId}`, 'delivery_photo_exists', null, null);
    }
    return ok({
      photo: { photo_id: photo.photo_id, content_type: photo.content_type, sha256: photo.sha256, content_base64: base64Of(photo.content) },
    });
  }
  if (photoId !== null) return noSuchRoute;
  const b = await form(request, PHOTO_BODY_LIMIT);
  const id = uuid(b, 'photo_id');
  await deps.db.addDeliveryPhoto(actor, {
    photoId: id, facilityId: actingFrom(b), branchOrderId, receiptDecisionId: uuid(b, 'receipt_decision_id'),
    contentType: photoType(b), content: photoBytes(b, 'content_base64'),
  });
  return ok({ photo_id: id });
}

/** Where a write acts from: present, and a UUID or null for the organisation. Absent or empty is malformed. */
export function actingFrom(source: Source): string | null {
  if (!Object.hasOwn(source, 'facility_id')) throw new Malformed('facility_id');
  return source['facility_id'] === null ? null : uuid(source, 'facility_id');
}

/** The phone's position: present, and null or three decimal texts. */
export function position(source: Source): Position | null {
  if (!Object.hasOwn(source, 'position')) throw new Malformed('position');
  const p = source['position'];
  if (p === null) return null;
  if (typeof p !== 'object' || Array.isArray(p)) throw new Malformed('position');
  const s = p as Source;
  const field = (name: string, pattern: RegExp): string => {
    const v = s[name];
    if (typeof v !== 'string' || !pattern.test(v)) throw new Malformed(`position.${name}`);
    return v;
  };
  return {
    latitude: field('latitude', COORDINATE),
    longitude: field('longitude', COORDINATE),
    accuracy_m: field('accuracy_m', ACCURACY),
  };
}

function lineArray(source: Source): Source[] {
  const v = source['lines'];
  if (!Array.isArray(v) || v.length < 1 || v.length > 200) throw new Malformed('lines');
  return v.map((line: unknown, i: number) => {
    if (typeof line !== 'object' || line === null || Array.isArray(line)) throw new Malformed(`lines[${i}]`);
    return line as Source;
  });
}

function decimal(line: Source, field: string, i: number): string {
  const v = line[field];
  if (typeof v !== 'string' || !QUANTITY.test(v)) throw new Malformed(`lines[${i}].${field}`);
  return v;
}

/** An order's lines: 1 to 200, each a pack by id and a quantity as decimal text. */
function orderLines(source: Source): BranchOrderLine[] {
  return lineArray(source).map((l, i) => {
    const itemUnitId = l['item_unit_id'];
    if (typeof itemUnitId !== 'string' || !UUID.test(itemUnitId)) throw new Malformed(`lines[${i}].item_unit_id`);
    return { item_unit_id: itemUnitId, quantity: decimal(l, 'quantity', i) };
  });
}

/** An approval's lines: present, and null to approve as it stands, or the lines stated whole (B7). */
function approvedLines(source: Source): BranchOrderLine[] | null {
  if (!Object.hasOwn(source, 'lines')) throw new Malformed('lines');
  return source['lines'] === null ? null : orderLines(source);
}

/** A receipt's lines: every line sent, each its number and what was short and damaged. */
function receiptLines(source: Source): BranchReceiptLine[] {
  return lineArray(source).map((l, i) => {
    const lineNo = l['line_no'];
    if (typeof lineNo !== 'number' || !Number.isSafeInteger(lineNo) || lineNo < 1 || lineNo > 2147483647) {
      throw new Malformed(`lines[${i}].line_no`);
    }
    return { line_no: lineNo, short_quantity: decimal(l, 'short_quantity', i), damaged_quantity: decimal(l, 'damaged_quantity', i) };
  });
}

/** A page ends before a seq: decimal text of a positive int8. */
function beforeSeq(query: Source): string | null {
  const v = query['before'];
  if (v === undefined) return null;
  if (typeof v !== 'string' || !/^[1-9]\d{0,18}$/.test(v) || BigInt(v) > 9223372036854775807n) {
    throw new Malformed('before');
  }
  return v;
}

async function list(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const q = Object.fromEntries(new URL(request.url).searchParams);
  const limit = listLimit(q);
  const orders = await deps.db.branchOrders(s.personId, {
    facilityId: facilityOf(request),
    state: optionalText(q, 'state', 16),
    beforeSeq: beforeSeq(q),
    limit,
  });
  const last = orders[orders.length - 1];
  return ok({ orders, next_before: orders.length === limit && last !== undefined ? last.seq : null });
}

async function onAnOrder(request: Request, actor: string, deps: Deps, branchOrderId: string, action: string): Promise<Reply> {
  const b = await form(request, action === 'change' || action === 'approve' || action === 'receive' ? DOCUMENT_LIMIT : undefined);
  const decisionId = uuid(b, 'decision_id');
  const facilityId = actingFrom(b);
  const db = deps.db;
  switch (action) {
    case 'change':
      await db.changeBranchOrder(actor, {
        decisionId, facilityId, branchOrderId, expectedDecisionId: uuid(b, 'expected_decision_id'),
        lines: orderLines(b), note: optionalText(b, 'note', 500), position: position(b),
      });
      break;
    case 'approve':
      await db.approveBranchOrder(actor, {
        decisionId, facilityId, branchOrderId, expectedDecisionId: uuid(b, 'expected_decision_id'),
        lines: approvedLines(b), note: optionalText(b, 'note', 500),
      });
      break;
    case 'reject':
      await db.rejectBranchOrder(actor, { decisionId, facilityId, branchOrderId, note: text(b, 'note', 500) });
      break;
    case 'cancel':
      await db.cancelBranchOrder(actor, {
        decisionId, facilityId, branchOrderId, note: text(b, 'note', 500), position: position(b),
      });
      break;
    case 'dispatch':
      await db.dispatchBranchOrder(actor, {
        decisionId, facilityId, branchOrderId, note: optionalText(b, 'note', 500),
        overrideReason: optionalText(b, 'override_reason', 500),
      });
      break;
    case 'receive':
      await db.receiveBranchOrder(actor, {
        decisionId, facilityId, branchOrderId, lines: receiptLines(b), note: optionalText(b, 'note', 500),
        position: position(b),
      });
      break;
    default: {
      const input = {
        decisionId, facilityId, branchOrderId, note: text(b, 'note', 500),
        overrideReason: optionalText(b, 'override_reason', 500),
      };
      if (action === 'dispatch/reverse') await db.reverseBranchOrderDispatch(actor, input);
      else await db.reverseBranchOrderReceipt(actor, input);
    }
  }
  return ok({ decision_id: decisionId });
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'branch-orders');
  const actor = s.personId;

  if (request.method === 'GET') {
    if (path.length === 0) return list(request, s, deps);
    if (path.length === 1 && path[0] === 'catalogue') {
      const q = Object.fromEntries(new URL(request.url).searchParams);
      const catalogue = await deps.db.branchOrderCatalogue(actor, {
        facilityId: facilityOf(request), branchId: uuid(q, 'branch_id'), supplierId: uuid(q, 'supplier_id'),
      });
      return ok({ catalogue });
    }
    if (path.length === 1 && path[0] === 'quick-fill') {
      // Suggests lines; places nothing. The basis is 'last' or 'weekday', and the day an order
      // is for is calendar text, stated for a weekday and never defaulted (ADR-0051 §1).
      const q = Object.fromEntries(new URL(request.url).searchParams);
      const basis = q['basis'];
      if (basis !== 'last' && basis !== 'weekday') throw new Malformed('basis');
      const lines = await deps.db.branchOrderQuickFill(actor, {
        facilityId: facilityOf(request), supplierId: uuid(q, 'supplier_id'), basis,
        forDate: basis === 'weekday' || q['for_date'] !== undefined ? day(q, 'for_date') : null,
      });
      return ok({ lines });
    }
    if (path.length === 1) {
      const branchOrderId = uuid({ branch_order_id: path[0] }, 'branch_order_id');
      return ok({ order: await deps.db.getBranchOrder(actor, facilityOf(request), branchOrderId) });
    }
    if ((path.length === 2 || path.length === 3) && path[1] === 'photos' && path[0] !== 'catalogue') {
      const branchOrderId = uuid({ branch_order_id: path[0] }, 'branch_order_id');
      return photos(request, actor, deps, branchOrderId, path.length === 3 ? uuid({ photo_id: path[2] }, 'photo_id') : null);
    }
    return noSuchRoute;
  }

  // POST. The route is resolved before any field is read, so an unknown path is 404, not 400.
  if (path.length === 0) {
    const b = await form(request, DOCUMENT_LIMIT);
    const decisionId = uuid(b, 'decision_id');
    const branchOrderId = uuid(b, 'branch_order_id');
    await deps.db.placeBranchOrder(actor, {
      decisionId,
      branchOrderId,
      facilityId: actingFrom(b),
      branchId: uuid(b, 'branch_id'),
      supplierId: uuid(b, 'supplier_id'),
      lines: orderLines(b),
      note: optionalText(b, 'note', 500),
      position: position(b),
    });
    return ok({ decision_id: decisionId, branch_order_id: branchOrderId });
  }
  if (path.length === 2 && path[1] === 'photos' && path[0] !== 'catalogue') {
    return photos(request, actor, deps, uuid({ branch_order_id: path[0] }, 'branch_order_id'), null);
  }
  const action = path.slice(1).join('/');
  if (path.length < 2 || path[0] === 'catalogue' || !ON_AN_ORDER.has(action)) return noSuchRoute;
  const branchOrderId = uuid({ branch_order_id: path[0] }, 'branch_order_id');
  return onAnOrder(request, actor, deps, branchOrderId, action);
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const branchOrders = endpoint(['GET', 'POST'], shaped(dispatch));
