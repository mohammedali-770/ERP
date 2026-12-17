import { useEffect, useState } from 'react';
import type {
  BudgetRow, ExpenseAlertRow, Failure, PaymentReminderRow, PaymentsApprovalsWaiting, PaymentsBreakdownRow, PaymentsOverview,
  PaymentsReportGroup,
} from '../api.ts';
import type { Ctx } from '../context.ts';
import { formatTotal, lastDay, monthOf, monthPeriod, rangePeriod, type Period } from '../branch-order-reports.ts';
import { dayIn } from '../cash-purchases.ts';
import { label, localName, t } from '../i18n.ts';
import {
  ALERT_KINDS, alertCounts, alertHref, budgetsByPressure, columnTotal, percentAbove, previousPeriod, REPORT_GROUPS, sideBySide,
  waitingFigures, weekOf, type SideBySideRow,
} from '../payments-dashboard.ts';
import { budgetLeft } from '../budgets.ts';
import { byStage, reminderCounts, reminderHref, unseenMarks } from '../payment-reminders.ts';
import { FailureNotice, Loading, Notice } from './ui.tsx';

const SAR = 'SAR';

/**
 * The payments dashboard (0306, ADR-0306): what is overdue, what waits for approval, what falls
 * due in 7, 15 and 30 days, invoices with something still to request, and this month's due and
 * paid; then a report of a month, a week or chosen days, beside the period just before it, by
 * category, cost centre or supplier. Organisation-wide; read when the page opens and when the
 * period changes, never on a timer.
 */
