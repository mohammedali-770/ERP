import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Failure, PersonChoice, RequestDetail, RequestLists, RequestRow } from '../api.ts';
import type { Ctx } from '../context.ts';
import { formatDateTime } from '../format.ts';
import { formIds } from '../ids.ts';
import { asKey, label, t, type Key } from '../i18n.ts';
import { matchPeople, personName } from '../messaging.ts';
import {
  BODY_MAX, REASON_MAX, TITLE_MAX, aboutLabel, aboutLink, aboutOf, dueProblem, handOnTo, optionalReason, raiseBody, raiseProblem, reasonOk,
  requestDecisionRecorded, requestRaised, requestRights, stepsOffered,
} from '../requests.ts';
import type { Done, PageHooks } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';
import { quietRead } from '../refresh.ts';

const ownerName = (lang: Ctx['lang'], r: RequestRow) => personName(lang, { full_name_en: r.owner_name_en, full_name_ar: r.owner_name_ar });
const raiserName = (lang: Ctx['lang'], r: RequestRow) => personName(lang, { full_name_en: r.raised_by_name_en, full_name_ar: r.raised_by_name_ar });

function statusWord(lang: Ctx['lang'], r: RequestRow): string {
  if (r.status === 'open' && r.late) return t(lang, 'request_late');
  return t(lang, r.status === 'open' ? 'request_status_open' : r.status === 'done' ? 'request_status_done' : 'request_status_cancelled');
}

/**
 * A person's requests: those given to them and those they asked (0091, ADR-0101). Asked where
 * the person works, on their doing and quietly on the refresh tick (refresh.ts).
 */
export function AsksList({ ctx }: { ctx: Ctx }) {
  const { api, lang, facilityId, onFailure } = ctx;
  const rights = requestRights(ctx.viewer);
  const [lists, setLists] = useState<RequestLists | null>(null);
  const [closed, setClosed] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const answer = await api.myRequests(facilityId, closed);
    if (mine !== seq.current) return;
    if (answer.ok) {
      setLists(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure, facilityId, closed]);

  useEffect(() => {
    setLists(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  // The refresh tick (refresh.ts): read again quietly, keeping the lists shown.
  const lastTick = useRef(ctx.refreshTick);
  useEffect(() => {
    if (!quietRead(lastTick.current, ctx.refreshTick)) return;
    lastTick.current = ctx.refreshTick;
    void load();
  }, [ctx.refreshTick, load]);

  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'requests')}</h1>
        {rights.writes ? <a className="button primary" href="#requests/new">{t(lang, 'request_new')}</a> : null}
      </header>
      <p className="muted">{t(lang, 'requests_hint')}</p>
      <label><input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} /> {t(lang, 'request_show_closed')}</label>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {lists === null && failure === null ? <Loading lang={lang} /> : null}
      {lists !== null ? (
        <>
          <h2>{t(lang, 'request_given_to_me')}</h2>
          <RequestTable ctx={ctx} rows={lists.mine} who="raiser" />
          <h2>{t(lang, 'request_asked_by_me')}</h2>
          <RequestTable ctx={ctx} rows={lists.asked} who="owner" />
        </>
      ) : null}
    </section>
  );
}

