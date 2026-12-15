-- 0027 · Branch order reports — what each branch received, and what it came to
--
-- Requirements: RPT-001 · RPT-003 · INV-016 · IAM-003 · IAM-006 · CAP-P02 · PRG-014 · RPT-P01
-- ADR-0027 · ADR-0034 · ADR-0035 (proposed)
-- invariants I-7, I-8
--
-- Phase 4, module 12. The warehouse's accountant read two pages: a monthly summary, per branch
-- and item, of what completed orders delivered and its value at each line's own price, and a
-- customer overview, per branch, of how many orders completed and what they came to. Both were
-- computed by report_item_summary() and report_branch_totals(), callable by any signed-in user
-- under row security, by the Riyadh day an order was completed. Written fresh here
-- (docs/estate/process-mapping-branch-order-reports.md).
--
-- The owner's decisions of 2026-12-15 (ADR-0035):
--   R1  AN ORDER COUNTS ON THE DAY IT WAS RECEIVED, the calendar date of its standing receipt
--       in the supplier's time zone — the zone its number and its business day are in. A
--       closed month does not change when a late order is approved; it changes only when a
--       receipt in it is reversed, which is a recorded decision.
--   R2  WHAT COUNTS IS WHAT ARRIVED USABLE: sent less short less damaged, at the price the
--       line was placed at (ADR-0027 §8). Damage is the sender's loss (ADR-0034 B2), so the
--       branch's figure leaves it out.
--   R3  A REPORT RIGHT OF ITS OWN, read only: ordering.branch_order_reports. Read for the
--       organisation, or at a warehouse or factory for the orders it supplied. Never at a
--       branch: a branch's staff read their own orders (ADR-0034 B4), not these figures.
--   R4  THE SCREENS DOWNLOAD WHAT THEY SHOW, as CSV. Nothing here: the figures leave the
--       database as halalas and decimal text, and the console writes the file.
--
-- A RECEIPT STANDS until it is reversed. An order received, reversed and received again
-- counts once, on the day of the receipt that stands. An order sent and not yet received is
-- not counted: until the branch says what arrived, nobody knows.
--
-- Nothing here is money owed. What a branch is charged is module 16's and the freeze's
-- (CLAUDE.md §6); this reads what each order was priced at, as 0026 recorded it.
--
-- The module ships HIDDEN, as every module's does.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- Receipts by when they were made, for a period's reports. The log is append-only, so the
-- index is too.
create index ix_branch_order_decision_received on erp.branch_order_decision (decided_at)
  where kind = 'order_received';

-- ---------------------------------------------------------------------------
-- The window and the scope
-- ---------------------------------------------------------------------------

-- A period is [from, to), in calendar days, at most 366 of them, so a year's report is one
-- question and no caller can ask for every receipt ever made in one.
create or replace function erp.assert_branch_order_report_period(p_from date, p_to date)
returns void
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > 366 then
    raise exception 'a report covers 1 to 366 days, from a first day to the day after the last'
      using errcode = 'invalid_parameter_value', constraint = 'branch_order_report_period';
  end if;
end;
$$;

-- Where a report is read from: a warehouse or factory (the orders it supplied), or NULL for
-- the organisation. A branch and an office have none (R3).
create or replace function erp.assert_branch_order_report_scope(p_facility_id uuid)
returns void
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_type text;
begin
  if p_facility_id is null then
    return;
  end if;
  select f.facility_type into v_type from erp.facility f where f.facility_id = p_facility_id;
  if not found then
    raise exception 'no facility %', p_facility_id using errcode = 'no_data_found', constraint = 'facility_exists';
  end if;
  if v_type not in ('warehouse', 'factory') then
    raise exception 'branch order reports are read at the facility that supplied the orders, or for the organisation'
      using errcode = 'invalid_parameter_value', constraint = 'branch_order_report_scope';
  end if;
end;
$$;

-- Every line of every standing receipt made on a day of the period, in its supplier's time
-- zone, read from a facility: what arrived usable, in its pack and in the base unit, and its
-- value at the line's own price, rounded half away from zero as 0026 rounds an amount. Not
-- granted to anyone: the two reports below are its only callers, and they ask first.
create or replace function erp.branch_order_received_lines(p_facility_id uuid, p_from date, p_to date)
returns table (
  branch_order_id uuid, branch_id uuid, supplier_id uuid, item_id uuid, item_unit_id uuid,
  unit_key text, factor numeric, received_quantity numeric, price_minor bigint, value_minor bigint
)
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select o.branch_order_id, o.branch_id, o.supplier_id, l.item_id, l.item_unit_id, l.unit_key, l.factor,
         rl.quantity - rl.short_quantity - rl.damaged_quantity,
         l.price_minor,
         round((rl.quantity - rl.short_quantity - rl.damaged_quantity) * l.price_minor)::bigint
    from erp.branch_order_decision d
    join erp.branch_order o on o.branch_order_id = d.branch_order_id
    join erp.facility s on s.facility_id = o.supplier_id
    join erp.branch_order_receipt_line rl on rl.decision_id = d.decision_id
    join erp.branch_order_line l on l.decision_id = rl.lines_decision_id and l.line_no = rl.line_no
   where d.kind = 'order_received'
     -- A day in any time zone lies within a day of the same date in UTC; the index narrows
     -- to that, and the supplier's own zone decides.
     and d.decided_at >= (p_from - 1)::timestamp at time zone 'UTC'
     and d.decided_at <  (p_to + 1)::timestamp at time zone 'UTC'
     and (d.decided_at at time zone s.tz_name)::date >= p_from
     and (d.decided_at at time zone s.tz_name)::date <  p_to
     and not exists (select 1 from erp.branch_order_decision r where r.reverses_decision_id = d.decision_id)
     and (p_facility_id is null or o.supplier_id = p_facility_id)
