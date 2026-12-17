import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { CalendarDetail, CalendarPeople, CalendarPeriod, CalendarRow, CalendarWhatInput, Failure, PersonChoice } from '../api.ts';
import { monthPeriod } from '../branch-order-reports.ts';
import {
  NOTES_MAX, PEOPLE_MAX, PLACE_MAX, REASON_MAX, TITLE_MAX, calendarDecisionRecorded, calendarMonth, calendarRights, dayOfEntry,
  entryMade, firstDayOf, invitable, makeBody, optionalReason, stepsOffered, whatInput, whatOf, type WhatForm, type WhatProblem,
} from '../calendar.ts';
import type { Ctx } from '../context.ts';
import { formatDateTime } from '../format.ts';
import { formIds } from '../ids.ts';
import { asKey, label, t, type Key } from '../i18n.ts';
import { matchPeople, personName } from '../messaging.ts';
import { formatRiyadh } from '../transfer-prices.ts';
import type { Done, PageHooks } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

const ownerName = (lang: Ctx['lang'], e: CalendarRow) => personName(lang, { full_name_en: e.owner_name_en, full_name_ar: e.owner_name_ar });
const teamName = (lang: Ctx['lang'], e: CalendarRow) => (lang === 'ar' ? e.team_name_ar : e.team_name_en) ?? '';

const WHAT_PROBLEM: Record<WhatProblem, Key> = {
  title: 'cal_bad_title', notes: 'cal_bad_notes', place: 'cal_bad_place', when: 'cal_bad_when', order: 'cal_bad_order', too_long: 'cal_too_long',
};
const whatProblemText = (lang: Ctx['lang'], p: WhatProblem) =>
  t(lang, WHAT_PROBLEM[p], { n: p === 'title' ? TITLE_MAX : p === 'notes' ? NOTES_MAX : PLACE_MAX });

function answerWord(lang: Ctx['lang'], a: 'waiting' | 'accepted' | 'declined'): string {
  return t(lang, a === 'waiting' ? 'cal_answer_waiting' : a === 'accepted' ? 'cal_answer_accepted' : 'cal_answer_declined');
}

/** When an entry is, as Riyadh reads it: its days, or its start and end. */
function whenText(lang: Ctx['lang'], e: CalendarRow): string {
  if (e.all_day) {
    const days = e.first_day === e.last_day ? `${e.first_day}` : `${e.first_day} – ${e.last_day}`;
    return `${t(lang, 'cal_all_day')} · ${days}`;
  }
  return `${formatRiyadh(lang, e.starts_at!)} – ${formatRiyadh(lang, e.ends_at!)}`;
}

/**
 * A person's calendar for one month, Riyadh's: their own entries, those shared with their teams
 * and those they are invited to (0095, ADR-0104). Asked where the person works, on their doing
 * only, never on a timer.
 */
