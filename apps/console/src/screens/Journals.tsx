import { useEffect, useState, type FormEvent } from 'react';
import type { CostCentreRow, Failure, GlAccountRow, GlJournalLineRow, GlJournalRow } from '../api.ts';
import type { Ctx } from '../context.ts';
import { riyadhToday } from '../costing.ts';
import { formIds } from '../ids.ts';
import { localName, t, type Key } from '../i18n.ts';
import {
  emptyLine, JOURNAL_STATES, journalActions, journalBody, journalHolds, journalRights, journalTotals, MAX_JOURNAL_LINES,
  MAX_JOURNAL_LINE_MEMO, MAX_JOURNAL_MEMO, MAX_JOURNAL_REASON, type DraftJournalLine, type JournalAction, type JournalProblem, type JournalState,
} from '../journals.ts';
import { formatMinor } from '../transfer-prices.ts';
import type { Done, Outcome } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

const money = (lang: Ctx['lang'], v: number | bigint) => <bdi dir="ltr">{formatMinor(lang, Number(v))}</bdi>;

function problemText(lang: Ctx['lang'], p: JournalProblem): string {
  switch (p.kind) {
    case 'memo': return t(lang, 'jv_problem_memo');
    case 'day': return t(lang, 'jv_problem_day');
    case 'lines': return t(lang, 'jv_problem_lines');
    case 'unbalanced': return t(lang, 'jv_problem_unbalanced', { amount: formatMinor(lang, Number(p.difference)) });
    case 'line': return t(lang, `jv_problem_line_${p.problem}` as Key, { line: String(p.line) });
  }
}

/**
 * Write a journal (0317's erp.write_gl_journal()): its day, what it is for and its lines, each a
 * debit or a credit in riyals. Whoever may post has theirs posted at once; anyone else's waits.
 */
