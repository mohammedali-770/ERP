-- 0073 · Branch stock, step 2c — transfers between branches, confirmed by the receiver
--
-- Requirements: INV-003 · INV-006 · INV-007 · INV-009 · IAM-006 · PRG-014 · CAP-P04
-- ADR-0080 (proposed), its step 2c addendum · ADR-0029 §3 · ADR-0037 §4 · Q-06
--
-- Wave 3 of docs/program/feature-gap-plan.md. One branch short of an item borrows it from
-- another. The sender records what it sends; it leaves the sender's stock at once and is in
-- transit until the receiver confirms what arrived, line by line. What the receiver did not get
-- GOES BACK TO THE SENDER'S STOCK (W3-C, the owner's answer on 2026-12-17), as a branch order's
-- shortage goes back to its supplier (0026): the sender then counts or adjusts if it is truly
-- lost, so a loss is found where the goods last were, never hidden at the receiver. Before
-- anything is received the sender may cancel, and everything goes back.
--
-- THREE STOCK KINDS, posted only by this migration's routes and bound to their transfer by key:
--   transfer_out   at the sender, out, first expiry first out, nothing expired (L3);
--   transfer_in    at the receiver, in, what arrived; its lot carries the earliest expiry its
--                  sending took of the item, since what arrives is what was taken first;
--   transfer_back  at the sender, in, what did not arrive, back into the lots it was taken from,
--                  last taken first, as a branch order's return (returns_from).
-- None is reversed through 0020's route: a transfer is corrected by a count or an adjustment,
-- as a closing count is.
--
-- THE SEAM IS WIDENED, NOT FORKED (I-10). erp.post_stock() is copied whole from 0071 and
-- erp.allocate_stock_lots() from 0029, each change marked TRANSFER. A transfer kind is a
-- branch's alone (branch_transfer_is_between_branches). The receiver's route posts what comes
-- back AT THE SENDER, where the receiver holds no right: the seam skips its own right check for
-- that one decision, which the route marks, after the route asked the receiver's right at the
-- receiving branch (as 0071 marks a closing count's instant).
--
-- BOTH BRANCHES' STOCK KEYS are taken in one call before the first posting (0020's
-- erp.lock_stock(), written for "a later module's transfer"), so two receipts crossing in
-- opposite directions never deadlock. A receipt and a cancellation of one transfer are one
-- after the other under the transfer's row lock; the second is refused by name
-- (branch_transfer_ended).
--
-- WHO: write on inventory.branch_stock (0070, hidden) at the sending branch to send or cancel,
-- and at the receiving branch to receive; read at either to read. Branches see quantities,
-- never costs (gap 74).

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

alter table erp.stock_decision drop constraint stock_decision_kind_is_known;
alter table erp.stock_decision add constraint stock_decision_kind_is_known
  check (kind in ('count', 'adjustment', 'waste', 'damage', 'expiry', 'reversal', 'receipt', 'dispatch', 'return',
                  'production', 'supplier_return', 'transfer_out', 'transfer_in', 'transfer_back'));
alter table erp.stock_ledger add constraint stock_ledger_transfer_direction
  check ((kind <> 'transfer_out' or direction = 'out') and (kind not in ('transfer_in', 'transfer_back') or direction = 'in'));

-- ---------------------------------------------------------------------------
-- The record — a transfer as sent, and how it ended; each written once
-- ---------------------------------------------------------------------------

create table erp.branch_transfer (
  -- The sending's own stock decision: one id for the transfer and what left the sender.
  transfer_id      uuid        not null constraint branch_transfer_pkey primary key,
  kind             text        not null default 'transfer_out'
    constraint branch_transfer_is_a_sending check (kind = 'transfer_out'),
  from_facility_id uuid        not null,
  to_facility_id   uuid        not null constraint branch_transfer_to_exists
                                 references erp.facility (facility_id) on delete no action,
  actor_id         uuid        not null constraint branch_transfer_actor_is_a_person
                                 references erp.person (person_id) on delete no action,
  decided_at       timestamptz not null,
  recorded_at      timestamptz not null default now(),
  constraint branch_transfer_to_another_branch check (from_facility_id <> to_facility_id),
  constraint branch_transfer_between unique (transfer_id, from_facility_id, to_facility_id),
  constraint branch_transfer_is_its_sending foreign key (transfer_id, kind, from_facility_id)
    references erp.stock_decision (decision_id, kind, facility_id)
);

