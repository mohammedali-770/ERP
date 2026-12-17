/**
 * The branch-stock function: 0070's closing time route and its read over HTTP (Wave 3,
 * ADR-0080).
 *
 *   GET   /branch-stock/closings                     erp.branch_closings()
 *   POST  /branch-stock/closings/{facility_id}       erp.set_branch_closing()
 *   GET   /branch-stock/closing-counts/{facility_id} erp.branch_closing_count_due()     (0071)
 *   POST  /branch-stock/closing-counts/{facility_id} erp.record_branch_closing_count() (0071)
 *   POST  /branch-stock/waste/{facility_id}          erp.record_branch_waste()         (0072)
 *   GET   /branch-stock/waste/{facility_id}/{decision_id}/photos        erp.branch_waste_photos()
 *   GET   /branch-stock/waste/{facility_id}/{decision_id}/photos/{seq}  erp.branch_waste_photo_content()
 *   GET   /branch-stock/transfers/{facility_id}                         erp.branch_transfers()        (0073)
 *   GET   /branch-stock/transfers/{facility_id}/{transfer_id}           erp.branch_transfer_lines()
 *   GET   /branch-stock/transfer-branches/{facility_id}                 erp.branch_transfer_branches()
 *   POST  /branch-stock/transfers/{facility_id}                         erp.send_branch_transfer()
 *   POST  /branch-stock/transfers/{facility_id}/{transfer_id}/receive   erp.receive_branch_transfer()
 *   POST  /branch-stock/transfers/{facility_id}/{transfer_id}/cancel    erp.cancel_branch_transfer()
 *   GET   /branch-stock/usage/{facility_id}?from=&to=                   erp.branch_usage()            (0075, 0076)
 *   GET   /branch-stock/till-deductions                                 erp.till_deductions()         (0076)
 *   POST  /branch-stock/till-deductions/{facility_id}                   erp.set_till_deduction()
 *
 * As ./ordering-setup.ts's cut-offs, line for line where the routes allow:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed as
 *   its own argument (ADR-0025). No field of any body or query is read as an actor.
 *
 *   SHAPE ONLY is checked here (./fields.ts). A closing time is 'HH:MM' text, never a number
 *   or a moment; that it is a time of day, that it is a branch's, that a change does not move
 *   the day the branch is in — every rule is 0070's, and its refusal comes back through
 *   ./refusal.ts. So '24:00' reaches 0070 and is refused there by name.
 *
 *   THE BRANCH IS NAMED IN THE PATH, so no body can name another.
 *
 *   THE STAMP IS STATED: `expected_decision_id`, the decision read, or null for a branch that
 *   never had a closing time. Left out, or empty, it is a 400, never read as "none".
 *
 *   THE DECISION IDS are minted by the console (I-1). A retried write is answered 409
 *   already_recorded, and the console confirms it by reading the list: the branch's stamp is
 *   the lost decision, or it was used for another.
 *
 * The read asks at the query's `facility_id`, a branch reading only itself, or
 * organisation-wide without one.
 *
 * A CLOSING COUNT (0071, W3-A) names its branch in the path and states no day and no moment:
 * 0071 closes the last day the branch closed, within six hours of it, and refuses a later one
 * by name. Its lines carry on only a conversion and a quantity as decimal text, a count's two
 * fields. A retry is answered on stock_decision_pkey, as every stock route's.
 *
 * A WASTE OR A DAMAGE AT A BRANCH (0072, W3-B) names its branch in the path and carries its
 * photos with it, one to three, so the write-off and its pictures are one request and one
 * transaction: neither stands without the other. Its lines, moment, reason and override are
 * 0020's, read by ./stock.ts's own shape; each photo carries on only its type and its bytes as
 * standard base64, 1 byte to 1 MiB, ./branch-orders.ts's rule for a delivery photo. That a kind
 * is a waste or a damage, that each photo is the image its bytes say, and how many there are,
 * are 0072's to refuse by name. A photo answers whole as base64, as a delivery photo does.
 *
 * A TRANSFER BETWEEN BRANCHES (0073, W3-C) is acted on at the branch named in the path: sent and
 * cancelled from the sender, received at the receiver; the transfer and its step are the path, so
 * no body names a kind or a state. A sending's lines carry on only a conversion and a quantity as
 * decimal text, and its body names the branch it goes to. A receipt states, for each line sent,
 * its `line_no` as a JSON integer and what `received` as decimal text, "0" for nothing; whether
 * every line is stated once and none past what was sent are 0073's to refuse by name. A sending
 * is answered on stock_decision_pkey; a receipt and a cancellation on
 * branch_transfer_outcome_pkey.
 *
 * USAGE BETWEEN CLOSING COUNTS (0075, W3-E) is read at the branch named in the path, for a period
 * stated as two calendar days, `from` and `to`, as ./branch-order-reports.ts states one: never
 * defaulted, since "this week" is the console's, not the edge's UTC clock. How long a period may
 * be, and that only a branch has one, are 0075's refusals. Its figures pass as decimal text; since
 * 0076 they include `sold`, what the tills sold, and `unaccounted`, what is used less that.
 *
 * A BRANCH'S TILL SALES SWITCH (0076, W3-F) names its branch only in the path. `starts_on` is
 * stated: a calendar day to switch on from, or null to stop; left out it is a 400, never read as
 * either. That the day is not before the branch's own, that the branch has a closing time and is
 * a branch at all, are 0076's to refuse by name. The stamp is stated as a closing time's is, and a
 * retry is answered on till_deduction_decision_pkey. The read asks as the closings' read does.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import {
  facilityOf, form, Malformed, moment, noSuchRoute, ok, optionalText, routeOf, shaped, text, UUID, uuid, type Source,
} from './fields.ts';
import type { ClosingCountLine, WastePhoto } from './branch-stock-db.ts';
import { PHOTO_TYPES, type PhotoType } from './branch-orders-db.ts';
import { base64Of, PHOTO_BODY_LIMIT, photoBytes } from './branch-orders.ts';
import { DOCUMENT_LIMIT, lines } from './stock.ts';
import { day } from './branch-order-reports.ts';

/** 'HH:MM' in shape: which hours and minutes are a time of day is 0070's rule. */
const CLOSING = /^\d{2}:\d{2}$/;

