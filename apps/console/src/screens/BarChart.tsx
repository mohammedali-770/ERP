import { t, type Lang } from '../i18n.ts';
import { barShares, largestFirst } from '../chart.ts';
import { cellText } from '../table.ts';
import { DataTable, type TableColumn } from './DataTable.tsx';

/**
 * A bar chart with the same figures in the shared table below it (the feature-gap plan's
 * Phase 1, gap 25). One measure, so one colour and no legend; each bar carries its name and
 * its exact figure, and the table below is the chart's accessible view, its download and
 * its sort. Horizontal bars, so long names in either language need no rotating.
 */
export function BarChart<R>({ id, lang, title, rows, rowKey, name, measure, columns, limit = 12 }: {
  id: string;
  lang: Lang;
  title: string;
  rows: readonly R[];
  rowKey: (row: R) => string;
  /** The bar's name, in the reader's language. */
  name: (row: R) => string;
  /** The figure the bars measure: a quantity, an amount or a count column. */
  measure: TableColumn<R>;
  /** The table's columns, which should include `measure`. */
  columns: readonly TableColumn<R>[];
  /** At most this many bars, the largest; the table below holds every row. */
  limit?: number;
}) {
  const figure = (row: R): string | bigint => {
    const v = measure.value(row);
    if (v === null) return '0';
    return typeof v === 'number' ? BigInt(Math.trunc(v)) : v;
  };
  const top = largestFirst(rows, figure).slice(0, limit);
  const shares = barShares(top.map(figure));
  return (
    <section className="bar-chart" aria-labelledby={`${id}-chart`}>
      <h2 id={`${id}-chart`}>{title}</h2>
      {top.length > 0 ? (
        <ol className="bars" aria-hidden="true">
          {top.map((row, i) => {
            const text = cellText(lang, measure, row);
            return (
              <li key={rowKey(row)} title={`${name(row)}: ${text}`}>
                <span className="bar-name">{name(row)}</span>
                <span className="bar-track"><span className="bar" style={{ inlineSize: `${shares[i]}%` }} /></span>
                <span className="bar-figure">{text}</span>
              </li>
            );
          })}
        </ol>
      ) : null}
      <h3>{t(lang, 'chart_figures')}</h3>
      <DataTable id={id} lang={lang} title={title} columns={columns} rows={rows} rowKey={rowKey} />
    </section>
  );
}
