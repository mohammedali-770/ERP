/**
 * Petty cash boxes over HTTP (0220, ADR-0068), under the payment-requests function:
 *
 *   GET   /payment-requests/petty-cash/boxes                        erp.petty_cash_boxes(), organisation-wide
 *   GET   /payment-requests/petty-cash/boxes/at/{facility_id}       erp.petty_cash_boxes(), at one facility
 *   GET   /payment-requests/petty-cash/boxes/{box_id}?from=         erp.get_petty_cash_box()
 *   GET   /payment-requests/petty-cash/boxes/{box_id}/spend-lists   erp.petty_cash_spend_lists()
 *   GET   /payment-requests/petty-cash/keepers/{facility_id}        erp.petty_cash_keepers()
 *   POST  /payment-requests/petty-cash/boxes                        erp.propose_petty_cash_box()
 *   POST  /payment-requests/petty-cash/boxes/{id}/approve           erp.decide_petty_cash_box(), box_approved
 *   POST  /payment-requests/petty-cash/boxes/{id}/reject            erp.decide_petty_cash_box(), box_rejected
 *   POST  /payment-requests/petty-cash/boxes/{id}/withdraw          erp.decide_petty_cash_box(), box_withdrawn
 *   POST  /payment-requests/petty-cash/boxes/{id}/retire            erp.decide_petty_cash_box(), box_retired
 *   POST  /payment-requests/petty-cash/spends                       erp.record_petty_cash_spend()
 *   POST  /payment-requests/petty-cash/spends/{id}/void             erp.void_petty_cash_spend()
 *   GET   /payment-requests/petty-cash/spends/{id}/photos           erp.petty_cash_receipts(), no bytes
 *   GET   /payment-requests/petty-cash/spends/{id}/photos/{seq}     erp.petty_cash_receipt_content(), base64
 *   GET   /payment-requests/petty-cash/top-ups                      erp.petty_cash_top_ups()
 *   POST  /payment-requests/petty-cash/top-ups                      erp.raise_petty_cash_top_up()
 *   POST  /payment-requests/petty-cash/top-ups/{id}/approve         erp.decide_petty_cash_top_up(), top_up_approved
 *   POST  /payment-requests/petty-cash/top-ups/{id}/reject          erp.decide_petty_cash_top_up(), top_up_rejected
 *   POST  /payment-requests/petty-cash/top-ups/{id}/cancel          erp.decide_petty_cash_top_up(), top_up_cancelled
 *   POST  /payment-requests/petty-cash/top-ups/{id}/handed-over     erp.decide_petty_cash_top_up(), top_up_handed_over
 *
 * The one part of finance that names a facility: a box is kept at one (the owner, 2026-12-17),
 * and its keeper reads and spends from it there. The facility is never read from a body field
 * named facility_id, which finance still never passes on: a box's place is box_facility_id on a
 * proposal, and a list at one facility names it in the path.
 *
 * SHAPE ONLY is checked here. Who may keep a box, whether a spend fits its cap and what is in
 * the box, whether a top-up is owed — every rule is 0220's, and its refusal comes back through
 * ./refusal.ts.
 *
 * A SPEND states its amount (a whole JSON number of halalas, more than nothing), its day
 * (calendar text), its expense category and cost centre (uuids), a description, and one to three
 * receipt photos, each {content_type, content_base64} of 1 byte to 2 MiB, in a body of up to
 * 9 MB. Whether each is a photo its bytes bear out is 0220's. A retry is 409 on
 * petty_cash_spend_pkey, a voiding's on petty_cash_spend_void_pkey.
 *
 * A TOP-UP names only its box: what it brings back is the float less what is in the box, which
 * 0220 works out. Handing it over states its day, its way and its reference (null for none); every
 * other decision states its reason (null for none). Nothing is paid from here: handing over
 * records cash or a transfer made by hand (CLAUDE.md §6). A retry is 409 on
 * petty_cash_box_decision_pkey or petty_cash_top_up_decision_pkey.
 */
