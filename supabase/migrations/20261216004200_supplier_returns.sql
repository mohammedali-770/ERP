-- 0042 · Returns to a supplier — stock sent back against the receipt it came in on
--
-- Requirements: PRC-005 · INV-006 · INV-007 · IAM-006 · PRG-014
-- ADR-0029 · ADR-0032 · ADR-0037 · ADR-0052 (proposed) · invariants I-6, I-7, I-8
--
-- Wave 2 of the feature-gap plan, gap 39. The warehouse sent bad or wrong goods back to a
-- supplier by editing the stock down with a note. Here a return is a stock decision of its own
-- kind, 'supplier_return', taken out of stock and bound line for line to the purchase receipt it
-- came in on, so it can never send back more of a line than that receipt brought in, less what
-- was already sent back, and the payables wave (5) can credit it at the price it was bought at.
--
-- THE SEAM IS WIDENED, NOT FORKED (I-10). erp.post_stock() is 0029's, copied whole from
-- 20261216000100_lots_and_expiry.sql with two words changed: 'supplier_return' is a kind it posts,
-- outward as every kind not named otherwise, and a kind it reverses. Everything 0029 added stands:
-- lots allocated first expiry first out inside the seam, a lot named only by a write-off, an expiry
-- stated only on a receipt, nothing expired dispatched or used, a return to its dispatch's lots.
-- A return to a supplier takes first expiry first out, expired lots included: sending expired
-- goods back is exactly what it is for. The lots thread agreed this replacement on 2026-12-16.
--
-- COST: a return takes stock out at the moving average, as every outward entry does (0033); what
-- the supplier owes back is the receipt line's price, read beside it (credit_minor), not booked.
--
-- WHO: whoever may raise purchase orders and write stock at the warehouse or factory, as a
-- receipt asks (0023). REVERSED through 0020's stock route, as a write-off is: a reversed return
-- no longer counts against its receipt line.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

alter table erp.stock_decision drop constraint stock_decision_kind_is_known;
alter table erp.stock_decision add constraint stock_decision_kind_is_known
  check (kind in ('count', 'adjustment', 'waste', 'damage', 'expiry', 'reversal', 'receipt', 'dispatch', 'return',
                  'production', 'supplier_return'));
alter table erp.stock_ledger add constraint stock_ledger_supplier_return_is_outward
  check (kind <> 'supplier_return' or direction = 'out');
-- The target a return line binds to: the receipt line AND the pack it came in.
alter table erp.purchase_receipt_line add constraint purchase_receipt_line_pack
  unique (decision_id, line_no, item_unit_id);

-- ---------------------------------------------------------------------------
-- The record — written once, never changed
-- ---------------------------------------------------------------------------

create table erp.supplier_return (
  decision_id         uuid        primary key,
  kind                text        not null default 'supplier_return'
                                    constraint supplier_return_is_a_supplier_return check (kind = 'supplier_return'),
  facility_id         uuid        not null,
  receipt_decision_id uuid        not null constraint supplier_return_of_a_receipt
                                    references erp.purchase_receipt (decision_id) on delete no action,
  purchase_order_id   uuid        not null,
  supplier_id         uuid        not null constraint supplier_return_supplier_exists
                                    references erp.supplier (supplier_id) on delete no action,
  created_at          timestamptz not null default now(),
  constraint supplier_return_is_its_stock_decision foreign key (decision_id, kind, facility_id)
    references erp.stock_decision (decision_id, kind, facility_id),
  constraint supplier_return_of_its_order foreign key (receipt_decision_id, purchase_order_id)
    references erp.purchase_receipt (decision_id, purchase_order_id)
);

comment on table erp.supplier_return is
  'A return of goods to the supplier they were bought from, against the receipt they came in on (ADR-0052). Its stock is its stock decision; never changed or deleted.';

create table erp.supplier_return_line (
  decision_id         uuid    not null constraint supplier_return_line_of_its_return
                                references erp.supplier_return (decision_id) on delete no action,
  line_no             integer not null,
  receipt_decision_id uuid    not null,
  receipt_line_no     integer not null,
  item_unit_id        uuid    not null,
  quantity            numeric not null,
  constraint supplier_return_line_pkey primary key (decision_id, line_no),
  constraint supplier_return_line_once unique (decision_id, receipt_line_no),
  constraint supplier_return_line_against_its_receipt_line foreign key (receipt_decision_id, receipt_line_no, item_unit_id)
    references erp.purchase_receipt_line (decision_id, line_no, item_unit_id),
  constraint supplier_return_line_is_its_ledger_line foreign key (decision_id, line_no, item_unit_id, quantity)
    references erp.stock_ledger (decision_id, line_no, item_unit_id, quantity)
);

comment on table erp.supplier_return_line is
  'What a return sent back of each receipt line, bound by key to the ledger line that took it out. A receipt line''s returned quantity is the sum of these for returns not reversed.';

create index ix_supplier_return_receipt on erp.supplier_return (receipt_decision_id);
create index ix_supplier_return_line_receipt on erp.supplier_return_line (receipt_decision_id, receipt_line_no);

create or replace function erp.supplier_return_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception 'a return to a supplier is fixed once recorded; reverse it instead'
    using errcode = 'restrict_violation', constraint = 'supplier_return_is_fixed';
end;
$$;

