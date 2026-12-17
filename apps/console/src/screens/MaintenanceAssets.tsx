import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Failure, MaintenanceAsset, MaintenanceAssetDriver, MaintenanceAssetRow, SetMaintenanceAssetInput } from '../api.ts';
import { isDay } from '../branch-order-reports.ts';
import { dayIn } from '../cash-purchases.ts';
import type { Ctx } from '../context.ts';
import { shortId } from '../format.ts';
import { formIds } from '../ids.ts';
import { label, localName, t, type Lang } from '../i18n.ts';
import { isUnanswered, writeOutcome } from '../items.ts';
import {
  ASSET_KINDS, assetBody, assetHoldsDecision, assetProblem, MAX_ASSET_CODE, MAX_ASSET_NAME, MAX_MAKE_MODEL, MAX_PLATE,
  MAX_REASON, MAX_SERIAL, retireAssetBody, setsNewSchedule, type AssetFields,
} from '../maintenance.ts';
import { formatRiyadh } from '../transfer-prices.ts';
import type { Done, PageHooks } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

type Banner = { tone: 'ok' | 'info'; text: string } | null;

function facilityName(lang: Lang, r: { facility_code: string; facility_name_en: string; facility_name_ar: string }): string {
  return `${r.facility_code} — ${localName(lang, { name_en: r.facility_name_en, name_ar: r.facility_name_ar })}`;
}

/** Who decided something: the person's own name, or a short id for anyone else (as on every history). */
function personLabel(ctx: Ctx, id: string): string {
  const { lang, data } = ctx;
  return id === data.person.person_id
    ? (localName(lang, { name_en: data.person.full_name_en, name_ar: data.person.full_name_ar }) || shortId(id))
    : shortId(id);
}

/**
 * Whom a vehicle may be given to (0302's erp.maintenance_asset_drivers()), read once where the form
 * opens. Null while it is read, or where it could not be: the form then keeps the driver it has.
 */
function useAssetDrivers(ctx: Ctx, facilityId: string | null): readonly MaintenanceAssetDriver[] | null {
  const { api } = ctx;
  const [drivers, setDrivers] = useState<readonly MaintenanceAssetDriver[] | null>(null);
  useEffect(() => {
    let live = true;
    void api.maintenanceAssetDrivers(facilityId).then((answer) => {
      if (live && answer.ok) setDrivers(answer.value);
    });
    return () => { live = false; };
  }, [api, facilityId]);
  return drivers;
}

/** A driver as the form names them: their name in the reader's language and their employee number. */
function driverLabel(lang: Lang, d: { full_name_en: string | null; full_name_ar: string | null; employee_number?: string }): string {
  const name = localName(lang, { name_en: d.full_name_en ?? '', name_ar: d.full_name_ar ?? '' });
  return d.employee_number === undefined ? name : `${name} (${d.employee_number})`;
}

