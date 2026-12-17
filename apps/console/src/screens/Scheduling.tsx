import { useEffect, useState, type FormEvent } from 'react';
import type { Answer, Failure, SchedulingFinding, SchedulingPerson, SchedulingPlace, SchedulingRules } from '../api.ts';
import type { Ctx } from '../context.ts';
import { formIds } from '../ids.ts';
import { localName, t, type Key, type Lang } from '../i18n.ts';
import {
  DAYS, factsHold, factsSummary, MAX_PREFERRED, NEED_ROLES, NEED_SHIFTS, personBody, personDraft, placeBody, placeDraft, placeName,
  ROLES, RULE_CHOICES, RULE_NUMBERS, RULE_TEXTS, RULE_TIMES, rulesBody, rulesDraft, schedulingRights, SHIFTS, findingText, type PersonDraft,
  type PlaceDraft,
} from '../scheduling.ts';
import { formatRiyadh } from '../transfer-prices.ts';
import type { Done } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

type Tab = 'people' | 'places' | 'rules' | 'check';
const day = (lang: Lang, d: string) => t(lang, `sch_day_${d}` as Key);
const word = (lang: Lang, group: string, v: string) => t(lang, `sch_${group}_${v}` as Key);

/** A set of words as checkboxes, kept in the known order by the body. */
function Checks({ lang, legend, group, known, chosen, onChange }: {
  lang: Lang; legend: string; group: string; known: readonly string[]; chosen: readonly string[]; onChange: (v: string[]) => void;
}) {
  return (
    <fieldset className="plain checks">
      <legend>{legend}</legend>
      {known.map((k) => (
        <label key={k}>
          <input type="checkbox" checked={chosen.includes(k)}
            onChange={(e) => onChange(e.target.checked ? [...chosen, k] : chosen.filter((x) => x !== k))} />
          {' '}{group === 'day' ? day(lang, k) : word(lang, group, k)}
        </label>
      ))}
    </fieldset>
  );
}

/** A person's facts (0322's erp.set_staff_facts()), stated whole against the stamp the list read. */
function PersonForm({ ctx, person, places, onDone }: { ctx: Ctx; person: SchedulingPerson; places: readonly SchedulingPlace[]; onDone: Done }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [d, setD] = useState<PersonDraft>(() => personDraft(person));
  const [problem, setProblem] = useState<string | null>(null);
  const set = (patch: Partial<PersonDraft>) => setD((x) => ({ ...x, ...patch }));
  const personId = person.person_id;
  const w = useWrite(ctx, () => api.schedulingPeople(), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => factsHold(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const built = personBody(ids.decision_id, person, d);
    if (!built.ok) return setProblem(t(lang, `sch_problem_${built.problem}` as Key));
    setProblem(null);
    const body = built.body;
    void w.run(() => api.setStaffFacts(personId, body));
  }
  const refs = places.map((p) => p.place_ref);
  const placeLabel = (ref: string) => placeName(lang, places, ref) ?? ref;

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'sch_edit_facts')}</h3>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'sch_scheduling')}>
          <select value={d.scheduling} onChange={(e) => set({ scheduling: e.target.value })}>
            <option value="">{t(lang, 'sch_not_recorded')}</option>
            {(['scheduled', 'office', 'leave'] as const).map((v) => <option key={v} value={v}>{word(lang, 'scheduling', v)}</option>)}
          </select>
        </Field>
        <Field label={t(lang, 'sch_status_note')}>
          <input type="text" maxLength={300} value={d.statusNote} onChange={(e) => set({ statusNote: e.target.value })} />
        </Field>
        <Checks lang={lang} legend={t(lang, 'sch_roles')} group="role" known={ROLES} chosen={d.roles} onChange={(roles) => set({ roles })} />
        <Checks lang={lang} legend={t(lang, 'sch_shifts')} group="shift" known={SHIFTS} chosen={d.shifts} onChange={(shifts) => set({ shifts })} />
        <Field label={t(lang, 'sch_daily_hours')} hint={t(lang, 'sch_daily_hours_hint')}>
          <input type="text" inputMode="decimal" dir="ltr" value={d.dailyHours} onChange={(e) => set({ dailyHours: e.target.value })} />
        </Field>
        <Field label={t(lang, 'sch_day_off')}>
          <select value={d.dayOff} onChange={(e) => set({ dayOff: e.target.value })}>
            <option value="">{t(lang, 'sch_not_recorded')}</option>
            <option value="rotating">{t(lang, 'sch_rotating')}</option>
            {DAYS.map((x) => <option key={x} value={x}>{day(lang, x)}</option>)}
          </select>
        </Field>
        <Checks lang={lang} legend={t(lang, 'sch_cannot_days')} group="day" known={DAYS} chosen={d.cannotDays}
          onChange={(cannotDays) => set({ cannotDays })} />
        <Field label={t(lang, 'sch_relief')}>
          <select value={d.relief} onChange={(e) => set({ relief: e.target.value })}>
            <option value="">{t(lang, 'sch_not_recorded')}</option>
            {(['no', 'yes', 'only'] as const).map((v) => <option key={v} value={v}>{word(lang, 'relief', v)}</option>)}
          </select>
        </Field>
        <fieldset className="plain checks">
          <legend>{t(lang, 'sch_preferred', { max: MAX_PREFERRED })}</legend>
          {refs.map((r) => (
            <label key={r}>
              <input type="checkbox" checked={d.preferred.includes(r)}
                disabled={!d.preferred.includes(r) && d.preferred.length >= MAX_PREFERRED}
                onChange={(e) => set({ preferred: e.target.checked ? [...d.preferred, r] : d.preferred.filter((x) => x !== r) })} />
              {' '}<bdi>{placeLabel(r)}</bdi>
            </label>
          ))}
        </fieldset>
        <fieldset className="plain checks">
          <legend>{t(lang, 'sch_covers')}</legend>
          {refs.map((r) => (
            <label key={r}>
              <input type="checkbox" checked={d.covers.includes(r)}
                onChange={(e) => set({ covers: e.target.checked ? [...d.covers, r] : d.covers.filter((x) => x !== r) })} />
              {' '}<bdi>{placeLabel(r)}</bdi>
            </label>
          ))}
        </fieldset>
        <Field label={t(lang, 'sch_note')}>
          <textarea maxLength={1000} value={d.note} onChange={(e) => set({ note: e.target.value })} />
        </Field>
        <label><input type="checkbox" checked={d.checked} onChange={(e) => set({ checked: e.target.checked })} /> {t(lang, 'sch_checked')}</label>
        <div className="actions"><button type="submit" className="primary">{t(lang, 'staff_save')}</button></div>
      </fieldset>
    </form>
  );
}

