import { useEffect, useState, type FormEvent } from 'react';
import type { Failure, PurchaseBudgetRow } from '../api.ts';
import { monthFirst } from '../budgets.ts';
import { monthOf, monthPeriod, shiftMonth } from '../branch-order-reports.ts';
import type { Ctx } from '../context.ts';
import { formIds } from '../ids.ts';
import { localName, t } from '../i18n.ts';
import { riyalsOf } from '../payment-requests.ts';
import {
  budgetBand, MAX_PURCHASE_BUDGET_REASON, purchaseBudgetBody, purchaseBudgetHolds, purchaseBudgetInput,
  purchaseBudgetRights, purchaseBudgetTotals, usedPercent,
} from '../purchase-budgets.ts';
import { formatMinor } from '../transfer-prices.ts';
import type { Done, Outcome } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

/**
 * Set one area's figure for the month (0309's erp.set_purchase_budget()), against this month's
 * own stamp; empty clears this month's own figure, so the month carries the latest earlier one.
 */
function SetForm({ ctx, month, row, onDone, onClose }: {
  ctx: Ctx; month: string; row: PurchaseBudgetRow; onDone: Done; onClose: () => void;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const own = row.decision_id !== null && row.budget_month === month;
  const [amount, setAmount] = useState(own && row.budget_minor !== null ? riyalsOf(row.budget_minor) : '');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  const w = useWrite(ctx, () => api.purchaseBudgets(month), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => purchaseBudgetHolds(seen as readonly PurchaseBudgetRow[] | null, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const a = purchaseBudgetInput(amount);
    if (!a.ok) return setProblem(t(lang, 'pbud_bad_amount'));
    setProblem(null);
    const body = purchaseBudgetBody(ids, month, row.area, a.value, row.decision_id, reason);
    void w.run(() => api.setPurchaseBudget(body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      <h3>{t(lang, `pbud_area_${row.area}`)}</h3>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'pbud_amount')} hint={t(lang, 'pbud_amount_hint')}>
          <input type="text" inputMode="decimal" dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label={t(lang, 'pbud_reason')}>
          <input type="text" maxLength={MAX_PURCHASE_BUDGET_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'save')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/**
 * Purchase budgets (0309, ADR-0309), as the Spicy Meal ERP keeps them: a monthly figure for the
 * warehouse, the factory and maintenance, against what was spent before VAT and, this month,
 * what approved orders still have to deliver. Organisation-wide; Riyadh's month by default,
 * moved a month at a time; read when the page opens, never on a timer.
 */
export function PurchaseBudgets({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = purchaseBudgetRights(ctx.paymentRequests);
  // "This month" is Riyadh's, read once when the page opens, never the edge's clock.
  const [month, setMonth] = useState(() => monthOf(new Date()));
  const [picked, setPicked] = useState(month);
  const [rows, setRows] = useState<readonly PurchaseBudgetRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [open, setOpen] = useState<PurchaseBudgetRow['area'] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!rights.reads) return;
    let live = true;
    setRows(null);
    void api.purchaseBudgets(monthFirst(month)).then((a) => {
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
  }, [api, onFailure, rights.reads, month, reload]);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  function done(outcome: Outcome) {
    setOpen(null);
    setNotice(outcome === 'already' ? t(lang, 'decision_already_recorded') : outcome === 'saved' ? t(lang, 'saved') : null);
    setReload((n) => n + 1);
  }

  function chooseMonth(raw: string) {
    setPicked(raw);
    if (!monthPeriod(raw).ok) return;
    setOpen(null);
    setNotice(null);
    setMonth(raw);
  }

  const picking = monthPeriod(picked);
  const totals = rows === null ? null : purchaseBudgetTotals(rows);
  const openRow = rows?.find((r) => r.area === open) ?? null;

  return (
    <section>
      <a href="#payment_requests">{t(lang, 'back')}</a>
      <header className="page-header"><h1>{t(lang, 'pbud_title')}</h1></header>
      <p className="muted">{t(lang, 'pbud_hint')}</p>
      <p className="actions">
        <button type="button" onClick={() => chooseMonth(shiftMonth(month, -1))}>{t(lang, 'bor_prev_month')}</button>
        <input type="month" aria-label={t(lang, 'bor_month')} value={picked} onChange={(e) => chooseMonth(e.target.value)} dir="ltr" />
        <button type="button" onClick={() => chooseMonth(shiftMonth(month, 1))}>{t(lang, 'bor_next_month')}</button>
      </p>
      {!picking.ok ? <Notice tone="error" text={t(lang, 'bor_problem_month')} /> : null}
      {notice ? <Notice tone="ok" text={notice} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'pbud_area')}</th><th>{t(lang, 'pbud_budget')}</th><th>{t(lang, 'pbud_spent')}</th>
              <th>{t(lang, 'pbud_on_order')}</th><th>{t(lang, 'pbud_left')}</th><th>{t(lang, 'pbud_used')}</th>
              {rights.sets ? <th><span className="visually-hidden">{t(lang, 'pbud_actions')}</span></th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const band = budgetBand(r);
              const pct = usedPercent(r);
              return (
                <tr key={r.area} className={band === 'over' ? 'attention' : undefined}>
                  <td>{t(lang, `pbud_area_${r.area}`)}</td>
                  <td>
                    {r.budget_minor === null ? <span className="muted">{t(lang, 'pbud_none')}</span>
                      : <bdi dir="ltr">{formatMinor(lang, r.budget_minor)}</bdi>}
                    {r.budget_month !== null && r.budget_month !== monthFirst(month)
                      ? <span className="muted"> · {t(lang, 'pbud_carried')} <bdi dir="ltr">{r.budget_month.slice(0, 7)}</bdi></span> : null}
                    {r.set_by !== null && r.budget_month === monthFirst(month)
                      ? <span className="muted"> · <bdi>{localName(lang, { name_en: r.set_by_en ?? '', name_ar: r.set_by_ar ?? '' })}</bdi></span> : null}
                  </td>
                  <td><bdi dir="ltr">{formatMinor(lang, r.spent_minor)}</bdi></td>
                  <td>{r.on_order_minor === null ? <span className="muted">—</span> : <bdi dir="ltr">{formatMinor(lang, r.on_order_minor)}</bdi>}</td>
                  <td>{r.left_minor === null ? <span className="muted">—</span> : <bdi dir="ltr">{formatMinor(lang, r.left_minor)}</bdi>}</td>
                  <td>
                    {pct === null ? <span className="muted">—</span> : <bdi dir="ltr">{pct}%</bdi>}
                    {band === 'over' || band === 'near' ? <> · <span className="pill">{t(lang, `pbud_band_${band}`)}</span></> : null}
                  </td>
                  {rights.sets ? (
                    <td>
                      <button type="button" onClick={() => { setNotice(null); setOpen(r.area); }} disabled={open !== null}>
                        {t(lang, 'pbud_set')}
                      </button>
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
          {totals !== null ? (
            <tfoot>
              <tr>
                <th>{t(lang, 'pbud_total')}</th>
                <td><bdi dir="ltr">{formatMinor(lang, Number(totals.budget))}</bdi></td>
                <td><bdi dir="ltr">{formatMinor(lang, Number(totals.spent))}</bdi></td>
                <td><bdi dir="ltr">{formatMinor(lang, Number(totals.onOrder))}</bdi></td>
                <td /><td />{rights.sets ? <td /> : null}
              </tr>
            </tfoot>
          ) : null}
        </table>
      )}
      {openRow !== null ? (
        <SetForm key={openRow.area} ctx={ctx} month={monthFirst(month)} row={openRow} onDone={done} onClose={() => setOpen(null)} />
      ) : null}
      <p className="muted">{t(lang, 'pbud_counts')}</p>
    </section>
  );
}
