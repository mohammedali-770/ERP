/**
 * The bar chart's arithmetic (the feature-gap plan's Phase 1, gap 25): each bar's length as
 * a share of the longest. Plain TypeScript so `npm test` holds it.
 *
 * The figures are worked in BigInt, as every figure here is: a quantity is decimal text and
 * an amount whole halalas. Only a bar's drawn length becomes a JavaScript number, a share of
 * 100 to one decimal, which is a width on the screen and never a figure anyone reads; the
 * figure printed beside each bar, and in the table below the chart, is the exact one.
 *
 * Requirements: RPT-003 · RPT-006
 */
import { compareDecimal } from './table.ts';

/**
 * A figure as an integer at `scale` places, for comparing lengths: "2.5" at 1 is 25n, and
 * 100n at 1 is 1000n, so whole numbers and decimal text in one chart share a scale.
 */
function asScaled(value: string | bigint, scale: number): bigint {
  if (typeof value === 'bigint') return value * 10n ** BigInt(scale);
  const v = value.trim();
  if (!/^-?\d+(\.\d+)?$/.test(v)) return 0n;
  const negative = v.startsWith('-');
  const [whole, frac = ''] = (negative ? v.slice(1) : v).split('.');
  const n = BigInt(whole! + frac.padEnd(scale, '0').slice(0, scale));
  return negative ? -n : n;
}

/**
 * Each value's bar as a share of the largest, from 0 to 100 at one decimal. A value at or
 * below nothing has no bar (its figure still shows); a non-zero value too small to see keeps
 * a sliver of 0.5, so it never reads as none.
 */
export function barShares(values: readonly (string | bigint)[]): number[] {
  const scale = values.reduce((m, v) => {
    if (typeof v === 'bigint') return m;
    const dot = v.indexOf('.');
    return Math.max(m, dot === -1 ? 0 : v.trim().length - dot - 1);
  }, 0);
  const n = values.map((v) => asScaled(v, scale));
  const max = n.reduce((m, v) => (v > m ? v : m), 0n);
  if (max <= 0n) return n.map(() => 0);
  return n.map((v) => {
    if (v <= 0n) return 0;
    const tenths = Number((v * 1000n) / max);
    return Math.max(tenths / 10, 0.5);
  });
}

/** The rows largest first, for a chart of magnitudes; ties keep their order. Decimal text compared as text. */
export function largestFirst<R>(rows: readonly R[], value: (row: R) => string | bigint): R[] {
  return rows
    .map((row, i) => ({ row, i, v: value(row) }))
    .sort((a, b) => {
      const c = typeof a.v === 'bigint' && typeof b.v === 'bigint'
        ? (a.v < b.v ? -1 : a.v > b.v ? 1 : 0)
        : compareDecimal(String(a.v), String(b.v));
      return -c || a.i - b.i;
    })
    .map((x) => x.row);
}
