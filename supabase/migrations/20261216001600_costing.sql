-- 0033 · Costing and stock valuation — what each item's stock at a warehouse or factory is worth,
-- at its moving average, and who set a cost where nothing priced it
--
-- Requirements: INV-019 · INV-006 · INV-007 · MFG-006 · IAM-006 · IAM-008 · CAP-P02 · CAP-P04 ·
-- PRG-014 · INV-P11 (proposed)
-- ADR-0029 · ADR-0032 · ADR-0034 · ADR-0036 · ADR-0042 (proposed) · invariants I-6, I-7, I-8
--
-- Phase 4, module 16. The warehouse kept a moving-average cost in a column beside each stock
-- counter (warehouse_stock.avg_cost, factory_stock.avg_cost, raw_materials.avg_cost), re-averaged
-- by a BEFORE trigger that learnt why stock moved from a session setting, priced a batch at its
-- recipe rather than what it used, and let the accountant overwrite a cost with a reason
-- (docs/estate/process-mapping-costing.md). Written fresh here.
--
-- The owner's decisions of 2026-12-16 (ADR-0042):
--   C1  MOVING AVERAGE, per warehouse or factory and item. Stock coming in with a price is
--       averaged in; stock going out takes the average.
--   C2  A BATCH COSTS WHAT IT USED: the value its ingredients took out, at their averages, is
--       the value of what it made. What the recipe expected stays beside it for a variance.
--   C3  STOCK WITH NO PRICE, opening stock or a count gain of an item never costed, counts at
--       nothing and is listed as having no cost until the accountant sets one per pack, with a
--       reason, which revalues what is on hand.
--   C4  WHO: asked as the module's capability, inventory.costing. In a real database the
--       administrator alone holds it until the owner records otherwise (see ADR-0042 C4).
--
-- THE STOCK LEDGER IS NOT TOUCHED. Costs are PULLED, never pushed: no trigger is added to 0020's
-- tables and erp.post_stock() is not replaced. erp.cost_stock() costs every stock decision not
-- yet costed, oldest seq first, and every costing read and the one costing write call it first,
-- as the bell sweeps for expiry when it is read (0030). Why that order is each item's own order:
-- erp.post_stock() draws a decision's seq while it holds erp.lock_stock()'s key for every item it
-- moves, and holds it to commit, so no later decision about the same facility and item can have
-- been drawn, let alone committed, before an earlier one commits. A decision committed late is
-- therefore always the newest of its items, wherever its seq falls among other items'.
--
-- MONEY IS WHOLE HALALAS. Each facility and item holds a value in halalas; its average is the
-- value over the quantity, kept to six places per base unit only to price stock that comes in
-- while none is held. Every amount rounds half away from zero, as 0023's line amounts do.
--
-- Shipped HIDDEN, as every module is: registered here, no decision recorded.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- A cost set by a person (C3, IAM-008) — append-only
-- ---------------------------------------------------------------------------

create table erp.stock_cost_decision (
  -- UUIDv7, minted by the console (I-1): the idempotency key.
  decision_id   uuid        primary key,
  seq           bigint      generated always as identity constraint stock_cost_decision_seq_key unique,
  kind          text        not null constraint stock_cost_decision_kind_is_known check (kind = 'cost_set'),
  facility_id   uuid        not null constraint stock_cost_decision_facility_exists
                              references erp.facility (facility_id) on delete no action,
  -- THE I-7 SEAM: the pack the cost was stated in, copied whole.
  item_id       uuid        not null,
  item_unit_id  uuid        not null,
  unit_key      text        not null,
  factor        numeric     not null,
  -- Per pack, in halalas, before VAT.
  price_minor   bigint      not null
    constraint stock_cost_decision_price_is_minor_units check (price_minor between 0 and 100000000000),
  reason        text        not null constraint stock_cost_decision_reason_is_stated check (length(btrim(reason)) > 0),
  actor_id      uuid        not null constraint stock_cost_decision_actor_is_a_person
                              references erp.person (person_id) on delete no action,
  decided_at    timestamptz not null,
  recorded_at   timestamptz not null default now(),
  constraint stock_cost_decision_of_item_here unique (decision_id, facility_id, item_id),
  constraint stock_cost_decision_names_a_conversion foreign key (item_unit_id, item_id, unit_key, factor)
    references erp.item_unit (item_unit_id, item_id, unit_key, factor)
);

