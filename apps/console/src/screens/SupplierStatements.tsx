import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Failure, RecordSupplierStatementInput, Supplier, SupplierStatement, SupplierStatementRow } from '../api.ts';
import type { Ctx } from '../context.ts';
import { addDays } from '../branch-order-reports.ts';
import { dayIn } from '../cash-purchases.ts';
import { shortId } from '../format.ts';
import { formIds } from '../ids.ts';
import { label, localName, t, type Lang } from '../i18n.ts';
import { isUnanswered, writeOutcome } from '../items.ts';
import { MAX_REASON } from '../payment-requests.ts';
import {
  balanceDifference, closingBalanceInput, differencesFirst, linesTotal, periodProblem, readStatementLines, RESULTS,
  resultCounts, STATEMENT_PAGE, statementBody, statementRights, type RowProblem,
} from '../supplier-statements.ts';
import { formatMinor, formatRiyadh } from '../transfer-prices.ts';
import { FailureNotice, Field, InDoubt, Loading, Notice } from './ui.tsx';

function supplierName(lang: Lang, r: { supplier_name_en: string; supplier_name_ar: string }): string {
  return localName(lang, { name_en: r.supplier_name_en, name_ar: r.supplier_name_ar });
}

function personLabel(ctx: Ctx, id: string): string {
  const { lang, data } = ctx;
  return id === data.person.person_id
    ? (localName(lang, { name_en: data.person.full_name_en, name_ar: data.person.full_name_ar }) || shortId(id))
    : shortId(id);
}

function rowProblem(lang: Lang, p: RowProblem): string {
  return label(lang, `stm_row_${p.problem}`).replace('{row}', String(p.row));
}

// --- the list ----------------------------------------------------------------

