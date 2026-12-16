-- 0070 · Branch stock, step 1 — a branch's closing time, its business day, and stock at a branch
--
-- Requirements: INV-003 · INV-006 · INV-007 · INV-008 · INV-009 · CAP-P02 · CAP-P04
-- ADR-0029 (§8, question 6) · ADR-0080 (proposed) · Q-06 · invariants I-1, I-6, I-7, I-8
-- docs/program/feature-gap-plan.md, Wave 3 steps 1 and 2
--
-- Until now the stock seam refused every branch by name (stock_branch_business_day_undecided):
-- a calendar date stamped on an append-only ledger can never be re-dated, and a branch's
-- business day was undecided (Q-06). The owner decided it on 2026-12-16: A BRANCH'S BUSINESS DAY
-- ENDS AT ITS CLOSING TIME, so a branch open past midnight keeps one business day until it
-- closes. This migration records that rule and admits branches to the seam:
--
--   * A CLOSING TIME PER BRANCH, as a decision in an append-only log and a projection, as 0024's
--     cut-offs are. It is never cleared: once a branch may hold stock, every moment there needs
--     a day. Each decision is in force from the moment it was made (effective_at), so a moment
--     stated late is dated by the closing time in force THEN, never by today's.
--   * THE RULE (erp.branch_day_for). A closing time before noon is after midnight: business day
--     D runs from D's closing... to D+1's, i.e. a moment up to and including the closing time
--     belongs to the day before. A closing time from noon closes the same evening: a moment after
--     it belongs to the next day. The closing moment itself always belongs to the day it closes,
--     so a count stated at it closes that day and a movement after it opens the next.
--   * A CHANGE NEVER MOVES TODAY. A closing time is refused if, at the moment it is set, the new
--     time would give a different business day from the old (branch_closing_moves_the_day): both
--     rules then agree at the switch, so the day never runs backwards across it.
--   * THE SEAM ADMITS A BRANCH for counts, adjustments, waste, damage, expiry and their reversals
--     only. Receipts, dispatches, returns and production stay a warehouse's or a factory's
--     (stock_kind_not_at_branch). A branch with no closing time in force at the moment is refused
--     (branch_closing_time_unset). Every branch movement also asks write on a capability of its
--     own, inventory.branch_stock, registered HIDDEN: branch stock is switched on apart from the
--     warehouse's and the factory's, and nobody records any before it is.
--   * Nothing else changes: an office still holds no stock, and purchase orders, cash purchases,
--     the opening import and stock minimums keep refusing a branch by their own checks.
--
-- Branches see quantities, never costs (gap 74): the stock reads carry no cost, and 0033's
-- valuation is read under its own right, which no branch role holds.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- The capability (CAP-P01) — registered, and hidden
-- ---------------------------------------------------------------------------

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('inventory.branch_stock', 'Branch stock', 'مخزون الفروع',
   array['INV-003', 'INV-006', 'INV-007', 'INV-008', 'INV-009', 'PRG-014'], false,
   timestamptz '2026-12-16 00:00:00+00');

-- A real database's only role is the administrator (0011). Write records stock at a branch, and
-- organisation-wide sets a closing time; approve is the override of negative stock there (D1).
-- Who else holds what is the seed's business.
insert into erp.role_permission (role_key, capability_key, action) values
  ('administrator', 'inventory.branch_stock', 'read'),
  ('administrator', 'inventory.branch_stock', 'write'),
  ('administrator', 'inventory.branch_stock', 'approve');

-- ---------------------------------------------------------------------------
-- The closing time — a decision log and its projection
-- ---------------------------------------------------------------------------

