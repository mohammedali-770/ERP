import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Failure, PersonRole, PersonRow, RolesData } from '../api.ts';
import type { Ctx } from '../context.ts';
import { formIds } from '../ids.ts';
import { label, localName, t } from '../i18n.ts';
import { assignmentBody, grantableRoles, rolesRights } from '../roles.ts';
import type { Done, PageHooks } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice, ReasonField } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

type Banner = { tone: 'ok' | 'info'; text: string } | null;

const personName = (lang: 'en' | 'ar', p: PersonRow) => localName(lang, { name_en: p.full_name_en, name_ar: p.full_name_ar });

/** A facility's code and name from the viewer's list, or organisation-wide for null. */
function whereLabel(ctx: Ctx, facilityId: string | null): string {
  if (facilityId === null) return t(ctx.lang, 'org_wide');
  const f = ctx.data.facilities.find((x) => x.facility_id === facilityId);
  return f === undefined ? facilityId : `${f.code} — ${localName(ctx.lang, f)}`;
}

function roleLabel(ctx: Ctx, roles: RolesData | null, roleKey: string): string {
  const r = roles?.roles.find((x) => x.role_key === roleKey);
  return r === undefined ? roleKey : localName(ctx.lang, r);
}

/** People and roles, read together, and again after a write. */
function usePeople(ctx: Ctx) {
  const { api, onFailure } = ctx;
  const [people, setPeople] = useState<readonly PersonRow[] | null>(null);
  const [roles, setRoles] = useState<RolesData | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++seq.current;
    const [p, r] = await Promise.all([api.listPeople(), api.listRoles()]);
    if (mine !== seq.current) return;
    for (const a of [p, r]) {
      if (!a.ok) {
        if (!onFailure(a)) setFailure(a);
        return;
      }
    }
    if (p.ok && r.ok) {
      setPeople(p.value);
      setRoles(r.value);
      setFailure(null);
    }
  }, [api, onFailure]);
  useEffect(() => {
    void reload();
    return () => {
      seq.current++;
    };
  }, [reload]);
  return { people, roles, failure, reload };
}

