# ADR-0146 — Lazywait's menu items, ready for mapping before they first sell

- **Status:** Proposed. On 2026-12-17 the owner answered M1 (§1). Built hidden, behind 0120's
  connection.
- **Date:** 2026-12-17
- **Requirements:** POS-P01 · INV-010 · PRG-014
- **Related:** ADR-0039 · ADR-0120 · ADR-0141 · ADR-0005 · invariants I-1, I-7, I-8 ·
  `supabase/migrations/20261218004000_lazywait_menu.sql`

## Context

0031 makes a till product when the first import names it, and ADR-0120's nightly pull imports
yesterday's sales under each item's Lazywait menu item id. A new dish is therefore first seen the
morning after its first sale. Its mapping can only be set from that day on, so its first sales
count against no ingredients, and the branch's usage reads short (ADR-0080's step 4).

Lazywait's MCP server reads its menu through `search_menu_items`: a part of a name, a category, or
neither, and at most 100 items an answer, with no next page and no tool that lists the categories.

## Decision

### §1 The owner's answer

**M1 — ready for mapping before they sell** (2026-12-17, decision card). The other options were
also to add each menu item to the item master as a finished product, reviewed as ADR-0141's raw
materials are, or to build nothing. With M1, each night new menu items appear among the till
products with their name and menu price, so the accountant maps them before their first sale.
Nothing is added to the item master.

### §2 What a night does

For each brand connected, after the raw materials, the edge asks `search_menu_items` for 100 items
with no filter. If that answer holds 100, it asks again for each category the items it has name,
100 each, up to 200 categories. It keeps each item's id, names, category name and price, and sends
them to `erp.sync_lazywait_menu()`, saying whether any answer held its full 100 (`capped`).

- A menu item not seen before is listed, and becomes the till product of its id, the code the sales
  pull already uses, unless the tills named that code before, in any case. It is made under 0031's
  own brand lock, so a file and a menu sync never make one code twice.
- A menu item whose names, category or price changed is updated, and the line says so.
- A till product the menu makes is named as the menu first names it, English or else Arabic, and is
  never renamed, as an import's is the one the first file gave.

### §3 What a night never does

A read cut at 100 cannot say what it missed, so a night never marks a menu item gone and never
retires a product. A menu item it missed still arrives with its first sale, as before.

A night maps nothing and moves no stock. It is recorded as by whoever connected Lazywait (ADR-0120
L1), who needs only read on Lazywait.

### §4 The price

The menu price is kept as Lazywait states it, VAT included (ADR-0039's UAT answer B), in whole
halalas, and only where the item states one price of its own. An item priced only by its sizes has
none. It is shown beside the product; nothing is worked out from it.

### §5 Who reads it

0031's `erp.till_products()` now also answers each product's menu price and category, and where it
was first seen; whoever reads till sales reads them. `erp.lazywait_menu_syncs()` is the nights'
history, on the same right.

## Consequences

- `erp.till_product` has a second origin: `first_decision_id` (an import) or `first_menu_sync_id`
  (a menu sync), exactly one. db:check's `till-sales-match-their-imports` asks each its own way.
- The field names of `search_menu_items`' answer are not published; the edge reads the likely
  ones, and the first night on staging must confirm them, as for ADR-0121, ADR-0140 and ADR-0141.

## Console addendum (2026-12-17)

The Lazywait page gains a "Menu from Lazywait" section for each connected brand: each night's
read, how many items Lazywait listed, how many were new or changed and how many became till
products, a failure in 0240's words, a note when the latest read stopped at Lazywait's 100, and
a link to Till sales, Products, where the new products wait among the unmapped. It offers no
write and holds no timer. The products list shows each product's menu price, VAT included, from
whole halalas without a float, and a dash where the menu states none
(`apps/console/test/lazywait.test.ts`).

## Addendum (2026-12-18): the fields Lazywait actually sends

The first read of staging's real menu showed what `search_menu_items` answers: `menu_item_id`,
`name`, both names under `names` (`{en, ar}`), `category_id`, `category` as text, and a price
per size under `prices` (`[{price_id, size, price}]`, riyals as a JSON number). The edge now
reads the Arabic name from `names.ar` and the menu price from the one size's price. An item sold
in more than one size has no one menu price, and shows none, as §2 already said of an item
priced only by its sizes. Nothing else changes: no size or picture is kept.
