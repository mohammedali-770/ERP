import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { CostCentreRow, Failure, InvoiceToPay, PaymentRequest, PaymentRequestBudget, PaymentRequestRow, PaymentSplitRow, PossibleRepeat, RaisePaymentRequestInput } from '../api.ts';
import { leftToSplit, maySplit, percentPlaced, splitBody, splitHolds, splitShares, splitStamp, SPLIT_MAX_PARTS, type SplitLine, type SplitMode } from '../payment-split.ts';
import { activeOnly } from '../spend-lists.ts';
import { budgetWarning } from '../budgets.ts';
import { isDay } from '../branch-order-reports.ts';
import { dayIn } from '../cash-purchases.ts';
import type { Ctx } from '../context.ts';
import { shortId } from '../format.ts';
import { formIds } from '../ids.ts';
import { label, localName, t, type Lang } from '../i18n.ts';
import { isUnanswered, writeOutcome } from '../items.ts';
import {
  decideRequestBody, MAX_REASON, needsRepeatCheck, MAX_REFERENCE, paidBody, PAYMENT_METHODS, raiseRequestBody, REQUEST_PAGE, REQUEST_STATES,
  requestActions, requestAmount, requestHoldsDecision, requestSubject, riyalsOf, type RequestDecision,
} from '../payment-requests.ts';
import { changeHoldsDecision, mayTakeBack, takeBackBody } from '../payment-changes.ts';
import { formatMinor, formatRiyadh } from '../transfer-prices.ts';
import type { Done } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { statementRights } from '../supplier-statements.ts';
import { spendChosen } from '../spend-lists.ts';
import { SpendPicker } from './SpendLists.tsx';
import { SecondApprovalPanel } from './SecondApproval.tsx';
import { PaymentProofs } from './PayablesDocuments.tsx';
import { useWrite } from './useWrite.tsx';
import { quietRead } from '../refresh.ts';
import { mayPayPart, mayVoidPart, partBody, partsHold, partsLeft, partsPaid } from '../payment-parts.ts';
import type { PaymentPartRow } from '../api.ts';

type Banner = { tone: 'ok' | 'info'; text: string } | null;

/** Who decided something: the person's own name, or a short id for anyone else (as on every history). */
function personLabel(ctx: Ctx, id: string): string {
  const { lang, data } = ctx;
  return id === data.person.person_id
    ? (localName(lang, { name_en: data.person.full_name_en, name_ar: data.person.full_name_ar }) || shortId(id))
    : shortId(id);
}

function supplierName(lang: Lang, r: { supplier_name_en: string; supplier_name_ar: string }): string {
  return localName(lang, { name_en: r.supplier_name_en, name_ar: r.supplier_name_ar });
}

function StateText({ lang, state }: { lang: Lang; state: string }) {
  const text = label(lang, `pay_state_${state}`);
  return state === 'requested' ? <strong>{text}</strong> : state === 'rejected' || state === 'cancelled' ? <em>{text}</em> : <>{text}</>;
}

// --- the list ----------------------------------------------------------------

/**
 * Every payment request, newest first (0051's erp.payment_requests()), filtered by state.
 * Organisation-wide: finance is read nowhere else (ADR-0060 F4).
 */
export function RequestsList({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  // The CFO opens on what waits for them.
  const [state, setState] = useState(() => (ctx.paymentRequests.approves && !ctx.paymentRequests.raises ? 'requested' : ''));
  const [rows, setRows] = useState<readonly PaymentRequestRow[] | null>(null);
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
    void api.paymentRequests({ state: state === '' ? null : state, before: null, limit: REQUEST_PAGE }).then((answer) => {
      if (mine !== seq.current) return;
      if (answer.ok) {
        setRows(answer.value.requests);
        setNext(answer.value.next_before);
      } else if (!onFailure(answer)) {
        setFailure(answer);
      }
    });
    return () => {
      seq.current++;
    };
  }, [api, onFailure, state, ctx.refreshTick]);

  async function older() {
    if (next === null) return;
    const mine = seq.current;
    setLoadingMore(true);
    paging.current = true;
    const answer = await api.paymentRequests({ state: state === '' ? null : state, before: next, limit: REQUEST_PAGE });
    paging.current = false;
    if (mine !== seq.current) return;
    setLoadingMore(false);
    if (answer.ok) {
      paged.current = true;
      setRows((current) => [...(current ?? []), ...answer.value.requests]);
      setNext(answer.value.next_before);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }

  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'payment_requests')}</h1>
        <span className="actions">
          <a className="button" href="#payment_requests/calendar">{t(lang, 'paycal_title')}</a>
          <a className="button" href="#payment_requests/recurring">{t(lang, 'rec_title')}</a>
          <a className="button" href="#payment_requests/lists">{t(lang, 'spend_title')}</a>
          <a className="button" href="#payment_requests/budgets">{t(lang, 'bud_title')}</a>
          <a className="button" href="#payment_requests/changes">{t(lang, 'pch_title')}</a>
          {statementRights(ctx.supplierInvoices, ctx.paymentRequests).reads
            ? <a className="button" href="#payment_requests/statements">{t(lang, 'stm_open')}</a> : null}
          {ctx.paymentRequests.raises ? <a className="button primary" href="#payment_requests/new">{t(lang, 'pay_raise')}</a> : null}
        </span>
      </header>
      <p className="muted">{t(lang, 'pay_hint')}</p>
      {!ctx.paymentRequests.raises && !ctx.paymentRequests.approves ? <Notice tone="info" text={t(lang, 'pay_read_only')} /> : null}
      <div className="filters">
        <Field label={t(lang, 'pay_state')}>
          <select value={state} onChange={(e) => setState(e.target.value)}>
            <option value="">{t(lang, 'pay_state_all')}</option>
            {REQUEST_STATES.map((s) => <option key={s} value={s}>{label(lang, `pay_state_${s}`)}</option>)}
          </select>
        </Field>
      </div>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : rows.length === 0 ? <p className="muted">{t(lang, 'pay_none')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'si_number')}</th><th>{t(lang, 'supplier')}</th><th>{t(lang, 'pay_amount')}</th>
              <th>{t(lang, 'pay_pay_by')}</th><th>{t(lang, 'pay_state')}</th><th>{t(lang, 'pay_paid_on')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.payment_request_id} className={r.state === 'rejected' || r.state === 'cancelled' ? 'retired' : undefined}>
                <td>
                  <a href={`#payment_requests/${r.payment_request_id}`} dir={r.invoice_number === null ? undefined : 'ltr'}>{requestSubject(r)}</a>
                  {r.recurring_payment_id !== null ? <> · <span className="muted">{t(lang, 'rec_recurring')}</span></> : null}
                </td>
                <td><bdi dir="ltr">{r.supplier_code}</bdi> — {supplierName(lang, r)}</td>
                <td><bdi dir="ltr">{formatMinor(lang, r.amount_minor, r.currency)}</bdi></td>
                <td><bdi dir="ltr">{r.pay_by}</bdi></td>
                <td><StateText lang={lang} state={r.state} /></td>
                <td>{r.paid_on === null ? null : <bdi dir="ltr">{r.paid_on}</bdi>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {next !== null ? (
        <button type="button" onClick={() => void older()} disabled={loadingMore}>{loadingMore ? t(lang, 'loading') : t(lang, 'older')}</button>
      ) : null}
    </section>
  );
}

