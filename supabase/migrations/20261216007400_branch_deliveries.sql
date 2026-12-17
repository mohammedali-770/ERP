-- 0074 · Branch stock, step 3a — what a branch order brought goes into the branch's stock
--
-- Requirements: INV-003 · INV-006 · INV-007 · INV-009 · IAM-006 · CAP-P04
-- ADR-0080 (proposed), its step 3a addendum · ADR-0034 B1–B3 · ADR-0037 §4 · Q-06
--
-- Wave 3 of docs/program/feature-gap-plan.md. Usage between two counts (gap 74) is the opening
-- count plus what came in less what went out less the closing count; until now a branch order's
-- receipt moved only its supplier's stock (0026: out on dispatch, the shortage back on receipt),
-- so a branch's deliveries were in nobody's book and its usage would read too low. Now, when the
-- branch records a receipt, WHAT ARRIVED USABLE GOES INTO THE BRANCH'S STOCK: each line sent,
-- less what was short and what was damaged. Damage stays the sender's loss (0026), in nobody's
-- stock. A branch with no closing time holds no stock (ADR-0080), so its receipt moves only the
-- supplier's, as before.
--
-- ONE STOCK KIND MORE, delivery_in: at a branch, in, posted only by erp.receive_branch_order(),
-- under an id worked out from the receipt's (erp.branch_delivery_id()), so a retry names the
-- same one and db:check binds the two without a table. Its lot carries the earliest expiry the
-- dispatch took of the item, as a transfer received does (0073). It is reversed only with its
-- receipt: the supplier's reversal of the receipt takes it back out of the branch, at its own
-- moment. Where the branch has counted the item since or used it, the seam refuses by its own
-- words and the receipt stands; the branch corrects its stock by counting.
--
-- THE SEAM IS WIDENED, NOT FORKED (I-10). erp.post_stock() and erp.allocate_stock_lots() are
-- copied whole from 0073, erp.receive_branch_order() from 0029, erp.reverse_branch_order_receipt()
-- from 0026 and erp.reverse_stock_decision() from 0070, each change marked DELIVERY. The routes
-- post at the branch where the actor may hold no branch-stock right: the branch side of a
-- receipt was asked its right on branch orders, the supplier side of a reversal its own; the
-- seam skips the branch's right for the one decision the route marks (as 0073 marks what comes
-- back to a sender). Both facilities' stock keys are taken in one call before the first posting.
--
-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

alter table erp.stock_decision drop constraint stock_decision_kind_is_known;
alter table erp.stock_decision add constraint stock_decision_kind_is_known
  check (kind in ('count', 'adjustment', 'waste', 'damage', 'expiry', 'reversal', 'receipt', 'dispatch', 'return',
                  'production', 'supplier_return', 'transfer_out', 'transfer_in', 'transfer_back', 'delivery_in'));
alter table erp.stock_ledger add constraint stock_ledger_delivery_direction
  check (kind <> 'delivery_in' or direction = 'in');

-- The id of what a receipt put into the branch's stock, or of what its reversal took out:
-- worked out from the branch order decision's own, so a retry names the same one.
create or replace function erp.branch_delivery_id(p_decision_id uuid)
returns uuid
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select md5('erp.branch_delivery:' || p_decision_id::text)::uuid;
$$;

-- ---------------------------------------------------------------------------
-- The seam (0073's) and the lots (0073's), widened for the one kind
-- ---------------------------------------------------------------------------

