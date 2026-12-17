import { useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  Answer, CostCentreDepartmentRow, CostCentreRow, ExpenseCategoryRow, Failure, RetireListEntryInput, SetCostCentreInput,
  SetExpenseCategoryInput,
} from '../api.ts';
import type { Ctx } from '../context.ts';
import { formIds } from '../ids.ts';
import { localName, t, type Key, type Lang } from '../i18n.ts';
import { isUnanswered, writeOutcome } from '../items.ts';
import { MAX_REASON } from '../payment-requests.ts';
import {
  activeOnly, categoryBody, costCentreBody, costCentreProblems, departmentsOf, listProblems, MAX_NAME, spendRights,
  type CostCentreDraft, type ListDraft, type ListProblem,
} from '../spend-lists.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';

const PROBLEM_KEY: Readonly<Record<ListProblem, Key>> = {
  code: 'spend_bad_code', name_en: 'spend_bad_name_en', name_ar: 'spend_bad_name_ar', department: 'spend_bad_department',
};

function nameOf(lang: Lang, r: { name_en: string; name_ar: string }): string {
  return localName(lang, r);
}

// --- the picker every payment form carries ----------------------------------------------

/**
 * The expense category and cost centre a payment is spent on (0056): active ones only, both
 * required, read once when the form opens. The parent holds the two ids and sends them.
 */
