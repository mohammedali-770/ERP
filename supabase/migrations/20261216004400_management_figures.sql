-- 0044 · The administrator and CFO dashboard — this month against the same days last month
--
-- Requirements: IAM-004 · RPT-006 · IAM-006 · INV-019 · PRG-014
-- ADR-0053 (proposed) · ADR-0040 · ADR-0050 · invariants I-6, I-8
--
-- Wave 2 of the feature-gap plan, gap 44. The warehouse's administrator home counted the day's
-- work; what the owner asked for is the month: how the business is doing so far this month,
-- beside the same days of last month (docs/program/feature-gap-plan.md, Wave 2 item 3).
--
-- One read, organisation-wide, and nothing kept (ADR-0053):
--
--   M1  EACH FIGURE IS ITS PAGE'S, ASKED WITH ITS PAGE'S RIGHT. A figure is the total of a read
--       that already exists (or, for purchases, of 0033's cost ledger exactly as losses read
--       it), asked of the same person at the same scope. A figure whose right is refused is
--       left out, never shown as nought, as the home's cards are (ADR-0040 H1).
--   M2  THE DAY IS THE CALLER'S. The console states Riyadh's day; a day no facility has reached
--       is refused, never read as today. "This month" runs from its first day to that day, and
--       "the same days last month" from last month's first day to the same day of the month,
--       or last month's last day where it is shorter (31 March is set beside 1 to 28 February).
--   M3  A FIGURE THAT IS NOT WHOLE SAYS SO. `partial` is true where the figure leaves something
--       out that its page would point to: received lines with no price, losses or stock with no
--       cost, or till lines with no product mapping.
--
-- The figures, in the order they are answered:
--
--   sales                   till sales without VAT (0031)          sales.till_sales
--   branch_orders_received  what branches received, at each line's ordering.branch_order_reports
--                           price when ordered (0027, R2)
--   purchases               stock received from suppliers, by      inventory.costing + items
--                           order or cash, at its cost before VAT,
--                           net of receipts reversed (0033)
--   losses                  write-offs and count shortfalls at     inventory.costing + items
--                           cost, net of reversals (0040)
--   stock_value             what stock was worth at the end of     inventory.costing + items
--                           the day, against the same day last
--                           month (0040)
--
-- Returns to a supplier (0042) are not netted from purchases: a return is credit owed, read on
-- its own page at the order's price, and leaves at the average.

