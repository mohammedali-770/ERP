-- 0220 · Payables, gap 62 — petty cash boxes: one keeper, a fixed float, receipts that count
--
-- Requirements: FIN-009 · PRG-014
-- ADR-0068 (proposed) · ADR-0060 F1, F4, F5, F6 · ADR-0066 (the lists a spend names) ·
-- ADR-0067 (budgets a spend counts against) · invariants I-6, I-7
--
-- The owner chose on 2026-12-17 (cards, one at a time):
--
--   P1. One keeper per box, and a box is at a facility.
--   P2. A box is topped up back to a fixed float, by a request the CFO approves: what the
--       receipts spent adds up, and the top-up brings the box back to its float.
--   P3. Every spend states its amount, expense category and cost centre, so it counts against
--       budgets, with 1 to 3 photos of its receipt.
--   P4. The accountant sets up a box, its keeper and its float; it holds cash only once the
--       CFO approves.
--   P5. Each box has a cap on a single spend, set and approved with its float.
--
-- A top-up is its own record, not a payment request: a payment request pays a supplier
-- (0051's supplier_id is not null and its checks, statements and repeats are a supplier's),
-- and a top-up pays the box's keeper. It moves as one does: raised by the accountant, approved
-- or rejected by the CFO who did not raise it, cancelled, and marked handed over by hand. No
-- route sends money anywhere (CLAUDE.md §6).
--
-- What is in a box is never kept: top-ups handed over less spends not voided.

-- ---------------------------------------------------------------------------
-- The capability (CAP-P01) — registered here, hidden (F6)
-- ---------------------------------------------------------------------------

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('finance.petty_cash', 'Petty cash', 'العهدة النقدية',
   array['FIN-009', 'PRG-014'], false, timestamptz '2026-12-18 00:00:00+00');

-- A box is topped up through payables' approvals: petty cash needs payment requests open.
insert into erp.capability_depends_on (capability_key, depends_on_key) values
  ('finance.petty_cash', 'finance.payment_requests');

-- The administrator holds both; the CFO reads every box, to decide what waits on it.
insert into erp.role_permission (role_key, capability_key, action) values
  ('administrator', 'finance.petty_cash', 'read'),
  ('administrator', 'finance.petty_cash', 'write'),
  ('cfo', 'finance.petty_cash', 'read');

-- ---------------------------------------------------------------------------
-- Boxes (P1, P4, P5)
-- ---------------------------------------------------------------------------

create table erp.petty_cash_box_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key.
  decision_id          uuid        primary key,
  seq                  bigint      generated always as identity constraint petty_cash_box_decision_seq_key unique,
  kind                 text        not null
    constraint petty_cash_box_decision_kind_is_known
    check (kind in ('box_proposed', 'box_approved', 'box_rejected', 'box_withdrawn', 'box_retired')),
  box_id               uuid        not null,
  facility_id          uuid        not null constraint petty_cash_box_decision_facility_fkey
                                     references erp.facility (facility_id) on delete no action,
  code                 text        not null,
  name                 text        not null,
  -- The keeper, float and cap proposed, or the proposal decided; null on a retirement.
  keeper_id            uuid        constraint petty_cash_box_decision_keeper_fkey
                                     references erp.person (person_id) on delete no action,
  float_minor          bigint,
  cap_minor            bigint,
  -- THE BOX AS IT STANDS after this decision: in force, and waiting.
  approved_keeper_id   uuid,
  approved_float_minor bigint,
  approved_cap_minor   bigint,
  proposed_keeper_id   uuid,
  proposed_float_minor bigint,
  proposed_cap_minor   bigint,
  status               text        not null constraint petty_cash_box_status_is_known check (status in ('active', 'retired')),
  reason               text        constraint petty_cash_box_reason_is_canonical
                                     check (reason is null or (reason = btrim(reason) and length(reason) between 1 and 500)),
  actor_id             uuid        not null constraint petty_cash_box_decision_actor_is_a_person
                                     references erp.person (person_id) on delete no action,
  decided_at           timestamptz not null,
  recorded_at          timestamptz not null default now(),
  constraint petty_cash_box_figures_hold check (
    (float_minor is null or float_minor between 1 and 10000000000000)
    and (cap_minor is null or (cap_minor between 1 and 10000000000000 and cap_minor <= float_minor))),
  constraint petty_cash_box_decision_shape check (
    case kind
      when 'box_proposed' then keeper_id is not null and float_minor is not null and cap_minor is not null
                           and proposed_keeper_id = keeper_id and proposed_float_minor = float_minor
                           and proposed_cap_minor = cap_minor and status = 'active'
      when 'box_approved' then keeper_id is not null and approved_keeper_id = keeper_id
                           and approved_float_minor = float_minor and approved_cap_minor = cap_minor
                           and proposed_keeper_id is null and status = 'active'
      when 'box_rejected' then proposed_keeper_id is null and reason is not null and status = 'active'
      when 'box_withdrawn' then proposed_keeper_id is null and status = 'active'
      else keeper_id is null and proposed_keeper_id is null and status = 'retired' and reason is not null
    end),
  constraint petty_cash_box_decision_about unique (decision_id, box_id)
);

comment on table erp.petty_cash_box_decision is
  'Append-only record of every petty cash box decision (FIN-009, ADR-0068): a keeper, float and cap proposed by the accountant, approved or rejected by the CFO, withdrawn, or the box retired; who, when, why. Each row states the box as it then stood.';

create index ix_petty_cash_box_decision_box on erp.petty_cash_box_decision (box_id, seq);

create or replace function erp.petty_cash_log_is_append_only()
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
          hint = 'Record a further decision.';
end;
$$;

create trigger petty_cash_box_decision_append_only
  before update or delete or truncate on erp.petty_cash_box_decision
  for each statement
  execute function erp.petty_cash_log_is_append_only();

create table erp.petty_cash_box (
  box_id               uuid        primary key,
  facility_id          uuid        not null references erp.facility (facility_id) on delete no action,
  code                 text        not null constraint petty_cash_box_code_is_canonical check (code ~ '^[A-Z0-9][A-Z0-9-]{0,19}$'),
  name                 text        not null constraint petty_cash_box_name_is_canonical
                                     check (name = btrim(name) and length(name) between 1 and 80),
  -- P4: in force, null until a first approval.
  keeper_id            uuid        references erp.person (person_id) on delete no action,
  float_minor          bigint,
  cap_minor            bigint,
  approved_decision_id uuid        references erp.petty_cash_box_decision (decision_id),
  -- A change waiting for the CFO, if any, and who proposed it.
  proposed_keeper_id   uuid        references erp.person (person_id) on delete no action,
  proposed_float_minor bigint,
  proposed_cap_minor   bigint,
  proposed_by          uuid        references erp.person (person_id) on delete no action,
  status               text        not null,
  as_of_decision_id    uuid        not null constraint petty_cash_box_as_of_decision_id_fkey
                                     references erp.petty_cash_box_decision (decision_id),
  updated_at           timestamptz not null default now(),
  constraint petty_cash_box_code_once unique (code),
  constraint petty_cash_box_of_its_facility unique (box_id, facility_id),
  constraint petty_cash_box_stamp_is_its_decision foreign key (as_of_decision_id, box_id)
    references erp.petty_cash_box_decision (decision_id, box_id),
  constraint petty_cash_box_in_force_is_whole check (
    (keeper_id is null) = (float_minor is null) and (float_minor is null) = (cap_minor is null)
    and (cap_minor is null) = (approved_decision_id is null)),
  constraint petty_cash_box_waiting_is_whole check (
    (proposed_keeper_id is null) = (proposed_float_minor is null)
    and (proposed_float_minor is null) = (proposed_cap_minor is null)
    and (proposed_cap_minor is null) = (proposed_by is null)),
  constraint petty_cash_box_retired_waits_for_nothing check (status = 'active' or proposed_keeper_id is null)
);

