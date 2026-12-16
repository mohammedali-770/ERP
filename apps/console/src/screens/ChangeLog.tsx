import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ChangeLogRow, Failure } from '../api.ts';
import { monthOf, monthPeriod, shiftMonth, type Period } from '../branch-order-reports.ts';
import {
  CHANGE_LOG_PAGE, cursorAfter, kindKey, mergePages, recordHref, SOURCE_KEY, type ChangeLogSource,
} from '../change-log.ts';
import type { Ctx } from '../context.ts';
import { shortId } from '../format.ts';
import { label, localName, t } from '../i18n.ts';
import { formatRiyadh } from '../transfer-prices.ts';
import { FailureNotice, Loading, Notice } from './ui.tsx';

interface Asked {
  readonly period: Period;
  readonly source: ChangeLogSource | '';
  readonly search: string;
  readonly mine: boolean;
}

/**
 * The change log (Phase 1, gap 16; ADR-0045): every recorded decision the person may already
 * read where they work, newest first, over a month, searchable. Read only, and no right of its
 * own: `sources` are the ones whose pages this person is shown here, and 0037 asks each with
 * that page's own gates.
 */
export function ChangeLog({ ctx, sources }: { ctx: Ctx; sources: readonly ChangeLogSource[] }) {
  const { api, lang, data, facilityId } = ctx;
  // "This month" is Riyadh's, read once when the page opens, as the reports' (ADR-0035 R1).
  const [month, setMonth] = useState(() => monthOf(new Date()));
  const [source, setSource] = useState<ChangeLogSource | ''>('');
  const [search, setSearch] = useState('');
  const [mine, setMine] = useState(false);
  const first = monthPeriod(month);
  const [asked, setAsked] = useState<Asked | null>(
    first.ok ? { period: first.period, source: '', search: '', mine: false } : null);
  const [monthProblem, setMonthProblem] = useState(false);

  const [rows, setRows] = useState<readonly ChangeLogRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  // Only the newest load may draw, as on the other lists.
  const seq = useRef(0);

  async function load(q: Asked, after: ChangeLogRow[] | null): Promise<void> {
    const mineSeq = after === null ? ++seq.current : seq.current;
    const asking = q.source === '' ? sources : sources.filter((s) => s === q.source);
    const before = after === null ? null : cursorAfter(after);
    const answers = await Promise.all(asking.map((s) => api.changeLog({
      facilityId, source: s, from: q.period.from, to: q.period.to,
      search: q.search.trim() === '' ? null : q.search.trim(), mineOnly: q.mine, before, limit: CHANGE_LOG_PAGE,
    })));
    if (mineSeq !== seq.current) return;
    const refused = answers.find((a) => !a.ok);
    if (refused !== undefined && !refused.ok) {
      if (!ctx.onFailure(refused)) setFailure(refused);
      return;
    }
    const page = mergePages(answers.map((a) => (a.ok ? a.value : [])), CHANGE_LOG_PAGE);
    setRows(after === null ? page.rows : [...after, ...page.rows]);
    setMore(page.more);
  }

  useEffect(() => {
    setRows(null);
    setMore(false);
    setFailure(null);
    if (asked === null || sources.length === 0) return;
    void load(asked, null);
    return () => {
      seq.current++;
    };
  }, [api, facilityId, asked, sources.join(',')]);

  function chooseMonth(next: string) {
    setMonth(next);
    const p = monthPeriod(next);
    setMonthProblem(!p.ok);
    if (p.ok) setAsked({ period: p.period, source, search, mine });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const p = monthPeriod(month);
    setMonthProblem(!p.ok);
    if (p.ok) setAsked({ period: p.period, source, search, mine });
  }

  async function older() {
    if (asked === null || rows === null) return;
    setLoadingMore(true);
    try {
      await load(asked, [...rows]);
    } finally {
      setLoadingMore(false);
    }
  }

  const person = (id: string) => (id === data.person.person_id
    ? (localName(lang, { name_en: data.person.full_name_en, name_ar: data.person.full_name_ar }) || shortId(id))
    : shortId(id));

  if (sources.length === 0) {
    return (
      <section>
        <header className="page-header"><h1>{t(lang, 'change_log')}</h1></header>
        <Notice tone="info" text={t(lang, 'cl_nothing_here')} />
      </section>
    );
  }

  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'change_log')}</h1></header>
      <p className="muted">{t(lang, 'cl_hint')} {facilityId !== null ? t(lang, 'cl_where_hint') : null}</p>

      <div className="filters">
        <button type="button" onClick={() => chooseMonth(shiftMonth(month, -1))} disabled={monthProblem}>
          {t(lang, 'bor_prev_month')}
        </button>
        <input type="month" aria-label={t(lang, 'bor_month')} value={month} onChange={(e) => chooseMonth(e.target.value)} dir="ltr" />
        <button type="button" onClick={() => chooseMonth(shiftMonth(month, 1))} disabled={monthProblem}>
          {t(lang, 'bor_next_month')}
        </button>
      </div>
      <form className="filters" onSubmit={submit}>
        <select aria-label={t(lang, 'cl_what')} value={source} onChange={(e) => setSource(e.target.value as ChangeLogSource | '')}>
          <option value="">{t(lang, 'cl_everything')}</option>
          {sources.map((s) => <option key={s} value={s}>{t(lang, SOURCE_KEY[s])}</option>)}
        </select>
        <input type="search" aria-label={t(lang, 'cl_search')} placeholder={t(lang, 'cl_search')} value={search}
          maxLength={100} onChange={(e) => setSearch(e.target.value)} />
        <label className="check">
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> {t(lang, 'cl_mine')}
        </label>
        <button type="submit" className="primary">{t(lang, 'cl_show')}</button>
      </form>
      {monthProblem ? <Notice tone="error" text={t(lang, 'bor_problem_month')} /> : null}

      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null && failure === null && asked !== null ? <Loading lang={lang} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, 'cl_none')}</p> : null}

      {rows !== null && rows.length > 0 ? (
        <>
          <table className="table">
            <thead>
              <tr>
                <th>{t(lang, 'decided_at')}</th>
                <th>{t(lang, 'cl_what')}</th>
                <th>{t(lang, 'cl_change')}</th>
                <th>{t(lang, 'cl_record')}</th>
                <th>{t(lang, 'reason')}</th>
                <th>{t(lang, 'decided_by')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const href = recordHref(r);
                const name = r.record_name_en !== null && r.record_name_ar !== null
                  ? localName(lang, { name_en: r.record_name_en, name_ar: r.record_name_ar }) : '';
                const shown = r.record_code !== null
                  ? <><bdi dir="ltr">{r.record_code}</bdi>{name !== '' ? <> — {name}</> : null}</>
                  : <>{t(lang, SOURCE_KEY[r.source])}</>;
                return (
                  <tr key={`${r.source}:${r.decision_id}`}>
                    <td>{formatRiyadh(lang, r.decided_at)}</td>
                    <td>{t(lang, SOURCE_KEY[r.source])}</td>
                    <td>{label(lang, kindKey(r.source, r.kind))}</td>
                    <td>{href !== null ? <a href={href}>{shown}</a> : shown}</td>
                    <td>{r.reason !== null ? <bdi>{r.reason}</bdi> : null}</td>
                    <td dir="ltr" title={r.actor_id}>{person(r.actor_id)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="muted">{t(lang, 'cl_shown', { n: rows.length })}</p>
          {more ? (
            <button type="button" onClick={() => void older()} disabled={loadingMore}>{t(lang, 'cl_more')}</button>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
