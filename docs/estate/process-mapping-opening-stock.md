# Process mapping — opening stock import

- **Requirement:** MFG-012 says warehouse and factory workflows are "optimized and migrated
  through approved process mapping rather than copied without review"
- **Module:** Phase 4, module 17 ([consolidation plan](../program/consolidation-plan.md))
- **Decided by:** [ADR-0038](../adr/ADR-0038-opening-stock-import.md) (proposed), with the
  owner's decision O1 of 2026-12-16
- **Built in:** `supabase/migrations/20261216001700_opening_stock_import.sql`
- **Status:** a mapping for review, not yet approved. As for the earlier modules,
  operations' sign-off is a manual precondition of switching the module on
  ([Q-23](../program/open-questions.md))

The warehouse side is taken from this repository's record of it
([`process-mapping-stock.md`](./process-mapping-stock.md), which read
`import_opening_stock()` among the warehouse's stock functions). Its source was not read
again for this mapping.

---

| | Warehouse | ERP |
|---|---|---|
| What it does | Overwrites the stock counters from a spreadsheet | **Posts one count** through the stock seam (ADR-0029): what was found, the ledger the difference from the book |
| Items named by | Its own row layout | **Item code and pack key**, in the facility's brand, as a person writes them |
| A bad row | Not recorded here | **Every failing line named at once; nothing saved unless all pass** |
| Where it came from | Not recorded | **The file's name and SHA-256, the row count and who**, kept append-only with the count (ADR-0011 §2, §4) |
| An item that expires | Lots for factory items only | **Refused by name** until an opening can state an expiry per lot (O1) |
| A second file | Overwrites again | **A recount** of the items it lists; the others are left as they are |
| Who | Its role check | `inventory.stock` write at the facility, and items read |
| Where | Warehouse and factory counters | **A warehouse or factory**; a branch holds no stock record yet (Q-06) |

## For operations to confirm

1. The opening is counted on one day per facility, and the file is kept by the person who
   imported it, with the name and digest the console shows.
2. Expiring items are counted on the stock screens once opening stock can state an expiry,
   or, until then, received through purchase orders with their label dates.
3. The questions in ADR-0038 §6.
