-- 0026 · Branch orders — what a branch asks its warehouse or factory for, what is sent, and
-- what arrives
--
-- Requirements: INV-008 · INV-014 · INV-P05 · INV-P07 · MFG-001 · MFG-012 · IAM-006 · IAM-P11
--               CAP-P02 · CAP-P04 · PRG-014
-- ADR-0005 · ADR-0012 · ADR-0027 · ADR-0028 · ADR-0029 · ADR-0033 · ADR-0034 (proposed)
-- invariants I-6, I-7, I-8, I-10
--
-- Phase 4, module 10. The warehouse kept branch orders in public.orders and order_items, one
-- per branch and category, with a status column moved by hand: pending, approved — and stock
-- left the warehouse there, before anything was loaded — dispatched, completed when the branch
-- confirmed receipt, and cancelled from any of them, so a completed order cancelled made its
-- goods vanish and a cancelled one reopened made stock appear. Quantities were integers, the
-- price was frozen from the item with no unit, and an order after the cut-off was dated by a
-- trigger on insert. Written fresh here (docs/estate/process-mapping-branch-orders.md).
--
-- The owner's decisions of 2026-12-15 (ADR-0034):
--   B1  STOCK LEAVES THE SUPPLIER ON DISPATCH, not on approval: a stock decision of kind
--       dispatch, out, through 0020's seam, so D1 to D4 hold for it.
--   B2  DAMAGED GOODS ARE THE SENDER'S LOSS. They left at dispatch; the receipt records them
--       as damaged against that dispatch, and nothing moves. A shortage — sent and not
--       delivered — comes back in at the sender: a stock decision of kind return.
--   B3  NOTHING CHANGES AFTER DISPATCH. A mistake is corrected by a recorded reversal: of the
--       receipt (the order is dispatched again), or of the dispatch, before any receipt (the
--       order is approved again, and its stock is back).
--   B4  THE WHOLE BRANCH SEES ITS ORDERS, not only the person who placed one.
--   B5  THE LOCATION IS CHECKED ONLY WHEN ACTING AT THE BRANCH ITSELF: a branch's own staff,
--       at the branch, through erp.assert_at_facility(). Someone acting organisation-wide is
--       not asked where they are.
--   B6  NO DISTANCE IS KEPT. The position is checked and forgotten (IAM-P11).
--   B7  THE SUPPLIER MAY REDUCE, RAISE OR ADD at approval, items it supplies only, so what is
--       approved is what will be sent. The approval states the lines whole.
--
-- AN ORDER HAS TWO SIDES, each with its own facility. The branch places, changes and receives;
-- the supplier — the warehouse or factory that supplies the order's items (0024, O1) —
-- approves, rejects, dispatches and reverses. Each route takes the facility the person is
-- acting at, as 0024's pars do: the order's branch, the order's supplier, or NULL for the
-- organisation, and the gate is asked there.
--
-- Branch stock is NOT recorded here. A branch's business day is still undecided (Q-06), so
-- what a branch receives is kept on the order, and no stock record is made at the branch
-- (ADR-0029 §8). Only the supplier's stock moves.
--
-- The module ships HIDDEN, as every module's does.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- 0020's stock decision, widened to dispatches and returns (I-10)
-- ---------------------------------------------------------------------------

alter table erp.stock_decision drop constraint stock_decision_kind_is_known;
alter table erp.stock_decision add constraint stock_decision_kind_is_known
  check (kind in ('count', 'adjustment', 'waste', 'damage', 'expiry', 'reversal', 'receipt', 'dispatch', 'return'));
alter table erp.stock_ledger add constraint stock_ledger_dispatch_is_outward
  check (kind <> 'dispatch' or direction = 'out');
alter table erp.stock_ledger add constraint stock_ledger_return_is_inward
  check (kind <> 'return' or direction = 'in');
-- The target a branch order decision binds its stock decision to: the decision, its kind and
-- the facility it moved stock at.
alter table erp.stock_decision add constraint stock_decision_kind_at
  unique (decision_id, kind, facility_id);

-- ---------------------------------------------------------------------------
-- The order's decisions (INV-008, IAM-008) — append-only, one row per decision
-- ---------------------------------------------------------------------------

create table erp.branch_order_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key. A decision that moves
  -- stock posts its stock decision under the same id.
  decision_id          uuid        primary key,
  seq                  bigint      generated always as identity constraint branch_order_decision_seq_key unique,
  kind                 text        not null
    constraint branch_order_decision_kind_is_known
    check (kind in ('order_placed', 'order_changed', 'order_approved', 'order_rejected', 'order_cancelled',
                    'order_dispatched', 'dispatch_reversed', 'order_received', 'receipt_reversed')),
  branch_order_id      uuid        not null,
  -- The order's two sides, on every decision, so a reader of the log alone can scope it.
  branch_id            uuid        not null constraint branch_order_decision_branch_exists
                                     references erp.facility (facility_id) on delete no action,
  supplier_id          uuid        not null constraint branch_order_decision_supplier_exists
                                     references erp.facility (facility_id) on delete no action,
  -- The state the decision puts in force.
  state                text        not null
    constraint branch_order_state_is_known
    check (state in ('pending', 'approved', 'rejected', 'cancelled', 'dispatched', 'received')),
  -- THE ORDER AS PLACED, on the placement alone: its number, the supplier's business day it
  -- was placed in and its place in that day, and erp.order_day()'s answer copied whole (I-7,
  -- ADR-0033 §6) — the day it is for, the cut-off decision that dated it (NULL when the
  -- supplier has never had one), and the moment.
  number               text,
  business_date        date,
  day_seq              integer,
  for_date             date,
  cutoff_decision_id   uuid        constraint branch_order_decision_cutoff_exists
                                     references erp.order_cutoff_decision (decision_id) on delete no action,
  placed_at            timestamptz,
  -- A decision that moves stock: its stock decision, which has this decision's id, its kind,
  -- and the supplier's facility, bound by key.
  stock_decision_id    uuid,
  stock_kind           text,
  -- A reversal: the decision it reverses, of the kind it must be.
  reverses_decision_id uuid        constraint branch_order_already_reversed unique,
  reverses_kind        text        generated always as (
                                     case kind when 'dispatch_reversed' then 'order_dispatched'
                                               when 'receipt_reversed' then 'order_received' end) stored,
  -- Why. Optional on placing, changing, approving, dispatching and receiving; required to stop
  -- an order or to reverse anything.
  note                 text
    constraint branch_order_note_is_canonical check (note = btrim(note) and length(note) between 1 and 500),
  -- B-11: never nulled, never cascaded.
  actor_id             uuid        not null constraint branch_order_decision_actor_is_a_person
                                     references erp.person (person_id) on delete no action,
  decided_at           timestamptz not null,
  recorded_at          timestamptz not null default now(),
  constraint branch_order_decision_shape check (
    case kind
      when 'order_placed' then
        state = 'pending' and number is not null and business_date is not null and day_seq is not null
        and for_date is not null and placed_at is not null
      else
        number is null and business_date is null and day_seq is null and for_date is null
        and cutoff_decision_id is null and placed_at is null
        and state = case kind when 'order_changed' then 'pending' when 'order_approved' then 'approved'
                              when 'order_rejected' then 'rejected' when 'order_cancelled' then 'cancelled'
                              when 'order_dispatched' then 'dispatched' when 'dispatch_reversed' then 'approved'
                              when 'order_received' then 'received' else 'dispatched' end
    end),
  constraint branch_order_decision_stock_shape check (
    (stock_decision_id is null) = (stock_kind is null)
    and (stock_decision_id is null or stock_decision_id = decision_id)
    and case kind
          when 'order_dispatched'  then stock_kind is not distinct from 'dispatch'
          when 'dispatch_reversed' then stock_kind is not distinct from 'reversal'
          when 'order_received'    then stock_kind is null or stock_kind = 'return'
          when 'receipt_reversed'  then stock_kind is null or stock_kind = 'reversal'
          else stock_kind is null
        end),
  constraint branch_order_decision_reverses_iff_reversal check (
    (reverses_decision_id is not null) = (kind in ('dispatch_reversed', 'receipt_reversed'))),
  constraint branch_order_note_is_stated check (
    kind not in ('order_rejected', 'order_cancelled', 'dispatch_reversed', 'receipt_reversed') or note is not null),
  constraint branch_order_decision_two_sides check (branch_id <> supplier_id),
  constraint branch_order_decision_moves_stock foreign key (stock_decision_id, stock_kind, supplier_id)
    references erp.stock_decision (decision_id, kind, facility_id),
  -- Targets for the projection's stamps and for a reversal: each names a decision about ITS order.
  constraint branch_order_decision_about unique (decision_id, branch_order_id),
  constraint branch_order_decision_kind_about unique (decision_id, branch_order_id, kind),
  constraint branch_order_reverses_its_own foreign key (reverses_decision_id, branch_order_id, reverses_kind)
    references erp.branch_order_decision (decision_id, branch_order_id, kind)
);