function WriteForm({ ctx, accounts, centres, onDone, onClose }: {
  ctx: Ctx; accounts: readonly GlAccountRow[]; centres: readonly CostCentreRow[]; onDone: Done; onClose: () => void;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id', 'journal_id'] as const));
  const [day, setDay] = useState(() => riyadhToday(new Date()));
  const [memo, setMemo] = useState('');
  const [lines, setLines] = useState<DraftJournalLine[]>(() => [emptyLine(), emptyLine()]);
  const [problem, setProblem] = useState<string | null>(null);
  const journalId = ids.journal_id;

  const w = useWrite(ctx, () => api.glJournals(null), onDone, () => {
    setIds(formIds(['decision_id', 'journal_id'] as const));
  }, (seen) => journalHolds(seen, ids.decision_id, ids.journal_id));

  const set = (i: number, patch: Partial<DraftJournalLine>) => setLines((ls) => ls.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  const totals = journalTotals(lines);

  function submit(e: FormEvent) {
    e.preventDefault();
    const built = journalBody(ids.decision_id, day, memo, lines);
    if (!built.ok) return setProblem(problemText(lang, built.problem));
    setProblem(null);
    const body = built.body;
    void w.run(() => api.writeGlJournal(journalId, body));
  }

  const active = accounts.filter((a) => a.active);
  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'jv_new_title')}</h3>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'jv_day')}>
          <input type="date" dir="ltr" value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <Field label={t(lang, 'jv_memo')}>
          <input type="text" maxLength={MAX_JOURNAL_MEMO} value={memo} onChange={(e) => setMemo(e.target.value)} />
        </Field>
        <table className="table">
          <thead>
            <tr>
              <th>#</th><th>{t(lang, 'gl_account')}</th><th>{t(lang, 'gl_debit')}</th><th>{t(lang, 'gl_credit')}</th>
              <th>{t(lang, 'jv_cost_centre')}</th><th>{t(lang, 'jv_line_memo')}</th>
              <th><span className="visually-hidden">{t(lang, 'coa_actions')}</span></th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>
                  <select aria-label={t(lang, 'gl_account')} value={l.accountId} onChange={(e) => set(i, { accountId: e.target.value })}>
                    <option value="">{t(lang, 'jv_choose_account')}</option>
                    {active.map((a) => <option key={a.gl_account_id} value={a.gl_account_id}>{a.code} · {localName(lang, a)}</option>)}
                  </select>
                </td>
                <td><input type="text" inputMode="decimal" dir="ltr" aria-label={t(lang, 'gl_debit')} value={l.debit}
                  onChange={(e) => set(i, { debit: e.target.value })} /></td>
                <td><input type="text" inputMode="decimal" dir="ltr" aria-label={t(lang, 'gl_credit')} value={l.credit}
                  onChange={(e) => set(i, { credit: e.target.value })} /></td>
                <td>
                  <select aria-label={t(lang, 'jv_cost_centre')} value={l.costCentreId} onChange={(e) => set(i, { costCentreId: e.target.value })}>
                    <option value="">{t(lang, 'jv_none')}</option>
                    {centres.map((c) => <option key={c.cost_centre_id} value={c.cost_centre_id}>{c.code} · {localName(lang, c)}</option>)}
                  </select>
                </td>
                <td><input type="text" maxLength={MAX_JOURNAL_LINE_MEMO} aria-label={t(lang, 'jv_line_memo')} value={l.memo}
                  onChange={(e) => set(i, { memo: e.target.value })} /></td>
                <td>
                  {lines.length > 2 ? <button type="button" onClick={() => setLines((ls) => ls.filter((_, n) => n !== i))}>
                    {t(lang, 'jv_remove_line')}
                  </button> : null}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th colSpan={2}>{t(lang, 'gl_total')}</th><td>{money(lang, totals.debit)}</td><td>{money(lang, totals.credit)}</td>
              <td colSpan={3}>{totals.debit === totals.credit && totals.debit > 0n
                ? <span className="pill">{t(lang, 'gl_balanced')}</span>
                : <span className="muted">{t(lang, 'jv_difference', { amount: formatMinor(lang, Number(totals.debit - totals.credit)) })}</span>}
              </td>
            </tr>
          </tfoot>
        </table>
        {lines.length < MAX_JOURNAL_LINES
          ? <button type="button" onClick={() => setLines((ls) => [...ls, emptyLine()])}>{t(lang, 'jv_add_line')}</button> : null}
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'jv_save')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** Post, return or withdraw a waiting journal (0317's erp.decide_gl_journal()); a return says why. */
function DecideForm({ ctx, row, step, onDone, onClose }: {
  ctx: Ctx; row: GlJournalRow; step: 'post' | 'return' | 'withdraw'; onDone: Done; onClose: () => void;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const journalId = row.journal_id;

  const w = useWrite(ctx, () => api.glJournals(null), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => journalHolds(seen, ids.decision_id, null));

  function submit(e: FormEvent) {
    e.preventDefault();
    const why = reason.trim();
    if (step === 'return' && why === '') return setProblem(t(lang, 'jv_problem_reason'));
    setProblem(null);
    const body = { decision_id: ids.decision_id, reason: why === '' ? null : why };
    void w.run(() => api.decideGlJournal(journalId, step, body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      <h3><bdi dir="ltr">{row.number}</bdi> · {t(lang, `jv_${step}` as Key)}</h3>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'jv_reason')}>
          <input type="text" maxLength={MAX_JOURNAL_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, `jv_${step}` as Key)}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** Reverse a posted journal by a new one, on a day stated, saying why (0317's erp.reverse_gl_journal()). */
function ReverseForm({ ctx, row, onDone, onClose }: { ctx: Ctx; row: GlJournalRow; onDone: Done; onClose: () => void }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id', 'reversal_id'] as const));
  const [day, setDay] = useState(() => riyadhToday(new Date()));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const journalId = row.journal_id;

  const w = useWrite(ctx, () => api.glJournals(null), onDone, () => {
    setIds(formIds(['decision_id', 'reversal_id'] as const));
  }, (seen) => journalHolds(seen, ids.decision_id, ids.reversal_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const why = reason.trim();
    if (why === '') return setProblem(t(lang, 'jv_problem_reason'));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return setProblem(t(lang, 'jv_problem_day'));
    setProblem(null);
    const body = { decision_id: ids.decision_id, reversal_id: ids.reversal_id, entry_date: day, reason: why };
    void w.run(() => api.reverseGlJournal(journalId, body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      <h3><bdi dir="ltr">{row.number}</bdi> · {t(lang, 'jv_reverse')}</h3>
      <p className="muted">{t(lang, 'jv_reverse_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'jv_day')}>
          <input type="date" dir="ltr" value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <Field label={t(lang, 'jv_reason')}>
          <input type="text" maxLength={MAX_JOURNAL_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'jv_reverse')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** One journal's lines, read when opened (0317's erp.gl_journal_lines()). */
function JournalLines({ ctx, row }: { ctx: Ctx; row: GlJournalRow }) {
  const { api, lang, onFailure } = ctx;
  const [lines, setLines] = useState<readonly GlJournalLineRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  useEffect(() => {
    let live = true;
    void api.glJournalLines(row.journal_id).then((a) => {
      if (!live) return;
      if (a.ok) setLines(a.value);
      else if (!onFailure(a)) setFailure(a);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, row.journal_id]);
  if (failure) return <FailureNotice lang={lang} failure={failure} />;
  if (lines === null) return <Loading lang={lang} />;
  return (
    <table className="table">
      <thead>
        <tr>
          <th>#</th><th>{t(lang, 'gl_account')}</th><th>{t(lang, 'gl_debit')}</th><th>{t(lang, 'gl_credit')}</th>
          <th>{t(lang, 'jv_cost_centre')}</th><th>{t(lang, 'jv_line_memo')}</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l) => (
          <tr key={l.line_no}>
            <td>{l.line_no}</td>
            <td><bdi dir="ltr">{l.code}</bdi> · <bdi>{localName(lang, l)}</bdi></td>
            <td>{l.amount_minor > 0 ? money(lang, l.amount_minor) : null}</td>
            <td>{l.amount_minor < 0 ? money(lang, -l.amount_minor) : null}</td>
            <td>{l.cost_centre_code !== null ? <bdi dir="ltr">{l.cost_centre_code}</bdi> : null}</td>
            <td>{l.memo !== null ? <bdi>{l.memo}</bdi> : null}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type Open = { kind: 'new' } | { kind: JournalAction; id: string } | null;

/**
 * Journals (0317, ADR-0317), the Spicy Meal ERP's journal vouchers: written by whoever writes on the
 * books, posted by someone else who may post, or at once when the writer may; a posted journal is
 * reversed by a new one, never changed. Organisation-wide; read when the page opens, never on a timer.
 */
export function Journals({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = journalRights(ctx.facilityId, ctx.viewer);
  const me = ctx.data.person.person_id;
  const [state, setState] = useState<JournalState | null>('written');
  const [rows, setRows] = useState<readonly GlJournalRow[] | null>(null);
  const [accounts, setAccounts] = useState<readonly GlAccountRow[]>([]);
  const [centres, setCentres] = useState<readonly CostCentreRow[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!rights.reads) return;
    let live = true;
    setRows(null);
    void api.glJournals(state).then((a) => {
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
  }, [api, onFailure, rights.reads, state, reload]);

  useEffect(() => {
    if (!rights.writes) return;
    let live = true;
    void api.glAccounts().then((a) => { if (live && a.ok) setAccounts(a.value); });
    // Cost centres are read where payment requests are; without that right a line names none.
    void api.costCentres().then((a) => { if (live && a.ok) setCentres(a.value.filter((c) => c.status === 'active')); });
    return () => {
      live = false;
    };
  }, [api, rights.writes]);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  function done(outcome: Outcome) {
    setOpen(null);
    setNotice(outcome === 'already' ? t(lang, 'decision_already_recorded') : outcome === 'saved' ? t(lang, 'saved') : null);
    setReload((n) => n + 1);
  }

  function start(next: Open) {
    setNotice(null);
    setOpen(next);
  }

  const openRow = open !== null && open.kind !== 'new' ? rows?.find((r) => r.journal_id === open.id) ?? null : null;

  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'jv_title')}</h1>
        {rights.writes ? <button type="button" className="primary" onClick={() => start({ kind: 'new' })} disabled={open !== null}>
          {t(lang, 'jv_add')}
        </button> : null}
      </header>
      <p className="muted">{t(lang, rights.posts ? 'jv_hint_posts' : 'jv_hint')}</p>
      <p className="actions">
        <label>{t(lang, 'jv_state')}{' '}
          <select value={state ?? ''} onChange={(e) => setState(e.target.value === '' ? null : e.target.value as JournalState)}>
            <option value="">{t(lang, 'jv_state_all')}</option>
            {JOURNAL_STATES.map((s) => <option key={s} value={s}>{t(lang, `jv_state_${s}` as Key)}</option>)}
          </select>
        </label>
      </p>
      {notice ? <Notice tone="ok" text={notice} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {open?.kind === 'new' ? <WriteForm ctx={ctx} accounts={accounts} centres={centres} onDone={done} onClose={() => setOpen(null)} /> : null}
      {openRow !== null && (open?.kind === 'post' || open?.kind === 'return' || open?.kind === 'withdraw')
        ? <DecideForm key={openRow.journal_id} ctx={ctx} row={openRow} step={open.kind} onDone={done} onClose={() => setOpen(null)} /> : null}
      {openRow !== null && open?.kind === 'reverse'
        ? <ReverseForm key={openRow.journal_id} ctx={ctx} row={openRow} onDone={done} onClose={() => setOpen(null)} /> : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : rows.length === 0 ? <p className="muted">{t(lang, 'jv_empty')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'jv_number')}</th><th>{t(lang, 'jv_day')}</th><th>{t(lang, 'jv_memo')}</th><th>{t(lang, 'jv_amount')}</th>
              <th>{t(lang, 'jv_state')}</th><th>{t(lang, 'jv_written_by')}</th>
              <th><span className="visually-hidden">{t(lang, 'coa_actions')}</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const actions = journalActions(r, me, rights);
              return [
                <tr key={r.journal_id}>
                  <td>
                    <button type="button" className="link" onClick={() => setShown(shown === r.journal_id ? null : r.journal_id)}>
                      <bdi dir="ltr">{r.number}</bdi>
                    </button>
                  </td>
                  <td><bdi dir="ltr">{r.entry_date}</bdi></td>
                  <td>
                    <bdi>{r.memo}</bdi>
                    {r.reversed_by_number !== null ? <> · <span className="pill">{t(lang, 'jv_reversed_by', { number: r.reversed_by_number })}</span></> : null}
                    {r.reason !== null && r.state === 'returned' ? <div className="muted"><bdi>{r.reason}</bdi></div> : null}
                  </td>
                  <td>{money(lang, r.total_minor)}</td>
                  <td>{t(lang, `jv_state_${r.state}` as Key)}</td>
                  <td><bdi>{lang === 'ar' ? r.written_by_ar : r.written_by_en}</bdi></td>
                  <td className="row-actions">
                    {actions.map((a) => (
                      <button key={a} type="button" onClick={() => start({ kind: a, id: r.journal_id })} disabled={open !== null}>
                        {t(lang, `jv_${a}` as Key)}
                      </button>
                    ))}
                  </td>
                </tr>,
                shown === r.journal_id
                  ? <tr key={`${r.journal_id}-lines`}><td colSpan={7}><JournalLines ctx={ctx} row={r} /></td></tr> : null,
              ];
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
