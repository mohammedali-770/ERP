-- 0311 · Stock may go below zero, with a warning
--
-- Requirements: INV-006 · INV-007
-- ADR-0311 (proposed) · ADR-0029 (D1) · ADR-0030 (N2) · the Spicy Meal merge plan, Phase E · owner answer Q4
--
-- The Spicy Meal ERP lets a movement take stock below zero and warns, where ours refused it
-- unless someone allowed to override stated why (ADR-0029, D1). The owner chose his rules where
-- the two systems differ (Q4, 2026-12-17).
--
-- WHAT CHANGES
--   erp.post_stock()            no longer refuses `stock_would_go_negative`. A movement that takes
--                               an item below zero with no override reason is recorded under one
--                               fixed reason, erp.stock_below_zero_warning(), asking no approval.
--                               A reason stated is still an override, asked as before.
--   erp.notify_stock_below_zero()  tells the actor too when the fixed reason stands: the warning
--                               reaches whoever did it, as well as everyone else who reads that
--                               facility's stock and items (0030's N2 otherwise unchanged).
-- WHAT DOES NOT
--   Every decision below zero still carries an override reason, so D1 ("none went below zero
--   without an override") and db:check's `stock-balances-match-their-ledger` hold as written: the
--   reason now says it was a warning. Lots, counts (D3) and expiry rules (L3) are untouched.
--
-- THE SEAM IS WIDENED, NOT FORKED (I-10). erp.post_stock() is copied whole from 0076; the change
-- is marked BELOW ZERO WITH A WARNING. erp.notify_stock_below_zero() is copied from 0021's.

-- The fixed reason a warned movement below zero is recorded under.
create or replace function erp.stock_below_zero_warning()
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select 'Below zero, recorded with a warning (ADR-0311)'::text
$$;

-- ---------------------------------------------------------------------------
-- The seam, widened (0076's, copied whole)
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
  v_exact    boolean := false;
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
  v_closing  time;
begin
  perform erp.assert_stock_decision_is_new(p_decision_id);

  perform erp.assert_stock_facility_named(p_facility_id);
  f := erp.assert_facility_open(p_facility_id);
  -- BRANCH (0070): admitted, for the kinds a branch makes, under a capability of its own.
  if f.facility_type = 'branch' then
    -- TRANSFER (0073): what the receiver did not get goes back to the sender, posted there by
    -- the receiver's route, which asked the receiver's right at the receiving branch. Only for
    -- the decision 0073's route marked, and only a transfer back.
    -- DELIVERY (0074): what a branch order brought goes in by the receipt's route, which asked
    -- the branch side's right on branch orders; and comes out again by the supplier's reversal of
    -- that receipt. Only for the decision 0074's routes marked; a reversal so marked is asked
    -- below unless what it reverses is a delivery.
    if not ((p_kind = 'transfer_back'
             and current_setting('erp.branch_transfer_back', true) = p_decision_id::text)
            or (p_kind in ('delivery_in', 'reversal')
                and current_setting('erp.branch_delivery', true) = p_decision_id::text)
            -- TILL SALE (0076): what the tills sold comes off by the import's trigger, which the
            -- import's own right admitted (sales.till_sales, organisation-wide).
            or (p_kind = 'till_sale'
                and current_setting('erp.till_sale', true) = p_decision_id::text)) then
      perform erp.assert_permitted(p_actor_id, 'inventory.branch_stock', 'write', f.facility_id);
    end if;
    -- TRANSFER (0073): a branch also sends to, receives from and takes back from another branch.
    -- DELIVERY (0074): and takes in what a branch order brought.
    -- TILL SALE (0076): and gives up what its tills sold.
    if p_kind is not null and p_kind not in ('count', 'adjustment', 'waste', 'damage', 'expiry', 'reversal',
                                             'transfer_out', 'transfer_in', 'transfer_back', 'delivery_in',
                                             'till_sale') then
      raise exception 'a branch records counts, adjustments and write-offs: a % is a warehouse''s or a factory''s', p_kind
        using errcode = 'restrict_violation', constraint = 'stock_kind_not_at_branch';
    end if;
  elsif f.facility_type not in ('warehouse', 'factory') then
    raise exception 'facility % is an %, and holds no stock', f.code, f.facility_type
      using errcode = 'restrict_violation', constraint = 'stock_facility_holds_no_stock';
  elsif p_kind in ('transfer_out', 'transfer_in', 'transfer_back') then
    raise exception 'a transfer is between two branches: a % moves stock by a branch order', f.facility_type
      using errcode = 'restrict_violation', constraint = 'branch_transfer_is_between_branches';
  end if;

  -- PRODUCTION: one kind.
  -- SUPPLIER RETURN (0042): one kind more, outward, posted only by erp.return_to_supplier().
  -- TRANSFER (0073): three kinds more, posted only by 0073's routes.
  -- DELIVERY (0074): one kind more, posted only by erp.receive_branch_order().
  -- TILL SALE (0076): one kind more, posted only by the till sales import's trigger.
  if p_kind is null or p_kind not in ('count', 'adjustment', 'waste', 'damage', 'expiry', 'reversal', 'receipt',
                                      'dispatch', 'return', 'production', 'supplier_return',
                                      'transfer_out', 'transfer_in', 'transfer_back', 'delivery_in', 'till_sale') then
    raise exception 'a stock decision is a count, an adjustment, a waste, a damage, an expiry, a receipt, a dispatch, a return, a production, a return to a supplier, a transfer, a delivery or a reversal'
      using errcode = 'check_violation', constraint = 'stock_decision_kind_is_known';
  end if;
  if p_kind = 'delivery_in' and (f.facility_type <> 'branch'
                                 or current_setting('erp.branch_delivery', true) is distinct from p_decision_id::text) then
    raise exception 'what a branch order brought goes into the branch''s stock when the branch records its receipt'
      using errcode = 'restrict_violation', constraint = 'branch_delivery_through_its_order';
  end if;
  if p_kind = 'till_sale' and (f.facility_type <> 'branch'
                               or current_setting('erp.till_sale', true) is distinct from p_decision_id::text) then
    raise exception 'what the tills sold comes off a branch''s stock when its sales are imported'
      using errcode = 'restrict_violation', constraint = 'till_sale_through_its_import';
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
    -- DELIVERY (0074): a delivery is reversible, through its branch order's receipt.
    if t.kind not in ('adjustment', 'waste', 'damage', 'expiry', 'receipt', 'dispatch', 'return', 'production', 'supplier_return',
                      'delivery_in') then
      raise exception 'a % is not reversed', t.kind
        using errcode = 'restrict_violation', constraint = 'stock_decision_is_not_reversible',
              hint = case t.kind when 'count' then 'A count is corrected by counting again.'
                                 else 'A reversal is final. Record an adjustment instead.' end;
    end if;
    -- DELIVERY (0074): the marker that let a reversal past the branch's right covers a delivery's
    -- reversal alone.
    if f.facility_type = 'branch' and t.kind <> 'delivery_in'
       and current_setting('erp.branch_delivery', true) = p_decision_id::text then
      perform erp.assert_permitted(p_actor_id, 'inventory.branch_stock', 'write', f.facility_id);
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
      -- TILL SALE (0076): out for what was sold, in where a file imported again sold less.
      if p_kind in ('adjustment', 'production', 'till_sale') then
        if v_dir is null or v_dir not in ('in', 'out') then
          raise exception 'line %: % line is in or out', v_no, case p_kind when 'adjustment' then 'an adjustment'
                                                                          when 'till_sale' then 'a till sale' else 'a production' end
            using errcode = 'check_violation', constraint = 'stock_direction_is_known';
        end if;
      elsif p_kind = 'count' then
        if v_dir is not null then
          raise exception 'line %: a count line is what was found, and has no direction', v_no
            using errcode = 'check_violation', constraint = 'stock_direction_is_known';
        end if;
      elsif p_kind in ('receipt', 'return', 'transfer_in', 'transfer_back', 'delivery_in') then
        -- RECEIPT, BRANCH ORDER's return, and TRANSFER's receipt and what comes back: inward, always.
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
      if v_line ? 'returns_from' and p_kind not in ('return', 'transfer_back') then
        raise exception 'line %: only a return names the dispatch it comes back from', v_no
          using errcode = 'check_violation', constraint = 'stock_line_lot_not_for_kind';
      end if;
      -- TRANSFER: a receipt names the sending its stock left by, for the expiry it carries.
      -- DELIVERY: and a delivery names the dispatch it came by.
      if v_line ? 'transferred_from' and p_kind not in ('transfer_in', 'delivery_in') then
        raise exception 'line %: only a transfer or a delivery received names the sending it came by', v_no
          using errcode = 'check_violation', constraint = 'stock_line_lot_not_for_kind';
      end if;
      if v_line ? 'transferred_from'
         and coalesce(v_line ->> 'transferred_from', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
        raise exception 'line %: a transfer received names its sending by its id', v_no
          using errcode = 'check_violation', constraint = 'stock_lines_are_stated';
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

  -- BRANCH: the closing time's own key, shared, so a change in flight dates this before or
  -- after it, never between; taken before "now" is read.
  if f.facility_type = 'branch' then
    perform pg_advisory_xact_lock_shared(hashtextextended('erp.branch_closing:' || f.facility_id::text, 0));
  end if;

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
  if f.facility_type = 'branch' then
    -- BRANCH: Q-06, by the closing time in force at the moment, never today's.
    v_closing := erp.branch_closing_at(f.facility_id, v_at);
    if v_closing is null then
      raise exception 'branch % had no closing time at %, so the moment has no business day', f.code, erp.stock_moment(v_at, f.tz_name)
        using errcode = 'restrict_violation', constraint = 'branch_closing_time_unset',
              hint = 'A branch''s business day ends at its closing time. Set it first; nothing is dated before it was set.';
    end if;
    v_date := erp.branch_day_for(v_at, f.tz_name, v_closing);
    -- CLOSING COUNT (0071): a moment the route chose, the branch's last closing moment, is an
    -- instant, not a minute someone typed. Only for the decision 0071's route marked, only a
    -- count, and only at exactly that moment, so a marker set by anyone else changes nothing.
    v_exact := p_kind = 'count' and p_occurred_at is not null
               and current_setting('erp.closing_count_decision', true) = p_decision_id::text
               and exists (select 1 from erp.branch_last_closed(f.facility_id, v_clock) l where l.closes_at = p_occurred_at);
  else
    v_date := (v_at at time zone f.tz_name)::date;
  end if;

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
            or (p_occurred_at is not null and not v_exact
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
      -- BELOW ZERO WITH A WARNING (0311, owner answer Q4): the Spicy Meal ERP lets stock go below
      -- zero and warns, with no override. With no reason stated the movement is recorded under
      -- 0311's fixed reason, asking no approval; the bell tells the actor too (below). A reason
      -- stated is still an override, asked of whoever approves stock there, as before.
      if p_override_reason is null then
        v_override := erp.stock_below_zero_warning();
      else
        -- BRANCH: the override is asked on branch stock's own right there.
        -- TILL SALE (0076): except for what the tills sold, which comes off even below zero (W3-F).
        if not (p_kind = 'till_sale' and current_setting('erp.till_sale', true) = p_decision_id::text) then
          perform erp.assert_permitted(p_actor_id, erp.stock_right_at(f.facility_id), 'approve', f.facility_id);
        end if;
        v_override := p_override_reason;
      end if;
    end if;
  end if;

  insert into erp.stock_decision (
    decision_id, kind, facility_id, occurred_at, moment_stated, business_date, reverses_decision_id, override_reason,
    reason, actor_id, decided_at
  ) values (
    p_decision_id, p_kind, f.facility_id, v_at, p_kind <> 'reversal' and p_occurred_at is not null and not v_exact, v_date, p_reverses,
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
-- The bell: the warning reaches its actor too (0021's, copied)
-- ---------------------------------------------------------------------------

create or replace function erp.notify_stock_below_zero()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_decision_ids uuid[];
  v_decision     erp.stock_decision;
  v_items        jsonb;
begin
  if tg_op = 'INSERT' then
    select array_agg(distinct n.as_of_decision_id) into v_decision_ids
      from new_rows n where n.on_hand < 0;
  else
    select array_agg(distinct n.as_of_decision_id) into v_decision_ids
      from new_rows n
      join old_rows o on o.facility_id = n.facility_id and o.item_id = n.item_id
     where n.on_hand < 0 and n.as_of_decision_id is distinct from o.as_of_decision_id;
  end if;
  if v_decision_ids is null then
    return null;
  end if;

  for v_decision in
    select d.* from erp.stock_decision d
     where d.decision_id = any (v_decision_ids)
       and d.override_reason is not null
       and not exists (select 1 from erp.notification x
                        where x.stock_decision_id = d.decision_id and x.kind = 'stock_below_zero')
     order by d.decision_id
  loop
    select jsonb_agg(jsonb_build_object('item_id', b.item_id, 'on_hand', trim_scale(b.on_hand)::text)
                     order by i.code collate "C")
      into v_items
      from (select distinct e.item_id from erp.stock_ledger e
             where e.decision_id = v_decision.decision_id and e.direction = 'out') x
      join erp.stock_balance b on b.facility_id = v_decision.facility_id and b.item_id = x.item_id
      join erp.item i on i.item_id = b.item_id
     where b.as_of_decision_id = v_decision.decision_id
       and b.on_hand < 0;
    continue when v_items is null;

    insert into erp.notification (kind, recipient_id, facility_id, stock_decision_id, data)
    select 'stock_below_zero', p.person_id, v_decision.facility_id, v_decision.decision_id,
           jsonb_build_object('items', v_items)
      from erp.person p
     where p.status = 'active'
       -- 0311: below zero with a warning tells its actor too; that is the warning.
       and (p.person_id <> v_decision.actor_id or v_decision.override_reason = erp.stock_below_zero_warning())
       and erp.notification_is_open_to(p.person_id, 'stock_below_zero', v_decision.facility_id)
    on conflict on constraint notification_once_per_person do nothing;
  end loop;
  return null;
end;
$$;

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;
