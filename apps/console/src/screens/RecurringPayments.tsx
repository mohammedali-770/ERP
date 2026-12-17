import { useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  Failure, RecurringPayment, RecurringPaymentRow, RetireRecurringPaymentInput, SetRecurringPaymentInput, Supplier,
} from '../api.ts';
import type { Ctx } from '../context.ts';
import { dayIn } from '../cash-purchases.ts';
import { shortId } from '../format.ts';
import { formIds } from '../ids.ts';
import { label, localName, t, type Key, type Lang } from '../i18n.ts';
import { isUnanswered, writeOutcome } from '../items.ts';
import { MAX_REASON } from '../payment-requests.ts';
import {
  EVERY_OFFERED, MAX_TITLE, occurrences, recurringBody, recurringProblems, recurringRights, type RecurringDraft,
  type RecurringProblem,
} from '../recurring-payments.ts';
import { formatMinor, formatRiyadh } from '../transfer-prices.ts';
import { SpendPicker } from './SpendLists.tsx';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';

const PROBLEM_KEY: Readonly<Record<RecurringProblem, Key>> = {
  title: 'rec_bad_title', amount: 'rec_bad_amount', every: 'rec_bad_every', next_due: 'rec_bad_next_due', ends_on: 'rec_bad_ends_on',
  spend: 'spend_bad_choice',
};

function supplierName(lang: Lang, r: { supplier_name_en: string; supplier_name_ar: string }): string {
  return localName(lang, { name_en: r.supplier_name_en, name_ar: r.supplier_name_ar });
}

function personLabel(ctx: Ctx, id: string): string {
  const { lang, data } = ctx;
  return id === data.person.person_id
    ? (localName(lang, { name_en: data.person.full_name_en, name_ar: data.person.full_name_ar }) || shortId(id))
    : shortId(id);
}

function everyLabel(lang: Lang, n: number): string {
  return (EVERY_OFFERED as readonly number[]).includes(n) ? label(lang, `rec_every_${n}`) : t(lang, 'rec_every_n', { n });
}

/** Riyals as the form shows them, from whole halalas: digits only, never a float. */
function riyalsText(minor: number): string {
  const s = String(minor).padStart(3, '0');
  return `${s.slice(0, -2)}.${s.slice(-2)}`;
}

// --- the list ----------------------------------------------------------------

