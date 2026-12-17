import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Failure, PaymentRequest, SecondApprovalLimit, SecondApprovalRow } from '../api.ts';
import type { Ctx } from '../context.ts';
import { formIds } from '../ids.ts';
import { localName, t } from '../i18n.ts';
import { riyalsOf } from '../payment-requests.ts';
import {
  limitBody, limitInput, MAX_SECOND_REASON, mayAnswer, secondApprovalRights, secondBody, secondHolds,
} from '../second-approval.ts';
import { formatMinor, formatRiyadh } from '../transfer-prices.ts';
import type { Done } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

/**
 * The second approval for large payments (0308, ADR-0308), as the Spicy Meal ERP has it: the
 * limit, set or switched off by whoever holds its write, and the approved payments above it that
 * wait for a second approval or were refused. Organisation-wide; read when the page opens.
 */
export function SecondApprovalPage({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = secondApprovalRights(ctx.facilityId, ctx.viewer);
  const [limit, setLimit] = useState<SecondApprovalLimit | null | undefined>(undefined);
  const [rows, setRows] = useState<readonly SecondApprovalRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  const read = useCallback(async () => {
    const [l, r] = await Promise.all([api.secondApprovalLimit(), api.secondApprovals()]);
    if (l.ok) setLimit(l.value); else if (!onFailure(l)) setFailure(l);
    if (r.ok) setRows(r.value); else if (!onFailure(r)) setFailure(r);
  }, [api, onFailure]);

  useEffect(() => {
    void read();
  }, [read]);

  const w = useWrite(ctx, () => api.secondApprovalLimit(), () => { void read(); }, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setAmount('');
    setReason('');
  }, (seen) => (seen as SecondApprovalLimit | null)?.decision_id === ids.decision_id);

  function submit(e: FormEvent) {
    e.preventDefault();
    const a = limitInput(amount);
    if (!a.ok) return setProblem(t(lang, 'second_bad_limit'));
    setProblem(null);
    const body = limitBody(ids, a.value, limit?.decision_id ?? null, reason);
    void w.run(() => api.setSecondApprovalLimit(body));
  }

  const current = limit === undefined ? null : limit?.limit_minor ?? null;
  return (
    <section>
      <a href="#payment_requests">{t(lang, 'back')}</a>
      <header className="page-header"><h1>{t(lang, 'second_title')}</h1></header>
      <p className="muted">{t(lang, 'second_hint')}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {limit === undefined ? (failure ? null : <Loading lang={lang} />) : (
        <dl className="facts">
          <dt>{t(lang, 'second_limit')}</dt>
          <dd>
            {current === null ? t(lang, 'second_off') : <strong><bdi dir="ltr">{formatMinor(lang, current)}</bdi></strong>}
            {limit !== null ? <span className="muted"> · {formatRiyadh(lang, limit.decided_at)} · <bdi>{localName(lang, { name_en: limit.actor_name_en, name_ar: limit.actor_name_ar })}</bdi></span> : null}
          </dd>
        </dl>
      )}
      {rights.setsLimit && limit !== undefined ? (!open ? (
        <p className="actions">
          <button type="button" onClick={() => { setAmount(current === null ? '' : riyalsOf(current)); setProblem(null); setOpen(true); }}>
            {t(lang, 'second_change')}
          </button>
        </p>
      ) : (
        <form className="inline-form compact" onSubmit={submit}>
          {problem ? <Notice tone="error" text={problem} /> : null}
          {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
          {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
          <fieldset className="plain" disabled={w.locked}>
            <Field label={t(lang, 'second_limit')} hint={t(lang, 'second_limit_hint')}>
              <input type="text" inputMode="decimal" dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field label={t(lang, 'second_reason')}>
              <input type="text" maxLength={MAX_SECOND_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'save')}</button>
            <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
          </fieldset>
        </form>
      )) : null}

      <h2>{t(lang, 'second_waiting')}</h2>
      {rows === null ? (failure ? null : <Loading lang={lang} />) : rows.length === 0
        ? <Notice tone="ok" text={t(lang, 'second_none')} /> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'supplier')}</th><th>{t(lang, 'pay_amount')}</th><th>{t(lang, 'second_counted')}</th>
              <th>{t(lang, 'pay_pay_by')}</th><th>{t(lang, 'second_state')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.payment_request_id} className={r.state === 'waiting' ? 'attention' : undefined}>
                <td>
                  <a href={`#payment_requests/${r.payment_request_id}`}>
                    <bdi dir="ltr">{r.supplier_code}</bdi> — <bdi>{localName(lang, { name_en: r.supplier_name_en, name_ar: r.supplier_name_ar })}</bdi>
                    {r.invoice_number !== null ? <> · <bdi dir="ltr">{r.invoice_number}</bdi></> : null}
                  </a>
                </td>
                <td><bdi dir="ltr">{formatMinor(lang, r.amount_minor)}</bdi></td>
                <td><bdi dir="ltr">{formatMinor(lang, r.total_minor)}</bdi></td>
                <td><bdi dir="ltr">{r.pay_by}</bdi></td>
                <td>{t(lang, `second_state_${r.state}`)}{r.reason !== null ? <> · <bdi>{r.reason}</bdi></> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/**
 * On a payment request's page: whether its approval needs a second, and Give or Refuse for whoever
 * may answer it. Nothing shows when none is needed.
 */
export function SecondApprovalPanel({ ctx, request, onDone }: { ctx: Ctx; request: PaymentRequest; onDone: Done }) {
  const { api, lang, onFailure } = ctx;
  const id = request.payment_request_id;
  const rights = secondApprovalRights(ctx.facilityId, ctx.viewer);
  const [row, setRow] = useState<SecondApprovalRow | null | undefined>(undefined);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [answer, setAnswer] = useState<'give' | 'refuse' | null>(null);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  const read = useCallback(async () => {
    const a = await api.secondApprovalOf(id);
    if (a.ok) { setRow(a.value); setFailure(null); } else if (!onFailure(a)) setFailure(a);
  }, [api, id, onFailure]);

  useEffect(() => {
    void read();
  }, [read, request.state]);

  const w = useWrite(ctx, () => api.secondApprovalOf(id), (outcome) => { void read(); onDone(outcome); }, () => {
    setIds(formIds(['decision_id'] as const));
    setAnswer(null);
    setReason('');
  }, (seen) => secondHolds(seen, row ?? null));

  if (row === undefined || row === null) return failure ? <FailureNotice lang={lang} failure={failure} /> : null;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (answer === null) return;
    if (answer === 'refuse' && reason.trim() === '') return setProblem(t(lang, 'second_reason_needed'));
    setProblem(null);
    const chosen = answer;
    const body = secondBody(ids, reason);
    void w.run(() => api.decideSecondApproval(id, chosen, body));
  }

  return (
    <>
      <h2>{t(lang, 'second_title')}</h2>
      <Notice tone={row.state === 'given' ? 'ok' : row.state === 'refused' ? 'error' : 'info'}
        text={t(lang, `second_panel_${row.state}`, {
          limit: formatMinor(lang, row.limit_minor), counted: formatMinor(lang, row.total_minor),
          who: row.answered_by_name_en === null ? '' : localName(lang, { name_en: row.answered_by_name_en, name_ar: row.answered_by_name_ar ?? row.answered_by_name_en }),
          reason: row.reason ?? '',
        })} />
      {mayAnswer(row, request.requested_by, ctx.data.person.person_id, rights) ? (answer === null ? (
        <p className="actions">
          <button type="button" className="primary" onClick={() => setAnswer('give')}>{t(lang, 'second_give')}</button>
          <button type="button" onClick={() => setAnswer('refuse')}>{t(lang, 'second_refuse')}</button>
        </p>
      ) : (
        <form className="inline-form compact" onSubmit={submit}>
          {problem ? <Notice tone="error" text={problem} /> : null}
          {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
          {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
          <fieldset className="plain" disabled={w.locked}>
            <Field label={t(lang, 'second_reason')}>
              <input type="text" maxLength={MAX_SECOND_REASON} required={answer === 'refuse'} value={reason}
                onChange={(e) => setReason(e.target.value)} />
            </Field>
            <button type="submit" className="primary" disabled={w.busy}>
              {w.busy ? t(lang, 'saving') : t(lang, answer === 'give' ? 'second_give' : 'second_refuse')}
            </button>
            <button type="button" onClick={() => setAnswer(null)}>{t(lang, 'cancel')}</button>
          </fieldset>
        </form>
      )) : null}
    </>
  );
}
