-- 0056 · Expense categories and cost centres — every payment names what it was spent on, and where
--
-- Requirements: FIN-009 · PRC-004 · CAP-P02 · CAP-P04 · PRG-014
-- ADR-0060 · ADR-0061 · ADR-0065 · ADR-0066 (proposed) · invariants I-6, I-7, I-8
--
-- Wave 5 of the feature-gap plan, its step 5, second part: gap 47, "documents, cost centres and
-- expense categories". This is the categories and cost centres; documents follow in 0057.
--
-- THE OWNER'S ANSWERS (2026-12-17, one card each):
--   1. EVERY payment request names an expense category AND a cost centre; a recurring payment
--      names its own, and the requests it raises carry them.
--   2. The ACCOUNTANT keeps the list of categories: whoever holds write on payment requests adds,
--      renames and retires one, with no approval of its own. The CFO sees each request's category
--      when approving it.
--   3. The accountant keeps the cost centres too, on the same screen.
--   4. A cost centre names a FACILITY, or the whole organisation, and a department only where its
--      facility has one. 0003 seeded cost centres under a department as reference data; this
--      widens them and records each in a new log, by nobody, as 0019 recorded facilities.
--
-- ADR-0060's foundation holds (F1 to F6). No new capability: both lists are set under
-- finance.payment_requests' write and read under its read, as recurring payments are (0055).
-- A category's or cost centre's code is given once and kept; a retired one is named by no new
-- payment, and what was spent on it stays so.

-- ---------------------------------------------------------------------------
-- Expense categories (§1): a list the accountant keeps
-- ---------------------------------------------------------------------------

create table erp.expense_category_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005).
  decision_id          uuid        primary key,
  seq                  bigint      generated always as identity constraint expense_category_decision_seq_key unique,
  kind                 text        not null
    constraint expense_category_decision_kind_is_known check (kind in ('category_set', 'category_retired')),
  expense_category_id  uuid        not null,
  -- THE CATEGORY AS IT STANDS after this decision, on every row.
  code                 text        not null constraint expense_category_code_is_canonical
                                     check (code ~ '^[A-Z0-9][A-Z0-9-]{0,19}$'),
  name_en              text        not null constraint expense_category_name_en_is_canonical
                                     check (name_en = btrim(name_en) and length(name_en) between 1 and 120),
  name_ar              text        not null constraint expense_category_name_ar_is_canonical
                                     check (name_ar = btrim(name_ar) and length(name_ar) between 1 and 120),
  status               text        not null constraint expense_category_status_is_known
                                     check (status in ('active', 'retired')),
  reason               text        constraint expense_category_reason_is_canonical
                                     check (reason is null or (reason = btrim(reason) and length(reason) between 1 and 500)),
  actor_id             uuid        not null constraint expense_category_decision_actor_is_a_person
                                     references erp.person (person_id) on delete no action,
  decided_at           timestamptz not null,
  recorded_at          timestamptz not null default now(),
  constraint expense_category_decision_shape check (
    case kind when 'category_set' then status = 'active' else status = 'retired' and reason is not null end),
  constraint expense_category_decision_about unique (decision_id, expense_category_id)
);

comment on table erp.expense_category_decision is
  'Append-only record of every expense category decision (FIN-009, ADR-0066): set — its code and names — or retired; who, when, why. Each row states the whole category as it then stood.';

create index ix_expense_category_decision_category on erp.expense_category_decision (expense_category_id, seq);

create or replace function erp.expense_category_log_is_append_only()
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
          hint = 'Record a further decision. What a payment was spent on is not unmade by deleting the list it was chosen from.';
end;
$$;

create trigger expense_category_decision_append_only
  before update or delete or truncate on erp.expense_category_decision
  for each statement
  execute function erp.expense_category_log_is_append_only();

create table erp.expense_category (
  expense_category_id  uuid        primary key,
  code                 text        not null constraint expense_category_code_is_unique unique,
  name_en              text        not null,
  name_ar              text        not null,
  status               text        not null,
  as_of_decision_id    uuid        not null constraint expense_category_as_of_decision_id_fkey
                                     references erp.expense_category_decision (decision_id),
  updated_at           timestamptz not null default now(),
  constraint expense_category_stamp_is_its_decision foreign key (as_of_decision_id, expense_category_id)
    references erp.expense_category_decision (decision_id, expense_category_id)
);

comment on table erp.expense_category is
  'An expense category (FIN-009, ADR-0066) as its latest decision states it: a code for good, its names, active or retired. Every payment request names one. Retired, never deleted.';

create or replace function erp.expense_category_is_kept()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: a category is retired, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'an expense category is never deleted: it is retired, by a decision'
      using errcode = 'restrict_violation', constraint = 'expense_category_never_deleted';
  end if;
  if new.expense_category_id is distinct from old.expense_category_id or new.code is distinct from old.code then
    raise exception 'an expense category keeps its code: retire it and set another'
      using errcode = 'restrict_violation', constraint = 'expense_category_fixed';
  end if;
  if old.status = 'retired' then
    raise exception 'a retired expense category stays retired'
      using errcode = 'restrict_violation', constraint = 'expense_category_retired_is_final';
  end if;
  return new;
end;
$$;

create trigger expense_category_is_kept
  before update or delete on erp.expense_category
  for each row
  execute function erp.expense_category_is_kept();
create trigger expense_category_never_truncated
  before truncate on erp.expense_category
  for each statement
  execute function erp.expense_category_is_kept();

create or replace function erp.assert_expense_category_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.expense_category_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.expense_category_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'expense_category_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.expense_categories() to confirm.';
  end if;
end;
$$;

