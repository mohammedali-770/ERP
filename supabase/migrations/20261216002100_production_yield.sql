-- 0036 · Production yield check — each batch's use beside its recipe, flagged past 5%
--
-- Requirements: MFG-006 · INV-011 · IAM-006 · PRG-014
-- ADR-0036 · ADR-0044 (proposed)
--
-- Phase 1 of the feature-gap plan, gap 7. The warehouse showed the factory manager, for each
-- batch, how far what was used strayed from the recipe, and flagged a batch past 5%. 0028
-- already keeps both sides of every line (production_batch_line.base_quantity beside
-- expected_base_quantity, MFG-006), so this adds one read and nothing else: no table, no
-- capability, no write. It is read with 0028's own gates, as erp.production_batches() is.
--
-- A LINE'S DEVIATION is what was used less what the recipe expected, over what it expected:
-- (used − expected) ÷ expected. A batch is FLAGGED when any line strays by more than the
-- tolerance either way — over-use costs money, under-use changes the product — or when it used
-- an item its recipe does not name (expected 0, used more). A line that expected nothing and
-- used nothing says nothing. Exactly 5% is within tolerance: "over 5%" is the warehouse's rule.
--
-- A REVERSED BATCH is listed, as it is on the batches list, and never flagged: it made
-- nothing, so nothing it used stands.
--
-- The tolerance is a constant here, returned with every row so the console states the figure
-- the database used and never keeps its own. A tolerance per item or per factory would be an
-- owner's decision and a recorded one (ADR-0044 §4).

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

create or replace function erp.production_yield_tolerance_percent()
returns numeric
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$ select 5::numeric $$;

comment on function erp.production_yield_tolerance_percent() is
  'The yield check''s tolerance, in percent either way (ADR-0044 §2): a batch line straying further is flagged.';

-- Every batch made at a factory in a period, newest first, with how far its use strayed from
-- its recipe. Percentages leave as decimal text to one place, never a float.
create or replace function erp.production_yield(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_from        date,
  p_to          date
)
returns table (
  batch_id uuid, business_date date, produced_at timestamptz, state text,
  item_id uuid, code text, name_en text, name_ar text, base_unit_key text, base_quantity text,
  line_count integer, lines_off integer, unplanned_lines integer,
  worst_line_no integer, worst_item_code text, worst_percent text,
  tolerance_percent text, flagged boolean
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  f     erp.facility;
  v_tol numeric := erp.production_yield_tolerance_percent();
begin
  perform erp.assert_stock_facility_named(p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'factory.production', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  f := erp.production_factory(p_facility_id);
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > 366 then
    raise exception 'a period is 1 to 366 days, from its first day up to the day after its last'
      using errcode = 'invalid_parameter_value', constraint = 'production_period';
  end if;

  return query
  with line as (
    select l.batch_id, l.line_no, li.code::text as item_code, l.base_quantity, l.expected_base_quantity,
           case when l.expected_base_quantity > 0
                then (l.base_quantity - l.expected_base_quantity) * 100 / l.expected_base_quantity end as pct,
           l.expected_base_quantity = 0 and l.base_quantity > 0 as unplanned
      from erp.production_batch_line l
      join erp.production_batch b on b.batch_id = l.batch_id
      join erp.item li on li.item_id = l.item_id
     where b.facility_id = f.facility_id and b.business_date >= p_from and b.business_date < p_to
  ),
  worst as (
    -- The line that strayed furthest: one the recipe does not name first, then the largest
    -- deviation either way, then the first line.
    select distinct on (x.batch_id) x.batch_id, x.line_no, x.item_code, x.pct
      from line x
     where x.unplanned or x.pct is not null
     order by x.batch_id, x.unplanned desc, abs(x.pct) desc nulls last, x.line_no
  ),
  tally as (
    select x.batch_id, count(*)::integer as line_count,
           count(*) filter (where x.unplanned or abs(x.pct) > v_tol)::integer as lines_off,
           count(*) filter (where x.unplanned)::integer as unplanned_lines
      from line x
     group by x.batch_id
  )
  select b.batch_id, b.business_date, b.produced_at, b.state, i.item_id, i.code::text, i.name_en, i.name_ar,
         i.base_unit_key::text, trim_scale(b.base_quantity)::text,
         coalesce(t.line_count, 0), coalesce(t.lines_off, 0), coalesce(t.unplanned_lines, 0),
         w.line_no, w.item_code, case when w.pct is null then null else round(w.pct, 1)::text end,
         trim_scale(v_tol)::text,
         b.state = 'recorded' and coalesce(t.lines_off, 0) > 0
    from erp.production_batch b
    join erp.item i on i.item_id = b.item_id
    join erp.production_decision d on d.decision_id = b.recorded_decision_id
    left join tally t on t.batch_id = b.batch_id
    left join worst w on w.batch_id = b.batch_id
   where b.facility_id = f.facility_id and b.business_date >= p_from and b.business_date < p_to
   order by b.produced_at desc, d.seq desc;
end;
$$;

comment on function erp.production_yield(uuid, uuid, date, date) is
  'Each batch made at a factory in a period, with how far its use strayed from its recipe and whether it is flagged (MFG-006, ADR-0044). Read with 0028''s gates.';

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

grant execute on function erp.production_yield(uuid, uuid, date, date) to erp_app;