/** Every statement typed in, newest first (0054's erp.supplier_statements()). Organisation-wide. */
export function StatementsList({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = statementRights(ctx.supplierInvoices, ctx.paymentRequests);
  const [rows, setRows] = useState<readonly SupplierStatementRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    if (!rights.reads) return;
    const mine = ++seq.current;
    void api.supplierStatements({ supplierId: null, before: null, limit: STATEMENT_PAGE }).then((answer) => {
      if (mine !== seq.current) return;
      if (answer.ok) {
        setRows(answer.value.statements);
        setNext(answer.value.next_before);
      } else if (!onFailure(answer)) {
        setFailure(answer);
      }
    });
    return () => {
      seq.current++;
    };
  }, [api, onFailure, rights.reads]);

  if (!rights.reads) return <Notice tone="info" text={t(lang, 'refusal_forbidden')} />;

  async function older() {
    if (next === null) return;
    const mine = seq.current;
    setLoadingMore(true);
    const answer = await api.supplierStatements({ supplierId: null, before: next, limit: STATEMENT_PAGE });
    if (mine !== seq.current) return;
    setLoadingMore(false);
    if (answer.ok) {
      setRows((current) => [...(current ?? []), ...answer.value.statements]);
      setNext(answer.value.next_before);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }

  return (
    <section>
      <a href="#payment_requests">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1>{t(lang, 'stm_title')}</h1>
        {rights.records ? <a className="button primary" href="#payment_requests/statements/new">{t(lang, 'stm_new')}</a> : null}
      </header>
      <p className="muted">{t(lang, 'stm_hint')}</p>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null ? (failure ? null : <Loading lang={lang} />) : rows.length === 0 ? <p className="muted">{t(lang, 'stm_none')}</p> : (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'supplier')}</th><th>{t(lang, 'stm_statement_date')}</th><th>{t(lang, 'stm_period')}</th>
              <th>{t(lang, 'stm_line_count')}</th><th>{t(lang, 'stm_total')}</th><th>{t(lang, 'stm_closing')}</th>
              <th>{t(lang, 'pay_raised')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.supplier_statement_id}>
                <td>
                  <a href={`#payment_requests/statements/${r.supplier_statement_id}`}>
                    <bdi dir="ltr">{r.supplier_code}</bdi> — {supplierName(lang, r)}
                  </a>
                </td>
                <td><bdi dir="ltr">{r.statement_date}</bdi></td>
                <td><bdi dir="ltr">{r.period_from} – {r.period_to}</bdi></td>
                <td>{r.line_count}</td>
                <td><bdi dir="ltr">{formatMinor(lang, r.statement_total_minor, r.currency)}</bdi></td>
                <td>{r.closing_balance_minor === null ? <em>{t(lang, 'stm_not_printed')}</em>
                  : <bdi dir="ltr">{formatMinor(lang, r.closing_balance_minor, r.currency)}</bdi>}</td>
                <td>{formatRiyadh(lang, r.recorded_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {next !== null ? (
        <button type="button" onClick={() => void older()} disabled={loadingMore}>{loadingMore ? t(lang, 'loading') : t(lang, 'older')}</button>
      ) : null}
    </section>
  );
}

// --- typing a statement in -----------------------------------------------------

/** A supplier found by its code or name: organisation-wide, retired ones too, since an old supplier still sends a statement. */
function StatementSupplierFinder({ ctx, onPick }: { ctx: Ctx; onPick: (s: Supplier) => void }) {
  const { api, lang } = ctx;
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<readonly Supplier[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const seq = useRef(0);

  async function find() {
    const q = search.trim();
    if (q === '') return;
    const mine = ++seq.current;
    const answer = await api.listSuppliers({ facilityId: null, status: 'all', search: q, limit: 20 });
    if (mine !== seq.current) return;
    if (answer.ok) {
      setFound(answer.value.suppliers);
      setFailure(null);
    } else if (!ctx.onFailure(answer)) {
      setFailure(answer);
    }
  }

  return (
    <div className="finder">
      <Field label={t(lang, 'find_supplier')} hint={t(lang, 'find_supplier_hint')}>
        <input
          type="search"
          maxLength={100}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void find(); } }}
        />
      </Field>
      <button type="button" className="small" onClick={() => void find()}>{t(lang, 'search')}</button>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {found !== null && found.length === 0 ? <p className="muted">{t(lang, 'no_suppliers_match')}</p> : null}
      {found !== null && found.length > 0 ? (
        <ul className="plain-list">
          {found.map((s) => (
            <li key={s.supplier_id}>
              <button type="button" className="small" onClick={() => onPick(s)}>{t(lang, 'choose')}</button>{' '}
              <bdi dir="ltr">{s.code}</bdi> — {localName(lang, s)}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * A statement typed or pasted in (0054's erp.record_supplier_statement()): the supplier, the
 * day printed and the period, the closing balance where printed, and its invoice lines as
 * text. Every line that cannot be read is named before anything is sent.
 */
export function StatementNew({ ctx }: { ctx: Ctx }) {
  const { api, lang, onFailure } = ctx;
  const rights = statementRights(ctx.supplierInvoices, ctx.paymentRequests);
  const [supplier, setSupplier] = useState<Supplier | null>(null);
  const [ids, setIds] = useState(() => formIds(['decision_id', 'supplier_statement_id'] as const));
  const [statementDate, setStatementDate] = useState(() => dayIn(new Date()));
  const [periodFrom, setPeriodFrom] = useState(() => addDays(dayIn(new Date()), -30));
  const [periodTo, setPeriodTo] = useState(() => dayIn(new Date()));
  const [closing, setClosing] = useState('');
  const [text, setText] = useState('');
  const [reason, setReason] = useState('');
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [inDoubt, setInDoubt] = useState(false);
  // The request as first sent: Retry resends exactly this, never the fields as they are now.
  const sent = useRef<RecordSupplierStatementInput | null>(null);
  const out = useRef(false);
  const { setLeaveGuard } = ctx;
  useEffect(() => {
    setLeaveGuard(() => supplier !== null || text.trim() !== '');
    return () => setLeaveGuard(null);
  }, [setLeaveGuard, supplier, text]);

  if (!rights.records) return <Notice tone="info" text={t(lang, 'pay_read_only')} />;

  const read = readStatementLines(text);
  const readLines = 'lines' in read ? read.lines : [];

  async function send(body: RecordSupplierStatementInput) {
    sent.current = body;
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setFailure(null);
    const answer = await api.recordSupplierStatement(body);
    out.current = false;
    setBusy(false);
    const outcome = writeOutcome(answer);
    if (outcome === 'saved' || outcome === 'already') {
      setLeaveGuard(null);
      ctx.navigate({ screen: 'supplier_statement', supplierStatementId: body.supplier_statement_id },
        outcome === 'already' ? t(lang, 'decision_already_recorded') : t(lang, 'saved'));
      return;
    }
    if (isUnanswered(answer)) setInDoubt(true);
    else if (!answer.ok && !onFailure(answer)) setFailure(answer);
  }

  /** Is the statement there? Then the lost attempt recorded it. If not, nothing was: new ids. */
  async function startOver() {
    setBusy(true);
    const found = await api.getSupplierStatement(ids.supplier_statement_id);
    setBusy(false);
    if (found.ok) {
      setLeaveGuard(null);
      ctx.navigate({ screen: 'supplier_statement', supplierStatementId: ids.supplier_statement_id }, t(lang, 'decision_already_recorded'));
    } else if (found.status === 'not_found') {
      setIds(formIds(['decision_id', 'supplier_statement_id'] as const));
      sent.current = null;
      setInDoubt(false);
      setFailure(null);
    } else if (!onFailure(found)) {
      setFailure(found);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (supplier === null) return;
    const found: string[] = [];
    if (periodProblem({ statementDate, periodFrom, periodTo, today: dayIn(new Date()) })) found.push(t(lang, 'stm_bad_period'));
    const balance = closingBalanceInput(closing);
    if (!balance.ok) found.push(t(lang, 'stm_bad_closing'));
    if (!read.ok) {
      if ('count' in read) found.push(t(lang, read.count === 'none' ? 'stm_count_none' : 'stm_count_too_many'));
      else found.push(...read.problems.map((p) => rowProblem(lang, p)));
    }
    setProblems(found);
    if (found.length > 0 || !read.ok || !balance.ok) return;
    void send(statementBody(ids, {
      supplierId: supplier.supplier_id, statementDate, periodFrom, periodTo, closingBalanceMinor: balance.value,
      lines: read.lines, reason,
    }));
  }

  if (supplier === null) {
    return (
      <section>
        <a href="#payment_requests/statements">{t(lang, 'back')}</a>
        <h1>{t(lang, 'stm_new')}</h1>
        <p className="muted">{t(lang, 'stm_choose_supplier')}</p>
        <StatementSupplierFinder ctx={ctx} onPick={setSupplier} />
      </section>
    );
  }

  return (
    <section>
      <a href="#payment_requests/statements">{t(lang, 'back')}</a>
      <h1>{t(lang, 'stm_new')} · <bdi dir="ltr">{supplier.code}</bdi> — {localName(lang, supplier)}</h1>
      <p className="muted">{t(lang, 'stm_hint')}</p>
      {problems.length > 0 ? <Notice tone="error" text={problems[0]!} lines={problems.slice(1)} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {inDoubt && sent.current !== null
        ? <InDoubt lang={lang} busy={busy} onRetry={() => void send(sent.current!)} onStartOver={() => void startOver()} /> : null}
      <form className="form" onSubmit={submit}>
        <fieldset className="plain" disabled={inDoubt || busy}>
          <Field label={t(lang, 'stm_statement_date')}>
            <input type="date" dir="ltr" required value={statementDate} onChange={(e) => setStatementDate(e.target.value)} />
          </Field>
          <Field label={t(lang, 'stm_period_from')}>
            <input type="date" dir="ltr" required value={periodFrom} onChange={(e) => setPeriodFrom(e.target.value)} />
          </Field>
          <Field label={t(lang, 'stm_period_to')}>
            <input type="date" dir="ltr" required value={periodTo} onChange={(e) => setPeriodTo(e.target.value)} />
          </Field>
          <Field label={t(lang, 'stm_closing')} hint={t(lang, 'stm_closing_hint')}>
            <input dir="ltr" inputMode="decimal" maxLength={20} value={closing} onChange={(e) => setClosing(e.target.value)} />
          </Field>
          <Field label={t(lang, 'stm_lines')} hint={t(lang, 'stm_lines_hint')}>
            <textarea dir="ltr" required rows={12} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          {readLines.length > 0 ? (
            <p className="muted">
              {t(lang, 'stm_lines_read', { n: readLines.length, total: formatMinor(lang, linesTotal(readLines)) })}
            </p>
          ) : null}
          <Field label={t(lang, 'stm_source')} hint={t(lang, 'stm_source_hint')}>
            <input type="text" required maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <button type="submit" className="primary" disabled={busy}>{busy ? t(lang, 'saving') : t(lang, 'stm_record')}</button>
        </fieldset>
      </form>
    </section>
  );
}

// --- one statement, checked ----------------------------------------------------

/**
 * One statement checked against the ERP as it stands (0054's erp.get_supplier_statement()):
 * its totals beside the balance here, then every line, differences first.
 */
export function StatementPage({ ctx, supplierStatementId }: { ctx: Ctx; supplierStatementId: string }) {
  const { api, lang, onFailure } = ctx;
  const [statement, setStatement] = useState<SupplierStatement | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  useEffect(() => {
    let live = true;
    setStatement(null);
    void api.getSupplierStatement(supplierStatementId).then((answer) => {
      if (!live) return;
      if (answer.ok) setStatement(answer.value);
      else if (!onFailure(answer)) setFailure(answer);
    });
    return () => {
      live = false;
    };
  }, [api, onFailure, supplierStatementId]);

  if (statement === null) {
    return (
      <section>
        <a href="#payment_requests/statements">{t(lang, 'back')}</a>
        {failure ? <FailureNotice lang={lang} failure={failure} /> : <Loading lang={lang} />}
      </section>
    );
  }

  const cur = statement.currency;
  const counts = resultCounts(statement.lines);
  const difference = balanceDifference(statement);
  const allAgree = counts.agrees === statement.lines.length;
  return (
    <section>
      <a href="#payment_requests/statements">{t(lang, 'back')}</a>
      <header className="page-header">
        <h1>{t(lang, 'stm_title')} · <bdi dir="ltr">{statement.supplier_code}</bdi> — {supplierName(lang, statement)}</h1>
      </header>
      <p className="muted">{t(lang, 'stm_check_hint')}</p>
      <dl className="facts">
        <dt>{t(lang, 'stm_statement_date')}</dt><dd><bdi dir="ltr">{statement.statement_date}</bdi></dd>
        <dt>{t(lang, 'stm_period')}</dt><dd><bdi dir="ltr">{statement.period_from} – {statement.period_to}</bdi></dd>
        <dt>{t(lang, 'stm_total')}</dt><dd><bdi dir="ltr">{formatMinor(lang, statement.statement_total_minor, cur)}</bdi></dd>
        <dt>{t(lang, 'stm_closing')}</dt>
        <dd>{statement.closing_balance_minor === null ? <em>{t(lang, 'stm_not_printed')}</em>
          : <bdi dir="ltr">{formatMinor(lang, statement.closing_balance_minor, cur)}</bdi>}</dd>
        <dt title={t(lang, 'stm_erp_balance_hint')}>{t(lang, 'stm_erp_balance')}</dt>
        <dd><bdi dir="ltr">{formatMinor(lang, statement.erp_balance_minor, cur)}</bdi></dd>
        {difference !== null ? (
          <>
            <dt>{t(lang, 'stm_difference')}</dt>
            <dd>{difference === 0 ? <bdi dir="ltr">{formatMinor(lang, 0, cur)}</bdi>
              : <strong><bdi dir="ltr">{formatMinor(lang, difference, cur)}</bdi></strong>}</dd>
          </>
        ) : null}
        <dt>{t(lang, 'stm_source')}</dt><dd><bdi>{statement.reason}</bdi></dd>
        <dt>{t(lang, 'pay_raised')}</dt>
        <dd>{formatRiyadh(lang, statement.recorded_at)} · <span dir="ltr" title={statement.recorded_by}>{personLabel(ctx, statement.recorded_by)}</span></dd>
      </dl>

      {allAgree ? <Notice tone="ok" text={t(lang, 'stm_all_agree')} /> : (
        <p>{RESULTS.filter((r) => counts[r] > 0).map((r) => `${label(lang, `stm_result_${r}`)}: ${counts[r]}`).join(' · ')}</p>
      )}

      <table className="table">
        <thead>
          <tr>
            <th>#</th><th>{t(lang, 'stm_result')}</th>
            <th>{t(lang, 'stm_stated')}</th><th>{t(lang, 'si_invoice_date')}</th><th>{t(lang, 'pay_amount')}</th>
            <th>{t(lang, 'stm_here')}</th><th>{t(lang, 'si_total')}</th><th>{t(lang, 'pch_payable')}</th><th>{t(lang, 'stm_paid')}</th>
          </tr>
        </thead>
        <tbody>
          {differencesFirst(statement.lines).map((l, i) => (
            <tr key={`${l.line_no ?? 'x'}-${l.supplier_invoice_id ?? i}`}>
              <td>{l.line_no ?? '—'}</td>
              <td>{l.result === 'agrees' ? label(lang, 'stm_result_agrees') : <strong>{label(lang, `stm_result_${l.result}`)}</strong>}</td>
              <td>{l.stated_number === null ? '—' : <bdi dir="ltr">{l.stated_number}</bdi>}</td>
              <td><bdi dir="ltr">{l.stated_date ?? l.invoice_date ?? ''}</bdi></td>
              <td>{l.stated_amount_minor === null ? '—' : <bdi dir="ltr">{formatMinor(lang, l.stated_amount_minor, cur)}</bdi>}</td>
              <td>
                {l.supplier_invoice_id === null ? '—' : (
                  <a href={`#supplier_invoices/${l.supplier_invoice_id}`} dir="ltr">{l.invoice_number}</a>
                )}
                {l.invoice_state !== null ? <> · {label(lang, `si_state_${l.invoice_state}`)}</> : null}
              </td>
              <td>{l.invoice_total_minor === null ? '—' : <bdi dir="ltr">{formatMinor(lang, l.invoice_total_minor, cur)}</bdi>}</td>
              <td>{l.payable_minor === null ? '—' : <bdi dir="ltr">{formatMinor(lang, l.payable_minor, cur)}</bdi>}</td>
              <td>{l.paid_minor === null ? '—' : <bdi dir="ltr">{formatMinor(lang, l.paid_minor, cur)}</bdi>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