comment on table erp.petty_cash_box is
  'A petty cash box at a facility (FIN-009, ADR-0068) as its latest decision states it: its keeper, float and most-per-spend in force, and a change waiting. Retired, never deleted. What is in it is read, never kept.';

-- A box keeps its facility, code and name, stays retired, and is never deleted or truncated,
-- binding the owner too.
create or replace function erp.petty_cash_box_is_kept()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated', tg_table_name
      using errcode = 'restrict_violation', constraint = 'petty_cash_box_never_deleted';
  elsif tg_op = 'DELETE' then
    raise exception 'a petty cash box is never deleted: retire it'
      using errcode = 'restrict_violation', constraint = 'petty_cash_box_never_deleted';
  end if;
  if new.box_id is distinct from old.box_id or new.facility_id is distinct from old.facility_id
     or new.code is distinct from old.code or new.name is distinct from old.name then
    raise exception 'a petty cash box keeps its facility, code and name'
      using errcode = 'restrict_violation', constraint = 'petty_cash_box_fixed';
  end if;
  if old.status = 'retired' and new.status <> 'retired' then
    raise exception 'a retired petty cash box stays retired'
      using errcode = 'restrict_violation', constraint = 'petty_cash_box_fixed';
  end if;
  return new;
end;
$$;

create trigger petty_cash_box_is_kept
  before update or delete on erp.petty_cash_box
  for each row
  execute function erp.petty_cash_box_is_kept();
create trigger petty_cash_box_never_truncated
  before truncate on erp.petty_cash_box
  for each statement
  execute function erp.petty_cash_box_is_kept();

-- ---------------------------------------------------------------------------
-- Spends and their receipts (P3)
-- ---------------------------------------------------------------------------

create table erp.petty_cash_spend (
  spend_id             uuid        primary key,
  box_id               uuid        not null,
  facility_id          uuid        not null,
  amount_minor         bigint      not null constraint petty_cash_spend_amount_is_whole
                                     check (amount_minor between 1 and 10000000000000),
  spent_on             date        not null,
  expense_category_id  uuid        not null references erp.expense_category (expense_category_id) on delete no action,
  cost_centre_id       uuid        not null references erp.cost_centre (cost_centre_id) on delete no action,
  description          text        not null constraint petty_cash_spend_description_is_canonical
                                     check (description = btrim(description) and length(description) between 1 and 200),
  recorded_by          uuid        not null references erp.person (person_id) on delete no action,
  decided_at           timestamptz not null,
  recorded_at          timestamptz not null default now(),
  constraint petty_cash_spend_of_its_box foreign key (box_id, facility_id)
    references erp.petty_cash_box (box_id, facility_id)
);

comment on table erp.petty_cash_spend is
  'A spend from a petty cash box (FIN-009, ADR-0068 P3) by its keeper: how much, on what day, for what, against which expense category and cost centre. Written once, kept for good; a mistake is voided.';

create index ix_petty_cash_spend_box on erp.petty_cash_spend (box_id, spent_on);
create index ix_petty_cash_spend_budget on erp.petty_cash_spend (spent_on, expense_category_id, cost_centre_id);

create table erp.petty_cash_receipt (
  spend_id     uuid        not null references erp.petty_cash_spend (spend_id),
  seq          integer     not null constraint petty_cash_receipt_at_most_three check (seq between 1 and 3),
  content_type text        not null
    constraint petty_cash_receipt_is_a_photo check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  content      bytea       not null
    constraint petty_cash_receipt_is_small check (octet_length(content) between 1 and 2097152),
  sha256       text        not null constraint petty_cash_receipt_sha256_is_hex check (sha256 ~ '^[0-9a-f]{64}$'),
  added_at     timestamptz not null default now(),
  primary key (spend_id, seq)
);

comment on table erp.petty_cash_receipt is
  'ADR-0068 P3. One to three photos of a petty cash spend''s receipt, added with the spend; kept for good.';

create table erp.petty_cash_spend_void (
  spend_id   uuid        primary key references erp.petty_cash_spend (spend_id),
  reason     text        not null constraint petty_cash_void_reason_is_canonical
                           check (reason = btrim(reason) and length(reason) between 1 and 500),
  voided_by  uuid        not null references erp.person (person_id) on delete no action,
  decided_at timestamptz not null,
  recorded_at timestamptz not null default now()
);

comment on table erp.petty_cash_spend_void is
  'ADR-0068 §3. A petty cash spend voided by the accountant, saying why: its cash is back in the box. Written once.';

-- A spend, its receipts and its voiding are written once and kept for good, binding the owner too.
create or replace function erp.petty_cash_record_is_kept()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated', tg_table_name
      using errcode = 'restrict_violation', constraint = 'petty_cash_record_is_kept';
  elsif tg_op = 'DELETE' then
    raise exception 'a petty cash record is kept for good: void a spend instead'
      using errcode = 'restrict_violation', constraint = 'petty_cash_record_is_kept';
  end if;
  raise exception 'a petty cash record is written once'
    using errcode = 'restrict_violation', constraint = 'petty_cash_record_is_fixed';
end;
$$;

create trigger petty_cash_spend_is_fixed_and_kept
  before update or delete on erp.petty_cash_spend
  for each row execute function erp.petty_cash_record_is_kept();
create trigger petty_cash_spends_are_never_truncated
  before truncate on erp.petty_cash_spend
  for each statement execute function erp.petty_cash_record_is_kept();
create trigger petty_cash_receipt_is_fixed_and_kept
  before update or delete on erp.petty_cash_receipt
  for each row execute function erp.petty_cash_record_is_kept();
create trigger petty_cash_receipts_are_never_truncated
  before truncate on erp.petty_cash_receipt
  for each statement execute function erp.petty_cash_record_is_kept();
create trigger petty_cash_spend_void_is_fixed_and_kept
  before update or delete on erp.petty_cash_spend_void
  for each row execute function erp.petty_cash_record_is_kept();
create trigger petty_cash_spend_voids_are_never_truncated
  before truncate on erp.petty_cash_spend_void
  for each statement execute function erp.petty_cash_record_is_kept();

-- ---------------------------------------------------------------------------
-- Top-ups (P2)
-- ---------------------------------------------------------------------------

create table erp.petty_cash_top_up_decision (
  decision_id   uuid        primary key,
  seq           bigint      generated always as identity constraint petty_cash_top_up_decision_seq_key unique,
  kind          text        not null
    constraint petty_cash_top_up_decision_kind_is_known
    check (kind in ('top_up_raised', 'top_up_approved', 'top_up_rejected', 'top_up_cancelled', 'top_up_handed_over')),
  top_up_id     uuid        not null,
  box_id        uuid        not null constraint petty_cash_top_up_decision_box_fkey
                              references erp.petty_cash_box (box_id) on delete no action,
  state         text        not null
    constraint petty_cash_top_up_state_is_known
    check (state in ('requested', 'approved', 'rejected', 'cancelled', 'handed_over')),
  amount_minor  bigint      not null constraint petty_cash_top_up_amount_is_whole
                              check (amount_minor between 1 and 10000000000000),
  handed_on     date,
  way           text        constraint petty_cash_top_up_way_is_known check (way is null or way in ('cash', 'bank_transfer')),
  reference     text        constraint petty_cash_top_up_reference_is_canonical
                              check (reference is null or (reference = btrim(reference) and length(reference) between 1 and 100)),
  reason        text        constraint petty_cash_top_up_reason_is_canonical
                              check (reason is null or (reason = btrim(reason) and length(reason) between 1 and 500)),
  actor_id      uuid        not null constraint petty_cash_top_up_decision_actor_is_a_person
                              references erp.person (person_id) on delete no action,
  decided_at    timestamptz not null,
  recorded_at   timestamptz not null default now(),
  constraint petty_cash_top_up_decision_shape check (
    case kind
      when 'top_up_raised' then state = 'requested' and handed_on is null and way is null
      when 'top_up_approved' then state = 'approved' and handed_on is null and way is null
      when 'top_up_rejected' then state = 'rejected' and handed_on is null and way is null and reason is not null
      when 'top_up_cancelled' then state = 'cancelled' and handed_on is null and way is null
      else state = 'handed_over' and handed_on is not null and way is not null
    end),
  constraint petty_cash_top_up_decision_about unique (decision_id, top_up_id)
);

