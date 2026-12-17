import { Fragment, useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import type {
  BankBookingRow, BankImportResult, BankLineRow, BankMatchRow, BankReconciliationRow, BankRuleRow, BankSuggestionRow, Failure,
  GlAccountRow, ImportBankStatementInput,
} from '../api.ts';
import {
  BANK_FIELDS, BANK_RULE_DIRECTIONS, bankHolds, bankImportBody, bankLineActions, bookingHolds, guessLayout, guessMapping,
  guessOrder, MAX_BANK_REASON, MAX_BANK_ROWS, MAX_BANK_RULE, monthPeriod, readStatement, ruleHolds, ruleText, unbookingHolds,
  type AmountLayout, type BankAction, type BankField, type BankMapping, type BankRow, type DateOrder,
} from '../bank.ts';
import type { Ctx } from '../context.ts';
import { riyadhToday } from '../costing.ts';
import { decodeCsv, parseCsv, sha256Hex, type CsvRecord } from '../csv.ts';
import { formIds } from '../ids.ts';
import { isUnanswered, writeOutcome } from '../items.ts';
import { journalRights } from '../journals.ts';
import { localName, t, type Key, type Lang } from '../i18n.ts';
import { formatMinor } from '../transfer-prices.ts';
import type { Done, Outcome } from '../write.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

const money = (lang: Lang, v: number) => <bdi dir="ltr">{formatMinor(lang, v)}</bdi>;

/** A file chosen: its name, its bytes' SHA-256 and its records, read again whenever the mapping changes. */
interface ChosenFile {
  readonly name: string;
  readonly sha256: string;
  readonly records: readonly CsvRecord[];
}

/**
 * Import a statement (0319's erp.import_bank_statement()): the file read here by the columns chosen,
 * every row the database's to judge. Its answer says, row by row, what was imported and what was left
 * out as already here; whoever may post may then keep chosen repeats, saying why, as a second import.
 * As every form: the request is built once and Retry sends exactly it; a new file is locked while one
 * is out or in doubt.
 */
function ImportForm({ ctx, account, mayKeep, onDone, onCancel }: {
  ctx: Ctx; account: GlAccountRow; mayKeep: boolean; onDone: (message: string) => void; onCancel: () => void;
}) {
  const { api, lang, onFailure } = ctx;
  const [ids, setIds] = useState(() => formIds(['import_id'] as const));
  const [file, setFile] = useState<ChosenFile | null>(null);
  const [mapping, setMapping] = useState<BankMapping | null>(null);
  const [layout, setLayout] = useState<AmountLayout>('separate');
  const [order, setOrder] = useState<DateOrder>('DMY');
  const [notUtf8, setNotUtf8] = useState(false);
  const [result, setResult] = useState<{ answer: BankImportResult; rows: readonly BankRow[] } | null>(null);
  const [keep, setKeep] = useState<ReadonlySet<number>>(new Set());
  const [reason, setReason] = useState('');
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  const [reasonMissing, setReasonMissing] = useState(false);
  const sent = useRef<{ id: string; body: ImportBankStatementInput; rows: readonly BankRow[] } | null>(null);
  const out = useRef(false);
  const choice = useRef(0);

  async function choose(e: ChangeEvent<HTMLInputElement>) {
    setFile(null);
    setMapping(null);
    setResult(null);
    setNotUtf8(false);
    setFailure(null);
    const mine = ++choice.current;
    const chosen = e.target.files?.[0];
    e.target.value = '';
    if (chosen === undefined) return;
    const bytes = new Uint8Array(await chosen.arrayBuffer());
    const sha256 = await sha256Hex(bytes);
    if (mine !== choice.current) return;
    const decoded = decodeCsv(bytes);
    if (!decoded.ok) return setNotUtf8(true);
    const records = parseCsv(decoded.text);
    const guessed = guessMapping(records[0]?.fields ?? []);
    setMapping(guessed);
    setLayout(guessLayout(guessed));
    setOrder(guessOrder(records.slice(1).map((r) => (guessed.date === null ? '' : r.fields[guessed.date] ?? ''))));
    setIds(formIds(['import_id'] as const));
    setFile({ name: chosen.name, sha256, records });
  }

  const read = file !== null && mapping !== null ? readStatement(file.records, mapping, layout, order) : null;

  async function send(next: { id: string; body: ImportBankStatementInput; rows: readonly BankRow[] }) {
    sent.current = next;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.importBankStatement(next.id, next.body);
    out.current = false;
    setBusy(false);
    if (writeOutcome(answer) === 'already') return onDone(t(lang, 'bank_import_already'));
    if (answer.ok) {
      setInDoubt(false);
      sent.current = null;
      setIds(formIds(['import_id'] as const));
      setKeep(new Set());
      setReason('');
      if (answer.value.rows.some((r) => r.outcome === 'duplicate') && mayKeep) {
        return setResult({ answer: answer.value, rows: next.rows });
      }
      return onDone(t(lang, 'bank_import_done', { imported: answer.value.imported, left_out: answer.value.left_out }));
    }
    // A file whose every row is already held saves nothing, so its repeats are offered here to
    // whoever may keep them, as after a file that brought something new.
    if (!answer.ok && answer.constraint === 'bank_import_has_something_new' && mayKeep && next.body.rows.every((r) => !r.keep)) {
      setInDoubt(false);
      sent.current = null;
      setIds(formIds(['import_id'] as const));
      setKeep(new Set());
      setReason('');
      return setResult({
        answer: { import_id: next.id, imported: 0, left_out: next.rows.length, rows: next.rows.map((r) => ({ line: r.line, outcome: 'duplicate' as const })) },
        rows: next.rows,
      });
    }
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!onFailure(answer)) setFailure(answer);
  }

  /** Is the import listed? Then the lost attempt made it. If not, nothing was saved: a new id. */
  async function startOver() {
    setBusy(true);
    const found = await api.bankImports();
    setBusy(false);
    if (!found.ok) {
      if (!onFailure(found)) setFailure(found);
    } else if (sent.current !== null && found.value.some((i) => i.import_id === sent.current!.id)) {
      onDone(t(lang, 'bank_import_already'));
    } else {
      setIds(formIds(['import_id'] as const));
      sent.current = null;
      setInDoubt(false);
      setFailure(null);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (file === null || read === null || !read.ok) return;
    const body = bankImportBody(file.name, file.sha256, account.gl_account_id, read.rows, new Set(), '');
    void send({ id: ids.import_id, body, rows: read.rows });
  }

  /** The repeats chosen, imported again with keep and a reason, as a second file. */
  function keepChosen(e: FormEvent) {
    e.preventDefault();
    if (file === null || result === null || keep.size === 0) return;
    if (reason.trim() === '') return setReasonMissing(true);
    setReasonMissing(false);
    const rows = result.rows.filter((r) => keep.has(r.line));
    const body = bankImportBody(file.name, file.sha256, account.gl_account_id, rows, keep, reason);
    void send({ id: ids.import_id, body, rows });
  }

  const fileProblem = read !== null && !read.ok && 'file' in read ? t(lang, `bank_file_${read.file}` as Key, { max: MAX_BANK_ROWS }) : null;
  const rowProblems = read !== null && !read.ok && 'problems' in read
    ? read.problems.map((p) => t(lang, 'bank_row', { line: p.line, reason: t(lang, `bank_problem_${p.problem}` as Key) })) : [];
  const header = file?.records[0]?.fields ?? [];
  const locked = inDoubt || busy;

  return (
    <form className="form" onSubmit={result === null ? submit : keepChosen}>
      <h3>{t(lang, 'bank_import_title', { account: `${account.code} · ${localName(lang, account)}` })}</h3>
      <p className="muted">{t(lang, 'bank_import_hint', { max: MAX_BANK_ROWS })}</p>
      {notUtf8 ? <Notice tone="error" text={t(lang, 'import_not_utf8')} /> : null}
      {fileProblem !== null ? <Notice tone="error" text={fileProblem} /> : null}
      {rowProblems.length > 0 ? <Notice tone="error" text={t(lang, 'bank_rows_unread')} lines={rowProblems} /> : null}
      {reasonMissing ? <Notice tone="error" text={t(lang, 'rule_bank_import_kept_says_why')} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <fieldset className="plain" disabled={locked}>
        {result === null ? (
          <>
            <Field label={t(lang, 'import_choose')}>
              <input type="file" accept=".csv,text/csv" onChange={(e) => void choose(e)} />
            </Field>
            {file !== null && mapping !== null ? (
              <>
                <p dir="auto">{t(lang, 'import_file', { name: file.name })}</p>
                <Field label={t(lang, 'bank_layout')}>
                  <select value={layout} onChange={(e) => setLayout(e.target.value as AmountLayout)}>
                    <option value="separate">{t(lang, 'bank_layout_separate')}</option>
                    <option value="signed">{t(lang, 'bank_layout_signed')}</option>
                  </select>
                </Field>
                <Field label={t(lang, 'bank_date_order')}>
                  <select value={order} onChange={(e) => setOrder(e.target.value as DateOrder)}>
                    <option value="DMY">{t(lang, 'bank_date_dmy')}</option>
                    <option value="MDY">{t(lang, 'bank_date_mdy')}</option>
                  </select>
                </Field>
                {BANK_FIELDS.filter((f) => layout === 'separate' ? f !== 'amount' : f !== 'debit' && f !== 'credit').map((f: BankField) => (
                  <Field key={f} label={t(lang, `bank_column_${f}` as Key)}>
                    <select value={mapping[f] ?? ''} onChange={(e) => setMapping({ ...mapping, [f]: e.target.value === '' ? null : Number(e.target.value) })}>
                      <option value="">{t(lang, 'bank_column_none')}</option>
                      {header.map((h, i) => <option key={i} value={i}>{h || `#${i + 1}`}</option>)}
                    </select>
                  </Field>
                ))}
                {read !== null && read.ok ? <p>{t(lang, 'import_rows', { n: read.rows.length })}</p> : null}
              </>
            ) : null}
            <button type="submit" className="primary" disabled={busy || read === null || !read.ok}>
              {busy ? t(lang, 'saving') : t(lang, 'import_submit')}
            </button>
          </>
        ) : (
          <>
            <Notice tone="ok" text={t(lang, 'bank_import_done', { imported: result.answer.imported, left_out: result.answer.left_out })} />
            <p className="muted">{t(lang, 'bank_keep_hint')}</p>
            <table className="table">
              <thead>
                <tr><th>{t(lang, 'bank_keep')}</th><th>{t(lang, 'bank_line')}</th><th>{t(lang, 'bank_date')}</th>
                  <th>{t(lang, 'bank_description')}</th><th>{t(lang, 'bank_amount')}</th></tr>
              </thead>
              <tbody>
                {result.answer.rows.filter((r) => r.outcome === 'duplicate').map((r) => {
                  const row = result.rows.find((x) => x.line === r.line);
                  if (row === undefined) return null;
                  return (
                    <tr key={r.line}>
                      <td><input type="checkbox" aria-label={t(lang, 'bank_keep')} checked={keep.has(r.line)} onChange={(e) => {
                        const next = new Set(keep);
                        if (e.target.checked) next.add(r.line); else next.delete(r.line);
                        setKeep(next);
                      }} /></td>
                      <td><bdi dir="ltr">{r.line}</bdi></td>
                      <td><bdi dir="ltr">{row.date}</bdi></td>
                      <td><bdi>{row.description}</bdi></td>
                      <td>{money(lang, row.direction === 'out' ? -row.amount_minor : row.amount_minor)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Field label={t(lang, 'reason')}>
              <input type="text" maxLength={MAX_BANK_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <button type="submit" className="primary" disabled={busy || keep.size === 0}>
              {busy ? t(lang, 'saving') : t(lang, 'bank_keep_submit')}
            </button>
          </>
        )}
        <button type="button" onClick={result === null ? onCancel : () => onDone(t(lang, 'bank_import_done', {
          imported: result.answer.imported, left_out: result.answer.left_out }))}>
          {t(lang, result === null ? 'cancel' : 'bank_close')}
        </button>
      </fieldset>
    </form>
  );
}

/** Match a line of money out (0319's erp.match_bank_line()) to one of the payments it may be, best first. */
function MatchForm({ ctx, line, see, onDone, onClose }: {
  ctx: Ctx; line: BankLineRow; see: () => ReturnType<Ctx['api']['bankLines']>; onDone: Done; onClose: () => void;
}) {
  const { api, lang, onFailure } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [suggestions, setSuggestions] = useState<readonly BankSuggestionRow[] | null>(null);
  const [chosen, setChosen] = useState<string>('');
  const lineId = line.line_id;

  useEffect(() => {
    let live = true;
    void api.bankLineSuggestions(lineId).then((a) => {
      if (!live) return;
      if (a.ok) setSuggestions(a.value);
      else if (!onFailure(a)) setSuggestions([]);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, lineId]);

  const w = useWrite(ctx, see, onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => bankHolds(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const s = suggestions?.find((x) => `${x.payment_kind}:${x.payment_id}` === chosen);
    if (s === undefined) return;
    const body = { decision_id: ids.decision_id, payment_kind: s.payment_kind, payment_id: s.payment_id };
    void w.run(() => api.matchBankLine(lineId, body));
  }

  return (
    <form className="inline-form" onSubmit={submit}>
      <h3><bdi dir="ltr">{line.code}</bdi> · {t(lang, 'bank_match')}</h3>
      <p className="muted">{t(lang, 'bank_match_hint', { amount: formatMinor(lang, line.rest_minor) })}</p>
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        {suggestions === null ? <Loading lang={lang} /> : suggestions.length === 0 ? <p className="muted">{t(lang, 'bank_no_suggestions')}</p> : (
          <table className="table">
            <thead>
              <tr><th><span className="visually-hidden">{t(lang, 'bank_choose')}</span></th><th>{t(lang, 'bank_supplier')}</th>
                <th>{t(lang, 'bank_paid_on')}</th><th>{t(lang, 'bank_reference')}</th><th>{t(lang, 'bank_amount')}</th>
                <th>{t(lang, 'bank_why')}</th></tr>
            </thead>
            <tbody>
              {suggestions.map((s) => {
                const key = `${s.payment_kind}:${s.payment_id}`;
                const why = [s.same_amount ? 'bank_why_amount' : null, s.days_apart <= 3 ? 'bank_why_day' : null,
                  s.same_reference ? 'bank_why_reference' : null, s.same_name ? 'bank_why_name' : null]
                  .filter((k): k is Key => k !== null).map((k) => t(lang, k)).join(' · ');
                return (
                  <tr key={key}>
                    <td><input type="radio" name="payment" aria-label={t(lang, 'bank_choose')} checked={chosen === key}
                      onChange={() => setChosen(key)} /></td>
                    <td><bdi dir="ltr">{s.supplier_code}</bdi> · {localName(lang, { name_en: s.supplier_en, name_ar: s.supplier_ar })}</td>
                    <td><bdi dir="ltr">{s.paid_on}</bdi></td>
                    <td>{s.reference === null ? null : <bdi dir="ltr">{s.reference}</bdi>}</td>
                    <td>{money(lang, s.amount_minor)}</td>
                    <td>{why}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <button type="submit" className="primary" disabled={w.busy || chosen === ''}>{w.busy ? t(lang, 'saving') : t(lang, 'bank_match')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** Set a line aside, saying why, or bring it back (0319's erp.set_bank_line_aside()). */
function AsideForm({ ctx, line, aside, see, onDone, onClose }: {
  ctx: Ctx; line: BankLineRow; aside: boolean; see: () => ReturnType<Ctx['api']['bankLines']>; onDone: Done; onClose: () => void;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(false);
  const lineId = line.line_id;

  const w = useWrite(ctx, see, onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => bankHolds(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const why = reason.trim();
    if (aside && why === '') return setProblem(true);
    setProblem(false);
    const body = { decision_id: ids.decision_id, aside, reason: why === '' ? null : why };
    void w.run(() => api.setBankLineAside(lineId, body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      <h3><bdi dir="ltr">{line.code}</bdi> · {t(lang, aside ? 'bank_aside' : 'bank_bring_back')}</h3>
      {aside ? <p className="muted">{t(lang, 'bank_aside_hint')}</p> : null}
      {problem ? <Notice tone="error" text={t(lang, 'rule_bank_line_reason_is_canonical')} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'reason')}>
          <input type="text" maxLength={MAX_BANK_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>
          {w.busy ? t(lang, 'saving') : t(lang, aside ? 'bank_aside' : 'bank_bring_back')}
        </button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** Void a line imported by mistake (0319's erp.void_bank_line()), saying why: only with nothing matched to it. */
function VoidForm({ ctx, line, see, onDone, onClose }: {
  ctx: Ctx; line: BankLineRow; see: () => ReturnType<Ctx['api']['bankLines']>; onDone: Done; onClose: () => void;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(false);
  const lineId = line.line_id;

  const w = useWrite(ctx, see, onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => bankHolds(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const why = reason.trim();
    if (why === '') return setProblem(true);
    setProblem(false);
    const body = { decision_id: ids.decision_id, reason: why };
    void w.run(() => api.voidBankLine(lineId, body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      <h3><bdi dir="ltr">{line.code}</bdi> · {t(lang, 'bank_void')}</h3>
      <p className="muted">{t(lang, 'bank_void_hint')}</p>
      {problem ? <Notice tone="error" text={t(lang, 'rule_bank_line_reason_is_canonical')} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'reason')}>
          <input type="text" maxLength={MAX_BANK_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'bank_void')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** A line's matches, each standing one undone saying why (0319's erp.undo_bank_match()). */
function UndoForm({ ctx, match, see, onDone, onClose }: {
  ctx: Ctx; match: BankMatchRow; see: () => ReturnType<Ctx['api']['bankLines']>; onDone: Done; onClose: () => void;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(false);
  const matchId = match.match_id;

  const w = useWrite(ctx, see, onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => bankHolds(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const why = reason.trim();
    if (why === '') return setProblem(true);
    setProblem(false);
    const body = { decision_id: ids.decision_id, reason: why };
    void w.run(() => api.undoBankMatch(matchId, body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      <h3>{t(lang, 'bank_undo')} · {money(lang, match.amount_minor)}</h3>
      {problem ? <Notice tone="error" text={t(lang, 'rule_bank_line_reason_is_canonical')} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'reason')}>
          <input type="text" maxLength={MAX_BANK_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'bank_undo')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/**
 * Book a whole line to an account (0327's erp.book_bank_line()): money out is the account's debit, money
 * in its credit, the bank the other side. Any active account but the line's own bank account.
 */
function BookForm({ ctx, line, bankId, accounts, see, onDone, onClose }: {
  ctx: Ctx; line: BankLineRow; bankId: string; accounts: readonly GlAccountRow[]; see: () => ReturnType<Ctx['api']['bankLines']>; onDone: Done;
  onClose: () => void;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [accountId, setAccountId] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState(false);
  const lineId = line.line_id;

  const w = useWrite(ctx, see, onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => bookingHolds(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (accountId === '') return setProblem(true);
    setProblem(false);
    const written = note.trim();
    const body = { decision_id: ids.decision_id, gl_account_id: accountId, note: written === '' ? null : written };
    void w.run(() => api.bookBankLine(lineId, body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      <h3><bdi dir="ltr">{line.code}</bdi> · {t(lang, 'bank_book')} · {money(lang, line.amount_minor)}</h3>
      <p className="muted">{t(lang, line.direction === 'out' ? 'bank_book_hint_out' : 'bank_book_hint_in')}</p>
      {problem ? <Notice tone="error" text={t(lang, 'rule_bank_booking_account_is_active')} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'bank_book_account')}>
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">{t(lang, 'bank_book_choose')}</option>
            {accounts.filter((a) => a.active && a.gl_account_id !== bankId).map((a) => (
              <option key={a.gl_account_id} value={a.gl_account_id}>{a.code} · {localName(lang, a)}</option>
            ))}
          </select>
        </Field>
        <Field label={t(lang, 'bank_book_note')}>
          <input type="text" maxLength={MAX_BANK_REASON} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'bank_book')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** Take a booking back out of the books, saying why (0327's erp.unbook_bank_line()); the books mirror it. */
function UnbookForm({ ctx, booking, lineId, onDone, onClose }: {
  ctx: Ctx; booking: BankBookingRow; lineId: string; onDone: Done; onClose: () => void;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(false);
  const bookingId = booking.booking_id;

  const w = useWrite(ctx, () => api.bankLineBookings(lineId), onDone, () => {
    setIds(formIds(['decision_id'] as const));
  }, (seen) => unbookingHolds(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const why = reason.trim();
    if (why === '') return setProblem(true);
    setProblem(false);
    const body = { decision_id: ids.decision_id, reason: why };
    void w.run(() => api.unbookBankLine(bookingId, body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      <h3>{t(lang, 'bank_unbook')} · <bdi dir="ltr">{booking.account_code}</bdi></h3>
      {problem ? <Notice tone="error" text={t(lang, 'rule_bank_booking_note_is_canonical')} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'reason')}>
          <input type="text" maxLength={MAX_BANK_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'bank_unbook')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** A line's bookings, read when it is opened. */
function Bookings({ ctx, line, mayUndo, reload, onUndo, open }: {
  ctx: Ctx; line: BankLineRow; mayUndo: boolean; reload: number; onUndo: (b: BankBookingRow) => void; open: boolean;
}) {
  const { api, lang, onFailure } = ctx;
  const [rows, setRows] = useState<readonly BankBookingRow[] | null>(null);
  useEffect(() => {
    let live = true;
    void api.bankLineBookings(line.line_id).then((a) => {
      if (!live) return;
      if (a.ok) setRows(a.value);
      else if (!onFailure(a)) setRows([]);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, line.line_id, reload]);
  if (rows === null) return <Loading lang={lang} />;
  if (rows.length === 0) return null;
  return (
    <table className="table">
      <caption>{t(lang, 'bank_bookings')}</caption>
      <thead>
        <tr><th>{t(lang, 'bank_book_account')}</th><th>{t(lang, 'bank_booked_by')}</th><th>{t(lang, 'bank_book_note')}</th>
          <th><span className="visually-hidden">{t(lang, 'coa_actions')}</span></th></tr>
      </thead>
      <tbody>
        {rows.map((b) => (
          <tr key={b.booking_id}>
            <td><bdi dir="ltr">{b.account_code}</bdi> · {localName(lang, { name_en: b.account_en, name_ar: b.account_ar })}</td>
            <td>
              {b.rule_contains !== null ? t(lang, 'bank_booked_by_rule', { rule: b.rule_contains }) : lang === 'ar' ? b.booked_by_ar : b.booked_by_en}
              {b.undone ? <div className="muted">{t(lang, 'bank_unbooked')}{b.undo_reason === null ? null : <> · <bdi>{b.undo_reason}</bdi></>}</div> : null}
            </td>
            <td>{b.note === null ? null : <bdi>{b.note}</bdi>}</td>
            <td className="row-actions">
              {mayUndo && !b.undone ? <button type="button" disabled={open} onClick={() => onUndo(b)}>{t(lang, 'bank_unbook')}</button> : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Set a rule whole (0327's erp.set_bank_rule()), against the decision its list read: letters the bank's
 * description contains, money in, out or either, and the account. A rule is switched off, never deleted.
 */
function RuleForm({ ctx, rule, accounts, onDone, onClose }: {
  ctx: Ctx; rule: BankRuleRow | null; accounts: readonly GlAccountRow[]; onDone: Done; onClose: () => void;
}) {
  const { api, lang } = ctx;
  const [ids, setIds] = useState(() => formIds(['decision_id', 'rule_id'] as const));
  const [contains, setContains] = useState(rule?.contains ?? '');
  const [direction, setDirection] = useState<BankRuleRow['direction']>(rule?.direction ?? 'out');
  const [accountId, setAccountId] = useState(rule?.gl_account_id ?? '');
  const [active, setActive] = useState(rule?.active ?? true);
  const [problem, setProblem] = useState<Key | null>(null);
  const ruleId = rule?.rule_id ?? ids.rule_id;
  const expected = rule?.as_of_decision_id ?? null;

  const w = useWrite(ctx, () => api.bankRules(), onDone, () => {
    setIds(formIds(['decision_id', 'rule_id'] as const));
  }, (seen) => ruleHolds(seen, ids.decision_id));

  function submit(e: FormEvent) {
    e.preventDefault();
    const letters = ruleText(contains);
    if (letters === null) return setProblem('rule_bank_rule_contains_is_canonical');
    if (accountId === '') return setProblem('rule_bank_booking_account_is_active');
    setProblem(null);
    const body = {
      decision_id: ids.decision_id, contains: letters, direction, gl_account_id: accountId, active, expected_decision_id: expected,
    };
    void w.run(() => api.setBankRule(ruleId, body));
  }

  return (
    <form className="inline-form compact" onSubmit={submit}>
      <h3>{t(lang, rule === null ? 'bank_rule_new' : 'bank_rule_change')}</h3>
      <p className="muted">{t(lang, 'bank_rule_hint')}</p>
      {problem ? <Notice tone="error" text={t(lang, problem)} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'bank_rule_contains')}>
          <input type="text" maxLength={MAX_BANK_RULE} value={contains} onChange={(e) => setContains(e.target.value)} />
        </Field>
        <Field label={t(lang, 'bank_rule_direction')}>
          <select value={direction} onChange={(e) => setDirection(e.target.value as BankRuleRow['direction'])}>
            {BANK_RULE_DIRECTIONS.map((d) => <option key={d} value={d}>{t(lang, `bank_rule_dir_${d}` as Key)}</option>)}
          </select>
        </Field>
        <Field label={t(lang, 'bank_book_account')}>
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">{t(lang, 'bank_book_choose')}</option>
            {accounts.filter((a) => a.active).map((a) => (
              <option key={a.gl_account_id} value={a.gl_account_id}>{a.code} · {localName(lang, a)}</option>
            ))}
          </select>
        </Field>
        {rule !== null ? (
          <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> {t(lang, 'bank_rule_on')}</label>
        ) : null}
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'save')}</button>
        <button type="button" onClick={onClose}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** The rules, read when the page opens or after a change, the first set first. */
function Rules({ ctx, rules, mayChange, open, onOpen }: {
  ctx: Ctx; rules: readonly BankRuleRow[]; mayChange: boolean; open: boolean; onOpen: (r: BankRuleRow | null) => void;
}) {
  const { lang } = ctx;
  return (
    <section>
      <header className="page-header">
        <h2>{t(lang, 'bank_rules')}</h2>
        {mayChange ? <button type="button" disabled={open} onClick={() => onOpen(null)}>{t(lang, 'bank_rule_new')}</button> : null}
      </header>
      <p className="muted">{t(lang, 'bank_rules_hint')}</p>
      {rules.length === 0 ? <p className="muted">{t(lang, 'bank_rules_empty')}</p> : (
        <table className="table">
          <thead>
            <tr><th>{t(lang, 'bank_rule_contains')}</th><th>{t(lang, 'bank_rule_direction')}</th><th>{t(lang, 'bank_book_account')}</th>
              <th>{t(lang, 'bank_rule_lines')}</th><th><span className="visually-hidden">{t(lang, 'coa_actions')}</span></th></tr>
          </thead>
          <tbody>
            {rules.map((r) => (
              <tr key={r.rule_id} className={r.active ? undefined : 'muted'}>
                <td><bdi>{r.contains}</bdi>{r.active ? null : <div className="muted">{t(lang, 'bank_rule_off')}</div>}</td>
                <td>{t(lang, `bank_rule_dir_${r.direction}` as Key)}</td>
                <td><bdi dir="ltr">{r.account_code}</bdi> · {localName(lang, { name_en: r.account_en, name_ar: r.account_ar })}</td>
                <td>{r.lines_booked}</td>
                <td className="row-actions">
                  {mayChange ? <button type="button" disabled={open} onClick={() => onOpen(r)}>{t(lang, 'bank_rule_change')}</button> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** A line's matches, read when it is opened. */
function Matches({ ctx, line, mayUndo, reload, onUndo, open }: {
  ctx: Ctx; line: BankLineRow; mayUndo: boolean; reload: number; onUndo: (m: BankMatchRow) => void; open: boolean;
}) {
  const { api, lang, onFailure } = ctx;
  const [rows, setRows] = useState<readonly BankMatchRow[] | null>(null);
  useEffect(() => {
    let live = true;
    void api.bankLineMatches(line.line_id).then((a) => {
      if (!live) return;
      if (a.ok) setRows(a.value);
      else if (!onFailure(a)) setRows([]);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, line.line_id, reload]);
  if (rows === null) return <Loading lang={lang} />;
  if (rows.length === 0) return null;
  return (
    <table className="table">
      <caption>{t(lang, 'bank_matches')}</caption>
      <thead>
        <tr><th>{t(lang, 'bank_supplier')}</th><th>{t(lang, 'bank_paid_on')}</th><th>{t(lang, 'bank_amount')}</th>
          <th>{t(lang, 'bank_matched_by')}</th><th><span className="visually-hidden">{t(lang, 'coa_actions')}</span></th></tr>
      </thead>
      <tbody>
        {rows.map((m) => (
          <tr key={m.match_id}>
            <td>{m.supplier_code === null ? null : <><bdi dir="ltr">{m.supplier_code}</bdi> · {localName(lang, {
              name_en: m.supplier_en ?? '', name_ar: m.supplier_ar ?? '' })}</>}</td>
            <td>{m.paid_on === null ? null : <bdi dir="ltr">{m.paid_on}</bdi>}</td>
            <td>{money(lang, m.amount_minor)}</td>
            <td>
              {lang === 'ar' ? m.matched_by_ar : m.matched_by_en}
              {m.undone ? <div className="muted">{t(lang, 'bank_undone')}{m.undo_reason === null ? null : <> · <bdi>{m.undo_reason}</bdi></>}</div> : null}
            </td>
            <td className="row-actions">
              {mayUndo && !m.undone ? <button type="button" disabled={open} onClick={() => onUndo(m)}>{t(lang, 'bank_undo')}</button> : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A month of one account beside the books. */
function Summary({ lang, r }: { lang: Lang; r: BankReconciliationRow }) {
  const cells: Array<[Key, ReactNode]> = [
    ['bank_sum_lines', String(r.lines)],
    ['bank_sum_in', money(lang, r.money_in_minor)],
    ['bank_sum_out', money(lang, r.money_out_minor)],
    ['bank_sum_statement_balance', r.statement_balance_minor === null ? '—' : money(lang, r.statement_balance_minor)],
    ['bank_sum_books_balance', money(lang, r.books_balance_minor)],
    ['bank_sum_to_match', t(lang, 'bank_sum_to_match_value', { n: r.to_match, amount: formatMinor(lang, r.to_match_minor) })],
    ['bank_sum_aside', money(lang, r.aside_minor)],
    ['bank_sum_matched', money(lang, r.matched_minor)],
    ['bank_sum_booked', money(lang, r.booked_minor)],
    ['bank_sum_in_to_book', String(r.in_to_book)],
  ];
  return (
    <dl className="home-cards">
      {cells.map(([k, v]) => <div key={k} className="home-card"><dt>{t(lang, k)}</dt><dd>{v}</dd></div>)}
    </dl>
  );
}

type Open = { kind: 'import' } | { kind: BankAction; id: string } | { kind: 'undo'; id: string; match: BankMatchRow }
  | { kind: 'unbook'; id: string; booking: BankBookingRow } | { kind: 'rule'; rule: BankRuleRow | null } | null;

/**
 * Bank reconciliation (0319, ADR-0320), the Spicy Meal ERP's bank page: an account of the cash group,
 * a month of its statement as the bank gave it, each line of money out matched to the payments marked
 * paid, set aside, or voided, and the month set beside the books. Organisation-wide; read when the page
 * opens or a choice changes, never on a timer. Nothing here talks to a bank.
 */
export function BankReconciliation({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = journalRights(ctx.facilityId, ctx.viewer);
  const [accounts, setAccounts] = useState<readonly GlAccountRow[] | null>(null);
  const [chart, setChart] = useState<readonly GlAccountRow[]>([]);
  const [rules, setRules] = useState<readonly BankRuleRow[] | null>(null);
  const [accountId, setAccountId] = useState('');
  const [month, setMonth] = useState(() => riyadhToday(new Date()).slice(0, 8) + '01');
  const [lines, setLines] = useState<readonly BankLineRow[] | null>(null);
  const [summary, setSummary] = useState<BankReconciliationRow | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const period = monthPeriod(month);

  useEffect(() => {
    if (!rights.reads) return;
    let live = true;
    void api.glAccounts().then((a) => {
      if (!live) return;
      if (a.ok) {
        const banks = a.value.filter((g) => g.active && g.statement_group === 'cash' && g.sys_key !== 'CLEARING');
        setAccounts(banks);
        setChart(a.value.filter((g) => g.active));
        setAccountId((id) => id !== '' ? id : banks[0]?.gl_account_id ?? '');
      } else if (!onFailure(a)) {
        setFailure(a);
      }
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, rights.reads]);

  useEffect(() => {
    if (!rights.reads || accountId === '') return;
    let live = true;
    setLines(null);
    void Promise.all([api.bankLines(accountId, period.from, period.to), api.bankReconciliation(accountId, month)]).then(([l, r]) => {
      if (!live) return;
      if (l.ok) setLines(l.value);
      else if (!onFailure(l)) setFailure(l);
      if (r.ok) setSummary(r.value);
    });
    void api.bankRules().then((a) => {
      if (live && a.ok) setRules(a.value);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, rights.reads, accountId, month, period.from, period.to, reload]);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  const see = () => api.bankLines(accountId, period.from, period.to);
  function done(outcome: Outcome) {
    setOpen(null);
    setNotice(outcome === 'already' ? t(lang, 'decision_already_recorded') : outcome === 'saved' ? t(lang, 'saved') : null);
    setReload((n) => n + 1);
  }
  function start(next: Open) {
    setNotice(null);
    setOpen(next);
  }
  function step(by: number) {
    const [y, m] = month.split('-').map(Number) as [number, number];
    const d = new Date(Date.UTC(y, m - 1 + by, 1));
    setMonth(d.toISOString().slice(0, 10));
  }

  const account = accounts?.find((a) => a.gl_account_id === accountId) ?? null;
  const openLine = open !== null && 'id' in open && open.kind !== 'undo' && open.kind !== 'unbook'
    ? lines?.find((l) => l.line_id === open.id) ?? null : null;

  return (
    <section>
      <header className="page-header">
        <h1>{t(lang, 'bank_title')}</h1>
        {rights.writes && account !== null ? (
          <button type="button" className="primary" onClick={() => start({ kind: 'import' })} disabled={open !== null}>
            {t(lang, 'bank_import_open')}
          </button>
        ) : null}
      </header>
      <p className="muted">{t(lang, 'bank_hint')}</p>
      {notice ? <Notice tone="ok" text={notice} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {accounts !== null && accounts.length === 0 ? <Notice tone="info" text={t(lang, 'bank_no_accounts')} /> : null}
      {accounts !== null && accounts.length > 0 ? (
        <div className="actions" role="group">
          <Field label={t(lang, 'bank_account')}>
            <select value={accountId} disabled={open !== null} onChange={(e) => setAccountId(e.target.value)}>
              {accounts.map((a) => <option key={a.gl_account_id} value={a.gl_account_id}>{a.code} · {localName(lang, a)}</option>)}
            </select>
          </Field>
          <button type="button" disabled={open !== null} onClick={() => step(-1)}>{t(lang, 'bank_month_before')}</button>
          <strong><bdi dir="ltr">{month.slice(0, 7)}</bdi></strong>
          <button type="button" disabled={open !== null} onClick={() => step(1)}>{t(lang, 'bank_month_after')}</button>
        </div>
      ) : null}
      {open?.kind === 'import' && account !== null ? (
        <ImportForm ctx={ctx} account={account} mayKeep={rights.posts} onCancel={() => setOpen(null)} onDone={(message) => {
          setOpen(null);
          setNotice(message);
          setReload((n) => n + 1);
        }} />
      ) : null}
      {summary !== null ? <Summary lang={lang} r={summary} /> : null}
      {openLine !== null && open?.kind === 'match'
        ? <MatchForm key={openLine.line_id} ctx={ctx} line={openLine} see={see} onDone={done} onClose={() => setOpen(null)} /> : null}
      {openLine !== null && (open?.kind === 'aside' || open?.kind === 'bring_back')
        ? <AsideForm key={openLine.line_id} ctx={ctx} line={openLine} aside={open.kind === 'aside'} see={see} onDone={done}
            onClose={() => setOpen(null)} /> : null}
      {openLine !== null && open?.kind === 'void'
        ? <VoidForm key={openLine.line_id} ctx={ctx} line={openLine} see={see} onDone={done} onClose={() => setOpen(null)} /> : null}
      {openLine !== null && open?.kind === 'book'
        ? <BookForm key={openLine.line_id} ctx={ctx} line={openLine} bankId={accountId} accounts={chart} see={see}
            onDone={done} onClose={() => setOpen(null)} /> : null}
      {open?.kind === 'unbook'
        ? <UnbookForm key={open.booking.booking_id} ctx={ctx} booking={open.booking} lineId={open.id} onDone={done}
            onClose={() => setOpen(null)} /> : null}
      {open?.kind === 'rule'
        ? <RuleForm key={open.rule?.as_of_decision_id ?? 'new'} ctx={ctx} rule={open.rule} accounts={chart} onDone={done}
            onClose={() => setOpen(null)} /> : null}
      {open?.kind === 'undo'
        ? <UndoForm key={open.match.match_id} ctx={ctx} match={open.match} see={see} onDone={done} onClose={() => setOpen(null)} /> : null}
      {accountId === '' ? null : lines === null ? (failure ? null : <Loading lang={lang} />) : lines.length === 0
        ? <p className="muted">{t(lang, 'bank_empty')}</p> : (
          <table className="table">
            <thead>
              <tr>
                <th>{t(lang, 'bank_line')}</th><th>{t(lang, 'bank_date')}</th><th>{t(lang, 'bank_description')}</th>
                <th>{t(lang, 'bank_amount')}</th><th>{t(lang, 'bank_balance')}</th><th>{t(lang, 'bank_status')}</th>
                <th><span className="visually-hidden">{t(lang, 'coa_actions')}</span></th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <Fragment key={l.line_id}>
                  <tr>
                    <td><button type="button" className="link" aria-expanded={shown === l.line_id}
                      onClick={() => setShown(shown === l.line_id ? null : l.line_id)}><bdi dir="ltr">{l.code}</bdi></button></td>
                    <td><bdi dir="ltr">{l.line_date}</bdi></td>
                    <td>
                      <bdi>{l.description}</bdi>
                      {l.reference !== null ? <div className="muted"><bdi dir="ltr">{l.reference}</bdi></div> : null}
                      {l.kept ? <div className="muted">{t(lang, 'bank_kept')}</div> : null}
                    </td>
                    <td>{money(lang, l.direction === 'out' ? -l.amount_minor : l.amount_minor)}</td>
                    <td>{l.balance_minor === null ? null : money(lang, l.balance_minor)}</td>
                    <td>
                      {t(lang, `bank_status_${l.status}` as Key)}
                      {l.status === 'partly' ? <div className="muted">{t(lang, 'bank_left', { amount: formatMinor(lang, l.rest_minor) })}</div> : null}
                      {l.aside_reason !== null ? <div className="muted"><bdi>{l.aside_reason}</bdi></div> : null}
                      {l.void_reason !== null ? <div className="muted"><bdi>{l.void_reason}</bdi></div> : null}
                      {l.booked_account_code !== null ? (
                        <div className="muted">
                          <bdi dir="ltr">{l.booked_account_code}</bdi> · {localName(lang, { name_en: l.booked_account_en ?? '', name_ar: l.booked_account_ar ?? '' })}
                          {l.booked_rule_id !== null ? <> · {t(lang, 'bank_by_rule')}</> : null}
                        </div>
                      ) : null}
                    </td>
                    <td className="row-actions">
                      {bankLineActions(l, rights).map((a) => (
                        <button key={a} type="button" disabled={open !== null} onClick={() => start({ kind: a, id: l.line_id })}>
                          {t(lang, `bank_${a}` as Key)}
                        </button>
                      ))}
                    </td>
                  </tr>
                  {shown === l.line_id ? (
                    <tr>
                      <td colSpan={7}>
                        <Matches ctx={ctx} line={l} mayUndo={rights.writes} reload={reload} open={open !== null}
                          onUndo={(m) => start({ kind: 'undo', id: l.line_id, match: m })} />
                        <Bookings ctx={ctx} line={l} mayUndo={rights.writes} reload={reload} open={open !== null}
                          onUndo={(b) => start({ kind: 'unbook', id: l.line_id, booking: b })} />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      {rules !== null ? <Rules ctx={ctx} rules={rules} mayChange={rights.writes} open={open !== null}
        onOpen={(r) => start({ kind: 'rule', rule: r })} /> : null}
    </section>
  );
}