import type { Deps, Reply } from './http.ts';
import { base64Of } from './branch-orders.ts';
import { day } from './branch-order-reports.ts';
import { form, Malformed, noSuchRoute, ok, optionalText, text, uuid, type Source } from './fields.ts';
import { COPY_BODY_LIMIT, copyBytes } from './maintenance.ts';
import type {
  DecidePettyCashBox, DecidePettyCashTopUp, PettyCashPhotoType, ProposePettyCashBox, RecordPettyCashSpend,
} from './payment-requests-db.ts';

/** Three photos of up to 2 MiB each, as base64, with room for the rest. */
export const SPEND_BODY_LIMIT = 3 * COPY_BODY_LIMIT;

const BOX_DECISIONS: Readonly<Record<string, DecidePettyCashBox['kind']>> = {
  approve: 'box_approved',
  reject: 'box_rejected',
  withdraw: 'box_withdrawn',
  retire: 'box_retired',
};

const TOP_UP_DECISIONS: Readonly<Record<string, DecidePettyCashTopUp['kind']>> = {
  approve: 'top_up_approved',
  reject: 'top_up_rejected',
  cancel: 'top_up_cancelled',
  'handed-over': 'top_up_handed_over',
};

const PHOTO_TYPES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp'];

/** Whole halalas as a JSON number, more than nothing. */
function money(source: Source, field: string): number {
  const v = source[field];
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1) throw new Malformed(field);
  return v;
}

/** A field that must be present: null says none. */
function stated<T>(source: Source, field: string, read: () => T): T | null {
  if (!(field in source)) throw new Malformed(field);
  return source[field] === null ? null : read();
}

function reason(b: Source): string | null {
  return stated(b, 'reason', () => text(b, 'reason', 500));
}

function boxProposed(b: Source): ProposePettyCashBox {
  return {
    decisionId: uuid(b, 'decision_id'), boxId: uuid(b, 'box_id'), boxFacilityId: uuid(b, 'box_facility_id'),
    code: text(b, 'code', 20), name: text(b, 'name', 80), keeperId: uuid(b, 'keeper_id'),
    floatMinor: money(b, 'float_minor'), capMinor: money(b, 'cap_minor'),
    expectedDecisionId: stated(b, 'expected_decision_id', () => uuid(b, 'expected_decision_id')),
    reason: reason(b),
  };
}

/** One to three receipt photos; each carries on only its type and bytes. */
function photos(b: Source): RecordPettyCashSpend['photos'] {
  const v = b['photos'];
  if (!Array.isArray(v) || v.length < 1 || v.length > 3) throw new Malformed('photos');
  return v.map((photo: unknown, i: number) => {
    if (typeof photo !== 'object' || photo === null || Array.isArray(photo)) throw new Malformed(`photos[${i}]`);
    const p = photo as Source;
    const type = p['content_type'];
    if (typeof type !== 'string' || !PHOTO_TYPES.includes(type)) throw new Malformed(`photos[${i}].content_type`);
    let content: Uint8Array;
    try {
      content = copyBytes(p, 'content_base64');
    } catch {
      throw new Malformed(`photos[${i}].content_base64`);
    }
    return { contentType: type as PettyCashPhotoType, content };
  });
}

function spendRecorded(b: Source): RecordPettyCashSpend {
  return {
    spendId: uuid(b, 'spend_id'), boxId: uuid(b, 'box_id'), amountMinor: money(b, 'amount_minor'),
    spentOn: day(b, 'spent_on'), expenseCategoryId: uuid(b, 'expense_category_id'),
    costCentreId: uuid(b, 'cost_centre_id'), description: text(b, 'description', 200), photos: photos(b),
  };
}

/** A receipt's place on its spend: 1, 2 or 3, from the path. */
function seqOf(v: string | undefined): number {
  if (v === undefined || !/^[1-3]$/.test(v)) throw new Malformed('seq');
  return Number(v);
}

