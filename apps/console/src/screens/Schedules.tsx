import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import type {
  Answer, Failure, LoadStaffScheduleInput, SchedulingPerson, SchedulingPlace, StaffSchedule, StaffScheduleChangeRow, StaffScheduleJob,
  StaffScheduleRow, StaffShift,
} from '../api.ts';
import type { Ctx } from '../context.ts';
import { formIds } from '../ids.ts';
import { localName, t, type Key, type Lang } from '../i18n.ts';
import { isUnanswered, writeOutcome } from '../items.ts';
import { schedulingRights } from '../scheduling.ts';
import {
  atPlace, blankShift, dayIndex, dayKey, dayName, daysOf, dayShifts, jobName, JOBS_OF, KINDS_OF, loadedHolds, lookAt, MAX_DAY_SHIFTS, placesOf,
  MAX_NAME, MAX_NOTE, MAX_REASON, needsPlace, readPlan, scheduleHolds, schedulePlaceName, schedulePrint, shiftDraft, shiftLong,
  shiftShort, usualTimes, workplaceRef, type PlanProblem, type PrintView, type ShiftDraft,
} from '../schedules.ts';
import { formatRiyadh } from '../transfer-prices.ts';
import type { Done, Outcome } from '../write.ts';
import { PrintButton, usePrint } from './Print.tsx';
import { asBuildRecord, BuildForm, BuildReportView } from './ScheduleBuilder.tsx';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

type Tab = 'person' | 'branch' | 'one' | 'look' | 'built' | 'history' | 'settings';
const MAX_FILE_BYTES = 8 * 1024 * 1024;

const personLabel = (lang: Lang, p: { employee_number: string; full_name_en: string; full_name_ar: string }) =>
  `${p.employee_number} · ${localName(lang, { name_en: p.full_name_en, name_ar: p.full_name_ar })}`;

/** A problem of the plan file, in the reader's language. */
export function problemText(lang: Lang, p: PlanProblem): string {
  return t(lang, `ss_problem_${p.code}` as Key, { name: p.name ?? '', day: p.day ?? '', text: p.text ?? '' });
}

/**
 * A plan file loaded as it is (0324's erp.load_staff_schedule()): read in the browser, every
 * unknown place and every agent matched by the administrator, previewed, then sent whole.
 */