-- A category set — new, or renamed — by whoever holds write on payment requests (the owner,
-- 2026-12-17: the accountant keeps the list, with no approval), against the decision read: null
-- for a new one. Its code is given once and kept.
create or replace function erp.set_expense_category(
  p_decision_id          uuid,
  p_expense_category_id  uuid,
  p_code                 text,
  p_name_en              text,
  p_name_ar              text,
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
  c        erp.expense_category;
  v_code   text := upper(btrim(p_code));
  v_en     text := btrim(p_name_en);
  v_ar     text := btrim(p_name_ar);
  v_reason text := nullif(btrim(p_reason), '');
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_expense_category_decision_is_new(p_decision_id);
  if p_expense_category_id is null then
    raise exception 'an expense category is named by its id'
      using errcode = 'not_null_violation', constraint = 'expense_category_pkey';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('erp.expense_category:' || p_expense_category_id::text, 0));
  select x.* into c from erp.expense_category x where x.expense_category_id = p_expense_category_id for update;
  if (c.expense_category_id is null and p_expected_decision_id is not null)
     or c.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this expense category has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'expense_category_stale';
  end if;
  if c.status = 'retired' then
    raise exception 'a retired expense category stays retired: set another'
      using errcode = 'restrict_violation', constraint = 'expense_category_retired_is_final';
  end if;
  if c.expense_category_id is not null and c.code <> v_code then
    raise exception 'an expense category keeps its code: retire it and set another'
      using errcode = 'restrict_violation', constraint = 'expense_category_fixed';
  end if;
  if v_code is null or v_code !~ '^[A-Z0-9][A-Z0-9-]{0,19}$' then
    raise exception 'a category''s code is 1 to 20 letters, digits or hyphens'
      using errcode = 'check_violation', constraint = 'expense_category_code_is_canonical';
  end if;
  if c.expense_category_id is null and exists (select 1 from erp.expense_category x where x.code = v_code) then
    raise exception 'category code % is taken', v_code
      using errcode = 'unique_violation', constraint = 'expense_category_code_is_unique';
  end if;
  if v_en is null or length(v_en) not between 1 and 120 then
    raise exception 'a category is named in English in 1 to 120 characters'
      using errcode = 'check_violation', constraint = 'expense_category_name_en_is_canonical';
  end if;
  if v_ar is null or length(v_ar) not between 1 and 120 then
    raise exception 'a category is named in Arabic in 1 to 120 characters'
      using errcode = 'check_violation', constraint = 'expense_category_name_ar_is_canonical';
  end if;
  if v_reason is not null and length(v_reason) > 500 then
    raise exception 'a reason is at most 500 characters'
      using errcode = 'check_violation', constraint = 'expense_category_reason_is_canonical';
  end if;

  insert into erp.expense_category_decision (
    decision_id, kind, expense_category_id, code, name_en, name_ar, status, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'category_set', p_expense_category_id, v_code, v_en, v_ar, 'active', v_reason, p_actor_id,
    p_decided_at
  );
  if c.expense_category_id is null then
    insert into erp.expense_category (expense_category_id, code, name_en, name_ar, status, as_of_decision_id)
    values (p_expense_category_id, v_code, v_en, v_ar, 'active', p_decision_id);
  else
    update erp.expense_category
       set name_en = v_en, name_ar = v_ar, as_of_decision_id = p_decision_id, updated_at = now()
     where expense_category_id = p_expense_category_id;
  end if;
end;
$$;

