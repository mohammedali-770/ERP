-- 0034 · Cash purchases and the day's stock — the daily factory sheet, as the ERP keeps it
--
-- Requirements: PRC-006 · INV-006 · INV-007 · IAM-006 · IAM-008 · CAP-P02 · CAP-P04 · PRG-014 · PRC-P03
-- ADR-0005 · ADR-0026 · ADR-0029 · ADR-0032 · ADR-0037 · ADR-0041 (proposed) · invariants I-6, I-7, I-8
--
-- Phase 4, module 15. The warehouse's daily factory sheet (daily_factory_operations and six
-- daily_* tables, saved whole by save_daily_operation()) was a draft of the factory's whole day
-- — what was bought for cash, what was processed, made, withdrawn and eaten by staff — posted
-- to stock in one go when the day was submitted. Every one of those but the cash purchases is
-- recorded here already, as it happens, by its own module: production batches (0028), waste and
-- damage (0020), lots and write-offs (0029). Written fresh here
-- (docs/estate/process-mapping-daily-factory-sheet.md).
--
-- The owner's decision of 2026-12-16 (ADR-0041, D1): THE SHEET IS CASH PURCHASES AND A DAY
-- SUMMARY. A cash purchase is recorded on its own, into stock at once, with what was paid; the
-- day is read from the ledger, never typed twice. No draft, no submit: a draft that moved no
-- stock until evening let the sheet and the stock disagree all day, and the warehouse clamped
-- its closing figures at zero to hide it.
--
-- A CASH PURCHASE IS A STOCK RECEIPT WITH NO ORDER. ADR-0032's question 9 left it here, as
-- receipts with no order. The warehouse raised a raw-material purchase order for every supply
-- line, regenerated it on every draft save, and marked it received on submit: an order nobody
-- approved, standing for money already paid. Here it is one stock decision of kind receipt
-- through 0020's seam, erp.post_stock(), called as it is, so D1 to D4 and the lots (0029) hold
-- for it: an item with a lot rule states the expiry on its label, as a purchase receipt does.
-- erp.cash_purchase binds it, by key, to that decision; db-check's
-- purchase-receipts-match-their-orders now asks that every receipt is a purchase receipt OR a
-- cash purchase, never both and never neither.
--
-- WHAT WAS PAID IS A RECORD, NOT A PAYMENT. Each line states what was paid for it, in whole
-- halalas, VAT included where the slip had any. Nothing here pays, settles or reconciles
-- (CLAUDE.md §6): the amount is what costing (module 16) will read, as it will read a purchase
-- order's prices. The freeze is not touched; ADR-0041 asks the owner to confirm it.
--
-- REVERSED WHOLE, ONCE, THROUGH ITS OWN ROUTE. 0023's stock route already refuses to reverse a
-- receipt, so a cash purchase is undone only by erp.reverse_cash_purchase(), which asks the
-- module's rights and then 0020's seam.
--
-- THE DAY, READ. erp.stock_day() answers, per item at a facility for one business day, what it
-- held at the start, what came in and went out by kind, and what it held at the end: the sums
-- of the ledger (I-8), so the sheet can never disagree with the stock. Asked with stock's and
-- items' read rights alone: it shows nothing of any module but stock.
--
-- The module ships HIDDEN, as every module's does.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- The cash purchase (PRC-006, I-7) — a stock receipt, its supplier, and what was paid
-- ---------------------------------------------------------------------------

