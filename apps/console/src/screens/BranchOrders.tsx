import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  BranchOrder, BranchOrderRow, BranchOrderState, CatalogueRow, CutoffRow, DeliveryPhotoRow, Failure, PlaceBranchOrderInput, Position,
  ViewerFacility,
} from '../api.ts';
import {
  approveBody, asksPosition, BRANCH_ORDER_STATES, branchOrderLines, branchReceiptLines, cancelBody, changeBody, dispatchBody,
  draftsOf, estimate, holdsDecision, MAX_BRANCH_ORDER_LINES, MAX_NOTE, orderActions, orderablePacks, placeBody, placesOrders,
  POSITION_REFUSALS, positionOf, receiveBody, rejectBody, reverseBody, sameLines, standingReceipt, stateMoved, WOULD_GO_NEGATIVE,
  type BranchLineProblem, type BranchReceiptProblem, type DraftBranchLine, type DraftReceiptLine, type OrderPlace,
} from '../branch-orders.ts';
import type { Ctx } from '../context.ts';
import { formatFactor, shortId } from '../format.ts';
import { formIds } from '../ids.ts';
import { label, localName, t, type Lang } from '../i18n.ts';
import { isUnanswered, unitName, writeOutcome } from '../items.ts';
import { branchOrderDoc, deliveryNoteDoc, hasDeliveryNote } from '../print.ts';
import { formatQuantity } from '../stock.ts';
import { formatMinor, formatRiyadh } from '../transfer-prices.ts';
import type { Done, PageHooks } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { PrintButton, usePrint } from './Print.tsx';
import { useFacilityStatus } from './StockList.tsx';
import { orderDayFor, quickFillDrafts } from '../ordering-help.ts';
import { useWrite } from './useWrite.tsx';
import {
  addPhotoBody, fitWithin, holdsPhoto, JPEG_QUALITIES, PHOTO_MAX_BYTES, photoSize, photoTarget, photoUrl, preparePhoto,
  type PreparedPhoto,
} from '../delivery-photos.ts';
import { quietRead } from '../refresh.ts';

type Banner = { tone: 'ok' | 'info'; text: string } | null;

/** Who recorded something: the person's own name, or a short id for anyone else (as on every history). */
function personLabel(ctx: Ctx, id: string): string {
  const { lang, data } = ctx;
  return id === data.person.person_id
    ? (localName(lang, { name_en: data.person.full_name_en, name_ar: data.person.full_name_ar }) || shortId(id))
    : shortId(id);
}

const branchName = (lang: Lang, r: { branch_name_en: string; branch_name_ar: string }) =>
  localName(lang, { name_en: r.branch_name_en, name_ar: r.branch_name_ar });
const supplierName = (lang: Lang, r: { supplier_name_en: string; supplier_name_ar: string }) =>
  localName(lang, { name_en: r.supplier_name_en, name_ar: r.supplier_name_ar });

function StateBadge({ lang, state }: { lang: Lang; state: BranchOrderState }) {
  const text = label(lang, `bo_state_${state}`);
  return state === 'pending' || state === 'dispatched' ? <strong>{text}</strong>
    : state === 'rejected' || state === 'cancelled' ? <em>{text}</em> : <span>{text}</span>;
}

/** Where the person works, as the page's heading says it; an office has no orders. */
function placeNotice(lang: Lang, place: OrderPlace) {
  return place.kind === 'none' ? <Notice tone="info" text={t(lang, 'bo_choose_place')} /> : null;
}

/** The facility worked at, read for its status where it can be: a closed one takes no new work (0019). */
function usePlaceOpen(ctx: Ctx, place: OrderPlace): boolean {
  const status = useFacilityStatus(ctx, place.kind === 'branch' || place.kind === 'supplier' ? place.facilityId : null);
  return status !== 'closed';
}

export type Located = { ok: true; value: Position | null } | { ok: false; reason: 'denied' | 'unavailable' };

/**
 * The phone's position, read once when the person presses the button, never watched, never kept.
 * Shared with the driver's Delivered (screens/Deliveries.tsx, ADR-0090 W1).
 */
export function readPosition(): Promise<Located> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      resolve({ ok: false, reason: 'unavailable' });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const v = positionOf(p.coords);
        resolve(v === null ? { ok: false, reason: 'unavailable' } : { ok: true, value: v });
      },
      (e) => resolve({ ok: false, reason: e.code === e.PERMISSION_DENIED ? 'denied' : 'unavailable' }),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
  });
}

/**
 * The phone's position, asked only when acting at the branch (B5); null otherwise, which the
 * edge requires stated.
 */
function locate(place: OrderPlace): Promise<Located> {
  if (!asksPosition(place)) return Promise.resolve({ ok: true, value: null });
  return readPosition();
}

export const locateProblem = (lang: Lang, reason: 'denied' | 'unavailable') =>
  t(lang, reason === 'denied' ? 'bo_position_denied' : 'bo_position_unavailable');

/** A position refusal, said as what to do about it, under the route's own words. */
export function PositionHint({ lang, failure }: { lang: Lang; failure: Failure | null }) {
  return failure !== null && failure.constraint !== null && POSITION_REFUSALS.has(failure.constraint)
    ? <Notice tone="info" text={t(lang, 'bo_position_hint')} /> : null;
}

