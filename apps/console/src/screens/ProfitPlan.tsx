import { useEffect, useState, type FormEvent } from 'react';
import type { Failure, GlBudgetRow } from '../api.ts';
import type { Ctx } from '../context.ts';
import { riyadhToday } from '../costing.ts';
import { localName, t, type Lang } from '../i18n.ts';
import { formIds } from '../ids.ts';
import { MONTHS, monthsInput, monthText, planHolds, planRights, planToMonth } from '../profit-plan.ts';
import { formatMinor } from '../transfer-prices.ts';
import type { Done, Outcome } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

const money = (lang: Lang, v: bigint) => <bdi dir="ltr">{formatMinor(lang, Number(v))}</bdi>;
const MONTH_NUMBERS = Array.from({ length: MONTHS }, (_, i) => i + 1);

/** Set one account's twelve months (0331's erp.set_gl_budget()), against the stamp the list read. */
function PlanForm({ ctx, year, branchId, row, onDone, onClose }: {
  ctx: Ctx; year: number; branchId: string | null; row: GlBudgetRow; onDone: Done; onClose: () => void;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [typed, setTyped] = useState<string[]>(() => row.budget.map(monthText));
  const [bad, setBad] = useState<readonly number[]>([]);
  const accountId = row.gl_account_id;

  const w = useWrite(ctx, () => api.glBudgets(year, branchId), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => planHolds(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const read = monthsInput(typed);
    if (!read.ok) return setBad(read.bad);
    setBad([]);
    const body = {
      decision_id: ids.decision_id, branch_id: branchId, months: read.months, expected_decision_id: row.decision_id, reason: null,
    };
    void w.run(() => api.setGlBudget(year, accountId, body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      <h3><bdi dir="ltr">{row.code}</bdi> <bdi>{localName(lang, row)}</bdi> · <bdi dir="ltr">{year}</bdi></h3>
      <p className="muted">{t(lang, 'pp_form_hint')}</p>
      {bad.length > 0 ? <Notice tone="error" text={t(lang, 'pp_bad_months', { months: bad.map((i) => i + 1).join(', ') })} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <div className="grid-12">
          {MONTH_NUMBERS.map((m, i) => (
            <Field key={m} label={t(lang, 'pp_month_n', { n: m })}>
              <input type="text" inputMode="decimal" dir="ltr" value={typed[i] ?? ''}
                onChange={(e) => setTyped((xs) => xs.map((x, j) => (j === i ? e.target.value : x)))} />
            </Field>
          ))}
        </div>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'pp_save')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/**
 * The profit plan (the Spicy Meal merge, Phase F; ADR-0332): each income, cost and expense
 * account's budget for the year to the month chosen, beside what the books hold, for the company
 * or one branch. Organisation-wide, on read on the books; the CFO sets figures. Read when the
 * page opens or its choices change, never on a timer.
 */
export function ProfitPlan({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = planRights(ctx.facilityId, ctx.viewer);
  const today = riyadhToday(new Date());
  const [year, setYear] = useState(() => Number(today.slice(0, 4)));
  const [through, setThrough] = useState(() => Number(today.slice(5, 7)));
  const [branchId, setBranchId] = useState<string | null>(null);
  const [rows, setRows] = useState<readonly GlBudgetRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [open, setOpen] = useState<GlBudgetRow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const branches = ctx.data.facilities.filter((f) => f.facility_type === 'branch');

  useEffect(() => {
    if (!rights.reads) return;
    let live = true;
    setRows(null);
    void api.glBudgets(year, branchId).then((a) => {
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
  }, [api, onFailure, rights.reads, year, branchId, reload]);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  function done(outcome: Outcome) {
    setOpen(null);
    setNotice(outcome === 'already' ? t(lang, 'decision_already_recorded') : outcome === 'saved' ? t(lang, 'saved') : null);
    setReload((n) => n + 1);
  }

  const plan = rows === null ? null : planToMonth(rows, through);

  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'nav_profit_plan')}</h1></header>
      <p className="muted">{t(lang, 'pp_hint')}</p>
      {notice ? <Notice tone="ok" text={notice} /> : null}
      <p className="actions">
        {/* An open form is bound to its year and place, so neither moves until it is closed. */}
        <button type="button" disabled={open !== null} onClick={() => setYear((y) => y - 1)}>{t(lang, 'pp_prev_year')}</button>
        <strong><bdi dir="ltr">{year}</bdi></strong>
        <button type="button" disabled={open !== null} onClick={() => setYear((y) => y + 1)}>{t(lang, 'pp_next_year')}</button>
        <select aria-label={t(lang, 'pp_through')} value={through} onChange={(e) => setThrough(Number(e.target.value))}>
          {MONTH_NUMBERS.map((m) => <option key={m} value={m}>{t(lang, 'pp_through_month', { n: m })}</option>)}
        </select>
        <select aria-label={t(lang, 'pp_place')} disabled={open !== null} value={branchId ?? ''} onChange={(e) => setBranchId(e.target.value === '' ? null : e.target.value)}>
          <option value="">{t(lang, 'pp_company')}</option>
          {branches.map((b) => <option key={b.facility_id} value={b.facility_id}>{b.code} · {localName(lang, b)}</option>)}
        </select>
      </p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {open !== null ? (
        <PlanForm key={open.gl_account_id} ctx={ctx} year={year} branchId={branchId} row={open} onDone={done} onClose={() => setOpen(null)} />
      ) : null}
      {plan === null ? (failure ? null : <Loading lang={lang} />) : (
        <table className="table">
          <thead>
            <tr>
              <th scope="col">{t(lang, 'pp_account')}</th>
              <th scope="col">{t(lang, 'pp_budget')}</th>
              <th scope="col">{t(lang, 'pp_actual')}</th>
              <th scope="col">{t(lang, 'pp_difference')}</th>
              {rights.sets ? <th scope="col"><span className="visually-hidden">{t(lang, 'pp_change')}</span></th> : null}
            </tr>
          </thead>
          <tbody>
            {plan.lines.map((l) => (
              <tr key={l.row.gl_account_id}>
                <td><bdi dir="ltr">{l.row.code}</bdi> <bdi>{localName(lang, l.row)}</bdi></td>
                <td>{l.row.decision_id === null && l.budget === 0n ? <span className="muted">—</span> : money(lang, l.budget)}</td>
                <td>{money(lang, l.actual)}</td>
                <td className={l.against ? 'negative' : undefined}>{money(lang, l.difference)}</td>
                {rights.sets ? (
                  <td><button type="button" onClick={() => { setNotice(null); setOpen(l.row); }}>{t(lang, 'pp_change')}</button></td>
                ) : null}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><th scope="row">{t(lang, 'pp_income')}</th><td>{money(lang, plan.income.budget)}</td><td>{money(lang, plan.income.actual)}</td>
              <td>{money(lang, plan.income.actual - plan.income.budget)}</td>{rights.sets ? <td /> : null}</tr>
            <tr><th scope="row">{t(lang, 'pp_costs')}</th><td>{money(lang, plan.costs.budget)}</td><td>{money(lang, plan.costs.actual)}</td>
              <td>{money(lang, plan.costs.actual - plan.costs.budget)}</td>{rights.sets ? <td /> : null}</tr>
            <tr className="total-row"><th scope="row">{t(lang, 'pp_profit')}</th><td><strong>{money(lang, plan.profit.budget)}</strong></td>
              <td><strong>{money(lang, plan.profit.actual)}</strong></td>
              <td className={plan.profit.actual < plan.profit.budget ? 'negative' : undefined}>{money(lang, plan.profit.actual - plan.profit.budget)}</td>
              {rights.sets ? <td /> : null}</tr>
          </tfoot>
        </table>
      )}
    </section>
  );
}
