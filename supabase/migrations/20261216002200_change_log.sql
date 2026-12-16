-- 0037 · Change log — every recorded decision a person may already read, searchable in one place
--
-- Requirements: SUP-007 · IAM-003 · IAM-006 · CAP-P06 · PRG-014
-- ADR-0045 (proposed)
--
-- Phase 1 of the feature-gap plan, gap 16. Every change in the ERP is a decision row, with who
-- and when, in its module's append-only log; each record's page shows its own history. What
-- was missing is one place to ask "what changed, and who did it" across records: the
-- warehouse's activity log. This adds one read over the logs and nothing else: no table, no
-- capability, no write.
--
-- THE OWNER'S DECISION (2026-12-16): anyone may search it, and each person sees only changes to
-- records they may already open. So this read has NO RIGHT OF ITS OWN: it is asked ONE SOURCE
-- AT A TIME — items, suppliers, stock, and so on — and each source asks, through
-- erp.assert_permitted(), exactly the gates its module's own history read asks, at the same
-- scope, and filters to the same brand and facility. A person who may not read a source is
-- refused it as its own page would refuse them; the console asks only the sources its menu
-- shows the person, and lays their answers side by side, newest first. The log is never a door
-- to a record its page would not open.
--
-- A READ IS ASKED AT A SCOPE, as every read is: the facility worked at, or the organisation
-- (null). Sources kept at a facility — stock, minimums, purchase orders and limits, batches,
-- cut-offs — are read at their own facility, which must be named. Masters — items, suppliers,
-- transfer prices, facilities, recipes, lot rules, item sources — are read at any scope their
-- lists are, filtered to the scope's brand as their lists are.
--
-- NOT HERE YET, each for a reason (ADR-0045 §4): par levels and branch orders, whose read
-- rules depend on which side of an order or which supplying facility a person is at (ADR-0033
-- O5, ADR-0034 B4), and the capability and identity logs, which are the administrator's own
-- screens. Each can become a source once its gate is written here the way its module writes it.
--
-- WHAT A ROW SAYS: the source, the decision, its kind, when it was decided, who decided it
-- (an id: names are read on the console as every history does, SUP-007), the record it is
-- about with its code and names as they stand now, the facility where it has one, and the
-- reason or note given. Nothing else of the decision: its figures are on the record's page.
--
-- Searching: a period of 1 to 366 days by when decisions were made, in the scope's calendar;
-- optional text matched against the record's code and names, the kind and the reason;
-- optionally only the reader's own decisions; a page of 1 to 200, newest first, resumed after
-- the last row read by its moment and id, which every source orders by alike.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- The sources, in the order the console lists them.
create or replace function erp.change_log_sources()
returns text[]
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select array['item', 'supplier', 'transfer_price', 'facility', 'stock', 'stock_minimum', 'purchase_order',
               'purchase_limit', 'production', 'recipe', 'lot_rule', 'replenishment_source', 'order_cutoff']
$$;

