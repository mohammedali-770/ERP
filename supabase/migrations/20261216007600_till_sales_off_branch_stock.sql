-- 0076 · Branch stock, step 4 — what the tills sold comes off the branch's stock
--
-- Requirements: INV-003 · INV-006 · INV-007 · INV-009 · IAM-006 · CAP-P04 · POS-P01
-- ADR-0080 (proposed), its step 4 addendum · ADR-0039 S4, §7 · Q-06
--
-- Wave 3 of docs/program/feature-gap-plan.md, step 4: module 18 imports what the tills sold and
-- maps each till product to the items one sale uses (0031), but moves no stock (ADR-0039 S4:
-- "designed for, kept off"). ADR-0039 §7 designed the switch; this builds it.
--
-- A SWITCH PER BRANCH, OFF BY DEFAULT, WITH THE DAY IT STARTS FROM: erp.till_deduction_decision
-- and its projection erp.till_deduction. Set organisation-wide by whoever sets closing times
-- (write on inventory.branch_stock), at a branch with a closing time, from a day not before the
-- one the branch is in. Days before it are never posted, so turning it on rewrites no history.
-- Stopping it posts nothing back.
--
-- WHAT A DAY SOLD COMES OFF WHEN THE DAY IS IMPORTED. Each time a branch's day comes to stand on
-- an import (erp.till_sales_day, 0031), a trigger on that projection works out what the day's
-- sales use, item by item, by the mapping in force on the sale day (S5), and posts the difference
-- from what earlier imports of that day already took: out for more, in for less. So an import
-- that replaces a day (S3) corrects it, never reverses it; a reversal after the branch counted
-- the item would be refused (D3). One stock decision of a new kind, till_sale, per import, branch
-- and day with anything to move, under an id worked out from the three, bound to them in
-- erp.till_sale_stock. Lines are in each item's base unit. A product with no mapping on its sale
-- day moves nothing; a mapping set later does not repost a day already imported.
--
-- MOMENT: now, when the file is imported, dated by the branch's closing time. A day's file
-- usually arrives after that day's closing count, and nothing is dated at or before a count (D3).
-- The usage read (0075, replaced here) therefore puts sales in the window of the days they were
-- sold, from erp.till_sale_stock, and keeps "used" as everything the records do not explain.
--
-- EVEN BELOW ZERO (owner answer W3-F, 2026-12-17): the sale happened, so it comes off whatever
-- the book says, as an override with a fixed reason, which the bell reports as every override
-- below zero is reported (0030); the next closing count corrects the book.
--
-- THE SEAM IS WIDENED, NOT FORKED (I-10). erp.post_stock() is copied whole from 0074, each change
-- marked TILL SALE. The trigger posts at the branch where the importer holds no branch-stock
-- right: the seam skips the branch's right, and the approval an override needs, for the one
-- decision the trigger marks (as 0073 and 0074 mark theirs). erp.import_till_sales() is not
-- touched: the trigger is on its projection, so every way a day is imported deducts alike.
--
-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- One stock kind more
-- ---------------------------------------------------------------------------

alter table erp.stock_decision drop constraint stock_decision_kind_is_known;
alter table erp.stock_decision add constraint stock_decision_kind_is_known
  check (kind in ('count', 'adjustment', 'waste', 'damage', 'expiry', 'reversal', 'receipt', 'dispatch', 'return',
                  'production', 'supplier_return', 'transfer_out', 'transfer_in', 'transfer_back', 'delivery_in',
                  'till_sale'));

-- ---------------------------------------------------------------------------
-- The switch — a decision log and its projection
-- ---------------------------------------------------------------------------

