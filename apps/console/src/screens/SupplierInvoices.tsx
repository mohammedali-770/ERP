import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  Failure, InvoiceOrder, InvoiceOrderRow, RecordSupplierInvoiceInput, SupplierInvoice, SupplierInvoiceRow,
} from '../api.ts';
import { isDay } from '../branch-order-reports.ts';
import { amountInput, dayIn } from '../cash-purchases.ts';
import type { Ctx } from '../context.ts';
import { shortId } from '../format.ts';
import { formIds } from '../ids.ts';
import { label, localName, t, type Lang } from '../i18n.ts';
import { isUnanswered, unitName, writeOutcome } from '../items.ts';
import { formatVat } from '../purchase-orders.ts';
import { formatQuantity } from '../stock.ts';
import {
  decideInvoiceBody, INVOICE_PAGE, INVOICE_STATES, invoiceActions, invoiceHoldsDecision, invoiceLines, MAX_NUMBER, MAX_REASON,
  openLines, previewInvoice, recordInvoiceBody, type DraftInvoiceLine, type InvoiceDecision, type InvoiceLineProblem,
} from '../supplier-invoices.ts';
import { formatMinor, formatRiyadh } from '../transfer-prices.ts';
import type { Done } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { InvoiceCopies } from './PayablesDocuments.tsx';
import { useWrite } from './useWrite.tsx';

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
  const text = label(lang, `si_state_${state}`);
  return state === 'pending' ? <strong>{text}</strong> : state === 'rejected' || state === 'voided' ? <em>{text}</em> : <>{text}</>;
}

