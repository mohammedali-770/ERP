-- 0029 · Lots and expiry — a lot rule per item, lots at every warehouse and factory, and which
-- lot each movement took
--
-- Requirements: INV-004 · INV-012 · MFG-007 · MFG-008 · INV-006 · INV-007 · IAM-006 · IAM-008 ·
-- CAP-P02 · CAP-P04 · PRG-014
-- ADR-0029 · ADR-0032 · ADR-0034 · ADR-0036 · ADR-0037 (proposed) · invariants I-6, I-7, I-8
--
-- Phase 4, module 14. The warehouse kept lots for the factory's items alone, learnt why stock
-- moved from a session setting read by a trigger on its stock counter, and let an order take an
-- expired lot when nothing else was left (docs/estate/process-mapping-lots-and-expiry.md).
-- Written fresh here.
--
-- The owner's decisions of 2026-12-16 (ADR-0037):
--   L1  EVERY WAREHOUSE AND FACTORY: what is made and what is bought. A purchase receipt line
--       states the expiry on the supplier's label.
--   L2  A RULE PER ITEM, as a recorded decision: a warning period, and for an item a recipe
--       makes a shelf life in days. A batch's lot expires on its day plus that shelf life.
--   L3  FIRST EXPIRY FIRST OUT, automatically, every lot taken recorded against the movement.
--       An expired lot is never dispatched or used in a batch; it is written off, from its lot.
--   L4  THE BELL, at the warning period and at expiry. Step 1b; nothing here rings.
--
-- EVERY MOVEMENT ALREADY PASSES ONE SEAM, erp.post_stock() (ADR-0029). It is replaced whole once
-- more, with two changes marked LOTS: what a line may say of its lots, and the allocation, under
-- the stock key lock it already holds. Every rule it meets is 0020's, in 0020's order and words.
--
-- THE LOTS HOLD THE STOCK ABOVE ZERO. For every facility and item, the lots add up to the balance
-- when it is positive and to nothing otherwise: a movement in first fills any shortfall a D1
-- override left, and a movement out takes from the lots only what they hold. So a lot never goes
-- below nothing, and the override's shortfall stays where 0020 put it, in the balance.
--
-- The capability is inventory.stock's and inventory.items's: lots are read with stock, rules
-- set with the item master. Nothing new to switch on.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- The lot rule's decision log (L2, IAM-008) — append-only
-- ---------------------------------------------------------------------------

create table erp.lot_rule_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key.
  decision_id     uuid        primary key,
  seq             bigint      generated always as identity constraint lot_rule_decision_seq_key unique,
  kind            text        not null
    constraint lot_rule_decision_kind_is_known check (kind in ('lot_rule_set', 'lot_rule_cleared')),
  item_id         uuid        not null constraint lot_rule_decision_item_exists
                                references erp.item (item_id) on delete no action,
  -- How many days before its expiry a lot is told about (L4): 0 tells only at expiry.
  warning_days    integer
    constraint lot_rule_warning_days_is_valid check (warning_days between 0 and 365),
  -- For an item of a kind a recipe makes, and nothing else: a batch's lot expires on its business
  -- day plus this, and a batch of an item without one is refused. A bought-in item's expiry is
  -- on its label.
  shelf_life_days integer
    constraint lot_rule_shelf_life_is_valid check (shelf_life_days between 1 and 3650),
  reason          text        not null constraint lot_rule_reason_is_stated check (length(btrim(reason)) > 0),
  -- B-11: never nulled, never cascaded.
  actor_id        uuid        not null constraint lot_rule_decision_actor_is_a_person
                                references erp.person (person_id) on delete no action,
  decided_at      timestamptz not null,
  recorded_at     timestamptz not null default now(),
  constraint lot_rule_decision_states_its_rule check (
    case kind
      when 'lot_rule_set' then warning_days is not null
      else warning_days is null and shelf_life_days is null
    end),
  -- The target for the projection's stamp: a rule names a decision about ITS item.
  constraint lot_rule_decision_about unique (decision_id, item_id)
);

comment on table erp.lot_rule_decision is
  'Append-only record of every lot rule set or cleared for an item (INV-012, MFG-007, ADR-0037 §2): the warning period, the shelf life of an item a recipe makes, who, when and why.';

create index ix_lot_rule_decision_item on erp.lot_rule_decision (item_id, seq);

-- In the words db-check's runtime probe reads, as 0020's.
create or replace function erp.lot_log_is_append_only()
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
          hint = 'A rule is set again or cleared, and a lot moves only by a further stock decision. What was decided, and which lot a movement took, is not unmade by deleting the record of it.';
end;
$$;

create trigger lot_rule_decision_append_only
  before update or delete or truncate on erp.lot_rule_decision
  for each statement
  execute function erp.lot_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The lot rule (I-8) — a projection of its decisions, per item
-- ---------------------------------------------------------------------------

