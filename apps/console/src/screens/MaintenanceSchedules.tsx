import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Failure, MaintenanceSchedule, MaintenanceScheduleRow, SetMaintenanceScheduleInput } from '../api.ts';
import { isDay } from '../branch-order-reports.ts';
import { dayIn } from '../cash-purchases.ts';
import type { Ctx } from '../context.ts';
import { shortId } from '../format.ts';
import { formIds } from '../ids.ts';
import { label, localName, t, type Lang } from '../i18n.ts';
import { isUnanswered, writeOutcome } from '../items.ts';
import {
  JOB_CATEGORIES, JOB_PRIORITIES, MAX_DESCRIPTION, MAX_EVERY_DAYS, MAX_LEAD_DAYS, MAX_REASON, MAX_TITLE, retireScheduleBody,
  scheduleBody, scheduleHoldsDecision, scheduleProblem, setsNewSchedule, type ScheduleFields,
} from '../maintenance.ts';
import { formatRiyadh } from '../transfer-prices.ts';
import type { Done, PageHooks } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

type Banner = { tone: 'ok' | 'info'; text: string } | null;

function facilityName(lang: Lang, r: { facility_code: string; facility_name_en: string; facility_name_ar: string }): string {
  return `${r.facility_code} — ${localName(lang, { name_en: r.facility_name_en, name_ar: r.facility_name_ar })}`;
}

/** Who decided something: the person's own name, or a short id for anyone else (as on every history). */
function personLabel(ctx: Ctx, id: string): string {
  const { lang, data } = ctx;
  return id === data.person.person_id
    ? (localName(lang, { name_en: data.person.full_name_en, name_ar: data.person.full_name_ar }) || shortId(id))
    : shortId(id);
}

/** The schedule's fields, shared by the new form and the change form. */
function ScheduleInputs({ lang, f, set }: { lang: Lang; f: ScheduleFields; set: (next: Partial<ScheduleFields>) => void }) {
  return (
    <>
      <Field label={t(lang, 'mnt_title')}>
        <input type="text" required maxLength={MAX_TITLE} value={f.title} onChange={(e) => set({ title: e.target.value })} />
      </Field>
      <Field label={t(lang, 'mnt_sched_description')}>
        <textarea required maxLength={MAX_DESCRIPTION} rows={3} value={f.description} onChange={(e) => set({ description: e.target.value })} />
      </Field>
      <Field label={t(lang, 'mnt_category')}>
        <select value={f.category} onChange={(e) => set({ category: e.target.value })}>
          {JOB_CATEGORIES.map((c) => <option key={c} value={c}>{label(lang, `mnt_category_${c}`)}</option>)}
        </select>
      </Field>
      <Field label={t(lang, 'mnt_priority')}>
        <select value={f.priority} onChange={(e) => set({ priority: e.target.value })}>
          {JOB_PRIORITIES.map((p) => <option key={p} value={p}>{label(lang, `mnt_priority_${p}`)}</option>)}
        </select>
      </Field>
      <Field label={t(lang, 'mnt_sched_every')} hint={t(lang, 'mnt_sched_every_hint', { max: String(MAX_EVERY_DAYS) })}>
        <input type="text" inputMode="numeric" dir="ltr" required value={f.everyDays} onChange={(e) => set({ everyDays: e.target.value })} />
      </Field>
      <Field label={t(lang, 'mnt_sched_lead')} hint={t(lang, 'mnt_sched_lead_hint', { max: String(MAX_LEAD_DAYS) })}>
        <input type="text" inputMode="numeric" dir="ltr" required value={f.leadDays} onChange={(e) => set({ leadDays: e.target.value })} />
      </Field>
      <Field label={t(lang, 'mnt_sched_next_due')}>
        <input type="date" dir="ltr" required value={f.nextDue} onChange={(e) => set({ nextDue: e.target.value })} />
      </Field>
      <Field label={t(lang, 'reason')} hint={t(lang, 'mnt_reason_optional')}>
        <input type="text" maxLength={MAX_REASON} value={f.reason} onChange={(e) => set({ reason: e.target.value })} />
      </Field>
    </>
  );
}

// --- the list -------------------------------------------------------------------------

/**
 * The schedules where the person works, or organisation-wide (0102's erp.maintenance_schedules()),
 * soonest due first, with the last job each raised. Reading this raises any job now due.
 */
