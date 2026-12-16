/**
 * Code 128 (ISO/IEC 15417), drawn by the console itself: a batch label's lot code as bars
 * (gap 18 of the feature comparison). No dependency: the symbology is a table and a
 * checksum, and a third-party barcode package would be the console's largest for the least.
 *
 * Code set B carries the lot code's letters, '-', '.' and '_'; a run of four or more digits
 * (the lot's day, yymmdd) is packed two to a symbol in code set C, so a lot code such as
 * CHK-SHAWARMA-261216-1 fits a 60 mm label with bars a scanner reads. Anything outside
 * printable ASCII is not encoded at all: the label then shows the code as text only, never
 * bars that say something else.
 *
 * The answer is a run of module widths, bar first, ending with the stop pattern's last bar;
 * the screen draws them (screens/BatchLabel.tsx). A quiet zone of ten modules either side is
 * the drawer's, not part of the symbol.
 *
 * Requirements: MFG-008
 */

/** Each symbol's widths, bar first: values 0 to 105, then the stop (106). */
export const PATTERNS: readonly string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

const START_B = 104;
const START_C = 105;
const CODE_B = 100;
const CODE_C = 99;
const STOP = 106;

const isDigit = (c: string) => c >= '0' && c <= '9';
const printable = /^[\x20-\x7e]+$/;

/** The length of the run of digits starting at i. */
function digitsFrom(text: string, i: number): number {
  let n = 0;
  while (i + n < text.length && isDigit(text[i + n]!)) n++;
  return n;
}

/**
 * The symbol values for a text, start and checksum included, stop excluded; null where the
 * text is empty or holds a character code set B cannot carry.
 */
export function code128Values(text: string): number[] | null {
  if (text === '' || !printable.test(text)) return null;
  const values: number[] = [];
  let set: 'B' | 'C';
  let i = 0;
  const lead = digitsFrom(text, 0);
  if (lead >= 4 && lead % 2 === 0) {
    set = 'C';
    values.push(START_C);
  } else {
    set = 'B';
    values.push(START_B);
  }
  while (i < text.length) {
    const run = digitsFrom(text, i);
    if (set === 'B') {
      // An odd run leaves its first digit in B, so C takes whole pairs.
      if (run >= 4 && run % 2 === 0) {
        values.push(CODE_C);
        set = 'C';
        continue;
      }
      if (run >= 5) {
        values.push(text.charCodeAt(i) - 32);
        i++;
        continue;
      }
      values.push(text.charCodeAt(i) - 32);
      i++;
    } else if (run >= 2) {
      values.push(Number(text.slice(i, i + 2)));
      i += 2;
    } else {
      values.push(CODE_B);
      set = 'B';
    }
  }
  let sum = values[0]!;
  for (let k = 1; k < values.length; k++) sum += values[k]! * k;
  values.push(sum % 103);
  return values;
}

/** Module widths, bar first, from start to the stop's final bar; null where not encodable. */
export function code128Modules(text: string): number[] | null {
  const values = code128Values(text);
  if (values === null) return null;
  const widths: number[] = [];
  for (const v of [...values, STOP]) for (const w of PATTERNS[v]!) widths.push(Number(w));
  return widths;
}

/** The bars as rectangles, x and width in modules, with `quiet` modules either side. */
export function code128Bars(text: string, quiet = 10): { bars: { x: number; w: number }[]; width: number } | null {
  const widths = code128Modules(text);
  if (widths === null) return null;
  const bars: { x: number; w: number }[] = [];
  let x = quiet;
  widths.forEach((w, k) => {
    if (k % 2 === 0) bars.push({ x, w });
    x += w;
  });
  return { bars, width: x + quiet };
}