function closing(source: Source): string {
  const v = source['closing'];
  if (typeof v !== 'string' || !CLOSING.test(v)) throw new Malformed('closing');
  return v;
}

/** 0020's quantity in shape: decimal text, never a number. That it is exact is 0020's rule. */
const QUANTITY = /^\d{1,40}(\.\d{1,40})?$/;

/** 1 to 500 count lines, as 0020's; only the conversion and the quantity go on. A bad line names itself. */
function countLines(source: Source): ClosingCountLine[] {
  const v = source['lines'];
  if (!Array.isArray(v) || v.length < 1 || v.length > 500) throw new Malformed('lines');
  return v.map((line: unknown, i: number) => {
    if (typeof line !== 'object' || line === null || Array.isArray(line)) throw new Malformed(`lines[${i}]`);
    const l = line as Source;
    const itemUnitId = l['item_unit_id'];
    if (typeof itemUnitId !== 'string' || !UUID.test(itemUnitId)) throw new Malformed(`lines[${i}].item_unit_id`);
    const quantity = l['quantity'];
    if (typeof quantity !== 'string' || !QUANTITY.test(quantity)) throw new Malformed(`lines[${i}].quantity`);
    return { item_unit_id: itemUnitId, quantity };
  });
}

/** A receipt: every line sent, its number and what arrived. Which lines, and how much, are 0073's. */
function receivedLines(source: Source): { line_no: number; received: string }[] {
  const v = source['lines'];
  if (!Array.isArray(v) || v.length < 1 || v.length > 500) throw new Malformed('lines');
  return v.map((line: unknown, i: number) => {
    if (typeof line !== 'object' || line === null || Array.isArray(line)) throw new Malformed(`lines[${i}]`);
    const l = line as Source;
    const no = l['line_no'];
    if (typeof no !== 'number' || !Number.isInteger(no) || no < 1 || no > 500) throw new Malformed(`lines[${i}].line_no`);
    const received = l['received'];
    if (typeof received !== 'string' || !QUANTITY.test(received)) throw new Malformed(`lines[${i}].received`);
    return { line_no: no, received };
  });
}