comment on table erp.branch_order_decision is
  'Append-only record of every branch order decision (INV-008, ADR-0034): placed — with the order''s number and day — changed, approved, rejected, cancelled, dispatched, received, and either reversed; who, when, and why where it says.';

-- One placement per order; a race past the route's check is refused under this name.
create unique index branch_order_placed_once on erp.branch_order_decision (branch_order_id) where kind = 'order_placed';
create index ix_branch_order_decision_order on erp.branch_order_decision (branch_order_id, seq);

-- ---------------------------------------------------------------------------
-- The order (I-8) — fixed facts from its placement, and the state its latest decision put in force
-- ---------------------------------------------------------------------------

create table erp.branch_order (
  -- UUIDv7, minted by the console (I-1).
  branch_order_id     uuid        primary key,
  branch_id           uuid        not null constraint branch_order_branch_exists
                                    references erp.facility (facility_id) on delete no action,
  -- The warehouse or factory that supplies every item on it (ADR-0033 O1).
  supplier_id         uuid        not null constraint branch_order_supplier_exists
                                    references erp.facility (facility_id) on delete no action,
  -- The supplier's code, its business day, and the order's place in it: WH-001-BO-20261215-0001.
  -- One series per supplier per day, numbered under a lock, so without gaps.
  number              text        not null constraint branch_order_number_key unique,
  business_date       date        not null,
  day_seq             integer     not null constraint branch_order_day_seq_is_positive check (day_seq > 0),
  for_date            date        not null,
  cutoff_decision_id  uuid,
  placed_by           uuid        not null constraint branch_order_placed_by_a_person
                                    references erp.person (person_id) on delete no action,
  placed_at           timestamptz not null,
  -- The placement, which holds what the order is. A constant kind, so the key can say it.
  placed_decision_id  uuid        not null,
  placed_kind         text        not null default 'order_placed'
    constraint branch_order_placed_kind check (placed_kind = 'order_placed'),
  state               text        not null,
  -- The decision whose lines are the order's now: its placement, its latest change, or its
  -- approval. Fixed from approval on (B3).
  lines_decision_id   uuid        not null,
  -- I-8. The single-column key is what db-check's projection-stamp-is-a-foreign-key-where-
  -- it-can-be finds; the composite one makes it impossible to stamp this order with another's.
  as_of_decision_id   uuid        not null constraint branch_order_as_of_decision_id_fkey
                                    references erp.branch_order_decision (decision_id),
  updated_at          timestamptz not null default now(),
  constraint branch_order_day_seq_key unique (supplier_id, business_date, day_seq),
  constraint branch_order_stamp_is_its_decision foreign key (as_of_decision_id, branch_order_id)
    references erp.branch_order_decision (decision_id, branch_order_id),
  constraint branch_order_lines_are_its_decisions foreign key (lines_decision_id, branch_order_id)
    references erp.branch_order_decision (decision_id, branch_order_id),
  constraint branch_order_placed_by_its_placement foreign key (placed_decision_id, branch_order_id, placed_kind)
    references erp.branch_order_decision (decision_id, branch_order_id, kind)
);

comment on table erp.branch_order is
  'A branch order (INV-008, ADR-0034): from one branch to the warehouse or factory that supplies its items, as placed — fixed for good — with the lines and the state its latest decisions put in force.';

create index ix_branch_order_branch on erp.branch_order (branch_id, business_date desc);
create index ix_branch_order_supplier on erp.branch_order (supplier_id, business_date desc, day_seq desc);
-- One waiting order per branch and supplier, as the warehouse kept one per branch and
-- category: a second is a change to the first. A race past the route's check is refused here.
create unique index branch_order_one_pending on erp.branch_order (branch_id, supplier_id) where state = 'pending';

-- What an order is never changes; its state moves only along the lifecycle, and its lines
-- only while it waits. Never deleted.
create or replace function erp.branch_order_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: an order is rejected or cancelled, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'a branch order is never deleted: it is rejected or cancelled, by a decision'
      using errcode = 'restrict_violation', constraint = 'branch_order_never_deleted';
  end if;
  if (new.branch_order_id, new.branch_id, new.supplier_id, new.number, new.business_date, new.day_seq,
      new.for_date, new.cutoff_decision_id, new.placed_by, new.placed_at, new.placed_decision_id, new.placed_kind)
     is distinct from
     (old.branch_order_id, old.branch_id, old.supplier_id, old.number, old.business_date, old.day_seq,
      old.for_date, old.cutoff_decision_id, old.placed_by, old.placed_at, old.placed_decision_id, old.placed_kind) then
    raise exception 'branch order % is fixed as placed: cancel it and place another', old.number
      using errcode = 'restrict_violation', constraint = 'branch_order_fixed';
  end if;
  if new.state <> old.state and (old.state, new.state) not in (
       ('pending', 'approved'), ('pending', 'rejected'), ('pending', 'cancelled'),
       ('approved', 'cancelled'), ('approved', 'dispatched'),
       ('dispatched', 'approved'), ('dispatched', 'received'),
       ('received', 'dispatched')) then
    raise exception 'branch order % does not go from % to %', old.number, old.state, new.state
      using errcode = 'restrict_violation', constraint = 'branch_order_state_moves_by_its_lifecycle';
  end if;
  if new.lines_decision_id <> old.lines_decision_id and old.state <> 'pending' then
    raise exception 'branch order % is %: its lines are fixed once approved', old.number, old.state
      using errcode = 'restrict_violation', constraint = 'branch_order_lines_fixed';
  end if;
  return new;
end;
$$;

create trigger branch_order_is_fixed
  before update or delete on erp.branch_order
  for each row
  execute function erp.branch_order_is_fixed();
create trigger branch_order_never_truncated
  before truncate on erp.branch_order
  for each statement
  execute function erp.branch_order_is_fixed();

-- ---------------------------------------------------------------------------
-- The order's lines (INV-008, I-7) — written once, with the decision that states them
-- ---------------------------------------------------------------------------

create table erp.branch_order_line (
  -- The placement, change or approval that stated these lines, whole.
  decision_id       uuid        not null,
  decision_kind     text        not null
    constraint branch_order_line_decision_states_lines
    check (decision_kind in ('order_placed', 'order_changed', 'order_approved')),
  branch_order_id   uuid        not null,
  line_no           integer     not null constraint branch_order_line_no_is_positive check (line_no > 0),
  -- THE I-7 SEAM: the pack, its conversion copied whole. A pack changed since is a new
  -- conversion, so this line goes on meaning the pack ordered.
  item_unit_id      uuid        not null,
  item_id           uuid        not null,
  unit_key          text        not null,
  factor            numeric     not null,
  -- In packs, six places, as stock is.
  quantity          numeric     not null
    constraint branch_order_line_quantity_is_exact check (quantity > 0 and quantity = round(quantity, 6) and quantity < 1e12),
  base_quantity     numeric     not null
    constraint branch_order_line_base_is_exact check (base_quantity > 0 and base_quantity = round(base_quantity, 6) and base_quantity < 1e12),
  -- The transfer price per pack in force when the order was placed (ADR-0027 §8), copied, in
  -- halalas; and the line's amount, quantity × price rounded half away from zero. What a branch
  -- is charged is module 16's and the freeze's (CLAUDE.md §6): this records what it was priced at.
  price_minor       bigint      not null
    constraint branch_order_line_price_is_minor_units check (price_minor between 0 and 100000000000),
  amount_minor      bigint      not null
    constraint branch_order_line_amount_is_minor_units check (amount_minor between 0 and 100000000000000),
  constraint branch_order_line_pkey primary key (decision_id, line_no),
  constraint branch_order_line_pack_once unique (decision_id, item_unit_id),
  -- The target a receipt line binds to: the line, its pack and its quantity.
  constraint branch_order_line_sent unique (decision_id, line_no, item_unit_id, quantity),
  constraint branch_order_line_base_is_quantity_times_factor check (base_quantity = quantity * factor),
  constraint branch_order_line_amount_is_quantity_times_price check (amount_minor = round(quantity * price_minor)),
  constraint branch_order_line_of_its_decision foreign key (decision_id, branch_order_id, decision_kind)
    references erp.branch_order_decision (decision_id, branch_order_id, kind),
  constraint branch_order_line_names_a_conversion foreign key (item_unit_id, item_id, unit_key, factor)
    references erp.item_unit (item_unit_id, item_id, unit_key, factor)
);

