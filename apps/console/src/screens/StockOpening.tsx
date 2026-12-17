import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import type { Failure, OpeningImport, OpeningStockInput } from '../api.ts';
import type { Ctx } from '../context.ts';
import { decodeCsv, MAX_OPENING_ROWS, OPENING_COLUMNS, parseCsv, prepareOpening, sha256Hex, type ImportProblem } from '../csv.ts';
import { formIds } from '../ids.ts';
import { t, type Lang } from '../i18n.ts';
import { isUnanswered, writeOutcome } from '../items.ts';
import { importProblem } from '../messages.ts';
import { openingBody, stockMoment, writableHere } from '../stock.ts';
import { formatRiyadh } from '../transfer-prices.ts';
import { FailureNotice, Field, InDoubt, Notice, ReasonField } from './ui.tsx';
import { MomentFields } from './StockEntry.tsx';
import { stockPlace, useFacilityStatus } from './StockList.tsx';

/** A file as read: its rows, its name and the digest of its bytes. */
interface ReadFile {
  readonly name: string;
  readonly sha256: string;
  readonly rows: readonly Readonly<Record<string, string | null>>[];
}

function problemText(lang: Lang, p: ImportProblem): string {
  // The items upload's limit is 5,000; one opening is one count, of at most 500 lines.
  return p.kind === 'too_many' ? t(lang, 'opening_too_many', { rows: p.rows, max: MAX_OPENING_ROWS }) : importProblem(lang, p);
}

/**
 * Opening stock from a CSV file at the warehouse or factory worked at (0030, ADR-0038): one
 * count, by item code and pack, saved whole or not at all. The file is read and its shape
 * checked here, and its SHA-256 taken from its bytes; every rule about a line is the
 * database's, which names each failing line. An item that expires states its expiry per lot, checked there too (0173, answer C).
 *
 * As the count form: the request is built once, at Upload, and Retry sends exactly it. A new
 * file is a new request with a new id, so choosing one is locked while a request is out or
 * in doubt.
 */
