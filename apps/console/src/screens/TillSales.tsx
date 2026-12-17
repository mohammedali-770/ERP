import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import type {
  Failure, ImportTillSalesInput, Item, TillBranchRow, TillImportRow, TillImportSummary, TillMappingRow, TillProductPage,
  TillProductRow, TillProductSalesRow, TillUsageRow,
} from '../api.ts';
import {
  formatTotal, lastDay, MAX_PERIOD_DAYS, monthOf, monthPeriod, rangePeriod, shiftMonth, type Period, type PeriodProblem,
} from '../branch-order-reports.ts';
import type { Ctx } from '../context.ts';
import { decodeCsv, parseCsv, type CsvRecord } from '../csv.ts';
import { formatFactor, shortId } from '../format.ts';
import { formIds } from '../ids.ts';
import { label, localName, t, type Key, type Lang } from '../i18n.ts';
import { isUnanswered, unitName, writeOutcome } from '../items.ts';
import { formatQuantity, isNegative } from '../stock.ts';
import {
  bodyOf, branchLabels, clearMappingBody, columnProblems, DAY_FORMATS, DEFAULT_VAT_BP, guessColumns, guessDayFormat, holdsMapping,
  importBody, mappingInForce, mappingLines, MAPPING_KINDS, matchBranch, MAX_MAPPING_LINES, MAX_TILL_FILE_BYTES, MAX_TILL_NOTE,
  MAX_TILL_ROWS, prepareTillImport, riyadhToday, ROLES, setMappingBody, sumMinor, tillBranchesCsv, tillProductsCsv,
  tillReportFileName, tillUsageCsv, unmappedShare, vatBasisPoints,
  type BranchChoice, type BranchLabel, type Columns, type DayFormat, type MappingProblem, type Role, type TillProblem,
} from '../till-sales.ts';
import { formatMinor, formatRiyadh } from '../transfer-prices.ts';
import type { Done, PageHooks } from '../write.ts';
import { download, FailureNotice, Field, InDoubt, Loading, Notice, ReasonField } from './ui.tsx';
import { useWrite } from './useWrite.tsx';

type Banner = { tone: 'ok' | 'info'; text: string } | null;
type Mode = 'month' | 'range';

const PERIOD_PROBLEM: Readonly<Record<PeriodProblem, Key>> = {
  month: 'bor_problem_month',
  first: 'bor_problem_first',
  last: 'bor_problem_last',
  order: 'bor_problem_order',
  too_long: 'bor_problem_too_long',
};

const ROLE_KEY: Readonly<Record<Role, Key>> = {
  day: 'ts_col_day', branch: 'ts_col_branch', code: 'ts_col_code', name: 'ts_col_name', quantity: 'ts_col_quantity', amount: 'ts_col_amount',
};

const FORMAT_KEY: Readonly<Record<DayFormat, Key>> = { ymd: 'ts_format_ymd', dmy: 'ts_format_dmy', mdy: 'ts_format_mdy' };

const MAPPING_PROBLEM: Readonly<Record<MappingProblem, Key>> = {
  none: 'ts_map_no_lines', too_many: 'ts_map_too_many', pack: 'stock_line_pack', quantity: 'ts_map_quantity', item_twice: 'ts_map_item_twice',
};

function problemText(lang: Lang, p: TillProblem): string {
  switch (p.kind) {
    case 'empty': return t(lang, 'ts_problem_empty');
    case 'too_many': return t(lang, 'ts_problem_too_many', { rows: p.rows, n: MAX_TILL_ROWS });
    case 'columns': return t(lang, 'ts_problem_columns');
    case 'undecided': return p.label === '' ? t(lang, 'ts_problem_blank_label') : t(lang, 'ts_problem_undecided', { label: p.label });
    case 'nothing_left': return t(lang, 'ts_problem_nothing_left');
    case 'quote': return t(lang, 'ts_problem_quote', { line: p.line });
    case 'width': return t(lang, 'ts_problem_width', { line: p.line });
    case 'day': return t(lang, 'ts_problem_day', { line: p.line, value: p.value });
    case 'code': return t(lang, 'ts_problem_code', { line: p.line });
    case 'quantity': return t(lang, 'ts_problem_quantity', { line: p.line, value: p.value });
    case 'amount': return t(lang, 'ts_problem_amount', { line: p.line, value: p.value });
  }
}

/** Who recorded something: the person's own name, or a short id for anyone else (as on every history). */
function personLabel(ctx: Ctx, id: string): string {
  const { lang, data } = ctx;
  return id === data.person.person_id
    ? (localName(lang, { name_en: data.person.full_name_en, name_ar: data.person.full_name_ar }) || shortId(id))
    : shortId(id);
}

const branchName = (lang: Lang, r: { branch_name_en: string; branch_name_ar: string }) =>
  localName(lang, { name_en: r.branch_name_en, name_ar: r.branch_name_ar });

/** A VAT rate in basis points, as percent: 1500 is 15%, 1550 is 15.5%. */
function percent(bp: number): string {
  const whole = Math.floor(bp / 100);
  const part = String(bp % 100).padStart(2, '0').replace(/0+$/, '');
  return part === '' ? `${whole}%` : `${whole}.${part}%`;
}

/** The tabs every till-sales page shows, the import and the products only to those who act there. */
export function Tabs({ ctx, current }: { ctx: Ctx; current: 'report' | 'import' | 'products' | 'lazywait' }) {
  const { lang } = ctx;
  const tab = (id: 'report' | 'import' | 'products' | 'lazywait', href: string, key: Key) =>
    current === id ? <strong>{t(lang, key)}</strong> : <a href={href}>{t(lang, key)}</a>;
  return (
    <p className="actions">
      {tab('report', '#till_sales', 'ts_tab_report')}
      {tab('import', '#till_sales/import', 'ts_tab_import')}
      {tab('products', '#till_sales/products', 'ts_tab_products')}
      {tab('lazywait', '#till_sales/lazywait', 'ts_tab_lazywait')}
    </p>
  );
}

// --- the report -----------------------------------------------------------------

