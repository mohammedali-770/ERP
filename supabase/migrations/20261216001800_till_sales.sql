-- 0031 · Till sales — what each branch sold, imported from its tills, and what it should have used
--
-- Requirements: INV-010 · RPT-010 · IAM-003 · IAM-006 · IAM-008 · CAP-P02 · CAP-P04 · PRG-014 · POS-P01
-- ADR-0005 · ADR-0012 · ADR-0027 · ADR-0035 · ADR-0039 (proposed) · invariants I-7, I-8
--
-- Phase 4, module 18. The warehouse's accountant uploaded the tills' sales export (a CSV or
-- Excel file from Lazywait, one row per date, branch and product). import_pos_sales() matched
-- each row's branch by code, then by name, SKIPPED every row whose branch it did not know, added
-- the till products it had not seen, and DELETED the sales already held for every branch and day
-- in the file before inserting the new ones, so nobody could say what an earlier file had said.
-- Each till product was mapped once, in place, to what one sale uses of our items
-- (pos_product_components), so a mapping changed today changed every month's figures. Written
-- fresh here (docs/estate/process-mapping-till-sales.md).
--
-- The recommendations put to the owner on 2026-12-16 (ADR-0039, S1 to S8), built here while the
-- answers are awaited; each is a recorded decision, so a different answer changes a route, not
-- the history:
--   S1  THE ACCOUNTANT UPLOADS LAZYWAIT'S SALES EXPORT BY HAND, one row per day, branch and
--       product. Nothing here talks to Lazywait: the console reads the file and sends its rows.
--   S2  AMOUNTS ARE KEPT WITHOUT VAT, in whole halalas. An import states the VAT rate its
--       amounts include, 0 when they are net, and each line keeps what the file said beside
--       what it comes to without VAT.
--   S3  A FILE FOR A BRANCH AND DAY ALREADY IMPORTED REPLACES ITS FIGURES, and the earlier file
--       is kept. Every import is an append-only decision with its lines; which import stands
--       for a branch's day is a projection stamped with it (I-8).
--   S4  SALES MOVE NO STOCK. No branch holds a stock record until its business day is decided
--       (Q-06, ADR-0029 §7), so a sale has nothing to take from. Reporting only.
--   S5  A TILL PRODUCT'S MAPPING IS A DECISION, IN FORCE FROM A DAY: what one sale uses of our
--       items, each in one of its packs (I-7). A sale counts by the mapping in force on its own
--       day, so last month keeps last month's mapping. A mapping may be dated back, because the
--       sales of a new product arrive before anyone maps it; who did so, and when, is recorded.
--   S6  NO ROW IS SKIPPED UNSEEN. Every row names a branch the console matched, by the person's
--       choice where the file's name for it was not a code; a branch deliberately left out is
--       listed on the import with its row count. A row naming no branch refuses the file.
--   S7  WHAT SALES SHOULD HAVE USED, AGAINST WHAT ARRIVED, IN QUANTITIES. Per branch and item:
--       the sales, through their mappings, beside what module 12 counts as received usable.
--       Valuing it at cost is costing's (module 16); nothing here is a food cost.
--   S8  A RIGHT OF ITS OWN, sales.till_sales, organisation-wide only: the accountant imports and
--       maps, the general manager reads (the seed's business, and the owner's in a real one).
--
-- IDS. An import's decision id is minted by the console (I-1, ADR-0005) and is its idempotency
-- key. A till product is created by the first import that names it, under an id derived from its
-- brand and code, so a retried import cannot mint a second one.
--
-- THE BRANCH'S DAY is the day the file says, as the tills closed it. A branch has no business
-- day in this system yet (Q-06); a till's day is the till's.
--
-- The module ships HIDDEN, as every module's does.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- The imports (S1 to S3, S6, IAM-008, I-8) — append-only, one row per file imported
-- ---------------------------------------------------------------------------

create table erp.till_sales_import_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key.
  decision_id        uuid        primary key,
  seq                bigint      generated always as identity constraint till_sales_import_decision_seq_key unique,
  kind               text        not null
    constraint till_sales_import_decision_kind_is_known check (kind = 'sales_imported'),
  -- The brand whose tills the file is from: every branch it names is one of the brand's.
  brand_id           uuid        not null constraint till_sales_import_decision_brand_exists
                                   references erp.brand (brand_id) on delete no action,
  file_name          text        not null
    constraint till_sales_import_file_name_is_canonical check (file_name = btrim(file_name)
      and length(file_name) between 1 and 255),
  -- S2: the VAT rate, in basis points, that the file's amounts INCLUDE; 0 when they are net.
  amounts_vat_bp     integer     not null
    constraint till_sales_import_vat_is_known check (amounts_vat_bp between 0 and 10000),
  first_day          date        not null,
  last_day           date        not null,
  -- The rows sent, every one naming a branch, before they are added up per branch, day and
  -- product into lines.
  row_count          integer     not null
    constraint till_sales_import_row_count_is_bounded check (row_count between 1 and 50000),
  -- S6: the file's names for branches deliberately left out, each with how many rows it had:
  -- [{"label": text, "rows": integer}], none twice.
  left_out           jsonb       not null
    constraint till_sales_import_left_out_is_a_list check (jsonb_typeof(left_out) = 'array'),
  left_out_row_count integer     not null
    constraint till_sales_import_left_out_rows_are_counted check (left_out_row_count >= 0),
  note               text
    constraint till_sales_import_note_is_canonical check (note is null
      or (note = btrim(note) and length(note) between 1 and 500)),
  -- B-11: never nulled, never cascaded.
  actor_id           uuid        not null constraint till_sales_import_decision_actor_is_a_person
                                   references erp.person (person_id) on delete no action,
  decided_at         timestamptz not null,
  recorded_at        timestamptz not null default now(),
  constraint till_sales_import_days_are_a_period check (first_day <= last_day and last_day - first_day < 366
    and first_day >= date '2000-01-01'),
  -- Targets: a line, a day and a product name an import of their own brand.
  constraint till_sales_import_decision_of_brand unique (decision_id, brand_id)
);

comment on table erp.till_sales_import_decision is
  'Append-only record of every till sales file imported (INV-010, POS-P01, ADR-0039 S1 to S3): who, when, which file, the VAT its amounts include, and the branches deliberately left out. Its lines are erp.till_sale_line; which import stands for a branch''s day is erp.till_sales_day.';

-- ---------------------------------------------------------------------------
-- The till products (S5) — created by the import that first names them
-- ---------------------------------------------------------------------------

create table erp.till_product (
  -- Derived from the brand and the code by erp.till_product_id(): one per code, whoever
  -- imports it first, and the same again on a retry.
  till_product_id   uuid primary key,
  brand_id          uuid not null constraint till_product_brand_exists
                           references erp.brand (brand_id) on delete no action,
  -- As the tills spell them. The code is the product's identity, compared without case; the
  -- name is the one the first file gave, a label and nothing more.
  code              text not null
    constraint till_product_code_is_canonical check (code = btrim(code) and length(code) between 1 and 100),
  name              text not null
    constraint till_product_name_is_canonical check (name = btrim(name) and length(name) between 1 and 200),
  first_decision_id uuid not null,
  constraint till_product_first_seen foreign key (first_decision_id, brand_id)
    references erp.till_sales_import_decision (decision_id, brand_id),
  constraint till_product_of_brand unique (till_product_id, brand_id)
);

