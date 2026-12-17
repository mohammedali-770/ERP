import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  Failure, Item, MaintenanceAssetRow, MaintenanceBill, MaintenanceContractor, MaintenanceJob, MaintenanceJobPart, MaintenanceJobRow,
  MaintenanceTechnician, ReportMaintenanceJobInput,
} from '../api.ts';
import { isDay } from '../branch-order-reports.ts';
import { dayIn } from '../cash-purchases.ts';
import type { Ctx } from '../context.ts';
import { shortId } from '../format.ts';
import { formIds } from '../ids.ts';
import { label, localName, t, type Lang } from '../i18n.ts';
import { isUnanswered, unitName, writeOutcome } from '../items.ts';
import {
  assignBody, decideJobBody, holdsPart, JOB_CATEGORIES, JOB_PAGE, JOB_PRIORITIES, JOB_STATES, jobActions, jobHoldsDecision, MAX_DESCRIPTION,
  MAX_REASON, MAX_RESOLUTION, MAX_TITLE, partsBody, partsOffered, reportBody, workBody, type JobAction,
  billBody, billProblem, billsOffered, copyUrl, holdsBill, holdsVoid, MAX_BILL_NUMBER, MAX_WORK_DONE, type PreparedCopy,
} from '../maintenance.ts';
import { formatMinor } from '../transfer-prices.ts';
import { photoSize } from '../delivery-photos.ts';
import { readCopy } from './MaintenanceLicenses.tsx';
import { formatQuantity, stockLines, WOULD_GO_NEGATIVE } from '../stock.ts';
import { formatRiyadh } from '../transfer-prices.ts';
import type { Done, PageHooks } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { basePack, ItemFinder, Lines, problemText, type FormLine } from './StockEntry.tsx';
import { useWrite } from './useWrite.tsx';
import { quietRead } from '../refresh.ts';

type Banner = { tone: 'ok' | 'info'; text: string } | null;
/** Which door a job page was opened from: its back link returns there. */
type From = 'jobs' | 'mine';

/** Who decided something: the person's own name, or a short id for anyone else (as on every history). */
function personLabel(ctx: Ctx, id: string): string {
  const { lang, data } = ctx;
  return id === data.person.person_id
    ? (localName(lang, { name_en: data.person.full_name_en, name_ar: data.person.full_name_ar }) || shortId(id))
    : shortId(id);
}

function facilityName(lang: Lang, r: { facility_code: string; facility_name_en: string; facility_name_ar: string }): string {
  return `${r.facility_code} — ${localName(lang, { name_en: r.facility_name_en, name_ar: r.facility_name_ar })}`;
}

function technicianName(lang: Lang, r: { technician_name_en: string | null; technician_name_ar: string | null }): string {
  return localName(lang, { name_en: r.technician_name_en, name_ar: r.technician_name_ar });
}

function StateText({ lang, state }: { lang: Lang; state: string }) {
  const text = label(lang, `mnt_state_${state}`);
  return state === 'reported' || state === 'done' ? <strong>{text}</strong> : state === 'cancelled' ? <em>{text}</em> : <>{text}</>;
}

// --- the lists -----------------------------------------------------------------

/**
 * Jobs, newest first: every job where the person works, or organisation-wide (0100's
 * erp.maintenance_jobs()), or only the jobs given to the person (erp.my_maintenance_jobs()).
 */