/** A write-off and its photos: up to three of a delivery photo's body, and a stock document. */
export const WASTE_BODY_LIMIT = 3 * PHOTO_BODY_LIMIT + DOCUMENT_LIMIT;

/** 1 to 3 photos, each only its type and its bytes. How many is 0072's to say past this shape. */
function wastePhotos(source: Source): WastePhoto[] {
  const v = source['photos'];
  if (!Array.isArray(v) || v.length < 1 || v.length > 3) throw new Malformed('photos');
  return v.map((photo: unknown, i: number) => {
    if (typeof photo !== 'object' || photo === null || Array.isArray(photo)) throw new Malformed(`photos[${i}]`);
    const p = photo as Source;
    const type = p['content_type'];
    if (typeof type !== 'string' || !(PHOTO_TYPES as readonly string[]).includes(type)) {
      throw new Malformed(`photos[${i}].content_type`);
    }
    let content: Uint8Array;
    try {
      content = photoBytes(p, 'content_base64');
    } catch {
      throw new Malformed(`photos[${i}].content_base64`);
    }
    return { contentType: type as PhotoType, content };
  });
}

/** A photo's place: 1, 2 or 3. */
function photoSeq(v: string): number {
  if (!/^[123]$/.test(v)) throw new Malformed('seq');
  return Number(v);
}

/** A switch's start: a calendar day, or null to stop. Absent is malformed, never read as either. */
function startsOn(source: Source): string | null {
  return source['starts_on'] === null ? null : day(source, 'starts_on');
}

