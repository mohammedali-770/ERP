import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { BillToInvoice, Failure, RecordInvoiceOnBillInput } from '../api.ts';
import { isDay } from '../branch-order-reports.ts';
import { amountInput } from '../cash-purchases.ts';
import type { Ctx } from '../context.ts';
import { formIds } from '../ids.ts';
import { localName, t } from '../i18n.ts';
import { onBillBody, previewOnBill } from '../invoice-on-bill.ts';
import { copyUrl } from '../maintenance.ts';
import { isUnanswered, writeOutcome } from '../items.ts';
import { DEFAULT_VAT, formatVat, vatInput } from '../purchase-orders.ts';
import { MAX_REASON } from '../supplier-invoices.ts';
import { formatMinor } from '../transfer-prices.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';

/** The bills waiting for an invoice, read once per page (0108's erp.maintenance_bills_to_invoice()). */
function useBills(ctx: Ctx): { bills: readonly BillToInvoice[] | null; failure: Failure | null } {
  const { api, onFailure } = ctx;
  const [bills, setBills] = useState<readonly BillToInvoice[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  useEffect(() => {
    let live = true;
    void api.billsToInvoice().then((answer) => {
      if (!live) return;
      if (answer.ok) setBills(answer.value);
      else if (!onFailure(answer)) setFailure(answer);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure]);
  return { bills, failure };
}

// --- the bills waiting ---------------------------------------------------------

/**
 * Contractors' bills the maintenance supervisor recorded on a job (0107) that no invoice stands
 * on yet, oldest first (ADR-0116). Organisation-wide, as all finance (ADR-0060 F4).
 */
export function BillsToInvoice({ ctx }: { ctx: Ctx }) {
  const { lang } = ctx;
  const { bills, failure } = useBills(ctx);
  if (!ctx.supplierInvoices.records) return <Notice tone="info" text={t(lang, 'si_read_only')} />;
  return (
    <section>
      <a href="#supplier_invoices">{t(lang, 'back')}</a>
      <h1>{t(lang, 'si_bills')}</h1>
      <p className="muted">{t(lang, 'si_bills_hint')}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {bills === null ? (failure ? null : <Loading lang={lang} />) : bills.length === 0 ? <p className="muted">{t(lang, 'si_bills_none')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'si_bill_number')}</th><th>{t(lang, 'supplier')}</th><th>{t(lang, 'si_bill_job')}</th>
              <th>{t(lang, 'si_bill_billed_on')}</th><th>{t(lang, 'si_bill_amount')}</th><th />
            </tr>
          </thead>
          <tbody>
            {bills.map((b) => (
              <tr key={b.bill_id}>
                <td><bdi dir="ltr">{b.bill_number}</bdi></td>
                <td><bdi dir="ltr">{b.supplier_code}</bdi> — {localName(lang, { name_en: b.supplier_name_en, name_ar: b.supplier_name_ar })}</td>
                <td>{b.job_title} · <bdi dir="ltr">{b.facility_code}</bdi></td>
                <td><bdi dir="ltr">{b.billed_on}</bdi></td>
                <td><bdi dir="ltr">{formatMinor(lang, b.amount_minor, b.currency)}</bdi></td>
                <td><a className="button small" href={`#supplier_invoices/bills/${b.bill_id}`}>{t(lang, 'si_bill_record')}</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

// --- recording one -------------------------------------------------------------

/**
 * An invoice on one bill (0108's erp.record_supplier_invoice_for_bill()): the bill gives the
 * supplier, the number and the day; the accountant types the rate, the VAT and the total as the
 * paper prints them. What 0108 will find is shown before sending; it runs the check itself.
 */
export function InvoiceOnBill({ ctx, billId }: { ctx: Ctx; billId: string }) {
  const { api, lang, onFailure } = ctx;
  const { bills, failure: readFailure } = useBills(ctx);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [ids, setIds] = useState(() => formIds(['decision_id', 'supplier_invoice_id'] as const));
  const [rate, setRate] = useState(DEFAULT_VAT);
  const [vat, setVat] = useState('');
  const [total, setTotal] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  // The request as first sent: Retry resends exactly this, never the fields as they are now.
  const sent = useRef<RecordInvoiceOnBillInput | null>(null);
  // One request at a time: two quick Enters sent the same id twice (found in review, on stock).
  const out = useRef(false);
  // Anything typed is work: every way out of the page asks first (leave.ts).
  const { setLeaveGuard } = ctx;
  const typed = vat !== '' || total !== '' || reason !== '' || dueDate !== '';
  useEffect(() => {
    setLeaveGuard(() => typed);
    return () => setLeaveGuard(null);
  }, [setLeaveGuard, typed]);

  if (!ctx.supplierInvoices.records) return <Notice tone="info" text={t(lang, 'si_read_only')} />;
  const bill = bills?.find((b) => b.bill_id === billId) ?? null;

  async function send(body: RecordInvoiceOnBillInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.recordInvoiceOnBill(billId, body);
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

  /** The copy is read only when asked for, and hidden again on a second press. */
  async function toggleCopy() {
    if (shown !== null) return setShown(null);
    const answer = await api.maintenanceBillCopy(billId);
    if (answer.ok) setShown(copyUrl({ content_type: answer.value.copy_type, content_base64: answer.value.content_base64 }));
    else if (!onFailure(answer)) setFailure(answer);
  }

  const r = vatInput(rate);
  const v = amountInput(vat);
  const tot = amountInput(total);
  const preview = bill !== null && r.ok && v.ok && tot.ok ? previewOnBill(bill.amount_minor, r.value, v.value, tot.value) : null;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (bill === null) return;
    const vatRateBp = vatInput(rate);
    if (!vatRateBp.ok) return setProblem(t(lang, 'si_bad_vat_rate'));
    const vatMinor = amountInput(vat);
    if (!vatMinor.ok) return setProblem(t(lang, 'si_bad_vat'));
    const totalMinor = amountInput(total);
    if (!totalMinor.ok) return setProblem(t(lang, 'si_bad_total'));
    if (totalMinor.value < vatMinor.value) return setProblem(t(lang, 'si_bill_total_below_vat'));
    if (dueDate.trim() !== '' && (!isDay(dueDate.trim()) || dueDate.trim() < bill.billed_on)) return setProblem(t(lang, 'si_bad_due_date'));
    setProblem(null);
    const body = onBillBody(ids, { dueDate, vatRateBp: vatRateBp.value, vatMinor: vatMinor.value, totalMinor: totalMinor.value, reason });
    void send(body);
  }

  if (bill === null) {
    return (
      <section>
        <a href="#supplier_invoices/bills">{t(lang, 'back')}</a>
        <h1>{t(lang, 'si_bill_record')}</h1>
        {readFailure ? <FailureNotice lang={lang} failure={readFailure} /> : null}
        {bills === null ? (readFailure ? null : <Loading lang={lang} />) : <Notice tone="info" text={t(lang, 'si_bill_gone')} />}
      </section>
    );
  }

  return (
    <section>
      <a href="#supplier_invoices/bills">{t(lang, 'back')}</a>
      <h1>{t(lang, 'si_bill_record')} · <bdi dir="ltr">{bill.bill_number}</bdi></h1>
      <dl className="facts">
        <dt>{t(lang, 'supplier')}</dt>
        <dd><bdi dir="ltr">{bill.supplier_code}</bdi> — {localName(lang, { name_en: bill.supplier_name_en, name_ar: bill.supplier_name_ar })}</dd>
        <dt>{t(lang, 'si_bill_job')}</dt>
        <dd>{bill.job_title} · <bdi dir="ltr">{bill.facility_code}</bdi></dd>
        <dt>{t(lang, 'si_bill_billed_on')}</dt><dd><bdi dir="ltr">{bill.billed_on}</bdi></dd>
        <dt>{t(lang, 'si_bill_amount')}</dt><dd><bdi dir="ltr">{formatMinor(lang, bill.amount_minor, bill.currency)}</bdi></dd>
        <dt>{t(lang, 'si_bill_work')}</dt><dd>{bill.work_done}</dd>
      </dl>
      {bill.copy_type !== null ? (
        <p>
          <button type="button" className="small" onClick={() => void toggleCopy()}>
            {t(lang, shown !== null ? 'mnt_copy_hide' : 'mnt_copy_show')} · {bill.copy_type === 'application/pdf' ? 'PDF' : t(lang, 'mnt_copy_photo')}
          </button>
          {shown === null ? null : bill.copy_type === 'application/pdf' ? (
            <span> <a href={shown} download={`bill-${bill.bill_number}.pdf`}>{t(lang, 'mnt_copy_download')}</a></span>
          ) : (
            <img className="delivery-photo" src={shown} alt={t(lang, 'mnt_bill_copy_alt', { number: bill.bill_number })} />
          )}
        </p>
      ) : null}
      <p className="muted">{t(lang, 'si_bill_form_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <form className="form" onSubmit={submit}>
        {/* Locked while a request is out, not only once it is in doubt: what Retry resends is what was on screen. */}
        <fieldset className="plain" disabled={inDoubt || busy}>
          <Field label={t(lang, 'si_vat_rate')} hint={t(lang, 'si_bill_rate_hint')}>
            <input dir="ltr" inputMode="decimal" required maxLength={7} value={rate} onChange={(e) => setRate(e.target.value)} />
          </Field>
          <Field label={t(lang, 'si_vat')} hint={t(lang, 'si_amount_hint')}>
            <input dir="ltr" inputMode="decimal" required maxLength={17} value={vat} onChange={(e) => setVat(e.target.value)} />
          </Field>
          <Field label={t(lang, 'si_total')} hint={t(lang, 'si_amount_hint')}>
            <input dir="ltr" inputMode="decimal" required maxLength={17} value={total} onChange={(e) => setTotal(e.target.value)} />
          </Field>
          <Field label={t(lang, 'si_due_date')} hint={t(lang, 'si_bill_due_hint')}>
            <input type="date" dir="ltr" min={bill.billed_on} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </Field>
          <Field label={t(lang, 'reason')} hint={t(lang, 'si_reason_hint')}>
            <input type="text" required maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          {preview !== null && !preview.impossible ? (
            <dl className="facts">
              <dt>{t(lang, 'si_subtotal')}</dt><dd><bdi dir="ltr">{formatMinor(lang, Number(preview.subtotal), bill.currency)}</bdi></dd>
              <dt>{t(lang, 'si_expected_vat')} ({r.ok ? formatVat(r.value) : ''}%)</dt>
              <dd><bdi dir="ltr">{formatMinor(lang, Number(preview.expectedVat), bill.currency)}</bdi></dd>
            </dl>
          ) : null}
          {preview !== null && !preview.impossible && preview.billDiffers ? <Notice tone="info" text={t(lang, 'si_bill_total_differs')} /> : null}
          {preview !== null && !preview.impossible
            ? <Notice tone="info" text={t(lang, preview.vatDiffers || preview.billDiffers ? 'si_preview_differs' : 'si_preview_matches')} /> : null}
          <button type="submit" className="primary" disabled={busy}>{busy ? t(lang, 'saving') : t(lang, 'si_bill_record')}</button>
        </fieldset>
      </form>
    </section>
  );
}
