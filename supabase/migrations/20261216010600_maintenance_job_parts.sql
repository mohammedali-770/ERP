-- 0106 · Maintenance, gap 31 — spare parts taken from stock for a job (ADR-0114)
--
-- The owner chose (2026-12-17, Q5): spare parts are ordinary stock items in the facility's own
-- stock, and using one on a job takes it out of that stock. So nothing here keeps a count: the
-- part is an item, its stock is 0020's, and its minimum, cost and lots are theirs too.
--
--   P1. A part issued to a job is one stock decision of kind `adjustment`, out, at the job's
--       facility, posted through 0020's seam as it stands (erp.post_stock(), not widened), with
--       the job named in its reason. Its link to the job is written once.
--   P2. It is recorded by whoever keeps that facility's stock (write on its stock right,
--       erp.stock_right_at()) and may read maintenance jobs there: the storekeeper hands the
--       part over and records it against the job (ADR-0114 §2). No new right is granted.
--   P3. Only to a job still open: not closed, not cancelled.
--   P4. Taken back as any stock decision is, by 0020's reversal; the job's list then says so.
--   P5. A job's parts are read by whoever reads the job.
--
-- No `set local search_path` here: migrations are applied outside a transaction block.

-- ---------------------------------------------------------------------------
-- The link
-- ---------------------------------------------------------------------------

create table erp.maintenance_job_part (
  stock_decision_id  uuid        primary key,
  maintenance_job_id uuid        not null references erp.maintenance_job (maintenance_job_id),
  facility_id        uuid        not null,
  -- P1: the stock decision is at the job's facility.
  constraint maintenance_job_part_is_its_stock foreign key (stock_decision_id, facility_id)
    references erp.stock_decision (decision_id, facility_id)
);

comment on table erp.maintenance_job_part is
  'ADR-0114 (Q5). Which maintenance job a stock adjustment out was issued to. Written once.';

create or replace function erp.maintenance_job_part_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception 'which job a part was issued to is written once'
    using errcode = 'restrict_violation', constraint = 'maintenance_job_part_is_fixed';
end;
$$;

create trigger maintenance_job_part_is_fixed
  before update or delete on erp.maintenance_job_part
  for each row execute function erp.maintenance_job_part_guard();
create trigger maintenance_job_parts_are_never_truncated
  before truncate on erp.maintenance_job_part
  for each statement execute function erp.maintenance_job_part_guard();

-- ---------------------------------------------------------------------------
-- Issuing parts
-- ---------------------------------------------------------------------------

-- Parts handed over for a job: each line an item's pack and a quantity as decimal text; every
-- line goes out. The moment is now; an override of negative stock is the seam's, stated or null.
create or replace function erp.issue_maintenance_parts(
  p_decision_id        uuid,
  p_maintenance_job_id uuid,
  p_lines              jsonb,
  p_override_reason    text,
  p_actor_id           uuid,
  p_decided_at         timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  j       erp.maintenance_job;
  v_no    bigint;
  v_lines jsonb;
begin
  select x.* into j from erp.maintenance_job x where x.maintenance_job_id = p_maintenance_job_id;
  if not found then
    perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', null);
    raise exception 'no maintenance job %', p_maintenance_job_id
      using errcode = 'no_data_found', constraint = 'maintenance_job_exists';
  end if;
  -- P2. The storekeeper, who may read the job.
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', j.facility_id);
  perform erp.assert_permitted(p_actor_id, erp.stock_right_at(j.facility_id), 'write', j.facility_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);

  -- P3. Under the job's row lock, so a close in flight is seen.
  select x.* into j from erp.maintenance_job x where x.maintenance_job_id = p_maintenance_job_id for share;
  if j.state in ('closed', 'cancelled') then
    raise exception 'this job is %: it takes no more parts', j.state
      using errcode = 'restrict_violation', constraint = 'maintenance_job_part_job_is_open';
  end if;

  -- P1. Every line out, carrying on only its pack and its quantity; 0020 checks both.
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'parts issued name at least one line'
      using errcode = 'check_violation', constraint = 'stock_lines_are_stated';
  end if;
  select jsonb_agg(jsonb_build_object('item_unit_id', l -> 'item_unit_id', 'quantity', l -> 'quantity', 'direction', 'out')
                   order by n)
    into v_lines
    from jsonb_array_elements(p_lines) with ordinality as x(l, n);

  select d.seq into v_no from erp.maintenance_job_decision d where d.decision_id = j.reported_decision_id;
  perform erp.post_stock(p_decision_id, 'adjustment', j.facility_id, null, v_lines, null,
                         format('Used on maintenance job %s', v_no), p_override_reason, p_actor_id, p_decided_at);
  insert into erp.maintenance_job_part (stock_decision_id, maintenance_job_id, facility_id)
  values (p_decision_id, j.maintenance_job_id, j.facility_id);
end;
$$;

comment on function erp.issue_maintenance_parts(uuid, uuid, jsonb, text, uuid, timestamptz) is
  'ADR-0114 (Q5). Parts handed over for a job: one stock adjustment out at its facility, through the seam. A retry is answered on stock_decision_pkey.';

-- ---------------------------------------------------------------------------
-- Reading them
-- ---------------------------------------------------------------------------

-- A job's parts, line by line, for whoever reads the job (as erp.get_maintenance_job() asks).
create or replace function erp.maintenance_job_parts(p_actor_id uuid, p_maintenance_job_id uuid)
returns table (
  stock_decision_id uuid, line_no integer, item_id uuid, item_code text, item_name_en text, item_name_ar text,
  item_unit_id uuid, unit_key text, quantity text, issued_by uuid, issued_at timestamptz, reversed boolean
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  j      erp.maintenance_job;
  v_seen boolean;
begin
  select x.* into j from erp.maintenance_job x where x.maintenance_job_id = p_maintenance_job_id;
  v_seen := found;
  -- As erp.get_maintenance_job() (0101) asks, line for line: erp.permission_granted() reads the
  -- roles alone, so a reader there is asked again through erp.assert_permitted(), which also asks
  -- whether the capability is open at the job's facility (CAP-P02; found in review).
  if v_seen and not erp.permission_granted(p_actor_id, 'maintenance.jobs', 'read', j.facility_id) then
    perform erp.assert_permitted(p_actor_id, 'maintenance.work', 'read', null);
    v_seen := coalesce(j.technician_id = p_actor_id, false);
  elsif v_seen then
    perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', j.facility_id);
  end if;
  if not v_seen then
    raise exception 'no maintenance job %', p_maintenance_job_id
      using errcode = 'no_data_found', constraint = 'maintenance_job_exists';
  end if;

  return query
  select l.decision_id, l.line_no, i.item_id, i.code::text, i.name_en, i.name_ar, l.item_unit_id, l.unit_key,
         trim_scale(l.quantity)::text, d.actor_id, d.decided_at,
         exists (select 1 from erp.stock_decision r where r.reverses_decision_id = d.decision_id)
    from erp.maintenance_job_part p
    join erp.stock_decision d on d.decision_id = p.stock_decision_id
    join erp.stock_ledger l on l.decision_id = d.decision_id
    join erp.item i on i.item_id = l.item_id
   where p.maintenance_job_id = j.maintenance_job_id
   order by d.seq, l.line_no;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and row-level security
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.issue_maintenance_parts(uuid, uuid, jsonb, text, uuid, timestamptz),
  erp.maintenance_job_parts(uuid, uuid)
to erp_app;

alter table erp.maintenance_job_part enable row level security;
alter table erp.maintenance_job_part force row level security;
create policy erp_read_all on erp.maintenance_job_part for select to erp_read using (true);
