-- 0028 · Recipes and production — what a factory item is made of, and what a batch made and used
--
-- Requirements: MFG-003 · MFG-005 · MFG-006 · MNU-011 · INV-005 · INV-006 · IAM-006 · IAM-008
--               CAP-P02 · CAP-P04 · CAP-P07 · PRG-014
-- ADR-0005 · ADR-0012 · ADR-0027 · ADR-0029 · ADR-0036 (proposed) · invariants I-6, I-7, I-8, I-10
--
-- Phase 4, module 13. The warehouse kept one recipe per factory item — recipes, keyed by the
-- item, and recipe_lines of raw materials — edited in place, so a batch made last month could
-- not say which recipe it was made by. A manual batch (production_batches, production_inputs,
-- production_outputs) recorded a date, the raw materials the manager typed and the items made;
-- triggers took the inputs out of raw_materials and put the outputs into factory_stock, and the
-- recipe was read only by the production plan and by costing. Written fresh here
-- (docs/estate/process-mapping-recipes-and-production.md).
--
-- The owner's decisions of 2026-12-15 (ADR-0036):
--   P1  A RECIPE IS A VERSION, FIXED ONCE SET, in force from a moment: now, or later when set
--       ahead, never before it was set. A version set ahead may be withdrawn until its moment;
--       one in force is history. A batch names the version it was made by (MNU-011, I-7).
--   P2  RECIPES NEST (MFG-003). A line is a raw ingredient, a semi-finished item or packaging;
--       a semi-finished item is made by its own recipe. No recipe contains its own item,
--       directly or through another.
--   P3  A BATCH STATES WHAT IT USED, AGAINST WHAT ITS RECIPE SAYS. The recipe in force when
--       the batch was made, scaled to what it made, is kept beside every line as expected; the
--       manager states what was actually used, every recipe item included, "0" where none was,
--       and anything else used besides (MFG-006).
--   P4  A BATCH IS RECORDED, NOT ORDERED. The factory manager records what was produced, as
--       in the warehouse; a production order approved before release (MFG-002) is later work.
--
-- STOCK MOVES THROUGH 0020's SEAM. A batch is one stock decision of kind production at its
-- factory, under the batch decision's own id: every input used, out, and what was made, in. So
-- D1 to D4 hold for it — nothing below zero without an override, nothing dated before a count —
-- and 0020's route cannot take it back behind the batch: only the batch is reversed.
--
-- NOT HERE, deliberately: lots, production and expiry dates, shelf life and FEFO (module 14);
-- the daily sheet (module 15); costing (module 16); the production plan, which reads branch
-- orders against these recipes, and a step of its own.
--
-- The capability, factory.production, was a fixture in 0030's seed until now; it is registered
-- here, HIDDEN, as every module's is.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- 0020's stock decision, widened to production (I-10)
-- ---------------------------------------------------------------------------

alter table erp.stock_decision drop constraint stock_decision_kind_is_known;
alter table erp.stock_decision add constraint stock_decision_kind_is_known
  check (kind in ('count', 'adjustment', 'waste', 'damage', 'expiry', 'reversal', 'receipt', 'dispatch', 'return',
                  'production'));

-- ---------------------------------------------------------------------------
-- The recipe decisions (MNU-011, IAM-008, I-8) — append-only, one row per decision
-- ---------------------------------------------------------------------------

create table erp.recipe_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005).
  decision_id    uuid        primary key,
  seq            bigint      generated always as identity constraint recipe_decision_seq_key unique,
  kind           text        not null
    constraint recipe_decision_kind_is_known check (kind in ('recipe_set', 'recipe_withdrawn')),
  -- No foreign key to the version: the decision is written before the row it creates, as every
  -- log here. db-check's recipes-match-their-decisions proves each names a real one.
  recipe_id      uuid        not null,
  -- The whole version this decision left: the item it makes, what one batch of it yields in
  -- which of the item's packs, the moment and the status. Its lines are erp.recipe_line, written
  -- once with the version and never changed.
  item_id        uuid        not null,
  yield_unit_id  uuid        not null,
  unit_key       text        not null,
  factor         numeric     not null,
  yield_quantity numeric     not null,
  yield_base     numeric     not null,
  effective_from timestamptz not null,
  status         text        not null
    constraint recipe_decision_status_is_known check (status in ('active', 'withdrawn')),
  -- Where it was decided from: a factory of the item's brand, or NULL for the organisation.
  facility_id    uuid        constraint recipe_decision_facility_exists
                               references erp.facility (facility_id) on delete no action,
  reason         text        not null constraint recipe_decision_reason_is_stated check (length(btrim(reason)) > 0),
  -- B-11: never nulled, never cascaded.
  actor_id       uuid        not null constraint recipe_decision_actor_is_a_person
                               references erp.person (person_id) on delete no action,
  decided_at     timestamptz not null,
  recorded_at    timestamptz not null default now(),
  constraint recipe_decision_about_recipe unique (decision_id, recipe_id),
  constraint recipe_decision_shape check ((kind = 'recipe_withdrawn') = (status = 'withdrawn'))
);

comment on table erp.recipe_decision is
  'Append-only record of every recipe version set or withdrawn (MNU-011, MFG-003, IAM-008, I-8). Each row carries the whole version it put in force; its lines are erp.recipe_line.';

create index ix_recipe_decision_recipe on erp.recipe_decision (recipe_id, seq);
create index ix_recipe_decision_item on erp.recipe_decision (item_id, seq);

-- ---------------------------------------------------------------------------
-- The versions (I-7) — one row per version ever set, and its lines
-- ---------------------------------------------------------------------------