function LoadForm({ ctx, people, places, onLoaded, onCancel }: {
  ctx: Ctx; people: readonly SchedulingPerson[]; places: readonly SchedulingPlace[]; onLoaded: (scheduleId: string, already: boolean) => void;
  onCancel: () => void;
}) {
  const { api, lang, onFailure } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id', 'schedule_id'] as const));
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [tooBig, setTooBig] = useState(false);
  const [name, setName] = useState('');
  const [placeChoices, setPlaceChoices] = useState<Record<string, string>>({});
  const [agentChoices, setAgentChoices] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  const sent = useRef<LoadStaffScheduleInput | null>(null);
  const out = useRef(false);
  const choice = useRef(0);

  const reading = useMemo(() => file === null ? null
    : readPlan(file.text, file.name, name, people, places, { places: placeChoices, agents: agentChoices },
      { branch: t(lang, 'ss_default_branch'), call_centre: t(lang, 'ss_default_call_centre') }),
  [file, name, people, places, placeChoices, agentChoices, lang]);

  async function choose(e: ChangeEvent<HTMLInputElement>) {
    setFile(null);
    setTooBig(false);
    setFailure(null);
    setPlaceChoices({});
    setAgentChoices({});
    const mine = ++choice.current;
    const chosen = e.target.files?.[0];
    e.target.value = '';
    if (chosen === undefined) return;
    if (chosen.size > MAX_FILE_BYTES) return setTooBig(true);
    const text = await chosen.text();
    if (mine !== choice.current) return;
    setIds(formIds(['decision_id', 'schedule_id'] as const));
    setFile({ name: chosen.name, text });
  }

  async function send(body: LoadStaffScheduleInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.loadStaffSchedule(body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'already') return onLoaded(body.schedule_id, true);
    if (answer.ok) return onLoaded(body.schedule_id, false);
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!onFailure(answer)) setFailure(answer);
  }

  /** Is the schedule listed? Then the lost attempt loaded it. If not, nothing was saved: new ids. */
  async function startOver() {
    setBusy(true);
    const found = await api.staffSchedules();
    setBusy(false);
    if (!found.ok) {
      if (!onFailure(found)) setFailure(found);
    } else if (loadedHolds(found.value, ids.schedule_id)) {
      onLoaded(ids.schedule_id, true);
    } else {
      setIds(formIds(['decision_id', 'schedule_id'] as const));
      sent.current = null;
      setInDoubt(false);
      setFailure(null);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (reading === null || reading.plan === null) return;
    void send({ decision_id: ids.decision_id, schedule_id: ids.schedule_id, plan: reading.plan });
  }

  const facilities = places.filter((p) => p.is_facility);
  const active = people.filter((p) => p.status === 'active');
  const suggestable = reading?.agents.filter((a) => a.personId === null && a.suggested !== null) ?? [];

  return (
    <form className="form" onSubmit={submit}>
      <h3>{t(lang, 'ss_load_title')}</h3>
      <p className="muted">{t(lang, 'ss_load_hint')}</p>
      {tooBig ? <Notice tone="error" text={t(lang, 'ss_problem_too_big')} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <fieldset className="plain" disabled={inDoubt || busy}>
        <Field label={t(lang, 'ss_file')}>
          <input type="file" accept=".json,application/json" onChange={(e) => void choose(e)} />
        </Field>
        <Field label={t(lang, 'ss_name')} hint={t(lang, 'ss_name_hint')}>
          <input type="text" maxLength={MAX_NAME} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        {reading !== null && file !== null ? (
          <>
            <p dir="auto">{t(lang, 'import_file', { name: file.name })}</p>
            {reading.kind !== null ? (
              <p>{t(lang, 'ss_preview', {
                kind: t(lang, `ss_kind_of_${reading.kind}` as Key), start: reading.summary.start ?? '—', end: reading.summary.end ?? '—',
                days: reading.summary.days, version: reading.summary.version, places: reading.summary.places,
                support: reading.summary.support, changes: reading.summary.changes,
              })}</p>
            ) : null}
            {reading.summary.jobs.length > 0 ? (
              <ul>
                {reading.summary.jobs.map((j) => (
                  <li key={j.job}>{t(lang, 'ss_preview_job', { job: jobName(lang, j.job), people: j.people, shifts: j.shifts })}</li>
                ))}
              </ul>
            ) : null}
            {reading.problems.length > 0 ? (
              <Notice tone="error" text={t(lang, 'ss_preview_refused')} lines={reading.problems.slice(0, 30).map((p) => problemText(lang, p))} />
            ) : null}
            {reading.unknownPlaces.length > 0 ? (
              <fieldset className="plain">
                <legend>{t(lang, 'ss_places_unknown')}</legend>
                {reading.unknownPlaces.map((u) => (
                  <Field key={u.key} label={t(lang, 'ss_place_named', { name: u.name, rows: u.rows })}>
                    <select value={placeChoices[u.key] ?? ''} onChange={(e) => setPlaceChoices((c) => ({ ...c, [u.key]: e.target.value }))}>
                      <option value="">{t(lang, 'ss_choose')}</option>
                      {facilities.map((f) => <option key={f.place_ref} value={f.place_ref}>{localName(lang, { name_en: f.label_en, name_ar: f.label_ar })}</option>)}
                      <option value={workplaceRef(u.name)}>{t(lang, 'ss_place_workplace', { name: u.name })}</option>
                    </select>
                  </Field>
                ))}
              </fieldset>
            ) : null}
            {reading.agents.length > 0 ? (
              <fieldset className="plain">
                <legend>{t(lang, 'ss_agents')}</legend>
                {suggestable.length > 0 ? (
                  <button type="button" onClick={() => setAgentChoices((c) => ({
                    ...c, ...Object.fromEntries(suggestable.map((a) => [a.name, a.suggested!])),
                  }))}>{t(lang, 'ss_agents_use_suggestions', { n: suggestable.length })}</button>
                ) : null}
                {reading.agents.map((a) => (
                  <Field key={a.name} label={a.name}>
                    <select value={agentChoices[a.name] ?? ''} onChange={(e) => setAgentChoices((c) => ({ ...c, [a.name]: e.target.value }))}>
                      <option value="">{t(lang, 'ss_choose')}</option>
                      {active.map((p) => (
                        <option key={p.person_id} value={p.person_id}>
                          {personLabel(lang, p)}{p.person_id === a.suggested ? ` (${t(lang, 'ss_suggested')})` : ''}
                        </option>
                      ))}
                    </select>
                  </Field>
                ))}
              </fieldset>
            ) : null}
          </>
        ) : null}
        <button type="submit" className="primary" disabled={busy || reading === null || reading.plan === null}>
          {busy ? t(lang, 'saving') : t(lang, 'ss_load')}
        </button>
        <button type="button" onClick={onCancel}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** The places a shift may name: the schedule's own, then every facility and workplace known. */
function placeOptions(lang: Lang, s: StaffSchedule, known: readonly SchedulingPlace[]): { ref: string; label: string }[] {
  const out: { ref: string; label: string }[] = [];
  const seen = new Set<string>();
  for (const p of [...s.places.map((x) => x.place_ref), ...known.map((x) => x.place_ref)]) {
    if (seen.has(p.toLowerCase())) continue;
    seen.add(p.toLowerCase());
    out.push({ ref: p, label: schedulePlaceName(lang, s, known, p) });
  }
  return out;
}

/** One person's day (0324's erp.set_staff_schedule_day()), stated whole against the stamp read. */
function DayForm({ ctx, s, known, job, personId, day, onDone, onClose }: {
  ctx: Ctx; s: StaffSchedule; known: readonly SchedulingPlace[]; job: StaffScheduleJob; personId: string; day: string; onDone: Done;
  onClose: () => void;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const current = dayIndex(s).get(dayKey(job, personId, day)) ?? [];
  const [drafts, setDrafts] = useState<ShiftDraft[]>(() => current.map(shiftDraft));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const scheduleId = s.schedule_id;
  const w = useWrite(ctx, () => api.staffSchedule(scheduleId), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => scheduleHolds(seen, ids.decision_id));
  const person = s.people.find((p) => p.job === job && p.person_id === personId);
  const options = placeOptions(lang, s, known);
  const setOne = (i: number, patch: Partial<ShiftDraft>) => setDrafts((ds) => ds.map((d, j) => {
    if (j !== i) return d;
    const next = { ...d, ...patch };
    // A kind chosen with no times yet takes the times this schedule uses most for it; nothing is assumed otherwise.
    if (patch.kind !== undefined && patch.kind !== '' && next.from === '' && next.to === '') {
      const usual = usualTimes(s, job, patch.kind);
      if (usual !== null) return { ...next, from: usual.from, to: usual.to };
    }
    return next;
  }));

  function submit(e: FormEvent) {
    e.preventDefault();
    const built = dayShifts(job, drafts, reason);
    if (!built.ok) return setProblem(t(lang, `ss_day_problem_${built.problem}` as Key));
    setProblem(null);
    const body = { decision_id: ids.decision_id, expected_decision_id: s.as_of_decision_id, job, person_id: personId, day, shifts: built.shifts, reason: built.reason };
    void w.run(() => api.setStaffScheduleDay(scheduleId, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'ss_day_title', { who: person === undefined ? '' : personLabel(lang, person), day: `${dayName(lang, day)} ${day}` })}</h3>
      <p className="muted">{t(lang, 'ss_day_now', { now: current.length === 0 ? t(lang, 'ss_off') : current.map((x) => shiftLong(lang, s, known, x)).join(' + ') })}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        {drafts.length === 0 ? <p>{t(lang, 'ss_off')}</p> : null}
        {drafts.map((d, i) => (
          <div key={i} className="actions">
            <Field label={t(lang, 'ss_shift')}>
              <select value={d.kind} onChange={(e) => setOne(i, { kind: e.target.value as ShiftDraft['kind'] })}>
                <option value="">{t(lang, 'ss_choose')}</option>
                {KINDS_OF[job].map((k) => <option key={k} value={k}>{t(lang, `ss_kind_${k}` as Key)}</option>)}
              </select>
            </Field>
            {d.kind !== '' && needsPlace(job, d.kind) ? (
              <Field label={t(lang, 'ss_place')}>
                <select value={d.place} onChange={(e) => setOne(i, { place: e.target.value })}>
                  <option value="">{t(lang, 'ss_choose')}</option>
                  {options.map((o) => <option key={o.ref} value={o.ref}>{o.label}</option>)}
                </select>
              </Field>
            ) : null}
            <Field label={t(lang, 'ss_from')}>
              <input type="text" dir="ltr" inputMode="numeric" placeholder="HH:MM" maxLength={5} value={d.from} onChange={(e) => setOne(i, { from: e.target.value })} />
            </Field>
            <Field label={t(lang, 'ss_to')}>
              <input type="text" dir="ltr" inputMode="numeric" placeholder="HH:MM" maxLength={5} value={d.to} onChange={(e) => setOne(i, { to: e.target.value })} />
            </Field>
            <Field label={t(lang, 'ss_note')}>
              <input type="text" maxLength={MAX_NOTE} value={d.note} onChange={(e) => setOne(i, { note: e.target.value })} />
            </Field>
            <button type="button" className="small" onClick={() => setDrafts((ds) => ds.filter((_, j) => j !== i))}>{t(lang, 'ss_remove_shift')}</button>
          </div>
        ))}
        <div className="actions">
          {drafts.length < MAX_DAY_SHIFTS ? <button type="button" onClick={() => setDrafts((ds) => [...ds, blankShift()])}>{t(lang, 'ss_add_shift')}</button> : null}
          {drafts.length > 0 ? <button type="button" onClick={() => setDrafts([])}>{t(lang, 'ss_make_off')}</button> : null}
        </div>
        <Field label={t(lang, 'ss_reason')} hint={t(lang, 'ss_reason_hint')}>
          <input type="text" maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'ss_save_day')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** A person added under a job, or taken off while they have no shifts and no history (0324). */
function PersonForm({ ctx, s, people, onDone }: { ctx: Ctx; s: StaffSchedule; people: readonly SchedulingPerson[]; onDone: Done }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const jobs = JOBS_OF[s.kind];
  const [job, setJob] = useState<StaffScheduleJob>(jobs[0]!);
  const [on, setOn] = useState(true);
  const [personId, setPersonId] = useState('');
  const scheduleId = s.schedule_id;
  const w = useWrite(ctx, () => api.staffSchedule(scheduleId), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setPersonId('');
  }, (seen) => scheduleHolds(seen, ids.decision_id));
  const onIt = new Set(s.people.filter((p) => p.job === job).map((p) => p.person_id));
  const choices = on
    ? people.filter((p) => p.status === 'active' && !onIt.has(p.person_id))
    : s.people.filter((p) => p.job === job);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (personId === '') return;
    const body = { decision_id: ids.decision_id, expected_decision_id: s.as_of_decision_id, job, person_id: personId, on };
    void w.run(() => api.setStaffSchedulePerson(scheduleId, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'ss_people_title')}</h3>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'ss_people_do')}>
          <select value={on ? 'add' : 'remove'} onChange={(e) => { setOn(e.target.value === 'add'); setPersonId(''); }}>
            <option value="add">{t(lang, 'ss_people_add')}</option>
            <option value="remove">{t(lang, 'ss_people_remove')}</option>
          </select>
        </Field>
        <Field label={t(lang, 'ss_job')}>
          <select value={job} onChange={(e) => { setJob(e.target.value as StaffScheduleJob); setPersonId(''); }}>
            {jobs.map((j) => <option key={j} value={j}>{jobName(lang, j)}</option>)}
          </select>
        </Field>
        <Field label={t(lang, 'staff_name')} {...(on ? {} : { hint: t(lang, 'ss_people_remove_hint') })}>
          <select value={personId} onChange={(e) => setPersonId(e.target.value)}>
            <option value="">{t(lang, 'ss_choose')}</option>
            {choices.map((p) => <option key={p.person_id} value={p.person_id}>{personLabel(lang, p)}</option>)}
          </select>
        </Field>
        <button type="submit" className="primary" disabled={w.busy || personId === ''}>{w.busy ? t(lang, 'saving') : t(lang, on ? 'ss_people_add' : 'ss_people_remove')}</button>
      </fieldset>
    </form>
  );
}

/** Its name, the branches needing support every night in order, and whose days off stay off the sheet. */
function SettingsForm({ ctx, s, known, onDone }: { ctx: Ctx; s: StaffSchedule; known: readonly SchedulingPlace[]; onDone: Done }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [name, setName] = useState(s.name);
  const [support, setSupport] = useState<string[]>(() => [...s.support]);
  const [hide, setHide] = useState<string[]>(() => [...s.hide_off]);
  const [adding, setAdding] = useState('');
  const scheduleId = s.schedule_id;
  const w = useWrite(ctx, () => api.staffSchedule(scheduleId), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => scheduleHolds(seen, ids.decision_id));
  const branches = placeOptions(lang, s, known).filter((o) => o.ref.startsWith('f:') && !support.some((x) => x.toLowerCase() === o.ref.toLowerCase()));
  const move = (i: number, by: number) => setSupport((xs) => {
    const ys = [...xs];
    const [x] = ys.splice(i, 1);
    ys.splice(Math.max(0, Math.min(ys.length, i + by)), 0, x!);
    return ys;
  });
  const everyone = [...new Map(s.people.map((p) => [p.person_id, p])).values()];

  function submit(e: FormEvent) {
    e.preventDefault();
    const body = { decision_id: ids.decision_id, expected_decision_id: s.as_of_decision_id, settings: { name: name.trim(), support, hide_off: hide } };
    void w.run(() => api.setStaffScheduleSettings(scheduleId, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'ss_settings_title')}</h3>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'ss_name')}>
          <input type="text" required maxLength={MAX_NAME} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        {s.kind === 'branch' ? (
          <fieldset className="plain">
            <legend>{t(lang, 'ss_support_order')}</legend>
            <ol>
              {support.map((ref, i) => (
                <li key={ref}>
                  <bdi>{schedulePlaceName(lang, s, known, ref)}</bdi>{' '}
                  <button type="button" className="small" disabled={i === 0} onClick={() => move(i, -1)}>{t(lang, 'ss_up')}</button>
                  <button type="button" className="small" disabled={i === support.length - 1} onClick={() => move(i, 1)}>{t(lang, 'ss_down')}</button>
                  <button type="button" className="small" onClick={() => setSupport((xs) => xs.filter((x) => x !== ref))}>{t(lang, 'ss_remove_shift')}</button>
                </li>
              ))}
            </ol>
            <div className="actions">
              <select aria-label={t(lang, 'ss_support_add')} value={adding} onChange={(e) => setAdding(e.target.value)}>
                <option value="">{t(lang, 'ss_choose')}</option>
                {branches.map((o) => <option key={o.ref} value={o.ref}>{o.label}</option>)}
              </select>
              <button type="button" disabled={adding === ''} onClick={() => { setSupport((xs) => [...xs, adding]); setAdding(''); }}>{t(lang, 'ss_support_add')}</button>
            </div>
          </fieldset>
        ) : null}
        <fieldset className="plain checks">
          <legend>{t(lang, 'ss_hide_off')}</legend>
          {everyone.map((p) => (
            <label key={p.person_id}>
              <input type="checkbox" checked={hide.includes(p.person_id)}
                onChange={(e) => setHide((xs) => e.target.checked ? [...xs, p.person_id] : xs.filter((x) => x !== p.person_id))} />
              {' '}{personLabel(lang, p)}
            </label>
          ))}
        </fieldset>
        <button type="submit" className="primary" disabled={w.busy || name.trim() === ''}>{w.busy ? t(lang, 'saving') : t(lang, 'ss_settings_save')}</button>
      </fieldset>
    </form>
  );
}