comment on table erp.petty_cash_top_up_decision is
  'Append-only record of every petty cash top-up decision (FIN-009, ADR-0068 P2): raised by the accountant to bring a box back to its float, approved or rejected by the CFO, cancelled, or marked handed over by hand; who, when, why. Nothing is sent anywhere.';

create index ix_petty_cash_top_up_decision_top_up on erp.petty_cash_top_up_decision (top_up_id, seq);

create trigger petty_cash_top_up_decision_append_only
  before update or delete or truncate on erp.petty_cash_top_up_decision
  for each statement
  execute function erp.petty_cash_log_is_append_only();

create table erp.petty_cash_top_up (
  top_up_id         uuid        primary key,
  box_id            uuid        not null references erp.petty_cash_box (box_id) on delete no action,
  amount_minor      bigint      not null,
  requested_by      uuid        not null references erp.person (person_id) on delete no action,
  requested_at      timestamptz not null,
  state             text        not null,
  handed_on         date,
  way               text,
  reference         text,
  as_of_decision_id uuid        not null constraint petty_cash_top_up_as_of_decision_id_fkey
                                  references erp.petty_cash_top_up_decision (decision_id),
  updated_at        timestamptz not null default now(),
  constraint petty_cash_top_up_stamp_is_its_decision foreign key (as_of_decision_id, top_up_id)
    references erp.petty_cash_top_up_decision (decision_id, top_up_id)
);

comment on table erp.petty_cash_top_up is
  'A top-up of a petty cash box (FIN-009, ADR-0068 P2): as raised — fixed for good — and in the state its latest decision put in force. Rejected or cancelled, never deleted.';

-- One top-up stands per box at a time.
create unique index petty_cash_top_up_one_standing on erp.petty_cash_top_up (box_id)
  where state in ('requested', 'approved');

create or replace function erp.petty_cash_top_up_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated', tg_table_name
      using errcode = 'restrict_violation', constraint = 'petty_cash_top_up_never_deleted';
  elsif tg_op = 'DELETE' then
    raise exception 'a top-up is never deleted: cancel it'
      using errcode = 'restrict_violation', constraint = 'petty_cash_top_up_never_deleted';
  end if;
  if (new.top_up_id, new.box_id, new.amount_minor, new.requested_by, new.requested_at)
     is distinct from (old.top_up_id, old.box_id, old.amount_minor, old.requested_by, old.requested_at) then
    raise exception 'a top-up is fixed as raised'
      using errcode = 'restrict_violation', constraint = 'petty_cash_top_up_fixed';
  end if;
  if not ((old.state = 'requested' and new.state in ('approved', 'rejected', 'cancelled'))
       or (old.state = 'approved' and new.state in ('handed_over', 'cancelled'))) then
    raise exception 'a top-up moves only forward: % cannot become %', old.state, new.state
      using errcode = 'restrict_violation', constraint = 'petty_cash_top_up_fixed';
  end if;
  return new;
end;
$$;

create trigger petty_cash_top_up_is_fixed
  before update or delete on erp.petty_cash_top_up
  for each row
  execute function erp.petty_cash_top_up_is_fixed();
create trigger petty_cash_top_up_never_truncated
  before truncate on erp.petty_cash_top_up
  for each statement
  execute function erp.petty_cash_top_up_is_fixed();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- §2. What is in a box: top-ups handed over less spends not voided. Never kept.
create or replace function erp.petty_cash_balance(p_box_id uuid)
returns bigint
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select (select coalesce(sum(t.amount_minor), 0) from erp.petty_cash_top_up t
           where t.box_id = p_box_id and t.state = 'handed_over')
       - (select coalesce(sum(s.amount_minor), 0) from erp.petty_cash_spend s
           where s.box_id = p_box_id
             and not exists (select 1 from erp.petty_cash_spend_void v where v.spend_id = s.spend_id));
$$;

create or replace function erp.petty_cash_today()
returns date
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select (now() at time zone 'Asia/Riyadh')::date;
$$;

create or replace function erp.petty_cash_reason(p_reason text, p_required boolean)
returns text
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
declare
  v text := nullif(btrim(p_reason), '');
begin
  if p_required and v is null then
    raise exception 'this says why'
      using errcode = 'check_violation', constraint = 'petty_cash_reason_is_stated';
  end if;
  if v is not null and length(v) > 500 then
    raise exception 'a reason is at most 500 characters'
      using errcode = 'check_violation', constraint = 'petty_cash_reason_is_stated';
  end if;
  return v;
end;
$$;