-- 0073's, with each change marked DELIVERY (and 0073's own marked TRANSFER).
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
                and current_setting('erp.branch_delivery', true) = p_decision_id::text)) then
      perform erp.assert_permitted(p_actor_id, 'inventory.branch_stock', 'write', f.facility_id);
    end if;
    -- TRANSFER (0073): a branch also sends to, receives from and takes back from another branch.
    -- DELIVERY (0074): and takes in what a branch order brought.
    if p_kind is not null and p_kind not in ('count', 'adjustment', 'waste', 'damage', 'expiry', 'reversal',
                                             'transfer_out', 'transfer_in', 'transfer_back', 'delivery_in') then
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
  if p_kind is null or p_kind not in ('count', 'adjustment', 'waste', 'damage', 'expiry', 'reversal', 'receipt',
                                      'dispatch', 'return', 'production', 'supplier_return',
                                      'transfer_out', 'transfer_in', 'transfer_back', 'delivery_in') then
    raise exception 'a stock decision is a count, an adjustment, a waste, a damage, an expiry, a receipt, a dispatch, a return, a production, a return to a supplier, a transfer, a delivery or a reversal'
      using errcode = 'check_violation', constraint = 'stock_decision_kind_is_known';
  end if;
  if p_kind = 'delivery_in' and (f.facility_type <> 'branch'
                                 or current_setting('erp.branch_delivery', true) is distinct from p_decision_id::text) then
    raise exception 'what a branch order brought goes into the branch''s stock when the branch records its receipt'
      using errcode = 'restrict_violation', constraint = 'branch_delivery_through_its_order';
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
      if p_override_reason is null then
        raise exception '% has % % on hand; this takes out %, which would leave %',
          v_bad.code, trim_scale(v_bad.on_hand), v_bad.base_unit_key, trim_scale(-v_bad.delta), trim_scale(v_bad.on_hand + v_bad.delta)
          using errcode = 'restrict_violation', constraint = 'stock_would_go_negative',
                hint = 'Look for a receipt not yet recorded, or a miscount. A person allowed to override may record it with a reason; it then shows negative until a count.';
      end if;
      -- BRANCH: the override is asked on branch stock's own right there.
      perform erp.assert_permitted(p_actor_id, erp.stock_right_at(f.facility_id), 'approve', f.facility_id);
      v_override := p_override_reason;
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


-- 0073's, with each change marked DELIVERY (and 0073's own marked TRANSFER).
create or replace function erp.allocate_stock_lots(p_decision_id uuid, p_lines jsonb)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  d      erp.stock_decision;
  e      erp.stock_ledger;
  v_line jsonb;
  v_bal  numeric;
  v_held numeric;
  v_rest numeric;
  v_part numeric;
  v_exp  date;
  v_lot  erp.stock_lot;
  r      record;