create table erp.cash_purchase (
  -- The stock decision that posted it, of kind receipt, at its facility; its moment copied and
  -- bound by key so no cash purchase is dated or placed otherwise. UUIDv7, minted by the
  -- console (I-1): the idempotency key.
  decision_id   uuid        primary key,
  kind          text        not null default 'receipt' constraint cash_purchase_is_a_receipt check (kind = 'receipt'),
  facility_id   uuid        not null,
  occurred_at   timestamptz not null,
  business_date date        not null,
  -- Who was paid: a supplier on the list, active when bought (ADR-0026's seam for new work).
  supplier_id   uuid        not null constraint cash_purchase_supplier_exists
                              references erp.supplier (supplier_id) on delete no action,
  -- The shop's slip or receipt number, as printed. Optional: a market stall may give none.
  slip_number   text
    constraint cash_purchase_slip_number_is_canonical check (
      slip_number = btrim(slip_number) and length(slip_number) between 1 and 64),
  currency      text        not null default 'SAR' constraint cash_purchase_currency_is_sar check (currency = 'SAR'),
  -- The sum of the lines' amounts, in halalas: what left the cash box.
  total_minor   bigint      not null
    constraint cash_purchase_total_is_minor_units check (total_minor between 0 and 1000000000000000),
  bought_by     uuid        not null constraint cash_purchase_bought_by_a_person
                              references erp.person (person_id) on delete no action,
  recorded_at   timestamptz not null default now(),
  constraint cash_purchase_is_its_stock_decision foreign key (decision_id, kind, facility_id, occurred_at, business_date)
    references erp.stock_decision (decision_id, kind, facility_id, occurred_at, business_date)
);

comment on table erp.cash_purchase is
  'A purchase paid in cash and received at once (PRC-006, ADR-0041): the stock decision of kind receipt that posted it, the supplier paid, the slip and what was paid. No order stands behind it. Reversed through erp.reverse_cash_purchase(), never changed or deleted.';

create index ix_cash_purchase_facility_day on erp.cash_purchase (facility_id, business_date);
create index ix_cash_purchase_supplier on erp.cash_purchase (supplier_id);

create table erp.cash_purchase_line (
  decision_id  uuid    not null constraint cash_purchase_line_of_a_purchase
                         references erp.cash_purchase (decision_id) on delete no action,
  -- The ledger line it posted, which has this number.
  line_no      integer not null constraint cash_purchase_line_no_is_positive check (line_no > 0),
  item_unit_id uuid    not null,
  quantity     numeric not null
    constraint cash_purchase_line_quantity_is_exact check (quantity > 0 and quantity = round(quantity, 6) and quantity < 1e12),
  -- What was paid for the line, in whole halalas, VAT included where the slip had any.
  amount_minor bigint  not null
    constraint cash_purchase_line_amount_is_minor_units check (amount_minor between 0 and 100000000000000),
  constraint cash_purchase_line_pkey primary key (decision_id, line_no),
  constraint cash_purchase_line_pack_once unique (decision_id, item_unit_id),
  constraint cash_purchase_line_is_its_ledger_line foreign key (decision_id, line_no, item_unit_id, quantity)
    references erp.stock_ledger (decision_id, line_no, item_unit_id, quantity)
);

comment on table erp.cash_purchase_line is
  'What a cash purchase bought, line by line, bound by key to the ledger line that posted it, with what was paid for it in halalas. Written once with the purchase; never changed or deleted.';

-- A cash purchase and its lines are records, written once, and refused any later change, by
-- the owner too.
create or replace function erp.cash_purchase_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: a cash purchase is reversed, by a stock decision', tg_table_name
      using errcode = 'restrict_violation';
  end if;
  raise exception '% is written once: a cash purchase recorded wrongly is reversed, and recorded again', tg_table_name
    using errcode = 'restrict_violation', constraint = 'cash_purchase_is_fixed';
end;
$$;

create trigger cash_purchase_is_fixed
  before update or delete on erp.cash_purchase
  for each row
  execute function erp.cash_purchase_is_fixed();
create trigger cash_purchase_never_truncated
  before truncate on erp.cash_purchase
  for each statement
  execute function erp.cash_purchase_is_fixed();
create trigger cash_purchase_line_is_fixed
  before update or delete on erp.cash_purchase_line
  for each row
  execute function erp.cash_purchase_is_fixed();
create trigger cash_purchase_line_never_truncated
  before truncate on erp.cash_purchase_line
  for each statement
  execute function erp.cash_purchase_is_fixed();

-- ---------------------------------------------------------------------------
-- The write routes (CAP-P04, IAM-006) — the runtime's only way in
-- ---------------------------------------------------------------------------

-- Bought for cash and here: a supplier, 1 to 200 lines of {item_unit_id, quantity,
-- amount_minor} — a pack of an active item, a quantity of packs as decimal text, what was paid
-- for it in halalas as a whole JSON number — and, for an item with a lot rule, expiry_date as
-- 'YYYY-MM-DD', which 0029's seam requires and checks. p_bought_at is the moment the goods
-- arrived, stated when entered late, or NULL for now. Asks write on stock here as well: it
-- moves stock.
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
                where k not in ('item_unit_id', 'quantity', 'amount_minor', 'expiry_date')) then
      raise exception 'line %: a line carries its pack, its quantity, what was paid and, where the item expires, its expiry, and nothing else', v_no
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
    v_total := v_total + v_amount;

    l_unit := array_append(l_unit, u.item_unit_id);
    l_qty := array_append(l_qty, v_qty);
    l_amount := array_append(l_amount, v_amount);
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
  insert into erp.cash_purchase_line (decision_id, line_no, item_unit_id, quantity, amount_minor)
  select d.decision_id, x.n, x.unit, x.qty, x.amount
    from unnest(l_unit, l_qty, l_amount) with ordinality as x(unit, qty, amount, n);
