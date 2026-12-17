import { useEffect, useState } from 'react';
import type { Failure, GlAccountRow, TrialBalanceRow } from '../api.ts';
import { monthOf, monthPeriod, shiftMonth } from '../branch-order-reports.ts';
import { ledgerRights } from '../chart-of-accounts.ts';
import type { Ctx } from '../context.ts';
import { localName, t, type Key } from '../i18n.ts';
import { balanceSheet, profitAndLoss, statementPeriod, vatReturn, type StatementGroup } from '../statements.ts';
import { formatMinor } from '../transfer-prices.ts';
import { FailureNotice, Loading, Notice } from './ui.tsx';

const money = (lang: Ctx['lang'], v: bigint) => <bdi dir="ltr">{formatMinor(lang, Number(v))}</bdi>;

export type StatementView = 'pl' | 'bs' | 'vat';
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
  const [span, setSpan] = useState<Span>(first === 'vat' ? 'quarter' : 'month');
  const [rows, setRows] = useState<readonly TrialBalanceRow[] | null>(null);
  const [accounts, setAccounts] = useState<readonly GlAccountRow[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  // The balance sheet is at the month's end; the others cover the span chosen.
  const period = statementPeriod(month, view === 'bs' ? 'month' : span);

  useEffect(() => {
    if (!rights.reads) return;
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
  }, [api, onFailure, rights.reads, period.from, period.to]);

  useEffect(() => {
    if (!rights.reads || view !== 'vat') return;
    let live = true;
    void api.glAccounts().then((a) => { if (live && a.ok) setAccounts(a.value); });
    return () => {
      live = false;
    };
  }, [api, rights.reads, view]);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  function chooseMonth(raw: string) {
    setPicked(raw);
    if (monthPeriod(raw).ok) setMonth(raw);
  }

  const spans: readonly Span[] = view === 'vat' ? ['month', 'quarter'] : view === 'pl' ? ['month', 'quarter', 'year'] : [];

  return (
    <section>
      <header className="page-header"><h1>{t(lang, view === 'vat' ? 'fs_vat_title' : 'fs_title')}</h1></header>
      <p className="muted">{t(lang, view === 'vat' ? 'fs_vat_hint' : 'fs_hint')}</p>
      {view !== 'vat' ? (
        <div className="actions" role="group" aria-label={t(lang, 'fs_title')}>
          {(['pl', 'bs'] as const).map((v) => (
            <button key={v} type="button" className={view === v ? 'primary' : undefined} aria-pressed={view === v}
              onClick={() => setView(v)}>{t(lang, `fs_view_${v}`)}</button>
          ))}
        </div>
      ) : null}
      <p className="actions">
        <button type="button" onClick={() => chooseMonth(shiftMonth(month, -1))}>{t(lang, 'bor_prev_month')}</button>
        <input type="month" aria-label={t(lang, 'bor_month')} value={picked} onChange={(e) => chooseMonth(e.target.value)} dir="ltr" />
        <button type="button" onClick={() => chooseMonth(shiftMonth(month, 1))}>{t(lang, 'bor_next_month')}</button>
        {spans.length > 0 ? (
          <select aria-label={t(lang, 'fs_span')} value={span} onChange={(e) => setSpan(e.target.value as Span)}>
            {spans.map((s) => <option key={s} value={s}>{t(lang, `fs_span_${s}`)}</option>)}
          </select>
        ) : null}
        <span className="muted">
          {view === 'bs'
            ? t(lang, 'fs_as_at', { day: shiftDay(period.to) })
            : t(lang, 'fs_from_to', { from: period.from, to: shiftDay(period.to) })}
        </span>
      </p>
      {!monthPeriod(picked).ok ? <Notice tone="error" text={t(lang, 'bor_problem_month')} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : view === 'pl' ? <PL lang={lang} rows={rows} />
        : view === 'bs' ? <BS lang={lang} rows={rows} /> : <VAT lang={lang} rows={rows} accounts={accounts} />}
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

function VAT({ lang, rows, accounts }: { lang: Ctx['lang']; rows: readonly TrialBalanceRow[]; accounts: readonly GlAccountRow[] }) {
  if (accounts.length === 0) return <Loading lang={lang} />;
  const v = vatReturn(rows, accounts);
  return (
    <table className="table statement">
      <tbody>
        <tr><th colSpan={2}>{t(lang, 'fs_vat_sales')}</th><td>{money(lang, v.sales)}</td></tr>
        <tr><th colSpan={2}>{t(lang, 'fs_vat_output')}</th><td>{money(lang, v.output)}</td></tr>
        <tr><th colSpan={2}>{t(lang, 'fs_vat_input')}</th><td>{money(lang, v.input)}</td></tr>
        <Total lang={lang} label={v.net >= 0n ? 'fs_vat_due' : 'fs_vat_refund'} v={v.net >= 0n ? v.net : -v.net} />
      </tbody>
    </table>
  );
}