export function SpendPicker({ ctx, expenseCategoryId, costCentreId, onCategory, onCostCentre }: {
  ctx: Ctx;
  expenseCategoryId: string;
  costCentreId: string;
  onCategory: (id: string) => void;
  onCostCentre: (id: string) => void;
}) {
  const { api, lang, onFailure } = ctx;
  const [categories, setCategories] = useState<readonly ExpenseCategoryRow[] | null>(null);
  const [centres, setCentres] = useState<readonly CostCentreRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  useEffect(() => {
    let live = true;
    void Promise.all([api.expenseCategories(), api.costCentres()]).then(([c, cc]) => {
      if (!live) return;
      if (c.ok) setCategories(activeOnly(c.value));
      else if (!onFailure(c)) setFailure(c);
      if (cc.ok) setCentres(activeOnly(cc.value));
      else if (!onFailure(cc)) setFailure(cc);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure]);

  if (failure) return <FailureNotice lang={lang} failure={failure} />;
  if (categories === null || centres === null) return <Loading lang={lang} />;

  return (
    <>
      <Field label={t(lang, 'spend_category')} hint={t(lang, 'spend_category_hint')}>
        <select required value={expenseCategoryId} onChange={(e) => onCategory(e.target.value)}>
          <option value="">{t(lang, 'spend_choose')}</option>
          {categories.map((c) => <option key={c.expense_category_id} value={c.expense_category_id}>{c.code} — {nameOf(lang, c)}</option>)}
        </select>
      </Field>
      <Field label={t(lang, 'spend_cost_centre')} hint={t(lang, 'spend_cost_centre_hint')}>
        <select required value={costCentreId} onChange={(e) => onCostCentre(e.target.value)}>
          <option value="">{t(lang, 'spend_choose')}</option>
          {centres.map((c) => <option key={c.cost_centre_id} value={c.cost_centre_id}>{c.code} — {nameOf(lang, c)}</option>)}
        </select>
      </Field>
    </>
  );
}

// --- a category set ------------------------------------------------------------------

/** Add or rename a category (0056's erp.set_expense_category()), against the stamp read. Its code never changes. */
function CategoryForm({ ctx, row, onDone }: {
  ctx: Ctx; row: ExpenseCategoryRow | null; onDone: (already: boolean) => void;
}) {
  const { api, lang, onFailure } = ctx;
  const expected = row?.as_of_decision_id ?? null;
  const [ids, setIds] = useState(() => {
    const minted = formIds(['decision_id', 'expense_category_id'] as const);
    return row === null ? minted : { ...minted, expense_category_id: row.expense_category_id };
  });
  const [draft, setDraft] = useState<ListDraft>({
    code: row?.code ?? '', nameEn: row?.name_en ?? '', nameAr: row?.name_ar ?? '', reason: '',
  });
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  // The request as first sent: Retry resends exactly this, never the fields as they are now.
  const sent = useRef<SetExpenseCategoryInput | null>(null);
  const out = useRef(false);

  async function send(body: SetExpenseCategoryInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.setExpenseCategory(body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'saved' || outcome === 'already') return onDone(outcome === 'already');
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!answer.ok && !onFailure(answer)) setFailure(answer);
  }

  /** Does the list hold the lost decision? Then it was recorded. Unmoved, nothing was: a new decision id. */
  async function startOver() {
    setBusy(true);
    const found = await api.expenseCategories();
    setBusy(false);
    if (!found.ok) {
      if (!onFailure(found)) setFailure(found);
      return;
    }
    const now = found.value.find((c) => c.expense_category_id === ids.expense_category_id);
    if (now !== undefined && now.as_of_decision_id === ids.decision_id) {
      onDone(true);
    } else if ((now?.as_of_decision_id ?? null) === expected) {
      setIds((current) => ({ ...current, decision_id: formIds(['decision_id'] as const).decision_id }));
      sent.current = null;
      setInDoubt(false);
      setFailure(null);
    } else {
      // Someone else changed it meanwhile: read the list again before anything unlocks.
      onDone(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const found = listProblems(draft).map((p) => t(lang, PROBLEM_KEY[p]));
    setProblems(found);
    if (found.length > 0) return;
    void send(categoryBody(ids, draft, expected));
  }

  return (
    <form className="form" onSubmit={submit}>
      <h3>{row === null ? t(lang, 'spend_category_add') : t(lang, 'spend_rename')}</h3>
      {problems.length > 0 ? <Notice tone="error" text={problems[0]!} lines={problems.slice(1)} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <fieldset className="plain" disabled={inDoubt || busy}>
        <ListFields lang={lang} draft={draft} codeFixed={row !== null} onChange={(d) => setDraft((x) => ({ ...x, ...d }))} />
        <button type="submit" className="primary" disabled={busy}>{busy ? t(lang, 'saving') : t(lang, 'spend_save')}</button>
      </fieldset>
    </form>
  );
}

function ListFields({ lang, draft, codeFixed, onChange }: {
  lang: Lang; draft: ListDraft; codeFixed: boolean; onChange: (d: Partial<ListDraft>) => void;
}) {
  return (
    <>
      <Field label={t(lang, 'spend_code')} hint={codeFixed ? t(lang, 'spend_code_fixed') : t(lang, 'spend_code_hint')}>
        <input dir="ltr" type="text" required maxLength={20} readOnly={codeFixed} value={draft.code}
          onChange={(e) => onChange({ code: e.target.value })} />
      </Field>
      <Field label={t(lang, 'spend_name_en')}>
        <input dir="ltr" type="text" required maxLength={MAX_NAME} value={draft.nameEn} onChange={(e) => onChange({ nameEn: e.target.value })} />
      </Field>
      <Field label={t(lang, 'spend_name_ar')}>
        <input dir="rtl" type="text" required maxLength={MAX_NAME} value={draft.nameAr} onChange={(e) => onChange({ nameAr: e.target.value })} />
      </Field>
      <Field label={t(lang, 'reason')} hint={t(lang, 'spend_reason_hint')}>
        <input type="text" maxLength={MAX_REASON} value={draft.reason} onChange={(e) => onChange({ reason: e.target.value })} />
      </Field>
    </>
  );
}

// --- a cost centre set ----------------------------------------------------------------

/**
 * Add or rename a cost centre (0056's erp.set_cost_centre()): where it sits is chosen once, a
 * facility or the organisation, and a department only where that facility has one. A rename
 * keeps its code and its place, which 0056 never changes.
 */
function CostCentreForm({ ctx, row, departments, onDone }: {
  ctx: Ctx; row: CostCentreRow | null; departments: readonly CostCentreDepartmentRow[]; onDone: (already: boolean) => void;
}) {
  const { api, lang, onFailure, data } = ctx;
  const expected = row?.as_of_decision_id ?? null;
  const [ids, setIds] = useState(() => {
    const minted = formIds(['decision_id', 'cost_centre_id'] as const);
    return row === null ? minted : { ...minted, cost_centre_id: row.cost_centre_id };
  });
  const [draft, setDraft] = useState<CostCentreDraft>({
    code: row?.code ?? '', nameEn: row?.name_en ?? '', nameAr: row?.name_ar ?? '', reason: '',
    facilityId: row?.facility_id ?? '', departmentId: row?.department_id ?? '',
  });
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  const sent = useRef<SetCostCentreInput | null>(null);
  const out = useRef(false);
  const placeFixed = row !== null;

  async function send(body: SetCostCentreInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.setCostCentre(body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'saved' || outcome === 'already') return onDone(outcome === 'already');
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!answer.ok && !onFailure(answer)) setFailure(answer);
  }

  async function startOver() {
    setBusy(true);
    const found = await api.costCentres();
    setBusy(false);
    if (!found.ok) {
      if (!onFailure(found)) setFailure(found);
      return;
    }
    const now = found.value.find((c) => c.cost_centre_id === ids.cost_centre_id);
    if (now !== undefined && now.as_of_decision_id === ids.decision_id) {
      onDone(true);
    } else if ((now?.as_of_decision_id ?? null) === expected) {
      setIds((current) => ({ ...current, decision_id: formIds(['decision_id'] as const).decision_id }));
      sent.current = null;
      setInDoubt(false);
      setFailure(null);
    } else {
      onDone(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const found = costCentreProblems(draft, departments).map((p) => t(lang, PROBLEM_KEY[p]));
    setProblems(found);
    if (found.length > 0) return;
    void send(costCentreBody(ids, draft, expected));
  }

  const offered = departmentsOf(departments, draft.facilityId);

  return (
    <form className="form" onSubmit={submit}>
      <h3>{row === null ? t(lang, 'spend_cost_centre_add') : t(lang, 'spend_rename')}</h3>
      {problems.length > 0 ? <Notice tone="error" text={problems[0]!} lines={problems.slice(1)} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <fieldset className="plain" disabled={inDoubt || busy}>
        <Field label={t(lang, 'spend_place')} hint={placeFixed ? t(lang, 'spend_place_fixed') : t(lang, 'spend_place_hint')}>
          <select disabled={placeFixed} value={draft.facilityId}
            onChange={(e) => setDraft((d) => ({ ...d, facilityId: e.target.value, departmentId: '' }))}>
            <option value="">{t(lang, 'spend_organisation')}</option>
            {data.facilities.map((f) => <option key={f.facility_id} value={f.facility_id}>{f.code} — {nameOf(lang, f)}</option>)}
          </select>
        </Field>
        {offered.length > 0 || draft.departmentId !== '' ? (
          <Field label={t(lang, 'spend_department')} hint={t(lang, 'spend_department_hint')}>
            <select disabled={placeFixed} value={draft.departmentId} onChange={(e) => setDraft((d) => ({ ...d, departmentId: e.target.value }))}>
              <option value="">{t(lang, 'spend_no_department')}</option>
              {offered.map((d) => <option key={d.department_id} value={d.department_id}>{d.code} — {nameOf(lang, d)}</option>)}
            </select>
          </Field>
        ) : null}
        <ListFields lang={lang} draft={draft} codeFixed={row !== null} onChange={(d) => setDraft((x) => ({ ...x, ...d }))} />
        <button type="submit" className="primary" disabled={busy}>{busy ? t(lang, 'saving') : t(lang, 'spend_save')}</button>
      </fieldset>
    </form>
  );
}

// --- retiring either ---------------------------------------------------------------------

/** Retire a category or a cost centre against the stamp read, saying why. Final. */
function RetireEntryForm({ ctx, retire, stampNow, expected, onDone }: {
  ctx: Ctx;
  retire: (input: RetireListEntryInput) => Promise<Answer<{ decision_id: string }>>;
  /** The entry's stamp as the list reads it now. */
  stampNow: () => Promise<Answer<string | null>>;
  expected: string;
  onDone: (already: boolean) => void;
}) {
  const { lang, onFailure } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  const sent = useRef<RetireListEntryInput | null>(null);
  const out = useRef(false);

  async function send(body: RetireListEntryInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await retire(body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'saved' || outcome === 'already') return onDone(outcome === 'already');
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!answer.ok && !onFailure(answer)) setFailure(answer);
  }

  async function startOver() {
    setBusy(true);
    const found = await stampNow();
    setBusy(false);
    if (!found.ok) {
      if (!onFailure(found)) setFailure(found);
    } else if (found.value === ids.decision_id) {
      onDone(true);
    } else if (found.value === expected) {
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
    const r = reason.trim();
    if (r === '') return;
    void send({ decision_id: ids.decision_id, expected_decision_id: expected, reason: r });
  }

  return (
    <form className="form" onSubmit={submit}>
      <h3>{t(lang, 'spend_retire')}</h3>
      <p className="muted">{t(lang, 'spend_retire_hint')}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <fieldset className="plain" disabled={inDoubt || busy}>
        <Field label={t(lang, 'reason')}>
          <input type="text" required maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" disabled={busy}>{busy ? t(lang, 'saving') : t(lang, 'spend_retire')}</button>
      </fieldset>
    </form>
  );
}

// --- the page ------------------------------------------------------------------------------

type Open = { kind: 'category'; row: ExpenseCategoryRow | null } | { kind: 'centre'; row: CostCentreRow | null } | null;

/**
 * Expense categories and cost centres (0056), organisation-wide: read with the payment
 * requests, kept by whoever raises them. One form is open at a time.
 */
export function SpendLists({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = spendRights(ctx.paymentRequests);
  const [categories, setCategories] = useState<readonly ExpenseCategoryRow[] | null>(null);
  const [centres, setCentres] = useState<readonly CostCentreRow[] | null>(null);
  const [departments, setDepartments] = useState<readonly CostCentreDepartmentRow[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!rights.reads) return;
    let live = true;
    void Promise.all([api.expenseCategories(), api.costCentres(), api.costCentreDepartments()]).then(([c, cc, d]) => {
      if (!live) return;
      for (const a of [c, cc, d]) if (!a.ok && !onFailure(a)) setFailure(a);
      if (c.ok) setCategories(c.value);
      if (cc.ok) setCentres(cc.value);
      if (d.ok) setDepartments(d.value);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, rights.reads, reload]);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  function done(already: boolean) {
    setOpen(null);
    setNotice(already ? t(lang, 'decision_already_recorded') : t(lang, 'saved'));
    setReload((n) => n + 1);
  }

  const status = (s: string) => (s === 'active' ? t(lang, 'spend_active') : t(lang, 'spend_retired'));

  return (
    <section>
      <a href="#payment_requests">{t(lang, 'back')}</a>
      <h1>{t(lang, 'spend_title')}</h1>
      <p className="muted">{t(lang, 'spend_hint')}</p>
      {notice !== null ? <Notice tone="ok" text={notice} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}

      <header className="page-header">
        <h2>{t(lang, 'spend_categories')}</h2>
        {rights.keeps && open === null
          ? <button type="button" onClick={() => setOpen({ kind: 'category', row: null })}>{t(lang, 'spend_category_add')}</button> : null}
      </header>
      {open?.kind === 'category' && open.row === null ? <CategoryForm ctx={ctx} row={null} onDone={done} /> : null}
      {categories === null ? (failure ? null : <Loading lang={lang} />) : categories.length === 0 ? <p className="muted">{t(lang, 'spend_none')}</p> : (
        <table className="table">
          <thead><tr><th>{t(lang, 'spend_code')}</th><th>{t(lang, 'spend_name')}</th><th>{t(lang, 'spend_status')}</th><th /></tr></thead>
          <tbody>
            {categories.map((c) => (
              <tr key={c.expense_category_id}>
                <td><bdi dir="ltr">{c.code}</bdi></td>
                <td>{nameOf(lang, c)}</td>
                <td>{status(c.status)}</td>
                <td>
                  {rights.keeps && c.status === 'active' && open === null
                    ? <button type="button" className="small" onClick={() => setOpen({ kind: 'category', row: c })}>{t(lang, 'spend_change')}</button> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open?.kind === 'category' && open.row !== null ? (
        <>
          <CategoryForm ctx={ctx} row={open.row} onDone={done} />
          <RetireEntryForm
            ctx={ctx}
            expected={open.row.as_of_decision_id}
            retire={(input) => api.retireExpenseCategory(open.row!.expense_category_id, input)}
            stampNow={async () => {
              const a = await api.expenseCategories();
              return a.ok ? { ok: true, value: a.value.find((c) => c.expense_category_id === open.row!.expense_category_id)?.as_of_decision_id ?? null } : a;
            }}
            onDone={done}
          />
          <button type="button" onClick={() => setOpen(null)}>{t(lang, 'cancel')}</button>
        </>
      ) : null}

      <header className="page-header">
        <h2>{t(lang, 'spend_cost_centres')}</h2>
        {rights.keeps && open === null
          ? <button type="button" onClick={() => setOpen({ kind: 'centre', row: null })}>{t(lang, 'spend_cost_centre_add')}</button> : null}
      </header>
      {open?.kind === 'centre' && open.row === null ? <CostCentreForm ctx={ctx} row={null} departments={departments} onDone={done} /> : null}
      {centres === null ? (failure ? null : <Loading lang={lang} />) : centres.length === 0 ? <p className="muted">{t(lang, 'spend_none')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'spend_code')}</th><th>{t(lang, 'spend_name')}</th><th>{t(lang, 'spend_place')}</th>
              <th>{t(lang, 'spend_department')}</th><th>{t(lang, 'spend_status')}</th><th />
            </tr>
          </thead>
          <tbody>
            {centres.map((c) => (
              <tr key={c.cost_centre_id}>
                <td><bdi dir="ltr">{c.code}</bdi></td>
                <td>{nameOf(lang, c)}</td>
                <td>{c.facility_code === null ? t(lang, 'spend_organisation') : <bdi dir="ltr">{c.facility_code}</bdi>}</td>
                <td>{c.department_code === null ? '—' : <bdi dir="ltr">{c.department_code}</bdi>}</td>
                <td>{status(c.status)}</td>
                <td>
                  {rights.keeps && c.status === 'active' && open === null
                    ? <button type="button" className="small" onClick={() => setOpen({ kind: 'centre', row: c })}>{t(lang, 'spend_change')}</button> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open?.kind === 'centre' && open.row !== null ? (
        <>
          <CostCentreForm ctx={ctx} row={open.row} departments={departments} onDone={done} />
          <RetireEntryForm
            ctx={ctx}
            expected={open.row.as_of_decision_id}
            retire={(input) => api.retireCostCentre(open.row!.cost_centre_id, input)}
            stampNow={async () => {
              const a = await api.costCentres();
              return a.ok ? { ok: true, value: a.value.find((c) => c.cost_centre_id === open.row!.cost_centre_id)?.as_of_decision_id ?? null } : a;
            }}
            onDone={done}
          />
          <button type="button" onClick={() => setOpen(null)}>{t(lang, 'cancel')}</button>
        </>
      ) : null}
    </section>
  );
}