end;
$$;

-- A cash purchase recorded by mistake, undone whole, once, before any count has covered it
-- (ADR-0029 §5): its stock goes back out — by an override with a reason, where the goods have
-- since been used. The purchase stays, as the record of what was entered; the reversal names it.
create or replace function erp.reverse_cash_purchase(
  p_decision_id          uuid,
  p_facility_id          uuid,
  p_purchase_decision_id uuid,
  p_reason               text,
  p_override_reason      text,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'procurement.cash_purchases', 'write', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'procurement.cash_purchases', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'procurement.suppliers', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'write', p_facility_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  perform erp.assert_stock_facility_named(p_facility_id);

  if not exists (select 1 from erp.cash_purchase x
                  where x.decision_id = p_purchase_decision_id and x.facility_id = p_facility_id) then
    raise exception 'no cash purchase %', p_purchase_decision_id
      using errcode = 'no_data_found', constraint = 'cash_purchase_exists';
  end if;
  -- 0020's seam reverses it once, under its own lock, and says so when it already is.
  perform erp.post_stock(p_decision_id, 'reversal', p_facility_id, null, null, p_purchase_decision_id,
                         p_reason, p_override_reason, p_actor_id, p_decided_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- The gated reads (CAP-P02, IAM-006)
-- ---------------------------------------------------------------------------

-- A cash purchase names a supplier and items, so each read asks read on cash purchases,
-- suppliers and items. Quantities are text; amounts are whole numbers of halalas.
create or replace function erp.cash_purchase_period(p_from date, p_to date)
returns void
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > 366 then
    raise exception 'a period is 1 to 366 days, from its first day up to the day after its last'
      using errcode = 'invalid_parameter_value', constraint = 'cash_purchase_period';
  end if;
end;
$$;

-- The cash purchases at a facility over a period of business days, newest first.
create or replace function erp.cash_purchases(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_from        date,
  p_to          date
)
returns table (
  decision_id uuid, business_date date, occurred_at timestamptz,
  supplier_id uuid, supplier_code text, supplier_name_en text, supplier_name_ar text,
  slip_number text, currency text, total_minor bigint, line_count integer, bought_by uuid,
  reversed_by_decision_id uuid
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
  perform erp.cash_purchase_period(p_from, p_to);

  return query
  select c.decision_id, c.business_date, c.occurred_at, s.supplier_id, s.code::text, s.name_en, s.name_ar,
         c.slip_number, c.currency, c.total_minor,
         (select count(*)::integer from erp.cash_purchase_line l where l.decision_id = c.decision_id),
         c.bought_by,
         (select v.decision_id from erp.stock_decision v where v.reverses_decision_id = c.decision_id)
    from erp.cash_purchase c
    join erp.supplier s on s.supplier_id = c.supplier_id
    join erp.stock_decision d on d.decision_id = c.decision_id
   where c.facility_id = p_facility_id and c.business_date >= p_from and c.business_date < p_to
   order by c.occurred_at desc, d.seq desc;
end;
$$;

-- One cash purchase, whole: its lines, each with the lot it began where the item expires, and
-- its reversal, if any.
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
                   'base_quantity', trim_scale(e.base_quantity)::text, 'amount_minor', l.amount_minor,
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

-- The day's stock at a facility: per item that held or moved anything, what it held when the
-- business day began, what came in and went out by kind, and what it held when the day ended,
-- in the item's base unit as text. The sums of the ledger, so never at odds with the balance
-- (I-8). A reversal counts on the day of the decision it reverses, which is its own day
-- (ADR-0029 D3). Read with stock's and items' rights: it names no supplier and no order.
create or replace function erp.stock_day(p_actor_id uuid, p_facility_id uuid, p_day date)
returns table (
  item_id uuid, code text, name_en text, name_ar text, item_kind text, base_unit_key text,
  opening text, closing text, moved jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_stock_facility_named(p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  if p_day is null then
    raise exception 'a day is stated: the sheet is of one business day'
      using errcode = 'invalid_parameter_value', constraint = 'stock_day_is_stated';
  end if;

  return query
  with e as (
    select x.item_id, x.kind, x.direction, x.business_date,
           case x.direction when 'in' then x.base_quantity else -x.base_quantity end as signed
      from erp.stock_ledger x
     where x.facility_id = p_facility_id and x.business_date <= p_day
  ), per_item as (
    select e.item_id,
           coalesce(sum(e.signed) filter (where e.business_date < p_day), 0) as opening,
           coalesce(sum(e.signed), 0) as closing,
           bool_or(e.business_date = p_day) as moved_today
      from e group by e.item_id
  ), per_kind as (
    select e.item_id, e.kind, e.direction, sum(abs(e.signed)) as qty
      from e where e.business_date = p_day
     group by e.item_id, e.kind, e.direction
  )
  select i.item_id, i.code::text, i.name_en, i.name_ar, i.item_kind::text, i.base_unit_key::text,
         trim_scale(p.opening)::text, trim_scale(p.closing)::text,
         (select coalesce(jsonb_agg(jsonb_build_object('kind', k.kind, 'direction', k.direction,
                                                       'base_quantity', trim_scale(k.qty)::text)
                                    order by k.direction, k.kind), '[]'::jsonb)
            from per_kind k where k.item_id = p.item_id)
    from per_item p
    join erp.item i on i.item_id = p.item_id
   where p.moved_today or p.opening <> 0
   order by i.code collate "C";
end;
$$;

-- ---------------------------------------------------------------------------
-- The capability (CAP-P01) — registered here, and hidden
-- ---------------------------------------------------------------------------

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('procurement.cash_purchases', 'Cash purchases', 'المشتريات النقدية',
   array['PRC-006', 'INV-006', 'PRC-P03', 'PRG-014'], false, timestamptz '2026-12-16 00:00:00+00');

-- No CAP-P07 edge, as purchase orders (0023) declare none: every route asks write on stock and
-- read on suppliers itself, so cash purchases stop the moment either is closed, and a closure
-- of stock is not held up by a module that can only follow it.

-- A real database's only role is the administrator (0011). Who else buys for cash is the
-- seed's business (0035) and, in a real one, the owner's (ADR-0041).
insert into erp.role_permission (role_key, capability_key, action) values
  ('administrator', 'procurement.cash_purchases', 'read'),
  ('administrator', 'procurement.cash_purchases', 'write');

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

-- erp_app gets no privilege on the two tables: writes through the two routes, reads through
-- the three gated functions. Not the guard or the period check.
grant execute on function
  erp.record_cash_purchase(uuid, uuid, uuid, timestamptz, jsonb, text, uuid, timestamptz),
  erp.reverse_cash_purchase(uuid, uuid, uuid, text, text, uuid, timestamptz),
  erp.cash_purchases(uuid, uuid, date, date),
  erp.get_cash_purchase(uuid, uuid, uuid),
  erp.stock_day(uuid, uuid, date)
to erp_app;

-- erp_read keeps 0002's default SELECT on the two tables, for reporting.

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

-- Policies mirror grants and never widen them (0008's rule): erp_app has no grant here.
do $$
declare
  t text;
begin
  foreach t in array array['cash_purchase', 'cash_purchase_line'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;