-- A retry, answered on the key the edge matches.
create or replace function erp.assert_petty_cash_is_new(p_kind text, p_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  v_found boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.petty_cash:' || p_kind || ':' || p_id::text, 0));
  v_found := case p_kind
    when 'box' then exists (select 1 from erp.petty_cash_box_decision d where d.decision_id = p_id)
    when 'top_up' then exists (select 1 from erp.petty_cash_top_up_decision d where d.decision_id = p_id)
    when 'spend' then exists (select 1 from erp.petty_cash_spend s where s.spend_id = p_id)
    when 'void' then exists (select 1 from erp.petty_cash_spend_void v where v.spend_id = p_id)
  end;
  if v_found then
    raise exception '% is already recorded', p_id
      using errcode = 'unique_violation',
            constraint = case p_kind when 'box' then 'petty_cash_box_decision_pkey'
                                     when 'top_up' then 'petty_cash_top_up_decision_pkey'
                                     when 'spend' then 'petty_cash_spend_pkey'
                                     else 'petty_cash_spend_void_pkey' end,
            hint = 'A retry of a call that already succeeded. Read the box to confirm.';
  end if;
end;
$$;

-- A box is read by whoever reads petty cash at its facility: its keeper there, and finance
-- (the accountant, the CFO) organisation-wide (F4). A box the actor may not read answers as missing.
create or replace function erp.assert_petty_cash_box_reads(p_actor_id uuid, p_box_id uuid)
returns erp.petty_cash_box
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  b erp.petty_cash_box;
begin
  select x.* into b from erp.petty_cash_box x where x.box_id = p_box_id;
  if b.box_id is null or not erp.permission_granted(p_actor_id, 'finance.petty_cash', 'read', b.facility_id) then
    raise exception 'no petty cash box %', p_box_id
      using errcode = 'no_data_found', constraint = 'petty_cash_box_exists';
  end if;
  perform erp.assert_permitted(p_actor_id, 'finance.petty_cash', 'read', b.facility_id);
  return b;
end;
$$;

-- ---------------------------------------------------------------------------
-- Setting up a box (P1, P4, P5)
-- ---------------------------------------------------------------------------

-- A keeper, float and cap proposed by whoever raises payment requests (the accountant),
-- against the decision read: null for a new box, which names its facility, code and name.
-- The keeper may keep petty cash at the box's facility. A change waiting is replaced.
create or replace function erp.propose_petty_cash_box(
  p_decision_id          uuid,
  p_box_id               uuid,
  p_facility_id          uuid,
  p_code                 text,
  p_name                 text,
  p_keeper_id            uuid,
  p_float_minor          bigint,
  p_cap_minor            bigint,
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
  b        erp.petty_cash_box;
  f        erp.facility;
  v_name   text := btrim(p_name);
  v_reason text := erp.petty_cash_reason(p_reason, false);
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_permitted(p_actor_id, 'finance.petty_cash', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_petty_cash_is_new('box', p_decision_id);
  if p_box_id is null then
    raise exception 'a petty cash box is named by its id'
      using errcode = 'not_null_violation', constraint = 'petty_cash_box_pkey';
  end if;
  if p_float_minor is null or p_float_minor not between 1 and 10000000000000 then
    raise exception 'a float is a whole number of halalas, more than nothing'
      using errcode = 'check_violation', constraint = 'petty_cash_box_figures_hold';
  end if;
  if p_cap_minor is null or p_cap_minor not between 1 and p_float_minor then
    raise exception 'the most for one spend is more than nothing and no more than the float'
      using errcode = 'check_violation', constraint = 'petty_cash_box_cap_within_float';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('erp.petty_cash_box:' || p_box_id::text, 0));
  select x.* into b from erp.petty_cash_box x where x.box_id = p_box_id for update;
  if (b.box_id is null and p_expected_decision_id is not null)
     or b.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this petty cash box has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'petty_cash_box_stale';
  end if;
  if b.status = 'retired' then
    raise exception 'this petty cash box is retired'
      using errcode = 'restrict_violation', constraint = 'petty_cash_box_retired';
  end if;
  if b.box_id is null then
    select x.* into f from erp.facility x where x.facility_id = p_facility_id;
    if f.facility_id is null or f.status <> 'open' then
      raise exception 'a petty cash box is at an open facility'
        using errcode = 'restrict_violation', constraint = 'petty_cash_box_at_an_open_facility';
    end if;
    if p_code is null or p_code !~ '^[A-Z0-9][A-Z0-9-]{0,19}$' then
      raise exception 'a box''s code is up to 20 capital letters, digits and dashes'
        using errcode = 'check_violation', constraint = 'petty_cash_box_code_is_canonical';
    end if;
    if v_name is null or length(v_name) not between 1 and 80 then
      raise exception 'a box''s name is 1 to 80 characters'
        using errcode = 'check_violation', constraint = 'petty_cash_box_name_is_canonical';
    end if;
    if exists (select 1 from erp.petty_cash_box x where x.code = p_code) then
      raise exception 'another petty cash box has the code %', p_code
        using errcode = 'unique_violation', constraint = 'petty_cash_box_code_once';
    end if;
  elsif (b.facility_id, b.code, b.name) is distinct from (p_facility_id, p_code, v_name) then
    raise exception 'a petty cash box keeps its facility, code and name'
      using errcode = 'restrict_violation', constraint = 'petty_cash_box_fixed';
  else
    f.facility_id := b.facility_id;
  end if;
  -- P1: the keeper is one person who may keep petty cash at the box's facility.
  if p_keeper_id is null or not erp.permission_granted(p_keeper_id, 'finance.petty_cash', 'write', p_facility_id) then
    raise exception 'a box''s keeper is an active person who keeps petty cash at its facility'
      using errcode = 'restrict_violation', constraint = 'petty_cash_box_keeper_may_keep_it';
  end if;
  if b.box_id is not null and (b.keeper_id, b.float_minor, b.cap_minor) is not distinct from (p_keeper_id, p_float_minor, p_cap_minor) then
    raise exception 'this keeper, float and most for one spend are already in force'
      using errcode = 'restrict_violation', constraint = 'petty_cash_box_unchanged';
  end if;

  insert into erp.petty_cash_box_decision (
    decision_id, kind, box_id, facility_id, code, name, keeper_id, float_minor, cap_minor,
    approved_keeper_id, approved_float_minor, approved_cap_minor, proposed_keeper_id, proposed_float_minor,
    proposed_cap_minor, status, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'box_proposed', p_box_id, p_facility_id, p_code, v_name, p_keeper_id, p_float_minor, p_cap_minor,
    b.keeper_id, b.float_minor, b.cap_minor, p_keeper_id, p_float_minor, p_cap_minor, 'active', v_reason,
    p_actor_id, p_decided_at
  );
  if b.box_id is null then
    insert into erp.petty_cash_box (box_id, facility_id, code, name, proposed_keeper_id, proposed_float_minor,
                                    proposed_cap_minor, proposed_by, status, as_of_decision_id)
    values (p_box_id, p_facility_id, p_code, v_name, p_keeper_id, p_float_minor, p_cap_minor, p_actor_id,
            'active', p_decision_id);
  else
    update erp.petty_cash_box
       set proposed_keeper_id = p_keeper_id, proposed_float_minor = p_float_minor, proposed_cap_minor = p_cap_minor,
           proposed_by = p_actor_id, as_of_decision_id = p_decision_id, updated_at = now()
     where box_id = p_box_id;
  end if;
end;
$$;

comment on function erp.propose_petty_cash_box(uuid, uuid, uuid, text, text, uuid, bigint, bigint, uuid, text, uuid, timestamptz) is
  'ADR-0068 P1, P4, P5. A box''s keeper, float and most for one spend proposed by the accountant, against the stamp read. A retry is answered on petty_cash_box_decision_pkey.';

-- The CFO approves or rejects the change waiting, never their own; whoever proposes may
-- withdraw it; whoever raises requests retires an empty box with nothing standing, saying why.
create or replace function erp.decide_petty_cash_box(
  p_decision_id          uuid,
  p_box_id               uuid,
  p_kind                 text,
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
  b        erp.petty_cash_box;
  v_reason text;
begin
  if p_kind is null or p_kind not in ('box_approved', 'box_rejected', 'box_withdrawn', 'box_retired') then
    raise exception 'a petty cash box is approved, rejected, withdrawn or retired'
      using errcode = 'check_violation', constraint = 'petty_cash_box_decision_kind_is_known';
  end if;
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests',
                               case when p_kind in ('box_approved', 'box_rejected') then 'approve' else 'write' end, null);
  perform erp.assert_permitted(p_actor_id, 'finance.petty_cash', 'read', null);
  -- The CFO holds no petty cash write, so read asks the right; whether petty cash admits
  -- new work (read_only or withdrawn do not) is asked here on its own (CAP-P04).
  perform erp.assert_capability_admits('finance.petty_cash', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_petty_cash_is_new('box', p_decision_id);
  v_reason := erp.petty_cash_reason(p_reason, p_kind in ('box_rejected', 'box_retired'));
  perform pg_advisory_xact_lock(hashtextextended('erp.petty_cash_box:' || coalesce(p_box_id::text, ''), 0));
  select x.* into b from erp.petty_cash_box x where x.box_id = p_box_id for update;
  if not found then
    raise exception 'no petty cash box %', p_box_id
      using errcode = 'no_data_found', constraint = 'petty_cash_box_exists';
  end if;
  if b.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this petty cash box has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'petty_cash_box_stale';
  end if;
  if b.status = 'retired' then
    raise exception 'this petty cash box is retired'
      using errcode = 'restrict_violation', constraint = 'petty_cash_box_retired';
  end if;

  if p_kind = 'box_retired' then
    if b.proposed_keeper_id is not null then
      raise exception 'a change is waiting on this box: withdraw it first'
        using errcode = 'restrict_violation', constraint = 'petty_cash_box_not_empty';
    end if;
    perform 1 from erp.petty_cash_top_up t where t.box_id = b.box_id for update;
    if exists (select 1 from erp.petty_cash_top_up t where t.box_id = b.box_id and t.state in ('requested', 'approved'))
       or erp.petty_cash_balance(b.box_id) <> 0 then
      raise exception 'a box is retired only empty, with no top-up standing'
        using errcode = 'restrict_violation', constraint = 'petty_cash_box_not_empty';
    end if;
    insert into erp.petty_cash_box_decision (
      decision_id, kind, box_id, facility_id, code, name, approved_keeper_id, approved_float_minor, approved_cap_minor,
      status, reason, actor_id, decided_at
    ) values (
      p_decision_id, p_kind, b.box_id, b.facility_id, b.code, b.name, b.keeper_id, b.float_minor, b.cap_minor,
      'retired', v_reason, p_actor_id, p_decided_at
    );
    update erp.petty_cash_box set status = 'retired', as_of_decision_id = p_decision_id, updated_at = now()
     where box_id = b.box_id;
    return;
  end if;

  if b.proposed_keeper_id is null then
    raise exception 'nothing is waiting on this box'
      using errcode = 'restrict_violation', constraint = 'petty_cash_box_nothing_waiting';
  end if;
  if p_kind <> 'box_withdrawn' and b.proposed_by = p_actor_id then
    raise exception 'you proposed this: someone else approves it'
      using errcode = 'restrict_violation', constraint = 'petty_cash_box_self_approval',
            hint = 'To take your own proposal back, withdraw it.';
  end if;
  -- The keeper may still keep it, at the moment it is put in force.
  if p_kind = 'box_approved'
     and not erp.permission_granted(b.proposed_keeper_id, 'finance.petty_cash', 'write', b.facility_id) then
    raise exception 'a box''s keeper is an active person who keeps petty cash at its facility'
      using errcode = 'restrict_violation', constraint = 'petty_cash_box_keeper_may_keep_it';
  end if;

  insert into erp.petty_cash_box_decision (
    decision_id, kind, box_id, facility_id, code, name, keeper_id, float_minor, cap_minor,
    approved_keeper_id, approved_float_minor, approved_cap_minor, status, reason, actor_id, decided_at
  ) values (
    p_decision_id, p_kind, b.box_id, b.facility_id, b.code, b.name, b.proposed_keeper_id, b.proposed_float_minor,
    b.proposed_cap_minor,
    case when p_kind = 'box_approved' then b.proposed_keeper_id else b.keeper_id end,
    case when p_kind = 'box_approved' then b.proposed_float_minor else b.float_minor end,
    case when p_kind = 'box_approved' then b.proposed_cap_minor else b.cap_minor end,
    'active', v_reason, p_actor_id, p_decided_at
  );
  update erp.petty_cash_box
     set keeper_id = case when p_kind = 'box_approved' then b.proposed_keeper_id else b.keeper_id end,
         float_minor = case when p_kind = 'box_approved' then b.proposed_float_minor else b.float_minor end,
         cap_minor = case when p_kind = 'box_approved' then b.proposed_cap_minor else b.cap_minor end,
         approved_decision_id = case when p_kind = 'box_approved' then p_decision_id else b.approved_decision_id end,
         proposed_keeper_id = null, proposed_float_minor = null, proposed_cap_minor = null, proposed_by = null,
         as_of_decision_id = p_decision_id, updated_at = now()
   where box_id = b.box_id;
end;
$$;

comment on function erp.decide_petty_cash_box(uuid, uuid, text, uuid, text, uuid, timestamptz) is
  'ADR-0068 P4. The change waiting approved or rejected by the CFO, never their own, or withdrawn; or an empty box retired. A retry is answered on petty_cash_box_decision_pkey.';

-- ---------------------------------------------------------------------------
-- Spending (P3, P5)
-- ---------------------------------------------------------------------------

-- The keeper's alone, at the box's facility, from an approved, active box: no more than its cap
-- nor than is in it, on a day not after today, naming an active category and cost centre, with
-- one to three receipt photos in the same call.
create or replace function erp.record_petty_cash_spend(
  p_spend_id            uuid,
  p_box_id              uuid,
  p_amount_minor        bigint,
  p_spent_on            date,
  p_expense_category_id uuid,
  p_cost_centre_id      uuid,
  p_description         text,
  p_photo_types         text[],
  p_photos              bytea[],
  p_actor_id            uuid,
  p_decided_at          timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  b      erp.petty_cash_box;
  v_n    integer := coalesce(cardinality(p_photos), 0);
  v_desc text := btrim(p_description);
begin
  select x.* into b from erp.petty_cash_box x where x.box_id = p_box_id;
  if b.box_id is null then
    raise exception 'no petty cash box %', p_box_id
      using errcode = 'no_data_found', constraint = 'petty_cash_box_exists';
  end if;
  perform erp.assert_permitted(p_actor_id, 'finance.petty_cash', 'write', b.facility_id);
  perform erp.assert_petty_cash_is_new('spend', p_spend_id);
  -- Spends from one box are one after the other, so two never take it below nothing.
  select x.* into b from erp.petty_cash_box x where x.box_id = p_box_id for update;
  if b.status <> 'active' or b.keeper_id is null then
    raise exception 'this box holds no cash to spend: it is not approved, or it is retired'
      using errcode = 'restrict_violation', constraint = 'petty_cash_box_not_in_use';
  end if;
  if b.keeper_id <> p_actor_id then
    raise exception 'only this box''s keeper spends from it'
      using errcode = 'restrict_violation', constraint = 'petty_cash_spend_by_its_keeper';
  end if;
  if p_amount_minor is null or p_amount_minor < 1 then
    raise exception 'a spend is a whole number of halalas, more than nothing'
      using errcode = 'check_violation', constraint = 'petty_cash_spend_amount_is_whole';
  end if;
  if p_amount_minor > b.cap_minor then
    raise exception 'this is more than one spend from this box may be: ask for a payment request'
      using errcode = 'restrict_violation', constraint = 'petty_cash_spend_over_cap';
  end if;
  if p_amount_minor > erp.petty_cash_balance(b.box_id) then
    raise exception 'there is not that much in the box'
      using errcode = 'restrict_violation', constraint = 'petty_cash_spend_over_balance';
  end if;
  if p_spent_on is null or p_spent_on > erp.petty_cash_today() or p_spent_on < erp.petty_cash_today() - 92 then
    raise exception 'a spend is on a day not after today, and within the last 92 days'
      using errcode = 'check_violation', constraint = 'petty_cash_spend_day_is_stated';
  end if;
  if v_desc is null or length(v_desc) not between 1 and 200 then
    raise exception 'a spend says what was bought, in 1 to 200 characters'
      using errcode = 'check_violation', constraint = 'petty_cash_spend_description_is_canonical';
  end if;
  perform erp.assert_spend_is_named(p_expense_category_id, p_cost_centre_id);

  -- P3. One to three photos, each an image by its stated type and its first bytes, and small.
  if v_n not between 1 and 3 or coalesce(cardinality(p_photo_types), 0) <> v_n then
    raise exception 'a spend is recorded with one to three photos of its receipt'
      using errcode = 'check_violation', constraint = 'petty_cash_spend_has_one_to_three_photos';
  end if;
  for i in 1 .. v_n loop
    if p_photo_types[i] is null or p_photo_types[i] not in ('image/jpeg', 'image/png', 'image/webp')
       or not erp.payables_document_is_a_scan(p_photo_types[i], p_photos[i]) then
      raise exception 'photo % is not a JPEG, PNG or WebP image of 1 byte to 2 MiB, or is not what it says it is', i
        using errcode = 'check_violation', constraint = 'petty_cash_receipt_is_a_photo';
    end if;
  end loop;

  insert into erp.petty_cash_spend (spend_id, box_id, facility_id, amount_minor, spent_on, expense_category_id,
                                    cost_centre_id, description, recorded_by, decided_at)
  values (p_spend_id, b.box_id, b.facility_id, p_amount_minor, p_spent_on, p_expense_category_id, p_cost_centre_id,
          v_desc, p_actor_id, p_decided_at);
  insert into erp.petty_cash_receipt (spend_id, seq, content_type, content, sha256)
  select p_spend_id, x.n::integer, p_photo_types[x.n], x.bytes, encode(sha256(x.bytes), 'hex')
    from unnest(p_photos) with ordinality as x(bytes, n);
end;
$$;

comment on function erp.record_petty_cash_spend(uuid, uuid, bigint, date, uuid, uuid, text, text[], bytea[], uuid, timestamptz) is
  'ADR-0068 P3, P5. A spend from a box by its keeper, within its cap and what is in it, with one to three receipt photos. A retry is answered on petty_cash_spend_pkey.';

-- §3. A mistaken spend voided by the accountant, saying why: its cash is back in the box.
create or replace function erp.void_petty_cash_spend(
  p_spend_id   uuid,
  p_reason     text,
  p_actor_id   uuid,
  p_decided_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  s        erp.petty_cash_spend;
  v_reason text;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_permitted(p_actor_id, 'finance.petty_cash', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_petty_cash_is_new('void', p_spend_id);
  v_reason := erp.petty_cash_reason(p_reason, true);
  select x.* into s from erp.petty_cash_spend x where x.spend_id = p_spend_id;
  if not found then
    raise exception 'no petty cash spend %', p_spend_id
      using errcode = 'no_data_found', constraint = 'petty_cash_spend_exists';
  end if;
  insert into erp.petty_cash_spend_void (spend_id, reason, voided_by, decided_at)
  values (s.spend_id, v_reason, p_actor_id, p_decided_at);
end;
$$;

comment on function erp.void_petty_cash_spend(uuid, text, uuid, timestamptz) is
  'ADR-0068 §3. A petty cash spend voided by the accountant, saying why. A retry is answered on petty_cash_spend_void_pkey.';

-- ---------------------------------------------------------------------------
-- Topping up (P2)
-- ---------------------------------------------------------------------------

-- Raised by whoever raises payment requests, for the float less what is in the box, when an
-- approved, active box is short and has no top-up standing.
create or replace function erp.raise_petty_cash_top_up(
  p_decision_id uuid,
  p_top_up_id   uuid,
  p_box_id      uuid,
  p_actor_id    uuid,
  p_decided_at  timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  b        erp.petty_cash_box;
  v_amount bigint;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_permitted(p_actor_id, 'finance.petty_cash', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_petty_cash_is_new('top_up', p_decision_id);
  if p_top_up_id is null then
    raise exception 'a top-up is named by its id'
      using errcode = 'not_null_violation', constraint = 'petty_cash_top_up_pkey';
  end if;
  if exists (select 1 from erp.petty_cash_top_up t where t.top_up_id = p_top_up_id) then
    raise exception 'top-up % is already raised', p_top_up_id
      using errcode = 'unique_violation', constraint = 'petty_cash_top_up_pkey';
  end if;
  select x.* into b from erp.petty_cash_box x where x.box_id = p_box_id for update;
  if not found then
    raise exception 'no petty cash box %', p_box_id
      using errcode = 'no_data_found', constraint = 'petty_cash_box_exists';
  end if;
  if b.status <> 'active' or b.keeper_id is null then
    raise exception 'this box holds no cash: it is not approved, or it is retired'
      using errcode = 'restrict_violation', constraint = 'petty_cash_box_not_in_use';
  end if;
  if exists (select 1 from erp.petty_cash_top_up t where t.box_id = b.box_id and t.state in ('requested', 'approved')) then
    raise exception 'a top-up of this box is already standing'
      using errcode = 'unique_violation', constraint = 'petty_cash_top_up_one_standing';
  end if;
  v_amount := b.float_minor - erp.petty_cash_balance(b.box_id);
  if v_amount < 1 then
    raise exception 'this box holds its float: there is nothing to top up'
      using errcode = 'restrict_violation', constraint = 'petty_cash_box_is_full';
  end if;

  insert into erp.petty_cash_top_up_decision (decision_id, kind, top_up_id, box_id, state, amount_minor, actor_id, decided_at)
  values (p_decision_id, 'top_up_raised', p_top_up_id, b.box_id, 'requested', v_amount, p_actor_id, p_decided_at);
  insert into erp.petty_cash_top_up (top_up_id, box_id, amount_minor, requested_by, requested_at, state, as_of_decision_id)
  values (p_top_up_id, b.box_id, v_amount, p_actor_id, p_decided_at, 'requested', p_decision_id);
end;
$$;

comment on function erp.raise_petty_cash_top_up(uuid, uuid, uuid, uuid, timestamptz) is
  'ADR-0068 P2. A top-up raised by the accountant for the float less what is in the box. A retry is answered on petty_cash_top_up_decision_pkey.';

-- Approved or rejected by the CFO who did not raise it; cancelled by whoever raises requests
-- before it is handed over; marked handed over by them, by hand, with its day, way and reference.
create or replace function erp.decide_petty_cash_top_up(
  p_decision_id uuid,
  p_top_up_id   uuid,
  p_kind        text,
  p_handed_on   date,
  p_way         text,
  p_reference   text,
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
  t        erp.petty_cash_top_up;
  v_state  text;
  v_reason text;
  v_ref    text := nullif(btrim(p_reference), '');
begin
  if p_kind is null or p_kind not in ('top_up_approved', 'top_up_rejected', 'top_up_cancelled', 'top_up_handed_over') then
    raise exception 'a top-up is approved, rejected, cancelled or handed over'
      using errcode = 'check_violation', constraint = 'petty_cash_top_up_decision_kind_is_known';
  end if;
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests',
                               case when p_kind in ('top_up_approved', 'top_up_rejected') then 'approve' else 'write' end, null);
  perform erp.assert_permitted(p_actor_id, 'finance.petty_cash', 'read', null);
  -- The CFO holds no petty cash write, so read asks the right; whether petty cash admits
  -- new work (read_only or withdrawn do not) is asked here on its own (CAP-P04).
  perform erp.assert_capability_admits('finance.petty_cash', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_petty_cash_is_new('top_up', p_decision_id);
  v_reason := erp.petty_cash_reason(p_reason, p_kind = 'top_up_rejected');
  select x.* into t from erp.petty_cash_top_up x where x.top_up_id = p_top_up_id for update;
  if not found then
    raise exception 'no top-up %', p_top_up_id
      using errcode = 'no_data_found', constraint = 'petty_cash_top_up_exists';
  end if;
  v_state := case p_kind when 'top_up_approved' then 'approved' when 'top_up_rejected' then 'rejected'
                         when 'top_up_cancelled' then 'cancelled' else 'handed_over' end;
  if not ((t.state = 'requested' and v_state in ('approved', 'rejected', 'cancelled'))
       or (t.state = 'approved' and v_state in ('handed_over', 'cancelled'))) then
    raise exception 'this top-up is %: it cannot be %', t.state, v_state
      using errcode = 'restrict_violation', constraint = 'petty_cash_top_up_not_in_that_state';
  end if;
  if p_kind in ('top_up_approved', 'top_up_rejected') and t.requested_by = p_actor_id then
    raise exception 'you raised this top-up: someone else approves it'
      using errcode = 'restrict_violation', constraint = 'petty_cash_top_up_self_approval';
  end if;
  if p_kind = 'top_up_handed_over' then
    if p_handed_on is null or p_handed_on > erp.petty_cash_today()
       or p_handed_on < (t.requested_at at time zone 'Asia/Riyadh')::date then
      raise exception 'a top-up is handed over on a day not after today nor before it was raised'
        using errcode = 'check_violation', constraint = 'petty_cash_top_up_handed_on_is_stated';
    end if;
    if p_way is null or p_way not in ('cash', 'bank_transfer') then
      raise exception 'a top-up is handed over in cash or by bank transfer'
        using errcode = 'check_violation', constraint = 'petty_cash_top_up_way_is_known';
    end if;
    if v_ref is not null and length(v_ref) > 100 then
      raise exception 'a reference is at most 100 characters'
        using errcode = 'check_violation', constraint = 'petty_cash_top_up_reference_is_canonical';
    end if;
  elsif p_handed_on is not null or p_way is not null or v_ref is not null then
    raise exception 'only a top-up handed over states a day, a way and a reference'
      using errcode = 'check_violation', constraint = 'petty_cash_top_up_decision_shape';
  end if;

  insert into erp.petty_cash_top_up_decision (decision_id, kind, top_up_id, box_id, state, amount_minor, handed_on, way,
                                              reference, reason, actor_id, decided_at)
  values (p_decision_id, p_kind, t.top_up_id, t.box_id, v_state, t.amount_minor, p_handed_on, p_way, v_ref, v_reason,
          p_actor_id, p_decided_at);
  update erp.petty_cash_top_up
     set state = v_state, handed_on = p_handed_on, way = p_way, reference = v_ref,
         as_of_decision_id = p_decision_id, updated_at = now()
   where top_up_id = t.top_up_id;
end;
$$;

comment on function erp.decide_petty_cash_top_up(uuid, uuid, text, date, text, text, text, uuid, timestamptz) is
  'ADR-0068 P2. A top-up approved or rejected by the CFO, never their own; cancelled; or marked handed over by hand. Nothing is sent anywhere. A retry is answered on petty_cash_top_up_decision_pkey.';

-- ---------------------------------------------------------------------------
-- Reading
-- ---------------------------------------------------------------------------

-- Boxes: organisation-wide (p_facility_id null) to whoever reads payment requests; at a
-- facility to whoever reads petty cash there.
create or replace function erp.petty_cash_boxes(p_actor_id uuid, p_facility_id uuid)
returns table (
  box_id uuid, facility_id uuid, facility_code text, code text, name text, keeper_id uuid, keeper_name_en text, keeper_name_ar text,
  float_minor bigint, cap_minor bigint, balance_minor bigint, proposed_keeper_id uuid, proposed_float_minor bigint,
  proposed_cap_minor bigint, proposed_by uuid, status text, standing_top_up_id uuid, standing_top_up_state text,
  standing_top_up_minor bigint, as_of_decision_id uuid
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  if p_facility_id is null then
    perform erp.assert_permitted(p_actor_id, 'finance.petty_cash', 'read', null);
    perform erp.assert_payment_request_reads(p_actor_id);
  else
    perform erp.assert_permitted(p_actor_id, 'finance.petty_cash', 'read', p_facility_id);
  end if;
  return query
  select b.box_id, b.facility_id, f.code, b.code, b.name, b.keeper_id, p.full_name_en, p.full_name_ar, b.float_minor, b.cap_minor,
         erp.petty_cash_balance(b.box_id), b.proposed_keeper_id, b.proposed_float_minor, b.proposed_cap_minor,
         b.proposed_by, b.status, t.top_up_id, t.state, t.amount_minor, b.as_of_decision_id
    from erp.petty_cash_box b
    join erp.facility f on f.facility_id = b.facility_id
    left join erp.person p on p.person_id = b.keeper_id
    left join erp.petty_cash_top_up t on t.box_id = b.box_id and t.state in ('requested', 'approved')
   where p_facility_id is null or b.facility_id = p_facility_id
   order by b.status, f.code, b.code;
end;
$$;

-- One box whole: its history, its spends from a day, and its top-ups.
create or replace function erp.get_petty_cash_box(p_actor_id uuid, p_box_id uuid, p_from date)
returns table (
  box_id uuid, facility_id uuid, code text, name text, keeper_id uuid, keeper_name_en text, keeper_name_ar text,
  float_minor bigint, cap_minor bigint, balance_minor bigint, proposed_keeper_id uuid, proposed_keeper_name_en text,
  proposed_keeper_name_ar text, proposed_float_minor bigint, proposed_cap_minor bigint,
  proposed_by uuid, status text, as_of_decision_id uuid, history jsonb, spends jsonb, top_ups jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  b erp.petty_cash_box;
begin
  b := erp.assert_petty_cash_box_reads(p_actor_id, p_box_id);
  perform erp.assert_permitted(p_actor_id, 'finance.petty_cash', 'read', b.facility_id);
  if p_from is null then
    raise exception 'spends are read from a stated day'
      using errcode = 'check_violation', constraint = 'petty_cash_period_is_stated';
  end if;
  return query
  -- The keeper in force and the one proposed are named, so whoever approves sees who will
  -- hold the cash before they approve it.
  select b.box_id, b.facility_id, b.code, b.name, b.keeper_id,
         (select p.full_name_en from erp.person p where p.person_id = b.keeper_id),
         (select p.full_name_ar from erp.person p where p.person_id = b.keeper_id),
         b.float_minor, b.cap_minor, erp.petty_cash_balance(b.box_id), b.proposed_keeper_id,
         (select p.full_name_en from erp.person p where p.person_id = b.proposed_keeper_id),
         (select p.full_name_ar from erp.person p where p.person_id = b.proposed_keeper_id),
         b.proposed_float_minor, b.proposed_cap_minor,
         b.proposed_by, b.status, b.as_of_decision_id,
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'decision_id', d.decision_id, 'kind', d.kind, 'keeper_id', d.keeper_id,
                   'keeper_name_en', (select p.full_name_en from erp.person p where p.person_id = d.keeper_id),
                   'keeper_name_ar', (select p.full_name_ar from erp.person p where p.person_id = d.keeper_id),
                   'float_minor', d.float_minor,
                   'cap_minor', d.cap_minor, 'reason', d.reason, 'actor_id', d.actor_id, 'decided_at', d.decided_at)
                   order by d.seq), '[]'::jsonb)
            from erp.petty_cash_box_decision d where d.box_id = b.box_id),
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'spend_id', s.spend_id, 'amount_minor', s.amount_minor, 'spent_on', s.spent_on,
                   'expense_category_id', s.expense_category_id, 'cost_centre_id', s.cost_centre_id,
                   'description', s.description, 'recorded_by', s.recorded_by, 'decided_at', s.decided_at,
                   'photos', (select count(*) from erp.petty_cash_receipt r where r.spend_id = s.spend_id),
                   'voided', v.spend_id is not null, 'void_reason', v.reason)
                   order by s.spent_on desc, s.recorded_at desc), '[]'::jsonb)
            from erp.petty_cash_spend s
            left join erp.petty_cash_spend_void v on v.spend_id = s.spend_id
           where s.box_id = b.box_id and s.spent_on >= p_from),
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'top_up_id', t.top_up_id, 'amount_minor', t.amount_minor, 'state', t.state,
                   'requested_by', t.requested_by, 'requested_at', t.requested_at, 'handed_on', t.handed_on,
                   'way', t.way, 'reference', t.reference, 'as_of_decision_id', t.as_of_decision_id)
                   order by t.requested_at desc), '[]'::jsonb)
            from erp.petty_cash_top_up t where t.box_id = b.box_id);