create or replace function erp.management_figures(
  p_actor_id uuid,
  p_day      date
)
returns table (
  figure text, this_minor bigint, last_minor bigint, partial boolean,
  this_from date, this_to date, last_from date, last_to date, currency text
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_this_from date;
  v_this_to   date;
  v_last_from date;
  v_last_to   date;
  v_this      bigint;
  v_last      bigint;
  v_partial   boolean;
  v_may       boolean;
begin
  if p_actor_id is null then
    raise exception 'figures are read by someone' using errcode = 'invalid_parameter_value', constraint = 'management_actor';
  end if;
  -- M2. A day no facility has reached yet has nothing to say.
  if p_day is null or p_day > (select max((now() at time zone f.tz_name)::date) from erp.facility f) then
    raise exception 'a day is one that has begun somewhere'
      using errcode = 'invalid_parameter_value', constraint = 'management_day';
  end if;
  v_this_from := date_trunc('month', p_day)::date;
  v_this_to   := p_day + 1;
  v_last_from := (v_this_from - interval '1 month')::date;
  v_last_to   := least(v_last_from + (p_day - v_this_from), v_this_from - 1) + 1;

  -- Till sales, as the till sales report totals its branches.
  begin
    perform erp.assert_permitted(p_actor_id, 'sales.till_sales', 'read', null);
    v_may := true;
  exception when restrict_violation then
    v_may := false;
  end;
  if v_may then
    select coalesce(sum(x.amount_minor), 0), coalesce(bool_or(x.unmapped_line_count > 0), false)
      into v_this, v_partial
      from erp.till_sales_by_branch(p_actor_id, v_this_from, v_this_to) x;
    select coalesce(sum(x.amount_minor), 0), v_partial or coalesce(bool_or(x.unmapped_line_count > 0), false)
      into v_last, v_partial
      from erp.till_sales_by_branch(p_actor_id, v_last_from, v_last_to) x;
    return query select 'sales'::text, v_this, v_last, v_partial, v_this_from, v_this_to, v_last_from, v_last_to, 'SAR'::text;
  end if;

  -- What branches received, as module 12's branch totals count it organisation-wide.
  begin
    perform erp.assert_permitted(p_actor_id, 'ordering.branch_order_reports', 'read', null);
    v_may := true;
  exception when restrict_violation then
    v_may := false;
  end;
  if v_may then
    select coalesce(sum(x.value_minor), 0), coalesce(bool_or(x.unpriced_line_count > 0), false)
      into v_this, v_partial
      from erp.branch_order_branch_totals(p_actor_id, null, v_this_from, v_this_to) x;
    select coalesce(sum(x.value_minor), 0), v_partial or coalesce(bool_or(x.unpriced_line_count > 0), false)
      into v_last, v_partial
      from erp.branch_order_branch_totals(p_actor_id, null, v_last_from, v_last_to) x;
    return query select 'branch_orders_received'::text, v_this, v_last, v_partial, v_this_from, v_this_to, v_last_from, v_last_to, 'SAR'::text;
  end if;

  -- The three costing figures share 0033's gates, as erp.stock_valuation() asks them.
  begin
    perform erp.assert_permitted(p_actor_id, 'inventory.costing', 'read', null);
    perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', null);
    v_may := true;
  exception when restrict_violation then
    v_may := false;
  end;
  if v_may then
    perform erp.cost_stock();

    -- Purchases: every receipt, by order or cash, at what 0033 costed it, and every reversal of
    -- one at what its receipt was costed, as losses take their reversals back (0043).
    select coalesce(sum(x.value_minor) filter (where x.business_date >= v_this_from and x.business_date < v_this_to), 0),
           coalesce(sum(x.value_minor) filter (where x.business_date >= v_last_from and x.business_date < v_last_to), 0)
      into v_this, v_last
      from (
        select e.business_date,
               case when e.kind = 'reversal' then -tc.value_minor else c.value_minor end as value_minor
          from erp.stock_ledger e
          join erp.stock_cost_ledger c on c.entry_id = e.entry_id
          left join erp.stock_ledger t on t.entry_id = e.reverses_entry_id
          left join erp.stock_cost_ledger tc on tc.entry_id = t.entry_id
         where ((e.business_date >= v_this_from and e.business_date < v_this_to)
             or (e.business_date >= v_last_from and e.business_date < v_last_to))
           and (e.kind = 'receipt' or (e.kind = 'reversal' and t.kind = 'receipt'))
      ) x;
    return query select 'purchases'::text, v_this, v_last, false, v_this_from, v_this_to, v_last_from, v_last_to, 'SAR'::text;

    select coalesce(sum(x.value_minor), 0), coalesce(bool_or(x.unpriced_base_quantity::numeric <> 0), false)
      into v_this, v_partial
      from erp.stock_losses(p_actor_id, null, v_this_from, v_this_to) x;
    select coalesce(sum(x.value_minor), 0), v_partial or coalesce(bool_or(x.unpriced_base_quantity::numeric <> 0), false)
      into v_last, v_partial
      from erp.stock_losses(p_actor_id, null, v_last_from, v_last_to) x;
    return query select 'losses'::text, v_this, v_last, v_partial, v_this_from, v_this_to, v_last_from, v_last_to, 'SAR'::text;

    select coalesce(sum(x.value_minor), 0), coalesce(bool_or(not x.has_cost and x.on_hand::numeric <> 0), false)
      into v_this, v_partial
      from erp.stock_value_on(p_actor_id, null, p_day) x;
    select coalesce(sum(x.value_minor), 0), v_partial or coalesce(bool_or(not x.has_cost and x.on_hand::numeric <> 0), false)
      into v_last, v_partial
      from erp.stock_value_on(p_actor_id, null, v_last_to - 1) x;
    return query select 'stock_value'::text, v_this, v_last, v_partial, v_this_from, v_this_to, v_last_from, v_last_to, 'SAR'::text;
  end if;
end;
$$;

comment on function erp.management_figures(uuid, date) is
  'ADR-0053. Organisation-wide figures for this month to p_day against the same days last month; each asked with its own page''s right and left out where refused.';

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

grant execute on function erp.management_figures(uuid, date) to erp_app;
