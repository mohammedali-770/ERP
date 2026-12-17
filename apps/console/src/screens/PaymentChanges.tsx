import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Failure, InvoiceToPay, PaymentChange, PaymentChangeRow, RequestPaymentChangeInput } from '../api.ts';
import type { Ctx } from '../context.ts';
import { shortId } from '../format.ts';
import { formIds } from '../ids.ts';
import { label, localName, t, type Lang } from '../i18n.ts';
import { isUnanswered, writeOutcome } from '../items.ts';
import {
  ADJUSTMENTS, adjustmentAmount, adjustmentBody, CHANGE_PAGE, CHANGE_STATES, changeActions, changeHoldsDecision,
  decideChangeBody, signedAdjustment, type ChangeDecision,
} from '../payment-changes.ts';
import { MAX_REASON } from '../payment-requests.ts';
import { formatMinor, formatRiyadh } from '../transfer-prices.ts';
import type { Done } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

type Banner = { tone: 'ok' | 'info'; text: string } | null;

/** The invoice an adjustment is asked on, as either read names it. */
type InvoiceShown = Pick<InvoiceToPay, 'supplier_invoice_id' | 'number' | 'supplier_code' | 'supplier_name_en'
  | 'supplier_name_ar' | 'total_minor' | 'currency'>;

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
  const text = label(lang, `pch_state_${state}`);
  return state === 'requested' ? <strong>{text}</strong> : state === 'rejected' || state === 'cancelled' ? <em>{text}</em> : <>{text}</>;
}

/** What a change asks, in a few words: "Discount −100.00 SAR", or "Payment taken back". */
function WhatText({ lang, c }: { lang: Lang; c: Pick<PaymentChangeRow, 'change_kind' | 'adjustment' | 'amount_minor' | 'currency'> }) {
  if (c.change_kind !== 'invoice_adjustment' || c.adjustment === null || c.amount_minor === null) {
    return <>{label(lang, `pch_kind_${c.change_kind}`)}</>;
  }
  return (
    <>{label(lang, `pch_adjustment_${c.adjustment}`)}{' '}
      <bdi dir="ltr">{formatMinor(lang, signedAdjustment(c.adjustment, c.amount_minor), c.currency)}</bdi></>
  );
}

// --- the list ----------------------------------------------------------------

/**
 * Every payment change, newest first (0052's erp.payment_changes()), filtered by state.
 * Organisation-wide, as every finance read (ADR-0060 F4).
 */
