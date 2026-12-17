import { useEffect, useState } from 'react';
import type { BudgetRow, Failure, PaymentsDashboard } from '../api.ts';
import { budgetLeft, monthFirst } from '../budgets.ts';
import { monthOf } from '../branch-order-reports.ts';
import type { Ctx } from '../context.ts';
import { riyadhToday } from '../costing.ts';
import { localName, t } from '../i18n.ts';
import { budgetsByPressure, dashboardFigures } from '../payments-dashboard.ts';
import { formatMinor } from '../transfer-prices.ts';
import { FailureNotice, Loading, Notice } from './ui.tsx';

/**
 * The payments dashboard (0221, ADR-0069). Read once when the page opens, and again only when
 * the person asks: no timer, since every request moves the session's idle clock (0014). The day
 * and the month are Riyadh's, never the edge's UTC clock.
 */
export function PaymentsDashboardPage({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const reads = ctx.paymentRequests.sees;
  const [today] = useState(() => riyadhToday(new Date()));
  const [month] = useState(() => monthOf(new Date()));
  const [figures, setFigures] = useState<PaymentsDashboard | null>(null);
  const [budgets, setBudgets] = useState<readonly BudgetRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!reads) return;
    let live = true;
    setFigures(null);
    setBudgets(null);
    void api.paymentsDashboard(today).then((a) => {
      if (!live) return;
      if (a.ok) setFigures(a.value);
      else if (!onFailure(a)) setFailure(a);
    });
    void api.budgets(monthFirst(month)).then((a) => {
      if (!live) return;
      if (a.ok) setBudgets(a.value);
      else if (!onFailure(a)) setFailure(a);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, reads, today, month, reload]);

  if (!reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  const pressed = budgets === null ? null : budgetsByPressure(budgets);

  return (
    <section>
      <h1>{t(lang, 'pdash_title')}</h1>
      <p className="muted">{t(lang, 'pdash_hint', { day: today })}</p>
      <button type="button" className="small" onClick={() => setReload((n) => n + 1)}>{t(lang, 'pdash_refresh')}</button>
      {failure !== null ? <FailureNotice lang={lang} failure={failure} /> : null}
      {figures === null ? <Loading lang={lang} /> : (
        <table className="table">
          <thead>
            <tr><th>{t(lang, 'pdash_what')}</th><th className="code">{t(lang, 'pdash_count')}</th><th className="code">{t(lang, 'pdash_amount')}</th></tr>
          </thead>
          <tbody>
            {dashboardFigures(figures).map((f) => (
              <tr key={f.key}>
                <td><a href={f.href}>{f.alert ? <strong>{t(lang, f.key)}</strong> : t(lang, f.key)}</a></td>
                <td className="code"><bdi dir="ltr">{f.count}</bdi></td>
                <td className="code"><bdi dir="ltr">{f.minor === null ? '—' : formatMinor(lang, f.minor)}</bdi></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h2>{t(lang, 'pdash_budgets')}</h2>
      {pressed === null ? <Loading lang={lang} /> : pressed.length === 0 ? <p className="muted">{t(lang, 'pdash_budgets_none')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'spend_cost_centre')}</th><th>{t(lang, 'spend_category')}</th>
              <th className="code">{t(lang, 'pdash_budget')}</th><th className="code">{t(lang, 'pdash_spent')}</th>
              <th className="code">{t(lang, 'pdash_left')}</th>
            </tr>
          </thead>
          <tbody>
            {pressed.map((r) => {
              const left = budgetLeft(r)!;
              return (
                <tr key={`${r.cost_centre_id}:${r.expense_category_id}`}>
                  <td><bdi dir="ltr">{r.cost_centre_code}</bdi> — {localName(lang, { name_en: r.cost_centre_name_en, name_ar: r.cost_centre_name_ar })}</td>
                  <td><bdi dir="ltr">{r.expense_category_code}</bdi> — {localName(lang, { name_en: r.expense_category_name_en, name_ar: r.expense_category_name_ar })}</td>
                  <td className="code"><bdi dir="ltr">{formatMinor(lang, r.approved_minor!)}</bdi></td>
                  <td className="code"><bdi dir="ltr">{formatMinor(lang, r.spent_minor)}</bdi></td>
                  <td className="code">{left < 0 ? <strong>{t(lang, 'pdash_over')} </strong> : null}<bdi dir="ltr">{formatMinor(lang, left)}</bdi></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p><a href="#payment_requests/budgets">{t(lang, 'bud_title')}</a></p>
    </section>
  );
}