export function CalendarList({ ctx }: { ctx: Ctx }) {
  const { api, lang, facilityId, onFailure } = ctx;
  const rights = calendarRights(ctx.viewer);
  const [month, setMonth] = useState(() => calendarMonth(new Date()));
  const [period, setPeriod] = useState<CalendarPeriod | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const chosen = monthPeriod(month);
    if (!chosen.ok) return;
    const mine = ++seq.current;
    const answer = await api.myCalendar(facilityId, chosen.period.from, chosen.period.to);
    if (mine !== seq.current) return;
    if (answer.ok) {
      setPeriod(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure, facilityId, month]);

  useEffect(() => {
    setPeriod(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'calendar')}</h1>
        {rights.writes ? <a className="button primary" href="#calendar/new">{t(lang, 'cal_new')}</a> : null}
      </header>
      <p className="muted">{t(lang, 'calendar_hint')}</p>
      <label>
        {t(lang, 'cal_month')}{' '}
        <input type="month" dir="ltr" value={month} onChange={(e) => { if (monthPeriod(e.target.value).ok) setMonth(e.target.value); }} />
      </label>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {period === null && failure === null ? <Loading lang={lang} /> : null}
      {period !== null && period.entries.length === 0 ? <p className="muted">{t(lang, 'cal_none')}</p> : null}
      {period !== null && period.entries.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'cal_day')}</th>
              <th>{t(lang, 'cal_title')}</th>
              <th>{t(lang, 'cal_when')}</th>
              <th>{t(lang, 'cal_owner')}</th>
              <th>{t(lang, 'cal_my_answer')}</th>
            </tr>
          </thead>
          <tbody>
            {period.entries.map((e) => (
              <tr key={e.entry_id}>
                <td><bdi dir="ltr">{dayOfEntry(e)}</bdi></td>
                <td><a href={`#calendar/${e.entry_id}`}>{e.title}</a>{e.place !== null ? <span className="muted"> · {e.place}</span> : null}</td>
                <td>{whenText(lang, e)}</td>
                <td>{e.mine ? t(lang, 'cal_you') : ownerName(lang, e)}{e.company ? <span className="muted"> · {t(lang, 'cal_company')}</span> : e.team_id !== null ? <span className="muted"> · {teamName(lang, e)}</span> : null}</td>
                <td>{e.my_answer === null ? null : e.my_answer === 'waiting' ? <strong>{answerWord(lang, e.my_answer)}</strong> : answerWord(lang, e.my_answer)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

const EMPTY_WHAT: WhatForm = { title: '', notes: '', place: '', allDay: false, startDate: '', startTime: '', endDate: '', endTime: '' };

/** The words and the time of an entry: the fields the new form and the change form share. */
function WhatFields({ lang, what, onChange }: { lang: Ctx['lang']; what: WhatForm; onChange: (w: WhatForm) => void }) {
  const set = (patch: Partial<WhatForm>) => onChange({ ...what, ...patch });
  return (
    <>
      <Field label={t(lang, 'cal_title')}>
        <input required maxLength={TITLE_MAX} value={what.title} onChange={(e) => set({ title: e.target.value })} />
      </Field>
      <label><input type="checkbox" checked={what.allDay} onChange={(e) => set({ allDay: e.target.checked })} /> {t(lang, 'cal_all_day')}</label>
      {what.allDay ? (
        <>
          <Field label={t(lang, 'cal_first_day')}>
            <input required type="date" dir="ltr" value={what.startDate} onChange={(e) => set({ startDate: e.target.value })} />
          </Field>
          <Field label={t(lang, 'cal_last_day')}>
            <input required type="date" dir="ltr" min={what.startDate} value={what.endDate} onChange={(e) => set({ endDate: e.target.value })} />
          </Field>
        </>
      ) : (
        <>
          <Field label={t(lang, 'cal_starts')}>
            <input required type="date" dir="ltr" aria-label={`${t(lang, 'cal_starts')} · ${t(lang, 'cal_date')}`} value={what.startDate}
              onChange={(e) => set({ startDate: e.target.value, endDate: what.endDate === '' ? e.target.value : what.endDate })} />
            <input required type="time" dir="ltr" aria-label={`${t(lang, 'cal_starts')} · ${t(lang, 'cal_time')}`} value={what.startTime}
              onChange={(e) => set({ startTime: e.target.value })} />
          </Field>
          <Field label={t(lang, 'cal_ends')}>
            <input required type="date" dir="ltr" aria-label={`${t(lang, 'cal_ends')} · ${t(lang, 'cal_date')}`} min={what.startDate} value={what.endDate}
              onChange={(e) => set({ endDate: e.target.value })} />
            <input required type="time" dir="ltr" aria-label={`${t(lang, 'cal_ends')} · ${t(lang, 'cal_time')}`} value={what.endTime}
              onChange={(e) => set({ endTime: e.target.value })} />
          </Field>
        </>
      )}
      <Field label={t(lang, 'cal_place')}>
        <input maxLength={PLACE_MAX} value={what.place} onChange={(e) => set({ place: e.target.value })} />
      </Field>
      <Field label={t(lang, 'cal_notes')} hint={t(lang, 'cal_notes_hint')}>
        <textarea rows={3} maxLength={NOTES_MAX} value={what.notes} onChange={(e) => set({ notes: e.target.value })} />
      </Field>
    </>
  );
}

/** People to choose by name: a search and a list of check boxes, at most 50 chosen. */
function PeoplePicker({ lang, people, chosen, onChange }: {
  lang: Ctx['lang']; people: readonly PersonChoice[]; chosen: ReadonlySet<string>; onChange: (c: Set<string>) => void;
}) {
  const [search, setSearch] = useState('');
  const shown = matchPeople(people, search).slice(0, 50);
  const flip = (id: string, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(id); else next.delete(id);
    onChange(next);
  };
  return (
    <>
      <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t(lang, 'message_find_people')} />
      <p className="muted">{t(lang, 'cal_people_chosen', { n: chosen.size })}</p>
      {shown.map((p) => (
        <label key={p.person_id}>
          <input type="checkbox" checked={chosen.has(p.person_id)} onChange={(e) => flip(p.person_id, e.target.checked)} />{' '}
          {personName(lang, p)} · {p.employee_number}
        </label>
      ))}
    </>
  );
}

/**
 * A new entry: its words and time, a team to share it with or none, and people to invite. Sent
 * with where it is written from and no owner. A lost answer is settled by reading the calendar of
 * its first day: the entry is on it, or it is not.
 */
export function CalendarNew({ ctx }: { ctx: Ctx }) {
  const { api, lang, facilityId, onFailure } = ctx;
  const rights = calendarRights(ctx.viewer);
  const [choices, setChoices] = useState<CalendarPeople | null>(null);
  const [loadFailure, setLoadFailure] = useState<Failure | null>(null);
  const [ids, setIds] = useState(() => formIds(['decision_id', 'entry_id'] as const));
  const [what, setWhat] = useState<WhatForm>(EMPTY_WHAT);
  const [teamId, setTeamId] = useState('');
  const [company, setCompany] = useState(false);
  const [people, setPeople] = useState<Set<string>>(() => new Set());
  const [problem, setProblem] = useState<string | null>(null);
  const sent = useRef<CalendarWhatInput | null>(null);

  useEffect(() => {
    let live = true;
    void api.calendarPeople(facilityId).then((answer) => {
      if (!live) return;
      if (answer.ok) setChoices(answer.value);
      else if (!onFailure(answer)) setLoadFailure(answer);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, facilityId]);

  const done: Done = (outcome) => {
    if (outcome === 'checked' || outcome === 'stale') return;
    ctx.navigate({ screen: 'calendar_entry', entryId: ids.entry_id },
      t(lang, outcome === 'already' ? 'cal_already_recorded' : 'cal_made'));
  };
  const w = useWrite(ctx, () => {
    const p = firstDayOf(sent.current!);
    return api.myCalendar(facilityId, p.from, p.to);
  }, done, () => setIds(formIds(['decision_id', 'entry_id'] as const)),
  (seen) => entryMade(seen as CalendarPeriod, ids.entry_id));

  if (!rights.writes) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
  if (choices === null) {
    return <section><a href="#calendar">{t(lang, 'back')}</a>{loadFailure ? <FailureNotice lang={lang} failure={loadFailure} /> : <Loading lang={lang} />}</section>;
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const input = whatInput(what);
    if (!input.ok) return setProblem(whatProblemText(lang, input.problem));
    if (people.size > PEOPLE_MAX) return setProblem(t(lang, 'cal_too_many', { n: PEOPLE_MAX }));
    setProblem(null);
    sent.current = input.value;
    const body = makeBody(ids, facilityId, input.value, teamId === '' ? null : teamId, choices?.company === true && company, [...people]);
    void w.run(() => api.makeCalendarEntry(body));
  }

  return (
    <section>
      <a href="#calendar">{t(lang, 'back')}</a>
      <header className="page-header"><h1>{t(lang, 'cal_new')}</h1></header>
      <form onSubmit={submit}>
        {problem ? <Notice tone="error" text={problem} /> : null}
        {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
        {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
        <fieldset className="plain" disabled={w.locked}>
          <WhatFields lang={lang} what={what} onChange={setWhat} />
          {choices.company ? (
            <Field label={t(lang, 'cal_shared')} hint={t(lang, 'cal_company_hint')}>
              <label><input type="checkbox" checked={company} onChange={(e) => setCompany(e.target.checked)} /> {t(lang, 'cal_company')}</label>
            </Field>
          ) : null}
          {choices.teams.length > 0 && !(choices.company && company) ? (
            <Field label={t(lang, 'cal_team')} hint={t(lang, 'cal_team_hint')}>
              <select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                <option value="">{t(lang, 'cal_team_none')}</option>
                {choices.teams.map((tm) => <option key={tm.team_id} value={tm.team_id}>{lang === 'ar' ? tm.name_ar : tm.name_en}</option>)}
              </select>
            </Field>
          ) : null}
          <Field label={t(lang, 'cal_people')} hint={t(lang, 'cal_people_hint', { n: PEOPLE_MAX })}>
            <PeoplePicker lang={lang} people={invitable(choices.people, null, ctx.data.person.person_id)} chosen={people} onChange={setPeople} />
          </Field>
          <button type="submit" className="primary" disabled={w.busy}>{t(lang, 'cal_make')}</button>
        </fieldset>
      </form>
    </section>
  );
}

/** One entry, who is invited and how they answered, its history newest first, and the steps 0095 takes from the reader. */
export function CalendarEntryPage({ ctx, entryId }: { ctx: Ctx; entryId: string }) {
  const { api, lang, facilityId, onFailure } = ctx;
  const rights = calendarRights(ctx.viewer);
  const [entry, setEntry] = useState<CalendarDetail | null>(null);
  const [choices, setChoices] = useState<CalendarPeople | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [held, setHeld] = useState(0);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const answer = await api.getCalendarEntry(facilityId, entryId);
    if (mine !== seq.current) return;
    if (answer.ok) {
      setEntry(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure, facilityId, entryId]);

  useEffect(() => {
    setEntry(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  const owns = entry?.mine === true;
  useEffect(() => {
    if (!rights.writes || !owns) return undefined;
    let live = true;
    void api.calendarPeople(facilityId).then((answer) => {
      if (live && answer.ok) setChoices(answer.value);
    });
    return () => {
      live = false;
    };
  }, [api, facilityId, rights.writes, owns]);

  const afterWrite: Done = (outcome) => {
    setBanner(outcome === 'checked' ? null : outcome === 'already' ? t(lang, 'cal_already_recorded') : t(lang, 'saved'));
    void load();
  };
  const page: PageHooks = { started: () => setBanner(null), doubt: (on) => setHeld((n) => n + (on ? 1 : -1)), held: held > 0 };

  if (entry === null) {
    return <section><a href="#calendar">{t(lang, 'back')}</a>{failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />}</section>;
  }
  const steps = stepsOffered(entry, rights);
  const props = { ctx, entry, onDone: afterWrite, page };
  const k = entry.as_of_decision_id;
  const me = ctx.data.person.person_id;
  return (
    <section>
      <a href="#calendar">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1>{entry.title}</h1>
        {entry.status === 'cancelled' ? <em>{t(lang, 'cal_status_cancelled')}</em> : null}
      </header>
      {banner ? <Notice tone="ok" text={banner} /> : null}
      <dl className="facts">
        <dt>{t(lang, 'cal_when')}</dt>
        <dd>{whenText(lang, entry)}</dd>
        {entry.place !== null ? <><dt>{t(lang, 'cal_place')}</dt><dd>{entry.place}</dd></> : null}
        <dt>{t(lang, 'cal_owner')}</dt>
        <dd>{entry.mine ? t(lang, 'cal_you') : ownerName(lang, entry)}</dd>
        <dt>{t(lang, 'cal_shared')}</dt>
        <dd>{entry.company ? t(lang, 'cal_company') : entry.team_id !== null ? teamName(lang, entry) : entry.invitations.length === 0 ? t(lang, 'cal_private') : t(lang, 'cal_invited')}</dd>
        {entry.my_answer !== null ? <><dt>{t(lang, 'cal_my_answer')}</dt><dd>{answerWord(lang, entry.my_answer)}</dd></> : null}
      </dl>
      {entry.notes !== null ? <p className="message-body">{entry.notes}</p> : null}
      <h2>{t(lang, 'cal_invited')}</h2>
      {entry.invitations.length === 0 ? <p className="muted">{t(lang, 'cal_no_one_invited')}</p> : (
        <table className="table">
          <tbody>
            {entry.invitations.map((i) => (
              <tr key={i.person_id}>
                <td>{i.person_id === me ? t(lang, 'cal_you') : personName(lang, i)}</td>
                <td>{answerWord(lang, i.answer)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {steps.has('answer') ? <AnswerStep key={`answer:${k}`} {...props} /> : null}
      {steps.has('change') ? <ChangeStep key={`change:${k}`} {...props} /> : null}
      {steps.has('invite') && choices !== null
        ? <PeopleStep key={`invite:${k}`} {...props} step="invite" people={invitable(choices.people, entry, me)} /> : null}
      {steps.has('uninvite')
        ? <PeopleStep key={`uninvite:${k}`} {...props} step="uninvite"
            people={entry.invitations.map((i) => ({ person_id: i.person_id, full_name_en: i.full_name_en, full_name_ar: i.full_name_ar, employee_number: '' }))} />
        : null}
      {steps.has('cancel') ? <CancelStep key={`cancel:${k}`} {...props} /> : null}
      <h2>{t(lang, 'history')}</h2>
      <table className="table">
        <thead><tr><th>{t(lang, 'decided_at')}</th><th /><th /><th /></tr></thead>
        <tbody>
          {entry.history.map((d) => {
            const kind = asKey(`cal_kind_${d.kind}`);
            const by = personName(lang, { full_name_en: d.actor_name_en, full_name_ar: d.actor_name_ar });
            return (
              <tr key={d.decision_id}>
                <td>{formatDateTime(lang, d.decided_at)}</td>
                <td>{kind === null ? d.kind : label(lang, kind)}</td>
                <td>
                  {d.answer !== null ? answerWord(lang, d.answer) : null}
                  {(d.kind === 'invited' || d.kind === 'uninvited') && d.people > 0 ? <bdi dir="ltr">{d.people}</bdi> : null}
                  {d.reason !== null ? <span className="muted"> {d.reason}</span> : null}
                </td>
                <td className="muted">{by}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

interface StepProps { ctx: Ctx; entry: CalendarDetail; onDone: Done; page: PageHooks }

function useStep(ctx: Ctx, entry: CalendarDetail, onDone: Done, page: PageHooks) {
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const w = useWrite(ctx, () => ctx.api.getCalendarEntry(ctx.facilityId, entry.entry_id), onDone,
    () => setIds(formIds(['decision_id'] as const)),
    (seen) => calendarDecisionRecorded(seen as CalendarDetail, ids.decision_id), undefined, page);
  return { ids, w };
}

function AnswerStep({ ctx, entry, onDone, page }: StepProps) {
  const { api, lang, facilityId } = ctx;
  const { ids, w } = useStep(ctx, entry, onDone, page);

  function answer(value: 'accepted' | 'declined') {
    page.started?.();
    const body = { step: 'answer', body: { facility_id: facilityId, decision_id: ids.decision_id, answer: value } } as const;
    void w.run(() => api.decideCalendarEntry(entry.entry_id, body));
  }

  return (
    <form className="inline-form" onSubmit={(e) => e.preventDefault()}>
      <h3>{t(lang, 'cal_answer')}</h3>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <button type="button" className="primary" disabled={w.busy || entry.my_answer === 'accepted'} onClick={() => answer('accepted')}>
          {t(lang, 'cal_accept')}
        </button>{' '}
        <button type="button" disabled={w.busy || entry.my_answer === 'declined'} onClick={() => answer('declined')}>
          {t(lang, 'cal_decline')}
        </button>
      </fieldset>
    </form>
  );
}

function ChangeStep({ ctx, entry, onDone, page }: StepProps) {
  const { api, lang, facilityId } = ctx;
  const { ids, w } = useStep(ctx, entry, onDone, page);
  const [what, setWhat] = useState<WhatForm>(() => whatOf(entry));
  const [problem, setProblem] = useState<string | null>(null);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const input = whatInput(what);
    if (!input.ok) return setProblem(whatProblemText(lang, input.problem));
    setProblem(null);
    const body = {
      step: 'change',
      body: { facility_id: facilityId, decision_id: ids.decision_id, expected_decision_id: entry.as_of_decision_id, ...input.value },
    } as const;
    void w.run(() => api.decideCalendarEntry(entry.entry_id, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'cal_change')}</h3>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <WhatFields lang={lang} what={what} onChange={setWhat} />
        <button type="submit" disabled={w.busy}>{t(lang, 'cal_change')}</button>
      </fieldset>
    </form>
  );
}

function PeopleStep({ ctx, entry, onDone, page, step, people }: StepProps & { step: 'invite' | 'uninvite'; people: readonly PersonChoice[] }) {
  const { api, lang, facilityId } = ctx;
  const { ids, w } = useStep(ctx, entry, onDone, page);
  const [picked, setChosen] = useState<Set<string>>(() => new Set());
  const [problem, setProblem] = useState<string | null>(null);
  // Inviting or taking off moves no entry stamp, so this form is not drawn again
  // after one: only those still offered stay chosen, or a person invited a moment
  // ago would be sent again, hidden, and refused as unchanged.
  const chosen = new Set([...picked].filter((id) => people.some((p) => p.person_id === id)));

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    if (chosen.size === 0) return setProblem(t(lang, 'cal_choose_people'));
    if (chosen.size > PEOPLE_MAX) return setProblem(t(lang, 'cal_too_many', { n: PEOPLE_MAX }));
    setProblem(null);
    const body = { step, body: { facility_id: facilityId, decision_id: ids.decision_id, people: [...chosen] } } as const;
    void w.run(() => api.decideCalendarEntry(entry.entry_id, body));
  }

  const heading = step === 'invite' ? 'cal_invite_more' : 'cal_uninvite';
  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, heading)}</h3>
      {step === 'uninvite' ? <p className="muted">{t(lang, 'cal_uninvite_hint')}</p> : null}
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <PeoplePicker lang={lang} people={people} chosen={chosen} onChange={setChosen} />
        <button type="submit" disabled={w.busy}>{t(lang, heading)}</button>
      </fieldset>
    </form>
  );
}

function CancelStep({ ctx, entry, onDone, page }: StepProps) {
  const { api, lang, facilityId } = ctx;
  const { ids, w } = useStep(ctx, entry, onDone, page);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(false);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const stated = optionalReason(reason);
    if (stated === false) return setProblem(true);
    setProblem(false);
    const body = { step: 'cancel', body: { facility_id: facilityId, decision_id: ids.decision_id, reason: stated } } as const;
    void w.run(() => api.decideCalendarEntry(entry.entry_id, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'cal_cancel')}</h3>
      {problem ? <Notice tone="error" text={t(lang, 'cal_bad_reason', { n: REASON_MAX })} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'reason')} hint={t(lang, 'cal_cancel_hint')}>
          <input maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" disabled={w.busy}>{t(lang, 'cal_cancel')}</button>
      </fieldset>
    </form>
  );
}