comment on table erp.branch_order_line is
  'The lines of a branch order as one decision stated them: placed, changed, or approved — whole, each time (I-7). Written once; the order''s lines are its lines_decision_id''s.';

create index ix_branch_order_line_order on erp.branch_order_line (branch_order_id);

-- ---------------------------------------------------------------------------
-- What arrived (B2) — one line per line sent, on the receipt
-- ---------------------------------------------------------------------------

create table erp.branch_order_receipt_line (
  decision_id        uuid        not null,
  decision_kind      text        not null default 'order_received'
    constraint branch_order_receipt_line_is_a_receipt check (decision_kind = 'order_received'),
  branch_order_id    uuid        not null,
  -- The line sent: the approval's line, its pack and quantity, bound by key.
  lines_decision_id  uuid        not null,
  line_no            integer     not null,
  item_unit_id       uuid        not null,
  quantity           numeric     not null,
  -- Of what was sent, in its pack: not delivered (back in at the supplier, B2), and delivered
  -- damaged (the supplier's loss, nothing moves). The rest arrived.
  short_quantity     numeric     not null
    constraint branch_order_receipt_short_is_exact check (short_quantity >= 0 and short_quantity = round(short_quantity, 6)),
  damaged_quantity   numeric     not null
    constraint branch_order_receipt_damaged_is_exact check (damaged_quantity >= 0 and damaged_quantity = round(damaged_quantity, 6)),
  -- The ledger line of the return that put a shortage back, bound by key, quantity and all.
  return_line_no     integer,
  constraint branch_order_receipt_line_pkey primary key (decision_id, line_no),
  constraint branch_order_receipt_not_more_than_sent check (short_quantity + damaged_quantity <= quantity),
  constraint branch_order_receipt_short_is_returned check ((short_quantity > 0) = (return_line_no is not null)),
  constraint branch_order_receipt_line_of_its_receipt foreign key (decision_id, branch_order_id, decision_kind)
    references erp.branch_order_decision (decision_id, branch_order_id, kind),
  constraint branch_order_receipt_line_against_a_line_sent foreign key (lines_decision_id, line_no, item_unit_id, quantity)
    references erp.branch_order_line (decision_id, line_no, item_unit_id, quantity),
  constraint branch_order_receipt_short_is_its_return foreign key (decision_id, return_line_no, item_unit_id, short_quantity)
    references erp.stock_ledger (decision_id, line_no, item_unit_id, quantity)
);

comment on table erp.branch_order_receipt_line is
  'What a branch found of each line sent (ADR-0034 B2): short — returned to the supplier''s stock, bound to its ledger line — and damaged, the supplier''s loss. Written once with the receipt.';

-- The lines and receipt lines are records, not projections: written once, and refused any
-- later change, by the owner too.
create or replace function erp.branch_order_record_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception '% is written once: % denied', tg_table_name, tg_op
    using errcode = 'restrict_violation',
          hint = 'An order is changed, cancelled, or reversed, by a further decision.';
end;
$$;

create trigger branch_order_line_is_fixed
  before update or delete on erp.branch_order_line
  for each row
  execute function erp.branch_order_record_is_fixed();
create trigger branch_order_line_never_truncated
  before truncate on erp.branch_order_line
  for each statement
  execute function erp.branch_order_record_is_fixed();
create trigger branch_order_receipt_line_is_fixed
  before update or delete on erp.branch_order_receipt_line
  for each row
  execute function erp.branch_order_record_is_fixed();
create trigger branch_order_receipt_line_never_truncated
  before truncate on erp.branch_order_receipt_line
  for each statement
  execute function erp.branch_order_record_is_fixed();

-- The log, in the words db-check's runtime probe reads, as 0020's.
create or replace function erp.branch_order_log_is_append_only()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception
    '% is append-only (INV-007): % denied on %',
    tg_table_name, tg_op, tg_table_name
    using errcode = 'restrict_violation',
          hint = 'Record a further decision. Who ordered, sent or received what, and why, is not unmade by deleting the record of it.';
end;
$$;

create trigger branch_order_decision_append_only
  before update or delete or truncate on erp.branch_order_decision
  for each statement
  execute function erp.branch_order_log_is_append_only();

-- ---------------------------------------------------------------------------
-- 0023's seam, widened to dispatches and returns — and the stock route, kept from reversing one
-- ---------------------------------------------------------------------------

-- Replaced whole, as 0023 replaced 0020's; earlier migrations are unchanged. Three changes,
-- marked BRANCH ORDER: the kinds, their directions, and both reversible. Every rule they meet
-- is 0020's, in 0020's order and words; 0020 explains each step.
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

  -- BRANCH ORDER: two kinds.
  if p_kind is null or p_kind not in ('count', 'adjustment', 'waste', 'damage', 'expiry', 'reversal', 'receipt',
                                      'dispatch', 'return') then
    raise exception 'a stock decision is a count, an adjustment, a waste, a damage, an expiry, a receipt, a dispatch, a return or a reversal'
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
    -- BRANCH ORDER: a dispatch and a return are reversible, through their order.
    if t.kind not in ('adjustment', 'waste', 'damage', 'expiry', 'receipt', 'dispatch', 'return') then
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
      if p_kind = 'adjustment' then
        if v_dir is null or v_dir not in ('in', 'out') then
          raise exception 'line %: an adjustment line is in or out', v_no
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

-- 0023's reversal route, replaced: a dispatch and a return are reversed through their branch
-- order too, which asks ordering's permission and moves the order back. Otherwise unchanged.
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
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'write', p_facility_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  if p_target_decision_id is null then
    raise exception 'name the stock decision to reverse'
      using errcode = 'no_data_found', constraint = 'stock_decision_exists';
  end if;
  select d.kind into v_kind from erp.stock_decision d
   where d.decision_id = p_target_decision_id and d.facility_id = p_facility_id;
  if v_kind = 'receipt' then
    raise exception 'a receipt is reversed from its purchase order'
      using errcode = 'restrict_violation', constraint = 'stock_receipt_reversed_through_its_order',
            hint = 'Open the purchase order and reverse the receipt there, so the order knows the goods are not in.';
  elsif v_kind in ('dispatch', 'return') then
    raise exception 'a % is reversed from its branch order', v_kind
      using errcode = 'restrict_violation', constraint = 'stock_dispatch_reversed_through_its_order',
            hint = 'Open the branch order and reverse it there, so the order knows what was sent and what came back.';
  end if;
  perform erp.post_stock(p_decision_id, 'reversal', p_facility_id, null, null, p_target_decision_id,
                         p_reason, p_override_reason, p_actor_id, p_decided_at);
  -- Asked again once the seam has read its target: one that committed after the check above,
  -- while this waited, is not reversed here either (0023's finding).
  select d.kind into v_kind from erp.stock_decision d where d.decision_id = p_target_decision_id;
  if v_kind = 'receipt' then
    raise exception 'a receipt is reversed from its purchase order'
      using errcode = 'restrict_violation', constraint = 'stock_receipt_reversed_through_its_order',
            hint = 'Open the purchase order and reverse the receipt there, so the order knows the goods are not in.';
  elsif v_kind in ('dispatch', 'return') then
    raise exception 'a % is reversed from its branch order', v_kind
      using errcode = 'restrict_violation', constraint = 'stock_dispatch_reversed_through_its_order',
            hint = 'Open the branch order and reverse it there, so the order knows what was sent and what came back.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Helpers — granted to nobody
-- ---------------------------------------------------------------------------

-- 0012's retry pattern: called straight after the gate, before any rule a committed first
-- attempt would itself now break, so a retry always answers 23505 on the log's primary key.
-- A decision that moves stock posts under the same id; this is asked first, so its retry is
-- answered here and never on stock_decision_pkey.
create or replace function erp.assert_branch_order_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.branch_order_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.branch_order_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'branch_order_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.get_branch_order() to confirm.';
  end if;
end;
$$;

-- The facility a person acts at: NULL for the organisation. erp.org_scope() is read as NULL,
-- so the two never ask different questions.
create or replace function erp.branch_order_acting_at(p_facility_id uuid)
returns uuid
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select nullif(p_facility_id, erp.org_scope())
$$;

-- The side of an order a decision is made from, and the action asked there. Acting at the
-- branch, the person is asked where they are (B5) and the position is forgotten (B6); acting
-- at the supplier, or for the organisation, nobody is.
create or replace function erp.assert_branch_order_side(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_branch_id   uuid,
  p_supplier_id uuid,
  p_side        text,
  p_action      text,
  p_latitude    numeric,
  p_longitude   numeric,
  p_accuracy_m  numeric
)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  v_at   uuid := erp.branch_order_acting_at(p_facility_id);
  v_code text;
begin
  if v_at is null then
    perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', p_action, null);
  elsif p_side = 'branch' then
    if v_at is distinct from p_branch_id then
      select f.code into v_code from erp.facility f where f.facility_id = p_branch_id;
      raise exception 'this is %''s to do, at % or for the organisation', v_code, v_code
        using errcode = 'restrict_violation', constraint = 'branch_order_acted_at_its_branch';
    end if;
    perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', p_action, v_at);
    perform erp.assert_at_facility(v_at, p_latitude, p_longitude, p_accuracy_m);
  else
    if v_at is distinct from p_supplier_id then
      select f.code into v_code from erp.facility f where f.facility_id = p_supplier_id;
      raise exception 'this is %''s to do, at % or for the organisation', v_code, v_code
        using errcode = 'restrict_violation', constraint = 'branch_order_acted_at_its_supplier';
    end if;
    perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', p_action, v_at);
  end if;
end;
$$;

-- An order, locked for the decision about to be made. Acting at a facility, an order that is
-- not its branch's or its supplier's answers exactly as a missing one.
create or replace function erp.lock_branch_order(p_branch_order_id uuid, p_facility_id uuid)
returns erp.branch_order
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  o    erp.branch_order;
  v_at uuid := erp.branch_order_acting_at(p_facility_id);
begin
  select * into o from erp.branch_order x
   where x.branch_order_id = p_branch_order_id
     and (v_at is null or v_at in (x.branch_id, x.supplier_id))
     for update;
  if not found then
    raise exception 'no branch order %', p_branch_order_id
      using errcode = 'no_data_found', constraint = 'branch_order_exists';
  end if;
  return o;
end;
$$;

-- The stale check: a change or an approval states the decision the person read.
create or replace function erp.assert_branch_order_unchanged(o erp.branch_order, p_expected_decision_id uuid)
returns void
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_expected_decision_id is null or o.as_of_decision_id <> p_expected_decision_id then
    raise exception 'branch order % has changed since it was read', o.number
      using errcode = 'restrict_violation', constraint = 'branch_order_stale',
            hint = 'Reload it and apply the change again.';
  end if;
end;
$$;

-- The note, canonical or absent; required where p_required.
create or replace function erp.branch_order_note(p_note text, p_required boolean)
returns text
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
declare
  v text := nullif(btrim(p_note), '');
begin
  if v is null and p_required then
    raise exception 'say why'
      using errcode = 'check_violation', constraint = 'branch_order_note_is_stated';
  end if;
  if v is not null and length(v) > 500 then
    raise exception 'a note is at most 500 characters'
      using errcode = 'check_violation', constraint = 'branch_order_note_is_canonical';
  end if;
  return v;
end;
$$;

-- The lines a placement, change or approval states, checked and priced: 1 to 200 of
-- {item_unit_id, quantity} — a pack of an item of the branch's brand, which the supplier
-- supplies (0024, O1), and a quantity of packs as decimal text. Priced at the moment the
-- order was placed, through 0018's seam, which refuses a retired item or pack and a pack with
-- no price (ADR-0027 §8): every line, those added at approval too, is priced at the order's
-- one moment. Read under the item's share lock (in the seam) and then the source's lock,
-- shared, which every source decision takes exclusively, as 0024's pars are: a line waits for
-- a source change in flight and is judged against what it left. Returns them as JSON, in the
-- order given, numbered from 1.
create or replace function erp.branch_order_priced_lines(
  p_lines       jsonb,
  b             erp.facility,
  s             erp.facility,
  p_placed_at   timestamptz
)
returns jsonb
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  v_line   jsonb;
  v_no     integer := 0;
  u        erp.item_unit;
  v_item   erp.item;
  v_source uuid;
  v_code   text;
  p        erp.transfer_price;
  v_qty    numeric;
  v_base   numeric;
  v_amount numeric;
  l_unit   uuid[] := '{}';
  v_out    jsonb := '[]'::jsonb;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 200 then
    raise exception 'an order has 1 to 200 lines'
      using errcode = 'check_violation', constraint = 'branch_order_lines_are_stated';
  end if;
  for v_line in select x.value from jsonb_array_elements(p_lines) as x loop
    v_no := v_no + 1;
    if jsonb_typeof(v_line) <> 'object'
       or coalesce(v_line ->> 'item_unit_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
       or exists (select 1 from jsonb_object_keys(v_line) k where k not in ('item_unit_id', 'quantity')) then
      raise exception 'line %: a line names the pack it orders, by its id, and its quantity, and nothing else', v_no
        using errcode = 'check_violation', constraint = 'branch_order_lines_are_stated';
    end if;
    -- The brand fence first: 0012's own words for a conversion that does not exist.
    select x.* into u
      from erp.item_unit x
      join erp.item i on i.item_id = x.item_id
      join erp.operating_unit ou on ou.brand_id = i.brand_id
     where x.item_unit_id = (v_line ->> 'item_unit_id')::uuid and ou.operating_unit_id = b.operating_unit_id;
    if not found then
      raise exception 'no conversion %', v_line ->> 'item_unit_id' using errcode = 'no_data_found', constraint = 'item_unit_exists';
    end if;
    if u.item_unit_id = any (l_unit) then
      raise exception 'line %: that pack is already on line %', v_no, array_position(l_unit, u.item_unit_id)
        using errcode = 'check_violation', constraint = 'branch_order_line_pack_once',
              hint = 'One line per pack: add the quantities together.';
    end if;

    -- The price at the order's moment; the seam holds the item and the pack under their share
    -- locks to the end of the transaction, so a retirement meanwhile waits.
    p := erp.transfer_price_at(u.item_unit_id, p_placed_at);
    select x.* into v_item from erp.item x where x.item_id = u.item_id;

    perform pg_advisory_xact_lock_shared(hashtextextended('erp.replenishment_source:' || v_item.item_id::text, 0));
    select r.facility_id into v_source from erp.replenishment_source r where r.item_id = v_item.item_id;
    if v_source is distinct from s.facility_id then
      if v_source is null then
        raise exception 'line %: % is supplied by no facility', v_no, v_item.code
          using errcode = 'restrict_violation', constraint = 'branch_order_line_not_supplied',
                hint = 'Its source is set in ordering setup.';
      end if;
      select f.code into v_code from erp.facility f where f.facility_id = v_source;
      raise exception 'line %: % is supplied by %, not %: order it from there', v_no, v_item.code, v_code, s.code
        using errcode = 'restrict_violation', constraint = 'branch_order_line_not_supplied';
    end if;

    if coalesce(jsonb_typeof(v_line -> 'quantity'), '') <> 'string'
       or (v_line ->> 'quantity') !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$' then
      raise exception 'line %: a quantity is decimal text, with up to twelve digits and six decimal places', v_no
        using errcode = 'check_violation', constraint = 'branch_order_line_quantity_is_exact';
    end if;
    v_qty := trim_scale((v_line ->> 'quantity')::numeric);
    if v_qty = 0 then
      raise exception 'line %: a quantity ordered is more than nothing', v_no
        using errcode = 'check_violation', constraint = 'branch_order_line_quantity_is_exact',
              hint = 'To order none of it, leave the line out.';
    end if;
    v_base := v_qty * u.factor;
    if v_base <> round(v_base, 6) or v_base >= 1e12 then
      raise exception 'line %: % % is % in the base unit, past six decimal places or more than any store holds',
        v_no, v_qty, u.unit_key, trim_scale(v_base)
        using errcode = 'check_violation', constraint = 'branch_order_line_base_is_exact',
              hint = 'Order it in a larger pack.';
    end if;
    v_amount := round(v_qty * p.price_minor);
    if v_amount > 100000000000000 then
      raise exception 'line %: % packs at that price is more than one line may carry', v_no, v_qty
        using errcode = 'check_violation', constraint = 'branch_order_line_amount_is_minor_units';
    end if;

    l_unit := array_append(l_unit, u.item_unit_id);
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'line_no', v_no, 'item_unit_id', u.item_unit_id, 'item_id', u.item_id, 'unit_key', u.unit_key,
      'factor', u.factor, 'quantity', v_qty, 'base_quantity', trim_scale(v_base),
      'price_minor', p.price_minor, 'amount_minor', v_amount::bigint));
  end loop;
  return v_out;
end;
$$;

-- An order's lines in force, as {item_unit_id, quantity} text: an approval that changes
-- nothing re-states them through the same checks a placement meets.
create or replace function erp.branch_order_lines_as_stated(o erp.branch_order)
returns jsonb
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_agg(jsonb_build_object('item_unit_id', l.item_unit_id, 'quantity', trim_scale(l.quantity)::text)
                   order by l.line_no)
    from erp.branch_order_line l
   where l.decision_id = o.lines_decision_id;
$$;

create or replace function erp.insert_branch_order_lines(
  p_decision_id uuid, p_kind text, p_branch_order_id uuid, p_lines jsonb
)
returns void
language sql
volatile
set search_path = pg_catalog, pg_temp
as $$
  insert into erp.branch_order_line (
    decision_id, decision_kind, branch_order_id, line_no, item_unit_id, item_id, unit_key, factor,
    quantity, base_quantity, price_minor, amount_minor
  )
  select p_decision_id, p_kind, p_branch_order_id, r.line_no, r.item_unit_id, r.item_id, r.unit_key, r.factor,
         r.quantity, r.base_quantity, r.price_minor, r.amount_minor
    from jsonb_to_recordset(p_lines) as r(line_no integer, item_unit_id uuid, item_id uuid, unit_key text,
                                          factor numeric, quantity numeric, base_quantity numeric,
                                          price_minor bigint, amount_minor bigint);
$$;

-- The order's two facilities, for new work: the branch open (its share lock, so a closure
-- waits) and a branch; the supplier of the branch's brand — checked before anything is said
-- of it, as 0024's pars are — an open warehouse or factory; and the capability admitting new
-- work at both, so a pilot names the branches and the suppliers it covers.
create or replace function erp.assert_branch_order_facilities(p_branch_id uuid, p_supplier_id uuid)
returns erp.facility[]
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  b erp.facility;
  s erp.facility;