comment on table erp.stock_cost_decision is
  'Append-only record of every cost a person set for an item at a warehouse or factory (ADR-0042 C3): per pack, in halalas, who, when and why. It revalues what is on hand at that moment.';

create index ix_stock_cost_decision_item on erp.stock_cost_decision (facility_id, item_id, seq);

-- ---------------------------------------------------------------------------
-- Which stock decisions have been costed — append-only, one row per decision
-- ---------------------------------------------------------------------------

-- A count that found what the book said posts no entry, and is still costed: this is how the
-- sweep knows it has looked.
create table erp.stock_costing_log (
  decision_id uuid        primary key constraint stock_costing_log_is_a_stock_decision
                            references erp.stock_decision (decision_id) on delete no action,
  seq         bigint      not null constraint stock_costing_log_seq_key unique,
  costed_at   timestamptz not null default now()
);

comment on table erp.stock_costing_log is
  'Every stock decision erp.cost_stock() has costed, once (ADR-0042). A decision missing here has not yet been costed; the next costing read costs it.';

-- ---------------------------------------------------------------------------
-- The cost ledger (INV-019) — append-only, one row per stock entry and per cost set
-- ---------------------------------------------------------------------------

create table erp.stock_cost_ledger (
  -- The order the costs were worked out in, which for one facility and item is the order of its
  -- decisions.
  cost_entry_id         bigint      generated always as identity primary key,
  facility_id           uuid        not null,
  item_id               uuid        not null,
  -- What was costed: a stock entry, or a person's cost.
  entry_id              bigint      constraint stock_cost_ledger_entry_once unique
                                      constraint stock_cost_ledger_is_a_stock_entry references erp.stock_ledger (entry_id),
  stock_decision_id     uuid,
  cost_decision_id      uuid        constraint stock_cost_ledger_cost_set_once unique,
  movement              text        not null constraint stock_cost_ledger_movement_is_known check (movement in ('in', 'out', 'cost_set')),
  base_quantity         numeric     not null
    constraint stock_cost_ledger_base_is_exact check (base_quantity >= 0 and base_quantity = round(base_quantity, 6)),
  -- Where the value came from: a purchase order's price; what a cash purchase paid (0034); what a batch used; what its dispatch
  -- took; what the entry it reverses carried; the average held; the last average, when none
  -- is held; nothing known; or a person's cost.
  basis                 text        not null constraint stock_cost_ledger_basis_is_known check (
                                      basis in ('purchase', 'cash', 'production', 'dispatch', 'reversal', 'average', 'last_cost', 'none', 'cost_set')),
  -- What moved, in halalas. Never below nothing.
  value_minor           bigint      not null constraint stock_cost_ledger_value_is_minor_units check (value_minor >= 0),
  -- What the rules added to the value beyond what moved (signed): stock that came in against a
  -- shortfall left by an override, a first price taken by stock that had none, stock taken out
  -- past what was held, and a person's cost. value_after = value before ± value_minor + this.
  adjustment_minor      bigint      not null,
  on_hand_after         numeric     not null constraint stock_cost_ledger_on_hand_is_exact check (on_hand_after = round(on_hand_after, 6)),
  value_after_minor     bigint      not null constraint stock_cost_ledger_value_after_is_minor_units check (value_after_minor >= 0),
  -- Halalas per base unit after it, six places; null while the item has never had a cost here.
  unit_cost_after       numeric     constraint stock_cost_ledger_unit_cost_is_exact check (
                                      unit_cost_after >= 0 and unit_cost_after = round(unit_cost_after, 6)),
  costed_at             timestamptz not null default now(),
  constraint stock_cost_ledger_is_one_thing check (
    (entry_id is not null and stock_decision_id is not null and cost_decision_id is null and movement in ('in', 'out')
       and base_quantity > 0 and basis <> 'cost_set')
    or (entry_id is null and stock_decision_id is null and cost_decision_id is not null and movement = 'cost_set'
       and base_quantity = 0 and basis = 'cost_set' and value_minor = 0)),
  -- Nothing is held at nothing or less, so it is worth nothing.
  constraint stock_cost_ledger_nothing_held_is_worth_nothing check (on_hand_after > 0 or value_after_minor = 0),
  constraint stock_cost_ledger_of_a_costed_decision foreign key (stock_decision_id)
    references erp.stock_costing_log (decision_id),
  constraint stock_cost_ledger_cost_set_is_of_this_item foreign key (cost_decision_id, facility_id, item_id)
    references erp.stock_cost_decision (decision_id, facility_id, item_id),
  constraint stock_cost_ledger_item_exists foreign key (item_id) references erp.item (item_id),
  constraint stock_cost_ledger_facility_exists foreign key (facility_id) references erp.facility (facility_id)
);

