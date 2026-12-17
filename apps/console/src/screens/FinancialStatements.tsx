import { Fragment, useEffect, useState, type ReactNode } from 'react';
import type { Answer, BranchResultRow, CashFlowRow, Failure, GlExportLineRow, SupplierBalanceRow, TrialBalanceRow } from '../api.ts';
import { aboutKeys } from '../general-ledger.ts';
import { monthOf, monthPeriod, shiftMonth } from '../branch-order-reports.ts';
import { ledgerRights } from '../chart-of-accounts.ts';
import type { Ctx } from '../context.ts';
import { localName, t, type Key } from '../i18n.ts';
import {
  balanceSheet, branchResults, cashFlowStatement, changePercent, compareGroup, comparePeriod, profitAndLoss, statementPeriod, supplierBalances,
  generalJournal, type BranchResult, type Compare, type StatementGroup,
} from '../statements.ts';
import { formatMinor } from '../transfer-prices.ts';
import { FailureNotice, Loading, Notice } from './ui.tsx';

const money = (lang: Ctx['lang'], v: bigint) => <bdi dir="ltr">{formatMinor(lang, Number(v))}</bdi>;

export type StatementView = 'pl' | 'bs' | 'cf' | 'br' | 'sb' | 'gj';
const VIEWS: readonly StatementView[] = ['pl', 'bs', 'cf', 'br', 'sb', 'gj'];
/** Read at the month's end rather than over a span. */
const asAt = (v: StatementView) => v === 'bs' || v === 'sb';
type Span = 'month' | 'year' | 'quarter';

function Group({ lang, g }: { lang: Ctx['lang']; g: StatementGroup }) {
  return (
    <>
      <tr className="group-row"><th colSpan={3}>{t(lang, `coa_group_${g.group}` as Key)}</th></tr>
      {g.lines.map((l) => (
        <tr key={l.row.gl_account_id}>
          <td><bdi dir="ltr">{l.row.code}</bdi></td><td><bdi>{localName(lang, l.row)}</bdi></td><td>{money(lang, l.amount)}</td>
        </tr>
      ))}
      <tr><th colSpan={2}>{t(lang, 'fs_total_of', { group: t(lang, `coa_group_${g.group}` as Key) })}</th><td>{money(lang, g.total)}</td></tr>
    </>
  );
}

const Total = ({ lang, label, v }: { lang: Ctx['lang']; label: Key; v: bigint }) =>
  <tr className="total-row"><th colSpan={2}>{t(lang, label)}</th><td><strong>{money(lang, v)}</strong></td></tr>;

/**
 * The financial statements and the VAT return (the Spicy Meal merge plan, Phase F4), drawn from
 * the trial balance (0314) as his ERP draws them from its ledger. Organisation-wide, on read on the
 * books; Riyadh's month, moved a month at a time; read when the page opens, never on a timer.
 */
