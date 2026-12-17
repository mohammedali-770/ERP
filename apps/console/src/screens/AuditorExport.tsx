import { useEffect, useState } from 'react';
import type { Failure, GlExportLineRow } from '../api.ts';
import { chartCsv, exportFileName, exportPeriod, exportTotals, linesCsv } from '../auditor-export.ts';
import { monthOf } from '../branch-order-reports.ts';
import { ledgerRights } from '../chart-of-accounts.ts';
import type { Ctx } from '../context.ts';
import { t } from '../i18n.ts';
import { formatMinor } from '../transfer-prices.ts';
import { download, FailureNotice, Loading, Notice } from './ui.tsx';

/**
 * The auditor export (the Spicy Meal merge plan, Phase F5c; ADR-0321): every line of the books for
 * the months chosen, and the chart, downloaded as CSV made in the browser. Organisation-wide, on
 * read on the books; Riyadh's month first; read when the months change, never on a timer.
 */
export function AuditorExport({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = ledgerRights(ctx.facilityId, ctx.viewer);
  const [first, setFirst] = useState(() => monthOf(new Date()));
  const [last, setLast] = useState(first);
  const [lines, setLines] = useState<readonly GlExportLineRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [chartBusy, setChartBusy] = useState(false);
  const period = exportPeriod(first, last);
  const from = period.ok ? period.from : null;
  const to = period.ok ? period.to : null;

  useEffect(() => {
    if (!rights.reads || from === null || to === null) return;
    let live = true;
    setLines(null);
    void api.glExportLines(from, to).then((a) => {
      if (!live) return;
      if (a.ok) {
        setLines(a.value);
        setFailure(null);
      } else if (!onFailure(a)) {
        setFailure(a);
      }
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, rights.reads, from, to]);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  async function downloadChart() {
    setChartBusy(true);
    const a = await api.glAccounts();
    setChartBusy(false);
    if (a.ok) download(exportFileName('chart', first, last), chartCsv(lang, a.value));
    else if (!onFailure(a)) setFailure(a);
  }

  const totals = lines === null ? null : exportTotals(lines);
  const money = (v: bigint) => <bdi dir="ltr">{formatMinor(lang, Number(v))}</bdi>;

  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'ax_title')}</h1></header>
      <p className="muted">{t(lang, 'ax_hint')}</p>
      <p className="actions">
        <label>{t(lang, 'ax_first_month')}{' '}
          <input type="month" value={first} onChange={(e) => setFirst(e.target.value)} dir="ltr" />
        </label>
        <label>{t(lang, 'ax_last_month')}{' '}
          <input type="month" value={last} onChange={(e) => setLast(e.target.value)} dir="ltr" />
        </label>
      </p>
      {!period.ok ? <Notice tone="error" text={t(lang, `ax_problem_${period.problem}`)} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {!period.ok ? null : totals === null ? (failure ? null : <Loading lang={lang} />) : (
        <>
          {totals.lines === 0 ? <Notice tone="info" text={t(lang, 'ax_none')} /> : (
            <>
              <p>
                {t(lang, 'ax_counts', { entries: totals.entries, lines: totals.lines })}
                {' · '}{t(lang, 'ax_debit_total')}{money(totals.debit)}
                {' · '}{t(lang, 'ax_credit_total')}{money(totals.credit)}
              </p>
              {totals.debit === totals.credit
                ? <p><span className="pill">{t(lang, 'ax_balanced')}</span></p>
                : <Notice tone="error" text={t(lang, 'ax_not_balanced')} />}
            </>
          )}
          <p className="actions">
            <button type="button" className="primary" disabled={totals.lines === 0}
              onClick={() => download(exportFileName('lines', first, last), linesCsv(lang, lines ?? []))}>
              {t(lang, 'ax_download_lines')}
            </button>
            <button type="button" disabled={chartBusy} onClick={() => void downloadChart()}>{t(lang, 'ax_download_chart')}</button>
          </p>
        </>
      )}
    </section>
  );
}