begin
  select * into d from erp.stock_decision x where x.decision_id = p_decision_id;
  for e in select x.* from erp.stock_ledger x where x.decision_id = p_decision_id order by x.line_no loop
    v_line := coalesce(case when p_lines is not null then p_lines -> (e.line_no - 1) end, '{}'::jsonb);
    v_bal := coalesce((select b.on_hand from erp.stock_balance b
                        where b.facility_id = e.facility_id and b.item_id = e.item_id), 0)
           + coalesce((select sum(case x.direction when 'in' then x.base_quantity else -x.base_quantity end)
                         from erp.stock_ledger x
                        where x.decision_id = p_decision_id and x.item_id = e.item_id and x.line_no < e.line_no), 0);
    v_held := coalesce((select sum(l.on_hand) from erp.stock_lot l
                         where l.facility_id = e.facility_id and l.item_id = e.item_id), 0);

    if e.direction = 'in' then
      v_exp := null;
      if d.kind = 'receipt' and v_line ? 'expiry_date' then
        v_exp := erp.lot_date(v_line ->> 'expiry_date');
        if v_exp < d.business_date then
          raise exception 'line %: % expired on %, before it arrived on %', e.line_no,
            (select i.code from erp.item i where i.item_id = e.item_id), v_exp, d.business_date
            using errcode = 'restrict_violation', constraint = 'lot_expiry_already_passed',
                  hint = 'Check the date on the label. Stock that arrives expired is refused, not received.';
        end if;
      elsif d.kind = 'production' then
        v_exp := d.business_date + (select x.shelf_life_days from erp.lot_rule x where x.item_id = e.item_id);
      -- DELIVERY (0074): what a branch order brought carries its dispatch's earliest, the same way.
      elsif d.kind in ('transfer_in', 'delivery_in') and v_line ? 'transferred_from' then
        -- TRANSFER (0073): what arrives is what was taken first, first expiry first out, so it
        -- carries the earliest expiry its sending took of the item; none where none was known.
        v_exp := (select min(l.expires_on)
                    from erp.stock_lot_ledger o
                    join erp.stock_lot l on l.lot_id = o.lot_id
                   where o.decision_id = (v_line ->> 'transferred_from')::uuid
                     and o.item_id = e.item_id and o.direction = 'out');
      end if;
      -- A shortfall an override left is filled first: the lots hold only the stock above zero.
      v_rest := e.base_quantity - least(e.base_quantity, greatest(-v_bal, 0));
      -- Back where it came from: a reversal into the lots its target took, a return into the
      -- lots its dispatch took, last taken first, never more than each took and is still out.
      -- What was put back against a take is counted net of what was taken out of that put-back
      -- again, as a reversed return is: the return made again goes back to the same lot.
      -- TRANSFER (0073): what a receiver did not get goes back into the lots its sending took.
      if v_rest > 0 and (d.kind = 'reversal' or (d.kind in ('return', 'transfer_back') and v_line ? 'returns_from')) then
        for r in
          select o.lot_entry_id, o.lot_id,
                 o.base_quantity - coalesce((select sum(a.base_quantity
                                                        - coalesce((select sum(b.base_quantity) from erp.stock_lot_ledger b
                                                                     where b.against_lot_entry_id = a.lot_entry_id), 0))
                                               from erp.stock_lot_ledger a
                                              where a.against_lot_entry_id = o.lot_entry_id), 0) as avail
            from erp.stock_lot_ledger o
           where o.direction = 'out' and o.facility_id = e.facility_id and o.item_id = e.item_id
             and case when d.kind = 'reversal' then o.entry_id = e.reverses_entry_id
                      else o.decision_id = (v_line ->> 'returns_from')::uuid end
           order by o.lot_entry_id desc
        loop
          exit when v_rest = 0;
          v_part := least(v_rest, r.avail);
          continue when v_part <= 0;
          perform erp.move_stock_lot(r.lot_id, e, 'in', v_part, r.lot_entry_id);
          v_rest := v_rest - v_part;
        end loop;
      end if;
      -- What is left begins a lot: a receipt's at its label, a batch's at its shelf life, and
      -- anything else's of unknown expiry.
      if v_rest > 0 then
        perform erp.begin_stock_lot(e, v_exp, v_rest);
      end if;

    else
      -- At most what the lots hold: the rest is the shortfall D1's override allows.
      v_rest := least(e.base_quantity, v_held);
      if v_line ? 'lot_id' then
        select * into v_lot from erp.stock_lot l where l.lot_id = (v_line ->> 'lot_id')::uuid for update;
        if v_lot.on_hand < e.base_quantity then
          raise exception 'line %: lot % holds %, and this takes out %', e.line_no, v_lot.code,
            trim_scale(v_lot.on_hand), trim_scale(e.base_quantity)
            using errcode = 'restrict_violation', constraint = 'stock_lot_holds_less',
                  hint = 'Write off what the lot holds, and the rest from the lot it came from.';
        end if;
        perform erp.move_stock_lot(v_lot.lot_id, e, 'out', e.base_quantity, null);
        v_rest := 0;
      end if;
      -- A reversal of a movement in takes first from the lots that movement put stock into.
      if v_rest > 0 and d.kind = 'reversal' then
        for r in
          select i.lot_entry_id, i.lot_id, least(l.on_hand, i.base_quantity) as avail
            from erp.stock_lot_ledger i
            join erp.stock_lot l on l.lot_id = i.lot_id
           where i.entry_id = e.reverses_entry_id and i.direction = 'in'
           order by i.lot_entry_id desc
        loop
          exit when v_rest = 0;
          v_part := least(v_rest, r.avail);
          continue when v_part <= 0;
          perform erp.move_stock_lot(r.lot_id, e, 'out', v_part, r.lot_entry_id);
          v_rest := v_rest - v_part;
        end loop;
      end if;
      -- L3: what goes to a branch or into a batch is in date on its day; nothing expired is.
      -- TRANSFER (0073): nor to another branch.
      if v_rest > 0 and d.kind in ('dispatch', 'production', 'transfer_out')
         and coalesce((select sum(l.on_hand) from erp.stock_lot l
                        where l.facility_id = e.facility_id and l.item_id = e.item_id
                          and (l.expires_on is null or l.expires_on >= d.business_date)), 0) < v_rest then
        raise exception 'line %: % has % in date on %; % is needed, and the rest has expired', e.line_no,
          (select i.code from erp.item i where i.item_id = e.item_id),
          trim_scale(coalesce((select sum(l.on_hand) from erp.stock_lot l
                                where l.facility_id = e.facility_id and l.item_id = e.item_id
                                  and (l.expires_on is null or l.expires_on >= d.business_date)), 0)),
          d.business_date, trim_scale(v_rest)
          using errcode = 'restrict_violation', constraint = 'stock_lot_only_expired_left',
                hint = 'Write off the expired lots first. Expired stock is never sent to a branch or used in a batch (L3).';
      end if;
      -- First expiry first out: by expiry, unknown last, then the day it began, then its order.
      if v_rest > 0 then
        for r in
          select l.lot_id, l.on_hand
            from erp.stock_lot l
           where l.facility_id = e.facility_id and l.item_id = e.item_id and l.on_hand > 0
             and (d.kind not in ('dispatch', 'production', 'transfer_out') or l.expires_on is null or l.expires_on >= d.business_date)
           order by l.expires_on nulls last, l.begun_on, l.seq
        loop
          exit when v_rest = 0;
          v_part := least(v_rest, r.on_hand);
          perform erp.move_stock_lot(r.lot_id, e, 'out', v_part, null);
          v_rest := v_rest - v_part;
        end loop;
      end if;
    end if;
  end loop;
