# ADR-0321 — The books, exported for the auditor

- **Status:** Proposed. The ninth step of the books (the Spicy Meal merge plan, Phase F5). The
  owner chose the Spicy Meal ERP's rules where the two systems differ (Q4, 2026-12-17).
- **Date:** 2026-12-17
- **Requirements:** FIN-001 · FIN-004 · CAP-P02 · PRG-014
- **Related:** ADR-0313 · ADR-0314 · ADR-0317 · ADR-0319 · ADR-0320 ·
  `supabase/migrations/20261219502000_books_export.sql` ·
  `supabase/tests/3200_books_export_test.sql`

## Context

The Spicy Meal ERP's ledger reports end with "export lines": every line of the general ledger
for a period, with its account, and the chart beside it, so an external auditor can test the
books in a spreadsheet of their own. Our general ledger page reads one account at a time
(0314's `erp.gl_account_lines`), and the trial balance only totals; neither gives the auditor
every line at once.

## Decision

1. **One read, `erp.gl_export_lines(actor, from, to)`**, on read on `finance.ledger`, organisation
   wide. It asks the books' period rule (`erp.assert_gl_period`: two calendar days, 1 to 366,
   never defaulted), runs `erp.book_books()` first as every books read does, and answers every
   line in the books' own order (entry, then line): the entry's number, day, source and what it
   books, a reversal's kind, a reference where there is one (a journal's number, a fixed asset's
   code), the account's code, both names and type, the amount signed (debit positive), and the
   codes of its facility, branch, supplier and cost centre. Codes, not ids, so the file reads
   without the database; the entry id is kept so a line can be found again.
2. **Over the edge** it is `GET /books/export?from&to`, answering `{lines}`, amounts whole
   halalas as everywhere.
3. **The console page "Auditor export"** (Finance & Accounting, replacing its "Soon" entry)
   chooses a first and a last month, both counted and up to twelve, defaulting to Riyadh's month;
   says how many entries and lines and whether debits equal credits, in BigInt; and downloads two
   CSV files made in the browser: the lines, debit and credit in separate riyal columns with a
   total row, and the chart in code order. Each starts with a byte-order mark and writes a
   formula-shaped cell with a leading apostrophe, as the reports' downloads do. Nothing is sent
   anywhere, and the page holds no timer and no write.

## Consequences

- An auditor gets every line of a year in one file; a period longer than 366 days is two files,
  by the books' own rule.
- The export is a read of what the books hold now: a month still open can change after it is
  downloaded. Closing the month first (ADR-0317) is the auditor's assurance, not the export's.
