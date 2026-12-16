import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Failure, PersonChoice, Team, TeamRow } from '../api.ts';
import type { Ctx } from '../context.ts';
import { formatDateTime } from '../format.ts';
import { formIds } from '../ids.ts';
import { asKey, label, localName, t } from '../i18n.ts';
import {
  TEAM_NAME_MAX, addable, createTeamBody, personName, renameTeamBody, teamDecisionRecorded, teamNames, teamRights,
} from '../messaging.ts';
import type { Done, PageHooks } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

/**
 * Every team, with how many are in it (0090, ADR-0100). Teams are their own right (T1), read
 * and changed organisation-wide; a team is retired, never deleted.
 */
export function TeamsList({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = teamRights(ctx.viewer, ctx.facilityId);
  const [rows, setRows] = useState<readonly TeamRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  useEffect(() => {
    let live = true;
    void api.teams().then((answer) => {
      if (!live) return;
      if (answer.ok) setRows(answer.value);
      else if (!onFailure(answer)) setFailure(answer);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure]);

  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'teams')}</h1></header>
      <p className="muted">{t(lang, 'teams_hint')}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null && failure === null ? <Loading lang={lang} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, 'team_no_teams')}</p> : null}
      {rows !== null && rows.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{lang === 'ar' ? t(lang, 'name_ar') : t(lang, 'name_en')}</th>
              <th>{t(lang, 'team_members')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.team_id} className={r.status === 'retired' ? 'retired' : undefined}>
                <td>
                  <a href={`#teams/${r.team_id}`}>{localName(lang, r)}</a>
                  {r.status === 'retired' ? <> · <em>{t(lang, 'status_retired')}</em></> : null}
                </td>
                <td>{t(lang, 'team_members_n', { n: r.members })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {rights.writes ? <NewTeam ctx={ctx} /> : null}
    </section>
  );
}

/** A new team, named in both languages. A lost answer is settled by reading the list. */
function NewTeam({ ctx }: { ctx: Ctx }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id', 'team_id'] as const));
  const [nameEn, setNameEn] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [problem, setProblem] = useState(false);
  const done: Done = (outcome) => {
    if (outcome === 'checked' || outcome === 'stale') return;
    ctx.navigate({ screen: 'team', teamId: ids.team_id }, t(lang, outcome === 'already' ? 'team_already_recorded' : 'team_created'));
  };
  const w = useWrite(ctx, () => api.teams(), done, () => setIds(formIds(['decision_id', 'team_id'] as const)),
    (seen) => (seen as readonly TeamRow[]).some((r) => r.team_id === ids.team_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const names = teamNames(nameEn, nameAr);
    if (names === null) return setProblem(true);
    setProblem(false);
    const body = createTeamBody(ids, names);
    void w.run(() => api.createTeam(body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'team_new')}</h3>
      {problem ? <Notice tone="error" text={t(lang, 'team_bad_names', { n: TEAM_NAME_MAX })} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'name_en')}>
          <input dir="ltr" required maxLength={TEAM_NAME_MAX} value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
        </Field>
        <Field label={t(lang, 'name_ar')}>
          <input dir="rtl" required maxLength={TEAM_NAME_MAX} value={nameAr} onChange={(e) => setNameAr(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'team_create')}</button>
      </fieldset>
    </form>
  );
}

/**
 * One team: its members now and its history. Organisation-wide, to one who may, an active
 * team is renamed, given or loses a member, and retired, one decision at a time; a form whose
 * request is out or in doubt holds the others. Each lost answer is settled by the team's history.
 */
