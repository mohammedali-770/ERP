-- 0030 · Opening stock import — what a warehouse or factory holds on its first day, from a file
--
-- Requirements: PRG-013 · INV-006 · INV-007 · IAM-006 · IAM-008 · CAP-P04 · PRG-014
-- ADR-0011 §1, §2, §4 · ADR-0029 · ADR-0037 · ADR-0038 (proposed) · invariants I-6, I-7, I-8
--
-- Phase 4, module 17. Nothing is migrated from the warehouse system (consolidation plan): its
-- data is demo data, discarded. So the ERP's stock begins with what staff count on the first
-- day, and a store holds hundreds of items: typed one line at a time on the count form, that is
-- a day's work and a day's mistakes. The warehouse's import_opening_stock() overwrote its stock
-- counters in place from a spreadsheet, and recorded nothing of where the figures came from
-- (docs/estate/process-mapping-stock.md). Written fresh here.
--
-- AN OPENING IS A COUNT. The process mapping for stock already says so: "Opening stock arrives
-- as a count (module 17's import posts one)." A count is what was found, the ledger posts the
-- difference from the book, and every rule 0020 holds for a count holds here, in 0020's words.
-- So this adds no stock decision kind and does not touch erp.post_stock(), which module 14
-- (0029) owns and replaces: the route calls it as it is.
--
-- What the route adds to a count entered on the form:
--   * rows by ITEM CODE AND PACK, as a person writes them in a spreadsheet, resolved here in the
--     facility's brand, never by an id typed into a file;
--   * EVERY FAILING LINE NAMED AT ONCE, by the file's own line number, and nothing saved unless
--     every line passes, as 0012's and 0016's imports do;
--   * PROVENANCE (ADR-0011 §2, §4): the file's name and its SHA-256, kept with the count in
--     erp.opening_stock_import_log, so a figure can be traced to the file it came from and the
--     file shown to be the one kept.
--
-- The owner's decision of 2026-12-16 (ADR-0038, O1): AN ITEM THAT EXPIRES IS REFUSED, by name.
-- A count that raises stock begins a lot of unknown expiry (0029), which is never told about and
-- goes out last: for food that is a safety risk. So an item with a lot rule waits until opening
-- stock can state an expiry per lot, which needs 0029's seam and is done with module 14.
--
-- The right is inventory.stock's write at the facility, as a count's, with items' read, since
-- the file names items. Nothing new to switch on.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- The import log (ADR-0011 §2, §4) — append-only
-- ---------------------------------------------------------------------------

create table erp.opening_stock_import_log (
  -- The count's own decision id: one import is one count.
  decision_id  uuid        not null constraint opening_stock_import_log_pkey primary key,
  seq          bigint      generated always as identity constraint opening_stock_import_log_seq_key unique,
  facility_id  uuid        not null,
  -- As the person's computer named it; for finding the file, not for trusting it.
  file_name    text
    constraint opening_stock_import_file_name_is_valid check (length(btrim(file_name)) between 1 and 255),
  -- What identifies the file: lower-case hex, as the console's crypto.subtle digest is written.
  file_sha256  text        not null
    constraint opening_stock_import_file_sha256_is_valid check (file_sha256 ~ '^[0-9a-f]{64}$'),
  row_count    integer     not null
    constraint opening_stock_import_row_count_is_valid check (row_count between 1 and 500),
  -- B-11: never nulled, never cascaded.
  actor_id     uuid        not null constraint opening_stock_import_actor_is_a_person
                             references erp.person (person_id) on delete no action,
  recorded_at  timestamptz not null default now(),
  -- The count it was posted as, at the same facility.
  constraint opening_stock_import_is_a_stock_decision foreign key (decision_id, facility_id)
    references erp.stock_decision (decision_id, facility_id) on delete no action
);

comment on table erp.opening_stock_import_log is
  'Append-only record of every opening stock import (ADR-0011 §2, §4, ADR-0038): the count it was posted as, the file''s name and SHA-256, how many rows, and who.';

create index ix_opening_stock_import_log_facility on erp.opening_stock_import_log (facility_id, seq);

-- In the words db-check's runtime probe reads, as 0020's.
create or replace function erp.opening_stock_import_log_is_append_only()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception
    '% is append-only (INV-007): % denied on %',
    tg_table_name, tg_op, tg_table_name
    using errcode = 'restrict_violation',
          hint = 'An opening is corrected by counting again. The record of the file it came from is not unmade.';
end;
$$;

create trigger opening_stock_import_log_append_only
  before update or delete or truncate on erp.opening_stock_import_log
  for each statement
  execute function erp.opening_stock_import_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The write route (CAP-P04, IAM-006) — the runtime's only way in
-- ---------------------------------------------------------------------------

-- p_rows is 1 to 500 objects, one per line of the file: item_code, unit_key (the pack it was
-- counted in), quantity (decimal text, as the count form sends it; 0 where none was found), and
-- line (the file's own line number, for the answer; the row's place when absent). One line per
-- item and pack; an item counted in two packs is two lines, added together, as on the count form.
--
-- p_counted_at is NULL for now, or the moment counted, as 0020's count route takes it.
--
-- Answers {decision_id, lines, items}. A retry with the same decision id answers 23505 on
-- stock_decision_pkey from erp.assert_stock_decision_is_new(), before any line is read, so the
-- edge confirms it through erp.get_stock_decision() as it does a count's.
create or replace function erp.import_opening_stock(
  p_decision_id uuid,
  p_facility_id uuid,
  p_counted_at  timestamptz,
  p_file_name   text,
  p_file_sha256 text,
  p_rows        jsonb,
  p_reason      text,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  f        erp.facility;
  v_brand  uuid;
  r        record;
  v_line   text;
  v_code   text;
  v_key    text;
  v_qty    text;
  v_item   erp.item;
  v_unit   erp.item_unit;
  v_seen   jsonb  := '{}'::jsonb;
  v_errors text[] := '{}';
  v_lines  jsonb  := '[]'::jsonb;
  v_items  uuid[] := '{}';
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'write', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);

  -- 0020's facility rules, in its words, before any line is read: a file sent to a branch
  -- would otherwise be answered line by line with "no item", which says nothing of why.
  perform erp.assert_stock_facility_named(p_facility_id);
  f := erp.assert_facility_open(p_facility_id);
  if f.facility_type = 'branch' then
    raise exception 'branch % holds no stock record yet: a branch''s business day opens with its shift, and is still to be decided (Q-06)', f.code
      using errcode = 'restrict_violation', constraint = 'stock_branch_business_day_undecided',
            hint = 'Warehouse and factory stock is recorded now. Branch stock follows once a branch''s business day is decided.';
  elsif f.facility_type not in ('warehouse', 'factory') then
    raise exception 'facility % is an %, and holds no stock', f.code, f.facility_type
      using errcode = 'restrict_violation', constraint = 'stock_facility_holds_no_stock';
  end if;
  v_brand := erp.item_facility_brand(f.facility_id);

  if p_file_sha256 is null or p_file_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'an import names its file by its SHA-256, written as 64 lower-case hex digits'
      using errcode = 'invalid_parameter_value', constraint = 'opening_stock_import_file_sha256_is_valid';
  end if;
  if p_file_name is not null and length(btrim(p_file_name)) not between 1 and 255 then
    raise exception 'a file name is 1 to 255 characters'
      using errcode = 'invalid_parameter_value', constraint = 'opening_stock_import_file_name_is_valid';
  end if;
  -- 0020's limit on a decision's lines: one import is one count.
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 500 then
    raise exception 'an opening stock import holds 1 to 500 rows'
      using errcode = 'invalid_parameter_value', constraint = 'opening_stock_import_shape',
            hint = 'Split a longer file: each part is a count of the items it lists, and the others are left as they are.';
  end if;

  for r in select e.value as row, e.ordinality as ord
             from jsonb_array_elements(p_rows) with ordinality as e
            order by e.ordinality
  loop
    v_line := r.ord::text;
    if jsonb_typeof(r.row) <> 'object' then
      v_errors := v_errors || ('line ' || v_line || ': a row is an object');
      continue;
    end if;
    v_line := coalesce(nullif(btrim(r.row ->> 'line'), ''), v_line);
    v_code := erp.normalise_item_code(r.row ->> 'item_code');
    v_key  := nullif(lower(btrim(r.row ->> 'unit_key')), '');
    v_qty  := btrim(r.row ->> 'quantity');

    if v_code is null then
      v_errors := v_errors || ('line ' || v_line || ': the item code is missing');
      continue;
    end if;
    select * into v_item from erp.item i where i.code = v_code and i.brand_id = v_brand;
    if not found then
      v_errors := v_errors || ('line ' || v_line || ': no item ' || v_code || ' in ' || f.code || '''s brand');
      continue;
    end if;
    -- An opening is new work on an item (ADR-0029's consequences): a retired one takes none.
    if v_item.status <> 'active' then
      v_errors := v_errors || ('line ' || v_line || ': item ' || v_code || ' is retired and admits no new work');
      continue;
    end if;
    -- O1: an item that expires waits for an expiry per lot (ADR-0038). The rule's own key,
    -- shared and held to commit, as 0029's receipt takes it: a rule set while this reads waits
    -- for the count, and one set before is read after it (found in review).
    perform pg_advisory_xact_lock_shared(hashtextextended('erp.lot_rule:' || v_item.item_id::text, 0));
    if exists (select 1 from erp.lot_rule l where l.item_id = v_item.item_id and l.warning_days is not null) then
      v_errors := v_errors || ('line ' || v_line || ': ' || v_code
        || ' expires, and opening stock cannot yet state its expiry (ADR-0038, O1)');
      continue;
    end if;

    if v_key is null then
      v_errors := v_errors || ('line ' || v_line || ': the pack is missing: write ' || v_item.base_unit_key
        || ' for the base unit');
      continue;
    end if;
    select * into v_unit from erp.item_unit u
     where u.item_id = v_item.item_id and u.unit_key = v_key and u.status = 'active';
    if not found then
      v_errors := v_errors || ('line ' || v_line || ': ' || v_code || ' has no pack ' || v_key || ' in use. In use: '
        || (select string_agg(u.unit_key || case when u.factor = 1 then '' else ' (' || trim_scale(u.factor)::text || ' '
                                 || v_item.base_unit_key || ')' end, ', ' order by u.factor, u.unit_key)
              from erp.item_unit u where u.item_id = v_item.item_id and u.status = 'active'));
      continue;
    end if;
    if v_seen ? v_unit.item_unit_id::text then
      v_errors := v_errors || ('line ' || v_line || ': ' || v_code || ' in ' || v_key || ' is already on line '
        || (v_seen ->> v_unit.item_unit_id::text) || ': add the quantities together');
      continue;
    end if;
    v_seen := v_seen || jsonb_build_object(v_unit.item_unit_id::text, v_line);

    -- 0020's pattern, so nothing reaches the seam that it would refuse by its place in the list.
    if coalesce(jsonb_typeof(r.row -> 'quantity'), '') <> 'string' or v_qty !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$' then
      v_errors := v_errors || ('line ' || v_line || ': a quantity is a number with up to twelve digits and six decimal places, written with a point');
      continue;
    end if;
    if v_qty::numeric * v_unit.factor <> round(v_qty::numeric * v_unit.factor, 6) then
      v_errors := v_errors || ('line ' || v_line || ': ' || v_qty || ' ' || v_key || ' is past six decimal places in '
        || v_item.base_unit_key || ': enter it in a larger pack, or in the base unit');
      continue;
    end if;
    if v_qty::numeric * v_unit.factor >= 1e12 then
      v_errors := v_errors || ('line ' || v_line || ': ' || v_qty || ' ' || v_key || ' is more than any store holds');
      continue;
    end if;

    v_lines := v_lines || jsonb_build_array(jsonb_build_object('item_unit_id', v_unit.item_unit_id, 'quantity', v_qty));
    if not (v_item.item_id = any (v_items)) then
      v_items := v_items || v_item.item_id;
    end if;
  end loop;

  if cardinality(v_errors) > 0 then
    raise exception 'opening stock import refused: % line(s) failed and nothing was saved', cardinality(v_errors)
      using errcode = 'invalid_parameter_value', constraint = 'opening_stock_import_refused',
            detail = array_to_string(v_errors[1:50], E'\n');
  end if;

  -- 0020's seam, as it stands: every count rule — a moment not in the future nor before the
  -- facility's record, nor at a movement's minute — is its, in its words.
  perform erp.post_stock(p_decision_id, 'count', f.facility_id, p_counted_at, v_lines, null,
                         p_reason, null, p_actor_id, p_decided_at);

  insert into erp.opening_stock_import_log (decision_id, facility_id, file_name, file_sha256, row_count, actor_id)
  values (p_decision_id, f.facility_id, nullif(btrim(p_file_name), ''), p_file_sha256,
          jsonb_array_length(p_rows), p_actor_id);

  return jsonb_build_object('decision_id', p_decision_id, 'lines', jsonb_array_length(v_lines),
                            'items', cardinality(v_items));
end;
$$;

-- ---------------------------------------------------------------------------
-- The gated read
-- ---------------------------------------------------------------------------

-- The imports made at one facility, newest first, with the count each was posted as. Stock is
-- read at one facility (0020), so this is too. Each count's lines are erp.get_stock_decision()'s.
create or replace function erp.opening_stock_imports(
  p_actor_id    uuid,
  p_facility_id uuid
)
returns table (
  decision_id uuid, seq bigint, occurred_at timestamptz, business_date date, file_name text, file_sha256 text,
  row_count integer, reason text, actor_id uuid, recorded_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_stock_facility_named(p_facility_id);

  return query
  select o.decision_id, o.seq, d.occurred_at, d.business_date, o.file_name, o.file_sha256, o.row_count, d.reason,
         o.actor_id, o.recorded_at
    from erp.opening_stock_import_log o
    join erp.stock_decision d on d.decision_id = o.decision_id
   where o.facility_id = p_facility_id
   order by o.seq desc
   limit 200;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

-- erp_app gets no privilege on the log: it writes through the route and reads through the read.
grant execute on function
  erp.import_opening_stock(uuid, uuid, timestamptz, text, text, jsonb, text, uuid, timestamptz),
  erp.opening_stock_imports(uuid, uuid)
to erp_app;

-- erp_read keeps 0002's default SELECT on the log, for reporting.

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

-- Policies mirror grants and never widen them (0008's rule): erp_app has no grant here.
alter table erp.opening_stock_import_log enable row level security;
alter table erp.opening_stock_import_log force row level security;
create policy erp_read_all on erp.opening_stock_import_log for select to erp_read using (true);