comment on table erp.branch_transfer is
  'ADR-0080 step 2c. One row per transfer between two branches: its sending (a transfer_out stock decision at the sender, whose lines are the transfer''s) and where it goes. Written once.';

create index ix_branch_transfer_to on erp.branch_transfer (to_facility_id, recorded_at desc);
create index ix_branch_transfer_from on erp.branch_transfer (from_facility_id, recorded_at desc);

create table erp.branch_transfer_outcome (
  decision_id      uuid        not null constraint branch_transfer_outcome_pkey primary key,
  transfer_id      uuid        not null constraint branch_transfer_ended unique,
  kind             text        not null
    constraint branch_transfer_outcome_kind_is_known check (kind in ('received', 'cancelled')),
  from_facility_id uuid        not null,
  to_facility_id   uuid        not null,
  -- What arrived, at the receiver; none when nothing did.
  in_decision_id   uuid,
  in_kind          text        not null default 'transfer_in' check (in_kind = 'transfer_in'),
  -- What did not, back at the sender; none when everything arrived.
  back_decision_id uuid,
  back_kind        text        not null default 'transfer_back' check (back_kind = 'transfer_back'),
  -- A cancellation's reason; a receipt states none.
  reason           text,
  actor_id         uuid        not null constraint branch_transfer_outcome_actor_is_a_person
                                 references erp.person (person_id) on delete no action,
  decided_at       timestamptz not null,
  recorded_at      timestamptz not null default now(),
  constraint branch_transfer_outcome_of_its_transfer foreign key (transfer_id, from_facility_id, to_facility_id)
    references erp.branch_transfer (transfer_id, from_facility_id, to_facility_id),
  constraint branch_transfer_outcome_in foreign key (in_decision_id, in_kind, to_facility_id)
    references erp.stock_decision (decision_id, kind, facility_id),
  constraint branch_transfer_outcome_back foreign key (back_decision_id, back_kind, from_facility_id)
    references erp.stock_decision (decision_id, kind, facility_id),
  constraint branch_transfer_outcome_holds_together check (
    case kind when 'cancelled' then in_decision_id is null and back_decision_id is not null
                                    and reason is not null and length(btrim(reason)) > 0
              else (in_decision_id is not null or back_decision_id is not null) and reason is null end)
);

comment on table erp.branch_transfer_outcome is
  'ADR-0080 step 2c (W3-C). How a transfer ended, once: received (what arrived in at the receiver, what did not back at the sender) or cancelled before it was (everything back). Written once.';

create index ix_branch_transfer_outcome_in on erp.branch_transfer_outcome (in_decision_id) where in_decision_id is not null;
create index ix_branch_transfer_outcome_back on erp.branch_transfer_outcome (back_decision_id) where back_decision_id is not null;

-- Written once. Binds the owner too.
create or replace function erp.branch_transfer_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: a transfer and how it ended are kept', tg_table_name
      using errcode = 'restrict_violation';
  end if;
  raise exception 'a transfer and how it ended are written once, and never changed or deleted'
    using errcode = 'restrict_violation', constraint = 'branch_transfer_is_fixed';
end;
$$;

create trigger branch_transfer_is_fixed
  before update or delete on erp.branch_transfer
  for each row execute function erp.branch_transfer_is_fixed();
create trigger branch_transfer_never_truncated
  before truncate on erp.branch_transfer
  for each statement execute function erp.branch_transfer_is_fixed();
