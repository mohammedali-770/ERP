import { useEffect, useState, type FormEvent } from 'react';
import type { Failure, GlAccountRow, VatEntryRow, VatFiguresRow, VatReturnRow } from '../api.ts';
import { monthOf, shiftMonth } from '../branch-order-reports.ts';
import type { Ctx } from '../context.ts';
import { riyadhToday } from '../costing.ts';
import { aboutKeys } from '../general-ledger.ts';
import { localName, t, type Key, type Lang } from '../i18n.ts';
import { formIds } from '../ids.ts';
import { journalRights } from '../journals.ts';
import { formatMinor } from '../transfer-prices.ts';
import {
  filingDue, lastDay, MAX_VAT_REFERENCE, mayFile, vatHolds, vatPeriod, vatReturnActions,
} from '../vat-returns.ts';
import type { Done, Outcome } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

const money = (lang: Lang, v: number) => <bdi dir="ltr">{formatMinor(lang, v)}</bdi>;
const MAX_REASON = 300;

/** Record a period as filed on ZATCA's portal (0328's erp.file_vat_return()): its day and ZATCA's reference. */
function FileForm({ ctx, period, today, onDone, onClose }: {
  ctx: Ctx; period: { from: string; to: string }; today: string; onDone: Done; onClose: () => void;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id', 'vat_return_id'] as const));
  const [filedOn, setFiledOn] = useState(today);
  const [reference, setReference] = useState('');
  const [problem, setProblem] = useState(false);

  const w = useWrite(ctx, () => api.vatReturns(), onDone, () => {
    setIds(formIds(['decision_id', 'vat_return_id'] as const));
  }, (seen) => vatHolds(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (filedOn < lastDay(period.to) || filedOn > today) return setProblem(true);
    setProblem(false);
    const ref = reference.trim();
    const returnId = ids.vat_return_id;
    const body = { decision_id: ids.decision_id, from: period.from, to: period.to, filed_on: filedOn, reference: ref === '' ? null : ref };
    void w.run(() => api.fileVatReturn(returnId, body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      <h3>{t(lang, 'vr_file')}</h3>
      <p className="muted">{t(lang, 'vr_file_hint')}</p>
      {problem ? <Notice tone="error" text={t(lang, 'rule_vat_return_filed_on_is_bounded')} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'vr_filed_on')}>
          <input type="date" dir="ltr" value={filedOn} min={lastDay(period.to)} max={today} onChange={(e) => setFiledOn(e.target.value)} />
        </Field>
        <Field label={t(lang, 'vr_reference')}>
          <input type="text" dir="ltr" maxLength={MAX_VAT_REFERENCE} value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'vr_file')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** Record a return as paid (0328's erp.pay_vat_return()): its day, the cash or bank account and a reference. */
function PayForm({ ctx, r, banks, today, onDone, onClose }: {
  ctx: Ctx; r: VatReturnRow; banks: readonly GlAccountRow[]; today: string; onDone: Done; onClose: () => void;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [paidOn, setPaidOn] = useState(today);
  const [accountId, setAccountId] = useState('');
  const [reference, setReference] = useState('');
  const [problem, setProblem] = useState<Key | null>(null);
  const returnId = r.vat_return_id;

  const w = useWrite(ctx, () => api.vatReturns(), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => vatHolds(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (paidOn < r.filed_on || paidOn > today) return setProblem('rule_vat_return_paid_on_is_bounded');
    if (accountId === '') return setProblem('rule_bank_account_is_cash');
    setProblem(null);
    const ref = reference.trim();
    const body = { decision_id: ids.decision_id, paid_on: paidOn, gl_account_id: accountId, reference: ref === '' ? null : ref };
    void w.run(() => api.payVatReturn(returnId, body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      <h3>{t(lang, 'vr_pay')} · {money(lang, r.net_minor)}</h3>
      {problem ? <Notice tone="error" text={t(lang, problem)} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'vr_paid_on')}>
          <input type="date" dir="ltr" value={paidOn} min={r.filed_on} max={today} onChange={(e) => setPaidOn(e.target.value)} />
        </Field>
        <Field label={t(lang, 'vr_paid_from')}>
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">{t(lang, 'bank_book_choose')}</option>
            {banks.map((a) => <option key={a.gl_account_id} value={a.gl_account_id}>{a.code} · {localName(lang, a)}</option>)}
          </select>
        </Field>
        <Field label={t(lang, 'vr_reference')}>
          <input type="text" dir="ltr" maxLength={MAX_VAT_REFERENCE} value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'vr_pay')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** Cancel a return not paid, saying why (0328's erp.cancel_vat_return()); the books mirror its filing. */
function CancelForm({ ctx, r, onDone, onClose }: { ctx: Ctx; r: VatReturnRow; onDone: Done; onClose: () => void }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(false);
  const returnId = r.vat_return_id;

  const w = useWrite(ctx, () => api.vatReturns(), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => vatHolds(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const why = reason.trim();
    if (why === '') return setProblem(true);
    setProblem(false);
    const body = { decision_id: ids.decision_id, reason: why };
    void w.run(() => api.cancelVatReturn(returnId, body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      <h3>{t(lang, 'vr_cancel')} · <bdi dir="ltr">{r.period_from} – {lastDay(r.period_to)}</bdi></h3>
      {problem ? <Notice tone="error" text={t(lang, 'rule_vat_return_reason_is_canonical')} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'reason')}>
          <input type="text" maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'vr_cancel')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

function entryWhat(lang: Lang, e: VatEntryRow): string {
  const k = aboutKeys({ about: e.about ?? '', reverses_kind: e.reverses_kind, source_kind: e.source_kind });
  if (k.key === null) return e.about ?? e.source_kind;
  if (k.key === 'gl_about_reversal') return t(lang, 'gl_about_reversal', { what: k.reverses === null ? (e.reverses_kind ?? '') : t(lang, k.reverses as Key) });
  return t(lang, k.key as Key);
}

type Open = { kind: 'file' } | { kind: 'pay' | 'cancel'; r: VatReturnRow } | null;

/**
 * The VAT return (0328, ADR-0329), the Spicy Meal ERP's VAT page: a month or quarter's VAT read from
 * the books with every entry behind it, recorded as filed and paid by whoever posts on the books, and
 * the returns recorded. Organisation-wide; read when the page opens or a choice changes, never on a
 * timer. Nothing is sent to ZATCA.
 */
export function VatReturns({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = journalRights(ctx.facilityId, ctx.viewer);
  const today = riyadhToday(new Date());
  const [month, setMonth] = useState(() => shiftMonth(monthOf(new Date()), -1));
  const [span, setSpan] = useState<'month' | 'quarter'>('quarter');
  const [figures, setFigures] = useState<VatFiguresRow | null>(null);
  const [entries, setEntries] = useState<readonly VatEntryRow[] | null>(null);
  const [returns, setReturns] = useState<readonly VatReturnRow[] | null>(null);
  const [banks, setBanks] = useState<readonly GlAccountRow[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [shown, setShown] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const period = vatPeriod(month, span);

  useEffect(() => {
    if (!rights.reads) return;
    let live = true;
    setFigures(null);
    setEntries(null);
    void Promise.all([api.vatFigures(period.from, period.to), api.vatEntries(period.from, period.to), api.vatReturns()])
      .then(([f, e, r]) => {
        if (!live) return;
        if (f.ok) setFigures(f.value);
        else if (!onFailure(f)) setFailure(f);
        if (e.ok) setEntries(e.value);
        if (r.ok) setReturns(r.value);
      });
    return () => {
      live = false;
    };
  }, [api, onFailure, rights.reads, period.from, period.to, reload]);

  useEffect(() => {
    if (!rights.posts) return;
    let live = true;
    void api.glAccounts().then((a) => {
      if (live && a.ok) setBanks(a.value.filter((g) => g.active && g.statement_group === 'cash' && g.sys_key !== 'CLEARING'));
    });
    return () => {
      live = false;
    };
  }, [api, rights.posts]);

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

  const net = figures?.net_minor ?? 0;

  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'fs_vat_title')}</h1></header>
      <p className="muted">{t(lang, 'vr_hint')}</p>
      {notice ? <Notice tone="ok" text={notice} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      <p className="actions">
        <button type="button" disabled={open !== null} onClick={() => setMonth(shiftMonth(month, span === 'quarter' ? -3 : -1))}>
          {t(lang, 'bor_prev_month')}
        </button>
        <strong><bdi dir="ltr">{period.from} – {lastDay(period.to)}</bdi></strong>
        <button type="button" disabled={open !== null} onClick={() => setMonth(shiftMonth(month, span === 'quarter' ? 3 : 1))}>
          {t(lang, 'bor_next_month')}
        </button>
        <select aria-label={t(lang, 'fs_span')} value={span} disabled={open !== null}
          onChange={(e) => setSpan(e.target.value as 'month' | 'quarter')}>
          {(['month', 'quarter'] as const).map((s) => <option key={s} value={s}>{t(lang, `fs_span_${s}`)}</option>)}
        </select>
        <span className="muted">{t(lang, 'vr_due_by', { day: filingDue(period.to) })}</span>
      </p>
      {figures === null ? (failure ? null : <Loading lang={lang} />) : (
        <table className="table statement">
          <tbody>
            <tr><th colSpan={2}>{t(lang, 'fs_vat_output')}</th><td>{money(lang, figures.output_minor)}</td></tr>
            <tr><th colSpan={2}>{t(lang, 'fs_vat_input')}</th><td>{money(lang, figures.input_minor)}</td></tr>
            <tr className="total-row"><th colSpan={2}>{t(lang, net >= 0 ? 'fs_vat_due' : 'fs_vat_refund')}</th>
              <td><strong>{money(lang, Math.abs(net))}</strong></td></tr>
          </tbody>
        </table>
      )}
      {figures !== null && figures.vat_return_id !== null ? <Notice tone="info" text={t(lang, 'vr_already_filed')} /> : null}
      {figures !== null && rights.posts && mayFile(period, today, figures.vat_return_id) && open === null ? (
        <p className="actions"><button type="button" className="primary" onClick={() => start({ kind: 'file' })}>{t(lang, 'vr_file')}</button></p>
      ) : null}
      {open?.kind === 'file' ? <FileForm ctx={ctx} period={period} today={today} onDone={done} onClose={() => setOpen(null)} /> : null}
      {entries !== null && entries.length > 0 ? (
        <>
          <p><button type="button" className="link" aria-expanded={shown} onClick={() => setShown(!shown)}>
            {t(lang, 'vr_entries', { n: entries.length })}
          </button></p>
          {shown ? (
            <table className="table">
              <thead><tr><th>{t(lang, 'bank_date')}</th><th>{t(lang, 'vr_what')}</th><th>{t(lang, 'vr_side')}</th><th>{t(lang, 'vr_vat')}</th></tr></thead>
              <tbody>
                {entries.map((e) => (
                  <tr key={`${e.entry_id}-${e.side}`}>
                    <td><bdi dir="ltr">{e.entry_date}</bdi></td><td>{entryWhat(lang, e)}</td>
                    <td>{t(lang, e.side === 'output' ? 'fs_vat_output' : 'fs_vat_input')}</td><td>{money(lang, e.vat_minor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </>
      ) : null}
      <h2>{t(lang, 'vr_returns')}</h2>
      {open?.kind === 'pay' ? <PayForm ctx={ctx} r={open.r} banks={banks} today={today} onDone={done} onClose={() => setOpen(null)} /> : null}
      {open?.kind === 'cancel' ? <CancelForm ctx={ctx} r={open.r} onDone={done} onClose={() => setOpen(null)} /> : null}
      {returns === null ? <Loading lang={lang} /> : returns.length === 0 ? <p className="muted">{t(lang, 'vr_none')}</p> : (
        <table className="table">
          <thead>
            <tr><th>{t(lang, 'vr_period')}</th><th>{t(lang, 'vr_filed_on')}</th><th>{t(lang, 'vr_net')}</th><th>{t(lang, 'bank_status')}</th>
              <th><span className="visually-hidden">{t(lang, 'coa_actions')}</span></th></tr>
          </thead>
          <tbody>
            {returns.map((r) => (
              <tr key={r.vat_return_id}>
                <td><bdi dir="ltr">{r.period_from} – {lastDay(r.period_to)}</bdi></td>
                <td>
                  <bdi dir="ltr">{r.filed_on}</bdi>
                  {r.reference !== null ? <div className="muted"><bdi dir="ltr">{r.reference}</bdi></div> : null}
                  <div className="muted">{lang === 'ar' ? r.filed_by_ar : r.filed_by_en}</div>
                </td>
                <td>{money(lang, r.net_minor)}</td>
                <td>
                  {t(lang, `vr_status_${r.status}` as Key)}
                  {r.paid_on !== null ? <div className="muted"><bdi dir="ltr">{r.paid_on}</bdi> · <bdi dir="ltr">{r.paid_account_code}</bdi></div> : null}
                  {r.cancel_reason !== null ? <div className="muted"><bdi>{r.cancel_reason}</bdi></div> : null}
                </td>
                <td className="row-actions">
                  {vatReturnActions(r, rights.posts).map((a) => (
                    <button key={a} type="button" disabled={open !== null} onClick={() => start({ kind: a, r })}>{t(lang, `vr_${a}` as Key)}</button>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
