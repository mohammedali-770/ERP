import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { columnLetters, crc32, sheetName, sheetXml, xlsx, xmlText, zipStored, type XlsxSheet } from '../src/xlsx.ts';

/** Reads a stored zip back through its central directory, checking every CRC: what Excel does first. */
function unzip(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  assert.equal(view.getUint32(end, true), 0x06054b50, 'end of central directory');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const out = new Map<string, string>();
  const dec = new TextDecoder('utf-8', { fatal: true });
  for (let i = 0; i < count; i += 1) {
    assert.equal(view.getUint32(at, true), 0x02014b50, 'central entry');
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 20, true);
    const nameLen = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = dec.decode(bytes.subarray(at + 46, at + 46 + nameLen));
    assert.equal(view.getUint32(local, true), 0x04034b50, `local header of ${name}`);
    const localNameLen = view.getUint16(local + 26, true);
    const start = local + 30 + localNameLen + view.getUint16(local + 28, true);
    let data = bytes.subarray(start, start + size);
    if (method === 8) data = inflateRawSync(data);
    assert.equal(crc32(data), crc, `CRC of ${name}`);
    out.set(name, dec.decode(data));
    at += 46 + nameLen;
  }
  return out;
}

const SHEET: XlsxSheet = {
  name: 'Stock: [main]',
  rightToLeft: true,
  header: ['الصنف', 'Quantity', 'Value'],
  rows: [
    [{ t: 'text', v: '=1+1' }, { t: 'number', v: '10.500001' }, { t: 'money', minor: 29n }],
    [{ t: 'text', v: 'A & <B>' }, { t: 'number', v: 'not a number' }, { t: 'empty' }],
  ],
  footer: [{ t: 'text', v: 'الإجمالي' }, { t: 'number', v: '10.500001' }, { t: 'money', minor: -1234567n }],
};

test('CRC-32 is the standard one', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  assert.equal(crc32(new Uint8Array()), 0);
});

test('the workbook is a valid zip of the six parts a sheet needs', () => {
  const parts = unzip(xlsx(SHEET));
  assert.deepEqual([...parts.keys()].sort(), [
    '[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml',
  ]);
  assert.match(parts.get('xl/workbook.xml')!, /<sheet name="Stock main" /, 'a sheet name without the characters Excel refuses');
});

test('two exports of the same rows are the same bytes', () => {
  assert.deepEqual(xlsx(SHEET), xlsx(SHEET));
});

test('text is an inline string, so "=1+1" stays text and is never a formula', () => {
  const xml = sheetXml(SHEET);
  assert.match(xml, /<c r="A2" t="inlineStr"><is><t xml:space="preserve">=1\+1<\/t><\/is><\/c>/);
  assert.doesNotMatch(xml, /<f>/);
});

test('a quantity goes in as the decimal text it is; an amount as riyals from halalas', () => {
  const xml = sheetXml(SHEET);
  assert.match(xml, /<c r="B2"><v>10\.500001<\/v><\/c>/);
  assert.match(xml, /<c r="C2" s="2"><v>0\.29<\/v><\/c>/, '29 halalas are 0.29, never 0.28');
  assert.match(xml, /<c r="C4" s="3"><v>-12345\.67<\/v><\/c>/, 'the totals row bold, and negative amounts kept');
  assert.match(xml, /<c r="B3" t="inlineStr"><is><t xml:space="preserve">not a number<\/t>/, 'never guessed at');
  assert.doesNotMatch(xml, /r="C3"/, 'an empty cell is left out');
});

test('the header is bold and frozen, and an Arabic sheet runs right to left', () => {
  const xml = sheetXml(SHEET);
  assert.match(xml, /<c r="A1" t="inlineStr" s="1">/);
  assert.match(xml, /state="frozen"/);
  assert.match(xml, /rightToLeft="1"/);
  assert.doesNotMatch(sheetXml({ ...SHEET, rightToLeft: false }), /rightToLeft/);
});

test('XML text is escaped and stripped of characters XML forbids', () => {
  assert.equal(xmlText('A & <B> "c"'), 'A &amp; &lt;B&gt; &quot;c&quot;');
  assert.equal(xmlText('a\u0000b\u0007c\td'), 'abc\td');
  assert.equal(xmlText('x\uD800y'), 'xy', 'a lone surrogate');
  assert.equal(xmlText('😀'), '😀', 'a pair is kept');
});

test('sheet names and column letters follow Excel\'s rules', () => {
  assert.equal(sheetName(''), 'Sheet1');
  assert.equal(sheetName('a'.repeat(40)).length, 31);
  assert.equal(sheetName("'x'"), 'x');
  assert.deepEqual([0, 25, 26, 27, 51, 52, 701, 702].map(columnLetters), ['A', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
});

test('an empty archive is still a valid zip', () => {
  assert.equal(unzip(zipStored([])).size, 0);
});