end;
$$;

-- Top-ups across boxes waiting for a decision or to be handed over: the CFO's and accountant's list.
create or replace function erp.petty_cash_top_ups(p_actor_id uuid)
returns table (
  top_up_id uuid, box_id uuid, box_code text, facility_code text, amount_minor bigint, state text,
  requested_by uuid, requested_at timestamptz, as_of_decision_id uuid
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.petty_cash', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  return query
  select t.top_up_id, t.box_id, b.code, f.code, t.amount_minor, t.state, t.requested_by, t.requested_at,
         t.as_of_decision_id
    from erp.petty_cash_top_up t
    join erp.petty_cash_box b on b.box_id = t.box_id
    join erp.facility f on f.facility_id = b.facility_id
   where t.state in ('requested', 'approved')
   order by t.requested_at;
end;
$$;

-- What a keeper may name on a spend from their box: the active expense categories, and the active
-- cost centres of the organisation or the box's facility (P3). The keeper reads no payment
-- requests, so 0056's lists are not theirs to read.
create or replace function erp.petty_cash_spend_lists(p_actor_id uuid, p_box_id uuid)
returns table (list text, id uuid, code text, name_en text, name_ar text)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  b erp.petty_cash_box;
begin
  b := erp.assert_petty_cash_box_reads(p_actor_id, p_box_id);
  perform erp.assert_permitted(p_actor_id, 'finance.petty_cash', 'read', b.facility_id);
  return query
  select 'category', c.expense_category_id, c.code, c.name_en, c.name_ar
    from erp.expense_category c where c.status = 'active'
  union all
  select 'cost_centre', k.cost_centre_id, k.code, k.name_en, k.name_ar
    from erp.cost_centre k where k.status = 'active' and (k.facility_id is null or k.facility_id = b.facility_id)
  order by 1, 3;
end;
$$;

comment on function erp.petty_cash_spend_lists(uuid, uuid) is
  'ADR-0068 P3. The active categories, and the cost centres of the organisation or the box''s facility, a spend from the box may name.';

-- Who may keep a box at a facility: the active people holding petty cash write there (P1), for
-- the accountant choosing a keeper. Asked as a proposal is: payment requests and petty cash
-- write, organisation-wide.
create or replace function erp.petty_cash_keepers(p_actor_id uuid, p_facility_id uuid)
returns table (person_id uuid, employee_number text, full_name_en text, full_name_ar text)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_permitted(p_actor_id, 'finance.petty_cash', 'write', null);
  if p_facility_id is null then
    raise exception 'a keeper is chosen at a facility'
      using errcode = 'check_violation', constraint = 'petty_cash_box_at_an_open_facility';
  end if;
  return query
  select p.person_id, p.employee_number, p.full_name_en, p.full_name_ar
    from erp.person p
   where p.status = 'active'
     and erp.permission_granted(p.person_id, 'finance.petty_cash', 'write', p_facility_id)
   order by p.full_name_en, p.person_id;
end;
$$;

comment on function erp.petty_cash_keepers(uuid, uuid) is
  'ADR-0068 P1. The active people who may keep a petty cash box at a facility, for whoever proposes one.';

-- A spend's receipt photos without their bytes, and one's bytes when asked for.
create or replace function erp.petty_cash_receipts(p_actor_id uuid, p_spend_id uuid)
returns table (seq integer, content_type text, byte_size integer, sha256 text)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_box uuid;
begin
  select s.box_id into v_box from erp.petty_cash_spend s where s.spend_id = p_spend_id;
  if v_box is null then
    raise exception 'no petty cash spend %', p_spend_id
      using errcode = 'no_data_found', constraint = 'petty_cash_spend_exists';
  end if;
  perform erp.assert_petty_cash_box_reads(p_actor_id, v_box);
  perform erp.assert_permitted(p_actor_id, 'finance.petty_cash', 'read', (select b.facility_id from erp.petty_cash_box b where b.box_id = v_box));
  return query
  select r.seq, r.content_type, octet_length(r.content), r.sha256
    from erp.petty_cash_receipt r where r.spend_id = p_spend_id order by r.seq;
end;
$$;

create or replace function erp.petty_cash_receipt_content(p_actor_id uuid, p_spend_id uuid, p_seq integer)
returns table (content_type text, content bytea)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_box uuid;
begin
  select s.box_id into v_box from erp.petty_cash_spend s where s.spend_id = p_spend_id;
  if v_box is null then
    raise exception 'no petty cash spend %', p_spend_id
      using errcode = 'no_data_found', constraint = 'petty_cash_spend_exists';
  end if;
  perform erp.assert_petty_cash_box_reads(p_actor_id, v_box);
  perform erp.assert_permitted(p_actor_id, 'finance.petty_cash', 'read', (select b.facility_id from erp.petty_cash_box b where b.box_id = v_box));
  if not exists (select 1 from erp.petty_cash_receipt r where r.spend_id = p_spend_id and r.seq = p_seq) then
    raise exception 'no photo % of spend %', p_seq, p_spend_id
      using errcode = 'no_data_found', constraint = 'petty_cash_receipt_exists';
  end if;
  return query
  select r.content_type, r.content from erp.petty_cash_receipt r where r.spend_id = p_spend_id and r.seq = p_seq;
end;
$$;

-- ---------------------------------------------------------------------------
-- Budgets count spends (§5)
-- ---------------------------------------------------------------------------

-- 0059's spent, and every petty cash spend not voided in the month of its day.
create or replace function erp.budget_spent(p_month date, p_expense_category_id uuid, p_cost_centre_id uuid,
                                            p_except uuid default null)
returns bigint
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select (select coalesce(sum(r.amount_minor), 0)
            from erp.payment_request r
           where r.state in ('approved', 'paid')
             and r.pay_by >= p_month and r.pay_by < (p_month + interval '1 month')::date
             and r.expense_category_id = p_expense_category_id and r.cost_centre_id = p_cost_centre_id
             and r.payment_request_id is distinct from p_except)
       + (select coalesce(sum(s.amount_minor), 0)
            from erp.petty_cash_spend s
           where s.spent_on >= p_month and s.spent_on < (p_month + interval '1 month')::date
             and s.expense_category_id = p_expense_category_id and s.cost_centre_id = p_cost_centre_id
             and not exists (select 1 from erp.petty_cash_spend_void v where v.spend_id = s.spend_id))::bigint;
$$;

-- 0059's month, listing too every category and cost centre spent on from a box with no budget.
create or replace function erp.budgets(p_actor_id uuid, p_month date)
returns table (
  budget_id uuid, month date, expense_category_id uuid, expense_category_code text, expense_category_name_en text,
  expense_category_name_ar text, cost_centre_id uuid, cost_centre_code text, cost_centre_name_en text,
  cost_centre_name_ar text, approved_minor bigint, proposed_minor bigint, proposed_by uuid, spent_minor bigint,
  as_of_decision_id uuid
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  if p_month is null or extract(day from p_month) <> 1 then
    raise exception 'a budget is for a month, named by its first day'
      using errcode = 'check_violation', constraint = 'budget_month_is_a_first';
  end if;
  return query
  with keys as (
    select b.expense_category_id as cat, b.cost_centre_id as cc from erp.budget b where b.month = p_month
    union
    select r.expense_category_id, r.cost_centre_id
      from erp.payment_request r
     where r.state in ('approved', 'paid') and r.pay_by >= p_month and r.pay_by < (p_month + interval '1 month')::date
    union
    select s.expense_category_id, s.cost_centre_id
      from erp.petty_cash_spend s
     where s.spent_on >= p_month and s.spent_on < (p_month + interval '1 month')::date
       and not exists (select 1 from erp.petty_cash_spend_void v where v.spend_id = s.spend_id)
  )
  select b.budget_id, p_month, k.cat, c.code, c.name_en, c.name_ar, k.cc, cc.code, cc.name_en, cc.name_ar,
         b.approved_minor, b.proposed_minor, b.proposed_by, erp.budget_spent(p_month, k.cat, k.cc), b.as_of_decision_id
    from keys k
    join erp.expense_category c on c.expense_category_id = k.cat
    join erp.cost_centre cc on cc.cost_centre_id = k.cc
    left join erp.budget b on b.month = p_month and b.expense_category_id = k.cat and b.cost_centre_id = k.cc
   order by cc.code, c.code;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and row-level security
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.propose_petty_cash_box(uuid, uuid, uuid, text, text, uuid, bigint, bigint, uuid, text, uuid, timestamptz),
  erp.decide_petty_cash_box(uuid, uuid, text, uuid, text, uuid, timestamptz),
  erp.record_petty_cash_spend(uuid, uuid, bigint, date, uuid, uuid, text, text[], bytea[], uuid, timestamptz),
  erp.void_petty_cash_spend(uuid, text, uuid, timestamptz),
  erp.raise_petty_cash_top_up(uuid, uuid, uuid, uuid, timestamptz),
  erp.decide_petty_cash_top_up(uuid, uuid, text, date, text, text, text, uuid, timestamptz),
  erp.petty_cash_boxes(uuid, uuid),
  erp.get_petty_cash_box(uuid, uuid, date),
  erp.petty_cash_top_ups(uuid),
  erp.petty_cash_keepers(uuid, uuid),
  erp.petty_cash_spend_lists(uuid, uuid),
  erp.petty_cash_receipts(uuid, uuid),
  erp.petty_cash_receipt_content(uuid, uuid, integer)
to erp_app;

do $$
declare
  t text;
begin
  foreach t in array array['petty_cash_box_decision', 'petty_cash_box', 'petty_cash_spend', 'petty_cash_spend_void',
                           'petty_cash_top_up_decision', 'petty_cash_top_up'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
  -- A receipt's bytes are read only through its route.
  alter table erp.petty_cash_receipt enable row level security;
  alter table erp.petty_cash_receipt force row level security;
end
$$;