export function SchedulesList({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const facilityId = ctx.facilityId;
  const [rows, setRows] = useState<readonly MaintenanceScheduleRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const now = ++seq.current;
    setRows(null);
    setFailure(null);
    void api.maintenanceSchedules(facilityId).then((answer) => {
      if (now !== seq.current) return;
      if (answer.ok) setRows(answer.value);
      else if (!onFailure(answer)) setFailure(answer);
    });
    return () => {
      seq.current++;
    };
  }, [api, facilityId, onFailure]);

  const offersNew = setsNewSchedule(ctx.maintenance, facilityId);
  return (
    <section>
      <a href="#maintenance">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1>{t(lang, 'mnt_schedules')}</h1>
        <span className="actions">
          {offersNew ? <a className="button primary" href="#maintenance/schedules/new">{t(lang, 'mnt_sched_new')}</a> : null}
        </span>
      </header>
      <p className="muted">{t(lang, 'mnt_sched_hint')}</p>
      {ctx.maintenance.supervises && facilityId === null ? <Notice tone="info" text={t(lang, 'mnt_sched_at_facility')} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : rows.length === 0 ? <p className="muted">{t(lang, 'mnt_sched_none')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'mnt_title')}</th><th>{t(lang, 'facility')}</th><th>{t(lang, 'mnt_sched_every')}</th>
              <th>{t(lang, 'mnt_sched_next_due')}</th><th>{t(lang, 'mnt_sched_last_job')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.maintenance_schedule_id} className={r.status === 'retired' ? 'retired' : undefined}>
                <td>
                  <a href={`#maintenance/schedules/${r.maintenance_schedule_id}`}><bdi>{r.title}</bdi></a>
                  <div className="muted">{label(lang, `mnt_category_${r.category}`)}</div>
                  {r.status === 'retired' ? <div><em>{t(lang, 'mnt_sched_retired')}</em></div> : null}
                </td>
                <td><bdi>{facilityName(lang, r)}</bdi></td>
                <td>{t(lang, 'mnt_sched_every_n', { days: String(r.every_days), lead: String(r.lead_days) })}</td>
                <td><bdi dir="ltr">{r.next_due}</bdi></td>
                <td>
                  {r.last_job_id === null ? null : (
                    <>
                      <a href={`#maintenance/${r.last_job_id}`}>{label(lang, `mnt_state_${r.last_job_state ?? 'reported'}`)}</a>
                      {r.last_raised_for !== null ? <div className="muted"><bdi dir="ltr">{r.last_raised_for}</bdi></div> : null}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

// --- a new schedule ---------------------------------------------------------------------

const BLANK = (today: string): ScheduleFields => ({
  title: '', description: '', category: JOB_CATEGORIES[0], priority: 'normal', everyDays: '30', leadDays: '3', nextDue: today, reason: '',
});

/** A schedule made (0102's erp.set_maintenance_schedule(), stamp null) AT the facility worked at. */
export function ScheduleNew({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id', 'maintenance_schedule_id'] as const));
  const [f, setF] = useState<ScheduleFields>(() => BLANK(dayIn(new Date())));
  const [problem, setProblem] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  // The schedule as first sent: Retry resends exactly this, never the fields as they are now.
  const sent = useRef<SetMaintenanceScheduleInput | null>(null);
  const out = useRef(false);
  const { setLeaveGuard } = ctx;
  useEffect(() => {
    setLeaveGuard(() => f.title.trim() !== '' || f.description.trim() !== '');
    return () => setLeaveGuard(null);
  }, [setLeaveGuard, f.title, f.description]);

  const facilityId = ctx.facilityId;
  if (!setsNewSchedule(ctx.maintenance, facilityId) || facilityId === null) return <Notice tone="info" text={t(lang, 'mnt_sched_at_facility')} />;

  async function send(body: SetMaintenanceScheduleInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.setMaintenanceSchedule(ids.maintenance_schedule_id, body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'saved' || outcome === 'already') {
      setLeaveGuard(null);
      ctx.navigate({ screen: 'maintenance_schedule', maintenanceScheduleId: ids.maintenance_schedule_id },
        outcome === 'already' ? t(lang, 'decision_already_recorded') : t(lang, 'saved'));
      return;
    }
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!answer.ok && !onFailure(answer)) setFailure(answer);
  }

  /** Is the schedule there? Then the lost attempt made it. If not, nothing was made yet: new ids. */
  async function startOver() {
    setBusy(true);
    const found = await api.getMaintenanceSchedule(ids.maintenance_schedule_id);
    setBusy(false);
    if (found.ok) {
      setLeaveGuard(null);
      ctx.navigate({ screen: 'maintenance_schedule', maintenanceScheduleId: ids.maintenance_schedule_id }, t(lang, 'decision_already_recorded'));
    } else if (found.status === 'not_found') {
      setIds(formIds(['decision_id', 'maintenance_schedule_id'] as const));
      sent.current = null;
      setInDoubt(false);
      setFailure(null);
    } else if (!onFailure(found)) {
      setFailure(found);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (facilityId === null) return;
    const wrong = scheduleProblem(f, dayIn(new Date()), isDay);
    if (wrong !== null) return setProblem(t(lang, wrong));
    setProblem(null);
    const body = scheduleBody(ids, facilityId, null, f);
    void send(body);
  }

  return (
    <section>
      <a href="#maintenance/schedules">{t(lang, 'back')}</a>
      <h1>{t(lang, 'mnt_sched_new')}</h1>
      <p className="muted">{t(lang, 'mnt_sched_new_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <form className="form" onSubmit={submit}>
        <fieldset className="plain" disabled={inDoubt || busy}>
          <ScheduleInputs lang={lang} f={f} set={(next) => setF((cur) => ({ ...cur, ...next }))} />
          <button type="submit" className="primary" disabled={busy}>{busy ? t(lang, 'saving') : t(lang, 'mnt_sched_new')}</button>
        </fieldset>
      </form>
    </section>
  );
}

// --- one schedule ----------------------------------------------------------------------

/**
 * One schedule whole (0102's erp.get_maintenance_schedule()): what is done, where, how often,
 * when next, and every decision about it, each job raised linked. The supervisor changes it or
 * retires it against the decision read.
 */
export function SchedulePage({ ctx, maintenanceScheduleId }: { ctx: Ctx; maintenanceScheduleId: string }) {
  const { api, lang, onFailure } = ctx;
  const [schedule, setSchedule] = useState<MaintenanceSchedule | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  // While one form has a request out or in doubt, the other is held.
  const [held, setHeld] = useState(0);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const now = ++seq.current;
    const answer = await api.getMaintenanceSchedule(maintenanceScheduleId);
    if (now !== seq.current) return;
    if (answer.ok) {
      setSchedule(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure, maintenanceScheduleId]);

  useEffect(() => {
    setSchedule(null);
    setBanner(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  if (schedule === null) {
    return (
      <section>
        <a href="#maintenance/schedules">{t(lang, 'back')}</a>
        {failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />}
      </section>
    );
  }

  const onDone: Done = (outcome) => {
    setBanner(outcome === 'checked' ? null : outcome === 'already' ? { tone: 'info', text: t(lang, 'decision_already_recorded') }
      : { tone: 'ok', text: t(lang, 'saved') });
    void load();
  };
  const page: PageHooks = { started: () => setBanner(null), doubt: (on) => setHeld((n) => n + (on ? 1 : -1)), held: held > 0 };
  const changes = ctx.maintenance.supervises && schedule.status === 'active';
  return (
    <section>
      <a href="#maintenance/schedules">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1><bdi>{schedule.title}</bdi>{schedule.status === 'retired' ? <> · <em>{t(lang, 'mnt_sched_retired')}</em></> : null}</h1>
      </header>
      {banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      <dl className="facts">
        <dt>{t(lang, 'facility')}</dt><dd><bdi>{facilityName(lang, schedule)}</bdi></dd>
        <dt>{t(lang, 'mnt_category')}</dt><dd>{label(lang, `mnt_category_${schedule.category}`)}</dd>
        <dt>{t(lang, 'mnt_priority')}</dt><dd>{label(lang, `mnt_priority_${schedule.priority}`)}</dd>
        <dt>{t(lang, 'mnt_sched_description')}</dt><dd><bdi className="multiline">{schedule.description}</bdi></dd>
        <dt>{t(lang, 'mnt_sched_every')}</dt>
        <dd>{t(lang, 'mnt_sched_every_n', { days: String(schedule.every_days), lead: String(schedule.lead_days) })}</dd>
        <dt>{t(lang, 'mnt_sched_next_due')}</dt><dd><bdi dir="ltr">{schedule.next_due}</bdi></dd>
      </dl>

      {changes ? <ChangeSchedule key={schedule.as_of_decision_id} ctx={ctx} schedule={schedule} onDone={onDone} page={page} /> : null}
      {changes ? <RetireSchedule key={`retire-${schedule.as_of_decision_id}`} ctx={ctx} schedule={schedule} onDone={onDone} page={page} /> : null}

      <h2>{t(lang, 'history')}</h2>
      <table className="table">
        <thead>
          <tr><th>{t(lang, 'decided_at')}</th><th>{t(lang, 'mnt_decision')}</th><th>{t(lang, 'reason')}</th><th>{t(lang, 'decided_by')}</th></tr>
        </thead>
        <tbody>
          {schedule.history.map((h) => (
            <tr key={h.decision_id}>
              <td>{formatRiyadh(lang, h.decided_at)}</td>
              <td>
                {label(lang, `mnt_kind_${h.kind}`)}
                {h.kind === 'schedule_set' ? (
                  <div className="muted">
                    <bdi>{h.title}</bdi> · {label(lang, `mnt_category_${h.category}`)} · {label(lang, `mnt_priority_${h.priority}`)}
                    {' · '}{t(lang, 'mnt_sched_every_n', { days: String(h.every_days), lead: String(h.lead_days) })}
                  </div>
                ) : null}
                <div className="muted">
                  {h.maintenance_job_id !== null ? <><a href={`#maintenance/${h.maintenance_job_id}`}>{t(lang, 'mnt_sched_job')}</a> · </> : null}
                  {h.raised_for !== null ? <><bdi dir="ltr">{h.raised_for}</bdi> → </> : null}
                  <bdi dir="ltr">{h.next_due}</bdi>
                </div>
              </td>
              <td>{h.reason === null ? null : <bdi>{h.reason}</bdi>}</td>
              <td dir="ltr" title={h.actor_id}>{personLabel(ctx, h.actor_id)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Change a schedule, against the decision read (0102's erp.set_maintenance_schedule()). Its facility stays. */
function ChangeSchedule({ ctx, schedule, onDone, page }: { ctx: Ctx; schedule: MaintenanceSchedule; onDone: Done; page: PageHooks }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const from = (): ScheduleFields => ({
    title: schedule.title, description: schedule.description, category: schedule.category, priority: schedule.priority,
    everyDays: String(schedule.every_days), leadDays: String(schedule.lead_days), nextDue: schedule.next_due, reason: '',
  });
  const [f, setF] = useState<ScheduleFields>(from);
  const [problem, setProblem] = useState<string | null>(null);
  const w = useWrite(ctx, () => ctx.api.getMaintenanceSchedule(schedule.maintenance_schedule_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
  }, (seen) => scheduleHoldsDecision(seen, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const wrong = scheduleProblem(f, dayIn(new Date()), isDay);
    if (wrong !== null) return setProblem(t(lang, wrong));
    setProblem(null);
    const id = schedule.maintenance_schedule_id;
    const body = scheduleBody(ids, schedule.facility_id, schedule.as_of_decision_id, f);
    void w.run(() => api.setMaintenanceSchedule(id, body));
  }

  if (!open) {
    return (
      <p className="actions">
        <button type="button" className="primary" disabled={page.held === true}
          onClick={() => { setF(from()); setOpen(true); }}>{t(lang, 'mnt_sched_change')}</button>
      </p>
    );
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'mnt_sched_change_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <ScheduleInputs lang={lang} f={f} set={(next) => setF((cur) => ({ ...cur, ...next }))} />
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'mnt_sched_change')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** Retire a schedule, saying why (0102's erp.retire_maintenance_schedule()). Jobs it raised stand. */
function RetireSchedule({ ctx, schedule, onDone, page }: { ctx: Ctx; schedule: MaintenanceSchedule; onDone: Done; page: PageHooks }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const w = useWrite(ctx, () => ctx.api.getMaintenanceSchedule(schedule.maintenance_schedule_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setReason('');
  }, (seen) => scheduleHoldsDecision(seen, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const id = schedule.maintenance_schedule_id;
    const body = retireScheduleBody(ids, schedule.as_of_decision_id, reason);
    void w.run(() => api.retireMaintenanceSchedule(id, body));
  }

  if (!open) {
    return (
      <p className="actions">
        <button type="button" className="danger" disabled={page.held === true}
          onClick={() => { setReason(''); setOpen(true); }}>{t(lang, 'mnt_sched_retire')}</button>
      </p>
    );
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'mnt_sched_retire_hint')}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'reason')}>
          <input type="text" required maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="danger" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'mnt_sched_retire')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}
