-- 0109 · Maintenance, gap 36 — what maintenance cost, job by job (ADR-0117)
--
-- Requirements: AST-004 · AST-007 · RPT-001 · IAM-006 · CAP-P02
-- ADR-0042 · ADR-0110 · ADR-0113 · ADR-0114 · ADR-0115 · ADR-0117 (proposed)
--
-- The warehouse system could not say what a repair cost: parts came off a paper list and
-- contractors' bills sat in a folder. Wave 8 records both against the job: the spare parts the
-- storekeeper issued (0106, stock adjustments out through 0020's seam) and the contractors' bills
-- the supervisor recorded (0107). This read adds them up, for a stated period:
--
--   K1. A job's parts cost what the stock cost ledger (0033) valued their issue at, less what
--       a reversal of an issue put back, each on its own business day. Costs are pulled by
--       erp.cost_stock() first, as every costing read does. A part with no cost counts at
--       nothing and says so.
--   K2. A job's contractor bills count at their amount as billed, with VAT, on the day billed,
--       while not voided.
--   K3. A row is a job with any cost in the period, with its facility and the asset it is
--       about, if any (0104). The console adds jobs up by facility and asset.
--   K4. Read by whoever reads both maintenance jobs and stock costs where asked, at one
--       facility or organisation-wide. A period is 1 to 366 days, never defaulted.
--
-- No `set local search_path` here: migrations are applied outside a transaction block.

create or replace function erp.maintenance_costs(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_from        date,
  p_to          date
)
returns table (
  maintenance_job_id uuid, job_no bigint, facility_id uuid, facility_code text, title text, state text,
  maintenance_asset_id uuid, asset_code text, asset_name text,
  parts_minor bigint, parts_unpriced boolean, bills_minor bigint, bill_count integer, total_minor bigint
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  -- K4. Both rights, where asked.
  perform erp.assert_permitted(p_actor_id, 'maintenance.jobs', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.costing', 'read', p_facility_id);
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > 366 then
    raise exception 'a period is 1 to 366 days, from its first day up to the day after its last'
      using errcode = 'invalid_parameter_value', constraint = 'maintenance_costs_period';
  end if;
  perform erp.cost_stock();

  return query
  with part as (
    -- K1. Every entry a part's issue made, and every reversal of one, signed and valued.
    select p.maintenance_job_id,
           case when e.kind = 'reversal' then -1 else 1 end * c.value_minor as value_minor,
           c.basis = 'none' or (e.kind = 'reversal' and tc.basis = 'none') as unpriced
      from erp.stock_ledger e
      join erp.stock_cost_ledger c on c.entry_id = e.entry_id
      left join erp.stock_ledger t on t.entry_id = e.reverses_entry_id
      left join erp.stock_cost_ledger tc on tc.entry_id = t.entry_id
      join erp.maintenance_job_part p on p.stock_decision_id = coalesce(t.decision_id, e.decision_id)
     where e.business_date >= p_from and e.business_date < p_to
       and (p_facility_id is null or e.facility_id = p_facility_id)
       and (e.kind <> 'reversal' or t.decision_id is not null)
  ),
  parts as (
    select x.maintenance_job_id, sum(x.value_minor)::bigint as value_minor, bool_or(x.unpriced) as unpriced
      from part x group by x.maintenance_job_id
  ),
  bills as (
    -- K2. As billed, with VAT, while standing.
    select b.maintenance_job_id, sum(b.amount_minor)::bigint as amount_minor, count(*)::integer as n
      from erp.maintenance_contractor_bill b
     where b.billed_on >= p_from and b.billed_on < p_to
       and (p_facility_id is null or b.facility_id = p_facility_id)
       and not exists (select 1 from erp.maintenance_contractor_bill_void v where v.bill_id = b.bill_id)
     group by b.maintenance_job_id
  ),
  costed as (
    select coalesce(pa.maintenance_job_id, bi.maintenance_job_id) as maintenance_job_id,
           coalesce(pa.value_minor, 0) as parts_minor, coalesce(pa.unpriced, false) as unpriced,
           coalesce(bi.amount_minor, 0) as bills_minor, coalesce(bi.n, 0) as n
      from parts pa
      full join bills bi on bi.maintenance_job_id = pa.maintenance_job_id
  )
  select j.maintenance_job_id, d.seq, f.facility_id, f.code::text, j.title, j.state,
         a.maintenance_asset_id, a.code, a.name,
         k.parts_minor, k.unpriced, k.bills_minor, k.n, (k.parts_minor + k.bills_minor)::bigint
    from costed k
    join erp.maintenance_job j on j.maintenance_job_id = k.maintenance_job_id
    join erp.maintenance_job_decision d on d.decision_id = j.reported_decision_id
    join erp.facility f on f.facility_id = j.facility_id
    left join erp.maintenance_job_asset ja on ja.maintenance_job_id = j.maintenance_job_id
    left join erp.maintenance_asset a on a.maintenance_asset_id = ja.maintenance_asset_id
   order by k.parts_minor + k.bills_minor desc, d.seq desc;
end;
$$;

comment on function erp.maintenance_costs(uuid, uuid, date, date) is
  'ADR-0117. What each maintenance job cost in a period: parts at their stock cost (0033), contractor bills as billed with VAT, not voided.';

revoke execute on all functions in schema erp from public;

grant execute on function erp.maintenance_costs(uuid, uuid, date, date) to erp_app;