/** The asset's fields, shared by the new form and the change form. Its code and kind are set once. */
function AssetInputs({ lang, f, set, fixed, drivers, current }: {
  lang: Lang; f: AssetFields; set: (next: Partial<AssetFields>) => void; fixed: boolean;
  /** Whom a vehicle may be given to; null while not read. */
  drivers: readonly MaintenanceAssetDriver[] | null;
  /** The driver the vehicle has now, named even if they are no longer a driver. */
  current?: { id: string; label: string } | null;
}) {
  const others = (drivers ?? []).filter((d) => d.driver_id !== current?.id);
  return (
    <>
      <Field label={t(lang, 'mnt_asset_kind')}>
        <select value={f.assetKind} disabled={fixed} onChange={(e) => set({ assetKind: e.target.value })}>
          {ASSET_KINDS.map((k) => <option key={k} value={k}>{label(lang, `mnt_asset_kind_${k}`)}</option>)}
        </select>
      </Field>
      <Field label={t(lang, 'mnt_asset_code')} hint={t(lang, 'mnt_asset_code_hint')}>
        <input type="text" dir="ltr" required readOnly={fixed} maxLength={MAX_ASSET_CODE} value={f.code}
          onChange={(e) => set({ code: e.target.value })} />
      </Field>
      <Field label={t(lang, 'mnt_asset_name')}>
        <input type="text" required maxLength={MAX_ASSET_NAME} value={f.name} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      {f.assetKind === 'vehicle' ? (
        <Field label={t(lang, 'mnt_asset_plate')} hint={t(lang, 'mnt_reason_optional')}>
          <input type="text" dir="ltr" maxLength={MAX_PLATE} value={f.plateNumber} onChange={(e) => set({ plateNumber: e.target.value })} />
        </Field>
      ) : null}
      {f.assetKind === 'vehicle' && (drivers !== null || (current ?? null) !== null) ? (
        <Field label={t(lang, 'mnt_asset_driver')} hint={t(lang, 'mnt_asset_driver_hint')}>
          <select value={f.driverId} onChange={(e) => set({ driverId: e.target.value })}>
            <option value="">{t(lang, 'mnt_asset_no_driver')}</option>
            {current ? <option value={current.id}>{current.label}</option> : null}
            {others.map((d) => <option key={d.driver_id} value={d.driver_id}>{driverLabel(lang, d)}</option>)}
          </select>
        </Field>
      ) : null}
      <Field label={t(lang, 'mnt_asset_make_model')} hint={t(lang, 'mnt_reason_optional')}>
        <input type="text" maxLength={MAX_MAKE_MODEL} value={f.makeModel} onChange={(e) => set({ makeModel: e.target.value })} />
      </Field>
      <Field label={t(lang, 'mnt_asset_serial')} hint={t(lang, 'mnt_reason_optional')}>
        <input type="text" dir="ltr" maxLength={MAX_SERIAL} value={f.serialNumber} onChange={(e) => set({ serialNumber: e.target.value })} />
      </Field>
      <Field label={t(lang, 'mnt_asset_in_service')} hint={t(lang, 'mnt_reason_optional')}>
        <input type="date" dir="ltr" value={f.inServiceOn} onChange={(e) => set({ inServiceOn: e.target.value })} />
      </Field>
      <Field label={t(lang, 'reason')} hint={t(lang, 'mnt_reason_optional')}>
        <input type="text" maxLength={MAX_REASON} value={f.reason} onChange={(e) => set({ reason: e.target.value })} />
      </Field>
    </>
  );
}

function fieldsOf(a: MaintenanceAsset): AssetFields {
  return {
    assetKind: a.asset_kind, code: a.code, name: a.name, plateNumber: a.plate_number ?? '', makeModel: a.make_model ?? '',
    serialNumber: a.serial_number ?? '', inServiceOn: a.in_service_on ?? '', driverId: a.driver_id ?? '', reason: '',
  };
}

// --- the list -------------------------------------------------------------------------

/**
 * The vehicles and equipment where the person works, or organisation-wide (0104's
 * erp.maintenance_assets()), by code, each with its open jobs and the last one reported.
 */
