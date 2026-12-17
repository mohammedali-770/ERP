-- 0312 · A new item's code is never another item's barcode
--
-- Requirements: INV-001
-- ADR-0300 (addendum of 2026-12-17) · the Spicy Meal merge plan, Phase E
--
-- 0300 refused a barcode that is another item's code, because a scan finds an item by its
-- barcode first and its code second, so one would hide the other. The reverse was left open:
-- an item created with a code that is already some item's barcode (found in review). A scan of
-- that code, or the code typed into an item finder, then found the barcode's item.
--
-- WHAT CHANGES
--   A row trigger before an item is inserted, under 0300's own advisory lock, refuses a code
--   that is any item's barcode, compared as 0300 compares them (the code against the barcode
--   upper-cased). Every path that makes an item, erp.create_item() and whatever calls it,
--   passes through it; an item's code never changes (0012's guard), so inserting is enough.
--   The shared lock means a barcode set and an item created at once see each other.

create or replace function erp.item_code_is_no_barcode()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_owner text;
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.item_barcode', 0));
  select i.code into v_owner
    from erp.item_barcode b join erp.item i on i.item_id = b.item_id
   where upper(b.barcode) = new.code;
  if found then
    raise exception '% is the barcode of %', new.code, v_owner
      using errcode = 'check_violation', constraint = 'item_code_is_no_barcode',
            hint = 'A scan finds an item by its barcode first and its code second, so one would hide the other.';
  end if;
  return new;
end;
$$;

create trigger item_code_is_no_barcode
  before insert on erp.item
  for each row execute function erp.item_code_is_no_barcode();

revoke execute on all functions in schema erp from public;
