import { useId, useMemo, useState, type ReactNode } from 'react';
import { t, type Lang } from '../i18n.ts';
import {
  cellText,
  columnStore,
  columnTotal,
  defaultHidden,
  findRows,
  hasTotals,
  nextSort,
  riyadhDay,
  sheetFileName,
  shownColumns,
  sortRows,
  sortChoice,
  parseSortChoice,
  tableSheet,
  type Column,
  type Sort,
} from '../table.ts';
import { XLSX_TYPE, xlsx } from '../xlsx.ts';

/**
 * The shared table (the feature-gap plan's Phase 1, gaps 23 and 26): sorting by any
 * heading, finding across the columns shown, choosing columns, a totals row, an Excel
 * download of what is shown, and cards in place of rows on a phone. The logic is
 * table.ts's and xlsx.ts's; this is the markup around it.
 *
 * It shows the rows it is handed and fetches nothing: a screen that pages its rows from
 * the database finds, sorts and totals the page it holds, and says so if it matters.
 */

export interface TableColumn<R> extends Column<R> {
  /** The cell as the screen draws it, where it is more than its text: a link, a badge. */
  readonly render?: (row: R) => ReactNode;
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function download(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: XLSX_TYPE }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function DataTable<R>({ id, lang, title, columns, rows, rowKey, rowClass, empty }: {
  /** Names the table for the columns a person hides, and its file: 'items', 'stock.balances'. */
  id: string;
  lang: Lang;
  /** What the table is, for its caption and its file's name. */
  title: string;
  columns: readonly TableColumn<R>[];
  rows: readonly R[];
  rowKey: (row: R) => string;
  rowClass?: (row: R) => string | undefined;
  /** What to say when there are no rows at all. */
  empty?: string;
}) {
  const store = useMemo(() => columnStore(storage(), id), [id]);
  const [hidden, setHidden] = useState<Set<string>>(() => store.read() ?? defaultHidden(columns));
  const [sort, setSort] = useState<Sort | null>(null);
  const [query, setQuery] = useState('');
  const uid = useId();

  const shown = shownColumns(columns, hidden) as TableColumn<R>[];
  const found = useMemo(() => findRows(lang, rows, shown, query), [lang, rows, shown, query]);
  const ordered = useMemo(() => sortRows(lang, found, shown, sort), [lang, found, shown, sort]);
  const totals = hasTotals(shown);
  const hideable = columns.filter((c) => c.hideable === true);

  function toggleColumn(key: string) {
    const next = new Set(hidden);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setHidden(next);
    store.write(next);
  }

  function save() {
    const sheet = tableSheet(lang, title, shown, ordered, t(lang, 'table_total'));
    download(sheetFileName(title, riyadhDay(new Date())), xlsx(sheet));
  }

  if (rows.length === 0) {
    return <p className="table-empty">{empty ?? t(lang, 'table_empty')}</p>;
  }

  return (
    <div className="data-table">
      <div className="data-table-tools">
        <label className="field">
          <span className="field-label">{t(lang, 'table_find')}</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)}
                 aria-describedby={`${uid}-count`} autoComplete="off" />
        </label>
        {hideable.length > 0 ? (
          <details className="data-table-columns">
            <summary>{t(lang, 'table_columns')}</summary>
            <fieldset>
              <legend className="visually-hidden">{t(lang, 'table_columns')}</legend>
              {hideable.map((c) => (
                <label key={c.key} className="check">
                  <input type="checkbox" checked={!hidden.has(c.key)} onChange={() => toggleColumn(c.key)} />
                  {c.label}
                </label>
              ))}
            </fieldset>
          </details>
        ) : null}
        <label className="field data-table-phone-sort">
          <span className="field-label">{t(lang, 'table_sort')}</span>
          <select value={sortChoice(sort)} onChange={(e) => setSort(parseSortChoice(e.target.value, shown))}>
            <option value="">{t(lang, 'table_sort_none')}</option>
            {shown.flatMap((c) => [
              <option key={`${c.key}:asc`} value={`${c.key}:asc`}>{t(lang, 'table_sort_asc', { column: c.label })}</option>,
              <option key={`${c.key}:desc`} value={`${c.key}:desc`}>{t(lang, 'table_sort_desc', { column: c.label })}</option>,
            ])}
          </select>
        </label>
        <button type="button" onClick={save} disabled={ordered.length === 0}>{t(lang, 'table_download')}</button>
      </div>
      <p id={`${uid}-count`} className="data-table-count" role="status">
        {query.trim() === ''
          ? t(lang, 'table_rows_all', { all: rows.length })
          : ordered.length === 0
            ? t(lang, 'table_none', { q: query.trim() })
            : t(lang, 'table_rows', { shown: ordered.length, all: rows.length })}
      </p>
      <table className="table">
        <caption className="visually-hidden">{title}</caption>
        <thead>
          <tr>
            {shown.map((c) => {
              const current = sort?.key === c.key ? sort.direction : null;
              return (
                <th key={c.key} scope="col" className={figure(c) ? 'figure' : undefined}
                    aria-sort={current === 'asc' ? 'ascending' : current === 'desc' ? 'descending' : 'none'}>
                  <button type="button" className="sort" onClick={() => setSort((s) => nextSort(s, c.key))}
                          aria-label={t(lang, 'table_sort_by', { column: c.label })}>
                    {c.label}
                    <span aria-hidden="true" className="sort-mark">{current === 'asc' ? '▲' : current === 'desc' ? '▼' : '↕'}</span>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {ordered.map((row) => (
            <tr key={rowKey(row)} className={rowClass?.(row)}>
              {shown.map((c) => (
                <td key={c.key} data-label={c.label} className={figure(c) ? 'figure' : undefined}>
                  {c.render ? c.render(row) : cellText(lang, c, row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {totals && ordered.length > 0 ? (
          <tfoot>
            <tr>
              {shown.map((c, i) => {
                const total = columnTotal(lang, c, ordered);
                return (
                  <td key={c.key} data-label={c.label} className={figure(c) ? 'figure' : undefined}>
                    {total ?? (i === 0 ? t(lang, 'table_total') : '')}
                  </td>
                );
              })}
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}

function figure(c: { readonly kind: Column<never>["kind"] }): boolean {
  return c.kind === 'quantity' || c.kind === 'money' || c.kind === 'count';
}