comment on table erp.stock_cost_ledger is
  'What each stock entry was worth, and each cost a person set (INV-019, ADR-0042): the value that moved, where it came from, and the value and average it left. Never updated or deleted; db-check holds that every value follows from the one before it.';

create index ix_stock_cost_ledger_item on erp.stock_cost_ledger (facility_id, item_id, cost_entry_id);

-- One trigger function for the three logs, in the words db-check's runtime probe reads.
create or replace function erp.costing_log_is_append_only()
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
          hint = 'Set a cost again. What stock was worth, and who said so, is not unmade by deleting the record of it.';
end;
$$;

create trigger stock_cost_decision_append_only
  before update or delete or truncate on erp.stock_cost_decision
  for each statement
  execute function erp.costing_log_is_append_only();

create trigger stock_costing_log_append_only
  before update or delete or truncate on erp.stock_costing_log
  for each statement
  execute function erp.costing_log_is_append_only();

create trigger stock_cost_ledger_append_only
  before update or delete or truncate on erp.stock_cost_ledger
  for each statement
  execute function erp.costing_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The value (I-8) — a projection of the cost ledger, per facility and item
-- ---------------------------------------------------------------------------

create table erp.stock_value (
  facility_id         uuid        not null constraint stock_value_facility_exists
                                    references erp.facility (facility_id) on delete no action,
  item_id             uuid        not null constraint stock_value_item_exists
                                    references erp.item (item_id) on delete no action,
  -- 0020's balance as costed: equal to erp.stock_balance.on_hand once every decision is costed.
  on_hand             numeric     not null constraint stock_value_on_hand_is_exact check (on_hand = round(on_hand, 6)),
  value_minor         bigint      not null constraint stock_value_is_minor_units check (value_minor >= 0),
  unit_cost           numeric     constraint stock_value_unit_cost_is_exact check (unit_cost >= 0 and unit_cost = round(unit_cost, 6)),
  -- I-8: the cost entry that left it so.
  as_of_cost_entry_id bigint      not null constraint stock_value_as_of_cost_entry_id_fkey
                                    references erp.stock_cost_ledger (cost_entry_id),
  updated_at          timestamptz not null default now(),
  constraint stock_value_pkey primary key (facility_id, item_id),
  constraint stock_value_nothing_held_is_worth_nothing check (on_hand > 0 or value_minor = 0)
);

comment on table erp.stock_value is
  'What each item''s stock at a warehouse or factory is worth, in halalas, and its moving average per base unit (ADR-0042): the latest erp.stock_cost_ledger entry for it (I-8). unit_cost null: never costed here.';

create or replace function erp.stock_value_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'a stock value is never deleted: it is its cost ledger''s latest entry (I-8)'
      using errcode = 'restrict_violation', constraint = 'stock_value_never_deleted';
  end if;
  if (new.facility_id, new.item_id) is distinct from (old.facility_id, old.item_id) then
    raise exception 'a stock value stays the value of its facility and item'
      using errcode = 'restrict_violation', constraint = 'stock_value_fixed';
  end if;
  if new.as_of_cost_entry_id <= old.as_of_cost_entry_id then
    raise exception 'a stock value moves only forward through its cost ledger'
      using errcode = 'restrict_violation', constraint = 'stock_value_fixed';
  end if;
  return new;
end;
$$;

