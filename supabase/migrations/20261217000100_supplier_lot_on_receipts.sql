-- 0110 · Lots: the supplier's batch number on a purchase receipt line
--
-- Requirements: INV-004 · MFG-008 · IAM-006
-- ADR-0037 (proposed), its addendum of 2026-12-17 (answer C)
--
-- The owner answered the lots pack's question C on 2026-12-17: a receipt line may keep the
-- supplier's own batch number from the label, for a recall. It is optional on every line, an
-- item kept by expiry date or not, and it is never typed anywhere but on a receipt.
--
-- It is kept on the receipt line, which is written once (0023's guard binds the owner too), and
-- read on the lot that line began, through the ledger entry that began it: nothing in 0020's
-- seam or 0029's allocation changes, and a lot's own row is untouched. A receipt line that only
-- filled a shortfall began no lot, and its number stays on the receipt alone.
--
-- 0029's receipt route is replaced whole, taking the new key; and 0029's erp.stock_lots() is
-- dropped and made again answering it, since a function's columns cannot be added in place.
-- Nothing in SQL calls erp.stock_lots(); the edge reads it by name.

alter table erp.purchase_receipt_line add column supplier_lot text;
alter table erp.purchase_receipt_line add constraint purchase_receipt_line_supplier_lot_is_canonical
  check (supplier_lot is null
         or (supplier_lot = btrim(supplier_lot) and length(supplier_lot) between 1 and 64
             and supplier_lot !~ '[[:cntrl:]]'));

comment on column erp.purchase_receipt_line.supplier_lot is
  'The supplier''s batch number as printed on the label, if the receiver stated it (ADR-0037, answer C). Shown on the lot the line began.';

-- ---------------------------------------------------------------------------
-- 0029's receipt route, replaced whole: a line may also state the supplier's batch number.
-- Otherwise unchanged.
-- ---------------------------------------------------------------------------

create or replace function erp.receive_purchase_order(
  p_decision_id       uuid,
  p_facility_id       uuid,
  p_purchase_order_id uuid,
  p_received_at       timestamptz,
  p_lines             jsonb,
  p_delivery_note     text,
  p_actor_id          uuid,
  p_decided_at        timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  o        erp.purchase_order;
  d        erp.stock_decision;
  v_note   text := nullif(btrim(p_delivery_note), '');
  v_line   jsonb;
  v_no     integer := 0;
  v_ln     integer;
  v_qty    numeric;
  ol       erp.purchase_order_line;
  v_left   numeric;
  l_ln     integer[] := '{}';
  l_unit   uuid[]    := '{}';
  l_qty    numeric[] := '{}';
  l_lot    text[]    := '{}';
  v_lot    text;
  v_stock  jsonb := '[]'::jsonb;
begin
  perform erp.assert_permitted(p_actor_id, 'procurement.purchase_orders', 'write', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'procurement.purchase_orders', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'procurement.suppliers', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'write', p_facility_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  perform erp.assert_stock_facility_named(p_facility_id);

  -- The order first, then 0020's locks inside the seam: one order across every path.
  o := erp.lock_purchase_order(p_purchase_order_id, p_facility_id);
  if o.state <> 'approved' then
    raise exception 'purchase order % is %: goods are received against an approved order', o.number, o.state
      using errcode = 'restrict_violation', constraint = 'purchase_order_not_approved';
  end if;
  if v_note is not null and length(v_note) > 64 then
    raise exception 'a delivery note number is at most 64 characters'
      using errcode = 'check_violation', constraint = 'purchase_receipt_delivery_note_is_canonical';
  end if;
  if p_received_at is not null and p_received_at < o.raised_at then
    raise exception 'purchase order % was raised at %: goods are received against it after that',
      o.number, erp.stock_moment(o.raised_at, (select x.tz_name from erp.facility x where x.facility_id = o.facility_id))
      using errcode = 'check_violation', constraint = 'purchase_receipt_before_order',
            hint = 'State the moment the goods arrived.';
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 200 then
    raise exception 'a receipt has 1 to 200 lines'
      using errcode = 'check_violation', constraint = 'purchase_receipt_lines_are_stated';
  end if;
  for v_line in select x.value from jsonb_array_elements(p_lines) as x loop
    v_no := v_no + 1;
    if jsonb_typeof(v_line) <> 'object'
       or coalesce(jsonb_typeof(v_line -> 'line_no'), '') <> 'number'
       or (v_line ->> 'line_no') !~ '^[1-9][0-9]{0,2}$'
       or exists (select 1 from jsonb_object_keys(v_line) k where k not in ('line_no', 'quantity', 'expiry_date', 'supplier_lot')) then
      raise exception 'line %: a receipt line names the order''s line by its number, its quantity for an item that expires, the expiry on its label and, if it is printed, the supplier''s batch number, and nothing else', v_no
        using errcode = 'check_violation', constraint = 'purchase_receipt_lines_are_stated';
    end if;
    v_ln := (v_line ->> 'line_no')::integer;
    select * into ol from erp.purchase_order_line x where x.purchase_order_id = o.purchase_order_id and x.line_no = v_ln;
    if not found then
      raise exception 'purchase order % has no line %', o.number, v_ln
        using errcode = 'no_data_found', constraint = 'purchase_order_line_exists';
    end if;
    if v_ln = any (l_ln) then
      raise exception 'line %: order line % is already on line %', v_no, v_ln, array_position(l_ln, v_ln)
        using errcode = 'check_violation', constraint = 'purchase_receipt_line_once',
              hint = 'One line per order line: add the quantities together.';
    end if;
    if coalesce(jsonb_typeof(v_line -> 'quantity'), '') not in ('string', 'number')
       or (v_line ->> 'quantity') !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$' then
      raise exception 'line %: a quantity is a number with up to twelve digits and six decimal places', v_no
        using errcode = 'check_violation', constraint = 'stock_quantity_is_valid';
    end if;
    v_qty := trim_scale((v_line ->> 'quantity')::numeric);
    if v_qty = 0 then
      raise exception 'line %: a quantity received is more than nothing', v_no
        using errcode = 'check_violation', constraint = 'stock_quantity_is_valid';
    end if;
    -- Never more than is still to come: the order holds its lock, so no other receipt of it
    -- is counted twice.
    select r.received into v_left
      from erp.purchase_order_received(o.purchase_order_id) r where r.line_no = v_ln;
    v_left := ol.quantity - v_left;
    if v_qty > v_left then
      raise exception 'line %: % % of line % is still to come; % is more', v_no, trim_scale(v_left), ol.unit_key, v_ln, v_qty
        using errcode = 'restrict_violation', constraint = 'purchase_receipt_exceeds_order',
              hint = 'Receive what was ordered. More than that is a new order, or an adjustment with its reason.';
    end if;
    -- The supplier's batch number, as printed on the label (ADR-0037, answer C): optional on
    -- any line, kept as stated less its outer spaces, for a recall. JSON null or nothing is none.
    v_lot := null;
    if v_line ? 'supplier_lot' and jsonb_typeof(v_line -> 'supplier_lot') <> 'null' then
      if jsonb_typeof(v_line -> 'supplier_lot') <> 'string' then
        raise exception 'line %: a supplier''s batch number is text', v_no
          using errcode = 'check_violation', constraint = 'purchase_receipt_line_supplier_lot_is_canonical';
      end if;
      v_lot := btrim(v_line ->> 'supplier_lot');
      if v_lot = '' or length(v_lot) > 64 or v_lot ~ '[[:cntrl:]]' then
        raise exception 'line %: a supplier''s batch number is 1 to 64 characters on one line', v_no
          using errcode = 'check_violation', constraint = 'purchase_receipt_line_supplier_lot_is_canonical';
      end if;
    end if;
    l_ln := array_append(l_ln, v_ln);
    l_lot := array_append(l_lot, v_lot);
    l_unit := array_append(l_unit, ol.item_unit_id);
    l_qty := array_append(l_qty, v_qty);
    -- LOTS: the expiry, as stated, for the seam to judge against the item's rule (ADR-0037 §2).
    v_stock := v_stock || jsonb_build_array(jsonb_build_object('item_unit_id', ol.item_unit_id, 'quantity', v_qty::text, 'direction', 'in')
                                            || case when v_line ? 'expiry_date'
                                                    then jsonb_build_object('expiry_date', v_line -> 'expiry_date')
                                                    else '{}'::jsonb end);
  end loop;

  perform erp.post_stock(p_decision_id, 'receipt', p_facility_id, p_received_at, v_stock, null,
                         -- Fixed, and naming no order: a stock reader need not read orders. The
                         -- order and the delivery note are on erp.purchase_receipt.
                         'Received against a purchase order',
                         null, p_actor_id, p_decided_at);
  select * into d from erp.stock_decision x where x.decision_id = p_decision_id;

  insert into erp.purchase_receipt (decision_id, facility_id, occurred_at, business_date, purchase_order_id,
                                    order_decision_id, delivery_note)
  values (d.decision_id, d.facility_id, d.occurred_at, d.business_date, o.purchase_order_id, o.as_of_decision_id, v_note);
  -- post_stock numbers its ledger lines in the order given, which is this order.
  insert into erp.purchase_receipt_line (decision_id, line_no, purchase_order_id, order_line_no, item_unit_id, quantity,
                                         supplier_lot)
  select d.decision_id, x.n, o.purchase_order_id, x.ln, x.unit, x.qty, x.lot
    from unnest(l_ln, l_unit, l_qty, l_lot) with ordinality as x(ln, unit, qty, lot, n);
end;
$$;


-- ---------------------------------------------------------------------------
-- 0029's lot read, made again with the supplier's batch number of the receipt that began a lot
-- ---------------------------------------------------------------------------

drop function erp.stock_lots(uuid, uuid, uuid, boolean);

-- The lots at ONE facility (0020's finding), of one item or every item, read with stock and
-- items there; the facility's brand is a second fence. By item code, then first expiry first
-- out. A lot's state is the facility's day: expired after its expiry day, due within its
-- item's warning period, in date before that, or unknown. p_held_only leaves out empty lots.
create function erp.stock_lots(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_item_id     uuid    default null,
  p_held_only   boolean default true
)
returns table (
  lot_id uuid, code text, item_id uuid, item_code text, name_en text, name_ar text, base_unit_key text,
  begun_on date, expires_on date, on_hand numeric, expiry_state text, days_left integer, warning_days integer,
  begun_kind text, begun_decision_id uuid, as_of_decision_id uuid, supplier_lot text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_brand uuid;
  v_today date;
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  v_brand := erp.item_facility_brand(p_facility_id);
  select (now() at time zone f.tz_name)::date into v_today from erp.facility f where f.facility_id = p_facility_id;
  if p_item_id is not null
     and not exists (select 1 from erp.item i where i.item_id = p_item_id and i.brand_id = v_brand) then
    raise exception 'no item %', p_item_id using errcode = 'no_data_found', constraint = 'item_exists';
  end if;

  return query
  select l.lot_id, l.code, l.item_id, i.code::text, i.name_en, i.name_ar, i.base_unit_key::text,
         l.begun_on, l.expires_on, trim_scale(l.on_hand),
         case when l.expires_on is null then 'unknown'
              when l.expires_on < v_today then 'expired'
              when l.expires_on - v_today <= coalesce(r.warning_days, 0) then 'due'
              else 'in_date' end,
         l.expires_on - v_today, r.warning_days,
         coalesce(e.kind, 'opening'), e.decision_id, l.as_of_decision_id, rl.supplier_lot
    from erp.stock_lot l
    join erp.item i on i.item_id = l.item_id
    left join erp.lot_rule r on r.item_id = l.item_id
    left join erp.stock_ledger e on e.entry_id = l.begun_by_entry_id
    -- A lot a purchase receipt began carries the batch number its line stated (answer C).
    left join erp.purchase_receipt_line rl on rl.decision_id = e.decision_id and rl.line_no = e.line_no
   where l.facility_id = p_facility_id
     and i.brand_id = v_brand
     and (p_item_id is null or l.item_id = p_item_id)
     and (not coalesce(p_held_only, true) or l.on_hand > 0)
   order by i.code collate "C", l.expires_on nulls last, l.begun_on, l.seq;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

-- The read was dropped, so its grant went with it. The receipt route keeps 0023's.
grant execute on function erp.stock_lots(uuid, uuid, uuid, boolean) to erp_app;