create table erp.recipe (
  recipe_id         uuid        primary key,
  -- The item made, and what one batch of the recipe yields: a quantity in one of its packs,
  -- referenced through 0012's four-column seam, so a tray changed from 40 to 48 pieces is a new
  -- conversion and this version goes on meaning 40.
  item_id           uuid        not null,
  yield_unit_id     uuid        not null,
  unit_key          text        not null,
  factor            numeric     not null,
  yield_quantity    numeric     not null
    constraint recipe_yield_is_exact check (yield_quantity > 0 and yield_quantity = round(yield_quantity, 6) and yield_quantity < 1e12),
  yield_base        numeric     not null
    constraint recipe_yield_base_is_exact check (yield_base > 0 and yield_base = round(yield_base, 6) and yield_base < 1e12),
  -- When it takes effect. Never before the decision that set it, and never changed.
  effective_from    timestamptz not null,
  -- 'withdrawn' only before effective_from: a version set ahead may be taken back until its
  -- moment comes, never after (the trigger below binds the owner too).
  status            text        not null constraint recipe_status_is_known check (status in ('active', 'withdrawn')),
  -- I-8: the stamp, and the composite key that makes it impossible to stamp this version with
  -- another's decision.
  as_of_decision_id uuid        not null constraint recipe_as_of_decision_id_fkey
                                  references erp.recipe_decision (decision_id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint recipe_base_is_quantity_times_factor check (yield_base = yield_quantity * factor),
  constraint recipe_names_a_conversion foreign key (yield_unit_id, item_id, unit_key, factor)
    references erp.item_unit (item_unit_id, item_id, unit_key, factor),
  constraint recipe_stamp_is_this_recipes_decision foreign key (as_of_decision_id, recipe_id)
    references erp.recipe_decision (decision_id, recipe_id),
  -- Targets for a batch: it names a version of the item it made.
  constraint recipe_of_item unique (recipe_id, item_id)
);

comment on table erp.recipe is
  'What one batch of a factory item is made of, from a moment (MFG-003, MNU-011, I-7). One row per version ever set; the version in force at a moment is the latest active one in effect at it. Fixed once set; a version set ahead may be withdrawn before it takes effect. Never deleted.';

-- One version per item per moment. Named as the constraint the route raises, so a race that
-- slips past its check is refused under the same name.
create unique index recipe_one_per_moment on erp.recipe (item_id, effective_from) where status = 'active';
create index ix_recipe_item_from on erp.recipe (item_id, effective_from desc) where status = 'active';

create table erp.recipe_line (
  recipe_id     uuid    not null constraint recipe_line_of_a_recipe
                          references erp.recipe (recipe_id) on delete no action,
  line_no       integer not null constraint recipe_line_no_is_positive check (line_no > 0),
  -- What it uses, in one of its packs: a raw ingredient, a semi-finished item or packaging,
  -- never the item the recipe makes.
  item_unit_id  uuid    not null,
  item_id       uuid    not null,
  unit_key      text    not null,
  factor        numeric not null,
  quantity      numeric not null
    constraint recipe_line_quantity_is_exact check (quantity > 0 and quantity = round(quantity, 6) and quantity < 1e12),
  base_quantity numeric not null
    constraint recipe_line_base_is_exact check (base_quantity > 0 and base_quantity = round(base_quantity, 6) and base_quantity < 1e12),
  constraint recipe_line_pkey primary key (recipe_id, line_no),
  -- One line per item: a batch states what it used per item, against the recipe's sum.
  constraint recipe_line_item_once unique (recipe_id, item_id),
  constraint recipe_line_base_is_quantity_times_factor check (base_quantity = quantity * factor),
  constraint recipe_line_names_a_conversion foreign key (item_unit_id, item_id, unit_key, factor)
    references erp.item_unit (item_unit_id, item_id, unit_key, factor)
);

comment on table erp.recipe_line is
  'What one batch of a recipe version uses, per item (MFG-003). Written once with its version; never changed or deleted.';

create index ix_recipe_line_item on erp.recipe_line (item_id);

-- ---------------------------------------------------------------------------
-- The production decisions (MFG-005, IAM-008, I-8) — append-only, one row per decision
-- ---------------------------------------------------------------------------

create table erp.production_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key. The stock decision it
  -- posts has the same id.
  decision_id          uuid        primary key,
  seq                  bigint      generated always as identity constraint production_decision_seq_key unique,
  kind                 text        not null
    constraint production_decision_kind_is_known check (kind in ('batch_recorded', 'batch_reversed')),
  batch_id             uuid        not null,
  facility_id          uuid        not null constraint production_decision_facility_exists
                                     references erp.facility (facility_id) on delete no action,
  state                text        not null
    constraint production_batch_state_is_known check (state in ('recorded', 'reversed')),
  -- THE BATCH AS RECORDED, on the recording alone: what was made, in which pack, by which
  -- version of its recipe, and when — the stock decision's moment and business day.
  item_unit_id         uuid,
  item_id              uuid,
  unit_key             text,
  factor               numeric,
  quantity             numeric,
  base_quantity        numeric,
  recipe_id            uuid,
  produced_at          timestamptz,
  business_date        date,
  -- The stock decision it posted: this decision's id, its kind, at the batch's factory.
  stock_decision_id    uuid        not null,
  stock_kind           text        not null,
  -- A reversal: the recording it reverses.
  reverses_decision_id uuid        constraint production_batch_already_reversed unique,
  reverses_kind        text        generated always as (
                                     case kind when 'batch_reversed' then 'batch_recorded' end) stored,
  -- Why. Optional on recording; required to reverse.
  note                 text
    constraint production_note_is_canonical check (note = btrim(note) and length(note) between 1 and 500),
  -- B-11: never nulled, never cascaded.
  actor_id             uuid        not null constraint production_decision_actor_is_a_person
                                     references erp.person (person_id) on delete no action,
  decided_at           timestamptz not null,
  recorded_at          timestamptz not null default now(),
  constraint production_decision_shape check (
    case kind
      when 'batch_recorded' then
        state = 'recorded' and item_unit_id is not null and item_id is not null and unit_key is not null
        and factor is not null and quantity is not null and base_quantity is not null and recipe_id is not null
        and produced_at is not null and business_date is not null and stock_kind = 'production'
        and reverses_decision_id is null
      else
        state = 'reversed' and item_unit_id is null and item_id is null and unit_key is null and factor is null
        and quantity is null and base_quantity is null and recipe_id is null and produced_at is null
        and business_date is null and stock_kind = 'reversal' and reverses_decision_id is not null
        and note is not null
    end),
  constraint production_decision_stock_is_its_own check (stock_decision_id = decision_id),
  constraint production_quantity_is_exact check (
    quantity is null or (quantity > 0 and quantity = round(quantity, 6) and quantity < 1e12)),
  constraint production_base_is_quantity_times_factor check (base_quantity = quantity * factor),
  constraint production_decision_names_a_conversion foreign key (item_unit_id, item_id, unit_key, factor)
    references erp.item_unit (item_unit_id, item_id, unit_key, factor),
  constraint production_decision_names_its_recipe foreign key (recipe_id, item_id)
    references erp.recipe (recipe_id, item_id),
  constraint production_decision_moves_stock foreign key (stock_decision_id, stock_kind, facility_id)
    references erp.stock_decision (decision_id, kind, facility_id),
  -- Targets for the projection's stamps and for a reversal: each names a decision about ITS batch.
  constraint production_decision_about unique (decision_id, batch_id),
  constraint production_decision_kind_about unique (decision_id, batch_id, kind),
  constraint production_reverses_its_own foreign key (reverses_decision_id, batch_id, reverses_kind)
    references erp.production_decision (decision_id, batch_id, kind)
);

comment on table erp.production_decision is
  'Append-only record of every production batch recorded or reversed (MFG-005, IAM-008, I-8): what was made, by which recipe version, when, who, and the stock decision it posted.';

-- One recording per batch; a race past the route's check is refused under this name.
create unique index production_batch_recorded_once on erp.production_decision (batch_id) where kind = 'batch_recorded';
create index ix_production_decision_batch on erp.production_decision (batch_id, seq);
create index ix_production_decision_facility on erp.production_decision (facility_id, seq);

-- ---------------------------------------------------------------------------
-- The batch (I-8) — fixed facts from its recording, and the state its latest decision put in force
-- ---------------------------------------------------------------------------

create table erp.production_batch (
  batch_id             uuid        primary key,
  facility_id          uuid        not null constraint production_batch_facility_exists
                                     references erp.facility (facility_id) on delete no action,
  item_unit_id         uuid        not null,
  item_id              uuid        not null,
  unit_key             text        not null,
  factor               numeric     not null,
  quantity             numeric     not null
    constraint production_batch_quantity_is_exact check (quantity > 0 and quantity = round(quantity, 6) and quantity < 1e12),
  base_quantity        numeric     not null
    constraint production_batch_base_is_exact check (base_quantity > 0 and base_quantity = round(base_quantity, 6) and base_quantity < 1e12),
  recipe_id            uuid        not null,
  produced_at          timestamptz not null,
  business_date        date        not null,
  recorded_decision_id uuid        not null,
  -- Constant: the target of the key to the recording below, which names its kind.
  recorded_kind        text        not null default 'batch_recorded'
    constraint production_batch_recorded_kind check (recorded_kind = 'batch_recorded'),
  recorded_by          uuid        not null constraint production_batch_recorded_by_a_person
                                     references erp.person (person_id) on delete no action,
  state                text        not null constraint production_batch_state_is_known check (state in ('recorded', 'reversed')),
  as_of_decision_id    uuid        not null constraint production_batch_as_of_decision_id_fkey
                                     references erp.production_decision (decision_id),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint production_batch_base_is_quantity_times_factor check (base_quantity = quantity * factor),
  constraint production_batch_names_a_conversion foreign key (item_unit_id, item_id, unit_key, factor)
    references erp.item_unit (item_unit_id, item_id, unit_key, factor),
  constraint production_batch_names_its_recipe foreign key (recipe_id, item_id)
    references erp.recipe (recipe_id, item_id),
  constraint production_batch_recorded_by_its_decision foreign key (recorded_decision_id, batch_id, recorded_kind)
    references erp.production_decision (decision_id, batch_id, kind),
  constraint production_batch_stamp_is_this_batchs_decision foreign key (as_of_decision_id, batch_id)
    references erp.production_decision (decision_id, batch_id)
);

comment on table erp.production_batch is
  'A production batch at a factory (MFG-005): what was made, in which pack, by which recipe version, and when — fixed as recorded — and whether it stands. Never deleted; a batch recorded wrongly is reversed.';

create index ix_production_batch_facility_day on erp.production_batch (facility_id, business_date);