create table erp.branch_closing_decision (
  decision_id  uuid        primary key,
  seq          bigint      generated always as identity constraint branch_closing_decision_seq_key unique,
  kind         text        not null
    constraint branch_closing_decision_kind_is_known check (kind = 'closing_set'),
  facility_id  uuid        not null constraint branch_closing_decision_facility_exists
                             references erp.facility (facility_id) on delete no action,
  -- 'HH:MM', 00:00 to 23:59, in the branch's own time zone (fixed for good by 0019).
  closing      time(0)     not null
    constraint branch_closing_is_valid check (extract(second from closing) = 0),
  -- From when it is in force: the clock when it was recorded, never earlier than decided_at.
  -- A moment at or after it is dated by this closing time, until the next decision's.
  effective_at timestamptz not null,
  reason       text        not null constraint branch_closing_reason_is_stated check (length(btrim(reason)) > 0),
  actor_id     uuid        not null constraint branch_closing_decision_actor_is_a_person
                             references erp.person (person_id) on delete no action,
  decided_at   timestamptz not null,
  recorded_at  timestamptz not null default now(),
  constraint branch_closing_decision_at_facility unique (decision_id, facility_id),
  constraint branch_closing_decision_moment_is_unique unique (facility_id, effective_at)
);

comment on table erp.branch_closing_decision is
  'Append-only record of every closing time set at a branch (Q-06, ADR-0080): a branch''s business day ends at its closing time, each decision in force from effective_at.';

create index ix_branch_closing_decision_facility on erp.branch_closing_decision (facility_id, effective_at);

create table erp.branch_closing (
  facility_id       uuid        primary key constraint branch_closing_facility_exists
                                  references erp.facility (facility_id) on delete no action,
  closing           time(0)     not null,
  as_of_decision_id uuid        not null constraint branch_closing_as_of_decision_id_fkey
                                  references erp.branch_closing_decision (decision_id),
  updated_at        timestamptz not null default now(),
  constraint branch_closing_stamp_is_its_decision foreign key (as_of_decision_id, facility_id)
    references erp.branch_closing_decision (decision_id, facility_id)
);

comment on table erp.branch_closing is
  'The closing time in force at each branch: the latest erp.branch_closing_decision about it (I-8, db-check branch-closings-match-their-decisions). No row: the branch holds no stock.';

-- ---------------------------------------------------------------------------
-- Guard triggers — they bind every writer, the owner and the seed included
-- ---------------------------------------------------------------------------

create or replace function erp.branch_closing_log_is_append_only()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception
    '% is append-only (INV-007): % denied on %',
    tg_table_name, tg_op, tg_table_name
    using errcode = 'restrict_violation',
          hint = 'Record a further decision. Which day a moment at a branch belongs to is never unmade.';
end;
$$;

create trigger branch_closing_decision_append_only
  before update or delete or truncate on erp.branch_closing_decision
  for each statement
  execute function erp.branch_closing_log_is_append_only();

create or replace function erp.branch_closing_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: a closing time is changed, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception '% is never deleted: a closing time is changed, by a decision', tg_table_name
      using errcode = 'restrict_violation', constraint = 'branch_closing_never_deleted';
  end if;
  if new.facility_id is distinct from old.facility_id then
    raise exception 'a closing time stays the closing time of its branch'
      using errcode = 'restrict_violation', constraint = 'branch_closing_fixed';
  end if;
  return new;
end;
$$;

create trigger branch_closing_is_fixed
  before update or delete on erp.branch_closing
  for each row
  execute function erp.branch_closing_is_fixed();
create trigger branch_closing_never_truncated
  before truncate on erp.branch_closing
  for each statement
  execute function erp.branch_closing_is_fixed();

-- ---------------------------------------------------------------------------
-- The rule — granted to nobody but the seam and db-check's owner
-- ---------------------------------------------------------------------------

-- Q-06 as the owner answered it. A closing time before noon is after midnight; from noon, the
-- same evening. The closing moment belongs to the day it closes. Immutable: a pure function of
-- the moment, the zone and the time.
create or replace function erp.branch_day_for(p_at timestamptz, p_tz_name text, p_closing time)
returns date
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select case
           when p_closing < time '12:00'
             then (p_at at time zone p_tz_name)::date
                  - case when (p_at at time zone p_tz_name)::time <= p_closing then 1 else 0 end
           else (p_at at time zone p_tz_name)::date
                  + case when (p_at at time zone p_tz_name)::time > p_closing then 1 else 0 end
         end
$$;

-- The moment business day D closes: the inverse of the rule, at its edge.
create or replace function erp.branch_day_closes_at(p_day date, p_tz_name text, p_closing time)
returns timestamptz
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select ((p_day + case when p_closing < time '12:00' then 1 else 0 end) + p_closing) at time zone p_tz_name
$$;