function statedStamp(source: Source): string | null {
  // Only null is none: absent and empty fail uuid(), and are malformed.
  return source['expected_decision_id'] === null ? null : uuid(source, 'expected_decision_id');
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'branch-stock');
  const actor = s.personId;

  if (request.method === 'GET') {
    if (path.length === 1 && path[0] === 'closings') {
      return ok({ closings: await deps.db.branchClosings(actor, facilityOf(request)) });
    }
    if (path.length === 2 && path[0] === 'closing-counts') {
      const facilityId = uuid({ facility_id: path[1] }, 'facility_id');
      return ok({ due: await deps.db.closingCountDue(actor, facilityId) });
    }
    if ((path.length === 4 || path.length === 5) && path[0] === 'waste' && path[3] === 'photos') {
      const facilityId = uuid({ facility_id: path[1] }, 'facility_id');
      const decisionId = uuid({ decision_id: path[2] }, 'decision_id');
      if (path.length === 4) return ok({ photos: await deps.db.wastePhotos(actor, facilityId, decisionId) });
      const photo = await deps.db.wastePhotoContent(actor, facilityId, decisionId, photoSeq(path[4]!));
      return ok({
        photo: { seq: photo.seq, content_type: photo.content_type, sha256: photo.sha256, content_base64: base64Of(photo.content) },
      });
    }
    if (path.length === 2 && path[0] === 'transfers') {
      const facilityId = uuid({ facility_id: path[1] }, 'facility_id');
      return ok({ transfers: await deps.db.branchTransfers(actor, facilityId) });
    }
    if (path.length === 2 && path[0] === 'transfer-branches') {
      const facilityId = uuid({ facility_id: path[1] }, 'facility_id');
      return ok({ branches: await deps.db.transferBranches(actor, facilityId) });
    }
    if (path.length === 3 && path[0] === 'transfers') {
      const facilityId = uuid({ facility_id: path[1] }, 'facility_id');
      const transferId = uuid({ transfer_id: path[2] }, 'transfer_id');
      return ok({ lines: await deps.db.branchTransferLines(actor, facilityId, transferId) });
    }
    if (path.length === 2 && path[0] === 'usage') {
      const facilityId = uuid({ facility_id: path[1] }, 'facility_id');
      const q = Object.fromEntries(new URL(request.url).searchParams);
      return ok({ usage: await deps.db.branchUsage(actor, { facilityId, from: day(q, 'from'), to: day(q, 'to') }) });
    }
    if (path.length === 1 && path[0] === 'till-deductions') {
      return ok({ deductions: await deps.db.tillDeductions(actor, facilityOf(request)) });
    }
    return noSuchRoute;
  }

  // POST. The route is resolved before any field is read, so an unknown path is 404, not 400.
  if (path.length === 2 && path[0] === 'closings') {
    const facilityId = uuid({ facility_id: path[1] }, 'facility_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.setBranchClosing(actor, {
      decisionId, facilityId, closing: closing(b), expectedDecisionId: statedStamp(b), reason: text(b, 'reason', 500),
    });
    return ok({ decision_id: decisionId });
  }
  if (path.length === 2 && path[0] === 'till-deductions') {
    const facilityId = uuid({ facility_id: path[1] }, 'facility_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.setTillDeduction(actor, {
      decisionId, facilityId, startsOn: startsOn(b), expectedDecisionId: statedStamp(b), reason: text(b, 'reason', 500),
    });
    return ok({ decision_id: decisionId });
  }
  if (path.length === 2 && path[0] === 'closing-counts') {
    const facilityId = uuid({ facility_id: path[1] }, 'facility_id');
    const b = await form(request, 128 * 1024);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.recordClosingCount(actor, { decisionId, facilityId, lines: countLines(b), reason: text(b, 'reason', 500) });
    return ok({ decision_id: decisionId });
  }
  if (path.length === 2 && path[0] === 'waste') {
    const facilityId = uuid({ facility_id: path[1] }, 'facility_id');
    const b = await form(request, WASTE_BODY_LIMIT);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.recordBranchWaste(actor, {
      decisionId,
      facilityId,
      kind: text(b, 'kind', 32),
      occurredAt: moment(b, 'occurred_at'),
      lines: lines(b),
      reason: text(b, 'reason', 500),
      overrideReason: optionalText(b, 'override_reason', 500),
      photos: wastePhotos(b),
    });
    return ok({ decision_id: decisionId });
  }
  if (path.length === 2 && path[0] === 'transfers') {
    const facilityId = uuid({ facility_id: path[1] }, 'facility_id');
    const b = await form(request, 128 * 1024);
    const decisionId = uuid(b, 'decision_id');
    await deps.db.sendBranchTransfer(actor, {
      decisionId, facilityId, toFacilityId: uuid(b, 'to_facility_id'), lines: countLines(b), reason: text(b, 'reason', 500),
    });
    return ok({ decision_id: decisionId });
  }
  if (path.length === 4 && path[0] === 'transfers' && (path[3] === 'receive' || path[3] === 'cancel')) {
    const facilityId = uuid({ facility_id: path[1] }, 'facility_id');
    const transferId = uuid({ transfer_id: path[2] }, 'transfer_id');
    const b = await form(request, 128 * 1024);
    const decisionId = uuid(b, 'decision_id');
    if (path[3] === 'receive') {
      await deps.db.receiveBranchTransfer(actor, { decisionId, facilityId, transferId, lines: receivedLines(b) });
    } else {
      await deps.db.cancelBranchTransfer(actor, { decisionId, facilityId, transferId, reason: text(b, 'reason', 500) });
    }
    return ok({ decision_id: decisionId });
  }
  return noSuchRoute;
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const branchStock = endpoint(['GET', 'POST'], shaped(dispatch));