create table erp.lot_rule (
  item_id           uuid        not null constraint lot_rule_pkey primary key
                                  constraint lot_rule_item_exists references erp.item (item_id) on delete no action,
  -- Empty once cleared. The row stays, so its stamp still names the decision that cleared it.
  warning_days      integer
    constraint lot_rule_warning_days_is_valid check (warning_days between 0 and 365),
  shelf_life_days   integer
    constraint lot_rule_shelf_life_is_valid check (shelf_life_days between 1 and 3650),
  as_of_decision_id uuid        not null constraint lot_rule_as_of_decision_id_fkey
                                  references erp.lot_rule_decision (decision_id),
  updated_at        timestamptz not null default now(),
  constraint lot_rule_shelf_life_has_a_rule check (shelf_life_days is null or warning_days is not null),
  constraint lot_rule_stamp_is_its_decision foreign key (as_of_decision_id, item_id)
    references erp.lot_rule_decision (decision_id, item_id)
);

comment on table erp.lot_rule is
  'The lot rule in force per item: the latest erp.lot_rule_decision about it (I-8, db-check lot-rules-match-their-decisions). An item expires if and only if its warning period is set.';

create or replace function erp.lot_rule_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: a rule is cleared, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'a lot rule is never deleted: it is cleared, by a decision'
      using errcode = 'restrict_violation', constraint = 'lot_rule_never_deleted';
  end if;
  if new.item_id is distinct from old.item_id then
    raise exception 'a lot rule stays the rule of its item'
      using errcode = 'restrict_violation', constraint = 'lot_rule_fixed';
  end if;
  return new;
end;
$$;

create trigger lot_rule_is_fixed
  before update or delete on erp.lot_rule
  for each row
  execute function erp.lot_rule_is_fixed();
create trigger lot_rule_never_truncated
  before truncate on erp.lot_rule
  for each statement
  execute function erp.lot_rule_is_fixed();

-- ---------------------------------------------------------------------------
-- A lot (INV-004) — what one receipt, batch or other arrival put into stock
-- ---------------------------------------------------------------------------

-- What a lot names of a ledger entry: the entry, its decision, where, what, and which way.
alter table erp.stock_ledger
  add constraint stock_ledger_entry_is_whole unique (entry_id, decision_id, facility_id, item_id, direction);
alter table erp.stock_ledger
  add constraint stock_ledger_entry_is_of unique (entry_id, facility_id, item_id);