/** A riyal amount from halalas, for prefilling a price: 40000 → "400.00". */
function riyals(minor: number): string {
  return `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
}

function lineProblemText(lang: Lang, p: InvoiceLineProblem): string {
  switch (p.kind) {
    case 'no_lines': return t(lang, 'si_no_lines');
    case 'quantity': return t(lang, 'si_line_quantity', { line: p.line });
    case 'price': return t(lang, 'si_line_price', { line: p.line });
  }
}

// --- the list ----------------------------------------------------------------

/**
 * Every supplier invoice, newest first (0050's erp.supplier_invoices()), filtered by state.
 * Organisation-wide: finance is read nowhere else (ADR-0060 F4).
 */
export function InvoicesList({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const [state, setState] = useState('');
  const [rows, setRows] = useState<readonly SupplierInvoiceRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // Only the newest load may draw, as on the other lists.
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    setRows(null);
    setNext(null);
    setFailure(null);
    setLoadingMore(false);
    void api.supplierInvoices({ state: state === '' ? null : state, supplierId: null, before: null, limit: INVOICE_PAGE }).then((answer) => {
      if (mine !== seq.current) return;
      if (answer.ok) {
        setRows(answer.value.invoices);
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
    const answer = await api.supplierInvoices({ state: state === '' ? null : state, supplierId: null, before: next, limit: INVOICE_PAGE });
    if (mine !== seq.current) return;
    setLoadingMore(false);
    if (answer.ok) {
      setRows((current) => [...(current ?? []), ...answer.value.invoices]);
      setNext(answer.value.next_before);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }

  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'supplier_invoices')}</h1>
        {ctx.supplierInvoices.records ? <a className="button primary" href="#supplier_invoices/new">{t(lang, 'si_record')}</a> : null}
      </header>
      <p className="muted">{t(lang, 'si_hint')}</p>
      {!ctx.supplierInvoices.records ? <Notice tone="info" text={t(lang, 'si_read_only')} /> : null}
      <div className="filters">
        <Field label={t(lang, 'si_state')}>
          <select value={state} onChange={(e) => setState(e.target.value)}>
            <option value="">{t(lang, 'si_state_all')}</option>
            {INVOICE_STATES.map((s) => <option key={s} value={s}>{label(lang, `si_state_${s}`)}</option>)}
          </select>
        </Field>
      </div>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : rows.length === 0 ? <p className="muted">{t(lang, 'si_none')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'si_number')}</th><th>{t(lang, 'supplier')}</th><th>{t(lang, 'si_order')}</th>
              <th>{t(lang, 'si_invoice_date')}</th><th>{t(lang, 'si_due_date')}</th><th>{t(lang, 'si_total')}</th><th>{t(lang, 'si_state')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.supplier_invoice_id} className={r.state === 'rejected' || r.state === 'voided' ? 'retired' : undefined}>
                <td><a href={`#supplier_invoices/${r.supplier_invoice_id}`} dir="ltr">{r.number}</a></td>
                <td><bdi dir="ltr">{r.supplier_code}</bdi> — {supplierName(lang, r)}</td>
                <td>{r.purchase_order_number !== null ? <bdi dir="ltr">{r.purchase_order_number}</bdi>
                  : <>{t(lang, 'si_on_bill')} · {r.maintenance_job_title}</>}</td>
                <td><bdi dir="ltr">{r.invoice_date}</bdi></td>
                <td><bdi dir="ltr">{r.due_date}</bdi></td>
                <td><bdi dir="ltr">{formatMinor(lang, r.total_minor, r.currency)}</bdi></td>
                <td>
                  <StateText lang={lang} state={r.state} />
                  {r.differs ? <div className="muted">{t(lang, 'si_differs')}</div> : null}
                </td>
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

// --- recording one -------------------------------------------------------------

/**
 * An invoice against one order (0050's erp.record_supplier_invoice()): the orders that have
 * received something are offered; one chosen, each of its lines may be billed, and the
 * invoice's number, days, VAT and total are typed as the paper says. What the check will
 * find is shown before sending; 0050 runs it itself and records matched or pending.
 */
export function InvoiceNew({ ctx }: { ctx: Ctx }) {
  const { api, lang, data, onFailure } = ctx;
  const [orders, setOrders] = useState<readonly InvoiceOrderRow[] | null>(null);
  const [order, setOrder] = useState<InvoiceOrder | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [ids, setIds] = useState(() => formIds(['decision_id', 'supplier_invoice_id'] as const));
  const [drafts, setDrafts] = useState<readonly DraftInvoiceLine[]>([]);
  const [number, setNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(() => dayIn(new Date()));
  const [dueDate, setDueDate] = useState('');
  const [vat, setVat] = useState('');
  const [total, setTotal] = useState('');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  const pick = useRef(0);
  // The request as first sent: Retry resends exactly this, never the fields as they are now.
  const sent = useRef<RecordSupplierInvoiceInput | null>(null);
  // One request at a time: two quick Enters sent the same id twice (found in review, on stock).
  const out = useRef(false);
  // An order chosen is work: every way out of the page asks first (leave.ts).
  const { setLeaveGuard } = ctx;
  useEffect(() => {
    setLeaveGuard(() => order !== null);
    return () => setLeaveGuard(null);
  }, [setLeaveGuard, order]);

  useEffect(() => {
    let live = true;
    void api.ordersToInvoice(null).then((answer) => {
      if (!live) return;
      if (answer.ok) setOrders(answer.value);
      else if (!onFailure(answer)) setFailure(answer);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure]);

  if (!ctx.supplierInvoices.records) return <Notice tone="info" text={t(lang, 'si_read_only')} />;

  async function choose(purchaseOrderId: string) {
    const mine = ++pick.current;
    setFailure(null);
    const answer = await api.orderForInvoice(purchaseOrderId);
    if (mine !== pick.current) return;
    if (answer.ok) {
      setOrder(answer.value);
      // The order's price is offered; the quantity is the paper's to say.
      setDrafts(openLines(answer.value.lines).map((l) => ({ lineNo: l.line_no, quantity: '', price: riyals(l.price_minor) })));
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }

  async function send(body: RecordSupplierInvoiceInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.recordSupplierInvoice(body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'saved' || outcome === 'already') {
      setLeaveGuard(null);
      ctx.navigate({ screen: 'invoice', supplierInvoiceId: body.supplier_invoice_id },
        outcome === 'already' ? t(lang, 'decision_already_recorded') : t(lang, 'saved'));
      return;
    }
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!answer.ok && !onFailure(answer)) setFailure(answer);
  }

  /** Is the invoice there? Then the lost attempt recorded it. If not, nothing was recorded yet: new ids. */
  async function startOver() {
    setBusy(true);
    const found = await api.getSupplierInvoice(ids.supplier_invoice_id);
    setBusy(false);
    if (found.ok) {
      setLeaveGuard(null);
      ctx.navigate({ screen: 'invoice', supplierInvoiceId: ids.supplier_invoice_id }, t(lang, 'decision_already_recorded'));
    } else if (found.status === 'not_found') {
      setIds(formIds(['decision_id', 'supplier_invoice_id'] as const));
      sent.current = null;
      setInDoubt(false);
      setFailure(null);
    } else if (!onFailure(found)) {
      setFailure(found);
    }
  }

  const built = invoiceLines(drafts);
  const v = amountInput(vat);
  const tot = amountInput(total);
  const preview = order !== null && built.ok && v.ok && tot.ok ? previewInvoice(order, built.value, built.subtotal, v.value, tot.value) : null;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (order === null) return;
    if (number.trim() === '') return setProblem(t(lang, 'si_number_required'));
    if (!isDay(invoiceDate)) return setProblem(t(lang, 'si_bad_invoice_date'));
    if (dueDate.trim() !== '' && !isDay(dueDate.trim())) return setProblem(t(lang, 'si_bad_due_date'));
    const lines = invoiceLines(drafts);
    if (!lines.ok) return setProblem(lineProblemText(lang, lines.problem));
    const vatMinor = amountInput(vat);
    if (!vatMinor.ok) return setProblem(t(lang, 'si_bad_vat'));
    const totalMinor = amountInput(total);
    if (!totalMinor.ok) return setProblem(t(lang, 'si_bad_total'));
    setProblem(null);
    const body = recordInvoiceBody(ids, {
      purchaseOrderId: order.purchase_order_id, number, invoiceDate, dueDate,
      vatMinor: vatMinor.value, totalMinor: totalMinor.value, lines: lines.value, reason,
    });
    void send(body);
  }

  const change = (lineNo: number, patch: Partial<DraftInvoiceLine>) =>
    setDrafts((ds) => ds.map((d) => (d.lineNo === lineNo ? { ...d, ...patch } : d)));
  const unit = (key: string) => unitName(lang, data.units, key);

  if (order === null) {
    return (
      <section>
        <a href="#supplier_invoices">{t(lang, 'back')}</a>
        <h1>{t(lang, 'si_record')}</h1>
        <p className="muted">{t(lang, 'si_choose_order_hint')}</p>
        {/* 0108 (ADR-0116): a contractor's bill from maintenance is invoiced from its own page. */}
        <p><a href="#supplier_invoices/bills">{t(lang, 'si_bills_link')}</a></p>
        {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
        {orders === null ? (failure ? null : <Loading lang={lang} />) : orders.length === 0 ? <p className="muted">{t(lang, 'si_no_orders')}</p> : (
          <table className="table">
            <thead>
              <tr>
                <th>{t(lang, 'si_order')}</th><th>{t(lang, 'supplier')}</th><th>{t(lang, 'business_date')}</th>
                <th>{t(lang, 'si_order_total')}</th><th>{t(lang, 'si_lines_to_bill')}</th><th />
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.purchase_order_id}>
                  <td><bdi dir="ltr">{o.number}</bdi></td>
                  <td><bdi dir="ltr">{o.supplier_code}</bdi> — {supplierName(lang, o)}</td>
                  <td><bdi dir="ltr">{o.business_date}</bdi></td>
                  <td><bdi dir="ltr">{formatMinor(lang, o.total_minor)}</bdi></td>
                  <td>{o.lines_to_bill}</td>
                  <td><button type="button" className="small" onClick={() => void choose(o.purchase_order_id)}>{t(lang, 'si_bill_order')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    );
  }

  const byNo = new Map(order.lines.map((l) => [l.line_no, l]));
  const checked = new Map((preview?.lines ?? []).map((c) => [c.lineNo, c]));
  return (
    <section>
      <a href="#supplier_invoices">{t(lang, 'back')}</a>
      <h1>{t(lang, 'si_record')} · <bdi dir="ltr">{order.number}</bdi></h1>
      <p>
        {t(lang, 'supplier')}: <strong><bdi dir="ltr">{order.supplier_code}</bdi> — {supplierName(lang, order)}</strong>
        {' · '}{t(lang, 'si_vat_rate')}: <bdi dir="ltr">{formatVat(order.vat_rate_bp)}%</bdi>
        {' · '}{t(lang, 'si_terms', { n: order.payment_terms_days })}{' '}
        <button type="button" className="small" disabled={busy || inDoubt}
          onClick={() => { pick.current++; setOrder(null); setDrafts([]); }}>{t(lang, 'si_change_order')}</button>
      </p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <form className="form" onSubmit={submit}>
        {/* Locked while a request is out, not only once it is in doubt: what Retry resends is what was on screen. */}
        <fieldset className="plain" disabled={inDoubt || busy}>
          <h2>{t(lang, 'si_lines')}</h2>
          <p className="muted">{t(lang, 'si_lines_hint')}</p>
          {drafts.length === 0 ? <p className="muted">{t(lang, 'si_nothing_to_bill')}</p> : (
            <table className="table">
              <thead>
                <tr>
                  <th>#</th><th>{t(lang, 'item_code')}</th><th>{t(lang, 'si_received')}</th><th>{t(lang, 'si_already_billed')}</th>
                  <th>{t(lang, 'si_order_price')}</th><th>{t(lang, 'quantity')}</th><th>{t(lang, 'si_price')}</th>
                </tr>
              </thead>
              <tbody>
                {drafts.map((d) => {
                  const l = byNo.get(d.lineNo)!;
                  const c = checked.get(d.lineNo);
                  return (
                    <tr key={d.lineNo}>
                      <td>{d.lineNo}</td>
                      <td><bdi dir="ltr">{l.code}</bdi> — {localName(lang, l)}</td>
                      <td><bdi dir="ltr">{formatQuantity(l.received)}</bdi> {unit(l.unit_key)}</td>
                      <td><bdi dir="ltr">{formatQuantity(l.invoiced)}</bdi> {unit(l.unit_key)}</td>
                      <td><bdi dir="ltr">{formatMinor(lang, l.price_minor, order.currency)}</bdi></td>
                      <td>
                        <input aria-label={t(lang, 'quantity')} dir="ltr" inputMode="decimal" maxLength={19}
                          value={d.quantity} onChange={(e) => change(d.lineNo, { quantity: e.target.value })} />
                        {c?.quantityDiffers ? <div className="muted">{t(lang, 'si_quantity_differs')}</div> : null}
                      </td>
                      <td>
                        <input aria-label={t(lang, 'si_price')} dir="ltr" inputMode="decimal" maxLength={16}
                          value={d.price} onChange={(e) => change(d.lineNo, { price: e.target.value })} />
                        {c?.priceDiffers ? <div className="muted">{t(lang, 'si_price_differs')}</div> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          <Field label={t(lang, 'si_number')}>
            <input type="text" dir="ltr" required maxLength={MAX_NUMBER} value={number} onChange={(e) => setNumber(e.target.value)} />
          </Field>
          <Field label={t(lang, 'si_invoice_date')}>
            <input type="date" dir="ltr" required value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
          </Field>
          <Field label={t(lang, 'si_due_date')} hint={t(lang, 'si_due_date_hint', { n: order.payment_terms_days })}>
            <input type="date" dir="ltr" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </Field>
          <Field label={t(lang, 'si_vat')} hint={t(lang, 'si_amount_hint')}>
            <input dir="ltr" inputMode="decimal" required maxLength={17} value={vat} onChange={(e) => setVat(e.target.value)} />
          </Field>
          <Field label={t(lang, 'si_total')} hint={t(lang, 'si_amount_hint')}>
            <input dir="ltr" inputMode="decimal" required maxLength={17} value={total} onChange={(e) => setTotal(e.target.value)} />
          </Field>
          <Field label={t(lang, 'reason')} hint={t(lang, 'si_reason_hint')}>
            <input type="text" required maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>

          {built.ok ? (
            <dl className="facts">
              <dt>{t(lang, 'si_subtotal')}</dt><dd><bdi dir="ltr">{formatMinor(lang, Number(built.subtotal), order.currency)}</bdi></dd>
              {preview !== null ? (
                <>
                  <dt>{t(lang, 'si_expected_vat')}</dt><dd><bdi dir="ltr">{formatMinor(lang, Number(preview.expectedVat), order.currency)}</bdi></dd>
                  <dt>{t(lang, 'si_expected_total')}</dt>
                  <dd><bdi dir="ltr">{formatMinor(lang, Number(preview.subtotal + BigInt(v.ok ? v.value : 0)), order.currency)}</bdi></dd>
                </>
              ) : null}
            </dl>
          ) : null}
          {preview !== null
            ? <Notice tone="info" text={t(lang, preview.differs ? 'si_preview_differs' : 'si_preview_matches')} /> : null}
          <button type="submit" className="primary" disabled={busy || drafts.length === 0}>{busy ? t(lang, 'saving') : t(lang, 'si_record')}</button>
        </fieldset>
      </form>
    </section>
  );
}

// --- one invoice ---------------------------------------------------------------

/**
 * One invoice whole (0050's erp.get_supplier_invoice()): what was billed, what each line was
 * checked against, and every decision. An invoice is never changed: one that differs waits
 * for someone holding approve who did not record it; any standing invoice may be voided.
 */
export function InvoicePage({ ctx, supplierInvoiceId }: { ctx: Ctx; supplierInvoiceId: string }) {
  const { api, lang, data, onFailure } = ctx;
  const [invoice, setInvoice] = useState<SupplierInvoice | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const answer = await api.getSupplierInvoice(supplierInvoiceId);
    if (mine !== seq.current) return;
    if (answer.ok) {
      setInvoice(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure, supplierInvoiceId]);

  useEffect(() => {
    setInvoice(null);
    setBanner(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  if (invoice === null) {
    return (
      <section>
        <a href="#supplier_invoices">{t(lang, 'back')}</a>
        {failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />}
      </section>
    );
  }

  const onDone: Done = (outcome) => {
    setBanner(outcome === 'checked' ? null : outcome === 'already' ? { tone: 'info', text: t(lang, 'decision_already_recorded') }
      : { tone: 'ok', text: t(lang, 'saved') });
    void load();
  };
  const unit = (key: string) => unitName(lang, data.units, key);
  const actions = invoiceActions(invoice, data.person.person_id, ctx.supplierInvoices);
  const ownPending = invoice.state === 'pending' && invoice.recorded_by === data.person.person_id && ctx.supplierInvoices.approves;
  return (
    <section>
      <a href="#supplier_invoices">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1><bdi dir="ltr">{invoice.number}</bdi> · <StateText lang={lang} state={invoice.state} /></h1>
      </header>
      {banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {invoice.state === 'pending' ? <Notice tone="info" text={t(lang, 'si_pending_hint')} /> : null}
      {ownPending ? <Notice tone="info" text={t(lang, 'si_own_invoice')} /> : null}
      <dl className="facts">
        <dt>{t(lang, 'supplier')}</dt><dd><bdi dir="ltr">{invoice.supplier_code}</bdi> — {supplierName(lang, invoice)}</dd>
        {invoice.purchase_order_number !== null
          ? <><dt>{t(lang, 'si_order')}</dt><dd><bdi dir="ltr">{invoice.purchase_order_number}</bdi></dd></>
          : (
            <>
              <dt>{t(lang, 'si_on_bill')}</dt>
              <dd>
                {invoice.maintenance_job_title}
                {invoice.bill_amount_minor !== null
                  ? <> · <bdi dir="ltr">{formatMinor(lang, invoice.bill_amount_minor, invoice.currency)}</bdi></> : null}
              </dd>
            </>
          )}
        <dt>{t(lang, 'si_invoice_date')}</dt><dd><bdi dir="ltr">{invoice.invoice_date}</bdi></dd>
        <dt>{t(lang, 'si_due_date')}</dt><dd><bdi dir="ltr">{invoice.due_date}</bdi></dd>
        <dt>{t(lang, 'si_subtotal')}</dt><dd><bdi dir="ltr">{formatMinor(lang, invoice.subtotal_minor, invoice.currency)}</bdi></dd>
        <dt>{t(lang, 'si_vat')} (<bdi dir="ltr">{formatVat(invoice.vat_rate_bp)}%</bdi>)</dt>
        <dd>
          <bdi dir="ltr">{formatMinor(lang, invoice.vat_minor, invoice.currency)}</bdi>
          {invoice.vat_differs
            ? <div className="muted">{t(lang, 'si_vat_differs', { amount: formatMinor(lang, invoice.expected_vat_minor, invoice.currency) })}</div> : null}
        </dd>
        <dt>{t(lang, 'si_total')}</dt>
        <dd>
          <strong><bdi dir="ltr">{formatMinor(lang, invoice.total_minor, invoice.currency)}</bdi></strong>
          {invoice.total_differs ? <div className="muted">{t(lang, 'si_total_differs')}</div> : null}
          {invoice.bill_differs === true ? <div className="muted">{t(lang, 'si_bill_total_differs')}</div> : null}
        </dd>
        <dt>{t(lang, 'si_recorded')}</dt>
        <dd>{formatRiyadh(lang, invoice.recorded_at)} · <span dir="ltr" title={invoice.recorded_by}>{personLabel(ctx, invoice.recorded_by)}</span></dd>
      </dl>

      {invoice.lines.length > 0 ? <h2>{t(lang, 'si_lines')}</h2> : null}
      {invoice.lines.length > 0 ? (<table className="table">
        <thead>
          <tr>
            <th>#</th><th>{t(lang, 'item_code')}</th><th>{t(lang, 'quantity')}</th><th>{t(lang, 'si_price')}</th>
            <th>{t(lang, 'si_amount')}</th><th>{t(lang, 'si_check')}</th>
          </tr>
        </thead>
        <tbody>
          {invoice.lines.map((l) => (
            <tr key={l.line_no}>
              <td>{l.order_line_no}</td>
              <td><bdi dir="ltr">{l.code}</bdi> — {localName(lang, l)}</td>
              <td><bdi dir="ltr">{formatQuantity(l.quantity)}</bdi> {unit(l.unit_key)}</td>
              <td><bdi dir="ltr">{formatMinor(lang, l.price_minor, invoice.currency)}</bdi></td>
              <td><bdi dir="ltr">{formatMinor(lang, l.amount_minor, invoice.currency)}</bdi></td>
              <td>
                {!l.price_differs && !l.quantity_differs ? t(lang, 'si_line_matches') : null}
                {l.price_differs
                  ? <div>{t(lang, 'si_line_price_differs', { price: formatMinor(lang, l.order_price_minor, invoice.currency) })}</div> : null}
                {l.quantity_differs
                  ? <div>{t(lang, 'si_line_quantity_differs', { quantity: formatQuantity(l.available_quantity), unit: unit(l.unit_key) })}</div> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>) : null}

      {actions.map((a) => <DecideInvoice key={a} ctx={ctx} invoice={invoice} decision={a} onDone={onDone} />)}
      {/* An adjustment is asked of the CFO (0052), from the payment pages' own form; only a payable invoice takes one. */}
      {(invoice.state === 'matched' || invoice.state === 'approved') && ctx.paymentRequests.raises && ctx.paymentRequests.sees ? (
        <p className="actions">
          <a className="button" href={`#payment_requests/changes/new/${invoice.supplier_invoice_id}`}>{t(lang, 'pch_adjust')}</a>
        </p>
      ) : null}

      <InvoiceCopies ctx={ctx} invoice={invoice} onDone={onDone} />

      <h2>{t(lang, 'history')}</h2>
      <table className="table">
        <thead>
          <tr><th>{t(lang, 'decided_at')}</th><th>{t(lang, 'si_decision')}</th><th>{t(lang, 'reason')}</th><th>{t(lang, 'decided_by')}</th></tr>
        </thead>
        <tbody>
          {invoice.history.map((h) => (
            <tr key={h.decision_id}>
              <td>{formatRiyadh(lang, h.decided_at)}</td>
              <td>{label(lang, `si_kind_${h.kind}`)} · {label(lang, `si_state_${h.state}`)}</td>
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
 * Approve, reject or void (0050's erp.decide_supplier_invoice()), with a reason. The decision
 * is the path; the invoice read after a lost answer says whether it was made.
 */
function DecideInvoice({ ctx, invoice, decision, onDone }: { ctx: Ctx; invoice: SupplierInvoice; decision: InvoiceDecision; onDone: Done }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const w = useWrite(ctx, () => ctx.api.getSupplierInvoice(invoice.supplier_invoice_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setReason('');
  }, (seen) => invoiceHoldsDecision(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const id = invoice.supplier_invoice_id;
    if (decision === 'approve') {
      const body = decideInvoiceBody(ids, { reason });
      void w.run(() => api.approveSupplierInvoice(id, body));
    } else if (decision === 'reject') {
      const body = decideInvoiceBody(ids, { reason });
      void w.run(() => api.rejectSupplierInvoice(id, body));
    } else {
      const body = decideInvoiceBody(ids, { reason });
      void w.run(() => api.voidSupplierInvoice(id, body));
    }
  }

  const tone = decision === 'approve' ? 'primary' : 'danger';
  if (!open) {
    return (
      <p className="actions">
        <button type="button" className={tone} onClick={() => { setReason(''); setOpen(true); }}>{t(lang, `si_${decision}`)}</button>
      </p>
    );
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, `si_${decision}_hint`)}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'reason')}>
          <input type="text" required maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className={tone} disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, `si_${decision}`)}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}
