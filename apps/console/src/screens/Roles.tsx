import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { CapabilityRow, Failure, RoleDecision, RoleRow, RolesData } from '../api.ts';
import type { Ctx } from '../context.ts';
import { formIds } from '../ids.ts';
import { label, localName, t } from '../i18n.ts';
import {
  ACTIONS, boxLocked, capabilityGroups, heldKeys, NAME_MAX, permissionChange, permissionKey, retireOffered, roleKeyOk,
  rolesRights, suggestRoleKey,
} from '../roles.ts';
import { formatRiyadh } from '../transfer-prices.ts';
import type { Done, PageHooks } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice, ReasonField } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

type Banner = { tone: 'ok' | 'info'; text: string } | null;

/** Every role and the register of capabilities, read once per page and again after a write. */
function useRoles(ctx: Ctx): { data: RolesData | null; failure: Failure | null; reload: () => Promise<void> } {
  const { api, onFailure } = ctx;
  const [data, setData] = useState<RolesData | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  // Only the newest read may draw.
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++seq.current;
    const answer = await api.listRoles();
    if (mine !== seq.current) return;
    if (answer.ok) {
      setData(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure]);
  useEffect(() => {
    void reload();
    return () => {
      seq.current++;
    };
  }, [reload]);
  return { data, failure, reload };
}