end;
$$;


-- ---------------------------------------------------------------------------
-- The routes
-- ---------------------------------------------------------------------------

-- 0029's (its comment above in that migration), with each change marked DELIVERY.
create or replace function erp.receive_branch_order(
  p_decision_id     uuid,
  p_facility_id     uuid,
  p_branch_order_id uuid,
  p_lines           jsonb,
  p_note            text,
  p_latitude        numeric,
  p_longitude       numeric,
  p_accuracy_m      numeric,
  p_actor_id        uuid,
  p_decided_at      timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  o         erp.branch_order;
  v_note    text;
  v_line    jsonb;
  v_no      integer := 0;
  v_ln      integer;
  l         erp.branch_order_line;
  v_short   numeric;
  v_damaged numeric;
  v_ret     integer := 0;
  l_ln      integer[] := '{}';
  l_short   numeric[] := '{}';
  l_damaged numeric[] := '{}';
  l_ret     integer[] := '{}';
  v_return  jsonb := '[]'::jsonb;
  v_sent    integer;
  v_sent_by uuid;
  v_in      jsonb := '[]'::jsonb;
  v_usable  numeric;
  v_holds   boolean;
  v_in_id   uuid := erp.branch_delivery_id(p_decision_id);
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'read', erp.branch_order_acting_at(p_facility_id));
  perform erp.assert_branch_order_decision_is_new(p_decision_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  o := erp.lock_branch_order(p_branch_order_id, p_facility_id);
  perform erp.assert_branch_order_side(p_actor_id, p_facility_id, o.branch_id, o.supplier_id, 'branch', 'write',
                                       p_latitude, p_longitude, p_accuracy_m);
  if o.state <> 'dispatched' then
    raise exception 'branch order % is %: what arrives is recorded once it is sent', o.number, o.state
      using errcode = 'restrict_violation', constraint = 'branch_order_not_dispatched';
  end if;
  v_note := erp.branch_order_note(p_note, false);
  -- LOTS: the dispatch standing, the order's latest, whose lots a shortage goes back to.
  select d.stock_decision_id into v_sent_by
    from erp.branch_order_decision d
   where d.branch_order_id = o.branch_order_id and d.kind = 'order_dispatched'
   order by d.seq desc
   limit 1;

  select count(*) into v_sent from erp.branch_order_line x where x.decision_id = o.lines_decision_id;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) <> v_sent then
    raise exception 'a receipt states every line sent, once: % lines', v_sent
      using errcode = 'check_violation', constraint = 'branch_order_receipt_lines_are_stated';
  end if;
  for v_line in select x.value from jsonb_array_elements(p_lines) as x loop
    v_no := v_no + 1;
    if jsonb_typeof(v_line) <> 'object'
       or coalesce(jsonb_typeof(v_line -> 'line_no'), '') <> 'number'
       or (v_line ->> 'line_no') !~ '^[1-9][0-9]{0,2}$'
       or exists (select 1 from jsonb_object_keys(v_line) k where k not in ('line_no', 'short_quantity', 'damaged_quantity')) then
      raise exception 'line %: a receipt line names the line sent by its number, what was short and what was damaged, and nothing else', v_no
        using errcode = 'check_violation', constraint = 'branch_order_receipt_lines_are_stated';
    end if;
    v_ln := (v_line ->> 'line_no')::integer;
    select * into l from erp.branch_order_line x where x.decision_id = o.lines_decision_id and x.line_no = v_ln;
    if not found then
      raise exception 'branch order % sent no line %', o.number, v_ln
        using errcode = 'no_data_found', constraint = 'branch_order_line_exists';
    end if;
    if v_ln = any (l_ln) then
      raise exception 'line %: line % is already on line %', v_no, v_ln, array_position(l_ln, v_ln)
        using errcode = 'check_violation', constraint = 'branch_order_receipt_line_once';
    end if;
    if coalesce(jsonb_typeof(v_line -> 'short_quantity'), '') <> 'string'
       or (v_line ->> 'short_quantity') !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$'
       or coalesce(jsonb_typeof(v_line -> 'damaged_quantity'), '') <> 'string'
       or (v_line ->> 'damaged_quantity') !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$' then
      raise exception 'line %: what was short and what was damaged are decimal text, "0" where none', v_no
        using errcode = 'check_violation', constraint = 'branch_order_receipt_quantity_is_exact';
    end if;
    v_short := trim_scale((v_line ->> 'short_quantity')::numeric);
    v_damaged := trim_scale((v_line ->> 'damaged_quantity')::numeric);
    if v_short + v_damaged > l.quantity then
      raise exception 'line %: % % were sent; % short and % damaged is more', v_no, trim_scale(l.quantity), l.unit_key, v_short, v_damaged
        using errcode = 'restrict_violation', constraint = 'branch_order_receipt_not_more_than_sent';
    end if;
    if (v_short * l.factor) <> round(v_short * l.factor, 6) then
      raise exception 'line %: % % short is past six decimal places in the base unit', v_no, v_short, l.unit_key
        using errcode = 'check_violation', constraint = 'branch_order_receipt_quantity_is_exact';
    end if;
    l_ln := array_append(l_ln, v_ln);
    l_short := array_append(l_short, v_short);
    l_damaged := array_append(l_damaged, v_damaged);
    if v_short > 0 then
      v_ret := v_ret + 1;
      l_ret := array_append(l_ret, v_ret);
      v_return := v_return || jsonb_build_array(jsonb_build_object('item_unit_id', l.item_unit_id,
                                                                   'quantity', v_short::text, 'direction', 'in',
                                                                   'returns_from', v_sent_by));
    else
      l_ret := array_append(l_ret, null::integer);
    end if;
    -- DELIVERY (0074): what arrived usable, sent less short less damaged; damage is the
    -- sender's loss, as 0026 holds, so it goes into nobody's stock.
    v_usable := trim_scale(l.quantity - v_short - v_damaged);
    if v_usable > 0 then
      v_in := v_in || jsonb_build_array(jsonb_build_object('item_unit_id', l.item_unit_id,
                                                           'quantity', v_usable::text,
                                                           'transferred_from', v_sent_by));
    end if;
  end loop;

  -- DELIVERY (0074): both facilities' stock keys in one call, before the first posting, so a
  -- receipt never waits on one while holding the other; then the closing time's own key, shared,
  -- as the seam takes it, before the branch is asked whether it holds stock now. A branch with
  -- no closing time holds no stock (ADR-0080), and its receipt moves only the supplier's.
  perform erp.lock_stock(array_agg(z.f), array_agg(z.i))
     from (select o.supplier_id as f, u.item_id as i
             from jsonb_array_elements(v_return) x join erp.item_unit u on u.item_unit_id = (x.value ->> 'item_unit_id')::uuid
           union
           select o.branch_id, u.item_id
             from jsonb_array_elements(v_in) x join erp.item_unit u on u.item_unit_id = (x.value ->> 'item_unit_id')::uuid) z
    having count(*) > 0;
  perform pg_advisory_xact_lock_shared(hashtextextended('erp.branch_closing:' || o.branch_id::text, 0));
  v_holds := erp.branch_closing_at(o.branch_id, clock_timestamp()) is not null;

  -- The decision first: the receipt lines name it, and the return's ledger lines.
  if v_ret > 0 then
    perform erp.post_stock(p_decision_id, 'return', o.supplier_id, null, v_return, null,
                           'Returned short from a branch delivery', null, p_actor_id, p_decided_at);
  end if;
  insert into erp.branch_order_decision (
    decision_id, kind, branch_order_id, branch_id, supplier_id, state, stock_decision_id, stock_kind,
    note, actor_id, decided_at
  ) values (
    p_decision_id, 'order_received', o.branch_order_id, o.branch_id, o.supplier_id, 'received',
    case when v_ret > 0 then p_decision_id end, case when v_ret > 0 then 'return' end,
    v_note, p_actor_id, p_decided_at
  );
  -- post_stock numbers its ledger lines in the order given, which is this order.
  insert into erp.branch_order_receipt_line (
    decision_id, branch_order_id, lines_decision_id, line_no, item_unit_id, quantity,
    short_quantity, damaged_quantity, return_line_no
  )
  select p_decision_id, o.branch_order_id, o.lines_decision_id, x.ln, l2.item_unit_id, l2.quantity, x.short, x.damaged, x.ret
    from unnest(l_ln, l_short, l_damaged, l_ret) as x(ln, short, damaged, ret)
    join erp.branch_order_line l2 on l2.decision_id = o.lines_decision_id and l2.line_no = x.ln;
  update erp.branch_order
     set state = 'received', as_of_decision_id = p_decision_id, updated_at = now()
   where branch_order_id = o.branch_order_id;
  -- DELIVERY (0074): into the branch's stock, under an id of its own worked out from the
  -- receipt's, so a retry names the same one; the seam skips the branch's own right for it
  -- alone, the branch side having been asked above.
  if v_holds and jsonb_array_length(v_in) > 0 then
    perform set_config('erp.branch_delivery', v_in_id::text, true);
    perform erp.post_stock(v_in_id, 'delivery_in', o.branch_id, null, v_in, null,
                           'Received on branch order ' || o.number, null, p_actor_id, p_decided_at);
    perform set_config('erp.branch_delivery', '', true);
  end if;
