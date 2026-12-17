import { useEffect, useState } from 'react';
import type { Answer, BooksCheckRow, Failure, GlAccountRow, GlJournalRow, MonthResultRow, PettyCashTopUp, TrialBalanceRow } from '../api.ts';
import { openChecks } from '../books-check.ts';
import { cashAccounts, dashboardBalances, dashboardPeriods, monthResults, topCosts, type MonthResult } from '../books-dashboard.ts';
import { barShares } from '../chart.ts';
import { ledgerRights } from '../chart-of-accounts.ts';
import { riyadhToday } from '../costing.ts';
import type { Ctx } from '../context.ts';
import { localName, t, type Key } from '../i18n.ts';
import { changePercent } from '../statements.ts';
import { formatMinor } from '../transfer-prices.ts';
import { FailureNotice, Loading, Notice } from './ui.tsx';

const money = (lang: Ctx['lang'], v: bigint) => <bdi dir="ltr">{formatMinor(lang, Number(v))}</bdi>;

/** One read, asked when the page opens or is read again, never on a timer. */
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

/**
 * The books dashboard (0332, ADR-0333), the Spicy Meal ERP's finance dashboard: the balances that
 * matter today, this month against last, twelve months of results, the month's biggest costs, the
 * cash accounts and what is waiting. Organisation-wide, on read on the books; read when the page
 * opens or "Read again" is pressed, never on a timer. It writes nothing.
 */
export function BooksDashboard({ ctx }: { ctx: Ctx }) {
  const { api, lang } = ctx;
  const rights = ledgerRights(ctx.facilityId, ctx.viewer);
  // Riyadh's today, read when the page opens and again on "Read again".
  const [reload, setReload] = useState(0);
  const [today, setToday] = useState(() => riyadhToday(new Date()));
  const p = dashboardPeriods(today);
  const k = `${today}/${reload}`;
  const accounts = useRead<readonly GlAccountRow[]>(ctx, () => api.glAccounts(), k);
  const tb = useRead<readonly TrialBalanceRow[]>(ctx, () => api.glTrialBalance(p.month.from, p.month.to), k);
  const months = useRead<readonly MonthResultRow[]>(ctx, () => api.glMonthResults(p.trend.from, p.trend.to), k);
  const check = useRead<readonly BooksCheckRow[]>(ctx, () => api.booksCheck(p.lastMonth), k);
  const journals = useRead<readonly GlJournalRow[]>(ctx, () => api.glJournals('written'), k);
  // Top-ups are payables' own right: where it is not held, the line is left out, never shown as nought.
  const topUps = useRead<readonly PettyCashTopUp[]>(ctx, () => api.pettyCashTopUps(), k);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  const failure = accounts.failure ?? tb.failure ?? months.failure;
  const trend = months.value === null ? null : monthResults(months.value);
  const now = trend?.at(-1) ?? null;
  const before = trend !== null && trend.length > 1 ? trend[trend.length - 2]! : null;

  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'nav_books_dashboard')}</h1>
        <div className="actions">
          <button type="button" onClick={() => { setToday(riyadhToday(new Date())); setReload((n) => n + 1); }}>{t(lang, 'bc_read_again')}</button>
        </div>
      </header>
      <p className="muted">{t(lang, 'bd_hint', { day: today })}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}

      {tb.value === null || accounts.value === null ? (failure ? null : <Loading lang={lang} />) : (
        <Balances lang={lang} rows={tb.value} accounts={accounts.value} />
      )}

      <h2>{t(lang, 'bd_waiting')}</h2>
      <ul className="home-cards">
        {journals.value !== null ? (
          <Waiting title={t(lang, 'bd_journals_waiting')} count={journals.value.length} href="#journals" />
        ) : null}
        {topUps.value !== null ? (
          <Waiting title={t(lang, 'bd_top_ups_waiting')} count={topUps.value.filter((u) => u.state === 'requested').length} href="#petty_cash" />
        ) : null}
        {check.value !== null ? (
          <Waiting title={t(lang, 'bd_check', { month: p.lastMonth.slice(0, 7) })}
            count={check.value.some((r) => r.check_key === 'closed' && r.ok) ? 0 : openChecks(check.value)} href="#books_check"
            note={check.value.some((r) => r.check_key === 'closed' && r.ok) ? t(lang, 'bd_check_closed') : undefined} />
        ) : null}
      </ul>

      {trend === null || now === null ? (months.failure ? null : <Loading lang={lang} />) : (
        <>
          <h2>{t(lang, 'bd_this_month')}</h2>
          <MonthAgainst lang={lang} now={now} before={before} />
          <h2>{t(lang, 'bd_trend')}</h2>
          <Trend lang={lang} trend={trend} />
        </>
      )}

      {tb.value === null ? null : <CostsAndCash lang={lang} rows={tb.value} />}
      <p className="muted">{t(lang, 'bd_footer')}</p>
    </section>
  );
}

function Waiting({ title, count, href, note }: { title: string; count: number; href: string; note?: string | undefined }) {
  return (
    <li>
      <a className={count > 0 ? 'home-card attention' : 'home-card'} href={href}>
        <h2>{title}</h2>
        <span className="home-count"><bdi dir="ltr">{count}</bdi></span>
        {note ? <span className="muted">{note}</span> : null}
      </a>
    </li>
  );
}