/** GET under /petty-cash. */
export async function readPettyCash(q: Source, path: string[], actor: string, deps: Deps): Promise<Reply> {
  const db = deps.db;
  if (path[0] === 'boxes') {
    if (path.length === 1) return ok({ boxes: await db.pettyCashBoxes(actor, null) });
    if (path.length === 3 && path[1] === 'at') {
      return ok({ boxes: await db.pettyCashBoxes(actor, uuid({ facility_id: path[2] }, 'facility_id')) });
    }
    if (path.length === 2) {
      const boxId = uuid({ box_id: path[1] }, 'box_id');
      return ok({ box: await db.getPettyCashBox(actor, boxId, day(q, 'from')) });
    }
    if (path.length === 3 && path[2] === 'spend-lists') {
      return ok({ lists: await db.pettyCashSpendLists(actor, uuid({ box_id: path[1] }, 'box_id')) });
    }
    return noSuchRoute;
  }
  if (path[0] === 'keepers') {
    if (path.length !== 2) return noSuchRoute;
    return ok({ keepers: await db.pettyCashKeepers(actor, uuid({ facility_id: path[1] }, 'facility_id')) });
  }
  if (path[0] === 'top-ups') {
    if (path.length !== 1) return noSuchRoute;
    return ok({ top_ups: await db.pettyCashTopUps(actor) });
  }
  if (path[0] === 'spends' && path[2] === 'photos' && (path.length === 3 || path.length === 4)) {
    const spendId = uuid({ spend_id: path[1] }, 'spend_id');
    if (path.length === 3) return ok({ photos: await db.pettyCashReceipts(actor, spendId) });
    const seq = seqOf(path[3]);
    const photo = await db.pettyCashReceiptContent(actor, spendId, seq);
    return ok({ photo: { seq, content_type: photo.content_type, content_base64: base64Of(photo.content) } });
  }
  return noSuchRoute;
}

/** POST under /petty-cash. The route is resolved before any field is read. */
export async function writePettyCash(request: Request, path: string[], actor: string, deps: Deps): Promise<Reply> {
  const db = deps.db;
  if (path[0] === 'boxes') {
    if (path.length === 1) {
      const proposed = boxProposed(await form(request));
      await db.proposePettyCashBox(actor, proposed);
      return ok({ decision_id: proposed.decisionId, box_id: proposed.boxId });
    }
    const kind = path.length === 3 ? BOX_DECISIONS[path[2]!] : undefined;
    if (kind === undefined) return noSuchRoute;
    const boxId = uuid({ box_id: path[1] }, 'box_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    await db.decidePettyCashBox(actor, {
      decisionId, boxId, kind, expectedDecisionId: uuid(b, 'expected_decision_id'), reason: reason(b),
    });
    return ok({ decision_id: decisionId });
  }
  if (path[0] === 'spends') {
    if (path.length === 1) {
      const recorded = spendRecorded(await form(request, SPEND_BODY_LIMIT));
      await db.recordPettyCashSpend(actor, recorded);
      return ok({ spend_id: recorded.spendId });
    }
    if (path.length !== 3 || path[2] !== 'void') return noSuchRoute;
    const spendId = uuid({ spend_id: path[1] }, 'spend_id');
    const b = await form(request);
    await db.voidPettyCashSpend(actor, { spendId, reason: text(b, 'reason', 500) });
    return ok({ spend_id: spendId });
  }
  if (path[0] === 'top-ups') {
    if (path.length === 1) {
      const b = await form(request);
      const raised = { decisionId: uuid(b, 'decision_id'), topUpId: uuid(b, 'top_up_id'), boxId: uuid(b, 'box_id') };
      await db.raisePettyCashTopUp(actor, raised);
      return ok({ decision_id: raised.decisionId, top_up_id: raised.topUpId });
    }
    const kind = path.length === 3 ? TOP_UP_DECISIONS[path[2]!] : undefined;
    if (kind === undefined) return noSuchRoute;
    const topUpId = uuid({ top_up_id: path[1] }, 'top_up_id');
    const b = await form(request);
    const decisionId = uuid(b, 'decision_id');
    if (kind === 'top_up_handed_over') {
      const way = b['way'];
      if (way !== 'cash' && way !== 'bank_transfer') throw new Malformed('way');
      if (!('reference' in b)) throw new Malformed('reference');
      await db.decidePettyCashTopUp(actor, {
        decisionId, topUpId, kind, handedOn: day(b, 'handed_on'), way,
        reference: optionalText(b, 'reference', 100), reason: reason(b),
      });
    } else {
      await db.decidePettyCashTopUp(actor, {
        decisionId, topUpId, kind, handedOn: null, way: null, reference: null, reason: reason(b),
      });
    }
    return ok({ decision_id: decisionId });
  }
  return noSuchRoute;
}