export function FinancialStatements({ ctx, view: first }: { ctx: Ctx; view: StatementView }) {
  const { api, lang, onFailure } = ctx;
  const rights = ledgerRights(ctx.facilityId, ctx.viewer);
  const [view, setView] = useState<StatementView>(first);
  const [month, setMonth] = useState(() => monthOf(new Date()));
  const [picked, setPicked] = useState(month);
  const [span, setSpan] = useState<Span>('month');
  const [rows, setRows] = useState<readonly TrialBalanceRow[] | null>(null);
  const [compare, setCompare] = useState<Compare>('none');
  const [before, setBefore] = useState<readonly TrialBalanceRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  // The balance sheet is at the month's end; the others cover the span chosen.
  const period = statementPeriod(month, asAt(view) ? 'month' : span);
  const fromTrialBalance = view === 'pl' || view === 'bs';
  const earlier = view === 'pl' && compare !== 'none' ? comparePeriod(period, span, compare) : null;

  // The earlier period profit and loss is set beside (his compare: previous or last year).
  useEffect(() => {
    if (!rights.reads || earlier === null) return;
    let live = true;
    setBefore(null);
    void api.glTrialBalance(earlier.from, earlier.to).then((a) => {
      if (!live) return;
      if (a.ok) setBefore(a.value);
      else if (!onFailure(a)) setFailure(a);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, rights.reads, earlier?.from, earlier?.to]);

  useEffect(() => {
    if (!rights.reads || !fromTrialBalance) return;
    let live = true;
    setRows(null);
    void api.glTrialBalance(period.from, period.to).then((a) => {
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
  }, [api, onFailure, rights.reads, fromTrialBalance, period.from, period.to]);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  function chooseMonth(raw: string) {
    setPicked(raw);
    if (monthPeriod(raw).ok) setMonth(raw);
  }

  const spans: readonly Span[] = asAt(view) ? [] : ['month', 'quarter', 'year'];

  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'fs_title')}</h1></header>
      <p className="muted">{t(lang, 'fs_hint')}</p>
      <div className="actions" role="group" aria-label={t(lang, 'fs_title')}>
        {VIEWS.map((v) => (
          <button key={v} type="button" className={view === v ? 'primary' : undefined} aria-pressed={view === v}
            onClick={() => setView(v)}>{t(lang, `fs_view_${v}`)}</button>
        ))}
      </div>
      <p className="actions">
        <button type="button" onClick={() => chooseMonth(shiftMonth(month, -1))}>{t(lang, 'bor_prev_month')}</button>
        <input type="month" aria-label={t(lang, 'bor_month')} value={picked} onChange={(e) => chooseMonth(e.target.value)} dir="ltr" />
        <button type="button" onClick={() => chooseMonth(shiftMonth(month, 1))}>{t(lang, 'bor_next_month')}</button>
        {spans.length > 0 ? (
          <select aria-label={t(lang, 'fs_span')} value={span} onChange={(e) => setSpan(e.target.value as Span)}>
            {spans.map((s) => <option key={s} value={s}>{t(lang, `fs_span_${s}`)}</option>)}
          </select>
        ) : null}
        {view === 'pl' ? (
          <select aria-label={t(lang, 'fs_compare')} value={compare} onChange={(e) => setCompare(e.target.value as Compare)}>
            {(['none', 'previous', 'last_year'] as const).map((c) => <option key={c} value={c}>{t(lang, `fs_compare_${c}`)}</option>)}
          </select>
        ) : null}
        <span className="muted">
          {asAt(view)
            ? t(lang, 'fs_as_at', { day: shiftDay(period.to) })
            : t(lang, 'fs_from_to', { from: period.from, to: shiftDay(period.to) })}
        </span>
      </p>
      {!monthPeriod(picked).ok ? <Notice tone="error" text={t(lang, 'bor_problem_month')} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {view === 'cf' ? <CashFlow ctx={ctx} from={period.from} to={period.to} />
        : view === 'br' ? <Branches ctx={ctx} from={period.from} to={period.to} />
        : view === 'sb' ? <Suppliers ctx={ctx} on={shiftDay(period.to)} />
        : view === 'gj' ? <Journal ctx={ctx} from={period.from} to={period.to} />
        : rows === null ? (failure ? null : <Loading lang={lang} />)
        : view === 'pl' && earlier !== null ? (before === null ? (failure ? null : <Loading lang={lang} />)
          : <PLCompare lang={lang} rows={rows} before={before} earlier={{ from: earlier.from, to: shiftDay(earlier.to) }} />)
        : view === 'pl' ? <PL lang={lang} rows={rows} />
        : <BS lang={lang} rows={rows} />}
    </section>
  );
}

/** The day before a period's end: its last day, as people read it. */
function shiftDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function PL({ lang, rows }: { lang: Ctx['lang']; rows: readonly TrialBalanceRow[] }) {
  const p = profitAndLoss(rows);
  return (
    <table className="table statement">
      <tbody>
        <Group lang={lang} g={p.sales} />
        <Group lang={lang} g={p.costOfSales} />
        <Total lang={lang} label="fs_gross_profit" v={p.grossProfit} />
        <Group lang={lang} g={p.operating} />
        {p.depreciation.lines.length > 0 ? <Group lang={lang} g={p.depreciation} /> : null}
        {p.otherIncome.lines.length > 0 ? <Group lang={lang} g={p.otherIncome} /> : null}
        <Total lang={lang} label="fs_operating_profit" v={p.operatingProfit} />
        {p.finance.lines.length > 0 ? <Group lang={lang} g={p.finance} /> : null}
        <Total lang={lang} label="fs_profit_before_zakat" v={p.profitBeforeZakat} />
        {p.zakat.lines.length > 0 ? <Group lang={lang} g={p.zakat} /> : null}
        <Total lang={lang} label="fs_net_profit" v={p.netProfit} />
      </tbody>
    </table>
  );
}

function BS({ lang, rows }: { lang: Ctx['lang']; rows: readonly TrialBalanceRow[] }) {
  const b = balanceSheet(rows);
  return (
    <>
      {b.difference === 0n
        ? <p><span className="pill">{t(lang, 'fs_balanced')}</span></p>
        : <Notice tone="error" text={t(lang, 'fs_not_balanced', { amount: formatMinor(lang, Number(b.difference)) })} />}
      <table className="table statement">
        <tbody>
          <tr className="group-row"><th colSpan={3}>{t(lang, 'coa_type_asset')}</th></tr>
          {b.assets.map((g) => <Group key={g.group} lang={lang} g={g} />)}
          <Total lang={lang} label="fs_total_assets" v={b.totalAssets} />
          <tr className="group-row"><th colSpan={3}>{t(lang, 'coa_type_liability')}</th></tr>
          {b.liabilities.map((g) => <Group key={g.group} lang={lang} g={g} />)}
          <Total lang={lang} label="fs_total_liabilities" v={b.totalLiabilities} />
          <tr className="group-row"><th colSpan={3}>{t(lang, 'coa_type_equity')}</th></tr>
          {b.equity.map((g) => <Group key={g.group} lang={lang} g={g} />)}
          <tr><th colSpan={2}>{t(lang, 'fs_profit_to_date')}</th><td>{money(lang, b.profitToDate)}</td></tr>
          <Total lang={lang} label="fs_total_equity" v={b.totalEquity} />
          <Total lang={lang} label="fs_total_liabilities_equity" v={b.totalLiabilities + b.totalEquity} />
        </tbody>
      </table>
    </>
  );
}

/** One read for a statement, asked when its period changes, never on a timer. */
function useRead<T>(ctx: Ctx, read: () => Promise<Answer<T>>, key: string): { value: T | null; failure: Failure | null } {
  const { onFailure } = ctx;
  const [value, setValue] = useState<T | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  useEffect(() => {
    let live = true;
    setValue(null);
    void read().then((a) => {
      if (!live) return;
      if (a.ok) {
        setValue(a.value);
        setFailure(null);
      } else if (!onFailure(a)) {
        setFailure(a);
      }
    });
    return () => {
      live = false;
    };
    // read is rebuilt each render; key names what it reads, so a new key reads again
  }, [onFailure, key]);
  return { value, failure };
}

function CashFlow({ ctx, from, to }: { ctx: Ctx; from: string; to: string }) {
  const { lang } = ctx;
  const { value, failure } = useRead<readonly CashFlowRow[]>(ctx, () => ctx.api.glCashFlow(from, to), `${from}/${to}`);
  if (failure) return <FailureNotice lang={lang} failure={failure} />;
  if (value === null) return <Loading lang={lang} />;
  const c = cashFlowStatement(value);
  return (
    <>
      {c.unexplained === 0n ? null
        : <Notice tone="error" text={t(lang, 'cf_unexplained', { amount: formatMinor(lang, Number(c.unexplained)) })} />}
      <table className="table statement">
        <tbody>
          <tr><th colSpan={2}>{t(lang, 'cf_opening')}</th><td>{money(lang, c.opening)}</td></tr>
          {c.openingEntries !== 0n
            ? <tr><th colSpan={2}>{t(lang, 'cf_opening_entries')}</th><td>{money(lang, c.openingEntries)}</td></tr> : null}
          {c.sections.map((sec) => (
            <Fragment key={sec.section}>
              <tr className="group-row"><th colSpan={3}>{t(lang, `cf_section_${sec.section}` as Key)}</th></tr>
              {sec.lines.length === 0
                ? <tr><td colSpan={3} className="muted">{t(lang, 'cf_nothing')}</td></tr>
                : sec.lines.map((l) => (
                  <tr key={l.key}><td colSpan={2}>{t(lang, `cf_key_${l.key}` as Key)}</td><td>{money(lang, l.amount)}</td></tr>
                ))}
              <tr><th colSpan={2}>{t(lang, 'fs_total_of', { group: t(lang, `cf_section_${sec.section}` as Key) })}</th><td>{money(lang, sec.total)}</td></tr>
            </Fragment>
          ))}
          <Total lang={lang} label="cf_net" v={c.net} />
          <Total lang={lang} label="cf_closing" v={c.closing} />
        </tbody>
      </table>
    </>
  );
}

const pct = (lang: Ctx['lang'], tenths: bigint | null) => tenths === null ? '—'
  : <bdi dir="ltr">{`${tenths < 0n ? '-' : ''}${(tenths < 0n ? -tenths : tenths) / 10n}.${(tenths < 0n ? -tenths : tenths) % 10n}%`}</bdi>;

function BranchRow({ lang, r, label }: { lang: Ctx['lang']; r: BranchResult; label: ReactNode }) {
  return (
    <tr>
      <th scope="row">{label}</th>
      <td>{money(lang, r.sales)}</td>
      <td>{money(lang, r.foodCost)}</td>
      <td>{pct(lang, r.foodCostTenths)}</td>
      <td>{money(lang, BigInt(r.row.waste_minor))}</td>
      <td>{money(lang, BigInt(r.row.short_minor))}</td>
      <td>{money(lang, BigInt(r.row.maintenance_minor))}</td>
      <td>{money(lang, BigInt(r.row.depreciation_minor) + BigInt(r.row.other_minor))}</td>
      <td>{money(lang, r.otherIncome)}</td>
      <td className={r.result < 0n ? 'negative' : undefined}><strong>{money(lang, r.result)}</strong></td>
    </tr>
  );
}

function Branches({ ctx, from, to }: { ctx: Ctx; from: string; to: string }) {
  const { lang } = ctx;
  const { value, failure } = useRead<readonly BranchResultRow[]>(ctx, () => ctx.api.glBranchResults(from, to), `${from}/${to}`);
  if (failure) return <FailureNotice lang={lang} failure={failure} />;
  if (value === null) return <Loading lang={lang} />;
  if (value.length === 0) return <p className="muted">{t(lang, 'br_empty')}</p>;
  const { branches, total } = branchResults(value);
  const heads: readonly Key[] = ['br_branch', 'br_sales', 'br_food_cost', 'br_food_cost_pct', 'br_waste', 'br_short',
    'br_maintenance', 'br_other_costs', 'br_other_income', 'br_result'];
  return (
    <>
      <p className="muted">{t(lang, 'br_hint')}</p>
      <table className="table">
        <thead><tr>{heads.map((h) => <th key={h} scope="col">{t(lang, h)}</th>)}</tr></thead>
        <tbody>
          {branches.map((r) => (
            <BranchRow key={r.row.branch_id ?? 'none'} lang={lang} r={r}
              label={r.row.branch_id === null ? t(lang, 'br_no_branch')
                : <><bdi dir="ltr">{r.row.branch_code}</bdi> <bdi>{lang === 'ar' ? r.row.branch_ar : r.row.branch_en}</bdi></>} />
          ))}
        </tbody>
        <tfoot><BranchRow lang={lang} r={total} label={t(lang, 'br_total')} /></tfoot>
      </table>
    </>
  );
}

function Suppliers({ ctx, on }: { ctx: Ctx; on: string }) {
  const { lang } = ctx;
  const { value, failure } = useRead<readonly SupplierBalanceRow[]>(ctx, () => ctx.api.glSupplierBalances(on), on);
  if (failure) return <FailureNotice lang={lang} failure={failure} />;
  if (value === null) return <Loading lang={lang} />;
  const s = supplierBalances(value);
  const list = (title: Key, lines: typeof s.weOwe, total: bigint) => (
    <>
      <h2>{t(lang, title)}</h2>
      {lines.length === 0 ? <p className="muted">{t(lang, 'sbal_none')}</p> : (
        <table className="table">
          <thead><tr><th scope="col">{t(lang, 'sbal_supplier')}</th><th scope="col">{t(lang, 'sbal_amount')}</th></tr></thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.row.supplier_id}>
                <td><bdi dir="ltr">{l.row.supplier_code}</bdi> <bdi>{lang === 'ar' ? l.row.supplier_ar : l.row.supplier_en}</bdi></td>
                <td>{money(lang, l.amount)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><th scope="row">{t(lang, 'br_total')}</th><td><strong>{money(lang, total)}</strong></td></tr></tfoot>
        </table>
      )}
    </>
  );
  return (
    <>
      <p className="muted">{t(lang, 'sbal_hint')}</p>
      {list('sbal_we_owe', s.weOwe, s.totalWeOwe)}
      {list('sbal_they_owe', s.theyOwe, s.totalTheyOwe)}
    </>
  );
}

/** The general journal, his generalJournal(): every entry of the period, debits and credits side by side. */
function Journal({ ctx, from, to }: { ctx: Ctx; from: string; to: string }) {
  const { lang } = ctx;
  const { value, failure } = useRead<readonly GlExportLineRow[]>(ctx, () => ctx.api.glExportLines(from, to), `${from}/${to}`);
  if (failure) return <FailureNotice lang={lang} failure={failure} />;
  if (value === null) return <Loading lang={lang} />;
  const j = generalJournal(value);
  if (j.entries.length === 0) return <Notice tone="info" text={t(lang, 'gj_nothing')} />;
  return (
    <table className="table statement">
      <thead>
        <tr>
          <th scope="col">{t(lang, 'gl_date')}</th><th scope="col">{t(lang, 'coa_code')}</th><th scope="col">{t(lang, 'bd_account')}</th>
          <th scope="col">{t(lang, 'gj_debit')}</th><th scope="col">{t(lang, 'gj_credit')}</th>
        </tr>
      </thead>
      <tbody>
        {j.entries.map((e) => {
          const about = aboutKeys(e.first);
          const what = about.key === null ? e.first.about
            : about.key === 'gl_about_reversal'
              ? t(lang, 'gl_about_reversal', { what: about.reverses === null ? (e.first.reverses_kind ?? '') : t(lang, about.reverses as Key) })
              : t(lang, about.key as Key);
          return (
            <Fragment key={e.first.entry_id}>
              <tr className="group-row">
                <th scope="rowgroup"><bdi dir="ltr">{e.first.entry_date}</bdi></th>
                <th colSpan={4}>
                  <bdi dir="ltr">#{e.first.entry_seq}</bdi> · {what}
                  {e.first.reference ? <> · <bdi dir="ltr">{e.first.reference}</bdi></> : null}
                </th>
              </tr>
              {e.lines.map((l) => (
                <tr key={l.row.line_no}>
                  <td />
                  <td><bdi dir="ltr">{l.row.account_code}</bdi></td>
                  <td><bdi>{lang === 'ar' ? l.row.account_ar : l.row.account_en}</bdi>
                    {l.row.branch_code ?? l.row.supplier_code ?? l.row.facility_code
                      ? <span className="muted"> · <bdi dir="ltr">{l.row.branch_code ?? l.row.supplier_code ?? l.row.facility_code}</bdi></span> : null}</td>
                  <td>{l.debit === 0n ? null : money(lang, l.debit)}</td>
                  <td>{l.credit === 0n ? null : money(lang, l.credit)}</td>
                </tr>
              ))}
            </Fragment>
          );
        })}
        <tr className="total-row">
          <th colSpan={3}>{t(lang, 'gj_total', { count: String(j.entries.length) })}</th>
          <td><strong>{money(lang, j.debit)}</strong></td><td><strong>{money(lang, j.credit)}</strong></td>
        </tr>
      </tbody>
    </table>
  );
}

const changeCell = (lang: Ctx['lang'], now: bigint, before: bigint) => {
  const p = changePercent(now, before);
  return <td>{p === null ? '—' : <bdi dir="ltr">{`${p > 0n ? '+' : ''}${p}%`}</bdi>}</td>;
};

function CompareGroup({ lang, now, before }: { lang: Ctx['lang']; now: StatementGroup; before: StatementGroup }) {
  const lines = compareGroup(now, before);
  if (lines.length === 0) return null;
  const name = t(lang, `coa_group_${now.group}` as Key);
  return (
    <>
      <tr className="group-row"><th colSpan={5}>{name}</th></tr>
      {lines.map((l) => (
        <tr key={l.row.gl_account_id}>
          <td><bdi dir="ltr">{l.row.code}</bdi></td><td><bdi>{localName(lang, l.row)}</bdi></td>
          <td>{money(lang, l.now)}</td><td>{money(lang, l.before)}</td>{changeCell(lang, l.now, l.before)}
        </tr>
      ))}
      <tr><th colSpan={2}>{t(lang, 'fs_total_of', { group: name })}</th><td>{money(lang, now.total)}</td><td>{money(lang, before.total)}</td>
        {changeCell(lang, now.total, before.total)}</tr>
    </>
  );
}

const CompareTotal = ({ lang, label, now, before }: { lang: Ctx['lang']; label: Key; now: bigint; before: bigint }) => (
  <tr className="total-row"><th colSpan={2}>{t(lang, label)}</th><td><strong>{money(lang, now)}</strong></td>
    <td><strong>{money(lang, before)}</strong></td>{changeCell(lang, now, before)}</tr>
);

/** Profit and loss beside an earlier period, as his profitLoss() compare draws it. */
function PLCompare({ lang, rows, before, earlier }: {
  lang: Ctx['lang']; rows: readonly TrialBalanceRow[]; before: readonly TrialBalanceRow[]; earlier: { from: string; to: string };
}) {
  const p = profitAndLoss(rows);
  const q = profitAndLoss(before);
  return (
    <table className="table statement">
      <thead>
        <tr><th colSpan={2} /><th scope="col">{t(lang, 'fs_this_period')}</th>
          <th scope="col">{t(lang, 'fs_from_to', earlier)}</th><th scope="col">{t(lang, 'fs_change')}</th></tr>
      </thead>
      <tbody>
        <CompareGroup lang={lang} now={p.sales} before={q.sales} />
        <CompareGroup lang={lang} now={p.costOfSales} before={q.costOfSales} />
        <CompareTotal lang={lang} label="fs_gross_profit" now={p.grossProfit} before={q.grossProfit} />
        <CompareGroup lang={lang} now={p.operating} before={q.operating} />
        <CompareGroup lang={lang} now={p.depreciation} before={q.depreciation} />
        <CompareGroup lang={lang} now={p.otherIncome} before={q.otherIncome} />
        <CompareTotal lang={lang} label="fs_operating_profit" now={p.operatingProfit} before={q.operatingProfit} />
        <CompareGroup lang={lang} now={p.finance} before={q.finance} />
        <CompareTotal lang={lang} label="fs_profit_before_zakat" now={p.profitBeforeZakat} before={q.profitBeforeZakat} />
        <CompareGroup lang={lang} now={p.zakat} before={q.zakat} />
        <CompareTotal lang={lang} label="fs_net_profit" now={p.netProfit} before={q.netProfit} />
      </tbody>
    </table>
  );
}
