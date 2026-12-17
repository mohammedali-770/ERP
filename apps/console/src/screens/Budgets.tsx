import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { BudgetDecision, BudgetRow, DecideBudgetInput, Failure, ProposeBudgetInput } from '../api.ts';
import type { Ctx } from '../context.ts';
import {
  budgetActions, budgetAmountInput, budgetHoldsDecision, budgetLeft, budgetRights, budgetTotals, decideBudgetBody, monthFirst,
  proposeBody,
} from '../budgets.ts';
import { lastDay, monthOf, monthPeriod, shiftMonth } from '../branch-order-reports.ts';
import { formIds } from '../ids.ts';
import { localName, t, type Key, type Lang } from '../i18n.ts';
import { isUnanswered, writeOutcome } from '../items.ts';
import { MAX_REASON, riyalsOf } from '../payment-requests.ts';
import { spendChosen } from '../spend-lists.ts';
import { formatMinor } from '../transfer-prices.ts';
import { SpendPicker } from './SpendLists.tsx';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';

type Done = (already: boolean) => void;

const DECISION_KEY: Readonly<Record<BudgetDecision, Key>> = {
  approve: 'bud_approve', reject: 'bud_reject', withdraw: 'bud_withdraw',
};

function money(lang: Lang, minor: number | null): string {
  return minor === null ? '—' : formatMinor(lang, minor);
}

// --- a proposal ------------------------------------------------------------------------

/**
 * Propose a month's figure (0059's erp.propose_budget()), against the stamp read: a new budget
 * names its category and cost centre, an existing one or a line spent with none keeps them.
 */
