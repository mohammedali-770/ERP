import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { CustomerInvoiceLineRow, CustomerInvoiceRow, CustomerReceiptRow, CustomerRow, Failure, GlAccountRow } from '../api.ts';
import type { Ctx } from '../context.ts';
import { riyadhToday } from '../costing.ts';
import {
  AGING_BUCKETS, aging, creditBody, customerBody, customerHolds, customerRights, invoiceActions, invoiceBody, invoiceHolds,
  linesBody, linesTotals, MAX_CANCEL_REASON, MAX_CUSTOMER_ADDRESS, MAX_CUSTOMER_CR, MAX_CUSTOMER_NAME, MAX_EINVOICE_NO,
  MAX_INVOICE_NOTES, MAX_LINE_DESCRIPTION, MAX_RECEIPT_NOTES, MAX_RECEIPT_REFERENCE, receiptBody, receiptHolds, statement,
  type CustomerDraft, type CustomerProblem, type LineDraft,
} from '../customers.ts';
import { formIds } from '../ids.ts';
import { localName, t, type Key, type Lang } from '../i18n.ts';
import { formatMinor } from '../transfer-prices.ts';
import type { Done, Outcome } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

const money = (lang: Lang, v: number | bigint) => <bdi dir="ltr">{formatMinor(lang, Number(v))}</bdi>;
const riyals = (minor: number | null) => (minor === null ? '' : (minor / 100).toFixed(2));
const problemText = (lang: Lang, p: CustomerProblem, line?: number) =>
  t(lang, `cu_problem_${p}` as Key) + (line === undefined ? '' : ` (${t(lang, 'cu_line_no', { n: String(line) })})`);
const blankLine = (): LineDraft => ({ description: '', quantity: '1', price: '', vatPercent: '15' });

