/**
 * Cost centres from a file (0304, ADR-0304): the Spicy Meal ERP's import, by the company's own
 * list saved as CSV (Excel's "CSV UTF-8"). The file's shape is checked here; that a facility,
 * a department or a cost centre is what a row says, and 0056's rules, are the database's, which
 * names every failing line at once and saves nothing unless all pass.
 *
 * Plain TypeScript, so the Node tests drive it.
 */
import type { ImportCostCentresInput } from './api.ts';
import type { CsvRecord, Prepared } from './csv.ts';
import { prepareRows } from './csv.ts';
import type { Key } from './i18n.ts';

/** The columns a file may name, in the order the hint lists them. */
export const COST_CENTRE_COLUMNS = ['code', 'name_en', 'name_ar', 'facility_code', 'department_code'] as const;
/** Every file names these; a facility and a department are optional. */
export const COST_CENTRE_REQUIRED = ['code', 'name_en', 'name_ar'] as const;
/** 0304's bound: 1 to 500 rows. */
export const MAX_COST_CENTRE_ROWS = 500;

/** The rows erp.import_cost_centres() takes: each cell as the text typed, with its line. */
export function prepareCostCentreImport(records: readonly CsvRecord[]): Prepared {
  return prepareRows(records, COST_CENTRE_COLUMNS, COST_CENTRE_REQUIRED, (value, line) => {
    const row: Record<string, string | null> = { line: String(line) };
    for (const c of COST_CENTRE_COLUMNS) row[c] = value(c);
    return { row };
  }, MAX_COST_CENTRE_ROWS);
}

/**
 * The request, built once: a blank code or name is sent as empty text, for 0056 to refuse by its
 * line; a blank facility or department is none. The line is the file's own, a whole number.
 */
export function costCentreImportBody(importId: string, fileName: string,
                                     rows: readonly Readonly<Record<string, string | null>>[],
                                     reason: string): ImportCostCentresInput {
  const r = reason.trim();
  return {
    import_id: importId,
    file_name: fileName.trim().slice(0, 255) || 'cost-centres.csv',
    rows: rows.map((row) => ({
      line: Number(row['line']),
      code: row['code'] ?? '',
      name_en: row['name_en'] ?? '',
      name_ar: row['name_ar'] ?? '',
      facility_code: row['facility_code'] ?? null,
      department_code: row['department_code'] ?? null,
    })),
    reason: r === '' ? null : r,
  };
}

/**
 * 0304's failing-line reasons, in the order its loop raises them, each read back from the
 * English the migration writes ('line <n>: <reason>'). A reason from 0056's own route is shown
 * as the database wrote it; test/cost-centre-import.test.ts counts 0304's reasons against this.
 */
export const COST_CENTRE_LINE_REASONS: ReadonlyArray<{ readonly re: RegExp; readonly key: Key; readonly vars: readonly string[] }> = [
  { re: /^cost centre (\S+) is listed twice$/, key: 'cc_import_line_twice', vars: ['code'] },
  { re: /^there is no facility (\S+)$/, key: 'cc_import_line_no_facility', vars: ['facility'] },
  { re: /^a department is named only with its facility$/, key: 'cc_import_line_department_alone', vars: [] },
  { re: /^facility (\S+) has no department (\S+)$/, key: 'cc_import_line_no_department', vars: ['facility', 'department'] },
  { re: /^cost centre (\S+) is retired$/, key: 'cc_import_line_retired', vars: ['code'] },
  { re: /^cost centre (\S+) keeps its facility and department$/, key: 'cc_import_line_moved', vars: ['code'] },
];
