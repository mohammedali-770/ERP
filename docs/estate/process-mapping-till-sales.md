# Process mapping — till sales

- **Requirement:** MFG-012 says warehouse and factory workflows are "optimized and migrated
  through approved process mapping rather than copied without review"
- **Module:** Phase 4, module 18, POS import ([consolidation plan](../program/consolidation-plan.md))
- **Decided by:** [ADR-0039](../adr/ADR-0039-till-sales.md) (proposed), on the eight
  recommendations S1 to S8 put to the owner on 2026-12-16
- **Built in:** `supabase/migrations/20261216001800_till_sales.sql`
- **Status:** a mapping for review, not yet approved. As for the earlier modules,
  operations' sign-off is a manual precondition of the migration that promotes
  `sales.till_sales` ([Q-23](../program/open-questions.md))

The warehouse system's design was read from its current copy, through git only:
- the tables and routes: `pos_products`, `pos_product_components`, `pos_uploads`,
  `pos_sales`, `import_pos_sales()`, `branch_food_cost()` and `branch_usage()`
  (`20261005090000_accounting_export_pos_sales.sql`);
- the screen: `src/components/Accountant/BranchSales.tsx` (500 lines) and `src/lib/sheet.ts`;
- `docs/SYSTEM.md` §8.16, "Branch sales".

**Nothing is migrated here.** Sales already uploaded to the warehouse can be imported again
from the tills' own files.

---

## Uploading a file

| | Warehouse | ERP |
|---|---|---|
| Who | Accountant, administrator | **A right of its own**, `sales.till_sales` (S8). The seed: the accountant imports |
| A branch the file names | Matched by code, then by name; **unknown branches skipped**, listed after | **Matched in the console**, by the person where the name is not a code, **or left out on purpose** and recorded with its row count (S6). A row naming no branch refuses the file |
| A branch's brand | Not asked | **One brand's tills a file** |
| VAT | A box: "amounts include VAT (15%)", taken out before storing | **The rate the amounts include, stated on the import**; each line keeps what the file said and the amount without VAT, rounded once a line (S2) |
| Amounts | `numeric`, rounded to 2 places | **Whole halalas**, never a float |
| A day | `YYYY-MM-DD` or day first, read in the browser | **`YYYY-MM-DD` at the database**, from 2000, never after today at the branch; 30 February is refused |
| A refund | A negative quantity, kept | **The same** |
| Size | Up to 50,000 rows | **The same**, over at most 366 days |
| A day already uploaded | **Its sales deleted** and replaced | **Replaced, and the earlier file kept** (S3): the day stands on the latest import |
| A product not seen before | Added, by code without case | **The same**, its id derived from brand and code, so a retry adds none |

## Mapping a till product

| | Warehouse | ERP |
|---|---|---|
| What a sale uses | Items and quantities "in the unit the branch orders", edited in place | **A decision in force from a sale day** (S5): items in one of their packs, with who, when and why |
| Changing it | Changed every past period's figures | **From a day on.** Last month keeps last month's mapping |
| Dating it back | Not a question: there was one mapping | **Allowed**, so a product's sales imported before it was mapped count; recorded like any decision |
| Uses nothing of ours | No components | **Cleared from a day** |

## Reading it

| | Warehouse | ERP |
|---|---|---|
| Sales per branch | Sales, charged, food cost and its %, theoretical cost and gap | **Sales without VAT, and the part with no mapping on its day.** Charged and cost wait for module 16 and the freeze (S7) |
| Per item, for a branch | Should-have-used against received, valued at average cost | **The same in quantities**, received as module 12 counts it, on the receipt's day (S7) |
| Per product | The list of till products | **Also what each sold in a period**, for a branch or all |
| Stock | None at a branch | **None** (S4, Q-06) |
