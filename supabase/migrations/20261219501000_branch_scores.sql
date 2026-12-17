-- 0310 · A 100-point score for each branch
--
-- Requirements: RPT-003 · INV-016
-- ADR-0310 (proposed) · ADR-0080's step 5 addendum (W3-G) · the Spicy Meal merge plan, Phase E · owner answer Q4
--
-- The Spicy Meal ERP scores each branch out of 100 for a period. Every branch starts at 100 and
-- loses points for:
--   waste      above 2% of what it received: 5 points per percent over, at most 30;
--   differences  the share of its deliveries it reported short or damaged, times 30;
--   no count   20 points unless it counted its stock at least once in every 30 days;
--   rejected   5 points per order of its that was rejected, at most 20.
-- A branch with no orders, deliveries, waste or counts in the period is not scored.
--
-- 0077's scorecard set the figures side by side and never one score (owner answer W3-G). The
-- owner chose his rules where the two systems differ (Q4, 2026-12-17), so the score is added on
-- top of the same figures; 0077's read is unchanged and still shown beside it.
--
-- WHAT IS READ, all when asked and nothing kept
--   received        what its branch orders brought usable, at each line's own price, on the
--                   supplier's day (0027's erp.branch_order_received_lines(), as its reports).
--   waste           0077's written_off_minor: waste, damage and expiry less their reversals, at
--                   the transfer price, on the branch's business day.
--   deliveries      its standing receipts on the supplier's day, and those with any line short
--                   or damaged.
--   counts          0077's closing_counts: closing counts of business days in the period.
--   rejected        its orders placed in the period that now stand rejected.
-- Read organisation-wide by the branch order reports' right, as 0077 is.

create or replace function erp.branch_scores(p_actor_id uuid, p_from date, p_to date)
returns table (
  branch_id uuid, code text, name_en text, name_ar text, status text,
  orders integer, received_minor bigint, written_off_minor bigint,
  -- Waste as a share of received, in tenths of a percent; null where nothing was received.
  waste_permille integer,
  deliveries integer, deliveries_with_difference integer,
  closing_counts integer, counts_needed integer, rejected integer,
  lost_waste integer, lost_differences integer, lost_no_count integer, lost_rejected integer,
  -- null: nothing happened at the branch in the period, so it is not scored.
  score integer
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_days integer := p_to - p_from;
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_order_reports', 'read', null);
  perform erp.assert_branch_order_report_period(p_from, p_to);

  return query
  with card as (
    select * from erp.branch_scorecard(p_actor_id, p_from, p_to)
  ),
  received as (
    select x.branch_id, sum(x.value_minor)::bigint as minor
      from erp.branch_order_received_lines(null, p_from, p_to) x
     group by x.branch_id
  ),
  delivered as (
    select o.branch_id,
           count(*)::integer as n,
           (count(*) filter (where exists (
              select 1 from erp.branch_order_receipt_line rl
               where rl.decision_id = d.decision_id and (rl.short_quantity > 0 or rl.damaged_quantity > 0))))::integer as diff
      from erp.branch_order_decision d
      join erp.branch_order o on o.branch_order_id = d.branch_order_id
      join erp.facility s on s.facility_id = o.supplier_id
     where d.kind = 'order_received'
       and d.decided_at >= (p_from - 1)::timestamp at time zone 'UTC'
       and d.decided_at <  (p_to + 1)::timestamp at time zone 'UTC'
       and (d.decided_at at time zone s.tz_name)::date >= p_from
       and (d.decided_at at time zone s.tz_name)::date <  p_to
       and not exists (select 1 from erp.branch_order_decision r where r.reverses_decision_id = d.decision_id)
     group by o.branch_id
  ),
  placed as (
    select o.branch_id, count(*)::integer as n,
           (count(*) filter (where o.state = 'rejected'))::integer as rejected
      from erp.branch_order o
     where o.business_date >= p_from and o.business_date < p_to
     group by o.branch_id
  ),
  figures as (
    select c.branch_id, c.code, c.name_en, c.name_ar, c.status,
           coalesce(p.n, 0) as orders, coalesce(r.minor, 0)::bigint as received, c.written_off_minor as written,
           case when coalesce(r.minor, 0) > 0
                then round(c.written_off_minor * 1000.0 / r.minor)::integer end as permille,
           coalesce(d.n, 0) as deliveries, coalesce(d.diff, 0) as diff,
           c.closing_counts as counts, ceil(v_days / 30.0)::integer as needed,
           coalesce(p.rejected, 0) as rejected
      from card c
      left join received r on r.branch_id = c.branch_id
      left join delivered d on d.branch_id = c.branch_id
      left join placed p on p.branch_id = c.branch_id
  ),
  lost as (
    select f.*,
           case when f.permille is null then 0
                else least(30, round(greatest(0, f.permille - 20) * 5 / 10.0)::integer) end as l_waste,
           case when f.deliveries > 0 then round(f.diff * 30.0 / f.deliveries)::integer else 0 end as l_diff,
           case when f.counts >= f.needed then 0 else 20 end as l_count,
           least(20, f.rejected * 5) as l_rejected,
           (f.orders > 0 or f.deliveries > 0 or f.written <> 0 or f.counts > 0) as active
      from figures f
  )
  select l.branch_id, l.code, l.name_en, l.name_ar, l.status,
         l.orders, l.received, l.written, l.permille, l.deliveries, l.diff, l.counts, l.needed, l.rejected,
         l.l_waste, l.l_diff, l.l_count, l.l_rejected,
         case when l.active then greatest(0, 100 - l.l_waste - l.l_diff - l.l_count - l.l_rejected) end
    from lost l
   order by l.code collate "C";
end;
$$;

comment on function erp.branch_scores(uuid, date, date) is
  'ADR-0310. Each branch''s 100-point score for a period, as the Spicy Meal ERP keeps it: points lost for waste above 2% of what it received, deliveries reported short or damaged, no closing count in 30 days and rejected orders. Read when asked; nothing is kept.';

revoke execute on all functions in schema erp from public;
grant execute on function erp.branch_scores(uuid, date, date) to erp_app;
