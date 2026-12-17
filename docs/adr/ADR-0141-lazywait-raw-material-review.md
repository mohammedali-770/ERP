# ADR-0141 — Lazywait's raw materials, read each night and confirmed by the item keeper

- **Status:** Proposed. On 2026-12-17 the owner answered R1 (§1). Built hidden, behind 0120's
  connection.
- **Date:** 2026-12-17
- **Requirements:** INV-002 · INV-005 · PRG-014
- **Related:** ADR-0120 · ADR-0140 · ADR-0005 · invariants I-1, I-7, I-8 ·
  `supabase/migrations/20261218001000_lazywait_raw_materials.sql`

## Context

ADR-0140 brings Lazywait's suppliers into the ERP each night. Its S1 answer left the raw materials
for a person to confirm. An item's code, kind, base unit and brand never change once it is made
(0012), and a pack's size is fixed for good (I-7). Lazywait does not say what a pack holds. A raw
material guessed into the item master would therefore be wrong for good.

Lazywait's MCP server lists raw materials through `get_stock_levels` with `level` set to
`raw_material`: one row for each raw material at each branch or stock location, a page at a time.

## Decision

### §1 The owner's answer

**R1 — a review list in the ERP** (2026-12-17, decision card). The other options were to download
the list, edit it and import it back, or to skip raw materials altogether. With R1, each night the
list is read from Lazywait, and the item keeper confirms each raw material once in the ERP.

### §2 What a night does

For each brand connected, the edge reads every page of `get_stock_levels` for raw materials. If it
cannot read the whole list, it sends nothing and records the night as failed in its own words.
Rows for the same raw material at different places count as one. Then
`erp.sync_lazywait_raw_materials()` does the following, as by whoever connected Lazywait
(ADR-0120 L1), who needs only read on the connection:

- a raw material not seen before goes on the list as **new**, waiting for review, with Lazywait's
  names and the name of its unit as Lazywait shows it;
- one whose names or unit changed is updated, and the line says **changed**;
- one Lazywait no longer lists is kept and marked **gone**, and one listed again is **back**.

A night changes nothing in the item master. A list cut short at most marks raw materials gone, and
they come back the next night, so there is no limit on how many may go at once (unlike ADR-0140's
`too_many_leavers`). More than 5,000 raw materials fail the night as `too_many_raw_materials`.

### §3 What the item keeper does

Whoever may change items (`inventory.items`, write) reviews each raw material through
`erp.review_lazywait_raw_material()`. Whoever may read items reads the list. Each review states the
decision it was read against, `null` where none was made. Two people reviewing at once never both
act: the second is refused as stale (`lazywait_raw_material_review_stale`).

- **Add** it as a new item, through 0012's own `erp.create_item()`, as by the reviewer. The
  reviewer states its code, kind, base unit and both names; the kind is a raw ingredient,
  packaging, a cleaning supply or an operating supply. Optionally the reviewer also states one
  pack it is bought in, with its size, through 0012's `erp.add_item_unit()`. Every id 0012 is
  given is worked out from the review's own id, so a retry names the same ones.
- **Link** it to an active item of the same brand.
- **Skip** it, as nothing the ERP keeps.
- **Reopen** a review, which puts the raw material back on the list. Nothing is undone in the item
  master: an item that was added stays, and is retired by hand (0012) if it should not be there.

Only a waiting raw material is added, linked or skipped, and only a reviewed one is reopened.

### §4 What is kept

The sync log, its lines and the decisions are append-only, binding the owner too. The list itself
(`erp.lazywait_raw_material`) keeps each raw material under its brand and id for good, and equals
its latest sync line. `db:check` asks this (`lazywait-raw-materials-hold-together`), and also that
every review follows the one before it and made, or names, an item of its brand.

### §5 Not decided here

- What the link is used for later: an opening stock count, a supplier's price list or a recipe
  read from Lazywait. Each would be its own step.
- `get_stock_levels` has no published output schema. The edge accepts the field names it expects
  (§ edge addendum), and the first night on staging must confirm them before the switch-on.

## Edge addendum (2026-12-17)

The `lazywait` function gains a fifth read-only tool, `get_stock_levels`, asked with `level`
`raw_material`, 100 rows to a page, by its cursor. It reads every page or sends nothing; more than
200 pages, or more than 5,000 raw materials, is `too_many_raw_materials`. A row of another level is
left out. Only the raw material's id (`raw_material_id`, `source_id` or `id`), names (`name_en` or
`name`, and `name_ar`) and unit name (`unit_name`, `unit` or `uom`, or a unit's `name_en` or
`name`) cross; quantities, alert levels and places never do. Rows of one raw material keep their
first names and unit. These field names are a guess until the first night on staging confirms them.

The night reads raw materials last, after the suppliers.

- `GET /lazywait/raw-materials?brand_id` — the review list, for whoever reads items.
- `GET /lazywait/raw-material-syncs?brand_id[&before][&limit]` — the nights, newest first.
- `POST /lazywait/raw-materials/{id}/review` — `decision_id`, `brand_id`, `expected_decision_id`
  (`null` where none was made, never read from its absence), `outcome` and `reason` (`null` for
  none). A link or an addition states `item_id`. Only an addition's `code`, `item_kind`,
  `base_unit_key`, `name_en`, `name_ar`, `pack_unit_key` and `pack_factor` pass, the last two
  stated, `null` for no pack, and the factor as decimal text, never a JSON number. The actor is the
  token's person. A retry is answered on `lazywait_raw_material_decision_pkey`, and a review moved
  since it was read is `stale`.

## Console addendum (2026-12-17)

The Lazywait page gains a section, "Raw materials from Lazywait", under the supplier history, for
each connected brand. It shows when the list was last read (or why the last read failed) and the
raw materials waiting for review, with a switch to show the reviewed ones too. A raw material
Lazywait no longer lists is marked so.

Whoever may change items (the items screens' own rule, `ctx.writable`) is offered **Review** on a
waiting raw material and **Reopen** on a reviewed one. A review offers three choices:

- **Add as a new item.** The code is suggested from the English name (`RM-` and its letters and
  digits) and the storage unit from Lazywait's unit name, matched by key, symbol or name in either
  language. Both names start from Lazywait's. The kind is one of 0210's four. A pack is optional,
  and if chosen it is stated with its size. All of this is checked before sending: the code by
  0012's pattern, the pack size by the edge's pattern, never the storage unit, and more than
  nothing.
- **Link to an item I have.** The brand's active items are read once, when this is first chosen.
- **Skip.**

Each review states the decision the list read (`null` where none was made). A lost review is
known by its own id when the list is read again. No part of the section holds a timer. Every
refusal of 0210's route, and an item name already taken, is worded in both languages
(`apps/console/test/lazywait.test.ts`).