comment on table erp.till_product is
  'A product the tills sell, as they name it (POS-P01). Created by the first import that names it, never changed, never deleted; what one sale of it uses is erp.till_mapping_decision.';

create unique index till_product_code_once on erp.till_product (brand_id, lower(code));

-- ---------------------------------------------------------------------------
-- What each import says (S3) — its days and its lines, written once
-- ---------------------------------------------------------------------------

-- Every branch and day an import covers. The projection's stamp names one of these, so an
-- import can stand only for a day it said something about.
create table erp.till_sales_import_day (
  decision_id uuid not null,
  brand_id    uuid not null,
  branch_id   uuid not null constraint till_sales_import_day_branch_exists
                     references erp.facility (facility_id) on delete no action,
  sale_day    date not null,
  constraint till_sales_import_day_pkey primary key (decision_id, branch_id, sale_day),
  constraint till_sales_import_day_of_import foreign key (decision_id, brand_id)
    references erp.till_sales_import_decision (decision_id, brand_id)
);

comment on table erp.till_sales_import_day is
  'Every branch and day a till sales import covers (ADR-0039 S3). Written once with the import; never changed or deleted.';

create index ix_till_sales_import_day_branch on erp.till_sales_import_day (branch_id, sale_day);

-- What a file said, per branch, day and product: the rows added up. stated_amount_minor is the
-- file's total, with whatever VAT it includes; amount_minor is the same without VAT, rounded
-- half away from zero to the halala, once per line (S2).
create table erp.till_sale_line (
  decision_id         uuid    not null,
  line_no             integer not null constraint till_sale_line_no_is_positive check (line_no > 0),
  brand_id            uuid    not null,
  branch_id           uuid    not null,
  sale_day            date    not null,
  till_product_id     uuid    not null,
  -- Refunds are sales less than nothing, so a day's total may be negative.
  quantity            numeric not null
    constraint till_sale_line_quantity_is_exact check (quantity = round(quantity, 6) and abs(quantity) < 1e12),
  stated_amount_minor bigint  not null
    constraint till_sale_line_stated_amount_is_bounded check (abs(stated_amount_minor) < 1000000000000000),
  amount_minor        bigint  not null
    constraint till_sale_line_amount_is_bounded check (abs(amount_minor) < 1000000000000000),
  constraint till_sale_line_pkey primary key (decision_id, line_no),
  constraint till_sale_line_once unique (decision_id, branch_id, sale_day, till_product_id),
  constraint till_sale_line_of_its_day foreign key (decision_id, branch_id, sale_day)
    references erp.till_sales_import_day (decision_id, branch_id, sale_day),
  constraint till_sale_line_of_import foreign key (decision_id, brand_id)
    references erp.till_sales_import_decision (decision_id, brand_id),
  constraint till_sale_line_of_a_product foreign key (till_product_id, brand_id)
    references erp.till_product (till_product_id, brand_id)
);

comment on table erp.till_sale_line is
  'What a till sales file said a branch sold of a product on a day: the quantity, the amount as stated and without VAT (ADR-0039 S2). Written once with its import; never changed or deleted.';

create index ix_till_sale_line_product on erp.till_sale_line (till_product_id);

-- ---------------------------------------------------------------------------
-- Which import stands for a branch's day (S3, I-8) — the projection
-- ---------------------------------------------------------------------------

create table erp.till_sales_day (
  branch_id         uuid        not null constraint till_sales_day_branch_exists
                                  references erp.facility (facility_id) on delete no action,
  sale_day          date        not null,
  as_of_decision_id uuid        not null constraint till_sales_day_as_of_decision_id_fkey
                                  references erp.till_sales_import_decision (decision_id),
  updated_at        timestamptz not null default now(),
  constraint till_sales_day_pkey primary key (branch_id, sale_day),
  constraint till_sales_day_stamp_is_an_import_of_it foreign key (as_of_decision_id, branch_id, sale_day)
    references erp.till_sales_import_day (decision_id, branch_id, sale_day)
);

comment on table erp.till_sales_day is
  'The till sales import that stands for each branch''s day: the latest one covering it (ADR-0039 S3, I-8, db-check till-sales-match-their-imports). Its lines for that branch and day are the day''s sales.';

create index ix_till_sales_day_import on erp.till_sales_day (as_of_decision_id);

-- ---------------------------------------------------------------------------
-- The mappings (S5, IAM-008) — append-only, one row per decision, and its lines
-- ---------------------------------------------------------------------------

create table erp.till_mapping_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key.
  decision_id     uuid        primary key,
  seq             bigint      generated always as identity constraint till_mapping_decision_seq_key unique,
  kind            text        not null
    constraint till_mapping_decision_kind_is_known check (kind in ('mapping_set', 'mapping_cleared')),
  till_product_id uuid        not null constraint till_mapping_decision_product_exists
                                references erp.till_product (till_product_id) on delete no action,
  -- The first sale day it counts for. A later decision from the same day supersedes it.
  effective_from  date        not null
    constraint till_mapping_effective_from_is_a_day check (effective_from >= date '2000-01-01'),
  line_count      integer     not null
    constraint till_mapping_line_count_is_bounded check (line_count between 0 and 50),
  reason          text        not null
    constraint till_mapping_decision_reason_is_stated check (length(btrim(reason)) > 0),
  -- B-11: never nulled, never cascaded.
  actor_id        uuid        not null constraint till_mapping_decision_actor_is_a_person
                                references erp.person (person_id) on delete no action,
  decided_at      timestamptz not null,
  recorded_at     timestamptz not null default now(),
  -- A mapping uses something; a clearing uses nothing.
  constraint till_mapping_decision_shape check ((kind = 'mapping_set') = (line_count > 0))
);

comment on table erp.till_mapping_decision is
  'Append-only record of every decision about what one sale of a till product uses of our items, from a sale day (INV-010, ADR-0039 S5): who, when, why. The mapping in force on a day is the latest decision from that day or before; its lines are erp.till_mapping_line.';

create index ix_till_mapping_decision_product on erp.till_mapping_decision (till_product_id, effective_from desc, seq desc);

create table erp.till_mapping_line (
  decision_id   uuid    not null constraint till_mapping_line_of_a_decision
                          references erp.till_mapping_decision (decision_id) on delete no action,
  line_no       integer not null constraint till_mapping_line_no_is_positive check (line_no > 0),
  -- What one sale uses, in one of its packs: 0012's four-column seam, so a pack changed later is
  -- a new conversion and this mapping goes on meaning the old one.
  item_unit_id  uuid    not null,
  item_id       uuid    not null,
  unit_key      text    not null,
  factor        numeric not null,
  quantity      numeric not null
    constraint till_mapping_line_quantity_is_exact check (quantity > 0 and quantity = round(quantity, 6) and quantity < 1e12),
  base_quantity numeric not null
    constraint till_mapping_line_base_is_exact check (base_quantity > 0 and base_quantity = round(base_quantity, 6)
      and base_quantity < 1e12),
  constraint till_mapping_line_pkey primary key (decision_id, line_no),
  constraint till_mapping_line_item_once unique (decision_id, item_id),
  constraint till_mapping_line_base_is_quantity_times_factor check (base_quantity = quantity * factor),
  constraint till_mapping_line_names_a_conversion foreign key (item_unit_id, item_id, unit_key, factor)
    references erp.item_unit (item_unit_id, item_id, unit_key, factor)
);