/** Every recurring payment (0055's erp.recurring_payments()), organisation-wide; reading raises what is due. */
export function RecurringList({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = recurringRights(ctx.paymentRequests);
  const [rows, setRows] = useState<readonly RecurringPaymentRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  useEffect(() => {
    if (!rights.reads) return;
    let live = true;
    void api.recurringPayments().then((answer) => {
      if (!live) return;
      if (answer.ok) setRows(answer.value);
      else if (!onFailure(answer)) setFailure(answer);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, rights.reads]);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  return (
    <section>
      <a href="#payment_requests">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1>{t(lang, 'rec_title')}</h1>
        {rights.sets ? <a className="button primary" href="#payment_requests/recurring/new">{t(lang, 'rec_new')}</a> : null}
      </header>
      <p className="muted">{t(lang, 'rec_hint')}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : rows.length === 0 ? <p className="muted">{t(lang, 'rec_none')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'rec_name')}</th><th>{t(lang, 'supplier')}</th><th>{t(lang, 'pay_amount')}</th>
              <th>{t(lang, 'rec_every')}</th><th>{t(lang, 'rec_next_due')}</th><th>{t(lang, 'rec_last_request')}</th>
              <th>{t(lang, 'rec_status')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.recurring_payment_id}>
                <td><a href={`#payment_requests/recurring/${r.recurring_payment_id}`}><bdi>{r.title}</bdi></a></td>
                <td><bdi dir="ltr">{r.supplier_code}</bdi> — {supplierName(lang, r)}</td>
                <td><bdi dir="ltr">{formatMinor(lang, r.amount_minor, r.currency)}</bdi></td>
                <td>{everyLabel(lang, r.every_months)}</td>
                <td>{r.status !== 'active' || r.ended ? '—' : <bdi dir="ltr">{r.next_due}</bdi>}</td>
                <td>
                  {r.last_request_id === null ? '—' : (
                    <a href={`#payment_requests/${r.last_request_id}`}>
                      <bdi dir="ltr">{r.last_due_on}</bdi>
                      {r.last_request_state !== null ? <> · {label(lang, `pay_state_${r.last_request_state}`)}</> : null}
                    </a>
                  )}
                </td>
                <td>{r.status === 'retired' ? t(lang, 'rec_status_retired') : r.ended ? t(lang, 'rec_status_ended') : t(lang, 'rec_status_active')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

// --- setting one up or changing it ---------------------------------------------

/** A supplier to pay: active ones only, organisation-wide, as 0055's supplier_is_active asks. */
function RecurringSupplierFinder({ ctx, onPick }: { ctx: Ctx; onPick: (s: Supplier) => void }) {
  const { api, lang } = ctx;
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<readonly Supplier[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const seq = useRef(0);

  async function find() {
    const q = search.trim();
    if (q === '') return;
    const mine = ++seq.current;
    const answer = await api.listSuppliers({ facilityId: null, status: 'active', search: q, limit: 20 });
    if (mine !== seq.current) return;
    if (answer.ok) {
      setFound(answer.value.suppliers);
      setFailure(null);
    } else if (!ctx.onFailure(answer)) {
      setFailure(answer);
    }
  }

  return (
    <div className="finder">
      <Field label={t(lang, 'find_supplier')} hint={t(lang, 'find_supplier_hint')}>
        <input
          type="search"
          maxLength={100}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void find(); } }}
        />
      </Field>
      <button type="button" className="small" onClick={() => void find()}>{t(lang, 'search')}</button>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {found !== null && found.length === 0 ? <p className="muted">{t(lang, 'no_suppliers_match')}</p> : null}
      {found !== null && found.length > 0 ? (
        <ul className="plain-list">
          {found.map((s) => (
            <li key={s.supplier_id}>
              <button type="button" className="small" onClick={() => onPick(s)}>{t(lang, 'choose')}</button>{' '}
              <bdi dir="ltr">{s.code}</bdi> — {localName(lang, s)}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * The form (0055's erp.set_recurring_payment()), new or a change: what it is called, how much,
 * how often, its next due day and, where there is one, its last day. A change states the
 * decision it was read against; a new one states null.
 */
function RecurringForm({ ctx, supplierLabel, recurringPaymentId, expected, initial, onDone }: {
  ctx: Ctx;
  supplierLabel: string;
  /** Null for a new one: its id is minted with the form. */
  recurringPaymentId: string | null;
  expected: string | null;
  initial: RecurringDraft;
  onDone: (recurringPaymentId: string, already: boolean) => void;
}) {
  const { api, lang, onFailure, setLeaveGuard } = ctx;
  const [ids, setIds] = useState(() => {
    const minted = formIds(['decision_id', 'recurring_payment_id'] as const);
    return recurringPaymentId === null ? minted : { ...minted, recurring_payment_id: recurringPaymentId };
  });
  const [draft, setDraft] = useState<RecurringDraft>(initial);
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  // The request as first sent: Retry resends exactly this, never the fields as they are now.
  const sent = useRef<SetRecurringPaymentInput | null>(null);
  const out = useRef(false);
  const changed = JSON.stringify(draft) !== JSON.stringify(initial);
  useEffect(() => {
    setLeaveGuard(() => changed);
    return () => setLeaveGuard(null);
  }, [setLeaveGuard, changed]);

  function set<K extends keyof RecurringDraft>(key: K, value: RecurringDraft[K]) {
    setDraft((d) => ({ ...d, [key]: value }));
  }

  async function send(body: SetRecurringPaymentInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.setRecurringPayment(body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'saved' || outcome === 'already') {
      setLeaveGuard(null);
      onDone(body.recurring_payment_id, outcome === 'already');
      return;
    }
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!answer.ok && !onFailure(answer)) setFailure(answer);
  }

  /** Does the payment stand as sent? Then the lost attempt recorded it. If not, nothing was: a new decision id. */
  async function startOver() {
    setBusy(true);
    const found = await api.getRecurringPayment(ids.recurring_payment_id);
    setBusy(false);
    const recorded = found.ok && found.value.history.some((h) => h.decision_id === ids.decision_id);
    if (recorded) {
      setLeaveGuard(null);
      onDone(ids.recurring_payment_id, true);
    } else if (found.ok ? found.value.as_of_decision_id === expected : found.status === 'not_found') {
      setIds((current) => ({ ...current, decision_id: formIds(['decision_id'] as const).decision_id }));
      sent.current = null;
      setInDoubt(false);
      setFailure(null);
    } else if (found.ok) {
      // Someone else changed it meanwhile: read it again before anything unlocks.
      setLeaveGuard(null);
      onDone(ids.recurring_payment_id, false);
    } else if (!onFailure(found)) {
      setFailure(found);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const found = recurringProblems(draft, dayIn(new Date())).map((p) => t(lang, PROBLEM_KEY[p]));
    setProblems(found);
    if (found.length > 0) return;
    void send(recurringBody(ids, draft, expected));
  }

  const every = Number(draft.every);
  const preview = /^\d{4}-\d{2}-\d{2}$/.test(draft.nextDue) && EVERY_OFFERED.includes(every as typeof EVERY_OFFERED[number])
    ? occurrences(draft.nextDue, every, 3, draft.endsOn.trim() === '' ? null : draft.endsOn) : [];

  return (
    <>
      {problems.length > 0 ? <Notice tone="error" text={problems[0]!} lines={problems.slice(1)} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <form className="form" onSubmit={submit}>
        <fieldset className="plain" disabled={inDoubt || busy}>
          <p><strong>{t(lang, 'supplier')}:</strong> {supplierLabel}</p>
          <Field label={t(lang, 'rec_name')} hint={t(lang, 'rec_name_hint')}>
            <input type="text" required maxLength={MAX_TITLE} value={draft.title} onChange={(e) => set('title', e.target.value)} />
          </Field>
          <Field label={t(lang, 'pay_amount')} hint={t(lang, 'rec_amount_hint')}>
            <input dir="ltr" inputMode="decimal" required maxLength={20} value={draft.amount} onChange={(e) => set('amount', e.target.value)} />
          </Field>
          <Field label={t(lang, 'rec_every')}>
            <select value={draft.every} onChange={(e) => set('every', e.target.value)}>
              {EVERY_OFFERED.map((n) => <option key={n} value={String(n)}>{everyLabel(lang, n)}</option>)}
            </select>
          </Field>
          <Field label={t(lang, 'rec_next_due')} hint={t(lang, 'rec_next_due_hint')}>
            <input type="date" dir="ltr" required value={draft.nextDue} onChange={(e) => set('nextDue', e.target.value)} />
          </Field>
          <Field label={t(lang, 'rec_ends_on')} hint={t(lang, 'rec_ends_on_hint')}>
            <input type="date" dir="ltr" value={draft.endsOn} onChange={(e) => set('endsOn', e.target.value)} />
          </Field>
          {preview.length > 0 ? (
            <p className="muted">{t(lang, 'rec_next_three')} <bdi dir="ltr">{preview.join(' · ')}</bdi></p>
          ) : null}
          <SpendPicker ctx={ctx} expenseCategoryId={draft.expenseCategoryId} costCentreId={draft.costCentreId}
            onCategory={(id) => set('expenseCategoryId', id)} onCostCentre={(id) => set('costCentreId', id)} />
          <Field label={t(lang, 'rec_reason')} hint={t(lang, 'rec_reason_hint')}>
            <input type="text" maxLength={MAX_REASON} value={draft.reason} onChange={(e) => set('reason', e.target.value)} />
          </Field>
          <button type="submit" className="primary" disabled={busy}>{busy ? t(lang, 'saving') : t(lang, 'rec_save')}</button>
        </fieldset>
      </form>
    </>
  );
}

const EMPTY_DRAFT = (today: string): RecurringDraft => ({
  supplierId: '', title: '', amount: '', every: '1', nextDue: today, endsOn: '', reason: '', expenseCategoryId: '', costCentreId: '',
});

/** A new recurring payment: its supplier first, then the form. Needs write on payment requests, no approval. */
export function RecurringNew({ ctx }: { ctx: Ctx }) {
  const { lang } = ctx;
  const rights = recurringRights(ctx.paymentRequests);
  const [supplier, setSupplier] = useState<Supplier | null>(null);

  if (!rights.sets) return <Notice tone="info" text={t(lang, 'pay_read_only')} />;

  return (
    <section>
      <a href="#payment_requests/recurring">{t(lang, 'back')}</a>
      <h1>{t(lang, 'rec_new')}</h1>
      <p className="muted">{t(lang, 'rec_new_hint')}</p>
      {supplier === null ? <RecurringSupplierFinder ctx={ctx} onPick={setSupplier} /> : (
        <RecurringForm
          ctx={ctx}
          supplierLabel={`${supplier.code} — ${localName(lang, supplier)}`}
          recurringPaymentId={null}
          expected={null}
          initial={{ ...EMPTY_DRAFT(dayIn(new Date())), supplierId: supplier.supplier_id }}
          onDone={(id, already) => ctx.navigate({ screen: 'recurring_payment', recurringPaymentId: id },
            already ? t(lang, 'decision_already_recorded') : t(lang, 'saved'))}
        />
      )}
    </section>
  );
}

// --- retiring ---------------------------------------------------------------------

/** Retire (0055's erp.retire_recurring_payment()): against the decision read, with a reason. Final. */
function RetireForm({ ctx, recurringPaymentId, expected, onDone }: {
  ctx: Ctx; recurringPaymentId: string; expected: string; onDone: (already: boolean) => void;
}) {
  const { api, lang, onFailure } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  const sent = useRef<RetireRecurringPaymentInput | null>(null);
  const out = useRef(false);

  async function send(body: RetireRecurringPaymentInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.retireRecurringPayment(recurringPaymentId, body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'saved' || outcome === 'already') {
      onDone(outcome === 'already');
      return;
    }
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!answer.ok && !onFailure(answer)) setFailure(answer);
  }

  async function startOver() {
    setBusy(true);
    const found = await api.getRecurringPayment(recurringPaymentId);
    setBusy(false);
    if (!found.ok) {
      if (!onFailure(found)) setFailure(found);
    } else if (found.value.history.some((h) => h.decision_id === ids.decision_id)) {
      onDone(true);
    } else if (found.value.as_of_decision_id === expected) {
      setIds(formIds(['decision_id'] as const));
      sent.current = null;
      setInDoubt(false);
      setFailure(null);
    } else {
      onDone(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const r = reason.trim();
    if (r === '') return;
    void send({ decision_id: ids.decision_id, expected_decision_id: expected, reason: r });
  }

  return (
    <form className="form" onSubmit={submit}>
      <h2>{t(lang, 'rec_retire')}</h2>
      <p className="muted">{t(lang, 'rec_retire_hint')}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <fieldset className="plain" disabled={inDoubt || busy}>
        <Field label={t(lang, 'rec_retire_reason')}>
          <input type="text" required maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" disabled={busy}>{busy ? t(lang, 'saving') : t(lang, 'rec_retire')}</button>
      </fieldset>
    </form>
  );
}

// --- one recurring payment ----------------------------------------------------

/** One recurring payment (0055's erp.get_recurring_payment()): what it is, the requests it raised, its history. */
export function RecurringPage({ ctx, recurringPaymentId }: { ctx: Ctx; recurringPaymentId: string }) {
  const { api, lang, onFailure } = ctx;
  const rights = recurringRights(ctx.paymentRequests);
  const [payment, setPayment] = useState<RecurringPayment | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    setPayment(null);
    void api.getRecurringPayment(recurringPaymentId).then((answer) => {
      if (!live) return;
      if (answer.ok) setPayment(answer.value);
      else if (!onFailure(answer)) setFailure(answer);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, recurringPaymentId, reload]);

  if (payment === null) {
    return (
      <section>
        <a href="#payment_requests/recurring">{t(lang, 'back')}</a>
        {failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />}
      </section>
    );
  }

  const cur = payment.currency;
  const active = payment.status === 'active';
  const today = dayIn(new Date());
  function done(already: boolean) {
    setEditing(false);
    setNotice(already ? t(lang, 'decision_already_recorded') : t(lang, 'saved'));
    setReload((n) => n + 1);
  }

  return (
    <section>
      <a href="#payment_requests/recurring">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1><bdi>{payment.title}</bdi></h1>
        {rights.sets && active && !editing ? <button type="button" onClick={() => setEditing(true)}>{t(lang, 'rec_change')}</button> : null}
      </header>
      {notice !== null ? <Notice tone="ok" text={notice} /> : null}
      {editing ? (
        <RecurringForm
          ctx={ctx}
          supplierLabel={`${payment.supplier_code} — ${supplierName(lang, payment)}`}
          recurringPaymentId={payment.recurring_payment_id}
          expected={payment.as_of_decision_id}
          initial={{
            supplierId: payment.supplier_id,
            title: payment.title,
            amount: riyalsText(payment.amount_minor),
            every: String(payment.every_months),
            nextDue: payment.next_due < today ? today : payment.next_due,
            endsOn: payment.ends_on ?? '',
            reason: '',
            expenseCategoryId: payment.expense_category_id,
            costCentreId: payment.cost_centre_id,
          }}
          onDone={(_, already) => done(already)}
        />
      ) : (
        <dl className="facts">
          <dt>{t(lang, 'supplier')}</dt><dd><bdi dir="ltr">{payment.supplier_code}</bdi> — {supplierName(lang, payment)}</dd>
          <dt>{t(lang, 'pay_amount')}</dt><dd><bdi dir="ltr">{formatMinor(lang, payment.amount_minor, cur)}</bdi></dd>
          <dt>{t(lang, 'rec_every')}</dt><dd>{everyLabel(lang, payment.every_months)}</dd>
          <dt>{t(lang, 'rec_next_due')}</dt><dd>{!active || payment.ended ? '—' : <bdi dir="ltr">{payment.next_due}</bdi>}</dd>
          <dt>{t(lang, 'rec_ends_on')}</dt><dd>{payment.ends_on === null ? t(lang, 'rec_no_end') : <bdi dir="ltr">{payment.ends_on}</bdi>}</dd>
          <dt>{t(lang, 'rec_status')}</dt>
          <dd>{payment.status === 'retired' ? t(lang, 'rec_status_retired') : payment.ended ? t(lang, 'rec_status_ended') : t(lang, 'rec_status_active')}</dd>
          <dt>{t(lang, 'spend_category')}</dt><dd><bdi dir="ltr">{payment.expense_category_code}</bdi></dd>
          <dt>{t(lang, 'spend_cost_centre')}</dt><dd><bdi dir="ltr">{payment.cost_centre_code}</bdi></dd>
          <dt>{t(lang, 'rec_set_by')}</dt><dd><span dir="ltr" title={payment.set_by}>{personLabel(ctx, payment.set_by)}</span></dd>
        </dl>
      )}

      <h2>{t(lang, 'rec_requests')}</h2>
      {payment.requests.length === 0 ? <p className="muted">{t(lang, 'rec_requests_none')}</p> : (
        <table className="table">
          <thead><tr><th>{t(lang, 'rec_due_on')}</th><th>{t(lang, 'pay_amount')}</th><th>{t(lang, 'pay_state')}</th></tr></thead>
          <tbody>
            {payment.requests.map((r) => (
              <tr key={r.payment_request_id}>
                <td><a href={`#payment_requests/${r.payment_request_id}`}><bdi dir="ltr">{r.due_on}</bdi></a></td>
                <td><bdi dir="ltr">{formatMinor(lang, r.amount_minor, cur)}</bdi></td>
                <td>{label(lang, `pay_state_${r.state}`)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {rights.sets && active && !editing ? (
        <RetireForm ctx={ctx} recurringPaymentId={payment.recurring_payment_id} expected={payment.as_of_decision_id} onDone={done} />
      ) : null}

      <h2>{t(lang, 'history')}</h2>
      <table className="table">
        <thead><tr><th>{t(lang, 'rec_when')}</th><th>{t(lang, 'rec_what')}</th><th>{t(lang, 'rec_who')}</th><th>{t(lang, 'rec_reason')}</th></tr></thead>
        <tbody>
          {payment.history.map((h) => (
            <tr key={h.decision_id}>
              <td>{formatRiyadh(lang, h.decided_at)}</td>
              <td>
                {label(lang, `rec_kind_${h.kind}`)}
                {h.kind === 'recurring_raised' && h.payment_request_id !== null
                  ? <> · <a href={`#payment_requests/${h.payment_request_id}`}><bdi dir="ltr">{h.raised_for}</bdi></a></> : null}
                {h.kind === 'recurring_set'
                  ? <> · <bdi dir="ltr">{formatMinor(lang, h.amount_minor, cur)}</bdi> · {everyLabel(lang, h.every_months)} · <bdi dir="ltr">{h.next_due}</bdi></> : null}
              </td>
              <td><span dir="ltr" title={h.actor_id}>{personLabel(ctx, h.actor_id)}</span></td>
              <td>{h.reason === null ? '—' : <bdi>{h.reason}</bdi>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
