import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { BranchUsageRow, Failure } from '../api.ts';
import { openingUsagePeriod, USAGE_MAX_DAYS, usagePeriod, workingBranch, type UsagePeriod, type UsageProblem } from '../branch-stock.ts';
import type { Ctx } from '../context.ts';
import { localName, t, type Key } from '../i18n.ts';
import { unitName } from '../items.ts';
import { formatQuantity, isNegative, workingFacility } from '../stock.ts';
import { FailureNotice, Loading, Notice } from './ui.tsx';

const PROBLEM_KEY: Readonly<Record<UsageProblem, Key>> = {
  first: 'usage_problem_first',
  last: 'usage_problem_last',
  order: 'usage_problem_order',
  too_long: 'usage_problem_too_long',
};

/**
 * Usage between closing counts (0075, W3-E), at the branch worked at: for the closing counts of
 * the days chosen, what each item had, what came in and went out, what was counted, and what was
 * used. Read only; quantities as the edge answers them, never a cost.
 */
export function BranchUsage({ ctx }: { ctx: Ctx }) {
  const { lang } = ctx;
  const branch = workingBranch(workingFacility(ctx.data.facilities, ctx.facilityId));
  if (branch === undefined) return <Notice tone="info" text={t(lang, 'usage_at_a_branch')} />;
  return <UsageReport key={branch.facility_id} ctx={ctx} branchId={branch.facility_id} />;
}

function UsageReport({ ctx, branchId }: { ctx: Ctx; branchId: string }) {
  const { api, lang, data, onFailure } = ctx;
  // Riyadh's last seven days, read once when the page opens; never the edge's clock.
  const [period, setPeriod] = useState<UsagePeriod>(() => openingUsagePeriod(new Date()));
  const [first, setFirst] = useState(period.from);
  const [last, setLast] = useState(period.to);
  const [problem, setProblem] = useState<UsageProblem | null>(null);
  const [rows, setRows] = useState<readonly BranchUsageRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  // Only the newest load may draw, as on the other lists.
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    setRows(null);
    setFailure(null);
    void api.branchUsage(branchId, period.from, period.to).then((answer) => {
      if (mine !== seq.current) return;
      if (answer.ok) setRows(answer.value);
      else if (!onFailure(answer)) setFailure(answer);
    });
    return () => {
      seq.current++;
    };
  }, [api, onFailure, branchId, period]);

  function show(e: FormEvent) {
    e.preventDefault();
    const p = usagePeriod(first, last);
    setProblem(p.ok ? null : p.problem);
    if (p.ok) setPeriod(p.period);
  }

  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'branch_usage')}</h1></header>
      <p className="muted">{t(lang, 'branch_usage_hint')}</p>

      <form className="filters" onSubmit={show}>
        <input type="date" aria-label={t(lang, 'usage_first_day')} title={t(lang, 'usage_first_day')} value={first}
          onChange={(e) => setFirst(e.target.value)} dir="ltr" />
        <input type="date" aria-label={t(lang, 'usage_last_day')} title={t(lang, 'usage_last_day')} value={last}
          onChange={(e) => setLast(e.target.value)} dir="ltr" />
        <button type="submit" className="primary">{t(lang, 'usage_show')}</button>
      </form>

      {problem !== null ? <Notice tone="error" text={t(lang, PROBLEM_KEY[problem], { n: USAGE_MAX_DAYS })} /> : null}
      <p className="muted">{t(lang, 'usage_period_shown', { from: period.from, to: period.to })}</p>

      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null && failure === null ? <Loading lang={lang} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, 'usage_none')}</p> : null}

      {rows !== null && rows.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'usage_days')}</th>
              <th>{t(lang, 'usage_item')}</th>
              <th>{t(lang, 'usage_opening')}</th>
              <th>{t(lang, 'usage_received')}</th>
              <th>{t(lang, 'usage_sent')}</th>
              <th>{t(lang, 'usage_written_off')}</th>
              <th>{t(lang, 'usage_adjusted')}</th>
              <th>{t(lang, 'usage_closing')}</th>
              <th>{t(lang, 'usage_used')}</th>
              <th>{t(lang, 'usage_sold')}</th>
              <th>{t(lang, 'usage_unaccounted')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.closing_count_id}:${r.item_id}`}>
                <td>
                  <bdi dir="ltr">{r.from_day === r.to_day ? r.to_day : `${r.from_day} – ${r.to_day}`}</bdi>
                </td>
                <td><bdi dir="ltr">{r.code}</bdi> — {localName(lang, r)}</td>
                <td className="code"><bdi dir="ltr">{formatQuantity(r.opening)}</bdi> {unitName(lang, data.units, r.base_unit_key)}</td>
                <td className="code"><bdi dir="ltr">{formatQuantity(r.received)}</bdi></td>
                <td className="code"><bdi dir="ltr">{formatQuantity(r.sent)}</bdi></td>
                <td className="code"><bdi dir="ltr">{formatQuantity(r.written_off)}</bdi></td>
                <td className="code"><bdi dir="ltr">{formatQuantity(r.adjusted)}</bdi></td>
                <td className="code"><bdi dir="ltr">{formatQuantity(r.closing)}</bdi></td>
                <td className="code">
                  {isNegative(r.used)
                    ? <strong title={t(lang, 'usage_found_more')}><bdi dir="ltr">{formatQuantity(r.used)}</bdi></strong>
                    : <bdi dir="ltr">{formatQuantity(r.used)}</bdi>}
                </td>
                <td className="code"><bdi dir="ltr">{formatQuantity(r.sold)}</bdi></td>
                <td className="code"><bdi dir="ltr">{formatQuantity(r.unaccounted)}</bdi></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}
