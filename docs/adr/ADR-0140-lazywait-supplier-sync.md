# ADR-0140 — Suppliers kept in step with Lazywait each night, through its MCP server

- **Status:** Proposed. On 2026-12-17 the owner answered S1 (§1). Built hidden, behind 0120's
  connection.
- **Date:** 2026-12-17
- **Requirements:** PRC-005 · IAM-008 · SEC-008 · PRG-014
- **Related:** ADR-0120 · ADR-0121 · ADR-0026 · ADR-0005 · invariants I-1, I-8 ·
  `supabase/migrations/20261218000100_lazywait_suppliers.sql`

## Context

ADR-0120 connects a brand to Lazywait's MCP server, and ADR-0121 keeps the ERP's people in step
with its staff list. The same server lists the suppliers the business buys from through
`list_suppliers`: name, type, approval status, payment terms, rating and suspension dates, a page
at a time, with contact details only when the business shares them. `get_supplier_items` lists
what each supplier supplies: items, raw materials and add-ons.

Every supplier for the release would otherwise be typed into the ERP by hand.

## Decision

### §1 The owner's answer

**S1 — suppliers nightly, raw materials reviewed** (2026-12-17, decision card). Suppliers come in
each night the way staff do. Raw materials come in as a suggested list that the item keeper
confirms once each, with a unit and a pack (S2, a later step, not built here). A supplier needs
only a name and payment terms before it can be bought from. An item's base unit and a pack's
factor never change once set (0012), so a wrong guess there would stay for good.

### §2 What a night does

For each brand connected, the edge reads Lazywait's whole list of active suppliers. If it cannot
read the whole list, it sends nothing and records the night as failed in its own words. Then
`erp.sync_lazywait_suppliers()` does the following, as by whoever connected Lazywait (ADR-0120 L1).
0016 asks that person for write on suppliers, and 0120 asks them for read on the connection, so a
right taken away stops the sync.

- A Lazywait supplier not yet linked is **linked** to the active ERP supplier with the same
  English name (in any case) or the same Arabic name. If there is none, it is **added** through
  0016's `erp.create_supplier()`, under the code `LW-` followed by twelve upper-case hexadecimal
  digits worked out from the brand and the Lazywait id.
- A linked supplier that is no longer on the list, and is not linked from another brand, is
  **retired** through 0016's `erp.change_supplier_status()`. Orders already placed with it can
  still be received, invoiced and paid (0016).
- A supplier a sync retired is **reinstated** when it is back on the list. A supplier somebody
  retired by hand stays retired: the sync tells them apart by the supplier decision the supplier's
  status stands on.

### §3 What it does not do

- **It never renames a supplier or rewrites its terms.** The supplier master is the
  administrator's. Where Lazywait gives only one name, that name serves both languages.
- **It carries no contact detail.** A contact person, a phone or an e-mail is personal data. The
  ERP keeps it only where 0016 can erase it (SEC-008), and the edge drops it before anything
  reaches the database.
- **It never guesses.** A supplier is skipped and listed by line when it has no name, or when
  its name is already held by an ERP supplier linked to another Lazywait supplier. A supplier
  that cannot be reinstated because another active supplier has taken its name meanwhile is left
  retired and listed the same way.
- **It takes terms only as whole days.** Payment terms Lazywait states as 0 to 365 whole days are
  kept. Where it states none, the supplier is added with 30 days, the console's own proposal, and
  the line says `payment_terms_assumed`.
- **It never empties the supplier list.** A night that would retire more than half of the active
  linked suppliers is refused whole and recorded as failed with `too_many_leavers`, as 0160's is.

### §4 Records

- `erp.lazywait_supplier_sync_log` is append-only, with one row per brand per night: its
  connection, how many suppliers Lazywait listed, and why it failed if it failed.
- `erp.lazywait_supplier_line_log` is append-only, with one line per supplier the night changed
  or skipped: the outcome, the reason, the supplier and the 0016 supplier decision it made. A
  line's decision id comes from the sync and the line, so a retry names the same decision.
- `erp.lazywait_supplier` is the link from a Lazywait supplier to an ERP supplier, written once
  and kept, stamped with the sync that made it.

Whoever reads suppliers (`procurement.suppliers`, read) reads the syncs and their lines.

### §5 Hidden

The sync runs only for a brand that 0120 has connected, and 0120's `sales.lazywait` capability
ships hidden. While it stays hidden, nothing pulls.

## Edge addendum (2026-12-17)

The night route `POST /lazywait/pull` pulls yesterday's till sales, then syncs the staff, then the
suppliers, reading the targets again before each, so every step uses any token pair stored before
it. `list_suppliers` is the fourth and last tool in `ONLY_TOOLS`, asked with
`approval_status: active`, 100 at a time, following `next_cursor`, up to 2,000 suppliers. Only the
id, the two names and the payment terms are kept from each row; a row that says it is not active
is left out whatever the filter asked. Payment terms are kept only as 0 to 365 whole days, from a
whole number or text such as `30`, `30 days` or `Net 30`; anything else is sent as `null`, never
rounded. Contacts, the rating and the rest are dropped before anything reaches the database. If a
page cannot be read, or the list runs past 2,000, the night is recorded as
`lazywait_answer_unreadable` or `too_many_suppliers` and nothing is sent. A refusal from 0200 is
recorded as `refused_by_suppliers`. The console reads `GET /lazywait/supplier-syncs?brand_id` and
`GET /lazywait/supplier-syncs/{sync_id}/lines` as the token's person.

## Console addendum (2026-12-17)

The Lazywait connection page shows a "Suppliers from Lazywait" history under the staff history,
for each connected brand. It has one line per night with the time read, the outcome or the reason
it failed, and how many suppliers were listed, added, retired, reinstated and skipped. Details
opens that night's lines: each supplier's name and code as they stand now, and what happened to
it, or why it was skipped or given 30 days' terms. The page reads the history when it opens and
when asked for more, never on a timer, and offers no write: suppliers change only through the
night's sync, or by hand on the suppliers page. Every outcome and reason 0200 records is worded in
English and Arabic, and the console's tests read both lists from the migration.

## Consequences

- Suppliers for the release come from Lazywait instead of being typed in. VAT and commercial
  registration numbers, and contacts, are still added by hand where they are needed.
- What Lazywait's `list_suppliers` answers has not yet been read from a live account: the tool
  declares no output shape. The edge step must check the real fields (the id, both names, and the
  form of the payment terms) on staging before the pull is switched on.