create trigger branch_transfer_outcome_is_fixed
  before update or delete on erp.branch_transfer_outcome
  for each row execute function erp.branch_transfer_is_fixed();
create trigger branch_transfer_outcome_never_truncated
  before truncate on erp.branch_transfer_outcome
  for each statement execute function erp.branch_transfer_is_fixed();

alter table erp.branch_transfer enable row level security;
alter table erp.branch_transfer force row level security;
create policy erp_read_all on erp.branch_transfer for select to erp_read using (true);
alter table erp.branch_transfer_outcome enable row level security;
alter table erp.branch_transfer_outcome force row level security;
create policy erp_read_all on erp.branch_transfer_outcome for select to erp_read using (true);

-- ---------------------------------------------------------------------------
-- The seam (0071's) and the lots (0029's), widened for the three kinds
-- ---------------------------------------------------------------------------

-- 0071's, with each change marked TRANSFER.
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
    if not (p_kind = 'transfer_back'
            and current_setting('erp.branch_transfer_back', true) = p_decision_id::text) then
      perform erp.assert_permitted(p_actor_id, 'inventory.branch_stock', 'write', f.facility_id);
    end if;
    -- TRANSFER (0073): a branch also sends to, receives from and takes back from another branch.
    if p_kind is not null and p_kind not in ('count', 'adjustment', 'waste', 'damage', 'expiry', 'reversal',
                                             'transfer_out', 'transfer_in', 'transfer_back') then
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
  if p_kind is null or p_kind not in ('count', 'adjustment', 'waste', 'damage', 'expiry', 'reversal', 'receipt',
                                      'dispatch', 'return', 'production', 'supplier_return',
                                      'transfer_out', 'transfer_in', 'transfer_back') then
    raise exception 'a stock decision is a count, an adjustment, a waste, a damage, an expiry, a receipt, a dispatch, a return, a production, a return to a supplier, a transfer or a reversal'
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
      elsif p_kind in ('receipt', 'return', 'transfer_in', 'transfer_back') then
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
      if v_line ? 'transferred_from' and p_kind <> 'transfer_in' then
        raise exception 'line %: only a transfer received names the sending it came by', v_no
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

-- 0029's, with each change marked TRANSFER.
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
      elsif d.kind = 'transfer_in' and v_line ? 'transferred_from' then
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

