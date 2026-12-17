import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { BranchClosingRow, Failure, TillDeductionRow } from '../api.ts';
import {
  closesAfterMidnight, closingEditable, closingInput, closingRecorded, setClosingBody, setsClosings, setTillDeductionBody,
  tillDeductionEditable, tillDeductionRecorded, tillStartInput,
} from '../branch-stock.ts';
import type { Ctx } from '../context.ts';
import { formIds } from '../ids.ts';
import { localName, t } from '../i18n.ts';
import type { Done, PageHooks } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice, ReasonField } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

type Banner = { tone: 'ok' | 'info'; text: string } | null;

/**
 * Every branch with the closing time in force and the business day it is in now
 * (erp.branch_closings(), 0070): organisation-wide every branch, at a branch itself alone. A
 * branch's business day ends at its closing time (Q-06, ADR-0080), and a branch with none holds
 * no stock. Organisation-wide, to one who may, each open branch offers a form to set it, against
 * the stamp the list read.
 *
 * Beside it, whether the branch's till sales come off its stock, and from which business day
 * (erp.till_deductions(), 0076, W3-F), set by the same person against its own stamp.
 */
export function BranchClosings({ ctx }: { ctx: Ctx }) {
  const { api, lang, facilityId, onFailure } = ctx;
  const [rows, setRows] = useState<readonly BranchClosingRow[] | null>(null);
  const [deductions, setDeductions] = useState<readonly TillDeductionRow[]>([]);
  const [switching, setSwitching] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [held, setHeld] = useState(0);
  // True from a write's answer until the list has read what it left: no form meanwhile, as its
  // stamp would be the one before the write.
  const [reloading, setReloading] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const [answer, till] = await Promise.all([api.branchClosings(facilityId), api.tillDeductions(facilityId)]);
    if (mine !== seq.current) return;
    if (answer.ok && till.ok) {
      setRows(answer.value);
      setDeductions(till.value);
      setFailure(null);
      setReloading(false);
    } else {
      const failed = answer.ok ? till : answer;
      if (!failed.ok && !onFailure(failed)) setFailure(failed);
    }
  }, [api, onFailure, facilityId]);

  useEffect(() => {
    setRows(null);
    setEditing(null);
    setSwitching(null);
    setBanner(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  const afterWrite: Done = (outcome) => {
    setBanner(outcome === 'checked' ? null : outcome === 'saved' ? { tone: 'ok', text: t(lang, 'saved') }
      : outcome === 'already' ? { tone: 'info', text: t(lang, 'closing_already_recorded') }
        : { tone: 'info', text: t(lang, 'closing_changed') });
    setEditing(null);
    setReloading(true);
    void load();
  };
  const afterSwitch: Done = (outcome) => {
    setBanner(outcome === 'checked' ? null : outcome === 'saved' ? { tone: 'ok', text: t(lang, 'saved') }
      : outcome === 'already' ? { tone: 'info', text: t(lang, 'till_deduction_already_recorded') }
        : { tone: 'info', text: t(lang, 'till_deduction_changed') });
    setSwitching(null);
    setReloading(true);
    void load();
  };
  const deductionOf = (id: string) => deductions.find((d) => d.facility_id === id);
  const page: PageHooks = { started: () => setBanner(null), doubt: (on) => setHeld((n) => n + (on ? 1 : -1)), held: held > 0 };
  const sets = setsClosings(ctx.viewer, facilityId);

  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'branch_closings')}</h1></header>
      <p className="muted">{t(lang, 'branch_closings_hint')}</p>
      {banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null && failure === null ? <Loading lang={lang} /> : null}
      {reloading && rows !== null ? <Loading lang={lang} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, 'no_branches')}</p> : null}
      {rows !== null && rows.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'facility_code')}</th>
              <th>{lang === 'ar' ? t(lang, 'name_ar') : t(lang, 'name_en')}</th>
              <th>{t(lang, 'closing_time')}</th>
              <th>{t(lang, 'business_day_now')}</th>
              <th>{t(lang, 'time_zone')}</th>
              <th>{t(lang, 'till_deduction')}</th>
              {sets ? <th /> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.facility_id} className={r.status === 'closed' ? 'retired' : undefined}>
                <td className="code"><bdi dir="ltr">{r.code}</bdi></td>
                <td>
                  {localName(lang, r)}
                  {r.status === 'closed' ? <> · <em>{t(lang, 'status_closed')}</em></> : null}
                </td>
                <td>
                  {r.closing === null ? <em>{t(lang, 'no_closing_time')}</em> : (
                    <>
                      <strong><bdi dir="ltr">{r.closing}</bdi></strong>
                      {closesAfterMidnight(r.closing) ? <span className="muted"> · {t(lang, 'closes_after_midnight')}</span> : null}
                    </>
                  )}
                </td>
                <td>{r.business_day === null ? '—' : <bdi dir="ltr">{r.business_day}</bdi>}</td>
                <td dir="ltr">{r.tz_name}</td>
                <td>
                  {(() => {
                    const starts = deductionOf(r.facility_id)?.starts_on ?? null;
                    return starts === null ? <em>{t(lang, 'till_deduction_off')}</em>
                      : <bdi dir="ltr">{t(lang, 'till_deduction_from', { day: starts })}</bdi>;
                  })()}
                </td>
                {sets ? (
                  <td>
                    {closingEditable(sets, r) && !reloading && editing !== r.facility_id ? (
                      <button type="button" disabled={held > 0}
                              onClick={() => { setBanner(null); setSwitching(null); setEditing(r.facility_id); }}>
                        {t(lang, 'set_closing')}
                      </button>
                    ) : null}
                    {tillDeductionEditable(sets, r) && !reloading && switching !== r.facility_id ? (
                      <button type="button" disabled={held > 0}
                              onClick={() => { setBanner(null); setEditing(null); setSwitching(r.facility_id); }}>
                        {t(lang, 'set_till_deduction')}
                      </button>
                    ) : null}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {rows !== null && editing !== null && !reloading ? (() => {
        const row = rows.find((r) => r.facility_id === editing);
        return row === undefined ? null
          : <SetClosing key={row.facility_id} ctx={ctx} row={row} onDone={afterWrite} onCancel={() => setEditing(null)} page={page} />;
      })() : null}
      {rows !== null && switching !== null && !reloading ? (() => {
        const row = rows.find((r) => r.facility_id === switching);
        return row === undefined || row.business_day === null ? null : (
          <SetTillDeduction key={row.facility_id} ctx={ctx} row={row} businessDay={row.business_day}
            deduction={deductionOf(row.facility_id)} onDone={afterSwitch} onCancel={() => setSwitching(null)} page={page} />
        );
      })() : null}
    </section>
  );
}