begin
  if p_branch_id is null or p_branch_id = erp.org_scope() then
    raise exception 'an order is placed for a branch: choose one'
      using errcode = 'invalid_parameter_value', constraint = 'branch_order_branch_required';
  end if;
  b := erp.assert_facility_open(p_branch_id);
  if b.facility_type <> 'branch' then
    raise exception 'facility % is a %: an order is placed for a branch', b.code, b.facility_type
      using errcode = 'restrict_violation', constraint = 'branch_order_for_a_branch';
  end if;
  if p_supplier_id is null or p_supplier_id = erp.org_scope() then
    raise exception 'a warehouse or a factory supplies branches: choose one'
      using errcode = 'invalid_parameter_value', constraint = 'ordering_facility_required';
  end if;
  if erp.item_facility_brand(p_supplier_id) is distinct from erp.item_facility_brand(b.facility_id) then
    raise exception 'no facility %', p_supplier_id using errcode = 'no_data_found', constraint = 'facility_exists';
  end if;
  s := erp.assert_supplying_facility(p_supplier_id, true);
  perform erp.assert_capability_admits('ordering.branch_orders', b.facility_id);
  perform erp.assert_capability_admits('ordering.branch_orders', s.facility_id);
  return array[b, s];
end;
$$;

-- The decision whose dispatch is in force: the latest, which a reversal sends back to approved.
create or replace function erp.branch_order_dispatch(p_branch_order_id uuid)
returns erp.branch_order_decision
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select d.* from erp.branch_order_decision d
   where d.branch_order_id = p_branch_order_id and d.kind = 'order_dispatched'
   order by d.seq desc
   limit 1;
