/**
 * Drivers and deliveries (Wave 4, ADR-0090): the dispatcher's board, usual routes, picking sheet
 * and performance, under "Deliveries"; the driver's own stops under "My deliveries".
 *
 * Every rule is 0080's; deliveries.ts keeps the console from offering what 0080 would refuse.
 * Every read states its day, Riyadh's, chosen on the page; nothing is asked on a timer. A
 * driver's position is read only when Delivered is pressed, and never shown or kept (W1).
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  DeliveryBoardRow, DriverPerformanceRow, DriverRouteRow, Failure, MyDeliveryRow, PickingLine,
} from '../api.ts';
import { isDay, MAX_PERIOD_DAYS, monthOf, rangePeriod, type PeriodProblem } from '../branch-order-reports.ts';
import { dayIn } from '../cash-purchases.ts';
import type { Ctx } from '../context.ts';
import {
  addStop, assignBody, boardActions, boardFacility, boardHoldsDecision, boardOrder, boardPlace, branchesToAdd, deliveredBody,
  deliveredShare, loadedBody, MAX_NOTE, MAX_ROUTE_STOPS, moveStop, removeStop, routeBody, routeHoldsDecision, sameRoute, setsRoutes,
  stopOf, stopOrder, stopSteps, stopsHoldStep, unassignBody, unloadReasonOf, type BoardPlace, type StopStep,
} from '../deliveries.ts';
import { formIds } from '../ids.ts';
import { label, localName, t, type Key, type Lang } from '../i18n.ts';
import { unitName } from '../items.ts';
import { pickingSheetDoc } from '../print.ts';
import { formatQuantity, workingFacility } from '../stock.ts';
import { formatRiyadh } from '../transfer-prices.ts';
import type { Done, PageHooks } from '../write.ts';
import { locateProblem, PositionHint, readPosition } from './BranchOrders.tsx';
import { PrintButton, usePrint } from './Print.tsx';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

type Banner = { tone: 'ok' | 'info'; text: string } | null;

/** A period refused before asking, in the report page's own words (BranchOrderReports.tsx). */
const PROBLEM_KEY: Readonly<Record<PeriodProblem, Key>> = {
  month: 'bor_problem_first',
  first: 'bor_problem_first',
  last: 'bor_problem_last',
  order: 'bor_problem_order',
  too_long: 'bor_problem_too_long',
};

const driverName = (lang: Lang, d: { full_name_en: string; full_name_ar: string }) =>
  localName(lang, { name_en: d.full_name_en, name_ar: d.full_name_ar });

const branchName = (lang: Lang, r: { branch_code: string; branch_name_en: string; branch_name_ar: string }) =>
  `${r.branch_code} — ${localName(lang, { name_en: r.branch_name_en, name_ar: r.branch_name_ar })}`;

/** The banner a page shows after one of its forms is answered. */
function bannerOf(lang: Lang, outcome: Parameters<Done>[0]): Banner {
  if (outcome === 'checked') return null;
  if (outcome === 'already') return { tone: 'info', text: t(lang, 'decision_already_recorded') };
  if (outcome === 'stale') return { tone: 'info', text: t(lang, 'dlv_stale') };
  return { tone: 'ok', text: t(lang, 'saved') };
}

/** How many of a page's forms have a request out or in doubt: while one does, the others are held. */
function useHeld(setBanner: (b: Banner) => void): PageHooks {
  const [held, setHeld] = useState(0);
  return { started: () => setBanner(null), doubt: (on) => setHeld((n) => n + (on ? 1 : -1)), held: held > 0 };
}