create or replace function erp.change_log(
  p_actor_id     uuid,
  p_facility_id  uuid,
  p_source       text,
  p_from         date,
  p_to           date,
  p_search       text        default null,
  p_mine_only    boolean     default false,
  p_before_at    timestamptz default null,
  p_before_id    uuid        default null,
  p_limit        integer     default 100
)
returns table (
  source text, decision_id uuid, kind text, decided_at timestamptz, actor_id uuid,
  record_id uuid, record_code text, record_name_en text, record_name_ar text, facility_id uuid, reason text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  f        erp.facility;
  v_brand  uuid;
  v_search text := erp.normalise_label(p_search);
  v_tz     text;
  v_from   timestamptz;
  v_to     timestamptz;
  v_items  boolean := false;
begin
  if p_source is null or not (p_source = any (erp.change_log_sources())) then
    raise exception 'no change log source %', p_source
      using errcode = 'invalid_parameter_value', constraint = 'change_log_source';
  end if;
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > 366 then
    raise exception 'a period is 1 to 366 days, from its first day up to the day after its last'
      using errcode = 'invalid_parameter_value', constraint = 'change_log_period';
  end if;
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'a page holds 1 to 200 changes'
      using errcode = 'invalid_parameter_value', constraint = 'change_log_page_size';
  end if;
  if (p_before_at is null) <> (p_before_id is null) then
    raise exception 'a page is resumed after a moment and a decision together'
      using errcode = 'invalid_parameter_value', constraint = 'change_log_cursor';
  end if;

  -- Each source's gates, as its module's own history read asks them (named beside each).
  case p_source
    when 'item', 'lot_rule' then                       -- 0012's item_history, 0029's lot_rule_history
      perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
    when 'supplier' then                               -- 0016's supplier_history
      perform erp.assert_permitted(p_actor_id, 'procurement.suppliers', 'read', p_facility_id);
      v_items := erp.may_read_items(p_actor_id, p_facility_id);
    when 'transfer_price' then                         -- 0018's transfer_price_history
      perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
      perform erp.assert_permitted(p_actor_id, 'inventory.transfer_prices', 'read', p_facility_id);
    when 'facility' then                               -- 0019's facility_history
      perform erp.assert_permitted(p_actor_id, 'org.facilities', 'read', p_facility_id);
    when 'stock' then                                  -- 0020's stock_history
      perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
      perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'read', p_facility_id);
      perform erp.assert_stock_facility_named(p_facility_id);
    when 'stock_minimum' then                          -- 0022's stock_minimum_history
      perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
      perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'read', p_facility_id);
      perform erp.assert_permitted(p_actor_id, 'inventory.stock_alerts', 'read', p_facility_id);
      perform erp.assert_stock_facility_named(p_facility_id);
    when 'purchase_order' then                         -- 0023's purchase_orders
      perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
      perform erp.assert_permitted(p_actor_id, 'procurement.purchase_orders', 'read', p_facility_id);
      perform erp.assert_permitted(p_actor_id, 'procurement.suppliers', 'read', p_facility_id);
      perform erp.assert_stock_facility_named(p_facility_id);
    when 'purchase_limit' then                         -- 0023's purchase_limit_history
      perform erp.assert_permitted(p_actor_id, 'procurement.purchase_limits', 'read', p_facility_id);
      perform erp.assert_stock_facility_named(p_facility_id);
    when 'production' then                             -- 0028's production_batches
      perform erp.assert_stock_facility_named(p_facility_id);
      perform erp.assert_permitted(p_actor_id, 'factory.production', 'read', p_facility_id);
      perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
      f := erp.production_factory(p_facility_id);
    when 'recipe' then                                 -- 0028's item_recipes: a factory, or the organisation
      f := erp.recipe_acting_at(p_facility_id);
      perform erp.assert_permitted(p_actor_id, 'factory.production', 'read', f.facility_id);
      perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', f.facility_id);
    when 'replenishment_source' then                   -- 0024's replenishment_source_history
      perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
      perform erp.assert_permitted(p_actor_id, 'ordering.setup', 'read', p_facility_id);
    when 'order_cutoff' then                           -- 0024's order_cutoff_history: its own facility
      perform erp.assert_permitted(p_actor_id, 'ordering.setup', 'read', p_facility_id);
      f := erp.assert_supplying_facility(p_facility_id, false);
  end case;

  if p_facility_id is not null and f.facility_id is null then
    select x.* into f from erp.facility x where x.facility_id = p_facility_id;
    if not found then
      raise exception 'no facility %', p_facility_id using errcode = 'no_data_found', constraint = 'facility_exists';
    end if;
  end if;
  -- The period's days are the scope's calendar: a facility's own, or Riyadh's for the
  -- organisation, as every report's (ADR-0035 R1).
  v_tz := coalesce(f.tz_name, 'Asia/Riyadh');
  v_from := p_from::timestamp at time zone v_tz;
  v_to := p_to::timestamp at time zone v_tz;
  v_brand := erp.item_facility_brand(p_facility_id);

  return query
  with entry as (
    -- Items: a master, of the scope's brand.
    select 'item'::text as source, d.decision_id, d.kind, d.decided_at, d.actor_id,
           i.item_id as record_id, i.code::text as record_code, i.name_en as record_name_en, i.name_ar as record_name_ar,
           null::uuid as facility_id, d.reason
      from erp.item_decision d join erp.item i on i.item_id = d.item_id
     where p_source = 'item' and (v_brand is null or i.brand_id = v_brand)
       and d.decided_at >= v_from and d.decided_at < v_to
    union all
    -- Suppliers: the supplier's own decisions to a reader of suppliers; a supply's, which
    -- names an item, only to one who may read that item here too (0016's supplier_history).
    select 'supplier', d.decision_id, d.kind, d.decided_at, d.actor_id,
           s.supplier_id, s.code::text, s.name_en, s.name_ar, null, d.reason
      from erp.supplier_decision d join erp.supplier s on s.supplier_id = d.supplier_id
     where p_source = 'supplier'
       and (d.supplier_item_id is null
            or (v_items and (v_brand is null
                             or exists (select 1 from erp.item i where i.item_id = d.item_id and i.brand_id = v_brand))))
       and d.decided_at >= v_from and d.decided_at < v_to
    union all
    select 'transfer_price', d.decision_id, d.kind, d.decided_at, d.actor_id,
           i.item_id, i.code::text, i.name_en, i.name_ar, null, d.reason
      from erp.transfer_price_decision d join erp.item i on i.item_id = d.item_id
     where p_source = 'transfer_price' and (v_brand is null or i.brand_id = v_brand)
       and d.decided_at >= v_from and d.decided_at < v_to
    union all
    select 'facility', d.decision_id, d.kind, d.decided_at, d.actor_id,
           x.facility_id, x.code::text, x.name_en, x.name_ar, x.facility_id, d.reason
      from erp.facility_decision d
      join erp.facility x on x.facility_id = d.facility_id
      join erp.operating_unit ou on ou.operating_unit_id = x.operating_unit_id
     where p_source = 'facility' and (v_brand is null or ou.brand_id = v_brand)
       and d.decided_at >= v_from and d.decided_at < v_to
    union all
    -- Stock at the facility worked at: a decision is its own record (its page lists its lines).
    select 'stock', d.decision_id, d.kind, d.decided_at, d.actor_id,
           d.decision_id, null, null, null, d.facility_id, coalesce(d.reason, d.override_reason)
      from erp.stock_decision d
     where p_source = 'stock' and d.facility_id = p_facility_id
       and d.decided_at >= v_from and d.decided_at < v_to
    union all
    select 'stock_minimum', d.decision_id, d.kind, d.decided_at, d.actor_id,
           i.item_id, i.code::text, i.name_en, i.name_ar, d.facility_id, d.reason
      from erp.stock_minimum_decision d join erp.item i on i.item_id = d.item_id
     where p_source = 'stock_minimum' and d.facility_id = p_facility_id
       and d.decided_at >= v_from and d.decided_at < v_to
    union all
    select 'purchase_order', d.decision_id, d.kind, d.decided_at, d.actor_id,
           o.purchase_order_id, o.number, null, null, d.facility_id, d.reason
      from erp.purchase_order_decision d join erp.purchase_order o on o.purchase_order_id = d.purchase_order_id
     where p_source = 'purchase_order' and d.facility_id = p_facility_id
       and d.decided_at >= v_from and d.decided_at < v_to
    union all
    select 'purchase_limit', d.decision_id, d.kind, d.decided_at, d.actor_id,
           d.facility_id, null, null, null, d.facility_id, d.reason
      from erp.purchase_limit_decision d
     where p_source = 'purchase_limit' and d.facility_id = p_facility_id
       and d.decided_at >= v_from and d.decided_at < v_to
    union all
    -- A batch, at its factory.
    select 'production', d.decision_id, d.kind, d.decided_at, d.actor_id,
           d.batch_id, i.code::text, i.name_en, i.name_ar, d.facility_id, d.note
      -- Through the batch: a reversal's decision names no item of its own (0028).
      from erp.production_decision d join erp.production_batch b on b.batch_id = d.batch_id
           join erp.item i on i.item_id = b.item_id
     where p_source = 'production' and d.facility_id = f.facility_id
       and d.decided_at >= v_from and d.decided_at < v_to
    union all
    -- A recipe version is its item's, of the scope's brand, as erp.item_recipes() reads it.
    select 'recipe', d.decision_id, d.kind, d.decided_at, d.actor_id,
           i.item_id, i.code::text, i.name_en, i.name_ar, d.facility_id, d.reason
      from erp.recipe_decision d join erp.item i on i.item_id = d.item_id
     where p_source = 'recipe' and (v_brand is null or i.brand_id = v_brand)
       and d.decided_at >= v_from and d.decided_at < v_to
    union all
    -- A lot rule asks read on items alone (0029's lot_rule_history).
    select 'lot_rule', d.decision_id, d.kind, d.decided_at, d.actor_id,
           i.item_id, i.code::text, i.name_en, i.name_ar, null, d.reason
      from erp.lot_rule_decision d join erp.item i on i.item_id = d.item_id
     where p_source = 'lot_rule' and (v_brand is null or i.brand_id = v_brand)
       and d.decided_at >= v_from and d.decided_at < v_to
    union all
    select 'replenishment_source', d.decision_id, d.kind, d.decided_at, d.actor_id,
           i.item_id, i.code::text, i.name_en, i.name_ar, d.facility_id, d.reason
      from erp.replenishment_source_decision d join erp.item i on i.item_id = d.item_id
     where p_source = 'replenishment_source' and (v_brand is null or i.brand_id = v_brand)
       and d.decided_at >= v_from and d.decided_at < v_to
    union all
    -- A cut-off is read at its own facility (0024's order_cutoff_history).
    select 'order_cutoff', d.decision_id, d.kind, d.decided_at, d.actor_id,
           x.facility_id, x.code::text, x.name_en, x.name_ar, d.facility_id, d.reason
      from erp.order_cutoff_decision d join erp.facility x on x.facility_id = d.facility_id
     where p_source = 'order_cutoff' and d.facility_id = f.facility_id
       and d.decided_at >= v_from and d.decided_at < v_to
  )
  select e.source, e.decision_id, e.kind, e.decided_at, e.actor_id, e.record_id, e.record_code,
         e.record_name_en, e.record_name_ar, e.facility_id, e.reason
    from entry e
   where (not coalesce(p_mine_only, false) or e.actor_id = p_actor_id)
     and (p_before_at is null or (e.decided_at, e.decision_id) < (p_before_at, p_before_id))
     and (v_search is null
          or strpos(lower(coalesce(e.record_code, '')), lower(v_search)) > 0
          or strpos(lower(coalesce(e.record_name_en, '')), lower(v_search)) > 0
          or strpos(coalesce(e.record_name_ar, ''), v_search) > 0
          or strpos(lower(e.kind), lower(replace(v_search, ' ', '_'))) > 0
          or strpos(lower(coalesce(e.reason, '')), lower(v_search)) > 0)
   order by e.decided_at desc, e.decision_id desc
   limit p_limit;
end;
$$;

comment on function erp.change_log(uuid, uuid, text, date, date, text, boolean, timestamptz, uuid, integer) is
  'One source''s recorded decisions at this scope, newest first, searchable (ADR-0045): asked with exactly the gates and filters of that source''s own history read. No right of its own.';

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

grant execute on function erp.change_log(uuid, uuid, text, date, date, text, boolean, timestamptz, uuid, integer) to erp_app;