export function StockOpening({ ctx }: { ctx: Ctx }) {
  const { lang } = ctx;
  const place = stockPlace(ctx);
  const placeId = place.facility?.facility_id ?? null;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [file, setFile] = useState<ReadFile | null>(null);
  const [problems, setProblems] = useState<readonly ImportProblem[]>([]);
  const [notUtf8, setNotUtf8] = useState(false);
  const [when, setWhen] = useState<'now' | 'stated'>('now');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const dateRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLInputElement>(null);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [imports, setImports] = useState<readonly OpeningImport[] | null>(null);
  // The request as first sent: Retry resends exactly this, never the fields as they are now.
  const sent = useRef<OpeningStockInput | null>(null);
  // One request at a time.
  const out = useRef(false);
  // Each file chosen takes a number, and only the newest may set the rows: reading is
  // asynchronous, and an older file finishing last would otherwise replace the newer.
  const choice = useRef(0);
  const status = useFacilityStatus(ctx, placeId);
  // A file read is work: every way out of the page asks first (leave.ts).
  const { setLeaveGuard } = ctx;
  useEffect(() => {
    setLeaveGuard(() => file !== null);
    return () => setLeaveGuard(null);
  }, [setLeaveGuard, file]);

  useEffect(() => {
    if (placeId === null) return;
    let live = true;
    void ctx.api.openingStockImports(placeId).then((answer) => {
      if (!live) return;
      if (answer.ok) setImports(answer.value);
      else if (!ctx.onFailure(answer)) setFailure(answer);
    });
    return () => { live = false; };
  }, [ctx, placeId]);

  if (place.facility === null) return <section><a href="#current_stock">{t(lang, 'back')}</a>{place.notice}</section>;
  const here = place.facility;
  const facilityId = here.facility_id;
  const writable = status !== 'closed' && writableHere(ctx.stockWritable, status);

  async function choose(e: ChangeEvent<HTMLInputElement>) {
    setFile(null);
    setProblems([]);
    setNotUtf8(false);
    setProblem(null);
    setFailure(null);
    const mine = ++choice.current;
    const chosen = e.target.files?.[0];
    // Cleared once read, so choosing the same file again reads it again.
    e.target.value = '';
    if (chosen === undefined) return;
    const bytes = new Uint8Array(await chosen.arrayBuffer());
    const digest = await sha256Hex(bytes);
    if (mine !== choice.current) return;
    const decoded = decodeCsv(bytes);
    if (!decoded.ok) return setNotUtf8(true);
    const prepared = prepareOpening(parseCsv(decoded.text));
    if (!prepared.ok) return setProblems(prepared.problems);
    // A new file is a new request: it takes a new id.
    setIds(formIds(['decision_id'] as const));
    setFile({ name: chosen.name, sha256: digest, rows: prepared.rows });
  }

  async function send(body: OpeningStockInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await ctx.api.importOpeningStock(body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'saved' || outcome === 'already') {
      setFile(null);
      ctx.navigate({ screen: 'stock_decision', decisionId: body.decision_id },
        outcome === 'already' ? t(lang, 'stock_already_recorded') : t(lang, 'opening_saved'));
      return;
    }
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!answer.ok && !ctx.onFailure(answer)) setFailure(answer);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (file === null) return setProblem(t(lang, 'opening_choose_first'));
    const bad = (dateRef.current?.validity.badInput ?? false) || (timeRef.current?.validity.badInput ?? false);
    const moment = stockMoment(when, date, time, bad);
    if (!moment.ok) return setProblem(t(lang, 'stock_bad_moment'));
    setProblem(null);
    void send(openingBody(ids, {
      facilityId, countedAt: moment.value, fileName: file.name, fileSha256: file.sha256, rows: file.rows,
      reason,
    }));
  }

  /** Is the count there? Then the lost attempt made it. If not, nothing was recorded yet: a new id. */
  async function startOver() {
    setBusy(true);
    const found = await ctx.api.getStockDecision(facilityId, ids.decision_id);
    setBusy(false);
    if (found.ok) {
      setFile(null);
      ctx.navigate({ screen: 'stock_decision', decisionId: ids.decision_id }, t(lang, 'stock_already_recorded'));
    } else if (found.status === 'not_found') {
      setIds(formIds(['decision_id'] as const));
      sent.current = null;
      setInDoubt(false);
      setFailure(null);
    } else if (!ctx.onFailure(found)) {
      setFailure(found);
    }
  }

  return (
    <section>
      <a href="#current_stock">{t(lang, 'back')}</a>
      <h1>{t(lang, 'opening_stock')} · <bdi dir="ltr">{here.code}</bdi></h1>
      <p className="muted">{t(lang, 'opening_hint', { columns: OPENING_COLUMNS.join(', '), max: MAX_OPENING_ROWS })}</p>
      {status === 'closed' ? <Notice tone="info" text={t(lang, 'rule_facility_no_new_work')} />
        : !writable ? <Notice tone="info" text={t(lang, 'read_only_stock')} /> : (
        <>
          {problem ? <Notice tone="error" text={problem} /> : null}
          {notUtf8 ? <Notice tone="error" text={t(lang, 'import_not_utf8')} /> : null}
          {problems.length > 0 ? (
            <div className="notice notice-error" role="alert">
              <ul>{problems.map((p, i) => <li key={i}>{problemText(lang, p)}</li>)}</ul>
            </div>
          ) : null}
          {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
          {inDoubt && sent.current !== null
            ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
          <form className="form" onSubmit={submit}>
            {/* Locked while a request is out, not only once it is in doubt: what Retry resends is what was on screen. */}
            <fieldset className="plain" disabled={inDoubt || busy}>
              <Field label={t(lang, 'import_choose')}>
                <input type="file" accept=".csv,text/csv" onChange={(e) => void choose(e)} />
              </Field>
              {file !== null ? (
                <>
                  <p dir="auto">{t(lang, 'import_file', { name: file.name })}</p>
                  <p>{t(lang, 'import_rows', { n: file.rows.length })}</p>
                  <p className="muted">{t(lang, 'opening_digest')} <code dir="ltr">{file.sha256}</code></p>
                </>
              ) : null}
              <MomentFields lang={lang} legend={t(lang, 'counted_at')} when={when} setWhen={setWhen}
                date={date} setDate={setDate} time={time} setTime={setTime} dateRef={dateRef} timeRef={timeRef} />
              <ReasonField lang={lang} value={reason} onChange={setReason} />
              <button type="submit" className="primary" disabled={busy || file === null}>
                {busy ? t(lang, 'saving') : t(lang, 'import_submit')}
              </button>
            </fieldset>
          </form>
        </>
      )}
      <h2>{t(lang, 'opening_imports')}</h2>
      {imports === null ? null : imports.length === 0 ? <p className="muted">{t(lang, 'opening_none')}</p> : (
        <table>
          <thead>
            <tr>
              <th>{t(lang, 'counted_at')}</th>
              <th>{t(lang, 'opening_file')}</th>
              <th>{t(lang, 'opening_rows')}</th>
              <th>{t(lang, 'opening_digest_column')}</th>
            </tr>
          </thead>
          <tbody>
            {imports.map((i) => (
              <tr key={i.decision_id}>
                <td><a href={`#current_stock/decisions/${i.decision_id}`}>{formatRiyadh(lang, i.occurred_at)}</a></td>
                <td dir="auto">{i.file_name ?? '—'}</td>
                <td>{i.row_count}</td>
                <td><code dir="ltr" title={i.file_sha256}>{i.file_sha256.slice(0, 12)}…</code></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