function Balances({ lang, rows, accounts }: { lang: Ctx['lang']; rows: readonly TrialBalanceRow[]; accounts: readonly GlAccountRow[] }) {
  const b = dashboardBalances(rows, accounts);
  const cards: readonly [Key, bigint, string][] = [
    ['bd_cash', b.cash, '#general_ledger'],
    ['bd_clearing', b.clearing, '#bank_reconciliation'],
    ['bd_receivables', b.receivables, '#customers'],
    ['bd_payables', b.payables, '#financial_statements'],
    ['bd_vat', b.vat, '#vat_return'],
    ['bd_stock', b.stock, '#general_ledger'],
    ['bd_fixed_assets', b.fixedAssets, '#fixed_assets'],
    ['bd_equity', b.equity, '#financial_statements'],
  ];
  return (
    <ul className="home-cards">
      {cards.map(([key, v, href]) => (
        <li key={key}>
          <a className="home-card" href={href}>
            <h2>{t(lang, key)}</h2>
            <span className={v < 0n ? 'home-value negative' : 'home-value'}>{money(lang, v)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function MonthAgainst({ lang, now, before }: { lang: Ctx['lang']; now: MonthResult; before: MonthResult | null }) {
  const rows: readonly [Key, keyof MonthResult][] = [
    ['bd_sales', 'sales'], ['bd_other_income', 'otherIncome'], ['bd_cost', 'cost'], ['bd_expenses', 'expenses'], ['bd_profit', 'profit'],
  ];
  return (
    <table className="table statement">
      <thead>
        <tr>
          <th><span className="visually-hidden">{t(lang, 'bd_figure')}</span></th>
          <th><bdi dir="ltr">{now.month}</bdi></th>
          {before ? <><th><bdi dir="ltr">{before.month}</bdi></th><th>{t(lang, 'fs_change')}</th></> : null}
        </tr>
      </thead>
      <tbody>
        {rows.map(([key, f]) => {
          const a = now[f] as bigint;
          const b = before === null ? null : before[f] as bigint;
          const change = b === null ? null : changePercent(a, b);
          return (
            <tr key={key}>
              <th scope="row">{t(lang, key)}</th>
              <td className={f === 'profit' && a < 0n ? 'negative' : undefined}>{money(lang, a)}</td>
              {b === null ? null : (
                <>
                  <td>{money(lang, b)}</td>
                  <td>{change === null ? '—' : <bdi dir="ltr">{`${change > 0n ? '+' : ''}${change}%`}</bdi>}</td>
                </>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Trend({ lang, trend }: { lang: Ctx['lang']; trend: readonly MonthResult[] }) {
  const shares = barShares(trend.map((m) => m.sales));
  return (
    <section className="bar-chart" aria-labelledby="bd-trend-chart">
      <h3 id="bd-trend-chart">{t(lang, 'bd_trend_sales')}</h3>
      <ol className="bars" aria-hidden="true">
        {trend.map((m, i) => (
          <li key={m.month} title={`${m.month}: ${formatMinor(lang, Number(m.sales))}`}>
            <span className="bar-name"><bdi dir="ltr">{m.month}</bdi></span>
            <span className="bar-track"><span className="bar" style={{ inlineSize: `${shares[i]}%` }} /></span>
            <span className="bar-figure">{money(lang, m.sales)}</span>
          </li>
        ))}
      </ol>
      <table className="table">
        <thead>
          <tr>
            <th>{t(lang, 'bd_month')}</th><th>{t(lang, 'bd_sales')}</th><th>{t(lang, 'bd_other_income')}</th>
            <th>{t(lang, 'bd_cost')}</th><th>{t(lang, 'bd_expenses')}</th><th>{t(lang, 'bd_profit')}</th>
          </tr>
        </thead>
        <tbody>
          {trend.map((m) => (
            <tr key={m.month}>
              <th scope="row"><bdi dir="ltr">{m.month}</bdi></th>
              <td>{money(lang, m.sales)}</td><td>{money(lang, m.otherIncome)}</td>
              <td>{money(lang, m.cost)}</td><td>{money(lang, m.expenses)}</td>
              <td className={m.profit < 0n ? 'negative' : undefined}><strong>{money(lang, m.profit)}</strong></td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function CostsAndCash({ lang, rows }: { lang: Ctx['lang']; rows: readonly TrialBalanceRow[] }) {
  const costs = topCosts(rows);
  const cash = cashAccounts(rows);
  return (
    <>
      <h2>{t(lang, 'bd_top_costs')}</h2>
      {costs.length === 0 ? <Notice tone="info" text={t(lang, 'bd_no_costs')} /> : (
        <table className="table">
          <thead><tr><th>{t(lang, 'coa_code')}</th><th>{t(lang, 'bd_account')}</th><th>{t(lang, 'bd_this_month_amount')}</th></tr></thead>
          <tbody>
            {costs.map((c) => (
              <tr key={c.row.gl_account_id}>
                <td><bdi dir="ltr">{c.row.code}</bdi></td>
                <td><a href="#general_ledger"><bdi>{localName(lang, c.row)}</bdi></a></td>
                <td>{money(lang, c.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h2>{t(lang, 'bd_cash_accounts')}</h2>
      {cash.length === 0 ? <Notice tone="info" text={t(lang, 'bd_no_cash')} /> : (
        <table className="table">
          <thead><tr><th>{t(lang, 'coa_code')}</th><th>{t(lang, 'bd_account')}</th><th>{t(lang, 'bd_balance')}</th></tr></thead>
          <tbody>
            {cash.map((r) => (
              <tr key={r.gl_account_id}>
                <td><bdi dir="ltr">{r.code}</bdi></td>
                <td><a href="#general_ledger"><bdi>{localName(lang, r)}</bdi></a></td>
                <td className={r.closing_minor < 0 ? 'negative' : undefined}>{money(lang, BigInt(r.closing_minor))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