function NoteField({ lang, value, onChange, required }: { lang: Lang; value: string; onChange: (v: string) => void; required: boolean }) {
  return (
    <Field label={t(lang, required ? 'bo_note_required' : 'bo_note')} hint={t(lang, required ? 'bo_note_required_hint' : 'bo_note_hint')}>
      <input type="text" required={required} maxLength={MAX_NOTE} value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

/**
 * The orders read from where the person works (erp.branch_orders(), 0026): a branch's, every
 * one sent to a warehouse or factory, or every one organisation-wide; newest placed first, one
 * state alone on asking. An order is placed from here and opened from its number.
 */
export function BranchOrdersList({ ctx }: { ctx: Ctx }) {
  const { api, lang } = ctx;
  const place = ctx.orderPlace;
  const facilityId = place.kind === 'none' ? undefined : place.facilityId;
  const open = usePlaceOpen(ctx, place);
  const places = placesOrders(place, ctx.branchOrders) && open;
  const [state, setState] = useState<BranchOrderState | ''>('');
  const [rows, setRows] = useState<readonly BranchOrderRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // Only the newest load may draw, as on the other lists.
  const seq = useRef(0);

  // The refresh tick (refresh.ts): read again quietly on it, keeping the rows shown, and never
  // while older pages the person opened are shown, which a first page would fold away.
  const lastTick = useRef(ctx.refreshTick);
  const paged = useRef(false);
  // An older page still being read: a quiet read now would drop its answer and leave the button held.
  const paging = useRef(false);

  useEffect(() => {
    const quiet = quietRead(lastTick.current, ctx.refreshTick);
    lastTick.current = ctx.refreshTick;
    if (quiet && (paged.current || paging.current)) return;
    paged.current = false;
    const mine = ++seq.current;
    if (!quiet) {
      setRows(null);
      setNext(null);
      setFailure(null);
      setLoadingMore(false);
    }
    if (facilityId === undefined) return;
    void api.branchOrders({ facilityId, state: state === '' ? null : state }).then((answer) => {
      if (mine !== seq.current) return;
      if (answer.ok) {
        setRows(answer.value.orders);
        setNext(answer.value.next_before);
      } else if (!ctx.onFailure(answer)) {
        setFailure(answer);
      }
    });
    return () => {
      seq.current++;
    };
  }, [api, facilityId, state, ctx.refreshTick]);

  async function older() {
    if (next === null || facilityId === undefined) return;
    const mine = ++seq.current;
    setLoadingMore(true);
    paging.current = true;
    const answer = await api.branchOrders({ facilityId, state: state === '' ? null : state, before: next });
    paging.current = false;
    if (mine !== seq.current) return;
    setLoadingMore(false);
    if (answer.ok) {
      paged.current = true;
      setRows((current) => [...(current ?? []), ...answer.value.orders]);
      setNext(answer.value.next_before);
    } else if (!ctx.onFailure(answer)) {
      setFailure(answer);
    }
  }

  if (place.kind === 'none') {
    return (
      <section>
        <header className="page-header"><h1>{t(lang, 'branch_orders')}</h1></header>
        {placeNotice(lang, place)}
      </section>
    );
  }

  return (
    <section>
      <header className="page-header">
        <h1>
          {place.kind === 'org' ? t(lang, 'branch_orders')
            : <>{t(lang, 'bo_orders_at', { code: place.facility.code })} — {localName(lang, place.facility)}</>}
        </h1>
        <div className="actions">
          {places ? <a className="button primary" href="#branch_orders/new">{t(lang, 'bo_place')}</a> : null}
        </div>
      </header>
      <p className="muted">{t(lang, place.kind === 'branch' ? 'bo_list_hint_branch' : place.kind === 'supplier' ? 'bo_list_hint_supplier' : 'bo_list_hint_org')}</p>
      {!open ? <Notice tone="info" text={t(lang, 'rule_facility_no_new_work')} />
        : !ctx.branchOrders.writes && !ctx.branchOrders.approves ? <Notice tone="info" text={t(lang, 'bo_read_only')} /> : null}

      <div className="filters">
        <select aria-label={t(lang, 'status')} value={state} onChange={(e) => setState(e.target.value as BranchOrderState | '')}>
          <option value="">{t(lang, 'bo_state_all')}</option>
          {BRANCH_ORDER_STATES.map((s) => <option key={s} value={s}>{label(lang, `bo_state_${s}`)}</option>)}
        </select>
      </div>

      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null && failure === null ? <Loading lang={lang} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, 'bo_none')}</p> : null}
      {rows !== null && rows.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'bo_number')}</th>
              <th>{t(lang, 'bo_for_date')}</th>
              {place.kind !== 'branch' ? <th>{t(lang, 'bo_branch')}</th> : null}
              {place.kind !== 'supplier' ? <th>{t(lang, 'bo_supplier')}</th> : null}
              <th>{t(lang, 'status')}</th>
              <th>{t(lang, 'bo_lines')}</th>
              <th>{t(lang, 'bo_total')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((o) => (
              <tr key={o.branch_order_id} className={o.state === 'rejected' || o.state === 'cancelled' ? 'retired' : undefined}>
                <td className="code"><a href={`#branch_orders/${o.branch_order_id}`} dir="ltr">{o.number}</a></td>
                <td className="code"><bdi dir="ltr">{o.for_date}</bdi></td>
                {place.kind !== 'branch' ? <td><bdi dir="ltr">{o.branch_code}</bdi> — {branchName(lang, o)}</td> : null}
                {place.kind !== 'supplier' ? <td><bdi dir="ltr">{o.supplier_code}</bdi> — {supplierName(lang, o)}</td> : null}
                <td><StateBadge lang={lang} state={o.state} /></td>
                <td>{o.line_count}</td>
                <td className="code"><bdi dir="ltr">{formatMinor(lang, o.total_minor, o.currency)}</bdi></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {next !== null ? (
        <button type="button" onClick={() => void older()} disabled={loadingMore}>
          {loadingMore ? t(lang, 'loading') : t(lang, 'older')}
        </button>
      ) : null}
    </section>
  );
}

/** A line as an order form holds it. */
interface FormLine extends DraftBranchLine {
  readonly key: string;
}

function lineProblemText(lang: Lang, p: BranchLineProblem): string {
  switch (p.kind) {
    case 'no_lines': return t(lang, 'bo_no_lines');
    case 'too_many': return t(lang, 'bo_too_many_lines', { n: MAX_BRANCH_ORDER_LINES });
    case 'pack': return t(lang, 'bo_line_pack', { line: p.line });
    case 'quantity': return t(lang, 'bo_line_quantity', { line: p.line });
    case 'repeat': return t(lang, 'bo_line_repeat', { line: p.line, first: p.first });
  }
}

/** The catalogue of what a branch may order from a supplier, read from where the person works. */
function useCatalogue(ctx: Ctx, facilityId: string | null, branchId: string, supplierId: string, wanted: boolean) {
  const { api } = ctx;
  const [catalogue, setCatalogue] = useState<readonly CatalogueRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  useEffect(() => {
    setCatalogue(null);
    setFailure(null);
    if (!wanted || branchId === '' || supplierId === '') return;
    let live = true;
    void api.branchOrderCatalogue({ facilityId, branchId, supplierId }).then((answer) => {
      if (!live) return;
      if (answer.ok) setCatalogue(answer.value);
      else if (!ctx.onFailure(answer)) setFailure(answer);
    });
    return () => {
      live = false;
    };
  }, [api, facilityId, branchId, supplierId, wanted]);
  return { catalogue, failure };
}

/**
 * An order's lines being written: each a pack the supplier supplies that has a price now, and
 * a quantity of packs. The price and the amount shown are the catalogue's now, an estimate:
 * 0026 prices the order at the moment it was placed. The branch's par, where it has one, is
 * shown beside its item, in the item's base unit.
 */
function LinesEditor({ ctx, catalogue, lines, setLines, keySeq }: {
  ctx: Ctx; catalogue: readonly CatalogueRow[]; lines: readonly FormLine[];
  setLines: (f: (ls: readonly FormLine[]) => readonly FormLine[]) => void; keySeq: { current: number };
}) {
  const { lang, data } = ctx;
  const packs = orderablePacks(catalogue);
  const byPack = new Map(catalogue.map((c) => [c.item_unit_id, c]));
  const unpriced = catalogue.length - packs.length;
  const change = (key: string, patch: Partial<DraftBranchLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const add = () => setLines((ls) => [...ls, { key: `l${++keySeq.current}`, itemUnitId: '', quantity: '' }]);
  const total = estimate(lines, catalogue);
  const unit = (key: string) => unitName(lang, data.units, key);

  if (packs.length === 0) return <Notice tone="info" text={t(lang, 'bo_nothing_to_order')} />;
  return (
    <>
      {lines.length === 0 ? <p className="muted">{t(lang, 'bo_no_lines')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>#</th><th>{t(lang, 'pack')}</th><th>{t(lang, 'quantity')}</th><th>{t(lang, 'bo_par')}</th>
              <th>{t(lang, 'bo_price_now')}</th><th>{t(lang, 'bo_amount')}</th><th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const c = byPack.get(l.itemUnitId);
              const one = estimate([l], catalogue);
              return (
                <tr key={l.key}>
                  <td>{i + 1}</td>
                  <td>
                    <select aria-label={t(lang, 'pack')} required value={l.itemUnitId}
                      onChange={(e) => change(l.key, { itemUnitId: e.target.value })}>
                      <option value="" disabled>—</option>
                      {/* A pack already on the order but no longer priced is shown, so the line reads; 0026 refuses it. */}
                      {c !== undefined && c.price_minor === null
                        ? <option value={c.item_unit_id} disabled>{c.code} — {localName(lang, c)} · {unit(c.unit_key)}</option> : null}
                      {packs.map((p) => (
                        <option key={p.item_unit_id} value={p.item_unit_id}>
                          {p.code} — {localName(lang, p)} · {unit(p.unit_key)} ({formatFactor(p.factor)} {unit(p.base_unit_key)})
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input aria-label={t(lang, 'quantity')} dir="ltr" inputMode="decimal" required maxLength={19}
                      value={l.quantity} onChange={(e) => change(l.key, { quantity: e.target.value })} />
                  </td>
                  <td>{c !== undefined && c.par !== null ? <><bdi dir="ltr">{formatQuantity(c.par)}</bdi> {unit(c.base_unit_key)}</> : '—'}</td>
                  <td className="code"><bdi dir="ltr">{c !== undefined && c.price_minor !== null ? formatMinor(lang, c.price_minor) : '—'}</bdi></td>
                  <td className="code"><bdi dir="ltr">{one === null ? '—' : formatMinor(lang, Number(one))}</bdi></td>
                  <td>
                    <button type="button" className="small" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                      {t(lang, 'remove')}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <div>
        <button type="button" className="small" onClick={add} disabled={lines.length >= MAX_BRANCH_ORDER_LINES}>{t(lang, 'bo_add_line')}</button>
      </div>
      {unpriced > 0 ? <p className="muted">{t(lang, 'bo_unpriced', { n: unpriced })}</p> : null}
      <p>
        {t(lang, 'bo_estimate')}: <strong><bdi dir="ltr">{total === null ? '—' : formatMinor(lang, Number(total))}</bdi></strong>
      </p>
      <p className="muted">{t(lang, 'bo_estimate_hint')}</p>
    </>
  );
}

const withKeys = (drafts: readonly DraftBranchLine[], keySeq: { current: number }): FormLine[] =>
  drafts.map((d) => ({ ...d, key: `l${++keySeq.current}` }));

/** The supplying facilities a branch may order from, read as their cut-offs are: open ones of its brand. */
function useSuppliers(ctx: Ctx, place: OrderPlace, branch: ViewerFacility | undefined) {
  const { api, data } = ctx;
  const [found, setFound] = useState<readonly CutoffRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const atBranch = place.kind === 'branch' ? place.facilityId : null;
  const readable = place.kind === 'branch' && ctx.ordering.seesCutoffs;
  useEffect(() => {
    setFound(null);
    setFailure(null);
    if (!readable || atBranch === null) return;
    let live = true;
    void api.orderCutoffs({ facilityId: atBranch, limit: 500 }).then((answer) => {
      if (!live) return;
      if (answer.ok) setFound(answer.value.cutoffs.filter((c) => c.status === 'open'));
      else if (!ctx.onFailure(answer)) setFailure(answer);
    });
    return () => {
      live = false;
    };
  }, [api, atBranch, readable]);
  // Organisation-wide, the session lists every facility: the branch's brand's warehouses and factories.
  if (place.kind === 'org') {
    const list = branch === undefined ? [] : data.facilities
      .filter((f) => (f.facility_type === 'warehouse' || f.facility_type === 'factory') && f.brand_id === branch.brand_id)
      .map((f) => ({ facility_id: f.facility_id, code: f.code, name_en: f.name_en, name_ar: f.name_ar }));
    return { suppliers: list, failure: null, readable: true, cutoffs: null };
  }
  const list = found === null ? null : found.map((c) => ({ facility_id: c.facility_id, code: c.code, name_en: c.name_en, name_ar: c.name_ar }));
  return { suppliers: list, failure, readable, cutoffs: found };
}

/**
 * A new order (0026's erp.place_branch_order()), placed at the branch or for the organisation:
 * one supplier, up to 200 lines of what it supplies and has a price for. At the branch the
 * phone's position is read when the order is sent, and checked against the branch's area;
 * nothing of it is kept. The order is numbered and dated by the supplier's cut-off.
 */
/**
 * Quick fill (0041, ADR-0051 §1): the lines of the branch's last order to this supplier, or
 * its usual for the weekday the order will be for, put in the form to check. Nothing is sent:
 * the person still places the order. Packs with no price now are left out and counted.
 */
function QuickFill({ ctx, facilityId, supplier, catalogue, hasLines, onFill, onPending }: {
  ctx: Ctx; facilityId: string | null; supplier: CutoffRow | undefined; catalogue: readonly CatalogueRow[];
  hasLines: boolean; onFill: (lines: DraftBranchLine[]) => void; onPending: (pending: boolean) => void;
}) {
  const { api, lang } = ctx;
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  if (supplier === undefined) return null;
  const forDate = orderDayFor(new Date(), supplier.tz_name, supplier.cutoff);
  const weekday = new Intl.DateTimeFormat(lang === 'ar' ? 'ar' : 'en-GB', { weekday: 'long', timeZone: 'UTC' })
    .format(new Date(`${forDate}T00:00:00Z`));

  async function fill(basis: 'last' | 'weekday') {
    if (busy || supplier === undefined) return;
    if (hasLines && !window.confirm(t(lang, 'qf_replace_confirm'))) return;
    // The form is held while the fill is out, so no line typed and no supplier chosen meanwhile
    // is overwritten by an answer about what the form said before.
    setBusy(true);
    onPending(true);
    setFailure(null);
    setSaid(null);
    const answer = await api.branchOrderQuickFill(facilityId, supplier.facility_id, basis, basis === 'weekday' ? forDate : null);
    setBusy(false);
    onPending(false);
    if (!answer.ok) {
      if (!ctx.onFailure(answer)) setFailure(answer);
      return;
    }
    if (answer.value.length === 0) return setSaid(t(lang, 'qf_none'));
    const { lines, dropped } = quickFillDrafts(answer.value, catalogue);
    onFill(lines);
    setSaid([t(lang, 'qf_filled', { n: answer.value[0]!.orders_read }), dropped > 0 ? t(lang, 'qf_dropped', { n: dropped }) : '']
      .filter((x) => x !== '').join(' '));
  }

  return (
    <div className="quick-fill">
      <p className="muted">{t(lang, 'qf_hint')}</p>
      <p className="actions">
        <button type="button" className="small" disabled={busy} onClick={() => void fill('last')}>{t(lang, 'qf_last')}</button>
        <button type="button" className="small" disabled={busy} onClick={() => void fill('weekday')}>{t(lang, 'qf_weekday', { day: weekday })}</button>
      </p>
      {said ? <Notice tone="info" text={said} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
    </div>
  );
}

export function BranchOrderNew({ ctx }: { ctx: Ctx }) {
  const { api, lang, data } = ctx;
  const place = ctx.orderPlace;
  const facilityId = place.kind === 'none' ? null : place.facilityId;
  const open = usePlaceOpen(ctx, place);
  const [ids, setIds] = useState(() => formIds(['decision_id', 'branch_order_id'] as const));
  const [chosenBranch, setChosenBranch] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [lines, setLines] = useState<readonly FormLine[]>([]);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [filling, setFilling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const keySeq = useRef(0);
  // The request as first sent: Retry resends exactly this, never the fields as they are now.
  const sent = useRef<PlaceBranchOrderInput | null>(null);
  // One request at a time: two quick Enters sent the same id twice (found in review, on stock).
  const out = useRef(false);
  const branchId = place.kind === 'branch' ? place.facilityId : chosenBranch;
  const branch = data.facilities.find((f) => f.facility_id === branchId && f.facility_type === 'branch');
  const { suppliers, failure: suppliersFailure, readable, cutoffs } = useSuppliers(ctx, place, branch);
  const { catalogue, failure: catalogueFailure } = useCatalogue(ctx, facilityId, branchId, supplierId, true);
  // A supplier chosen and lines typed are work: every way out of the page asks first (leave.ts).
  const { setLeaveGuard } = ctx;
  useEffect(() => {
    setLeaveGuard(() => lines.length > 0 || supplierId !== '');
    return () => setLeaveGuard(null);
  }, [setLeaveGuard, lines.length, supplierId]);

  if (place.kind === 'none') return <section><a href="#branch_orders">{t(lang, 'back')}</a>{placeNotice(lang, place)}</section>;
  if (place.kind === 'supplier') return <section><a href="#branch_orders">{t(lang, 'back')}</a><Notice tone="info" text={t(lang, 'bo_placed_at_branch')} /></section>;
  if (!open) return <Notice tone="info" text={t(lang, 'rule_facility_no_new_work')} />;
  if (!placesOrders(place, ctx.branchOrders)) return <Notice tone="info" text={t(lang, 'bo_read_only')} />;

  async function send(body: PlaceBranchOrderInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.placeBranchOrder(body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'saved' || outcome === 'already') {
      ctx.navigate({ screen: 'branch_order', branchOrderId: body.branch_order_id },
        outcome === 'already' ? t(lang, 'bo_already_recorded') : t(lang, 'bo_placed'));
      return;
    }
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!answer.ok && !ctx.onFailure(answer)) setFailure(answer);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (locating || busy) return;
    if (branchId === '') return setProblem(t(lang, 'bo_choose_branch'));
    if (supplierId === '') return setProblem(t(lang, 'bo_choose_supplier'));
    const built = branchOrderLines(lines);
    if (!built.ok) return setProblem(lineProblemText(lang, built.problem));
    setProblem(null);
    setLocating(true);
    const where = await locate(place);
    setLocating(false);
    if (!where.ok) return setProblem(locateProblem(lang, where.reason));
    void send(placeBody(ids, { facilityId, branchId, supplierId, lines: built.value, note, position: where.value }));
  }

  /** Is the order there? Then the lost attempt placed it. If not, nothing was recorded yet: new ids. */
  async function startOver() {
    setBusy(true);
    const found = await api.getBranchOrder(facilityId, ids.branch_order_id);
    setBusy(false);
    if (found.ok) {
      ctx.navigate({ screen: 'branch_order', branchOrderId: ids.branch_order_id }, t(lang, 'bo_already_recorded'));
    } else if (found.status === 'not_found') {
      setIds(formIds(['decision_id', 'branch_order_id'] as const));
      sent.current = null;
      setInDoubt(false);
      setFailure(null);
    } else if (!ctx.onFailure(found)) {
      setFailure(found);
    }
  }

  const locked = inDoubt || busy;
  const branches = data.facilities.filter((f) => f.facility_type === 'branch');
  const restart = (then: () => void) => {
    // Its lines are the supplier's packs: another supplier or branch starts them again.
    if (lines.length === 0 || window.confirm(t(lang, 'bo_change_supplier_confirm'))) {
      setLines([]);
      then();
    }
  };

  return (
    <section>
      <a href="#branch_orders">{t(lang, 'back')}</a>
      <h1>{t(lang, 'bo_place')}{place.kind === 'branch' ? <> · <bdi dir="ltr">{place.facility.code}</bdi></> : null}</h1>
      <p className="muted">{t(lang, place.kind === 'branch' ? 'bo_place_hint_branch' : 'bo_place_hint_org')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      <PositionHint lang={lang} failure={failure} />
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <form className="form" onSubmit={(e) => void submit(e)}>
        {/* Locked while a request is out, not only once it is in doubt: what Retry resends is what was on screen. */}
        <fieldset className="plain" disabled={locked || locating || filling}>
          {place.kind === 'org' ? (
            <Field label={t(lang, 'bo_branch')}>
              <select required value={chosenBranch} onChange={(e) => restart(() => { setChosenBranch(e.target.value); setSupplierId(''); })}>
                <option value="" disabled>—</option>
                {branches.map((b) => <option key={b.facility_id} value={b.facility_id}>{b.code} — {localName(lang, b)}</option>)}
              </select>
            </Field>
          ) : null}
          {!readable ? <Notice tone="info" text={t(lang, 'bo_needs_cutoffs')} /> : null}
          {suppliersFailure ? <FailureNotice lang={lang} failure={suppliersFailure} /> : null}
          {readable && branchId !== '' ? (
            suppliers === null ? <Loading lang={lang} /> : suppliers.length === 0 ? <Notice tone="info" text={t(lang, 'bo_no_suppliers')} /> : (
              <Field label={t(lang, 'bo_supplier')} hint={t(lang, 'bo_supplier_hint')}>
                <select required value={supplierId} onChange={(e) => restart(() => setSupplierId(e.target.value))}>
                  <option value="" disabled>—</option>
                  {suppliers.map((s) => <option key={s.facility_id} value={s.facility_id}>{s.code} — {localName(lang, s)}</option>)}
                </select>
              </Field>
            )
          ) : null}
          {catalogueFailure ? <FailureNotice lang={lang} failure={catalogueFailure} /> : null}
          {supplierId !== '' && catalogue === null && catalogueFailure === null ? <Loading lang={lang} /> : null}
          {/* A quick fill is read at the branch that places the order (0041), with its supplier's cut-off. */}
          {supplierId !== '' && catalogue !== null && cutoffs !== null
            ? <QuickFill ctx={ctx} facilityId={facilityId} supplier={cutoffs.find((s) => s.facility_id === supplierId)}
                catalogue={catalogue} hasLines={lines.length > 0}
                onFill={(drafts) => setLines(drafts.map((d) => ({ ...d, key: `l${++keySeq.current}` })))}
                onPending={setFilling} /> : null}
          {supplierId !== '' && catalogue !== null
            ? <LinesEditor ctx={ctx} catalogue={catalogue} lines={lines} setLines={setLines} keySeq={keySeq} /> : null}
          <NoteField lang={lang} value={note} onChange={setNote} required={false} />
          {asksPosition(place) ? <p className="muted">{t(lang, 'bo_position_asked')}</p> : null}
          <button type="submit" className="primary" disabled={busy || locating || filling || supplierId === ''}>
            {locating ? t(lang, 'bo_locating') : busy ? t(lang, 'saving') : t(lang, 'bo_place')}
          </button>
        </fieldset>
      </form>
    </section>
  );
}

/**
 * One order whole, read from where the person works (erp.get_branch_order()): its lines in
 * force at the price it was placed at, every decision about it, every receipt with what was
 * short and damaged; and, where the person may, the decisions its state admits from this side.
 */
export function BranchOrderPage({ ctx, branchOrderId }: { ctx: Ctx; branchOrderId: string }) {
  const { api, lang, data, onFailure } = ctx;
  const place = ctx.orderPlace;
  const facilityId = place.kind === 'none' ? undefined : place.facilityId;
  const open = usePlaceOpen(ctx, place);
  const [order, setOrder] = useState<BranchOrder | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  // How many of the page's forms have a request out or in doubt: the others are held meanwhile.
  const [held, setHeld] = useState(0);
  // True from a write's answer until the page has read what it left: no form is offered
  // meanwhile, as what it offers depends on the order's state (stock alerts' rule).
  const [reloading, setReloading] = useState(false);
  const [refusal, setRefusal] = useState<Failure | null>(null);
  const seq = useRef(0);
  const printer = usePrint(lang);

  const load = useCallback(async () => {
    if (facilityId === undefined) return;
    const mine = ++seq.current;
    const answer = await api.getBranchOrder(facilityId, branchOrderId);
    if (mine !== seq.current) return;
    if (answer.ok) {
      setOrder(answer.value);
      setFailure(null);
      setReloading(false);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure, facilityId, branchOrderId]);

  useEffect(() => {
    setOrder(null);
    setBanner(null);
    setRefusal(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  const afterWrite = (saved: string, already: string): Done => (outcome) => {
    setRefusal(null);
    setBanner(outcome === 'checked' ? null : outcome === 'already' ? { tone: 'info', text: already }
      : outcome === 'saved' ? { tone: 'ok', text: saved } : { tone: 'info', text: t(lang, 'bo_changed') });
    setReloading(true);
    void load();
  };
  const page: PageHooks = {
    started: () => {
      setBanner(null);
      setRefusal(null);
    },
    // A refusal saying the order moved on reads it again, so the page offers what its new
    // state takes; the refusal stays above it, since the form that showed it may be gone.
    refused: (f) => {
      if (!stateMoved(f)) return;
      setRefusal(f);
      setReloading(true);
      void load();
    },
    doubt: (on) => setHeld((n) => n + (on ? 1 : -1)),
    held: held > 0,
  };

  if (place.kind === 'none') return <section><a href="#branch_orders">{t(lang, 'back')}</a>{placeNotice(lang, place)}</section>;
  if (order === null) {
    return (
      <section>
        <a href="#branch_orders">{t(lang, 'back')}</a>
        {failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />}
      </section>
    );
  }

  const at = place.facilityId;
  const actions = orderActions(order, place, ctx.branchOrders, open);
  const unit = (key: string) => unitName(lang, data.units, key);
  const lineOf = new Map(order.lines.map((l) => [l.line_no, l]));
  const done = afterWrite(t(lang, 'saved'), t(lang, 'decision_already_recorded'));
  const receipt = standingReceipt(order);
  const forms = { ctx, order, facilityId: at, page, onDone: done };
  const printing = () => ({ lang, units: data.units, now: new Date().toISOString() });

  return (
    <section>
      <a href="#branch_orders">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1><bdi dir="ltr">{order.number}</bdi> · <StateBadge lang={lang} state={order.state} /></h1>
        <div className="actions">
          <PrintButton text={t(lang, 'print_order_button')} onPrint={() => printer.print(() => branchOrderDoc(printing(), order))} />
          {hasDeliveryNote(order) ? (
            <PrintButton text={t(lang, 'print_delivery_note_button')}
              onPrint={() => printer.print(() => deliveryNoteDoc(printing(), order, receipt))} />
          ) : null}
        </div>
      </header>
      {printer.sheet}
      {refusal ? <FailureNotice lang={lang} failure={refusal} /> : banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}

      <dl className="facts">
        <dt>{t(lang, 'bo_branch')}</dt><dd><bdi dir="ltr">{order.branch_code}</bdi> — {branchName(lang, order)}</dd>
        <dt>{t(lang, 'bo_supplier')}</dt><dd><bdi dir="ltr">{order.supplier_code}</bdi> — {supplierName(lang, order)}</dd>
        <dt>{t(lang, 'business_date')}</dt><dd><bdi dir="ltr">{order.business_date}</bdi></dd>
        <dt>{t(lang, 'bo_for_date')}</dt><dd><bdi dir="ltr">{order.for_date}</bdi></dd>
        <dt>{t(lang, 'bo_placed_by')}</dt><dd><span dir="ltr" title={order.placed_by}>{personLabel(ctx, order.placed_by)}</span> · {formatRiyadh(lang, order.placed_at)}</dd>
        <dt>{t(lang, 'bo_total')}</dt><dd><strong><bdi dir="ltr">{formatMinor(lang, order.total_minor, order.currency)}</bdi></strong></dd>
      </dl>
      <p className="muted">{t(lang, 'bo_priced_when_placed')}</p>

      <h2>{t(lang, 'bo_lines')}</h2>
      <table className="table">
        <thead>
          <tr>
            <th>#</th><th>{t(lang, 'item_code')}</th><th>{t(lang, 'pack')}</th><th>{t(lang, 'quantity')}</th>
            <th>{t(lang, 'bo_price')}</th><th>{t(lang, 'bo_amount')}</th>
          </tr>
        </thead>
        <tbody>
          {order.lines.map((l) => (
            <tr key={l.line_no}>
              <td>{l.line_no}</td>
              <td><bdi dir="ltr">{l.code}</bdi> — {localName(lang, l)}</td>
              <td>{unit(l.unit_key)} (<bdi dir="ltr">{formatFactor(l.factor)}</bdi> {unit(l.base_unit_key)})</td>
              <td><bdi dir="ltr">{formatQuantity(l.quantity)}</bdi></td>
              <td className="code"><bdi dir="ltr">{formatMinor(lang, l.price_minor, order.currency)}</bdi></td>
              <td className="code"><bdi dir="ltr">{formatMinor(lang, l.amount_minor, order.currency)}</bdi></td>
            </tr>
          ))}
        </tbody>
      </table>

      {reloading && failure !== null
        ? <button type="button" onClick={() => { setFailure(null); void load(); }}>{t(lang, 'reload')}</button>
        : reloading ? <Loading lang={lang} /> : null}
      {!reloading ? (
        <div className="actions order-decisions">
          {actions.change ? <ChangeOrder {...forms} /> : null}
          {actions.approve ? <ApproveOrder {...forms} /> : null}
          {actions.reject ? <RejectOrder {...forms} /> : null}
          {actions.cancel ? <CancelOrder {...forms} /> : null}
          {actions.dispatch ? <DispatchOrder {...forms} /> : null}
          {actions.reverseDispatch ? <ReverseDispatch {...forms} /> : null}
          {actions.reverseReceipt ? <ReverseReceipt {...forms} /> : null}
        </div>
      ) : null}
      {!reloading && actions.receive ? <ReceiveOrder {...forms} /> : null}

      <h2>{t(lang, 'bo_receipts')}</h2>
      {order.receipts.length === 0 ? <p className="muted">{t(lang, 'bo_no_receipts')}</p> : (
        <table className="table">
          <thead>
            <tr><th>{t(lang, 'decided_at')}</th><th>{t(lang, 'bo_lines')}</th><th>{t(lang, 'bo_note')}</th><th>{t(lang, 'decided_by')}</th></tr>
          </thead>
          <tbody>
            {order.receipts.map((r) => (
              <tr key={r.decision_id} className={r.reversed_by_decision_id === null ? undefined : 'retired'}>
                <td>
                  {formatRiyadh(lang, r.decided_at)}
                  {r.reversed_by_decision_id !== null
                    ? <div><em>{t(lang, 'bo_receipt_reversed')}{r.reversed_at !== null ? <> · {formatRiyadh(lang, r.reversed_at)}</> : null}</em></div>
                    : r === receipt ? <div className="muted">{t(lang, 'bo_receipt_standing')}</div> : null}
                </td>
                <td>
                  {r.lines.map((x) => {
                    const l = lineOf.get(x.line_no);
                    const pack = l ? unit(l.unit_key) : '';
                    return (
                      <div key={x.line_no}>
                        {x.line_no}. {l ? <bdi dir="ltr">{l.code}</bdi> : null}{' '}
                        {t(lang, 'bo_receipt_line', {
                          received: formatQuantity(x.received_quantity), short: formatQuantity(x.short_quantity),
                          damaged: formatQuantity(x.damaged_quantity), pack,
                        })}
                      </div>
                    );
                  })}
                </td>
                <td><bdi>{r.note ?? '—'}</bdi></td>
                <td dir="ltr" title={r.actor_id}>{personLabel(ctx, r.actor_id)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {!reloading ? <DeliveryPhotos {...forms} open={open} /> : null}

      <h2>{t(lang, 'history')}</h2>
      <table className="table">
        <thead>
          <tr><th>{t(lang, 'decided_at')}</th><th>{t(lang, 'decision')}</th><th>{t(lang, 'bo_note')}</th><th>{t(lang, 'decided_by')}</th></tr>
        </thead>
        <tbody>
          {order.decisions.map((d) => (
            <tr key={d.decision_id}>
              <td>{formatRiyadh(lang, d.decided_at)}</td>
              <td>
                {label(lang, `kind_${d.kind}`)}
                {d.stock_decision_id !== null && ctx.seesStock && at !== null && at === order.supplier_id
                  ? <div><a href={`#current_stock/decisions/${d.stock_decision_id}`}>{t(lang, 'bo_stock_movement')}</a></div> : null}
              </td>
              <td><bdi>{d.note ?? '—'}</bdi></td>
              <td dir="ltr" title={d.actor_id}>{personLabel(ctx, d.actor_id)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

interface FormProps {
  readonly ctx: Ctx;
  readonly order: BranchOrder;
  /** Where the person acts from: a facility, or null for the organisation. Stated on every write. */
  readonly facilityId: string | null;
  readonly page: PageHooks;
  readonly onDone: Done;
}

/**
 * A waiting order's lines, stated again whole (0026's erp.change_branch_order()), against the
 * decision read; it keeps its number, its day and its price moment. At the branch the phone's
 * position is read when it is sent.
 */
function ChangeOrder({ ctx, order, facilityId, page, onDone }: FormProps) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const keySeq = useRef(0);
  const [lines, setLines] = useState<readonly FormLine[]>(() => withKeys(draftsOf(order), keySeq));
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const { catalogue, failure: catalogueFailure } = useCatalogue(ctx, facilityId, order.branch_id, order.supplier_id, open);
  const w = useWrite(ctx, () => ctx.api.getBranchOrder(facilityId, order.branch_order_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setNote('');
  }, (seen) => holdsDecision(seen, ids.decision_id), undefined, page);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (locating || w.locked) return;
    const built = branchOrderLines(lines);
    if (!built.ok) return setProblem(lineProblemText(lang, built.problem));
    setProblem(null);
    page.started?.();
    setLocating(true);
    const where = await locate(ctx.orderPlace);
    setLocating(false);
    if (!where.ok) return setProblem(locateProblem(lang, where.reason));
    const id = order.branch_order_id;
    const body = changeBody(ids, { facilityId, expectedDecisionId: order.as_of_decision_id, lines: built.value, note, position: where.value });
    void w.run(() => api.changeBranchOrder(id, body));
  }

  if (!open) {
    return <button type="button" disabled={page.held} onClick={() => { setLines(withKeys(draftsOf(order), keySeq)); setOpen(true); }}>{t(lang, 'bo_change')}</button>;
  }
  return (
    <form className="inline-form" onSubmit={(e) => void submit(e)}>
      <h3>{t(lang, 'bo_change')}</h3>
      <p className="muted">{t(lang, 'bo_change_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      <PositionHint lang={lang} failure={w.failure} />
      {catalogueFailure ? <FailureNotice lang={lang} failure={catalogueFailure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <fieldset className="plain" disabled={locating}>
          {catalogue === null ? <Loading lang={lang} />
            : <LinesEditor ctx={ctx} catalogue={catalogue} lines={lines} setLines={setLines} keySeq={keySeq} />}
          <NoteField lang={lang} value={note} onChange={setNote} required={false} />
          <button type="submit" className="primary" disabled={w.busy || catalogue === null}>
            {locating ? t(lang, 'bo_locating') : w.busy ? t(lang, 'saving') : t(lang, 'bo_change')}
          </button>
          <button type="button" onClick={() => setOpen(false)}>{t(lang, 'back')}</button>
        </fieldset>
      </fieldset>
    </form>
  );
}

/**
 * The supplier's approval (0026's erp.approve_branch_order()), against the decision read. The
 * lines start as the branch stated them; the supplier may reduce, raise or add (B7). Lines left
 * as they were approve the order as it stands, and say so: `lines` is null.
 */
function ApproveOrder({ ctx, order, facilityId, page, onDone }: FormProps) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const keySeq = useRef(0);
  const [lines, setLines] = useState<readonly FormLine[]>(() => withKeys(draftsOf(order), keySeq));
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const { catalogue, failure: catalogueFailure } = useCatalogue(ctx, facilityId, order.branch_id, order.supplier_id, open);
  const w = useWrite(ctx, () => ctx.api.getBranchOrder(facilityId, order.branch_order_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setNote('');
  }, (seen) => holdsDecision(seen, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    const built = branchOrderLines(lines);
    if (!built.ok) return setProblem(lineProblemText(lang, built.problem));
    setProblem(null);
    const id = order.branch_order_id;
    const body = approveBody(ids, { facilityId, expectedDecisionId: order.as_of_decision_id, lines: sameLines(order, built.value) ? null : built.value, note });
    void w.run(() => api.approveBranchOrder(id, body));
  }

  if (!open) {
    return <button type="button" className="primary" disabled={page.held} onClick={() => { setLines(withKeys(draftsOf(order), keySeq)); setOpen(true); }}>{t(lang, 'bo_approve')}</button>;
  }
  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'bo_approve')}</h3>
      <p className="muted">{t(lang, 'bo_approve_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {catalogueFailure ? <FailureNotice lang={lang} failure={catalogueFailure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        {catalogue === null ? <Loading lang={lang} />
          : <LinesEditor ctx={ctx} catalogue={catalogue} lines={lines} setLines={setLines} keySeq={keySeq} />}
        <NoteField lang={lang} value={note} onChange={setNote} required={false} />
        <button type="submit" className="primary" disabled={w.busy || catalogue === null}>{w.busy ? t(lang, 'saving') : t(lang, 'bo_approve')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'back')}</button>
      </fieldset>
    </form>
  );
}

/** The supplier says no, saying why (0026's erp.reject_branch_order()). */
function RejectOrder({ ctx, order, facilityId, page, onDone }: FormProps) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [note, setNote] = useState('');
  const w = useWrite(ctx, () => ctx.api.getBranchOrder(facilityId, order.branch_order_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setNote('');
  }, (seen) => holdsDecision(seen, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    const id = order.branch_order_id;
    const body = rejectBody(ids, { facilityId, note });
    void w.run(() => api.rejectBranchOrder(id, body));
  }

  if (!open) return <button type="button" className="danger" disabled={page.held} onClick={() => { setNote(''); setOpen(true); }}>{t(lang, 'bo_reject')}</button>;
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'bo_reject_hint')}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <NoteField lang={lang} value={note} onChange={setNote} required />
        <button type="submit" className="danger" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'bo_reject')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'back')}</button>
      </fieldset>
    </form>
  );
}

/**
 * Withdrawn, saying why (0026's erp.cancel_branch_order()): by its branch while it waits, the
 * phone's position read there; by its supplier once approved. Nothing is cancelled once sent.
 */
function CancelOrder({ ctx, order, facilityId, page, onDone }: FormProps) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const w = useWrite(ctx, () => ctx.api.getBranchOrder(facilityId, order.branch_order_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setNote('');
  }, (seen) => holdsDecision(seen, ids.decision_id), undefined, page);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (locating || w.locked) return;
    setProblem(null);
    page.started?.();
    // Only a waiting order is cancelled at its branch: an approved one is the supplier's to cancel.
    setLocating(true);
    const where = order.state === 'pending' ? await locate(ctx.orderPlace) : { ok: true as const, value: null };
    setLocating(false);
    if (!where.ok) return setProblem(locateProblem(lang, where.reason));
    const id = order.branch_order_id;
    const body = cancelBody(ids, { facilityId, note, position: where.value });
    void w.run(() => api.cancelBranchOrder(id, body));
  }

  if (!open) return <button type="button" className="danger" disabled={page.held} onClick={() => { setNote(''); setOpen(true); }}>{t(lang, 'bo_cancel')}</button>;
  return (
    <form className="inline-form compact" onSubmit={(e) => void submit(e)}>
      <p className="muted">{t(lang, order.state === 'pending' ? 'bo_cancel_hint_branch' : 'bo_cancel_hint_supplier')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      <PositionHint lang={lang} failure={w.failure} />
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <fieldset className="plain" disabled={locating}>
          <NoteField lang={lang} value={note} onChange={setNote} required />
          <button type="submit" className="danger" disabled={w.busy}>
            {locating ? t(lang, 'bo_locating') : w.busy ? t(lang, 'saving') : t(lang, 'bo_cancel')}
          </button>
          <button type="button" onClick={() => setOpen(false)}>{t(lang, 'back')}</button>
        </fieldset>
      </fieldset>
    </form>
  );
}

/** Below zero only with the override and its reason (D1), offered once a send or a reversal is refused for it. */
function OverrideField({ ctx, failure, value, onChange }: { ctx: Ctx; failure: Failure | null; value: string; onChange: (v: string) => void }) {
  const { lang } = ctx;
  return (
    <>
      {failure?.constraint === WOULD_GO_NEGATIVE ? <Notice tone="info" text={t(lang, ctx.stockOverride ? 'override_offer' : 'override_not_held')} /> : null}
      {ctx.stockOverride ? (
        <Field label={t(lang, 'override_reason')} hint={t(lang, 'override_reason_hint')}>
          <input type="text" maxLength={MAX_NOTE} value={value} onChange={(e) => onChange(e.target.value)} />
        </Field>
      ) : null}
    </>
  );
}

/**
 * Sent, whole (0026's erp.dispatch_branch_order()): the lines leave the supplier's stock now,
 * in one stock decision under this one's id (B1). Nothing changes after; a mistake is reversed.
 */
function DispatchOrder({ ctx, order, facilityId, page, onDone }: FormProps) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [note, setNote] = useState('');
  const [override, setOverride] = useState('');
  const w = useWrite(ctx, () => ctx.api.getBranchOrder(facilityId, order.branch_order_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setNote('');
    setOverride('');
  }, (seen) => holdsDecision(seen, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    const id = order.branch_order_id;
    const body = dispatchBody(ids, { facilityId, note, overrideReason: ctx.stockOverride ? override : '' });
    void w.run(() => api.dispatchBranchOrder(id, body));
  }

  if (!open) return <button type="button" className="primary" disabled={page.held} onClick={() => { setNote(''); setOpen(true); }}>{t(lang, 'bo_dispatch')}</button>;
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'bo_dispatch_hint')}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <NoteField lang={lang} value={note} onChange={setNote} required={false} />
        <OverrideField ctx={ctx} failure={w.failure} value={override} onChange={setOverride} />
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'bo_dispatch')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'back')}</button>
      </fieldset>
    </form>
  );
}

function receiptProblemText(lang: Lang, p: BranchReceiptProblem): string {
  switch (p.kind) {
    case 'short': return t(lang, 'bo_receipt_short_bad', { line: p.line });
    case 'damaged': return t(lang, 'bo_receipt_damaged_bad', { line: p.line });
    case 'more_than_sent': return t(lang, 'bo_receipt_more_than_sent', { line: p.line });
  }
}

/**
 * What arrived (0026's erp.receive_branch_order()), at the branch, the phone's position read
 * there: for every line sent, what was short and what was damaged, blank where none. The
 * shortage goes back into the supplier's stock; damage moves nothing, the sender's loss (B2).
 */
function ReceiveOrder({ ctx, order, facilityId, page, onDone }: FormProps) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [typed, setTyped] = useState<Readonly<Record<number, DraftReceiptLine>>>({});
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const w = useWrite(ctx, () => ctx.api.getBranchOrder(facilityId, order.branch_order_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setTyped({});
    setNote('');
  }, (seen) => holdsDecision(seen, ids.decision_id), undefined, page);
  // What was typed is work: every way out of the page asks first (leave.ts).
  const { setLeaveGuard } = ctx;
  const dirty = Object.values(typed).some((v) => v.short.trim() !== '' || v.damaged.trim() !== '') || note.trim() !== '';
  useEffect(() => {
    setLeaveGuard(() => dirty);
    return () => setLeaveGuard(null);
  }, [setLeaveGuard, dirty]);

  const set = (lineNo: number, patch: Partial<DraftReceiptLine>) =>
    setTyped((m) => ({ ...m, [lineNo]: { short: '', damaged: '', ...m[lineNo], ...patch } }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (locating || w.locked) return;
    const built = branchReceiptLines(order, typed);
    if (!built.ok) return setProblem(receiptProblemText(lang, built.problem));
    setProblem(null);
    page.started?.();
    setLocating(true);
    const where = await locate(ctx.orderPlace);
    setLocating(false);
    if (!where.ok) return setProblem(locateProblem(lang, where.reason));
    const id = order.branch_order_id;
    const body = receiveBody(ids, { facilityId, lines: built.value, note, position: where.value });
    void w.run(() => api.receiveBranchOrder(id, body));
  }

  const unit = (key: string) => unitName(lang, ctx.data.units, key);
  return (
    <form className="inline-form" onSubmit={(e) => void submit(e)}>
      <h2>{t(lang, 'bo_receive')}</h2>
      <p className="muted">{t(lang, 'bo_receive_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      <PositionHint lang={lang} failure={w.failure} />
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <fieldset className="plain" disabled={locating}>
          <table className="table">
            <thead>
              <tr><th>#</th><th>{t(lang, 'item_code')}</th><th>{t(lang, 'bo_sent')}</th><th>{t(lang, 'bo_short')}</th><th>{t(lang, 'bo_damaged')}</th></tr>
            </thead>
            <tbody>
              {order.lines.map((l) => (
                <tr key={l.line_no}>
                  <td>{l.line_no}</td>
                  <td><bdi dir="ltr">{l.code}</bdi> — {localName(lang, l)}</td>
                  <td><bdi dir="ltr">{formatQuantity(l.quantity)}</bdi> {unit(l.unit_key)}</td>
                  <td>
                    <input aria-label={t(lang, 'bo_short')} dir="ltr" inputMode="decimal" maxLength={19} placeholder="0"
                      value={typed[l.line_no]?.short ?? ''} onChange={(e) => set(l.line_no, { short: e.target.value })} />
                  </td>
                  <td>
                    <input aria-label={t(lang, 'bo_damaged')} dir="ltr" inputMode="decimal" maxLength={19} placeholder="0"
                      value={typed[l.line_no]?.damaged ?? ''} onChange={(e) => set(l.line_no, { damaged: e.target.value })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <NoteField lang={lang} value={note} onChange={setNote} required={false} />
          {asksPosition(ctx.orderPlace) ? <p className="muted">{t(lang, 'bo_position_asked')}</p> : null}
          <button type="submit" className="primary" disabled={w.busy}>
            {locating ? t(lang, 'bo_locating') : w.busy ? t(lang, 'saving') : t(lang, 'bo_receive')}
          </button>
        </fieldset>
      </fieldset>
    </form>
  );
}

/** A dispatch taken back whole (0026's erp.reverse_branch_order_dispatch()): the stock returns, the order is approved again (B3). */
function ReverseDispatch({ ctx, order, facilityId, page, onDone }: FormProps) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [note, setNote] = useState('');
  const [override, setOverride] = useState('');
  const w = useWrite(ctx, () => ctx.api.getBranchOrder(facilityId, order.branch_order_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setNote('');
    setOverride('');
  }, (seen) => holdsDecision(seen, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    const id = order.branch_order_id;
    const body = reverseBody(ids, { facilityId, note, overrideReason: ctx.stockOverride ? override : '' });
    void w.run(() => api.reverseBranchOrderDispatch(id, body));
  }

  if (!open) return <button type="button" className="danger" disabled={page.held} onClick={() => { setNote(''); setOpen(true); }}>{t(lang, 'bo_reverse_dispatch')}</button>;
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'bo_reverse_dispatch_hint')}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <NoteField lang={lang} value={note} onChange={setNote} required />
        <OverrideField ctx={ctx} failure={w.failure} value={override} onChange={setOverride} />
        <button type="submit" className="danger" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'bo_reverse_dispatch')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'back')}</button>
      </fieldset>
    </form>
  );
}

/**
 * The standing receipt taken back whole (0026's erp.reverse_branch_order_receipt()): its
 * return to the supplier's stock is reversed too, and the order is sent again, to be received
 * anew (B3).
 */
function ReverseReceipt({ ctx, order, facilityId, page, onDone }: FormProps) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [note, setNote] = useState('');
  const [override, setOverride] = useState('');
  const w = useWrite(ctx, () => ctx.api.getBranchOrder(facilityId, order.branch_order_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setNote('');
    setOverride('');
  }, (seen) => holdsDecision(seen, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    const id = order.branch_order_id;
    const body = reverseBody(ids, { facilityId, note, overrideReason: ctx.stockOverride ? override : '' });
    void w.run(() => api.reverseBranchOrderReceipt(id, body));
  }

  if (!open) return <button type="button" className="danger" disabled={page.held} onClick={() => { setNote(''); setOpen(true); }}>{t(lang, 'bo_reverse_receipt')}</button>;
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'bo_reverse_receipt_hint')}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <NoteField lang={lang} value={note} onChange={setNote} required />
        <OverrideField ctx={ctx} failure={w.failure} value={override} onChange={setOverride} />
        <button type="submit" className="danger" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'bo_reverse_receipt')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'back')}</button>
      </fieldset>
    </form>
  );
}

/**
 * Shrinks a photo in the browser before it is sent: drawn at most 1600 pixels on its longest
 * side and saved as JPEG, at lower qualities until it is within 0045's 1 MiB. Drawing it again
 * also leaves behind what the camera wrote into the file, the place it was taken included.
 */
export async function shrinkPhoto(file: File): Promise<PreparedPhoto> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return { ok: false, problem: 'not_an_image' };
  }
  const size = fitWithin(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const g = canvas.getContext('2d');
  if (g === null) return { ok: false, problem: 'not_an_image' };
  g.drawImage(bitmap, 0, 0, size.width, size.height);
  bitmap.close();
  for (const quality of JPEG_QUALITIES) {
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', quality));
    if (blob === null) return { ok: false, problem: 'not_an_image' };
    if (blob.size <= PHOTO_MAX_BYTES) return preparePhoto(new Uint8Array(await blob.arrayBuffer()));
  }
  return { ok: false, problem: 'too_large' };
}

/**
 * An order's delivery photos (0045, ADR-0054): listed where the order is read, each opened only
 * when asked for, and up to three added by the branch side to a receipt that names something
 * short or damaged.
 */
function DeliveryPhotos({ ctx, order, facilityId, page, onDone, open }: FormProps & { readonly open: boolean }) {
  const { api, lang, onFailure } = ctx;
  const [photos, setPhotos] = useState<readonly DeliveryPhotoRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [shown, setShown] = useState<Readonly<Record<string, string>>>({});
  const seq = useRef(0);
  const orderId = order.branch_order_id;

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const answer = await api.deliveryPhotos(facilityId, orderId);
    if (mine !== seq.current) return;
    if (answer.ok) {
      setPhotos(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure, facilityId, orderId]);

  // Read again whenever the page has read the order again: after any write, a photo's included.
  useEffect(() => {
    void load();
    return () => {
      seq.current++;
    };
  }, [load, order]);

  async function show(photoId: string) {
    if (shown[photoId] !== undefined) {
      setShown(({ [photoId]: _, ...rest }) => rest);
      return;
    }
    const answer = await api.deliveryPhoto(facilityId, orderId, photoId);
    if (answer.ok) setShown((s) => ({ ...s, [photoId]: photoUrl(answer.value) }));
    else if (!onFailure(answer)) setFailure(answer);
  }

  if (photos === null) return failure ? <FailureNotice lang={lang} failure={failure} /> : null;
  const target = photoTarget(order, ctx.orderPlace, ctx.branchOrders, open, photos);
  if (photos.length === 0 && target === null) return null;
  return (
    <>
      <h2>{t(lang, 'bo_photos')}</h2>
      <p className="muted">{t(lang, 'bo_photos_hint')}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {photos.length === 0 ? <p className="muted">{t(lang, 'bo_photos_none')}</p> : (
        <table className="table">
          <thead>
            <tr><th>#</th><th>{t(lang, 'decided_at')}</th><th>{t(lang, 'decided_by')}</th><th /></tr>
          </thead>
          <tbody>
            {photos.map((p) => (
              <tr key={p.photo_id} className={p.receipt_reversed ? 'retired' : undefined}>
                <td>{p.seq}</td>
                <td>
                  {formatRiyadh(lang, p.added_at)}
                  {p.receipt_reversed ? <div><em>{t(lang, 'bo_photo_of_reversed')}</em></div> : null}
                </td>
                <td dir="ltr" title={p.added_by}>{personLabel(ctx, p.added_by)}</td>
                <td>
                  <button type="button" onClick={() => void show(p.photo_id)}>
                    {t(lang, shown[p.photo_id] !== undefined ? 'bo_photo_hide' : 'bo_photo_show')} · {photoSize(p.byte_size)}
                  </button>
                  {shown[p.photo_id] !== undefined ? (
                    <div><img className="delivery-photo" src={shown[p.photo_id]} alt={t(lang, 'bo_photo_alt', { n: String(p.seq), number: order.number })} /></div>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {target !== null ? <AddPhoto ctx={ctx} order={order} facilityId={facilityId} page={page} onDone={onDone} receiptId={target.decision_id} /> : null}
    </>
  );
}

/** One photo added to the standing receipt (0045's erp.add_delivery_photo()), known by its own id. */
function AddPhoto({ ctx, order, facilityId, page, onDone, receiptId }: FormProps & { readonly receiptId: string }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['photo_id'] as const));
  const [photo, setPhoto] = useState<PreparedPhoto | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [fileKey, setFileKey] = useState(0);
  const w = useWrite(ctx, () => ctx.api.deliveryPhotos(facilityId, order.branch_order_id), onDone, () => {
    setIds(formIds(['photo_id'] as const));
    setPhoto(null);
    setFileKey((k) => k + 1);
  }, (seen) => holdsPhoto(seen, ids.photo_id), undefined, page);

  async function pick(file: File | undefined) {
    setPhoto(null);
    if (file === undefined) return;
    setPreparing(true);
    setPhoto(await shrinkPhoto(file));
    setPreparing(false);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (photo === null || !photo.ok) return;
    const id = order.branch_order_id;
    const body = addPhotoBody(ids, { facilityId, receiptDecisionId: receiptId, photo });
    void w.run(() => api.addDeliveryPhoto(id, body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'bo_photo_choose')}>
          <input key={fileKey} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" disabled={preparing}
            onChange={(e) => void pick(e.target.files?.[0])} />
        </Field>
        {preparing ? <p className="muted">{t(lang, 'bo_photo_preparing')}</p>
          : photo === null ? null
          : photo.ok ? <p className="muted">{t(lang, 'bo_photo_ready', { size: photoSize(photo.bytes) })}</p>
          : <Notice tone="info" text={t(lang, `bo_photo_${photo.problem}`)} />}
        <button type="submit" disabled={w.busy || preparing || photo === null || !photo.ok}>
          {w.busy ? t(lang, 'saving') : t(lang, 'bo_photo_add')}
        </button>
      </fieldset>
    </form>
  );
}