create table erp.production_batch_line (
  batch_id               uuid    not null constraint production_batch_line_of_a_batch
                                   references erp.production_batch (batch_id) on delete no action,
  line_no                integer not null constraint production_batch_line_no_is_positive check (line_no > 0),
  -- What was used, in the pack the manager stated it in; 0 where a recipe item was not used.
  item_unit_id           uuid    not null,
  item_id                uuid    not null,
  unit_key               text    not null,
  factor                 numeric not null,
  quantity               numeric not null
    constraint production_batch_line_quantity_is_exact check (quantity >= 0 and quantity = round(quantity, 6) and quantity < 1e12),
  base_quantity          numeric not null
    constraint production_batch_line_base_is_exact check (base_quantity >= 0 and base_quantity = round(base_quantity, 6) and base_quantity < 1e12),
  -- What the recipe in force says this batch should have used of the item, in its base unit:
  -- the recipe's lines for it, scaled from the recipe's yield to what the batch made, to six
  -- decimal places. 0 for an item used that the recipe does not name (P3, MFG-006).
  expected_base_quantity numeric not null
    constraint production_batch_line_expected_is_exact check (expected_base_quantity >= 0
      and expected_base_quantity = round(expected_base_quantity, 6) and expected_base_quantity < 1e12),
  constraint production_batch_line_pkey primary key (batch_id, line_no),
  constraint production_batch_line_item_once unique (batch_id, item_id),
  constraint production_batch_line_base_is_quantity_times_factor check (base_quantity = quantity * factor),
  -- A line that used nothing is a recipe item stated as 0 — which can expect 0 too, where a
  -- small batch scales an ingredient below six places. The route refuses any other, and
  -- db-check's production-matches-its-decisions holds it, since a check cannot read the recipe.
  constraint production_batch_line_names_a_conversion foreign key (item_unit_id, item_id, unit_key, factor)
    references erp.item_unit (item_unit_id, item_id, unit_key, factor)
);

comment on table erp.production_batch_line is
  'What a production batch used, per item, beside what its recipe said it would (MFG-005, MFG-006). Written once with the batch; never changed or deleted.';

create index ix_production_batch_line_item on erp.production_batch_line (item_id);

-- ---------------------------------------------------------------------------
-- Guard triggers — they bind every writer, the owner and the seed included
-- ---------------------------------------------------------------------------

create or replace function erp.recipe_log_is_append_only()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception
    '% is append-only (IAM-008): % denied on %', tg_table_name, tg_op, tg_table_name
    using errcode = 'restrict_violation',
          hint = 'Append a further decision. What a recipe was, what a batch used, and who said so, is not unmade by deleting the record of it.';
end;
$$;

create trigger recipe_decision_append_only
  before update or delete or truncate on erp.recipe_decision
  for each statement
  execute function erp.recipe_log_is_append_only();

create trigger production_decision_append_only
  before update or delete or truncate on erp.production_decision
  for each statement
  execute function erp.recipe_log_is_append_only();

create or replace function erp.recipe_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never deleted (B-11): TRUNCATE denied', tg_table_name
      using errcode = 'restrict_violation',
            hint = 'Withdraw a version that has not taken effect through erp.withdraw_recipe().';
  end if;
  if tg_op = 'DELETE' then
    raise exception 'recipe % is withdrawn or superseded, never deleted (B-11)', old.recipe_id
      using errcode = 'restrict_violation', constraint = 'recipe_never_deleted',
            hint = 'Set a new version from a later moment, or withdraw one that has not taken effect.';
  end if;
  if (new.recipe_id, new.item_id, new.yield_unit_id, new.unit_key, new.factor, new.yield_quantity, new.yield_base,
      new.effective_from)
     is distinct from
     (old.recipe_id, old.item_id, old.yield_unit_id, old.unit_key, old.factor, old.yield_quantity, old.yield_base,
      old.effective_from) then
    raise exception 'recipe %: what it makes, its yield and its moment are fixed once set (I-7)', old.recipe_id
      using errcode = 'restrict_violation', constraint = 'recipe_fixed',
            hint = 'Set a new version from a later moment.';
  end if;
  if old.status = 'withdrawn' and new.status <> 'withdrawn' then
    raise exception 'recipe % is withdrawn for good; set it again (I-6)', old.recipe_id
      using errcode = 'restrict_violation', constraint = 'recipe_withdrawal_final';
  end if;
  -- A version in effect is history: a batch may already have been made by it. Judged by the
  -- clock at the update, as 0018's prices are.
  if old.status = 'active' and new.status = 'withdrawn' and old.effective_from <= clock_timestamp() then
    raise exception 'recipe % is in effect: set a new version instead of withdrawing it', old.recipe_id
      using errcode = 'restrict_violation', constraint = 'recipe_in_effect';
  end if;
  if old.status = 'withdrawn' and new.as_of_decision_id is distinct from old.as_of_decision_id then
    raise exception 'recipe % is already withdrawn', old.recipe_id
      using errcode = 'restrict_violation', constraint = 'recipe_already_withdrawn';
  end if;
  return new;
end;
$$;

create trigger recipe_is_fixed
  before update or delete on erp.recipe
  for each row
  execute function erp.recipe_is_fixed();

create trigger recipe_never_truncated
  before truncate on erp.recipe
  for each statement
  execute function erp.recipe_is_fixed();

create or replace function erp.production_batch_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never deleted (B-11): TRUNCATE denied', tg_table_name
      using errcode = 'restrict_violation',
            hint = 'Reverse a batch recorded wrongly through erp.reverse_production_batch().';
  end if;
  if tg_op = 'DELETE' then
    raise exception 'production batch % is reversed, never deleted (B-11)', old.batch_id
      using errcode = 'restrict_violation', constraint = 'production_batch_never_deleted',
            hint = 'Reverse it, with a reason.';
  end if;
  if (new.batch_id, new.facility_id, new.item_unit_id, new.item_id, new.unit_key, new.factor, new.quantity,
      new.base_quantity, new.recipe_id, new.produced_at, new.business_date, new.recorded_decision_id, new.recorded_by,
      new.recorded_kind)
     is distinct from
     (old.batch_id, old.facility_id, old.item_unit_id, old.item_id, old.unit_key, old.factor, old.quantity,
      old.base_quantity, old.recipe_id, old.produced_at, old.business_date, old.recorded_decision_id, old.recorded_by,
      old.recorded_kind) then
    raise exception 'production batch %: what it made, how and when are fixed as recorded (I-7)', old.batch_id
      using errcode = 'restrict_violation', constraint = 'production_batch_fixed',
            hint = 'Reverse it, and record it again.';
  end if;
  if old.state = 'reversed' and (new.state <> 'reversed' or new.as_of_decision_id is distinct from old.as_of_decision_id) then
    raise exception 'production batch % is reversed for good (I-6)', old.batch_id
      using errcode = 'restrict_violation', constraint = 'production_batch_reversal_final',
            hint = 'Record it again as a new batch.';
  end if;
  return new;
end;
$$;

create trigger production_batch_is_fixed
  before update or delete on erp.production_batch
  for each row
  execute function erp.production_batch_is_fixed();

create trigger production_batch_never_truncated
  before truncate on erp.production_batch
  for each statement
  execute function erp.production_batch_is_fixed();

-- A version's lines and a batch's lines are written once.
create or replace function erp.recipe_record_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception '% is written once: % denied (I-7, B-11)', tg_table_name, tg_op
    using errcode = 'restrict_violation', constraint = tg_table_name || '_fixed',
          hint = 'A recipe is changed by a new version; a batch by its reversal and a new batch.';
end;
$$;

create trigger recipe_line_is_fixed
  before update or delete on erp.recipe_line
  for each row
  execute function erp.recipe_record_is_fixed();

create trigger recipe_line_never_truncated
  before truncate on erp.recipe_line
  for each statement
  execute function erp.recipe_record_is_fixed();

create trigger production_batch_line_is_fixed
  before update or delete on erp.production_batch_line
  for each row
  execute function erp.recipe_record_is_fixed();

create trigger production_batch_line_never_truncated
  before truncate on erp.production_batch_line
  for each statement
  execute function erp.recipe_record_is_fixed();

-- ---------------------------------------------------------------------------
-- 0026's seam, widened to production — and the stock route, kept from reversing one
-- ---------------------------------------------------------------------------

-- Replaced whole, as 0026 replaced 0023's; earlier migrations are unchanged. Three changes,
-- marked PRODUCTION: the kind, its lines' directions, and that it is reversible. Every rule it
-- meets is 0020's, in 0020's order and words; 0020 explains each step.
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

-- 0026's reversal route, replaced: a production is reversed through its batch too, which asks
-- production's permission and marks the batch. Otherwise unchanged.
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
      -- PRODUCTION.
      raise exception 'a production is reversed from its batch'
        using errcode = 'restrict_violation', constraint = 'stock_production_reversed_through_its_batch',
              hint = 'Open the production batch and reverse it there, so the batch knows it no longer stands.';
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Helpers — granted to nobody
-- ---------------------------------------------------------------------------

