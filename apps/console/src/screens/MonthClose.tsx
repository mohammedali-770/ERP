import { useEffect, useState, type FormEvent } from 'react';
import type { Failure, GlPeriodRow } from '../api.ts';
import { monthOf } from '../branch-order-reports.ts';
import type { Ctx } from '../context.ts';
import { formIds } from '../ids.ts';
import { t } from '../i18n.ts';
import { journalRights, MAX_JOURNAL_REASON, periodAction, periodHolds } from '../journals.ts';
import type { Done, Outcome } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

/** Close a month, or open it again saying why (0317's erp.close_gl_month()). */
function PeriodForm({ ctx, row, step, onDone, onClose }: {
  ctx: Ctx; row: GlPeriodRow; step: 'close' | 'reopen'; onDone: Done; onClose: () => void;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const month = row.month;

  const w = useWrite(ctx, () => api.glPeriods(), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => periodHolds(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const why = reason.trim();
    if (step === 'reopen' && why === '') return setProblem(t(lang, 'mc_problem_reason'));
    setProblem(null);
    const body = { decision_id: ids.decision_id, reason: why === '' ? null : why };
    void w.run(() => api.decideGlPeriod(month, step, body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      <h3><bdi dir="ltr">{row.month.slice(0, 7)}</bdi> · {t(lang, step === 'close' ? 'mc_close' : 'mc_reopen')}</h3>
      <p className="muted">{t(lang, step === 'close' ? 'mc_close_hint' : 'mc_reopen_hint')}</p>
      {row.journals_waiting > 0 && step === 'close'
        ? <Notice tone="info" text={t(lang, 'mc_waiting', { count: String(row.journals_waiting) })} /> : null}
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'jv_reason')}>
          <input type="text" maxLength={MAX_JOURNAL_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>
          {w.busy ? t(lang, 'saving') : t(lang, step === 'close' ? 'mc_close' : 'mc_reopen')}
        </button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/**
 * Month close (0317, ADR-0317), the Spicy Meal ERP's month lock: a closed month takes no journal,
 * and anything the books book into it on their own moves to the first open day after it.
 * Organisation-wide; read when the page opens, never on a timer.
 */
export function MonthClose({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = journalRights(ctx.facilityId, ctx.viewer);
  // "This month" is Riyadh's, read once when the page opens.
  const [thisMonth] = useState(() => `${monthOf(new Date())}-01`);
  const [rows, setRows] = useState<readonly GlPeriodRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [open, setOpen] = useState<{ month: string; step: 'close' | 'reopen' } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!rights.reads) return;
    let live = true;
    void api.glPeriods().then((a) => {
      if (!live) return;
      if (a.ok) {
        setRows(a.value);
        setFailure(null);
      } else if (!onFailure(a)) {
        setFailure(a);
      }
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, rights.reads, reload]);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  function done(outcome: Outcome) {
    setOpen(null);
    setNotice(outcome === 'already' ? t(lang, 'decision_already_recorded') : outcome === 'saved' ? t(lang, 'saved') : null);
    setReload((n) => n + 1);
  }

  const openRow = open === null ? null : rows?.find((r) => r.month === open.month) ?? null;

  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'mc_title')}</h1></header>
      <p className="muted">{t(lang, 'mc_hint')}</p>
      {notice ? <Notice tone="ok" text={notice} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {openRow !== null && open !== null
        ? <PeriodForm key={openRow.month} ctx={ctx} row={openRow} step={open.step} onDone={done} onClose={() => setOpen(null)} /> : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'mc_month')}</th><th>{t(lang, 'mc_status')}</th><th>{t(lang, 'mc_waiting_col')}</th>
              <th>{t(lang, 'mc_decided')}</th><th><span className="visually-hidden">{t(lang, 'coa_actions')}</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const action = periodAction(r, thisMonth, rights);
              return (
                <tr key={r.month}>
                  <td><bdi dir="ltr">{r.month.slice(0, 7)}</bdi>{r.current ? <> · <span className="pill">{t(lang, 'mc_current')}</span></> : null}</td>
                  <td>{r.closed ? <span className="pill">{t(lang, 'mc_closed')}</span> : t(lang, 'mc_open')}</td>
                  <td>{r.journals_waiting}</td>
                  <td>
                    {r.decided_by !== null ? <bdi>{lang === 'ar' ? r.decided_by_ar : r.decided_by_en}</bdi> : null}
                    {r.decided_at !== null ? <> · <bdi dir="ltr">{r.decided_at.slice(0, 10)}</bdi></> : null}
                    {r.reason !== null ? <div className="muted"><bdi>{r.reason}</bdi></div> : null}
                  </td>
                  <td className="row-actions">
                    {action !== null ? (
                      <button type="button" onClick={() => { setNotice(null); setOpen({ month: r.month, step: action }); }} disabled={open !== null}>
                        {t(lang, action === 'close' ? 'mc_close' : 'mc_reopen')}
                      </button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