create trigger supplier_return_is_fixed
  before update or delete on erp.supplier_return
  for each row execute function erp.supplier_return_is_fixed();
create trigger supplier_return_never_truncated
  before truncate on erp.supplier_return
  for each statement execute function erp.supplier_return_is_fixed();
create trigger supplier_return_line_is_fixed
  before update or delete on erp.supplier_return_line
  for each row execute function erp.supplier_return_is_fixed();
create trigger supplier_return_line_never_truncated
  before truncate on erp.supplier_return_line
  for each statement execute function erp.supplier_return_is_fixed();

-- ---------------------------------------------------------------------------
-- The seam, widened by one kind (0029's, copied whole)
-- ---------------------------------------------------------------------------

create or replace function erp.post_stock(
  p_decision_id     uuid,
  p_kind            text,
  p_facility_id     uuid,
  p_occurred_at     timestamptz,
  p_lines           jsonb,
  p_reverses        uuid,
  p_reason          text,
  p_override_reason text,
  p_actor_id        uuid,
  p_decided_at      timestamptz
)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  f          erp.facility;
  t          erp.stock_decision;
  v_brand    uuid;
  v_line     jsonb;
  v_no       integer := 0;
  v_unit     uuid;
  u          record;
  v_qty_text text;
  v_qty      numeric;
  v_base     numeric;
  v_dir      text;
  l_unit     uuid[]    := '{}';
  l_item     uuid[]    := '{}';
  l_key      text[]    := '{}';
  l_factor   numeric[] := '{}';
  l_dir      text[]    := '{}';
  l_qty      numeric[] := '{}';
  l_base     numeric[] := '{}';
  l_rev      bigint[]  := '{}';
  c_item     uuid[];
  c_variance numeric[];
  c_on_hand  numeric[];
  v_clock    timestamptz;
  v_at       timestamptz;
  v_date     date;
  v_bad      record;
  v_override text;
  v_rule     erp.lot_rule;
begin
  perform erp.assert_stock_decision_is_new(p_decision_id);

  perform erp.assert_stock_facility_named(p_facility_id);
  f := erp.assert_facility_open(p_facility_id);
  if f.facility_type = 'branch' then
    raise exception 'branch % holds no stock record yet: a branch''s business day opens with its shift, and is still to be decided (Q-06)', f.code
      using errcode = 'restrict_violation', constraint = 'stock_branch_business_day_undecided',
            hint = 'Warehouse and factory stock is recorded now. Branch stock follows once a branch''s business day is decided.';
  elsif f.facility_type not in ('warehouse', 'factory') then
    raise exception 'facility % is an %, and holds no stock', f.code, f.facility_type
      using errcode = 'restrict_violation', constraint = 'stock_facility_holds_no_stock';
  end if;

  -- PRODUCTION: one kind.
  -- SUPPLIER RETURN (0042): one kind more, outward, posted only by erp.return_to_supplier().
  if p_kind is null or p_kind not in ('count', 'adjustment', 'waste', 'damage', 'expiry', 'reversal', 'receipt',
                                      'dispatch', 'return', 'production', 'supplier_return') then
    raise exception 'a stock decision is a count, an adjustment, a waste, a damage, an expiry, a receipt, a dispatch, a return, a production, a return to a supplier or a reversal'
      using errcode = 'check_violation', constraint = 'stock_decision_kind_is_known';
  end if;
  if (p_kind = 'reversal') <> (p_reverses is not null) then
    raise exception 'a reversal names the decision it reverses, and no other kind does'
      using errcode = 'check_violation', constraint = 'stock_decision_reverses_iff_reversal';
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a stock decision states why it was made'
      using errcode = 'check_violation', constraint = 'stock_decision_reason_is_stated';
  end if;
  if p_override_reason is not null and length(btrim(p_override_reason)) = 0 then
    raise exception 'an override of negative stock states why'
      using errcode = 'check_violation', constraint = 'stock_override_reason_is_stated';
  end if;

  if p_kind = 'reversal' then
    if p_lines is not null then
      raise exception 'a reversal takes its lines from the decision it reverses'
        using errcode = 'check_violation', constraint = 'stock_lines_are_stated';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('erp.stock_reversal:' || p_reverses::text, 0));
    select * into t from erp.stock_decision d where d.decision_id = p_reverses and d.facility_id = f.facility_id;
    if not found then
      raise exception 'no stock decision % at %', p_reverses, f.code
        using errcode = 'no_data_found', constraint = 'stock_decision_exists';
    end if;
    -- PRODUCTION: a production is reversible, through its batch.
    if t.kind not in ('adjustment', 'waste', 'damage', 'expiry', 'receipt', 'dispatch', 'return', 'production', 'supplier_return') then
      raise exception 'a % is not reversed', t.kind
        using errcode = 'restrict_violation', constraint = 'stock_decision_is_not_reversible',
              hint = case t.kind when 'count' then 'A count is corrected by counting again.'
                                 else 'A reversal is final. Record an adjustment instead.' end;
    end if;
    if exists (select 1 from erp.stock_decision d where d.reverses_decision_id = t.decision_id) then
      raise exception 'stock decision % is already reversed', t.decision_id
        using errcode = 'unique_violation', constraint = 'stock_already_reversed';
    end if;
    select array_agg(e.item_unit_id order by e.line_no), array_agg(e.item_id order by e.line_no),
           array_agg(e.unit_key order by e.line_no), array_agg(e.factor order by e.line_no),
           array_agg(case e.direction when 'in' then 'out' else 'in' end order by e.line_no),
           array_agg(e.quantity order by e.line_no), array_agg(e.base_quantity order by e.line_no),
           array_agg(e.entry_id order by e.line_no)
      into l_unit, l_item, l_key, l_factor, l_dir, l_qty, l_base, l_rev
      from erp.stock_ledger e where e.decision_id = t.decision_id;
  else
    if p_lines is null or jsonb_typeof(p_lines) <> 'array'
       or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 500 then
      raise exception 'a stock decision has 1 to 500 lines'
        using errcode = 'check_violation', constraint = 'stock_lines_are_stated';
    end if;
    select ou.brand_id into v_brand from erp.operating_unit ou where ou.operating_unit_id = f.operating_unit_id;
    for v_line in select x.value from jsonb_array_elements(p_lines) as x loop
      v_no := v_no + 1;
      if jsonb_typeof(v_line) <> 'object'
         or coalesce(v_line ->> 'item_unit_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
        raise exception 'line %: a line names the conversion it is in, by its id', v_no
          using errcode = 'check_violation', constraint = 'stock_lines_are_stated';
      end if;
      v_unit := (v_line ->> 'item_unit_id')::uuid;
      select x.item_unit_id, x.item_id, x.unit_key, x.factor into u
        from erp.item_unit x
        join erp.item i on i.item_id = x.item_id
       where x.item_unit_id = v_unit and i.brand_id = v_brand;
      if not found then
        raise exception 'no conversion %', v_unit using errcode = 'no_data_found', constraint = 'item_unit_exists';
      end if;
      if u.item_unit_id = any (l_unit) then
        raise exception 'line %: that conversion is already on line %', v_no, array_position(l_unit, u.item_unit_id)
          using errcode = 'check_violation', constraint = 'stock_line_repeats',
                hint = 'One line per pack of an item: add the quantities together.';
      end if;
      v_qty_text := v_line ->> 'quantity';
      if coalesce(jsonb_typeof(v_line -> 'quantity'), '') not in ('string', 'number')
         or v_qty_text !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$' then
        raise exception 'line %: a quantity is a number with up to twelve digits and six decimal places', v_no
          using errcode = 'check_violation', constraint = 'stock_quantity_is_valid';
      end if;
      v_qty := trim_scale(v_qty_text::numeric);
      if v_qty = 0 and p_kind <> 'count' then
        raise exception 'line %: a quantity moved is more than nothing', v_no
          using errcode = 'check_violation', constraint = 'stock_quantity_is_valid',
                hint = 'A count may find none. Nothing else moves none.';
      end if;
      v_base := v_qty * u.factor;
      if v_base <> round(v_base, 6) then
        raise exception 'line %: % % is % in the base unit, past six decimal places', v_no, v_qty, u.unit_key, v_base
          using errcode = 'check_violation', constraint = 'stock_quantity_inexact',
                hint = 'Enter it in a larger unit, or in the base unit.';
      end if;
      v_base := trim_scale(v_base);
      if v_base >= 1e12 then
        raise exception 'line %: % % is more than any store holds', v_no, v_qty, u.unit_key
          using errcode = 'check_violation', constraint = 'stock_quantity_is_valid';
      end if;
      v_dir := v_line ->> 'direction';
      -- PRODUCTION: its lines are in, what was made, or out, what it used, as an adjustment's.
      if p_kind in ('adjustment', 'production') then
        if v_dir is null or v_dir not in ('in', 'out') then
          raise exception 'line %: % line is in or out', v_no, case p_kind when 'adjustment' then 'an adjustment' else 'a production' end
            using errcode = 'check_violation', constraint = 'stock_direction_is_known';
        end if;
      elsif p_kind = 'count' then
        if v_dir is not null then
          raise exception 'line %: a count line is what was found, and has no direction', v_no
            using errcode = 'check_violation', constraint = 'stock_direction_is_known';
        end if;
      elsif p_kind in ('receipt', 'return') then
        -- RECEIPT, and BRANCH ORDER's return: inward, always.
        if coalesce(v_dir, 'in') <> 'in' then
          raise exception 'line %: a % puts stock in', v_no, p_kind
            using errcode = 'check_violation', constraint = 'stock_direction_is_known';
        end if;
        v_dir := 'in';
      elsif coalesce(v_dir, 'out') <> 'out' then
        raise exception 'line %: a % takes stock out', v_no, p_kind
          using errcode = 'check_violation', constraint = 'stock_direction_is_known';
      else
        v_dir := 'out';
      end if;
      -- LOTS: what a line may say of its lots, by kind (ADR-0037 §4). Read here, before any
      -- lock, so a line that cannot be allocated is refused before anything is written.
      if v_line ? 'expiry_date' and p_kind <> 'receipt' then
        raise exception 'line %: only a receipt states an expiry', v_no
          using errcode = 'check_violation', constraint = 'stock_line_lot_not_for_kind';
      end if;
      if v_line ? 'lot_id' and p_kind not in ('waste', 'damage', 'expiry') then
        raise exception 'line %: only a waste, a damage or an expiry names the lot it takes from', v_no
          using errcode = 'check_violation', constraint = 'stock_line_lot_not_for_kind',
                hint = 'Everything else takes first expiry first out.';
      end if;
      if v_line ? 'returns_from' and p_kind <> 'return' then
        raise exception 'line %: only a return names the dispatch it comes back from', v_no
          using errcode = 'check_violation', constraint = 'stock_line_lot_not_for_kind';
      end if;
      if p_kind in ('receipt', 'production') then
        -- The rule's own key, shared: a rule set or cleared while this waits is read after it.
        perform pg_advisory_xact_lock_shared(hashtextextended('erp.lot_rule:' || u.item_id::text, 0));
        select r.* into v_rule from erp.lot_rule r where r.item_id = u.item_id;
      end if;
      if p_kind = 'receipt' then
        if (v_rule.warning_days is not null) <> coalesce(jsonb_typeof(v_line -> 'expiry_date') not in ('null'), false) then
          raise exception 'line %: %', v_no,
            case when v_rule.warning_days is not null
                 then (select i.code from erp.item i where i.item_id = u.item_id) || ' expires: state the expiry on its label'
                 else (select i.code from erp.item i where i.item_id = u.item_id) || ' has no lot rule, and states no expiry' end
            using errcode = 'check_violation', constraint = 'lot_expiry_stated_iff_rule',
                  hint = 'An item expires when it has a lot rule (ADR-0037 §2).';
        end if;
        if v_rule.warning_days is not null
           and (jsonb_typeof(v_line -> 'expiry_date') <> 'string' or erp.lot_date(v_line ->> 'expiry_date') is null) then
          raise exception 'line %: an expiry is a calendar day written YYYY-MM-DD', v_no
            using errcode = 'check_violation', constraint = 'lot_expiry_is_a_date';
        end if;
      elsif p_kind = 'production' and v_dir = 'in' and v_rule.shelf_life_days is null then
        raise exception '% has no shelf life: set its lot rule before a batch of it is recorded',
          (select i.code from erp.item i where i.item_id = u.item_id)
          using errcode = 'restrict_violation', constraint = 'lot_rule_has_no_shelf_life',
                hint = 'A batch''s lot expires on its day plus the item''s shelf life (ADR-0037 §2).';
      end if;
      if v_line ? 'lot_id' then
        if coalesce(v_line ->> 'lot_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
           or not exists (select 1 from erp.stock_lot l
                           where l.lot_id = (v_line ->> 'lot_id')::uuid and l.facility_id = f.facility_id
                             and l.item_id = u.item_id) then
          raise exception 'line %: no lot % of this item at %', v_no, v_line ->> 'lot_id', f.code
            using errcode = 'no_data_found', constraint = 'stock_lot_exists';
        end if;
      end if;
      if v_line ? 'returns_from'
         and coalesce(v_line ->> 'returns_from', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
        raise exception 'line %: a return names its dispatch by its id', v_no
          using errcode = 'check_violation', constraint = 'stock_lines_are_stated';
      end if;
      l_unit := array_append(l_unit, u.item_unit_id);
      l_item := array_append(l_item, u.item_id);
      l_key := array_append(l_key, u.unit_key::text);
      l_factor := array_append(l_factor, u.factor);
      l_dir := array_append(l_dir, v_dir);
      l_qty := array_append(l_qty, v_qty);
      l_base := array_append(l_base, v_base);
      l_rev := array_append(l_rev, null::bigint);
    end loop;
  end if;

  perform erp.lock_stock(array_fill(f.facility_id, array[cardinality(l_item)]), l_item);

  v_clock := greatest(clock_timestamp(), p_decided_at);
  if p_kind = 'reversal' then
    v_at := t.occurred_at;
  else
    v_at := coalesce(p_occurred_at, v_clock);
    if v_at > v_clock then
      raise exception 'stock is recorded once it has moved, not before'
        using errcode = 'check_violation', constraint = 'stock_not_in_future';
    end if;
    if not isfinite(v_at) or v_at < f.created_at then
      raise exception 'the record of % begins at %: nothing is dated before it', f.code, erp.stock_moment(f.created_at, f.tz_name)
        using errcode = 'check_violation', constraint = 'stock_moment_before_facility',
              hint = 'Check the date, and the year especially.';
    end if;
  end if;
  v_date := (v_at at time zone f.tz_name)::date;

  select i.code, b.last_counted_at into v_bad
    from erp.stock_balance b
    join erp.item i on i.item_id = b.item_id
   where b.facility_id = f.facility_id and b.item_id = any (l_item)
     and (b.last_counted_at >= v_at
          or (v_at < date_trunc('minute', b.last_counted_at) + interval '1 minute'
              and exists (select 1 from erp.stock_count_log c
                            join erp.stock_decision kd on kd.decision_id = c.decision_id
                           where c.facility_id = b.facility_id and c.item_id = b.item_id
                             and c.occurred_at = b.last_counted_at and kd.moment_stated)))
   order by i.code collate "C"
   limit 1;
  if found then
    if p_kind = 'reversal' then
      raise exception '% was counted at % since the decision being reversed, and the count already corrected it',
        v_bad.code, erp.stock_moment(v_bad.last_counted_at, f.tz_name)
        using errcode = 'restrict_violation', constraint = 'stock_reversal_counted_since',
              hint = 'Count it again, or record an adjustment, to change it now.';
    elsif v_bad.last_counted_at <= v_at then
      raise exception '% was counted at %, to the minute: say whether this was before or after the count',
        v_bad.code, erp.stock_moment(v_bad.last_counted_at, f.tz_name)
        using errcode = 'restrict_violation', constraint = 'stock_backdated_before_count',
              hint = 'If it happened before the count, the count already includes it. If after, state a later moment.';
    else
      raise exception '% was counted at %, after %: nothing is recorded before an item''s last count (D3)',
        v_bad.code, erp.stock_moment(v_bad.last_counted_at, f.tz_name), erp.stock_moment(v_at, f.tz_name)
        using errcode = 'restrict_violation', constraint = 'stock_backdated_before_count',
              hint = 'The count already includes what happened before it. State a later moment, or count again.';
    end if;
  end if;

  if p_kind = 'count' then
    select i.code, e.decision_id, e.occurred_at into v_bad
      from erp.stock_ledger e
      join erp.item i on i.item_id = e.item_id
     where e.facility_id = f.facility_id and e.item_id = any (l_item) and e.kind <> 'count'
       and (e.occurred_at = v_at
            or (p_occurred_at is not null
                and e.occurred_at >= date_trunc('minute', v_at)
                and e.occurred_at < date_trunc('minute', v_at) + interval '1 minute'))
     order by i.code collate "C"
     limit 1;
    if found then
      raise exception 'a movement of % is recorded at % (decision %), in the minute counted: say whether the count was before or after it',
        v_bad.code, erp.stock_moment(v_bad.occurred_at, f.tz_name), v_bad.decision_id
        using errcode = 'restrict_violation', constraint = 'stock_count_moment_taken',
              hint = 'If you counted before it, state the count a minute earlier; if after, a minute later.';
    end if;

    select array_agg(k.item_id order by k.item_id),
           array_agg(k.counted - (k.on_hand - k.later) order by k.item_id),
           array_agg(k.on_hand order by k.item_id),
           max(greatest(k.counted, abs(k.counted - (k.on_hand - k.later))))
      into c_item, c_variance, c_on_hand, v_base
      from (select c.item_id, c.counted, coalesce(b.on_hand, 0) as on_hand,
                   coalesce((select sum(case e.direction when 'in' then e.base_quantity else -e.base_quantity end)
                               from erp.stock_ledger e
                              where e.facility_id = f.facility_id and e.item_id = c.item_id and e.occurred_at > v_at), 0) as later
              from (select x.item_id, sum(x.base) as counted
                      from unnest(l_item, l_base) as x(item_id, base) group by x.item_id) c
              left join erp.stock_balance b on b.facility_id = f.facility_id and b.item_id = c.item_id) k;
    if v_base >= 1e12 then
      raise exception 'what was found of one item, or its difference from the book, is more than any store holds'
        using errcode = 'check_violation', constraint = 'stock_quantity_is_valid';
    end if;
  else
    select i.code, i.base_unit_key, coalesce(b.on_hand, 0) as on_hand, d.delta into v_bad
      from (select x.item_id, sum(case x.dir when 'in' then x.base else -x.base end) as delta
              from unnest(l_item, l_dir, l_base) as x(item_id, dir, base) group by x.item_id) d
      join erp.item i on i.item_id = d.item_id
      left join erp.stock_balance b on b.facility_id = f.facility_id and b.item_id = d.item_id
     where d.delta < 0 and coalesce(b.on_hand, 0) + d.delta < 0
     order by i.code collate "C"
     limit 1;
    if found then
      if p_override_reason is null then
        raise exception '% has % % on hand; this takes out %, which would leave %',
          v_bad.code, trim_scale(v_bad.on_hand), v_bad.base_unit_key, trim_scale(-v_bad.delta), trim_scale(v_bad.on_hand + v_bad.delta)
          using errcode = 'restrict_violation', constraint = 'stock_would_go_negative',
                hint = 'Look for a receipt not yet recorded, or a miscount. A person allowed to override may record it with a reason; it then shows negative until a count.';
      end if;
      perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'approve', f.facility_id);
      v_override := p_override_reason;
    end if;
  end if;

  insert into erp.stock_decision (
    decision_id, kind, facility_id, occurred_at, moment_stated, business_date, reverses_decision_id, override_reason,
    reason, actor_id, decided_at
  ) values (
    p_decision_id, p_kind, f.facility_id, v_at, p_kind <> 'reversal' and p_occurred_at is not null, v_date, p_reverses,
    v_override, p_reason, p_actor_id, p_decided_at
  );

  if p_kind = 'count' then
    insert into erp.stock_count_log (
      decision_id, line_no, kind, facility_id, occurred_at, business_date,
      item_id, item_unit_id, unit_key, factor, quantity, base_quantity
    )
    select p_decision_id, x.n, 'count', f.facility_id, v_at, v_date, x.item_id, x.unit, x.key, x.factor, x.qty, x.base
      from unnest(l_item, l_unit, l_key, l_factor, l_qty, l_base)
           with ordinality as x(item_id, unit, key, factor, qty, base, n);

    insert into erp.stock_ledger (
      decision_id, line_no, kind, facility_id, occurred_at, business_date,
      item_id, item_unit_id, unit_key, factor, direction, quantity, base_quantity
    )
    select p_decision_id, row_number() over (order by i.code collate "C"), 'count', f.facility_id, v_at, v_date,
           v.item_id, bu.item_unit_id, bu.unit_key, bu.factor,
           case when v.variance > 0 then 'in' else 'out' end, trim_scale(abs(v.variance)), trim_scale(abs(v.variance))
      from unnest(c_item, c_variance) as v(item_id, variance)
      join erp.item i on i.item_id = v.item_id
      join erp.item_unit bu on bu.item_id = i.item_id and bu.unit_key = i.base_unit_key and bu.factor = 1 and bu.status = 'active'
     where v.variance <> 0;

    -- LOTS: before the balance moves, so the allocation reads the balance before it.
    perform erp.allocate_stock_lots(p_decision_id, null);

    insert into erp.stock_balance (facility_id, item_id, on_hand, last_counted_at, as_of_decision_id)
    select f.facility_id, v.item_id, trim_scale(v.on_hand + v.variance), v_at, p_decision_id
      from unnest(c_item, c_variance, c_on_hand) as v(item_id, variance, on_hand)
     order by v.item_id
    on conflict (facility_id, item_id) do update
      set on_hand = excluded.on_hand,
          last_counted_at = excluded.last_counted_at,
          as_of_decision_id = excluded.as_of_decision_id,
          updated_at = now();
  else
    insert into erp.stock_ledger (
      decision_id, line_no, kind, facility_id, occurred_at, business_date,
      item_id, item_unit_id, unit_key, factor, direction, quantity, base_quantity, reverses_entry_id
    )
    select p_decision_id, x.n, p_kind, f.facility_id, v_at, v_date,
           x.item_id, x.unit, x.key, x.factor, x.dir, x.qty, x.base, x.rev
      from unnest(l_item, l_unit, l_key, l_factor, l_dir, l_qty, l_base, l_rev)
           with ordinality as x(item_id, unit, key, factor, dir, qty, base, rev, n);

    -- LOTS: before the balance moves, so the allocation reads the balance before it.
    perform erp.allocate_stock_lots(p_decision_id, p_lines);

    insert into erp.stock_balance (facility_id, item_id, on_hand, as_of_decision_id)
    select f.facility_id, d.item_id, trim_scale(d.delta), p_decision_id
      from (select x.item_id, sum(case x.dir when 'in' then x.base else -x.base end) as delta
              from unnest(l_item, l_dir, l_base) as x(item_id, dir, base) group by x.item_id) d
     order by d.item_id
    on conflict (facility_id, item_id) do update
      set on_hand = trim_scale(erp.stock_balance.on_hand + excluded.on_hand),
          as_of_decision_id = excluded.as_of_decision_id,
          updated_at = now();
  end if;
end;
$$;


-- ---------------------------------------------------------------------------
-- What each receipt line may still send back
-- ---------------------------------------------------------------------------

-- Per line of a receipt: what came in, what returns not reversed have sent back, and what is
-- left to send, in the receipt line's pack; and the price it was bought at, before VAT.
create or replace function erp.receipt_returnable(p_receipt_decision_id uuid)
returns table (receipt_line_no integer, item_unit_id uuid, item_id uuid, unit_key text, factor numeric,
               received numeric, returned numeric, returnable numeric, price_minor bigint)
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select rl.line_no, rl.item_unit_id, ol.item_id, ol.unit_key, ol.factor, rl.quantity,
         coalesce(x.returned, 0), rl.quantity - coalesce(x.returned, 0), ol.price_minor
    from erp.purchase_receipt_line rl
    join erp.purchase_order_line ol on ol.purchase_order_id = rl.purchase_order_id and ol.line_no = rl.order_line_no
    left join lateral (
      select sum(s.quantity) as returned
        from erp.supplier_return_line s
       where s.receipt_decision_id = rl.decision_id and s.receipt_line_no = rl.line_no
         and not exists (select 1 from erp.stock_decision v where v.reverses_decision_id = s.decision_id)
    ) x on true
   where rl.decision_id = p_receipt_decision_id
$$;

-- ---------------------------------------------------------------------------
-- The route
-- ---------------------------------------------------------------------------

-- Goods sent back to their supplier against the receipt they came in on: 1 to 500 lines of
-- {receipt_line_no, quantity} in the receipt line's pack, each no more than that line still has
-- to send back. A receipt reversed, or at another facility, is refused.
create or replace function erp.return_to_supplier(
  p_decision_id         uuid,
  p_facility_id         uuid,
  p_receipt_decision_id uuid,
  p_lines               jsonb,
  p_reason              text,
  p_override_reason     text,
  p_actor_id            uuid,
  p_decided_at          timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  rc       erp.purchase_receipt;
  v_line   jsonb;
  v_no     integer := 0;
  v_rl     integer;
  v_qty    numeric;
  v_seen   integer[] := '{}';
  v_stock  jsonb := '[]';
  v_left   record;
begin
  perform erp.assert_permitted(p_actor_id, 'procurement.purchase_orders', 'write', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'write', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'procurement.purchase_orders', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'procurement.suppliers', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  -- One return of a receipt at a time, so two cannot together send back more than came in.
  perform pg_advisory_xact_lock(hashtextextended('erp.supplier_return:' || coalesce(p_receipt_decision_id::text, ''), 0));
  select * into rc from erp.purchase_receipt r where r.decision_id = p_receipt_decision_id and r.facility_id = p_facility_id;
  if not found then
    raise exception 'no receipt % here', p_receipt_decision_id
      using errcode = 'no_data_found', constraint = 'purchase_receipt_exists';
  end if;
  if exists (select 1 from erp.stock_decision v where v.reverses_decision_id = rc.decision_id) then
    raise exception 'that receipt was reversed: nothing of it is here to send back'
      using errcode = 'restrict_violation', constraint = 'supplier_return_of_a_reversed_receipt';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0
     or jsonb_array_length(p_lines) > 500 then
    raise exception 'a return has 1 to 500 lines'
      using errcode = 'check_violation', constraint = 'stock_lines_are_stated';
  end if;
  for v_line in select x.value from jsonb_array_elements(p_lines) x loop
    v_no := v_no + 1;
    if jsonb_typeof(v_line) <> 'object' or jsonb_typeof(v_line -> 'receipt_line_no') <> 'number'
       or (v_line ->> 'receipt_line_no') !~ '^[1-9][0-9]{0,4}$' then
      raise exception 'line %: a line names the receipt line it sends back, by its number', v_no
        using errcode = 'check_violation', constraint = 'stock_lines_are_stated';
    end if;
    v_rl := (v_line ->> 'receipt_line_no')::integer;
    if v_rl = any (v_seen) then
      raise exception 'line %: receipt line % is already on line %', v_no, v_rl, array_position(v_seen, v_rl)
        using errcode = 'check_violation', constraint = 'stock_line_repeats';
    end if;
    v_seen := array_append(v_seen, v_rl);
    if coalesce(jsonb_typeof(v_line -> 'quantity'), '') <> 'string'
       or (v_line ->> 'quantity') !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$' or (v_line ->> 'quantity')::numeric = 0 then
      raise exception 'line %: a quantity is more than nothing, with up to twelve digits and six decimal places', v_no
        using errcode = 'check_violation', constraint = 'stock_quantity_is_valid';
    end if;
    v_qty := trim_scale((v_line ->> 'quantity')::numeric);
    select * into v_left from erp.receipt_returnable(rc.decision_id) x where x.receipt_line_no = v_rl;
    if not found then
      raise exception 'line %: the receipt has no line %', v_no, v_rl
        using errcode = 'no_data_found', constraint = 'purchase_receipt_line_exists';
    end if;
    if v_qty > v_left.returnable then
      raise exception 'line %: % % is more than receipt line % has left to send back (%)', v_no, v_qty, v_left.unit_key, v_rl,
        trim_scale(v_left.returnable)
        using errcode = 'check_violation', constraint = 'supplier_return_within_receipt',
              hint = 'A return sends back no more than its receipt brought in, less what was already sent back.';
    end if;
    v_stock := v_stock || jsonb_build_array(jsonb_build_object('item_unit_id', v_left.item_unit_id, 'quantity', v_qty::text));
  end loop;

  perform erp.post_stock(p_decision_id, 'supplier_return', p_facility_id, null, v_stock, null,
                         p_reason, p_override_reason, p_actor_id, p_decided_at);

  insert into erp.supplier_return (decision_id, facility_id, receipt_decision_id, purchase_order_id, supplier_id)
  select p_decision_id, p_facility_id, rc.decision_id, rc.purchase_order_id, o.supplier_id
    from erp.purchase_order o where o.purchase_order_id = rc.purchase_order_id;
  insert into erp.supplier_return_line (decision_id, line_no, receipt_decision_id, receipt_line_no, item_unit_id, quantity)
  select p_decision_id, x.ordinality::integer, rc.decision_id, (x.value ->> 'receipt_line_no')::integer,
         e.item_unit_id, e.quantity
    from jsonb_array_elements(p_lines) with ordinality x
    join erp.stock_ledger e on e.decision_id = p_decision_id and e.line_no = x.ordinality;
end;
$$;

comment on function erp.return_to_supplier(uuid, uuid, uuid, jsonb, text, text, uuid, timestamptz) is
  'Goods sent back to their supplier against the receipt they came in on, never more than it brought in less what was already sent back (ADR-0052).';

-- A receipt is reversed only while nothing of it has been sent back: 0023's route, word for
-- word, with the return lock and that check added after the order's lock. Reversed with a return
-- standing, the receipt would take back out goods already gone, and the return would name a
-- receipt that no longer brought anything in. The return is reversed first, from the stock route.
create or replace function erp.reverse_purchase_receipt(
  p_decision_id         uuid,
  p_facility_id         uuid,
  p_receipt_decision_id uuid,
  p_reason              text,
  p_override_reason     text,
  p_actor_id            uuid,
  p_decided_at          timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  r erp.purchase_receipt;
begin
  perform erp.assert_permitted(p_actor_id, 'procurement.purchase_orders', 'write', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'procurement.purchase_orders', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'procurement.suppliers', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'write', p_facility_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  perform erp.assert_stock_facility_named(p_facility_id);

  select * into r from erp.purchase_receipt x where x.decision_id = p_receipt_decision_id and x.facility_id = p_facility_id;
  if not found then
    raise exception 'no receipt %', p_receipt_decision_id
      using errcode = 'no_data_found', constraint = 'purchase_receipt_exists';
  end if;
  -- The order first, as a receipt takes it, then the receipt's return lock, then the seam's.
  perform erp.lock_purchase_order(r.purchase_order_id, p_facility_id);
  perform pg_advisory_xact_lock(hashtextextended('erp.supplier_return:' || r.decision_id::text, 0));
  if exists (select 1 from erp.supplier_return s
              where s.receipt_decision_id = r.decision_id
                and not exists (select 1 from erp.stock_decision v where v.reverses_decision_id = s.decision_id)) then
    raise exception 'part of that receipt was sent back to its supplier: reverse the return first'
      using errcode = 'restrict_violation', constraint = 'purchase_receipt_has_supplier_returns';
  end if;
  perform erp.post_stock(p_decision_id, 'reversal', p_facility_id, null, null, r.decision_id,
                         p_reason, p_override_reason, p_actor_id, p_decided_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- Reads
-- ---------------------------------------------------------------------------

-- A receipt's lines with what each may still send back: the form's figures.
create or replace function erp.supplier_returnable(p_actor_id uuid, p_facility_id uuid, p_receipt_decision_id uuid)
returns table (receipt_line_no integer, item_unit_id uuid, item_id uuid, code text, name_en text, name_ar text,
               unit_key text, factor text, received text, returned text, returnable text, price_minor bigint, reversed boolean)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'procurement.purchase_orders', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'procurement.suppliers', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  if not exists (select 1 from erp.purchase_receipt r where r.decision_id = p_receipt_decision_id and r.facility_id = p_facility_id) then
    raise exception 'no receipt % here', p_receipt_decision_id
      using errcode = 'no_data_found', constraint = 'purchase_receipt_exists';
  end if;
  return query
  select x.receipt_line_no, x.item_unit_id, x.item_id, i.code::text, i.name_en, i.name_ar, x.unit_key,
         trim_scale(x.factor)::text, trim_scale(x.received)::text, trim_scale(x.returned)::text,
         trim_scale(x.returnable)::text, x.price_minor,
         exists (select 1 from erp.stock_decision v where v.reverses_decision_id = p_receipt_decision_id)
    from erp.receipt_returnable(p_receipt_decision_id) x
    join erp.item i on i.item_id = x.item_id
   order by x.receipt_line_no;
end;
$$;

-- Every return made at a warehouse or factory in a period, newest first, with its lines and what
-- the supplier owes back at the price bought, before VAT. 1 to 366 days.
create or replace function erp.supplier_returns(p_actor_id uuid, p_facility_id uuid, p_from date, p_to date)
returns table (decision_id uuid, business_date date, occurred_at timestamptz, purchase_order_id uuid, order_number text,
               receipt_decision_id uuid, supplier_id uuid, supplier_code text, supplier_name_en text, supplier_name_ar text,
               reason text, actor_id uuid, reversed boolean, credit_minor bigint, lines jsonb)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'procurement.purchase_orders', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'procurement.suppliers', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > 366 then
    raise exception 'a period is 1 to 366 days, from its first day up to the day after its last'
      using errcode = 'invalid_parameter_value', constraint = 'supplier_return_period';
  end if;
  return query
  select r.decision_id, d.business_date, d.occurred_at, r.purchase_order_id, o.number, r.receipt_decision_id,
         r.supplier_id, s.code::text, s.name_en, s.name_ar, d.reason, d.actor_id,
         exists (select 1 from erp.stock_decision v where v.reverses_decision_id = r.decision_id),
         (select coalesce(sum(round(l.quantity * ol.price_minor)), 0)::bigint
            from erp.supplier_return_line l
            join erp.purchase_receipt_line rl on rl.decision_id = l.receipt_decision_id and rl.line_no = l.receipt_line_no
            join erp.purchase_order_line ol on ol.purchase_order_id = rl.purchase_order_id and ol.line_no = rl.order_line_no
           where l.decision_id = r.decision_id),
         (select jsonb_agg(jsonb_build_object('line_no', l.line_no, 'receipt_line_no', l.receipt_line_no,
                                              'item_unit_id', l.item_unit_id, 'code', i.code, 'name_en', i.name_en,
                                              'name_ar', i.name_ar, 'unit_key', e.unit_key,
                                              'quantity', trim_scale(l.quantity)::text) order by l.line_no)
            from erp.supplier_return_line l
            join erp.stock_ledger e on e.decision_id = l.decision_id and e.line_no = l.line_no
            join erp.item i on i.item_id = e.item_id
           where l.decision_id = r.decision_id)
    from erp.supplier_return r
    join erp.stock_decision d on d.decision_id = r.decision_id
    join erp.purchase_order o on o.purchase_order_id = r.purchase_order_id
    join erp.supplier s on s.supplier_id = r.supplier_id
   where r.facility_id = p_facility_id and d.business_date >= p_from and d.business_date < p_to
   order by d.seq desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

grant execute on function
  erp.return_to_supplier(uuid, uuid, uuid, jsonb, text, text, uuid, timestamptz),
  erp.supplier_returnable(uuid, uuid, uuid),
  erp.supplier_returns(uuid, uuid, date, date)
to erp_app;

-- erp_read keeps 0002's default SELECT on the two tables, for reporting; erp_app gets none.
-- Policies mirror grants and never widen them (0008's rule): erp_app has no grant here.
do $$
declare
  t text;
begin
  foreach t in array array['supplier_return', 'supplier_return_line'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;