$$;

-- ---------------------------------------------------------------------------
-- The write routes (CAP-P04, IAM-006) — the runtime's only way in
-- ---------------------------------------------------------------------------

-- Each takes p_facility_id, the facility the person acts at: the order's branch, its
-- supplier, or NULL for the organisation. Each asks read there first, as erp.get_branch_order()
-- does, so whoever decides can confirm their own retry; then the action, on the order's side.
-- Coordinates are asked only acting at the branch (B5), and kept by nothing (B6).

-- A new order: a branch, the warehouse or factory that supplies its items, and 1 to 200 lines.
-- Dated by the supplier's cut-off (ADR-0033 O3), numbered in the supplier's day.
create or replace function erp.place_branch_order(
  p_decision_id     uuid,
  p_branch_order_id uuid,
  p_facility_id     uuid,
  p_branch_id       uuid,
  p_supplier_id     uuid,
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
  fs       erp.facility[];
  b        erp.facility;
  s        erp.facility;
  v_note   text;
  v_day    record;
  v_seq    integer;
  v_number text;
  v_date   date;
  v_lines  jsonb;
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'read', erp.branch_order_acting_at(p_facility_id));
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', erp.branch_order_acting_at(p_facility_id));
  perform erp.assert_branch_order_decision_is_new(p_decision_id);
  perform erp.assert_branch_order_side(p_actor_id, p_facility_id, p_branch_id, p_supplier_id, 'branch', 'write',
                                       p_latitude, p_longitude, p_accuracy_m);
  fs := erp.assert_branch_order_facilities(p_branch_id, p_supplier_id);
  b := fs[1];
  s := fs[2];
  v_note := erp.branch_order_note(p_note, false);

  if p_branch_order_id is null then
    raise exception 'an order is placed with the id it will be known by'
      using errcode = 'not_null_violation', constraint = 'branch_order_id_is_stated';
  end if;
  -- One id, one order: the same id under another decision is a different order, not a retry.
  perform pg_advisory_xact_lock(hashtextextended('erp.branch_order:' || p_branch_order_id::text, 0));
  if exists (select 1 from erp.branch_order o where o.branch_order_id = p_branch_order_id) then
    raise exception 'branch order % is already placed', p_branch_order_id
      using errcode = 'unique_violation', constraint = 'branch_order_placed_once';
  end if;

  -- One waiting order per branch and supplier, under a lock per pair: two placed at once
  -- would both find none.
  perform pg_advisory_xact_lock(hashtextextended('erp.branch_order_pending:' || b.facility_id::text || ':' || s.facility_id::text, 0));
  select o.number into v_number from erp.branch_order o
   where o.branch_id = b.facility_id and o.supplier_id = s.facility_id and o.state = 'pending';
  if found then
    raise exception '% already has an order waiting at %: %', b.code, s.code, v_number
      using errcode = 'restrict_violation', constraint = 'branch_order_one_pending',
            hint = 'Change the waiting order instead.';
  end if;

  -- The number: the supplier's next of its business day, under a lock per supplier, so two
  -- orders placed at once take consecutive numbers. Dated once the lock is held, by
  -- erp.order_day(), which reads the clock under the cut-off's lock (ADR-0033 §6).
  perform pg_advisory_xact_lock(hashtextextended('erp.branch_order_number:' || s.facility_id::text, 0));
  select * into v_day from erp.order_day(s.facility_id);
  v_date := (v_day.placed_at at time zone s.tz_name)::date;
  select coalesce(max(o.day_seq), 0) + 1 into v_seq
    from erp.branch_order o where o.supplier_id = s.facility_id and o.business_date = v_date;
  v_number := s.code || '-BO-' || to_char(v_date, 'YYYYMMDD') || '-'
              || lpad(v_seq::text, greatest(4, length(v_seq::text)), '0');

  v_lines := erp.branch_order_priced_lines(p_lines, b, s, v_day.placed_at);

  insert into erp.branch_order_decision (
    decision_id, kind, branch_order_id, branch_id, supplier_id, state, number, business_date, day_seq,
    for_date, cutoff_decision_id, placed_at, note, actor_id, decided_at
  ) values (
    p_decision_id, 'order_placed', p_branch_order_id, b.facility_id, s.facility_id, 'pending', v_number, v_date, v_seq,
    v_day.for_date, v_day.cutoff_decision_id, v_day.placed_at, v_note, p_actor_id, p_decided_at
  );
  insert into erp.branch_order (
    branch_order_id, branch_id, supplier_id, number, business_date, day_seq, for_date, cutoff_decision_id,
    placed_by, placed_at, placed_decision_id, state, lines_decision_id, as_of_decision_id
  ) values (
    p_branch_order_id, b.facility_id, s.facility_id, v_number, v_date, v_seq, v_day.for_date, v_day.cutoff_decision_id,
    p_actor_id, v_day.placed_at, p_decision_id, 'pending', p_decision_id, p_decision_id
  );
  perform erp.insert_branch_order_lines(p_decision_id, 'order_placed', p_branch_order_id, v_lines);
end;
$$;

