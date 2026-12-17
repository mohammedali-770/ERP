-- 0301 · A purchase approval limit counts the day's orders to one supplier together
--
-- Requirements: PRC-004 · PRC-001
-- ADR-0301 (proposed) · ADR-0032 P3 · the Spicy Meal merge plan, Phase E (owner answer Q4, his rules)
--
-- 0023 approved an order at once when it, before VAT, was within the facility's limit. The
-- Spicy Meal ERP judges the limit against everything placed with that supplier that day and still
-- on order, so two orders of 3,000 against a 5,000 limit do not both pass. This brings that rule
-- over: erp.raise_purchase_order() is 0023's, unchanged but for the limit, which now counts every
-- order this facility has pending or approved from the same supplier on the same business day,
-- this one included.
--
-- THE CHECK MOVES UNDER THE NUMBERING LOCK. 0023 judged the limit before taking the facility's
-- numbering lock; the day's other orders are only stable under it, so the judgement now follows
-- the number. The business day is the one the number carries, read once the lock is held.
--
-- An order already approved is not reopened: the rule applies to orders raised from now on.
-- db-check's purchase-orders-match-their-decisions holds an approved raise to a subtotal within
-- its limit, which every order this approves still is.

create or replace function erp.raise_purchase_order(
  p_decision_id       uuid,
  p_purchase_order_id uuid,
  p_facility_id       uuid,
  p_supplier_id       uuid,
  p_vat_rate_bp       integer,
  p_lines             jsonb,
  p_reason            text,
  p_actor_id          uuid,
  p_decided_at        timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  f          erp.facility;
  s          erp.supplier;
  u          erp.item_unit;
  v_item     erp.item;
  v_supply   uuid;
  v_line     jsonb;
  v_no       integer := 0;
  v_unit     uuid;
  v_qty_text text;
  v_qty      numeric;
  v_base     numeric;
  v_price    bigint;
  v_amount   numeric;
  l_unit     uuid[]    := '{}';
  l_item     uuid[]    := '{}';
  l_key      text[]    := '{}';
  l_factor   numeric[] := '{}';
  l_supply   uuid[]    := '{}';
  l_qty      numeric[] := '{}';
  l_base     numeric[] := '{}';
  l_price    bigint[]  := '{}';
  l_amount   bigint[]  := '{}';
  v_subtotal numeric;
  v_vat      bigint;
  lim        erp.purchase_limit;
  v_state    text := 'pending';
  v_limit_id uuid;
  v_at       timestamptz;
  v_date     date;
  v_day_seq  integer;
  v_number   text;
  v_same_day numeric;
begin
  perform erp.assert_permitted(p_actor_id, 'procurement.purchase_orders', 'write', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'procurement.purchase_orders', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'procurement.suppliers', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_purchase_order_decision_is_new(p_decision_id);
  f := erp.assert_purchase_facility(p_facility_id);

  if p_purchase_order_id is null then
    raise exception 'an order is raised with the id it will be known by'
      using errcode = 'not_null_violation', constraint = 'purchase_order_id_is_stated';
  end if;
  -- One id, one order: the same id under another decision is a different order, not a retry.
  perform pg_advisory_xact_lock(hashtextextended('erp.purchase_order:' || p_purchase_order_id::text, 0));
  if exists (select 1 from erp.purchase_order o where o.purchase_order_id = p_purchase_order_id) then
    raise exception 'purchase order % is already raised', p_purchase_order_id
      using errcode = 'unique_violation', constraint = 'purchase_order_raised_once';
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'an order states why it is raised'
      using errcode = 'check_violation', constraint = 'purchase_order_reason_is_stated';
  end if;

  -- The supplier, under its share lock (ADR-0026's seam for new work).
  s := erp.assert_supplier_active(p_supplier_id);

  if p_vat_rate_bp is null or p_vat_rate_bp not between 0 and 10000 then
    raise exception 'a VAT rate is 0 to 10000 basis points: 1500 is 15%%'
      using errcode = 'check_violation', constraint = 'purchase_order_vat_rate_is_known';
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 200 then
    raise exception 'an order has 1 to 200 lines'
      using errcode = 'check_violation', constraint = 'purchase_order_lines_are_stated';
  end if;
  for v_line in select x.value from jsonb_array_elements(p_lines) as x loop
    v_no := v_no + 1;
    if jsonb_typeof(v_line) <> 'object'
       or coalesce(v_line ->> 'item_unit_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
      raise exception 'line %: a line names the pack it orders, by its id', v_no
        using errcode = 'check_violation', constraint = 'purchase_order_lines_are_stated';
    end if;
    v_unit := (v_line ->> 'item_unit_id')::uuid;
    -- The brand fence first: 0012's own words for a conversion that does not exist.
    select x.* into u
      from erp.item_unit x
      join erp.item i on i.item_id = x.item_id
      join erp.operating_unit ou on ou.brand_id = i.brand_id
     where x.item_unit_id = v_unit and ou.operating_unit_id = f.operating_unit_id;
    if not found then
      raise exception 'no conversion %', v_unit using errcode = 'no_data_found', constraint = 'item_unit_exists';
    end if;
    if u.item_unit_id = any (l_unit) then
      raise exception 'line %: that pack is already on line %', v_no, array_position(l_unit, u.item_unit_id)
        using errcode = 'check_violation', constraint = 'purchase_order_line_pack_once',
              hint = 'One line per pack: add the quantities together.';
    end if;
    -- Under the item's share lock, which erp.retire_item_unit() takes for update, the pack is
    -- read again and held; then the supply, held too. erp.retire_supplier_item() takes the
    -- supplier's row for update before the supply's, and this route holds the supplier under
    -- erp.assert_supplier_active()'s share lock, so a retirement and a raise serialise there
    -- first; the supply's own lock is a second fence.
    v_item := erp.assert_item_active(u.item_id);
    select x.* into u from erp.item_unit x where x.item_unit_id = u.item_unit_id for share;
    if u.status <> 'active' then
      raise exception 'line %: the % pack of % is retired: order a current one', v_no, u.unit_key, v_item.code
        using errcode = 'restrict_violation', constraint = 'purchase_order_line_pack_is_retired';
    end if;
    select si.supplier_item_id into v_supply
      from erp.supplier_item si
     where si.supplier_id = s.supplier_id and si.item_unit_id = u.item_unit_id and si.status = 'active'
       for share;
    if not found then
      raise exception 'line %: % does not supply % in the % pack', v_no, s.code, v_item.code, u.unit_key
        using errcode = 'restrict_violation', constraint = 'purchase_order_line_not_supplied',
              hint = 'Order a pack the supplier sells, or add that supply to the supplier first.';
    end if;

    v_qty_text := v_line ->> 'quantity';
    if coalesce(jsonb_typeof(v_line -> 'quantity'), '') not in ('string', 'number')
       or v_qty_text !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$' then
      raise exception 'line %: a quantity is a number with up to twelve digits and six decimal places', v_no
        using errcode = 'check_violation', constraint = 'purchase_order_line_quantity_is_exact';
    end if;
    v_qty := trim_scale(v_qty_text::numeric);
    if v_qty = 0 then
      raise exception 'line %: a quantity ordered is more than nothing', v_no
        using errcode = 'check_violation', constraint = 'purchase_order_line_quantity_is_exact';
    end if;
    v_base := v_qty * u.factor;
    if v_base <> round(v_base, 6) or v_base >= 1e12 then
      raise exception 'line %: % % is % in the base unit, past six decimal places or more than any store holds',
        v_no, v_qty, u.unit_key, trim_scale(v_base)
        using errcode = 'check_violation', constraint = 'purchase_order_line_base_is_exact',
              hint = 'Order it in a larger pack.';
    end if;
    -- P2: a whole number of halalas, as JSON number, never a string to be guessed at.
    if jsonb_typeof(v_line -> 'price_minor') is distinct from 'number'
       or (v_line ->> 'price_minor') !~ '^[0-9]{1,12}$'
       or (v_line ->> 'price_minor')::numeric > 100000000000 then
      raise exception 'line %: a price is a whole number of halalas per pack, at most 1,000,000,000.00 riyals', v_no
        using errcode = 'check_violation', constraint = 'purchase_order_line_price_is_minor_units';
    end if;
    v_price := (v_line ->> 'price_minor')::bigint;
    v_amount := round(v_qty * v_price);
    if v_amount > 100000000000000 then
      raise exception 'line %: % packs at that price is more than one line may commit', v_no, v_qty
        using errcode = 'check_violation', constraint = 'purchase_order_line_amount_is_minor_units';
    end if;
    if exists (select 1 from jsonb_object_keys(v_line) k where k not in ('item_unit_id', 'quantity', 'price_minor')) then
      raise exception 'line %: a line carries its pack, its quantity and its price, and nothing else', v_no
        using errcode = 'check_violation', constraint = 'purchase_order_lines_are_stated';
    end if;

    l_unit := array_append(l_unit, u.item_unit_id);
    l_item := array_append(l_item, u.item_id);
    l_key := array_append(l_key, u.unit_key::text);
    l_factor := array_append(l_factor, u.factor);
    l_supply := array_append(l_supply, v_supply);
    l_qty := array_append(l_qty, v_qty);
    l_base := array_append(l_base, trim_scale(v_base));
    l_price := array_append(l_price, v_price);
    l_amount := array_append(l_amount, v_amount::bigint);
  end loop;

  select sum(x) into v_subtotal from unnest(l_amount) as x;
  if v_subtotal > 1000000000000000 then
    raise exception 'this order commits more than any one order may'
      using errcode = 'check_violation', constraint = 'purchase_order_subtotal_is_minor_units';
  end if;
  v_vat := round(v_subtotal * p_vat_rate_bp / 10000)::bigint;

  -- The number: the facility's next of its business day, under a lock per facility,
  -- so two orders raised at once take consecutive numbers rather than one. The day is read
  -- once the lock is held, so an order that waited past midnight is numbered in its own day.
  perform pg_advisory_xact_lock(hashtextextended('erp.purchase_order_number:' || f.facility_id::text, 0));
  v_at := greatest(clock_timestamp(), p_decided_at);
  v_date := (v_at at time zone f.tz_name)::date;
  select coalesce(max(o.day_seq), 0) + 1 into v_day_seq
    from erp.purchase_order o where o.facility_id = f.facility_id and o.business_date = v_date;
  v_number := f.code || '-PO-' || to_char(v_date, 'YYYYMMDD') || '-'
              || lpad(v_day_seq::text, greatest(4, length(v_day_seq::text)), '0');

  -- P3: the limit in force here, held while the order is judged against it. A limit set by
  -- the person raising the order does not approve it: else whoever holds both would set a
  -- limit and raise within it, approving their own order (PRC-004; found in review).
  --
  -- 0301 (ADR-0301, the Spicy Meal rule): judged against everything this facility has on order
  -- from this supplier on the same business day, pending or approved, this order included, so
  -- splitting an order does not get round the limit. Read under the numbering lock above, which
  -- every raise at this facility takes, so two halves raised at once see each other.
  select * into lim from erp.purchase_limit x where x.facility_id = f.facility_id for share;
  select coalesce(sum(o.subtotal_minor), 0) into v_same_day
    from erp.purchase_order o
   where o.facility_id = f.facility_id and o.supplier_id = s.supplier_id
     and o.business_date = v_date and o.state in ('pending', 'approved');
  if lim.limit_minor is not null and v_subtotal + v_same_day <= lim.limit_minor
     and (select d.actor_id from erp.purchase_limit_decision d where d.decision_id = lim.as_of_decision_id) <> p_actor_id then
    v_state := 'approved';
    v_limit_id := lim.as_of_decision_id;
  end if;

  insert into erp.purchase_order_decision (
    decision_id, kind, purchase_order_id, facility_id, state, limit_decision_id, supplier_id, number,
    business_date, day_seq, currency, vat_rate_bp, subtotal_minor, vat_minor, total_minor, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'order_raised', p_purchase_order_id, f.facility_id, v_state, v_limit_id, s.supplier_id, v_number,
    v_date, v_day_seq, 'SAR', p_vat_rate_bp, v_subtotal::bigint, v_vat, v_subtotal::bigint + v_vat, btrim(p_reason),
    p_actor_id, p_decided_at
  );

  insert into erp.purchase_order (
    purchase_order_id, facility_id, supplier_id, number, business_date, day_seq, currency, vat_rate_bp,
    subtotal_minor, vat_minor, total_minor, raised_by, raised_at, raised_decision_id, state, as_of_decision_id
  ) values (
    p_purchase_order_id, f.facility_id, s.supplier_id, v_number, v_date, v_day_seq, 'SAR', p_vat_rate_bp,
    v_subtotal::bigint, v_vat, v_subtotal::bigint + v_vat, p_actor_id, v_at, p_decision_id, v_state, p_decision_id
  );

  insert into erp.purchase_order_line (
    purchase_order_id, line_no, supplier_item_id, item_unit_id, item_id, unit_key, factor,
    quantity, base_quantity, price_minor, amount_minor
  )
  select p_purchase_order_id, x.n, x.supply, x.unit, x.item, x.key, x.factor, x.qty, x.base, x.price, x.amount
    from unnest(l_supply, l_unit, l_item, l_key, l_factor, l_qty, l_base, l_price, l_amount)
         with ordinality as x(supply, unit, item, key, factor, qty, base, price, amount, n);
end;
$$;