-- 0012's retry pattern, for each log: called straight after the gate, before any rule a
-- committed first attempt would itself now break, so a retry always answers 23505 on the log's
-- primary key. A batch posts its stock decision under the same id; this is asked first, so its
-- retry is answered here and never on stock_decision_pkey.
create or replace function erp.assert_recipe_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.recipe_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.recipe_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'recipe_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.item_recipes() to confirm.';
  end if;
end;
$$;

create or replace function erp.assert_production_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.production_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.production_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'production_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.get_production_batch() to confirm.';
  end if;
end;
$$;

-- The facility a recipe is decided or read from: NULL for the organisation, or a factory. Asked
-- at a facility, only its brand's items are reached; another brand's answer as missing.
create or replace function erp.recipe_acting_at(p_facility_id uuid)
returns erp.facility
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  f erp.facility;
begin
  if p_facility_id is null or p_facility_id = erp.org_scope() then
    return null;
  end if;
  select * into f from erp.facility x where x.facility_id = p_facility_id;
  if not found then
    raise exception 'no facility %', p_facility_id using errcode = 'no_data_found', constraint = 'facility_exists';
  end if;
  if f.facility_type <> 'factory' then
    raise exception 'recipes are set and read at a factory, or for the organisation'
      using errcode = 'invalid_parameter_value', constraint = 'recipe_at_a_factory';
  end if;
  return f;
end;
$$;

-- The factory a batch is read at. A closed factory's batches stay readable.
create or replace function erp.production_factory(p_facility_id uuid)
returns erp.facility
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  f erp.facility;
begin
  select * into f from erp.facility x where x.facility_id = p_facility_id;
  if not found then
    raise exception 'no facility %', p_facility_id using errcode = 'no_data_found', constraint = 'facility_exists';
  end if;
  if f.facility_type <> 'factory' then
    raise exception '% is a %: production is recorded at a factory', f.code, f.facility_type
      using errcode = 'restrict_violation', constraint = 'production_at_a_factory';
  end if;
  return f;
end;
$$;

-- A brand a facility belongs to, or NULL for the organisation.
create or replace function erp.facility_brand(f erp.facility)
returns uuid
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select ou.brand_id from erp.operating_unit ou where ou.operating_unit_id = f.operating_unit_id
$$;