create table erp.stock_lot (
  -- Minted here: a lot begins inside the seam, never from a client.
  lot_id            uuid        not null default gen_random_uuid() constraint stock_lot_pkey primary key,
  -- The order lots began in: first expiry first out's last tie-break.
  seq               bigint      generated always as identity constraint stock_lot_seq_key unique,
  facility_id       uuid        not null constraint stock_lot_facility_exists
                                  references erp.facility (facility_id) on delete no action,
  item_id           uuid        not null constraint stock_lot_item_exists
                                  references erp.item (item_id) on delete no action,
  -- <item code>-<yymmdd>-<n>: the item, the business day it began, and its order that day.
  code              text        not null,
  begun_on          date        not null,
  -- Empty where unknown: stock already held (§5), or found by a count or an adjustment.
  expires_on        date,
  -- The ledger entry whose arrival began it; empty for an opening lot alone, which holds what
  -- the facility already held when lots began (ADR-0037 §5).
  begun_by_entry_id bigint,
  opening_quantity  numeric     not null default 0,
  -- In the item's base unit: the opening quantity, plus what went in, less what came out.
  on_hand           numeric     not null,
  as_of_decision_id uuid        not null constraint stock_lot_as_of_decision_id_fkey
                                  references erp.stock_decision (decision_id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint stock_lot_code_key unique (facility_id, code),
  constraint stock_lot_is_of unique (lot_id, facility_id, item_id),
  constraint stock_lot_never_below_nothing check (on_hand >= 0 and on_hand = round(on_hand, 6) and on_hand < 1e12),
  constraint stock_lot_opening_is_exact check (opening_quantity >= 0 and opening_quantity = round(opening_quantity, 6)),
  -- An opening lot holds what it opened with and knows no expiry; any other began with an entry.
  constraint stock_lot_begins_once check (
    case when begun_by_entry_id is null then opening_quantity > 0 and expires_on is null
         else opening_quantity = 0 end),
  constraint stock_lot_begun_here foreign key (begun_by_entry_id, facility_id, item_id)
    references erp.stock_ledger (entry_id, facility_id, item_id)
);

comment on table erp.stock_lot is
  'One row per lot at a warehouse or factory (INV-004, ADR-0037 §3): its item, its code, the day it began, its expiry or none, what began it and what it holds now. The lots of an item hold its balance above zero (db-check stock-lots-match-their-ledger).';

create index ix_stock_lot_fefo on erp.stock_lot (facility_id, item_id, expires_on, begun_on, seq);
create unique index ux_stock_lot_begun_by on erp.stock_lot (begun_by_entry_id) where begun_by_entry_id is not null;

create or replace function erp.stock_lot_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: a lot is emptied by the movements that take from it', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'a lot is never deleted: an empty lot stays, with the record of where it went'
      using errcode = 'restrict_violation', constraint = 'stock_lot_never_deleted';
  end if;
  if (new.lot_id, new.facility_id, new.item_id, new.code, new.begun_on, new.expires_on, new.begun_by_entry_id,
      new.opening_quantity)
     is distinct from
     (old.lot_id, old.facility_id, old.item_id, old.code, old.begun_on, old.expires_on, old.begun_by_entry_id,
      old.opening_quantity) then
    raise exception 'a lot stays what it began as: its item, code, day, expiry and beginning never change'
      using errcode = 'restrict_violation', constraint = 'stock_lot_fixed';
  end if;
  return new;
end;
$$;

create trigger stock_lot_is_fixed
  before update or delete on erp.stock_lot
  for each row
  execute function erp.stock_lot_is_fixed();
create trigger stock_lot_never_truncated
  before truncate on erp.stock_lot
  for each statement
  execute function erp.stock_lot_is_fixed();

-- ---------------------------------------------------------------------------
-- The lot ledger (MFG-008) — which lot each entry put stock into or took it from
-- ---------------------------------------------------------------------------

create table erp.stock_lot_ledger (
  lot_entry_id         bigint  generated always as identity constraint stock_lot_ledger_pkey primary key,
  lot_id               uuid    not null,
  facility_id          uuid    not null,
  item_id              uuid    not null,
  entry_id             bigint  not null,
  decision_id          uuid    not null,
  direction            text    not null constraint stock_lot_ledger_direction_is_known check (direction in ('in', 'out')),
  -- In the item's base unit: positive, six places, as the entry's.
  base_quantity        numeric not null
    constraint stock_lot_ledger_quantity_is_exact check (base_quantity > 0 and base_quantity = round(base_quantity, 6)
                                                         and base_quantity < 1e12),
  -- What this puts back where it came from: a return against the dispatch's take, a reversal
  -- against its target's. Never more than that took, so nothing is put back twice.
  against_lot_entry_id bigint  constraint stock_lot_ledger_against_exists references erp.stock_lot_ledger (lot_entry_id),
  constraint stock_lot_ledger_is_a_lots foreign key (lot_id, facility_id, item_id)
    references erp.stock_lot (lot_id, facility_id, item_id),
  constraint stock_lot_ledger_is_an_entrys foreign key (entry_id, decision_id, facility_id, item_id, direction)
    references erp.stock_ledger (entry_id, decision_id, facility_id, item_id, direction)
);

comment on table erp.stock_lot_ledger is
  'Every lot an entry of the stock ledger put stock into or took it from, and how much (MFG-008, ADR-0037 §3, §4). Never updated or deleted.';

create index ix_stock_lot_ledger_lot on erp.stock_lot_ledger (lot_id, lot_entry_id);
create index ix_stock_lot_ledger_entry on erp.stock_lot_ledger (entry_id);
create index ix_stock_lot_ledger_against on erp.stock_lot_ledger (against_lot_entry_id) where against_lot_entry_id is not null;

create trigger stock_lot_ledger_append_only
  before update or delete or truncate on erp.stock_lot_ledger
  for each statement
  execute function erp.lot_log_is_append_only();

-- ---------------------------------------------------------------------------
-- Helpers — granted to nobody
-- ---------------------------------------------------------------------------

-- A calendar day written YYYY-MM-DD, or nothing: 2026-02-30 is not one.
create or replace function erp.lot_date(p_text text)
returns date
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
declare
  v date;
begin
  if p_text is null or p_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    return null;
  end if;
  v := p_text::date;
  if to_char(v, 'YYYY-MM-DD') <> p_text then
    return null;
  end if;
  return v;
exception
  when datetime_field_overflow or invalid_datetime_format then
    return null;
end;
$$;

-- A retried call carries the decision id it was first sent with: 0012's pattern, for this
-- log. Called straight after the gate, before the stale check, so a retry always answers
-- 23505 on lot_rule_decision_pkey.
create or replace function erp.assert_lot_rule_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.lot_rule_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.lot_rule_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'lot_rule_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.lot_rule_history() to confirm.';
  end if;
end;
$$;

-- Records a decision and advances the projection, under the rule's own key, which the seam
-- takes shared while it reads a rule: a receipt or a batch is judged by the rule before this or
-- after it, never half of each. Then the stale check, against what the person read.
create or replace function erp.apply_lot_rule(
  p_decision_id          uuid,
  p_kind                 text,
  p_item                 erp.item,
  p_warning_days         integer,
  p_shelf_life_days      integer,
  p_expected_decision_id uuid,
  p_reason               text,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  r erp.lot_rule;
begin
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a lot rule states why it was set or cleared'
      using errcode = 'check_violation', constraint = 'lot_rule_reason_is_stated';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('erp.lot_rule:' || p_item.item_id::text, 0));
  select * into r from erp.lot_rule x where x.item_id = p_item.item_id;

  if r.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'the lot rule of % has changed since it was read', p_item.code
      using errcode = 'restrict_violation', constraint = 'lot_rule_stale',
            hint = 'Reload it and apply the change again.';
  end if;
  if p_kind = 'lot_rule_cleared' and r.warning_days is null then
    raise exception '% has no lot rule', p_item.code
      using errcode = 'restrict_violation', constraint = 'lot_rule_not_set';
  end if;
  if p_kind = 'lot_rule_set' and (r.warning_days, r.shelf_life_days) is not distinct from (p_warning_days, p_shelf_life_days) then
    raise exception 'the lot rule of % is already that', p_item.code
      using errcode = 'restrict_violation', constraint = 'lot_rule_unchanged';
  end if;

  insert into erp.lot_rule_decision (
    decision_id, kind, item_id, warning_days, shelf_life_days, reason, actor_id, decided_at
  ) values (
    p_decision_id, p_kind, p_item.item_id, p_warning_days, p_shelf_life_days, btrim(p_reason), p_actor_id, p_decided_at
  );

  insert into erp.lot_rule (item_id, warning_days, shelf_life_days, as_of_decision_id)
  values (p_item.item_id, p_warning_days, p_shelf_life_days, p_decision_id)
  on conflict (item_id) do update
    set warning_days = excluded.warning_days,
        shelf_life_days = excluded.shelf_life_days,
        as_of_decision_id = excluded.as_of_decision_id,
        updated_at = now();
end;
$$;

-- One lot's share of one entry: the lot ledger's row, and the lot's holding and stamp.
create or replace function erp.move_stock_lot(
  p_lot_id    uuid,
  e           erp.stock_ledger,
  p_direction text,
  p_quantity  numeric,
  p_against   bigint
)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  insert into erp.stock_lot_ledger (
    lot_id, facility_id, item_id, entry_id, decision_id, direction, base_quantity, against_lot_entry_id
  ) values (
    p_lot_id, e.facility_id, e.item_id, e.entry_id, e.decision_id, p_direction, p_quantity, p_against
  );
  update erp.stock_lot
     set on_hand = trim_scale(on_hand + case p_direction when 'in' then p_quantity else -p_quantity end),
         as_of_decision_id = e.decision_id,
         updated_at = now()
   where lot_id = p_lot_id;
end;
$$;

-- A new lot, begun by an entry, holding what it brought: <item code>-<yymmdd>-<n>, n its order
-- that day at the facility. Under the item's stock key lock, which the seam holds.
create or replace function erp.begin_stock_lot(e erp.stock_ledger, p_expires_on date, p_quantity numeric)
returns uuid
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  v_lot uuid;
begin
  insert into erp.stock_lot (facility_id, item_id, code, begun_on, expires_on, begun_by_entry_id, on_hand, as_of_decision_id)
  select e.facility_id, e.item_id,
         i.code || '-' || to_char(e.business_date, 'YYMMDD') || '-'
           || (1 + (select count(*) from erp.stock_lot l
                     where l.facility_id = e.facility_id and l.item_id = e.item_id and l.begun_on = e.business_date)),
         e.business_date, p_expires_on, e.entry_id, 0, e.decision_id
    from erp.item i where i.item_id = e.item_id
  returning lot_id into v_lot;
  perform erp.move_stock_lot(v_lot, e, 'in', p_quantity, null);
  return v_lot;
end;
$$;

-- Each ledger entry of one decision, allocated to lots in line order (ADR-0037 §3, §4). Called
-- by the seam after its ledger rows and before its balance, under its stock key lock, so the
-- balance read is the one before this decision; earlier lines of the same item in this decision
-- are added to it. p_lines is what the caller stated, for the keys a line says of its lots; a
-- count's and a reversal's are none.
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
      end if;
      -- A shortfall an override left is filled first: the lots hold only the stock above zero.
      v_rest := e.base_quantity - least(e.base_quantity, greatest(-v_bal, 0));
      -- Back where it came from: a reversal into the lots its target took, a return into the
      -- lots its dispatch took, last taken first, never more than each took and is still out.
      -- What was put back against a take is counted net of what was taken out of that put-back
      -- again, as a reversed return is: the return made again goes back to the same lot.
      if v_rest > 0 and (d.kind = 'reversal' or (d.kind = 'return' and v_line ? 'returns_from')) then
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
      if v_rest > 0 and d.kind in ('dispatch', 'production')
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
             and (d.kind not in ('dispatch', 'production') or l.expires_on is null or l.expires_on >= d.business_date)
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

-- Stock held where lots do not yet cover it gets one opening lot per facility and item, of
-- unknown expiry, dated the business day of the decision that last moved it, and stamped with
-- that decision (ADR-0037 §5). For this migration, and for a seed that states stock without
-- posting it. Returns how many lots it opened.
create or replace function erp.open_stock_lots()
returns integer
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  v_count integer;
begin
  with gap as (
    select b.facility_id, b.item_id, b.as_of_decision_id, d.business_date,
           b.on_hand - coalesce((select sum(l.on_hand) from erp.stock_lot l
                                  where l.facility_id = b.facility_id and l.item_id = b.item_id), 0) as missing
      from erp.stock_balance b
      join erp.stock_decision d on d.decision_id = b.as_of_decision_id
     where b.on_hand > 0
  )
  insert into erp.stock_lot (facility_id, item_id, code, begun_on, expires_on, begun_by_entry_id, opening_quantity,
                             on_hand, as_of_decision_id)
  select g.facility_id, g.item_id,
         i.code || '-' || to_char(g.business_date, 'YYMMDD') || '-'
           || (1 + (select count(*) from erp.stock_lot l
                     where l.facility_id = g.facility_id and l.item_id = g.item_id and l.begun_on = g.business_date)),
         g.business_date, null, null, g.missing, g.missing, g.as_of_decision_id
    from gap g
    join erp.item i on i.item_id = g.item_id
   where g.missing > 0
   order by g.facility_id, i.code collate "C";
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- The write routes (CAP-P04, IAM-006) — the runtime's only way in
-- ---------------------------------------------------------------------------

-- Organisation-wide, as the item master is: a rule is the item's, wherever it is held (L2).
-- Each asks write and read on items, then answers a retry, then applies.

-- p_warning_days is 0 to 365. p_shelf_life_days may be stated only for a semi-finished item or a
-- finished product, the kinds a recipe makes, and a batch of one is refused without it; NULL
-- for anything else, and for a finished product bought in, as the cola is. New work on an item,
-- so the item must be active. p_expected_decision_id is the stamp the person read, or NULL when
-- the item has never had a rule.
create or replace function erp.set_lot_rule(
  p_decision_id          uuid,
  p_item_id              uuid,
  p_warning_days         integer,
  p_shelf_life_days      integer,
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
  v_item erp.item;
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'write', null);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', null);
  perform erp.assert_lot_rule_decision_is_new(p_decision_id);
  v_item := erp.assert_item_active(p_item_id);

  if p_warning_days is null or p_warning_days not between 0 and 365 then
    raise exception 'a warning period is 0 to 365 days'
      using errcode = 'check_violation', constraint = 'lot_rule_warning_days_is_valid',
            hint = '0 tells only on the day it expires.';
  end if;
  if p_shelf_life_days is not null and v_item.item_kind not in ('semi_finished', 'finished_product') then
    raise exception '% is a %: its expiry is on its label, and it has no shelf life here', v_item.code, v_item.item_kind
      using errcode = 'check_violation', constraint = 'lot_rule_shelf_life_is_for_what_is_made';
  end if;
  if p_shelf_life_days is not null and p_shelf_life_days not between 1 and 3650 then
    raise exception 'a shelf life is 1 to 3650 days'
      using errcode = 'check_violation', constraint = 'lot_rule_shelf_life_is_valid',
            hint = 'A batch''s lot expires on its day plus this.';
  end if;

  perform erp.apply_lot_rule(p_decision_id, 'lot_rule_set', v_item, p_warning_days, p_shelf_life_days,
                             p_expected_decision_id, p_reason, p_actor_id, p_decided_at);
end;
$$;

-- The item no longer expires: a receipt of it states no expiry, and no batch of it is
-- recorded until a rule is set again. Lots already held keep the expiry they began with. Not
-- new work, so a retired item's rule can still be cleared.
create or replace function erp.clear_lot_rule(
  p_decision_id          uuid,
  p_item_id              uuid,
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
  v_item erp.item;
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'write', null);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', null);
  perform erp.assert_lot_rule_decision_is_new(p_decision_id);
  select * into v_item from erp.item i where i.item_id = p_item_id;
  if not found then
    raise exception 'no item %', p_item_id using errcode = 'no_data_found', constraint = 'item_exists';
  end if;

  perform erp.apply_lot_rule(p_decision_id, 'lot_rule_cleared', v_item, null, null,
                             p_expected_decision_id, p_reason, p_actor_id, p_decided_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- 0028's seam, replaced — every movement allocated to lots
-- ---------------------------------------------------------------------------

-- Replaced whole, as 0028 replaced 0026's; earlier migrations are unchanged. Two changes, marked
-- LOTS: what a line may say of its lots, and the allocation before the balance moves. A line's
-- keys beyond 0020's are expiry_date (a receipt's), lot_id (a write-off's) and returns_from (a
-- return's dispatch); each is refused on any other kind.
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
  if p_kind is null or p_kind not in ('count', 'adjustment', 'waste', 'damage', 'expiry', 'reversal', 'receipt',
                                      'dispatch', 'return', 'production') then
    raise exception 'a stock decision is a count, an adjustment, a waste, a damage, an expiry, a receipt, a dispatch, a return, a production or a reversal'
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
    if t.kind not in ('adjustment', 'waste', 'damage', 'expiry', 'receipt', 'dispatch', 'return', 'production') then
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

-- 0023's receipt route, replaced whole: a line may state the expiry on its label, which the seam
-- judges against the item's rule (LOTS). Otherwise unchanged.
create or replace function erp.receive_purchase_order(
  p_decision_id       uuid,
  p_facility_id       uuid,
  p_purchase_order_id uuid,
  p_received_at       timestamptz,
  p_lines             jsonb,
  p_delivery_note     text,
  p_actor_id          uuid,
  p_decided_at        timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  o        erp.purchase_order;
  d        erp.stock_decision;
  v_note   text := nullif(btrim(p_delivery_note), '');
  v_line   jsonb;
  v_no     integer := 0;
  v_ln     integer;
  v_qty    numeric;
  ol       erp.purchase_order_line;
  v_left   numeric;
  l_ln     integer[] := '{}';
  l_unit   uuid[]    := '{}';
  l_qty    numeric[] := '{}';
  v_stock  jsonb := '[]'::jsonb;
begin
  perform erp.assert_permitted(p_actor_id, 'procurement.purchase_orders', 'write', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'procurement.purchase_orders', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'procurement.suppliers', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'write', p_facility_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  perform erp.assert_stock_facility_named(p_facility_id);

  -- The order first, then 0020's locks inside the seam: one order across every path.
  o := erp.lock_purchase_order(p_purchase_order_id, p_facility_id);
  if o.state <> 'approved' then
    raise exception 'purchase order % is %: goods are received against an approved order', o.number, o.state
      using errcode = 'restrict_violation', constraint = 'purchase_order_not_approved';
  end if;
  if v_note is not null and length(v_note) > 64 then
    raise exception 'a delivery note number is at most 64 characters'
      using errcode = 'check_violation', constraint = 'purchase_receipt_delivery_note_is_canonical';
  end if;
  if p_received_at is not null and p_received_at < o.raised_at then
    raise exception 'purchase order % was raised at %: goods are received against it after that',
      o.number, erp.stock_moment(o.raised_at, (select x.tz_name from erp.facility x where x.facility_id = o.facility_id))
      using errcode = 'check_violation', constraint = 'purchase_receipt_before_order',
            hint = 'State the moment the goods arrived.';
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 200 then
    raise exception 'a receipt has 1 to 200 lines'
      using errcode = 'check_violation', constraint = 'purchase_receipt_lines_are_stated';
  end if;
  for v_line in select x.value from jsonb_array_elements(p_lines) as x loop
    v_no := v_no + 1;
    if jsonb_typeof(v_line) <> 'object'
       or coalesce(jsonb_typeof(v_line -> 'line_no'), '') <> 'number'
       or (v_line ->> 'line_no') !~ '^[1-9][0-9]{0,2}$'
       or exists (select 1 from jsonb_object_keys(v_line) k where k not in ('line_no', 'quantity', 'expiry_date')) then
      raise exception 'line %: a receipt line names the order''s line by its number, its quantity and, for an item that expires, the expiry on its label, and nothing else', v_no
        using errcode = 'check_violation', constraint = 'purchase_receipt_lines_are_stated';
    end if;
    v_ln := (v_line ->> 'line_no')::integer;
    select * into ol from erp.purchase_order_line x where x.purchase_order_id = o.purchase_order_id and x.line_no = v_ln;
    if not found then
      raise exception 'purchase order % has no line %', o.number, v_ln
        using errcode = 'no_data_found', constraint = 'purchase_order_line_exists';
    end if;
    if v_ln = any (l_ln) then
      raise exception 'line %: order line % is already on line %', v_no, v_ln, array_position(l_ln, v_ln)
        using errcode = 'check_violation', constraint = 'purchase_receipt_line_once',
              hint = 'One line per order line: add the quantities together.';
    end if;
    if coalesce(jsonb_typeof(v_line -> 'quantity'), '') not in ('string', 'number')
       or (v_line ->> 'quantity') !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$' then
      raise exception 'line %: a quantity is a number with up to twelve digits and six decimal places', v_no
        using errcode = 'check_violation', constraint = 'stock_quantity_is_valid';
    end if;
    v_qty := trim_scale((v_line ->> 'quantity')::numeric);
    if v_qty = 0 then
      raise exception 'line %: a quantity received is more than nothing', v_no
        using errcode = 'check_violation', constraint = 'stock_quantity_is_valid';
    end if;
    -- Never more than is still to come: the order holds its lock, so no other receipt of it
    -- is counted twice.
    select r.received into v_left
      from erp.purchase_order_received(o.purchase_order_id) r where r.line_no = v_ln;
    v_left := ol.quantity - v_left;
    if v_qty > v_left then
      raise exception 'line %: % % of line % is still to come; % is more', v_no, trim_scale(v_left), ol.unit_key, v_ln, v_qty
        using errcode = 'restrict_violation', constraint = 'purchase_receipt_exceeds_order',
              hint = 'Receive what was ordered. More than that is a new order, or an adjustment with its reason.';
    end if;
    l_ln := array_append(l_ln, v_ln);
    l_unit := array_append(l_unit, ol.item_unit_id);
    l_qty := array_append(l_qty, v_qty);
    -- LOTS: the expiry, as stated, for the seam to judge against the item's rule (ADR-0037 §2).
    v_stock := v_stock || jsonb_build_array(jsonb_build_object('item_unit_id', ol.item_unit_id, 'quantity', v_qty::text, 'direction', 'in')
                                            || case when v_line ? 'expiry_date'
                                                    then jsonb_build_object('expiry_date', v_line -> 'expiry_date')
                                                    else '{}'::jsonb end);
  end loop;

  perform erp.post_stock(p_decision_id, 'receipt', p_facility_id, p_received_at, v_stock, null,
                         -- Fixed, and naming no order: a stock reader need not read orders. The
                         -- order and the delivery note are on erp.purchase_receipt.
                         'Received against a purchase order',
                         null, p_actor_id, p_decided_at);
  select * into d from erp.stock_decision x where x.decision_id = p_decision_id;

  insert into erp.purchase_receipt (decision_id, facility_id, occurred_at, business_date, purchase_order_id,
                                    order_decision_id, delivery_note)
  values (d.decision_id, d.facility_id, d.occurred_at, d.business_date, o.purchase_order_id, o.as_of_decision_id, v_note);
  -- post_stock numbers its ledger lines in the order given, which is this order.
  insert into erp.purchase_receipt_line (decision_id, line_no, purchase_order_id, order_line_no, item_unit_id, quantity)
  select d.decision_id, x.n, o.purchase_order_id, x.ln, x.unit, x.qty
    from unnest(l_ln, l_unit, l_qty) with ordinality as x(ln, unit, qty, n);
end;
$$;

-- 0026's receipt route, replaced whole: what was short goes back to the lots the order's standing
-- dispatch took (LOTS). Otherwise unchanged.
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

-- ---------------------------------------------------------------------------
-- The gated reads (CAP-P02, IAM-006)
-- ---------------------------------------------------------------------------

-- The lots at ONE facility (0020's finding), of one item or every item, read with stock and
-- items there; the facility's brand is a second fence. By item code, then first expiry first
-- out. A lot's state is the facility's day: expired after its expiry day, due within its
-- item's warning period, in date before that, or unknown. p_held_only leaves out empty lots.
create or replace function erp.stock_lots(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_item_id     uuid    default null,
  p_held_only   boolean default true
)
returns table (
  lot_id uuid, code text, item_id uuid, item_code text, name_en text, name_ar text, base_unit_key text,
  begun_on date, expires_on date, on_hand numeric, expiry_state text, days_left integer, warning_days integer,
  begun_kind text, begun_decision_id uuid, as_of_decision_id uuid
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_brand uuid;
  v_today date;
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  v_brand := erp.item_facility_brand(p_facility_id);
  select (now() at time zone f.tz_name)::date into v_today from erp.facility f where f.facility_id = p_facility_id;
  if p_item_id is not null
     and not exists (select 1 from erp.item i where i.item_id = p_item_id and i.brand_id = v_brand) then
    raise exception 'no item %', p_item_id using errcode = 'no_data_found', constraint = 'item_exists';
  end if;

  return query
  select l.lot_id, l.code, l.item_id, i.code::text, i.name_en, i.name_ar, i.base_unit_key::text,
         l.begun_on, l.expires_on, trim_scale(l.on_hand),
         case when l.expires_on is null then 'unknown'
              when l.expires_on < v_today then 'expired'
              when l.expires_on - v_today <= coalesce(r.warning_days, 0) then 'due'
              else 'in_date' end,
         l.expires_on - v_today, r.warning_days,
         coalesce(e.kind, 'opening'), e.decision_id, l.as_of_decision_id
    from erp.stock_lot l
    join erp.item i on i.item_id = l.item_id
    left join erp.lot_rule r on r.item_id = l.item_id
    left join erp.stock_ledger e on e.entry_id = l.begun_by_entry_id
   where l.facility_id = p_facility_id
     and i.brand_id = v_brand
     and (p_item_id is null or l.item_id = p_item_id)
     and (not coalesce(p_held_only, true) or l.on_hand > 0)
   order by i.code collate "C", l.expires_on nulls last, l.begun_on, l.seq;
end;
$$;

-- One lot's story (MFG-008), oldest first. 'movement': every share of an entry that put stock
-- into it or took it out, with the receipt's order, the branch order or the batch it belongs
-- to. 'made_from': for a lot a batch began, the lots that batch used. 'went_into': for each
-- batch that used this lot, the lot it began. Ids only; each is opened with its own right.
create or replace function erp.lot_trace(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_lot_id      uuid
)
returns table (
  relation text, lot_entry_id bigint, direction text, base_quantity numeric, decision_id uuid, kind text,
  occurred_at timestamptz, business_date date, purchase_order_id uuid, branch_order_id uuid, batch_id uuid,
  other_lot_id uuid, other_lot_code text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_lot erp.stock_lot;
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_stock_facility_named(p_facility_id);
  select l.* into v_lot from erp.stock_lot l where l.lot_id = p_lot_id and l.facility_id = p_facility_id;
  if not found then
    raise exception 'no lot % at this facility', p_lot_id using errcode = 'no_data_found', constraint = 'stock_lot_exists';
  end if;

  return query
  with mine as (
    select m.lot_entry_id, m.direction, m.base_quantity, m.decision_id, m.entry_id, d.kind, d.occurred_at, d.business_date
      from erp.stock_lot_ledger m
      join erp.stock_decision d on d.decision_id = m.decision_id
     where m.lot_id = v_lot.lot_id
  )
  select x.relation, x.lot_entry_id, x.direction, x.base_quantity, x.decision_id, x.kind, x.occurred_at, x.business_date,
         (select pr.purchase_order_id from erp.purchase_receipt pr where pr.decision_id = x.decision_id),
         (select bd.branch_order_id from erp.branch_order_decision bd where bd.stock_decision_id = x.decision_id limit 1),
         (select pd.batch_id from erp.production_decision pd where pd.stock_decision_id = x.decision_id limit 1),
         x.other_lot_id, x.other_lot_code
    from (
      select 'movement'::text as relation, m.lot_entry_id, m.direction, trim_scale(m.base_quantity) as base_quantity,
             m.decision_id, m.kind, m.occurred_at, m.business_date, null::uuid as other_lot_id, null::text as other_lot_code
        from mine m
      union all
      -- The lots the batch that began this one used.
      select 'made_from', u.lot_entry_id, u.direction, trim_scale(u.base_quantity), u.decision_id, d.kind, d.occurred_at,
             d.business_date, u.lot_id, ul.code
        from erp.stock_ledger b
        join erp.stock_decision d on d.decision_id = b.decision_id
        join erp.stock_lot_ledger u on u.decision_id = b.decision_id and u.direction = 'out'
        join erp.stock_lot ul on ul.lot_id = u.lot_id
       where b.entry_id = v_lot.begun_by_entry_id and b.kind = 'production'
      union all
      -- The lots begun by each batch that used this one.
      select 'went_into', m.lot_entry_id, m.direction, trim_scale(m.base_quantity), m.decision_id, m.kind, m.occurred_at,
             m.business_date, ml.lot_id, ml.code
        from mine m
        join erp.stock_ledger me on me.decision_id = m.decision_id and me.direction = 'in'
        join erp.stock_lot ml on ml.begun_by_entry_id = me.entry_id
       where m.kind = 'production' and m.direction = 'out'
    ) x
   order by x.lot_entry_id, x.relation, x.other_lot_code;
end;
$$;

-- Every item with a lot rule in force, by item code, read with items: of one brand at a
-- facility, or every brand organisation-wide, as the item list is.
create or replace function erp.lot_rules(
  p_actor_id    uuid,
  p_facility_id uuid default null
)
returns table (
  item_id uuid, code text, item_kind text, name_en text, name_ar text, item_status text,
  warning_days integer, shelf_life_days integer, as_of_decision_id uuid, decided_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_brand uuid;
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  v_brand := erp.item_facility_brand(p_facility_id);

  return query
  select i.item_id, i.code::text, i.item_kind, i.name_en, i.name_ar, i.status,
         r.warning_days, r.shelf_life_days, r.as_of_decision_id, d.decided_at
    from erp.lot_rule r
    join erp.item i on i.item_id = r.item_id
    join erp.lot_rule_decision d on d.decision_id = r.as_of_decision_id
   where r.warning_days is not null
     and (v_brand is null or i.brand_id = v_brand)
   order by i.code collate "C";
end;
$$;

-- An item's lot rules, newest first: every decision, set or cleared. The read the edge makes to
-- confirm a retried write, and the stamp an edit form starts from.
create or replace function erp.lot_rule_history(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_item_id     uuid
)
returns table (
  decision_id uuid, seq bigint, kind text, warning_days integer, shelf_life_days integer, reason text,
  actor_id uuid, decided_at timestamptz, recorded_at timestamptz, is_current boolean
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_brand uuid;
begin
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  v_brand := erp.item_facility_brand(p_facility_id);
  if not exists (select 1 from erp.item i where i.item_id = p_item_id and (v_brand is null or i.brand_id = v_brand)) then
    raise exception 'no item %', p_item_id using errcode = 'no_data_found', constraint = 'item_exists';
  end if;

  return query
  select d.decision_id, d.seq, d.kind, d.warning_days, d.shelf_life_days, d.reason, d.actor_id, d.decided_at,
         d.recorded_at, r.as_of_decision_id is not null
    from erp.lot_rule_decision d
    left join erp.lot_rule r on r.as_of_decision_id = d.decision_id
   where d.item_id = p_item_id
   order by d.seq desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- Stock already held (ADR-0037 §5)
-- ---------------------------------------------------------------------------

-- A real database holds no stock yet, and a fresh build's seed comes after this; whatever is
-- held now opens a lot of unknown expiry.
select erp.open_stock_lots();

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

-- erp_app gets no privilege on the four tables: writes through the two routes and the stock
-- routes it already calls, reads through the four gated functions. Not the helpers, the guards
-- or the seam.
grant execute on function
  erp.set_lot_rule(uuid, uuid, integer, integer, uuid, text, uuid, timestamptz),
  erp.clear_lot_rule(uuid, uuid, uuid, text, uuid, timestamptz),
  erp.stock_lots(uuid, uuid, uuid, boolean),
  erp.lot_trace(uuid, uuid, uuid),
  erp.lot_rules(uuid, uuid),
  erp.lot_rule_history(uuid, uuid, uuid)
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
  foreach t in array array['lot_rule_decision', 'lot_rule', 'stock_lot', 'stock_lot_ledger'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;