function JobTable({ ctx, mine }: { ctx: Ctx; mine: boolean }) {
  const { api, lang, onFailure } = ctx;
  const facilityId = ctx.facilityId;
  const [state, setState] = useState('');
  const [rows, setRows] = useState<readonly MaintenanceJobRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // Only the newest load may draw, as on the other lists.
  const seq = useRef(0);

  const ask = useCallback((before: string | null) => {
    const q = { state: state === '' ? null : state, before, limit: JOB_PAGE };
    return mine ? api.myMaintenanceJobs(q) : api.maintenanceJobs({ ...q, facilityId });
  }, [api, facilityId, mine, state]);

  // The refresh tick (refresh.ts): read again quietly on it, keeping the rows shown, and never
  // while older pages the person opened are shown, which a first page would fold away.
  const lastTick = useRef(ctx.refreshTick);
  const paged = useRef(false);
  // An older page still being read: a quiet read now would drop its answer and leave the button held.
  const paging = useRef(false);

  useEffect(() => {
    const quiet = quietRead(lastTick.current, ctx.refreshTick);
    lastTick.current = ctx.refreshTick;
    if (quiet && (paged.current || paging.current)) return;
    paged.current = false;
    const now = ++seq.current;
    if (!quiet) {
      setRows(null);
      setNext(null);
      setFailure(null);
      setLoadingMore(false);
    }
    void ask(null).then((answer) => {
      if (now !== seq.current) return;
      if (answer.ok) {
        setRows(answer.value.jobs);
        setNext(answer.value.next_before);
      } else if (!onFailure(answer)) {
        setFailure(answer);
      }
    });
    return () => {
      seq.current++;
    };
  }, [ask, onFailure, ctx.refreshTick]);

  async function older() {
    if (next === null) return;
    const now = seq.current;
    setLoadingMore(true);
    paging.current = true;
    const answer = await ask(next);
    paging.current = false;
    if (now !== seq.current) return;
    setLoadingMore(false);
    if (answer.ok) {
      paged.current = true;
      setRows((current) => [...(current ?? []), ...answer.value.jobs]);
      setNext(answer.value.next_before);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }

  const base = mine ? '#my_jobs' : '#maintenance';
  return (
    <>
      <div className="filters">
        <Field label={t(lang, 'mnt_state')}>
          <select value={state} onChange={(e) => setState(e.target.value)}>
            <option value="">{t(lang, 'mnt_state_all')}</option>
            {JOB_STATES.map((s) => <option key={s} value={s}>{label(lang, `mnt_state_${s}`)}</option>)}
          </select>
        </Field>
      </div>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : rows.length === 0 ? <p className="muted">{t(lang, 'mnt_none')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'mnt_no')}</th><th>{t(lang, 'mnt_title')}</th><th>{t(lang, 'facility')}</th>
              <th>{t(lang, 'mnt_priority')}</th><th>{t(lang, 'mnt_state')}</th><th>{t(lang, 'mnt_technician')}</th><th>{t(lang, 'mnt_due_on')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.maintenance_job_id} className={r.state === 'cancelled' || r.state === 'closed' ? 'retired' : undefined}>
                <td><a href={`${base}/${r.maintenance_job_id}`} dir="ltr">{r.job_no}</a></td>
                <td><bdi>{r.title}</bdi><div className="muted">{label(lang, `mnt_category_${r.category}`)}</div></td>
                <td><bdi>{facilityName(lang, r)}</bdi></td>
                <td>{label(lang, `mnt_priority_${r.priority}`)}</td>
                <td><StateText lang={lang} state={r.state} /></td>
                <td>{r.technician_id === null ? null : <bdi>{technicianName(lang, r)}</bdi>}</td>
                <td>
                  {r.due_on === null ? null : <bdi dir="ltr">{r.due_on}</bdi>}
                  {r.overdue ? <div><strong>{t(lang, 'mnt_overdue')}</strong></div> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {next !== null ? (
        <button type="button" onClick={() => void older()} disabled={loadingMore}>{loadingMore ? t(lang, 'loading') : t(lang, 'older')}</button>
      ) : null}
    </>
  );
}

/** "Maintenance jobs": every job where the person works, or organisation-wide. */
export function JobsList({ ctx }: { ctx: Ctx }) {
  const { lang } = ctx;
  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'maintenance_jobs')}</h1>
        <span className="actions">
          <a className="button" href="#maintenance/schedules">{t(lang, 'mnt_schedules')}</a>
          <a className="button" href="#maintenance/licenses">{t(lang, 'mnt_licenses')}</a>
          <a className="button" href="#maintenance/assets">{t(lang, 'mnt_assets')}</a>
          {ctx.maintenance.readsCosts ? <a className="button" href="#maintenance/costs">{t(lang, 'mnt_costs')}</a> : null}
          {ctx.maintenance.reports ? <a className="button primary" href="#maintenance/new">{t(lang, 'mnt_report')}</a> : null}
        </span>
      </header>
      <p className="muted">{t(lang, 'mnt_hint')}</p>
      {!ctx.maintenance.reports && ctx.facilityId === null && ctx.maintenance.holdsJobs
        ? <Notice tone="info" text={t(lang, 'mnt_report_at_facility')} /> : null}
      <JobTable ctx={ctx} mine={false} />
    </section>
  );
}

/** "My jobs": only the jobs given to the person signed in. */
export function MyJobs({ ctx }: { ctx: Ctx }) {
  const { lang } = ctx;
  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'my_jobs')}</h1></header>
      <p className="muted">{t(lang, 'mnt_mine_hint')}</p>
      <JobTable ctx={ctx} mine />
    </section>
  );
}

// --- reporting one ---------------------------------------------------------------

/**
 * A problem reported (0100's erp.report_maintenance_job()), AT the facility worked at: what is
 * wrong, its kind and how urgent it is. Who works on it is the supervisor's to say.
 */