end;
$$;


-- is sent again, for the branch to say again what arrived.
create or replace function erp.reverse_branch_order_receipt(
  p_decision_id     uuid,
  p_facility_id     uuid,
  p_branch_order_id uuid,
  p_note            text,
  p_override_reason text,
  p_actor_id        uuid,
  p_decided_at      timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  o      erp.branch_order;
  r      erp.branch_order_decision;
  v_note text;
  v_in   uuid;
  v_out  uuid := erp.branch_delivery_id(p_decision_id);
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'read', erp.branch_order_acting_at(p_facility_id));
  perform erp.assert_branch_order_decision_is_new(p_decision_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  o := erp.lock_branch_order(p_branch_order_id, p_facility_id);
  perform erp.assert_branch_order_side(p_actor_id, p_facility_id, o.branch_id, o.supplier_id, 'supplier', 'approve',
                                       null, null, null);
  if o.state <> 'received' then
    raise exception 'branch order % is %: only a received order''s receipt is reversed', o.number, o.state
      using errcode = 'restrict_violation', constraint = 'branch_order_not_received';
  end if;
  v_note := erp.branch_order_note(p_note, true);
  -- The receipt in force is the decision that made the order received.
  select * into r from erp.branch_order_decision x where x.decision_id = o.as_of_decision_id;
  -- DELIVERY (0074): what that receipt put into the branch's stock, if it put anything.
  select s.decision_id into v_in from erp.stock_decision s where s.decision_id = erp.branch_delivery_id(r.decision_id);
  -- Both facilities' stock keys in one call, as the receipt took them.
  perform erp.lock_stock(array_agg(z.f), array_agg(z.i))
     from (select e.facility_id as f, e.item_id as i from erp.stock_ledger e
            where e.decision_id in (r.stock_decision_id, v_in)) z
    having count(*) > 0;

  if r.stock_decision_id is not null then
    perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'write', erp.branch_order_acting_at(p_facility_id));
    perform erp.post_stock(p_decision_id, 'reversal', o.supplier_id, null, null, r.stock_decision_id,
                           v_note, p_override_reason, p_actor_id, p_decided_at);
  end if;
  -- DELIVERY (0074): and comes out of the branch's again, at the delivery's moment. If the branch
  -- has counted it since, or used it, the seam refuses by its own words (stock_reversal_counted_since,
  -- stock_would_go_negative): the receipt then stands, and the branch corrects its stock by a count.
  if v_in is not null then
    perform set_config('erp.branch_delivery', v_out::text, true);
    perform erp.post_stock(v_out, 'reversal', o.branch_id, null, null, v_in,
                           v_note, null, p_actor_id, p_decided_at);
    perform set_config('erp.branch_delivery', '', true);
  end if;
  insert into erp.branch_order_decision (
    decision_id, kind, branch_order_id, branch_id, supplier_id, state, stock_decision_id, stock_kind,
    reverses_decision_id, note, actor_id, decided_at
  ) values (
    p_decision_id, 'receipt_reversed', o.branch_order_id, o.branch_id, o.supplier_id, 'dispatched',
    case when r.stock_decision_id is not null then p_decision_id end,
    case when r.stock_decision_id is not null then 'reversal' end,
    r.decision_id, v_note, p_actor_id, p_decided_at
  );
  update erp.branch_order
     set state = 'dispatched', as_of_decision_id = p_decision_id, updated_at = now()
   where branch_order_id = o.branch_order_id;