/** Put away, or brought back while no other in use covers its days (0324). Nothing is deleted. */
function StatusForm({ ctx, s, onDone }: { ctx: Ctx; s: StaffSchedule; onDone: Done }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const putAway = s.status === 'active';
  const scheduleId = s.schedule_id;
  const w = useWrite(ctx, () => api.staffSchedule(scheduleId), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setReason('');
  }, (seen) => scheduleHolds(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const body = { decision_id: ids.decision_id, expected_decision_id: s.as_of_decision_id, put_away: putAway, reason: reason.trim() || null };
    void w.run(() => api.setStaffScheduleStatus(scheduleId, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, putAway ? 'ss_put_away_title' : 'ss_bring_back_title')}</h3>
      <p className="muted">{t(lang, putAway ? 'ss_put_away_hint' : 'ss_bring_back_hint')}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'ss_reason')} hint={t(lang, 'ss_reason_hint')}>
          <input type="text" maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, putAway ? 'ss_put_away_do' : 'ss_bring_back_do')}</button>
      </fieldset>
    </form>
  );
}

/**
 * "Start using it" (0325): a draft the builder made goes into use, against the decision read, while
 * no other schedule of its kind in use covers its days.
 */
function StartForm({ ctx, s, onDone }: { ctx: Ctx; s: StaffSchedule; onDone: Done }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const scheduleId = s.schedule_id;
  const w = useWrite(ctx, () => api.staffSchedule(scheduleId), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => scheduleHolds(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const body = { decision_id: ids.decision_id, expected_decision_id: s.as_of_decision_id };
    void w.run(() => api.startStaffSchedule(scheduleId, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'ss_start_do')}</button>
      </fieldset>
    </form>
  );
}

/** One change, in words. */
function changeText(lang: Lang, s: StaffSchedule, known: readonly SchedulingPlace[], c: StaffScheduleChangeRow): string {
  if (c.from_file) return c.text ?? '';
  const shifts = (v: unknown) => {
    const xs = Array.isArray(v) ? v as StaffShift[] : [];
    return xs.length === 0 ? t(lang, 'ss_off') : xs.map((x) => shiftLong(lang, s, known, x)).join(' + ');
  };
  const who = c.employee_number ?? '';
  if (c.kind === 'day_changed') {
    return t(lang, 'ss_change_day', { who, job: c.job === null ? '' : jobName(lang, c.job), day: c.day ?? '', before: shifts(c.before), after: shifts(c.after) });
  }
  if (c.kind === 'person_added' || c.kind === 'person_removed') {
    return t(lang, `ss_change_${c.kind}` as Key, { who, job: c.job === null ? '' : jobName(lang, c.job) });
  }
  return t(lang, `ss_change_${c.kind}` as Key);
}

/** One schedule: its views, what deserves a look, its history, its settings and its print. */
function ScheduleView({ ctx, scheduleId, sets }: { ctx: Ctx; scheduleId: string; sets: boolean }) {
  const { api, lang, onFailure } = ctx;
  const [s, setS] = useState<StaffSchedule | null>(null);
  const [known, setKnown] = useState<readonly SchedulingPlace[]>([]);
  const [people, setPeople] = useState<readonly SchedulingPerson[]>([]);
  const [changes, setChanges] = useState<readonly StaffScheduleChangeRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [tab, setTab] = useState<Tab>('person');
  const [cell, setCell] = useState<{ job: StaffScheduleJob; personId: string; day: string } | null>(null);
  const [place, setPlace] = useState('');
  const [one, setOne] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [printView, setPrintView] = useState<PrintView>('person');
  const [printLang, setPrintLang] = useState<Lang>(lang);
  const printer = usePrint(lang);

  useEffect(() => {
    let live = true;
    const take = <T,>(a: Answer<T>, put: (v: T) => void) => {
      if (!live) return;
      if (a.ok) put(a.value);
      else if (!onFailure(a)) setFailure(a);
    };
    void api.staffSchedule(scheduleId).then((a) => take(a, setS));
    void api.schedulingPlaces().then((a) => take(a, setKnown));
    void api.schedulingPeople().then((a) => take(a, setPeople));
    return () => {
      live = false;
    };
  }, [api, onFailure, scheduleId, tick]);

  useEffect(() => {
    if (tab !== 'history') return undefined;
    let live = true;
    setChanges(null);
    void api.staffScheduleChanges(scheduleId).then((a) => {
      if (!live) return;
      if (a.ok) setChanges(a.value);
      else if (!onFailure(a)) setFailure(a);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, scheduleId, tab, tick]);

  const done: Done = (outcome: Outcome) => {
    setMessage(t(lang, outcome === 'stale' ? 'ss_stale' : 'staff_saved'));
    setCell(null);
    setTick((n) => n + 1);
  };

  if (s === null) return failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />;
  const changing = sets && s.status === 'active';
  const built = asBuildRecord(s.build);
  const days = daysOf(s.start_on, s.end_on);
  const index = dayIndex(s);
  const look = lookAt(s, known);
  const byPerson = new Map(s.people.map((p) => [p.person_id, p]));
  const who = (id: string) => { const p = byPerson.get(id); return p === undefined ? '' : personLabel(lang, p); };
  const placeShown = place !== '' ? place : placesOf(s, known)[0]?.place_ref ?? '';
  const oneShown = one !== '' ? one : s.people[0] === undefined ? '' : `${s.people[0].job}|${s.people[0].person_id}`;
  const [oneJob, onePerson] = oneShown.split('|') as [StaffScheduleJob, string];
  const offText = (personId: string) => s.hide_off.includes(personId) ? '' : '·';

  return (
    <section>
      <p><a href="#staff_schedules">{t(lang, 'back')}</a></p>
      <header className="page-header"><h1><bdi>{s.name}</bdi></h1></header>
      <p className="muted">
        {t(lang, 'ss_header', { kind: t(lang, `ss_kind_of_${s.kind}` as Key), start: s.start_on, end: s.end_on, version: s.version })}
        {s.source_file !== null ? ` · ${t(lang, 'import_file', { name: s.source_file })}` : ''}
      </p>
      {s.status === 'put_away' ? <Notice tone="info" text={t(lang, 'ss_put_away_notice')} /> : null}
      {s.draft && s.status === 'active' ? (
        <div className="panel">
          <Notice tone="info" text={t(lang, built !== null ? 'ss_draft_notice_built' : 'ss_draft_notice')} />
          {sets ? <StartForm key={`go${s.as_of_decision_id}`} ctx={ctx} s={s} onDone={done} /> : null}
        </div>
      ) : null}
      {message ? <Notice tone="ok" text={message} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      <div className="actions no-print">
        <Field label={t(lang, 'ss_print_view')}>
          <select value={printView} onChange={(e) => setPrintView(e.target.value as PrintView)}>
            {(['person', 'branch', 'week'] as const).filter((v) => v !== 'branch' || s.kind === 'branch')
              .map((v) => <option key={v} value={v}>{t(lang, `ss_print_view_${v}` as Key)}</option>)}
          </select>
        </Field>
        <Field label={t(lang, 'ss_print_lang')}>
          <select value={printLang} onChange={(e) => setPrintLang(e.target.value as Lang)}>
            <option value="en">English</option>
            <option value="ar">العربية</option>
          </select>
        </Field>
        <PrintButton text={t(lang, 'ss_print')} onPrint={() => printer.print(() => schedulePrint(printView, printLang, s, known, new Date().toISOString()), printLang)} />
      </div>
      {printer.sheet}
      <div className="actions" role="tablist">
        {(['person', 'branch', 'one', 'look', 'built', 'history', 'settings'] as const)
          .filter((x) => (x !== 'branch' || s.kind === 'branch') && (x !== 'settings' || sets) && (x !== 'built' || built !== null))
          .map((x) => (
            <button key={x} type="button" role="tab" aria-selected={tab === x} className={tab === x ? 'primary' : undefined}
              onClick={() => { setTab(x); setCell(null); setMessage(null); }}>
              {t(lang, `ss_tab_${x}` as Key)}
              {x === 'look' ? ` (${look.gaps.length + look.supportOpen.length + look.kitchenNights.length + look.afterLastDay.length})` : ''}
            </button>
          ))}
      </div>
      {cell !== null && changing ? (
        <aside className="panel">
          <DayForm key={`${cell.job}|${cell.personId}|${cell.day}|${s.as_of_decision_id}`} ctx={ctx} s={s} known={known} job={cell.job}
            personId={cell.personId} day={cell.day} onDone={done} onClose={() => setCell(null)} />
        </aside>
      ) : null}
      {tab === 'person' ? (
        <div className="ss-grid">
          <table className="table">
            <thead><tr>
              <th>{t(lang, 'staff_number')}</th><th>{t(lang, 'staff_name')}</th>
              {days.map((d) => <th key={d} title={dayName(lang, d)}><bdi dir="ltr">{d.slice(5)}</bdi></th>)}
            </tr></thead>
            <tbody>
              {s.people.map((p) => (
                <tr key={`${p.job}|${p.person_id}`}>
                  <td><bdi dir="ltr">{p.employee_number}</bdi></td>
                  <td><bdi>{localName(lang, { name_en: p.full_name_en, name_ar: p.full_name_ar })}</bdi>
                    <span className="muted"> · {jobName(lang, p.job)}</span></td>
                  {days.map((d) => {
                    const shifts = index.get(dayKey(p.job, p.person_id, d)) ?? [];
                    const text = shifts.length === 0 ? offText(p.person_id) : shifts.map((x) => shiftShort(lang, s, known, x)).join(' + ');
                    return (
                      <td key={d} title={shifts.map((x) => shiftLong(lang, s, known, x)).join(' + ')}>
                        {changing
                          ? <button type="button" className="link" onClick={() => setCell({ job: p.job, personId: p.person_id, day: d })}>{text || '·'}</button>
                          : text}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {tab === 'branch' ? (
        <>
          <Field label={t(lang, 'ss_place')}>
            <select value={placeShown} onChange={(e) => setPlace(e.target.value)}>
              {placesOf(s, known).map((pl) => <option key={pl.place_ref} value={pl.place_ref}>{localName(lang, { name_en: pl.label_en, name_ar: pl.label_ar })}</option>)}
            </select>
          </Field>
          <table className="table">
            <thead><tr>
              <th>{t(lang, 'ss_day')}</th><th>{t(lang, 'ss_cashier_day')}</th><th>{t(lang, 'ss_cashier_evening')}</th><th>{t(lang, 'ss_support')}</th>
            </tr></thead>
            <tbody>
              {days.map((d) => {
                const here = atPlace(s, placeShown, d);
                const list = (f: (x: (typeof here)[number]) => boolean) => here.filter(f).map((x) => who(x.personId)).join(', ') || '—';
                return (
                  <tr key={d}>
                    <td>{dayName(lang, d)} <bdi dir="ltr">{d}</bdi></td>
                    <td>{list((x) => x.job === 'cashier' && (x.shift.kind === 'day' || x.shift.kind === 'full'))}</td>
                    <td>{list((x) => x.job === 'cashier' && (x.shift.kind === 'evening' || x.shift.kind === 'full'))}</td>
                    <td>{list((x) => x.job === 'support' || x.shift.kind === 'as_support')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      ) : null}
      {tab === 'one' && oneShown !== '' ? (
        <>
          <Field label={t(lang, 'staff_name')}>
            <select value={oneShown} onChange={(e) => setOne(e.target.value)}>
              {s.people.map((p) => <option key={`${p.job}|${p.person_id}`} value={`${p.job}|${p.person_id}`}>{personLabel(lang, p)} · {jobName(lang, p.job)}</option>)}
            </select>
          </Field>
          <table className="table">
            <thead><tr><th>{t(lang, 'ss_day')}</th><th>{t(lang, 'ss_shifts')}</th></tr></thead>
            <tbody>
              {days.map((d) => {
                const shifts = index.get(dayKey(oneJob, onePerson, d)) ?? [];
                return (
                  <tr key={d}>
                    <td>{dayName(lang, d)} <bdi dir="ltr">{d}</bdi></td>
                    <td>
                      {shifts.length === 0 ? t(lang, 'ss_off') : shifts.map((x) => shiftLong(lang, s, known, x)).join(' + ')}
                      {changing ? <> <button type="button" className="small" onClick={() => setCell({ job: oneJob, personId: onePerson, day: d })}>{t(lang, 'ss_change')}</button></> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      ) : null}
      {tab === 'look' ? (
        <>
          <p className="muted">{t(lang, 'ss_look_hint')}</p>
          {look.rolesUnknown > 0 ? <p>{t(lang, 'ss_look_roles_unknown', { n: look.rolesUnknown })}</p> : null}
          <ul>
            {look.gaps.slice(0, 300).map((g, i) => (
              <li key={`g${i}`}>{t(lang, `ss_look_gap_${g.shift}` as Key, { day: `${dayName(lang, g.day)} ${g.day}`, place: schedulePlaceName(lang, s, known, g.place) })}</li>
            ))}
            {look.supportOpen.slice(0, 300).map((g, i) => (
              <li key={`s${i}`}>{t(lang, 'ss_look_support', { day: `${dayName(lang, g.day)} ${g.day}`, place: schedulePlaceName(lang, s, known, g.place), rank: g.rank })}</li>
            ))}
            {look.kitchenNights.slice(0, 300).map((g, i) => (
              <li key={`k${i}`}>{t(lang, 'ss_look_kitchen', { day: `${dayName(lang, g.day)} ${g.day}`, place: schedulePlaceName(lang, s, known, g.place), who: who(g.personId) })}</li>
            ))}
            {look.afterLastDay.slice(0, 300).map((g, i) => (
              <li key={`l${i}`}>{t(lang, 'ss_look_left', { day: g.day, who: who(g.personId) })}</li>
            ))}
          </ul>
          {look.gaps.length + look.supportOpen.length + look.kitchenNights.length + look.afterLastDay.length === 0
            ? <p>{t(lang, 'sch_check_none')}</p> : null}
        </>
      ) : null}
      {tab === 'built' && built !== null ? (
        <>
          <p className="muted">{t(lang, 'sb_made_at', { when: formatRiyadh(lang, built.made_at), weeks: built.weeks })}</p>
          <BuildReportView lang={lang} report={built.report} summary={built.summary} people={people} places={known} />
        </>
      ) : null}
      {tab === 'history' ? (changes === null ? <Loading lang={lang} /> : (
        <table className="table">
          <thead><tr><th>{t(lang, 'ss_version')}</th><th>{t(lang, 'ss_when')}</th><th>{t(lang, 'ss_by')}</th><th>{t(lang, 'ss_what')}</th><th>{t(lang, 'ss_reason')}</th></tr></thead>
          <tbody>
            {changes.map((c, i) => (
              <tr key={i}>
                <td><bdi dir="ltr">{c.version}</bdi></td>
                <td>{c.from_file ? <span dir="auto">{c.when_text ?? ''} · {t(lang, 'ss_from_file')}</span> : c.decided_at === null ? '' : formatRiyadh(lang, c.decided_at)}</td>
                <td>{c.actor_en === null ? '' : <bdi>{localName(lang, { name_en: c.actor_en, name_ar: c.actor_ar ?? c.actor_en })}</bdi>}</td>
                <td dir="auto">{changeText(lang, s, known, c)}</td>
                <td dir="auto">{c.reason ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )) : null}
      {tab === 'settings' && sets ? (
        <>
          {s.status === 'active' ? (
            <>
              <SettingsForm key={s.as_of_decision_id} ctx={ctx} s={s} known={known} onDone={done} />
              <PersonForm key={`p${s.as_of_decision_id}`} ctx={ctx} s={s} people={people} onDone={done} />
            </>
          ) : null}
          <StatusForm key={`st${s.as_of_decision_id}`} ctx={ctx} s={s} onDone={done} />
        </>
      ) : null}
    </section>
  );
}

/**
 * Schedules (0324, ADR-0325): the Spicy Meal ERP's own, loaded from the plan file exactly as it
 * is and changed one person's day at a time. Organisation-wide, on staff scheduling's right.
 */
export function Schedules({ ctx, scheduleId }: { ctx: Ctx; scheduleId: string | null }) {
  const { api, lang, onFailure } = ctx;
  const rights = schedulingRights(ctx.facilityId, ctx.viewer);
  const [rows, setRows] = useState<readonly StaffScheduleRow[] | null>(null);
  const [people, setPeople] = useState<readonly SchedulingPerson[]>([]);
  const [places, setPlaces] = useState<readonly SchedulingPlace[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [loading, setLoading] = useState(false);
  const [building, setBuilding] = useState(false);

  useEffect(() => {
    if (!rights.reads || scheduleId !== null) return undefined;
    let live = true;
    const take = <T,>(a: Answer<T>, put: (v: T) => void) => {
      if (!live) return;
      if (a.ok) put(a.value);
      else if (!onFailure(a)) setFailure(a);
    };
    void api.staffSchedules().then((a) => take(a, setRows));
    void api.schedulingPeople().then((a) => take(a, setPeople));
    void api.schedulingPlaces().then((a) => take(a, setPlaces));
    return () => {
      live = false;
    };
  }, [api, onFailure, rights.reads, scheduleId]);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
  if (scheduleId !== null) return <ScheduleView key={scheduleId} ctx={ctx} scheduleId={scheduleId} sets={rights.sets} />;

  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'ss_title')}</h1></header>
      <p className="muted">{t(lang, 'ss_hint')}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rights.sets && !loading && !building ? (
        <div className="actions">
          <button type="button" className="primary" onClick={() => setBuilding(true)}>{t(lang, 'sb_title')}</button>
          <button type="button" onClick={() => setLoading(true)}>{t(lang, 'ss_load_title')}</button>
        </div>
      ) : null}
      {building && rows !== null ? (
        <BuildForm ctx={ctx} rows={rows} people={people} places={places} onCancel={() => setBuilding(false)}
          onSaved={(id) => { window.location.hash = `#staff_schedules/${id}`; }} />
      ) : null}
      {loading ? (
        <LoadForm ctx={ctx} people={people} places={places} onCancel={() => setLoading(false)}
          onLoaded={(id) => { window.location.hash = `#staff_schedules/${id}`; }} />
      ) : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : rows.length === 0 ? <p>{t(lang, 'ss_none')}</p> : (
        <table className="table">
          <thead><tr>
            <th>{t(lang, 'ss_name')}</th><th>{t(lang, 'ss_kind')}</th><th>{t(lang, 'ss_period')}</th><th>{t(lang, 'ss_version')}</th>
            <th>{t(lang, 'ss_people')}</th><th>{t(lang, 'ss_shifts')}</th><th>{t(lang, 'ss_status')}</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.schedule_id}>
                <td><a href={`#staff_schedules/${r.schedule_id}`}><bdi>{r.name}</bdi></a></td>
                <td>{t(lang, `ss_kind_of_${r.kind}` as Key)}</td>
                <td><bdi dir="ltr">{r.start_on} – {r.end_on}</bdi></td>
                <td><bdi dir="ltr">{r.version}</bdi></td>
                <td>{r.people}</td>
                <td>{r.shifts}</td>
                <td>{t(lang, r.status === 'active' ? (r.draft ? 'ss_status_draft' : 'ss_status_active') : 'ss_put_away')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