-- The closing time in force at a branch at a moment: the latest decision in force by then, or
-- none. Read by the seam under the branch's closing lock, and by db-check.
create or replace function erp.branch_closing_at(p_facility_id uuid, p_at timestamptz)
returns time
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select d.closing
    from erp.branch_closing_decision d
   where d.facility_id = p_facility_id and d.effective_at <= p_at
   order by d.effective_at desc
   limit 1
$$;

create or replace function erp.assert_branch_closing_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.branch_closing_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.branch_closing_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'branch_closing_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.branch_closings() to confirm.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- The route — the runtime's only way to set one
-- ---------------------------------------------------------------------------

-- Organisation-wide, as 0024's cut-offs are the administrator's. 'HH:MM' text, matched by one
-- pattern and never parsed loosely. p_expected_decision_id is the decision the person read, or
-- NULL for a branch that never had one.
create or replace function erp.set_branch_closing(
  p_decision_id          uuid,
  p_facility_id          uuid,
  p_closing              text,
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
  f         erp.facility;
  c         erp.branch_closing;
  v_closing time(0);
  v_at      timestamptz;
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.branch_stock', 'write', null);
  perform erp.assert_branch_closing_decision_is_new(p_decision_id);
  if p_facility_id is null or p_facility_id = erp.org_scope() then
    raise exception 'a closing time is a branch''s: choose one'
      using errcode = 'invalid_parameter_value', constraint = 'branch_closing_facility_required';
  end if;
  f := erp.assert_facility_open(p_facility_id);
  if f.facility_type <> 'branch' then
    raise exception 'facility % is a %: only a branch has a closing time', f.code, f.facility_type
      using errcode = 'restrict_violation', constraint = 'branch_closing_is_a_branchs';
  end if;
  if p_closing is null or p_closing !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'a closing time is a time of day, from 00:00 to 23:59'
      using errcode = 'check_violation', constraint = 'branch_closing_is_valid';
  end if;
  v_closing := p_closing::time(0);
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a closing time states why it was set'
      using errcode = 'check_violation', constraint = 'branch_closing_reason_is_stated';
  end if;

  -- Taken exclusive here and shared by the seam, so a movement in flight is dated before or
  -- after the change, never between.
  perform pg_advisory_xact_lock(hashtextextended('erp.branch_closing:' || f.facility_id::text, 0));
  select * into c from erp.branch_closing x where x.facility_id = f.facility_id for update;
  if c.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'the closing time at % has changed since it was read', f.code
      using errcode = 'restrict_violation', constraint = 'branch_closing_stale',
            hint = 'Reload it and apply the change again.';
  end if;
  if c.closing is not distinct from v_closing then
    raise exception 'the closing time at % is already %', f.code, p_closing
      using errcode = 'restrict_violation', constraint = 'branch_closing_unchanged';
  end if;

  v_at := greatest(clock_timestamp(), p_decided_at);
  if c.closing is not null
     and erp.branch_day_for(v_at, f.tz_name, c.closing) <> erp.branch_day_for(v_at, f.tz_name, v_closing) then
    raise exception 'at % it is business day % by the closing time in force, and would be % by %: a change never moves the day the branch is in',
      erp.stock_moment(v_at, f.tz_name), erp.branch_day_for(v_at, f.tz_name, c.closing),
      erp.branch_day_for(v_at, f.tz_name, v_closing), p_closing
      using errcode = 'restrict_violation', constraint = 'branch_closing_moves_the_day',
            hint = 'Make the change while both closing times give the same day: outside the hours between them.';
  end if;

  insert into erp.branch_closing_decision (decision_id, kind, facility_id, closing, effective_at, reason, actor_id, decided_at)
  values (p_decision_id, 'closing_set', f.facility_id, v_closing, v_at, btrim(p_reason), p_actor_id, p_decided_at);
  insert into erp.branch_closing (facility_id, closing, as_of_decision_id)
  values (f.facility_id, v_closing, p_decision_id)
  on conflict (facility_id) do update
    set closing = excluded.closing, as_of_decision_id = excluded.as_of_decision_id, updated_at = now();
end;
$$;

-- ---------------------------------------------------------------------------
-- The read
-- ---------------------------------------------------------------------------

-- Every open or closed branch of the brand read at, with the closing time in force, if any, and
-- the business day it is now. Asked with no facility (organisation-wide) or at one branch, which
-- then reads only itself, as its workers need its day and nothing of another's.
create or replace function erp.branch_closings(p_actor_id uuid, p_facility_id uuid default null)
returns table (
  facility_id uuid, code text, name_en text, name_ar text, status text, tz_name text,
  closing text, as_of_decision_id uuid, effective_at timestamptz, business_day date
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.branch_stock', 'read', p_facility_id);
  return query
  select f.facility_id, f.code::text, f.name_en, f.name_ar, f.status, f.tz_name,
         left(c.closing::text, 5), c.as_of_decision_id, d.effective_at,
         case when c.closing is null then null else erp.branch_day_for(now(), f.tz_name, c.closing) end
    from erp.facility f
    left join erp.branch_closing c on c.facility_id = f.facility_id
    left join erp.branch_closing_decision d on d.decision_id = c.as_of_decision_id
   where f.facility_type = 'branch'
     and (p_facility_id is null or p_facility_id = erp.org_scope() or f.facility_id = p_facility_id)
   order by f.code collate "C";
end;
$$;

-- ---------------------------------------------------------------------------
-- The seam, admitting a branch (0042's, copied whole; BRANCH marks what changed)
-- ---------------------------------------------------------------------------

-- BRANCH: which right a stock route asks at a facility. A branch's stock is its own capability,
-- so a branch worker writes it without holding the warehouse's write (IAM-003's control in 070
-- stands). Anything that is not a branch, a missing facility included, asks inventory.stock,
-- whose gate then answers as it always has.
create or replace function erp.stock_right_at(p_facility_id uuid)
returns text
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select case when exists (select 1 from erp.facility f where f.facility_id = p_facility_id and f.facility_type = 'branch')
              then 'inventory.branch_stock' else 'inventory.stock' end
$$;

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
      -- BRANCH: the override is asked on branch stock's own right there.
      perform erp.assert_permitted(p_actor_id, erp.stock_right_at(f.facility_id), 'approve', f.facility_id);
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
-- The three write routes, asking the right of the facility they act at (BRANCH)
-- ---------------------------------------------------------------------------

-- 0020's, otherwise unchanged.
create or replace function erp.record_stock_adjustment(
  p_decision_id     uuid,
  p_facility_id     uuid,
  p_kind            text,
  p_occurred_at     timestamptz,
  p_lines           jsonb,
  p_reason          text,
  p_override_reason text,
  p_actor_id        uuid,
  p_decided_at      timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, erp.stock_right_at(p_facility_id), 'write', p_facility_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  if p_kind is null or p_kind not in ('adjustment', 'waste', 'damage', 'expiry') then
    raise exception 'this records an adjustment, a waste, a damage or an expiry'
      using errcode = 'check_violation', constraint = 'stock_decision_kind_is_known';
  end if;
  perform erp.post_stock(p_decision_id, p_kind, p_facility_id, p_occurred_at, p_lines, null,
                         p_reason, p_override_reason, p_actor_id, p_decided_at);
end;
$$;

-- 0020's, otherwise unchanged.
create or replace function erp.record_stock_count(
  p_decision_id uuid,
  p_facility_id uuid,
  p_counted_at  timestamptz,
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
begin
  perform erp.assert_permitted(p_actor_id, erp.stock_right_at(p_facility_id), 'write', p_facility_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  perform erp.post_stock(p_decision_id, 'count', p_facility_id, p_counted_at, p_lines, null,
                         p_reason, null, p_actor_id, p_decided_at);
end;
$$;

-- 0028's, otherwise unchanged.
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
    elsif v_kind in ('dispatch', 'return') then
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

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

-- erp_app gets no privilege on the two tables: it writes through the route and reads through
-- the gated read. Not the rule, the helpers or the guards.
grant execute on function
  erp.set_branch_closing(uuid, uuid, text, uuid, text, uuid, timestamptz),
  erp.branch_closings(uuid, uuid)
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
  foreach t in array array['branch_closing_decision', 'branch_closing'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;