comment on table erp.till_mapping_line is
  'What one sale of a till product uses of an item, by a mapping decision (INV-010). Written once with its decision; never changed or deleted.';

create index ix_till_mapping_line_item on erp.till_mapping_line (item_id);

-- ---------------------------------------------------------------------------
-- Guard triggers — they bind every writer, the owner and the seed included
-- ---------------------------------------------------------------------------

create or replace function erp.till_sales_log_is_append_only()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception
    '% is append-only (IAM-008): % denied on %', tg_table_name, tg_op, tg_table_name
    using errcode = 'restrict_violation',
          hint = 'Import the file again, or record a further mapping. What a file said, and who mapped what, is not unmade by deleting the record of it.';
end;
$$;

create trigger till_sales_import_decision_append_only
  before update or delete or truncate on erp.till_sales_import_decision
  for each statement
  execute function erp.till_sales_log_is_append_only();

create trigger till_mapping_decision_append_only
  before update or delete or truncate on erp.till_mapping_decision
  for each statement
  execute function erp.till_sales_log_is_append_only();

-- What an import said, and the products it named, are written once.
create or replace function erp.till_sales_record_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception '% is written once: % denied (I-7, B-11)', tg_table_name, tg_op
    using errcode = 'restrict_violation', constraint = tg_table_name || '_fixed',
          hint = 'A day''s sales are replaced by importing it again; a mapping by a further decision.';
end;
$$;

create trigger till_product_is_fixed
  before update or delete on erp.till_product
  for each row
  execute function erp.till_sales_record_is_fixed();
create trigger till_product_never_truncated
  before truncate on erp.till_product
  for each statement
  execute function erp.till_sales_record_is_fixed();
create trigger till_sales_import_day_is_fixed
  before update or delete on erp.till_sales_import_day
  for each row
  execute function erp.till_sales_record_is_fixed();
create trigger till_sales_import_day_never_truncated
  before truncate on erp.till_sales_import_day
  for each statement
  execute function erp.till_sales_record_is_fixed();
create trigger till_sale_line_is_fixed
  before update or delete on erp.till_sale_line
  for each row
  execute function erp.till_sales_record_is_fixed();
create trigger till_sale_line_never_truncated
  before truncate on erp.till_sale_line
  for each statement
  execute function erp.till_sales_record_is_fixed();
create trigger till_mapping_line_is_fixed
  before update or delete on erp.till_mapping_line
  for each row
  execute function erp.till_sales_record_is_fixed();
create trigger till_mapping_line_never_truncated
  before truncate on erp.till_mapping_line
  for each statement
  execute function erp.till_sales_record_is_fixed();

-- The projection: a branch's day stays that branch's day, is never deleted, and moves only to
-- a later import (S3).
create or replace function erp.till_sales_day_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: a day''s sales are replaced by importing it again', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'the sales of % on % are replaced by importing the day again, never deleted (B-11)',
      old.branch_id, old.sale_day
      using errcode = 'restrict_violation', constraint = 'till_sales_day_never_deleted';
  end if;
  if (new.branch_id, new.sale_day) is distinct from (old.branch_id, old.sale_day) then
    raise exception 'a branch''s day stays that branch''s day'
      using errcode = 'restrict_violation', constraint = 'till_sales_day_fixed';
  end if;
  if new.as_of_decision_id is distinct from old.as_of_decision_id
     and (select d.seq from erp.till_sales_import_decision d where d.decision_id = new.as_of_decision_id)
         <= (select d.seq from erp.till_sales_import_decision d where d.decision_id = old.as_of_decision_id) then
    raise exception 'the sales of % on % are replaced only by a later import', old.branch_id, old.sale_day
      using errcode = 'restrict_violation', constraint = 'till_sales_day_moves_forward';
  end if;
  return new;
end;
$$;

create trigger till_sales_day_is_fixed
  before update or delete on erp.till_sales_day
  for each row
  execute function erp.till_sales_day_is_fixed();
create trigger till_sales_day_never_truncated
  before truncate on erp.till_sales_day
  for each statement
  execute function erp.till_sales_day_is_fixed();

-- ---------------------------------------------------------------------------
-- Helpers — granted to nobody
-- ---------------------------------------------------------------------------

-- 0012's retry pattern, for each log: called straight after the gate, before any rule a
-- committed first attempt would itself now break, so a retry always answers 23505 on the log's
-- primary key.
create or replace function erp.assert_till_sales_import_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.till_sales_import_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.till_sales_import_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'till_sales_import_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.till_sales_imports() to confirm.';
  end if;
end;
$$;

create or replace function erp.assert_till_mapping_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.till_mapping_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.till_mapping_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'till_mapping_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.till_product_mappings() to confirm.';
  end if;
end;
$$;

-- A till product's id: the same for the same brand and code, whatever its case, on every
-- import and every retry of one.
create or replace function erp.till_product_id(p_brand_id uuid, p_code text)
returns uuid
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select md5('erp.till_product:' || p_brand_id::text || ':' || lower(p_code))::uuid
$$;

-- The mapping decision in force for a product on a sale day: the latest from that day or
-- before, or NULL when there is none or the latest cleared it.
create or replace function erp.till_mapping_in_force(p_till_product_id uuid, p_day date)
returns uuid
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select case when d.kind = 'mapping_set' then d.decision_id end
    from erp.till_mapping_decision d
   where d.till_product_id = p_till_product_id and d.effective_from <= p_day
   order by d.effective_from desc, d.seq desc
   limit 1
$$;

-- A period is [from, to), in calendar days, 1 to 366 of them, as 0027's reports are.
create or replace function erp.assert_till_sales_period(p_from date, p_to date)
returns void
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > 366 then
    raise exception 'a period covers 1 to 366 days, from a first day to the day after the last'
      using errcode = 'invalid_parameter_value', constraint = 'till_sales_period';
  end if;
end;
$$;

-- Every line of the import standing for each branch's day in the period, with the mapping in
-- force on that day. Not granted to anyone: the reads below are its only callers, and they ask
-- first.
create or replace function erp.till_sales_standing(p_from date, p_to date)
returns table (
  decision_id uuid, branch_id uuid, sale_day date, till_product_id uuid, quantity numeric,
  amount_minor bigint, mapping_decision_id uuid
)
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select l.decision_id, l.branch_id, l.sale_day, l.till_product_id, l.quantity, l.amount_minor,
         erp.till_mapping_in_force(l.till_product_id, l.sale_day)
    from erp.till_sales_day s
    join erp.till_sale_line l
      on l.decision_id = s.as_of_decision_id and l.branch_id = s.branch_id and l.sale_day = s.sale_day
   where s.sale_day >= p_from and s.sale_day < p_to
