import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { CapabilitiesData, CapabilityDecision, CapabilitySwitchRow, Failure } from '../api.ts';
import {
  blockers, capabilitiesRights, opens, REASON_MAX, stateAt, statesOffered, switchBody, switchGroups, type CapabilityState,
} from '../capabilities.ts';
import type { Ctx } from '../context.ts';
import { formIds } from '../ids.ts';
import { label, localName, t } from '../i18n.ts';
import { formatRiyadh } from '../transfer-prices.ts';
import type { Done, PageHooks } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice, ReasonField } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

type Banner = { tone: 'ok' | 'info'; text: string } | null;

/** A capability's name, falling back to its key for one the list no longer holds. */
function nameOf(lang: Ctx['lang'], rows: readonly CapabilitySwitchRow[], key: string): string {
  const row = rows.find((r) => r.capability_key === key);
  return row === undefined ? key : localName(lang, row);
}

/** Every capability with its state organisation-wide, and where a facility has its own (0172). */
export function CapabilitiesList({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = capabilitiesRights(ctx.viewer);
  const [data, setData] = useState<CapabilitiesData | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    void (async () => {
      const answer = await api.listCapabilities();
      if (mine !== seq.current) return;
      if (answer.ok) {
        setData(answer.value);
        setFailure(null);
      } else if (!onFailure(answer)) {
        setFailure(answer);
      }
    })();
    return () => {
      seq.current++;
    };
  }, [api, onFailure]);

  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'capabilities')}</h1>
      </header>
      <p className="muted">{t(lang, 'capabilities_hint')}</p>
      {!rights.writes ? <Notice tone="info" text={t(lang, 'capabilities_read_only')} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {data === null && failure === null ? <Loading lang={lang} /> : null}
      {data !== null ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'role_capability')}</th>
              <th>{t(lang, 'capability_org_wide')}</th>
              <th>{t(lang, 'capability_at_facilities')}</th>
            </tr>
          </thead>
          {switchGroups(data.capabilities).map(({ group, rows }) => (
            <tbody key={group}>
              {rows.map((c) => (
                <tr key={c.capability_key}>
                  <td>
                    <a href={`#capabilities/${c.capability_key}`}>{localName(lang, c)}</a>
                    {c.protected ? <> · <em>{t(lang, 'role_protected')}</em></> : null}
                    <div className="muted code"><bdi dir="ltr">{c.capability_key}</bdi></div>
                  </td>
                  <td>{label(lang, `cap_state_${c.state}`)}</td>
                  <td>
                    {c.facilities.map((f) => (
                      <div key={f.facility_id}><bdi dir="ltr">{f.code}</bdi>: {label(lang, `cap_state_${f.state}`)}</div>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      ) : null}
    </section>
  );
}

/** One capability: where it stands, the switch, and every decision about it, newest first. */
export function CapabilityPage({ ctx, capabilityKey }: { ctx: Ctx; capabilityKey: string }) {
  const { api, lang, onFailure } = ctx;
  const rights = capabilitiesRights(ctx.viewer);
  const [data, setData] = useState<CapabilitiesData | null>(null);
  const [history, setHistory] = useState<readonly CapabilityDecision[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const [held, setHeld] = useState(0);
  // True from a write's answer until the page has read what it left.
  const [reloading, setReloading] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const [l, h] = await Promise.all([api.listCapabilities(), api.capabilityHistory(capabilityKey)]);
    if (mine !== seq.current) return;
    for (const a of [l, h]) {
      if (!a.ok) {
        if (!onFailure(a)) setFailure(a);
        return;
      }
    }
    if (l.ok && h.ok) {
      setData(l.value);
      setHistory(h.value);
      setFailure(null);
      setReloading(false);
    }
  }, [api, onFailure, capabilityKey]);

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
        : { tone: 'info', text: t(lang, 'capability_changed_meanwhile') });
    setReloading(true);
    void load();
  };
  const page: PageHooks = { started: () => setBanner(null), doubt: (on) => setHeld((n) => n + (on ? 1 : -1)), held: held > 0 };

  const row = data?.capabilities.find((c) => c.capability_key === capabilityKey) ?? null;
  if (data === null || history === null) {
    return <section><a href="#capabilities">{t(lang, 'back')}</a>{failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />}</section>;
  }
  if (row === null) {
    return <section><a href="#capabilities">{t(lang, 'back')}</a><Notice tone="info" text={t(lang, 'rule_no_capability')} /></section>;
  }

  return (
    <section>
      <a href="#capabilities">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1>{localName(lang, row)} <small className="muted code"><bdi dir="ltr">{row.capability_key}</bdi></small></h1>
      </header>
      {banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {!rights.writes ? <Notice tone="info" text={t(lang, 'capabilities_read_only')} /> : null}
      {row.protected ? <Notice tone="info" text={t(lang, 'capability_protected_note')} /> : null}

      <table className="table">
        <tbody>
          <tr><th>{t(lang, 'capability_org_wide')}</th><td>{label(lang, `cap_state_${row.state}`)}</td></tr>
          {row.facilities.map((f) => (
            <tr key={f.facility_id}>
              <th><bdi dir="ltr">{f.code}</bdi> · {localName(lang, f)}</th>
              <td>{label(lang, `cap_state_${f.state}`)}</td>
            </tr>
          ))}
          {row.depends_on.length > 0 ? (
            <tr><th>{t(lang, 'capability_needs')}</th><td>{row.depends_on.map((k) => nameOf(lang, data.capabilities, k)).join(', ')}</td></tr>
          ) : null}
          {row.needed_by.length > 0 ? (
            <tr><th>{t(lang, 'capability_needed_by')}</th><td>{row.needed_by.map((k) => nameOf(lang, data.capabilities, k)).join(', ')}</td></tr>
          ) : null}
        </tbody>
      </table>

      {reloading && failure !== null
        ? <button type="button" onClick={() => { setFailure(null); void load(); }}>{t(lang, 'reload')}</button>
        : reloading ? <Loading lang={lang} /> : null}
      {rights.writes && !reloading ? (
        <SwitchForm key={`${row.decision_id ?? 'none'}:${row.facilities.map((f) => f.decision_id).join(',')}`}
                    ctx={ctx} data={data} row={row} onDone={afterWrite} page={page} />
      ) : null}

      <h2>{t(lang, 'history')}</h2>
      {history.length === 0 ? <p className="muted">{t(lang, 'capability_history_none')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'decided_at')}</th><th>{t(lang, 'capability_where')}</th><th>{t(lang, 'decision')}</th>
              <th>{t(lang, 'reason')}</th><th>{t(lang, 'decided_by')}</th>
            </tr>
          </thead>
          <tbody>
            {history.map((d) => (
              <tr key={d.decision_id}>
                <td>{formatRiyadh(lang, d.decided_at)}</td>
                <td>{d.facility_id === null ? t(lang, 'capability_org_wide')
                  : <><bdi dir="ltr">{d.facility_code}</bdi> · {localName(lang, { name_en: d.facility_name_en, name_ar: d.facility_name_ar })}</>}</td>
                <td>{label(lang, `cap_state_${d.state}`)}</td>
                <td><bdi>{d.reason}</bdi></td>
                <td>{d.actor_type === 'system' ? t(lang, 'capability_by_system')
                  : localName(lang, { name_en: d.actor_name_en, name_ar: d.actor_name_ar })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** The switch: where, to what, and why, stated against the decision read at that scope. */
function SwitchForm({ ctx, data, row, onDone, page }: {
  ctx: Ctx; data: CapabilitiesData; row: CapabilitySwitchRow; onDone: Done; page: PageHooks;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [facilityId, setFacilityId] = useState<string | null>(null);
  const [state, setState] = useState<CapabilityState | ''>('');
  const [reason, setReason] = useState('');
  const w = useWrite(ctx, () => api.capabilityHistory(row.capability_key), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setState('');
    setReason('');
  }, (seen) => (seen as readonly CapabilityDecision[]).some((d) => d.decision_id === ids.decision_id), undefined, page);

  const offered = statesOffered(row, facilityId);
  const blocked = state === '' ? [] : blockers(data.capabilities, row, facilityId, state);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (state === '' || blocked.length > 0) return;
    const key = row.capability_key;
    const body = switchBody(ids, row, { facilityId, state, reason });
    void w.run(() => api.setCapabilityState(key, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h2>{t(lang, 'capability_switch')}</h2>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'capability_where')}>
          <select value={facilityId ?? ''} onChange={(e) => {
            setFacilityId(e.target.value === '' ? null : e.target.value);
            setState('');
          }}>
            <option value="">{t(lang, 'capability_org_wide')}</option>
            {data.facilities.map((f) => (
              <option key={f.facility_id} value={f.facility_id}>{f.code} · {localName(lang, f)}</option>
            ))}
          </select>
        </Field>
        <p className="muted">{label(lang, `cap_state_${stateAt(row, facilityId)}`)}</p>
        <Field label={t(lang, 'capability_switch_to')}>
          <select required value={state} onChange={(e) => setState(e.target.value as CapabilityState | '')}>
            <option value="">{t(lang, 'capability_no_change')}</option>
            {offered.map((s) => <option key={s} value={s}>{label(lang, `cap_state_${s}`)}</option>)}
          </select>
        </Field>
        {blocked.length > 0 ? (
          <Notice tone="info" text={t(lang, opens(state) ? 'capability_blocked_opening' : 'capability_blocked_closing',
            { list: blocked.map((k) => nameOf(lang, data.capabilities, k)).join(', ') })} />
        ) : null}
        <ReasonField lang={lang} value={reason} onChange={(v) => setReason(v.slice(0, REASON_MAX))} />
        <button type="submit" className="primary" disabled={w.busy || state === '' || blocked.length > 0}>
          {w.busy ? t(lang, 'saving') : t(lang, 'capability_switch')}
        </button>
      </fieldset>
    </form>
  );
}