-- A waiting order, its lines stated again whole, against the decision the person read. It
-- keeps its number, its day and its price moment (ADR-0033 O3, ADR-0027 §8).
create or replace function erp.change_branch_order(
  p_decision_id          uuid,
  p_facility_id          uuid,
  p_branch_order_id      uuid,
  p_expected_decision_id uuid,
  p_lines                jsonb,
  p_note                 text,
  p_latitude             numeric,
  p_longitude            numeric,
  p_accuracy_m           numeric,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  o       erp.branch_order;
  fs      erp.facility[];
  v_note  text;
  v_lines jsonb;
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'read', erp.branch_order_acting_at(p_facility_id));
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', erp.branch_order_acting_at(p_facility_id));
  perform erp.assert_branch_order_decision_is_new(p_decision_id);
  o := erp.lock_branch_order(p_branch_order_id, p_facility_id);
  perform erp.assert_branch_order_side(p_actor_id, p_facility_id, o.branch_id, o.supplier_id, 'branch', 'write',
                                       p_latitude, p_longitude, p_accuracy_m);
  if o.state <> 'pending' then
    raise exception 'branch order % is %: only a waiting order is changed', o.number, o.state
      using errcode = 'restrict_violation', constraint = 'branch_order_not_pending';
  end if;
  perform erp.assert_branch_order_unchanged(o, p_expected_decision_id);
  fs := erp.assert_branch_order_facilities(o.branch_id, o.supplier_id);
  v_note := erp.branch_order_note(p_note, false);
  v_lines := erp.branch_order_priced_lines(p_lines, fs[1], fs[2], o.placed_at);

  insert into erp.branch_order_decision (
    decision_id, kind, branch_order_id, branch_id, supplier_id, state, note, actor_id, decided_at
  ) values (
    p_decision_id, 'order_changed', o.branch_order_id, o.branch_id, o.supplier_id, 'pending', v_note, p_actor_id, p_decided_at
  );
  perform erp.insert_branch_order_lines(p_decision_id, 'order_changed', o.branch_order_id, v_lines);
  update erp.branch_order
     set lines_decision_id = p_decision_id, as_of_decision_id = p_decision_id, updated_at = now()
   where branch_order_id = o.branch_order_id;
end;
$$;

-- The supplier approves a waiting order, against the decision it read: as it stands
-- (p_lines NULL), or with its lines stated again whole — reduced, raised, added to, or a line
-- left out (B7). Either way the lines are checked and priced again, so nothing is approved
-- that could not now be placed. What is approved is what will be sent.
create or replace function erp.approve_branch_order(
  p_decision_id          uuid,
  p_facility_id          uuid,
  p_branch_order_id      uuid,
  p_expected_decision_id uuid,
  p_lines                jsonb,
  p_note                 text,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  o       erp.branch_order;
  fs      erp.facility[];
  v_note  text;
  v_lines jsonb;
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'read', erp.branch_order_acting_at(p_facility_id));
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', erp.branch_order_acting_at(p_facility_id));
  perform erp.assert_branch_order_decision_is_new(p_decision_id);
  o := erp.lock_branch_order(p_branch_order_id, p_facility_id);
  perform erp.assert_branch_order_side(p_actor_id, p_facility_id, o.branch_id, o.supplier_id, 'supplier', 'approve',
                                       null, null, null);
  if o.state <> 'pending' then
    raise exception 'branch order % is %, not waiting for approval', o.number, o.state
      using errcode = 'restrict_violation', constraint = 'branch_order_not_pending';
  end if;
  perform erp.assert_branch_order_unchanged(o, p_expected_decision_id);
  fs := erp.assert_branch_order_facilities(o.branch_id, o.supplier_id);
  v_note := erp.branch_order_note(p_note, false);
  v_lines := erp.branch_order_priced_lines(coalesce(p_lines, erp.branch_order_lines_as_stated(o)), fs[1], fs[2], o.placed_at);

  insert into erp.branch_order_decision (
    decision_id, kind, branch_order_id, branch_id, supplier_id, state, note, actor_id, decided_at
  ) values (
    p_decision_id, 'order_approved', o.branch_order_id, o.branch_id, o.supplier_id, 'approved', v_note, p_actor_id, p_decided_at
  );
  perform erp.insert_branch_order_lines(p_decision_id, 'order_approved', o.branch_order_id, v_lines);
  update erp.branch_order
     set state = 'approved', lines_decision_id = p_decision_id, as_of_decision_id = p_decision_id, updated_at = now()
   where branch_order_id = o.branch_order_id;
end;
$$;

-- The supplier refuses a waiting order, saying why.
create or replace function erp.reject_branch_order(
  p_decision_id     uuid,
  p_facility_id     uuid,
  p_branch_order_id uuid,
  p_note            text,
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
  v_note text;
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'read', erp.branch_order_acting_at(p_facility_id));
  perform erp.assert_branch_order_decision_is_new(p_decision_id);
  o := erp.lock_branch_order(p_branch_order_id, p_facility_id);
  perform erp.assert_branch_order_side(p_actor_id, p_facility_id, o.branch_id, o.supplier_id, 'supplier', 'approve',
                                       null, null, null);
  if o.state <> 'pending' then
    raise exception 'branch order % is %, not waiting for approval', o.number, o.state
      using errcode = 'restrict_violation', constraint = 'branch_order_not_pending';
  end if;
  v_note := erp.branch_order_note(p_note, true);

  insert into erp.branch_order_decision (
    decision_id, kind, branch_order_id, branch_id, supplier_id, state, note, actor_id, decided_at
  ) values (
    p_decision_id, 'order_rejected', o.branch_order_id, o.branch_id, o.supplier_id, 'rejected', v_note, p_actor_id, p_decided_at
  );
  update erp.branch_order
     set state = 'rejected', as_of_decision_id = p_decision_id, updated_at = now()
   where branch_order_id = o.branch_order_id;
end;
$$;

-- An order stopped, saying why: a waiting one by its branch, which withdraws it; an approved
-- one, not yet sent, by its supplier, which cannot send it. Acting for the organisation, the
-- action is the side's: write for a waiting order, approve for an approved one. Once sent,
-- nothing is cancelled (B3): the dispatch is reversed first.
create or replace function erp.cancel_branch_order(
  p_decision_id     uuid,
  p_facility_id     uuid,
  p_branch_order_id uuid,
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
  o      erp.branch_order;
  v_at   uuid := erp.branch_order_acting_at(p_facility_id);
  v_note text;
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'read', v_at);
  perform erp.assert_branch_order_decision_is_new(p_decision_id);
  o := erp.lock_branch_order(p_branch_order_id, p_facility_id);
  if o.state = 'pending' and v_at is distinct from o.supplier_id then
    perform erp.assert_branch_order_side(p_actor_id, p_facility_id, o.branch_id, o.supplier_id, 'branch', 'write',
                                         p_latitude, p_longitude, p_accuracy_m);
  elsif o.state = 'pending' then
    raise exception 'branch order % is waiting for approval: reject it, saying why', o.number
      using errcode = 'restrict_violation', constraint = 'branch_order_not_approved',
            hint = 'Its branch withdraws a waiting order; its supplier rejects one.';
  elsif o.state = 'approved' and v_at is distinct from o.branch_id then
    perform erp.assert_branch_order_side(p_actor_id, p_facility_id, o.branch_id, o.supplier_id, 'supplier', 'approve',
                                         null, null, null);
  elsif o.state = 'approved' then
    raise exception 'branch order % is approved: its supplier cancels it now', o.number
      using errcode = 'restrict_violation', constraint = 'branch_order_not_pending';
  elsif o.state in ('dispatched', 'received') then
    raise exception 'branch order % is %: nothing is cancelled once sent', o.number, o.state
      using errcode = 'restrict_violation', constraint = 'branch_order_is_sent',
            hint = 'Reverse the dispatch, if it was not sent; then cancel it.';
  else
    raise exception 'branch order % is %, and is not cancelled', o.number, o.state
      using errcode = 'restrict_violation', constraint = 'branch_order_is_finished';
  end if;
  v_note := erp.branch_order_note(p_note, true);

  insert into erp.branch_order_decision (
    decision_id, kind, branch_order_id, branch_id, supplier_id, state, note, actor_id, decided_at
  ) values (
    p_decision_id, 'order_cancelled', o.branch_order_id, o.branch_id, o.supplier_id, 'cancelled', v_note, p_actor_id, p_decided_at
  );
  update erp.branch_order
     set state = 'cancelled', as_of_decision_id = p_decision_id, updated_at = now()
   where branch_order_id = o.branch_order_id;
end;
$$;

