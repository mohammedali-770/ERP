-- 0039 · VAT on a cash purchase — whether each line's slip showed VAT, and its cost before it
--
-- 0034 records what was paid for each line of a cash purchase, VAT included where the slip
-- showed any (ADR-0041, question 1). 0033 values stock before VAT (ADR-0042, the owner's B), and
-- since 0033's cash-purchase addendum values a cash purchase at what was paid. The two met in
-- the owner's answer of 2026-12-16: each line states whether its slip showed VAT, and costing
-- takes the standard 15% out of only those lines. Many cash sellers charge none, so a blanket
-- 15% would under-cost them.
--
-- A line recorded before this migration says no: what was paid is its cost, as it was.
-- `vat_included` is optional in the route for the same reason, so an older caller still records
-- what it did; the edge requires it stated (ADR-0042's addendum of the same day).
--
-- Nothing here pays or reclaims anything (CLAUDE.md §6): it is how a cost is read.

alter table erp.cash_purchase_line
  add column vat_included boolean not null default false;

comment on column erp.cash_purchase_line.vat_included is
  'Whether the slip showed VAT on this line, so amount_minor holds it (0039). Costing values the line at amount_minor less 15% VAT where true, and at amount_minor where false.';

-- What a line cost before VAT: what was paid, less the standard 15% VAT where the slip showed
-- it, rounded half up to a whole halala, as 0023 rounds an order's VAT.
create or replace function erp.cash_purchase_net_minor(p_amount_minor bigint, p_vat_included boolean)
returns bigint
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select case when p_vat_included then round(p_amount_minor::numeric * 100 / 115)::bigint else p_amount_minor end
$$;

revoke all on function erp.cash_purchase_net_minor(bigint, boolean) from public;

create or replace function erp.record_cash_purchase(
  p_decision_id uuid,
  p_facility_id uuid,
  p_supplier_id uuid,
  p_bought_at   timestamptz,
  p_lines       jsonb,
  p_slip_number text,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  s        erp.supplier;
  u        erp.item_unit;
  v_item   erp.item;
  v_brand  uuid;
  d        erp.stock_decision;
  v_slip   text := nullif(btrim(p_slip_number), '');
  v_line   jsonb;
  v_no     integer := 0;
  v_unit   uuid;
  v_qty    numeric;
  v_amount bigint;
  v_total  numeric := 0;
  l_unit   uuid[]   := '{}';
  l_qty    numeric[] := '{}';
  l_amount bigint[] := '{}';
  l_vat    boolean[] := '{}';
  v_stock  jsonb := '[]'::jsonb;
  v_out    jsonb;
begin
  perform erp.assert_permitted(p_actor_id, 'procurement.cash_purchases', 'write', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'procurement.cash_purchases', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'procurement.suppliers', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'write', p_facility_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  perform erp.assert_stock_facility_named(p_facility_id);

  if v_slip is not null and length(v_slip) > 64 then
    raise exception 'a slip number is at most 64 characters'
      using errcode = 'check_violation', constraint = 'cash_purchase_slip_number_is_canonical';
  end if;

  -- The supplier, under its share lock, so a retirement meanwhile waits and is seen.
  s := erp.assert_supplier_active(p_supplier_id);
  select ou.brand_id into v_brand
    from erp.facility f join erp.operating_unit ou on ou.operating_unit_id = f.operating_unit_id
   where f.facility_id = p_facility_id;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 200 then
    raise exception 'a cash purchase has 1 to 200 lines'
      using errcode = 'check_violation', constraint = 'cash_purchase_lines_are_stated';
  end if;
  for v_line in select x.value from jsonb_array_elements(p_lines) as x loop
    v_no := v_no + 1;
    if jsonb_typeof(v_line) <> 'object'
       or coalesce(v_line ->> 'item_unit_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
      raise exception 'line %: a line names the pack it bought, by its id', v_no
        using errcode = 'check_violation', constraint = 'cash_purchase_lines_are_stated';
    end if;
    if exists (select 1 from jsonb_object_keys(v_line) k
                where k not in ('item_unit_id', 'quantity', 'amount_minor', 'vat_included', 'expiry_date')) then
      raise exception 'line %: a line carries its pack, its quantity, what was paid, whether the slip showed VAT and, where the item expires, its expiry, and nothing else', v_no
        using errcode = 'check_violation', constraint = 'cash_purchase_lines_are_stated';
    end if;
    v_unit := (v_line ->> 'item_unit_id')::uuid;
    -- The brand fence first: 0012's own words for a conversion that does not exist.
    select x.* into u
      from erp.item_unit x join erp.item i on i.item_id = x.item_id
     where x.item_unit_id = v_unit and i.brand_id = v_brand;
    if not found then
      raise exception 'no conversion %', v_unit using errcode = 'no_data_found', constraint = 'item_unit_exists';
    end if;
    if u.item_unit_id = any (l_unit) then
      raise exception 'line %: that pack is already on line %', v_no, array_position(l_unit, u.item_unit_id)
        using errcode = 'check_violation', constraint = 'cash_purchase_line_pack_once',
              hint = 'One line per pack: add the quantities and the amounts together.';
    end if;
    -- New work: the item and its pack are active, read under their share locks, as a purchase
    -- order's are, so a retirement meanwhile waits and is seen.
    v_item := erp.assert_item_active(u.item_id);
    select x.* into u from erp.item_unit x where x.item_unit_id = u.item_unit_id for share;
    if u.status <> 'active' then
      raise exception 'line %: the % pack of % is retired: buy in a current one', v_no, u.unit_key, v_item.code
        using errcode = 'restrict_violation', constraint = 'cash_purchase_line_pack_is_retired';
    end if;
    if coalesce(jsonb_typeof(v_line -> 'quantity'), '') <> 'string'
       or (v_line ->> 'quantity') !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$' then
      raise exception 'line %: a quantity is decimal text with up to twelve digits and six decimal places', v_no
        using errcode = 'check_violation', constraint = 'stock_quantity_is_valid';
    end if;
    v_qty := trim_scale((v_line ->> 'quantity')::numeric);
    if v_qty = 0 then
      raise exception 'line %: a quantity bought is more than nothing', v_no
        using errcode = 'check_violation', constraint = 'stock_quantity_is_valid';
    end if;
    -- A whole number of halalas, as a JSON number, never a string to be guessed at.
    if jsonb_typeof(v_line -> 'amount_minor') is distinct from 'number'
       or (v_line ->> 'amount_minor') !~ '^[0-9]{1,14}$'
       or (v_line ->> 'amount_minor')::numeric > 100000000000000 then
      raise exception 'line %: what was paid is a whole number of halalas, at most 1,000,000,000,000.00 riyals', v_no
        using errcode = 'check_violation', constraint = 'cash_purchase_line_amount_is_minor_units';
    end if;
    v_amount := (v_line ->> 'amount_minor')::bigint;
    -- Whether the slip showed VAT on this line: a JSON boolean, or absent for no (0039).
    if v_line ? 'vat_included' and jsonb_typeof(v_line -> 'vat_included') is distinct from 'boolean' then
      raise exception 'line %: whether the slip showed VAT is true or false', v_no
        using errcode = 'check_violation', constraint = 'cash_purchase_line_vat_is_stated';
    end if;
    v_total := v_total + v_amount;

    l_unit := array_append(l_unit, u.item_unit_id);
    l_qty := array_append(l_qty, v_qty);
    l_amount := array_append(l_amount, v_amount);
    l_vat := array_append(l_vat, coalesce((v_line ->> 'vat_included')::boolean, false));
    -- What 0020's seam reads: the pack, the quantity as text, inward, and the expiry only where
    -- one was stated — the seam refuses an expiry for an item with no lot rule, and requires
    -- one for an item with one.
    v_out := jsonb_build_object('item_unit_id', u.item_unit_id, 'quantity', v_qty::text, 'direction', 'in');
    if v_line ? 'expiry_date' then
      v_out := v_out || jsonb_build_object('expiry_date', v_line -> 'expiry_date');
    end if;
    v_stock := v_stock || jsonb_build_array(v_out);
  end loop;

  if v_total > 1000000000000000 then
    raise exception 'this cash purchase is more than any one purchase may be'
      using errcode = 'check_violation', constraint = 'cash_purchase_total_is_minor_units';
  end if;

  perform erp.post_stock(p_decision_id, 'receipt', p_facility_id, p_bought_at, v_stock, null,
                         -- Fixed, and naming no supplier: a stock reader need not read
                         -- suppliers. The supplier and the slip are on erp.cash_purchase.
                         'Bought for cash',
                         null, p_actor_id, p_decided_at);
  select * into d from erp.stock_decision x where x.decision_id = p_decision_id;

  insert into erp.cash_purchase (decision_id, facility_id, occurred_at, business_date, supplier_id, slip_number,
                                 total_minor, bought_by)
  values (d.decision_id, d.facility_id, d.occurred_at, d.business_date, s.supplier_id, v_slip, v_total::bigint, p_actor_id);
  -- post_stock numbers its ledger lines in the order given, which is this order.
  insert into erp.cash_purchase_line (decision_id, line_no, item_unit_id, quantity, amount_minor, vat_included)
  select d.decision_id, x.n, x.unit, x.qty, x.amount, x.vat
    from unnest(l_unit, l_qty, l_amount, l_vat) with ordinality as x(unit, qty, amount, vat, n);
end;
$$;

create or replace function erp.get_cash_purchase(p_actor_id uuid, p_facility_id uuid, p_decision_id uuid)
returns table (
  decision_id uuid, facility_id uuid, business_date date, occurred_at timestamptz,
  supplier_id uuid, supplier_code text, supplier_name_en text, supplier_name_ar text,
  slip_number text, currency text, total_minor bigint, bought_by uuid, recorded_at timestamptz,
  reversed_by_decision_id uuid, reversed_at timestamptz, reversal_reason text,
  lines jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_stock_facility_named(p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'procurement.cash_purchases', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'procurement.suppliers', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);

  return query
  select c.decision_id, c.facility_id, c.business_date, c.occurred_at, s.supplier_id, s.code::text, s.name_en, s.name_ar,
         c.slip_number, c.currency, c.total_minor, c.bought_by, c.recorded_at,
         v.decision_id, v.decided_at, v.reason,
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'line_no', l.line_no, 'item_id', e.item_id, 'code', i.code, 'name_en', i.name_en, 'name_ar', i.name_ar,
                   'base_unit_key', i.base_unit_key, 'item_unit_id', l.item_unit_id, 'unit_key', e.unit_key,
                   'factor', trim_scale(e.factor)::text, 'quantity', trim_scale(l.quantity)::text,
                   'base_quantity', trim_scale(e.base_quantity)::text, 'amount_minor', l.amount_minor, 'vat_included', l.vat_included,
                   'expires_on', (select lt.expires_on from erp.stock_lot lt where lt.begun_by_entry_id = e.entry_id))
                 order by l.line_no), '[]'::jsonb)
            from erp.cash_purchase_line l
            join erp.stock_ledger e on e.decision_id = l.decision_id and e.line_no = l.line_no
            join erp.item i on i.item_id = e.item_id
           where l.decision_id = c.decision_id)
    from erp.cash_purchase c
    join erp.supplier s on s.supplier_id = c.supplier_id
    left join erp.stock_decision v on v.reverses_decision_id = c.decision_id
   where c.decision_id = p_decision_id and c.facility_id = p_facility_id;
  if not found then
    raise exception 'no cash purchase %', p_decision_id
      using errcode = 'no_data_found', constraint = 'cash_purchase_exists';
  end if;
end;
$$;

create or replace function erp.cost_stock_decision(d erp.stock_decision)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  e        erp.stock_ledger;
  r        erp.stock_cost_ledger;
  t        erp.stock_cost_ledger;
  v_basis  text;
  v_value  numeric;
  v_used   numeric := 0;
  v_unknown boolean := false;
  v_made   numeric;
  v_left   numeric;
  v_disp   record;
begin
  insert into erp.stock_costing_log (decision_id, seq) values (d.decision_id, d.seq);

  for e in
    select * from erp.stock_ledger x where x.decision_id = d.decision_id
     order by (x.direction = 'in'), x.line_no
  loop
    v_basis := 'none';
    v_value := null;

    if e.kind = 'reversal' then
      select * into t from erp.stock_cost_ledger c where c.entry_id = e.reverses_entry_id;
      if found and t.basis <> 'none' then
        v_basis := 'reversal'; v_value := t.value_minor;
      end if;
    elsif e.direction = 'in' and e.kind = 'receipt' then
      -- 0023: the order line's price per pack, before VAT, for the packs received.
      select round(e.quantity * ol.price_minor) into v_value
        from erp.purchase_receipt_line pr
        join erp.purchase_order_line ol on ol.purchase_order_id = pr.purchase_order_id and ol.line_no = pr.order_line_no
       where pr.decision_id = e.decision_id and pr.line_no = e.line_no;
      if v_value is not null then
        v_basis := 'purchase';
      else
        -- 0034: a cash purchase, received with no order, at what was paid for the line (the
        -- owner's answer D, 2026-12-16), less the VAT in it where the slip showed VAT (0039).
        select erp.cash_purchase_net_minor(l.amount_minor, l.vat_included) into v_value
          from erp.cash_purchase_line l
         where l.decision_id = e.decision_id and l.line_no = e.line_no;
        if v_value is not null then v_basis := 'cash'; end if;
      end if;
    elsif e.direction = 'in' and e.kind = 'production' then
      -- C2: what the batch used. Split over what it made by base quantity, the last line taking
      -- what rounding leaves. One line in 0028, but nothing here depends on that.
      if v_unknown then
        v_basis := 'unknown';
      else
        -- What is still to be made from what is still to be shared out, this line included.
        select sum(x.base_quantity), coalesce(sum(x.base_quantity) filter (where x.line_no > e.line_no), 0)
          into v_made, v_left
          from erp.stock_ledger x where x.decision_id = d.decision_id and x.direction = 'in' and x.line_no >= e.line_no;
        v_value := case when v_left = 0 then v_used else round(v_used * e.base_quantity / v_made) end;
        v_used := v_used - v_value;
        v_basis := 'production';
      end if;
    elsif e.direction = 'in' and e.kind = 'return' then
      -- 0026: a shortage comes back at what its dispatch took for that line.
      select c.value_minor, c.base_quantity, c.basis into v_disp
        from erp.branch_order_receipt_line rl
        join erp.branch_order_decision bd on bd.branch_order_id = rl.branch_order_id and bd.kind = 'order_dispatched'
        join erp.stock_ledger de on de.decision_id = bd.stock_decision_id and de.line_no = rl.line_no
        join erp.stock_cost_ledger c on c.entry_id = de.entry_id
       where rl.decision_id = e.decision_id and rl.return_line_no = e.line_no
         and de.item_id = e.item_id
         -- The dispatch in force when the receipt was recorded: one reversed after it still
         -- supplied the shortage, and a later reading must not cost it otherwise (found in review).
         and bd.seq < (select rc.seq from erp.branch_order_decision rc where rc.decision_id = rl.decision_id)
         and not exists (select 1 from erp.branch_order_decision rv
                          where rv.reverses_decision_id = bd.decision_id and rv.kind = 'dispatch_reversed'
                            and rv.seq < (select rc.seq from erp.branch_order_decision rc where rc.decision_id = rl.decision_id))
       order by bd.seq desc
       limit 1;
      if found and v_disp.basis <> 'none' then
        v_basis := 'dispatch';
        v_value := round(v_disp.value_minor * e.base_quantity / v_disp.base_quantity);
      end if;
    end if;

    r := erp.apply_cost_entry(d.facility_id, e.item_id, e.entry_id, d.decision_id, e.direction,
                              e.base_quantity, v_basis, v_value);
    if e.direction = 'out' then
      v_used := v_used + r.value_minor;
      v_unknown := v_unknown or r.basis = 'none';
    end if;
  end loop;
end;
$$;
