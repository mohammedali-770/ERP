import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { BranchOrderSummaryRow, BranchOrderTotalRow, BranchScoreRow, BranchScorecardRow, Failure } from '../api.ts';
import {
  averageScore, rankScores, wastePercent, currencyOf, formatTotal, lastDay, MAX_PERIOD_DAYS, monthOf, monthPeriod, rangePeriod, reportFileName, scorecardCsv, SCORE_MONEY,
  scoreTotal, shiftMonth, summaryCsv, totalMinor, totalsCsv, unpricedItems, unpricedLines, unpricedShown, type Period, type PeriodProblem,
} from '../branch-order-reports.ts';
import type { Ctx } from '../context.ts';
import { localName, t, type Key, type Lang } from '../i18n.ts';
import { unitName } from '../items.ts';
import { formatQuantity } from '../stock.ts';
import { formatMinor } from '../transfer-prices.ts';
import { download, FailureNotice, Loading, Notice } from './ui.tsx';
import { branchStatementDoc } from '../print.ts';
import { PrintButton, usePrint } from './Print.tsx';

type View = 'items' | 'branches' | 'scorecard';
type Mode = 'month' | 'range';

const PROBLEM_KEY: Readonly<Record<PeriodProblem, Key>> = {
  month: 'bor_problem_month',
  first: 'bor_problem_first',
  last: 'bor_problem_last',
  order: 'bor_problem_order',
  too_long: 'bor_problem_too_long',
};

const branchName = (lang: Lang, r: { branch_name_en: string; branch_name_ar: string }) =>
  localName(lang, { name_en: r.branch_name_en, name_ar: r.branch_name_ar });
const supplierName = (lang: Lang, r: { supplier_name_en: string; supplier_name_ar: string }) =>
  localName(lang, { name_en: r.supplier_name_en, name_ar: r.supplier_name_ar });
const itemName = (lang: Lang, r: { item_name_en: string; item_name_ar: string }) =>
  localName(lang, { name_en: r.item_name_en, name_ar: r.item_name_ar });


const SCORE_KEY: Readonly<Record<typeof SCORE_MONEY[number], Key>> = {
  written_off_minor: 'score_written_off',
  unexplained_minor: 'score_unexplained',
  shortfall_minor: 'score_shortfall',
};

/**
 * Module 12's reports (ADR-0035): what branches received, by item or by branch, over a month
 * or chosen days. Read only; read where the person works, a warehouse or a factory or the
 * organisation, never at a branch (R3). Organisation-wide, the branch scorecard too (0077):
 * every branch's stock figures side by side, never one score (W3-G, W3-I).
 */