/** Everyone who can sign in, and the roles they hold and where (ADR-0070 R1). */
export function PeopleList({ ctx }: { ctx: Ctx }) {
  const { lang } = ctx;
  const { people, roles, failure } = usePeople(ctx);
  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'users')}</h1></header>
      <p className="muted">{t(lang, 'users_hint')}</p>
      {!rolesRights(ctx.viewer).writes ? <Notice tone="info" text={t(lang, 'users_read_only')} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {people === null && failure === null ? <Loading lang={lang} /> : null}
      {people !== null && people.length === 0 ? <p className="muted">{t(lang, 'no_people')}</p> : null}
      {people !== null && people.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'employee_number')}</th>
              <th>{t(lang, 'user_name')}</th>
              <th>{t(lang, 'user_status')}</th>
              <th>{t(lang, 'user_roles')}</th>
            </tr>
          </thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.person_id} className={p.status === 'active' ? undefined : 'retired'}>
                <td className="code"><a href={`#users/${p.person_id}`} dir="ltr">{p.employee_number}</a></td>
                <td>{personName(lang, p)}</td>
                <td>{label(lang, `person_status_${p.status}`)}</td>
                <td>
                  {p.roles.length === 0 ? <em>—</em> : p.roles.map((r) => (
                    <div key={`${r.role_key}:${r.facility_id ?? 'org'}`}>{roleLabel(ctx, roles, r.role_key)} · {whereLabel(ctx, r.facility_id)}</div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

/** One person: the roles they hold, each taken back with a reason, and a form to give another. */
export function PersonPage({ ctx, personId }: { ctx: Ctx; personId: string }) {
  const { lang } = ctx;
  const rights = rolesRights(ctx.viewer);
  const { people, roles, failure, reload } = usePeople(ctx);
  const [banner, setBanner] = useState<Banner>(null);
  const [held, setHeld] = useState(0);
  const [reloading, setReloading] = useState(false);

  const afterWrite: Done = (outcome) => {
    setBanner(outcome === 'checked' ? null : outcome === 'saved' ? { tone: 'ok', text: t(lang, 'saved') }
      : outcome === 'already' ? { tone: 'info', text: t(lang, 'already_recorded') }
        : { tone: 'info', text: t(lang, 'person_changed_meanwhile') });
    setReloading(true);
    void reload().then(() => setReloading(false));
  };
  const page: PageHooks = { started: () => setBanner(null), doubt: (on) => setHeld((n) => n + (on ? 1 : -1)), held: held > 0 };

  const person = people?.find((p) => p.person_id === personId) ?? null;
  if (people === null || roles === null) {
    return <section><a href="#users">{t(lang, 'back')}</a>{failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />}</section>;
  }
  if (person === null) {
    return <section><a href="#users">{t(lang, 'back')}</a><Notice tone="info" text={t(lang, 'refusal_not_found')} /></section>;
  }
  const changes = rights.writes && !reloading;

  return (
    <section>
      <a href="#users">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1><bdi dir="ltr">{person.employee_number}</bdi> — {personName(lang, person)}</h1>
      </header>
      {banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {!rights.writes ? <Notice tone="info" text={t(lang, 'users_read_only')} /> : null}
      <p>{t(lang, 'user_status')}: {label(lang, `person_status_${person.status}`)}</p>

      <h2>{t(lang, 'user_roles')}</h2>
      {person.roles.length === 0 ? <p className="muted">{t(lang, 'user_no_roles')}</p> : (
        <table className="table">
          <thead><tr><th>{t(lang, 'user_roles')}</th><th>{t(lang, 'user_where')}</th><th /></tr></thead>
          <tbody>
            {person.roles.map((r) => (
              <tr key={`${r.role_key}:${r.facility_id ?? 'org'}:${r.as_of_decision_id}`}>
                <td><a href={`#roles/${r.role_key}`}>{roleLabel(ctx, roles, r.role_key)}</a></td>
                <td>{whereLabel(ctx, r.facility_id)}</td>
                <td>{changes ? <TakeRole ctx={ctx} person={person} held={r} onDone={afterWrite} page={page} /> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {reloading ? <Loading lang={lang} /> : null}
      {changes ? <GiveRole key={person.roles.map((r) => r.as_of_decision_id).join(',')} ctx={ctx} person={person}
                           roles={roles} onDone={afterWrite} page={page} /> : null}
    </section>
  );
}

/** Whether the read shows this person holding (or no longer holding) the role there. */
const holding = (seen: unknown, personId: string, roleKey: string, facilityId: string | null) =>
  (seen as readonly PersonRow[]).find((p) => p.person_id === personId)?.roles
    .some((r) => r.role_key === roleKey && r.facility_id === facilityId) ?? false;

function GiveRole({ ctx, person, roles, onDone, page }: {
  ctx: Ctx; person: PersonRow; roles: RolesData; onDone: Done; page: PageHooks;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  // '' is organisation-wide: the request states null, never leaves it out.
  const [where, setWhere] = useState('');
  const [roleKey, setRoleKey] = useState('');
  const [reason, setReason] = useState('');
  const facilityId = where === '' ? null : where;
  // Read when the request was built, so Start over asks about the grant actually sent.
  const sent = useRef<{ roleKey: string; facilityId: string | null } | null>(null);
  const w = useWrite(ctx, () => api.listPeople(), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setRoleKey('');
    setReason('');
  }, (seen) => sent.current !== null && holding(seen, person.person_id, sent.current.roleKey, sent.current.facilityId),
  undefined, page);

  const options = grantableRoles(roles.roles, person.roles, facilityId);
  useEffect(() => {
    if (roleKey !== '' && !options.some((r) => r.role_key === roleKey)) setRoleKey('');
  }, [options, roleKey]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const id = person.person_id;
    const body = assignmentBody(ids, { roleKey, facilityId, reason });
    sent.current = { roleKey, facilityId };
    void w.run(() => api.grantRole(id, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'user_give_role')}</h3>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'user_where')}>
          <select value={where} onChange={(e) => setWhere(e.target.value)}>
            <option value="">{t(lang, 'org_wide')}</option>
            {ctx.data.facilities.map((f) => (
              <option key={f.facility_id} value={f.facility_id}>{f.code} — {localName(lang, f)}</option>
            ))}
          </select>
        </Field>
        {options.length === 0 ? <p className="muted">{t(lang, 'user_no_grantable')}</p> : (
          <Field label={t(lang, 'user_roles')}>
            <select required value={roleKey} onChange={(e) => setRoleKey(e.target.value)}>
              <option value="" disabled>—</option>
              {options.map((r) => <option key={r.role_key} value={r.role_key}>{localName(lang, r)}</option>)}
            </select>
          </Field>
        )}
        <ReasonField lang={lang} value={reason} onChange={setReason} />
        <button type="submit" className="primary" disabled={w.busy || roleKey === ''}>
          {w.busy ? t(lang, 'saving') : t(lang, 'user_give_role')}
        </button>
      </fieldset>
    </form>
  );
}

function TakeRole({ ctx, person, held, onDone, page }: {
  ctx: Ctx; person: PersonRow; held: PersonRole; onDone: Done; page: PageHooks;
}) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const w = useWrite(ctx, () => api.listPeople(), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setReason('');
  }, (seen) => !holding(seen, person.person_id, held.role_key, held.facility_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    const id = person.person_id;
    const body = assignmentBody(ids, { roleKey: held.role_key, facilityId: held.facility_id, reason });
    void w.run(() => api.revokeRole(id, body));
  }

  if (!open) {
    return <button type="button" className="danger" disabled={w.locked} onClick={() => { setReason(''); setOpen(true); }}>{t(lang, 'user_take_role')}</button>;
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'user_take_role_hint')}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <ReasonField lang={lang} value={reason} onChange={setReason} />
        <button type="submit" className="danger" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'user_take_role')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}
