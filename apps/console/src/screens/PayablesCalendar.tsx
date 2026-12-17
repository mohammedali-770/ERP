import { useEffect, useState, type FormEvent } from 'react';
import type { Failure, PayablesCalendarLine } from '../api.ts';
import type { Ctx } from '../context.ts';
import { addDays } from '../branch-order-reports.ts';
import { dayIn } from '../cash-purchases.ts';
import { label, localName, t } from '../i18n.ts';
import {
  calendarDays, calendarHref, calendarPeriodProblem, calendarTotals, defaultCalendarPeriod, recurringRights,
} from '../recurring-payments.ts';
import { formatMinor } from '../transfer-prices.ts';
import { icsStamp, payablesIcs } from '../payment-reminders.ts';
import { download, FailureNotice, Loading, Notice } from './ui.tsx';

/**
 * What falls due, day by day (0055's erp.payables_calendar()): invoices not yet asked for,
 * requests not yet paid, and recurring payments not yet raised. Organisation-wide. The period
 * is chosen as a first and a last day and sent as the day after the last; Riyadh's today and
 * the 30 days after it by default.
 */
export function PayablesCalendar({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = recurringRights(ctx.paymentRequests);
  const initial = defaultCalendarPeriod(dayIn(new Date()));
  const [first, setFirst] = useState(initial.from);
  const [last, setLast] = useState(addDays(initial.to, -1));
  const [period, setPeriod] = useState(initial);
  const [problem, setProblem] = useState(false);
  const [lines, setLines] = useState<readonly PayablesCalendarLine[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  useEffect(() => {
    if (!rights.reads) return;
    let live = true;
    setLines(null);
    setFailure(null);
    void api.payablesCalendar(period.from, period.to).then((answer) => {
      if (!live) return;
      if (answer.ok) setLines(answer.value);
      else if (!onFailure(answer)) setFailure(answer);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, rights.reads, period]);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  function show(e: FormEvent) {
    e.preventDefault();
    const to = /^\d{4}-\d{2}-\d{2}$/.test(last) ? addDays(last, 1) : '';
    const bad = calendarPeriodProblem(first, to);
    setProblem(bad);
    if (!bad) setPeriod({ from: first, to });
  }

  const totals = lines === null ? null : calendarTotals(lines);
  return (
    <section>
      <a href="#payment_requests">{t(lang, 'back')}</a>
      <header className="page-header"><h1>{t(lang, 'paycal_title')}</h1></header>
      <p className="muted">{t(lang, 'paycal_hint')}</p>

      <form className="filters" onSubmit={show}>
        <input type="date" aria-label={t(lang, 'paycal_first_day')} title={t(lang, 'paycal_first_day')} value={first}
          onChange={(e) => setFirst(e.target.value)} dir="ltr" />
        <input type="date" aria-label={t(lang, 'paycal_last_day')} title={t(lang, 'paycal_last_day')} value={last}
          onChange={(e) => setLast(e.target.value)} dir="ltr" />
        <button type="submit" className="primary">{t(lang, 'paycal_show')}</button>
      </form>
      {problem ? <Notice tone="error" text={t(lang, 'rule_paycal_period')} /> : null}

      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {lines === null && failure === null ? <Loading lang={lang} /> : null}
      {lines !== null && lines.length === 0 ? <p className="muted">{t(lang, 'paycal_none')}</p> : null}

      {lines !== null && lines.length > 0 && totals !== null ? (
        <>
          <div className="actions">
            <button type="button" onClick={() => download(`payables-${period.from}.ics`, payablesIcs(lines, (l) =>
              `${label(lang, `paycal_line_${l.line_kind}`)}: ${l.supplier_code} ${l.invoice_number ?? l.recurring_title ?? ''} — ${formatMinor(lang, l.amount_minor, l.currency)}`,
              icsStamp(new Date())), 'text/calendar;charset=utf-8')}>{t(lang, 'paycal_ics')}</button>
          </div>
          <p className="muted">{t(lang, 'paycal_ics_hint')}</p>
          <p>
            {t(lang, 'paycal_total')}: <strong><bdi dir="ltr">{formatMinor(lang, totals.total)}</bdi></strong>
            {totals.overdue > 0 ? <> · {t(lang, 'paycal_overdue')}: <strong><bdi dir="ltr">{formatMinor(lang, totals.overdue)}</bdi></strong></> : null}
          </p>
          <table className="table">
            <thead>
              <tr>
                <th>{t(lang, 'rec_due_on')}</th><th>{t(lang, 'paycal_kind')}</th><th>{t(lang, 'supplier')}</th>
                <th>{t(lang, 'paycal_what')}</th><th>{t(lang, 'pay_amount')}</th>
              </tr>
            </thead>
            {calendarDays(lines).map((d) => (
              <tbody key={d.day}>
                {d.lines.map((l, i) => (
                  <tr key={`${l.line_kind}:${l.payment_request_id ?? l.supplier_invoice_id ?? l.recurring_payment_id}:${l.due_on}:${i}`}>
                    <td>{i === 0 ? <bdi dir="ltr">{d.day}</bdi> : null}</td>
                    <td>
                      {label(lang, `paycal_line_${l.line_kind}`)}
                      {l.request_state !== null ? <> · {label(lang, `pay_state_${l.request_state}`)}</> : null}
                      {l.overdue ? <> · <strong>{t(lang, 'paycal_overdue')}</strong></> : null}
                    </td>
                    <td><bdi dir="ltr">{l.supplier_code}</bdi> — {localName(lang, { name_en: l.supplier_name_en, name_ar: l.supplier_name_ar })}</td>
                    <td><a href={calendarHref(l)}><bdi>{l.invoice_number ?? l.recurring_title ?? ''}</bdi></a></td>
                    <td><bdi dir="ltr">{formatMinor(lang, l.amount_minor, l.currency)}</bdi></td>
                  </tr>
                ))}
                <tr className="subtotal">
                  <td colSpan={4} className="muted">{t(lang, 'paycal_day_total')}</td>
                  <td><bdi dir="ltr">{formatMinor(lang, d.total)}</bdi></td>
                </tr>
              </tbody>
            ))}
          </table>
        </>
      ) : null}
    </section>
  );
}
