-- 0037 · Home cards — what is waiting for each person, where they work, on the page they land on
--
-- Requirements: IAM-004 · RPT-006 · IAM-003 · IAM-006 · CAP-P02 · RPT-P02
-- ADR-0040 (proposed)
-- invariants I-7, I-8
--
-- Phase 4, module 19. The warehouse gave each of its five roles a home page of its own —
-- admin, warehouse manager, factory manager, general manager and accountant — each a few
-- counts and short lists, read once when the page opened, every card a link to the page where
-- the work is done (its docs/SYSTEM.md §8.8, src/components/Home/). Written fresh here
-- (docs/estate/process-mapping-home-dashboards.md).
--
-- The ERP has no fixed roles on the page, only permissions at a scope (IAM-003, IAM-006). So
-- there is one home, and it is made of cards (ADR-0040 H1):
--
--   H1  A CARD IS SHOWN ONLY TO SOMEONE WHO MAY OPEN WHAT IT COUNTS, where they work. Each card
--       asks exactly what the page it links to asks, at the same scope: a figure the list
--       would refuse is never on the home either. A card whose question is refused is left
--       out, not answered with nought; a card that is answered with nought says so.
--   H2  THE HOME COUNTS, IT DOES NOT LIST. Every row is a count, the oldest moment among what
--       it counts where that means something, and a value in halalas where there is one. What
--       the counted things are is read on the page the card opens, with that page's own right.
--   H3  NOTHING IS KEPT. The home reads the projections the modules keep, when it is asked.
--       It writes nothing, so it adds no log, no projection and no capability: whoever may
--       read a module reads its card.
--
-- The cards, in the order they are answered:
--
--   branch_orders_pending      orders waiting for their supplier's approval   ordering.branch_orders
--   branch_orders_approved     approved, not yet sent                         + inventory.items
--   branch_orders_dispatched   sent, not yet received                         (read at a branch, its
--   branch_orders_placed_today placed on its supplier's today, any state      supplier, or the organisation)
--   purchase_orders_pending    raised, waiting for approval                   procurement.purchase_orders
--   purchase_orders_approved   approved, still receiving                      + suppliers + items
--                                                                             (at a warehouse or factory)
--   stock_low                  items at or below their minimum                inventory.stock_alerts
--                                                                             + stock + items (same)
--   lots_due                   lots held, inside their warning period         inventory.stock + items
--   lots_expired               lots held, past their expiry                   (same)
--   production_today           batches recorded on the factory's today        factory.production + items
--                                                                             (at a factory)
--   branch_orders_received     orders received this month and their value     ordering.branch_order_reports
--                                                                             (at a warehouse or factory,
--                                                                             or the organisation)
--   items_unorderable          items with a source and no pack priced now     ordering.setup
--                                                                             + inventory.transfer_prices
--                                                                             + items (at a warehouse or
--                                                                             factory, or the organisation)
--   items_unsupplied           active items no warehouse or factory supplies  ordering.setup + items
--                                                                             (organisation-wide only)
--
-- The last two were asked for by the owner on 2026-12-16 (ADR-0040 question 3): orders placed
-- today across the branches, for the general manager, and items no branch can order from anyone.
--
-- THE MONTH IS THE CALLER'S. "This month" is a calendar month in Riyadh, and the database has
-- no business choosing it from a UTC clock (ADR-0035's step 3 addendum): the console states its
-- first day, and a day that is not a first is refused. With no month, that card is left out.
--
-- Nothing here is money owed: a branch order's value is what it was priced at (ADR-0027 §8), and
-- a purchase order's is its subtotal before VAT, as its approval limit is compared (ADR-0032).

-- ---------------------------------------------------------------------------
-- The home
-- ---------------------------------------------------------------------------

create or replace function erp.home_cards(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_month       date default null
)
returns table (
  card text, total integer, oldest_at timestamptz, value_minor bigint, currency text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  -- The facility worked at: NULL for the organisation, as module 10 reads it.
  v_at    uuid := erp.branch_order_acting_at(p_facility_id);
  f       erp.facility;
  v_brand uuid;
  v_today date;
  v_may   boolean;
begin
  if p_actor_id is null then
    raise exception 'a home is read by someone' using errcode = 'invalid_parameter_value', constraint = 'home_actor';
  end if;
  if p_month is not null and p_month <> date_trunc('month', p_month)::date then
    raise exception 'a month is stated by its first day'
      using errcode = 'invalid_parameter_value', constraint = 'home_month';
  end if;
  if v_at is not null then
    select x.* into f from erp.facility x where x.facility_id = v_at;
    if not found then
      raise exception 'no facility %', v_at using errcode = 'no_data_found', constraint = 'facility_exists';
    end if;
    v_brand := erp.item_facility_brand(v_at);
    v_today := (now() at time zone f.tz_name)::date;
  end if;

  -- Branch orders: read at a branch, at the facility that supplies it, or for the
  -- organisation, as erp.branch_orders() reads them. An office reads none.
  if v_at is null or f.facility_type in ('branch', 'warehouse', 'factory') then
    begin
      perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'read', v_at);
      perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', v_at);
      v_may := true;
    exception when restrict_violation then
      v_may := false;
    end;
    if v_may then
      return query
      select 'branch_orders_' || s.state, count(o.branch_order_id)::integer, min(o.placed_at),
             coalesce(sum(erp.branch_order_total(o.lines_decision_id)), 0)::bigint, 'SAR'::text
        from (values (1, 'pending'), (2, 'approved'), (3, 'dispatched')) s(n, state)
        left join erp.branch_order o
          on o.state = s.state and (v_at is null or v_at in (o.branch_id, o.supplier_id))
       group by s.n, s.state
       order by s.n;

      -- Orders placed today, whatever has happened to them since, as the list shows them. Each
      -- order's today is its supplier's calendar, where its number and its day are kept, so an
      -- order placed at 00:30 in Riyadh counts on Riyadh's day, not UTC's.
      return query
      select 'branch_orders_placed_today'::text, count(o.branch_order_id)::integer, null::timestamptz,
             coalesce(sum(erp.branch_order_total(o.lines_decision_id)), 0)::bigint, 'SAR'::text
        from erp.branch_order o
        join erp.facility sf on sf.facility_id = o.supplier_id
       where (v_at is null or v_at in (o.branch_id, o.supplier_id))
         and (o.placed_at at time zone sf.tz_name)::date = (now() at time zone sf.tz_name)::date;
    end if;
  end if;

  -- What a warehouse or factory holds: its purchase orders, its stock, its lots. Each is read
  -- at one facility only (ADR-0029 §8), so none of these cards is offered organisation-wide.
  if v_at is not null and f.facility_type in ('warehouse', 'factory') then
    begin
      perform erp.assert_permitted(p_actor_id, 'procurement.purchase_orders', 'read', v_at);
      perform erp.assert_permitted(p_actor_id, 'procurement.suppliers', 'read', v_at);
      perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', v_at);
      v_may := true;
    exception when restrict_violation then
      v_may := false;
    end;
    if v_may then
      return query
      select 'purchase_orders_' || s.state, count(o.purchase_order_id)::integer, min(o.raised_at),
             coalesce(sum(o.subtotal_minor), 0)::bigint, 'SAR'::text
        from (values (1, 'pending'), (2, 'approved')) s(n, state)
        left join erp.purchase_order o on o.state = s.state and o.facility_id = v_at
       group by s.n, s.state
       order by s.n;
    end if;

    begin
      perform erp.assert_permitted(p_actor_id, 'inventory.stock_alerts', 'read', v_at);
      perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'read', v_at);
      perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', v_at);
      v_may := true;
    exception when restrict_violation then
      v_may := false;
    end;
    if v_may then
      -- At or below, as erp.stock_minimums(p_low_only => true) lists them.
      return query
      select 'stock_low'::text, count(*)::integer, null::timestamptz, null::bigint, null::text
        from erp.stock_minimum m
        join erp.item i on i.item_id = m.item_id
        left join erp.stock_balance b on b.facility_id = m.facility_id and b.item_id = m.item_id
       where m.facility_id = v_at
         and m.minimum is not null
         and i.brand_id = v_brand
         and coalesce(b.on_hand, 0) <= m.minimum;
    end if;

    begin
      perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'read', v_at);
      perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', v_at);
      v_may := true;
    exception when restrict_violation then
      v_may := false;
    end;
    if v_may then
      -- Lots still held, judged as erp.stock_lots() judges them: expired once its day has
      -- passed at the facility, due once inside its rule's warning period. A lot with no
      -- expiry is neither.
      return query
      select 'lots_' || s.state, count(l.lot_id)::integer, null::timestamptz, null::bigint, null::text
        from (values (1, 'due'), (2, 'expired')) s(n, state)
        left join (
          select x.lot_id,
                 case when x.expires_on < v_today then 'expired'
                      when x.expires_on - v_today <= coalesce(r.warning_days, 0) then 'due' end as state
            from erp.stock_lot x
            join erp.item i on i.item_id = x.item_id
            left join erp.lot_rule r on r.item_id = x.item_id
           where x.facility_id = v_at and i.brand_id = v_brand and x.on_hand > 0 and x.expires_on is not null
        ) l on l.state = s.state
       group by s.n, s.state
       order by s.n;
    end if;
  end if;

  -- Production is recorded at a factory (ADR-0036): the batches on its today, not reversed.
  if v_at is not null and f.facility_type = 'factory' then
    begin
      perform erp.assert_permitted(p_actor_id, 'factory.production', 'read', v_at);
      perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', v_at);
      v_may := true;
    exception when restrict_violation then
      v_may := false;
    end;
    if v_may then
      return query
      select 'production_today'::text, count(*)::integer, null::timestamptz, null::bigint, null::text
        from erp.production_batch b
       where b.facility_id = v_at and b.business_date = v_today and b.state = 'recorded';
    end if;
  end if;

  -- The month's receipts, as module 12 counts them (ADR-0035 R1, R2): read for the
  -- organisation or at the supplier, never at a branch (R3).
  if p_month is not null and (v_at is null or f.facility_type in ('warehouse', 'factory')) then
    begin
      perform erp.assert_permitted(p_actor_id, 'ordering.branch_order_reports', 'read', v_at);
      v_may := true;
    exception when restrict_violation then
      v_may := false;
    end;
    if v_may then
      return query
      select 'branch_orders_received'::text, count(distinct x.branch_order_id)::integer, null::timestamptz,
             coalesce(sum(x.value_minor), 0)::bigint, 'SAR'::text
        from erp.branch_order_received_lines(v_at, p_month, (p_month + interval '1 month')::date) x;
    end if;
  end if;

  -- Ordering's setup: an item a branch is sent from a warehouse or factory, but which has no
  -- pack priced now, cannot be ordered at all (ADR-0027 §8). Read where it is set right: for
  -- the organisation, or at the facility that supplies it.
  if v_at is null or f.facility_type in ('warehouse', 'factory') then
    begin
      perform erp.assert_permitted(p_actor_id, 'ordering.setup', 'read', v_at);
      perform erp.assert_permitted(p_actor_id, 'inventory.transfer_prices', 'read', v_at);
      perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', v_at);
      v_may := true;
    exception when restrict_violation then
      v_may := false;
    end;
    if v_may then
      return query
      select 'items_unorderable'::text, count(*)::integer, null::timestamptz, null::bigint, null::text
        from erp.replenishment_source r
        join erp.item i on i.item_id = r.item_id
       where i.status = 'active'
         -- A cleared source is kept as a row with no facility (ADR-0033).
         and r.facility_id is not null
         and (v_at is null or r.facility_id = v_at)
         and (v_brand is null or i.brand_id = v_brand)
         and not exists (
           select 1 from erp.item_unit u
            where u.item_id = i.item_id and u.status = 'active'
              and (erp.transfer_price_in_force(u.item_unit_id, now())).price_minor is not null);
    end if;
  end if;

  -- An active item no warehouse or factory supplies: no branch can order it from anyone. Where
  -- an item comes from is set for the organisation (ADR-0033), so this card is read there only,
  -- as erp.replenishment_sources() lists such an item with no facility.
  if v_at is null then
    begin
      perform erp.assert_permitted(p_actor_id, 'ordering.setup', 'read', null);
      perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', null);
      v_may := true;
    exception when restrict_violation then
      v_may := false;
    end;
    if v_may then
      return query
      select 'items_unsupplied'::text, count(*)::integer, null::timestamptz, null::bigint, null::text
        from erp.item i
       where i.status = 'active'
         -- A cleared source is kept as a row with no facility (ADR-0033).
         and not exists (
           select 1 from erp.replenishment_source r
            where r.item_id = i.item_id and r.facility_id is not null);
    end if;
  end if;
end;
$$;

comment on function erp.home_cards(uuid, uuid, date) is
  'The home page''s cards for a person where they work (ADR-0040): each a count, its oldest moment and its value, asked as the page it links to asks, and left out where that page would refuse.';

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

grant execute on function erp.home_cards(uuid, uuid, date) to erp_app;
