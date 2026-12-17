-- 0077 · Branch stock, step 5 — the branch scorecard
--
-- Requirements: INV-003 · INV-006 · INV-007 · RPT-001 · IAM-006 · CAP-P04
-- ADR-0080 (proposed), its step 5 addendum · ADR-0035 · ADR-0027 · Q-06
--
-- Wave 3 of docs/program/feature-gap-plan.md, step 5: how each branch keeps its stock, for
-- management. The owner answered three questions on 2026-12-17:
--
--   W3-G  STOCK FIGURES SIDE BY SIDE, NO COMBINED SCORE. Per branch: business days closed in the
--         period and closing counts done on them; waste, damage and expiry written off; usage the
--         records do not explain (0076's `unaccounted`); and what branch-order deliveries brought
--         short or damaged. Nothing is weighted or added into one mark.
--   W3-H  LOSSES ACROSS ITEMS ARE ADDED IN RIYALS AT THE TRANSFER PRICE (0018), held as whole
--         halalas. An item's price per base unit is the price in force, at the movement's moment,
--         of its smallest pack that has one, divided by that pack's factor; a quantity's value is
--         rounded half away from zero, as 0026 rounds a line, entry by entry. An item with no price
--         then counts at nothing and is counted apart (`unpriced_items`), never guessed at. A
--         delivery shortfall is valued at its order line's own price, as 0027 values what arrived.
--   W3-I  MANAGEMENT ONLY, ALL BRANCHES SIDE BY SIDE, ON 0027'S RIGHT: read on
--         ordering.branch_order_reports, organisation-wide. No branch reads it, and no branch is
--         shown riyals by it. The period is 0027's: [from, to) in calendar days, 1 to 366.
--
-- DAYS ARE THE BRANCH'S BUSINESS DAYS (Q-06). A write-off counts on the business day of its
-- moment; a reversal counts as the kind it reverses, against it, on its own day. Unexplained usage
-- counts on the closing count's day that ends its window (W3-E). A delivery shortfall counts on the
-- business day its standing receipt was made, or its calendar day where the branch had no closing
-- time then. A day is closed once its closing moment has passed with a closing time in force.
--
-- 0076'S USAGE IS READ ONCE, NOT TWICE. Its window query moves into erp.branch_usage_figures(),
-- granted to nobody, which both erp.branch_usage() (recreated, same columns, same refusals) and the
-- scorecard read, so the scorecard's unexplained figure is the usage page's, line for line.
--
-- A read: no table, no log, no decision.

-- ---------------------------------------------------------------------------
-- Usage between closing counts, as numbers — granted to nobody
-- ---------------------------------------------------------------------------

-- 0076's window query, unchanged, for every closing count of a branch whose business day lies in
-- [p_from, p_to] (both included, as the usage page states them), with the count's closing moment.
-- It asks nobody anything: its two callers ask first.
create or replace function erp.branch_usage_figures(p_facility_id uuid, p_from date, p_to date)
returns table (
  closing_count_id uuid, from_day date, to_day date, closes_at timestamptz, item_id uuid,
  opening numeric, received numeric, sent numeric, written_off numeric, adjusted numeric,
  closing numeric, sold numeric
)
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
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
    select n.decision_id, n.business_day, n.prev_day, n.closes_at, n.item_id,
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
                      where e.facility_id = p_facility_id and e.item_id = n.item_id and e.occurred_at <= n.closes_at), 0) as closing,
           -- TILL SALE (0076): what the tills sold in the window's days, by sale day.
           coalesce((select sum(case e.direction when 'out' then e.base_quantity else -e.base_quantity end)
                       from erp.till_sale_stock s
                       join erp.stock_ledger e on e.decision_id = s.decision_id
                      where s.branch_id = p_facility_id and e.item_id = n.item_id
                        and s.sale_day > n.prev_day and s.sale_day <= n.business_day), 0) as sold
      from counted n
  )
  select x.decision_id, x.prev_day + 1, x.business_day, x.closes_at, x.item_id,
         x.opening, x.received, x.sent, x.written_off, x.adjusted, x.closing, x.sold
    from figures x
$$;