$$;

-- ---------------------------------------------------------------------------
-- The import (S1 to S3, S6) — the runtime's only way to record sales
-- ---------------------------------------------------------------------------

-- A file's rows, each naming the branch the console matched it to:
--   {"line": n, "branch_id": uuid, "day": "YYYY-MM-DD", "code": text, "name": text,
--    "quantity": decimal text, "amount_minor": whole halalas, as the file states them}
-- "line" is the row's number in the file, for the refusals; "name" may be left out. 1 to 50,000
-- rows, every branch one brand's, over at most 366 days, none after today at its branch. The
-- rows are added up per branch, day and product into lines; a product not seen before is
-- created. Each branch and day the file covers then stands on this import (S3).
--
-- p_left_out lists the file's names for the branches the person chose to leave out, each with
-- its row count (S6): [{"label": text, "rows": n}], [] for none.
create or replace function erp.import_till_sales(
  p_decision_id    uuid,
  p_file_name      text,
  p_amounts_vat_bp integer,
  p_rows           jsonb,
  p_left_out       jsonb,
  p_note           text,
  p_actor_id       uuid,
  p_decided_at     timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_file      text := btrim(p_file_name);
  v_note      text := nullif(btrim(p_note), '');
  v_bad       record;
  v_brand     uuid;
  v_rows      integer;
  v_first     date;
  v_last      date;
  v_left_rows integer;
  v_new       integer;
  v_days      integer;
  v_replaced  integer;
  v_lines     integer;
begin
  perform erp.assert_permitted(p_actor_id, 'sales.till_sales', 'write', null);
  perform erp.assert_till_sales_import_is_new(p_decision_id);

  if v_file is null or length(v_file) not between 1 and 255 then
    raise exception 'an import names the file it read, in 1 to 255 characters'
      using errcode = 'check_violation', constraint = 'till_sales_import_file_name_is_canonical';
  end if;
  if p_amounts_vat_bp is null or p_amounts_vat_bp not between 0 and 10000 then
    raise exception 'an import states the VAT rate its amounts include, in basis points from 0 to 10000'
      using errcode = 'check_violation', constraint = 'till_sales_import_vat_is_known',
            hint = '1500 for amounts that include 15% VAT; 0 for amounts without VAT.';
  end if;
  if v_note is not null and length(v_note) > 500 then
    raise exception 'a note is at most 500 characters'
      using errcode = 'check_violation', constraint = 'till_sales_import_note_is_canonical';
  end if;

  -- S6: the branches left out, by the file's own names.
  if p_left_out is null or jsonb_typeof(p_left_out) <> 'array' or jsonb_array_length(p_left_out) > 500 then
    raise exception 'an import lists the branches it leaves out, 0 to 500 of them'
      using errcode = 'check_violation', constraint = 'till_sales_import_left_out_is_a_list';
  end if;
  select x.n into v_bad
    from jsonb_array_elements(p_left_out) with ordinality as x(v, n)
   where jsonb_typeof(x.v) <> 'object'
      or exists (select 1 from jsonb_object_keys(x.v) k where k not in ('label', 'rows'))
      or coalesce(jsonb_typeof(x.v -> 'label'), '') <> 'string'
      or btrim(x.v ->> 'label') = '' or length(btrim(x.v ->> 'label')) > 200
      or coalesce(jsonb_typeof(x.v -> 'rows'), '') <> 'number'
      or (x.v ->> 'rows') !~ '^[1-9][0-9]{0,4}$'
   order by x.n
   limit 1;
  if found then
    raise exception 'branch left out %: it is the file''s name for the branch and how many rows it had', v_bad.n
      using errcode = 'check_violation', constraint = 'till_sales_import_left_out_is_a_list';
  end if;
  if (select count(distinct lower(btrim(x.v ->> 'label'))) from jsonb_array_elements(p_left_out) x(v))
     <> jsonb_array_length(p_left_out) then
    raise exception 'a branch is left out once'
      using errcode = 'check_violation', constraint = 'till_sales_import_left_out_is_a_list';
  end if;
  select coalesce(sum((x.v ->> 'rows')::integer), 0) into v_left_rows from jsonb_array_elements(p_left_out) x(v);

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 50000 then
    raise exception 'an import holds 1 to 50000 rows'
      using errcode = 'check_violation', constraint = 'till_sales_import_row_count_is_bounded',
            hint = 'Import a longer file in parts, a month at a time.';
  end if;

  -- The rows, read once. Every refusal names the first row at fault, by its line in the file.
  create temporary table till_row on commit drop as
    select x.n,
           coalesce(case when jsonb_typeof(x.v -> 'line') = 'number' and (x.v ->> 'line') ~ '^[1-9][0-9]{0,8}$'
                         then (x.v ->> 'line')::integer end, x.n::integer) as line,
           x.v
      from jsonb_array_elements(p_rows) with ordinality as x(v, n);

  select r.line into v_bad from till_row r
   where jsonb_typeof(r.v) <> 'object'
      or exists (select 1 from jsonb_object_keys(r.v) k
                  where k not in ('line', 'branch_id', 'day', 'code', 'name', 'quantity', 'amount_minor'))
   order by r.n limit 1;
  if found then
    raise exception 'row %: a row names its line, branch, day, product code and name, quantity and amount, and nothing else', v_bad.line
      using errcode = 'check_violation', constraint = 'till_sale_row_is_stated';
  end if;

  select r.line, r.v ->> 'branch_id' as branch into v_bad from till_row r
   where coalesce(jsonb_typeof(r.v -> 'branch_id'), '') <> 'string'
      or (r.v ->> 'branch_id') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      or case when (r.v ->> 'branch_id') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
              then not exists (select 1 from erp.facility f where f.facility_id = (r.v ->> 'branch_id')::uuid)
              else true end
   order by r.n limit 1;
  if found then
    raise exception 'row %: no branch %', v_bad.line, coalesce(v_bad.branch, 'named')
      using errcode = 'no_data_found', constraint = 'facility_exists',
            hint = 'Match every branch in the file to one of ours, or leave it out.';
  end if;

  alter table till_row add column branch_id uuid, add column brand_id uuid, add column tz_name text,
                       add column facility_type text, add column code_text text;
  update till_row r
     set branch_id = f.facility_id, brand_id = ou.brand_id, tz_name = f.tz_name, facility_type = f.facility_type,
         code_text = f.code
    from erp.facility f
    join erp.operating_unit ou on ou.operating_unit_id = f.operating_unit_id
   where f.facility_id = (r.v ->> 'branch_id')::uuid;

  select r.line, r.code_text, r.facility_type into v_bad from till_row r
   where r.facility_type <> 'branch' order by r.n limit 1;
  if found then
    raise exception 'row %: % is a %, and has no tills', v_bad.line, v_bad.code_text, v_bad.facility_type
      using errcode = 'restrict_violation', constraint = 'till_sales_at_a_branch';
  end if;

  -- One brand's tills in one file. The first row's brand decides; a branch of another is named.
  select r.brand_id into v_brand from till_row r order by r.n limit 1;
  select r.line, r.code_text into v_bad from till_row r where r.brand_id <> v_brand order by r.n limit 1;
  if found then
    raise exception 'row %: % is another brand''s branch: a file holds one brand''s tills', v_bad.line, v_bad.code_text
      using errcode = 'restrict_violation', constraint = 'till_sales_one_brand';
  end if;

  select r.line into v_bad from till_row r
   where coalesce(jsonb_typeof(r.v -> 'day'), '') <> 'string'
      -- The pattern first, then the month's length, inside a CASE so that nothing is cast before
      -- it has matched: 2026-02-30 is refused, never read as 2 March.
      or case when (r.v ->> 'day') ~ '^[12][0-9]{3}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
              then substr(r.v ->> 'day', 9, 2)::integer
                   > extract(day from make_date(substr(r.v ->> 'day', 1, 4)::integer, substr(r.v ->> 'day', 6, 2)::integer, 1)
                                      + interval '1 month' - interval '1 day')::integer
              else true end
   order by r.n limit 1;
  if found then
    raise exception 'row %: a day is a calendar date written YYYY-MM-DD', v_bad.line
      using errcode = 'check_violation', constraint = 'till_sale_day_is_a_date';
  end if;
  alter table till_row add column sale_day date;
  update till_row set sale_day = (v ->> 'day')::date;

  select r.line, r.sale_day into v_bad from till_row r where r.sale_day < date '2000-01-01' order by r.n limit 1;
  if found then
    raise exception 'row %: % is before 2000: check the year', v_bad.line, v_bad.sale_day
      using errcode = 'check_violation', constraint = 'till_sale_day_is_a_date';
  end if;
  -- Sales are imported once the day has begun at the branch, never ahead of it. "Today" is read
  -- once the decision's own lock is held, never from p_decided_at alone (0018's finding).
  select r.line, r.sale_day, r.code_text into v_bad from till_row r
   where r.sale_day > (greatest(clock_timestamp(), p_decided_at) at time zone r.tz_name)::date
   order by r.n limit 1;
  if found then
    raise exception 'row %: % has not reached % yet', v_bad.line, v_bad.code_text, v_bad.sale_day
      using errcode = 'check_violation', constraint = 'till_sales_not_in_future';
  end if;
  select min(r.sale_day), max(r.sale_day) into v_first, v_last from till_row r;
  if v_last - v_first >= 366 then
    raise exception 'the file runs from % to %: an import covers at most 366 days', v_first, v_last
      using errcode = 'check_violation', constraint = 'till_sales_import_days_are_a_period',
            hint = 'Import a longer file in parts, a month at a time.';
  end if;

  select r.line into v_bad from till_row r
   where coalesce(jsonb_typeof(r.v -> 'code'), '') <> 'string'
      or btrim(r.v ->> 'code') = '' or length(btrim(r.v ->> 'code')) > 100
      or (r.v ? 'name' and jsonb_typeof(r.v -> 'name') not in ('string', 'null'))
      or length(btrim(r.v ->> 'name')) > 200
   order by r.n limit 1;
  if found then
    raise exception 'row %: a product has a code of 1 to 100 characters, and a name of at most 200', v_bad.line
      using errcode = 'check_violation', constraint = 'till_product_code_is_canonical',
            hint = 'Where the file has no code, the console uses the product''s name as its code.';
  end if;

  select r.line into v_bad from till_row r
   where coalesce(jsonb_typeof(r.v -> 'quantity'), '') <> 'string'
      or (r.v ->> 'quantity') !~ '^-?[0-9]{1,12}(\.[0-9]{1,6})?$'
   order by r.n limit 1;
  if found then
    raise exception 'row %: a quantity is decimal text, with up to twelve digits and six decimal places', v_bad.line
      using errcode = 'check_violation', constraint = 'till_sale_line_quantity_is_exact';
  end if;
  select r.line into v_bad from till_row r
   where coalesce(jsonb_typeof(r.v -> 'amount_minor'), '') <> 'number'
      or (r.v ->> 'amount_minor') !~ '^-?[0-9]{1,15}$'
   order by r.n limit 1;
  if found then
    raise exception 'row %: an amount is a whole number of halalas', v_bad.line
      using errcode = 'check_violation', constraint = 'till_sale_line_amount_is_bounded';
  end if;

  -- One import of a brand at a time: products are created, and days change hands, in order.
  perform pg_advisory_xact_lock(hashtextextended('erp.till_sales:' || v_brand::text, 0));

  -- The lines: the rows added up per branch, day and product.
  create temporary table till_line on commit drop as
    select r.branch_id, r.sale_day, lower(btrim(r.v ->> 'code')) as code_key,
           sum(trim_scale((r.v ->> 'quantity')::numeric)) as quantity,
           sum((r.v ->> 'amount_minor')::bigint) as stated,
           min(r.n) as first_n
      from till_row r
     group by r.branch_id, r.sale_day, lower(btrim(r.v ->> 'code'));
  select l.code_key, l.sale_day into v_bad from till_line l
   where abs(l.quantity) >= 1e12 or abs(l.stated) >= 1000000000000000
   limit 1;
  if found then
    raise exception 'the rows of % on % add up to more than any till sells', v_bad.code_key, v_bad.sale_day
      using errcode = 'check_violation', constraint = 'till_sale_line_quantity_is_exact';
  end if;

  v_rows := jsonb_array_length(p_rows);
  insert into erp.till_sales_import_decision (
    decision_id, kind, brand_id, file_name, amounts_vat_bp, first_day, last_day, row_count, left_out, left_out_row_count,
    note, actor_id, decided_at
  ) values (
    p_decision_id, 'sales_imported', v_brand, v_file, p_amounts_vat_bp, v_first, v_last, v_rows,
    (select coalesce(jsonb_agg(jsonb_build_object('label', btrim(x.v ->> 'label'), 'rows', (x.v ->> 'rows')::integer)
                               order by x.n), '[]'::jsonb)
       from jsonb_array_elements(p_left_out) with ordinality as x(v, n)),
    v_left_rows, v_note, p_actor_id, p_decided_at
  );

  -- New products, named as the first row that names each did.
  insert into erp.till_product (till_product_id, brand_id, code, name, first_decision_id)
  select erp.till_product_id(v_brand, f.code), v_brand, f.code, f.name, p_decision_id
    from (select distinct on (lower(btrim(r.v ->> 'code')))
                 btrim(r.v ->> 'code') as code,
                 coalesce(nullif(btrim(r.v ->> 'name'), ''), btrim(r.v ->> 'code')) as name
            from till_row r
           order by lower(btrim(r.v ->> 'code')), r.n) f
   where not exists (select 1 from erp.till_product p where p.brand_id = v_brand and lower(p.code) = lower(f.code));
  get diagnostics v_new = row_count;

  insert into erp.till_sales_import_day (decision_id, brand_id, branch_id, sale_day)
  select distinct p_decision_id, v_brand, l.branch_id, l.sale_day from till_line l;
  get diagnostics v_days = row_count;

  -- S2: the amount without VAT, rounded half away from zero, once per line.
  insert into erp.till_sale_line (
    decision_id, line_no, brand_id, branch_id, sale_day, till_product_id, quantity, stated_amount_minor, amount_minor
  )
  select p_decision_id,
         row_number() over (order by f.code collate "C", l.sale_day, p.code collate "C", l.first_n),
         v_brand, l.branch_id, l.sale_day, p.till_product_id, trim_scale(l.quantity), l.stated,
         case when p_amounts_vat_bp = 0 then l.stated
              else round(l.stated::numeric * 10000 / (10000 + p_amounts_vat_bp))::bigint end
    from till_line l
    join erp.facility f on f.facility_id = l.branch_id
    join erp.till_product p on p.brand_id = v_brand and lower(p.code) = l.code_key;
  get diagnostics v_lines = row_count;

  -- S3: each branch and day now stands on this import.
  select count(*) into v_replaced
    from erp.till_sales_day s
    join erp.till_sales_import_day d on d.branch_id = s.branch_id and d.sale_day = s.sale_day
   where d.decision_id = p_decision_id;
  insert into erp.till_sales_day (branch_id, sale_day, as_of_decision_id)
  select d.branch_id, d.sale_day, p_decision_id
    from erp.till_sales_import_day d
   where d.decision_id = p_decision_id
  on conflict (branch_id, sale_day) do update
    set as_of_decision_id = excluded.as_of_decision_id, updated_at = now();

  drop table till_line;
  drop table till_row;

  return jsonb_build_object(
    'decision_id', p_decision_id, 'rows', v_rows, 'lines', v_lines, 'days', v_days, 'replaced_days', v_replaced,
    'new_products', v_new, 'first_day', v_first, 'last_day', v_last, 'left_out_rows', v_left_rows);