-- The supplier sends an approved order, every line as approved (B1, B7): a stock decision of
-- kind dispatch at the supplier, posted through 0020's seam, line for line in the approval's
-- order, so D1 to D4 hold for it — never below zero without an override, which asks approve on
-- stock there. Asks write on stock at the supplier as well as on orders: it moves stock.
create or replace function erp.dispatch_branch_order(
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
  v_note text;
  v_out  jsonb;
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'read', erp.branch_order_acting_at(p_facility_id));
  perform erp.assert_branch_order_decision_is_new(p_decision_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  o := erp.lock_branch_order(p_branch_order_id, p_facility_id);
  perform erp.assert_branch_order_side(p_actor_id, p_facility_id, o.branch_id, o.supplier_id, 'supplier', 'write',
                                       null, null, null);
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'write', erp.branch_order_acting_at(p_facility_id));
  if o.state <> 'approved' then
    raise exception 'branch order % is %: an approved order is sent', o.number, o.state
      using errcode = 'restrict_violation', constraint = 'branch_order_not_approved';
  end if;
  v_note := erp.branch_order_note(p_note, false);

  select jsonb_agg(jsonb_build_object('item_unit_id', l.item_unit_id, 'quantity', trim_scale(l.quantity)::text,
                                      'direction', 'out') order by l.line_no)
    into v_out
    from erp.branch_order_line l where l.decision_id = o.lines_decision_id;
  -- Fixed, and naming no order: a stock reader need not read orders. The order is here.
  perform erp.post_stock(p_decision_id, 'dispatch', o.supplier_id, null, v_out, null,
                         'Sent to a branch against its order', p_override_reason, p_actor_id, p_decided_at);

  insert into erp.branch_order_decision (
    decision_id, kind, branch_order_id, branch_id, supplier_id, state, stock_decision_id, stock_kind,
    note, actor_id, decided_at
  ) values (
    p_decision_id, 'order_dispatched', o.branch_order_id, o.branch_id, o.supplier_id, 'dispatched', p_decision_id, 'dispatch',
    v_note, p_actor_id, p_decided_at
  );
  update erp.branch_order
     set state = 'dispatched', as_of_decision_id = p_decision_id, updated_at = now()
   where branch_order_id = o.branch_order_id;
end;
$$;

-- The branch says what arrived: every line sent, once, as {line_no, short_quantity,
-- damaged_quantity} in the line's pack, as decimal text — "0" where none. What was short goes
-- back into the supplier's stock, as a stock decision of kind return under this decision's
-- id; what arrived damaged stays out, the supplier's loss (B2). Branch stock is not recorded
-- (Q-06). Not new work: the order was accepted, so the capability is asked only by the gate.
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
                                                                   'quantity', v_short::text, 'direction', 'in'));
    else
      l_ret := array_append(l_ret, null::integer);
    end if;
  end loop;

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
end;
$$;

-- The supplier takes back a dispatch recorded by mistake, before any receipt (B3): its stock
-- comes back in at the dispatch's moment, through 0020's reversal — refused once a count has
-- covered it (ADR-0029 §5) — and the order is approved again, to be sent or cancelled.
create or replace function erp.reverse_branch_order_dispatch(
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
  d      erp.branch_order_decision;
  v_note text;
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'read', erp.branch_order_acting_at(p_facility_id));
  perform erp.assert_branch_order_decision_is_new(p_decision_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  o := erp.lock_branch_order(p_branch_order_id, p_facility_id);
  perform erp.assert_branch_order_side(p_actor_id, p_facility_id, o.branch_id, o.supplier_id, 'supplier', 'approve',
                                       null, null, null);
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'write', erp.branch_order_acting_at(p_facility_id));
  if o.state = 'received' then
    raise exception 'branch order % is received: reverse the receipt first', o.number
      using errcode = 'restrict_violation', constraint = 'branch_order_is_received';
  elsif o.state <> 'dispatched' then
    raise exception 'branch order % is %: only a sent order''s dispatch is reversed', o.number, o.state
      using errcode = 'restrict_violation', constraint = 'branch_order_not_dispatched';
  end if;
  v_note := erp.branch_order_note(p_note, true);
  d := erp.branch_order_dispatch(o.branch_order_id);

  perform erp.post_stock(p_decision_id, 'reversal', o.supplier_id, null, null, d.stock_decision_id,
                         v_note, p_override_reason, p_actor_id, p_decided_at);
  insert into erp.branch_order_decision (
    decision_id, kind, branch_order_id, branch_id, supplier_id, state, stock_decision_id, stock_kind,
    reverses_decision_id, note, actor_id, decided_at
  ) values (
    p_decision_id, 'dispatch_reversed', o.branch_order_id, o.branch_id, o.supplier_id, 'approved', p_decision_id, 'reversal',
    d.decision_id, v_note, p_actor_id, p_decided_at
  );
  update erp.branch_order
     set state = 'approved', as_of_decision_id = p_decision_id, updated_at = now()
   where branch_order_id = o.branch_order_id;
end;
$$;

-- The supplier takes back a receipt recorded wrongly (B3): its return, if it had one, goes
-- back out — by an override with a reason, where the goods have since been used — and the order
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

  if r.stock_decision_id is not null then
    perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'write', erp.branch_order_acting_at(p_facility_id));
    perform erp.post_stock(p_decision_id, 'reversal', o.supplier_id, null, null, r.stock_decision_id,
                           v_note, p_override_reason, p_actor_id, p_decided_at);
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

-- ---------------------------------------------------------------------------
-- The reads — gated, as every read here is
-- ---------------------------------------------------------------------------

-- Where a branch order is read from: a branch (its own orders, B4), a warehouse or factory
-- (the orders it supplies), or NULL for the organisation. An office has none.
create or replace function erp.assert_branch_order_read_scope(p_facility_id uuid)
returns void
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_type text;
begin
  if erp.branch_order_acting_at(p_facility_id) is null then
    return;
  end if;
  select f.facility_type into v_type from erp.facility f where f.facility_id = p_facility_id;
  if not found then
    raise exception 'no facility %', p_facility_id using errcode = 'no_data_found', constraint = 'facility_exists';
  end if;
  if v_type not in ('branch', 'warehouse', 'factory') then
    raise exception 'branch orders are read at a branch, at the facility that supplies it, or for the organisation'
      using errcode = 'invalid_parameter_value', constraint = 'branch_order_read_scope';
  end if;
end;
$$;

-- An order's total at the price it was placed at, in halalas: the sum of its lines in force.
create or replace function erp.branch_order_total(p_lines_decision_id uuid)
returns bigint
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(sum(l.amount_minor), 0)::bigint from erp.branch_order_line l where l.decision_id = p_lines_decision_id;
$$;

-- The orders read from a facility, newest placed first, paged by the placement's seq.
create or replace function erp.branch_orders(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_state       text    default null,
  p_before_seq  bigint  default null,
  p_limit       integer default 100
)
returns table (
  branch_order_id uuid, seq bigint, number text, business_date date, for_date date, state text,
  branch_id uuid, branch_code text, branch_name_en text, branch_name_ar text,
  supplier_id uuid, supplier_code text, supplier_name_en text, supplier_name_ar text,
  line_count integer, total_minor bigint, currency text, placed_by uuid, placed_at timestamptz, as_of_decision_id uuid
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_at uuid := erp.branch_order_acting_at(p_facility_id);
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'read', v_at);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', v_at);
  perform erp.assert_branch_order_read_scope(v_at);
  if p_state is not null and p_state not in ('pending', 'approved', 'rejected', 'cancelled', 'dispatched', 'received') then
    raise exception 'an order is pending, approved, rejected, cancelled, dispatched or received'
      using errcode = 'invalid_parameter_value', constraint = 'branch_order_state_is_known';
  end if;
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'a page holds 1 to 500 orders'
      using errcode = 'invalid_parameter_value', constraint = 'branch_order_page_size';
  end if;

  return query
  select o.branch_order_id, d.seq, o.number, o.business_date, o.for_date, o.state,
         b.facility_id, b.code::text, b.name_en, b.name_ar,
         s.facility_id, s.code::text, s.name_en, s.name_ar,
         (select count(*)::integer from erp.branch_order_line l where l.decision_id = o.lines_decision_id),
         erp.branch_order_total(o.lines_decision_id), 'SAR'::text,
         o.placed_by, o.placed_at, o.as_of_decision_id
    from erp.branch_order o
    join erp.branch_order_decision d on d.decision_id = o.placed_decision_id
    join erp.facility b on b.facility_id = o.branch_id
    join erp.facility s on s.facility_id = o.supplier_id
   where (v_at is null or v_at in (o.branch_id, o.supplier_id))
     and (p_state is null or o.state = p_state)
     and (p_before_seq is null or d.seq < p_before_seq)
   order by d.seq desc
   limit p_limit;
end;
$$;

