-- 0075 · Branch stock, step 3b — usage between closing counts, day by day
--
-- Requirements: INV-003 · INV-009 · IAM-006 · CAP-P04
-- ADR-0080 (proposed), its step 3b addendum · ADR-0029 §3 · Q-06
--
-- Wave 3 of docs/program/feature-gap-plan.md, gap 74. What a branch used is what it had, plus
-- what came in, less what went out, less what it was found to hold. The owner chose on
-- 2026-12-17 (W3-E) to work it out BETWEEN CLOSING COUNTS, DAY BY DAY: one row per item per
-- closing count, from the closing count before it; days with no closing count join the next
-- counted day. Branches see quantities, never costs.
--
-- A READ, NOTHING MORE. Every figure is the ledger's, in the item's base unit, as decimal text:
--   opening     the book at the previous closing count's moment, that count included;
--   received    what came in between: branch-order deliveries, transfers received and what came
--               back from a transfer not received, less any of them reversed;
--   sent        transfers sent;
--   written_off waste, damage and expiry, less any of them reversed;
--   adjusted    adjustments, in less out, less any reversed;
--   closing     what the closing count found;
--   used        opening + received - sent - written_off + adjusted - closing: what left with no
--               record, which until the till-sales deduction (step 4) is what was sold and used.
-- A count made between two closing counts is a correction of the book, and its difference is in
-- "used", since it is what the book could not account for. An item the closing count did not
-- count has no row: what it held is not known. The first closing count of a branch has none
-- before it, and no row.
--
-- WHO: read on inventory.branch_stock (0070, hidden) at the branch, and read on items there.
--
-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- The usage at a branch for the closing counts that closed a business day from p_from to p_to,
-- both counted: at most 92 days, stated, never defaulted.
create or replace function erp.branch_usage(p_actor_id uuid, p_facility_id uuid, p_from date, p_to date)
returns table (
  from_day date, to_day date, closing_count_id uuid, item_id uuid, code text, name_en text, name_ar text,
  base_unit_key text, opening text, received text, sent text, written_off text, adjusted text,
  closing text, used text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_type text;
begin
  perform erp.assert_permitted(p_actor_id, erp.stock_right_at(p_facility_id), 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  select f.facility_type into v_type from erp.facility f where f.facility_id = p_facility_id;
  if v_type is distinct from 'branch' then
    raise exception 'usage between closing counts is a branch''s: a % counts its stock as it moves', coalesce(v_type, 'facility')
      using errcode = 'restrict_violation', constraint = 'branch_usage_at_a_branch';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from >= 92 then
    raise exception 'a usage period is 1 to 92 business days, from its first to its last, both stated'
      using errcode = 'check_violation', constraint = 'branch_usage_period';
  end if;

  return query
  with c as (
    select l.decision_id, l.business_day, l.closes_at,
           (select p.business_day from erp.branch_closing_count_log p
             where p.facility_id = l.facility_id and p.business_day < l.business_day
             order by p.business_day desc limit 1) as prev_day,
           (select p.closes_at from erp.branch_closing_count_log p
             where p.facility_id = l.facility_id and p.business_day < l.business_day
             order by p.business_day desc limit 1) as prev_at
      from erp.branch_closing_count_log l
     where l.facility_id = p_facility_id and l.business_day between p_from and p_to
  ),
  counted as (
    select distinct c.decision_id, c.business_day, c.closes_at, c.prev_day, c.prev_at, k.item_id
      from c
      join erp.stock_count_log k on k.decision_id = c.decision_id
     where c.prev_at is not null
  ),
  -- Each entry of the window, with the kind it counts as: a reversal counts as what it reverses.
  moved as (
    select n.decision_id, n.item_id,
           coalesce(t.kind, e.kind) as kind,
           case e.direction when 'in' then e.base_quantity else -e.base_quantity end as qty
      from counted n
      join erp.stock_ledger e on e.facility_id = p_facility_id and e.item_id = n.item_id
                             and e.occurred_at > n.prev_at and e.occurred_at < n.closes_at
      left join erp.stock_ledger t on t.entry_id = e.reverses_entry_id
  ),
  figures as (
    select n.decision_id, n.business_day, n.prev_day, n.item_id,
           coalesce((select sum(case e.direction when 'in' then e.base_quantity else -e.base_quantity end)
                       from erp.stock_ledger e
                      where e.facility_id = p_facility_id and e.item_id = n.item_id and e.occurred_at <= n.prev_at), 0) as opening,
           coalesce((select sum(m.qty) from moved m where m.decision_id = n.decision_id and m.item_id = n.item_id
                       and m.kind in ('delivery_in', 'transfer_in', 'transfer_back')), 0) as received,
           coalesce((select -sum(m.qty) from moved m where m.decision_id = n.decision_id and m.item_id = n.item_id
                       and m.kind = 'transfer_out'), 0) as sent,
           coalesce((select -sum(m.qty) from moved m where m.decision_id = n.decision_id and m.item_id = n.item_id
                       and m.kind in ('waste', 'damage', 'expiry')), 0) as written_off,
           coalesce((select sum(m.qty) from moved m where m.decision_id = n.decision_id and m.item_id = n.item_id
                       and m.kind = 'adjustment'), 0) as adjusted,
           coalesce((select sum(case e.direction when 'in' then e.base_quantity else -e.base_quantity end)
                       from erp.stock_ledger e
                      where e.facility_id = p_facility_id and e.item_id = n.item_id and e.occurred_at <= n.closes_at), 0) as closing
      from counted n
  )
  select x.prev_day + 1, x.business_day, x.decision_id, i.item_id, i.code::text, i.name_en, i.name_ar, i.base_unit_key,
         trim_scale(x.opening)::text, trim_scale(x.received)::text, trim_scale(x.sent)::text,
         trim_scale(x.written_off)::text, trim_scale(x.adjusted)::text, trim_scale(x.closing)::text,
         trim_scale(x.opening + x.received - x.sent - x.written_off + x.adjusted - x.closing)::text
    from figures x
    join erp.item i on i.item_id = x.item_id
   order by x.business_day, i.code collate "C";
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

grant execute on function erp.branch_usage(uuid, uuid, date, date) to erp_app;
