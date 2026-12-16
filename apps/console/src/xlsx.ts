/**
 * An Excel workbook (.xlsx) of one sheet, written here in about two hundred lines, with no
 * dependency (the feature-gap plan's Phase 1, gap 23: "Excel export").
 *
 * WHY NOT A LIBRARY: the spreadsheet libraries the warehouse used read and write every
 * format Excel ever had. Writing one sheet of text and numbers needs six small XML files in
 * a zip archive stored without compression, which is all this does. csv.ts says the same of
 * reading, for the same reason: a large dependency in the browser is a supply-chain risk this
 * does not need (ADR-0021 §4 permits one in apps/*; it does not oblige one).
 *
 * WHAT GOES IN A CELL:
 * - text as an inline string: Excel never reads an inline string as a formula, so a name
 *   that begins "=" stays a name (the CSV writer needs a leading apostrophe for that);
 * - a quantity as the decimal text the database answered, written into the number's <v>
 *   as it is: no float on the way;
 * - an amount as riyals with two decimals, from whole halalas in BigInt, formatted #,##0.00;
 * - a count as the integer it is.
 * An Arabic sheet is laid out right to left, as the console is.
 *
 * Requirements: RPT-003 · RPT-006 · PRG-014
 */
import { riyals } from './branch-order-reports.ts';

export type XlsxCell =
  | { readonly t: 'text'; readonly v: string }
  | { readonly t: 'number'; readonly v: string }
  | { readonly t: 'money'; readonly minor: bigint }
  | { readonly t: 'empty' };

export interface XlsxSheet {
  readonly name: string;
  readonly rightToLeft: boolean;
  readonly header: readonly string[];
  readonly rows: readonly (readonly XlsxCell[])[];
  /** A last row, bold, such as the table's totals. */
  readonly footer?: readonly XlsxCell[];
}

// --- the sheet ---------------------------------------------------------------

/** Text as XML allows it: escaped, and without the control characters XML 1.0 forbids. */
export function xmlText(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** A sheet's name as Excel takes it: at most 31 characters, none of []:*?/\, never empty. */
export function sheetName(s: string): string {
  const v = s.replace(/[[\]:*?/\\]/g, ' ').replace(/\s+/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31);
  return v === '' ? 'Sheet1' : v;
}

/** The column letters for a zero-based index: 0 is A, 25 Z, 26 AA. */
export function columnLetters(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

const NUMBER = /^-?\d+(\.\d+)?$/;
// Style indexes in styles.xml below: 0 plain, 1 bold, 2 money, 3 bold money.
function cellXml(cell: XlsxCell, ref: string, bold: boolean): string {
  switch (cell.t) {
    case 'empty': return '';
    case 'text':
      return `<c r="${ref}" t="inlineStr"${bold ? ' s="1"' : ''}><is><t xml:space="preserve">${xmlText(cell.v)}</t></is></c>`;
    case 'number':
      // Decimal text only: anything else is written as the text it is, never guessed at.
      return NUMBER.test(cell.v.trim())
        ? `<c r="${ref}"${bold ? ' s="1"' : ''}><v>${cell.v.trim()}</v></c>`
        : cellXml({ t: 'text', v: cell.v }, ref, bold);
    case 'money':
      return `<c r="${ref}" s="${bold ? 3 : 2}"><v>${riyals(cell.minor)}</v></c>`;
  }
}

function rowXml(cells: readonly XlsxCell[], r: number, bold: boolean): string {
  return `<row r="${r}">${cells.map((c, i) => cellXml(c, `${columnLetters(i)}${r}`, bold)).join('')}</row>`;
}

export function sheetXml(sheet: XlsxSheet): string {
  const rows = [
    rowXml(sheet.header.map((v) => ({ t: 'text', v }) as const), 1, true),
    ...sheet.rows.map((cells, i) => rowXml(cells, i + 2, false)),
    ...(sheet.footer === undefined ? [] : [rowXml(sheet.footer, sheet.rows.length + 2, true)]),
  ];
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + `<sheetViews><sheetView workbookViewId="0"${sheet.rightToLeft ? ' rightToLeft="1"' : ''}>`
    + '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    + `<sheetData>${rows.join('')}</sheetData></worksheet>`;
}

function workbookFiles(sheet: XlsxSheet): [string, string][] {
  return [
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
      + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + '</Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
      + '</Relationships>'],
    ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
      + `<sheets><sheet name="${xmlText(sheetName(sheet.name))}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
      + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
      + '</Relationships>'],
    ['xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
      + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      + '<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>'
      + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
      + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
      + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
      + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
      + '<cellXfs count="4">'
      + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
      + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
      + '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
      + '<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>'
      + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'],
    ['xl/worksheets/sheet1.xml', sheetXml(sheet)],
  ];
}

// --- the zip archive ---------------------------------------------------------

const CRC_TABLE: Uint32Array = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * A zip archive of `files`, each stored (method 0) with its CRC-32, dated 1 January 1980 so
 * two exports of the same rows are the same bytes. Plain ZIP, no ZIP64: a sheet is far below 4 GB.
 */
export function zipStored(files: readonly (readonly [string, Uint8Array])[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBytes = enc.encode(name);
    const crc = crc32(data);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // names are UTF-8
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x0021, true); // 1980-01-01
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    const entry = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(entry.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x0021, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    entry.set(nameBytes, 46);
    chunks.push(local, data);
    central.push(entry);
    offset += local.length + data.length;
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of all) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** The workbook's bytes. */
export function xlsx(sheet: XlsxSheet): Uint8Array {
  const enc = new TextEncoder();
  return zipStored(workbookFiles(sheet).map(([name, xml]) => [name, enc.encode(xml)] as const));
}

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