/** The drivers, for a choice: read once per page and place, where the page reads (0081). */
function useDrivers(ctx: Ctx, facilityId: string | null): {
  drivers: readonly DriverRouteRow[] | null; failure: Failure | null; reload: () => void;
} {
  const { api, onFailure } = ctx;
  const [drivers, setDrivers] = useState<readonly DriverRouteRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [ask, setAsk] = useState(0);
  useEffect(() => {
    let live = true;
    void api.driverRoutes(facilityId).then((answer) => {
      if (!live) return;
      if (answer.ok) {
        setDrivers(answer.value);
        setFailure(null);
      } else if (!onFailure(answer)) setFailure(answer);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, facilityId, ask]);
  return { drivers, failure, reload: () => setAsk((n) => n + 1) };
}

function SubNav({ lang, here }: { lang: Lang; here: 'board' | 'routes' | 'picking' | 'performance' }) {
  const links = [
    ['board', '#deliveries', 'dlv_board'],
    ['routes', '#deliveries/routes', 'dlv_routes'],
    ['picking', '#deliveries/picking', 'dlv_picking'],
    ['performance', '#deliveries/performance', 'dlv_performance'],
  ] as const;
  return (
    <p className="actions">
      {links.map(([id, href, key]) => (id === here
        ? <strong key={id}>{t(lang, key)}</strong>
        : <a key={id} href={href}>{t(lang, key)}</a>))}
    </p>
  );
}

// --- the board -------------------------------------------------------------------------

/**
 * The day's orders going out (0080's erp.delivery_board()), at the warehouse or factory worked
 * at or organisation-wide, each with its driver and stop; given out and taken back from here.
 */
export function DeliveryBoard({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const place = boardPlace(ctx.facilityId, workingFacility(ctx.data.facilities, ctx.facilityId));
  const facility = boardFacility(place);
  const [day, setDay] = useState(() => dayIn(new Date()));
  const [rows, setRows] = useState<readonly DeliveryBoardRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const page = useHeld(setBanner);
  const { drivers, failure: driversFailure } = useDrivers(ctx, facility);
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (place.kind === 'none' || !isDay(day)) return;
    const now = ++seq.current;
    const answer = await api.deliveryBoard(facility, day);
    if (now !== seq.current) return;
    if (answer.ok) {
      setRows(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) setFailure(answer);
  }, [api, onFailure, facility, day, place.kind]);

  useEffect(() => {
    setRows(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  const onDone: Done = (outcome) => {
    setBanner(bannerOf(lang, outcome));
    void load();
  };

  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'deliveries')}</h1></header>
      <SubNav lang={lang} here="board" />
      <p className="muted">{t(lang, 'dlv_board_hint')}</p>
      {place.kind === 'none' ? <Notice tone="info" text={t(lang, 'dlv_board_where')} /> : (
        <>
          <Field label={t(lang, 'dlv_run_date')}>
            <input type="date" dir="ltr" required value={day} disabled={page.held === true}
              onChange={(e) => { setBanner(null); setDay(e.target.value); }} />
          </Field>
          {banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
          {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
          {driversFailure ? <FailureNotice lang={lang} failure={driversFailure} /> : null}
          {rows === null ? (failure ? null : <Loading lang={lang} />) : rows.length === 0 ? <p className="muted">{t(lang, 'dlv_board_none')}</p> : (
            <table className="table">
              <thead>
                <tr>
                  <th>{t(lang, 'dlv_order')}</th><th>{t(lang, 'print_branch')}</th><th>{t(lang, 'dlv_driver')}</th>
                  <th>{t(lang, 'dlv_stop')}</th><th>{t(lang, 'dlv_state')}</th><th />
                </tr>
              </thead>
              <tbody>
                {boardOrder(rows).map((r) => (
                  <BoardRow key={r.branch_order_id} ctx={ctx} row={r} place={place} day={day} drivers={drivers}
                    onDone={onDone} page={page} />
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}

function BoardRow({ ctx, row, place, day, drivers, onDone, page }: {
  ctx: Ctx; row: DeliveryBoardRow; place: BoardPlace; day: string; drivers: readonly DriverRouteRow[] | null; onDone: Done; page: PageHooks;
}) {
  const { lang } = ctx;
  const actions = boardActions(row, ctx.deliveries, place);
  const given = row.driver_id !== null && row.delivery_state !== 'unassigned';
  return (
    <tr>
      <td>
        <a href={`#branch_orders/${row.branch_order_id}`}><bdi dir="ltr">{row.number}</bdi></a>
        <div className="muted">{label(lang, `bo_state_${row.order_state}`)}</div>
      </td>
      <td><bdi>{branchName(lang, row)}</bdi></td>
      <td>{given ? <bdi>{localName(lang, { name_en: row.driver_name_en ?? '', name_ar: row.driver_name_ar ?? '' })}</bdi> : '—'}</td>
      <td>{given && row.stop_no !== null ? <bdi dir="ltr">{row.stop_no}</bdi> : '—'}</td>
      <td>
        {row.delivery_state === null ? t(lang, 'dlv_not_given') : label(lang, `dlv_state_${row.delivery_state}`)}
        {row.loaded_at !== null ? <div className="muted">{t(lang, 'dlv_loaded_at', { at: formatRiyadh(lang, row.loaded_at) })}</div> : null}
        {row.delivered_at !== null ? <div className="muted">{t(lang, 'dlv_delivered_at', { at: formatRiyadh(lang, row.delivered_at) })}</div> : null}
      </td>
      <td>
        {actions.assign ? <AssignDelivery ctx={ctx} row={row} place={place} day={day} drivers={drivers} onDone={onDone} page={page} /> : null}
        {actions.unassign ? <UnassignDelivery ctx={ctx} row={row} place={place} day={day} onDone={onDone} page={page} /> : null}
        {actions.unload ? <UnloadDelivery ctx={ctx} row={row} place={place} day={day} onDone={onDone} page={page} /> : null}
      </td>
    </tr>
  );
}

/** An order given to a driver for the day (0080's erp.assign_delivery()); an empty stop is the usual route's. */
function AssignDelivery({ ctx, row, place, day, drivers, onDone, page }: {
  ctx: Ctx; row: DeliveryBoardRow; place: BoardPlace; day: string; drivers: readonly DriverRouteRow[] | null; onDone: Done; page: PageHooks;
}) {
  const { api, lang } = ctx;
  const given = row.driver_id !== null && row.delivery_state === 'assigned';
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [driverId, setDriverId] = useState(given ? row.driver_id! : '');
  const [stop, setStop] = useState(given && row.stop_no !== null ? String(row.stop_no) : '');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const facility = boardFacility(place);
  const w = useWrite(ctx, () => api.deliveryBoard(facility, day), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setNote('');
  }, (seen) => boardHoldsDecision(seen, row.branch_order_id, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    if (driverId === '') return setProblem(t(lang, 'dlv_choose_driver'));
    const s = stopOf(stop);
    if (!s.ok) return setProblem(t(lang, 'dlv_bad_stop'));
    setProblem(null);
    const id = row.branch_order_id;
    const body = assignBody(ids, { place, driverId, runDate: day, stopNo: s.value, note });
    void w.run(() => api.assignDelivery(id, body));
  }

  const verb = given ? 'dlv_reassign' : 'dlv_assign';
  if (!open) {
    return (
      <button type="button" className="primary" disabled={page.held === true} onClick={() => setOpen(true)}>{t(lang, verb)}</button>
    );
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'dlv_driver')}>
          <select required value={driverId} onChange={(e) => setDriverId(e.target.value)}>
            <option value="">{drivers === null ? t(lang, 'loading') : t(lang, 'dlv_choose_driver')}</option>
            {(drivers ?? []).map((d) => (
              <option key={d.driver_id} value={d.driver_id}>{d.employee_number} — {driverName(lang, d)}</option>
            ))}
          </select>
        </Field>
        <Field label={t(lang, 'dlv_stop')} hint={t(lang, 'dlv_stop_hint')}>
          <input type="text" inputMode="numeric" dir="ltr" value={stop} onChange={(e) => setStop(e.target.value)} />
        </Field>
        <Field label={t(lang, 'dlv_note')} hint={t(lang, 'dlv_note_optional')}>
          <input type="text" maxLength={MAX_NOTE} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, verb)}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** An order taken back from its driver before it is loaded (0080's erp.unassign_delivery()). */
function UnassignDelivery({ ctx, row, place, day, onDone, page }: {
  ctx: Ctx; row: DeliveryBoardRow; place: BoardPlace; day: string; onDone: Done; page: PageHooks;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const facility = boardFacility(place);
  const w = useWrite(ctx, () => api.deliveryBoard(facility, day), onDone, () => setIds(formIds(['decision_id'] as const)),
    (seen) => boardHoldsDecision(seen, row.branch_order_id, ids.decision_id), undefined, page);

  function press() {
    const id = row.branch_order_id;
    const body = unassignBody(ids, { place, note: '' });
    void w.run(() => api.unassignDelivery(id, body));
  }
  return (
    <>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <button type="button" disabled={w.locked} onClick={press}>{w.busy ? t(lang, 'saving') : t(lang, 'dlv_unassign')}</button>
    </>
  );
}

/** A loaded order taken back from its driver, saying why (0081's erp.unassign_delivery(), W5). */
function UnloadDelivery({ ctx, row, place, day, onDone, page }: {
  ctx: Ctx; row: DeliveryBoardRow; place: BoardPlace; day: string; onDone: Done; page: PageHooks;
}) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const facility = boardFacility(place);
  const w = useWrite(ctx, () => api.deliveryBoard(facility, day), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setReason('');
  }, (seen) => boardHoldsDecision(seen, row.branch_order_id, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const r = unloadReasonOf(reason);
    if (!r.ok) return setProblem(t(lang, 'dlv_unload_reason_needed'));
    setProblem(null);
    const id = row.branch_order_id;
    const body = unassignBody(ids, { place, note: r.value });
    void w.run(() => api.unassignDelivery(id, body));
  }

  if (!open) {
    return <button type="button" disabled={page.held === true} onClick={() => setOpen(true)}>{t(lang, 'dlv_unload')}</button>;
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'dlv_unload_reason')} hint={t(lang, 'dlv_unload_reason_hint')}>
          <input type="text" required maxLength={MAX_NOTE} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'dlv_unload')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

// --- usual routes ------------------------------------------------------------------------

/** Each driver's usual route (0080's erp.driver_routes()), changed organisation-wide only (W4). */
export function DriverRoutes({ ctx }: { ctx: Ctx }) {
  const { lang } = ctx;
  const { drivers, failure, reload } = useDrivers(ctx, null);
  const [banner, setBanner] = useState<Banner>(null);
  const page = useHeld(setBanner);
  const changes = setsRoutes(ctx.deliveries, ctx.facilityId);
  const onDone: Done = (outcome) => {
    setBanner(bannerOf(lang, outcome));
    reload();
  };
  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'dlv_routes')}</h1></header>
      <SubNav lang={lang} here="routes" />
      <p className="muted">{t(lang, 'dlv_routes_hint')}</p>
      {ctx.deliveries.dispatches && !changes ? <Notice tone="info" text={t(lang, 'dlv_routes_org_wide')} /> : null}
      {banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {drivers === null ? (failure ? null : <Loading lang={lang} />) : drivers.length === 0 ? <p className="muted">{t(lang, 'dlv_no_drivers')}</p> : (
        drivers.map((d) => <RouteCard key={d.driver_id} ctx={ctx} driver={d} changes={changes} onDone={onDone} page={page} />)
      )}
    </section>
  );
}

function RouteCard({ ctx, driver, changes, onDone, page }: {
  ctx: Ctx; driver: DriverRouteRow; changes: boolean; onDone: Done; page: PageHooks;
}) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [stops, setStops] = useState<readonly string[]>(() => driver.stops.map((s) => s.branch_id));
  const [adding, setAdding] = useState('');
  const [note, setNote] = useState('');
  const w = useWrite(ctx, () => api.driverRoutes(null), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setNote('');
  }, (seen) => routeHoldsDecision(seen, driver.driver_id, ids.decision_id), undefined, page);

  // The names a stop is shown by: the route's own, then the branches the person may choose.
  const names = new Map<string, string>();
  for (const s of driver.stops) names.set(s.branch_id, `${s.code} — ${localName(lang, s)}`);
  for (const f of ctx.data.facilities) if (!names.has(f.facility_id)) names.set(f.facility_id, `${f.code} — ${localName(lang, f)}`);

  function startEditing() {
    setStops(driver.stops.map((s) => s.branch_id));
    setAdding('');
    setOpen(true);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const id = driver.driver_id;
    const body = routeBody(ids, driver, stops, note);
    void w.run(() => api.setDriverRoute(id, body));
  }

  return (
    <article>
      <h2><bdi dir="ltr">{driver.employee_number}</bdi> — <bdi>{driverName(lang, driver)}</bdi></h2>
      {driver.stops.length === 0 ? <p className="muted">{t(lang, 'dlv_route_none')}</p> : (
        <ol>{driver.stops.map((s) => <li key={s.branch_id}><bdi>{s.code} — {localName(lang, s)}</bdi></li>)}</ol>
      )}
      {!changes ? null : !open ? (
        <p className="actions">
          <button type="button" disabled={page.held === true} onClick={startEditing}>{t(lang, 'dlv_route_change')}</button>
        </p>
      ) : (
        <form className="inline-form compact" onSubmit={submit}>
          <p className="muted">{t(lang, 'dlv_route_edit_hint', { max: String(MAX_ROUTE_STOPS) })}</p>
          {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
          {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
          <fieldset className="plain" disabled={w.locked}>
            {stops.length === 0 ? <p className="muted">{t(lang, 'dlv_route_cleared')}</p> : (
              <ol>
                {stops.map((id, i) => (
                  <li key={id}>
                    <bdi>{names.get(id) ?? id}</bdi>{' '}
                    <button type="button" disabled={i === 0} onClick={() => setStops(moveStop(stops, i, -1))}>{t(lang, 'dlv_up')}</button>
                    <button type="button" disabled={i === stops.length - 1} onClick={() => setStops(moveStop(stops, i, 1))}>{t(lang, 'dlv_down')}</button>
                    <button type="button" onClick={() => setStops(removeStop(stops, i))}>{t(lang, 'dlv_remove')}</button>
                  </li>
                ))}
              </ol>
            )}
            <Field label={t(lang, 'dlv_add_branch')}>
              <select value={adding} onChange={(e) => setAdding(e.target.value)}>
                <option value="">{t(lang, 'dlv_choose_branch')}</option>
                {branchesToAdd(ctx.data.facilities, stops).map((f) => (
                  <option key={f.facility_id} value={f.facility_id}>{f.code} — {localName(lang, f)}</option>
                ))}
              </select>
            </Field>
            <button type="button" disabled={adding === '' || stops.length >= MAX_ROUTE_STOPS}
              onClick={() => { setStops(addStop(stops, adding)); setAdding(''); }}>{t(lang, 'dlv_add')}</button>
            <Field label={t(lang, 'dlv_note')} hint={t(lang, 'dlv_note_optional')}>
              <input type="text" maxLength={MAX_NOTE} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <button type="submit" className="primary" disabled={w.busy || sameRoute(driver, stops)}>
              {w.busy ? t(lang, 'saving') : t(lang, 'dlv_route_save')}
            </button>
            <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
          </fieldset>
        </form>
      )}
    </article>
  );
}

// --- the picking sheet -------------------------------------------------------------------

/** What one driver's day holds, pack by pack (0080's erp.picking_sheet()), to pick and print. */
export function PickingSheet({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const facility = workingFacility(ctx.data.facilities, ctx.facilityId);
  const place = boardPlace(ctx.facilityId, facility);
  const { drivers, failure: driversFailure } = useDrivers(ctx, boardFacility(place));
  const [driverId, setDriverId] = useState('');
  const [day, setDay] = useState(() => dayIn(new Date()));
  const [rows, setRows] = useState<readonly PickingLine[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const printer = usePrint(lang);
  const seq = useRef(0);

  const from = boardFacility(place);
  const nowhere = place.kind === 'none';
  useEffect(() => {
    setRows(null);
    setFailure(null);
    if (nowhere || driverId === '' || !isDay(day)) return;
    const now = ++seq.current;
    void api.pickingSheet(from, driverId, day).then((answer) => {
      if (now !== seq.current) return;
      if (answer.ok) setRows(answer.value);
      else if (!onFailure(answer)) setFailure(answer);
    });
    return () => {
      seq.current++;
    };
  }, [api, onFailure, driverId, day, from, nowhere]);

  const driver = (drivers ?? []).find((d) => d.driver_id === driverId);
  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'dlv_picking')}</h1>
        <span className="actions">
          {rows !== null && rows.length > 0 && driver !== undefined ? (
            <PrintButton text={t(lang, 'dlv_print_picking')} onPrint={() => printer.print(() => pickingSheetDoc(
              { lang, units: ctx.data.units, now: new Date().toISOString() },
              { employee_number: driver.employee_number, name: driverName(lang, driver) }, day, rows,
              place.kind === 'supplier' ? facility ?? null : null))} />
          ) : null}
        </span>
      </header>
      <SubNav lang={lang} here="picking" />
      {place.kind === 'none' ? <Notice tone="info" text={t(lang, 'dlv_board_where')} /> : (
        <>
          {driversFailure ? <FailureNotice lang={lang} failure={driversFailure} /> : null}
          <Field label={t(lang, 'dlv_driver')}>
            <select value={driverId} onChange={(e) => setDriverId(e.target.value)}>
              <option value="">{drivers === null ? t(lang, 'loading') : t(lang, 'dlv_choose_driver')}</option>
              {(drivers ?? []).map((d) => <option key={d.driver_id} value={d.driver_id}>{d.employee_number} — {driverName(lang, d)}</option>)}
            </select>
          </Field>
          <Field label={t(lang, 'dlv_run_date')}>
            <input type="date" dir="ltr" required value={day} onChange={(e) => setDay(e.target.value)} />
          </Field>
          {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
          {driverId === '' ? <p className="muted">{t(lang, 'dlv_picking_hint')}</p>
            : rows === null ? (failure ? null : <Loading lang={lang} />)
            : rows.length === 0 ? <p className="muted">{t(lang, 'dlv_picking_none')}</p> : (
              <table className="table">
                <thead>
                  <tr><th>{t(lang, 'item_code')}</th><th>{t(lang, 'pack')}</th><th>{t(lang, 'quantity')}</th><th>{t(lang, 'print_orders')}</th></tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={`${r.item_id}:${r.item_unit_id}`}>
                      <td><bdi dir="ltr">{r.item_code}</bdi> — <bdi>{localName(lang, { name_en: r.item_name_en, name_ar: r.item_name_ar })}</bdi></td>
                      <td>{unitName(lang, ctx.data.units, r.unit_key)}</td>
                      <td><bdi dir="ltr">{formatQuantity(r.quantity)}</bdi></td>
                      <td><bdi dir="ltr">{r.orders}</bdi></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </>
      )}
      {printer.sheet}
    </section>
  );
}

// --- performance ---------------------------------------------------------------------------

/** How each driver did over chosen days (0080's erp.driver_performance()), organisation-wide. */
export function DriverPerformance({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const [first, setFirst] = useState(() => `${monthOf(new Date())}-01`);
  const [last, setLast] = useState(() => dayIn(new Date()));
  const [rows, setRows] = useState<readonly DriverPerformanceRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function show(e?: FormEvent) {
    e?.preventDefault();
    const p = rangePeriod(first, last);
    if (!p.ok) {
      setProblem(t(lang, PROBLEM_KEY[p.problem], { n: MAX_PERIOD_DAYS }));
      return;
    }
    setProblem(null);
    setBusy(true);
    const answer = await api.driverPerformance(p.period.from, p.period.to);
    setBusy(false);
    if (answer.ok) {
      setRows(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) setFailure(answer);
  }

  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'dlv_performance')}</h1></header>
      <SubNav lang={lang} here="performance" />
      <p className="muted">{t(lang, 'dlv_performance_hint')}</p>
      <form className="inline-form compact" onSubmit={(e) => void show(e)}>
        <Field label={t(lang, 'bor_first_day')}>
          <input type="date" dir="ltr" required value={first} onChange={(e) => setFirst(e.target.value)} />
        </Field>
        <Field label={t(lang, 'bor_last_day')}>
          <input type="date" dir="ltr" required value={last} onChange={(e) => setLast(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={busy}>{busy ? t(lang, 'loading') : t(lang, 'dlv_show')}</button>
      </form>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null ? null : rows.length === 0 ? <p className="muted">{t(lang, 'dlv_no_drivers')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'dlv_driver')}</th><th>{t(lang, 'dlv_stops')}</th><th>{t(lang, 'dlv_loaded')}</th>
              <th>{t(lang, 'dlv_delivered')}</th><th>{t(lang, 'dlv_with_differences')}</th><th>{t(lang, 'dlv_average_minutes')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const share = deliveredShare(r);
              return (
                <tr key={r.driver_id}>
                  <td><bdi>{driverName(lang, r)}</bdi></td>
                  <td><bdi dir="ltr">{r.stops}</bdi></td>
                  <td><bdi dir="ltr">{r.loaded}</bdi></td>
                  <td><bdi dir="ltr">{r.delivered}</bdi>{share === null ? null : <span className="muted"> ({share}%)</span>}</td>
                  <td><bdi dir="ltr">{r.with_differences}</bdi></td>
                  <td>{r.average_minutes === null ? '—' : <bdi dir="ltr">{r.average_minutes}</bdi>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

// --- the driver's own day ----------------------------------------------------------------------

/**
 * The driver's own stops for today, Riyadh's (0080's erp.my_deliveries()), in visiting order,
 * each with what it carries: Loaded once the order is sent, Delivered once loaded, at the branch.
 */
export function MyDeliveries({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const [day, setDay] = useState(() => dayIn(new Date()));
  const [stops, setStops] = useState<readonly MyDeliveryRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const page = useHeld(setBanner);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const now = ++seq.current;
    const answer = await api.myDeliveries(day);
    if (now !== seq.current) return;
    if (answer.ok) {
      setStops(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) setFailure(answer);
  }, [api, onFailure, day]);

  useEffect(() => {
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  const onDone: Done = (outcome) => {
    setBanner(bannerOf(lang, outcome));
    void load();
  };

  // Refresh reads Riyadh's today again, so a page left open past midnight shows the new day's
  // stops; it is held while a write is out or in doubt, which keeps the day that write read.
  function refresh() {
    setBanner(null);
    const today = dayIn(new Date());
    if (today !== day) {
      setStops(null);
      setDay(today);
    } else void load();
  }

  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'my_deliveries')}</h1>
        <span className="actions">
          <button type="button" disabled={page.held === true} onClick={refresh}>{t(lang, 'dlv_refresh')}</button>
        </span>
      </header>
      <p className="muted">{t(lang, 'dlv_mine_hint', { day })}</p>
      {banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {stops === null ? (failure ? null : <Loading lang={lang} />) : stops.length === 0 ? <p className="muted">{t(lang, 'dlv_mine_none')}</p> : (
        stopOrder(stops).map((s) => <StopCard key={s.branch_order_id} ctx={ctx} stop={s} day={day} onDone={onDone} page={page} />)
      )}
    </section>
  );
}

function StopCard({ ctx, stop, day, onDone, page }: { ctx: Ctx; stop: MyDeliveryRow; day: string; onDone: Done; page: PageHooks }) {
  const { lang } = ctx;
  const address = localName(lang, { name_en: stop.address_en ?? '', name_ar: stop.address_ar ?? '' });
  return (
    <article>
      <h2><bdi dir="ltr">{stop.stop_no}</bdi> · <bdi>{branchName(lang, stop)}</bdi></h2>
      <dl className="facts">
        {address !== '' ? <><dt>{t(lang, 'dlv_address')}</dt><dd><bdi className="multiline">{address}</bdi></dd></> : null}
        <dt>{t(lang, 'dlv_order')}</dt><dd><bdi dir="ltr">{stop.number}</bdi> · {label(lang, `bo_state_${stop.order_state}`)}</dd>
        <dt>{t(lang, 'dlv_state')}</dt><dd>{label(lang, `dlv_state_${stop.delivery_state}`)}</dd>
        {stop.loaded_at !== null ? <><dt>{t(lang, 'dlv_loaded')}</dt><dd>{formatRiyadh(lang, stop.loaded_at)}</dd></> : null}
        {stop.delivered_at !== null ? <><dt>{t(lang, 'dlv_delivered')}</dt><dd>{formatRiyadh(lang, stop.delivered_at)}</dd></> : null}
      </dl>
      <ul>
        {stop.lines.map((l) => (
          <li key={l.line_no}>
            <bdi dir="ltr">{formatQuantity(l.quantity)}</bdi> {unitName(lang, ctx.data.units, l.unit_key)} ·{' '}
            <bdi>{localName(lang, { name_en: l.item_name_en, name_ar: l.item_name_ar })}</bdi>
          </li>
        ))}
      </ul>
      {stopSteps(stop, ctx.deliveries).map((step) => (
        <StopStepButton key={step} ctx={ctx} stop={stop} step={step} day={day} onDone={onDone} page={page} />
      ))}
    </article>
  );
}

/** Loaded, or Delivered with the phone's position read on the press (0080's erp.mark_delivery()). */
function StopStepButton({ ctx, stop, step, day, onDone, page }: {
  ctx: Ctx; stop: MyDeliveryRow; step: StopStep; day: string; onDone: Done; page: PageHooks;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [problem, setProblem] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const w = useWrite(ctx, () => api.myDeliveries(day), onDone, () => setIds(formIds(['decision_id'] as const)),
    (seen) => stopsHoldStep(seen, stop.branch_order_id, step), undefined, page);

  async function press() {
    page.started?.();
    setProblem(null);
    const id = stop.branch_order_id;
    if (step === 'loaded') {
      const body = loadedBody(ids);
      void w.run(() => api.markLoaded(id, body));
      return;
    }
    setLocating(true);
    const where = await readPosition();
    setLocating(false);
    if (!where.ok) return setProblem(locateProblem(lang, where.reason));
    const body = deliveredBody(ids, where.value);
    void w.run(() => api.markDelivered(id, body));
  }

  return (
    <div>
      {step === 'delivered' ? <p className="muted">{t(lang, 'dlv_delivered_asks_position')}</p> : null}
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      <PositionHint lang={lang} failure={w.failure} />
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <p className="actions">
        <button type="button" className="primary" disabled={w.locked || locating} onClick={() => void press()}>
          {w.busy || locating ? t(lang, 'saving') : t(lang, step === 'loaded' ? 'dlv_mark_loaded' : 'dlv_mark_delivered')}
        </button>
      </p>
    </div>
  );
}
