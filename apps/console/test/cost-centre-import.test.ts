import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Fetch } from '../src/api.ts';
import { parseCsv } from '../src/csv.ts';
import {
  COST_CENTRE_COLUMNS, COST_CENTRE_LINE_REASONS, costCentreImportBody, MAX_COST_CENTRE_ROWS, prepareCostCentreImport,
} from '../src/cost-centre-import.ts';
import { failureMessage, fileLine } from '../src/messages.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261219500400_cost_centre_import.sql');
const SCREEN = read('apps/console/src/screens/SpendLists.tsx');
const ID = '01936f00-0000-7000-8000-0000000f3048';

test('a cost centre file is read cell by cell as text, a blank facility or department is none, and its lines are the file\'s (0304)', () => {
  const file = 'code,name_en,name_ar,facility_code,department_code\r\nCC-HQ,Head office,المكتب الرئيسي,,\r\n"CC-BOH-01","Kitchen, back",المطبخ,BR-001,BOH\r\n,,,,\r\n';
  const prepared = prepareCostCentreImport(parseCsv(file));
  assert.ok(prepared.ok);
  const body = costCentreImportBody(ID, ' centres.csv ', prepared.rows, '  ');
  assert.deepEqual(body, {
    import_id: ID, file_name: 'centres.csv', reason: null,
    rows: [
      { line: 2, code: 'CC-HQ', name_en: 'Head office', name_ar: 'المكتب الرئيسي', facility_code: null, department_code: null },
      { line: 3, code: 'CC-BOH-01', name_en: 'Kitchen, back', name_ar: 'المطبخ', facility_code: 'BR-001', department_code: 'BOH' },
    ],
  });
});

test('CONTROL: a file missing a name column, naming an unknown one, or past 0304\'s 500 rows is refused before anything is sent', () => {
  const missing = prepareCostCentreImport(parseCsv('code,name_en\nCC-A,A\n'));
  assert.deepEqual(!missing.ok && missing.problems, [{ kind: 'missing_column', column: 'name_ar' }]);
  const unknown = prepareCostCentreImport(parseCsv('code,name_en,name_ar,budget\nCC-A,A,أ,1\n'));
  assert.deepEqual(!unknown.ok && unknown.problems, [{ kind: 'unknown_column', column: 'budget' }]);
  const many = 'code,name_en,name_ar\n' + Array.from({ length: 501 }, (_, i) => `CC-${i},N,ن`).join('\n');
  const tooMany = prepareCostCentreImport(parseCsv(many));
  assert.deepEqual(!tooMany.ok && tooMany.problems, [{ kind: 'too_many', rows: 501 }]);
  assert.match(MIGRATION, new RegExp(`jsonb_array_length\\(p_rows\\) not between 1 and ${MAX_COST_CENTRE_ROWS}`));
  for (const c of COST_CENTRE_COLUMNS) assert.match(MIGRATION, new RegExp(`r ->> '${c}'`), `0304 reads ${c}`);
});

test('every failing line 0304 writes is read back in both languages, and one it does not know is shown as written', () => {
  const sites = [...MIGRATION.matchAll(/format\('line %s: ([^']*)'/g)];
  // The last site is 0056's own refusal, passed on as written.
  assert.equal(sites.length - 1, COST_CENTRE_LINE_REASONS.length, 'a reason 0304 writes has no sentence here');
  const samples = [
    'line 5: cost centre CC-A is listed twice', 'line 2: there is no facility NOPE',
    'line 3: a department is named only with its facility', 'line 4: facility BR-001 has no department BAR',
    'line 6: cost centre CC-HQ is retired', 'line 7: cost centre CC-HQ keeps its facility and department',
  ];
  const keys = new Set<string>();
  for (const raw of samples) {
    const en = fileLine('en', raw, COST_CENTRE_LINE_REASONS);
    const ar = fileLine('ar', raw, COST_CENTRE_LINE_REASONS);
    assert.notEqual(en, raw, raw);
    assert.notEqual(ar, en, raw);
    assert.match(ar, /\d/, raw);
    keys.add(COST_CENTRE_LINE_REASONS.find((r) => r.re.test(raw.replace(/^line .+?: /, '')))!.key);
  }
  assert.equal(keys.size, COST_CENTRE_LINE_REASONS.length);
  assert.equal(fileLine('ar', 'line 9: a cost centre code is 1 to 20 letters', COST_CENTRE_LINE_REASONS),
    'line 9: a cost centre code is 1 to 20 letters');
  const m = failureMessage('en', { ok: false, http: 422, status: 'invalid', message: 'cost centre import refused',
    constraint: 'cost_centre_import_refused', detail: samples.slice(0, 2).join('\n'), field: null });
  assert.deepEqual(m.lines, ['Line 5: cost centre CC-A is listed twice.', 'Line 2: there is no facility NOPE.']);
});

test('the import is one POST of the file whole, and the imports one GET; no request names an actor', async () => {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  const fetch: Fetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method ?? 'GET', body: init?.body == null ? null : JSON.parse(String(init.body)) });
    const body = String(url).endsWith('/imports') ? { status: 'ok', imports: [] }
      : { status: 'ok', import_id: ID, added: 1, renamed: 2, unchanged: 3 };
    return new Response(JSON.stringify(body), { status: 200 });
  };
  const api = createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) });
  const input = { import_id: ID, file_name: 'c.csv', reason: null, rows: [] };
  const answer = await api.importCostCentres(input);
  assert.deepEqual(answer.ok && answer.value, { import_id: ID, added: 1, renamed: 2, unchanged: 3 });
  await api.costCentreImports();
  assert.equal(calls[0]!.method, 'POST');
  assert.match(calls[0]!.url, /\/payment-requests\/cost-centres\/import$/);
  assert.deepEqual(calls[0]!.body, input);
  assert.match(calls[1]!.url, /\/payment-requests\/cost-centres\/imports$/);
});

test('the import is offered only to whoever keeps the lists, and Retry resends the request first built', () => {
  assert.match(SCREEN, /rights\.keeps && open === null \? \([\s\S]*?setOpen\(\{ kind: 'import' \}\)/);
  assert.match(SCREEN, /void send\(costCentreImportBody\(ids\.import_id, file\.name, file\.rows, reason\)\)/);
  assert.match(SCREEN, /found\.value\.some\(\(i\) => i\.import_id === ids\.import_id\)/, 'Start over asks whether the lost import was made');
});