// --- raising one -------------------------------------------------------------

/**
 * A request to pay one invoice (0051's erp.raise_payment_request()): the invoices with
 * something left to request are offered; one chosen, the amount is what is left unless
 * typed otherwise, and the day to pay by its due day unless one is typed.
 */
export function RequestNew({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const [invoices, setInvoices] = useState<readonly InvoiceToPay[] | null>(null);
  const [invoice, setInvoice] = useState<InvoiceToPay | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [ids, setIds] = useState(() => formIds(['decision_id', 'payment_request_id'] as const));
  const [amount, setAmount] = useState('');
  const [payBy, setPayBy] = useState('');
  const [reason, setReason] = useState('');
  // 0056: every request names its expense category and cost centre (the owner, 2026-12-17).
  const [categoryId, setCategoryId] = useState('');
  const [costCentreId, setCostCentreId] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  // The request as first sent: Retry resends exactly this, never the fields as they are now.
  const sent = useRef<RaisePaymentRequestInput | null>(null);
  // One request at a time: two quick Enters sent the same id twice (found in review, on stock).
  const out = useRef(false);
  // An invoice chosen is work: every way out of the page asks first (leave.ts).
  const { setLeaveGuard } = ctx;
  useEffect(() => {
    setLeaveGuard(() => invoice !== null);
    return () => setLeaveGuard(null);
  }, [setLeaveGuard, invoice]);

  useEffect(() => {
    let live = true;
    void api.invoicesToPay().then((answer) => {
      if (!live) return;
      if (answer.ok) setInvoices(answer.value);
      else if (!onFailure(answer)) setFailure(answer);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure]);

  if (!ctx.paymentRequests.raises) return <Notice tone="info" text={t(lang, 'pay_read_only')} />;

  function choose(i: InvoiceToPay) {
    setInvoice(i);
    setAmount(riyalsOf(i.left_minor));
    setPayBy('');
    setProblem(null);
  }

  async function send(body: RaisePaymentRequestInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.raisePaymentRequest(body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'saved' || outcome === 'already') {
      setLeaveGuard(null);
      ctx.navigate({ screen: 'payment_request', paymentRequestId: body.payment_request_id },
        outcome === 'already' ? t(lang, 'decision_already_recorded') : t(lang, 'saved'));
      return;
    }
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!answer.ok && !onFailure(answer)) setFailure(answer);
  }

  /** Is the request there? Then the lost attempt raised it. If not, nothing was raised yet: new ids. */
  async function startOver() {
    setBusy(true);
    const found = await api.getPaymentRequest(ids.payment_request_id);
    setBusy(false);
    if (found.ok) {
      setLeaveGuard(null);
      ctx.navigate({ screen: 'payment_request', paymentRequestId: ids.payment_request_id }, t(lang, 'decision_already_recorded'));
    } else if (found.status === 'not_found') {
      setIds(formIds(['decision_id', 'payment_request_id'] as const));
      sent.current = null;
      setInDoubt(false);
      setFailure(null);
    } else if (!onFailure(found)) {
      setFailure(found);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (invoice === null) return;
    const a = requestAmount(amount, invoice.left_minor);
    if (!a.ok) {
      return setProblem(a.problem === 'amount' ? t(lang, 'pay_bad_amount')
        : t(lang, 'pay_more_than_left', { amount: formatMinor(lang, invoice.left_minor, invoice.currency) }));
    }
    if (payBy.trim() !== '' && !isDay(payBy.trim())) return setProblem(t(lang, 'pay_bad_pay_by'));
    if (!spendChosen(categoryId, costCentreId)) return setProblem(t(lang, 'spend_bad_choice'));
    setProblem(null);
    const body = raiseRequestBody(ids, {
      supplierInvoiceId: invoice.supplier_invoice_id, amountMinor: a.value, payBy, reason, expenseCategoryId: categoryId,
      costCentreId,
    });
    void send(body);
  }

  if (invoice === null) {
    return (
      <section>
        <a href="#payment_requests">{t(lang, 'back')}</a>
        <h1>{t(lang, 'pay_raise')}</h1>
        <p className="muted">{t(lang, 'pay_choose_invoice_hint')}</p>
        {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
        {invoices === null ? (failure ? null : <Loading lang={lang} />) : invoices.length === 0 ? <p className="muted">{t(lang, 'pay_no_invoices')}</p> : (
          <table className="table">
            <thead>
              <tr>
                <th>{t(lang, 'si_number')}</th><th>{t(lang, 'supplier')}</th><th>{t(lang, 'si_due_date')}</th>
                <th>{t(lang, 'si_total')}</th><th>{t(lang, 'pay_requested')}</th><th>{t(lang, 'pay_left')}</th><th />
              </tr>
            </thead>
            <tbody>
              {invoices.map((i) => (
                <tr key={i.supplier_invoice_id}>
                  <td>
                    <bdi dir="ltr">{i.number}</bdi>
                    {i.possible_repeats.length > 0 ? <div className="muted">{t(lang, 'pay_repeat_tag')}</div> : null}
                  </td>
                  <td><bdi dir="ltr">{i.supplier_code}</bdi> — {supplierName(lang, i)}</td>
                  <td><bdi dir="ltr">{i.due_date}</bdi></td>
                  <td><bdi dir="ltr">{formatMinor(lang, i.total_minor, i.currency)}</bdi></td>
                  <td><bdi dir="ltr">{formatMinor(lang, i.requested_minor, i.currency)}</bdi></td>
                  <td><bdi dir="ltr">{formatMinor(lang, i.left_minor, i.currency)}</bdi></td>
                  <td><button type="button" className="small" onClick={() => choose(i)}>{t(lang, 'pay_pay_invoice')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    );
  }

  return (
    <section>
      <a href="#payment_requests">{t(lang, 'back')}</a>
      <h1>{t(lang, 'pay_raise')} · <bdi dir="ltr">{invoice.number}</bdi></h1>
      <p>
        {t(lang, 'supplier')}: <strong><bdi dir="ltr">{invoice.supplier_code}</bdi> — {supplierName(lang, invoice)}</strong>
        {' · '}{t(lang, 'si_total')}: <bdi dir="ltr">{formatMinor(lang, invoice.total_minor, invoice.currency)}</bdi>
        {' · '}{t(lang, 'pay_left')}: <bdi dir="ltr">{formatMinor(lang, invoice.left_minor, invoice.currency)}</bdi>{' '}
        <button type="button" className="small" disabled={busy || inDoubt}
          onClick={() => setInvoice(null)}>{t(lang, 'pay_change_invoice')}</button>
      </p>
      {invoice.possible_repeats.length > 0 ? <RepeatNotice lang={lang} repeats={invoice.possible_repeats} /> : null}
      {problem ? <Notice tone="error" text={problem} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <form className="form" onSubmit={submit}>
        {/* Locked while a request is out, not only once it is in doubt: what Retry resends is what was on screen. */}
        <fieldset className="plain" disabled={inDoubt || busy}>
          <Field label={t(lang, 'pay_amount')} hint={t(lang, 'si_amount_hint')}>
            <input dir="ltr" inputMode="decimal" required maxLength={17} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field label={t(lang, 'pay_pay_by')} hint={t(lang, 'pay_pay_by_hint', { day: invoice.due_date })}>
            <input type="date" dir="ltr" value={payBy} onChange={(e) => setPayBy(e.target.value)} />
          </Field>
          <SpendPicker ctx={ctx} expenseCategoryId={categoryId} costCentreId={costCentreId}
            onCategory={setCategoryId} onCostCentre={setCostCentreId} />
          <Field label={t(lang, 'reason')} hint={t(lang, 'pay_reason_hint')}>
            <input type="text" required maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <button type="submit" className="primary" disabled={busy}>{busy ? t(lang, 'saving') : t(lang, 'pay_raise')}</button>
        </fieldset>
      </form>
    </section>
  );
}

// --- one request ---------------------------------------------------------------

/**
 * One request whole (0051's erp.get_payment_request()): what it asks for, of which invoice,
 * and every decision, the payment's day, way and reference among them.
 */
export function RequestPage({ ctx, paymentRequestId }: { ctx: Ctx; paymentRequestId: string }) {
  const { api, lang, data, onFailure } = ctx;
  const [request, setRequest] = useState<PaymentRequest | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const [partsCounting, setPartsCounting] = useState(0);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const answer = await api.getPaymentRequest(paymentRequestId);
    if (mine !== seq.current) return;
    if (answer.ok) {
      setRequest(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure, paymentRequestId]);

  useEffect(() => {
    setRequest(null);
    setBanner(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  if (request === null) {
    return (
      <section>
        <a href="#payment_requests">{t(lang, 'back')}</a>
        {failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />}
      </section>
    );
  }

  const onDone: Done = (outcome) => {
    setBanner(outcome === 'checked' ? null : outcome === 'already' ? { tone: 'info', text: t(lang, 'decision_already_recorded') }
      : { tone: 'ok', text: t(lang, 'saved') });
    void load();
  };
  const actions = requestActions(request, data.person.person_id, ctx.paymentRequests);
  const own = request.state === 'requested' && request.requested_by === data.person.person_id && ctx.paymentRequests.approves;
  return (
    <section>
      <a href="#payment_requests">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1><bdi dir={request.invoice_number === null ? undefined : 'ltr'}>{requestSubject(request)}</bdi> · <StateText lang={lang} state={request.state} /></h1>
      </header>
      {banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {request.state === 'requested' ? <Notice tone="info" text={t(lang, 'pay_requested_hint')} /> : null}
      {request.state === 'approved' ? <Notice tone="info" text={t(lang, 'pay_approved_hint')} /> : null}
      {own ? <Notice tone="info" text={t(lang, 'pay_own_request')} /> : null}
      {request.state === 'requested' && request.possible_repeats.length > 0
        ? <RepeatNotice lang={lang} repeats={request.possible_repeats} /> : null}
      {request.state === 'requested' ? <BudgetNotice ctx={ctx} paymentRequestId={request.payment_request_id} /> : null}
      <dl className="facts">
        <dt>{t(lang, 'supplier')}</dt><dd><bdi dir="ltr">{request.supplier_code}</bdi> — {supplierName(lang, request)}</dd>
        {request.supplier_invoice_id !== null ? (
          <>
            <dt>{t(lang, 'pay_invoice')}</dt>
            <dd>
              <a href={`#supplier_invoices/${request.supplier_invoice_id}`} dir="ltr">{request.invoice_number}</a>
              {' · '}<bdi dir="ltr">{formatMinor(lang, request.invoice_total_minor ?? 0, request.currency)}</bdi>
              {' · '}{t(lang, 'si_due_date')} <bdi dir="ltr">{request.invoice_due_date}</bdi>
            </dd>
          </>
        ) : (
          <>
            <dt>{t(lang, 'rec_recurring')}</dt>
            <dd>
              <a href={`#payment_requests/recurring/${request.recurring_payment_id}`}><bdi>{request.recurring_title}</bdi></a>
              {' · '}{t(lang, 'rec_due_on')} <bdi dir="ltr">{request.due_on}</bdi>
            </dd>
          </>
        )}
        <dt>{t(lang, 'pay_amount')}</dt><dd><strong><bdi dir="ltr">{formatMinor(lang, request.amount_minor, request.currency)}</bdi></strong></dd>
        <dt>{t(lang, 'pay_pay_by')}</dt><dd><bdi dir="ltr">{request.pay_by}</bdi></dd>
        <dt>{t(lang, 'spend_category')}</dt><dd><bdi dir="ltr">{request.expense_category_code}</bdi></dd>
        <dt>{t(lang, 'spend_cost_centre')}</dt><dd><bdi dir="ltr">{request.cost_centre_code}</bdi></dd>
        <dt>{t(lang, 'pay_raised')}</dt>
        <dd>{formatRiyadh(lang, request.requested_at)} · <span dir="ltr" title={request.requested_by}>{personLabel(ctx, request.requested_by)}</span></dd>
      </dl>

      <SplitPanel ctx={ctx} request={request} onDone={onDone} />

      {request.state === 'approved' || request.state === 'paid'
        ? <SecondApprovalPanel ctx={ctx} request={request} onDone={onDone} /> : null}

      {request.state === 'approved' || request.state === 'paid'
        ? <PartsPanel ctx={ctx} request={request} onDone={onDone} onCount={setPartsCounting} /> : null}

      {actions.map((a) => a === 'paid'
        ? (partsCounting > 0 ? null : <MarkPaid key={a} ctx={ctx} request={request} onDone={onDone} />)
        : <DecideRequest key={a} ctx={ctx} request={request} decision={a} onDone={onDone} />)}
      {mayTakeBack(request, ctx.paymentRequests) ? <TakeBack ctx={ctx} request={request} /> : null}

      {request.state === 'paid' || request.history.some((h) => h.kind === 'request_paid')
        ? <PaymentProofs ctx={ctx} request={request} onDone={onDone} /> : null}

      <h2>{t(lang, 'history')}</h2>
      <table className="table">
        <thead>
          <tr><th>{t(lang, 'decided_at')}</th><th>{t(lang, 'pay_decision')}</th><th>{t(lang, 'reason')}</th><th>{t(lang, 'decided_by')}</th></tr>
        </thead>
        <tbody>
          {request.history.map((h) => (
            <tr key={h.decision_id}>
              <td>{formatRiyadh(lang, h.decided_at)}</td>
              <td>
                {label(lang, `pay_kind_${h.kind}`)}
                {h.paid_on !== null ? (
                  <div className="muted">
                    <bdi dir="ltr">{h.paid_on}</bdi>{h.method !== null ? <> · {label(lang, `pay_method_${h.method}`)}</> : null}
                    {h.reference !== null ? <> · <bdi dir="ltr">{h.reference}</bdi></> : null}
                  </div>
                ) : null}
                {h.repeats_checked !== null
                  ? <div className="muted">{t(lang, 'pay_repeats_checked', { count: String(h.repeats_checked.length) })}</div> : null}
              </td>
              <td><bdi>{h.reason}</bdi></td>
              <td dir="ltr" title={h.actor_id}>{personLabel(ctx, h.actor_id)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/**
 * Which cost centres bear the payment (0303, ADR-0303): its one cost centre, or its parts.
 * Whoever raises requests splits it, by percentage or by amount, while it waits for approval;
 * the CFO approves the split with the payment. A percentage is turned into halalas here, so
 * the parts sent always add up (payment-split.ts). Read when the page opens, never on a timer.
 */
function SplitPanel({ ctx, request, onDone }: { ctx: Ctx; request: PaymentRequest; onDone: Done }) {
  const { api, lang, onFailure } = ctx;
  const [rows, setRows] = useState<readonly PaymentSplitRow[] | null>(null);
  const [centres, setCentres] = useState<readonly CostCentreRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [open, setOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [mode, setMode] = useState<SplitMode>('percent');
  const [lines, setLines] = useState<SplitLine[]>([]);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const editable = maySplit(request, ctx.paymentRequests);
  const id = request.payment_request_id;

  const read = useCallback(async () => {
    const a = await api.paymentRequestSplit(id);
    if (a.ok) setRows(a.value);
    else if (!onFailure(a)) setFailure(a);
  }, [api, onFailure, id]);
  useEffect(() => {
    void read();
  }, [read]);

  const w = useWrite(ctx, () => api.paymentRequestSplit(id), (outcome) => { void read(); onDone(outcome); }, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setClearing(false);
    setReason('');
  }, (seen) => splitHolds(seen, ids.decision_id, clearing));

  function start() {
    if (centres === null) {
      void api.costCentres().then((a) => {
        if (a.ok) setCentres(activeOnly(a.value));
        else if (!onFailure(a)) setFailure(a);
      });
    }
    const current = rows ?? [];
    setMode(current.length > 0 ? 'amount' : 'percent');
    setLines(current.length > 0
      ? current.map((r) => ({ costCentreId: r.cost_centre_id, value: riyalsOf(r.amount_minor) }))
      : [{ costCentreId: request.cost_centre_id, value: '' }, { costCentreId: '', value: '' }]);
    setProblem(null);
    setReason('');
    setClearing(false);
    setOpen(true);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const expected = splitStamp(rows ?? []);
    if (clearing) {
      setProblem(null);
      const body = splitBody(ids, [], expected, reason);
      void w.run(() => api.setPaymentSplit(id, body));
      return;
    }
    const r = splitShares(lines, mode, request.amount_minor);
    if (!r.ok) return setProblem(t(lang, `split_problem_${r.problem}`, { line: String(r.line ?? '') }));
    setProblem(null);
    const body = splitBody(ids, r.shares, expected, reason);
    void w.run(() => api.setPaymentSplit(id, body));
  }

  const set = (i: number, patch: Partial<SplitLine>) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const centreName = (r: { name_en: string; name_ar: string }) => localName(lang, r);

  if (failure) return <FailureNotice lang={lang} failure={failure} />;
  if (rows === null) return null;
  return (
    <>
      <h2>{t(lang, 'split_title')}</h2>
      {rows.length === 0 ? <p className="muted">{t(lang, 'split_none')}</p> : (
        <table className="table">
          <thead><tr><th>{t(lang, 'split_centre')}</th><th>{t(lang, 'pay_amount')}</th><th>{t(lang, 'split_share')}</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.line_no}>
                <td><bdi dir="ltr">{r.cost_centre_code}</bdi> — {localName(lang, { name_en: r.cost_centre_name_en, name_ar: r.cost_centre_name_ar })}</td>
                <td><bdi dir="ltr">{formatMinor(lang, r.amount_minor, request.currency)}</bdi></td>
                <td><bdi dir="ltr">{((r.amount_minor * 100) / request.amount_minor).toFixed(2)}%</bdi></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!editable ? (request.state === 'requested' ? null : rows.length > 0 ? <p className="muted">{t(lang, 'split_locked')}</p> : null) : !open ? (
        <p className="actions">
          <button type="button" onClick={start}>{t(lang, rows.length > 0 ? 'split_change' : 'split_edit')}</button>
          {rows.length > 0 ? (
            <button type="button" onClick={() => { setClearing(true); setReason(''); setProblem(null); setOpen(true); }}>{t(lang, 'split_clear')}</button>
          ) : null}
        </p>
      ) : (
        <form className="inline-form compact" onSubmit={submit}>
          <p className="muted">{t(lang, clearing ? 'split_clear_hint' : 'split_hint')}</p>
          {problem ? <Notice tone="error" text={problem} /> : null}
          {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
          {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
          <fieldset className="plain" disabled={w.locked}>
            {clearing ? null : centres === null ? <Loading lang={lang} /> : (
              <>
                <Field label={t(lang, 'split_mode')}>
                  <select value={mode} onChange={(e) => setMode(e.target.value as SplitMode)}>
                    <option value="percent">{t(lang, 'split_by_percent')}</option>
                    <option value="amount">{t(lang, 'split_by_amount')}</option>
                  </select>
                </Field>
                <table className="table">
                  <thead>
                    <tr><th>{t(lang, 'split_centre')}</th><th>{t(lang, mode === 'percent' ? 'split_percent' : 'split_amount')}</th><th /></tr>
                  </thead>
                  <tbody>
                    {lines.map((l, i) => (
                      <tr key={i}>
                        <td>
                          <select required aria-label={t(lang, 'split_centre')} value={l.costCentreId} onChange={(e) => set(i, { costCentreId: e.target.value })}>
                            <option value="">{t(lang, 'spend_choose')}</option>
                            {centres.map((c) => <option key={c.cost_centre_id} value={c.cost_centre_id}>{c.code} — {centreName(c)}</option>)}
                          </select>
                        </td>
                        <td>
                          <input type="text" inputMode="decimal" dir="ltr" required aria-label={t(lang, mode === 'percent' ? 'split_percent' : 'split_amount')}
                                 value={l.value} onChange={(e) => set(i, { value: e.target.value })} />
                        </td>
                        <td>
                          {lines.length > 2 ? (
                            <button type="button" onClick={() => setLines((ls) => ls.filter((_, k) => k !== i))}>{t(lang, 'split_remove_line')}</button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="muted">
                  {mode === 'percent'
                    ? <>{t(lang, 'split_left_percent')}: <bdi dir="ltr">{(percentPlaced(lines) / 100).toFixed(2)}%</bdi></>
                    : <>{t(lang, 'split_left_amount')}: <bdi dir="ltr">{formatMinor(lang, leftToSplit(lines, request.amount_minor), request.currency)}</bdi></>}
                </p>
                {lines.length < SPLIT_MAX_PARTS ? (
                  <p className="actions">
                    <button type="button" onClick={() => setLines((ls) => [...ls, { costCentreId: '', value: '' }])}>{t(lang, 'split_add_line')}</button>
                  </p>
                ) : null}
              </>
            )}
            <Field label={t(lang, 'reason')}>
              <input type="text" maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <button type="submit" className="primary" disabled={w.busy}>
              {w.busy ? t(lang, 'saving') : t(lang, clearing ? 'split_clear' : 'split_save')}
            </button>
            <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
          </fieldset>
        </form>
      )}
    </>
  );
}

/**
 * 0053's warning: other invoices of the same supplier and total, dated within 30 days, which
 * may be the same bill. Each opens its invoice; the CFO approves only once they have checked.
 */
function RepeatNotice({ lang, repeats }: { lang: Lang; repeats: readonly PossibleRepeat[] }) {
  return (
    <div className="notice notice-error" role="status">
      <p>{t(lang, 'pay_possible_repeat')}</p>
      <ul>
        {repeats.map((r) => (
          <li key={r.supplier_invoice_id}>
            <a href={`#supplier_invoices/${r.supplier_invoice_id}`} dir="ltr">{r.number}</a>
            {' · '}<bdi dir="ltr">{r.invoice_date}</bdi>{' · '}{label(lang, `si_state_${r.state}`)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The request against its month's budget (0059, ADR-0067): how far over it would take the
 * figure the CFO approved for its cost centre and category. A warning only: over budget never
 * stops an approval (the owner, 2026-12-17). Read when the page opens, never on a timer.
 */
function BudgetNotice({ ctx, paymentRequestId }: { ctx: Ctx; paymentRequestId: string }) {
  const { api, lang, onFailure } = ctx;
  const [budget, setBudget] = useState<PaymentRequestBudget | null>(null);

  useEffect(() => {
    let live = true;
    void api.paymentRequestBudget(paymentRequestId).then((a) => {
      if (!live) return;
      if (a.ok) setBudget(a.value);
      else onFailure(a);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, paymentRequestId]);

  if (budget === null) return null;
  const warning = budgetWarning(budget);
  const month = <bdi dir="ltr">{budget.month.slice(0, 7)}</bdi>;
  if (warning === 'none') {
    return <div className="notice notice-info" role="status"><p>{t(lang, 'bud_request_none')} {month}</p></div>;
  }
  return (
    <div className={warning === 'over' ? 'notice notice-error' : 'notice notice-info'} role="status">
      <p>{t(lang, warning === 'over' ? 'bud_request_over' : 'bud_request_within')}</p>
      <ul>
        <li>{t(lang, 'bud_month_of')} {month}</li>
        <li>{t(lang, 'bud_approved')}: <bdi dir="ltr">{formatMinor(lang, budget.approved_minor ?? 0)}</bdi></li>
        <li>{t(lang, 'bud_spent_before')}: <bdi dir="ltr">{formatMinor(lang, budget.spent_minor)}</bdi></li>
        {warning === 'over' ? <li><strong>{t(lang, 'bud_over_by')}: <bdi dir="ltr">{formatMinor(lang, budget.over_minor ?? 0)}</bdi></strong></li> : null}
      </ul>
      <p><a href="#payment_requests/budgets">{t(lang, 'bud_title')}</a></p>
    </div>
  );
}

/**
 * Approve, reject or cancel (0051's erp.decide_payment_request()), with a reason. The decision
 * is the path; the request read after a lost answer says whether it was made.
 */
function DecideRequest({ ctx, request, decision, onDone }: { ctx: Ctx; request: PaymentRequest; decision: RequestDecision; onDone: Done }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState(false);
  const w = useWrite(ctx, () => ctx.api.getPaymentRequest(request.payment_request_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setReason('');
    setChecked(false);
  }, (seen) => requestHoldsDecision(seen, ids.decision_id));
  const mustCheck = needsRepeatCheck(request, decision);

  function submit(e: FormEvent) {
    e.preventDefault();
    const id = request.payment_request_id;
    if (decision === 'approve') {
      const body = decideRequestBody(ids, { reason, repeatChecked: mustCheck && checked }, 'approve');
      void w.run(() => api.approvePaymentRequest(id, body));
    } else if (decision === 'reject') {
      const body = decideRequestBody(ids, { reason, repeatChecked: false }, 'reject');
      void w.run(() => api.rejectPaymentRequest(id, body));
    } else {
      const body = decideRequestBody(ids, { reason, repeatChecked: false }, 'cancel');
      void w.run(() => api.cancelPaymentRequest(id, body));
    }
  }

  const tone = decision === 'approve' ? 'primary' : 'danger';
  if (!open) {
    return (
      <p className="actions">
        <button type="button" className={tone} onClick={() => { setReason(''); setChecked(false); setOpen(true); }}>{t(lang, `pay_${decision}`)}</button>
      </p>
    );
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, `pay_${decision}_hint`)}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'reason')}>
          <input type="text" required maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {mustCheck ? (
          <label className="check">
            <input type="checkbox" required checked={checked} onChange={(e) => setChecked(e.target.checked)} />
            {' '}{t(lang, 'pay_repeat_checked')}
          </label>
        ) : null}
        <button type="submit" className={tone} disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, `pay_${decision}`)}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/**
 * Mark an approved request paid (0051's erp.mark_payment_request_paid()): the money left by
 * hand, outside the ERP, and this records when, how and under what reference. Nothing is sent.
 */
function MarkPaid({ ctx, request, onDone }: { ctx: Ctx; request: PaymentRequest; onDone: Done }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [paidOn, setPaidOn] = useState(() => dayIn(new Date()));
  const [method, setMethod] = useState<string>(PAYMENT_METHODS[0]);
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const w = useWrite(ctx, () => ctx.api.getPaymentRequest(request.payment_request_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setReference('');
    setReason('');
  }, (seen) => requestHoldsDecision(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!isDay(paidOn)) return setProblem(t(lang, 'pay_bad_paid_on'));
    setProblem(null);
    const id = request.payment_request_id;
    const body = paidBody(ids, { paidOn, method, reference, reason });
    void w.run(() => api.markPaymentRequestPaid(id, body));
  }

  if (!open) {
    return (
      <p className="actions">
        <button type="button" className="primary" onClick={() => { setReason(''); setOpen(true); }}>{t(lang, 'pay_mark_paid')}</button>
      </p>
    );
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'pay_mark_paid_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'pay_paid_on')}>
          <input type="date" dir="ltr" required value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        </Field>
        <Field label={t(lang, 'pay_method')}>
          <select value={method} onChange={(e) => setMethod(e.target.value)}>
            {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{label(lang, `pay_method_${m}`)}</option>)}
          </select>
        </Field>
        <Field label={t(lang, 'pay_reference')} hint={t(lang, 'pay_reference_hint')}>
          <input type="text" dir="ltr" maxLength={MAX_REFERENCE} value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
        <Field label={t(lang, 'reason')}>
          <input type="text" required maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'pay_mark_paid')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/**
 * A payment paid in parts (0305, ADR-0305): the parts recorded against the request as it stands,
 * and, while it is approved, a part paid on its own day, way and reference, never more than is
 * left. The part that pays what is left marks the request paid. A part recorded by mistake is
 * voided with why; nothing is sent anywhere. Read when the page opens, never on a timer.
 */
function PartsPanel({ ctx, request, onDone, onCount }: {
  ctx: Ctx; request: PaymentRequest; onDone: Done; onCount: (n: number) => void;
}) {
  const { api, lang, onFailure } = ctx;
  const id = request.payment_request_id;
  const [parts, setParts] = useState<readonly PaymentPartRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['part_id'] as const));
  const [amount, setAmount] = useState('');
  const [paidOn, setPaidOn] = useState(() => dayIn(new Date()));
  const [method, setMethod] = useState<string>(PAYMENT_METHODS[0]);
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  const read = useCallback(async () => {
    const answer = await api.paymentRequestParts(id);
    if (answer.ok) {
      setParts(answer.value);
      setFailure(null);
      onCount(answer.value.filter((p) => p.counts).length);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, id, onCount, onFailure]);

  useEffect(() => {
    void read();
  }, [read, request.state]);

  const w = useWrite(ctx, () => api.paymentRequestParts(id), (outcome) => { void read(); onDone(outcome); }, () => {
    setIds(formIds(['part_id'] as const));
    setOpen(false);
    setAmount('');
    setReference('');
    setReason('');
  }, (seen) => partsHold(seen, ids.part_id));

  if (parts === null) return failure ? <FailureNotice lang={lang} failure={failure} /> : null;
  const paid = partsPaid(parts);
  const left = partsLeft(request.amount_minor, parts);
  const payable = mayPayPart(request, ctx.paymentRequests);
  if (parts.length === 0 && !payable) return null;

  function submit(e: FormEvent) {
    e.preventDefault();
    const a = requestAmount(amount, Number(left));
    if (!a.ok) return setProblem(t(lang, a.problem === 'amount' ? 'part_bad_amount' : 'part_more_than_left'));
    if (!isDay(paidOn)) return setProblem(t(lang, 'pay_bad_paid_on'));
    setProblem(null);
    const body = partBody(ids, { amountMinor: a.value, paidOn, method, reference, reason });
    void w.run(() => api.recordPaymentPart(id, body));
  }

  return (
    <>
      <h2>{t(lang, 'part_title')}</h2>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      <p className="muted">
        {t(lang, 'part_paid_so_far')} <bdi dir="ltr">{formatMinor(lang, Number(paid), request.currency)}</bdi>
        {' · '}{t(lang, 'part_left')} <bdi dir="ltr">{formatMinor(lang, Number(left), request.currency)}</bdi>
      </p>
      {parts.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'pay_paid_on')}</th><th>{t(lang, 'pay_amount')}</th><th>{t(lang, 'pay_method')}</th>
              <th>{t(lang, 'pay_reference')}</th><th>{t(lang, 'decided_by')}</th><th />
            </tr>
          </thead>
          <tbody>
            {parts.map((p) => (
              <tr key={p.part_id} className={p.counts ? undefined : 'muted'}>
                <td><bdi dir="ltr">{p.paid_on}</bdi></td>
                <td><bdi dir="ltr">{formatMinor(lang, p.amount_minor, request.currency)}</bdi></td>
                <td>{label(lang, `pay_method_${p.method}`)}</td>
                <td>{p.reference !== null ? <bdi dir="ltr">{p.reference}</bdi> : null}</td>
                <td dir="ltr" title={p.actor_id}>{personLabel(ctx, p.actor_id)}</td>
                <td>
                  {p.voided ? <>{t(lang, 'part_voided')}{p.void_reason !== null ? <> · <bdi>{p.void_reason}</bdi></> : null}</>
                    : !p.counts ? t(lang, 'part_taken_back')
                    : mayVoidPart(request, p, ctx.paymentRequests)
                      ? <VoidPart ctx={ctx} requestId={id} part={p} onDone={(o) => { void read(); onDone(o); }} /> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {payable && left > 0n ? (!open ? (
        <p className="actions">
          <button type="button" onClick={() => { setProblem(null); setOpen(true); }}>{t(lang, 'part_pay')}</button>
        </p>
      ) : (
        <form className="inline-form compact" onSubmit={submit}>
          <p className="muted">{t(lang, 'part_hint')}</p>
          {problem ? <Notice tone="error" text={problem} /> : null}
          {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
          {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
          <fieldset className="plain" disabled={w.locked}>
            <Field label={t(lang, 'pay_amount')}>
              <input type="text" inputMode="decimal" dir="ltr" required value={amount} placeholder={riyalsOf(Number(left))}
                onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field label={t(lang, 'pay_paid_on')}>
              <input type="date" dir="ltr" required value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
            </Field>
            <Field label={t(lang, 'pay_method')}>
              <select value={method} onChange={(e) => setMethod(e.target.value)}>
                {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{label(lang, `pay_method_${m}`)}</option>)}
              </select>
            </Field>
            <Field label={t(lang, 'pay_reference')} hint={t(lang, 'pay_reference_hint')}>
              <input type="text" dir="ltr" maxLength={MAX_REFERENCE} value={reference} onChange={(e) => setReference(e.target.value)} />
            </Field>
            <Field label={t(lang, 'part_note')}>
              <input type="text" maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'part_pay')}</button>
            <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
          </fieldset>
        </form>
      )) : null}
    </>
  );
}

/** Void a part recorded by mistake, saying why (0305's erp.void_payment_part()). */
function VoidPart({ ctx, requestId, part, onDone }: { ctx: Ctx; requestId: string; part: PaymentPartRow; onDone: Done }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const w = useWrite(ctx, () => api.paymentRequestParts(requestId), onDone, () => {
    setOpen(false);
    setReason('');
  }, (seen) => partsHold(seen, part.part_id, true));

  if (!open) return <button type="button" className="small" onClick={() => setOpen(true)}>{t(lang, 'part_void')}</button>;
  return (
    <form className="inline-form compact" onSubmit={(e) => {
      e.preventDefault();
      const partId = part.part_id;
      const body = { reason: reason.trim() };
      void w.run(() => api.voidPaymentPart(requestId, partId, body));
    }}>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'reason')}>
          <input type="text" required maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="danger" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'part_void')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/**
 * Ask for a payment marked paid to be taken back (0052's erp.request_payment_change(), a
 * payment_reversal): asked here, decided by the CFO on the change's own page. Nothing is
 * refunded: a mark taken back. Once asked, the change's page opens.
 */
function TakeBack({ ctx, request }: { ctx: Ctx; request: PaymentRequest }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id', 'payment_change_id'] as const));
  const [reason, setReason] = useState('');
  const asked = useRef(ids.payment_change_id);
  asked.current = ids.payment_change_id;
  const opened: Done = (outcome) => {
    if (outcome === 'checked') return;
    ctx.navigate({ screen: 'payment_change', paymentChangeId: asked.current },
      outcome === 'already' ? t(lang, 'decision_already_recorded') : t(lang, 'saved'));
  };
  // A change not found after a lost answer was never asked: asked once more, it settles.
  const w = useWrite(ctx, () => ctx.api.getPaymentChange(ids.payment_change_id), opened, () => {
    setOpen(false);
  }, (seen) => changeHoldsDecision(seen, ids.decision_id), (f) => f.status === 'not_found');

  function submit(e: FormEvent) {
    e.preventDefault();
    const body = takeBackBody(ids, { paymentRequestId: request.payment_request_id, reason });
    void w.run(() => api.requestPaymentChange(body));
  }

  if (!open) {
    return (
      <p className="actions">
        <button type="button" className="danger" onClick={() => {
          setIds(formIds(['decision_id', 'payment_change_id'] as const));
          setReason('');
          setOpen(true);
        }}>{t(lang, 'pch_take_back')}</button>
      </p>
    );
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'pch_take_back_hint')}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'reason')}>
          <input type="text" required maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="danger" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'pch_ask')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}