/** A customer added or changed (0326's erp.set_customer()), stated whole against the decision read. */
function CustomerForm({ ctx, row, onDone, onClose }: { ctx: Ctx; row: CustomerRow | null; onDone: Done; onClose: () => void }) {
  const { api, lang } = ctx;
  const today = riyadhToday(new Date());
  const [ids, setIds] = useState(() => formIds(['decision_id', 'customer_id'] as const));
  const [draft, setDraft] = useState<CustomerDraft>(() => ({
    name: row?.name ?? '', vatNumber: row?.vat_number ?? '', crNumber: row?.cr_number ?? '', address: row?.address ?? '',
    creditDays: row?.credit_days === null || row === null ? '30' : String(row.credit_days), creditLimit: riyals(row?.credit_limit_minor ?? null),
    active: row?.active ?? true,
  }));
  const [problem, setProblem] = useState<string | null>(null);
  const customerId = row?.customer_id ?? ids.customer_id;
  const set = (patch: Partial<CustomerDraft>) => setDraft((d) => ({ ...d, ...patch }));

  const w = useWrite(ctx, () => api.customers(today), onDone, () => {
    setIds(formIds(['decision_id', 'customer_id'] as const));
  }, (seen) => customerHolds(seen, ids.decision_id, row === null ? ids.customer_id : null));

  function submit(e: FormEvent) {
    e.preventDefault();
    const built = customerBody(ids.decision_id, draft, row?.as_of_decision_id ?? null);
    if (!built.ok) return setProblem(problemText(lang, built.problem));
    setProblem(null);
    const body = built.body;
    void w.run(() => api.setCustomer(customerId, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{row === null ? t(lang, 'cu_new_title') : <bdi>{row.name}</bdi>}</h3>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'cu_name')}>
          <input type="text" maxLength={MAX_CUSTOMER_NAME} value={draft.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label={t(lang, 'cu_vat_number')} hint={t(lang, 'cu_vat_number_hint')}>
          <input type="text" inputMode="numeric" dir="ltr" maxLength={15} value={draft.vatNumber} onChange={(e) => set({ vatNumber: e.target.value })} />
        </Field>
        <Field label={t(lang, 'cu_cr_number')}>
          <input type="text" dir="ltr" maxLength={MAX_CUSTOMER_CR} value={draft.crNumber} onChange={(e) => set({ crNumber: e.target.value })} />
        </Field>
        <Field label={t(lang, 'cu_address')}>
          <input type="text" maxLength={MAX_CUSTOMER_ADDRESS} value={draft.address} onChange={(e) => set({ address: e.target.value })} />
        </Field>
        <Field label={t(lang, 'cu_credit_days')}>
          <input type="text" inputMode="numeric" dir="ltr" value={draft.creditDays} onChange={(e) => set({ creditDays: e.target.value })} />
        </Field>
        <Field label={t(lang, 'cu_credit_limit')} hint={t(lang, 'cu_credit_limit_hint')}>
          <input type="text" inputMode="decimal" dir="ltr" value={draft.creditLimit} onChange={(e) => set({ creditLimit: e.target.value })} />
        </Field>
        {row !== null ? (
          <label className="check">
            <input type="checkbox" checked={draft.active} onChange={(e) => set({ active: e.target.checked })} /> {t(lang, 'cu_active')}
          </label>
        ) : null}
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'cu_save')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** The lines of an invoice or credit note, with what 0326 will make of them. */
function LinesEditor({ lang, lines, onChange }: { lang: Lang; lines: readonly LineDraft[]; onChange: (l: LineDraft[]) => void }) {
  const set = (i: number, patch: Partial<LineDraft>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const built = linesBody(lines);
  const totals = built.ok ? linesTotals(built.body) : null;
  return (
    <div>
      <table className="table">
        <thead>
          <tr><th>{t(lang, 'cu_line_description')}</th><th>{t(lang, 'cu_line_quantity')}</th><th>{t(lang, 'cu_line_price')}</th>
            <th>{t(lang, 'cu_line_vat')}</th><th><span className="visually-hidden">{t(lang, 'coa_actions')}</span></th></tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td><input type="text" maxLength={MAX_LINE_DESCRIPTION} aria-label={t(lang, 'cu_line_description')} value={l.description}
                onChange={(e) => set(i, { description: e.target.value })} /></td>
              <td><input type="text" inputMode="decimal" dir="ltr" aria-label={t(lang, 'cu_line_quantity')} value={l.quantity}
                onChange={(e) => set(i, { quantity: e.target.value })} /></td>
              <td><input type="text" inputMode="decimal" dir="ltr" aria-label={t(lang, 'cu_line_price')} value={l.price}
                onChange={(e) => set(i, { price: e.target.value })} /></td>
              <td><input type="text" inputMode="decimal" dir="ltr" aria-label={t(lang, 'cu_line_vat')} value={l.vatPercent}
                onChange={(e) => set(i, { vatPercent: e.target.value })} /></td>
              <td>{lines.length > 1 ? <button type="button" onClick={() => onChange(lines.filter((_, j) => j !== i))}>{t(lang, 'cu_line_remove')}</button> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" onClick={() => onChange([...lines, blankLine()])}>{t(lang, 'cu_line_add')}</button>
      {totals !== null ? (
        <p className="muted">
          {t(lang, 'cu_subtotal')}: {money(lang, totals.subtotal)} · {t(lang, 'cu_vat')}: {money(lang, totals.vat)} · {t(lang, 'cu_total')}: {money(lang, totals.total)}
        </p>
      ) : null}
    </div>
  );
}

/** An invoice recorded (0326's erp.record_customer_invoice()): the official e-invoice is issued elsewhere. */
function InvoiceForm({ ctx, customers, income, onDone, onClose }: {
  ctx: Ctx; customers: readonly CustomerRow[]; income: readonly GlAccountRow[]; onDone: Done; onClose: () => void;
}) {
  const { api, lang } = ctx;
  const today = riyadhToday(new Date());
  const [ids, setIds] = useState(() => formIds(['invoice_id'] as const));
  const [customerId, setCustomerId] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(today);
  const [dueDate, setDueDate] = useState('');
  const [branchId, setBranchId] = useState('');
  const [glAccountId, setGlAccountId] = useState('');
  const [einvoiceNo, setEinvoiceNo] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<LineDraft[]>(() => [blankLine()]);
  const [problem, setProblem] = useState<string | null>(null);
  const invoiceId = ids.invoice_id;
  const branches = ctx.data.facilities.filter((f) => f.facility_type === 'branch');

  const w = useWrite(ctx, () => api.customerInvoices(null), onDone, () => {
    setIds(formIds(['invoice_id'] as const));
  }, (seen) => invoiceHolds(seen, ids.invoice_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const built = invoiceBody({ customerId, invoiceDate, dueDate, branchId, glAccountId, einvoiceNo, notes, lines });
    if (!built.ok) return setProblem(problemText(lang, built.problem, built.line));
    setProblem(null);
    const body = built.body;
    void w.run(() => api.recordCustomerInvoice(invoiceId, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'cu_invoice_new')}</h3>
      <p className="muted">{t(lang, 'cu_invoice_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'cu_customer')}>
          <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
            <option value="">{t(lang, 'cu_choose_customer')}</option>
            {customers.filter((c) => c.active).map((c) => <option key={c.customer_id} value={c.customer_id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label={t(lang, 'cu_invoice_date')}>
          <input type="date" dir="ltr" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
        </Field>
        <Field label={t(lang, 'cu_due_date')} hint={t(lang, 'cu_due_date_hint')}>
          <input type="date" dir="ltr" min={invoiceDate} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>
        <Field label={t(lang, 'cu_branch')}>
          <select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <option value="">{t(lang, 'cu_no_branch')}</option>
            {branches.map((f) => <option key={f.facility_id} value={f.facility_id}>{f.code} · {localName(lang, f)}</option>)}
          </select>
        </Field>
        <Field label={t(lang, 'cu_income_account')}>
          <select value={glAccountId} onChange={(e) => setGlAccountId(e.target.value)}>
            <option value="">{t(lang, 'cu_catering_sales')}</option>
            {income.map((a) => <option key={a.gl_account_id} value={a.gl_account_id}>{a.code} · {localName(lang, a)}</option>)}
          </select>
        </Field>
        <Field label={t(lang, 'cu_einvoice_no')}>
          <input type="text" dir="ltr" maxLength={MAX_EINVOICE_NO} value={einvoiceNo} onChange={(e) => setEinvoiceNo(e.target.value)} />
        </Field>
        <Field label={t(lang, 'cu_notes')}>
          <input type="text" maxLength={MAX_INVOICE_NOTES} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <LinesEditor lang={lang} lines={lines} onChange={setLines} />
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'cu_invoice_save')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** A credit note against an invoice (0326's erp.record_customer_credit()): saying why, no more than is owed. */
function CreditForm({ ctx, invoice, onDone, onClose }: { ctx: Ctx; invoice: CustomerInvoiceRow; onDone: Done; onClose: () => void }) {
  const { api, lang } = ctx;
  const today = riyadhToday(new Date());
  const [ids, setIds] = useState(() => formIds(['credit_id'] as const));
  const [day, setDay] = useState(today < invoice.invoice_date ? invoice.invoice_date : today);
  const [einvoiceNo, setEinvoiceNo] = useState('');
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState<LineDraft[]>(() => [blankLine()]);
  const [problem, setProblem] = useState<string | null>(null);
  const invoiceId = invoice.customer_invoice_id;
  const creditId = ids.credit_id;

  const w = useWrite(ctx, () => api.customerInvoices(null), onDone, () => {
    setIds(formIds(['credit_id'] as const));
  }, (seen) => invoiceHolds(seen, ids.credit_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const built = creditBody(invoice, day, einvoiceNo, reason, lines);
    if (!built.ok) return setProblem(problemText(lang, built.problem, built.line));
    setProblem(null);
    const body = built.body;
    void w.run(() => api.recordCustomerCredit(invoiceId, creditId, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3><bdi dir="ltr">{invoice.number}</bdi> · {t(lang, 'cu_credit')}</h3>
      <p className="muted">{t(lang, 'cu_credit_hint', { open: formatMinor(lang, invoice.open_minor) })}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'cu_credit_date')}>
          <input type="date" dir="ltr" min={invoice.invoice_date} value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <Field label={t(lang, 'cu_reason')}>
          <input type="text" maxLength={MAX_CANCEL_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <Field label={t(lang, 'cu_einvoice_no')}>
          <input type="text" dir="ltr" maxLength={MAX_EINVOICE_NO} value={einvoiceNo} onChange={(e) => setEinvoiceNo(e.target.value)} />
        </Field>
        <LinesEditor lang={lang} lines={lines} onChange={setLines} />
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'cu_credit')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** Money received (0326's erp.record_customer_receipt()): set against the invoices named, the rest the oldest first. */
function ReceiptForm({ ctx, customers, invoices, cash, onDone, onClose }: {
  ctx: Ctx; customers: readonly CustomerRow[]; invoices: readonly CustomerInvoiceRow[]; cash: readonly GlAccountRow[];
  onDone: Done; onClose: () => void;
}) {
  const { api, lang } = ctx;
  const today = riyadhToday(new Date());
  const [ids, setIds] = useState(() => formIds(['receipt_id'] as const));
  const [customerId, setCustomerId] = useState('');
  const [receiptDate, setReceiptDate] = useState(today);
  const [amount, setAmount] = useState('');
  const [glAccountId, setGlAccountId] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [against, setAgainst] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const receiptId = ids.receipt_id;
  const open = invoices.filter((i) => i.customer_id === customerId && i.kind === 'invoice' && i.status === 'issued' && i.open_minor > 0)
    .sort((a, b) => (a.due_date < b.due_date ? -1 : 1));

  const w = useWrite(ctx, () => api.customerReceipts(null), onDone, () => {
    setIds(formIds(['receipt_id'] as const));
  }, (seen) => receiptHolds(seen, ids.receipt_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const built = receiptBody({ customerId, receiptDate, amount, glAccountId, reference, notes, against }, open, today);
    if (!built.ok) return setProblem(problemText(lang, built.problem));
    setProblem(null);
    const body = built.body;
    void w.run(() => api.recordCustomerReceipt(receiptId, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'cu_receipt_new')}</h3>
      <p className="muted">{t(lang, 'cu_receipt_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'cu_customer')}>
          <select value={customerId} onChange={(e) => { setCustomerId(e.target.value); setAgainst({}); }}>
            <option value="">{t(lang, 'cu_choose_customer')}</option>
            {customers.map((c) => <option key={c.customer_id} value={c.customer_id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label={t(lang, 'cu_receipt_date')}>
          <input type="date" dir="ltr" max={today} value={receiptDate} onChange={(e) => setReceiptDate(e.target.value)} />
        </Field>
        <Field label={t(lang, 'cu_amount')}>
          <input type="text" inputMode="decimal" dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label={t(lang, 'cu_received_into')}>
          <select value={glAccountId} onChange={(e) => setGlAccountId(e.target.value)}>
            <option value="">{t(lang, 'jv_choose_account')}</option>
            {cash.map((a) => <option key={a.gl_account_id} value={a.gl_account_id}>{a.code} · {localName(lang, a)}</option>)}
          </select>
        </Field>
        <Field label={t(lang, 'cu_reference')}>
          <input type="text" dir="ltr" maxLength={MAX_RECEIPT_REFERENCE} value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
        <Field label={t(lang, 'cu_notes')}>
          <input type="text" maxLength={MAX_RECEIPT_NOTES} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {open.length > 0 ? (
          <table className="table">
            <caption>{t(lang, 'cu_set_against')}</caption>
            <thead><tr><th>{t(lang, 'cu_number')}</th><th>{t(lang, 'cu_due_date')}</th><th>{t(lang, 'cu_open')}</th><th>{t(lang, 'cu_amount')}</th></tr></thead>
            <tbody>
              {open.map((i) => (
                <tr key={i.customer_invoice_id}>
                  <td><bdi dir="ltr">{i.number}</bdi></td><td><bdi dir="ltr">{i.due_date}</bdi></td><td>{money(lang, i.open_minor)}</td>
                  <td><input type="text" inputMode="decimal" dir="ltr" aria-label={t(lang, 'cu_amount')} value={against[i.customer_invoice_id] ?? ''}
                    onChange={(e) => setAgainst((a) => ({ ...a, [i.customer_invoice_id]: e.target.value }))} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'cu_receipt_save')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

type Cancelling = { kind: 'invoice'; row: CustomerInvoiceRow } | { kind: 'receipt'; row: CustomerReceiptRow };

/** An invoice, credit note or receipt cancelled by the CFO (0326's erp.cancel_customer_record()), saying why. */
function CancelForm({ ctx, target, onDone, onClose }: { ctx: Ctx; target: Cancelling; onDone: Done; onClose: () => void }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const recordId = target.kind === 'invoice' ? target.row.customer_invoice_id : target.row.customer_receipt_id;
  const isInvoice = target.kind === 'invoice';

  const w = useWrite(ctx, () => (isInvoice ? api.customerInvoices(null) : api.customerReceipts(null)), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => (isInvoice ? invoiceHolds(seen, recordId, true) : receiptHolds(seen, recordId, true)));

  function submit(e: FormEvent) {
    e.preventDefault();
    const why = reason.trim();
    if (why === '') return setProblem(problemText(lang, 'reason'));
    setProblem(null);
    if (isInvoice) {
      const body = { decision_id: ids.decision_id, reason: why };
      void w.run(() => api.cancelCustomerInvoice(recordId, body));
      return;
    }
    const body = { decision_id: ids.decision_id, reason: why };
    void w.run(() => api.cancelCustomerReceipt(recordId, body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      <h3><bdi dir="ltr">{target.row.number}</bdi> · {t(lang, 'cu_cancel')}</h3>
      <p className="muted">{t(lang, isInvoice ? 'cu_cancel_invoice_hint' : 'cu_cancel_receipt_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'cu_reason')}>
          <input type="text" maxLength={MAX_CANCEL_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'cu_cancel')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** An invoice's lines, read when it is opened. */
function InvoiceLines({ ctx, invoice }: { ctx: Ctx; invoice: CustomerInvoiceRow }) {
  const { api, lang } = ctx;
  const [lines, setLines] = useState<readonly CustomerInvoiceLineRow[] | null>(null);
  useEffect(() => {
    let live = true;
    void api.customerInvoiceLines(invoice.customer_invoice_id).then((a) => { if (live && a.ok) setLines(a.value); });
    return () => { live = false; };
  }, [api, invoice.customer_invoice_id]);
  if (lines === null) return <Loading lang={lang} />;
  return (
    <table className="table">
      <thead><tr><th>{t(lang, 'cu_line_description')}</th><th>{t(lang, 'cu_line_quantity')}</th><th>{t(lang, 'cu_line_price')}</th>
        <th>{t(lang, 'cu_line_vat')}</th><th>{t(lang, 'cu_subtotal')}</th><th>{t(lang, 'cu_vat')}</th></tr></thead>
      <tbody>
        {lines.map((l) => (
          <tr key={l.line_no}>
            <td><bdi>{l.description}</bdi></td><td><bdi dir="ltr">{l.quantity}</bdi></td><td>{money(lang, l.unit_price_minor)}</td>
            <td><bdi dir="ltr">{(l.vat_rate_bp / 100).toString()}%</bdi></td><td>{money(lang, l.amount_minor)}</td><td>{money(lang, l.vat_minor)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const TABS = ['customers', 'invoices', 'receipts', 'aging', 'statement'] as const;
type Tab = (typeof TABS)[number];
type Open = { kind: 'customer'; row: CustomerRow | null } | { kind: 'invoice' } | { kind: 'credit'; row: CustomerInvoiceRow }
  | { kind: 'receipt' } | { kind: 'cancel'; target: Cancelling } | { kind: 'lines'; row: CustomerInvoiceRow } | null;

/**
 * Customers (0326, ADR-0327), the Spicy Meal ERP's receivables: customers who buy on credit, their
 * invoices and credit notes, the money received, what is owed by how late it is, and a statement.
 * Organisation-wide; read when the page opens, never on a timer.
 */
export function Customers({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = customerRights(ctx.facilityId, ctx.viewer);
  const today = riyadhToday(new Date());
  const [tab, setTab] = useState<Tab>('customers');
  const [customers, setCustomers] = useState<readonly CustomerRow[] | null>(null);
  const [invoices, setInvoices] = useState<readonly CustomerInvoiceRow[] | null>(null);
  const [receipts, setReceipts] = useState<readonly CustomerReceiptRow[] | null>(null);
  const [accounts, setAccounts] = useState<readonly GlAccountRow[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [agingDay, setAgingDay] = useState(today);
  const [stCustomer, setStCustomer] = useState('');
  const [stFrom, setStFrom] = useState(`${today.slice(0, 4)}-01-01`);
  const [stTo, setStTo] = useState(today);

  useEffect(() => {
    if (!rights.reads) return;
    let live = true;
    const take = <T,>(a: { ok: true; value: T } | Failure, put: (v: T) => void) => {
      if (!live) return;
      if (a.ok) put(a.value);
      else if (!onFailure(a)) setFailure(a);
    };
    void api.customers(today).then((a) => take(a, setCustomers));
    void api.customerInvoices(null).then((a) => take(a, setInvoices));
    void api.customerReceipts(null).then((a) => take(a, setReceipts));
    return () => { live = false; };
  }, [api, onFailure, rights.reads, reload, today]);

  useEffect(() => {
    if (!rights.writes) return;
    let live = true;
    void api.glAccounts().then((a) => { if (live && a.ok) setAccounts(a.value.filter((g) => g.active)); });
    return () => { live = false; };
  }, [api, rights.writes]);

  const agingRows = useMemo(() => (invoices && receipts ? aging(invoices, receipts, agingDay) : null), [invoices, receipts, agingDay]);
  const st = useMemo(() => (stCustomer !== '' && invoices && receipts ? statement(stCustomer, invoices, receipts, stFrom, stTo) : null),
    [stCustomer, invoices, receipts, stFrom, stTo]);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  function done(outcome: Outcome) {
    setOpen(null);
    setNotice(outcome === 'already' ? t(lang, 'decision_already_recorded') : outcome === 'saved' ? t(lang, 'saved') : null);
    setReload((n) => n + 1);
  }

  function start(next: Open) {
    setNotice(null);
    setOpen(next);
  }

  const cash = accounts.filter((a) => a.statement_group === 'cash');
  const income = accounts.filter((a) => a.account_type === 'income');
  const busy = open !== null && open.kind !== 'lines';
  const stName = customers?.find((c) => c.customer_id === stCustomer)?.name ?? '';

  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'cu_title')}</h1>
        {rights.writes ? (
          <div className="actions">
            <button type="button" className="primary" disabled={busy} onClick={() => start({ kind: 'invoice' })}>{t(lang, 'cu_invoice_new')}</button>
            <button type="button" disabled={busy} onClick={() => start({ kind: 'receipt' })}>{t(lang, 'cu_receipt_new')}</button>
            <button type="button" disabled={busy} onClick={() => start({ kind: 'customer', row: null })}>{t(lang, 'cu_add')}</button>
          </div>
        ) : null}
      </header>
      <p className="muted">{t(lang, 'cu_hint')}</p>
      <div className="actions" role="tablist">
        {TABS.map((x) => (
          <button key={x} type="button" role="tab" aria-selected={tab === x} className={tab === x ? 'primary' : undefined} onClick={() => setTab(x)}>
            {t(lang, `cu_tab_${x}` as Key)}
          </button>
        ))}
      </div>
      {notice ? <Notice tone="ok" text={notice} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {open?.kind === 'customer' ? <CustomerForm key={open.row?.as_of_decision_id ?? 'new'} ctx={ctx} row={open.row} onDone={done} onClose={() => setOpen(null)} /> : null}
      {open?.kind === 'invoice' && customers ? <InvoiceForm ctx={ctx} customers={customers} income={income} onDone={done} onClose={() => setOpen(null)} /> : null}
      {open?.kind === 'credit' ? <CreditForm key={open.row.customer_invoice_id} ctx={ctx} invoice={open.row} onDone={done} onClose={() => setOpen(null)} /> : null}
      {open?.kind === 'receipt' && customers && invoices
        ? <ReceiptForm ctx={ctx} customers={customers} invoices={invoices} cash={cash} onDone={done} onClose={() => setOpen(null)} /> : null}
      {open?.kind === 'cancel' ? <CancelForm ctx={ctx} target={open.target} onDone={done} onClose={() => setOpen(null)} /> : null}

      {tab === 'customers' ? (customers === null ? (failure ? null : <Loading lang={lang} />) : customers.length === 0
        ? <p className="muted">{t(lang, 'cu_empty')}</p> : (
          <table className="table">
            <thead><tr>
              <th>{t(lang, 'cu_name')}</th><th>{t(lang, 'cu_vat_number')}</th><th>{t(lang, 'cu_credit_days')}</th><th>{t(lang, 'cu_owed')}</th>
              <th>{t(lang, 'cu_overdue')}</th><th>{t(lang, 'cu_open_invoices')}</th><th><span className="visually-hidden">{t(lang, 'coa_actions')}</span></th>
            </tr></thead>
            <tbody>
              {customers.map((c) => (
                <tr key={c.customer_id} className={c.active ? undefined : 'muted'}>
                  <td><bdi>{c.name}</bdi>{c.active ? null : <div className="muted">{t(lang, 'cu_inactive')}</div>}</td>
                  <td><bdi dir="ltr">{c.vat_number ?? ''}</bdi></td>
                  <td>{c.credit_days ?? ''}</td>
                  <td>{money(lang, c.owed_minor)}{c.credit_limit_minor !== null && c.owed_minor > c.credit_limit_minor
                    ? <div className="muted">{t(lang, 'cu_over_limit')}</div> : null}</td>
                  <td>{c.overdue_minor > 0 ? money(lang, c.overdue_minor) : null}</td>
                  <td>{c.open_invoices}</td>
                  <td className="row-actions">
                    {rights.writes ? <button type="button" disabled={busy} onClick={() => start({ kind: 'customer', row: c })}>{t(lang, 'cu_change')}</button> : null}
                    <button type="button" onClick={() => { setStCustomer(c.customer_id); setTab('statement'); }}>{t(lang, 'cu_tab_statement')}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )) : null}

      {tab === 'invoices' ? (invoices === null ? (failure ? null : <Loading lang={lang} />) : invoices.length === 0
        ? <p className="muted">{t(lang, 'cu_invoices_empty')}</p> : (
          <table className="table">
            <thead><tr>
              <th>{t(lang, 'cu_number')}</th><th>{t(lang, 'cu_customer')}</th><th>{t(lang, 'cu_invoice_date')}</th><th>{t(lang, 'cu_due_date')}</th>
              <th>{t(lang, 'cu_total')}</th><th>{t(lang, 'cu_open')}</th><th>{t(lang, 'cu_status')}</th>
              <th><span className="visually-hidden">{t(lang, 'coa_actions')}</span></th>
            </tr></thead>
            <tbody>
              {invoices.map((i) => (
                <tr key={i.customer_invoice_id}>
                  <td>
                    <bdi dir="ltr">{i.number}</bdi>
                    {i.kind === 'credit' ? <div className="muted">{t(lang, 'cu_credit_of', { number: i.credit_of_number ?? '' })}</div> : null}
                    {i.einvoice_no ? <div className="muted">{t(lang, 'cu_einvoice_no')}: <bdi dir="ltr">{i.einvoice_no}</bdi></div> : null}
                  </td>
                  <td><bdi>{i.customer_name}</bdi></td>
                  <td><bdi dir="ltr">{i.invoice_date}</bdi></td>
                  <td>{i.kind === 'invoice' ? <bdi dir="ltr">{i.due_date}</bdi> : null}</td>
                  <td>{money(lang, i.kind === 'credit' ? -i.total_minor : i.total_minor)}</td>
                  <td>{i.kind === 'invoice' && i.status === 'issued' ? money(lang, i.open_minor) : null}</td>
                  <td>
                    {i.status === 'cancelled' ? t(lang, 'cu_cancelled') : i.kind === 'credit' ? t(lang, 'cu_status_credit')
                      : i.open_minor === 0 ? t(lang, 'cu_status_paid') : i.due_date < today ? t(lang, 'cu_status_overdue') : t(lang, 'cu_status_open')}
                    {i.cancel_reason ? <div className="muted"><bdi>{i.cancel_reason}</bdi></div> : null}
                  </td>
                  <td className="row-actions">
                    <button type="button" onClick={() => start(open?.kind === 'lines' && open.row.customer_invoice_id === i.customer_invoice_id ? null : { kind: 'lines', row: i })}
                      disabled={busy}>{t(lang, 'cu_lines')}</button>
                    {invoiceActions(i, rights, invoices).map((a) => (
                      <button key={a} type="button" disabled={busy}
                        onClick={() => start(a === 'credit' ? { kind: 'credit', row: i } : { kind: 'cancel', target: { kind: 'invoice', row: i } })}>
                        {t(lang, a === 'credit' ? 'cu_credit' : 'cu_cancel')}
                      </button>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )) : null}
      {tab === 'invoices' && open?.kind === 'lines' ? <InvoiceLines key={open.row.customer_invoice_id} ctx={ctx} invoice={open.row} /> : null}

      {tab === 'receipts' ? (receipts === null ? (failure ? null : <Loading lang={lang} />) : receipts.length === 0
        ? <p className="muted">{t(lang, 'cu_receipts_empty')}</p> : (
          <table className="table">
            <thead><tr>
              <th>{t(lang, 'cu_number')}</th><th>{t(lang, 'cu_customer')}</th><th>{t(lang, 'cu_receipt_date')}</th><th>{t(lang, 'cu_amount')}</th>
              <th>{t(lang, 'cu_unapplied')}</th><th>{t(lang, 'cu_received_into')}</th><th>{t(lang, 'cu_status')}</th>
              <th><span className="visually-hidden">{t(lang, 'coa_actions')}</span></th>
            </tr></thead>
            <tbody>
              {receipts.map((r) => (
                <tr key={r.customer_receipt_id}>
                  <td><bdi dir="ltr">{r.number}</bdi>{r.reference ? <div className="muted"><bdi dir="ltr">{r.reference}</bdi></div> : null}</td>
                  <td><bdi>{r.customer_name}</bdi></td>
                  <td><bdi dir="ltr">{r.receipt_date}</bdi></td>
                  <td>{money(lang, r.amount_minor)}</td>
                  <td>{r.unapplied_minor > 0 ? money(lang, r.unapplied_minor) : null}</td>
                  <td><bdi dir="ltr">{r.account_code}</bdi> · {lang === 'ar' ? r.account_ar : r.account_en}</td>
                  <td>{r.status === 'cancelled' ? t(lang, 'cu_cancelled') : t(lang, 'cu_posted')}
                    {r.cancel_reason ? <div className="muted"><bdi>{r.cancel_reason}</bdi></div> : null}</td>
                  <td className="row-actions">
                    {rights.cancels && r.status === 'posted' ? (
                      <button type="button" disabled={busy} onClick={() => start({ kind: 'cancel', target: { kind: 'receipt', row: r } })}>
                        {t(lang, 'cu_cancel')}
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )) : null}

      {tab === 'aging' ? (
        <div>
          <Field label={t(lang, 'cu_aging_day')}>
            <input type="date" dir="ltr" value={agingDay} onChange={(e) => setAgingDay(e.target.value || today)} />
          </Field>
          {agingRows === null ? <Loading lang={lang} /> : agingRows.length === 0 ? <p className="muted">{t(lang, 'cu_aging_empty')}</p> : (
            <table className="table">
              <thead><tr>
                <th>{t(lang, 'cu_customer')}</th>
                {AGING_BUCKETS.map((b) => <th key={b}>{t(lang, `cu_aging_${b}` as Key)}</th>)}
                <th>{t(lang, 'cu_total')}</th><th>{t(lang, 'cu_unapplied')}</th>
              </tr></thead>
              <tbody>
                {agingRows.map((r) => (
                  <tr key={r.customerId}>
                    <td><bdi>{r.name}</bdi></td>
                    {AGING_BUCKETS.map((b) => <td key={b}>{r.buckets[b] > 0n ? money(lang, r.buckets[b]) : null}</td>)}
                    <td>{money(lang, r.total)}</td><td>{r.unapplied > 0n ? money(lang, r.unapplied) : null}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th>{t(lang, 'cu_total')}</th>
                  {AGING_BUCKETS.map((b) => <td key={b}>{money(lang, agingRows.reduce((s, r) => s + r.buckets[b], 0n))}</td>)}
                  <td>{money(lang, agingRows.reduce((s, r) => s + r.total, 0n))}</td><td />
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      ) : null}

      {tab === 'statement' ? (
        <div>
          <div className="actions">
            <Field label={t(lang, 'cu_customer')}>
              <select value={stCustomer} onChange={(e) => setStCustomer(e.target.value)}>
                <option value="">{t(lang, 'cu_choose_customer')}</option>
                {(customers ?? []).map((c) => <option key={c.customer_id} value={c.customer_id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label={t(lang, 'cu_from')}><input type="date" dir="ltr" value={stFrom} onChange={(e) => setStFrom(e.target.value)} /></Field>
            <Field label={t(lang, 'cu_to')}><input type="date" dir="ltr" value={stTo} onChange={(e) => setStTo(e.target.value || today)} /></Field>
            {st !== null ? <button type="button" onClick={() => window.print()}>{t(lang, 'cu_print')}</button> : null}
          </div>
          {st === null ? <p className="muted">{t(lang, 'cu_statement_choose')}</p> : (
            <div>
              <h2><bdi>{stName}</bdi></h2>
              <p className="muted">{t(lang, 'cu_statement_period', { from: stFrom || '—', to: stTo })}</p>
              <table className="table">
                <thead><tr>
                  <th>{t(lang, 'cu_date')}</th><th>{t(lang, 'cu_number')}</th><th>{t(lang, 'cu_kind')}</th>
                  <th>{t(lang, 'cu_debit')}</th><th>{t(lang, 'cu_credit_col')}</th><th>{t(lang, 'cu_balance')}</th>
                </tr></thead>
                <tbody>
                  <tr><td colSpan={5}>{t(lang, 'cu_opening')}</td><td>{money(lang, st.opening)}</td></tr>
                  {st.moves.map((m) => (
                    <tr key={`${m.kind}-${m.ref}`}>
                      <td><bdi dir="ltr">{m.date}</bdi></td>
                      <td><bdi dir="ltr">{m.ref}</bdi>{m.einvoiceNo ? <div className="muted"><bdi dir="ltr">{m.einvoiceNo}</bdi></div> : null}</td>
                      <td>{t(lang, `cu_kind_${m.kind}` as Key)}</td>
                      <td>{m.amount > 0n ? money(lang, m.amount) : null}</td>
                      <td>{m.amount < 0n ? money(lang, -m.amount) : null}</td>
                      <td>{money(lang, m.balance)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot><tr><th colSpan={5}>{t(lang, 'cu_closing')}</th><td>{money(lang, st.closing)}</td></tr></tfoot>
              </table>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