create trigger stock_value_is_fixed
  before update or delete on erp.stock_value
  for each row
  execute function erp.stock_value_is_fixed();

create or replace function erp.stock_values_are_never_truncated()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception '% is never deleted: it is its cost ledger''s latest entry (I-8). TRUNCATE denied', tg_table_name
    using errcode = 'restrict_violation';
end;
$$;

create trigger stock_value_never_truncated
  before truncate on erp.stock_value
  for each statement
  execute function erp.stock_values_are_never_truncated();

-- ---------------------------------------------------------------------------
-- The rules — granted to nobody
-- ---------------------------------------------------------------------------

-- One cost entry, applied: works out the value after it from the value before, writes the entry
-- and moves the projection. p_value is what moved (an out's is worked out here when null);
-- p_basis says where an in's value came from, or 'none'.
--
--   OUT of b, with q held worth v:
--     q > b      takes v × b / q, the average                       (basis average)
--     q <= b     takes all v, and the last average for what was past it (adjustment: the excess)
--     no cost    takes nothing                                       (basis none)
--   A reversal's out takes what its target brought in, but never more than is held.
--
--   IN of b worth P:
--     held and costed     v + P
--     none held, or none costed before    the new stock alone carries P, spread over what is
--                         held after it: P × (q + b) / b, nothing if that is nothing or less
--     no price (none)     nothing; an item already costed takes its average instead (average,
--                         last_cost), and only one never costed here takes 'none'
--     unknown             a batch that used something with no cost (C2, C3): nothing, and never
--                         the average, which would invent what the batch was worth; it is
--                         recorded as 'none' and what is held is spread over the value there was
create or replace function erp.apply_cost_entry(
  p_facility_id   uuid,
  p_item_id       uuid,
  p_entry_id      bigint,
  p_decision_id   uuid,
  p_movement      text,
  p_base_quantity numeric,
  p_basis         text,
  p_value         numeric
)
returns erp.stock_cost_ledger
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  s       erp.stock_value;
  q0      numeric := 0;
  v0      numeric := 0;
  u0      numeric;
  q1      numeric;
  v1      numeric;
  u1      numeric;
  v_val   numeric;
  v_basis text := p_basis;
  r       erp.stock_cost_ledger;
begin
  select * into s from erp.stock_value x where x.facility_id = p_facility_id and x.item_id = p_item_id;
  if found then
    q0 := s.on_hand; v0 := s.value_minor; u0 := s.unit_cost;
  end if;

  if v_basis = 'unknown' then
    -- Kept apart from 'none' only to say it is not to take the average (found in review).
    v_basis := 'none';
    if p_movement = 'in' then
      q1 := q0 + p_base_quantity; v_val := 0; v1 := v0;
      u1 := case when u0 is not null and q1 > 0 then round(v1 / q1, 6) else u0 end;
    end if;
  elsif p_movement = 'out' then
    q1 := q0 - p_base_quantity;
    if u0 is null then
      v_basis := 'none'; v_val := 0; v1 := 0;
    elsif q0 > p_base_quantity then
      v_val := round(v0 * p_base_quantity / q0);
      if v_basis = 'reversal' and p_value is not null then
        v_val := least(p_value, v0);
      else
        v_basis := 'average';
      end if;
      v1 := v0 - v_val;
    else
      -- Everything held goes, and what went past it at the last average.
      v_val := v0 + round(u0 * (p_base_quantity - greatest(q0, 0)));
      if v_basis = 'reversal' and p_value is not null then
        v_val := greatest(v0, least(p_value, v_val));
      else
        v_basis := case when q0 > 0 then 'average' else 'last_cost' end;
      end if;
      v1 := 0;
    end if;
    u1 := case when u0 is not null and q1 > 0 then round(v1 / q1, 6) else u0 end;
  else
    q1 := q0 + p_base_quantity;
    if v_basis = 'none' then
      -- Stock with no price of its own.
      if u0 is not null and q0 > 0 then
        v_basis := 'average'; v_val := round(v0 * p_base_quantity / q0);
      elsif u0 is not null then
        v_basis := 'last_cost'; v_val := round(u0 * p_base_quantity);
      else
        v_val := 0;
      end if;
    else
      v_val := p_value;
    end if;
    if v_basis = 'none' then
      v1 := v0;
      u1 := u0;
    elsif u0 is null or q0 <= 0 then
      v1 := case when q1 > 0 then round(v_val * q1 / p_base_quantity) else 0 end;
      u1 := case when q1 > 0 then round(v1 / q1, 6) else round(v_val / p_base_quantity, 6) end;
    else
      v1 := v0 + v_val;
      u1 := round(v1 / q1, 6);
    end if;
  end if;

  insert into erp.stock_cost_ledger (
    facility_id, item_id, entry_id, stock_decision_id, movement, base_quantity, basis,
    value_minor, adjustment_minor, on_hand_after, value_after_minor, unit_cost_after
  ) values (
    p_facility_id, p_item_id, p_entry_id, p_decision_id, p_movement, p_base_quantity, v_basis,
    v_val, v1 - v0 - case p_movement when 'in' then v_val else -v_val end, q1, v1, u1
  )
  returning * into r;

  insert into erp.stock_value (facility_id, item_id, on_hand, value_minor, unit_cost, as_of_cost_entry_id)
  values (p_facility_id, p_item_id, q1, v1, u1, r.cost_entry_id)
  on conflict (facility_id, item_id) do update
    set on_hand = excluded.on_hand,
        value_minor = excluded.value_minor,
        unit_cost = excluded.unit_cost,
        as_of_cost_entry_id = excluded.as_of_cost_entry_id,
        updated_at = now();
  return r;
end;
$$;

-- One stock decision, costed: its outs first, then its ins, so a batch's output is worth what its
-- ingredients took. Each in finds its price by its kind.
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
        -- owner's answer D, 2026-12-16). The amount is as 0034 records it; whether it holds VAT
        -- is ADR-0041's question 1, not this module's.
        select l.amount_minor into v_value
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

-- THE SWEEP. Costs every stock decision not yet costed, oldest seq first, under one lock, so two
-- sweeps never cost one decision twice and a cost set waits for the decisions before it.
-- Returns how many it costed.
create or replace function erp.cost_stock()
returns integer
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  d   erp.stock_decision;
  v_n integer := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.stock_costing', 0));
  for d in
    select x.* from erp.stock_decision x
     where not exists (select 1 from erp.stock_costing_log c where c.decision_id = x.decision_id)
     order by x.seq
  loop
    perform erp.cost_stock_decision(d);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------------------
-- The route — a person's cost (C3)
-- ---------------------------------------------------------------------------

create or replace function erp.assert_stock_cost_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.stock_cost_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.stock_cost_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'stock_cost_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.stock_cost_history() to confirm.';
  end if;
end;
$$;

-- Sets an item's cost at a warehouse or factory, per pack: what is on hand is revalued at it,
-- and stock that comes in while none is held takes it. Stated against the latest cost set here
-- for the item, null where none ever was, so two people setting one cost are answered stale.
create or replace function erp.set_stock_cost(
  p_decision_id          uuid,
  p_facility_id          uuid,
  p_item_unit_id         uuid,
  p_price_minor          bigint,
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
  f        erp.facility;
  u        record;
  s        erp.stock_value;
  q0       numeric := 0;
  v0       numeric := 0;
  v1       numeric;
  r        erp.stock_cost_ledger;
  v_latest uuid;
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.costing', 'write', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.costing', 'read', p_facility_id);
  perform erp.assert_stock_cost_decision_is_new(p_decision_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  f := erp.assert_facility_open(p_facility_id);
  if f.facility_type not in ('warehouse', 'factory') then
    raise exception 'facility % is a %, and holds no stock to cost', f.code, f.facility_type
      using errcode = 'restrict_violation', constraint = 'stock_facility_holds_no_stock';
  end if;

  select x.item_unit_id, x.item_id, x.unit_key, x.factor, i.code into u
    from erp.item_unit x
    join erp.item i on i.item_id = x.item_id
   where x.item_unit_id = p_item_unit_id and x.status = 'active'
     and i.brand_id = erp.item_facility_brand(p_facility_id);
  if not found then
    raise exception 'no conversion %', p_item_unit_id using errcode = 'no_data_found', constraint = 'item_unit_exists';
  end if;
  if p_price_minor is null or p_price_minor not between 0 and 100000000000 then
    raise exception 'a cost is a whole number of halalas, 0 to 1,000,000,000 riyals a pack'
      using errcode = 'check_violation', constraint = 'stock_cost_decision_price_is_minor_units';
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a cost states why it was set'
      using errcode = 'check_violation', constraint = 'stock_cost_decision_reason_is_stated';
  end if;

  -- What is held is what every decision so far left, so no movement lands between the cost and
  -- the stock it prices: the item's stock key, then the sweep.
  perform erp.lock_stock(array[f.facility_id], array[u.item_id]);
  perform erp.cost_stock();

  select d.decision_id into v_latest
    from erp.stock_cost_decision d
   where d.facility_id = f.facility_id and d.item_id = u.item_id
   order by d.seq desc limit 1;
  if v_latest is distinct from p_expected_decision_id then
    raise exception 'the cost of % here has been set since it was read', u.code
      using errcode = 'restrict_violation', constraint = 'stock_cost_stale',
            hint = 'Reload it and set the cost again.';
  end if;

  insert into erp.stock_cost_decision (
    decision_id, kind, facility_id, item_id, item_unit_id, unit_key, factor, price_minor, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'cost_set', f.facility_id, u.item_id, u.item_unit_id, u.unit_key, u.factor, p_price_minor,
    btrim(p_reason), p_actor_id, p_decided_at
  );

  select * into s from erp.stock_value x where x.facility_id = f.facility_id and x.item_id = u.item_id;
  if found then
    q0 := s.on_hand; v0 := s.value_minor;
  end if;
  v1 := case when q0 > 0 then round(q0 * p_price_minor / u.factor) else 0 end;

  insert into erp.stock_cost_ledger (
    facility_id, item_id, cost_decision_id, movement, base_quantity, basis,
    value_minor, adjustment_minor, on_hand_after, value_after_minor, unit_cost_after
  ) values (
    f.facility_id, u.item_id, p_decision_id, 'cost_set', 0, 'cost_set',
    0, v1 - v0, q0, v1, round(p_price_minor / u.factor, 6)
  )
  returning * into r;

  insert into erp.stock_value (facility_id, item_id, on_hand, value_minor, unit_cost, as_of_cost_entry_id)
  values (f.facility_id, u.item_id, q0, v1, r.unit_cost_after, r.cost_entry_id)
  on conflict (facility_id, item_id) do update
    set value_minor = excluded.value_minor,
        unit_cost = excluded.unit_cost,
        as_of_cost_entry_id = excluded.as_of_cost_entry_id,
        updated_at = now();
end;
$$;

-- ---------------------------------------------------------------------------
-- Reads — each costs what is not yet costed first
-- ---------------------------------------------------------------------------

-- What stock is worth: one row per warehouse or factory and item ever costed there, at one
-- facility or, named null, at every one the person may read organisation-wide. unit_cost is in
-- halalas per base unit, six places; null where the item has never had a cost there (C3), which
-- is the "no cost" list. cost_decision_id is the latest cost a person set: a set's stamp.
create or replace function erp.stock_valuation(
  p_actor_id    uuid,
  p_facility_id uuid
)
returns table (
  facility_id uuid, facility_code text, item_id uuid, code text, item_kind text, base_unit_key text,
  name_en text, name_ar text, item_status text, on_hand numeric, value_minor bigint, unit_cost numeric,
  has_cost boolean, cost_decision_id uuid, as_of_cost_entry_id bigint, updated_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_brand uuid;
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.costing', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  v_brand := erp.item_facility_brand(p_facility_id);
  perform erp.cost_stock();

  return query
  select v.facility_id, f.code::text, i.item_id, i.code::text, i.item_kind, i.base_unit_key::text,
         i.name_en, i.name_ar, i.status, trim_scale(v.on_hand), v.value_minor, trim_scale(v.unit_cost),
         v.unit_cost is not null,
         (select d.decision_id from erp.stock_cost_decision d
           where d.facility_id = v.facility_id and d.item_id = v.item_id order by d.seq desc limit 1),
         v.as_of_cost_entry_id, v.updated_at
    from erp.stock_value v
    join erp.facility f on f.facility_id = v.facility_id
    join erp.item i on i.item_id = v.item_id
   where (p_facility_id is null or v.facility_id = p_facility_id)
     and (v_brand is null or i.brand_id = v_brand)
   order by f.code collate "C", i.code collate "C";
end;
$$;

-- An item's cost card here, newest first: every stock entry costed and every cost set, with what
-- moved, where its value came from and what it left. Paged by cost_entry_id.
create or replace function erp.stock_cost_history(
  p_actor_id        uuid,
  p_facility_id     uuid,
  p_item_id         uuid,
  p_before_entry_id bigint  default null,
  p_limit           integer default 100
)
returns table (
  cost_entry_id bigint, movement text, kind text, stock_decision_id uuid, cost_decision_id uuid,
  occurred_at timestamptz, base_quantity numeric, basis text, value_minor bigint, adjustment_minor bigint,
  on_hand_after numeric, value_after_minor bigint, unit_cost_after numeric,
  unit_key text, price_minor bigint, reason text, actor_id uuid, costed_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_brand uuid;
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.costing', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'a page holds 1 to 500 entries'
      using errcode = 'invalid_parameter_value', constraint = 'stock_page_size';
  end if;
  v_brand := erp.item_facility_brand(p_facility_id);
  if not exists (select 1 from erp.item i where i.item_id = p_item_id and i.brand_id = v_brand) then
    raise exception 'no item %', p_item_id using errcode = 'no_data_found', constraint = 'item_exists';
  end if;
  perform erp.cost_stock();

  return query
  select c.cost_entry_id, c.movement, coalesce(sd.kind, cd.kind), c.stock_decision_id, c.cost_decision_id,
         coalesce(sd.occurred_at, cd.decided_at), trim_scale(c.base_quantity), c.basis, c.value_minor,
         c.adjustment_minor, trim_scale(c.on_hand_after), c.value_after_minor, trim_scale(c.unit_cost_after),
         cd.unit_key, cd.price_minor, coalesce(cd.reason, sd.reason), coalesce(cd.actor_id, sd.actor_id), c.costed_at
    from erp.stock_cost_ledger c
    left join erp.stock_decision sd on sd.decision_id = c.stock_decision_id
    left join erp.stock_cost_decision cd on cd.decision_id = c.cost_decision_id
   where c.facility_id = p_facility_id and c.item_id = p_item_id
     and (p_before_entry_id is null or c.cost_entry_id < p_before_entry_id)
   order by c.cost_entry_id desc
   limit p_limit;
end;
$$;

-- ---------------------------------------------------------------------------
-- The capability (CAP-P01) — registered here, and hidden
-- ---------------------------------------------------------------------------

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('inventory.costing', 'Costing and stock valuation', 'التكاليف وتقييم المخزون',
   array['INV-019', 'INV-006', 'MFG-006', 'IAM-006', 'PRG-014'], false, timestamptz '2026-12-16 00:00:00+00');

-- A real database's only role is the administrator (0011). Who else reads and sets costs is the
-- seed's business (0035) and, in a real one, the owner's (ADR-0042 C4).
insert into erp.role_permission (role_key, capability_key, action) values
  ('administrator', 'inventory.costing', 'read'),
  ('administrator', 'inventory.costing', 'write');

-- Whatever stock a database already holds is costed now. A fresh build's seed comes after this,
-- and the first costing read costs it.
select erp.cost_stock();

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

-- erp_app gets no privilege on the four tables: the one write route and the two gated reads.
-- Not the rules, the sweep or the guards.
grant execute on function
  erp.set_stock_cost(uuid, uuid, uuid, bigint, uuid, text, uuid, timestamptz),
  erp.stock_valuation(uuid, uuid),
  erp.stock_cost_history(uuid, uuid, uuid, bigint, integer)
to erp_app;

-- erp_read keeps 0002's default SELECT on the four tables, for reporting. Read straight, they
-- hold only what has been costed so far.

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['stock_cost_decision', 'stock_costing_log', 'stock_cost_ledger', 'stock_value'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;