function ProposeForm({ ctx, month, row, onDone }: { ctx: Ctx; month: string; row: BudgetRow | null; onDone: Done }) {
  const { api, lang, onFailure } = ctx;
  const expected = row?.as_of_decision_id ?? null;
  const [ids, setIds] = useState(() => {
    const minted = formIds(['decision_id', 'budget_id'] as const);
    return row?.budget_id ? { ...minted, budget_id: row.budget_id } : minted;
  });
  const [categoryId, setCategoryId] = useState(row?.expense_category_id ?? '');
  const [centreId, setCentreId] = useState(row?.cost_centre_id ?? '');
  const [amount, setAmount] = useState(row?.approved_minor != null ? riyalsOf(row.approved_minor) : '');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  // The request as first sent: Retry resends exactly this, never the fields as they are now.
  const sent = useRef<ProposeBudgetInput | null>(null);
  const out = useRef(false);

  async function send(body: ProposeBudgetInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.proposeBudget(body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'saved' || outcome === 'already') return onDone(outcome === 'already');
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!answer.ok && !onFailure(answer)) setFailure(answer);
  }

  /** Does the month's list hold the lost decision? Then it was recorded. Unmoved, nothing was: a new decision id. */
  async function startOver() {
    setBusy(true);
    const found = await api.budgets(month);
    setBusy(false);
    if (!found.ok) {
      if (!onFailure(found)) setFailure(found);
      return;
    }
    if (budgetHoldsDecision(found.value, ids.budget_id, ids.decision_id)) {
      onDone(true);
    } else if ((found.value.find((b) => b.budget_id === ids.budget_id)?.as_of_decision_id ?? null) === expected) {
      setIds((current) => ({ ...current, decision_id: formIds(['decision_id'] as const).decision_id }));
      sent.current = null;
      setInDoubt(false);
      setFailure(null);
    } else {
      // Someone else changed it meanwhile: read the month again before anything unlocks.
      onDone(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const a = budgetAmountInput(amount);
    if (!spendChosen(categoryId, centreId)) return setProblem(t(lang, 'spend_bad_choice'));
    if (!a.ok) return setProblem(t(lang, 'bud_bad_amount'));
    setProblem(null);
    void send(proposeBody(ids, { month, expenseCategoryId: categoryId, costCentreId: centreId, amountMinor: a.value, reason }, expected));
  }

  return (
    <form className="form" onSubmit={submit}>
      <h3>{t(lang, 'bud_propose_new')}</h3>
      <p className="muted">{t(lang, 'bud_propose_hint')}</p>
      {problem !== null ? <Notice tone="error" text={problem} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <fieldset className="plain" disabled={inDoubt || busy}>
        {row === null
          ? <SpendPicker ctx={ctx} expenseCategoryId={categoryId} costCentreId={centreId} onCategory={setCategoryId} onCostCentre={setCentreId} />
          : (
            <dl className="facts">
              <dt>{t(lang, 'spend_cost_centre')}</dt><dd><bdi dir="ltr">{row.cost_centre_code}</bdi></dd>
              <dt>{t(lang, 'spend_category')}</dt><dd><bdi dir="ltr">{row.expense_category_code}</bdi></dd>
            </dl>
          )}
        <Field label={t(lang, 'bud_amount')} hint={t(lang, 'bud_amount_hint')}>
          <input dir="ltr" type="text" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label={t(lang, 'reason')} hint={t(lang, 'bud_reason_hint')}>
          <input type="text" maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={busy}>{busy ? t(lang, 'saving') : t(lang, 'bud_send')}</button>
      </fieldset>
    </form>
  );
}

// --- a decision --------------------------------------------------------------------------

/** Approve, reject or withdraw the figure waiting (0059's erp.decide_budget()), against the stamp read. */
function DecideForm({ ctx, month, row, decision, onDone }: {
  ctx: Ctx; month: string; row: BudgetRow; decision: BudgetDecision; onDone: Done;
}) {
  const { api, lang, onFailure } = ctx;
  const budgetId = row.budget_id!;
  const expected = row.as_of_decision_id!;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  const sent = useRef<DecideBudgetInput | null>(null);
  const out = useRef(false);

  async function send(body: DecideBudgetInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.decideBudget(budgetId, decision, body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'saved' || outcome === 'already') return onDone(outcome === 'already');
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!answer.ok && !onFailure(answer)) setFailure(answer);
  }

  async function startOver() {
    setBusy(true);
    const found = await api.budgets(month);
    setBusy(false);
    if (!found.ok) {
      if (!onFailure(found)) setFailure(found);
    } else if (budgetHoldsDecision(found.value, budgetId, ids.decision_id)) {
      onDone(true);
    } else if (found.value.find((b) => b.budget_id === budgetId)?.as_of_decision_id === expected) {
      setIds(formIds(['decision_id'] as const));
      sent.current = null;
      setInDoubt(false);
      setFailure(null);
    } else {
      onDone(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (decision === 'reject' && reason.trim() === '') return;
    void send(decideBudgetBody(ids, reason, expected));
  }

  return (
    <form className="form" onSubmit={submit}>
      <h3>{t(lang, DECISION_KEY[decision])}</h3>
      <p className="muted">
        {t(lang, 'bud_proposed')}: <bdi dir="ltr">{money(lang, row.proposed_minor)}</bdi>
        {row.approved_minor !== null ? <> · {t(lang, 'bud_in_force')}: <bdi dir="ltr">{money(lang, row.approved_minor)}</bdi></> : null}
      </p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <fieldset className="plain" disabled={inDoubt || busy}>
        <Field label={t(lang, 'reason')} hint={decision === 'reject' ? t(lang, 'bud_reject_hint') : t(lang, 'bud_reason_hint')}>
          <input type="text" required={decision === 'reject'} maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className={decision === 'approve' ? 'primary' : undefined} disabled={busy}>
          {busy ? t(lang, 'saving') : t(lang, DECISION_KEY[decision])}
        </button>
      </fieldset>
    </form>
  );
}

// --- the page ------------------------------------------------------------------------------

type Open = { kind: 'new' } | { kind: 'propose'; key: string } | { kind: BudgetDecision; key: string } | null;

const keyOf = (r: BudgetRow) => `${r.cost_centre_id}:${r.expense_category_id}`;

/**
 * A month's budgets (0059), organisation-wide: each cost centre and category with its figure in
 * force, a figure waiting, and what is spent; spending with no budget is listed too. Riyadh's
 * month by default, moved a month at a time. One form is open at a time.
 */
export function Budgets({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure, data } = ctx;
  const rights = budgetRights(ctx.paymentRequests);
  // "This month" is Riyadh's, read once when the page opens, never the edge's clock.
  const [month, setMonth] = useState(() => monthOf(new Date()));
  const [picked, setPicked] = useState(month);
  const [rows, setRows] = useState<readonly BudgetRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!rights.reads) return;
    let live = true;
    setRows(null);
    void api.budgets(monthFirst(month)).then((a) => {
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
  }, [api, onFailure, rights.reads, month, reload]);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  function done(already: boolean) {
    setOpen(null);
    setNotice(already ? t(lang, 'decision_already_recorded') : t(lang, 'saved'));
    setReload((n) => n + 1);
  }

  function chooseMonth(raw: string) {
    setPicked(raw);
    if (!monthPeriod(raw).ok) return;
    setOpen(null);
    setNotice(null);
    setMonth(raw);
  }

  const picking = monthPeriod(picked);
  const period = picking.ok ? picking.period : null;
  const totals = rows === null ? null : budgetTotals(rows);
  const openRow = rows?.find((r) => open !== null && open.kind !== 'new' && keyOf(r) === open.key) ?? null;

  return (
    <section>
      <a href="#payment_requests">{t(lang, 'back')}</a>
      <h1>{t(lang, 'bud_title')}</h1>
      <p className="muted">{t(lang, 'bud_hint')}</p>
      <div className="filters">
        <button type="button" onClick={() => chooseMonth(shiftMonth(month, -1))} disabled={period === null}>{t(lang, 'bor_prev_month')}</button>
        <input type="month" aria-label={t(lang, 'bor_month')} value={picked} onChange={(e) => chooseMonth(e.target.value)} dir="ltr" />
        <button type="button" onClick={() => chooseMonth(shiftMonth(month, 1))} disabled={period === null}>{t(lang, 'bor_next_month')}</button>
      </div>
      {period === null ? <Notice tone="error" text={t(lang, 'bor_problem_month')} /> : (
        <p className="muted">{t(lang, 'bor_period_shown', { from: period.from, last: lastDay(period) })}</p>
      )}
      {notice !== null ? <Notice tone="ok" text={notice} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}

      <header className="page-header">
        <h2>{t(lang, 'bud_month')} <bdi dir="ltr">{month}</bdi></h2>
        {rights.proposes && open === null
          ? <button type="button" onClick={() => setOpen({ kind: 'new' })}>{t(lang, 'bud_propose_new')}</button> : null}
      </header>
      {open?.kind === 'new' ? (
        <>
          <ProposeForm ctx={ctx} month={monthFirst(month)} row={null} onDone={done} />
          <button type="button" onClick={() => setOpen(null)}>{t(lang, 'cancel')}</button>
        </>
      ) : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : rows.length === 0 ? <p className="muted">{t(lang, 'bud_none')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'spend_cost_centre')}</th><th>{t(lang, 'spend_category')}</th>
              <th className="code">{t(lang, 'bud_approved')}</th><th className="code">{t(lang, 'bud_spent')}</th>
              <th className="code">{t(lang, 'bud_left')}</th><th className="code">{t(lang, 'bud_proposed')}</th><th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const left = budgetLeft(r);
              return (
                <tr key={keyOf(r)}>
                  <td><bdi dir="ltr">{r.cost_centre_code}</bdi> — {localName(lang, { name_en: r.cost_centre_name_en, name_ar: r.cost_centre_name_ar })}</td>
                  <td><bdi dir="ltr">{r.expense_category_code}</bdi> — {localName(lang, { name_en: r.expense_category_name_en, name_ar: r.expense_category_name_ar })}</td>
                  <td className="code">{r.approved_minor === null ? t(lang, 'bud_no_budget') : <bdi dir="ltr">{money(lang, r.approved_minor)}</bdi>}</td>
                  <td className="code"><bdi dir="ltr">{money(lang, r.spent_minor)}</bdi></td>
                  <td className="code">
                    {left === null ? '—' : left < 0
                      ? <strong>{t(lang, 'bud_over_by')}: <bdi dir="ltr">{money(lang, -left)}</bdi></strong>
                      : <bdi dir="ltr">{money(lang, left)}</bdi>}
                  </td>
                  <td className="code">{r.proposed_minor === null ? '—' : <bdi dir="ltr">{money(lang, r.proposed_minor)}</bdi>}</td>
                  <td>
                    {open === null ? budgetActions(r, data.person.person_id, rights).map((a) => (
                      <button key={a} type="button" className="small" onClick={() => setOpen({ kind: a, key: keyOf(r) })}>
                        {a === 'propose' ? t(lang, 'bud_propose') : t(lang, DECISION_KEY[a])}
                      </button>
                    )) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
          {totals !== null ? (
            <tfoot>
              <tr>
                <th colSpan={2}>{t(lang, 'bor_total')}</th>
                <th className="code"><bdi dir="ltr">{money(lang, totals.approved)}</bdi></th>
                <th className="code"><bdi dir="ltr">{money(lang, totals.spent)}</bdi></th>
                <th colSpan={3} className="muted">
                  {totals.unbudgeted > 0 ? <>{t(lang, 'bud_unbudgeted')}: <bdi dir="ltr">{money(lang, totals.unbudgeted)}</bdi></> : null}
                </th>
              </tr>
            </tfoot>
          ) : null}
        </table>
      )}
      {open !== null && open.kind !== 'new' && openRow !== null ? (
        <>
          {open.kind === 'propose'
            ? <ProposeForm ctx={ctx} month={monthFirst(month)} row={openRow} onDone={done} />
            : <DecideForm ctx={ctx} month={monthFirst(month)} row={openRow} decision={open.kind} onDone={done} />}
          <button type="button" onClick={() => setOpen(null)}>{t(lang, 'cancel')}</button>
        </>
      ) : null}
    </section>
  );
}
