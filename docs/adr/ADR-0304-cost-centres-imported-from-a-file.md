# ADR-0304 — Cost centres imported from a file

- **Status:** Proposed. Built as part of the Spicy Meal merge (Phase E), which the owner approved
  on 2026-12-17. Nothing new to switch on: it goes with payment requests.
- **Date:** 2026-12-17
- **Requirements:** FIN-009
- **Related:** ADR-0066 (categories and cost centres) · ADR-0038 (opening stock import, the same
  all-or-nothing shape) · `supabase/migrations/20261219500400_cost_centre_import.sql` ·
  `supabase/tests/3040_cost_centre_import_test.sql` · `apps/console/src/cost-centre-import.ts`

## Context

ADR-0066 keeps cost centres one at a time. The Spicy Meal ERP imports the company's own cost
centre list from a file: new codes are added, changed names are renamed, the rest is left. A
company with a cost centre per branch and department (17 branches here) types that list once in
its spreadsheet, not once per row on a form.

## Decision

1. **One import is one call, all or nothing.** `erp.import_cost_centres()` takes the file's rows
   (1 to 500), each a code, its English and Arabic names, and optionally the code of its facility
   and of a department there, with the file's own line number. Every failing line is named at
   once in the refusal's detail (`cost_centre_import_refused`) and nothing is saved unless all
   pass, as the opening stock import (ADR-0038).
2. **Each row goes through 0056's own route.** A new code is `erp.set_cost_centre()` with no stamp;
   a known code whose names differ is the same route against the stamp it holds; one whose names
   are the same records nothing. Each decision's id is worked out from the import's id and the
   line, so the cost centre's own history says which import set it, and its reason, when none is
   typed, names the file.
3. **A file never moves or brings back a cost centre.** A row naming another facility or
   department for a known code, a retired code, a code listed twice, an unknown facility or a
   department without its facility refuses its line. Moving or reinstating stays a deliberate act
   on the form (ADR-0066).
4. **Who.** Whoever keeps the lists (write on payment requests, the accountant), as for one cost
   centre; whoever reads payment requests reads the imports. The CFO, holding approve without
   write, imports none.
5. **The log.** `erp.cost_centre_import_log` (append-only) keeps each import: file name, rows read,
   how many were added, renamed and unchanged, who and when. A retry of an import that succeeded
   is answered on `cost_centre_import_log_pkey`.
6. **The console** reads a CSV (Excel's "CSV UTF-8") with a header naming `code`, `name_en`,
   `name_ar` and optionally `facility_code` and `department_code`, checks only its shape, and sends
   each cell as typed. The edge passes only those fields of a row. 0304's line reasons are worded
   in both languages; one from 0056's route is shown as the database wrote it.

## Consequences

- A typo in one line of a 200-row file costs nothing: nothing is saved, the line is named.
- A cost centre retired by mistake must be dealt with by hand; the file will not silently undo
  a retirement.
- Expense categories are not imported: the Spicy Meal ERP imports only cost centres.