create table erp.till_deduction_decision (
  decision_id uuid        primary key,
  seq         bigint      generated always as identity constraint till_deduction_decision_seq_key unique,
  kind        text        not null
    constraint till_deduction_decision_kind_is_known check (kind in ('deduction_started', 'deduction_stopped')),
  facility_id uuid        not null constraint till_deduction_decision_facility_exists
                            references erp.facility (facility_id) on delete no action,
  -- The first sale day whose sales come off; none when stopped.
  starts_on   date,
  reason      text        not null constraint till_deduction_reason_is_stated check (length(btrim(reason)) > 0),
  actor_id    uuid        not null constraint till_deduction_decision_actor_is_a_person
                            references erp.person (person_id) on delete no action,
  decided_at  timestamptz not null,
  recorded_at timestamptz not null default now(),
  constraint till_deduction_decision_at_facility unique (decision_id, facility_id),
  constraint till_deduction_starts_iff_started check ((kind = 'deduction_started') = (starts_on is not null))
);

comment on table erp.till_deduction_decision is
  'Append-only record of every start and stop of till sales coming off a branch''s stock (ADR-0039 §7, ADR-0080 step 4).';

create index ix_till_deduction_decision_facility on erp.till_deduction_decision (facility_id, seq);

create table erp.till_deduction (
  facility_id       uuid        primary key constraint till_deduction_facility_exists
                                  references erp.facility (facility_id) on delete no action,
  -- Null once stopped: the row stays, naming the decision that stopped it.
  starts_on         date,
  as_of_decision_id uuid        not null constraint till_deduction_as_of_decision_id_fkey
                                  references erp.till_deduction_decision (decision_id),
  updated_at        timestamptz not null default now(),
  constraint till_deduction_stamp_is_its_decision foreign key (as_of_decision_id, facility_id)
    references erp.till_deduction_decision (decision_id, facility_id)
);

comment on table erp.till_deduction is
  'Whether till sales come off each branch''s stock, and from which sale day: the latest erp.till_deduction_decision about it (I-8, db-check till-deductions-match-their-decisions). No row, or no day: they do not.';

-- What each import took off a branch's stock for one sale day: one stock decision of kind
-- till_sale, written once by the trigger below.
create table erp.till_sale_stock (
  decision_id        uuid        primary key constraint till_sale_stock_is_a_stock_decision
                                   references erp.stock_decision (decision_id),
  import_decision_id uuid        not null,
  branch_id          uuid        not null,
  sale_day           date        not null,
  recorded_at        timestamptz not null default now(),
  constraint till_sale_stock_is_of_its_import_day foreign key (import_decision_id, branch_id, sale_day)
    references erp.till_sales_import_day (decision_id, branch_id, sale_day),
  constraint till_sale_stock_once_per_import_day unique (import_decision_id, branch_id, sale_day)
);

comment on table erp.till_sale_stock is
  'Each stock decision of kind till_sale, with the import, branch and sale day it took off (ADR-0080 step 4; db-check till-sales-match-their-stock).';

create index ix_till_sale_stock_day on erp.till_sale_stock (branch_id, sale_day);

-- ---------------------------------------------------------------------------
-- Guard triggers — they bind every writer, the owner and the seed included
-- ---------------------------------------------------------------------------

create or replace function erp.till_deduction_log_is_append_only()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception
    '% is append-only (INV-007): % denied on %',
    tg_table_name, tg_op, tg_table_name
    using errcode = 'restrict_violation',
          hint = 'Record a further decision. What came off a branch''s stock is corrected by importing its day again.';
end;
$$;

create trigger till_deduction_decision_append_only
  before update or delete or truncate on erp.till_deduction_decision
  for each statement
  execute function erp.till_deduction_log_is_append_only();
create trigger till_sale_stock_append_only
  before update or delete or truncate on erp.till_sale_stock
  for each statement
  execute function erp.till_deduction_log_is_append_only();

create or replace function erp.till_deduction_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: till sales are started and stopped, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception '% is never deleted: till sales are stopped, by a decision', tg_table_name
      using errcode = 'restrict_violation', constraint = 'till_deduction_never_deleted';
  end if;
  if new.facility_id is distinct from old.facility_id then
    raise exception 'a branch''s till sales switch stays its branch''s'
      using errcode = 'restrict_violation', constraint = 'till_deduction_fixed';
  end if;
  return new;
end;
$$;

create trigger till_deduction_is_fixed
  before update or delete on erp.till_deduction
  for each row
  execute function erp.till_deduction_is_fixed();