-- A conversion by its id, within a brand (NULL: any). Another brand's answers as a missing one,
-- in 0012's own words.
create or replace function erp.recipe_conversion(p_item_unit_id text, p_brand_id uuid)
returns erp.item_unit
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  u erp.item_unit;
begin
  if coalesce(p_item_unit_id, '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    raise exception 'no conversion %', coalesce(p_item_unit_id, 'named') using errcode = 'no_data_found', constraint = 'item_unit_exists';
  end if;
  select x.* into u
    from erp.item_unit x
    join erp.item i on i.item_id = x.item_id
   where x.item_unit_id = p_item_unit_id::uuid and (p_brand_id is null or i.brand_id = p_brand_id);
  if not found then
    raise exception 'no conversion %', p_item_unit_id using errcode = 'no_data_found', constraint = 'item_unit_exists';
  end if;
  return u;
end;
$$;

-- A quantity stated as decimal text, in a pack: {quantity, base}, both exact to six places.
-- Zero only where p_zero_allowed. Each refusal names p_what, and is raised under p_prefix's
-- constraints, so a recipe's and a batch's refusals each say whose rule it was.
create or replace function erp.recipe_quantity(
  p_value        jsonb,
  p_factor       numeric,
  p_zero_allowed boolean,
  p_what         text,
  p_prefix       text
)
returns numeric[]
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_qty  numeric;
  v_base numeric;
begin
  if coalesce(jsonb_typeof(p_value), '') <> 'string'
     or (p_value #>> '{}') !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$' then
    raise exception '%: a quantity is decimal text, with up to twelve digits and six decimal places', p_what
      using errcode = 'check_violation', constraint = p_prefix || '_quantity_is_exact';
  end if;
  v_qty := trim_scale((p_value #>> '{}')::numeric);
  if v_qty = 0 and not p_zero_allowed then
    raise exception '%: a quantity is more than nothing', p_what
      using errcode = 'check_violation', constraint = p_prefix || '_quantity_is_exact';
  end if;
  v_base := v_qty * p_factor;
  if v_base <> round(v_base, 6) or v_base >= 1e12 then
    raise exception '%: that is % in the base unit, past six decimal places or more than any store holds',
      p_what, trim_scale(v_base)
      using errcode = 'check_violation', constraint = p_prefix || '_base_is_exact',
            hint = 'State it in a larger pack, or in the base unit.';
  end if;
  return array[v_qty, trim_scale(v_base)];
end;
$$;

-- The note, canonical or absent; required where p_required.
create or replace function erp.production_note(p_note text, p_required boolean)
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
      using errcode = 'check_violation', constraint = 'production_note_is_stated';
  end if;
  if v is not null and length(v) > 500 then
    raise exception 'a note is at most 500 characters'
      using errcode = 'check_violation', constraint = 'production_note_is_canonical';
  end if;
  return v;
end;
$$;

-- The version of an item's recipe in force at a moment, or NULL when it has none then.
create or replace function erp.recipe_in_force(p_item_id uuid, p_at timestamptz)
returns erp.recipe
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select r.* from erp.recipe r
   where r.item_id = p_item_id and r.status = 'active' and r.effective_from <= p_at
   order by r.effective_from desc
   limit 1;
$$;

-- What a batch of p_base of a recipe's item should use, per item, in each item's base unit: the
-- recipe's lines, scaled from its yield, rounded half away from zero to six places (P3).
create or replace function erp.recipe_expected(p_recipe_id uuid, p_base numeric)
returns table (item_id uuid, expected_base numeric)
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select l.item_id, trim_scale(round(l.base_quantity * p_base / r.yield_base, 6))
    from erp.recipe r
    join erp.recipe_line l on l.recipe_id = r.recipe_id
   where r.recipe_id = p_recipe_id
$$;

-- ---------------------------------------------------------------------------
-- The recipe write routes (CAP-P04, IAM-006)
-- ---------------------------------------------------------------------------

-- A version of an item's recipe, from a moment: now when p_effective_from is NULL, or a later
-- moment set ahead; never earlier than the decision (P1). Decided organisation-wide, or at a
-- factory of the item's brand. The item is a semi-finished or finished product, active; one
-- batch yields p_yield_quantity of the pack p_yield_unit_id names, as decimal text. Its lines
-- are 1 to 100 of {item_unit_id, quantity}: a raw ingredient, a semi-finished item or packaging
-- of the same brand, active, in an active pack, one line per item, never the item itself, and
-- never an item whose own recipe uses this one, directly or through another (P2).
create or replace function erp.set_recipe(
  p_decision_id    uuid,
  p_facility_id    uuid,
  p_recipe_id      uuid,
  p_yield_unit_id  uuid,
  p_yield_quantity text,
  p_lines          jsonb,
  p_effective_from timestamptz,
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
  f        erp.facility := erp.recipe_acting_at(p_facility_id);
  u        erp.item_unit;
  v_item   erp.item;
  lu       erp.item_unit;
  v_input  erp.item;
  v_line   jsonb;
  v_no     integer := 0;
  v_yield  numeric[];
  v_amount numeric[];
  l_item   uuid[] := '{}';
  l_unit   uuid[] := '{}';
  l_qty    numeric[] := '{}';
  l_base   numeric[] := '{}';
  v_clock  timestamptz;
  v_from   timestamptz;
  v_cycle  text;
begin
  perform erp.assert_permitted(p_actor_id, 'factory.production', 'write', f.facility_id);
  perform erp.assert_recipe_decision_is_new(p_decision_id);
  if f.facility_id is not null then
    f := erp.assert_facility_open(f.facility_id);
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a recipe decision states why it was made'
      using errcode = 'check_violation', constraint = 'recipe_decision_reason_is_stated';
  end if;
  if p_recipe_id is null then
    raise exception 'a version has an id' using errcode = 'check_violation', constraint = 'recipe_id_is_stated';
  end if;
  if exists (select 1 from erp.recipe r where r.recipe_id = p_recipe_id) then
    raise exception 'recipe % is already set', p_recipe_id
      using errcode = 'unique_violation', constraint = 'recipe_pkey';
  end if;

  -- What it makes, and what a batch yields.
  u := erp.recipe_conversion(p_yield_unit_id::text, erp.facility_brand(f));
  v_item := erp.assert_item_active(u.item_id, array['semi_finished', 'finished_product']);
  select * into u from erp.item_unit x where x.item_unit_id = u.item_unit_id;
  if u.status <> 'active' then
    raise exception 'conversion % is retired: a recipe yields an active pack (I-7)', u.item_unit_id
      using errcode = 'restrict_violation', constraint = 'recipe_conversion_is_active';
  end if;
  v_yield := erp.recipe_quantity(to_jsonb(p_yield_quantity), u.factor, false, 'the yield', 'recipe_yield');

  -- RECIPES NEST: every recipe of the brand is one graph, so two versions that would close a
  -- loop between them are decided one after the other, the second seeing the first.
  perform pg_advisory_xact_lock(hashtextextended('erp.recipe_graph:' || v_item.brand_id::text, 0));
  -- The item's own lock, which a batch takes shared to read the version in force.
  perform pg_advisory_xact_lock(hashtextextended('erp.recipe:' || v_item.item_id::text, 0));

  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 100 then
    raise exception 'a recipe has 1 to 100 lines'
      using errcode = 'check_violation', constraint = 'recipe_lines_are_stated';
  end if;
  for v_line in select x.value from jsonb_array_elements(p_lines) as x loop
    v_no := v_no + 1;
    if jsonb_typeof(v_line) <> 'object'
       or exists (select 1 from jsonb_object_keys(v_line) k where k not in ('item_unit_id', 'quantity')) then
      raise exception 'line %: a line names the pack it uses, by its id, and its quantity, and nothing else', v_no
        using errcode = 'check_violation', constraint = 'recipe_lines_are_stated';
    end if;
    lu := erp.recipe_conversion(v_line ->> 'item_unit_id', v_item.brand_id);
    if lu.item_id = v_item.item_id then
      raise exception 'line %: % is what this recipe makes, and is not one of its ingredients', v_no, v_item.code
        using errcode = 'check_violation', constraint = 'recipe_line_is_its_output';
    end if;
    if lu.item_id = any (l_item) then
      raise exception 'line %: that item is already on line %', v_no, array_position(l_item, lu.item_id)
        using errcode = 'check_violation', constraint = 'recipe_line_item_once',
              hint = 'One line per item: add the quantities together, in one pack.';
    end if;
    v_input := erp.assert_item_active(lu.item_id, array['raw_ingredient', 'semi_finished', 'packaging']);
    select * into lu from erp.item_unit x where x.item_unit_id = lu.item_unit_id;
    if lu.status <> 'active' then
      raise exception 'line %: conversion % is retired: a recipe uses an active pack (I-7)', v_no, lu.item_unit_id
        using errcode = 'restrict_violation', constraint = 'recipe_conversion_is_active';
    end if;
    v_amount := erp.recipe_quantity(v_line -> 'quantity', lu.factor, false, 'line ' || v_no, 'recipe_line');
    l_item := array_append(l_item, lu.item_id);
    l_unit := array_append(l_unit, lu.item_unit_id);
    l_qty := array_append(l_qty, v_amount[1]);
    l_base := array_append(l_base, v_amount[2]);
  end loop;

  -- P2: no line may be an item whose own recipes — any version not withdrawn, in force or set
  -- ahead — use this item, directly or through another.
  with recursive uses (item_id, path) as (
    select x.item_id, array[x.item_id] from unnest(l_item) as x(item_id)
    union
    select l.item_id, u2.path || l.item_id
      from uses u2
      join erp.recipe r on r.item_id = u2.item_id and r.status = 'active'
      join erp.recipe_line l on l.recipe_id = r.recipe_id
     where not (l.item_id = any (u2.path))
  )
  select (select string_agg(i.code, ' → ' order by o.n)
            from unnest(u3.path) with ordinality as o(item_id, n)
            join erp.item i on i.item_id = o.item_id)
    into v_cycle
    from uses u3
   where u3.item_id = v_item.item_id
   limit 1;
  if v_cycle is not null then
    raise exception '% would contain itself: % (MFG-003)', v_item.code, v_item.code || ' → ' || v_cycle
      using errcode = 'restrict_violation', constraint = 'recipe_contains_itself',
            hint = 'A recipe cannot use an item made, in the end, from what it makes.';
  end if;

  -- "Now" is the clock once the locks are held, never p_decided_at alone (0018's finding).
  v_clock := greatest(clock_timestamp(), p_decided_at);
  v_from := coalesce(p_effective_from, v_clock);
  if v_from < v_clock then
    raise exception 'a recipe takes effect now or later, never before it was set (MNU-011)'
      using errcode = 'check_violation', constraint = 'recipe_not_backdated',
            hint = 'A batch already recorded keeps the version it was made by.';
  end if;
  if exists (select 1 from erp.recipe r
              where r.item_id = v_item.item_id and r.status = 'active' and r.effective_from = v_from) then
    raise exception '% already has a recipe from %; withdraw that one first', v_item.code, v_from
      using errcode = 'unique_violation', constraint = 'recipe_one_per_moment';
  end if;

  insert into erp.recipe_decision (
    decision_id, kind, recipe_id, item_id, yield_unit_id, unit_key, factor, yield_quantity, yield_base, effective_from,
    status, facility_id, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'recipe_set', p_recipe_id, v_item.item_id, u.item_unit_id, u.unit_key, u.factor, v_yield[1], v_yield[2],
    v_from, 'active', f.facility_id, btrim(p_reason), p_actor_id, p_decided_at
  );
  insert into erp.recipe (
    recipe_id, item_id, yield_unit_id, unit_key, factor, yield_quantity, yield_base, effective_from, status, as_of_decision_id
  ) values (
    p_recipe_id, v_item.item_id, u.item_unit_id, u.unit_key, u.factor, v_yield[1], v_yield[2], v_from, 'active', p_decision_id
  );
  insert into erp.recipe_line (recipe_id, line_no, item_unit_id, item_id, unit_key, factor, quantity, base_quantity)
  select p_recipe_id, x.n, u2.item_unit_id, u2.item_id, u2.unit_key, u2.factor, x.qty, x.base
    from unnest(l_unit, l_qty, l_base) with ordinality as x(unit, qty, base, n)
    join erp.item_unit u2 on u2.item_unit_id = x.unit;
end;
$$;

-- Takes back a version set ahead, before its moment comes. A version in effect is history.
create or replace function erp.withdraw_recipe(
  p_decision_id uuid,
  p_facility_id uuid,
  p_recipe_id   uuid,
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
  f      erp.facility := erp.recipe_acting_at(p_facility_id);
  v_item uuid;
  r      erp.recipe;
begin
  perform erp.assert_permitted(p_actor_id, 'factory.production', 'write', f.facility_id);
  perform erp.assert_recipe_decision_is_new(p_decision_id);
  if f.facility_id is not null then
    f := erp.assert_facility_open(f.facility_id);
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a recipe decision states why it was made'
      using errcode = 'check_violation', constraint = 'recipe_decision_reason_is_stated';
  end if;
  -- item_id never changes, so reading it unlocked is safe.
  select x.item_id into v_item
    from erp.recipe x join erp.item i on i.item_id = x.item_id
   where x.recipe_id = p_recipe_id and (f.facility_id is null or i.brand_id = erp.facility_brand(f));
  if not found then
    raise exception 'no recipe %', p_recipe_id using errcode = 'no_data_found', constraint = 'recipe_exists';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('erp.recipe:' || v_item::text, 0));
  select * into r from erp.recipe x where x.recipe_id = p_recipe_id for update;
  if r.status = 'withdrawn' then
    raise exception 'recipe % is already withdrawn', r.recipe_id
      using errcode = 'restrict_violation', constraint = 'recipe_already_withdrawn';
  end if;
  if r.effective_from <= greatest(clock_timestamp(), p_decided_at) then
    raise exception 'recipe % is in effect: set a new version instead of withdrawing it', r.recipe_id
      using errcode = 'restrict_violation', constraint = 'recipe_in_effect';
  end if;

  insert into erp.recipe_decision (
    decision_id, kind, recipe_id, item_id, yield_unit_id, unit_key, factor, yield_quantity, yield_base, effective_from,
    status, facility_id, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'recipe_withdrawn', r.recipe_id, r.item_id, r.yield_unit_id, r.unit_key, r.factor, r.yield_quantity,
    r.yield_base, r.effective_from, 'withdrawn', f.facility_id, btrim(p_reason), p_actor_id, p_decided_at
  );
  update erp.recipe
     set status = 'withdrawn', as_of_decision_id = p_decision_id, updated_at = now()
   where recipe_id = r.recipe_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The production write routes (CAP-P04, IAM-006)
-- ---------------------------------------------------------------------------

-- A batch made at a factory (P3, P4): p_quantity of the pack p_item_unit_id names, as decimal
-- text, made at p_produced_at — the clock when NULL, a past moment when entered late — by the
-- version of its recipe in force then. p_lines is what was used: 1 to 100 of {item_unit_id,
-- quantity}, one per item, every item the recipe names among them, "0" where none of it was
-- used, and anything else used besides — a raw ingredient, a semi-finished item or packaging of
-- the factory's brand. One stock decision of kind production, under this decision's id, takes
-- out every quantity used and puts in what was made; 0020's rules decide the rest, the override
-- of negative stock included.
create or replace function erp.record_production_batch(
  p_decision_id     uuid,
  p_facility_id     uuid,
  p_batch_id        uuid,
  p_item_unit_id    uuid,
  p_quantity        text,
  p_lines           jsonb,
  p_produced_at     timestamptz,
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
  f        erp.facility;
  u        erp.item_unit;
  v_item   erp.item;
  lu       erp.item_unit;
  v_input  erp.item;
  r        erp.recipe;
  v_made   numeric[];
  v_amount numeric[];
  v_line   jsonb;
  v_no     integer := 0;
  v_note   text;
  v_at     timestamptz;
  v_code   text;
  s        erp.stock_decision;
  l_item   uuid[] := '{}';
  l_unit   uuid[] := '{}';
  l_qty    numeric[] := '{}';
  l_base   numeric[] := '{}';
  v_stock  jsonb := '[]'::jsonb;
begin
  perform erp.assert_stock_facility_named(p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'factory.production', 'write', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'write', p_facility_id);
  perform erp.assert_production_decision_is_new(p_decision_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  f := erp.production_factory(p_facility_id);
  f := erp.assert_facility_open(p_facility_id);
  if p_batch_id is null then
    raise exception 'a batch has an id' using errcode = 'check_violation', constraint = 'production_batch_id_is_stated';
  end if;
  if exists (select 1 from erp.production_batch b where b.batch_id = p_batch_id) then
    raise exception 'production batch % is already recorded', p_batch_id
      using errcode = 'unique_violation', constraint = 'production_batch_pkey';
  end if;
  v_note := erp.production_note(p_note, false);

  -- What was made: new work, so the item and its pack are active (0012's seam).
  u := erp.recipe_conversion(p_item_unit_id::text, erp.facility_brand(f));
  v_item := erp.assert_item_active(u.item_id, array['semi_finished', 'finished_product']);
  select * into u from erp.item_unit x where x.item_unit_id = u.item_unit_id;
  if u.status <> 'active' then
    raise exception 'conversion % is retired: a batch is made in an active pack (I-7)', u.item_unit_id
      using errcode = 'restrict_violation', constraint = 'production_conversion_is_active';
  end if;
  v_made := erp.recipe_quantity(to_jsonb(p_quantity), u.factor, false, 'what was made', 'production');

  -- The version in force when it was made, read under the item's recipe lock, shared, which
  -- every recipe decision about it takes exclusively. The moment is the seam's: stated, or the
  -- clock, which the seam reads again once it holds the balance locks and is asked again below.
  perform pg_advisory_xact_lock_shared(hashtextextended('erp.recipe:' || v_item.item_id::text, 0));
  v_at := coalesce(p_produced_at, greatest(clock_timestamp(), p_decided_at));
  r := erp.recipe_in_force(v_item.item_id, v_at);
  if r.recipe_id is null then
    raise exception '% has no recipe in force at %', v_item.code, erp.stock_moment(v_at, f.tz_name)
      using errcode = 'no_data_found', constraint = 'production_recipe_exists',
            hint = 'Set its recipe before recording a batch of it.';
  end if;

  -- What was used.
  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 100 then
    raise exception 'a batch states 1 to 100 lines of what it used'
      using errcode = 'check_violation', constraint = 'production_lines_are_stated';
  end if;
  for v_line in select x.value from jsonb_array_elements(p_lines) as x loop
    v_no := v_no + 1;
    if jsonb_typeof(v_line) <> 'object'
       or exists (select 1 from jsonb_object_keys(v_line) k where k not in ('item_unit_id', 'quantity')) then
      raise exception 'line %: a line names the pack it used, by its id, and its quantity, and nothing else', v_no
        using errcode = 'check_violation', constraint = 'production_lines_are_stated';
    end if;
    lu := erp.recipe_conversion(v_line ->> 'item_unit_id', v_item.brand_id);
    if lu.item_id = v_item.item_id then
      raise exception 'line %: % is what this batch made, and is not one of its ingredients', v_no, v_item.code
        using errcode = 'check_violation', constraint = 'production_line_is_its_output';
    end if;
    if lu.item_id = any (l_item) then
      raise exception 'line %: that item is already on line %', v_no, array_position(l_item, lu.item_id)
        using errcode = 'check_violation', constraint = 'production_line_item_once',
              hint = 'One line per item: add the quantities together, in one pack.';
    end if;
    -- Using what is on hand is not new work: a retired item or pack may still be used up.
    select * into v_input from erp.item i where i.item_id = lu.item_id;
    if v_input.item_kind not in ('raw_ingredient', 'semi_finished', 'packaging') then
      raise exception 'line %: % is a % and is not used in production (INV-002)', v_no, v_input.code, v_input.item_kind
        using errcode = 'restrict_violation', constraint = 'item_kind_not_allowed';
    end if;
    v_amount := erp.recipe_quantity(v_line -> 'quantity', lu.factor, true, 'line ' || v_no, 'production_line');
    if v_amount[1] = 0 and not exists (select 1 from erp.recipe_line l where l.recipe_id = r.recipe_id and l.item_id = lu.item_id) then
      raise exception 'line %: % is not in the recipe; leave it out if none was used', v_no, v_input.code
        using errcode = 'check_violation', constraint = 'production_line_quantity_is_exact';
    end if;
    l_item := array_append(l_item, lu.item_id);
    l_unit := array_append(l_unit, lu.item_unit_id);
    l_qty := array_append(l_qty, v_amount[1]);
    l_base := array_append(l_base, v_amount[2]);
    if v_amount[1] > 0 then
      v_stock := v_stock || jsonb_build_array(jsonb_build_object(
        'item_unit_id', lu.item_unit_id, 'quantity', v_amount[1]::text, 'direction', 'out'));
    end if;
  end loop;
  -- P3: every item the recipe names is stated, so none is left out by not looking.
  select i.code into v_code
    from erp.recipe_line l join erp.item i on i.item_id = l.item_id
   where l.recipe_id = r.recipe_id and not (l.item_id = any (l_item))
   order by l.line_no
   limit 1;
  if found then
    raise exception 'the recipe uses %: say how much was used, "0" if none', v_code
      using errcode = 'check_violation', constraint = 'production_recipe_line_stated';
  end if;

  -- What was made goes in, after what was used, so its ledger line is the last.
  v_stock := v_stock || jsonb_build_array(jsonb_build_object(
    'item_unit_id', u.item_unit_id, 'quantity', v_made[1]::text, 'direction', 'in'));
  -- Fixed, and naming no batch: a stock reader need not read production. The batch is here.
  perform erp.post_stock(p_decision_id, 'production', f.facility_id, p_produced_at, v_stock, null,
                         'Production batch', p_override_reason, p_actor_id, p_decided_at);
  select * into s from erp.stock_decision d where d.decision_id = p_decision_id;
  -- The seam's own "now" may be a moment later than the one read above; a version taking effect
  -- in between is not this batch's.
  if (erp.recipe_in_force(v_item.item_id, s.occurred_at)).recipe_id is distinct from r.recipe_id then
    raise exception '% took a new recipe as this batch was recorded: record it again', v_item.code
      using errcode = 'restrict_violation', constraint = 'production_recipe_moved';
  end if;

  insert into erp.production_decision (
    decision_id, kind, batch_id, facility_id, state, item_unit_id, item_id, unit_key, factor, quantity, base_quantity,
    recipe_id, produced_at, business_date, stock_decision_id, stock_kind, note, actor_id, decided_at
  ) values (
    p_decision_id, 'batch_recorded', p_batch_id, f.facility_id, 'recorded', u.item_unit_id, u.item_id, u.unit_key, u.factor,
    v_made[1], v_made[2], r.recipe_id, s.occurred_at, s.business_date, p_decision_id, 'production', v_note, p_actor_id,
    p_decided_at
  );
  insert into erp.production_batch (
    batch_id, facility_id, item_unit_id, item_id, unit_key, factor, quantity, base_quantity, recipe_id, produced_at,
    business_date, recorded_decision_id, recorded_by, state, as_of_decision_id
  ) values (
    p_batch_id, f.facility_id, u.item_unit_id, u.item_id, u.unit_key, u.factor, v_made[1], v_made[2], r.recipe_id,
    s.occurred_at, s.business_date, p_decision_id, p_actor_id, 'recorded', p_decision_id
  );
  insert into erp.production_batch_line (
    batch_id, line_no, item_unit_id, item_id, unit_key, factor, quantity, base_quantity, expected_base_quantity
  )
  select p_batch_id, x.n, u2.item_unit_id, u2.item_id, u2.unit_key, u2.factor, x.qty, x.base,
         coalesce((select e.expected_base from erp.recipe_expected(r.recipe_id, v_made[2]) e where e.item_id = u2.item_id), 0)
    from unnest(l_unit, l_qty, l_base) with ordinality as x(unit, qty, base, n)
    join erp.item_unit u2 on u2.item_unit_id = x.unit;
end;
$$;

-- A batch recorded wrongly is reversed, with a reason: what it used goes back in and what it
-- made comes out — by an override with a reason, where that has since been sent or used — at
-- the batch's own moment, as every reversal is (0020). A batch made, in truth, is recorded again.
create or replace function erp.reverse_production_batch(
  p_decision_id     uuid,
  p_facility_id     uuid,
  p_batch_id        uuid,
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
  b      erp.production_batch;
  v_note text;
begin
  perform erp.assert_stock_facility_named(p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'factory.production', 'write', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'write', p_facility_id);
  perform erp.assert_production_decision_is_new(p_decision_id);
  perform erp.assert_stock_decision_is_new(p_decision_id);
  select * into b from erp.production_batch x
   where x.batch_id = p_batch_id and x.facility_id = p_facility_id
     for update;
  if not found then
    raise exception 'no production batch %', p_batch_id
      using errcode = 'no_data_found', constraint = 'production_batch_exists';
  end if;
  if b.state = 'reversed' then
    raise exception 'production batch % is already reversed', b.batch_id
      using errcode = 'restrict_violation', constraint = 'production_batch_already_reversed';
  end if;
  v_note := erp.production_note(p_note, true);

  perform erp.post_stock(p_decision_id, 'reversal', b.facility_id, null, null, b.recorded_decision_id,
                         v_note, p_override_reason, p_actor_id, p_decided_at);
  insert into erp.production_decision (
    decision_id, kind, batch_id, facility_id, state, stock_decision_id, stock_kind, reverses_decision_id, note,
    actor_id, decided_at
  ) values (
    p_decision_id, 'batch_reversed', b.batch_id, b.facility_id, 'reversed', p_decision_id, 'reversal',
    b.recorded_decision_id, v_note, p_actor_id, p_decided_at
  );
  update erp.production_batch
     set state = 'reversed', as_of_decision_id = p_decision_id, updated_at = now()
   where batch_id = b.batch_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The gated reads — the runtime's only view of recipes and batches (CAP-P02, IAM-006)
-- ---------------------------------------------------------------------------

-- A recipe names items, so every read asks for read on items too. Read for the organisation or
-- at a factory, which reaches its brand's items alone.

-- The items with a recipe: the version in force now, if any, and the next one set ahead.
create or replace function erp.recipes(p_actor_id uuid, p_facility_id uuid)
returns table (
  item_id uuid, code text, name_en text, name_ar text, item_kind text, base_unit_key text, item_status text,
  recipe_id uuid, yield_unit_id uuid, unit_key text, factor text, yield_quantity text, yield_base text,
  effective_from timestamptz, line_count integer, next_recipe_id uuid, next_effective_from timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  f       erp.facility := erp.recipe_acting_at(p_facility_id);
  v_brand uuid := erp.facility_brand(f);
  v_now   timestamptz := clock_timestamp();
begin
  perform erp.assert_permitted(p_actor_id, 'factory.production', 'read', f.facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', f.facility_id);

  return query
  select i.item_id, i.code::text, i.name_en, i.name_ar, i.item_kind, i.base_unit_key::text, i.status,
         r.recipe_id, r.yield_unit_id, r.unit_key, trim_scale(r.factor)::text, trim_scale(r.yield_quantity)::text,
         trim_scale(r.yield_base)::text, r.effective_from,
         (select count(*)::integer from erp.recipe_line l where l.recipe_id = r.recipe_id),
         n.recipe_id, n.effective_from
    from erp.item i
    left join lateral (select x.* from erp.recipe x
                        where x.item_id = i.item_id and x.status = 'active' and x.effective_from <= v_now
                        order by x.effective_from desc limit 1) r on true
    left join lateral (select x.* from erp.recipe x
                        where x.item_id = i.item_id and x.status = 'active' and x.effective_from > v_now
                        order by x.effective_from limit 1) n on true
   where (v_brand is null or i.brand_id = v_brand)
     and exists (select 1 from erp.recipe x where x.item_id = i.item_id)
   order by i.code collate "C";
end;
$$;

-- Every version of an item's recipe ever set, newest moment first, with its lines and who set
-- it, the one in force now marked (MNU-011). The read the edge makes to confirm a retried write.
create or replace function erp.item_recipes(p_actor_id uuid, p_facility_id uuid, p_item_id uuid)
returns table (
  recipe_id uuid, yield_unit_id uuid, unit_key text, factor text, yield_quantity text, yield_base text,
  effective_from timestamptz, status text, in_force boolean, as_of_decision_id uuid,
  set_by uuid, set_at timestamptz, set_reason text, set_decision_id uuid, lines jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  f       erp.facility := erp.recipe_acting_at(p_facility_id);
  v_brand uuid := erp.facility_brand(f);
  v_now   erp.recipe;
begin
  perform erp.assert_permitted(p_actor_id, 'factory.production', 'read', f.facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', f.facility_id);
  if not exists (select 1 from erp.item i where i.item_id = p_item_id and (v_brand is null or i.brand_id = v_brand)) then
    raise exception 'no item %', p_item_id using errcode = 'no_data_found', constraint = 'item_exists';
  end if;
  v_now := erp.recipe_in_force(p_item_id, clock_timestamp());

  return query
  select r.recipe_id, r.yield_unit_id, r.unit_key, trim_scale(r.factor)::text, trim_scale(r.yield_quantity)::text,
         trim_scale(r.yield_base)::text, r.effective_from, r.status, r.recipe_id = v_now.recipe_id is true,
         r.as_of_decision_id, d.actor_id, d.decided_at, d.reason, d.decision_id,
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'line_no', l.line_no, 'item_id', l.item_id, 'code', i.code, 'name_en', i.name_en, 'name_ar', i.name_ar,
                   'item_kind', i.item_kind, 'base_unit_key', i.base_unit_key, 'item_unit_id', l.item_unit_id,
                   'unit_key', l.unit_key, 'factor', trim_scale(l.factor)::text, 'quantity', trim_scale(l.quantity)::text,
                   'base_quantity', trim_scale(l.base_quantity)::text)
                 order by l.line_no), '[]'::jsonb)
            from erp.recipe_line l join erp.item i on i.item_id = l.item_id
           where l.recipe_id = r.recipe_id)
    from erp.recipe r
    join erp.recipe_decision d on d.recipe_id = r.recipe_id and d.kind = 'recipe_set'
   where r.item_id = p_item_id
   order by r.effective_from desc, d.seq desc;
end;
$$;

-- What a batch of p_quantity of a pack should use, by the recipe in force at p_at (now when
-- NULL), per item in each item's base unit, beside what the factory holds: the form's first
-- figures, which the manager corrects to what was really used (P3). Read at the factory only:
-- it names the factory's stock.
create or replace function erp.production_requirements(
  p_actor_id     uuid,
  p_facility_id  uuid,
  p_item_unit_id uuid,
  p_quantity     text,
  p_at           timestamptz default null
)
returns table (
  recipe_id uuid, line_no integer, item_id uuid, code text, name_en text, name_ar text, item_kind text,
  base_unit_key text, item_unit_id uuid, unit_key text, factor text, expected_base text, on_hand text
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  f      erp.facility;
  u      erp.item_unit;
  v_made numeric[];
  r      erp.recipe;
begin
  perform erp.assert_stock_facility_named(p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'factory.production', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.stock', 'read', p_facility_id);
  f := erp.production_factory(p_facility_id);
  u := erp.recipe_conversion(p_item_unit_id::text, erp.facility_brand(f));
  v_made := erp.recipe_quantity(to_jsonb(p_quantity), u.factor, false, 'what is made', 'production');
  r := erp.recipe_in_force(u.item_id, coalesce(p_at, clock_timestamp()));
  if r.recipe_id is null then
    raise exception 'that item has no recipe in force then'
      using errcode = 'no_data_found', constraint = 'production_recipe_exists',
            hint = 'Set its recipe before recording a batch of it.';
  end if;

  return query
  select r.recipe_id, l.line_no, l.item_id, i.code::text, i.name_en, i.name_ar, i.item_kind, i.base_unit_key::text,
         l.item_unit_id, l.unit_key, trim_scale(l.factor)::text, e.expected_base::text,
         trim_scale(coalesce(b.on_hand, 0))::text
    from erp.recipe_line l
    join erp.item i on i.item_id = l.item_id
    join erp.recipe_expected(r.recipe_id, v_made[2]) e on e.item_id = l.item_id
    left join erp.stock_balance b on b.facility_id = f.facility_id and b.item_id = l.item_id
   where l.recipe_id = r.recipe_id
   order by l.line_no;
end;
$$;

-- A factory's batches made on business days from p_from up to, not including, p_to — newest
-- first — with what each made and whether it stands. 1 to 366 days, as 0027's reports.
create or replace function erp.production_batches(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_from        date,
  p_to          date
)
returns table (
  batch_id uuid, business_date date, produced_at timestamptz, state text,
  item_id uuid, code text, name_en text, name_ar text, base_unit_key text,
  item_unit_id uuid, unit_key text, quantity text, base_quantity text, recipe_id uuid,
  line_count integer, recorded_by uuid, as_of_decision_id uuid
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  f erp.facility;
begin
  perform erp.assert_stock_facility_named(p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'factory.production', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  f := erp.production_factory(p_facility_id);
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > 366 then
    raise exception 'a period is 1 to 366 days, from its first day up to the day after its last'
      using errcode = 'invalid_parameter_value', constraint = 'production_period';
  end if;

  return query
  select b.batch_id, b.business_date, b.produced_at, b.state, i.item_id, i.code::text, i.name_en, i.name_ar,
         i.base_unit_key::text, b.item_unit_id, b.unit_key, trim_scale(b.quantity)::text,
         trim_scale(b.base_quantity)::text, b.recipe_id,
         (select count(*)::integer from erp.production_batch_line l where l.batch_id = b.batch_id),
         b.recorded_by, b.as_of_decision_id
    from erp.production_batch b
    join erp.item i on i.item_id = b.item_id
    join erp.production_decision d on d.decision_id = b.recorded_decision_id
   where b.facility_id = f.facility_id and b.business_date >= p_from and b.business_date < p_to
   order by b.produced_at desc, d.seq desc;
end;
$$;

-- One batch, whole: what it made, every line with what the recipe expected and what was used,
-- and every decision about it.
create or replace function erp.get_production_batch(p_actor_id uuid, p_facility_id uuid, p_batch_id uuid)
returns table (
  batch_id uuid, facility_id uuid, business_date date, produced_at timestamptz, state text,
  item_id uuid, code text, name_en text, name_ar text, base_unit_key text,
  item_unit_id uuid, unit_key text, factor text, quantity text, base_quantity text,
  recipe_id uuid, recipe_effective_from timestamptz, recorded_by uuid, as_of_decision_id uuid,
  lines jsonb, decisions jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  f erp.facility;
begin
  perform erp.assert_stock_facility_named(p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'factory.production', 'read', p_facility_id);
  perform erp.assert_permitted(p_actor_id, 'inventory.items', 'read', p_facility_id);
  f := erp.production_factory(p_facility_id);

  return query
  select b.batch_id, b.facility_id, b.business_date, b.produced_at, b.state, i.item_id, i.code::text, i.name_en, i.name_ar,
         i.base_unit_key::text, b.item_unit_id, b.unit_key, trim_scale(b.factor)::text, trim_scale(b.quantity)::text,
         trim_scale(b.base_quantity)::text, b.recipe_id, r.effective_from, b.recorded_by, b.as_of_decision_id,
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'line_no', l.line_no, 'item_id', l.item_id, 'code', li.code, 'name_en', li.name_en, 'name_ar', li.name_ar,
                   'base_unit_key', li.base_unit_key, 'item_unit_id', l.item_unit_id, 'unit_key', l.unit_key,
                   'factor', trim_scale(l.factor)::text, 'quantity', trim_scale(l.quantity)::text,
                   'base_quantity', trim_scale(l.base_quantity)::text,
                   'expected_base_quantity', trim_scale(l.expected_base_quantity)::text,
                   'variance_base_quantity', trim_scale(l.base_quantity - l.expected_base_quantity)::text)
                 order by l.line_no), '[]'::jsonb)
            from erp.production_batch_line l join erp.item li on li.item_id = l.item_id
           where l.batch_id = b.batch_id),
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'decision_id', d.decision_id, 'seq', d.seq, 'kind', d.kind, 'state', d.state,
                   'stock_decision_id', d.stock_decision_id, 'reverses_decision_id', d.reverses_decision_id,
                   'note', d.note, 'actor_id', d.actor_id, 'decided_at', d.decided_at, 'recorded_at', d.recorded_at)
                 order by d.seq), '[]'::jsonb)
            from erp.production_decision d where d.batch_id = b.batch_id)
    from erp.production_batch b
    join erp.item i on i.item_id = b.item_id
    join erp.recipe r on r.recipe_id = b.recipe_id
   where b.batch_id = p_batch_id and b.facility_id = f.facility_id;
  if not found then
    raise exception 'no production batch %', p_batch_id
      using errcode = 'no_data_found', constraint = 'production_batch_exists';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- The capability (CAP-P01) — registered here, and hidden
-- ---------------------------------------------------------------------------

-- 0030's seed registered it as a fixture standing for a module nobody had built, as it did
-- inventory.stock until 0020; the seed keeps only its decision now.
insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('factory.production', 'Production', 'الإنتاج',
   array['MFG-003', 'MFG-005', 'MFG-006', 'MNU-011', 'PRG-014'], false, timestamptz '2026-12-15 00:00:00+00');

-- CAP-P07. Production consumes stock, so stock cannot be closed while production is open.
insert into erp.capability_depends_on (capability_key, depends_on_key) values
  ('factory.production', 'inventory.stock');

-- A real database's only role is the administrator (0011). Who else sets recipes and records
-- batches is the seed's business (0035) and, in a real one, the owner's (ADR-0036).
insert into erp.role_permission (role_key, capability_key, action) values
  ('administrator', 'factory.production', 'read'),
  ('administrator', 'factory.production', 'write');

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

-- erp_app gets no privilege on the six tables: writes through the four routes, reads through
-- the five gated functions. Not the helpers, the guards or the seam.
grant execute on function
  erp.set_recipe(uuid, uuid, uuid, uuid, text, jsonb, timestamptz, text, uuid, timestamptz),
  erp.withdraw_recipe(uuid, uuid, uuid, text, uuid, timestamptz),
  erp.record_production_batch(uuid, uuid, uuid, uuid, text, jsonb, timestamptz, text, text, uuid, timestamptz),
  erp.reverse_production_batch(uuid, uuid, uuid, text, text, uuid, timestamptz),
  erp.recipes(uuid, uuid),
  erp.item_recipes(uuid, uuid, uuid),
  erp.production_requirements(uuid, uuid, uuid, text, timestamptz),
  erp.production_batches(uuid, uuid, date, date),
  erp.get_production_batch(uuid, uuid, uuid)
to erp_app;

-- erp_read keeps 0002's default SELECT on the six tables, for reporting.

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

-- Policies mirror grants and never widen them (0008's rule): erp_app has no grant here.
do $$
declare
  t text;
begin
  foreach t in array array['recipe_decision', 'recipe', 'recipe_line', 'production_decision', 'production_batch',
                           'production_batch_line'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;