export function PaymentsDashboard({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const [overview, setOverview] = useState<PaymentsOverview | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [mode, setMode] = useState<'month' | 'week' | 'days'>('month');
  const [month, setMonth] = useState(() => monthOf(new Date()));
  const [first, setFirst] = useState(() => dayIn(new Date()));
  const [last, setLast] = useState(() => dayIn(new Date()));
  const [by, setBy] = useState<PaymentsReportGroup>('category');
  const [rows, setRows] = useState<readonly SideBySideRow[] | null>(null);
  const [reportFailure, setReportFailure] = useState<Failure | null>(null);
  // 0350: what else waits for the CFO, and the month's budgets, least left first.
  const [waiting, setWaiting] = useState<PaymentsApprovalsWaiting | null>(null);
  const [budgets, setBudgets] = useState<readonly BudgetRow[] | null>(null);
  const [extraFailure, setExtraFailure] = useState<Failure | null>(null);

  const chosen: Period | null = (() => {
    if (mode === 'month') { const p = monthPeriod(month); return p.ok ? p.period : null; }
    if (mode === 'week') return weekOf(first);
    const p = rangePeriod(first, last);
    return p.ok ? p.period : null;
  })();
  const key = chosen === null ? '' : `${chosen.from}|${chosen.to}|${by}`;

  useEffect(() => {
    let live = true;
    void api.paymentsOverview().then((answer) => {
      if (!live) return;
      if (answer.ok) { setOverview(answer.value); setFailure(null); } else if (!onFailure(answer)) setFailure(answer);
    });
    return () => { live = false; };
  }, [api, onFailure]);

  useEffect(() => {
    let live = true;
    void api.paymentsApprovalsWaiting().then((answer) => {
      if (!live) return;
      if (answer.ok) setWaiting(answer.value); else if (!onFailure(answer)) setExtraFailure(answer);
    });
    return () => { live = false; };
  }, [api, onFailure]);

  // The budgets' month is the database's today, never the browser's clock.
  const budgetMonth = overview === null ? null : `${overview.today.slice(0, 7)}-01`;
  useEffect(() => {
    if (budgetMonth === null) return;
    let live = true;
    void api.budgets(budgetMonth).then((answer) => {
      if (!live) return;
      if (answer.ok) setBudgets(budgetsByPressure(answer.value)); else if (!onFailure(answer)) setExtraFailure(answer);
    });
    return () => { live = false; };
  }, [api, onFailure, budgetMonth]);

  useEffect(() => {
    if (chosen === null) return;
    let live = true;
    const before = previousPeriod(chosen);
    setRows(null);
    void Promise.all([api.paymentsReport(chosen.from, chosen.to, by), api.paymentsReport(before.from, before.to, by)])
      .then(([now, then]) => {
        if (!live) return;
        if (now.ok && then.ok) { setRows(sideBySide(now.value, then.value)); setReportFailure(null); return; }
        const bad = now.ok ? then : now;
        if (!bad.ok && !onFailure(bad)) setReportFailure(bad);
      });
    return () => { live = false; };
    // The period's text is its identity: a new object each render is the same period.
  }, [api, onFailure, key]);

  const money = (v: bigint | null) => (v === null ? '—' : formatTotal(lang, v, SAR));
  const card = (title: string, count: number, minor: number, href: string, attention = false) => (
    <li>
      <a className={attention && count > 0 ? 'home-card attention' : 'home-card'} href={href}>
        <h2>{title}</h2>
        <span className="home-count"><bdi dir="ltr">{count}</bdi></span>
        <span className="muted"><bdi dir="ltr">{money(BigInt(minor))}</bdi></span>
      </a>
    </li>
  );
  const before = chosen === null ? null : previousPeriod(chosen);

  return (
    <section>
      <a href="#payment_requests">{t(lang, 'back')}</a>
      <header className="page-header"><h1>{t(lang, 'nav_payments_dashboard')}</h1></header>
      <p className="muted">{t(lang, 'pdash_hint')}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {overview === null ? (failure ? null : <Loading lang={lang} />) : (
        <>
          <ul className="home-cards">
            {card(t(lang, 'pdash_overdue'), overview.overdue_count, overview.overdue_minor, '#payment_requests/alerts', true)}
            {card(t(lang, 'pdash_waiting'), overview.waiting_count, overview.waiting_minor, '#payment_requests')}
            {card(t(lang, 'pdash_due_7'), overview.due_7_count, overview.due_7_minor, '#payment_requests/calendar')}
            {card(t(lang, 'pdash_due_15'), overview.due_15_count, overview.due_15_minor, '#payment_requests/calendar')}
            {card(t(lang, 'pdash_due_30'), overview.due_30_count, overview.due_30_minor, '#payment_requests/calendar')}
            {card(t(lang, 'pdash_to_request'), overview.to_request_count, overview.to_request_minor, '#payment_requests/new')}
          </ul>
          <p><a href="#payment_requests/reminders">{t(lang, 'rem_open')}</a> · <a href="#payment_requests/calendar">{t(lang, 'paycal_title')}</a></p>
          <dl className="facts">
            <dt>{t(lang, 'pdash_month_due')}</dt><dd><bdi dir="ltr">{money(BigInt(overview.month_due_minor))}</bdi></dd>
            <dt>{t(lang, 'pdash_month_paid')}</dt><dd><bdi dir="ltr">{money(BigInt(overview.month_paid_minor))}</bdi></dd>
          </dl>
        </>
      )}

      {extraFailure ? <FailureNotice lang={lang} failure={extraFailure} /> : null}
      {waiting !== null ? (
        <>
          <h2>{t(lang, 'pdash_also_waiting')}</h2>
          <ul className="home-cards">
            {waitingFigures(waiting).map((f) => (
              <li key={f.key}>
                <a className={f.key === 'pdash_boxes_low' && f.count > 0 ? 'home-card attention' : 'home-card'} href={f.href}>
                  <h2>{t(lang, f.key)}</h2>
                  <span className="home-count"><bdi dir="ltr">{f.count}</bdi></span>
                  {f.minor === null ? null : <span className="muted"><bdi dir="ltr">{money(BigInt(f.minor))}</bdi></span>}
                </a>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {budgets !== null ? (
        <>
          <h2>{t(lang, 'pdash_budgets')}</h2>
          {budgets.length === 0 ? <Notice tone="info" text={t(lang, 'pdash_budgets_none')} /> : (
            <table className="table">
              <thead>
                <tr>
                  <th>{t(lang, 'pdash_budget_cc')}</th><th>{t(lang, 'pdash_budget_cat')}</th>
                  <th>{t(lang, 'pdash_budget_set')}</th><th>{t(lang, 'pdash_budget_spent')}</th><th>{t(lang, 'pdash_budget_left')}</th>
                </tr>
              </thead>
              <tbody>
                {budgets.map((r) => {
                  const left = BigInt(budgetLeft(r)!);
                  return (
                    <tr key={`${r.cost_centre_id}|${r.expense_category_id}`}>
                      <td><bdi dir="ltr">{r.cost_centre_code}</bdi> — {localName(lang, { name_en: r.cost_centre_name_en, name_ar: r.cost_centre_name_ar })}</td>
                      <td><bdi dir="ltr">{r.expense_category_code}</bdi> — {localName(lang, { name_en: r.expense_category_name_en, name_ar: r.expense_category_name_ar })}</td>
                      <td><bdi dir="ltr">{money(BigInt(r.approved_minor!))}</bdi></td>
                      <td><bdi dir="ltr">{money(BigInt(r.spent_minor))}</bdi></td>
                      <td>{left < 0n
                        ? <strong>{t(lang, 'pdash_budget_over')}: <bdi dir="ltr">{money(-left)}</bdi></strong>
                        : <bdi dir="ltr">{money(left)}</bdi>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          <p><a href="#payment_requests/budgets">{t(lang, 'pdash_budgets_all')}</a></p>
        </>
      ) : null}

      <h2>{t(lang, 'pdash_report')}</h2>
      <div className="actions">
        <select aria-label={t(lang, 'pdash_period')} value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
          {(['month', 'week', 'days'] as const).map((m) => <option key={m} value={m}>{label(lang, `pdash_mode_${m}`)}</option>)}
        </select>
        {mode === 'month'
          ? <input type="month" dir="ltr" aria-label={t(lang, 'bor_month')} value={month} onChange={(e) => setMonth(e.target.value)} />
          : <input type="date" dir="ltr" aria-label={t(lang, 'pdash_first')} value={first} onChange={(e) => setFirst(e.target.value)} />}
        {mode === 'days'
          ? <input type="date" dir="ltr" aria-label={t(lang, 'pdash_last')} value={last} onChange={(e) => setLast(e.target.value)} /> : null}
        <select aria-label={t(lang, 'pdash_group')} value={by} onChange={(e) => setBy(e.target.value as PaymentsReportGroup)}>
          {REPORT_GROUPS.map((g) => <option key={g} value={g}>{label(lang, `pdash_by_${g}`)}</option>)}
        </select>
      </div>
      {chosen === null ? <Notice tone="error" text={t(lang, 'pdash_bad_period')} /> : (
        <p className="muted">
          <bdi dir="ltr">{chosen.from} – {lastDay(chosen)}</bdi>
          {before !== null ? <> · {t(lang, 'pdash_against')} <bdi dir="ltr">{before.from} – {lastDay(before)}</bdi></> : null}
        </p>
      )}
      {reportFailure ? <FailureNotice lang={lang} failure={reportFailure} /> : null}
      {chosen !== null && rows === null && reportFailure === null ? <Loading lang={lang} /> : null}
      {rows !== null && rows.length === 0 ? <Notice tone="info" text={t(lang, 'pdash_nothing')} /> : null}
      {rows !== null && rows.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{label(lang, `pdash_by_${by}`)}</th>
              <th>{t(lang, 'pdash_due')}</th><th>{t(lang, 'pdash_due_before')}</th><th>{t(lang, 'pdash_change')}</th>
              {by === 'cost_centre' ? null : <><th>{t(lang, 'pdash_paid')}</th><th>{t(lang, 'pdash_paid_before')}</th></>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.group_id}>
                <td><bdi dir="ltr">{r.code}</bdi> — <bdi>{localName(lang, r)}</bdi></td>
                <td><bdi dir="ltr">{money(r.due)}</bdi></td>
                <td><bdi dir="ltr">{money(r.before_due)}</bdi></td>
                <td><bdi dir="ltr">{money(r.change)}</bdi></td>
                {by === 'cost_centre' ? null : <><td><bdi dir="ltr">{money(r.paid)}</bdi></td><td><bdi dir="ltr">{money(r.before_paid)}</bdi></td></>}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th>{t(lang, 'pdash_total')}</th>
              <th><bdi dir="ltr">{money(columnTotal(rows, 'due'))}</bdi></th>
              <th><bdi dir="ltr">{money(columnTotal(rows, 'before_due'))}</bdi></th>
              <th><bdi dir="ltr">{money(columnTotal(rows, 'change'))}</bdi></th>
              {by === 'cost_centre' ? null : <><th><bdi dir="ltr">{money(columnTotal(rows, 'paid'))}</bdi></th>
                <th><bdi dir="ltr">{money(columnTotal(rows, 'before_paid'))}</bdi></th></>}
            </tr>
          </tfoot>
        </table>
      ) : null}
      {by === 'cost_centre' && rows !== null && rows.length > 0 ? <p className="muted">{t(lang, 'pdash_cc_hint')}</p> : null}
    </section>
  );
}

/**
 * The expense alerts (0306): facts first — a payment past its day and not paid, an invoice past
 * its due day not yet requested — then possibles, unusual next to their own history and never
 * wrong in themselves. Each opens what it is about. Read when the page opens, never on a timer.
 */
export function ExpenseAlerts({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const [alerts, setAlerts] = useState<readonly ExpenseAlertRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  useEffect(() => {
    let live = true;
    void api.expenseAlerts().then((answer) => {
      if (!live) return;
      if (answer.ok) setAlerts(answer.value); else if (!onFailure(answer)) setFailure(answer);
    });
    return () => { live = false; };
  }, [api, onFailure]);

  const counts = alerts === null ? null : alertCounts(alerts);
  return (
    <section>
      <a href="#payment_requests">{t(lang, 'back')}</a>
      <header className="page-header"><h1>{t(lang, 'alerts_title')}</h1></header>
      <p className="muted">{t(lang, 'alerts_hint')}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {alerts === null ? (failure ? null : <Loading lang={lang} />) : alerts.length === 0
        ? <Notice tone="ok" text={t(lang, 'alerts_none')} /> : (
        <>
          <p>{t(lang, 'alerts_counts', { facts: String(counts!.facts), possibles: String(counts!.possibles) })}</p>
          <table className="table">
            <thead>
              <tr><th>{t(lang, 'alerts_kind')}</th><th>{t(lang, 'alerts_about')}</th><th>{t(lang, 'alerts_day')}</th><th>{t(lang, 'pay_amount')}</th><th>{t(lang, 'alerts_why')}</th></tr>
            </thead>
            <tbody>
              {alerts.map((a, i) => {
                const href = alertHref(a);
                const pct = percentAbove(a.amount_minor, a.compare_minor);
                const why = a.kind === 'not_paid' ? t(lang, 'alerts_why_late', { days: String(a.days ?? 0) })
                  : a.kind === 'not_requested' ? t(lang, 'alerts_why_late', { days: String(a.days ?? 0) })
                  : a.kind === 'possible_repeat' ? t(lang, 'alerts_why_repeat', { count: String(a.periods ?? 0) })
                  : t(lang, 'alerts_why_usual', { pct: String(pct ?? 0n), usual: formatTotal(lang, BigInt(a.compare_minor ?? 0), SAR),
                      periods: String(a.periods ?? 0) });
                return (
                  <tr key={`${a.kind}-${a.payment_request_id ?? a.supplier_invoice_id ?? a.cost_centre_id}-${i}`}
                      className={a.certainty === 'fact' ? 'attention' : undefined}>
                    <td>{label(lang, `alerts_kind_${a.kind}`)} · <span className="muted">{label(lang, `alerts_${a.certainty}`)}</span></td>
                    <td>
                      {href !== null
                        ? <a href={href}><bdi dir="ltr">{a.code}</bdi>{a.name_en !== null ? <> — <bdi>{localName(lang, { name_en: a.name_en, name_ar: a.name_ar ?? a.name_en })}</bdi></> : null}</a>
                        : <bdi dir="ltr">{a.code}</bdi>}
                    </td>
                    <td><bdi dir="ltr">{a.day}</bdi></td>
                    <td><bdi dir="ltr">{formatTotal(lang, BigInt(a.amount_minor), SAR)}</bdi></td>
                    <td>{why}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
      <p className="muted">{ALERT_KINDS.length > 0 ? t(lang, 'alerts_rules') : null}</p>
    </section>
  );
}

/**
 * Payment reminders (0307, ADR-0307): what falls due within 7 days or is overdue, nearest first,
 * at its stage — 7, 3 and 1 days before, on the day, overdue — as the Spicy Meal ERP reminds.
 * Inside the system only: nothing is sent anywhere. Each reader marks their own read; a payment
 * reaching its next stage reminds again. Read when the page opens, never on a timer.
 */
export function PaymentReminders({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const [rows, setRows] = useState<readonly PaymentReminderRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void api.paymentReminders().then((answer) => {
      if (!live) return;
      if (answer.ok) setRows(answer.value); else if (!onFailure(answer)) setFailure(answer);
    });
    return () => { live = false; };
  }, [api, onFailure]);

  /** Marks read the ones named, then shows them read here. Nothing is sent for none. */
  async function mark(items: readonly { subject_id: string; stage: PaymentReminderRow['stage'] }[]) {
    if (items.length === 0) return;
    setBusy(true);
    const answer = await api.markPaymentRemindersRead(items);
    setBusy(false);
    if (!answer.ok) {
      if (!onFailure(answer)) setFailure(answer);
      return;
    }
    setFailure(null);
    const marked = new Set(items.map((m) => `${m.subject_id}|${m.stage}`));
    setRows((current) => (current ?? []).map((r) => (marked.has(`${r.subject_id}|${r.stage}`) ? { ...r, seen: true } : r)));
  }

  const counts = rows === null ? null : reminderCounts(rows);
  return (
    <section>
      <a href="#payment_requests">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1>{t(lang, 'rem_title')}</h1>
        {rows !== null && counts !== null && counts.unseen > 0 ? (
          <div className="actions">
            <button type="button" disabled={busy} onClick={() => void mark(unseenMarks(rows))}>{t(lang, 'rem_mark_all')}</button>
          </div>
        ) : null}
      </header>
      <p className="muted">{t(lang, 'rem_hint')}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : rows.length === 0
        ? <Notice tone="ok" text={t(lang, 'rem_none')} /> : (
        <>
          <p>{t(lang, 'rem_counts', { unseen: String(counts!.unseen), overdue: String(counts!.overdue) })}</p>
          <table className="table">
            <thead>
              <tr>
                <th>{t(lang, 'rem_stage')}</th><th>{t(lang, 'supplier')}</th><th>{t(lang, 'paycal_what')}</th>
                <th>{t(lang, 'rec_due_on')}</th><th>{t(lang, 'pay_amount')}</th><th>{t(lang, 'rem_read')}</th>
              </tr>
            </thead>
            {byStage(rows).map((g) => (
              <tbody key={g.stage}>
                {g.rows.map((r) => (
                  <tr key={`${r.subject}-${r.subject_id}`} className={!r.seen ? 'attention' : undefined}>
                    <td>
                      {label(lang, `rem_stage_${r.stage}`)}
                      {r.stage === 'overdue' ? <> · <span className="muted">{t(lang, 'rem_days_late', { days: String(-r.days) })}</span></> : null}
                    </td>
                    <td><bdi dir="ltr">{r.supplier_code}</bdi> — <bdi>{localName(lang, { name_en: r.supplier_name_en, name_ar: r.supplier_name_ar })}</bdi></td>
                    <td>
                      <a href={reminderHref(r)}>
                        {label(lang, r.subject === 'request' ? 'rem_subject_request' : 'rem_subject_invoice')}
                        {r.invoice_number !== null || r.recurring_title !== null ? <> <bdi>{r.invoice_number ?? r.recurring_title}</bdi></> : null}
                      </a>
                      {r.request_state !== null ? <> · <span className="muted">{label(lang, `pay_state_${r.request_state}`)}</span></> : null}
                    </td>
                    <td><bdi dir="ltr">{r.due_on}</bdi></td>
                    <td><bdi dir="ltr">{formatTotal(lang, BigInt(r.amount_minor), SAR)}</bdi></td>
                    <td>
                      {r.seen ? <span className="muted">{t(lang, 'rem_seen')}</span> : (
                        <button type="button" className="small" disabled={busy}
                          onClick={() => void mark([{ subject_id: r.subject_id, stage: r.stage }])}>{t(lang, 'rem_mark')}</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </>
      )}
    </section>
  );
}
