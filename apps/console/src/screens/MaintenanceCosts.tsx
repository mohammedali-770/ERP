import { useEffect, useRef, useState } from 'react';
import type { Failure, MaintenanceCost } from '../api.ts';
import { formatTotal, lastDay, MAX_PERIOD_DAYS, monthOf, monthPeriod, shiftMonth, type Period } from '../branch-order-reports.ts';
import type { Ctx } from '../context.ts';
import { t } from '../i18n.ts';
import { costGroups, costTotals, type CostGroup } from '../maintenance.ts';
import { formatMinor } from '../transfer-prices.ts';
import { FailureNotice, Loading, Notice } from './ui.tsx';

type View = 'jobs' | 'facilities' | 'assets';
const CURRENCY = 'SAR';

/**
 * What maintenance cost (0109, ADR-0117): every job with a part issued or a contractor's bill in
 * a month, at the facility worked at or organisation-wide. Parts at their stock cost, bills as
 * billed with VAT and not voided; the sums are BigInt, never a float. Read only, asked on the
 * person's doing.
 */
export function MaintenanceCosts({ ctx }: { ctx: Ctx }) {
  const { api, lang } = ctx;
  const facilityId = ctx.facilityId;
  const [view, setView] = useState<View>('jobs');
  // "This month" is Riyadh's, read once when the page opens, never the edge's clock.
  const [month, setMonth] = useState(() => monthOf(new Date()));
  const initial = monthPeriod(month);
  const [period, setPeriod] = useState<Period | null>(initial.ok ? initial.period : null);
  const [rows, setRows] = useState<readonly MaintenanceCost[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    setRows(null);
    setFailure(null);
    if (period === null || !ctx.maintenance.readsCosts) return;
    void api.maintenanceCosts({ facilityId, from: period.from, to: period.to }).then((answer) => {
      if (mine !== seq.current) return;
      if (answer.ok) setRows(answer.value);
      else if (!ctx.onFailure(answer)) setFailure(answer);
    });
    return () => {
      seq.current++;
    };
  }, [api, facilityId, period]);

  function chooseMonth(next: string) {
    setMonth(next);
    const p = monthPeriod(next);
    setPeriod(p.ok ? p.period : null);
  }

  if (!ctx.maintenance.readsCosts) {
    return (
      <section>
        <header className="page-header"><h1>{t(lang, 'mnt_costs')}</h1></header>
        <Notice tone="info" text={t(lang, 'mnt_costs_not_held')} />
        <a href="#maintenance">{t(lang, 'back')}</a>
      </section>
    );
  }

  const sums = rows === null ? null : costTotals(rows);
  const groups = rows === null || view === 'jobs' ? null : costGroups(rows, view === 'facilities' ? 'facility' : 'asset');
  const unpriced = rows !== null && rows.some((r) => r.parts_unpriced);
  const money = (minor: bigint) => <bdi dir="ltr">{formatTotal(lang, minor, CURRENCY)}</bdi>;

  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'mnt_costs')}</h1>
        <span className="actions"><a className="button" href="#maintenance">{t(lang, 'maintenance_jobs')}</a></span>
      </header>
      <p className="muted">{t(lang, facilityId === null ? 'mnt_costs_hint_org' : 'mnt_costs_hint_here')}</p>

      <div className="actions" role="group" aria-label={t(lang, 'mnt_costs')}>
        {(['jobs', 'facilities', 'assets'] as const).map((v) => (
          <button key={v} type="button" className={view === v ? 'primary' : undefined} aria-pressed={view === v}
            onClick={() => setView(v)}>{t(lang, v === 'jobs' ? 'mnt_costs_by_job' : v === 'facilities' ? 'mnt_costs_by_facility' : 'mnt_costs_by_asset')}</button>
        ))}
      </div>

      <div className="filters">
        <button type="button" onClick={() => chooseMonth(shiftMonth(month, -1))} disabled={period === null}>
          {t(lang, 'bor_prev_month')}
        </button>
        <input type="month" aria-label={t(lang, 'bor_month')} value={month} onChange={(e) => chooseMonth(e.target.value)} dir="ltr" />
        <button type="button" onClick={() => chooseMonth(shiftMonth(month, 1))} disabled={period === null}>
          {t(lang, 'bor_next_month')}
        </button>
      </div>

      {period === null ? <Notice tone="error" text={t(lang, 'bor_problem_month', { n: MAX_PERIOD_DAYS })} /> : (
        <p className="muted">{t(lang, 'bor_period_shown', { from: period.from, last: lastDay(period) })}</p>
      )}
      {unpriced ? <Notice tone="info" text={t(lang, 'mnt_costs_unpriced')} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null && failure === null && period !== null ? <Loading lang={lang} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, 'mnt_costs_none')}</p> : null}

      {rows !== null && rows.length > 0 && view === 'jobs' ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'mnt_no')}</th>
              {facilityId === null ? <th>{t(lang, 'mnt_costs_facility')}</th> : null}
              <th>{t(lang, 'mnt_title')}</th>
              <th>{t(lang, 'mnt_costs_asset')}</th>
              <th>{t(lang, 'mnt_costs_parts')}</th>
              <th>{t(lang, 'mnt_costs_bills')}</th>
              <th>{t(lang, 'mnt_costs_total')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.maintenance_job_id}>
                <td><a href={`#maintenance/${r.maintenance_job_id}`}><bdi dir="ltr">{r.job_no}</bdi></a></td>
                {facilityId === null ? <td><bdi dir="ltr">{r.facility_code}</bdi></td> : null}
                <td>{r.title}</td>
                <td>{r.asset_code === null ? '—' : <><bdi dir="ltr">{r.asset_code}</bdi> {r.asset_name}</>}</td>
                <td className="code">
                  <bdi dir="ltr">{formatMinor(lang, r.parts_minor, CURRENCY)}</bdi>
                  {r.parts_unpriced ? <> <span className="muted">{t(lang, 'mnt_costs_unpriced_mark')}</span></> : null}
                </td>
                <td className="code">
                  <bdi dir="ltr">{formatMinor(lang, r.bills_minor, CURRENCY)}</bdi>
                  {r.bill_count > 0 ? <> <span className="muted">({r.bill_count})</span></> : null}
                </td>
                <td className="code"><bdi dir="ltr">{formatMinor(lang, r.total_minor, CURRENCY)}</bdi></td>
              </tr>
            ))}
          </tbody>
          {sums !== null ? (
            <tfoot>
              <tr>
                <th colSpan={facilityId === null ? 4 : 3}>{t(lang, 'bor_total')}</th>
                <th className="code">{money(sums.parts)}</th>
                <th className="code">{money(sums.bills)}</th>
                <th className="code">{money(sums.total)}</th>
              </tr>
            </tfoot>
          ) : null}
        </table>
      ) : null}

      {groups !== null && groups.length > 0 && sums !== null ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, view === 'facilities' ? 'mnt_costs_facility' : 'mnt_costs_asset')}</th>
              <th>{t(lang, 'mnt_costs_jobs')}</th>
              <th>{t(lang, 'mnt_costs_parts')}</th>
              <th>{t(lang, 'mnt_costs_bills')}</th>
              <th>{t(lang, 'mnt_costs_total')}</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g: CostGroup) => (
              <tr key={g.key}>
                <td>{g.key === '' ? t(lang, 'mnt_costs_no_asset') : <><bdi dir="ltr">{g.code}</bdi>{g.name !== null ? ` ${g.name}` : ''}</>}</td>
                <td>{g.jobs}</td>
                <td className="code">{money(g.parts)}{g.unpriced ? <> <span className="muted">{t(lang, 'mnt_costs_unpriced_mark')}</span></> : null}</td>
                <td className="code">{money(g.bills)}</td>
                <td className="code">{money(g.total)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th>{t(lang, 'bor_total')}</th>
              <th>{groups.reduce((n, g) => n + g.jobs, 0)}</th>
              <th className="code">{money(sums.parts)}</th>
              <th className="code">{money(sums.bills)}</th>
              <th className="code">{money(sums.total)}</th>
            </tr>
          </tfoot>
        </table>
      ) : null}
    </section>
  );
}