-- A category retired, against the decision read, saying why. What was spent on it stays so; no
-- new request or recurring payment names it.
create or replace function erp.retire_expense_category(
  p_decision_id          uuid,
  p_expense_category_id  uuid,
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
  c erp.expense_category;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_expense_category_decision_is_new(p_decision_id);
  if p_reason is null or length(btrim(p_reason)) not between 1 and 500 then
    raise exception 'retiring a category says why, in at most 500 characters'
      using errcode = 'check_violation', constraint = 'expense_category_reason_is_canonical';
  end if;
  select x.* into c from erp.expense_category x where x.expense_category_id = p_expense_category_id for update;
  if not found then
    raise exception 'no expense category %', p_expense_category_id
      using errcode = 'no_data_found', constraint = 'expense_category_exists';
  end if;
  if c.status = 'retired' then
    raise exception 'a retired expense category stays retired'
      using errcode = 'restrict_violation', constraint = 'expense_category_retired_is_final';
  end if;
  if c.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this expense category has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'expense_category_stale';
  end if;

  insert into erp.expense_category_decision (
    decision_id, kind, expense_category_id, code, name_en, name_ar, status, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'category_retired', c.expense_category_id, c.code, c.name_en, c.name_ar, 'retired',
    btrim(p_reason), p_actor_id, p_decided_at
  );
  update erp.expense_category
     set status = 'retired', as_of_decision_id = p_decision_id, updated_at = now()
   where expense_category_id = c.expense_category_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Cost centres (§2): 0003's reference data, now kept by the accountant
-- ---------------------------------------------------------------------------

-- 0003 seeded cost centres under a department, read and never written by the runtime. The owner
-- chose (2026-12-17) that the accountant adds, renames and retires them, and that one names a
-- facility — or the whole organisation — with a department only where the facility has one.
create table erp.cost_centre_decision (
  decision_id     uuid        primary key,
  seq             bigint      generated always as identity constraint cost_centre_decision_seq_key unique,
  kind            text        not null
    constraint cost_centre_decision_kind_is_known
    check (kind in ('cost_centre_recorded', 'cost_centre_set', 'cost_centre_retired')),
  cost_centre_id  uuid        not null,
  -- THE COST CENTRE AS IT STANDS after this decision, on every row. A null facility is the
  -- organisation.
  facility_id     uuid        constraint cost_centre_decision_facility_exists
                                references erp.facility (facility_id) on delete no action,
  department_id   uuid        constraint cost_centre_decision_department_exists
                                references erp.department (department_id) on delete no action,
  code            text        not null constraint cost_centre_code_is_canonical
                                check (code ~ '^[A-Z0-9][A-Z0-9-]{0,19}$'),
  name_en         text        not null constraint cost_centre_name_en_is_canonical
                                check (name_en = btrim(name_en) and length(name_en) between 1 and 120),
  name_ar         text        not null constraint cost_centre_name_ar_is_canonical
                                check (name_ar = btrim(name_ar) and length(name_ar) between 1 and 120),
  status          text        not null constraint cost_centre_status_is_known check (status in ('active', 'retired')),
  reason          text        constraint cost_centre_reason_is_canonical
                                check (reason is null or (reason = btrim(reason) and length(reason) between 1 and 500)),
  -- Nobody, only for a cost centre older than this log (cost_centre_recorded, as 0019's
  -- facility_recorded).
  actor_id        uuid        constraint cost_centre_decision_actor_is_a_person
                                references erp.person (person_id) on delete no action,
  decided_at      timestamptz not null,
  recorded_at     timestamptz not null default now(),
  constraint cost_centre_decision_shape check (
    case kind
      when 'cost_centre_recorded' then actor_id is null and status = 'active'
      when 'cost_centre_set' then actor_id is not null and status = 'active'
      else actor_id is not null and status = 'retired' and reason is not null
    end
    and (department_id is null or facility_id is not null)),
  constraint cost_centre_decision_about unique (decision_id, cost_centre_id)
);

comment on table erp.cost_centre_decision is
  'Append-only record of every cost centre decision (FIN-009, ADR-0066): recorded from 0003''s reference data, set — its facility or none, its department or none, code and names — or retired; who, when, why.';

create index ix_cost_centre_decision_centre on erp.cost_centre_decision (cost_centre_id, seq);

create trigger cost_centre_decision_append_only
  before update or delete or truncate on erp.cost_centre_decision
  for each statement
  execute function erp.expense_category_log_is_append_only();

-- A department is its facility's: so a cost centre names both or the facility alone.
alter table erp.department add constraint department_of_its_facility unique (department_id, facility_id);

alter table erp.cost_centre
  alter column department_id drop not null,
  add column facility_id uuid constraint cost_centre_facility_exists
    references erp.facility (facility_id) on delete no action,
  add column status text not null default 'active',
  add column as_of_decision_id uuid,
  add column updated_at timestamptz not null default now();

-- What 0003 seeded is recorded first, by nobody, at the facility of its department.
update erp.cost_centre c set facility_id = d.facility_id from erp.department d where d.department_id = c.department_id;
insert into erp.cost_centre_decision (
  decision_id, kind, cost_centre_id, facility_id, department_id, code, name_en, name_ar, status, reason, actor_id,
  decided_at
)
select md5('cost_centre_recorded:' || c.cost_centre_id::text)::uuid, 'cost_centre_recorded', c.cost_centre_id,
       c.facility_id, c.department_id, c.code, c.name_en, c.name_ar, 'active', null, null, c.created_at
  from erp.cost_centre c;
update erp.cost_centre set as_of_decision_id = md5('cost_centre_recorded:' || cost_centre_id::text)::uuid;

alter table erp.cost_centre
  alter column as_of_decision_id set not null,
  alter column status drop default,
  add constraint cost_centre_status_is_known check (status in ('active', 'retired')),
  add constraint cost_centre_as_of_decision_id_fkey
    foreign key (as_of_decision_id) references erp.cost_centre_decision (decision_id),
  add constraint cost_centre_stamp_is_its_decision
    foreign key (as_of_decision_id, cost_centre_id) references erp.cost_centre_decision (decision_id, cost_centre_id),
  add constraint cost_centre_department_is_its_facilitys
    foreign key (department_id, facility_id) references erp.department (department_id, facility_id),
  add constraint cost_centre_department_names_its_facility check (department_id is null or facility_id is not null),
  add constraint cost_centre_code_is_unique unique (code);

comment on table erp.cost_centre is
  'A cost centre (FIN-009, ADR-0066) as its latest decision states it: a code for good, at a facility or the organisation, under a department where the facility has one. Every payment request names one. Retired, never deleted.';

create or replace function erp.cost_centre_is_kept()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: a cost centre is retired, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'a cost centre is never deleted: it is retired, by a decision'
      using errcode = 'restrict_violation', constraint = 'cost_centre_never_deleted';
  end if;
  if new.cost_centre_id is distinct from old.cost_centre_id or new.code is distinct from old.code
     or new.facility_id is distinct from old.facility_id or new.department_id is distinct from old.department_id then
    raise exception 'a cost centre keeps its code, facility and department: retire it and set another'
      using errcode = 'restrict_violation', constraint = 'cost_centre_fixed';
  end if;
  if old.status = 'retired' then
    raise exception 'a retired cost centre stays retired'
      using errcode = 'restrict_violation', constraint = 'cost_centre_retired_is_final';
  end if;
  return new;
end;
$$;

create trigger cost_centre_is_kept
  before update or delete on erp.cost_centre
  for each row
  execute function erp.cost_centre_is_kept();
create trigger cost_centre_never_truncated
  before truncate on erp.cost_centre
  for each statement
  execute function erp.cost_centre_is_kept();

create or replace function erp.assert_cost_centre_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.cost_centre_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.cost_centre_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'cost_centre_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.cost_centres() to confirm.';
  end if;
end;
$$;

-- A cost centre set — new, or renamed — by whoever holds write on payment requests, against the
-- decision read: null for a new one. Its code, facility and department are given once and kept.
create or replace function erp.set_cost_centre(
  p_decision_id          uuid,
  p_cost_centre_id       uuid,
  p_facility_id          uuid,
  p_department_id        uuid,
  p_code                 text,
  p_name_en              text,
  p_name_ar              text,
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
  c        erp.cost_centre;
  v_code   text := upper(btrim(p_code));
  v_en     text := btrim(p_name_en);
  v_ar     text := btrim(p_name_ar);
  v_reason text := nullif(btrim(p_reason), '');
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_cost_centre_decision_is_new(p_decision_id);
  if p_cost_centre_id is null then
    raise exception 'a cost centre is named by its id'
      using errcode = 'not_null_violation', constraint = 'cost_centre_pkey';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('erp.cost_centre:' || p_cost_centre_id::text, 0));
  select x.* into c from erp.cost_centre x where x.cost_centre_id = p_cost_centre_id for update;
  if (c.cost_centre_id is null and p_expected_decision_id is not null)
     or c.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this cost centre has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'cost_centre_stale';
  end if;
  if c.status = 'retired' then
    raise exception 'a retired cost centre stays retired: set another'
      using errcode = 'restrict_violation', constraint = 'cost_centre_retired_is_final';
  end if;
  if c.cost_centre_id is not null and (c.code <> v_code or c.facility_id is distinct from p_facility_id
                                       or c.department_id is distinct from p_department_id) then
    raise exception 'a cost centre keeps its code, facility and department: retire it and set another'
      using errcode = 'restrict_violation', constraint = 'cost_centre_fixed';
  end if;
  if p_facility_id is not null and not exists (select 1 from erp.facility f where f.facility_id = p_facility_id) then
    raise exception 'no facility %', p_facility_id
      using errcode = 'no_data_found', constraint = 'facility_exists';
  end if;
  if p_department_id is not null and not exists (
       select 1 from erp.department d where d.department_id = p_department_id and d.facility_id = p_facility_id) then
    raise exception 'a cost centre''s department is one of its facility''s'
      using errcode = 'restrict_violation', constraint = 'cost_centre_department_is_its_facilitys';
  end if;
  if v_code is null or v_code !~ '^[A-Z0-9][A-Z0-9-]{0,19}$' then
    raise exception 'a cost centre''s code is 1 to 20 letters, digits or hyphens'
      using errcode = 'check_violation', constraint = 'cost_centre_code_is_canonical';
  end if;
  if c.cost_centre_id is null and exists (select 1 from erp.cost_centre x where x.code = v_code) then
    raise exception 'cost centre code % is taken', v_code
      using errcode = 'unique_violation', constraint = 'cost_centre_code_is_unique';
  end if;
  if v_en is null or length(v_en) not between 1 and 120 then
    raise exception 'a cost centre is named in English in 1 to 120 characters'
      using errcode = 'check_violation', constraint = 'cost_centre_name_en_is_canonical';
  end if;
  if v_ar is null or length(v_ar) not between 1 and 120 then
    raise exception 'a cost centre is named in Arabic in 1 to 120 characters'
      using errcode = 'check_violation', constraint = 'cost_centre_name_ar_is_canonical';
  end if;
  if v_reason is not null and length(v_reason) > 500 then
    raise exception 'a reason is at most 500 characters'
      using errcode = 'check_violation', constraint = 'cost_centre_reason_is_canonical';
  end if;

  insert into erp.cost_centre_decision (
    decision_id, kind, cost_centre_id, facility_id, department_id, code, name_en, name_ar, status, reason, actor_id,
    decided_at
  ) values (
    p_decision_id, 'cost_centre_set', p_cost_centre_id, p_facility_id, p_department_id, v_code, v_en, v_ar, 'active',
    v_reason, p_actor_id, p_decided_at
  );
  if c.cost_centre_id is null then
    insert into erp.cost_centre (cost_centre_id, department_id, facility_id, code, name_en, name_ar, status,
                                 as_of_decision_id)
    values (p_cost_centre_id, p_department_id, p_facility_id, v_code, v_en, v_ar, 'active', p_decision_id);
  else
    update erp.cost_centre
       set name_en = v_en, name_ar = v_ar, as_of_decision_id = p_decision_id, updated_at = now()
     where cost_centre_id = p_cost_centre_id;
  end if;
end;
$$;

create or replace function erp.retire_cost_centre(
  p_decision_id          uuid,
  p_cost_centre_id       uuid,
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
  c erp.cost_centre;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_cost_centre_decision_is_new(p_decision_id);
  if p_reason is null or length(btrim(p_reason)) not between 1 and 500 then
    raise exception 'retiring a cost centre says why, in at most 500 characters'
      using errcode = 'check_violation', constraint = 'cost_centre_reason_is_canonical';
  end if;
  select x.* into c from erp.cost_centre x where x.cost_centre_id = p_cost_centre_id for update;
  if not found then
    raise exception 'no cost centre %', p_cost_centre_id
      using errcode = 'no_data_found', constraint = 'cost_centre_exists';
  end if;
  if c.status = 'retired' then
    raise exception 'a retired cost centre stays retired'
      using errcode = 'restrict_violation', constraint = 'cost_centre_retired_is_final';
  end if;
  if c.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this cost centre has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'cost_centre_stale';
  end if;

  insert into erp.cost_centre_decision (
    decision_id, kind, cost_centre_id, facility_id, department_id, code, name_en, name_ar, status, reason, actor_id,
    decided_at
  ) values (
    p_decision_id, 'cost_centre_retired', c.cost_centre_id, c.facility_id, c.department_id, c.code, c.name_en,
    c.name_ar, 'retired', btrim(p_reason), p_actor_id, p_decided_at
  );
  update erp.cost_centre
     set status = 'retired', as_of_decision_id = p_decision_id, updated_at = now()
   where cost_centre_id = c.cost_centre_id;
end;
$$;

-- The two lists, organisation-wide, for whoever reads payment requests: active first, by code.
create or replace function erp.expense_categories(p_actor_id uuid)
returns table (
  expense_category_id uuid, code text, name_en text, name_ar text, status text, as_of_decision_id uuid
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
  return query
  select c.expense_category_id, c.code, c.name_en, c.name_ar, c.status, c.as_of_decision_id
    from erp.expense_category c
   order by c.status, c.code;
end;
$$;

create or replace function erp.cost_centres(p_actor_id uuid)
returns table (
  cost_centre_id uuid, code text, name_en text, name_ar text, facility_id uuid, facility_code text,
  department_id uuid, department_code text, status text, as_of_decision_id uuid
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
  return query
  select c.cost_centre_id, c.code, c.name_en, c.name_ar, c.facility_id, f.code::text, c.department_id,
         d.code::text, c.status, c.as_of_decision_id
    from erp.cost_centre c
    left join erp.facility f on f.facility_id = c.facility_id
    left join erp.department d on d.department_id = c.department_id
   order by c.status, c.code;
end;
$$;

-- A department, for the cost centre form: a facility's own, read with the cost centres.
create or replace function erp.cost_centre_departments(p_actor_id uuid)
returns table (department_id uuid, facility_id uuid, code text, name_en text, name_ar text)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  return query
  select d.department_id, d.facility_id, d.code, d.name_en, d.name_ar from erp.department d
   order by d.facility_id, d.code;
end;
$$;

-- What a payment names (§3): an active category and an active cost centre, refused by name.
create or replace function erp.assert_spend_is_named(p_expense_category_id uuid, p_cost_centre_id uuid)
returns void
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
declare
  v_status text;
begin
  select c.status into v_status from erp.expense_category c where c.expense_category_id = p_expense_category_id;
  if v_status is null then
    raise exception 'a payment names an expense category'
      using errcode = 'no_data_found', constraint = 'expense_category_exists';
  elsif v_status <> 'active' then
    raise exception 'a retired expense category is named by no new payment'
      using errcode = 'restrict_violation', constraint = 'expense_category_is_active';
  end if;
  v_status := null;
  select c.status into v_status from erp.cost_centre c where c.cost_centre_id = p_cost_centre_id;
  if v_status is null then
    raise exception 'a payment names a cost centre'
      using errcode = 'no_data_found', constraint = 'cost_centre_exists';
  elsif v_status <> 'active' then
    raise exception 'a retired cost centre is named by no new payment'
      using errcode = 'restrict_violation', constraint = 'cost_centre_is_active';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Every payment names its category and cost centre (§3)
-- ---------------------------------------------------------------------------

-- The owner, 2026-12-17: every payment request names an expense category and a cost centre; a
-- recurring payment names its own, and the requests it raises carry them. Nothing is live (F6),
-- so the columns are required from the start.
alter table erp.payment_request_decision
  add column expense_category_id uuid constraint payment_request_decision_expense_category_exists
    references erp.expense_category (expense_category_id) on delete no action,
  add column cost_centre_id uuid constraint payment_request_decision_cost_centre_exists
    references erp.cost_centre (cost_centre_id) on delete no action,
  add constraint payment_request_decision_names_its_spend check (
    (kind = 'request_raised') = (expense_category_id is not null and cost_centre_id is not null)
    and (expense_category_id is null) = (cost_centre_id is null));

alter table erp.payment_request
  add column expense_category_id uuid not null constraint payment_request_expense_category_exists
    references erp.expense_category (expense_category_id) on delete no action,
  add column cost_centre_id uuid not null constraint payment_request_cost_centre_exists
    references erp.cost_centre (cost_centre_id) on delete no action;

alter table erp.recurring_payment_decision
  add column expense_category_id uuid not null constraint recurring_payment_decision_expense_category_exists
    references erp.expense_category (expense_category_id) on delete no action,
  add column cost_centre_id uuid not null constraint recurring_payment_decision_cost_centre_exists
    references erp.cost_centre (cost_centre_id) on delete no action;

alter table erp.recurring_payment
  add column expense_category_id uuid not null constraint recurring_payment_expense_category_exists
    references erp.expense_category (expense_category_id) on delete no action,
  add column cost_centre_id uuid not null constraint recurring_payment_cost_centre_exists
    references erp.cost_centre (cost_centre_id) on delete no action;

-- 0055's guard, with what a request was spent on among what is fixed.
create or replace function erp.payment_request_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: a request is cancelled or rejected, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'a payment request is never deleted: it is cancelled or rejected, by a decision'
      using errcode = 'restrict_violation', constraint = 'payment_request_never_deleted';
  end if;
  if (new.payment_request_id, new.supplier_invoice_id, new.recurring_payment_id, new.due_on, new.supplier_id,
      new.currency, new.amount_minor, new.pay_by, new.requested_by, new.requested_at, new.raised_decision_id,
      new.raised_kind, new.expense_category_id, new.cost_centre_id)
     is distinct from
     (old.payment_request_id, old.supplier_invoice_id, old.recurring_payment_id, old.due_on, old.supplier_id,
      old.currency, old.amount_minor, old.pay_by, old.requested_by, old.requested_at, old.raised_decision_id,
      old.raised_kind, old.expense_category_id, old.cost_centre_id) then
    raise exception 'a payment request is fixed as raised: cancel it and raise it again'
      using errcode = 'restrict_violation', constraint = 'payment_request_fixed';
  end if;
  if new.state <> old.state and not (
       (old.state = 'requested' and new.state in ('approved', 'rejected', 'cancelled'))
    or (old.state = 'approved' and new.state in ('paid', 'cancelled'))
    or (old.state = 'paid' and new.state = 'approved')) then
    raise exception 'a payment request does not go from % to %', old.state, new.state
      using errcode = 'restrict_violation', constraint = 'payment_request_state_moves_forward';
  end if;
  return new;
end;
$$;

-- 0052's raise, naming what is spent on and where.
drop function erp.raise_payment_request(uuid, uuid, uuid, bigint, date, text, uuid, timestamptz);

create function erp.raise_payment_request(
  p_decision_id         uuid,
  p_payment_request_id  uuid,
  p_supplier_invoice_id uuid,
  p_amount_minor        bigint,
  p_pay_by              date,
  p_reason              text,
  p_expense_category_id uuid,
  p_cost_centre_id      uuid,
  p_actor_id            uuid,
  p_decided_at          timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  i      erp.supplier_invoice;
  v_left bigint;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_payment_request_decision_is_new(p_decision_id);

  if p_payment_request_id is null then
    raise exception 'a payment request is named by its id'
      using errcode = 'not_null_violation', constraint = 'payment_request_pkey';
  end if;
  if exists (select 1 from erp.payment_request x where x.payment_request_id = p_payment_request_id) then
    raise exception 'payment request % is already raised', p_payment_request_id
      using errcode = 'unique_violation', constraint = 'payment_request_raised_once';
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'a payment request says what it is for'
      using errcode = 'check_violation', constraint = 'payment_request_reason_is_stated';
  end if;
  perform erp.assert_spend_is_named(p_expense_category_id, p_cost_centre_id);

  -- The invoice, under its row lock: another request, an adjustment approved, or a void, waits.
  select x.* into i from erp.supplier_invoice x where x.supplier_invoice_id = p_supplier_invoice_id for update;
  if not found then
    raise exception 'no supplier invoice %', p_supplier_invoice_id
      using errcode = 'no_data_found', constraint = 'supplier_invoice_exists';
  end if;
  if i.state not in ('matched', 'approved') then
    raise exception 'supplier invoice % is %: only a matched or approved invoice is paid', i.number, i.state
      using errcode = 'restrict_violation', constraint = 'payment_request_invoice_not_payable';
  end if;
  v_left := erp.supplier_invoice_payable(i.supplier_invoice_id) - erp.supplier_invoice_requested(i.supplier_invoice_id);
  if p_amount_minor is null or p_amount_minor < 1 then
    raise exception 'a payment request is for a whole number of halalas, more than nothing'
      using errcode = 'check_violation', constraint = 'payment_request_amount_is_minor_units';
  end if;
  if p_amount_minor > v_left then
    raise exception 'supplier invoice % has % halalas left to request, not %', i.number, v_left, p_amount_minor
      using errcode = 'restrict_violation', constraint = 'payment_request_more_than_left',
            hint = 'What is left is the invoice''s amount to pay — its total with its approved adjustments — less its requests requested, approved or paid.';
  end if;

  insert into erp.payment_request_decision (
    decision_id, kind, payment_request_id, state, supplier_invoice_id, supplier_id, currency, amount_minor, pay_by,
    reason, expense_category_id, cost_centre_id, actor_id, decided_at
  ) values (
    p_decision_id, 'request_raised', p_payment_request_id, 'requested', i.supplier_invoice_id, i.supplier_id,
    i.currency, p_amount_minor, coalesce(p_pay_by, i.due_date), btrim(p_reason), p_expense_category_id,
    p_cost_centre_id, p_actor_id, p_decided_at
  );
  insert into erp.payment_request (
    payment_request_id, supplier_invoice_id, supplier_id, currency, amount_minor, pay_by, requested_by, requested_at,
    raised_decision_id, state, as_of_decision_id, expense_category_id, cost_centre_id
  ) values (
    p_payment_request_id, i.supplier_invoice_id, i.supplier_id, i.currency, p_amount_minor,
    coalesce(p_pay_by, i.due_date), p_actor_id, p_decided_at, p_decision_id, 'requested', p_decision_id,
    p_expense_category_id, p_cost_centre_id
  );
end;
$$;

-- 0055's sweep: a raised request carries its recurring payment's category and cost centre.
create or replace function erp.sweep_recurring_payments()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  p       erp.recurring_payment;
  v_today date := erp.payables_today();
  v_due   date;
  v_next  date;
  v_req   uuid;
  v_rd    uuid;
  v_pd    uuid;
  v_made  integer := 0;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('erp.recurring_payment_sweep', 0)) then
    return 0;
  end if;

  for p in
    select x.*
      from erp.recurring_payment x
     where x.status = 'active' and x.next_due <= v_today and (x.ends_on is null or x.next_due <= x.ends_on)
     order by x.next_due, x.recurring_payment_id
       for update
  loop
    v_due := p.next_due;
    while v_due <= v_today and (p.ends_on is null or v_due <= p.ends_on) loop
      v_req := gen_random_uuid();
      v_rd := gen_random_uuid();
      v_pd := gen_random_uuid();
      v_next := erp.recurring_payment_next_after(p.starts_on, p.every_months, v_due);

      insert into erp.payment_request_decision (
        decision_id, kind, payment_request_id, state, recurring_payment_id, due_on, supplier_id, currency,
        amount_minor, pay_by, reason, expense_category_id, cost_centre_id, actor_id, decided_at
      ) values (
        v_rd, 'request_raised', v_req, 'requested', p.recurring_payment_id, v_due, p.supplier_id, p.currency,
        p.amount_minor, v_due, p.title, p.expense_category_id, p.cost_centre_id, p.set_by, now()
      );
      insert into erp.payment_request (
        payment_request_id, recurring_payment_id, due_on, supplier_id, currency, amount_minor, pay_by, requested_by,
        requested_at, raised_decision_id, state, as_of_decision_id, expense_category_id, cost_centre_id
      ) values (
        v_req, p.recurring_payment_id, v_due, p.supplier_id, p.currency, p.amount_minor, v_due, p.set_by, now(),
        v_rd, 'requested', v_rd, p.expense_category_id, p.cost_centre_id
      );

      insert into erp.recurring_payment_decision (
        decision_id, kind, recurring_payment_id, supplier_id, title, currency, amount_minor, every_months, starts_on,
        next_due, ends_on, status, set_by, payment_request_id, raised_for, expense_category_id, cost_centre_id,
        actor_id, decided_at
      ) values (
        v_pd, 'recurring_raised', p.recurring_payment_id, p.supplier_id, p.title, p.currency, p.amount_minor,
        p.every_months, p.starts_on, v_next, p.ends_on, 'active', p.set_by, v_req, v_due, p.expense_category_id,
        p.cost_centre_id, p.set_by, now()
      );
      update erp.recurring_payment
         set next_due = v_next, as_of_decision_id = v_pd, updated_at = now()
       where recurring_payment_id = p.recurring_payment_id;
      v_made := v_made + 1;
      v_due := v_next;
    end loop;
  end loop;
  return v_made;
end;
$$;

-- 0055's set, naming what is spent on and where.
drop function erp.set_recurring_payment(uuid, uuid, uuid, text, bigint, integer, date, date, uuid, text, uuid, timestamptz);

create function erp.set_recurring_payment(
  p_decision_id           uuid,
  p_recurring_payment_id  uuid,
  p_supplier_id           uuid,
  p_title                 text,
  p_amount_minor          bigint,
  p_every_months          integer,
  p_next_due              date,
  p_ends_on               date,
  p_expected_decision_id  uuid,
  p_reason                text,
  p_expense_category_id   uuid,
  p_cost_centre_id        uuid,
  p_actor_id              uuid,
  p_decided_at            timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  p        erp.recurring_payment;
  v_title  text := btrim(p_title);
  v_reason text := nullif(btrim(p_reason), '');
  v_status text;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_recurring_payment_decision_is_new(p_decision_id);
  if p_recurring_payment_id is null then
    raise exception 'a recurring payment is named by its id'
      using errcode = 'not_null_violation', constraint = 'recurring_payment_pkey';
  end if;

  -- Two first settings of one recurring payment: the second waits, then reads the first as stale.
  perform pg_advisory_xact_lock(hashtextextended('erp.recurring_payment:' || p_recurring_payment_id::text, 0));
  select x.* into p from erp.recurring_payment x where x.recurring_payment_id = p_recurring_payment_id for update;
  if (p.recurring_payment_id is null and p_expected_decision_id is not null)
     or p.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this recurring payment has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'recurring_payment_stale';
  end if;
  if p.status = 'retired' then
    raise exception 'a retired recurring payment stays retired: set another'
      using errcode = 'restrict_violation', constraint = 'recurring_payment_retired_is_final';
  end if;
  if p.recurring_payment_id is not null and p.supplier_id <> p_supplier_id then
    raise exception 'a recurring payment stays its supplier''s: retire it and set another'
      using errcode = 'restrict_violation', constraint = 'recurring_payment_fixed';
  end if;

  select s.status into v_status from erp.supplier s where s.supplier_id = p_supplier_id;
  if v_status is null then
    raise exception 'no supplier %', p_supplier_id
      using errcode = 'no_data_found', constraint = 'supplier_exists';
  elsif v_status <> 'active' then
    raise exception 'this supplier is retired: no recurring payment is set to it'
      using errcode = 'restrict_violation', constraint = 'recurring_payment_supplier_is_active';
  end if;
  if v_title is null or length(v_title) not between 1 and 120 then
    raise exception 'a recurring payment says what it is for in 1 to 120 characters'
      using errcode = 'check_violation', constraint = 'recurring_payment_title_is_canonical';
  end if;
  if p_amount_minor is null or p_amount_minor not between 1 and 2000000000000000 then
    raise exception 'a recurring payment is a whole number of halalas, more than nothing'
      using errcode = 'check_violation', constraint = 'recurring_payment_amount_is_minor_units';
  end if;
  if p_every_months is null or p_every_months not between 1 and 12 then
    raise exception 'a recurring payment falls due every 1 to 12 months'
      using errcode = 'check_violation', constraint = 'recurring_payment_every_months_in_range';
  end if;
  if p_next_due is null or p_next_due < erp.payables_today() then
    raise exception 'a recurring payment next falls due on a day, not before today'
      using errcode = 'check_violation', constraint = 'recurring_payment_next_due_is_stated';
  end if;
  if p_ends_on is not null and p_ends_on < p_next_due then
    raise exception 'a recurring payment''s last day is not before it next falls due'
      using errcode = 'check_violation', constraint = 'recurring_payment_ends_after_it_starts';
  end if;
  if v_reason is not null and length(v_reason) > 500 then
    raise exception 'a reason is at most 500 characters'
      using errcode = 'check_violation', constraint = 'recurring_payment_reason_is_canonical';
  end if;
  perform erp.assert_spend_is_named(p_expense_category_id, p_cost_centre_id);
  -- An occurrence already raised is never due again: the next due day of a change is after
  -- every day this recurring payment has raised, or the next sweep would raise it twice and
  -- stop on payment_request_once_per_occurrence for every reader (found in review).
  if exists (select 1 from erp.payment_request r
              where r.recurring_payment_id = p_recurring_payment_id and r.due_on >= p_next_due) then
    raise exception 'a recurring payment next falls due after every day it has already raised'
      using errcode = 'check_violation', constraint = 'recurring_payment_occurrence_raised';
  end if;

  insert into erp.recurring_payment_decision (
    decision_id, kind, recurring_payment_id, supplier_id, title, currency, amount_minor, every_months, starts_on,
    next_due, ends_on, status, set_by, reason, expense_category_id, cost_centre_id, actor_id, decided_at
  ) values (
    p_decision_id, 'recurring_set', p_recurring_payment_id, p_supplier_id, v_title, 'SAR', p_amount_minor,
    p_every_months, p_next_due, p_next_due, p_ends_on, 'active', p_actor_id, v_reason, p_expense_category_id,
    p_cost_centre_id, p_actor_id, p_decided_at
  );
  if p.recurring_payment_id is null then
    insert into erp.recurring_payment (
      recurring_payment_id, supplier_id, title, currency, amount_minor, every_months, starts_on, next_due, ends_on,
      status, set_by, as_of_decision_id, expense_category_id, cost_centre_id
    ) values (
      p_recurring_payment_id, p_supplier_id, v_title, 'SAR', p_amount_minor, p_every_months, p_next_due, p_next_due,
      p_ends_on, 'active', p_actor_id, p_decision_id, p_expense_category_id, p_cost_centre_id
    );
  else
    update erp.recurring_payment
       set title = v_title, amount_minor = p_amount_minor, every_months = p_every_months, starts_on = p_next_due,
           next_due = p_next_due, ends_on = p_ends_on, set_by = p_actor_id, as_of_decision_id = p_decision_id,
           expense_category_id = p_expense_category_id, cost_centre_id = p_cost_centre_id,
           updated_at = now()
     where recurring_payment_id = p_recurring_payment_id;
  end if;
end;
$$;

-- 0055's retire: the decision states the whole recurring payment, its spend included.
create or replace function erp.retire_recurring_payment(
  p_decision_id           uuid,
  p_recurring_payment_id  uuid,
  p_expected_decision_id  uuid,
  p_reason                text,
  p_actor_id              uuid,
  p_decided_at            timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  p erp.recurring_payment;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_recurring_payment_decision_is_new(p_decision_id);
  if p_reason is null or length(btrim(p_reason)) not between 1 and 500 then
    raise exception 'retiring a recurring payment says why, in at most 500 characters'
      using errcode = 'check_violation', constraint = 'recurring_payment_reason_is_canonical';
  end if;
  select x.* into p from erp.recurring_payment x where x.recurring_payment_id = p_recurring_payment_id for update;
  if not found then
    raise exception 'no recurring payment %', p_recurring_payment_id
      using errcode = 'no_data_found', constraint = 'recurring_payment_exists';
  end if;
  if p.status = 'retired' then
    raise exception 'a retired recurring payment stays retired'
      using errcode = 'restrict_violation', constraint = 'recurring_payment_retired_is_final';
  end if;
  if p.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this recurring payment has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'recurring_payment_stale';
  end if;

  insert into erp.recurring_payment_decision (
    decision_id, kind, recurring_payment_id, supplier_id, title, currency, amount_minor, every_months, starts_on,
    next_due, ends_on, status, set_by, reason, expense_category_id, cost_centre_id, actor_id, decided_at
  ) values (
    p_decision_id, 'recurring_retired', p.recurring_payment_id, p.supplier_id, p.title, p.currency, p.amount_minor,
    p.every_months, p.starts_on, p.next_due, p.ends_on, 'retired', p.set_by, btrim(p_reason), p.expense_category_id,
    p.cost_centre_id, p_actor_id, p_decided_at
  );
  update erp.recurring_payment
     set status = 'retired', as_of_decision_id = p_decision_id, updated_at = now()
   where recurring_payment_id = p.recurring_payment_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The reads answer what was spent on and where
-- ---------------------------------------------------------------------------

-- 0055's, with each one's category and cost centre.
drop function erp.payment_requests(uuid, text, bigint, integer);

create function erp.payment_requests(
  p_actor_id   uuid,
  p_state      text,
  p_before_seq bigint,
  p_limit      integer
)
returns table (
  payment_request_id uuid, seq bigint, supplier_invoice_id uuid, invoice_number text, recurring_payment_id uuid,
  recurring_title text, due_on date, supplier_id uuid, supplier_code text, supplier_name_en text,
  supplier_name_ar text, currency text, amount_minor bigint, pay_by date, state text, requested_by uuid,
  requested_at timestamptz, paid_on date,
  expense_category_id uuid, expense_category_code text, cost_centre_id uuid, cost_centre_code text
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  if p_state is not null and p_state not in ('requested', 'approved', 'rejected', 'cancelled', 'paid') then
    raise exception 'a payment request is requested, approved, rejected, cancelled or paid'
      using errcode = 'invalid_parameter_value', constraint = 'payment_request_state_is_known';
  end if;
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'a page is 1 to 500 payment requests'
      using errcode = 'invalid_parameter_value', constraint = 'payment_request_page';
  end if;
  perform erp.sweep_recurring_payments();

  return query
  select r.payment_request_id, d.seq, i.supplier_invoice_id, i.number, rp.recurring_payment_id, rp.title, r.due_on,
         s.supplier_id, s.code::text, s.name_en, s.name_ar, r.currency, r.amount_minor, r.pay_by, r.state,
         r.requested_by, r.requested_at,
         (select p.paid_on from erp.payment_request_decision p
           where p.payment_request_id = r.payment_request_id and p.kind = 'request_paid'
           order by p.seq desc limit 1), ec.expense_category_id, ec.code, cc.cost_centre_id, cc.code
    from erp.payment_request r
    join erp.payment_request_decision d on d.decision_id = r.raised_decision_id
    left join erp.supplier_invoice i on i.supplier_invoice_id = r.supplier_invoice_id
    left join erp.recurring_payment rp on rp.recurring_payment_id = r.recurring_payment_id
    join erp.supplier s on s.supplier_id = r.supplier_id
    join erp.expense_category ec on ec.expense_category_id = r.expense_category_id
    join erp.cost_centre cc on cc.cost_centre_id = r.cost_centre_id
   where (p_state is null or r.state = p_state)
     and (p_before_seq is null or d.seq < p_before_seq)
   order by d.seq desc
   limit p_limit;
end;
$$;

-- 0055's, with each one's category and cost centre.
drop function erp.get_payment_request(uuid, uuid);

create function erp.get_payment_request(p_actor_id uuid, p_payment_request_id uuid)
returns table (
  payment_request_id uuid, supplier_invoice_id uuid, invoice_number text, invoice_total_minor bigint,
  invoice_due_date date, recurring_payment_id uuid, recurring_title text, due_on date, supplier_id uuid,
  supplier_code text, supplier_name_en text, supplier_name_ar text, currency text, amount_minor bigint, pay_by date,
  state text, requested_by uuid, requested_at timestamptz, as_of_decision_id uuid, possible_repeats jsonb,
  history jsonb,
  expense_category_id uuid, expense_category_code text, cost_centre_id uuid, cost_centre_code text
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

  return query
  select r.payment_request_id, i.supplier_invoice_id, i.number, i.total_minor, i.due_date, rp.recurring_payment_id,
         rp.title, r.due_on, s.supplier_id, s.code::text, s.name_en, s.name_ar, r.currency, r.amount_minor, r.pay_by,
         r.state, r.requested_by, r.requested_at, r.as_of_decision_id,
         erp.supplier_invoice_possible_repeats(r.supplier_invoice_id),
         (select jsonb_agg(jsonb_build_object(
                   'decision_id', d.decision_id, 'kind', d.kind, 'state', d.state, 'reason', d.reason,
                   'paid_on', d.paid_on, 'method', d.method, 'reference', d.reference,
                   'repeats_checked', d.repeats_checked,
                   'actor_id', d.actor_id, 'decided_at', d.decided_at)
                 order by d.seq)
            from erp.payment_request_decision d where d.payment_request_id = r.payment_request_id), ec.expense_category_id, ec.code, cc.cost_centre_id, cc.code
    from erp.payment_request r
    left join erp.supplier_invoice i on i.supplier_invoice_id = r.supplier_invoice_id
    left join erp.recurring_payment rp on rp.recurring_payment_id = r.recurring_payment_id
    join erp.supplier s on s.supplier_id = r.supplier_id
    join erp.expense_category ec on ec.expense_category_id = r.expense_category_id
    join erp.cost_centre cc on cc.cost_centre_id = r.cost_centre_id
   where r.payment_request_id = p_payment_request_id;
  if not found then
    raise exception 'no payment request %', p_payment_request_id
      using errcode = 'no_data_found', constraint = 'payment_request_exists';
  end if;
end;
$$;

-- 0055's, with each one's category and cost centre.
drop function erp.recurring_payments(uuid);

create function erp.recurring_payments(p_actor_id uuid)
returns table (
  recurring_payment_id uuid, supplier_id uuid, supplier_code text, supplier_name_en text, supplier_name_ar text,
  title text, currency text, amount_minor bigint, every_months integer, starts_on date, next_due date, ends_on date,
  status text, ended boolean, set_by uuid, as_of_decision_id uuid, last_request_id uuid, last_due_on date,
  last_request_state text,
  expense_category_id uuid, expense_category_code text, cost_centre_id uuid, cost_centre_code text
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.sweep_recurring_payments();

  return query
  select p.recurring_payment_id, s.supplier_id, s.code::text, s.name_en, s.name_ar, p.title, p.currency,
         p.amount_minor, p.every_months, p.starts_on, p.next_due, p.ends_on, p.status,
         (p.ends_on is not null and p.next_due > p.ends_on), p.set_by, p.as_of_decision_id,
         l.payment_request_id, l.due_on, l.state, ec.expense_category_id, ec.code, cc.cost_centre_id, cc.code
    from erp.recurring_payment p
    join erp.supplier s on s.supplier_id = p.supplier_id
    join erp.expense_category ec on ec.expense_category_id = p.expense_category_id
    join erp.cost_centre cc on cc.cost_centre_id = p.cost_centre_id
    left join lateral (select r.payment_request_id, r.due_on, r.state from erp.payment_request r
                        where r.recurring_payment_id = p.recurring_payment_id
                        order by r.due_on desc limit 1) l on true
   order by p.status, p.next_due, p.title, p.recurring_payment_id;
end;
$$;

-- 0055's, with each one's category and cost centre.
drop function erp.get_recurring_payment(uuid, uuid);

create function erp.get_recurring_payment(p_actor_id uuid, p_recurring_payment_id uuid)
returns table (
  recurring_payment_id uuid, supplier_id uuid, supplier_code text, supplier_name_en text, supplier_name_ar text,
  title text, currency text, amount_minor bigint, every_months integer, starts_on date, next_due date, ends_on date,
  status text, ended boolean, set_by uuid, as_of_decision_id uuid, requests jsonb, history jsonb,
  expense_category_id uuid, expense_category_code text, cost_centre_id uuid, cost_centre_code text
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.sweep_recurring_payments();

  return query
  select p.recurring_payment_id, s.supplier_id, s.code::text, s.name_en, s.name_ar, p.title, p.currency,
         p.amount_minor, p.every_months, p.starts_on, p.next_due, p.ends_on, p.status,
         (p.ends_on is not null and p.next_due > p.ends_on), p.set_by, p.as_of_decision_id,
         coalesce((select jsonb_agg(jsonb_build_object(
                            'payment_request_id', r.payment_request_id, 'due_on', r.due_on,
                            'amount_minor', r.amount_minor, 'state', r.state)
                          order by r.due_on desc)
                     from erp.payment_request r where r.recurring_payment_id = p.recurring_payment_id), '[]'::jsonb),
         (select jsonb_agg(jsonb_build_object(
                   'decision_id', d.decision_id, 'kind', d.kind, 'title', d.title, 'amount_minor', d.amount_minor,
                   'every_months', d.every_months, 'next_due', d.next_due, 'ends_on', d.ends_on,
                   'status', d.status, 'payment_request_id', d.payment_request_id, 'raised_for', d.raised_for,
                   'reason', d.reason, 'actor_id', d.actor_id, 'decided_at', d.decided_at)
                 order by d.seq)
            from erp.recurring_payment_decision d where d.recurring_payment_id = p.recurring_payment_id), ec.expense_category_id, ec.code, cc.cost_centre_id, cc.code
    from erp.recurring_payment p
    join erp.supplier s on s.supplier_id = p.supplier_id
    join erp.expense_category ec on ec.expense_category_id = p.expense_category_id
    join erp.cost_centre cc on cc.cost_centre_id = p.cost_centre_id
   where p.recurring_payment_id = p_recurring_payment_id;
  if not found then
    raise exception 'no recurring payment %', p_recurring_payment_id
      using errcode = 'no_data_found', constraint = 'recurring_payment_exists';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.set_expense_category(uuid, uuid, text, text, text, uuid, text, uuid, timestamptz),
  erp.retire_expense_category(uuid, uuid, uuid, text, uuid, timestamptz),
  erp.set_cost_centre(uuid, uuid, uuid, uuid, text, text, text, uuid, text, uuid, timestamptz),
  erp.retire_cost_centre(uuid, uuid, uuid, text, uuid, timestamptz),
  erp.expense_categories(uuid),
  erp.cost_centres(uuid),
  erp.cost_centre_departments(uuid),
  erp.raise_payment_request(uuid, uuid, uuid, bigint, date, text, uuid, uuid, uuid, timestamptz),
  erp.set_recurring_payment(uuid, uuid, uuid, text, bigint, integer, date, date, uuid, text, uuid, uuid, uuid, timestamptz),
  erp.payment_requests(uuid, text, bigint, integer),
  erp.get_payment_request(uuid, uuid),
  erp.recurring_payments(uuid),
  erp.get_recurring_payment(uuid, uuid)
to erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['expense_category_decision', 'expense_category', 'cost_centre_decision'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;