/**
 * A closing time, typed on the 24-hour clock and sent as 'HH:MM', against the stamp the list
 * read (write.ts: built once, retried as sent). A lost answer is settled by reading the list:
 * the branch's stamp is the decision sent, or it is not.
 */
function SetClosing({ ctx, row, onDone, onCancel, page }: {
  ctx: Ctx; row: BranchClosingRow; onDone: Done; onCancel: () => void; page: PageHooks;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [closing, setClosing] = useState(row.closing ?? '');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(false);
  const w = useWrite(ctx, () => ctx.api.branchClosings(null), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setReason('');
  }, (seen) => closingRecorded(seen as readonly BranchClosingRow[], row.facility_id, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const c = closingInput(closing);
    if (!c.ok) return setProblem(true);
    setProblem(false);
    const id = row.facility_id;
    const body = setClosingBody(ids, { closing: c.value, expectedDecisionId: row.as_of_decision_id, reason });
    void w.run(() => api.setBranchClosing(id, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'set_closing_at', { code: row.code })}</h3>
      <p className="muted">{t(lang, 'set_closing_hint', { tz: row.tz_name })}</p>
      {problem ? <Notice tone="error" text={t(lang, 'closing_bad_time')} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'closing_time')} hint={t(lang, 'closing_input_hint')}>
          <input dir="ltr" inputMode="numeric" required maxLength={5} placeholder="02:00" value={closing}
                 onChange={(e) => setClosing(e.target.value)} />
        </Field>
        <ReasonField lang={lang} value={reason} onChange={setReason} />
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'set_closing')}</button>
        <button type="button" onClick={onCancel}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/**
 * A branch's till sales switch (0076, W3-F): on from a business day typed, never before the
 * branch's own, or a stop; against the stamp the list read (write.ts: built once, retried as
 * sent). A lost answer is settled by reading the switches: the branch's stamp is the decision
 * sent, or it is not.
 */
function SetTillDeduction({ ctx, row, businessDay, deduction, onDone, onCancel, page }: {
  ctx: Ctx; row: BranchClosingRow; businessDay: string; deduction: TillDeductionRow | undefined;
  onDone: Done; onCancel: () => void; page: PageHooks;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [start, setStart] = useState(deduction?.starts_on ?? businessDay);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(false);
  const stamp = deduction?.as_of_decision_id ?? null;
  const isOn = (deduction?.starts_on ?? null) !== null;
  const w = useWrite(ctx, () => ctx.api.tillDeductions(null), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setReason('');
  }, (seen) => tillDeductionRecorded(seen as readonly TillDeductionRow[], row.facility_id, ids.decision_id), undefined, page);

  function send(startsOn: string | null) {
    const id = row.facility_id;
    const body = setTillDeductionBody(ids, { startsOn, expectedDecisionId: stamp, reason });
    void w.run(() => api.setTillDeduction(id, body));
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const d = tillStartInput(start, businessDay);
    if (!d.ok) return setProblem(true);
    setProblem(false);
    send(d.value);
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'set_till_deduction_at', { code: row.code })}</h3>
      <p className="muted">{t(lang, 'till_deduction_hint')}</p>
      {problem ? <Notice tone="error" text={t(lang, 'till_deduction_bad_day', { day: businessDay })} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'till_deduction_start')} hint={t(lang, 'till_deduction_start_hint', { day: businessDay })}>
          <input type="date" dir="ltr" required min={businessDay} value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
        <ReasonField lang={lang} value={reason} onChange={setReason} />
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'till_deduction_switch_on')}</button>
        {isOn ? (
          <button type="button" disabled={w.busy} onClick={() => { page.started?.(); setProblem(false); send(null); }}>
            {t(lang, 'till_deduction_stop')}
          </button>
        ) : null}
        <button type="button" onClick={onCancel}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}
