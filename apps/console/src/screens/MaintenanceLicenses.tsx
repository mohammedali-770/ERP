import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Failure, MaintenanceLicense, MaintenanceLicenseCopyRow, MaintenanceLicenseRow, SetMaintenanceLicenseInput } from '../api.ts';
import { fitWithin, JPEG_QUALITIES, photoSize } from '../delivery-photos.ts';
import { isDay } from '../branch-order-reports.ts';
import { dayIn } from '../cash-purchases.ts';
import type { Ctx } from '../context.ts';
import { shortId } from '../format.ts';
import { formIds } from '../ids.ts';
import { label, localName, t, type Lang } from '../i18n.ts';
import { isUnanswered, writeOutcome } from '../items.ts';
import {
  copyAdmitted, copyBody, copyUrl, holdsCopy, prepareCopy, type PreparedCopy,
  LICENSE_KINDS, licenseBody, licenseHoldsDecision, licenseProblem, MAX_ISSUER, MAX_LICENSE_NUMBER, MAX_REASON, MAX_RENEW_LEAD_DAYS,
  MAX_TITLE, retireLicenseBody, setsNewSchedule, type LicenseFields,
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

/** The license's fields, shared by the new form and the change form. */
function LicenseInputs({ lang, f, set }: { lang: Lang; f: LicenseFields; set: (next: Partial<LicenseFields>) => void }) {
  return (
    <>
      <Field label={t(lang, 'mnt_lic_kind')}>
        <select value={f.licenseKind} onChange={(e) => set({ licenseKind: e.target.value })}>
          {LICENSE_KINDS.map((k) => <option key={k} value={k}>{label(lang, `mnt_lic_kind_${k}`)}</option>)}
        </select>
      </Field>
      <Field label={t(lang, 'mnt_title')}>
        <input type="text" required maxLength={MAX_TITLE} value={f.title} onChange={(e) => set({ title: e.target.value })} />
      </Field>
      <Field label={t(lang, 'mnt_lic_number')} hint={t(lang, 'mnt_reason_optional')}>
        <input type="text" dir="ltr" maxLength={MAX_LICENSE_NUMBER} value={f.licenseNumber} onChange={(e) => set({ licenseNumber: e.target.value })} />
      </Field>
      <Field label={t(lang, 'mnt_lic_issuer')} hint={t(lang, 'mnt_reason_optional')}>
        <input type="text" maxLength={MAX_ISSUER} value={f.issuer} onChange={(e) => set({ issuer: e.target.value })} />
      </Field>
      <Field label={t(lang, 'mnt_lic_issued_on')} hint={t(lang, 'mnt_reason_optional')}>
        <input type="date" dir="ltr" value={f.issuedOn} onChange={(e) => set({ issuedOn: e.target.value })} />
      </Field>
      <Field label={t(lang, 'mnt_lic_expires_on')}>
        <input type="date" dir="ltr" required value={f.expiresOn} onChange={(e) => set({ expiresOn: e.target.value })} />
      </Field>
      <Field label={t(lang, 'mnt_lic_lead')} hint={t(lang, 'mnt_lic_lead_hint', { max: String(MAX_RENEW_LEAD_DAYS) })}>
        <input type="text" inputMode="numeric" dir="ltr" required value={f.renewLeadDays} onChange={(e) => set({ renewLeadDays: e.target.value })} />
      </Field>
      <Field label={t(lang, 'reason')} hint={t(lang, 'mnt_reason_optional')}>
        <input type="text" maxLength={MAX_REASON} value={f.reason} onChange={(e) => set({ reason: e.target.value })} />
      </Field>
    </>
  );
}

// --- the list -------------------------------------------------------------------------

/**
 * The licenses where the person works, or organisation-wide (0103's erp.maintenance_licenses()),
 * soonest to run out first, with the renewal job each raised. Reading this raises any renewal now due.
 */
export function LicensesList({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const facilityId = ctx.facilityId;
  const [rows, setRows] = useState<readonly MaintenanceLicenseRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const now = ++seq.current;
    setRows(null);
    setFailure(null);
    void api.maintenanceLicenses(facilityId).then((answer) => {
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
        <h1>{t(lang, 'mnt_licenses')}</h1>
        <span className="actions">
          {offersNew ? <a className="button primary" href="#maintenance/licenses/new">{t(lang, 'mnt_lic_new')}</a> : null}
        </span>
      </header>
      <p className="muted">{t(lang, 'mnt_lic_hint')}</p>
      {ctx.maintenance.supervises && facilityId === null ? <Notice tone="info" text={t(lang, 'mnt_lic_at_facility')} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : rows.length === 0 ? <p className="muted">{t(lang, 'mnt_lic_none')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'mnt_title')}</th><th>{t(lang, 'facility')}</th><th>{t(lang, 'mnt_lic_number')}</th>
              <th>{t(lang, 'mnt_lic_expires_on')}</th><th>{t(lang, 'mnt_lic_renewal')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.maintenance_license_id} className={r.status === 'retired' ? 'retired' : undefined}>
                <td>
                  <a href={`#maintenance/licenses/${r.maintenance_license_id}`}><bdi>{r.title}</bdi></a>
                  <div className="muted">{label(lang, `mnt_lic_kind_${r.license_kind}`)}</div>
                  {r.status === 'retired' ? <div><em>{t(lang, 'mnt_lic_retired')}</em></div> : null}
                </td>
                <td><bdi>{facilityName(lang, r)}</bdi></td>
                <td>{r.license_number === null ? null : <bdi dir="ltr">{r.license_number}</bdi>}</td>
                <td>
                  <bdi dir="ltr">{r.expires_on}</bdi>
                  {r.expired && r.status === 'active' ? <div><strong>{t(lang, 'mnt_lic_expired')}</strong></div> : null}
                </td>
                <td>
                  {r.renewal_job_id === null ? null : (
                    <a href={`#maintenance/${r.renewal_job_id}`}>{label(lang, `mnt_state_${r.renewal_job_state ?? 'reported'}`)}</a>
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

// --- a new license ----------------------------------------------------------------------

const BLANK: LicenseFields = {
  licenseKind: LICENSE_KINDS[0], title: '', licenseNumber: '', issuer: '', issuedOn: '', expiresOn: '', renewLeadDays: '30', reason: '',
};

/** A license recorded (0103's erp.set_maintenance_license(), stamp null) AT the facility worked at. */
export function LicenseNew({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id', 'maintenance_license_id'] as const));
  const [f, setF] = useState<LicenseFields>(BLANK);
  const [problem, setProblem] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  // The license as first sent: Retry resends exactly this, never the fields as they are now.
  const sent = useRef<SetMaintenanceLicenseInput | null>(null);
  const out = useRef(false);
  const { setLeaveGuard } = ctx;
  useEffect(() => {
    setLeaveGuard(() => f.title.trim() !== '' || f.licenseNumber.trim() !== '');
    return () => setLeaveGuard(null);
  }, [setLeaveGuard, f.title, f.licenseNumber]);

  const facilityId = ctx.facilityId;
  if (!setsNewSchedule(ctx.maintenance, facilityId) || facilityId === null) return <Notice tone="info" text={t(lang, 'mnt_lic_at_facility')} />;

  async function send(body: SetMaintenanceLicenseInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.setMaintenanceLicense(ids.maintenance_license_id, body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'saved' || outcome === 'already') {
      setLeaveGuard(null);
      ctx.navigate({ screen: 'maintenance_license', maintenanceLicenseId: ids.maintenance_license_id },
        outcome === 'already' ? t(lang, 'decision_already_recorded') : t(lang, 'saved'));
      return;
    }
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!answer.ok && !onFailure(answer)) setFailure(answer);
  }

  /** Is the license there? Then the lost attempt recorded it. If not, nothing was recorded yet: new ids. */
  async function startOver() {
    setBusy(true);
    const found = await api.getMaintenanceLicense(ids.maintenance_license_id);
    setBusy(false);
    if (found.ok) {
      setLeaveGuard(null);
      ctx.navigate({ screen: 'maintenance_license', maintenanceLicenseId: ids.maintenance_license_id }, t(lang, 'decision_already_recorded'));
    } else if (found.status === 'not_found') {
      setIds(formIds(['decision_id', 'maintenance_license_id'] as const));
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
    const wrong = licenseProblem(f, dayIn(new Date()), isDay);
    if (wrong !== null) return setProblem(t(lang, wrong));
    setProblem(null);
    const body = licenseBody(ids, facilityId, null, f);
    void send(body);
  }

  return (
    <section>
      <a href="#maintenance/licenses">{t(lang, 'back')}</a>
      <h1>{t(lang, 'mnt_lic_new')}</h1>
      <p className="muted">{t(lang, 'mnt_lic_new_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <form className="form" onSubmit={submit}>
        <fieldset className="plain" disabled={inDoubt || busy}>
          <LicenseInputs lang={lang} f={f} set={(next) => setF((cur) => ({ ...cur, ...next }))} />
          <button type="submit" className="primary" disabled={busy}>{busy ? t(lang, 'saving') : t(lang, 'mnt_lic_new')}</button>
        </fieldset>
      </form>
    </section>
  );
}

// --- one license -----------------------------------------------------------------------

/**
 * One license whole (0103's erp.get_maintenance_license()): what it is, where it is kept, when it
 * runs out, and every decision about it, each renewal job linked. The supervisor changes or
 * renews it, or retires it, against the decision read.
 */
export function LicensePage({ ctx, maintenanceLicenseId }: { ctx: Ctx; maintenanceLicenseId: string }) {
  const { api, lang, onFailure } = ctx;
  const [license, setLicense] = useState<MaintenanceLicense | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  // While one form has a request out or in doubt, the other is held.
  const [held, setHeld] = useState(0);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const now = ++seq.current;
    const answer = await api.getMaintenanceLicense(maintenanceLicenseId);
    if (now !== seq.current) return;
    if (answer.ok) {
      setLicense(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure, maintenanceLicenseId]);

  useEffect(() => {
    setLicense(null);
    setBanner(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  if (license === null) {
    return (
      <section>
        <a href="#maintenance/licenses">{t(lang, 'back')}</a>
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
  const changes = ctx.maintenance.supervises && license.status === 'active';
  return (
    <section>
      <a href="#maintenance/licenses">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1><bdi>{license.title}</bdi>{license.status === 'retired' ? <> · <em>{t(lang, 'mnt_lic_retired')}</em></> : null}</h1>
      </header>
      {banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {license.expired && license.status === 'active' ? <Notice tone="info" text={t(lang, 'mnt_lic_expired_hint')} /> : null}
      <dl className="facts">
        <dt>{t(lang, 'facility')}</dt><dd><bdi>{facilityName(lang, license)}</bdi></dd>
        <dt>{t(lang, 'mnt_lic_kind')}</dt><dd>{label(lang, `mnt_lic_kind_${license.license_kind}`)}</dd>
        <dt>{t(lang, 'mnt_lic_number')}</dt><dd>{license.license_number === null ? '—' : <bdi dir="ltr">{license.license_number}</bdi>}</dd>
        <dt>{t(lang, 'mnt_lic_issuer')}</dt><dd>{license.issuer === null ? '—' : <bdi>{license.issuer}</bdi>}</dd>
        <dt>{t(lang, 'mnt_lic_issued_on')}</dt><dd>{license.issued_on === null ? '—' : <bdi dir="ltr">{license.issued_on}</bdi>}</dd>
        <dt>{t(lang, 'mnt_lic_expires_on')}</dt><dd><bdi dir="ltr">{license.expires_on}</bdi></dd>
        <dt>{t(lang, 'mnt_lic_lead')}</dt><dd>{String(license.renew_lead_days)}</dd>
        {license.renewal_job_id === null ? null : (
          <><dt>{t(lang, 'mnt_lic_renewal')}</dt><dd><a href={`#maintenance/${license.renewal_job_id}`}>{t(lang, 'mnt_sched_job')}</a></dd></>
        )}
      </dl>

      {changes ? <ChangeLicense key={license.as_of_decision_id} ctx={ctx} license={license} onDone={onDone} page={page} /> : null}
      {changes ? <RetireLicense key={`retire-${license.as_of_decision_id}`} ctx={ctx} license={license} onDone={onDone} page={page} /> : null}

      <LicenseCopies key={`copies-${license.as_of_decision_id}`} ctx={ctx} license={license} onDone={onDone} page={page} />

      <h2>{t(lang, 'history')}</h2>
      <table className="table">
        <thead>
          <tr><th>{t(lang, 'decided_at')}</th><th>{t(lang, 'mnt_decision')}</th><th>{t(lang, 'reason')}</th><th>{t(lang, 'decided_by')}</th></tr>
        </thead>
        <tbody>
          {license.history.map((h) => (
            <tr key={h.decision_id}>
              <td>{formatRiyadh(lang, h.decided_at)}</td>
              <td>
                {label(lang, `mnt_kind_${h.kind}`)}
                {h.kind === 'license_set' ? (
                  <div className="muted">
                    <bdi>{h.title}</bdi> · {label(lang, `mnt_lic_kind_${h.license_kind}`)}
                    {h.license_number !== null ? <> · <bdi dir="ltr">{h.license_number}</bdi></> : null}
                  </div>
                ) : null}
                <div className="muted">
                  {h.maintenance_job_id !== null ? <><a href={`#maintenance/${h.maintenance_job_id}`}>{t(lang, 'mnt_sched_job')}</a> · </> : null}
                  {t(lang, 'mnt_lic_expires_on')} <bdi dir="ltr">{h.expires_on}</bdi>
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

/** Change or renew a license, against the decision read (0103's erp.set_maintenance_license()). Its facility stays. */
function ChangeLicense({ ctx, license, onDone, page }: { ctx: Ctx; license: MaintenanceLicense; onDone: Done; page: PageHooks }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const from = (): LicenseFields => ({
    licenseKind: license.license_kind, title: license.title, licenseNumber: license.license_number ?? '', issuer: license.issuer ?? '',
    issuedOn: license.issued_on ?? '', expiresOn: license.expires_on, renewLeadDays: String(license.renew_lead_days), reason: '',
  });
  const [f, setF] = useState<LicenseFields>(from);
  const [problem, setProblem] = useState<string | null>(null);
  const w = useWrite(ctx, () => ctx.api.getMaintenanceLicense(license.maintenance_license_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
  }, (seen) => licenseHoldsDecision(seen, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const wrong = licenseProblem(f, dayIn(new Date()), isDay);
    if (wrong !== null) return setProblem(t(lang, wrong));
    setProblem(null);
    const id = license.maintenance_license_id;
    const body = licenseBody(ids, license.facility_id, license.as_of_decision_id, f);
    void w.run(() => api.setMaintenanceLicense(id, body));
  }

  if (!open) {
    return (
      <p className="actions">
        <button type="button" className="primary" disabled={page.held === true}
          onClick={() => { setF(from()); setOpen(true); }}>{t(lang, 'mnt_lic_change')}</button>
      </p>
    );
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'mnt_lic_change_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <LicenseInputs lang={lang} f={f} set={(next) => setF((cur) => ({ ...cur, ...next }))} />
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'mnt_lic_change')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** Retire a license, saying why (0103's erp.retire_maintenance_license()). Renewal jobs it raised stand. */
function RetireLicense({ ctx, license, onDone, page }: { ctx: Ctx; license: MaintenanceLicense; onDone: Done; page: PageHooks }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const w = useWrite(ctx, () => ctx.api.getMaintenanceLicense(license.maintenance_license_id), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setReason('');
  }, (seen) => licenseHoldsDecision(seen, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    const id = license.maintenance_license_id;
    const body = retireLicenseBody(ids, license.as_of_decision_id, reason);
    void w.run(() => api.retireMaintenanceLicense(id, body));
  }

  if (!open) {
    return (
      <p className="actions">
        <button type="button" className="danger" disabled={page.held === true}
          onClick={() => { setReason(''); setOpen(true); }}>{t(lang, 'mnt_lic_retire')}</button>
      </p>
    );
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'mnt_lic_retire_hint')}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'reason')}>
          <input type="text" required maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="danger" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'mnt_lic_retire')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/**
 * A license's scanned copies (0105, owner answer Q4): optional, up to three to each version.
 * Listed without their bytes; each opened only when asked for, as the bell reads only on the
 * person's doing. The supervisor adds one at a time to the license as it stands.
 */
function LicenseCopies({ ctx, license, onDone, page }: { ctx: Ctx; license: MaintenanceLicense; onDone: Done; page: PageHooks }) {
  const { api, lang, onFailure } = ctx;
  const [copies, setCopies] = useState<readonly MaintenanceLicenseCopyRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [shown, setShown] = useState<Record<string, string>>({});
  // A copy added moves no stamp on the license, so the list is read again on its own word.
  const [reads, setReads] = useState(0);
  const id = license.maintenance_license_id;

  useEffect(() => {
    let live = true;
    void api.maintenanceLicenseCopies(id).then((answer) => {
      if (!live) return;
      if (answer.ok) setCopies(answer.value);
      else if (!onFailure(answer)) setFailure(answer);
    });
    return () => { live = false; };
  }, [api, onFailure, id, reads]);

  async function show(copyId: string) {
    if (shown[copyId] !== undefined) {
      setShown(({ [copyId]: _, ...rest }) => rest);
      return;
    }
    const answer = await api.maintenanceLicenseCopy(id, copyId);
    if (answer.ok) setShown((s) => ({ ...s, [copyId]: copyUrl(answer.value) }));
    else if (!onFailure(answer)) setFailure(answer);
  }

  if (copies === null) return failure ? <FailureNotice lang={lang} failure={failure} /> : null;
  const adds = copyAdmitted(ctx.maintenance.supervises, license.status, copies);
  return (
    <>
      <h2>{t(lang, 'mnt_copy_title')}</h2>
      <p className="muted">{t(lang, 'mnt_copy_hint')}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {copies.length === 0 ? <p className="muted">{t(lang, 'mnt_copy_none')}</p> : (
        <table className="table">
          <thead><tr><th>#</th><th>{t(lang, 'mnt_copy_added')}</th><th>{t(lang, 'mnt_copy_file')}</th></tr></thead>
          <tbody>
            {copies.map((c) => (
              <tr key={c.copy_id} className={c.current ? undefined : 'retired'}>
                <td>{String(c.seq)}</td>
                <td>
                  {formatRiyadh(lang, c.added_at)} · <span dir="ltr" title={c.added_by}>{personLabel(ctx, c.added_by)}</span>
                  {c.current ? null : <div><em>{t(lang, 'mnt_copy_earlier')}</em></div>}
                </td>
                <td>
                  <button type="button" onClick={() => void show(c.copy_id)}>
                    {t(lang, shown[c.copy_id] !== undefined ? 'mnt_copy_hide' : 'mnt_copy_show')} · {c.content_type === 'application/pdf' ? 'PDF' : t(lang, 'mnt_copy_photo')} · {photoSize(c.byte_size)}
                  </button>
                  {shown[c.copy_id] === undefined ? null : c.content_type === 'application/pdf' ? (
                    <div><a href={shown[c.copy_id]} download={`license-${c.seq}.pdf`}>{t(lang, 'mnt_copy_download')}</a></div>
                  ) : (
                    <div><img className="delivery-photo" src={shown[c.copy_id]} alt={t(lang, 'mnt_copy_alt', { n: String(c.seq), title: license.title })} /></div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {adds ? <AddCopy ctx={ctx} license={license} page={page}
        onDone={(outcome) => { setReads((n) => n + 1); onDone(outcome); }} /> : null}
    </>
  );
}

/**
 * Reads a chosen file as the bytes to send: a photo is drawn again at most 1600 pixels on its
 * longest side as JPEG, which also leaves behind what the camera wrote into it; a PDF is sent as
 * scanned. Either is then checked as 0105 will check it.
 */
export async function readCopy(file: File): Promise<PreparedCopy> {
  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    return prepareCopy(new Uint8Array(await file.arrayBuffer()));
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return { ok: false, problem: 'not_a_scan' };
  }
  const size = fitWithin(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const g = canvas.getContext('2d');
  if (g === null) return { ok: false, problem: 'not_a_scan' };
  g.drawImage(bitmap, 0, 0, size.width, size.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', JPEG_QUALITIES[0]));
  if (blob === null) return { ok: false, problem: 'not_a_scan' };
  return prepareCopy(new Uint8Array(await blob.arrayBuffer()));
}

/** One copy added (0105's erp.add_maintenance_license_copy()), known by its own id. */
function AddCopy({ ctx, license, onDone, page }: { ctx: Ctx; license: MaintenanceLicense; onDone: Done; page: PageHooks }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['copy_id'] as const));
  const [copy, setCopy] = useState<PreparedCopy | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [fileKey, setFileKey] = useState(0);
  const w = useWrite(ctx, () => ctx.api.maintenanceLicenseCopies(license.maintenance_license_id), onDone, () => {
    setIds(formIds(['copy_id'] as const));
    setCopy(null);
    setFileKey((k) => k + 1);
  }, (seen) => holdsCopy(seen, ids.copy_id), undefined, page);

  async function pick(file: File | undefined) {
    setCopy(null);
    if (file === undefined) return;
    setPreparing(true);
    setCopy(await readCopy(file));
    setPreparing(false);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (copy === null || !copy.ok) return;
    page.started?.();
    const id = license.maintenance_license_id;
    const body = copyBody(ids, license.as_of_decision_id, copy);
    void w.run(() => api.addMaintenanceLicenseCopy(id, body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'mnt_copy_choose')}>
          <input key={fileKey} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" disabled={preparing}
            onChange={(e) => void pick(e.target.files?.[0])} />
        </Field>
        {preparing ? <p className="muted">{t(lang, 'mnt_copy_preparing')}</p>
          : copy === null ? null
          : copy.ok ? <p className="muted">{t(lang, 'mnt_copy_ready', { size: photoSize(copy.bytes) })}</p>
          : <Notice tone="info" text={t(lang, `mnt_copy_${copy.problem}`)} />}
        <button type="submit" disabled={w.busy || preparing || copy === null || !copy.ok}>
          {w.busy ? t(lang, 'saving') : t(lang, 'mnt_copy_add')}
        </button>
      </fieldset>
    </form>
  );
}