create trigger till_deduction_never_truncated
  before truncate on erp.till_deduction
  for each statement
  execute function erp.till_deduction_is_fixed();

-- ---------------------------------------------------------------------------
-- The ids
-- ---------------------------------------------------------------------------

-- The stock decision an import posts for one branch and sale day: worked out, never minted, so
-- the import's retry names the same one and db:check binds them.
create or replace function erp.till_sale_stock_id(p_import_decision_id uuid, p_branch_id uuid, p_sale_day date)
returns uuid
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select md5('erp.till_sale:' || p_import_decision_id::text || ':' || p_branch_id::text || ':' || p_sale_day::text)::uuid
$$;

-- ---------------------------------------------------------------------------
-- The seam, widened (0074's, copied whole; TILL SALE marks what changed)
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
      if p_override_reason is null then
        raise exception '% has % % on hand; this takes out %, which would leave %',
          v_bad.code, trim_scale(v_bad.on_hand), v_bad.base_unit_key, trim_scale(-v_bad.delta), trim_scale(v_bad.on_hand + v_bad.delta)
          using errcode = 'restrict_violation', constraint = 'stock_would_go_negative',
                hint = 'Look for a receipt not yet recorded, or a miscount. A person allowed to override may record it with a reason; it then shows negative until a count.';
      end if;
      -- BRANCH: the override is asked on branch stock's own right there.
      -- TILL SALE (0076): except for what the tills sold, which comes off even below zero (W3-F):
      -- the sale happened, and the next closing count corrects the book.
      if not (p_kind = 'till_sale' and current_setting('erp.till_sale', true) = p_decision_id::text) then
        perform erp.assert_permitted(p_actor_id, erp.stock_right_at(f.facility_id), 'approve', f.facility_id);
      end if;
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
-- What a day sold comes off — a trigger on the day the import made stand
-- ---------------------------------------------------------------------------

create or replace function erp.till_sales_day_takes_stock()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  f        erp.facility;
  v_starts date;
  v_id     uuid;
  v_lines  jsonb;
  v_actor  uuid;
  v_at     timestamptz;
begin
  -- 0076's switch, taken shared, so a start or a stop is before this day's posting or after it.
  perform pg_advisory_xact_lock_shared(hashtextextended('erp.till_deduction:' || new.branch_id::text, 0));
  select t.starts_on into v_starts from erp.till_deduction t where t.facility_id = new.branch_id;
  if v_starts is null or new.sale_day < v_starts then
    return null;
  end if;
  select * into f from erp.facility x where x.facility_id = new.branch_id;
  -- A branch with no closing time now holds no stock (ADR-0080 §2).
  if f.status <> 'open' or erp.branch_closing_at(f.facility_id, clock_timestamp()) is null then
    return null;
  end if;

  -- What the day's sales use, by the mapping in force on the sale day, less what earlier imports
  -- of the day already took: out for more, in for less. In each item's base unit.
  with wanted as (
    select ml.item_id, round(sum(l.quantity * ml.base_quantity), 6) as base
      from erp.till_sale_line l
      join erp.till_mapping_line ml on ml.decision_id = erp.till_mapping_in_force(l.till_product_id, l.sale_day)
     where l.decision_id = new.as_of_decision_id and l.branch_id = new.branch_id and l.sale_day = new.sale_day
     group by ml.item_id
  ), taken as (
    select e.item_id, sum(case e.direction when 'out' then e.base_quantity else -e.base_quantity end) as base
      from erp.till_sale_stock s
      join erp.stock_ledger e on e.decision_id = s.decision_id
     where s.branch_id = new.branch_id and s.sale_day = new.sale_day
     group by e.item_id
  ), moved as (
    select coalesce(w.item_id, t.item_id) as item_id, coalesce(w.base, 0) - coalesce(t.base, 0) as delta
      from wanted w full join taken t on t.item_id = w.item_id
  )
  select jsonb_agg(jsonb_build_object('item_unit_id', u.item_unit_id, 'quantity', trim_scale(abs(m.delta))::text,
                                      'direction', case when m.delta > 0 then 'out' else 'in' end)
                   order by i.code collate "C")
    into v_lines
    from moved m
    join erp.item i on i.item_id = m.item_id
    join erp.item_unit u on u.item_id = i.item_id and u.unit_key = i.base_unit_key and u.factor = 1
   where m.delta <> 0;
  if v_lines is null then
    return null;
  end if;

  select d.actor_id, d.decided_at into v_actor, v_at from erp.till_sales_import_decision d where d.decision_id = new.as_of_decision_id;
  v_id := erp.till_sale_stock_id(new.as_of_decision_id, new.branch_id, new.sale_day);
  perform set_config('erp.till_sale', v_id::text, true);
  perform erp.post_stock(v_id, 'till_sale', new.branch_id, null, v_lines, null,
                         'Till sales of ' || new.sale_day::text, 'Till sales come off even below zero (W3-F)',
                         v_actor, v_at);
  perform set_config('erp.till_sale', '', true);
  insert into erp.till_sale_stock (decision_id, import_decision_id, branch_id, sale_day)
  values (v_id, new.as_of_decision_id, new.branch_id, new.sale_day);
  return null;
end;
$$;

create trigger till_sales_day_takes_stock
  after insert or update on erp.till_sales_day
  for each row
  execute function erp.till_sales_day_takes_stock();

-- ---------------------------------------------------------------------------
-- The route — the runtime's only way to start or stop it
-- ---------------------------------------------------------------------------

create or replace function erp.assert_till_deduction_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.till_deduction_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.till_deduction_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'till_deduction_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.till_deductions() to confirm.';
  end if;
end;
$$;

-- Organisation-wide, as a closing time is set. p_starts_on is the first sale day whose sales come
-- off, never before the business day the branch is in; null stops it. p_expected_decision_id is
-- the decision the person read, or null for a branch never switched.
create or replace function erp.set_till_deduction(
  p_decision_id          uuid,
  p_facility_id          uuid,
  p_starts_on            date,
  p_expected_decision_id uuid,
  p_reason               text,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  f     erp.facility;
  t     erp.till_deduction;
  v_day date;
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.branch_stock', 'write', null);
  perform erp.assert_till_deduction_decision_is_new(p_decision_id);
  if p_facility_id is null or p_facility_id = erp.org_scope() then
    raise exception 'till sales come off a branch''s stock: choose one'
      using errcode = 'invalid_parameter_value', constraint = 'till_deduction_facility_required';
  end if;
  f := erp.assert_facility_open(p_facility_id);
  if f.facility_type <> 'branch' then
    raise exception 'facility % is a %: till sales come off a branch''s stock', f.code, f.facility_type
      using errcode = 'restrict_violation', constraint = 'till_deduction_is_a_branchs';
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'starting or stopping till sales states why'
      using errcode = 'check_violation', constraint = 'till_deduction_reason_is_stated';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('erp.till_deduction:' || f.facility_id::text, 0));
  select * into t from erp.till_deduction x where x.facility_id = f.facility_id for update;
  if t.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'till sales at % have changed since they were read', f.code
      using errcode = 'restrict_violation', constraint = 'till_deduction_stale',
            hint = 'Reload and apply the change again.';
  end if;
  if t.starts_on is not distinct from p_starts_on then
    raise exception 'till sales at % are already %', f.code,
      case when p_starts_on is null then 'off' else 'on from ' || p_starts_on::text end
      using errcode = 'restrict_violation', constraint = 'till_deduction_unchanged';
  end if;
  if p_starts_on is not null then
    -- The business day the branch is in now, by its closing time: none, no stock to take from.
    perform pg_advisory_xact_lock_shared(hashtextextended('erp.branch_closing:' || f.facility_id::text, 0));
    select erp.branch_day_for(greatest(clock_timestamp(), p_decided_at), f.tz_name, c.closing) into v_day
      from erp.branch_closing c where c.facility_id = f.facility_id;
    if v_day is null then
      raise exception 'branch % has no closing time, so holds no stock for till sales to come off', f.code
        using errcode = 'restrict_violation', constraint = 'branch_closing_time_unset',
              hint = 'Set its closing time first.';
    end if;
    if p_starts_on < v_day then
      raise exception 'branch % is in business day %: till sales come off from that day or a later one, never an earlier', f.code, v_day
        using errcode = 'check_violation', constraint = 'till_deduction_starts_ahead',
              hint = 'Days before the switch are never posted, so turning it on rewrites no history.';
    end if;
  end if;

  insert into erp.till_deduction_decision (decision_id, kind, facility_id, starts_on, reason, actor_id, decided_at)
  values (p_decision_id, case when p_starts_on is null then 'deduction_stopped' else 'deduction_started' end,
          f.facility_id, p_starts_on, btrim(p_reason), p_actor_id, p_decided_at);
  insert into erp.till_deduction (facility_id, starts_on, as_of_decision_id)
  values (f.facility_id, p_starts_on, p_decision_id)
  on conflict (facility_id) do update
    set starts_on = excluded.starts_on, as_of_decision_id = excluded.as_of_decision_id, updated_at = now();
end;
$$;

-- Every branch, with whether its till sales come off and from when. Read as the closing times
-- are: organisation-wide, or at one branch, which reads only itself.
create or replace function erp.till_deductions(p_actor_id uuid, p_facility_id uuid default null)
returns table (facility_id uuid, code text, name_en text, name_ar text, starts_on date, as_of_decision_id uuid)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.branch_stock', 'read', p_facility_id);
  return query
  select f.facility_id, f.code::text, f.name_en, f.name_ar, t.starts_on, t.as_of_decision_id
    from erp.facility f
    left join erp.till_deduction t on t.facility_id = f.facility_id
   where f.facility_type = 'branch'
     and (p_facility_id is null or p_facility_id = erp.org_scope() or f.facility_id = p_facility_id)
   order by f.code collate "C";
end;
$$;

-- ---------------------------------------------------------------------------
-- Usage between closing counts, with what the tills sold (0075's, replaced)
-- ---------------------------------------------------------------------------

-- As 0075's, with two figures more: `sold`, what the tills sold in the window's business days,
-- by sale day, net of a day imported again; and `unaccounted`, what was used less what was sold.
-- A sale comes off when its day is imported, usually after the day's closing count, so it is in
-- the window of the days it was sold, never of the day it was imported. `used` is still what the
-- records other than sales do not explain.
drop function erp.branch_usage(uuid, uuid, date, date);
create or replace function erp.branch_usage(p_actor_id uuid, p_facility_id uuid, p_from date, p_to date)
returns table (
  from_day date, to_day date, closing_count_id uuid, item_id uuid, code text, name_en text, name_ar text,
  base_unit_key text, opening text, received text, sent text, written_off text, adjusted text,
  closing text, used text, sold text, unaccounted text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_type text;
begin
  perform erp.assert_permitted(p_actor_id, erp.stock_right_at(p_facility_id), 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  select f.facility_type into v_type from erp.facility f where f.facility_id = p_facility_id;
  if v_type is distinct from 'branch' then
    raise exception 'usage between closing counts is a branch''s: a % counts its stock as it moves', coalesce(v_type, 'facility')
      using errcode = 'restrict_violation', constraint = 'branch_usage_at_a_branch';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from >= 92 then
    raise exception 'a usage period is 1 to 92 business days, from its first to its last, both stated'
      using errcode = 'check_violation', constraint = 'branch_usage_period';
  end if;

  return query
  with c as (
    select l.decision_id, l.business_day, l.closes_at,
           (select p.business_day from erp.branch_closing_count_log p
             where p.facility_id = l.facility_id and p.business_day < l.business_day
             order by p.business_day desc limit 1) as prev_day,
           (select p.closes_at from erp.branch_closing_count_log p
             where p.facility_id = l.facility_id and p.business_day < l.business_day
             order by p.business_day desc limit 1) as prev_at
      from erp.branch_closing_count_log l
     where l.facility_id = p_facility_id and l.business_day between p_from and p_to
  ),
  counted as (
    select distinct c.decision_id, c.business_day, c.closes_at, c.prev_day, c.prev_at, k.item_id
      from c
      join erp.stock_count_log k on k.decision_id = c.decision_id
     where c.prev_at is not null
  ),
  -- Each entry of the window, with the kind it counts as: a reversal counts as what it reverses.
  moved as (
    select n.decision_id, n.item_id,
           coalesce(t.kind, e.kind) as kind,
           case e.direction when 'in' then e.base_quantity else -e.base_quantity end as qty
      from counted n
      join erp.stock_ledger e on e.facility_id = p_facility_id and e.item_id = n.item_id
                             and e.occurred_at > n.prev_at and e.occurred_at < n.closes_at
      left join erp.stock_ledger t on t.entry_id = e.reverses_entry_id
  ),
  figures as (
    select n.decision_id, n.business_day, n.prev_day, n.item_id,
           coalesce((select sum(case e.direction when 'in' then e.base_quantity else -e.base_quantity end)
                       from erp.stock_ledger e
                      where e.facility_id = p_facility_id and e.item_id = n.item_id and e.occurred_at <= n.prev_at), 0) as opening,
           coalesce((select sum(m.qty) from moved m where m.decision_id = n.decision_id and m.item_id = n.item_id
                       and m.kind in ('delivery_in', 'transfer_in', 'transfer_back')), 0) as received,
           coalesce((select -sum(m.qty) from moved m where m.decision_id = n.decision_id and m.item_id = n.item_id
                       and m.kind = 'transfer_out'), 0) as sent,
           coalesce((select -sum(m.qty) from moved m where m.decision_id = n.decision_id and m.item_id = n.item_id
                       and m.kind in ('waste', 'damage', 'expiry')), 0) as written_off,
           coalesce((select sum(m.qty) from moved m where m.decision_id = n.decision_id and m.item_id = n.item_id
                       and m.kind = 'adjustment'), 0) as adjusted,
           coalesce((select sum(case e.direction when 'in' then e.base_quantity else -e.base_quantity end)
                       from erp.stock_ledger e
                      where e.facility_id = p_facility_id and e.item_id = n.item_id and e.occurred_at <= n.closes_at), 0) as closing,
           -- TILL SALE (0076): what the tills sold in the window's days, by sale day.
           coalesce((select sum(case e.direction when 'out' then e.base_quantity else -e.base_quantity end)
                       from erp.till_sale_stock s
                       join erp.stock_ledger e on e.decision_id = s.decision_id
                      where s.branch_id = p_facility_id and e.item_id = n.item_id
                        and s.sale_day > n.prev_day and s.sale_day <= n.business_day), 0) as sold
      from counted n
  )
  select x.prev_day + 1, x.business_day, x.decision_id, i.item_id, i.code::text, i.name_en, i.name_ar, i.base_unit_key,
         trim_scale(x.opening)::text, trim_scale(x.received)::text, trim_scale(x.sent)::text,
         trim_scale(x.written_off)::text, trim_scale(x.adjusted)::text, trim_scale(x.closing)::text,
         trim_scale(x.opening + x.received - x.sent - x.written_off + x.adjusted - x.closing)::text,
         trim_scale(x.sold)::text,
         trim_scale(x.opening + x.received - x.sent - x.written_off + x.adjusted - x.closing - x.sold)::text
    from figures x
    join erp.item i on i.item_id = x.item_id
   order by x.business_day, i.code collate "C";
end;
$$;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

-- Policies mirror grants and never widen them (0008's rule): erp_app has no grant here.
do $$
declare
  t text;
begin
  foreach t in array array['till_deduction_decision', 'till_deduction', 'till_sale_stock'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

grant execute on function erp.set_till_deduction(uuid, uuid, date, uuid, text, uuid, timestamptz) to erp_app;
grant execute on function erp.till_deductions(uuid, uuid) to erp_app;
grant execute on function erp.branch_usage(uuid, uuid, date, date) to erp_app;