end;
$$;

-- ---------------------------------------------------------------------------
-- The mapping routes (S5) — what one sale of a till product uses
-- ---------------------------------------------------------------------------

-- A product's mapping from a sale day: 1 to 50 lines of {item_unit_id, quantity}, each an
-- active raw ingredient, semi-finished item, finished product or packaging of the product's
-- brand, in an active pack, one line per item, the quantity decimal text more than nothing. The
-- day may be in the past, so that sales already imported count by it (S5), and at most a year
-- ahead.
create or replace function erp.set_till_product_mapping(
  p_decision_id     uuid,
  p_till_product_id uuid,
  p_effective_from  date,
  p_lines           jsonb,
  p_reason          text,
  p_actor_id        uuid,
  p_decided_at      timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  p        erp.till_product;
  lu       erp.item_unit;
  v_line   jsonb;
  v_no     integer := 0;
  v_amount numeric[];
  l_item   uuid[] := '{}';
  l_unit   uuid[] := '{}';
  l_qty    numeric[] := '{}';
  l_base   numeric[] := '{}';
begin
  perform erp.assert_permitted(p_actor_id, 'sales.till_sales', 'write', null);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', null);
  perform erp.assert_till_mapping_decision_is_new(p_decision_id);
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a mapping decision states why it was made'
      using errcode = 'check_violation', constraint = 'till_mapping_decision_reason_is_stated';
  end if;
  select * into p from erp.till_product x where x.till_product_id = p_till_product_id;
  if not found then
    raise exception 'no till product %', p_till_product_id using errcode = 'no_data_found', constraint = 'till_product_exists';
  end if;
  perform erp.assert_till_mapping_day(p_effective_from, p_decided_at);

  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 50 then
    raise exception 'a mapping has 1 to 50 lines'
      using errcode = 'check_violation', constraint = 'till_mapping_lines_are_stated',
            hint = 'A product that uses nothing of ours is cleared, not mapped to nothing.';
  end if;
  for v_line in select x.value from jsonb_array_elements(p_lines) as x loop
    v_no := v_no + 1;
    if jsonb_typeof(v_line) <> 'object'
       or exists (select 1 from jsonb_object_keys(v_line) k where k not in ('item_unit_id', 'quantity')) then
      raise exception 'line %: a line names the pack it uses, by its id, and its quantity, and nothing else', v_no
        using errcode = 'check_violation', constraint = 'till_mapping_lines_are_stated';
    end if;
    -- Another brand's pack answers as a missing one, in 0012's own words.
    lu := erp.recipe_conversion(v_line ->> 'item_unit_id', p.brand_id);
    if lu.item_id = any (l_item) then
      raise exception 'line %: that item is already on line %', v_no, array_position(l_item, lu.item_id)
        using errcode = 'check_violation', constraint = 'till_mapping_line_item_once',
              hint = 'One line per item: add the quantities together, in one pack.';
    end if;
    perform erp.assert_item_active(lu.item_id, array['raw_ingredient', 'semi_finished', 'finished_product', 'packaging']);
    select * into lu from erp.item_unit x where x.item_unit_id = lu.item_unit_id;
    if lu.status <> 'active' then
      raise exception 'line %: conversion % is retired: a mapping uses an active pack (I-7)', v_no, lu.item_unit_id
        using errcode = 'restrict_violation', constraint = 'till_mapping_conversion_is_active';
    end if;
    v_amount := erp.recipe_quantity(v_line -> 'quantity', lu.factor, false, 'line ' || v_no, 'till_mapping_line');
    l_item := array_append(l_item, lu.item_id);
    l_unit := array_append(l_unit, lu.item_unit_id);
    l_qty := array_append(l_qty, v_amount[1]);
    l_base := array_append(l_base, v_amount[2]);
  end loop;

  insert into erp.till_mapping_decision (
    decision_id, kind, till_product_id, effective_from, line_count, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'mapping_set', p.till_product_id, p_effective_from, v_no, btrim(p_reason), p_actor_id, p_decided_at
  );
  insert into erp.till_mapping_line (decision_id, line_no, item_unit_id, item_id, unit_key, factor, quantity, base_quantity)
  select p_decision_id, x.n, u.item_unit_id, u.item_id, u.unit_key, u.factor, x.qty, x.base
    from unnest(l_unit, l_qty, l_base) with ordinality as x(unit, qty, base, n)
    join erp.item_unit u on u.item_unit_id = x.unit;
end;
$$;

-- The day a mapping decision counts from: a calendar day from 2000, and no more than a year
-- after today in Riyadh, the organisation's zone.
create or replace function erp.assert_till_mapping_day(p_day date, p_decided_at timestamptz)
returns void
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_day is null or p_day < date '2000-01-01'
     or p_day > (greatest(clock_timestamp(), p_decided_at) at time zone 'Asia/Riyadh')::date + 366 then
    raise exception 'a mapping counts from a sale day from 2000, and at most a year ahead'
      using errcode = 'check_violation', constraint = 'till_mapping_effective_from_is_a_day';
  end if;
end;
$$;

-- The product uses nothing of ours from a sale day: its sales from then count as unmapped. Only
-- where a mapping is in force on that day.
create or replace function erp.clear_till_product_mapping(
  p_decision_id     uuid,
  p_till_product_id uuid,
  p_effective_from  date,
  p_reason          text,
  p_actor_id        uuid,
  p_decided_at      timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  p erp.till_product;
begin
  perform erp.assert_permitted(p_actor_id, 'sales.till_sales', 'write', null);
  perform erp.assert_till_mapping_decision_is_new(p_decision_id);
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a mapping decision states why it was made'
      using errcode = 'check_violation', constraint = 'till_mapping_decision_reason_is_stated';
  end if;
  select * into p from erp.till_product x where x.till_product_id = p_till_product_id;
  if not found then
    raise exception 'no till product %', p_till_product_id using errcode = 'no_data_found', constraint = 'till_product_exists';
  end if;
  perform erp.assert_till_mapping_day(p_effective_from, p_decided_at);
  -- Two people clearing one product at once read the same mapping; the second waits, then finds
  -- nothing in force.
  perform pg_advisory_xact_lock(hashtextextended('erp.till_mapping:' || p.till_product_id::text, 0));
  if erp.till_mapping_in_force(p.till_product_id, p_effective_from) is null then
    raise exception '% has no mapping in force on %', p.code, p_effective_from
      using errcode = 'restrict_violation', constraint = 'till_mapping_none_to_clear';
  end if;

  insert into erp.till_mapping_decision (
    decision_id, kind, till_product_id, effective_from, line_count, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'mapping_cleared', p.till_product_id, p_effective_from, 0, btrim(p_reason), p_actor_id, p_decided_at
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- The gated reads (CAP-P02, IAM-006) — organisation-wide only (S8)
-- ---------------------------------------------------------------------------

-- The imports, newest first, paged by seq; or one, by its decision id, which is the read the
-- edge makes to confirm a retried import. What each said, how many of its days it still
-- stands for, and its total without VAT.
create or replace function erp.till_sales_imports(
  p_actor_id    uuid,
  p_decision_id uuid,
  p_before_seq  bigint,
  p_limit       integer
)
returns table (
  decision_id uuid, seq bigint, brand_id uuid, file_name text, amounts_vat_bp integer, first_day date, last_day date,
  row_count integer, line_count integer, day_count integer, standing_day_count integer, amount_minor bigint,
  left_out jsonb, left_out_row_count integer, note text, actor_id uuid, decided_at timestamptz, currency text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'sales.till_sales', 'read', null);
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'a page holds 1 to 500 rows' using errcode = 'invalid_parameter_value', constraint = 'page_size';
  end if;

  return query
  select d.decision_id, d.seq, d.brand_id, d.file_name, d.amounts_vat_bp, d.first_day, d.last_day, d.row_count,
         (select count(*)::integer from erp.till_sale_line l where l.decision_id = d.decision_id),
         (select count(*)::integer from erp.till_sales_import_day x where x.decision_id = d.decision_id),
         (select count(*)::integer from erp.till_sales_day s where s.as_of_decision_id = d.decision_id),
         (select coalesce(sum(l.amount_minor), 0)::bigint from erp.till_sale_line l where l.decision_id = d.decision_id),
         d.left_out, d.left_out_row_count, d.note, d.actor_id, d.decided_at, 'SAR'::text
    from erp.till_sales_import_decision d
   where (p_decision_id is null or d.decision_id = p_decision_id)
     and (p_before_seq is null or d.seq < p_before_seq)
   order by d.seq desc
   limit p_limit;
end;
$$;

-- Every till product, by code, paged after a code and id: the mapping in force on p_on (today
-- in Riyadh when NULL), if any. p_unmapped_only lists only those with none. A code is one
-- brand's, so two brands may share it: the cursor is the pair (code, id), stated whole or not
-- at all, or a page ending between them would skip the rest of that code for good.
create or replace function erp.till_products(
  p_actor_id      uuid,
  p_on            date,
  p_unmapped_only boolean,
  p_after_code    text,
  p_after_id      uuid,
  p_limit         integer
)
returns table (
  till_product_id uuid, brand_id uuid, code text, name text, first_decision_id uuid, first_seen_at timestamptz,
  mapping_decision_id uuid, mapping_effective_from date, mapping_line_count integer
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_on date := coalesce(p_on, (clock_timestamp() at time zone 'Asia/Riyadh')::date);
begin
  perform erp.assert_permitted(p_actor_id, 'sales.till_sales', 'read', null);
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'a page holds 1 to 500 rows' using errcode = 'invalid_parameter_value', constraint = 'page_size';
  end if;
  if (p_after_code is null) <> (p_after_id is null) then
    raise exception 'a page starts after a product''s code and id together, or at the first'
      using errcode = 'invalid_parameter_value', constraint = 'till_products_cursor';
  end if;

  return query
  select p.till_product_id, p.brand_id, p.code, p.name, p.first_decision_id, d.decided_at,
         m.decision_id, m.effective_from, m.line_count
    from erp.till_product p
    join erp.till_sales_import_decision d on d.decision_id = p.first_decision_id
    left join erp.till_mapping_decision m on m.decision_id = erp.till_mapping_in_force(p.till_product_id, v_on)
   where (p_after_code is null
          or (p.code collate "C", p.till_product_id) > (p_after_code collate "C", p_after_id))
     and (not coalesce(p_unmapped_only, false) or m.decision_id is null)
   order by p.code collate "C", p.till_product_id
   limit p_limit;
end;
$$;

-- Every mapping decision about a product, newest day first and the latest first within a day,
-- with its lines and who made it; the one in force today marked. The read the edge makes to
-- confirm a retried mapping decision.
create or replace function erp.till_product_mappings(p_actor_id uuid, p_till_product_id uuid)
returns table (
  decision_id uuid, seq bigint, kind text, effective_from date, in_force_today boolean, reason text, actor_id uuid,
  decided_at timestamptz, lines jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_now uuid;
begin
  perform erp.assert_permitted(p_actor_id, 'sales.till_sales', 'read', null);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', null);
  if not exists (select 1 from erp.till_product p where p.till_product_id = p_till_product_id) then
    raise exception 'no till product %', p_till_product_id using errcode = 'no_data_found', constraint = 'till_product_exists';
  end if;
  v_now := erp.till_mapping_in_force(p_till_product_id, (clock_timestamp() at time zone 'Asia/Riyadh')::date);

  return query
  select d.decision_id, d.seq, d.kind, d.effective_from, d.decision_id = v_now is true, d.reason, d.actor_id,
         d.decided_at,
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'line_no', l.line_no, 'item_id', l.item_id, 'code', i.code, 'name_en', i.name_en, 'name_ar', i.name_ar,
                   'item_kind', i.item_kind, 'base_unit_key', i.base_unit_key, 'item_unit_id', l.item_unit_id,
                   'unit_key', l.unit_key, 'factor', trim_scale(l.factor)::text, 'quantity', trim_scale(l.quantity)::text,
                   'base_quantity', trim_scale(l.base_quantity)::text)
                 order by l.line_no), '[]'::jsonb)
            from erp.till_mapping_line l join erp.item i on i.item_id = l.item_id
           where l.decision_id = d.decision_id)
    from erp.till_mapping_decision d
   where d.till_product_id = p_till_product_id
   order by d.effective_from desc, d.seq desc;
end;
$$;

-- Per branch over a period of its days: what the tills sold without VAT, how much of it was of
-- products with no mapping in force on the day sold, and how many of its days have sales.
create or replace function erp.till_sales_by_branch(p_actor_id uuid, p_from date, p_to date)
returns table (
  branch_id uuid, branch_code text, branch_name_en text, branch_name_ar text, day_count integer,
  amount_minor bigint, unmapped_amount_minor bigint, unmapped_line_count integer, currency text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'sales.till_sales', 'read', null);
  perform erp.assert_till_sales_period(p_from, p_to);

  return query
  select b.facility_id, b.code::text, b.name_en, b.name_ar, count(distinct s.sale_day)::integer,
         sum(s.amount_minor)::bigint,
         coalesce(sum(s.amount_minor) filter (where s.mapping_decision_id is null), 0)::bigint,
         (count(*) filter (where s.mapping_decision_id is null))::integer,
         'SAR'::text
    from erp.till_sales_standing(p_from, p_to) s
    join erp.facility b on b.facility_id = s.branch_id
   group by b.facility_id, b.code, b.name_en, b.name_ar
   order by b.code collate "C";
end;
$$;

-- Per product over a period, for one branch or every one: what sold, without VAT, and whether
-- each sale had a mapping on its day.
create or replace function erp.till_sales_by_product(p_actor_id uuid, p_branch_id uuid, p_from date, p_to date)
returns table (
  till_product_id uuid, code text, name text, quantity text, amount_minor bigint, unmapped_quantity text,
  currency text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'sales.till_sales', 'read', null);
  perform erp.assert_till_sales_period(p_from, p_to);
  if p_branch_id is not null
     and not exists (select 1 from erp.facility f where f.facility_id = p_branch_id and f.facility_type = 'branch') then
    raise exception 'no branch %', p_branch_id using errcode = 'no_data_found', constraint = 'facility_exists';
  end if;

  return query
  select p.till_product_id, p.code, p.name, trim_scale(sum(s.quantity))::text, sum(s.amount_minor)::bigint,
         trim_scale(coalesce(sum(s.quantity) filter (where s.mapping_decision_id is null), 0))::text, 'SAR'::text
    from erp.till_sales_standing(p_from, p_to) s
    join erp.till_product p on p.till_product_id = s.till_product_id
   where p_branch_id is null or s.branch_id = p_branch_id
   group by p.till_product_id, p.code, p.name
   order by p.code collate "C";
end;
$$;

-- S7: per item, for one branch over a period, what its sales should have used — each sale's
-- quantity times what its mapping on the day says one sale uses, in the item's base unit,
-- rounded half away from zero to six places — beside what arrived usable from its warehouses
-- and factories, as 0027 counts it: on the day its standing receipt was made, in its
-- supplier's time zone. Positive difference: more arrived than the sales account for. It
-- names receipts, so it also asks 0027's report right; and items, so the items' read.
create or replace function erp.till_sales_usage(p_actor_id uuid, p_branch_id uuid, p_from date, p_to date)
returns table (
  item_id uuid, code text, name_en text, name_ar text, item_kind text, base_unit_key text,
  expected_base_quantity text, received_base_quantity text, difference_base_quantity text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'sales.till_sales', 'read', null);
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_order_reports', 'read', null);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', null);
  perform erp.assert_till_sales_period(p_from, p_to);
  if p_branch_id is null
     or not exists (select 1 from erp.facility f where f.facility_id = p_branch_id and f.facility_type = 'branch') then
    raise exception 'no branch %', coalesce(p_branch_id::text, 'named') using errcode = 'no_data_found', constraint = 'facility_exists';
  end if;

  return query
  with expected as (
    select ml.item_id, round(sum(s.quantity * ml.base_quantity), 6) as base
      from erp.till_sales_standing(p_from, p_to) s
      join erp.till_mapping_line ml on ml.decision_id = s.mapping_decision_id
     where s.branch_id = p_branch_id
     group by ml.item_id
  ), received as (
    select r.item_id, sum(r.received_quantity * r.factor) as base
      from erp.branch_order_received_lines(null, p_from, p_to) r
     where r.branch_id = p_branch_id
     group by r.item_id
  )
  select i.item_id, i.code::text, i.name_en, i.name_ar, i.item_kind, i.base_unit_key::text,
         trim_scale(coalesce(e.base, 0))::text, trim_scale(coalesce(r.base, 0))::text,
         trim_scale(coalesce(r.base, 0) - coalesce(e.base, 0))::text
    from erp.item i
    left join expected e on e.item_id = i.item_id
    left join received r on r.item_id = i.item_id
   where e.item_id is not null or r.item_id is not null
   order by i.code collate "C";
