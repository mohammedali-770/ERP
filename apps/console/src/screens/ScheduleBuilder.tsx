import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type {
  Answer, BuildStaffScheduleInput, Failure, SchedulingPerson, SchedulingPlace, SchedulingRules, StaffSchedule, StaffScheduleRow,
} from '../api.ts';
import type { Ctx } from '../context.ts';
import { formIds } from '../ids.ts';
import { localName, t, type Key, type Lang } from '../i18n.ts';
import { isUnanswered, writeOutcome } from '../items.ts';
import {
  agentCandidates, buildRecord, buildSchedule, dayNeed, defaultBase, MAX_WEEKS, planAsSchedule, startFrom,
  type AgentChoice, type BuildContext, type BuildError, type BuildRecord, type BuildReport, type BuildResult, type BuildSummary, type Who,
} from '../schedule-builder.ts';
import { DAYS } from '../scheduling.ts';
import { dayName, loadedHolds, lookAt, MAX_NAME } from '../schedules.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';

const weekdayName = (lang: Lang, code: string): string => t(lang, `sch_day_${code}` as Key);
const when = (lang: Lang, day: string): string => `${dayName(lang, day)} ${day}`;

function whoText(lang: Lang, people: ReadonlyMap<string, SchedulingPerson>, w: Who): string {
  const p = people.get(w.person_id);
  return p === undefined ? w.employee_number : `${p.employee_number} · ${localName(lang, { name_en: p.full_name_en, name_ar: p.full_name_ar })}`;
}
function placeText(lang: Lang, places: readonly SchedulingPlace[], ref: string): string {
  const p = places.find((x) => x.place_ref === ref);
  return p === undefined ? ref : localName(lang, { name_en: p.label_en, name_ar: p.label_ar });
}

/** A reason a draft cannot be built yet, in the reader's language. */
export function buildErrorText(lang: Lang, e: BuildError): string {
  return t(lang, `sb_err_${e.code}` as Key, { no: 'employee_number' in e ? e.employee_number : '' });
}