/** A workplace's facts (0322's erp.set_workplace_facts()). */
function PlaceForm({ ctx, place, onDone }: { ctx: Ctx; place: SchedulingPlace; onDone: Done }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [d, setD] = useState<PlaceDraft>(() => placeDraft(place));
  const [problem, setProblem] = useState<string | null>(null);
  const set = (patch: Partial<PlaceDraft>) => setD((x) => ({ ...x, ...patch }));
  const ref = place.place_ref;
  const w = useWrite(ctx, () => api.schedulingPlaces(), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => factsHold(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const built = placeBody(ids.decision_id, place, d);
    if (!built.ok) return setProblem(t(lang, `sch_problem_${built.problem}` as Key));
    setProblem(null);
    const body = built.body;
    void w.run(() => api.setWorkplaceFacts(ref, body));
  }
  const time = (label: Key, value: string, on: (v: string) => void) => (
    <Field label={t(lang, label)}>
      <input type="text" dir="ltr" placeholder="HH:MM" maxLength={5} value={value} onChange={(e) => on(e.target.value)} />
    </Field>
  );

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'sch_edit_place')}</h3>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'sch_shift_pattern')}>
          <select value={d.shiftPattern} onChange={(e) => set({ shiftPattern: e.target.value })}>
            <option value="">{t(lang, 'sch_not_recorded')}</option>
            <option value="two">{word(lang, 'pattern', 'two')}</option>
            <option value="evening">{word(lang, 'pattern', 'evening')}</option>
          </select>
        </Field>
        {time('sch_day_start', d.dayStart, (dayStart) => set({ dayStart }))}
        {time('sch_day_end', d.dayEnd, (dayEnd) => set({ dayEnd }))}
        {time('sch_eve_start', d.eveStart, (eveStart) => set({ eveStart }))}
        {time('sch_eve_end', d.eveEnd, (eveEnd) => set({ eveEnd }))}
        <table className="table">
          <caption>{t(lang, 'sch_hours')}</caption>
          <thead><tr><th>{t(lang, 'sch_day')}</th><th>{t(lang, 'sch_open')}</th><th>{t(lang, 'sch_close')}</th><th>{t(lang, 'sch_closed')}</th><th>{t(lang, 'sch_busy')}</th></tr></thead>
          <tbody>
            {DAYS.map((x) => {
              const h = d.hours[x] ?? { open: '', close: '', closed: false };
              const setH = (patch: Partial<typeof h>) => set({ hours: { ...d.hours, [x]: { ...h, ...patch } } });
              return (
                <tr key={x}>
                  <td>{day(lang, x)}</td>
                  <td><input type="text" dir="ltr" placeholder="HH:MM" maxLength={5} aria-label={`${day(lang, x)} ${t(lang, 'sch_open')}`}
                    disabled={h.closed} value={h.open} onChange={(e) => setH({ open: e.target.value })} /></td>
                  <td><input type="text" dir="ltr" placeholder="HH:MM" maxLength={5} aria-label={`${day(lang, x)} ${t(lang, 'sch_close')}`}
                    disabled={h.closed} value={h.close} onChange={(e) => setH({ close: e.target.value })} /></td>
                  <td><input type="checkbox" aria-label={`${day(lang, x)} ${t(lang, 'sch_closed')}`} checked={h.closed}
                    onChange={(e) => setH({ closed: e.target.checked })} /></td>
                  <td><input type="text" inputMode="numeric" dir="ltr" maxLength={1} aria-label={`${day(lang, x)} ${t(lang, 'sch_busy')}`}
                    value={d.busy[x] ?? ''} onChange={(e) => set({ busy: { ...d.busy, [x]: e.target.value } })} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="muted">{t(lang, 'sch_busy_hint')}</p>
        <table className="table">
          <caption>{t(lang, 'sch_needs')}</caption>
          <thead><tr><th>{t(lang, 'sch_role')}</th>{NEED_SHIFTS.map((s) => <th key={s}>{word(lang, 'need_shift', s)}</th>)}</tr></thead>
          <tbody>
            {NEED_ROLES.map((r) => (
              <tr key={r}>
                <td>{word(lang, 'role', r)}</td>
                {NEED_SHIFTS.map((s) => (
                  <td key={s}><input type="text" inputMode="numeric" dir="ltr" maxLength={2}
                    aria-label={`${word(lang, 'role', r)} ${word(lang, 'need_shift', s)}`} value={d.needs[`${r}_${s}`] ?? ''}
                    onChange={(e) => set({ needs: { ...d.needs, [`${r}_${s}`]: e.target.value } })} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <Field label={t(lang, 'sch_support_rank')} hint={t(lang, 'sch_support_rank_hint')}>
          <input type="text" inputMode="numeric" dir="ltr" maxLength={2} value={d.supportRank} onChange={(e) => set({ supportRank: e.target.value })} />
        </Field>
        <Field label={t(lang, 'sch_note')}>
          <textarea maxLength={1000} value={d.note} onChange={(e) => set({ note: e.target.value })} />
        </Field>
        <div className="actions"><button type="submit" className="primary">{t(lang, 'staff_save')}</button></div>
      </fieldset>
    </form>
  );
}

/** The company's rules (0322's erp.set_scheduling_rules()). */
function RulesForm({ ctx, rules, sets, onDone }: { ctx: Ctx; rules: SchedulingRules; sets: boolean; onDone: Done }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [draft] = useState(() => rulesDraft(rules));
  const [fields, setFields] = useState<Record<string, string>>(draft.fields);
  const [noOff, setNoOff] = useState<readonly string[]>(draft.noOffDays);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (k: string, v: string) => setFields((f) => ({ ...f, [k]: v }));
  const w = useWrite(ctx, () => api.schedulingRules(), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => factsHold(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const built = rulesBody(ids.decision_id, rules, fields, noOff);
    if (!built.ok) return setProblem(`${t(lang, `sch_rule_${built.field}` as Key)}: ${t(lang, `sch_problem_rule_${built.problem}` as Key)}`);
    setProblem(null);
    const body = built.body;
    void w.run(() => api.setSchedulingRules(body));
  }

  return (
    <form className="form" onSubmit={submit}>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
      <fieldset className="plain" disabled={!sets}>
        {(Object.keys(RULE_NUMBERS) as (keyof typeof RULE_NUMBERS)[]).map((k) => (
          <Field key={k} label={t(lang, `sch_rule_${k}` as Key)}>
            <input type="text" inputMode="numeric" dir="ltr" maxLength={2} value={fields[k] ?? ''} onChange={(e) => set(k, e.target.value)} />
          </Field>
        ))}
        <Checks lang={lang} legend={t(lang, 'sch_rule_no_off_days')} group="day" known={DAYS} chosen={noOff} onChange={setNoOff} />
        {(Object.keys(RULE_CHOICES) as (keyof typeof RULE_CHOICES)[]).map((k) => (
          <Field key={k} label={t(lang, `sch_rule_${k}` as Key)}>
            <select value={fields[k] ?? ''} onChange={(e) => set(k, e.target.value)}>
              <option value="">{t(lang, 'sch_not_recorded')}</option>
              {RULE_CHOICES[k].map((v) => <option key={v} value={v}>{t(lang, `sch_choice_${k}_${v}` as Key)}</option>)}
            </select>
          </Field>
        ))}
        {RULE_TIMES.map((k) => (
          <Field key={k} label={t(lang, `sch_rule_${k}` as Key)}>
            <input type="text" dir="ltr" placeholder="HH:MM" maxLength={5} value={fields[k] ?? ''} onChange={(e) => set(k, e.target.value)} />
          </Field>
        ))}
        {RULE_TEXTS.map((k) => (
          <Field key={k} label={t(lang, `sch_rule_${k}` as Key)}>
            <textarea maxLength={3000} value={fields[k] ?? ''} onChange={(e) => set(k, e.target.value)} />
          </Field>
        ))}
      </fieldset>
        {sets ? <div className="actions"><button type="submit" className="primary">{t(lang, 'staff_save')}</button></div> : null}
      </fieldset>
    </form>
  );
}


/**
 * Staff scheduling, its facts (the Spicy Meal merge plan, Phase G; ADR-0323): each person's
 * scheduling facts, each workplace's, the company's rules, and the facts check, which changes
 * nothing. Organisation-wide, on hr.scheduling alone (his administrator's); read when the page
 * opens and after each change, never on a timer.
 */
export function Scheduling({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = schedulingRights(ctx.facilityId, ctx.viewer);
  const [tab, setTab] = useState<Tab>('people');
  const [people, setPeople] = useState<readonly SchedulingPerson[] | null>(null);
  const [places, setPlaces] = useState<readonly SchedulingPlace[]>([]);
  const [rules, setRules] = useState<SchedulingRules | null>(null);
  const [findings, setFindings] = useState<readonly SchedulingFinding[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  // A person and a place are opened apart, so neither form is closed by the other or by a tab.
  const [openPerson, setOpenPerson] = useState<string | null>(null);
  const [openPlace, setOpenPlace] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!rights.reads) return;
    let live = true;
    const take = <T,>(a: Answer<T>, put: (v: T) => void) => {
      if (!live) return;
      if (a.ok) put(a.value);
      else if (!onFailure(a)) setFailure(a);
    };
    void api.schedulingPeople().then((a) => take(a, setPeople));
    void api.schedulingPlaces().then((a) => take(a, setPlaces));
    void api.schedulingRules().then((a) => take(a, setRules));
    void api.schedulingCheck().then((a) => take(a, setFindings));
    return () => {
      live = false;
    };
  }, [api, onFailure, rights.reads, tick]);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  // Saved only when it was: a stamp that moved says so, and a doubt settled by reading saved nothing.
  const done: Done = (outcome) => {
    setMessage(outcome === 'stale' ? t(lang, 'rule_sch_stale') : outcome === 'checked' ? null : t(lang, 'staff_saved'));
    setOpenPerson(null);
    setOpenPlace(null);
    setTick((n) => n + 1);
  };
  const summary = people === null ? null : factsSummary(people);
  const q = search.trim().toLowerCase();
  const shown = (people ?? []).filter((p) => p.status === 'active' && (q === '' || p.employee_number.toLowerCase().includes(q)
    || p.full_name_en.toLowerCase().includes(q) || p.full_name_ar.includes(q)));
  const person = people?.find((p) => p.person_id === openPerson) ?? null;
  const place = places.find((p) => p.place_ref === openPlace) ?? null;
  const list = (xs: readonly string[], group: string) => xs.length === 0 ? '—' : xs.map((x) => word(lang, group, x)).join(', ');

  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'sch_title')}</h1></header>
      <p className="muted">{t(lang, 'sch_hint')}</p>
      <div className="actions" role="tablist">
        {(['people', 'places', 'rules', 'check'] as const).map((x) => (
          <button key={x} type="button" role="tab" aria-selected={tab === x} className={tab === x ? 'primary' : undefined}
            onClick={() => { setTab(x); setMessage(null); }}>
            {t(lang, `sch_tab_${x}` as Key)}{x === 'check' && findings.length > 0 ? ` (${findings.length})` : ''}
          </button>
        ))}
      </div>
      {message ? <Notice tone="ok" text={message} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {people === null || rules === null ? (failure ? null : <Loading lang={lang} />) : (
        <>
          {/* Every tab stays mounted, hidden when not chosen, so a write in flight or in doubt
              in one is still there, with its Retry, when the person comes back to it. */}
          <div role="tabpanel" hidden={tab !== 'people'}>
              {summary !== null ? <p>{t(lang, 'sch_summary', summary)}</p> : null}
              <div className="actions" role="search">
                <input type="search" aria-label={t(lang, 'staff_search')} placeholder={t(lang, 'staff_search')} value={search}
                  onChange={(e) => setSearch(e.target.value)} />
              </div>
              <table className="table">
                <thead><tr>
                  <th>{t(lang, 'staff_number')}</th><th>{t(lang, 'staff_name')}</th><th>{t(lang, 'staff_place')}</th>
                  <th>{t(lang, 'sch_scheduling')}</th><th>{t(lang, 'sch_roles')}</th><th>{t(lang, 'sch_shifts')}</th>
                  <th>{t(lang, 'sch_day_off')}</th><th>{t(lang, 'sch_checked')}</th>
                </tr></thead>
                <tbody>
                  {shown.map((p) => (
                    <tr key={p.person_id} className={p.person_id === openPerson ? 'selected' : undefined}>
                      <td><bdi dir="ltr">{p.employee_number}</bdi></td>
                      <td><button type="button" className="link" onClick={() => setOpenPerson(p.person_id === openPerson ? null : p.person_id)}>
                        <bdi>{localName(lang, { name_en: p.full_name_en, name_ar: p.full_name_ar })}</bdi></button></td>
                      <td dir="auto">{placeName(lang, places, p.home_ref) ?? '—'}</td>
                      <td>{p.scheduling === null ? t(lang, 'sch_not_recorded') : word(lang, 'scheduling', p.scheduling)}</td>
                      <td>{list(p.roles, 'role')}</td>
                      <td>{list(p.shifts, 'shift')}</td>
                      <td>{p.day_off === null ? '—' : p.day_off === 'rotating' ? t(lang, 'sch_rotating') : day(lang, p.day_off)}</td>
                      <td>{p.checked ? '✓' : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {person !== null ? (
                <aside className="panel">
                  <h2><bdi>{localName(lang, { name_en: person.full_name_en, name_ar: person.full_name_ar })}</bdi></h2>
                  {person.checked_at !== null ? <p className="muted">{t(lang, 'sch_checked_on', { when: formatRiyadh(lang, person.checked_at) })}</p> : null}
                  {rights.sets
                    ? <PersonForm key={person.as_of_decision_id ?? person.person_id} ctx={ctx} person={person} places={places} onDone={done} />
                    : <p dir="auto">{person.note ?? ''}</p>}
                </aside>
              ) : null}
          </div>
          <div role="tabpanel" hidden={tab !== 'places'}>
              <table className="table">
                <thead><tr>
                  <th>{t(lang, 'staff_place')}</th><th>{t(lang, 'sch_active_staff')}</th><th>{t(lang, 'sch_shift_pattern')}</th>
                  <th>{t(lang, 'sch_needs')}</th><th>{t(lang, 'sch_support_rank')}</th>
                </tr></thead>
                <tbody>
                  {places.map((p) => (
                    <tr key={p.place_ref} className={p.place_ref === openPlace ? 'selected' : undefined}>
                      <td><button type="button" className="link" onClick={() => setOpenPlace(p.place_ref === openPlace ? null : p.place_ref)}>
                        <bdi>{localName(lang, { name_en: p.label_en, name_ar: p.label_ar })}</bdi></button></td>
                      <td>{p.active_staff}</td>
                      <td>{p.shift_pattern === null ? t(lang, 'sch_not_recorded') : word(lang, 'pattern', p.shift_pattern)}</td>
                      <td>{Object.values(p.needs).reduce((a, b) => a + b, 0) || '—'}</td>
                      <td>{p.support_rank ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {place !== null && rights.sets ? (
                <aside className="panel">
                  <h2><bdi>{localName(lang, { name_en: place.label_en, name_ar: place.label_ar })}</bdi></h2>
                  <PlaceForm key={place.as_of_decision_id ?? place.place_ref} ctx={ctx} place={place} onDone={done} />
                </aside>
              ) : null}
          </div>
          <div role="tabpanel" hidden={tab !== 'rules'}>
            <RulesForm key={rules.as_of_decision_id ?? 'none'} ctx={ctx} rules={rules} sets={rights.sets} onDone={done} />
          </div>
          <div role="tabpanel" hidden={tab !== 'check'}>
              <p className="muted">{t(lang, 'sch_check_hint')}</p>
              {findings.length === 0 ? <p>{t(lang, 'sch_check_none')}</p> : (
                <ul>
                  {findings.map((f, i) => <li key={i} dir="auto">{findingText(lang, f, places)}</li>)}
                </ul>
              )}
          </div>
        </>
      )}
    </section>
  );
}
