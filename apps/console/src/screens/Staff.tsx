import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import type { Failure, ImportStaffInput, StaffHistoryRow, StaffImportRow, StaffRow } from '../api.ts';
import type { Ctx } from '../context.ts';
import { decodeCsv, parseCsv, type ImportProblem } from '../csv.ts';
import { formIds } from '../ids.ts';
import { localName, t, type Key, type Lang } from '../i18n.ts';
import { isUnanswered, writeOutcome } from '../items.ts';
import { importProblem } from '../messages.ts';
import {
  countBy, filterStaff, MAX_STAFF_NOTE, MAX_STAFF_ROWS, MAX_STAFF_TEXT, placeOf, prepareStaffImport, previewStaffImport, STAFF_COLUMNS,
  staffBody, staffCsv, staffHolds, staffImportBody, staffOptions, staffRights, type StaffDraft, type StaffFilter,
} from '../staff.ts';
import { formatRiyadh } from '../transfer-prices.ts';
import type { Done } from '../write.ts';
import { download, FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

const statusText = (lang: Lang, r: StaffRow) => t(lang, `staff_status_${r.status}` as Key);

/** A person's details (0321's erp.set_staff_profile()), stated whole against the stamp the list read. */
function EditForm({ ctx, row, onDone, onClose }: { ctx: Ctx; row: StaffRow; onDone: Done; onClose: () => void }) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [draft, setDraft] = useState<StaffDraft>(() => ({
    job: row.job_title ?? '', department: row.department ?? '', workplace: row.workplace ?? '', note: row.note ?? '',
    lastDay: row.last_day ?? '',
  }));
  const [problem, setProblem] = useState<string | null>(null);
  const set = (patch: Partial<StaffDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const personId = row.person_id;

  const w = useWrite(ctx, () => api.staffList(), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => staffHolds(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const built = staffBody(ids.decision_id, row, draft);
    if (!built.ok) return setProblem(t(lang, `staff_problem_${built.problem}` as Key));
    setProblem(null);
    const body = built.body;
    void w.run(() => api.setStaffProfile(personId, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, 'staff_edit')}</h3>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'staff_job')}>
          <input type="text" maxLength={MAX_STAFF_TEXT} value={draft.job} onChange={(e) => set({ job: e.target.value })} />
        </Field>
        <Field label={t(lang, 'staff_department')}>
          <input type="text" maxLength={MAX_STAFF_TEXT} value={draft.department} onChange={(e) => set({ department: e.target.value })} />
        </Field>
        {row.facility_id === null ? (
          <Field label={t(lang, 'staff_workplace')} hint={t(lang, 'staff_workplace_hint')}>
            <input type="text" maxLength={MAX_STAFF_TEXT} value={draft.workplace} onChange={(e) => set({ workplace: e.target.value })} />
          </Field>
        ) : null}
        <Field label={t(lang, 'staff_note')}>
          <input type="text" maxLength={MAX_STAFF_NOTE} value={draft.note} onChange={(e) => set({ note: e.target.value })} />
        </Field>
        <Field label={t(lang, 'staff_last_day')} hint={t(lang, 'staff_last_day_hint')}>
          <input type="date" dir="ltr" value={draft.lastDay} onChange={(e) => set({ lastDay: e.target.value })} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'staff_save')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** Every change to one person, newest first: their details' and their own (0321). */
function History({ ctx, personId }: { ctx: Ctx; personId: string }) {
  const { api, lang, onFailure } = ctx;
  const [rows, setRows] = useState<readonly StaffHistoryRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  useEffect(() => {
    let live = true;
    void api.staffHistory(personId).then((a) => {
      if (!live) return;
      if (a.ok) setRows(a.value);
      else if (!onFailure(a)) setFailure(a);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, personId]);
  if (failure) return <FailureNotice lang={lang} failure={failure} />;
  if (rows === null) return <Loading lang={lang} />;
  const what = (h: StaffHistoryRow) => {
    if (h.kind === 'profile_set' || h.kind === 'profile_imported') {
      const parts = [h.job_title, h.department, h.workplace, h.last_day === null ? null : t(lang, 'staff_left_on', { day: h.last_day })]
        .filter((x): x is string => x !== null);
      const head = h.kind === 'profile_imported' ? t(lang, 'staff_h_imported', { file: h.file_name ?? '' }) : t(lang, 'staff_h_set');
      return `${head}${parts.length > 0 ? `: ${parts.join(' · ')}` : ''}`;
    }
    const known = ['bootstrap', 'person_created', 'status_changed', 'role_granted', 'role_revoked'];
    const head = known.includes(h.kind) ? t(lang, `staff_h_${h.kind}` as Key) : h.kind;
    const detail = [h.status === null ? null : t(lang, `staff_status_${h.status}` as Key), h.role_key, h.reason]
      .filter((x): x is string => x !== null);
    return `${head}${detail.length > 0 ? `: ${detail.join(' · ')}` : ''}`;
  };
  return (
    <>
      <h3>{t(lang, 'staff_history')}</h3>
      <table className="table">
        <thead><tr><th>{t(lang, 'staff_h_when')}</th><th>{t(lang, 'staff_h_what')}</th><th>{t(lang, 'staff_h_who')}</th></tr></thead>
        <tbody>
          {rows.map((h) => (
            <tr key={h.decision_id}>
              <td>{formatRiyadh(lang, h.decided_at)}</td>
              <td dir="auto">{what(h)}</td>
              <td>{h.actor_id === null ? '—' : localName(lang, { name_en: h.actor_en ?? '', name_ar: h.actor_ar ?? '' })}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

type ReadStaffFile = { readonly name: string; readonly rows: readonly Readonly<Record<string, string | null>>[] };

/**
 * A staff file (0321's erp.import_staff_profiles()): read in the browser, previewed against the
 * list read, then sent whole. As every import: the request is built once, at Import, and Retry
 * sends exactly it; a new file is a new import with a new id.
 */
function ImportForm({ ctx, list, onDone, onCancel }: {
  ctx: Ctx; list: readonly StaffRow[]; onDone: (message: string) => void; onCancel: () => void;
}) {
  const { api, lang, onFailure } = ctx;
  const [ids, setIds] = useState(() => formIds(['import_id'] as const));
  const [file, setFile] = useState<ReadStaffFile | null>(null);
  const [problems, setProblems] = useState<readonly ImportProblem[]>([]);
  const [notUtf8, setNotUtf8] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  const sent = useRef<ImportStaffInput | null>(null);
  const out = useRef(false);
  const choice = useRef(0);

  async function choose(e: ChangeEvent<HTMLInputElement>) {
    setFile(null);
    setProblems([]);
    setNotUtf8(false);
    setFailure(null);
    const mine = ++choice.current;
    const chosen = e.target.files?.[0];
    e.target.value = '';
    if (chosen === undefined) return;
    const bytes = new Uint8Array(await chosen.arrayBuffer());
    if (mine !== choice.current) return;
    const decoded = decodeCsv(bytes);
    if (!decoded.ok) return setNotUtf8(true);
    const prepared = prepareStaffImport(parseCsv(decoded.text));
    if (!prepared.ok) return setProblems(prepared.problems);
    setIds(formIds(['import_id'] as const));
    setFile({ name: chosen.name, rows: prepared.rows });
  }

  async function send(body: ImportStaffInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.importStaffProfiles(body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'already') return onDone(t(lang, 'staff_import_already'));
    if (answer.ok) return onDone(t(lang, 'staff_import_done', { changed: answer.value.changed, unchanged: answer.value.unchanged }));
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!onFailure(answer)) setFailure(answer);
  }

  /** Is the import listed? Then the lost attempt made it. If not, nothing was saved: a new id. */
  async function startOver() {
    setBusy(true);
    const found = await api.staffImports();
    setBusy(false);
    if (!found.ok) {
      if (!onFailure(found)) setFailure(found);
    } else if (found.value.some((i) => i.import_id === ids.import_id)) {
      onDone(t(lang, 'staff_import_already'));
    } else {
      setIds(formIds(['import_id'] as const));
      sent.current = null;
      setInDoubt(false);
      setFailure(null);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (file === null) return;
    void send(staffImportBody(ids.import_id, file.name, file.rows));
  }

  const preview = file === null ? null : previewStaffImport(file.rows, list);
  const refused = preview !== null && (preview.unknown.length > 0 || preview.twice.length > 0);
  const problemText = (p: ImportProblem) => p.kind === 'too_many'
    ? t(lang, 'staff_import_too_many', { rows: p.rows, max: MAX_STAFF_ROWS }) : importProblem(lang, p);

  return (
    <form className="form" onSubmit={submit}>
      <h3>{t(lang, 'staff_import_title')}</h3>
      <p className="muted">{t(lang, 'staff_import_hint', { columns: STAFF_COLUMNS.slice(0, 5).join(', '), max: MAX_STAFF_ROWS })}</p>
      {notUtf8 ? <Notice tone="error" text={t(lang, 'import_not_utf8')} /> : null}
      {problems.length > 0 ? <Notice tone="error" text={problemText(problems[0]!)} lines={problems.slice(1).map(problemText)} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <fieldset className="plain" disabled={inDoubt || busy}>
        <Field label={t(lang, 'import_choose')}>
          <input type="file" accept=".csv,text/csv" onChange={(e) => void choose(e)} />
        </Field>
        {preview !== null && file !== null ? (
          <>
            <p dir="auto">{t(lang, 'import_file', { name: file.name })}</p>
            <p>{t(lang, 'staff_preview_counts', { changes: preview.changes.length, unchanged: preview.unchanged })}</p>
            {refused ? (
              <Notice tone="error" text={t(lang, 'staff_preview_refused')}
                lines={[
                  ...preview.unknown.map((u) => t(lang, 'staff_preview_unknown', { line: u.line, number: u.number })),
                  ...preview.twice.map((u) => t(lang, 'staff_preview_twice', { line: u.line, number: u.number })),
                ].slice(0, 20)} />
            ) : null}
            {preview.changes.length > 0 ? (
              <table className="table">
                <thead><tr><th>{t(lang, 'staff_number')}</th><th>{t(lang, 'staff_name')}</th><th>{t(lang, 'staff_preview_change')}</th></tr></thead>
                <tbody>
                  {preview.changes.slice(0, 200).map((c) => (
                    <tr key={c.line}>
                      <td><bdi dir="ltr">{c.row.employee_number}</bdi></td>
                      <td><bdi>{localName(lang, { name_en: c.row.full_name_en, name_ar: c.row.full_name_ar })}</bdi></td>
                      <td dir="auto">{c.fields.map((f) => `${t(lang, `staff_col_${f.field}` as Key)}: ${f.from ?? '—'} → ${f.to}`).join(' · ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </>
        ) : null}
        <button type="submit" className="primary" disabled={busy || file === null || refused || preview?.changes.length === 0}>
          {busy ? t(lang, 'saving') : t(lang, 'import_submit')}
        </button>
        <button type="button" onClick={onCancel}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/**
 * The staff list (the Spicy Meal merge plan, Phase G; ADR-0322): every employee with their job,
 * department and workplace, searched and filtered, downloaded as CSV, set one at a time or from the
 * company's file, each person's history beside them. Organisation-wide, on hr.staff alone (his
 * administrator's); read when the page opens and after each change, never on a timer. No pay.
 */
export function Staff({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = staffRights(ctx.facilityId, ctx.viewer);
  const [rows, setRows] = useState<readonly StaffRow[] | null>(null);
  const [imports, setImports] = useState<readonly StaffImportRow[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [filter, setFilter] = useState<StaffFilter>({ search: '', status: 'active', job: '', department: '', place: '' });
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!rights.reads) return;
    let live = true;
    void api.staffList().then((a) => {
      if (!live) return;
      if (a.ok) {
        setRows(a.value);
        setFailure(null);
      } else if (!onFailure(a)) {
        setFailure(a);
      }
    });
    void api.staffImports().then((a) => { if (live && a.ok) setImports(a.value); });
    return () => {
      live = false;
    };
  }, [api, onFailure, rights.reads, tick]);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  const reload = (text: string | null) => {
    setMessage(text);
    setEditing(false);
    setImporting(false);
    setTick((n) => n + 1);
  };
  // Saved only when it was: a stamp that moved says so, and a doubt settled by reading saved nothing.
  const done: Done = (outcome) => reload(outcome === 'stale' ? t(lang, 'rule_staff_stale')
    : outcome === 'checked' ? null : t(lang, 'staff_saved'));
  const set = (patch: Partial<StaffFilter>) => setFilter((f) => ({ ...f, ...patch }));
  const shown = rows === null ? [] : filterStaff(lang, rows, filter);
  const options = rows === null ? { jobs: [], departments: [], places: [] } : staffOptions(lang, rows);
  const person = open === null || rows === null ? null : rows.find((r) => r.person_id === open) ?? null;
  const active = rows === null ? 0 : rows.filter((r) => r.status === 'active').length;
  const byDepartment = rows === null ? [] : countBy(rows, (r) => r.department).slice(0, 6);

  function downloadList() {
    const head = ['staff_number', 'staff_name_en', 'staff_name_ar', 'staff_status', 'staff_job', 'staff_department', 'staff_place',
      'staff_last_day'].map((k) => t(lang, k as Key));
    download('staff.csv', staffCsv(lang, head, shown, (r) => statusText(lang, r)));
  }

  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'staff_title')}</h1>
        <div className="actions">
          {rights.sets && !importing ? <button type="button" onClick={() => { setImporting(true); setMessage(null); }}>{t(lang, 'staff_import_title')}</button> : null}
          <button type="button" disabled={shown.length === 0} onClick={downloadList}>{t(lang, 'staff_download')}</button>
        </div>
      </header>
      <p className="muted">{t(lang, 'staff_hint')}</p>
      {message ? <Notice tone="ok" text={message} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {importing && rows !== null ? <ImportForm ctx={ctx} list={rows} onDone={reload} onCancel={() => setImporting(false)} /> : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : (
        <>
          <p>
            {t(lang, 'staff_summary', { total: rows.length, active, left: rows.length - active })}
            {byDepartment.length > 0 ? ` · ${byDepartment.map((d) => `${d.name || t(lang, 'staff_no_department')} ${d.n}`).join(' · ')}` : null}
          </p>
          {imports[0] !== undefined ? (
            <p className="muted">{t(lang, 'staff_last_import', {
              file: imports[0].file_name, when: formatRiyadh(lang, imports[0].decided_at),
              who: localName(lang, { name_en: imports[0].actor_en, name_ar: imports[0].actor_ar }),
            })}</p>
          ) : null}
          <div className="actions" role="search">
            <input type="search" aria-label={t(lang, 'staff_search')} placeholder={t(lang, 'staff_search')} value={filter.search}
              onChange={(e) => set({ search: e.target.value })} />
            <select aria-label={t(lang, 'staff_status')} value={filter.status} onChange={(e) => set({ status: e.target.value as StaffFilter['status'] })}>
              {(['active', 'left', 'all'] as const).map((s) => <option key={s} value={s}>{t(lang, `staff_filter_${s}` as Key)}</option>)}
            </select>
            <select aria-label={t(lang, 'staff_job')} value={filter.job} onChange={(e) => set({ job: e.target.value })}>
              <option value="">{t(lang, 'staff_any_job')}</option>
              {options.jobs.map((j) => <option key={j} value={j}>{j}</option>)}
            </select>
            <select aria-label={t(lang, 'staff_department')} value={filter.department} onChange={(e) => set({ department: e.target.value })}>
              <option value="">{t(lang, 'staff_any_department')}</option>
              {options.departments.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
            <select aria-label={t(lang, 'staff_place')} value={filter.place} onChange={(e) => set({ place: e.target.value })}>
              <option value="">{t(lang, 'staff_any_place')}</option>
              {options.places.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          {shown.length === 0 ? <p className="muted">{t(lang, 'staff_none')}</p> : (
            <table className="table">
              <thead>
                <tr>
                  <th>{t(lang, 'staff_number')}</th><th>{t(lang, 'staff_name')}</th><th>{t(lang, 'staff_job')}</th>
                  <th>{t(lang, 'staff_department')}</th><th>{t(lang, 'staff_place')}</th><th>{t(lang, 'staff_status')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.person_id} className={r.person_id === open ? 'selected' : undefined}>
                    <td><bdi dir="ltr">{r.employee_number}</bdi></td>
                    <td>
                      <button type="button" className="link" onClick={() => { setOpen(r.person_id === open ? null : r.person_id); setEditing(false); }}>
                        <bdi>{localName(lang, { name_en: r.full_name_en, name_ar: r.full_name_ar })}</bdi>
                      </button>
                    </td>
                    <td dir="auto">{r.job_title ?? '—'}</td>
                    <td dir="auto">{r.department ?? '—'}</td>
                    <td dir="auto">{placeOf(lang, r) ?? '—'}</td>
                    <td>
                      <span className="pill">{statusText(lang, r)}</span>
                      {r.last_day !== null ? <> <span className="muted">{t(lang, 'staff_left_on', { day: r.last_day })}</span></> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {person !== null ? (
            <aside className="panel">
              <h2><bdi>{localName(lang, { name_en: person.full_name_en, name_ar: person.full_name_ar })}</bdi> · <bdi dir="ltr">{person.employee_number}</bdi></h2>
              {person.note !== null ? <p dir="auto">{person.note}</p> : null}
              {rights.sets && !editing ? <button type="button" onClick={() => { setEditing(true); setMessage(null); }}>{t(lang, 'staff_edit')}</button> : null}
              {editing ? <EditForm key={person.as_of_decision_id ?? person.person_id} ctx={ctx} row={person} onDone={done} onClose={() => setEditing(false)} /> : null}
              <History key={`${person.person_id}:${tick}`} ctx={ctx} personId={person.person_id} />
            </aside>
          ) : null}
        </>
      )}
    </section>
  );
}