-- One order, whole: its lines in force with what arrived of each, every decision about it,
-- and every receipt with its lines and whether it stands. The read the edge makes to confirm a
-- retried write, and the stamp a change or an approval starts from.
create or replace function erp.get_branch_order(p_actor_id uuid, p_facility_id uuid, p_branch_order_id uuid)
returns table (
  branch_order_id uuid, number text, business_date date, for_date date, cutoff_decision_id uuid, state text,
  branch_id uuid, branch_code text, branch_name_en text, branch_name_ar text,
  supplier_id uuid, supplier_code text, supplier_name_en text, supplier_name_ar text,
  total_minor bigint, currency text, placed_by uuid, placed_at timestamptz,
  lines_decision_id uuid, as_of_decision_id uuid,
  lines jsonb, decisions jsonb, receipts jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_at uuid := erp.branch_order_acting_at(p_facility_id);
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'read', v_at);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', v_at);
  perform erp.assert_branch_order_read_scope(v_at);

  return query
  select o.branch_order_id, o.number, o.business_date, o.for_date, o.cutoff_decision_id, o.state,
         b.facility_id, b.code::text, b.name_en, b.name_ar,
         s.facility_id, s.code::text, s.name_en, s.name_ar,
         erp.branch_order_total(o.lines_decision_id), 'SAR'::text, o.placed_by, o.placed_at,
         o.lines_decision_id, o.as_of_decision_id,
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'line_no', l.line_no, 'item_id', l.item_id, 'code', i.code, 'name_en', i.name_en, 'name_ar', i.name_ar,
                   'base_unit_key', i.base_unit_key, 'item_unit_id', l.item_unit_id, 'unit_key', l.unit_key,
                   'factor', trim_scale(l.factor)::text, 'quantity', trim_scale(l.quantity)::text,
                   'base_quantity', trim_scale(l.base_quantity)::text,
                   'price_minor', l.price_minor, 'amount_minor', l.amount_minor)
                 order by l.line_no), '[]'::jsonb)
            from erp.branch_order_line l
            join erp.item i on i.item_id = l.item_id
           where l.decision_id = o.lines_decision_id),
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'decision_id', d.decision_id, 'seq', d.seq, 'kind', d.kind, 'state', d.state,
                   'lines_stated', exists (select 1 from erp.branch_order_line x where x.decision_id = d.decision_id),
                   'stock_decision_id', d.stock_decision_id, 'reverses_decision_id', d.reverses_decision_id,
                   'note', d.note, 'actor_id', d.actor_id, 'decided_at', d.decided_at, 'recorded_at', d.recorded_at)
                 order by d.seq), '[]'::jsonb)
            from erp.branch_order_decision d where d.branch_order_id = o.branch_order_id),
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'decision_id', d.decision_id, 'actor_id', d.actor_id, 'decided_at', d.decided_at,
                   'stock_decision_id', d.stock_decision_id, 'note', d.note,
                   'reversed_by_decision_id', rv.decision_id, 'reversed_by', rv.actor_id, 'reversed_at', rv.decided_at,
                   'lines', (select jsonb_agg(jsonb_build_object(
                                     'line_no', rl.line_no, 'quantity', trim_scale(rl.quantity)::text,
                                     'short_quantity', trim_scale(rl.short_quantity)::text,
                                     'damaged_quantity', trim_scale(rl.damaged_quantity)::text,
                                     'received_quantity', trim_scale(rl.quantity - rl.short_quantity - rl.damaged_quantity)::text)
                                   order by rl.line_no)
                               from erp.branch_order_receipt_line rl where rl.decision_id = d.decision_id))
                 order by d.seq), '[]'::jsonb)
            from erp.branch_order_decision d
            left join erp.branch_order_decision rv on rv.reverses_decision_id = d.decision_id
           where d.branch_order_id = o.branch_order_id and d.kind = 'order_received')
    from erp.branch_order o
    join erp.facility b on b.facility_id = o.branch_id
    join erp.facility s on s.facility_id = o.supplier_id
   where o.branch_order_id = p_branch_order_id
     and (v_at is null or v_at in (o.branch_id, o.supplier_id));
  if not found then
    raise exception 'no branch order %', p_branch_order_id
      using errcode = 'no_data_found', constraint = 'branch_order_exists';
  end if;
end;
$$;

-- What a branch can order from a supplier: every active pack of every active item the supplier
-- supplies, of the branch's brand, with its transfer price now (NULL where it has none, and
-- it cannot be ordered) and the branch's par for the item, in the base unit (0024, O4). Read at
-- the branch, at the supplier, or for the organisation. The order form's list; the price a
-- line is charged is still the one in force when the order is placed.
create or replace function erp.branch_order_catalogue(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_branch_id   uuid,
  p_supplier_id uuid
)
returns table (
  item_id uuid, code text, item_kind text, base_unit_key text, name_en text, name_ar text,
  item_unit_id uuid, unit_key text, factor numeric, price_minor bigint, par numeric
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_at    uuid := erp.branch_order_acting_at(p_facility_id);
  b       erp.facility;
  v_brand uuid;
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.branch_orders', 'read', v_at);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', v_at);
  if v_at is not null and v_at not in (p_branch_id, p_supplier_id) then
    raise exception 'an order''s items are read at its branch, at its supplier, or for the organisation'
      using errcode = 'invalid_parameter_value', constraint = 'branch_order_read_scope';
  end if;
  select f.* into b from erp.facility f where f.facility_id = p_branch_id and f.facility_type = 'branch';
  if not found then
    raise exception 'no branch %', p_branch_id using errcode = 'no_data_found', constraint = 'facility_exists';
  end if;
  v_brand := erp.item_facility_brand(b.facility_id);
  if erp.item_facility_brand(p_supplier_id) is distinct from v_brand then
    raise exception 'no facility %', p_supplier_id using errcode = 'no_data_found', constraint = 'facility_exists';
  end if;

  return query
  select i.item_id, i.code::text, i.item_kind, i.base_unit_key, i.name_en, i.name_ar,
         u.item_unit_id, u.unit_key::text, trim_scale(u.factor), (erp.transfer_price_in_force(u.item_unit_id, now())).price_minor,
         m.par
    from erp.replenishment_source r
    join erp.item i on i.item_id = r.item_id
    join erp.item_unit u on u.item_id = i.item_id
    left join erp.par_level m on m.facility_id = b.facility_id and m.item_id = i.item_id
   where r.facility_id = p_supplier_id
     and i.brand_id = v_brand
     and i.status = 'active' and u.status = 'active'
   order by i.code collate "C", u.factor, u.unit_key collate "C";
end;
$$;

-- ---------------------------------------------------------------------------
-- The capability (CAP-P01) — registered here, and hidden
-- ---------------------------------------------------------------------------

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('ordering.branch_orders', 'Branch orders', 'طلبات الفروع',
   array['INV-008', 'INV-014', 'MFG-001', 'IAM-006', 'PRG-014'], false, timestamptz '2026-12-15 00:00:00+00');

-- A real database's only role is the administrator (0011). Who else places, approves and
-- sends is the seed's business (0035) and, in a real one, the owner's (ADR-0034).
insert into erp.role_permission (role_key, capability_key, action) values
  ('administrator', 'ordering.branch_orders', 'read'),
  ('administrator', 'ordering.branch_orders', 'write'),
  ('administrator', 'ordering.branch_orders', 'approve');

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

-- erp_app gets no privilege on the four tables: writes through the eight routes, reads through
-- the three gated functions. Not the helpers, the guards or the seam.
grant execute on function
  erp.place_branch_order(uuid, uuid, uuid, uuid, uuid, jsonb, text, numeric, numeric, numeric, uuid, timestamptz),
  erp.change_branch_order(uuid, uuid, uuid, uuid, jsonb, text, numeric, numeric, numeric, uuid, timestamptz),
  erp.approve_branch_order(uuid, uuid, uuid, uuid, jsonb, text, uuid, timestamptz),
  erp.reject_branch_order(uuid, uuid, uuid, text, uuid, timestamptz),
  erp.cancel_branch_order(uuid, uuid, uuid, text, numeric, numeric, numeric, uuid, timestamptz),
  erp.dispatch_branch_order(uuid, uuid, uuid, text, text, uuid, timestamptz),
  erp.receive_branch_order(uuid, uuid, uuid, jsonb, text, numeric, numeric, numeric, uuid, timestamptz),
  erp.reverse_branch_order_dispatch(uuid, uuid, uuid, text, text, uuid, timestamptz),
  erp.reverse_branch_order_receipt(uuid, uuid, uuid, text, text, uuid, timestamptz),
  erp.branch_orders(uuid, uuid, text, bigint, integer),
  erp.get_branch_order(uuid, uuid, uuid),
  erp.branch_order_catalogue(uuid, uuid, uuid, uuid)
to erp_app;

-- erp_read keeps 0002's default SELECT on the four tables, for reporting.

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

-- Policies mirror grants and never widen them (0008's rule): erp_app has no grant here.
do $$
declare
  t text;
begin
  foreach t in array array['branch_order_decision', 'branch_order', 'branch_order_line', 'branch_order_receipt_line'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;
