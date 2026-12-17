import { useEffect, useState } from 'react';
import type { Failure, GlLineRow, TrialBalanceRow } from '../api.ts';
import { monthOf, monthPeriod, shiftMonth } from '../branch-order-reports.ts';
import { ledgerRights } from '../chart-of-accounts.ts';
import type { Ctx } from '../context.ts';
import { aboutKeys, balances, runningLines, trialByType, trialTotals } from '../general-ledger.ts';
import { localName, t, type Key } from '../i18n.ts';
import { formatMinor } from '../transfer-prices.ts';
import { FailureNotice, Loading, Notice } from './ui.tsx';

const money = (lang: Ctx['lang'], v: number | bigint) => <bdi dir="ltr">{formatMinor(lang, Number(v))}</bdi>;

/** One account's lines in the period, with the balance after each (0314's erp.gl_account_lines()). */
function AccountLines({ ctx, row, from, to, onClose }: {
  ctx: Ctx; row: TrialBalanceRow; from: string; to: string; onClose: () => void;
}) {
  const { api, lang, onFailure } = ctx;
  const [lines, setLines] = useState<readonly GlLineRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  useEffect(() => {
    let live = true;
    setLines(null);
    void api.glAccountLines(row.gl_account_id, from, to).then((a) => {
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
  }, [api, onFailure, row.gl_account_id, from, to]);

  return (
    <section className="gl-lines">
      <header className="page-header">
        <h2><bdi dir="ltr">{row.code}</bdi> · <bdi>{localName(lang, row)}</bdi></h2>
        <button type="button" onClick={onClose}>{t(lang, 'gl_close')}</button>
      </header>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {lines === null ? (failure ? null : <Loading lang={lang} />) : lines.length === 0 ? <p className="muted">{t(lang, 'gl_no_lines')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'gl_date')}</th><th>{t(lang, 'gl_about')}</th><th>{t(lang, 'gl_where')}</th>
              <th>{t(lang, 'gl_debit')}</th><th>{t(lang, 'gl_credit')}</th><th>{t(lang, 'gl_balance')}</th>
            </tr>
          </thead>
          <tbody>
            <tr className="muted">
              <td colSpan={5}>{t(lang, 'gl_opening')}</td><td>{money(lang, row.opening_minor)}</td>
            </tr>
            {runningLines(row.opening_minor, lines).map((l) => {
              const about = aboutKeys(l);
              const what = about.key === null ? l.about
                : about.key === 'gl_about_reversal'
                  ? t(lang, 'gl_about_reversal', { what: about.reverses === null ? (l.reverses_kind ?? '') : t(lang, about.reverses as Key) })
                  : t(lang, about.key as Key);
              const where = [
                l.facility_code !== null ? localName(lang, { name_en: l.facility_en ?? '', name_ar: l.facility_ar ?? '' }) : null,
                l.branch_code !== null ? localName(lang, { name_en: l.branch_en ?? '', name_ar: l.branch_ar ?? '' }) : null,
                l.supplier_code !== null ? localName(lang, { name_en: l.supplier_en ?? '', name_ar: l.supplier_ar ?? '' }) : null,
                l.cost_centre_code !== null ? localName(lang, { name_en: l.cost_centre_en ?? '', name_ar: l.cost_centre_ar ?? '' }) : null,
              ].filter((x): x is string => x !== null);
              return (
                <tr key={`${l.entry_id}:${l.line_no}`}>
                  <td><bdi dir="ltr">{l.entry_date}</bdi></td>
                  <td>{what}</td>
                  <td>{where.map((w, i) => <span key={i}>{i > 0 ? ' · ' : ''}<bdi>{w}</bdi></span>)}</td>
                  <td>{l.amount_minor > 0 ? money(lang, l.amount_minor) : null}</td>
                  <td>{l.amount_minor < 0 ? money(lang, -l.amount_minor) : null}</td>
                  <td>{money(lang, l.after)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

/**
 * The general ledger (0314, ADR-0314), as the Spicy Meal ERP shows it: the trial balance for a
 * month, each account's opening, debits, credits and closing, and an account's lines on demand.
 * Organisation-wide; Riyadh's month, moved a month at a time; read when the page opens, never on
 * a timer. Reading it books every stock movement costed since the last read.
 */
export function GeneralLedger({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = ledgerRights(ctx.facilityId, ctx.viewer);
  // "This month" is Riyadh's, read once when the page opens, never the edge's clock.
  const [month, setMonth] = useState(() => monthOf(new Date()));
  const [picked, setPicked] = useState(month);
  const [rows, setRows] = useState<readonly TrialBalanceRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [showEmpty, setShowEmpty] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const period = monthPeriod(month);

  useEffect(() => {
    const p = monthPeriod(month);
    if (!rights.reads || !p.ok) return;
    let live = true;
    setRows(null);
    void api.glTrialBalance(p.period.from, p.period.to).then((a) => {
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
  }, [api, onFailure, rights.reads, month]);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  function chooseMonth(raw: string) {
    setPicked(raw);
    if (!monthPeriod(raw).ok) return;
    setOpen(null);
    setMonth(raw);
  }

  const totals = rows === null ? null : trialTotals(rows);
  const groups = rows === null ? [] : trialByType(rows, showEmpty);
  const openRow = rows?.find((r) => r.gl_account_id === open) ?? null;

  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'gl_title')}</h1></header>
      <p className="muted">{t(lang, 'gl_hint')}</p>
      <p className="actions">
        <button type="button" onClick={() => chooseMonth(shiftMonth(month, -1))}>{t(lang, 'bor_prev_month')}</button>
        <input type="month" aria-label={t(lang, 'bor_month')} value={picked} onChange={(e) => chooseMonth(e.target.value)} dir="ltr" />
        <button type="button" onClick={() => chooseMonth(shiftMonth(month, 1))}>{t(lang, 'bor_next_month')}</button>
        <label><input type="checkbox" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} /> {t(lang, 'gl_show_empty')}</label>
      </p>
      {!monthPeriod(picked).ok ? <Notice tone="error" text={t(lang, 'bor_problem_month')} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {totals !== null ? (
        <p>{balances(totals)
          ? <span className="pill">{t(lang, 'gl_balanced')}</span>
          : <Notice tone="error" text={t(lang, 'gl_not_balanced')} />}</p>
      ) : null}
      {openRow !== null && period.ok
        ? <AccountLines ctx={ctx} row={openRow} from={period.period.from} to={period.period.to} onClose={() => setOpen(null)} /> : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : groups.length === 0 ? <p className="muted">{t(lang, 'gl_nothing')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'coa_code')}</th><th>{t(lang, 'gl_account')}</th><th>{t(lang, 'gl_opening')}</th>
              <th>{t(lang, 'gl_debit')}</th><th>{t(lang, 'gl_credit')}</th><th>{t(lang, 'gl_closing')}</th>
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.type}>
              <tr className="group-row"><th colSpan={6}>{t(lang, `coa_type_${g.type}`)}</th></tr>
              {g.rows.map((r) => (
                <tr key={r.gl_account_id}>
                  <td><bdi dir="ltr">{r.code}</bdi></td>
                  <td>
                    <button type="button" className="link" onClick={() => setOpen(r.gl_account_id)}>
                      <bdi>{localName(lang, r)}</bdi>
                    </button>
                  </td>
                  <td>{money(lang, r.opening_minor)}</td>
                  <td>{money(lang, r.debit_minor)}</td>
                  <td>{money(lang, r.credit_minor)}</td>
                  <td>{money(lang, r.closing_minor)}</td>
                </tr>
              ))}
            </tbody>
          ))}
          {totals !== null ? (
            <tfoot>
              <tr>
                <th colSpan={2}>{t(lang, 'gl_total')}</th>
                <td>{money(lang, totals.opening)}</td><td>{money(lang, totals.debit)}</td>
                <td>{money(lang, totals.credit)}</td><td>{money(lang, totals.closing)}</td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      )}
    </section>
  );
}