-- The other branch of a transfer: a branch of the same brand, open, with a closing time now, so
-- what is sent can be received there.
create or replace function erp.assert_transfer_branches(p_from uuid, p_to uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  a erp.facility;
  b erp.facility;
begin
  select * into a from erp.facility x where x.facility_id = p_from;
  select * into b from erp.facility x where x.facility_id = p_to;
  if b.facility_id is null then
    raise exception 'no facility %', p_to using errcode = 'no_data_found', constraint = 'facility_exists';
  end if;
  if a.facility_type is distinct from 'branch' or b.facility_type is distinct from 'branch' then
    raise exception 'a transfer is between two branches'
      using errcode = 'restrict_violation', constraint = 'branch_transfer_is_between_branches';
  end if;
  if a.facility_id = b.facility_id then
    raise exception 'a branch does not send to itself'
      using errcode = 'check_violation', constraint = 'branch_transfer_to_another_branch';
  end if;
  if (select ou.brand_id from erp.operating_unit ou where ou.operating_unit_id = a.operating_unit_id)
     is distinct from (select ou.brand_id from erp.operating_unit ou where ou.operating_unit_id = b.operating_unit_id) then
    raise exception 'branch % is another brand''s: a transfer stays within a brand', b.code
      using errcode = 'restrict_violation', constraint = 'branch_transfer_within_brand';
  end if;
  perform erp.assert_facility_open(b.facility_id);
  if erp.branch_closing_at(b.facility_id, clock_timestamp()) is null then
    raise exception 'branch % has no closing time, so it cannot receive stock yet', b.code
      using errcode = 'restrict_violation', constraint = 'branch_closing_time_unset',
            hint = 'A branch''s business day ends at its closing time. Set it first.';
  end if;
end;
$$;

-- Send stock to another branch: it leaves now. Each line is a conversion and a quantity, as a
-- write-off's; nothing else on a line goes on. A retry is answered on stock_decision_pkey.
create or replace function erp.send_branch_transfer(
  p_decision_id    uuid,
  p_facility_id    uuid,
  p_to_facility_id uuid,
  p_lines          jsonb,
  p_reason         text,
  p_actor_id       uuid,
  p_decided_at     timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_lines jsonb;
begin
  perform erp.assert_permitted(p_actor_id, erp.stock_right_at(p_facility_id), 'write', p_facility_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  perform erp.assert_transfer_branches(p_facility_id, p_to_facility_id);
  if p_lines is not null and jsonb_typeof(p_lines) = 'array' then
    select coalesce(jsonb_agg(case when jsonb_typeof(x.value) = 'object'
                                   then jsonb_strip_nulls(jsonb_build_object('item_unit_id', x.value -> 'item_unit_id',
                                                                             'quantity', x.value -> 'quantity'))
                                   else x.value end order by x.n), '[]'::jsonb)
      into v_lines
      from jsonb_array_elements(p_lines) with ordinality as x(value, n);
  end if;
  -- No moment, no override: a sending is now, and never takes a branch below nothing.
  perform erp.post_stock(p_decision_id, 'transfer_out', p_facility_id, null, v_lines, null,
                         p_reason, null, p_actor_id, p_decided_at);
  insert into erp.branch_transfer (transfer_id, from_facility_id, to_facility_id, actor_id, decided_at)
  values (p_decision_id, p_facility_id, p_to_facility_id, p_actor_id, p_decided_at);
end;
$$;

comment on function erp.send_branch_transfer(uuid, uuid, uuid, jsonb, text, uuid, timestamptz) is
  'ADR-0080 step 2c. Sends stock from a branch to another of its brand, posting a transfer_out now. A retry is answered on stock_decision_pkey.';

-- The id of what comes back to the sender on a receipt: its own, worked out from the receipt's,
-- so a retry names the same one.
create or replace function erp.branch_transfer_back_id(p_decision_id uuid)
returns uuid
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select md5('erp.branch_transfer_back:' || p_decision_id::text)::uuid;
$$;

-- The transfer, locked, while it may still end; and a retry answered by name.
create or replace function erp.lock_branch_transfer(p_decision_id uuid, p_transfer_id uuid)
returns erp.branch_transfer
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  t erp.branch_transfer;
  o erp.branch_transfer_outcome;
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.branch_transfer_outcome:' || p_decision_id::text, 0));
  if exists (select 1 from erp.branch_transfer_outcome x where x.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'branch_transfer_outcome_pkey',
            hint = 'A retry of a call that already succeeded. Read the transfer to confirm.';
  end if;
  select * into t from erp.branch_transfer x where x.transfer_id = p_transfer_id for update;
  select * into o from erp.branch_transfer_outcome x where x.transfer_id = p_transfer_id;
  if o.decision_id is not null then
    raise exception 'that transfer was already %', o.kind
      using errcode = 'restrict_violation', constraint = 'branch_transfer_ended';
  end if;
  return t;
end;
$$;

-- Receive a transfer at the branch it was sent to: every line it sent, once, with what arrived,
-- 0 to what was sent, as decimal text. What arrived goes in here; what did not goes back to the
-- sender (W3-C). A retry is answered on branch_transfer_outcome_pkey.
create or replace function erp.receive_branch_transfer(
  p_decision_id uuid,
  p_facility_id uuid,
  p_transfer_id uuid,
  p_lines       jsonb,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  t       erp.branch_transfer;
  v_in    jsonb := '[]'::jsonb;
  v_back  jsonb := '[]'::jsonb;
  v_got   numeric;
  v_line  jsonb;
  v_text  text;
  e       record;
  v_from  text;
  v_to    text;
  v_back_id uuid := erp.branch_transfer_back_id(p_decision_id);
begin
  perform erp.assert_permitted(p_actor_id, erp.stock_right_at(p_facility_id), 'write', p_facility_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  t := erp.lock_branch_transfer(p_decision_id, p_transfer_id);
  if t.transfer_id is null or t.to_facility_id <> p_facility_id then
    raise exception 'no transfer % to this branch', p_transfer_id
      using errcode = 'no_data_found', constraint = 'branch_transfer_exists';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) <> (select count(*) from erp.stock_ledger x where x.decision_id = t.transfer_id)
     or exists (select 1 from jsonb_array_elements(p_lines) x
                 where jsonb_typeof(x.value) <> 'object'
                    or coalesce(jsonb_typeof(x.value -> 'line_no'), '') <> 'number'
                    or coalesce(jsonb_typeof(x.value -> 'received'), '') <> 'string'
                    or coalesce(x.value ->> 'received', '') !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$')
     or exists (select 1 from erp.stock_ledger x where x.decision_id = t.transfer_id
                   and (select count(*) from jsonb_array_elements(p_lines) y
                         where (y.value ->> 'line_no') = x.line_no::text) <> 1) then
    raise exception 'a receipt states every line sent, once, with what arrived as decimal text'
      using errcode = 'check_violation', constraint = 'branch_transfer_lines_are_stated';
  end if;
  select f.code into v_from from erp.facility f where f.facility_id = t.from_facility_id;
  select f.code into v_to from erp.facility f where f.facility_id = t.to_facility_id;

  for e in select x.* from erp.stock_ledger x where x.decision_id = t.transfer_id order by x.line_no loop
    select y.value into v_line from jsonb_array_elements(p_lines) y where (y.value ->> 'line_no') = e.line_no::text;
    v_got := trim_scale((v_line ->> 'received')::numeric);
    if v_got > e.quantity then
      raise exception 'line %: % % arrived, and % % was sent', e.line_no, v_got, e.unit_key, trim_scale(e.quantity), e.unit_key
        using errcode = 'check_violation', constraint = 'branch_transfer_received_within_sent',
              hint = 'Record what arrived of what was sent. Anything more is counted at the branch.';
    end if;
    if v_got > 0 then
      v_in := v_in || jsonb_build_array(jsonb_build_object(
        'item_unit_id', e.item_unit_id, 'quantity', v_got::text, 'transferred_from', t.transfer_id));
    end if;
    if v_got < e.quantity then
      v_back := v_back || jsonb_build_array(jsonb_build_object(
        'item_unit_id', e.item_unit_id, 'quantity', trim_scale(e.quantity - v_got)::text, 'returns_from', t.transfer_id));
    end if;
  end loop;

  -- Both branches' keys, in one order, before either posting.
  perform erp.lock_stock(array_agg(z.f), array_agg(z.i))
     from (select t.to_facility_id as f, x.item_id as i from erp.stock_ledger x where x.decision_id = t.transfer_id
           union all
           select t.from_facility_id, x.item_id from erp.stock_ledger x where x.decision_id = t.transfer_id) z;

  if jsonb_array_length(v_in) > 0 then
    perform erp.post_stock(p_decision_id, 'transfer_in', t.to_facility_id, null, v_in, null,
                           'received from ' || v_from, null, p_actor_id, p_decided_at);
  end if;
  if jsonb_array_length(v_back) > 0 then
    perform set_config('erp.branch_transfer_back', v_back_id::text, true);
    perform erp.post_stock(v_back_id, 'transfer_back', t.from_facility_id, null, v_back, null,
                           'not received at ' || v_to, null, p_actor_id, p_decided_at);
    perform set_config('erp.branch_transfer_back', '', true);
  end if;

  insert into erp.branch_transfer_outcome (
    decision_id, transfer_id, kind, from_facility_id, to_facility_id, in_decision_id, back_decision_id,
    actor_id, decided_at
  ) values (
    p_decision_id, t.transfer_id, 'received', t.from_facility_id, t.to_facility_id,
    case when jsonb_array_length(v_in) > 0 then p_decision_id end,
    case when jsonb_array_length(v_back) > 0 then v_back_id end,
    p_actor_id, p_decided_at
  );
end;
$$;

comment on function erp.receive_branch_transfer(uuid, uuid, uuid, jsonb, uuid, timestamptz) is
  'ADR-0080 step 2c (W3-C). Receives a transfer at its receiving branch: what arrived in there, what did not back at the sender. A retry is answered on branch_transfer_outcome_pkey.';

-- Cancel a transfer not yet received, at the branch that sent it: everything goes back.
create or replace function erp.cancel_branch_transfer(
  p_decision_id uuid,
  p_facility_id uuid,
  p_transfer_id uuid,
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
  t      erp.branch_transfer;
  v_back jsonb;
begin
  perform erp.assert_permitted(p_actor_id, erp.stock_right_at(p_facility_id), 'write', p_facility_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  t := erp.lock_branch_transfer(p_decision_id, p_transfer_id);
  if t.transfer_id is null or t.from_facility_id <> p_facility_id then
    raise exception 'no transfer % from this branch', p_transfer_id
      using errcode = 'no_data_found', constraint = 'branch_transfer_exists';
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a cancellation states why'
      using errcode = 'check_violation', constraint = 'stock_decision_reason_is_stated';
  end if;
  select jsonb_agg(jsonb_build_object('item_unit_id', x.item_unit_id, 'quantity', trim_scale(x.quantity)::text,
                                      'returns_from', t.transfer_id) order by x.line_no)
    into v_back
    from erp.stock_ledger x where x.decision_id = t.transfer_id;
  perform erp.post_stock(p_decision_id, 'transfer_back', t.from_facility_id, null, v_back, null,
                         p_reason, null, p_actor_id, p_decided_at);
  insert into erp.branch_transfer_outcome (
    decision_id, transfer_id, kind, from_facility_id, to_facility_id, back_decision_id, reason, actor_id, decided_at
  ) values (
    p_decision_id, t.transfer_id, 'cancelled', t.from_facility_id, t.to_facility_id, p_decision_id, p_reason,
    p_actor_id, p_decided_at
  );
end;
$$;

comment on function erp.cancel_branch_transfer(uuid, uuid, uuid, text, uuid, timestamptz) is
  'ADR-0080 step 2c. Cancels a transfer before it is received, at the sending branch: everything goes back. A retry is answered on branch_transfer_outcome_pkey.';

-- ---------------------------------------------------------------------------
-- Reading them
-- ---------------------------------------------------------------------------

-- The transfers a branch sent or was sent: every one still in transit, and those of the last
-- 90 days, newest first. Where its branch stock may be read.
create or replace function erp.branch_transfers(p_actor_id uuid, p_facility_id uuid)
returns table (
  transfer_id uuid, direction text, other_facility_id uuid, other_code text, other_name_en text, other_name_ar text,
  state text, reason text, sent_at timestamptz, sent_on date, line_count integer,
  outcome_decision_id uuid, ended_at timestamptz, cancel_reason text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, erp.stock_right_at(p_facility_id), 'read', p_facility_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  return query
  select t.transfer_id,
         case when t.from_facility_id = p_facility_id then 'out' else 'in' end,
         o.facility_id, o.code, o.name_en, o.name_ar,
         coalesce(x.kind, 'sent'), d.reason, d.occurred_at, d.business_date,
         (select count(*)::integer from erp.stock_ledger e where e.decision_id = t.transfer_id),
         x.decision_id, x.recorded_at, x.reason
    from erp.branch_transfer t
    join erp.stock_decision d on d.decision_id = t.transfer_id
    join erp.facility o on o.facility_id = case when t.from_facility_id = p_facility_id then t.to_facility_id
                                                else t.from_facility_id end
    left join erp.branch_transfer_outcome x on x.transfer_id = t.transfer_id
   where (t.from_facility_id = p_facility_id or t.to_facility_id = p_facility_id)
     and (x.decision_id is null or t.recorded_at > now() - interval '90 days')
   order by t.recorded_at desc, t.transfer_id;
end;
$$;

-- One transfer's lines, where it was sent from or to: what was sent, and once it ended, what
-- arrived and what went back, in the pack it was sent in. Another branch's answers as missing.
create or replace function erp.branch_transfer_lines(p_actor_id uuid, p_facility_id uuid, p_transfer_id uuid)
returns table (
  line_no integer, item_unit_id uuid, item_id uuid, item_code text, item_name_en text, item_name_ar text,
  unit_key text, sent text, received text, returned text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  x erp.branch_transfer_outcome;
begin
  perform erp.assert_permitted(p_actor_id, erp.stock_right_at(p_facility_id), 'read', p_facility_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  if not exists (select 1 from erp.branch_transfer t
                  where t.transfer_id = p_transfer_id
                    and (t.from_facility_id = p_facility_id or t.to_facility_id = p_facility_id)) then
    raise exception 'no transfer % here', p_transfer_id
      using errcode = 'no_data_found', constraint = 'branch_transfer_exists';
  end if;
  select * into x from erp.branch_transfer_outcome o where o.transfer_id = p_transfer_id;
  return query
  select e.line_no, e.item_unit_id, e.item_id, i.code, i.name_en, i.name_ar, e.unit_key::text,
         trim_scale(e.quantity)::text,
         case when x.decision_id is null or x.kind = 'cancelled' then null
              else coalesce((select trim_scale(r.quantity)::text from erp.stock_ledger r
                              where r.decision_id = x.in_decision_id and r.item_unit_id = e.item_unit_id), '0') end,
         case when x.decision_id is null then null
              else coalesce((select trim_scale(r.quantity)::text from erp.stock_ledger r
                              where r.decision_id = x.back_decision_id and r.item_unit_id = e.item_unit_id), '0') end
    from erp.stock_ledger e
    join erp.item i on i.item_id = e.item_id
   where e.decision_id = p_transfer_id
   order by e.line_no;
end;
$$;

-- The branches a branch may send to: the other open branches of its brand with a closing time
-- now. Where its branch stock may be read; anywhere else, none.
create or replace function erp.branch_transfer_branches(p_actor_id uuid, p_facility_id uuid)
returns table (facility_id uuid, code text, name_en text, name_ar text)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, erp.stock_right_at(p_facility_id), 'read', p_facility_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  return query
  select b.facility_id, b.code, b.name_en, b.name_ar
    from erp.facility a
    join erp.operating_unit ao on ao.operating_unit_id = a.operating_unit_id
    join erp.facility b on b.facility_type = 'branch' and b.status = 'open' and b.facility_id <> a.facility_id
    join erp.operating_unit bo on bo.operating_unit_id = b.operating_unit_id and bo.brand_id = ao.brand_id
   where a.facility_id = p_facility_id and a.facility_type = 'branch'
     and erp.branch_closing_at(b.facility_id, clock_timestamp()) is not null
   order by b.code collate "C";
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

grant execute on function
  erp.send_branch_transfer(uuid, uuid, uuid, jsonb, text, uuid, timestamptz),
  erp.receive_branch_transfer(uuid, uuid, uuid, jsonb, uuid, timestamptz),
  erp.cancel_branch_transfer(uuid, uuid, uuid, text, uuid, timestamptz),
  erp.branch_transfers(uuid, uuid),
  erp.branch_transfer_lines(uuid, uuid, uuid),
  erp.branch_transfer_branches(uuid, uuid)
to erp_app;