export function AssetsList({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const facilityId = ctx.facilityId;
  const [rows, setRows] = useState<readonly MaintenanceAssetRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const now = ++seq.current;
    setRows(null);
    setFailure(null);
    void api.maintenanceAssets(facilityId).then((answer) => {
      if (now !== seq.current) return;
      if (answer.ok) setRows(answer.value);
      else if (!onFailure(answer)) setFailure(answer);
    });
    return () => {
      seq.current++;
    };
  }, [api, facilityId, onFailure]);

  const offersNew = setsNewSchedule(ctx.maintenance, facilityId);
  return (
    <section>
      <a href="#maintenance">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1>{t(lang, 'mnt_assets')}</h1>
        <span className="actions">
          {offersNew ? <a className="button primary" href="#maintenance/assets/new">{t(lang, 'mnt_asset_new')}</a> : null}
        </span>
      </header>
      <p className="muted">{t(lang, 'mnt_asset_hint')}</p>
      {ctx.maintenance.supervises && facilityId === null ? <Notice tone="info" text={t(lang, 'mnt_asset_at_facility')} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : rows.length === 0 ? <p className="muted">{t(lang, 'mnt_asset_none')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'mnt_asset_code')}</th><th>{t(lang, 'mnt_asset_name')}</th><th>{t(lang, 'facility')}</th>
              <th>{t(lang, 'mnt_asset_open_jobs')}</th><th>{t(lang, 'mnt_asset_last_job')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.maintenance_asset_id} className={r.status === 'retired' ? 'retired' : undefined}>
                <td><a href={`#maintenance/assets/${r.maintenance_asset_id}`}><bdi dir="ltr">{r.code}</bdi></a></td>
                <td>
                  <bdi>{r.name}</bdi>
                  <div className="muted">
                    {label(lang, `mnt_asset_kind_${r.asset_kind}`)}
                    {r.plate_number !== null ? <> · <bdi dir="ltr">{r.plate_number}</bdi></> : null}
                    {r.driver_id !== null
                      ? <> · <bdi>{driverLabel(lang, { full_name_en: r.driver_name_en, full_name_ar: r.driver_name_ar })}</bdi></> : null}
                  </div>
                  {r.status === 'retired' ? <div><em>{t(lang, 'mnt_asset_retired')}</em></div> : null}
                </td>
                <td><bdi>{facilityName(lang, r)}</bdi></td>
                <td>{String(r.open_jobs)}</td>
                <td>
                  {r.last_job_id === null ? null : (
                    <a href={`#maintenance/${r.last_job_id}`}>{label(lang, `mnt_state_${r.last_job_state ?? 'reported'}`)}</a>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

// --- a new asset ------------------------------------------------------------------------

const BLANK: AssetFields = {
  assetKind: ASSET_KINDS[1], code: '', name: '', plateNumber: '', makeModel: '', serialNumber: '', inServiceOn: '', driverId: '', reason: '',
};

/** An asset registered (0104's erp.set_maintenance_asset(), stamp null) AT the facility worked at. */
export function AssetNew({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id', 'maintenance_asset_id'] as const));
  const [f, setF] = useState<AssetFields>(BLANK);
  const [problem, setProblem] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  // The asset as first sent: Retry resends exactly this, never the fields as they are now.
  const sent = useRef<SetMaintenanceAssetInput | null>(null);
  const out = useRef(false);
  const { setLeaveGuard } = ctx;
  useEffect(() => {
    setLeaveGuard(() => f.code.trim() !== '' || f.name.trim() !== '');
    return () => setLeaveGuard(null);
  }, [setLeaveGuard, f.code, f.name]);

  const facilityId = ctx.facilityId;
  const drivers = useAssetDrivers(ctx, facilityId);
  if (!setsNewSchedule(ctx.maintenance, facilityId) || facilityId === null) return <Notice tone="info" text={t(lang, 'mnt_asset_at_facility')} />;

  async function send(body: SetMaintenanceAssetInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.setMaintenanceAsset(ids.maintenance_asset_id, body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'saved' || outcome === 'already') {
      setLeaveGuard(null);
      ctx.navigate({ screen: 'maintenance_asset', maintenanceAssetId: ids.maintenance_asset_id },
        outcome === 'already' ? t(lang, 'decision_already_recorded') : t(lang, 'saved'));
      return;
    }
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!answer.ok && !onFailure(answer)) setFailure(answer);
  }

  /** Is the asset there? Then the lost attempt registered it. If not, nothing was registered yet: new ids. */
  async function startOver() {
    setBusy(true);
    const found = await api.getMaintenanceAsset(ids.maintenance_asset_id);
    setBusy(false);
    if (found.ok) {
      setLeaveGuard(null);
      ctx.navigate({ screen: 'maintenance_asset', maintenanceAssetId: ids.maintenance_asset_id }, t(lang, 'decision_already_recorded'));
    } else if (found.status === 'not_found') {
      setIds(formIds(['decision_id', 'maintenance_asset_id'] as const));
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
    const wrong = assetProblem(f, dayIn(new Date()), isDay);
    if (wrong !== null) return setProblem(t(lang, wrong));
    setProblem(null);
    const body = assetBody(ids, facilityId, null, f);
    void send(body);
  }

  return (
    <section>
      <a href="#maintenance/assets">{t(lang, 'back')}</a>
      <h1>{t(lang, 'mnt_asset_new')}</h1>
      <p className="muted">{t(lang, 'mnt_asset_new_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <form className="form" onSubmit={submit}>
        <fieldset className="plain" disabled={inDoubt || busy}>
          <AssetInputs lang={lang} f={f} set={(next) => setF((cur) => ({ ...cur, ...next }))} fixed={false} drivers={drivers} />
          <button type="submit" className="primary" disabled={busy}>{busy ? t(lang, 'saving') : t(lang, 'mnt_asset_new')}</button>
        </fieldset>
      </form>
    </section>
  );
}

// --- one asset -------------------------------------------------------------------------

/**
 * One asset whole (0104's erp.get_maintenance_asset()): what it is, where it is kept, every job
 * about it the reader may read, and every decision about it. The supervisor changes it, moves it
 * to the facility worked at, or retires it, against the decision read.
 */
export function AssetPage({ ctx, maintenanceAssetId }: { ctx: Ctx; maintenanceAssetId: string }) {
  const { api, lang, onFailure } = ctx;
  const [asset, setAsset] = useState<MaintenanceAsset | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  // While one form has a request out or in doubt, the others are held.
  const [held, setHeld] = useState(0);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const now = ++seq.current;
    const answer = await api.getMaintenanceAsset(maintenanceAssetId);
    if (now !== seq.current) return;
    if (answer.ok) {
      setAsset(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure, maintenanceAssetId]);

  useEffect(() => {
    setAsset(null);
    setBanner(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  if (asset === null) {
    return (
      <section>
        <a href="#maintenance/assets">{t(lang, 'back')}</a>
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
  const changes = ctx.maintenance.supervises && asset.status === 'active';
  // A move is to the facility worked at, never typed: 0104 asks approve at both ends.
  const movesHere = changes && ctx.facilityId !== null && ctx.facilityId !== asset.facility_id;
  return (
    <section>
      <a href="#maintenance/assets">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1><bdi dir="ltr">{asset.code}</bdi> · <bdi>{asset.name}</bdi>
          {asset.status === 'retired' ? <> · <em>{t(lang, 'mnt_asset_retired')}</em></> : null}</h1>
      </header>
      {banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      <dl className="facts">
        <dt>{t(lang, 'mnt_asset_kind')}</dt><dd>{label(lang, `mnt_asset_kind_${asset.asset_kind}`)}</dd>
        <dt>{t(lang, 'facility')}</dt><dd><bdi>{facilityName(lang, asset)}</bdi></dd>
        {asset.asset_kind === 'vehicle' ? (
          <><dt>{t(lang, 'mnt_asset_plate')}</dt><dd>{asset.plate_number === null ? '—' : <bdi dir="ltr">{asset.plate_number}</bdi>}</dd>
            <dt>{t(lang, 'mnt_asset_driver')}</dt>
            <dd>{asset.driver_id === null ? '—'
              : <bdi>{driverLabel(lang, { full_name_en: asset.driver_name_en, full_name_ar: asset.driver_name_ar })}</bdi>}</dd></>
        ) : null}
        <dt>{t(lang, 'mnt_asset_make_model')}</dt><dd>{asset.make_model === null ? '—' : <bdi>{asset.make_model}</bdi>}</dd>
        <dt>{t(lang, 'mnt_asset_serial')}</dt><dd>{asset.serial_number === null ? '—' : <bdi dir="ltr">{asset.serial_number}</bdi>}</dd>
        <dt>{t(lang, 'mnt_asset_in_service')}</dt><dd>{asset.in_service_on === null ? '—' : <bdi dir="ltr">{asset.in_service_on}</bdi>}</dd>
      </dl>

      {changes ? <ChangeAsset key={asset.as_of_decision_id} ctx={ctx} asset={asset} onDone={onDone} page={page} /> : null}
      {movesHere ? <MoveAsset key={`move-${asset.as_of_decision_id}`} ctx={ctx} asset={asset} onDone={onDone} page={page} /> : null}
      {changes ? <RetireAsset key={`retire-${asset.as_of_decision_id}`} ctx={ctx} asset={asset} onDone={onDone} page={page} /> : null}

      <h2>{t(lang, 'mnt_asset_jobs')}</h2>
      {asset.jobs.length === 0 ? <p className="muted">{t(lang, 'mnt_asset_no_jobs')}</p> : (
        <table className="table">
          <thead>
            <tr><th>{t(lang, 'mnt_title')}</th><th>{t(lang, 'mnt_priority')}</th><th>{t(lang, 'mnt_state')}</th><th>{t(lang, 'mnt_reported')}</th></tr>
          </thead>
          <tbody>
            {asset.jobs.map((j) => (
              <tr key={j.maintenance_job_id}>
                <td><a href={`#maintenance/${j.maintenance_job_id}`}><bdi>{j.title}</bdi></a>
                  <div className="muted">{label(lang, `mnt_category_${j.category}`)}</div></td>
                <td>{label(lang, `mnt_priority_${j.priority}`)}</td>
                <td>{label(lang, `mnt_state_${j.state}`)}</td>
                <td>{formatRiyadh(lang, j.reported_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2>{t(lang, 'history')}</h2>
      <table className="table">
        <thead>
          <tr><th>{t(lang, 'decided_at')}</th><th>{t(lang, 'mnt_decision')}</th><th>{t(lang, 'reason')}</th><th>{t(lang, 'decided_by')}</th></tr>
        </thead>
        <tbody>
          {asset.history.map((h) => (
            <tr key={h.decision_id}>
              <td>{formatRiyadh(lang, h.decided_at)}</td>
              <td>
                {label(lang, `mnt_kind_${h.kind}`)}
                <div className="muted">
                  <bdi>{h.name}</bdi> · <bdi dir="ltr">{h.facility_code}</bdi>
                  {h.plate_number !== null ? <> · <bdi dir="ltr">{h.plate_number}</bdi></> : null}
                </div>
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

/** Change an asset, against the decision read (0104's erp.set_maintenance_asset()). It stays where it is kept. */
function ChangeAsset({ ctx, asset, onDone, page }: { ctx: Ctx; asset: MaintenanceAsset; onDone: Done; page: PageHooks }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [f, setF] = useState<AssetFields>(() => fieldsOf(asset));
  const [problem, setProblem] = useState<string | null>(null);
  const drivers = useAssetDrivers(ctx, asset.facility_id);
  const current = asset.driver_id === null ? null
    : { id: asset.driver_id, label: driverLabel(lang, { full_name_en: asset.driver_name_en, full_name_ar: asset.driver_name_ar }) };
  const w = useWrite(ctx, () => ctx.api.getMaintenanceAsset(asset.maintenance_asset_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
  }, (seen) => assetHoldsDecision(seen, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const wrong = assetProblem(f, dayIn(new Date()), isDay);
    if (wrong !== null) return setProblem(t(lang, wrong));
    setProblem(null);
    const id = asset.maintenance_asset_id;
    const body = assetBody(ids, asset.facility_id, asset.as_of_decision_id, f);
    void w.run(() => api.setMaintenanceAsset(id, body));
  }

  if (!open) {
    return (
      <p className="actions">
        <button type="button" className="primary" disabled={page.held === true}
          onClick={() => { setF(fieldsOf(asset)); setOpen(true); }}>{t(lang, 'mnt_asset_change')}</button>
      </p>
    );
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'mnt_asset_change_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <AssetInputs lang={lang} f={f} set={(next) => setF((cur) => ({ ...cur, ...next }))} fixed drivers={drivers} current={current} />
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'mnt_asset_change')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** Move an asset to the facility worked at, as it stands, against the decision read. Its jobs stay where reported. */
function MoveAsset({ ctx, asset, onDone, page }: { ctx: Ctx; asset: MaintenanceAsset; onDone: Done; page: PageHooks }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const w = useWrite(ctx, () => ctx.api.getMaintenanceAsset(asset.maintenance_asset_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setReason('');
  }, (seen) => assetHoldsDecision(seen, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const here = ctx.facilityId;
    if (here === null) return;
    const id = asset.maintenance_asset_id;
    const body = assetBody(ids, here, asset.as_of_decision_id, { ...fieldsOf(asset), reason });
    void w.run(() => api.setMaintenanceAsset(id, body));
  }

  if (!open) {
    return (
      <p className="actions">
        <button type="button" disabled={page.held === true}
          onClick={() => { setReason(''); setOpen(true); }}>{t(lang, 'mnt_asset_move')}</button>
      </p>
    );
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'mnt_asset_move_hint')}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'reason')} hint={t(lang, 'mnt_reason_optional')}>
          <input type="text" maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'mnt_asset_move')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** Retire an asset, saying why (0104's erp.retire_maintenance_asset()). Jobs about it stand. */
function RetireAsset({ ctx, asset, onDone, page }: { ctx: Ctx; asset: MaintenanceAsset; onDone: Done; page: PageHooks }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const w = useWrite(ctx, () => ctx.api.getMaintenanceAsset(asset.maintenance_asset_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setReason('');
  }, (seen) => assetHoldsDecision(seen, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const id = asset.maintenance_asset_id;
    const body = retireAssetBody(ids, asset.as_of_decision_id, reason);
    void w.run(() => api.retireMaintenanceAsset(id, body));
  }

  if (!open) {
    return (
      <p className="actions">
        <button type="button" className="danger" disabled={page.held === true}
          onClick={() => { setReason(''); setOpen(true); }}>{t(lang, 'mnt_asset_retire')}</button>
      </p>
    );
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'mnt_asset_retire_hint')}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'reason')}>
          <input type="text" required maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="danger" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'mnt_asset_retire')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}