-- ---------------------------------------------------------------------------
-- Usage between closing counts (0076's, reading the figures above)
-- ---------------------------------------------------------------------------

drop function erp.branch_usage(uuid, uuid, date, date);
create or replace function erp.branch_usage(p_actor_id uuid, p_facility_id uuid, p_from date, p_to date)
returns table (
  from_day date, to_day date, closing_count_id uuid, item_id uuid, code text, name_en text, name_ar text,
  base_unit_key text, opening text, received text, sent text, written_off text, adjusted text,
  closing text, used text, sold text, unaccounted text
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
  select x.from_day, x.to_day, x.closing_count_id, i.item_id, i.code::text, i.name_en, i.name_ar, i.base_unit_key,
         trim_scale(x.opening)::text, trim_scale(x.received)::text, trim_scale(x.sent)::text,
         trim_scale(x.written_off)::text, trim_scale(x.adjusted)::text, trim_scale(x.closing)::text,
         trim_scale(x.opening + x.received - x.sent - x.written_off + x.adjusted - x.closing)::text,
         trim_scale(x.sold)::text,
         trim_scale(x.opening + x.received - x.sent - x.written_off + x.adjusted - x.closing - x.sold)::text
    from erp.branch_usage_figures(p_facility_id, p_from, p_to) x
    join erp.item i on i.item_id = x.item_id
   order by x.to_day, i.code collate "C";
end;
$$;

-- ---------------------------------------------------------------------------
-- An item's transfer price per base unit — granted to nobody
-- ---------------------------------------------------------------------------

-- W3-H: the price in force at p_at of the item's smallest pack that has one, per base unit; NULL
-- where no pack of the item is priced then. A read, never a lock or a refusal: 0018's
-- erp.transfer_price_at() is what an order is priced by, and refuses; this only values a loss.
create or replace function erp.transfer_price_per_base(p_item_id uuid, p_at timestamptz)
returns numeric
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select p.price_minor / p.factor
    from erp.item_unit u
    cross join lateral erp.transfer_price_in_force(u.item_unit_id, p_at) p
   where u.item_id = p_item_id and p.price_id is not null
   order by p.factor, p.unit_key collate "C"
   limit 1
$$;

-- ---------------------------------------------------------------------------
-- The scorecard
-- ---------------------------------------------------------------------------

-- One row per branch, active or closed, in code order; a branch with nothing in the period has a
-- row of noughts, so no branch is missing from the side-by-side view. Money is whole halalas.
create or replace function erp.branch_scorecard(p_actor_id uuid, p_from date, p_to date)
returns table (
  branch_id uuid, code text, name_en text, name_ar text, status text,
  days_closed integer, closing_counts integer,
  written_off_minor bigint, unexplained_minor bigint, shortfall_minor bigint,
  unpriced_items integer, currency text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_order_reports', 'read', null);
  perform erp.assert_branch_order_report_period(p_from, p_to);

  return query
  with b as (
    select f.facility_id, f.code::text as code, f.name_en, f.name_ar, f.status, f.tz_name
      from erp.facility f
     where f.facility_type = 'branch'
  ),
  -- The period's days that have closed, each under the closing time in force when it closed:
  -- day D closed under decision K when K is the decision in force at D's closing moment by K's
  -- own time. Never today's time for every day, which a change would move (found in review).
  closed as (
    select b.facility_id, count(distinct g.d)::integer as n
      from b
      cross join generate_series(p_from, p_to - 1, interval '1 day') g(d)
      join erp.branch_closing_decision k on k.facility_id = b.facility_id
      cross join lateral (select erp.branch_day_closes_at(g.d::date, b.tz_name, k.closing) as at) x
     where x.at <= now()
       and k.decision_id = (select i.decision_id from erp.branch_closing_decision i
                             where i.facility_id = b.facility_id and i.effective_at <= x.at
                             order by i.effective_at desc limit 1)
     group by b.facility_id
  ),
  counts as (
    select l.facility_id, count(*)::integer as n
      from erp.branch_closing_count_log l
     where l.business_day >= p_from and l.business_day < p_to
     group by l.facility_id
  ),
  -- Waste, damage and expiry, and their reversals counted against them, on their business day.
  written as (
    select e.facility_id, e.item_id,
           case e.direction when 'out' then e.base_quantity else -e.base_quantity end as qty,
           erp.transfer_price_per_base(e.item_id, e.occurred_at) as per_base
      from b
      join erp.stock_ledger e on e.facility_id = b.facility_id
      left join erp.stock_ledger t on t.entry_id = e.reverses_entry_id
     where coalesce(t.kind, e.kind) in ('waste', 'damage', 'expiry')
       and e.occurred_at >= (p_from - 2)::timestamp at time zone 'UTC'
       and e.occurred_at <  (p_to + 2)::timestamp at time zone 'UTC'
       and erp.branch_day_for(e.occurred_at, b.tz_name, erp.branch_closing_at(b.facility_id, e.occurred_at)) >= p_from
       and erp.branch_day_for(e.occurred_at, b.tz_name, erp.branch_closing_at(b.facility_id, e.occurred_at)) <  p_to
  ),
  written_sum as (
    select w.facility_id,
           coalesce(sum(round(w.qty * w.per_base)), 0)::bigint as minor,
           array_agg(distinct w.item_id) filter (where w.per_base is null) as unpriced
      from written w
     group by w.facility_id
  ),
  -- What the records do not explain, window by window, at the price when the window closed.
  usage as (
    select b.facility_id, u.item_id,
           u.opening + u.received - u.sent - u.written_off + u.adjusted - u.closing - u.sold as qty,
           erp.transfer_price_per_base(u.item_id, u.closes_at) as per_base
      from b
      cross join lateral erp.branch_usage_figures(b.facility_id, p_from, p_to - 1) u
  ),
  usage_sum as (
    select u.facility_id,
           coalesce(sum(round(u.qty * u.per_base)), 0)::bigint as minor,
           array_agg(distinct u.item_id) filter (where u.per_base is null and u.qty <> 0) as unpriced
      from usage u
     group by u.facility_id
  ),
  -- Short and damaged on every standing receipt, at the line's own price (0027's valuation).
  short as (
    select o.branch_id as facility_id,
           coalesce(sum(round((rl.short_quantity + rl.damaged_quantity) * l.price_minor)), 0)::bigint as minor
      from erp.branch_order_decision d
      join erp.branch_order o on o.branch_order_id = d.branch_order_id
      join b on b.facility_id = o.branch_id
      join erp.branch_order_receipt_line rl on rl.decision_id = d.decision_id
      join erp.branch_order_line l on l.decision_id = rl.lines_decision_id and l.line_no = rl.line_no
     where d.kind = 'order_received'
       and d.decided_at >= (p_from - 2)::timestamp at time zone 'UTC'
       and d.decided_at <  (p_to + 2)::timestamp at time zone 'UTC'
       and coalesce(erp.branch_day_for(d.decided_at, b.tz_name, erp.branch_closing_at(b.facility_id, d.decided_at)),
                    (d.decided_at at time zone b.tz_name)::date) >= p_from
       and coalesce(erp.branch_day_for(d.decided_at, b.tz_name, erp.branch_closing_at(b.facility_id, d.decided_at)),
                    (d.decided_at at time zone b.tz_name)::date) <  p_to
       and not exists (select 1 from erp.branch_order_decision r where r.reverses_decision_id = d.decision_id)
     group by o.branch_id
  )
  select b.facility_id, b.code, b.name_en, b.name_ar, b.status,
         coalesce(cl.n, 0), coalesce(ct.n, 0),
         coalesce(ws.minor, 0), coalesce(us.minor, 0), coalesce(sh.minor, 0),
         (select count(distinct x)::integer
            from unnest(coalesce(ws.unpriced, '{}'::uuid[]) || coalesce(us.unpriced, '{}'::uuid[])) x),
         'SAR'::text
    from b
    left join closed cl on cl.facility_id = b.facility_id
    left join counts ct on ct.facility_id = b.facility_id
    left join written_sum ws on ws.facility_id = b.facility_id
    left join usage_sum us on us.facility_id = b.facility_id
    left join short sh on sh.facility_id = b.facility_id
   order by b.code collate "C";
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

-- The two reads; not the figures or the price per base unit, which ask nobody anything.
grant execute on function erp.branch_usage(uuid, uuid, date, date) to erp_app;
grant execute on function erp.branch_scorecard(uuid, date, date) to erp_app;