/** Every role, with how many people hold it and how many permissions it has (0060). */
export function RolesList({ ctx }: { ctx: Ctx }) {
  const { lang } = ctx;
  const rights = rolesRights(ctx.viewer);
  const { data, failure } = useRoles(ctx);
  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'roles')}</h1>
        {rights.writes ? <a className="button primary" href="#roles/new">{t(lang, 'role_new')}</a> : null}
      </header>
      <p className="muted">{t(lang, 'roles_hint')}</p>
      {!rights.writes ? <Notice tone="info" text={t(lang, 'roles_read_only')} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {data === null && failure === null ? <Loading lang={lang} /> : null}
      {data !== null && data.roles.length === 0 ? <p className="muted">{t(lang, 'no_roles')}</p> : null}
      {data !== null && data.roles.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{lang === 'ar' ? t(lang, 'name_ar') : t(lang, 'name_en')}</th>
              <th>{t(lang, 'role_key')}</th>
              <th>{t(lang, 'role_holders')}</th>
              <th>{t(lang, 'role_permission_count')}</th>
            </tr>
          </thead>
          <tbody>
            {data.roles.map((r) => (
              <tr key={r.role_key} className={r.status === 'retired' ? 'retired' : undefined}>
                <td>
                  <a href={`#roles/${r.role_key}`}>{localName(lang, r)}</a>
                  {r.protected ? <> · <em>{t(lang, 'role_protected')}</em></> : null}
                  {r.status === 'retired' ? <> · <em>{t(lang, 'status_retired')}</em></> : null}
                </td>
                <td className="code"><bdi dir="ltr">{r.role_key}</bdi></td>
                <td>{r.holders}</td>
                <td>{r.permissions.length}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

/**
 * The boxes: one row per capability, grouped by module, a box per action. `locked` boxes are
 * shown as they are and cannot be changed (R2); `disabled` holds every box while a request is
 * out or the person may not change the role.
 */
function PermissionGrid({ ctx, capabilities, ticked, held, role, disabled, onToggle }: {
  ctx: Ctx; capabilities: readonly CapabilityRow[]; ticked: ReadonlySet<string>; held: ReadonlySet<string>;
  role: RoleRow | null; disabled: boolean; onToggle: (key: string) => void;
}) {
  const { lang } = ctx;
  return (
    <table className="table">
      <thead>
        <tr>
          <th>{t(lang, 'role_capability')}</th>
          <th>{t(lang, 'role_capability_state')}</th>
          {ACTIONS.map((a) => <th key={a}>{t(lang, `action_${a}`)}</th>)}
        </tr>
      </thead>
      {capabilityGroups(capabilities).map(({ group, rows }) => (
        <tbody key={group}>
          {rows.map((c) => (
            <tr key={c.capability_key}>
              <td>
                {localName(lang, c)}
                <div className="muted code"><bdi dir="ltr">{c.capability_key}</bdi></div>
              </td>
              <td>{label(lang, `cap_state_${c.state}`)}</td>
              {ACTIONS.map((a) => {
                const key = permissionKey(c.capability_key, a);
                const locked = boxLocked(role, c, held.has(key));
                const name = `${localName(lang, c)} · ${t(lang, `action_${a}`)}`;
                return (
                  <td key={a}>
                    <input type="checkbox" aria-label={name} title={name} checked={ticked.has(key)}
                           disabled={disabled || locked} onChange={() => onToggle(key)} />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}

/**
 * A new role: its key, its two names, and the boxes it starts with, optionally copied from
 * another role. Nothing links the two afterwards.
 */
export function RoleNew({ ctx }: { ctx: Ctx }) {
  const { api, lang } = ctx;
  const { data, failure } = useRoles(ctx);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [nameEn, setNameEn] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [key, setKey] = useState('');
  // Until the person types a key, it follows the English name.
  const [keyTyped, setKeyTyped] = useState(false);
  const [startFrom, setStartFrom] = useState('');
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [reason, setReason] = useState('');
  // Start over reads the list, which answers whether or not the role was made: its own page
  // answers 404 for a role never made, which would keep the doubt for ever (found in review).
  // Checked and not made, the form stays as typed under a new decision id.
  const done: Done = (outcome) => {
    if (outcome === 'checked' || outcome === 'stale') return;
    ctx.navigate({ screen: 'role', roleKey: key }, t(lang, outcome === 'already' ? 'role_already_recorded' : 'role_created'));
  };
  const w = useWrite(ctx, () => api.listRoles(), done, () => setIds(formIds(['decision_id'] as const)),
    (seen) => (seen as RolesData).roles.some((r) => r.role_key === key && r.last_decision_id === ids.decision_id));

  if (!rolesRights(ctx.viewer).writes) return <Notice tone="info" text={t(lang, 'roles_read_only')} />;
  if (data === null) {
    return <section><a href="#roles">{t(lang, 'back')}</a>{failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />}</section>;
  }

  function copyFrom(roleKey: string) {
    setStartFrom(roleKey);
    const from = data?.roles.find((r) => r.role_key === roleKey);
    setTicked(heldKeys(from?.permissions ?? []));
  }

  function toggle(k: string) {
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const body = {
      decision_id: ids.decision_id, role_key: key, name_en: nameEn.trim(), name_ar: nameAr.trim(),
      permissions: permissionChange(new Set(), ticked).granted, reason,
    };
    void w.run(() => api.createRole(body));
  }

  const keyOk = roleKeyOk(key);
  return (
    <section>
      <a href="#roles">{t(lang, 'back')}</a>
      <header className="page-header"><h1>{t(lang, 'role_new')}</h1></header>
      <form onSubmit={submit}>
        {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
        {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
        <fieldset className="plain" disabled={w.locked}>
          <Field label={t(lang, 'name_en')}>
            <input type="text" required maxLength={NAME_MAX} value={nameEn} onChange={(e) => {
              setNameEn(e.target.value);
              if (!keyTyped) setKey(suggestRoleKey(e.target.value));
            }} />
          </Field>
          <Field label={t(lang, 'name_ar')}>
            <input type="text" required maxLength={NAME_MAX} dir="rtl" value={nameAr} onChange={(e) => setNameAr(e.target.value)} />
          </Field>
          <Field label={t(lang, 'role_key')} hint={t(lang, 'role_key_hint')}>
            <input type="text" required dir="ltr" maxLength={40} value={key} aria-invalid={key !== '' && !keyOk}
                   onChange={(e) => { setKeyTyped(true); setKey(e.target.value); }} />
          </Field>
          <Field label={t(lang, 'role_start_from')}>
            <select value={startFrom} onChange={(e) => copyFrom(e.target.value)}>
              <option value="">{t(lang, 'role_start_empty')}</option>
              {data.roles.filter((r) => r.status === 'active').map((r) => (
                <option key={r.role_key} value={r.role_key}>{localName(lang, r)}</option>
              ))}
            </select>
          </Field>
          <PermissionGrid ctx={ctx} capabilities={data.capabilities} ticked={ticked} held={new Set()} role={null}
                          disabled={w.locked} onToggle={toggle} />
          <ReasonField lang={lang} value={reason} onChange={setReason} />
          <button type="submit" className="primary" disabled={w.busy || !keyOk || nameEn.trim() === '' || nameAr.trim() === ''}>
            {w.busy ? t(lang, 'saving') : t(lang, 'role_create')}
          </button>
        </fieldset>
      </form>
    </section>
  );
}

/**
 * One role: its boxes, saved as one change against the role as read; its names; retiring it
 * once nobody holds it (R3); and every decision about it.
 */
export function RolePage({ ctx, roleKey }: { ctx: Ctx; roleKey: string }) {
  const { api, lang, onFailure } = ctx;
  const rights = rolesRights(ctx.viewer);
  const [data, setData] = useState<RolesData | null>(null);
  const [history, setHistory] = useState<readonly RoleDecision[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const [held, setHeld] = useState(0);
  // True from a write's answer until the page has read what it left.
  const [reloading, setReloading] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const [r, h] = await Promise.all([api.listRoles(), api.roleHistory(roleKey)]);
    if (mine !== seq.current) return;
    for (const a of [r, h]) {
      if (!a.ok) {
        if (!onFailure(a)) setFailure(a);
        return;
      }
    }
    if (r.ok && h.ok) {
      setData(r.value);
      setHistory(h.value);
      setFailure(null);
      setReloading(false);
    }
  }, [api, onFailure, roleKey]);

  useEffect(() => {
    setData(null);
    setHistory(null);
    setBanner(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  const afterWrite: Done = (outcome) => {
    setBanner(outcome === 'checked' ? null : outcome === 'saved' ? { tone: 'ok', text: t(lang, 'saved') }
      : outcome === 'already' ? { tone: 'info', text: t(lang, 'already_recorded') }
        : { tone: 'info', text: t(lang, 'role_changed_meanwhile') });
    setReloading(true);
    void load();
  };
  const page: PageHooks = { started: () => setBanner(null), doubt: (on) => setHeld((n) => n + (on ? 1 : -1)), held: held > 0 };

  const role = data?.roles.find((r) => r.role_key === roleKey) ?? null;
  if (data === null || history === null) {
    return <section><a href="#roles">{t(lang, 'back')}</a>{failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />}</section>;
  }
  if (role === null) {
    return <section><a href="#roles">{t(lang, 'back')}</a><Notice tone="info" text={t(lang, 'rule_no_role')} /></section>;
  }
  const changes = rights.writes && role.status === 'active' && !reloading;

  return (
    <section>
      <a href="#roles">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1>{localName(lang, role)} <small className="muted code"><bdi dir="ltr">{role.role_key}</bdi></small></h1>
      </header>
      {banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {!rights.writes ? <Notice tone="info" text={t(lang, 'roles_read_only')} /> : null}
      {role.status === 'retired' ? <Notice tone="info" text={t(lang, 'role_is_retired_note')} /> : null}
      {role.protected ? <Notice tone="info" text={t(lang, 'role_admin_locked')} /> : null}
      <p>{t(lang, 'role_holders')}: <a href="#users">{role.holders}</a></p>

      {reloading && failure !== null
        ? <button type="button" onClick={() => { setFailure(null); void load(); }}>{t(lang, 'reload')}</button>
        : reloading ? <Loading lang={lang} /> : null}
      {reloading ? null : (
        <PermissionsForm key={role.last_decision_id ?? 'none'} ctx={ctx} role={role} capabilities={data.capabilities}
                         changes={changes} onDone={afterWrite} page={page} />
      )}
      {changes ? <RenameRole ctx={ctx} role={role} onDone={afterWrite} page={page} /> : null}
      {changes && retireOffered(role) ? <RetireRole ctx={ctx} role={role} onDone={afterWrite} page={page} /> : null}
      {changes && !role.protected && role.assignments > 0 ? <p className="muted">{t(lang, 'role_retire_held')}</p> : null}

      <h2>{t(lang, 'history')}</h2>
      {history.length === 0 ? <p className="muted">{t(lang, 'role_history_none')}</p> : (
        <table className="table">
          <thead>
            <tr><th>{t(lang, 'decided_at')}</th><th>{t(lang, 'decision')}</th><th>{t(lang, 'reason')}</th><th>{t(lang, 'decided_by')}</th></tr>
          </thead>
          <tbody>
            {history.map((d) => (
              <tr key={d.decision_id}>
                <td>{formatRiyadh(lang, d.decided_at)}</td>
                <td>
                  {label(lang, `kind_${d.kind}`)}
                  {d.name_en !== null ? <> · {localName(lang, d)}</> : null}
                  {d.changes.length > 0 ? (
                    <ul className="plain">
                      {d.changes.map((c) => {
                        const cap = data.capabilities.find((x) => x.capability_key === c.capability_key);
                        return (
                          <li key={`${c.capability_key}:${c.action}`}>
                            {t(lang, c.change === 'granted' ? 'role_added' : 'role_removed')}:{' '}
                            {cap !== undefined ? localName(lang, cap) : <bdi dir="ltr">{c.capability_key}</bdi>} · {label(lang, `action_${c.action}`)}
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </td>
                <td><bdi>{d.reason}</bdi></td>
                <td>{localName(lang, { name_en: d.actor_name_en, name_ar: d.actor_name_ar })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** The boxes, against the role as read: what was ticked and what was cleared, as one decision. */
function PermissionsForm({ ctx, role, capabilities, changes, onDone, page }: {
  ctx: Ctx; role: RoleRow; capabilities: readonly CapabilityRow[]; changes: boolean; onDone: Done; page: PageHooks;
}) {
  const { api, lang } = ctx;
  const [held] = useState(() => heldKeys(role.permissions));
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => heldKeys(role.permissions));
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const w = useWrite(ctx, () => api.roleHistory(role.role_key), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setReason('');
  }, (seen) => (seen as readonly RoleDecision[]).some((d) => d.decision_id === ids.decision_id), undefined, page);

  const change = permissionChange(held, ticked);
  const count = change.granted.length + change.revoked.length;

  function toggle(k: string) {
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const name = role.role_key;
    const body = { decision_id: ids.decision_id, granted: change.granted, revoked: change.revoked, reason };
    void w.run(() => api.changeRolePermissions(name, body));
  }

  return (
    <form onSubmit={submit}>
      <h2>{t(lang, 'role_permission_count')}</h2>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <PermissionGrid ctx={ctx} capabilities={capabilities} ticked={ticked} held={held} role={role}
                      disabled={!changes || w.locked} onToggle={toggle} />
      {changes ? (
        <fieldset className="plain" disabled={w.locked}>
          <p className="muted">{count === 0 ? t(lang, 'role_no_changes')
            : t(lang, 'role_changes_count', { granted: change.granted.length, revoked: change.revoked.length })}</p>
          <ReasonField lang={lang} value={reason} onChange={setReason} />
          <button type="submit" className="primary" disabled={w.busy || count === 0}>
            {w.busy ? t(lang, 'saving') : t(lang, 'role_save_permissions')}
          </button>
        </fieldset>
      ) : null}
    </form>
  );
}

function RenameRole({ ctx, role, onDone, page }: { ctx: Ctx; role: RoleRow; onDone: Done; page: PageHooks }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [nameEn, setNameEn] = useState(role.name_en);
  const [nameAr, setNameAr] = useState(role.name_ar);
  const [reason, setReason] = useState('');
  const w = useWrite(ctx, () => api.roleHistory(role.role_key), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setReason('');
  }, (seen) => (seen as readonly RoleDecision[]).some((d) => d.decision_id === ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    const name = role.role_key;
    const body = { decision_id: ids.decision_id, name_en: nameEn.trim(), name_ar: nameAr.trim(), reason };
    void w.run(() => api.renameRole(name, body));
  }

  if (!open) {
    return <button type="button" disabled={w.locked} onClick={() => {
      setNameEn(role.name_en);
      setNameAr(role.name_ar);
      setReason('');
      setOpen(true);
    }}>{t(lang, 'role_rename')}</button>;
  }
  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'role_rename')}</h3>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'name_en')}>
          <input type="text" required maxLength={NAME_MAX} value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
        </Field>
        <Field label={t(lang, 'name_ar')}>
          <input type="text" required maxLength={NAME_MAX} dir="rtl" value={nameAr} onChange={(e) => setNameAr(e.target.value)} />
        </Field>
        <ReasonField lang={lang} value={reason} onChange={setReason} />
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'role_rename')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** R3: offered only when nobody holds the role; 0060 says so again if someone took it meanwhile. */
function RetireRole({ ctx, role, onDone, page }: { ctx: Ctx; role: RoleRow; onDone: Done; page: PageHooks }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const w = useWrite(ctx, () => api.roleHistory(role.role_key), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setReason('');
  }, (seen) => (seen as readonly RoleDecision[]).some((d) => d.decision_id === ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    const name = role.role_key;
    const body = { decision_id: ids.decision_id, reason };
    void w.run(() => api.retireRole(name, body));
  }

  if (!open) {
    return <button type="button" className="danger" disabled={w.locked} onClick={() => { setReason(''); setOpen(true); }}>{t(lang, 'role_retire')}</button>;
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'role_retire_hint')}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <ReasonField lang={lang} value={reason} onChange={setReason} />
        <button type="submit" className="danger" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'role_retire')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}