export function TeamPage({ ctx, teamId }: { ctx: Ctx; teamId: string }) {
  const { api, lang, onFailure } = ctx;
  const rights = teamRights(ctx.viewer, ctx.facilityId);
  const [team, setTeam] = useState<Team | null>(null);
  const [people, setPeople] = useState<readonly PersonChoice[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [held, setHeld] = useState(0);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const answer = await api.getTeam(teamId);
    if (mine !== seq.current) return;
    if (answer.ok) {
      setTeam(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure, teamId]);

  useEffect(() => {
    setTeam(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  useEffect(() => {
    if (!rights.writes) return undefined;
    let live = true;
    void api.teamPeople().then((answer) => {
      if (live && answer.ok) setPeople(answer.value);
    });
    return () => {
      live = false;
    };
  }, [api, rights.writes]);

  const afterWrite: Done = (outcome) => {
    setBanner(outcome === 'checked' ? null : outcome === 'already' ? t(lang, 'team_already_recorded') : t(lang, 'saved'));
    void load();
  };
  const page: PageHooks = { started: () => setBanner(null), doubt: (on) => setHeld((n) => n + (on ? 1 : -1)), held: held > 0 };

  if (team === null) {
    return <section><a href="#teams">{t(lang, 'back')}</a>{failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />}</section>;
  }
  const changes = rights.writes && team.status === 'active';
  const names = new Map<string, string>();
  for (const p of [...(people ?? []), ...team.members]) names.set(p.person_id, personName(lang, p));

  return (
    <section>
      <a href="#teams">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1>{localName(lang, team)}</h1>
        {team.status === 'retired' ? <em>{t(lang, 'status_retired')}</em> : null}
      </header>
      {banner ? <Notice tone="ok" text={banner} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      <h2>{t(lang, 'team_members')}</h2>
      {team.members.length === 0 ? <p className="muted">{t(lang, 'team_no_members')}</p> : (
        <table className="table">
          <tbody>
            {team.members.map((m) => (
              <tr key={m.person_id}>
                <td>
                  {personName(lang, m)} <span className="muted"><bdi dir="ltr">{m.employee_number}</bdi></span>
                  {m.person_status !== 'active' ? <> · <em>{t(lang, 'team_person_left')}</em></> : null}
                </td>
                <td>{changes ? <RemoveMember key={`${m.person_id}:${team.as_of_decision_id}`} ctx={ctx} team={team} personId={m.person_id} onDone={afterWrite} page={page} /> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {changes && people !== null ? <AddMember key={team.as_of_decision_id} ctx={ctx} team={team} people={addable(people, team)} onDone={afterWrite} page={page} /> : null}
      {changes ? <RenameTeam key={`rename:${team.as_of_decision_id}`} ctx={ctx} team={team} onDone={afterWrite} page={page} /> : null}
      {changes ? <RetireTeam key={`retire:${team.as_of_decision_id}`} ctx={ctx} team={team} onDone={afterWrite} page={page} /> : null}
      <h2>{t(lang, 'history')}</h2>
      <table className="table">
        <thead><tr><th>{t(lang, 'decided_at')}</th><th /><th /></tr></thead>
        <tbody>
          {team.history.map((d) => {
            const kind = asKey(`team_kind_${d.kind}`);
            return (
              <tr key={d.decision_id}>
                <td>{formatDateTime(lang, d.decided_at)}</td>
                <td>{kind === null ? d.kind : label(lang, kind)}</td>
                <td>
                  {d.person_id !== null ? names.get(d.person_id) ?? '—' : null}
                  {d.name_en !== null || d.name_ar !== null ? localName(lang, d) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

interface FormProps { ctx: Ctx; team: Team; onDone: Done; page: PageHooks }

function RenameTeam({ ctx, team, onDone, page }: FormProps) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [nameEn, setNameEn] = useState(team.name_en);
  const [nameAr, setNameAr] = useState(team.name_ar);
  const [problem, setProblem] = useState(false);
  const w = useWrite(ctx, () => api.getTeam(team.team_id), onDone, () => setIds(formIds(['decision_id'] as const)),
    (seen) => teamDecisionRecorded(seen as Team, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const names = teamNames(nameEn, nameAr);
    if (names === null) return setProblem(true);
    setProblem(false);
    const id = team.team_id;
    const body = renameTeamBody(ids, names);
    void w.run(() => api.renameTeam(id, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'team_rename')}</h3>
      {problem ? <Notice tone="error" text={t(lang, 'team_bad_names', { n: TEAM_NAME_MAX })} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'name_en')}>
          <input dir="ltr" required maxLength={TEAM_NAME_MAX} value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
        </Field>
        <Field label={t(lang, 'name_ar')}>
          <input dir="rtl" required maxLength={TEAM_NAME_MAX} value={nameAr} onChange={(e) => setNameAr(e.target.value)} />
        </Field>
        <button type="submit" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'team_rename')}</button>
      </fieldset>
    </form>
  );
}

function AddMember({ ctx, team, people, onDone, page }: FormProps & { people: readonly PersonChoice[] }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [personId, setPersonId] = useState('');
  const w = useWrite(ctx, () => api.getTeam(team.team_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setPersonId('');
  }, (seen) => teamDecisionRecorded(seen as Team, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    if (personId === '') return;
    const id = team.team_id;
    const body = { decision_id: ids.decision_id, person_id: personId };
    void w.run(() => api.addTeamMember(id, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'team_add_member')}</h3>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'team_choose_person')}>
          <select required value={personId} onChange={(e) => setPersonId(e.target.value)}>
            <option value="">—</option>
            {people.map((p) => <option key={p.person_id} value={p.person_id}>{personName(lang, p)} ({p.employee_number})</option>)}
          </select>
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'team_add_member')}</button>
      </fieldset>
    </form>
  );
}

function RemoveMember({ ctx, team, personId, onDone, page }: FormProps & { personId: string }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const w = useWrite(ctx, () => api.getTeam(team.team_id), onDone, () => setIds(formIds(['decision_id'] as const)),
    (seen) => teamDecisionRecorded(seen as Team, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const id = team.team_id;
    const body = { decision_id: ids.decision_id, person_id: personId };
    void w.run(() => api.removeTeamMember(id, body));
  }

  return (
    <form onSubmit={submit}>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <button type="submit" disabled={w.busy}>{t(lang, 'team_remove_member')}</button>
      </fieldset>
    </form>
  );
}

function RetireTeam({ ctx, team, onDone, page }: FormProps) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [sure, setSure] = useState(false);
  const w = useWrite(ctx, () => api.getTeam(team.team_id), onDone, () => setIds(formIds(['decision_id'] as const)),
    (seen) => teamDecisionRecorded(seen as Team, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    if (!sure) return;
    const id = team.team_id;
    const body = { decision_id: ids.decision_id };
    void w.run(() => api.retireTeam(id, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'team_retire')}</h3>
      <p className="muted">{t(lang, 'team_retire_hint')}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <label><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> {t(lang, 'team_retire_confirm')}</label>
        <button type="submit" disabled={w.busy || !sure}>{t(lang, 'team_retire')}</button>
      </fieldset>
    </form>
  );
}
