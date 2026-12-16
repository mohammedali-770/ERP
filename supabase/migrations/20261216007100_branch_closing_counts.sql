-- 0071 · Branch stock, step 2a — the closing count
--
-- Requirements: INV-003 · INV-006 · INV-007 · INV-009 · PRG-014 · CAP-P04
-- ADR-0080 (proposed), its step 2 addendum · ADR-0029 D3 · Q-06
--
-- Wave 3 of docs/program/feature-gap-plan.md. A branch's business day ends at its closing time
-- (Q-06, 0070). Its staff count what is left after they close, and the count closes that day.
--
-- WHICH DAY A CLOSING COUNT CLOSES (W3-A, the owner's answer on 2026-12-16): the last day the
-- branch closed, automatically, if the count is entered within 6 hours after that closing
-- moment. Later than that it is refused (branch_closing_count_too_late). Nobody types a day or
-- a moment: the route reads the clock under the branch's closing lock, finds the last closing
-- moment by the closing time in force then, and posts the count AT that moment through 0070's
-- seam. A closing moment belongs to the day it closes (0070), so the count is dated that day,
-- and 0020's late-count rule (D3) counts it against the book as it stood then: a sale or a
-- waste recorded after the close falls in the next day and is not counted twice.
--
-- ONE CLOSING COUNT PER BRANCH AND DAY (branch_closing_count_taken), under an advisory lock on
-- the pair, so two staff entering one at once are answered by name. A correction is an ordinary
-- count or adjustment afterwards, which 0020 already dates and checks.
--
-- What it records is a count, kind 'count', in 0020's tables, as any other. This migration adds
-- only the log that says which counts closed which day, for usage between two counts (step 3)
-- and the scorecard (step 5) to read. Its name ends in _log, so db-check's append-only
-- discovery holds it with every other log.
--
--
-- THE CLOSING MOMENT IS AN INSTANT (found in review). 0020 reads a stated moment as a minute
-- someone typed, ambiguous against movements in the same minute, and refuses a count there
-- (stock_count_moment_taken). A closing count's moment is the branch's closing moment, chosen
-- by the route, so a movement at 02:00:30 after a 02:00 close is after it, unambiguously. The
-- seam is copied whole from 0070 (CLOSING COUNT marks what changed): a count posted for the
-- decision this route marks, at exactly the last closing moment, is an instant, as a count
-- made now is, and records moment_stated false.
--
-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- The log
-- ---------------------------------------------------------------------------

create table erp.branch_closing_count_log (
  decision_id  uuid        primary key,
  facility_id  uuid        not null,
  kind         text        not null default 'count'
    constraint branch_closing_count_is_a_count check (kind = 'count'),
  -- The day it closes, and the moment that day closed: the count's own occurred_at and
  -- business_date, bound to it by the key below.
  business_day date        not null,
  closes_at    timestamptz not null,
  recorded_at  timestamptz not null default now(),
  constraint branch_closing_count_taken unique (facility_id, business_day),
  constraint branch_closing_count_is_its_count foreign key (decision_id, kind, facility_id, closes_at, business_day)
    references erp.stock_decision (decision_id, kind, facility_id, occurred_at, business_date)
);

comment on table erp.branch_closing_count_log is
  'Append-only: which count closed which business day at a branch (W3-A, ADR-0080 step 2). The count itself is 0020''s.';

create or replace function erp.branch_closing_count_log_is_append_only()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception
    '% is append-only (INV-007): % denied on %',
    tg_table_name, tg_op, tg_table_name
    using errcode = 'restrict_violation',
          hint = 'A closing count stands. Correct the stock with a further count or adjustment.';
end;
$$;

create trigger branch_closing_count_log_append_only
  before update or delete or truncate on erp.branch_closing_count_log
  for each statement
  execute function erp.branch_closing_count_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The window
-- ---------------------------------------------------------------------------

-- How long after closing a closing count is taken (W3-A).
create or replace function erp.branch_closing_count_window()
returns interval
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select interval '6 hours'
$$;

-- The last business day a branch closed at or before a moment, and when it closed, by the
-- closing time in force at that closing moment. NULL when no closing time was in force then.
-- The day the moment is in is closed at its own closing moment; the one before it is the last
-- closed one, unless the moment IS a closing moment, which belongs to the day it closes.
create or replace function erp.branch_last_closed(p_facility_id uuid, p_at timestamptz)
returns table (business_day date, closes_at timestamptz)
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_tz      text;
  v_closing time;
  v_day     date;
  v_closes  timestamptz;
  v_then    time;
begin
  select f.tz_name into v_tz from erp.facility f where f.facility_id = p_facility_id;
  v_closing := erp.branch_closing_at(p_facility_id, p_at);
  if v_tz is null or v_closing is null then
    return;
  end if;
  v_day := erp.branch_day_for(p_at, v_tz, v_closing);
  v_closes := erp.branch_day_closes_at(v_day, v_tz, v_closing);
  if v_closes > p_at then
    v_day := v_day - 1;
    v_closes := erp.branch_day_closes_at(v_day, v_tz, v_closing);
  end if;
  -- A closing time changed since that day closed: it closed by the one in force then. A change
  -- never moves the day the branch is in (0070), so one step back is enough.
  v_then := erp.branch_closing_at(p_facility_id, v_closes);
  if v_then is null then
    return;
  end if;
  if v_then <> v_closing then
    v_closes := erp.branch_day_closes_at(v_day, v_tz, v_then);
  end if;
  business_day := v_day;
  closes_at := v_closes;
  return next;
end;
$$;

-- ---------------------------------------------------------------------------
-- The seam (0070's, copied whole; CLOSING COUNT marks what changed)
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
    perform erp.assert_permitted(p_actor_id, 'inventory.branch_stock', 'write', f.facility_id);
    if p_kind is not null and p_kind not in ('count', 'adjustment', 'waste', 'damage', 'expiry', 'reversal') then
      raise exception 'a branch records counts, adjustments and write-offs: a % is a warehouse''s or a factory''s', p_kind
        using errcode = 'restrict_violation', constraint = 'stock_kind_not_at_branch';
    end if;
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

-- ---------------------------------------------------------------------------
-- The route
-- ---------------------------------------------------------------------------

-- A count of what is left after closing, at a branch, closing the last day it closed. The lines
-- are 0020's count lines; the day and the moment are never the caller's.
create or replace function erp.record_branch_closing_count(
  p_decision_id uuid,
  p_facility_id uuid,
  p_lines       jsonb,
  p_reason      text,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  f      erp.facility;
  v_now  timestamptz;
  v_day  date;
  v_at   timestamptz;
begin
  perform erp.assert_permitted(p_actor_id, erp.stock_right_at(p_facility_id), 'write', p_facility_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  f := erp.assert_facility_open(p_facility_id);
  if f.facility_type <> 'branch' then
    raise exception 'facility % is a %: a closing count is a branch''s', f.code, f.facility_type
      using errcode = 'restrict_violation', constraint = 'branch_closing_count_is_a_branchs',
            hint = 'Record an ordinary count instead.';
  end if;

  -- 0070's closing lock, shared, so a change of closing time is before this or after it; then
  -- the clock, read after the lock as every stock route reads "now".
  perform pg_advisory_xact_lock_shared(hashtextextended('erp.branch_closing:' || f.facility_id::text, 0));
  v_now := clock_timestamp();
  select l.business_day, l.closes_at into v_day, v_at from erp.branch_last_closed(f.facility_id, v_now) l;
  if v_day is null then
    raise exception 'branch % had no closing time when it last closed, so no day is there to close', f.code
      using errcode = 'restrict_violation', constraint = 'branch_closing_time_unset',
            hint = 'Record an ordinary count. A closing count is taken after a day closed under a closing time.';
  end if;
  if v_now > v_at + erp.branch_closing_count_window() then
    raise exception 'business day % at % closed at %: a closing count is taken within % of closing',
      v_day, f.code, erp.stock_moment(v_at, f.tz_name), erp.branch_closing_count_window()
      using errcode = 'restrict_violation', constraint = 'branch_closing_count_too_late',
            hint = 'Record an ordinary count instead; it is dated now.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('erp.branch_closing_count:' || f.facility_id::text || ':' || v_day::text, 0));
  if exists (select 1 from erp.branch_closing_count_log c where c.facility_id = f.facility_id and c.business_day = v_day) then
    raise exception 'business day % at % already has its closing count', v_day, f.code
      using errcode = 'restrict_violation', constraint = 'branch_closing_count_taken',
            hint = 'Correct it with an ordinary count or an adjustment.';
  end if;

  -- The seam reads this marker for this decision alone, and only at the closing moment.
  perform set_config('erp.closing_count_decision', p_decision_id::text, true);
  perform erp.post_stock(p_decision_id, 'count', f.facility_id, v_at, p_lines, null,
                         p_reason, null, p_actor_id, p_decided_at);
  perform set_config('erp.closing_count_decision', '', true);
  insert into erp.branch_closing_count_log (decision_id, facility_id, business_day, closes_at)
  values (p_decision_id, f.facility_id, v_day, v_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- The read
-- ---------------------------------------------------------------------------

-- At one branch: the last day it closed, when, until when a closing count is taken, and the
-- count that closed it, if any. No row when no closing time was in force when it last closed.
create or replace function erp.branch_closing_count_due(p_actor_id uuid, p_facility_id uuid)
returns table (business_day date, closes_at timestamptz, open_until timestamptz, decision_id uuid)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.branch_stock', 'read', p_facility_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  return query
  select l.business_day, l.closes_at, l.closes_at + erp.branch_closing_count_window(), c.decision_id
    from erp.facility f
    cross join lateral erp.branch_last_closed(f.facility_id, now()) l
    left join erp.branch_closing_count_log c on c.facility_id = f.facility_id and c.business_day = l.business_day
   where f.facility_id = p_facility_id and f.facility_type = 'branch';
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

grant execute on function
  erp.record_branch_closing_count(uuid, uuid, jsonb, text, uuid, timestamptz),
  erp.branch_closing_count_due(uuid, uuid)
to erp_app;

-- erp_read keeps 0002's default SELECT on the log, for reporting.

alter table erp.branch_closing_count_log enable row level security;
alter table erp.branch_closing_count_log force row level security;
create policy erp_read_all on erp.branch_closing_count_log for select to erp_read using (true);
