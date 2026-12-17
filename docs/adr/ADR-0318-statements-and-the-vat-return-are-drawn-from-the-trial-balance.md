# ADR-0318 — The statements and the VAT return are drawn from the trial balance

- **Status:** Proposed. The sixth step of the books (the Spicy Meal merge plan, Phase F4).
- **Date:** 2026-12-17
- **Requirements:** FIN-001 · FIN-004 · PRG-014
- **Related:** ADR-0313 · ADR-0314 · ADR-0317 · `apps/console/src/statements.ts` ·
  `apps/console/src/screens/FinancialStatements.tsx` · `apps/console/test/statements.test.ts`

## Context

The Spicy Meal ERP draws its profit and loss, balance sheet and VAT return from its ledger. Ours
already answers a trial balance for any period of up to 366 days (ADR-0314). Each account in it
carries its type and statement group (ADR-0313). It also carries what it held before the period,
its debits and credits, and what it held after.

## Decision

1. **No new route and no migration.** The console draws every statement from
   `GET /books/trial-balance`, on read on `finance.ledger`, organisation-wide. Reading it books
   what the records hold first (ADR-0316).
2. **Profit and loss** covers a month, its quarter or the year to date. It is built from each
   income, cost and expense account's movement in the period, in the chart's groups:
   - Sales less cost of sales gives gross profit.
   - Operating expenses and depreciation come off, and other income is added, giving operating profit.
   - Finance costs come off, giving profit before zakat.
   - Zakat comes off, giving net profit.
3. **The balance sheet** stands at a month's end, from each account's balance after the period:
   - Assets, liabilities and equity are shown in their groups.
   - Profit not yet carried to retained earnings is shown on its own line under equity.
   - The page says plainly when the two sides differ.
4. **The VAT return** covers a month or its quarter. It is the books' VAT_OUTPUT credits less
   debits, less VAT_INPUT's debits less credits. Sales before VAT are shown beside it. Nothing is
   sent to ZATCA; e-invoicing stays a later wave.
5. All sums are BigInt over whole halalas.

## Not yet

- Carrying the year's profit to retained earnings is done by a journal (ADR-0317), not automatically.
- Statements by branch or cost centre, a comparison with the period before, and a download.