/** How a draft was built: his report, line by line. It only points; nothing here changes the draft. */
export function BuildReportView({ lang, report, summary, people, places }: {
  lang: Lang; report: BuildReport; summary: BuildSummary | null; people: readonly SchedulingPerson[]; places: readonly SchedulingPlace[];
}) {
  const byId = useMemo(() => new Map(people.map((p) => [p.person_id, p])), [people]);
  const who = (w: Who) => whoText(lang, byId, w);
  const lines: string[] = [];
  const r = report;
  if (r.base !== null) lines.push(t(lang, 'sb_rep_base', { name: r.base.name, version: r.base.version, start: r.base.start_on, end: r.base.end_on }));
  else lines.push(t(lang, 'sb_rep_no_base'));
  if (summary !== null) {
    lines.push(t(lang, 'sb_rep_summary', {
      cashier: summary.people.cashier, support: summary.people.support, agent: summary.people.agent, shifts: summary.shifts, places: summary.places,
    }));
  }
  if (r.overlaps_base) lines.push(t(lang, 'sb_rep_overlaps'));
  if (r.places !== null) {
    lines.push(t(lang, `sb_rep_ranks_${r.places.ranks_from ?? 'none'}` as Key));
    if (r.places.from_last > 0) lines.push(t(lang, 'sb_rep_two_from_last', { n: r.places.from_last }));
    for (const ref of r.places.unknown_two) lines.push(t(lang, 'sb_rep_unknown_two', { place: placeText(lang, places, ref) }));
  }
  for (const g of r.rule_gaps) lines.push(t(lang, `sb_rep_rule_gap_${g}` as Key));
  for (const n of r.notes_cc) lines.push(t(lang, `sb_rep_${n}` as Key));
  for (const x of r.cc_fixed_blocked) lines.push(t(lang, 'sb_rep_fixed_blocked', { who: who(x), day: weekdayName(lang, x.day) }));
  for (const x of r.closed) lines.push(t(lang, 'sb_rep_closed', { place: x }));
  for (const x of r.closed_shifts) lines.push(t(lang, 'sb_rep_closed_shifts', { who: who(x) }));
  for (const x of r.dropped) lines.push(t(lang, `sb_rep_dropped_${x.why}` as Key, { who: who(x), day: x.on ?? '' }));
  for (const x of r.added) lines.push(t(lang, 'sb_rep_added', { who: who(x) }));
  for (const x of r.not_placed) {
    lines.push(t(lang, 'sb_rep_not_placed', { who: who(x), missing: x.missing.map((m) => t(lang, `sb_missing_${m}` as Key)).join(', ') }));
  }
  for (const x of r.not_used) lines.push(t(lang, `sb_rep_not_used_${x.why}` as Key, { who: who(x) }));
  for (const x of r.moved) {
    lines.push(t(lang, 'sb_rep_moved', { who: who(x), to: weekdayName(lang, x.to), from: x.from.map((d) => weekdayName(lang, d)).join(', ') }));
  }
  for (const x of r.cannot) lines.push(t(lang, 'sb_rep_cannot', { who: who(x) }));
  for (const x of r.fallback) {
    lines.push(t(lang, 'sb_rep_fallback', { who: who(x), what: x.what.map((m) => t(lang, `sb_fb_${m}` as Key)).join(', ') }));
  }
  for (const x of r.covers) lines.push(t(lang, x.kitchen ? 'sb_rep_covers_kitchen' : 'sb_rep_covers', { who: who(x), n: x.covers }));
  if (r.as_support > 0) lines.push(t(lang, 'sb_rep_as_support', { n: r.as_support }));
  for (const x of r.open.slice(0, 200)) {
    lines.push(t(lang, x.whose !== null ? 'sb_rep_open_whose' : 'sb_rep_open', {
      day: when(lang, x.day), place: placeText(lang, places, x.place), shift: t(lang, `ss_kind_${x.shift}` as Key), no: x.whose ?? '',
    }));
  }
  for (const x of r.few_offs) lines.push(t(lang, 'sb_rep_few_offs', { who: who(x), week: x.week }));
  for (const x of r.long_runs) lines.push(t(lang, 'sb_rep_long_runs', { who: who(x), n: x.days }));
  for (const x of r.notes) lines.push(t(lang, 'sb_rep_note', { who: who(x), note: x.note }));
  return (
    <div>
      <ul>{lines.map((l, i) => <li key={i} dir="auto">{l}</li>)}</ul>
      {r.cc !== null ? (
        <>
          <p>{t(lang, 'sb_cc_need', { n: r.cc.need })}</p>
          {r.cc.short.length > 0 ? <p>{t(lang, 'sb_cc_short', { days: r.cc.short.map((d) => when(lang, d)).join(', ') })}</p> : null}
          {r.cc.too_long.length > 0 ? <p>{t(lang, 'sb_cc_too_long', { n: r.cc.max_days_in_row ?? 0, who: r.cc.too_long.join(', ') })}</p> : null}
          <table className="table">
            <thead><tr>
              <th>{t(lang, 'staff_name')}</th><th>{t(lang, 'sb_cc_days_off')}</th><th>{t(lang, 'sb_cc_day_shifts')}</th>
              <th>{t(lang, 'sb_cc_longest')}</th><th>{t(lang, 'sb_cc_back_to_back')}</th><th>{t(lang, 'sb_cc_same_weekday')}</th>
            </tr></thead>
            <tbody>
              {r.cc.agents.map((a) => (
                <tr key={a.person_id}>
                  <td><bdi>{who(a)}</bdi>{a.until !== null ? <span className="muted"> · {t(lang, 'sb_until', { day: a.until })}</span> : null}</td>
                  <td>{a.days_off.map((w) => w.map((d) => weekdayName(lang, d)).join(' ')).join(' | ')}</td>
                  <td>{a.day_shifts}{a.min_day !== null ? ` (${t(lang, a.min_met ? 'sb_cc_min_met' : 'sb_cc_min_missed', { n: a.min_day })})` : ''}</td>
                  <td>{a.longest_run}</td><td>{a.back_to_back}</td><td>{a.same_weekday}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
    </div>
  );
}

/** Is it a record the builder wrote? Then its report can be shown. */
export function asBuildRecord(v: unknown): BuildRecord | null {
  if (v === null || typeof v !== 'object') return null;
  const r = v as Partial<BuildRecord>;
  return r.report !== undefined && r.summary !== undefined && typeof r.made_at === 'string' ? r as BuildRecord : null;
}

/**
 * Build the next schedule (his "Build the next schedule"): a draft made here from the last schedule,
 * the scheduling facts and the rules, shown first and saved only when asked. A draft is not in use
 * until "Start using it" (0325).
 */
export function BuildForm({ ctx, rows, people, places, onSaved, onCancel }: {
  ctx: Ctx; rows: readonly StaffScheduleRow[]; people: readonly SchedulingPerson[]; places: readonly SchedulingPlace[];
  onSaved: (scheduleId: string) => void; onCancel: () => void;
}) {
  const { api, lang, onFailure } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id', 'schedule_id'] as const));
  const [rules, setRules] = useState<SchedulingRules | null>(null);
  const [lastDays, setLastDays] = useState<ReadonlyMap<string, string | null> | null>(null);
  const [kind, setKind] = useState<'branch' | 'call_centre'>('branch');
  const [baseId, setBaseId] = useState<string>(() => defaultBase(rows, 'branch')?.schedule_id ?? '');
  const [base, setBase] = useState<StaffSchedule | null>(null);
  const [baseLoading, setBaseLoading] = useState(false);
  const [start, setStart] = useState('');
  const [weeks, setWeeks] = useState('4');
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<Record<string, { on: boolean; min: string }>>({});
  const [need, setNeed] = useState('');
  const [standby, setStandby] = useState<string[] | null>(null);
  const [result, setResult] = useState<{ r: BuildResult; ch: Parameters<typeof buildSchedule>[1] } | null>(null);
  const [building, setBuilding] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  const sent = useRef<BuildStaffScheduleInput | null>(null);
  const out = useRef(false);

  useEffect(() => {
    let live = true;
    const take = <T,>(a: Answer<T>, put: (v: T) => void) => {
      if (!live) return;
      if (a.ok) put(a.value);
      else if (!onFailure(a)) setFailure(a);
    };
    void api.schedulingRules().then((a) => take(a, setRules));
    void api.staffList().then((a) => take(a, (v) => setLastDays(new Map(v.map((s) => [s.person_id, s.last_day])))));
    return () => {
      live = false;
    };
  }, [api, onFailure]);

  // the base, read whole: the first day, the weeks, the agents and the day shift start from it
  useEffect(() => {
    setResult(null);
    if (baseId === '') { setBase(null); return undefined; }
    let live = true;
    setBaseLoading(true);
    void api.staffSchedule(baseId).then((a) => {
      if (!live) return;
      setBaseLoading(false);
      if (a.ok) setBase(a.value);
      else if (!onFailure(a)) setFailure(a);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, baseId]);

  const ctxBuild: BuildContext | null = useMemo(() => rules === null || lastDays === null ? null : {
    people, places, rules, lastDays,
    say: { covers: (no) => t(lang, 'sb_note_covers', { no }), open: t(lang, 'sb_note_open'), needsSupport: t(lang, 'sb_note_needs_support') },
  }, [people, places, rules, lastDays, lang]);
  const usedBase = base !== null && base.schedule_id === baseId ? base : null;
  const candidates = useMemo(() => ctxBuild === null || kind !== 'call_centre' ? [] : agentCandidates(ctxBuild, usedBase, start || startFrom(usedBase).start),
    [ctxBuild, kind, usedBase, start]);

  // the starting values follow the base, as his build page does
  useEffect(() => {
    const from = startFrom(usedBase);
    setStart(from.start ?? '');
    setWeeks(String(from.weeks));
    setPicked({});
    setNeed('');
    setStandby(null);
  }, [usedBase, kind]);

  const pick = (id: string) => {
    const c = candidates.find((x) => x.person_id === id);
    return picked[id] ?? { on: c?.ticked ?? false, min: c?.min_day === null || c?.min_day === undefined ? '' : String(c.min_day) };
  };
  const chosenIds = candidates.filter((c) => pick(c.person_id).on).map((c) => c.person_id);
  const suggestedNeed = ctxBuild === null || kind !== 'call_centre' ? { need: null, from: null } : dayNeed(ctxBuild, usedBase, chosenIds);
  const needShown = need !== '' ? need : suggestedNeed.need === null ? '' : String(suggestedNeed.need);
  const standbyShown = standby ?? [...(rules?.no_off_days ?? [])];

  function build(e: FormEvent) {
    e.preventDefault();
    if (ctxBuild === null) return;
    const agents: AgentChoice[] = chosenIds.map((id) => {
      const m = pick(id).min.trim();
      return { person_id: id, min_day: m === '' ? null : Number(m) };
    });
    const ch = {
      kind, name: name.trim() || t(lang, kind === 'branch' ? 'sb_default_branch' : 'sb_default_call_centre'), base: usedBase, start,
      weeks: Number(weeks), agents, day_need: needShown.trim() === '' ? null : Number(needShown), standby_days: standbyShown,
    } as const;
    setBuilding(true);
    setResult(null);
    // let "Building…" show: the call centre's search takes a moment
    window.setTimeout(() => {
      setResult({ r: buildSchedule(ctxBuild, ch), ch });
      setBuilding(false);
      setIds(formIds(['decision_id', 'schedule_id'] as const));
    }, 20);
  }

  async function send(body: BuildStaffScheduleInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.buildStaffSchedule(body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'already' || answer.ok) return onSaved(body.schedule_id);
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!onFailure(answer)) setFailure(answer);
  }

  /** Is the draft listed? Then the lost attempt saved it. If not, nothing was saved: new ids. */
  async function startOver() {
    setBusy(true);
    const found = await api.staffSchedules();
    setBusy(false);
    if (!found.ok) {
      if (!onFailure(found)) setFailure(found);
    } else if (loadedHolds(found.value, ids.schedule_id)) {
      onSaved(ids.schedule_id);
    } else {
      setIds(formIds(['decision_id', 'schedule_id'] as const));
      sent.current = null;
      setInDoubt(false);
      setFailure(null);
    }
  }

  function save() {
    if (result === null || !result.r.ready || result.r.plan === null) return;
    const record = buildRecord(result.ch, result.r, new Date().toISOString());
    void send({ decision_id: ids.decision_id, schedule_id: ids.schedule_id, plan: result.r.plan, build: record as unknown as Record<string, unknown> });
  }

  if (ctxBuild === null) return failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />;
  const bases = rows.filter((r) => r.kind === kind && r.status === 'active');
  const look = result?.r.plan ? lookAt(planAsSchedule(result.r.plan, ctxBuild)) : null;

  return (
    <form className="form" onSubmit={build}>
      <h3>{t(lang, 'sb_title')}</h3>
      <p className="muted">{t(lang, 'sb_hint')}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <fieldset className="plain" disabled={inDoubt || busy}>
        <Field label={t(lang, 'ss_kind')}>
          <select value={kind} onChange={(e) => {
            const k = e.target.value as 'branch' | 'call_centre';
            setKind(k);
            setBaseId(defaultBase(rows, k)?.schedule_id ?? '');
          }}>
            <option value="branch">{t(lang, 'ss_kind_of_branch')}</option>
            <option value="call_centre">{t(lang, 'ss_kind_of_call_centre')}</option>
          </select>
        </Field>
        <Field label={t(lang, 'sb_base')} hint={t(lang, 'sb_base_hint')}>
          <select value={baseId} onChange={(e) => setBaseId(e.target.value)}>
            <option value="">{t(lang, 'sb_base_none')}</option>
            {bases.map((b) => (
              <option key={b.schedule_id} value={b.schedule_id}>
                {b.name} · {b.start_on} – {b.end_on}{b.draft ? ` · ${t(lang, 'ss_status_draft')}` : ''}
              </option>
            ))}
          </select>
        </Field>
        {baseLoading ? <Loading lang={lang} /> : null}
        <Field label={t(lang, 'sb_start')}>
          <input type="date" required value={start} onChange={(e) => { setStart(e.target.value); setResult(null); }} />
        </Field>
        <Field label={t(lang, 'sb_weeks')}>
          <input type="number" min={1} max={MAX_WEEKS} step={1} required value={weeks} onChange={(e) => { setWeeks(e.target.value); setResult(null); }} />
        </Field>
        <Field label={t(lang, 'ss_name')} hint={t(lang, 'sb_name_hint')}>
          <input type="text" maxLength={MAX_NAME} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        {kind === 'call_centre' ? (
          <>
            <fieldset className="plain">
              <legend>{t(lang, 'sb_agents')}</legend>
              {candidates.length === 0 ? <p>{t(lang, 'sb_agents_none')}</p> : null}
              {candidates.map((c) => {
                const p = pick(c.person_id);
                return (
                  <div key={c.person_id} className="actions">
                    <label>
                      <input type="checkbox" checked={p.on} disabled={c.left}
                        onChange={(e) => { setPicked((x) => ({ ...x, [c.person_id]: { ...p, on: e.target.checked } })); setResult(null); }} />
                      {' '}<bdi>{whoText(lang, new Map(people.map((q) => [q.person_id, q])), c)}</bdi>
                      {c.left ? <span className="muted"> · {t(lang, 'sb_agent_left', { day: c.last_day ?? '' })}</span> : null}
                      {!c.in_base ? <span className="muted"> · {t(lang, 'sb_agent_new')}</span> : null}
                      {c.day_shifts_last !== null ? <span className="muted"> · {t(lang, 'sb_agent_last', { n: c.day_shifts_last })}</span> : null}
                    </label>
                    <Field label={t(lang, 'sb_agent_min')}>
                      <input type="number" min={0} step={1} value={p.min} disabled={!p.on}
                        onChange={(e) => { setPicked((x) => ({ ...x, [c.person_id]: { ...p, min: e.target.value } })); setResult(null); }} />
                    </Field>
                  </div>
                );
              })}
            </fieldset>
            <Field label={t(lang, 'sb_day_need')}
              hint={suggestedNeed.from === null ? t(lang, 'sb_day_need_none') : t(lang, `sb_day_need_from_${suggestedNeed.from}` as Key)}>
              <input type="number" min={0} step={1} value={needShown} onChange={(e) => { setNeed(e.target.value); setResult(null); }} />
            </Field>
          </>
        ) : (
          <fieldset className="plain">
            <legend>{t(lang, 'sb_standby_days')}</legend>
            <p className="muted">{t(lang, 'sb_standby_hint')}</p>
            <div className="actions">
              {DAYS.map((d) => (
                <label key={d}>
                  <input type="checkbox" checked={standbyShown.includes(d)} onChange={(e) => {
                    setStandby(e.target.checked ? [...standbyShown, d] : standbyShown.filter((x) => x !== d));
                    setResult(null);
                  }} />
                  {' '}{weekdayName(lang, d)}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <div className="actions">
          <button type="submit" disabled={building || baseLoading}>{building ? t(lang, 'sb_building') : t(lang, 'sb_build')}</button>
          <button type="button" onClick={onCancel}>{t(lang, 'cancel')}</button>
        </div>
        {result !== null ? (
          <section className="panel">
            <h4>{t(lang, 'sb_result', { start: result.r.start, end: result.r.end })}</h4>
            {result.r.errors.length > 0 ? (
              <Notice tone="error" text={t(lang, 'sb_not_ready')} lines={result.r.errors.map((x) => buildErrorText(lang, x))} />
            ) : null}
            {look !== null ? (
              <p>{t(lang, 'sb_look', { gaps: look.gaps.length, support: look.supportOpen.length, kitchen: look.kitchenNights.length })}</p>
            ) : null}
            <BuildReportView lang={lang} report={result.r.report} summary={result.r.summary} people={people} places={places} />
            {result.r.ready ? (
              <button type="button" className="primary" disabled={busy} onClick={save}>{busy ? t(lang, 'saving') : t(lang, 'sb_save')}</button>
            ) : null}
            {result.r.ready ? <p className="muted">{t(lang, 'sb_save_hint')}</p> : null}
          </section>
        ) : null}
      </fieldset>
    </form>
  );
}