end;
$$;

-- ---------------------------------------------------------------------------
-- The capability (CAP-P01) — registered here, and hidden
-- ---------------------------------------------------------------------------

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('sales.till_sales', 'Till sales', 'مبيعات نقاط البيع',
   array['INV-010', 'RPT-010', 'IAM-003', 'PRG-014'], false, timestamptz '2026-12-16 00:00:00+00');

-- No dependency is declared (CAP-P07): a mapping names items, as a recipe and a price do, and
-- each read asks for read on items itself, so a closed items module closes what names them.

-- A real database's only role is the administrator (0011). Who else imports, maps and reads is
-- the seed's business (0035) and, in a real one, the owner's (ADR-0039 S8).
insert into erp.role_permission (role_key, capability_key, action) values
  ('administrator', 'sales.till_sales', 'read'),
  ('administrator', 'sales.till_sales', 'write');

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

-- erp_app gets no privilege on the six tables: writes through the three routes, reads through
-- the six gated functions. Not the helpers or the guards.
grant execute on function
  erp.import_till_sales(uuid, text, integer, jsonb, jsonb, text, uuid, timestamptz),
  erp.set_till_product_mapping(uuid, uuid, date, jsonb, text, uuid, timestamptz),
  erp.clear_till_product_mapping(uuid, uuid, date, text, uuid, timestamptz),
  erp.till_sales_imports(uuid, uuid, bigint, integer),
  erp.till_products(uuid, date, boolean, text, uuid, integer),
  erp.till_product_mappings(uuid, uuid),
  erp.till_sales_by_branch(uuid, date, date),
  erp.till_sales_by_product(uuid, uuid, date, date),
  erp.till_sales_usage(uuid, uuid, date, date)
to erp_app;

-- erp_read keeps 0002's default SELECT on the seven tables, for reporting.

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

-- Policies mirror grants and never widen them (0008's rule): erp_app has no grant here.
do $$
declare
  t text;
begin
  foreach t in array array['till_sales_import_decision', 'till_product', 'till_sales_import_day', 'till_sale_line',
                           'till_sales_day', 'till_mapping_decision', 'till_mapping_line'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;