export function BranchOrderReports({ ctx }: { ctx: Ctx }) {
  const { api, lang, data } = ctx;
  const place = ctx.reportPlace;
  const facilityId = place.kind === 'none' ? undefined : place.facilityId;

  const [view, setView] = useState<View>('items');
  const printer = usePrint(lang);
  const [mode, setMode] = useState<Mode>('month');
  // "This month" is Riyadh's, read once when the page opens; never the edge's clock (R1).
  const [month, setMonth] = useState(() => monthOf(new Date()));
  const initial = monthPeriod(month);
  const [first, setFirst] = useState(initial.ok ? initial.period.from : '');
  const [last, setLast] = useState(initial.ok ? lastDay(initial.period) : '');
  const [period, setPeriod] = useState<Period | null>(initial.ok ? initial.period : null);
  const [problem, setProblem] = useState<PeriodProblem | null>(null);
  const [branchId, setBranchId] = useState('');

  const [totals, setTotals] = useState<readonly BranchOrderTotalRow[] | null>(null);
  const [summary, setSummary] = useState<readonly BranchOrderSummaryRow[] | null>(null);
  const [scorecard, setScorecard] = useState<readonly BranchScorecardRow[] | null>(null);
  const [scores, setScores] = useState<readonly BranchScoreRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  // Every branch seen on this page, so a branch chosen keeps its name in a period it received nothing in.
  const [branches, setBranches] = useState<ReadonlyMap<string, { code: string; name: string }>>(new Map());
  // Only the newest load of each may draw, as on the other lists.
  const totalsSeq = useRef(0);
  const summarySeq = useRef(0);
  const scorecardSeq = useRef(0);

  useEffect(() => {
    const mine = ++totalsSeq.current;
    setTotals(null);
    setFailure(null);
    if (facilityId === undefined || period === null) return;
    void api.branchOrderBranchTotals({ facilityId, from: period.from, to: period.to }).then((answer) => {
      if (mine !== totalsSeq.current) return;
      if (answer.ok) {
        setTotals(answer.value);
        setBranches((seen) => {
          const next = new Map(seen);
          for (const r of answer.value) next.set(r.branch_id, { code: r.branch_code, name: branchName(lang, r) });
          return next;
        });
      } else if (!ctx.onFailure(answer)) {
        setFailure(answer);
      }
    });
    return () => {
      totalsSeq.current++;
    };
  }, [api, facilityId, period, lang]);

  useEffect(() => {
    const mine = ++summarySeq.current;
    setSummary(null);
    if (facilityId === undefined || period === null) return;
    void api.branchOrderItemSummary({ facilityId, from: period.from, to: period.to, branchId: branchId === '' ? null : branchId })
      .then((answer) => {
        if (mine !== summarySeq.current) return;
        if (answer.ok) setSummary(answer.value);
        else if (!ctx.onFailure(answer)) setFailure(answer);
      });
    return () => {
      summarySeq.current++;
    };
  }, [api, facilityId, period, branchId]);

  // The scorecard is organisation-wide only (W3-I): working anywhere else, the page shows items.
  useEffect(() => {
    if (place.kind !== 'org') setView((v) => (v === 'scorecard' ? 'items' : v));
  }, [place.kind]);

  // The scorecard is asked for only when it is shown, and only organisation-wide (W3-I).
  const scorecardShown = view === 'scorecard' && place.kind === 'org';
  useEffect(() => {
    const mine = ++scorecardSeq.current;
    setScorecard(null);
    setScores(null);
    if (!scorecardShown || period === null) return;
    void api.branchScorecard({ from: period.from, to: period.to }).then((answer) => {
      if (mine !== scorecardSeq.current) return;
      if (answer.ok) setScorecard(answer.value);
      else if (!ctx.onFailure(answer)) setFailure(answer);
    });
    // 0310: the 100-point score, the Spicy Meal ERP's (owner Q4), beside the figures.
    void api.branchScores({ from: period.from, to: period.to }).then((answer) => {
      if (mine !== scorecardSeq.current) return;
      if (answer.ok) setScores(answer.value);
      else if (!ctx.onFailure(answer)) setFailure(answer);
    });
    return () => {
      scorecardSeq.current++;
    };
  }, [api, scorecardShown, period]);

  function chooseMonth(next: string) {
    setMonth(next);
    const p = monthPeriod(next);
    setProblem(p.ok ? null : p.problem);
    if (p.ok) setPeriod(p.period);
  }

  function chooseMode(next: Mode) {
    setMode(next);
    setProblem(null);
    if (next === 'month') chooseMonth(month);
  }

  function showRange(e: FormEvent) {
    e.preventDefault();
    const p = rangePeriod(first, last);
    setProblem(p.ok ? null : p.problem);
    if (p.ok) setPeriod(p.period);
  }

  if (place.kind === 'none') {
    return (
      <section>
        <header className="page-header"><h1>{t(lang, 'branch_order_reports')}</h1></header>
        <Notice tone="info" text={t(lang, 'bor_choose_place')} />
      </section>
    );
  }

  const chosen = branchId === '' ? null : branches.get(branchId) ?? null;
  // A statement is one branch's items report on paper (gap 42): offered only once that branch's
  // rows for the period are on the page, so it prints exactly what is shown, and once the
  // period's totals have answered too, since they say what is unpriced. Totals are cleared on a
  // new period and kept only when read, so a total still loading, or refused, offers no print
  // that would leave its unpriced lines unsaid.
  const statement = view === 'items' && chosen !== null && period !== null && summary !== null && summary.length > 0
    && totals !== null
    ? { branch: chosen, period, rows: summary, unpriced: unpricedShown(totals, view, branchId) } : null;
  const unpriced = view === 'scorecard' || totals === null ? 0 : unpricedShown(totals, view, branchId === '' ? null : branchId);
  const shownSummary = view === 'items' ? summary : null;
  const shownTotals = view === 'branches' ? totals : null;
  const shownScorecard = scorecardShown ? scorecard : null;
  const shownScores = scorecardShown && scores !== null ? rankScores(scores) : null;
  const average = shownScores === null ? null : averageScore(shownScores);
  const shownRows = view === 'items' ? summary : view === 'branches' ? totals : shownScorecard;
  const unpricedScore = shownScorecard === null ? 0 : unpricedItems(shownScorecard);

  function save() {
    if (period === null) return;
    if (view === 'items' && summary !== null) {
      download(reportFileName('items', place, period, chosen?.code ?? null), summaryCsv(lang, data.units, summary));
    } else if (view === 'branches' && totals !== null) {
      download(reportFileName('branches', place, period), totalsCsv(lang, totals));
    } else if (shownScorecard !== null) {
      download(reportFileName('scorecard', place, period), scorecardCsv(lang, shownScorecard));
    }
  }

  return (
    <section>
      <header className="page-header">
        <h1>
          {place.kind === 'org' ? t(lang, 'branch_order_reports')
            : <>{t(lang, 'bor_title_at', { code: place.facility.code })} — {localName(lang, place.facility)}</>}
        </h1>
        <div className="actions">
          <button type="button" onClick={save} disabled={shownRows === null || shownRows.length === 0}>{t(lang, 'bor_download')}</button>
          {statement !== null ? (
            <PrintButton text={t(lang, 'bor_print_statement')} onPrint={() => printer.print(() => branchStatementDoc(
              { lang, units: data.units, now: new Date().toISOString() }, statement.branch, statement.period, statement.rows,
              place.kind === 'supplier' ? place.facility : null, statement.unpriced))} />
          ) : null}
        </div>
      </header>
      {printer.sheet}
      <p className="muted">{t(lang, place.kind === 'supplier' ? 'bor_hint_supplier' : 'bor_hint_org')}</p>

      <div className="actions" role="group" aria-label={t(lang, 'branch_order_reports')}>
        <button type="button" className={view === 'items' ? 'primary' : undefined} aria-pressed={view === 'items'}
          onClick={() => setView('items')}>{t(lang, 'bor_view_items')}</button>
        <button type="button" className={view === 'branches' ? 'primary' : undefined} aria-pressed={view === 'branches'}
          onClick={() => setView('branches')}>{t(lang, 'bor_view_branches')}</button>
        {place.kind === 'org' ? (
          <button type="button" className={view === 'scorecard' ? 'primary' : undefined} aria-pressed={view === 'scorecard'}
            onClick={() => setView('scorecard')}>{t(lang, 'bor_view_scorecard')}</button>
        ) : null}
      </div>

      <div className="filters">
        <select aria-label={t(lang, 'bor_period_month')} value={mode} onChange={(e) => chooseMode(e.target.value as Mode)}>
          <option value="month">{t(lang, 'bor_period_month')}</option>
          <option value="range">{t(lang, 'bor_period_range')}</option>
        </select>
        {view === 'items' ? (
          <select aria-label={t(lang, 'bor_branch')} value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <option value="">{t(lang, 'bor_all_branches')}</option>
            {[...branches.entries()].sort((a, b) => (a[1].code < b[1].code ? -1 : a[1].code > b[1].code ? 1 : 0))
              .map(([id, b]) => <option key={id} value={id}>{b.code} — {b.name}</option>)}
          </select>
        ) : null}
      </div>

      {mode === 'month' ? (
        <div className="filters">
          <button type="button" onClick={() => chooseMonth(shiftMonth(month, -1))} disabled={problem === 'month'}>
            {t(lang, 'bor_prev_month')}
          </button>
          <input type="month" aria-label={t(lang, 'bor_month')} value={month} onChange={(e) => chooseMonth(e.target.value)} dir="ltr" />
          <button type="button" onClick={() => chooseMonth(shiftMonth(month, 1))} disabled={problem === 'month'}>
            {t(lang, 'bor_next_month')}
          </button>
        </div>
      ) : (
        <form className="filters" onSubmit={showRange}>
          <input type="date" aria-label={t(lang, 'bor_first_day')} title={t(lang, 'bor_first_day')} value={first}
            onChange={(e) => setFirst(e.target.value)} dir="ltr" />
          <input type="date" aria-label={t(lang, 'bor_last_day')} title={t(lang, 'bor_last_day')} value={last}
            onChange={(e) => setLast(e.target.value)} dir="ltr" />
          <button type="submit" className="primary">{t(lang, 'bor_show')}</button>
        </form>
      )}

      {problem !== null ? <Notice tone="error" text={t(lang, PROBLEM_KEY[problem], { n: MAX_PERIOD_DAYS })} /> : null}
      {period !== null ? (
        <p className="muted">
          {t(lang, 'bor_period_shown', { from: period.from, last: lastDay(period) })}
          {' '}{t(lang, view === 'items' ? 'bor_items_hint' : view === 'branches' ? 'bor_branches_hint' : 'score_hint')}
        </p>
      ) : null}
      {unpriced > 0 ? <Notice tone="info" text={t(lang, 'bor_unpriced_warning', { n: unpriced })} /> : null}
      {unpricedScore > 0 ? <Notice tone="info" text={t(lang, 'score_unpriced_warning', { n: unpricedScore })} /> : null}

      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {shownRows === null && failure === null && period !== null ? <Loading lang={lang} /> : null}
      {shownRows !== null && shownRows.length === 0
        ? <p className="muted">{t(lang, view === 'scorecard' ? 'score_none' : 'bor_none')}</p> : null}

      {shownSummary !== null && shownSummary.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              {chosen === null ? <th>{t(lang, 'bor_branch')}</th> : null}
              {place.kind === 'org' ? <th>{t(lang, 'bor_supplier')}</th> : null}
              <th>{t(lang, 'bor_item')}</th>
              <th>{t(lang, 'bor_pack')}</th>
              <th>{t(lang, 'bor_orders')}</th>
              <th>{t(lang, 'bor_received')}</th>
              <th>{t(lang, 'bor_received_base')}</th>
              <th>{t(lang, 'bor_value', { currency: currencyOf(shownSummary) })}</th>
            </tr>
          </thead>
          <tbody>
            {shownSummary.map((r) => (
              <tr key={`${r.branch_id}:${r.supplier_id}:${r.item_unit_id}`}>
                {chosen === null ? <td><bdi dir="ltr">{r.branch_code}</bdi> — {branchName(lang, r)}</td> : null}
                {place.kind === 'org' ? <td><bdi dir="ltr">{r.supplier_code}</bdi> — {supplierName(lang, r)}</td> : null}
                <td><bdi dir="ltr">{r.item_code}</bdi> — {itemName(lang, r)}</td>
                <td>{unitName(lang, data.units, r.unit_key)} <span className="muted">×{formatQuantity(r.factor)}</span></td>
                <td>{r.order_count}</td>
                <td className="code"><bdi dir="ltr">{formatQuantity(r.received_quantity)}</bdi></td>
                <td className="code">
                  <bdi dir="ltr">{formatQuantity(r.received_base_quantity)}</bdi> {unitName(lang, data.units, r.base_unit_key)}
                </td>
                <td className="code"><bdi dir="ltr">{formatMinor(lang, r.value_minor, r.currency)}</bdi></td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th colSpan={(chosen === null ? 1 : 0) + (place.kind === 'org' ? 1 : 0) + 5}>{t(lang, 'bor_total')}</th>
              <th className="code"><bdi dir="ltr">{formatTotal(lang, totalMinor(shownSummary), currencyOf(shownSummary))}</bdi></th>
            </tr>
          </tfoot>
        </table>
      ) : null}

      {shownTotals !== null && shownTotals.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'bor_branch')}</th>
              <th>{t(lang, 'bor_orders')}</th>
              <th>{t(lang, 'bor_lines')}</th>
              <th>{t(lang, 'bor_unpriced_lines')}</th>
              <th>{t(lang, 'bor_value', { currency: currencyOf(shownTotals) })}</th>
            </tr>
          </thead>
          <tbody>
            {shownTotals.map((r) => (
              <tr key={r.branch_id}>
                <td><bdi dir="ltr">{r.branch_code}</bdi> — {branchName(lang, r)}</td>
                <td>{r.order_count}</td>
                <td>{r.line_count}</td>
                <td>{r.unpriced_line_count > 0 ? <strong>{r.unpriced_line_count}</strong> : r.unpriced_line_count}</td>
                <td className="code"><bdi dir="ltr">{formatMinor(lang, r.value_minor, r.currency)}</bdi></td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th>{t(lang, 'bor_total')}</th>
              <th>{shownTotals.reduce((n, r) => n + r.order_count, 0)}</th>
              <th>{shownTotals.reduce((n, r) => n + r.line_count, 0)}</th>
              <th>{unpricedLines(shownTotals)}</th>
              <th className="code"><bdi dir="ltr">{formatTotal(lang, totalMinor(shownTotals), currencyOf(shownTotals))}</bdi></th>
            </tr>
          </tfoot>
        </table>
      ) : null}

      {shownScores !== null && shownScores.length > 0 ? (
        <>
          <h2>{t(lang, 'scores_title')}</h2>
          <p className="muted">
            {t(lang, 'scores_hint')}{' '}
            {average !== null ? <strong>{t(lang, 'scores_average', { score: String(average) })}</strong> : null}
          </p>
          <table className="table">
            <thead>
              <tr>
                <th>{t(lang, 'bor_branch')}</th>
                <th>{t(lang, 'scores_score')}</th>
                <th>{t(lang, 'scores_waste')}</th>
                <th>{t(lang, 'scores_differences')}</th>
                <th>{t(lang, 'scores_counts')}</th>
                <th>{t(lang, 'scores_rejected')}</th>
              </tr>
            </thead>
            <tbody>
              {shownScores.map((r) => (
                <tr key={r.branch_id} className={r.score !== null && r.score < 60 ? 'attention' : undefined}>
                  <td><bdi dir="ltr">{r.code}</bdi> — {localName(lang, r)}</td>
                  <td>{r.score === null ? <span className="muted">{t(lang, 'scores_not_scored')}</span> : <strong>{r.score}</strong>}</td>
                  <td><bdi dir="ltr">{wastePercent(r.waste_permille) ?? '—'}</bdi>{r.lost_waste > 0 ? <span className="muted"> (−{r.lost_waste})</span> : null}</td>
                  <td><bdi dir="ltr">{r.deliveries_with_difference}/{r.deliveries}</bdi>{r.lost_differences > 0 ? <span className="muted"> (−{r.lost_differences})</span> : null}</td>
                  <td><bdi dir="ltr">{r.closing_counts}/{r.counts_needed}</bdi>{r.lost_no_count > 0 ? <span className="muted"> (−{r.lost_no_count})</span> : null}</td>
                  <td><bdi dir="ltr">{r.rejected}</bdi>{r.lost_rejected > 0 ? <span className="muted"> (−{r.lost_rejected})</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>{t(lang, 'scores_figures')}</h2>
        </>
      ) : null}
      {shownScorecard !== null && shownScorecard.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'bor_branch')}</th>
              <th>{t(lang, 'score_days_closed')}</th>
              <th>{t(lang, 'score_closing_counts')}</th>
              {SCORE_MONEY.map((k) => <th key={k}>{t(lang, SCORE_KEY[k], { currency: currencyOf(shownScorecard) })}</th>)}
              <th>{t(lang, 'score_unpriced_items')}</th>
            </tr>
          </thead>
          <tbody>
            {shownScorecard.map((r) => (
              <tr key={r.branch_id}>
                <td>
                  <bdi dir="ltr">{r.code}</bdi> — {localName(lang, r)}
                  {r.status === 'closed' ? <span className="muted"> ({t(lang, 'score_closed_branch')})</span> : null}
                </td>
                <td>{r.days_closed}</td>
                <td>{r.closing_counts}</td>
                {SCORE_MONEY.map((k) => <td key={k} className="code"><bdi dir="ltr">{formatMinor(lang, r[k], r.currency)}</bdi></td>)}
                <td>{r.unpriced_items > 0 ? <strong>{r.unpriced_items}</strong> : r.unpriced_items}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th>{t(lang, 'bor_total')}</th>
              <th>{shownScorecard.reduce((n, r) => n + r.days_closed, 0)}</th>
              <th>{shownScorecard.reduce((n, r) => n + r.closing_counts, 0)}</th>
              {SCORE_MONEY.map((k) => (
                <th key={k} className="code">
                  <bdi dir="ltr">{formatTotal(lang, scoreTotal(shownScorecard, k), currencyOf(shownScorecard))}</bdi>
                </th>
              ))}
              <th>{unpricedItems(shownScorecard)}</th>
            </tr>
          </tfoot>
        </table>
      ) : null}
    </section>
  );
}
