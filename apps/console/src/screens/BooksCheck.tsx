import { useEffect, useState } from 'react';
import type { BooksCheckRow, Failure } from '../api.ts';
import { monthOf } from '../branch-order-reports.ts';
import { BOOKS_CHECKS, CHECK_PAGE, checkKey, checkState, defaultMonth, monthFirst, openChecks, type BooksCheckKey } from '../books-check.ts';
import type { Ctx } from '../context.ts';
import { t, type Key } from '../i18n.ts';
import { journalRights } from '../journals.ts';
import { formatMinor } from '../transfer-prices.ts';
import { FailureNotice, Field, Loading, Notice } from './ui.tsx';

/**
 * The books check (0329, ADR-0330), the Spicy Meal ERP's Books Check: what is still open in the
 * records the books are built from, read before a month is closed. Organisation-wide, on read on
 * the books; read when the page opens or the month changes, never on a timer. It writes nothing.
 */
export function BooksCheck({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = journalRights(ctx.facilityId, ctx.viewer);
  // His page opens on last month, Riyadh's, read once when the page opens.
  const [month, setMonth] = useState(() => defaultMonth(monthOf(new Date())));
  const [rows, setRows] = useState<readonly BooksCheckRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [reload, setReload] = useState(0);
  const first = monthFirst(month);

  useEffect(() => {
    if (!rights.reads || first === null) return;
    let live = true;
    setRows(null);
    void api.booksCheck(first).then((a) => {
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
  }, [api, onFailure, rights.reads, first, reload]);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  const known = rows?.filter((r) => (BOOKS_CHECKS as readonly string[]).includes(r.check_key)) ?? null;
  const closed = known?.find((r) => r.check_key === 'closed')?.ok === true;
  const open = known === null ? 0 : openChecks(known);

  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'bc_title')}</h1>
        <div className="actions">
          <button type="button" onClick={() => setReload((n) => n + 1)}>{t(lang, 'bc_read_again')}</button>
          <a className={`button${open === 0 && !closed ? ' primary' : ''}`} href="#month_end">{t(lang, 'month_end')}</a>
        </div>
      </header>
      <p className="muted">{t(lang, 'bc_hint')}</p>
      <Field label={t(lang, 'bc_month')}>
        <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
      </Field>
      {first === null ? <Notice tone="error" text={t(lang, 'bc_month_problem')} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {known === null ? (failure || first === null ? null : <Loading lang={lang} />) : (
        <>
          {closed ? <Notice tone="info" text={t(lang, 'bc_closed_note')} />
            : open === 0 ? <Notice tone="ok" text={t(lang, 'bc_all_clear')} />
            : <Notice tone="info" text={t(lang, 'bc_open_count', { count: String(open) })} />}
          <table className="table">
            <thead>
              <tr>
                <th><span className="visually-hidden">{t(lang, 'bc_state')}</span></th>
                <th>{t(lang, 'bc_check')}</th><th className="num">{t(lang, 'bc_figure')}</th>
                <th><span className="visually-hidden">{t(lang, 'coa_actions')}</span></th>
              </tr>
            </thead>
            <tbody>
              {known.filter((r) => r.check_key !== 'closed').map((r) => {
                const state = checkState(r);
                return (
                  <tr key={r.check_key}>
                    <td><span className={state === 'open' ? 'pill negative' : 'pill'}>{t(lang, `bc_state_${state}` as Key)}</span></td>
                    <td>
                      {t(lang, checkKey(r) as Key, { count: String(r.item_count ?? 0) })}
                      {r.check_key === 'vat' && r.due_on !== null && !r.ok
                        ? <div className="muted">{t(lang, 'bc_vat_due', { day: r.due_on })}</div> : null}
                    </td>
                    <td className="num">
                      {r.amount_minor !== null && r.amount_minor !== 0
                        ? <bdi dir="ltr">{formatMinor(lang, r.amount_minor)}</bdi>
                        : r.item_count !== null && r.item_count > 0 ? <bdi dir="ltr">{r.item_count}</bdi> : null}
                    </td>
                    <td className="row-actions"><a href={`#${CHECK_PAGE[r.check_key as BooksCheckKey]}`}>{t(lang, 'bc_open_page')}</a></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="muted">{t(lang, 'bc_footer')}</p>
        </>
      )}
    </section>
  );
}