end;
$$;


-- 0070's, with its change marked DELIVERY.
create or replace function erp.reverse_stock_decision(
  p_decision_id        uuid,
  p_facility_id        uuid,
  p_target_decision_id uuid,
  p_reason             text,
  p_override_reason    text,
  p_actor_id           uuid,
  p_decided_at         timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_kind text;
begin
  perform erp.assert_permitted(p_actor_id, erp.stock_right_at(p_facility_id), 'write', p_facility_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  if p_target_decision_id is null then
    raise exception 'name the stock decision to reverse'
      using errcode = 'no_data_found', constraint = 'stock_decision_exists';
  end if;
  for i in 1 .. 2 loop
    -- Asked before the seam and again once it has read its target: one that committed after
    -- the first check, while this waited, is not reversed here either (0023's finding).
    if i = 2 then
      perform erp.post_stock(p_decision_id, 'reversal', p_facility_id, null, null, p_target_decision_id,
                             p_reason, p_override_reason, p_actor_id, p_decided_at);
    end if;
    select d.kind into v_kind from erp.stock_decision d
     where d.decision_id = p_target_decision_id and (i = 2 or d.facility_id = p_facility_id);
    if v_kind = 'receipt' then
      raise exception 'a receipt is reversed from its purchase order'
        using errcode = 'restrict_violation', constraint = 'stock_receipt_reversed_through_its_order',
              hint = 'Open the purchase order and reverse the receipt there, so the order knows the goods are not in.';
    -- DELIVERY (0074): what a branch order brought into a branch comes out with its receipt.
    elsif v_kind in ('dispatch', 'return', 'delivery_in') then
      raise exception 'a % is reversed from its branch order', v_kind
        using errcode = 'restrict_violation', constraint = 'stock_dispatch_reversed_through_its_order',
              hint = 'Open the branch order and reverse it there, so the order knows what was sent and what came back.';
    elsif v_kind = 'production' then
      raise exception 'a production is reversed from its batch'
        using errcode = 'restrict_violation', constraint = 'stock_production_reversed_through_its_batch',
              hint = 'Open the production batch and reverse it there, so the batch knows it no longer stands.';
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE. The routes
-- replaced keep the grants they had; erp.branch_delivery_id() is granted to nobody.
revoke execute on all functions in schema erp from public;