$$;

-- ---------------------------------------------------------------------------
-- The monthly summary (RPT-001) — per branch, supplier, item and pack
-- ---------------------------------------------------------------------------

create or replace function erp.branch_order_item_summary(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_from        date,
  p_to          date,
  p_branch_id   uuid default null
)
returns table (
  branch_id uuid, branch_code text, branch_name_en text, branch_name_ar text,
  supplier_id uuid, supplier_code text, supplier_name_en text, supplier_name_ar text,
  item_id uuid, item_code text, item_name_en text, item_name_ar text, base_unit_key text,
  item_unit_id uuid, unit_key text, factor numeric,
  order_count integer, received_quantity numeric, received_base_quantity numeric,
  value_minor bigint, currency text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_at uuid := erp.branch_order_acting_at(p_facility_id);
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_order_reports', 'read', v_at);
  perform erp.assert_branch_order_report_scope(v_at);
  perform erp.assert_branch_order_report_period(p_from, p_to);
  if p_branch_id is not null
     and not exists (select 1 from erp.facility f where f.facility_id = p_branch_id and f.facility_type = 'branch') then
    raise exception 'no branch %', p_branch_id using errcode = 'no_data_found', constraint = 'facility_exists';
  end if;

  return query
  select b.facility_id, b.code::text, b.name_en, b.name_ar,
         s.facility_id, s.code::text, s.name_en, s.name_ar,
         i.item_id, i.code::text, i.name_en, i.name_ar, i.base_unit_key,
         x.item_unit_id, x.unit_key::text, trim_scale(x.factor),
         count(distinct x.branch_order_id)::integer,
         trim_scale(sum(x.received_quantity)), trim_scale(sum(x.received_quantity * x.factor)),
         sum(x.value_minor)::bigint, 'SAR'::text
    from erp.branch_order_received_lines(v_at, p_from, p_to) x
    join erp.facility b on b.facility_id = x.branch_id
    join erp.facility s on s.facility_id = x.supplier_id
    join erp.item i on i.item_id = x.item_id
   where p_branch_id is null or x.branch_id = p_branch_id
   group by b.facility_id, b.code, b.name_en, b.name_ar, s.facility_id, s.code, s.name_en, s.name_ar,
            i.item_id, i.code, i.name_en, i.name_ar, i.base_unit_key, x.item_unit_id, x.unit_key, x.factor
   order by b.code collate "C", s.code collate "C", i.code collate "C", x.factor, x.unit_key collate "C";
end;
$$;

-- ---------------------------------------------------------------------------
-- The customer overview (RPT-001) — per branch
-- ---------------------------------------------------------------------------

-- How many orders each branch received in the period, what they came to, and how many of
-- their lines were priced at nothing: a pack can be priced at 0 (ADR-0027), and a total made
-- of such lines says less than it seems to.
create or replace function erp.branch_order_branch_totals(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_from        date,
  p_to          date
)
returns table (
  branch_id uuid, branch_code text, branch_name_en text, branch_name_ar text,
  order_count integer, line_count integer, unpriced_line_count integer,
  value_minor bigint, currency text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_at uuid := erp.branch_order_acting_at(p_facility_id);
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_order_reports', 'read', v_at);
  perform erp.assert_branch_order_report_scope(v_at);
  perform erp.assert_branch_order_report_period(p_from, p_to);

  return query
  select b.facility_id, b.code::text, b.name_en, b.name_ar,
         count(distinct x.branch_order_id)::integer, count(*)::integer,
         (count(*) filter (where x.price_minor = 0))::integer,
         sum(x.value_minor)::bigint, 'SAR'::text
    from erp.branch_order_received_lines(v_at, p_from, p_to) x
    join erp.facility b on b.facility_id = x.branch_id
   group by b.facility_id, b.code, b.name_en, b.name_ar
   order by b.code collate "C";
end;
$$;

-- ---------------------------------------------------------------------------
-- The capability (CAP-P01) — registered here, and hidden
-- ---------------------------------------------------------------------------

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('ordering.branch_order_reports', 'Branch order reports', 'تقارير طلبات الفروع',
   array['RPT-001', 'RPT-003', 'INV-016', 'IAM-003', 'PRG-014'], false, timestamptz '2026-12-15 00:00:00+00');

-- A real database's only role is the administrator (0011). Who else reads is the seed's
-- business (0035) and, in a real one, the owner's (ADR-0035 R3). A report has nothing to
-- write or approve.
insert into erp.role_permission (role_key, capability_key, action) values
  ('administrator', 'ordering.branch_order_reports', 'read');

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

-- The two reports, and not the lines they are read from, which ask nobody anything.
grant execute on function
  erp.branch_order_item_summary(uuid, uuid, date, date, uuid),
  erp.branch_order_branch_totals(uuid, uuid, date, date)
to erp_app;
