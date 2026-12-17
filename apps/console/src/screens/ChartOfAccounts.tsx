import { useEffect, useState, type FormEvent } from 'react';
import type { Failure, GlAccountRow } from '../api.ts';
import {
  ACCOUNT_TYPES, accountHolds, chartByType, codeInput, GROUPS_OF, isSystem, ledgerRights, MAX_ACCOUNT_NAME,
  MAX_ACCOUNT_REASON, maySwitchOff, nameInput, setAccountBody, switchAccountBody, typeOfCode, type AccountType,
} from '../chart-of-accounts.ts';
import type { Ctx } from '../context.ts';
import { formIds } from '../ids.ts';
import { t, type Key } from '../i18n.ts';
import type { Done, Outcome } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

/**
 * Add an account, or change one's code, names or group (0313's erp.set_gl_account()), against
 * the stamp read; a new one states null. An account keeps its type, and a system account its group.
 */
function AccountForm({ ctx, row, onDone, onClose }: {
  ctx: Ctx; row: GlAccountRow | null; onDone: Done; onClose: () => void;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id', 'gl_account_id'] as const));
  const [code, setCode] = useState(row?.code ?? '');
  const [type, setType] = useState<AccountType>(row?.account_type ?? 'expense');
  const [group, setGroup] = useState(row?.statement_group ?? GROUPS_OF.expense[0]!);
  const [nameEn, setNameEn] = useState(row?.name_en ?? '');
  const [nameAr, setNameAr] = useState(row?.name_ar ?? '');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const accountId = row?.gl_account_id ?? ids.gl_account_id;

  const w = useWrite(ctx, () => api.glAccounts(), onDone, () => {
    setIds(formIds(['decision_id', 'gl_account_id'] as const));
  }, (seen) => accountHolds(seen, ids.decision_id, row === null ? ids.gl_account_id : null));

  function chooseType(next: AccountType) {
    setType(next);
    if (!GROUPS_OF[next].includes(group)) setGroup(GROUPS_OF[next][0]!);
  }

  function typeCode(raw: string) {
    setCode(raw);
    // A new account's type follows its first digit, as the standard chart's do; it can still be changed.
    const hint = row === null ? typeOfCode(raw) : null;
    if (hint !== null && hint !== type) chooseType(hint);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const c = codeInput(code);
    if (c === null) return setProblem(t(lang, 'coa_bad_code'));
    const en = nameInput(nameEn);
    const ar = nameInput(nameAr);
    if (en === null || ar === null) return setProblem(t(lang, 'coa_bad_name'));
    setProblem(null);
    const body = setAccountBody(ids, { code: c, account_type: type, statement_group: group, name_en: en, name_ar: ar,
      expected_decision_id: row?.as_of_decision_id ?? null, reason });
    void w.run(() => api.setGlAccount(accountId, body));
  }

  const system = row !== null && isSystem(row);
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <h3>{row === null ? t(lang, 'coa_new_title') : t(lang, 'coa_edit_title', { code: row.code })}</h3>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'coa_code')} hint={t(lang, 'coa_code_hint')}>
          <input type="text" inputMode="numeric" dir="ltr" maxLength={6} value={code} onChange={(e) => typeCode(e.target.value)} />
        </Field>
        <Field label={t(lang, 'coa_type')} {...(row !== null ? { hint: t(lang, 'coa_type_fixed') } : {})}>
          <select value={type} disabled={row !== null} onChange={(e) => chooseType(e.target.value as AccountType)}>
            {ACCOUNT_TYPES.map((k) => <option key={k} value={k}>{t(lang, `coa_type_${k}`)}</option>)}
          </select>
        </Field>
        <Field label={t(lang, 'coa_group')}>
          <select value={group} disabled={system} onChange={(e) => setGroup(e.target.value)}>
            {GROUPS_OF[type].map((g) => <option key={g} value={g}>{t(lang, `coa_group_${g}` as Key)}</option>)}
          </select>
        </Field>
        <Field label={t(lang, 'coa_name_en')}>
          <input type="text" dir="ltr" maxLength={MAX_ACCOUNT_NAME} value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
        </Field>
        <Field label={t(lang, 'coa_name_ar')}>
          <input type="text" dir="rtl" maxLength={MAX_ACCOUNT_NAME} value={nameAr} onChange={(e) => setNameAr(e.target.value)} />
        </Field>
        <Field label={t(lang, 'coa_reason')}>
          <input type="text" maxLength={MAX_ACCOUNT_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'save')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** Switch an account off, saying why, or back on (0313's erp.switch_gl_account()), against the stamp read. */
function SwitchForm({ ctx, row, onDone, onClose }: { ctx: Ctx; row: GlAccountRow; onDone: Done; onClose: () => void }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const turningOff = row.active;
  const accountId = row.gl_account_id;

  const w = useWrite(ctx, () => api.glAccounts(), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => accountHolds(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (turningOff && reason.trim() === '') return setProblem(t(lang, 'coa_bad_reason'));
    setProblem(null);
    const body = switchAccountBody(ids, !turningOff, row.as_of_decision_id, reason);
    void w.run(() => api.switchGlAccount(accountId, body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      <h3><bdi dir="ltr">{row.code}</bdi> · {t(lang, turningOff ? 'coa_switch_off' : 'coa_switch_on')}</h3>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'coa_reason')} {...(turningOff ? { hint: t(lang, 'coa_reason_off_hint') } : {})}>
          <input type="text" maxLength={MAX_ACCOUNT_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>
          {w.busy ? t(lang, 'saving') : t(lang, turningOff ? 'coa_switch_off' : 'coa_switch_on')}
        </button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

type Open = { kind: 'new' } | { kind: 'edit'; id: string } | { kind: 'switch'; id: string } | null;

/**
 * The chart of accounts (0313, ADR-0313), as the Spicy Meal ERP keeps it: the standard chart,
 * grouped by type, each by code. Organisation-wide; read when the page opens, never on a timer.
 */
export function ChartOfAccounts({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = ledgerRights(ctx.facilityId, ctx.viewer);
  const [rows, setRows] = useState<readonly GlAccountRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [filter, setFilter] = useState('');
  const [showOff, setShowOff] = useState(false);
  const [open, setOpen] = useState<Open>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!rights.reads) return;
    let live = true;
    void api.glAccounts().then((a) => {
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
  }, [api, onFailure, rights.reads, reload]);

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

  const groups = rows === null ? [] : chartByType(rows, filter, showOff);
  const openRow = open !== null && open.kind !== 'new' ? rows?.find((r) => r.gl_account_id === open.id) ?? null : null;

  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'coa_title')}</h1>
        {rights.sets ? <button type="button" className="primary" onClick={() => start({ kind: 'new' })} disabled={open !== null}>
          {t(lang, 'coa_add')}
        </button> : null}
      </header>
      <p className="muted">{t(lang, 'coa_hint')}</p>
      <p className="actions">
        <input type="search" aria-label={t(lang, 'coa_filter')} placeholder={t(lang, 'coa_filter')} value={filter}
          onChange={(e) => setFilter(e.target.value)} />
        <label><input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> {t(lang, 'coa_show_off')}</label>
        {rows !== null ? <span className="muted">{t(lang, 'coa_count', { count: String(rows.length) })}</span> : null}
      </p>
      {notice ? <Notice tone="ok" text={notice} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {open?.kind === 'new' ? <AccountForm ctx={ctx} row={null} onDone={done} onClose={() => setOpen(null)} /> : null}
      {open?.kind === 'edit' && openRow !== null
        ? <AccountForm key={openRow.gl_account_id} ctx={ctx} row={openRow} onDone={done} onClose={() => setOpen(null)} /> : null}
      {open?.kind === 'switch' && openRow !== null
        ? <SwitchForm key={openRow.gl_account_id} ctx={ctx} row={openRow} onDone={done} onClose={() => setOpen(null)} /> : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : groups.length === 0 ? <p className="muted">{t(lang, 'coa_empty')}</p> : (
        groups.map((g) => (
          <section key={g.type} className="coa-type">
            <h2>{t(lang, `coa_type_${g.type}`)}</h2>
            <table className="table">
              <thead>
                <tr>
                  <th>{t(lang, 'coa_code')}</th><th>{t(lang, 'coa_name_en')}</th><th>{t(lang, 'coa_name_ar')}</th>
                  <th>{t(lang, 'coa_group')}</th><th>{t(lang, 'coa_status')}</th>
                  {rights.sets ? <th><span className="visually-hidden">{t(lang, 'coa_actions')}</span></th> : null}
                </tr>
              </thead>
              <tbody>
                {g.rows.map((r) => (
                  <tr key={r.gl_account_id} className={r.active ? undefined : 'muted'}>
                    <td><bdi dir="ltr">{r.code}</bdi></td>
                    <td><bdi dir="ltr">{r.name_en}</bdi></td>
                    <td><bdi dir="rtl">{r.name_ar}</bdi></td>
                    <td>{t(lang, `coa_group_${r.statement_group}` as Key)}</td>
                    <td>
                      {r.active ? t(lang, 'coa_on') : t(lang, 'coa_off')}
                      {isSystem(r) ? <> · <span className="pill">{t(lang, 'coa_system')}</span></> : null}
                    </td>
                    {rights.sets ? (
                      <td className="row-actions">
                        {r.active ? <button type="button" onClick={() => start({ kind: 'edit', id: r.gl_account_id })} disabled={open !== null}>
                          {t(lang, 'coa_edit')}
                        </button> : null}
                        {maySwitchOff(r, rights) || !r.active ? (
                          <button type="button" onClick={() => start({ kind: 'switch', id: r.gl_account_id })} disabled={open !== null}>
                            {t(lang, r.active ? 'coa_switch_off' : 'coa_switch_on')}
                          </button>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))
      )}
    </section>
  );
}