export function JobNew({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id', 'maintenance_job_id'] as const));
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<string>(JOB_CATEGORIES[0]);
  const [priority, setPriority] = useState<string>('normal');
  // The vehicle or equipment it is about, chosen from those kept here (0104); '' for none.
  const [assetId, setAssetId] = useState('');
  const [assets, setAssets] = useState<readonly MaintenanceAssetRow[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  // The report as first sent: Retry resends exactly this, never the fields as they are now.
  const sent = useRef<ReportMaintenanceJobInput | null>(null);
  // One request at a time: two quick Enters sent the same id twice (found in review, on stock).
  const out = useRef(false);
  // Anything typed is work: every way out of the page asks first (leave.ts).
  const { setLeaveGuard } = ctx;
  useEffect(() => {
    setLeaveGuard(() => title.trim() !== '' || description.trim() !== '');
    return () => setLeaveGuard(null);
  }, [setLeaveGuard, title, description]);

  const facilityId = ctx.facilityId;
  // The assets kept here, active ones only. A refusal leaves the list empty: a report needs none.
  useEffect(() => {
    if (facilityId === null || !ctx.maintenance.reports) return;
    let live = true;
    void api.maintenanceAssets(facilityId).then((answer) => {
      if (live && answer.ok) setAssets(answer.value.filter((a) => a.status === 'active'));
    });
    return () => {
      live = false;
    };
  }, [api, facilityId, ctx.maintenance.reports]);
  if (!ctx.maintenance.reports || facilityId === null) return <Notice tone="info" text={t(lang, 'mnt_report_at_facility')} />;

  async function send(body: ReportMaintenanceJobInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.reportMaintenanceJob(body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'saved' || outcome === 'already') {
      setLeaveGuard(null);
      ctx.navigate({ screen: 'maintenance_job', maintenanceJobId: body.maintenance_job_id },
        outcome === 'already' ? t(lang, 'decision_already_recorded') : t(lang, 'saved'));
      return;
    }
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!answer.ok && !onFailure(answer)) setFailure(answer);
  }

  /** Is the job there? Then the lost attempt reported it. If not, nothing was reported yet: new ids. */
  async function startOver() {
    setBusy(true);
    const found = await api.getMaintenanceJob(ids.maintenance_job_id);
    setBusy(false);
    if (found.ok) {
      setLeaveGuard(null);
      ctx.navigate({ screen: 'maintenance_job', maintenanceJobId: ids.maintenance_job_id }, t(lang, 'decision_already_recorded'));
    } else if (found.status === 'not_found') {
      setIds(formIds(['decision_id', 'maintenance_job_id'] as const));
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
    const body = reportBody(ids, facilityId, { title, description, category, priority, assetId });
    void send(body);
  }

  return (
    <section>
      <a href="#maintenance">{t(lang, 'back')}</a>
      <h1>{t(lang, 'mnt_report')}</h1>
      <p className="muted">{t(lang, 'mnt_report_hint')}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <form className="form" onSubmit={submit}>
        {/* Locked while a request is out, not only once it is in doubt: what Retry resends is what was on screen. */}
        <fieldset className="plain" disabled={inDoubt || busy}>
          <Field label={t(lang, 'mnt_title')}>
            <input type="text" required maxLength={MAX_TITLE} value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label={t(lang, 'mnt_description')} hint={t(lang, 'mnt_description_hint')}>
            <textarea required maxLength={MAX_DESCRIPTION} rows={4} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          {assets.length > 0 ? (
            <Field label={t(lang, 'mnt_asset_about')} hint={t(lang, 'mnt_reason_optional')}>
              <select value={assetId} onChange={(e) => setAssetId(e.target.value)}>
                <option value="">{t(lang, 'mnt_asset_about_none')}</option>
                {assets.map((a) => <option key={a.maintenance_asset_id} value={a.maintenance_asset_id}>{`${a.code} — ${a.name}`}</option>)}
              </select>
            </Field>
          ) : null}
          <Field label={t(lang, 'mnt_category')}>
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              {JOB_CATEGORIES.map((c) => <option key={c} value={c}>{label(lang, `mnt_category_${c}`)}</option>)}
            </select>
          </Field>
          <Field label={t(lang, 'mnt_priority')}>
            <select value={priority} onChange={(e) => setPriority(e.target.value)}>
              {JOB_PRIORITIES.map((p) => <option key={p} value={p}>{label(lang, `mnt_priority_${p}`)}</option>)}
            </select>
          </Field>
          <button type="submit" className="primary" disabled={busy}>{busy ? t(lang, 'saving') : t(lang, 'mnt_report')}</button>
        </fieldset>
      </form>
    </section>
  );
}

// --- one job -----------------------------------------------------------------------

/**
 * One job whole (0100's erp.get_maintenance_job()): what was reported, where, who it is given
 * to and by when, what was done, and every decision about it. What is offered is jobActions'.
 */
export function JobPage({ ctx, maintenanceJobId, from = 'jobs' }: { ctx: Ctx; maintenanceJobId: string; from?: From }) {
  const { api, lang, data, onFailure } = ctx;
  const [job, setJob] = useState<MaintenanceJob | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  // How many of the page's forms have a request out or in doubt: while one does, the others
  // are held, so a decision made on one cannot unmount another whose outcome is not settled.
  const [held, setHeld] = useState(0);
  const seq = useRef(0);
  const back = from === 'mine' ? '#my_jobs' : '#maintenance';

  const load = useCallback(async () => {
    const now = ++seq.current;
    const answer = await api.getMaintenanceJob(maintenanceJobId);
    if (now !== seq.current) return;
    if (answer.ok) {
      setJob(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure, maintenanceJobId]);

  useEffect(() => {
    setJob(null);
    setBanner(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  if (job === null) {
    return (
      <section>
        <a href={back}>{t(lang, 'back')}</a>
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
  const actions = jobActions(job, data.person.person_id, ctx.maintenance);
  const ownDone = job.state === 'done' && job.done_by === data.person.person_id && ctx.maintenance.supervises;
  return (
    <section>
      <a href={back}>{t(lang, 'back')}</a>
      <header className="page-header">
        <h1><bdi dir="ltr">{job.job_no}</bdi> · <bdi>{job.title}</bdi> · <StateText lang={lang} state={job.state} /></h1>
      </header>
      {banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {job.overdue ? <Notice tone="error" text={t(lang, 'mnt_overdue_hint', { day: job.due_on ?? '' })} /> : null}
      {ownDone ? <Notice tone="info" text={t(lang, 'mnt_own_done')} /> : null}
      <dl className="facts">
        <dt>{t(lang, 'facility')}</dt><dd><bdi>{facilityName(lang, job)}</bdi></dd>
        <dt>{t(lang, 'mnt_category')}</dt><dd>{label(lang, `mnt_category_${job.category}`)}</dd>
        <dt>{t(lang, 'mnt_priority')}</dt><dd>{label(lang, `mnt_priority_${job.priority}`)}</dd>
        <dt>{t(lang, 'mnt_description')}</dt><dd><bdi className="multiline">{job.description}</bdi></dd>
        <dt>{t(lang, 'mnt_reported')}</dt>
        <dd>
          {formatRiyadh(lang, job.reported_at)} · <bdi>{localName(lang, { name_en: job.reported_by_name_en, name_ar: job.reported_by_name_ar })}</bdi>
        </dd>
        {job.technician_id !== null ? <><dt>{t(lang, 'mnt_technician')}</dt><dd><bdi>{technicianName(lang, job)}</bdi></dd></> : null}
        {job.due_on !== null ? <><dt>{t(lang, 'mnt_due_on')}</dt><dd><bdi dir="ltr">{job.due_on}</bdi></dd></> : null}
        {job.resolution !== null ? <><dt>{t(lang, 'mnt_resolution')}</dt><dd><bdi className="multiline">{job.resolution}</bdi></dd></> : null}
      </dl>

      {actions.includes('assign') ? <AssignJob ctx={ctx} job={job} onDone={onDone} page={page} /> : null}
      {actions.filter((a): a is 'start' | 'done' => a === 'start' || a === 'done')
        .map((a) => <WorkJob key={a} ctx={ctx} job={job} step={a} onDone={onDone} page={page} />)}
      {actions.filter((a): a is 'close' | 'reopen' | 'cancel' => a === 'close' || a === 'reopen' || a === 'cancel')
        .map((a) => <DecideJob key={a} ctx={ctx} job={job} step={a} onDone={onDone} page={page} />)}

      <JobParts ctx={ctx} job={job} onDone={onDone} page={page} />
      <JobBills ctx={ctx} job={job} onDone={onDone} page={page} />

      <h2>{t(lang, 'history')}</h2>
      <table className="table">
        <thead>
          <tr><th>{t(lang, 'decided_at')}</th><th>{t(lang, 'mnt_decision')}</th><th>{t(lang, 'reason')}</th><th>{t(lang, 'decided_by')}</th></tr>
        </thead>
        <tbody>
          {job.history.map((h) => (
            <tr key={h.decision_id}>
              <td>{formatRiyadh(lang, h.decided_at)}</td>
              <td>
                {label(lang, `mnt_kind_${h.kind}`)}
                {h.technician_id !== null && h.kind === 'job_assigned' ? (
                  <div className="muted">
                    <span dir="ltr" title={h.technician_id}>{personLabel(ctx, h.technician_id)}</span>
                    {h.due_on !== null ? <> · <bdi dir="ltr">{h.due_on}</bdi></> : null}
                    {h.priority !== null ? <> · {label(lang, `mnt_priority_${h.priority}`)}</> : null}
                  </div>
                ) : h.due_on !== null ? <div className="muted"><bdi dir="ltr">{h.due_on}</bdi></div> : null}
                {h.resolution !== null ? <div className="muted"><bdi>{h.resolution}</bdi></div> : null}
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

/**
 * Give a job out, or move it to another technician, priority or day (0100's
 * erp.assign_maintenance_job()). The technicians offered are 0100's list, with their open jobs.
 */
function AssignJob({ ctx, job, onDone, page }: { ctx: Ctx; job: MaintenanceJob; onDone: Done; page: PageHooks }) {
  const { api, lang, onFailure } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [technicians, setTechnicians] = useState<readonly MaintenanceTechnician[] | null>(null);
  const [listFailure, setListFailure] = useState<Failure | null>(null);
  const [technicianId, setTechnicianId] = useState(job.technician_id ?? '');
  const [priority, setPriority] = useState(job.priority);
  const [dueOn, setDueOn] = useState(job.due_on ?? dayIn(new Date()));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const w = useWrite(ctx, () => ctx.api.getMaintenanceJob(job.maintenance_job_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setReason('');
  }, (seen) => jobHoldsDecision(seen, ids.decision_id), undefined, page);

  useEffect(() => {
    if (!open || technicians !== null) return;
    let live = true;
    void api.maintenanceTechnicians().then((answer) => {
      if (!live) return;
      if (answer.ok) setTechnicians(answer.value);
      else if (!onFailure(answer)) setListFailure(answer);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, open, technicians]);

  function submit(e: FormEvent) {
    e.preventDefault();
    // Refused here or by the route, the earlier word on the page is not this attempt's answer.
    page.started?.();
    if (technicianId === '') return setProblem(t(lang, 'mnt_choose_technician'));
    if (!isDay(dueOn.trim())) return setProblem(t(lang, 'mnt_bad_due_on'));
    setProblem(null);
    const id = job.maintenance_job_id;
    const body = assignBody(ids, { technicianId, priority, dueOn, reason });
    void w.run(() => api.assignMaintenanceJob(id, body));
  }

  const verb = job.technician_id === null ? 'mnt_assign' : 'mnt_reassign';
  if (!open) {
    return (
      <p className="actions">
        <button type="button" className="primary" disabled={page.held === true}
          onClick={() => { setReason(''); setOpen(true); }}>{t(lang, verb)}</button>
      </p>
    );
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'mnt_assign_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {listFailure ? <FailureNotice lang={lang} failure={listFailure} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'mnt_technician')}>
          <select required value={technicianId} onChange={(e) => setTechnicianId(e.target.value)}>
            <option value="">{technicians === null ? t(lang, 'loading') : t(lang, 'mnt_choose_technician')}</option>
            {(technicians ?? []).map((p) => (
              <option key={p.person_id} value={p.person_id}>
                {p.employee_number} — {localName(lang, { name_en: p.full_name_en, name_ar: p.full_name_ar })}
                {' '}({t(lang, 'mnt_open_jobs', { count: p.open_jobs })})
              </option>
            ))}
          </select>
        </Field>
        <Field label={t(lang, 'mnt_priority')}>
          <select value={priority} onChange={(e) => setPriority(e.target.value)}>
            {JOB_PRIORITIES.map((p) => <option key={p} value={p}>{label(lang, `mnt_priority_${p}`)}</option>)}
          </select>
        </Field>
        <Field label={t(lang, 'mnt_due_on')}>
          <input type="date" dir="ltr" required value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
        </Field>
        <Field label={t(lang, 'reason')} hint={t(lang, 'mnt_reason_optional')}>
          <input type="text" maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, verb)}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/**
 * The technician's two steps (0100's erp.work_maintenance_job()): started, and done with what
 * was done. The technician is the token, never named.
 */
function WorkJob({ ctx, job, step, onDone, page }: {
  ctx: Ctx; job: MaintenanceJob; step: 'start' | 'done'; onDone: Done; page: PageHooks;
}) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [resolution, setResolution] = useState('');
  const w = useWrite(ctx, () => ctx.api.getMaintenanceJob(job.maintenance_job_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setResolution('');
  }, (seen) => jobHoldsDecision(seen, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    const id = job.maintenance_job_id;
    if (step === 'start') {
      const body = workBody(ids, 'start', '');
      void w.run(() => api.startMaintenanceJob(id, body));
    } else {
      const body = workBody(ids, 'done', resolution);
      void w.run(() => api.doneMaintenanceJob(id, body));
    }
  }

  if (!open) {
    return (
      <p className="actions">
        <button type="button" className="primary" disabled={page.held === true}
          onClick={() => { setResolution(''); setOpen(true); }}>{t(lang, `mnt_${step}`)}</button>
      </p>
    );
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, `mnt_${step}_hint`)}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        {step === 'done' ? (
          <Field label={t(lang, 'mnt_resolution')}>
            <textarea required maxLength={MAX_RESOLUTION} rows={3} value={resolution} onChange={(e) => setResolution(e.target.value)} />
          </Field>
        ) : null}
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, `mnt_${step}`)}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/**
 * The supervisor's decisions on a job (0100's erp.decide_maintenance_job()): close what is
 * done, never by whoever did it; send it back with a new day and why; cancel it with why.
 */
function DecideJob({ ctx, job, step, onDone, page }: {
  ctx: Ctx; job: MaintenanceJob; step: Extract<JobAction, 'close' | 'reopen' | 'cancel'>; onDone: Done; page: PageHooks;
}) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [dueOn, setDueOn] = useState(() => dayIn(new Date()));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const w = useWrite(ctx, () => ctx.api.getMaintenanceJob(job.maintenance_job_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setReason('');
  }, (seen) => jobHoldsDecision(seen, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    if (step === 'reopen' && !isDay(dueOn.trim())) return setProblem(t(lang, 'mnt_bad_due_on'));
    setProblem(null);
    const id = job.maintenance_job_id;
    if (step === 'close') {
      const body = decideJobBody(ids, 'close', { dueOn, reason });
      void w.run(() => api.closeMaintenanceJob(id, body));
    } else if (step === 'reopen') {
      const body = decideJobBody(ids, 'reopen', { dueOn, reason });
      void w.run(() => api.reopenMaintenanceJob(id, body));
    } else {
      const body = decideJobBody(ids, 'cancel', { dueOn, reason });
      void w.run(() => api.cancelMaintenanceJob(id, body));
    }
  }

  const tone = step === 'close' ? 'primary' : 'danger';
  if (!open) {
    return (
      <p className="actions">
        <button type="button" className={tone} disabled={page.held === true}
          onClick={() => { setReason(''); setOpen(true); }}>{t(lang, `mnt_${step}`)}</button>
      </p>
    );
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, `mnt_${step}_hint`)}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        {step === 'reopen' ? (
          <Field label={t(lang, 'mnt_due_on')}>
            <input type="date" dir="ltr" required value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
          </Field>
        ) : null}
        {step === 'close' ? (
          <Field label={t(lang, 'reason')} hint={t(lang, 'mnt_reason_optional')}>
            <input type="text" maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        ) : (
          <Field label={t(lang, 'reason')}>
            <input type="text" required maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        <button type="submit" className={tone} disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, `mnt_${step}`)}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/**
 * The spare parts used on a job (0106, ADR-0114): ordinary stock items, taken out of the job's
 * facility's stock (owner answer Q5). Read by whoever reads the job; handed over by the storekeeper
 * (owner answer Q6), offered only where stock may be changed AT the facility worked at and the job
 * is of that facility and still open. Taking a part back is a reversal on the stock screens.
 */
function JobParts({ ctx, job, onDone, page }: { ctx: Ctx; job: MaintenanceJob; onDone: Done; page: PageHooks }) {
  const { api, lang, data, onFailure } = ctx;
  const [parts, setParts] = useState<readonly MaintenanceJobPart[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  // Moved by an issue this page made, so the list is read again with it in.
  const [reads, setReads] = useState(0);

  useEffect(() => {
    let live = true;
    void api.maintenanceJobParts(job.maintenance_job_id).then((answer) => {
      if (!live) return;
      if (answer.ok) {
        setParts(answer.value);
        setFailure(null);
      } else if (!onFailure(answer)) {
        setFailure(answer);
      }
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, job.maintenance_job_id, reads]);

  const offered = partsOffered(job, ctx.facilityId, ctx.stockWritable);
  return (
    <>
      <h2>{t(lang, 'mnt_parts')}</h2>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {parts === null && failure === null ? <Loading lang={lang} /> : null}
      {parts !== null && parts.length === 0 ? <p className="muted">{t(lang, 'mnt_parts_none')}</p> : null}
      {parts !== null && parts.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'decided_at')}</th><th>{t(lang, 'item_code')}</th><th>{t(lang, 'quantity')}</th>
              <th>{t(lang, 'decided_by')}</th>
            </tr>
          </thead>
          <tbody>
            {parts.map((p) => (
              <tr key={`${p.stock_decision_id}:${p.line_no}`}>
                <td>{formatRiyadh(lang, p.issued_at)}</td>
                <td>
                  <bdi dir="ltr">{p.item_code}</bdi> — <bdi>{localName(lang, { name_en: p.item_name_en, name_ar: p.item_name_ar })}</bdi>
                  {p.reversed ? <div className="muted">{t(lang, 'mnt_part_taken_back')}</div> : null}
                </td>
                <td><bdi dir="ltr">{formatQuantity(p.quantity)}</bdi> {unitName(lang, data.units, p.unit_key)}</td>
                <td dir="ltr" title={p.issued_by}>{personLabel(ctx, p.issued_by)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {offered ? (
        <IssueParts ctx={ctx} job={job} page={page}
          onDone={(outcome) => { setReads((n) => n + 1); onDone(outcome); }} />
      ) : null}
    </>
  );
}

/** Hand parts over for a job: found among the facility's items, each a pack and a quantity, all out. */
function IssueParts({ ctx, job, onDone, page }: { ctx: Ctx; job: MaintenanceJob; onDone: Done; page: PageHooks }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [lines, setLines] = useState<readonly FormLine[]>([]);
  const [override, setOverride] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const w = useWrite(ctx, () => ctx.api.maintenanceJobParts(job.maintenance_job_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setLines([]);
    setOverride('');
  }, (seen) => holdsPart(seen, ids.decision_id), undefined, page);

  function add(item: Item) {
    setLines((ls) => [...ls, { key: crypto.randomUUID(), item, itemUnitId: basePack(item), quantity: '', direction: '' }]);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    // Every line goes out (0106): built as a write-off's are, with no direction; no lot is chosen.
    const built = stockLines('waste', lines);
    if (!built.ok) return setProblem(problemText(lang, built.problem));
    setProblem(null);
    const id = job.maintenance_job_id;
    const body = partsBody(ids, built.value, ctx.stockOverride ? override : '');
    void w.run(() => api.issueMaintenanceParts(id, body));
  }

  if (!open) {
    return (
      <p className="actions">
        <button type="button" disabled={page.held === true}
          onClick={() => { setLines([]); setOverride(''); setOpen(true); }}>{t(lang, 'mnt_parts_issue')}</button>
      </p>
    );
  }
  return (
    <form className="inline-form" onSubmit={submit}>
      <p className="muted">{t(lang, 'mnt_parts_issue_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.failure?.constraint === WOULD_GO_NEGATIVE
        ? <Notice tone="info" text={t(lang, ctx.stockOverride ? 'override_offer' : 'override_not_held')} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <ItemFinder ctx={ctx} facilityId={job.facility_id} onAdd={add} />
        <Lines ctx={ctx} lines={lines} setLines={setLines} withDirection={false} />
        {ctx.stockOverride ? (
          <Field label={t(lang, 'override_reason')} hint={t(lang, 'override_reason_hint')}>
            <input type="text" maxLength={MAX_REASON} value={override} onChange={(e) => setOverride(e.target.value)} />
          </Field>
        ) : null}
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'mnt_parts_issue')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/**
 * An outside contractor's bills on a job (0107, ADR-0115; owner answers Q2 and Q7): recorded by the
 * supervisor with the contractor, the bill's number, day and amount, and a copy; read by whoever
 * reads the job. A bill entered wrongly is voided, saying why. Paying it is a payment request,
 * raised by the accountant.
 */
function JobBills({ ctx, job, onDone, page }: { ctx: Ctx; job: MaintenanceJob; onDone: Done; page: PageHooks }) {
  const { api, lang, onFailure } = ctx;
  const [bills, setBills] = useState<readonly MaintenanceBill[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [shown, setShown] = useState<Record<string, string>>({});
  // Moved by a bill recorded or voided here, so the list is read again with it in.
  const [reads, setReads] = useState(0);
  const after: Done = (outcome) => { setReads((n) => n + 1); onDone(outcome); };

  useEffect(() => {
    let live = true;
    void api.maintenanceJobBills(job.maintenance_job_id).then((answer) => {
      if (!live) return;
      if (answer.ok) {
        setBills(answer.value);
        setFailure(null);
      } else if (!onFailure(answer)) {
        setFailure(answer);
      }
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, job.maintenance_job_id, reads]);

  async function show(billId: string) {
    if (shown[billId] !== undefined) {
      setShown(({ [billId]: _, ...rest }) => rest);
      return;
    }
    const answer = await api.maintenanceBillCopy(billId);
    if (answer.ok) setShown((s) => ({ ...s, [billId]: copyUrl({ content_type: answer.value.copy_type, content_base64: answer.value.content_base64 }) }));
    else if (!onFailure(answer)) setFailure(answer);
  }

  const supervises = ctx.maintenance.supervises;
  return (
    <>
      <h2>{t(lang, 'mnt_bills')}</h2>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {bills === null && failure === null ? <Loading lang={lang} /> : null}
      {bills !== null && bills.length === 0 ? <p className="muted">{t(lang, 'mnt_bills_none')}</p> : null}
      {bills !== null && bills.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'mnt_bill_contractor')}</th><th>{t(lang, 'mnt_bill_number')}</th><th>{t(lang, 'mnt_bill_amount')}</th>
              <th>{t(lang, 'mnt_bill_work')}</th><th>{t(lang, 'mnt_copy_file')}</th>
            </tr>
          </thead>
          <tbody>
            {bills.map((b) => (
              <tr key={b.bill_id} className={b.voided ? 'retired' : undefined}>
                <td><bdi dir="ltr">{b.supplier_code}</bdi> — <bdi>{localName(lang, { name_en: b.supplier_name_en, name_ar: b.supplier_name_ar })}</bdi></td>
                <td>
                  <bdi dir="ltr">{b.bill_number}</bdi> · <bdi dir="ltr">{b.billed_on}</bdi>
                  {b.voided ? <div><em>{t(lang, 'mnt_bill_voided')}</em>{b.void_reason !== null ? <> · <bdi>{b.void_reason}</bdi></> : null}</div> : null}
                </td>
                <td dir="ltr">{formatMinor(lang, b.amount_minor, b.currency)}</td>
                <td><bdi className="multiline">{b.work_done}</bdi></td>
                <td>
                  {b.copy_type === null ? <span className="muted">{t(lang, 'mnt_bill_no_copy')}</span> : (
                    <>
                      <button type="button" onClick={() => void show(b.bill_id)}>
                        {t(lang, shown[b.bill_id] !== undefined ? 'mnt_copy_hide' : 'mnt_copy_show')} · {b.copy_type === 'application/pdf' ? 'PDF' : t(lang, 'mnt_copy_photo')}
                        {b.copy_bytes !== null ? <> · {photoSize(b.copy_bytes)}</> : null}
                      </button>
                      {shown[b.bill_id] === undefined ? null : b.copy_type === 'application/pdf' ? (
                        <div><a href={shown[b.bill_id]} download={`bill-${b.bill_number}.pdf`}>{t(lang, 'mnt_copy_download')}</a></div>
                      ) : (
                        <div><img className="delivery-photo" src={shown[b.bill_id]} alt={t(lang, 'mnt_bill_copy_alt', { number: b.bill_number })} /></div>
                      )}
                    </>
                  )}
                  {supervises && !b.voided ? <VoidBill ctx={ctx} job={job} bill={b} onDone={after} page={page} /> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {billsOffered(job, supervises) ? <RecordBill ctx={ctx} job={job} onDone={after} page={page} /> : null}
    </>
  );
}

/** A contractor's bill recorded on the job (0107's erp.record_maintenance_bill()), known by its own id. */
function RecordBill({ ctx, job, onDone, page }: { ctx: Ctx; job: MaintenanceJob; onDone: Done; page: PageHooks }) {
  const { api, lang, onFailure } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['bill_id'] as const));
  const [contractors, setContractors] = useState<readonly MaintenanceContractor[] | null>(null);
  const [listFailure, setListFailure] = useState<Failure | null>(null);
  const [supplierId, setSupplierId] = useState('');
  const [billNumber, setBillNumber] = useState('');
  const [billedOn, setBilledOn] = useState(() => dayIn(new Date()));
  const [amount, setAmount] = useState('');
  const [workDone, setWorkDone] = useState('');
  const [copy, setCopy] = useState<PreparedCopy | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [fileKey, setFileKey] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const w = useWrite(ctx, () => ctx.api.maintenanceJobBills(job.maintenance_job_id), onDone, () => {
    setIds(formIds(['bill_id'] as const));
    setOpen(false);
    setBillNumber('');
    setAmount('');
    setWorkDone('');
    setCopy(null);
    setFileKey((k) => k + 1);
  }, (seen) => holdsBill(seen, ids.bill_id), undefined, page);

  useEffect(() => {
    if (!open || contractors !== null) return;
    let live = true;
    void api.maintenanceContractors().then((answer) => {
      if (!live) return;
      if (answer.ok) setContractors(answer.value);
      else if (!onFailure(answer)) setListFailure(answer);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, open, contractors]);

  async function pick(file: File | undefined) {
    setCopy(null);
    if (file === undefined) return;
    setPreparing(true);
    setCopy(await readCopy(file));
    setPreparing(false);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const fields = { supplierId, billNumber, billedOn: billedOn.trim(), amount, workDone };
    const p = billProblem(fields, dayIn(new Date()));
    if (p !== null) return setProblem(t(lang, `mnt_bill_bad_${p}`));
    if (copy !== null && !copy.ok) return setProblem(t(lang, `mnt_copy_${copy.problem}`));
    setProblem(null);
    const id = job.maintenance_job_id;
    const body = billBody(ids, fields, copy);
    void w.run(() => api.recordMaintenanceBill(id, body));
  }

  if (!open) {
    return (
      <p className="actions">
        <button type="button" disabled={page.held === true} onClick={() => setOpen(true)}>{t(lang, 'mnt_bill_record')}</button>
      </p>
    );
  }
  return (
    <form className="inline-form" onSubmit={submit}>
      <p className="muted">{t(lang, 'mnt_bill_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {listFailure ? <FailureNotice lang={lang} failure={listFailure} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'mnt_bill_contractor')}>
          <select required value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            <option value="">{contractors === null ? t(lang, 'loading') : t(lang, 'mnt_bill_choose_contractor')}</option>
            {(contractors ?? []).map((c) => (
              <option key={c.supplier_id} value={c.supplier_id}>{c.code} — {localName(lang, c)}</option>
            ))}
          </select>
        </Field>
        <Field label={t(lang, 'mnt_bill_number')}>
          <input type="text" dir="ltr" required maxLength={MAX_BILL_NUMBER} value={billNumber} onChange={(e) => setBillNumber(e.target.value)} />
        </Field>
        <Field label={t(lang, 'mnt_bill_day')}>
          <input type="date" dir="ltr" required value={billedOn} onChange={(e) => setBilledOn(e.target.value)} />
        </Field>
        <Field label={t(lang, 'mnt_bill_amount')} hint={t(lang, 'mnt_bill_amount_hint')}>
          <input type="text" dir="ltr" inputMode="decimal" required maxLength={17} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label={t(lang, 'mnt_bill_work')}>
          <textarea required maxLength={MAX_WORK_DONE} rows={3} value={workDone} onChange={(e) => setWorkDone(e.target.value)} />
        </Field>
        <Field label={t(lang, 'mnt_bill_copy')} hint={t(lang, 'mnt_bill_copy_hint')}>
          <input key={fileKey} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={preparing}
            onChange={(e) => void pick(e.target.files?.[0])} />
        </Field>
        {preparing ? <p className="muted">{t(lang, 'mnt_copy_preparing')}</p>
          : copy === null ? null
          : copy.ok ? <p className="muted">{t(lang, 'mnt_copy_ready', { size: photoSize(copy.bytes) })}</p>
          : <Notice tone="error" text={t(lang, `mnt_copy_${copy.problem}`)} />}
        <button type="submit" className="primary" disabled={w.busy || preparing}>{w.busy ? t(lang, 'saving') : t(lang, 'mnt_bill_record')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** A bill entered wrongly, voided with why (0107's erp.void_maintenance_bill()). */
function VoidBill({ ctx, job, bill, onDone, page }: { ctx: Ctx; job: MaintenanceJob; bill: MaintenanceBill; onDone: Done; page: PageHooks }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const w = useWrite(ctx, () => ctx.api.maintenanceJobBills(job.maintenance_job_id), onDone, () => {
    setOpen(false);
    setReason('');
  }, (seen) => holdsVoid(seen, bill.bill_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const id = bill.bill_id;
    const body = { reason: reason.trim() };
    void w.run(() => api.voidMaintenanceBill(id, body));
  }

  if (!open) {
    return (
      <div>
        <button type="button" className="small danger" disabled={page.held === true} onClick={() => setOpen(true)}>{t(lang, 'mnt_bill_void')}</button>
      </div>
    );
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'reason')}>
          <input type="text" required maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="danger" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'mnt_bill_void')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}