export function ChangesList({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  // The CFO opens on what waits for them.
  const [state, setState] = useState(() => (ctx.paymentRequests.approves && !ctx.paymentRequests.raises ? 'requested' : ''));
  const [rows, setRows] = useState<readonly PaymentChangeRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    setRows(null);
    setNext(null);
    setFailure(null);
    setLoadingMore(false);
    void api.paymentChanges({ state: state === '' ? null : state, supplierInvoiceId: null, before: null, limit: CHANGE_PAGE })
      .then((answer) => {
        if (mine !== seq.current) return;
        if (answer.ok) {
          setRows(answer.value.changes);
          setNext(answer.value.next_before);
        } else if (!onFailure(answer)) {
          setFailure(answer);
        }
      });
    return () => {
      seq.current++;
    };
  }, [api, onFailure, state]);

  async function older() {
    if (next === null) return;
    const mine = seq.current;
    setLoadingMore(true);
    const answer = await api.paymentChanges({ state: state === '' ? null : state, supplierInvoiceId: null, before: next, limit: CHANGE_PAGE });
    if (mine !== seq.current) return;
    setLoadingMore(false);
    if (answer.ok) {
      setRows((current) => [...(current ?? []), ...answer.value.changes]);
      setNext(answer.value.next_before);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }

  return (
    <section>
      <a href="#payment_requests">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1>{t(lang, 'pch_title')}</h1>
        {ctx.paymentRequests.raises ? <a className="button primary" href="#payment_requests/changes/new">{t(lang, 'pch_adjust')}</a> : null}
      </header>
      <p className="muted">{t(lang, 'pch_hint')}</p>
      <div className="filters">
        <Field label={t(lang, 'pay_state')}>
          <select value={state} onChange={(e) => setState(e.target.value)}>
            <option value="">{t(lang, 'pay_state_all')}</option>
            {CHANGE_STATES.map((s) => <option key={s} value={s}>{label(lang, `pch_state_${s}`)}</option>)}
          </select>
        </Field>
      </div>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : rows.length === 0 ? <p className="muted">{t(lang, 'pch_none')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'pch_change')}</th><th>{t(lang, 'si_number')}</th><th>{t(lang, 'supplier')}</th>
              <th>{t(lang, 'pay_state')}</th><th>{t(lang, 'pay_raised')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.payment_change_id} className={r.state === 'rejected' || r.state === 'cancelled' ? 'retired' : undefined}>
                <td><a href={`#payment_requests/changes/${r.payment_change_id}`}><WhatText lang={lang} c={r} /></a></td>
                <td>{r.invoice_number === null ? '—' : <bdi dir="ltr">{r.invoice_number}</bdi>}</td>
                <td><bdi dir="ltr">{r.supplier_code}</bdi> — {supplierName(lang, r)}</td>
                <td><StateText lang={lang} state={r.state} /></td>
                <td>{formatRiyadh(lang, r.requested_at)}</td>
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

// --- asking for an adjustment ------------------------------------------------

/**
 * An adjustment asked (0052's erp.request_payment_change()): on the invoice the route names,
 * or one chosen from those with something left to pay. Whether a reduction fits what is left
 * is 0052's to say, when asked and again when the CFO approves.
 */
export function ChangeNew({ ctx, supplierInvoiceId }: { ctx: Ctx; supplierInvoiceId: string | null }) {
  const { api, lang, onFailure } = ctx;
  const [invoices, setInvoices] = useState<readonly InvoiceToPay[] | null>(null);
  const [invoice, setInvoice] = useState<InvoiceShown | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [ids, setIds] = useState(() => formIds(['decision_id', 'payment_change_id'] as const));
  const [adjustment, setAdjustment] = useState<string>(ADJUSTMENTS[0]);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  // The request as first sent: Retry resends exactly this, never the fields as they are now.
  const sent = useRef<RequestPaymentChangeInput | null>(null);
  const out = useRef(false);
  const { setLeaveGuard } = ctx;
  useEffect(() => {
    setLeaveGuard(() => invoice !== null && supplierInvoiceId === null);
    return () => setLeaveGuard(null);
  }, [setLeaveGuard, invoice, supplierInvoiceId]);

  useEffect(() => {
    let live = true;
    if (supplierInvoiceId !== null) {
      void api.getSupplierInvoice(supplierInvoiceId).then((answer) => {
        if (!live) return;
        if (answer.ok) setInvoice(answer.value);
        else if (!onFailure(answer)) setFailure(answer);
      });
    } else {
      void api.invoicesToPay().then((answer) => {
        if (!live) return;
        if (answer.ok) setInvoices(answer.value);
        else if (!onFailure(answer)) setFailure(answer);
      });
    }
    return () => {
      live = false;
    };
  }, [api, onFailure, supplierInvoiceId]);

  if (!ctx.paymentRequests.raises) return <Notice tone="info" text={t(lang, 'pay_read_only')} />;

  async function send(body: RequestPaymentChangeInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.requestPaymentChange(body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'saved' || outcome === 'already') {
      setLeaveGuard(null);
      ctx.navigate({ screen: 'payment_change', paymentChangeId: body.payment_change_id },
        outcome === 'already' ? t(lang, 'decision_already_recorded') : t(lang, 'saved'));
      return;
    }
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!answer.ok && !onFailure(answer)) setFailure(answer);
  }

  /** Is the change there? Then the lost attempt asked it. If not, nothing was asked yet: new ids. */
  async function startOver() {
    setBusy(true);
    const found = await api.getPaymentChange(ids.payment_change_id);
    setBusy(false);
    if (found.ok) {
      setLeaveGuard(null);
      ctx.navigate({ screen: 'payment_change', paymentChangeId: ids.payment_change_id }, t(lang, 'decision_already_recorded'));
    } else if (found.status === 'not_found') {
      setIds(formIds(['decision_id', 'payment_change_id'] as const));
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
    const a = adjustmentAmount(amount);
    if (!a.ok) return setProblem(t(lang, 'pay_bad_amount'));
    setProblem(null);
    const body = adjustmentBody(ids, { supplierInvoiceId: invoice.supplier_invoice_id, adjustment, amountMinor: a.value, reason });
    void send(body);
  }

  const back = supplierInvoiceId === null ? '#payment_requests/changes' : `#supplier_invoices/${supplierInvoiceId}`;
  if (invoice === null) {
    return (
      <section>
        <a href={back}>{t(lang, 'back')}</a>
        <h1>{t(lang, 'pch_adjust')}</h1>
        {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
        {supplierInvoiceId !== null ? (failure ? null : <Loading lang={lang} />)
          : invoices === null ? (failure ? null : <Loading lang={lang} />)
          : invoices.length === 0 ? <p className="muted">{t(lang, 'pay_no_invoices')}</p> : (
          <table className="table">
            <thead>
              <tr><th>{t(lang, 'si_number')}</th><th>{t(lang, 'supplier')}</th><th>{t(lang, 'si_total')}</th><th>{t(lang, 'pay_left')}</th><th /></tr>
            </thead>
            <tbody>
              {invoices.map((i) => (
                <tr key={i.supplier_invoice_id}>
                  <td><bdi dir="ltr">{i.number}</bdi></td>
                  <td><bdi dir="ltr">{i.supplier_code}</bdi> — {supplierName(lang, i)}</td>
                  <td><bdi dir="ltr">{formatMinor(lang, i.total_minor, i.currency)}</bdi></td>
                  <td><bdi dir="ltr">{formatMinor(lang, i.left_minor, i.currency)}</bdi></td>
                  <td><button type="button" className="small" onClick={() => setInvoice(i)}>{t(lang, 'pch_adjust_invoice')}</button></td>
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
      <a href={back}>{t(lang, 'back')}</a>
      <h1>{t(lang, 'pch_adjust')} · <bdi dir="ltr">{invoice.number}</bdi></h1>
      <p>
        {t(lang, 'supplier')}: <strong><bdi dir="ltr">{invoice.supplier_code}</bdi> — {supplierName(lang, invoice)}</strong>
        {' · '}{t(lang, 'si_total')}: <bdi dir="ltr">{formatMinor(lang, invoice.total_minor, invoice.currency)}</bdi>
      </p>
      <p className="muted">{t(lang, 'pch_adjust_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <form className="form" onSubmit={submit}>
        <fieldset className="plain" disabled={inDoubt || busy}>
          <Field label={t(lang, 'pch_adjustment')}>
            <select value={adjustment} onChange={(e) => setAdjustment(e.target.value)}>
              {ADJUSTMENTS.map((a) => <option key={a} value={a}>{label(lang, `pch_adjustment_${a}`)}</option>)}
            </select>
          </Field>
          <Field label={t(lang, 'pay_amount')} hint={t(lang, 'si_amount_hint')}>
            <input dir="ltr" inputMode="decimal" required maxLength={17} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field label={t(lang, 'reason')} hint={t(lang, 'pch_reason_hint')}>
            <input type="text" required maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <button type="submit" className="primary" disabled={busy}>{busy ? t(lang, 'saving') : t(lang, 'pch_ask')}</button>
        </fieldset>
      </form>
    </section>
  );
}

// --- one change ---------------------------------------------------------------

/**
 * One change whole (0052's erp.get_payment_change()): what it asks, the invoice with what it
 * is to pay, the request it takes back, and every decision about it.
 */
export function ChangePage({ ctx, paymentChangeId }: { ctx: Ctx; paymentChangeId: string }) {
  const { api, lang, data, onFailure } = ctx;
  const [change, setChange] = useState<PaymentChange | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const answer = await api.getPaymentChange(paymentChangeId);
    if (mine !== seq.current) return;
    if (answer.ok) {
      setChange(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure, paymentChangeId]);

  useEffect(() => {
    setChange(null);
    setBanner(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  if (change === null) {
    return (
      <section>
        <a href="#payment_requests/changes">{t(lang, 'back')}</a>
        {failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />}
      </section>
    );
  }

  const onDone: Done = (outcome) => {
    setBanner(outcome === 'checked' ? null : outcome === 'already' ? { tone: 'info', text: t(lang, 'decision_already_recorded') }
      : { tone: 'ok', text: t(lang, 'saved') });
    void load();
  };
  const actions = changeActions(change, data.person.person_id, ctx.paymentRequests);
  const own = change.state === 'requested' && change.requested_by === data.person.person_id && ctx.paymentRequests.approves;
  return (
    <section>
      <a href="#payment_requests/changes">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1><WhatText lang={lang} c={change} /> · <StateText lang={lang} state={change.state} /></h1>
      </header>
      {banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {change.state === 'requested' ? <Notice tone="info" text={t(lang, 'pch_requested_hint')} /> : null}
      {own ? <Notice tone="info" text={t(lang, 'pch_own_change')} /> : null}
      <dl className="facts">
        <dt>{t(lang, 'supplier')}</dt><dd><bdi dir="ltr">{change.supplier_code}</bdi> — {supplierName(lang, change)}</dd>
        {change.supplier_invoice_id !== null ? (
          <>
            <dt>{t(lang, 'pay_invoice')}</dt>
            <dd>
              <a href={`#supplier_invoices/${change.supplier_invoice_id}`} dir="ltr">{change.invoice_number}</a>
              {' · '}{t(lang, 'si_total')} <bdi dir="ltr">{formatMinor(lang, change.invoice_total_minor ?? 0, change.currency)}</bdi>
            </dd>
            <dt>{t(lang, 'pch_payable')}</dt>
            <dd><strong><bdi dir="ltr">{formatMinor(lang, change.invoice_payable_minor ?? 0, change.currency)}</bdi></strong></dd>
            <dt>{t(lang, 'pay_requested')}</dt>
            <dd><bdi dir="ltr">{formatMinor(lang, change.invoice_requested_minor ?? 0, change.currency)}</bdi></dd>
          </>
        ) : null}
        {change.payment_request_id !== null ? (
          <>
            <dt>{t(lang, 'pch_request')}</dt>
            <dd>
              <a href={`#payment_requests/${change.payment_request_id}`} dir="ltr">{shortId(change.payment_request_id)}</a>
              {change.payment_request_amount_minor !== null
                ? <> · <bdi dir="ltr">{formatMinor(lang, change.payment_request_amount_minor, change.currency)}</bdi></> : null}
              {change.payment_request_state !== null ? <> · {label(lang, `pay_state_${change.payment_request_state}`)}</> : null}
            </dd>
          </>
        ) : null}
        <dt>{t(lang, 'pay_raised')}</dt>
        <dd>{formatRiyadh(lang, change.requested_at)} · <span dir="ltr" title={change.requested_by}>{personLabel(ctx, change.requested_by)}</span></dd>
      </dl>

      {actions.map((a) => <DecideChange key={a} ctx={ctx} change={change} decision={a} onDone={onDone} />)}

      <h2>{t(lang, 'history')}</h2>
      <table className="table">
        <thead>
          <tr><th>{t(lang, 'decided_at')}</th><th>{t(lang, 'pay_decision')}</th><th>{t(lang, 'reason')}</th><th>{t(lang, 'decided_by')}</th></tr>
        </thead>
        <tbody>
          {change.history.map((h) => (
            <tr key={h.decision_id}>
              <td>{formatRiyadh(lang, h.decided_at)}</td>
              <td>{label(lang, `pch_decision_${h.kind}`)}</td>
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
 * Approve, reject or cancel (0052's erp.decide_payment_change()), with a reason. The decision
 * is the path; the change read after a lost answer says whether it was made.
 */
function DecideChange({ ctx, change, decision, onDone }: { ctx: Ctx; change: PaymentChange; decision: ChangeDecision; onDone: Done }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const w = useWrite(ctx, () => ctx.api.getPaymentChange(change.payment_change_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setReason('');
  }, (seen) => changeHoldsDecision(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const id = change.payment_change_id;
    if (decision === 'approve') {
      const body = decideChangeBody(ids, { reason });
      void w.run(() => api.approvePaymentChange(id, body));
    } else if (decision === 'reject') {
      const body = decideChangeBody(ids, { reason });
      void w.run(() => api.rejectPaymentChange(id, body));
    } else {
      const body = decideChangeBody(ids, { reason });
      void w.run(() => api.cancelPaymentChange(id, body));
    }
  }

  const tone = decision === 'approve' ? 'primary' : 'danger';
  if (!open) {
    return (
      <p className="actions">
        <button type="button" className={tone} onClick={() => { setReason(''); setOpen(true); }}>{t(lang, `pch_${decision}`)}</button>
      </p>
    );
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, `pch_${decision}_hint`)}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'reason')}>
          <input type="text" required maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className={tone} disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, `pch_${decision}`)}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}