function RequestTable({ ctx, rows, who }: { ctx: Ctx; rows: readonly RequestRow[]; who: 'raiser' | 'owner' }) {
  const { lang } = ctx;
  if (rows.length === 0) return <p className="muted">{t(lang, 'request_none')}</p>;
  return (
    <table className="table">
      <thead>
        <tr>
          <th>{t(lang, 'request_title')}</th>
          <th>{t(lang, who === 'raiser' ? 'request_asked_by' : 'request_owner')}</th>
          <th>{t(lang, 'request_due')}</th>
          <th>{t(lang, 'request_status')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.request_id}>
            <td><a href={`#requests/${r.request_id}`}>{r.title}</a></td>
            <td>{who === 'raiser' ? raiserName(lang, r) : ownerName(lang, r)}</td>
            <td><bdi dir="ltr">{r.due_on}</bdi></td>
            <td>{r.late ? <strong>{statusWord(lang, r)}</strong> : statusWord(lang, r)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * A new request: a title, what is asked, one owner and a due day, and the page it is about where
 * it was asked from one ("Ask someone about this screen"). Sent with where it is written from and
 * no raiser. A lost answer is settled by reading the lists: the request is in them, or it is not.
 */
export function AskNew({ ctx, about }: { ctx: Ctx; about: string | null }) {
  const { api, lang, facilityId, onFailure } = ctx;
  const rights = requestRights(ctx.viewer);
  const [people, setPeople] = useState<readonly PersonChoice[] | null>(null);
  const [today, setToday] = useState<string | null>(null);
  const [loadFailure, setLoadFailure] = useState<Failure | null>(null);
  const [ids, setIds] = useState(() => formIds(['decision_id', 'request_id'] as const));
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [dueOn, setDueOn] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const subject = aboutOf(about);

  useEffect(() => {
    let live = true;
    void api.requestOwners(facilityId).then((answer) => {
      if (!live) return;
      if (answer.ok) setPeople(answer.value);
      else if (!onFailure(answer)) setLoadFailure(answer);
    });
    // Today is 0091's, Riyadh's, as the lists answer it: never the browser's clock.
    void api.myRequests(facilityId, false).then((answer) => {
      if (live && answer.ok) setToday(answer.value.today);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, facilityId]);

  const done: Done = (outcome) => {
    if (outcome === 'checked' || outcome === 'stale') return;
    ctx.navigate({ screen: 'request', requestId: ids.request_id },
      t(lang, outcome === 'already' ? 'request_already_recorded' : 'request_raised'));
  };
  const w = useWrite(ctx, () => api.myRequests(facilityId, true), done,
    () => setIds(formIds(['decision_id', 'request_id'] as const)),
    (seen) => requestRaised(seen as RequestLists, ids.request_id));

  if (!rights.writes) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;
  if (people === null || today === null) {
    return <section><a href="#requests">{t(lang, 'back')}</a>{loadFailure ? <FailureNotice lang={lang} failure={loadFailure} /> : <Loading lang={lang} />}</section>;
  }

  const problems: Record<string, Key> = {
    title: 'request_bad_title', body: 'request_bad_body', owner: 'request_no_owner', due: 'request_bad_due', past: 'request_due_past',
  };
  function submit(e: FormEvent) {
    e.preventDefault();
    const wrong = raiseProblem({ title, body: text, ownerId, dueOn }, today!);
    if (wrong !== null) return setProblem(t(lang, problems[wrong]!, { n: wrong === 'title' ? TITLE_MAX : BODY_MAX }));
    setProblem(null);
    const body = raiseBody(ids, { facilityId, title, body: text, ownerId, dueOn, about });
    void w.run(() => api.raiseRequest(body));
  }

  const shown = matchPeople(people.filter((p) => p.person_id !== ctx.data.person.person_id), search).slice(0, 50);
  const aboutHref = subject === null ? null : aboutLink({ about_path: subject.about_path });
  return (
    <section>
      <a href="#requests">{t(lang, 'back')}</a>
      <header className="page-header"><h1>{t(lang, 'request_new')}</h1></header>
      {subject !== null ? (
        <p>{t(lang, 'request_about')}: <a href={aboutHref ?? '#'}>{aboutLabel(lang, subject.about_screen)}</a></p>
      ) : null}
      <form onSubmit={submit}>
        {problem ? <Notice tone="error" text={problem} /> : null}
        {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
        {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
        <fieldset className="plain" disabled={w.locked}>
          <Field label={t(lang, 'request_title')}>
            <input required maxLength={TITLE_MAX} value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label={t(lang, 'request_body')} hint={t(lang, 'request_body_hint')}>
            <textarea rows={4} maxLength={BODY_MAX} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          <Field label={t(lang, 'request_owner')} hint={t(lang, 'request_owner_hint')}>
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t(lang, 'message_find_people')} />
            <select required value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
              <option value="">—</option>
              {shown.map((p) => <option key={p.person_id} value={p.person_id}>{personName(lang, p)} · {p.employee_number}</option>)}
            </select>
          </Field>
          <Field label={t(lang, 'request_due')} hint={t(lang, 'request_due_hint', { today })}>
            <input required type="date" min={today} value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
          </Field>
          <button type="submit" className="primary" disabled={w.busy}>{t(lang, 'request_raise')}</button>
        </fieldset>
      </form>
    </section>
  );
}

/** One request, its history newest first, and the steps 0091 takes from the person reading it (R1). */
export function AskPage({ ctx, requestId }: { ctx: Ctx; requestId: string }) {
  const { api, lang, facilityId, onFailure } = ctx;
  const rights = requestRights(ctx.viewer);
  const [request, setRequest] = useState<RequestDetail | null>(null);
  const [people, setPeople] = useState<readonly PersonChoice[] | null>(null);
  const [today, setToday] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [held, setHeld] = useState(0);
  const seq = useRef(0);
  const me = ctx.data.person.person_id;

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const answer = await api.getRequest(facilityId, requestId);
    if (mine !== seq.current) return;
    if (answer.ok) {
      setRequest(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure, facilityId, requestId]);

  useEffect(() => {
    setRequest(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  useEffect(() => {
    if (!rights.writes) return undefined;
    let live = true;
    void api.requestOwners(facilityId).then((answer) => {
      if (live && answer.ok) setPeople(answer.value);
    });
    void api.myRequests(facilityId, false).then((answer) => {
      if (live && answer.ok) setToday(answer.value.today);
    });
    return () => {
      live = false;
    };
  }, [api, facilityId, rights.writes]);

  const afterWrite: Done = (outcome) => {
    setBanner(outcome === 'checked' ? null : outcome === 'already' ? t(lang, 'request_already_recorded') : t(lang, 'saved'));
    void load();
  };
  const page: PageHooks = { started: () => setBanner(null), doubt: (on) => setHeld((n) => n + (on ? 1 : -1)), held: held > 0 };

  if (request === null) {
    return <section><a href="#requests">{t(lang, 'back')}</a>{failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />}</section>;
  }
  const steps = stepsOffered(request, me, rights);
  const aboutHref = aboutLink(request);
  const props = { ctx, request, onDone: afterWrite, page };
  const k = request.as_of_decision_id;
  return (
    <section>
      <a href="#requests">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1>{request.title}</h1>
        <em>{statusWord(lang, request)}</em>
      </header>
      {banner ? <Notice tone="ok" text={banner} /> : null}
      <dl className="facts">
        <dt>{t(lang, 'request_asked_by')}</dt>
        <dd>{request.raised_by === me ? t(lang, 'message_you') : raiserName(lang, request)} · {formatDateTime(lang, request.raised_at)}</dd>
        <dt>{t(lang, 'request_owner')}</dt>
        <dd>{request.owner_id === me ? t(lang, 'message_you') : ownerName(lang, request)}</dd>
        <dt>{t(lang, 'request_due')}</dt>
        <dd><bdi dir="ltr">{request.due_on}</bdi></dd>
        {request.about_screen !== null ? (
          <>
            <dt>{t(lang, 'request_about')}</dt>
            <dd>{aboutHref !== null ? <a href={aboutHref}>{aboutLabel(lang, request.about_screen)}</a> : aboutLabel(lang, request.about_screen)}</dd>
          </>
        ) : null}
      </dl>
      {request.body !== null ? <p className="message-body">{request.body}</p> : null}
      {steps.has('done') ? <FinishRequest key={`done:${k}`} {...props} /> : null}
      {steps.has('reopen') ? <ReasonStep key={`reopen:${k}`} {...props} step="reopen" /> : null}
      {steps.has('reassign') && people !== null ? <ReassignRequest key={`reassign:${k}`} {...props} people={handOnTo(people, request)} /> : null}
      {steps.has('due') && today !== null ? <MoveDue key={`due:${k}`} {...props} today={today} /> : null}
      {steps.has('cancel') ? <ReasonStep key={`cancel:${k}`} {...props} step="cancel" /> : null}
      <h2>{t(lang, 'history')}</h2>
      <table className="table">
        <thead><tr><th>{t(lang, 'decided_at')}</th><th /><th /><th /></tr></thead>
        <tbody>
          {request.history.map((d) => {
            const kind = asKey(`request_kind_${d.kind}`);
            const by = personName(lang, { full_name_en: d.actor_name_en, full_name_ar: d.actor_name_ar });
            return (
              <tr key={d.decision_id}>
                <td>{formatDateTime(lang, d.decided_at)}</td>
                <td>{kind === null ? d.kind : label(lang, kind)}</td>
                <td>
                  {d.kind === 'raised' || d.kind === 'reassigned' ? personName(lang, { full_name_en: d.owner_name_en, full_name_ar: d.owner_name_ar }) : null}
                  {d.kind === 'due_changed' ? <bdi dir="ltr">{d.due_on}</bdi> : null}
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

interface StepProps { ctx: Ctx; request: RequestDetail; onDone: Done; page: PageHooks }

function FinishRequest({ ctx, request, onDone, page }: StepProps) {
  const { api, lang, facilityId } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState(false);
  const w = useWrite(ctx, () => api.getRequest(facilityId, request.request_id), onDone, () => setIds(formIds(['decision_id'] as const)),
    (seen) => requestDecisionRecorded(seen as RequestDetail, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const stated = optionalReason(note);
    if (stated === false) return setProblem(true);
    setProblem(false);
    const id = request.request_id;
    const body = { step: 'done', body: { facility_id: facilityId, decision_id: ids.decision_id, note: stated } } as const;
    void w.run(() => api.decideRequest(id, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'request_mark_done')}</h3>
      {problem ? <Notice tone="error" text={t(lang, 'request_bad_reason', { n: REASON_MAX })} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'request_note')} hint={t(lang, 'request_note_hint')}>
          <input maxLength={REASON_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{t(lang, 'request_mark_done')}</button>
      </fieldset>
    </form>
  );
}

function ReasonStep({ ctx, request, onDone, page, step }: StepProps & { step: 'reopen' | 'cancel' }) {
  const { api, lang, facilityId } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(false);
  const w = useWrite(ctx, () => api.getRequest(facilityId, request.request_id), onDone, () => setIds(formIds(['decision_id'] as const)),
    (seen) => requestDecisionRecorded(seen as RequestDetail, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    if (!reasonOk(reason)) return setProblem(true);
    setProblem(false);
    const id = request.request_id;
    const body = { step, body: { facility_id: facilityId, decision_id: ids.decision_id, reason: reason.trim() } } as const;
    void w.run(() => api.decideRequest(id, body));
  }

  const heading = step === 'reopen' ? 'request_reopen' : 'request_cancel';
  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, heading)}</h3>
      {problem ? <Notice tone="error" text={t(lang, 'request_reason_required', { n: REASON_MAX })} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'reason')}>
          <input required maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" disabled={w.busy}>{t(lang, heading)}</button>
      </fieldset>
    </form>
  );
}

function ReassignRequest({ ctx, request, onDone, page, people }: StepProps & { people: readonly PersonChoice[] }) {
  const { api, lang, facilityId } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [ownerId, setOwnerId] = useState('');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<Key | null>(null);
  const w = useWrite(ctx, () => api.getRequest(facilityId, request.request_id), onDone, () => setIds(formIds(['decision_id'] as const)),
    (seen) => requestDecisionRecorded(seen as RequestDetail, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    if (ownerId === '') return setProblem('request_no_owner');
    const stated = optionalReason(reason);
    if (stated === false) return setProblem('request_bad_reason');
    setProblem(null);
    const id = request.request_id;
    const body = { step: 'reassign', body: { facility_id: facilityId, decision_id: ids.decision_id, owner_id: ownerId, reason: stated } } as const;
    void w.run(() => api.decideRequest(id, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'request_hand_on')}</h3>
      {problem ? <Notice tone="error" text={t(lang, problem, { n: REASON_MAX })} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'request_owner')}>
          <select required value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
            <option value="">—</option>
            {people.map((p) => <option key={p.person_id} value={p.person_id}>{personName(lang, p)} · {p.employee_number}</option>)}
          </select>
        </Field>
        <Field label={t(lang, 'reason')} hint={t(lang, 'request_note_hint')}>
          <input maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" disabled={w.busy}>{t(lang, 'request_hand_on')}</button>
      </fieldset>
    </form>
  );
}

function MoveDue({ ctx, request, onDone, page, today }: StepProps & { today: string }) {
  const { api, lang, facilityId } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [dueOn, setDueOn] = useState(request.due_on);
  const [problem, setProblem] = useState<Key | null>(null);
  const w = useWrite(ctx, () => api.getRequest(facilityId, request.request_id), onDone, () => setIds(formIds(['decision_id'] as const)),
    (seen) => requestDecisionRecorded(seen as RequestDetail, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const wrong = dueProblem(dueOn, today);
    if (wrong !== null) return setProblem(wrong === 'due' ? 'request_bad_due' : 'request_due_past');
    setProblem(null);
    const id = request.request_id;
    const body = { step: 'due', body: { facility_id: facilityId, decision_id: ids.decision_id, due_on: dueOn } } as const;
    void w.run(() => api.decideRequest(id, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'request_move_due')}</h3>
      {problem ? <Notice tone="error" text={t(lang, problem)} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'request_due')}>
          <input required type="date" min={today} value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
        </Field>
        <button type="submit" disabled={w.busy}>{t(lang, 'request_move_due')}</button>
      </fieldset>
    </form>
  );
}