/**
 * What the tills sold, per branch over a month or chosen days, without VAT; and for one
 * branch, by product and as the items its sales should have used beside what it received
 * (ADR-0039 S7: quantities now, money later). Read organisation-wide only.
 */
export function TillSalesReport({ ctx }: { ctx: Ctx }) {
  const { api, lang, data } = ctx;
  const [mode, setMode] = useState<Mode>('month');
  // "This month" is Riyadh's, read once when the page opens; never the edge's clock.
  const [month, setMonth] = useState(() => monthOf(new Date()));
  const initial = monthPeriod(month);
  const [first, setFirst] = useState(initial.ok ? initial.period.from : '');
  const [last, setLast] = useState(initial.ok ? lastDay(initial.period) : '');
  const [period, setPeriod] = useState<Period | null>(initial.ok ? initial.period : null);
  const [problem, setProblem] = useState<PeriodProblem | null>(null);
  const [branchId, setBranchId] = useState('');
  const [branches, setBranches] = useState<readonly TillBranchRow[] | null>(null);
  const [products, setProducts] = useState<readonly TillProductSalesRow[] | null>(null);
  const [usage, setUsage] = useState<readonly TillUsageRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const branchSeq = useRef(0);
  const detailSeq = useRef(0);
  const readsUsage = ctx.tillSales.readsUsage;

  useEffect(() => {
    const mine = ++branchSeq.current;
    setBranches(null);
    setFailure(null);
    if (period === null) return;
    void api.tillSalesByBranch(period).then((answer) => {
      if (mine !== branchSeq.current) return;
      if (answer.ok) setBranches(answer.value);
      else if (!ctx.onFailure(answer)) setFailure(answer);
    });
    return () => {
      branchSeq.current++;
    };
  }, [api, period]);

  useEffect(() => {
    const mine = ++detailSeq.current;
    setProducts(null);
    setUsage(null);
    if (period === null || branchId === '') return;
    void api.tillSalesByProduct(branchId, period).then((p) => {
      if (mine !== detailSeq.current) return;
      if (p.ok) setProducts(p.value);
      else if (!ctx.onFailure(p)) setFailure(p);
    });
    // Usage asks for items and branch order reports too: not asked of one who holds neither.
    if (readsUsage) {
      void api.tillSalesUsage(branchId, period).then((u) => {
        if (mine !== detailSeq.current) return;
        if (u.ok) setUsage(u.value);
        else if (!ctx.onFailure(u)) setFailure(u);
      });
    }
    return () => {
      detailSeq.current++;
    };
  }, [api, period, branchId, readsUsage]);

  function chooseMonth(next: string) {
    setMonth(next);
    const p = monthPeriod(next);
    setProblem(p.ok ? null : p.problem);
    if (p.ok) setPeriod(p.period);
  }

  function chooseMode(next: Mode) {
    setMode(next);
    setProblem(null);
    if (next === 'month') chooseMonth(month);
  }

  function showRange(e: FormEvent) {
    e.preventDefault();
    const p = rangePeriod(first, last);
    setProblem(p.ok ? null : p.problem);
    if (p.ok) setPeriod(p.period);
  }

  const currency = branches?.[0]?.currency ?? 'SAR';
  const total = branches === null ? 0n : sumMinor(branches);
  const unmapped = branches === null ? 0n : unmappedShare(branches);
  const chosen = branches?.find((b) => b.branch_id === branchId) ?? null;
  const unit = (key: string) => unitName(lang, data.units, key);

  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'till_sales')}</h1></header>
      <Tabs ctx={ctx} current="report" />
      <p className="muted">{t(lang, 'ts_report_hint')}</p>

      <div className="filters">
        <select aria-label={t(lang, 'bor_period_month')} value={mode} onChange={(e) => chooseMode(e.target.value as Mode)}>
          <option value="month">{t(lang, 'bor_period_month')}</option>
          <option value="range">{t(lang, 'bor_period_range')}</option>
        </select>
      </div>
      {mode === 'month' ? (
        <div className="filters">
          <button type="button" onClick={() => chooseMonth(shiftMonth(month, -1))} disabled={problem === 'month'}>{t(lang, 'bor_prev_month')}</button>
          <input type="month" aria-label={t(lang, 'bor_month')} value={month} onChange={(e) => chooseMonth(e.target.value)} dir="ltr" />
          <button type="button" onClick={() => chooseMonth(shiftMonth(month, 1))} disabled={problem === 'month'}>{t(lang, 'bor_next_month')}</button>
        </div>
      ) : (
        <form className="filters" onSubmit={showRange}>
          <input type="date" aria-label={t(lang, 'bor_first_day')} title={t(lang, 'bor_first_day')} value={first}
            onChange={(e) => setFirst(e.target.value)} dir="ltr" />
          <input type="date" aria-label={t(lang, 'bor_last_day')} title={t(lang, 'bor_last_day')} value={last}
            onChange={(e) => setLast(e.target.value)} dir="ltr" />
          <button type="submit" className="primary">{t(lang, 'bor_show')}</button>
        </form>
      )}
      {problem !== null ? <Notice tone="error" text={t(lang, PERIOD_PROBLEM[problem], { n: MAX_PERIOD_DAYS })} /> : null}
      {period !== null ? <p className="muted">{t(lang, 'bor_period_shown', { from: period.from, last: lastDay(period) })}</p> : null}

      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {branches === null && failure === null && period !== null ? <Loading lang={lang} /> : null}
      {branches !== null && branches.length === 0 ? <p className="muted">{t(lang, 'ts_none')}</p> : null}
      {unmapped > 0n ? <Notice tone="info" text={t(lang, 'ts_unmapped_warning', { amount: formatTotal(lang, unmapped, currency) })} /> : null}

      {branches !== null && branches.length > 0 && period !== null ? (
        <div className="filters">
          <button type="button" onClick={() => download(tillReportFileName('branches', period), tillBranchesCsv(lang, branches))}>
            {t(lang, 'bor_download')}
          </button>
        </div>
      ) : null}
      {branches !== null && branches.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'bor_branch')}</th><th>{t(lang, 'ts_days')}</th><th>{t(lang, 'ts_sales_net')}</th>
              <th>{t(lang, 'ts_unmapped_sales')}</th><th />
            </tr>
          </thead>
          <tbody>
            {branches.map((b) => (
              <tr key={b.branch_id} className={b.branch_id === branchId ? 'selected' : undefined}>
                <td><bdi dir="ltr">{b.branch_code}</bdi> — {branchName(lang, b)}</td>
                <td>{b.day_count}</td>
                <td><bdi dir="ltr">{formatMinor(lang, b.amount_minor, b.currency)}</bdi></td>
                <td>{b.unmapped_amount_minor === 0 ? '—' : <bdi dir="ltr">{formatMinor(lang, b.unmapped_amount_minor, b.currency)}</bdi>}</td>
                <td>
                  <button type="button" className="small" aria-pressed={b.branch_id === branchId}
                    onClick={() => setBranchId(b.branch_id === branchId ? '' : b.branch_id)}>
                    {t(lang, b.branch_id === branchId ? 'ts_hide_branch' : 'ts_open_branch')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th>{t(lang, 'ts_total')}</th><td />
              <td><bdi dir="ltr">{formatTotal(lang, total, currency)}</bdi></td>
              <td>{unmapped === 0n ? '—' : <bdi dir="ltr">{formatTotal(lang, unmapped, currency)}</bdi>}</td><td />
            </tr>
          </tfoot>
        </table>
      ) : null}

      {chosen !== null ? (
        <>
          <h2><bdi dir="ltr">{chosen.branch_code}</bdi> — {branchName(lang, chosen)}</h2>
          <h3>{t(lang, 'ts_by_product')}</h3>
          {products === null ? <Loading lang={lang} /> : products.length === 0 ? <p className="muted">{t(lang, 'ts_none')}</p> : (
            <>
            {period !== null ? (
              <div className="filters">
                <button type="button" onClick={() => download(tillReportFileName('products', period, chosen.branch_code), tillProductsCsv(lang, products))}>
                  {t(lang, 'bor_download')}
                </button>
              </div>
            ) : null}
            <table className="table">
              <thead>
                <tr>
                  <th>{t(lang, 'ts_col_code')}</th><th>{t(lang, 'ts_col_name')}</th><th>{t(lang, 'quantity')}</th>
                  <th>{t(lang, 'ts_sales_net')}</th><th>{t(lang, 'ts_unmapped_quantity')}</th>
                </tr>
              </thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.till_product_id}>
                    <td><bdi dir="ltr">{p.code}</bdi></td>
                    <td><bdi>{p.name}</bdi></td>
                    <td><bdi dir="ltr">{formatQuantity(p.quantity)}</bdi></td>
                    <td><bdi dir="ltr">{formatMinor(lang, p.amount_minor, p.currency)}</bdi></td>
                    <td>{p.unmapped_quantity === '0' ? '—' : <bdi dir="ltr">{formatQuantity(p.unmapped_quantity)}</bdi>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </>
          )}
          <h3>{t(lang, 'ts_usage')}</h3>
          <p className="muted">{t(lang, ctx.tillSales.readsUsage ? 'ts_usage_hint' : 'ts_usage_not_held')}</p>
          {!ctx.tillSales.readsUsage ? null : usage === null ? <Loading lang={lang} /> : usage.length === 0 ? <p className="muted">{t(lang, 'ts_usage_none')}</p> : (
            <>
            {period !== null ? (
              <div className="filters">
                <button type="button" onClick={() => download(tillReportFileName('usage', period, chosen.branch_code), tillUsageCsv(lang, unit, usage))}>
                  {t(lang, 'bor_download')}
                </button>
              </div>
            ) : null}
            <table className="table">
              <thead>
                <tr>
                  <th>{t(lang, 'item_code')}</th><th>{t(lang, 'ts_expected')}</th><th>{t(lang, 'ts_received')}</th>
                  <th>{t(lang, 'ts_difference')}</th>
                </tr>
              </thead>
              <tbody>
                {usage.map((u) => (
                  <tr key={u.item_id}>
                    <td><bdi dir="ltr">{u.code}</bdi> — {localName(lang, u)}</td>
                    <td><bdi dir="ltr">{formatQuantity(u.expected_base_quantity)}</bdi> {unit(u.base_unit_key)}</td>
                    <td><bdi dir="ltr">{formatQuantity(u.received_base_quantity)}</bdi> {unit(u.base_unit_key)}</td>
                    <td className={isNegative(u.difference_base_quantity) ? 'negative' : undefined}>
                      <bdi dir="ltr">{formatQuantity(u.difference_base_quantity)}</bdi> {unit(u.base_unit_key)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </>
          )}
        </>
      ) : null}
    </section>
  );
}

// --- the import -----------------------------------------------------------------

/**
 * A till file, uploaded (S1): the person says which column is which, how its days are
 * written and whether its amounts include VAT, and matches every branch the file names or
 * leaves it out on purpose (S6). The file is checked for shape here and judged by 0031,
 * which saves all of it or none and names each failing line. A day imported again replaces
 * the one before, and the one before is kept (S3).
 */
export function TillSalesImport({ ctx }: { ctx: Ctx }) {
  const { api, lang, data } = ctx;
  const [records, setRecords] = useState<readonly CsvRecord[] | null>(null);
  const [columns, setColumns] = useState<Columns | null>(null);
  const [format, setFormat] = useState<DayFormat>('dmy');
  const [choices, setChoices] = useState<ReadonlyMap<string, BranchChoice>>(new Map());
  const [vatIncluded, setVatIncluded] = useState(true);
  const [vatRate, setVatRate] = useState(String(DEFAULT_VAT_BP / 100));
  const [note, setNote] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileProblem, setFileProblem] = useState<Key | null>(null);
  const [problems, setProblems] = useState<readonly TillProblem[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [done, setDone] = useState<TillImportSummary | null>(null);
  /** The file was saved by an earlier sending of this same request (0031's retry key). */
  const [already, setAlready] = useState(false);
  /** An earlier attempt went unanswered, and may have saved the file. */
  const [doubted, setDoubted] = useState(false);
  /** The last attempt got no answer: until one comes, Upload sends exactly it again. */
  const [unanswered, setUnanswered] = useState(false);
  const sent = useRef<ImportTillSalesInput | null>(null);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  // Each file chosen takes a number, and only the newest may set the records (as ItemImport).
  const choice = useRef(0);
  const [reload, setReload] = useState(0);

  const branches = data.facilities.filter((f) => f.facility_type === 'branch');

  function reset() {
    setRecords(null);
    setColumns(null);
    setChoices(new Map());
    setProblems([]);
    setFileProblem(null);
    setFailure(null);
    setDone(null);
    setAlready(false);
    setDoubted(false);
    sent.current = null;
  }

  async function choose(e: ChangeEvent<HTMLInputElement>) {
    reset();
    const mine = ++choice.current;
    const file = e.target.files?.[0];
    // Cleared once read, so the same file chosen again is read again (as ItemImport).
    e.target.value = '';
    if (file === undefined) return;
    setFileName(file.name);
    if (file.size > MAX_TILL_FILE_BYTES) {
      setFileProblem('ts_file_too_big');
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (mine !== choice.current) return;
    const decoded = decodeCsv(bytes);
    if (!decoded.ok) {
      setFileProblem('import_not_utf8');
      return;
    }
    const parsed = parseCsv(decoded.text);
    if (parsed.length < 2) {
      setFileProblem('ts_problem_empty');
      return;
    }
    const guessed = guessColumns(parsed[0]!.fields);
    setRecords(parsed);
    setColumns(guessed);
    // A fresh id with every file: one in doubt stays with the file it was sent for.
    setIds(formIds(['decision_id'] as const));
    if (guessed.day !== null) setFormat(guessDayFormat(bodyOf(parsed).slice(0, 50).map((r) => r.fields[guessed.day!] ?? '')));
    if (guessed.branch !== null) setChoices(matchAll(bodyOf(parsed), guessed.branch));
  }

  function matchAll(body: readonly CsvRecord[], column: number): Map<string, BranchChoice> {
    return new Map(branchLabels(body, column).map((l) => [l.label, matchBranch(l.label, branches)]));
  }

  function setColumn(role: Role, value: string) {
    if (columns === null || records === null) return;
    const next = { ...columns, [role]: value === '' ? null : Number(value) };
    setColumns(next);
    setProblems([]);
    if (role === 'branch') setChoices(next.branch === null ? new Map() : matchAll(bodyOf(records), next.branch));
  }

  function decide(labelText: string, value: string) {
    setProblems([]);
    setChoices((c) => new Map(c).set(labelText, value === '' ? { kind: 'undecided' } : value === '-' ? { kind: 'left_out' } : { kind: 'branch', branchId: value }));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    let body: ImportTillSalesInput;
    if (unanswered && sent.current !== null) {
      body = sent.current;
    } else {
      if (records === null || columns === null || fileName === null) return;
      const vatBp = vatIncluded ? vatBasisPoints(vatRate) : 0;
      if (vatBp === null) {
        setFileProblem('ts_bad_vat');
        return;
      }
      setFileProblem(null);
      const prepared = prepareTillImport(records, columns, format, choices);
      if (!prepared.ok) {
        setProblems(prepared.problems);
        return;
      }
      setProblems([]);
      body = importBody(ids, { fileName, vatBp, prepared: prepared.value, note });
    }
    sent.current = body;
    setBusy(true);
    setFailure(null);
    const answer = await api.importTillSales(body);
    setUnanswered(isUnanswered(answer));
    if (!isUnanswered(answer)) sent.current = null;
    setBusy(false);
    if (answer.ok) {
      setDone(answer.value);
      setRecords(null);
      setColumns(null);
      setNote('');
      setReload((n) => n + 1);
      return;
    }
    if (writeOutcome(answer) === 'already') {
      setAlready(true);
      setRecords(null);
      setColumns(null);
      setReload((n) => n + 1);
      return;
    }
    if (isUnanswered(answer)) setDoubted(true);
    if (!ctx.onFailure(answer)) setFailure(answer);
  }

  if (!ctx.tillSales.imports) {
    return (
      <section>
        <header className="page-header"><h1>{t(lang, 'till_sales')}</h1></header>
        <Tabs ctx={ctx} current="import" />
        <Notice tone="info" text={t(lang, 'ts_read_only')} />
        <RecentImports ctx={ctx} reload={reload} />
      </section>
    );
  }

  const header = records?.[0]?.fields ?? [];
  const body = records === null ? [] : bodyOf(records);
  const labels: BranchLabel[] = records !== null && columns?.branch != null ? branchLabels(body, columns.branch) : [];
  const { missing, twice } = columns === null ? { missing: [], twice: false } : columnProblems(columns);
  const locked = busy || unanswered;
  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'till_sales')}</h1></header>
      <Tabs ctx={ctx} current="import" />
      <p className="muted">{t(lang, 'ts_import_hint')}</p>
      {done ? <Notice tone="ok" text={t(lang, 'ts_import_done', { ...done })} /> : null}
      {done && doubted ? <Notice tone="info" text={t(lang, 'import_after_doubt')} /> : null}
      {already ? <Notice tone="ok" text={t(lang, 'ts_import_already')} /> : null}
      {fileProblem !== null ? <Notice tone="error" text={t(lang, fileProblem, { n: MAX_TILL_ROWS })} /> : null}
      {problems.length > 0 ? (
        <div className="notice notice-error" role="alert">
          <ul>{problems.map((p, i) => <li key={i}>{problemText(lang, p)}</li>)}</ul>
        </div>
      ) : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {unanswered ? <Notice tone="info" text={t(lang, 'ts_import_unanswered')} /> : null}
      <form className="form" onSubmit={(e) => void submit(e)}>
        <Field label={t(lang, 'import_choose')}>
          {/* Not while an upload is unanswered: a new file mints a new id, and would be refused
              as a second import of the days the first may have saved. */}
          <input type="file" accept=".csv,text/csv" disabled={locked} onChange={(e) => void choose(e)} />
        </Field>
        {fileName !== null ? <p dir="auto">{t(lang, 'import_file', { name: fileName })}</p> : null}
        {records !== null ? <p>{t(lang, 'import_rows', { n: body.length })}</p> : null}

        <fieldset className="plain" disabled={locked}>
          {records !== null && columns !== null ? (
            <>
              <h2>{t(lang, 'ts_columns')}</h2>
              <p className="muted">{t(lang, 'ts_columns_hint')}</p>
              {ROLES.map((role) => (
                <Field key={role} label={t(lang, ROLE_KEY[role])}>
                  <select value={columns[role] === null ? '' : String(columns[role])} onChange={(e) => setColumn(role, e.target.value)}>
                    <option value="">{role === 'name' ? t(lang, 'ts_col_none') : '—'}</option>
                    {header.map((h, i) => <option key={i} value={String(i)}>{h.trim() === '' ? `#${i + 1}` : h}</option>)}
                  </select>
                </Field>
              ))}
              {missing.length > 0 ? <Notice tone="info" text={t(lang, 'ts_columns_missing', { columns: missing.map((r) => t(lang, ROLE_KEY[r])).join(', ') })} /> : null}
              {twice ? <Notice tone="error" text={t(lang, 'ts_columns_twice')} /> : null}

              <Field label={t(lang, 'ts_day_format')} {...(columns.day !== null && body[0] !== undefined
                ? { hint: t(lang, 'ts_day_format_hint', { value: body[0].fields[columns.day] ?? '' }) } : {})}>
                <select value={format} onChange={(e) => setFormat(e.target.value as DayFormat)}>
                  {DAY_FORMATS.map((f) => <option key={f} value={f}>{t(lang, FORMAT_KEY[f])}</option>)}
                </select>
              </Field>

              <div className="field">
                <label className="check">
                  <input type="checkbox" checked={vatIncluded} onChange={(e) => setVatIncluded(e.target.checked)} />
                  {t(lang, 'ts_vat_included')}
                </label>
              </div>
              {vatIncluded ? (
                <Field label={t(lang, 'ts_vat_rate')} hint={t(lang, 'ts_vat_rate_hint')}>
                  <input dir="ltr" inputMode="decimal" required maxLength={6} value={vatRate} onChange={(e) => setVatRate(e.target.value)} />
                </Field>
              ) : null}

              {labels.length > 0 ? (
                <>
                  <h2>{t(lang, 'ts_branches')}</h2>
                  <p className="muted">{t(lang, 'ts_branches_hint')}</p>
                  <table className="table">
                    <thead>
                      <tr><th>{t(lang, 'ts_file_label')}</th><th>{t(lang, 'ts_rows')}</th><th>{t(lang, 'bor_branch')}</th></tr>
                    </thead>
                    <tbody>
                      {labels.map((l) => {
                        const c = choices.get(l.label) ?? { kind: 'undecided' };
                        const value = c.kind === 'branch' ? c.branchId : c.kind === 'left_out' ? '-' : '';
                        return (
                          <tr key={l.label}>
                            <td><bdi>{l.label === '' ? t(lang, 'ts_blank_label') : l.label}</bdi></td>
                            <td>{l.rows}</td>
                            <td>
                              <select aria-label={t(lang, 'bor_branch')} value={value} onChange={(e) => decide(l.label, e.target.value)}>
                                <option value="">{t(lang, 'ts_choose_branch')}</option>
                                {l.label === '' ? null : <option value="-">{t(lang, 'ts_leave_out')}</option>}
                                {branches.map((b) => <option key={b.facility_id} value={b.facility_id}>{b.code} — {localName(lang, b)}</option>)}
                              </select>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </>
              ) : null}

              <Field label={t(lang, 'ts_note')} hint={t(lang, 'ts_note_hint')}>
                <textarea maxLength={MAX_TILL_NOTE} value={note} onChange={(e) => setNote(e.target.value)} />
              </Field>
            </>
          ) : null}
        </fieldset>
        <button type="submit" className="primary" disabled={busy || (records === null && !unanswered)}>
          {busy ? t(lang, 'saving') : t(lang, 'import_submit')}
        </button>
      </form>
      <RecentImports ctx={ctx} reload={reload} />
    </section>
  );
}

/** The imports so far, newest first, 20 at a time: what each file held, and how many of its days still stand. */
function RecentImports({ ctx, reload }: { ctx: Ctx; reload: number }) {
  const { api, lang } = ctx;
  const [rows, setRows] = useState<readonly TillImportRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const seq = useRef(0);

  const load = useCallback(async (before: string | null) => {
    const mine = ++seq.current;
    const answer = await api.tillSalesImports(before);
    if (mine !== seq.current) return;
    if (answer.ok) {
      setRows((r) => (before === null || r === null ? answer.value.imports : [...r, ...answer.value.imports]));
      setNext(answer.value.next_before);
      setFailure(null);
    } else if (!ctx.onFailure(answer)) {
      setFailure(answer);
    }
  }, [api]);

  useEffect(() => {
    setRows(null);
    void load(null);
    return () => {
      seq.current++;
    };
  }, [load, reload]);

  return (
    <>
      <h2>{t(lang, 'ts_recent')}</h2>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null && failure === null ? <Loading lang={lang} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, 'ts_no_imports')}</p> : null}
      {rows !== null && rows.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'ts_file')}</th><th>{t(lang, 'ts_days')}</th><th>{t(lang, 'ts_rows')}</th>
              <th>{t(lang, 'ts_sales_net')}</th><th>{t(lang, 'ts_vat')}</th><th>{t(lang, 'ts_left_out')}</th><th>{t(lang, 'ts_imported')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.decision_id} className={r.standing_day_count === 0 ? 'retired' : undefined}>
                <td><bdi>{r.file_name}</bdi>{r.note !== null ? <div className="muted"><bdi>{r.note}</bdi></div> : null}</td>
                <td>
                  <bdi dir="ltr">{r.first_day === r.last_day ? r.first_day : `${r.first_day} – ${r.last_day}`}</bdi>
                  <div className="muted">{t(lang, 'ts_days_standing', { standing: r.standing_day_count, days: r.day_count })}</div>
                </td>
                <td>{r.row_count}</td>
                <td><bdi dir="ltr">{formatMinor(lang, r.amount_minor, r.currency)}</bdi></td>
                <td>{r.amounts_vat_bp === 0 ? t(lang, 'ts_vat_none') : t(lang, 'ts_vat_removed', { rate: percent(r.amounts_vat_bp) })}</td>
                <td>
                  {r.left_out.length === 0 ? '—' : r.left_out.map((l) => (
                    <div key={l.label}><bdi>{l.label === '' ? t(lang, 'ts_blank_label') : l.label}</bdi> ({l.rows})</div>
                  ))}
                </td>
                <td>{formatRiyadh(lang, r.decided_at)}<div className="muted">{personLabel(ctx, r.actor_id)}</div></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {next !== null ? <button type="button" onClick={() => void load(next)}>{t(lang, 'more')}</button> : null}
    </>
  );
}

// --- products and their mappings -------------------------------------------------

/**
 * Every product the tills have sold, unmapped first by default; one opened shows its mapping
 * history, and to the accountant the forms that set or clear a mapping from a sale day (S5).
 */
export function TillProducts({ ctx }: { ctx: Ctx }) {
  const { api, lang } = ctx;
  const [unmappedOnly, setUnmappedOnly] = useState(true);
  const [rows, setRows] = useState<readonly TillProductRow[] | null>(null);
  const [next, setNext] = useState<TillProductPage['next']>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [open, setOpen] = useState<TillProductRow | null>(null);
  const seq = useRef(0);

  const load = useCallback(async (after: TillProductPage['next']) => {
    const mine = ++seq.current;
    const answer = await api.tillProducts({ on: null, unmappedOnly, after });
    if (mine !== seq.current) return;
    if (answer.ok) {
      setRows((r) => (after === null || r === null ? answer.value.products : [...r, ...answer.value.products]));
      setNext(answer.value.next);
      setFailure(null);
    } else if (!ctx.onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, unmappedOnly]);

  useEffect(() => {
    setRows(null);
    void load(null);
    return () => {
      seq.current++;
    };
  }, [load]);

  if (open !== null) {
    return (
      <section>
        <ProductMappings ctx={ctx} product={open} onBack={() => { setOpen(null); void load(null); }} />
      </section>
    );
  }
  return (
    <section>
      <header className="page-header"><h1>{t(lang, 'till_sales')}</h1></header>
      <Tabs ctx={ctx} current="products" />
      <p className="muted">{t(lang, 'ts_products_hint')}</p>
      <div className="filters">
        <label className="check">
          <input type="checkbox" checked={unmappedOnly} onChange={(e) => setUnmappedOnly(e.target.checked)} />
          {t(lang, 'ts_unmapped_only')}
        </label>
      </div>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {rows === null && failure === null ? <Loading lang={lang} /> : null}
      {rows !== null && rows.length === 0 ? <p className="muted">{t(lang, unmappedOnly ? 'ts_all_mapped' : 'ts_no_products')}</p> : null}
      {rows !== null && rows.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>{t(lang, 'ts_col_code')}</th><th>{t(lang, 'ts_col_name')}</th><th>{t(lang, 'ts_col_menu_price')}</th>
              <th>{t(lang, 'ts_mapping')}</th><th />
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.till_product_id}>
                <td><bdi dir="ltr">{p.code}</bdi></td>
                <td><bdi>{p.name}</bdi></td>
                <td>{p.menu_price_minor === null ? '—' : <bdi dir="ltr">{formatMinor(lang, p.menu_price_minor)}</bdi>}</td>
                <td>
                  {p.mapping_decision_id === null ? <em>{t(lang, 'ts_not_mapped')}</em>
                    : t(lang, 'ts_mapped_from', { day: p.mapping_effective_from ?? '', n: p.mapping_line_count ?? 0 })}
                </td>
                <td>
                  {ctx.tillSales.readsMappings
                    ? <button type="button" className="small" onClick={() => setOpen(p)}>{t(lang, 'ts_open_product')}</button> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {next !== null ? <button type="button" onClick={() => void load(next)}>{t(lang, 'more')}</button> : null}
    </section>
  );
}

/** One product: its mapping decisions, newest day first, and the forms that make the next. */
function ProductMappings({ ctx, product, onBack }: { ctx: Ctx; product: TillProductRow; onBack: () => void }) {
  const { api, lang, data, onFailure } = ctx;
  const [rows, setRows] = useState<readonly TillMappingRow[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const [held, setHeld] = useState(0);
  const seq = useRef(0);
  const productId = product.till_product_id;

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const answer = await api.tillProductMappings(productId);
    if (mine !== seq.current) return;
    if (answer.ok) {
      setRows(answer.value);
      setFailure(null);
    } else if (!onFailure(answer)) {
      setFailure(answer);
    }
  }, [api, onFailure, productId]);

  useEffect(() => {
    setRows(null);
    setBanner(null);
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  const onDone: Done = (outcome) => {
    setBanner(outcome === 'checked' ? null : outcome === 'already' ? { tone: 'info', text: t(lang, 'ts_already_recorded') }
      : outcome === 'saved' ? { tone: 'ok', text: t(lang, 'saved') } : { tone: 'info', text: t(lang, 'ts_mapping_moved') });
    void load();
  };
  const page: PageHooks = {
    started: () => setBanner(null),
    doubt: (on) => setHeld((n) => n + (on ? 1 : -1)),
    held: held > 0,
  };

  const unit = (key: string) => unitName(lang, data.units, key);
  const inForce = rows === null ? null : mappingInForce(rows);
  // Back closes this panel without a change of hash, so it asks the leave guard itself, and
  // waits while a write is out or in doubt: unmounting the form would drop its retry.
  return (
    <>
      <button type="button" className="link" disabled={held > 0} onClick={() => { if (ctx.mayLeave()) onBack(); }}>{t(lang, 'back')}</button>
      <header className="page-header">
        <h1><bdi dir="ltr">{product.code}</bdi> — <bdi>{product.name}</bdi></h1>
      </header>
      {banner ? <Notice tone={banner.tone} text={banner.text} /> : null}
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      <p className="muted">{t(lang, 'ts_mapping_hint')}</p>
      {rows === null ? (failure === null ? <Loading lang={lang} /> : null) : (
        <>
          {ctx.tillSales.maps ? (
            <>
              <SetMapping key={inForce?.decision_id ?? 'none'} ctx={ctx} product={product} from={inForce} page={page} onDone={onDone} />
              {rows.some((r) => r.kind === 'mapping_set') ? <ClearMapping ctx={ctx} product={product} page={page} onDone={onDone} /> : null}
            </>
          ) : null}
          <h2>{t(lang, 'ts_mapping_history')}</h2>
          {rows.length === 0 ? <p className="muted">{t(lang, 'ts_never_mapped')}</p> : rows.map((r) => (
            <article key={r.decision_id} className={r.in_force_today ? 'card' : 'card retired'}>
              <h3>
                {t(lang, 'ts_from_day', { day: r.effective_from })} · {r.kind === 'mapping_cleared' ? <em>{t(lang, 'ts_cleared')}</em> : t(lang, 'ts_set')}
                {r.in_force_today ? <> · <strong>{t(lang, 'ts_in_force_today')}</strong></> : null}
              </h3>
              {r.lines !== null && r.lines.length > 0 ? (
                <table className="table">
                  <thead>
                    <tr><th>#</th><th>{t(lang, 'item_code')}</th><th>{t(lang, 'quantity')}</th><th>{t(lang, 'pr_base_quantity')}</th></tr>
                  </thead>
                  <tbody>
                    {r.lines.map((l) => (
                      <tr key={l.line_no}>
                        <td>{l.line_no}</td>
                        <td><bdi dir="ltr">{l.code}</bdi> — {localName(lang, l)}</td>
                        <td><bdi dir="ltr">{formatQuantity(l.quantity)}</bdi> {unit(l.unit_key)}</td>
                        <td><bdi dir="ltr">{formatQuantity(l.base_quantity)}</bdi> {unit(l.base_unit_key)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
              <p className="muted">
                {t(lang, 'pr_set_by', { who: personLabel(ctx, r.actor_id), when: formatRiyadh(lang, r.decided_at) })} · <bdi>{r.reason}</bdi>
              </p>
            </article>
          ))}
        </>
      )}
    </>
  );
}

/** A pack a mapping line may be stated in: active only, as 0031 asks. */
interface Pack {
  readonly item_unit_id: string;
  readonly unit_key: string;
  readonly factor: number | string;
}

interface FormLine {
  readonly key: string;
  readonly itemId: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly baseUnitKey: string;
  readonly packs: readonly Pack[];
  readonly itemUnitId: string;
  readonly quantity: string;
}

function lineOfItem(key: string, item: Item): FormLine {
  const packs = item.units.filter((u) => u.status === 'active');
  const base = packs.find((u) => u.unit_key === item.base_unit_key) ?? (packs.length === 1 ? packs[0] : undefined);
  return {
    key, itemId: item.item_id, code: item.code, name_en: item.name_en, name_ar: item.name_ar, baseUnitKey: item.base_unit_key,
    packs, itemUnitId: base?.item_unit_id ?? '', quantity: '',
  };
}

/** The mapping in force's lines, to start the next from: each in the pack it is stated in. */
function linesFrom(m: TillMappingRow | null, keySeq: { current: number }): FormLine[] {
  if (m === null || m.lines === null) return [];
  return m.lines.map((l) => ({
    key: `l${++keySeq.current}`, itemId: l.item_id, code: l.code, name_en: l.name_en, name_ar: l.name_ar, baseUnitKey: l.base_unit_key,
    packs: [{ item_unit_id: l.item_unit_id, unit_key: l.unit_key, factor: l.factor }], itemUnitId: l.item_unit_id, quantity: formatQuantity(l.quantity),
  }));
}

/** Finds an active item of the product's brand, of a kind a mapping may name. */
function ItemFinder({ ctx, brandId, onPick }: { ctx: Ctx; brandId: string; onPick: (item: Item) => void }) {
  const { api, lang } = ctx;
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<readonly Item[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const seq = useRef(0);

  async function find() {
    const q = search.trim();
    if (q === '') return;
    const mine = ++seq.current;
    const answer = await api.listItems({ facilityId: null, status: 'active', search: q, limit: 50 });
    if (mine !== seq.current) return;
    if (answer.ok) {
      setFound(answer.value.items.filter((i) => i.brand_id === brandId && MAPPING_KINDS.has(i.item_kind)));
      setFailure(null);
    } else if (!ctx.onFailure(answer)) {
      setFailure(answer);
    }
  }

  return (
    <div className="finder">
      <Field label={t(lang, 'find_item')} hint={t(lang, 'find_item_hint')}>
        <input type="search" maxLength={100} value={search} onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void find(); } }} />
      </Field>
      <button type="button" className="small" onClick={() => void find()}>{t(lang, 'search')}</button>
      {failure ? <FailureNotice lang={lang} failure={failure} /> : null}
      {found !== null && found.length === 0 ? <p className="muted">{t(lang, 'no_items_match')}</p> : null}
      {found !== null && found.length > 0 ? (
        <ul className="plain-list">
          {found.map((i) => (
            <li key={i.item_id}>
              <button type="button" className="small" onClick={() => onPick(i)}>{t(lang, 'add_line')}</button>{' '}
              <bdi dir="ltr">{i.code}</bdi> — {localName(lang, i)} · {label(lang, `kind_${i.item_kind}`)}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * A mapping set from a sale day (0031's erp.set_till_mapping()): what one of the product
 * sold uses, item by item, in a pack. It starts from the mapping in force; the one before
 * keeps every day it counted for.
 */
function SetMapping({ ctx, product, from, page, onDone }: {
  ctx: Ctx; product: TillProductRow; from: TillMappingRow | null; page: PageHooks; onDone: Done;
}) {
  const { api, lang, data } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const keySeq = useRef(0);
  const [lines, setLines] = useState<readonly FormLine[]>(() => linesFrom(from, keySeq));
  const [day, setDay] = useState(() => riyadhToday(new Date()));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const productId = product.till_product_id;
  const w = useWrite(ctx, () => ctx.api.tillProductMappings(productId), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setReason('');
  }, (seen) => holdsMapping(seen, ids.decision_id), undefined, page);
  // Lines typed are work: every way out of the page asks first (leave.ts).
  const { setLeaveGuard } = ctx;
  useEffect(() => {
    if (!open) return undefined;
    setLeaveGuard(() => true);
    return () => setLeaveGuard(null);
  }, [setLeaveGuard, open]);

  const unit = (key: string) => unitName(lang, data.units, key);
  const change = (key: string, patch: Partial<FormLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return setProblem(t(lang, 'ts_bad_day'));
    const built = mappingLines(lines);
    if (!built.ok) return setProblem(t(lang, MAPPING_PROBLEM[built.problem], { line: built.line ?? 0, n: MAX_MAPPING_LINES }));
    setProblem(null);
    const body = setMappingBody(ids, { effectiveFrom: day, lines: built.value, reason });
    void w.run(() => api.setTillProductMapping(productId, body));
  }

  if (!open) {
    return (
      <p className="actions">
        <button type="button" className="primary" disabled={page.held} onClick={() => setOpen(true)}>
          {t(lang, from === null ? 'ts_map_first' : 'ts_map_new')}
        </button>
      </p>
    );
  }
  return (
    <form className="inline-form" onSubmit={submit}>
      <h3>{t(lang, from === null ? 'ts_map_first' : 'ts_map_new')}</h3>
      <p className="muted">{t(lang, 'ts_map_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'ts_first_sale_day')} hint={t(lang, 'ts_first_sale_day_hint')}>
          <input type="date" dir="ltr" required value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <h4>{t(lang, 'ts_map_lines')}</h4>
        <ItemFinder ctx={ctx} brandId={product.brand_id} onPick={(i) => setLines((ls) => [...ls, lineOfItem(`l${++keySeq.current}`, i)])} />
        {lines.length === 0 ? <p className="muted">{t(lang, 'ts_map_no_lines')}</p> : (
          <table className="table">
            <thead>
              <tr><th>#</th><th>{t(lang, 'item_code')}</th><th>{t(lang, 'pack')}</th><th>{t(lang, 'ts_per_one_sold')}</th><th /></tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.key}>
                  <td>{i + 1}</td>
                  <td><bdi dir="ltr">{l.code}</bdi> — {localName(lang, l)}</td>
                  <td>
                    <select aria-label={t(lang, 'pack')} required value={l.itemUnitId} onChange={(e) => change(l.key, { itemUnitId: e.target.value })}>
                      <option value="" disabled>—</option>
                      {l.packs.map((u) => (
                        <option key={u.item_unit_id} value={u.item_unit_id}>
                          {unit(u.unit_key)} = {formatFactor(u.factor)} {unit(l.baseUnitKey)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input aria-label={t(lang, 'quantity')} dir="ltr" inputMode="decimal" required maxLength={19}
                      value={l.quantity} onChange={(e) => change(l.key, { quantity: e.target.value })} />
                  </td>
                  <td><button type="button" className="small" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>{t(lang, 'remove')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <ReasonField lang={lang} value={reason} onChange={setReason} />
        <button type="submit" className="primary" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'ts_map_save')}</button>
        <button type="button" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}

/** A mapping cleared from a sale day (0031's erp.clear_till_mapping()): from then on the product counts as unmapped. */
function ClearMapping({ ctx, product, page, onDone }: { ctx: Ctx; product: TillProductRow; page: PageHooks; onDone: Done }) {
  const { api, lang } = ctx;
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState(() => formIds(['decision_id'] as const));
  const [day, setDay] = useState(() => riyadhToday(new Date()));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const productId = product.till_product_id;
  const w = useWrite(ctx, () => ctx.api.tillProductMappings(productId), onDone, () => {
    setIds(formIds(['decision_id'] as const));
    setOpen(false);
    setReason('');
  }, (seen) => holdsMapping(seen, ids.decision_id), undefined, page);

  function submit(e: FormEvent) {
    e.preventDefault();
    page.started?.();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return setProblem(t(lang, 'ts_bad_day'));
    setProblem(null);
    const body = clearMappingBody(ids, { effectiveFrom: day, reason });
    void w.run(() => api.clearTillProductMapping(productId, body));
  }

  if (!open) {
    return <button type="button" className="small danger" disabled={page.held} onClick={() => { setReason(''); setOpen(true); }}>{t(lang, 'ts_clear')}</button>;
  }
  return (
    <form className="inline-form compact" onSubmit={submit}>
      <p className="muted">{t(lang, 'ts_clear_hint')}</p>
      {problem ? <Notice tone="error" text={problem} /> : null}
      {w.failure ? <FailureNotice lang={lang} failure={w.failure} /> : null}
      {w.inDoubt ? <InDoubt lang={lang} busy={w.busy} onRetry={w.retry} onStartOver={() => void w.startOver()} /> : null}
      <fieldset className="plain" disabled={w.locked}>
        <Field label={t(lang, 'ts_first_sale_day')}>
          <input type="date" dir="ltr" required value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <ReasonField lang={lang} value={reason} onChange={setReason} />
        <button type="submit" className="danger small" disabled={w.busy}>{w.busy ? t(lang, 'saving') : t(lang, 'ts_clear')}</button>
        <button type="button" className="small" onClick={() => setOpen(false)}>{t(lang, 'cancel')}</button>
      </fieldset>
    </form>
  );
}
