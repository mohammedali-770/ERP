-- 0059 · Payables, gap 46 — monthly budgets by cost centre and expense category
--
-- Requirements: FIN-009 · PRG-014
-- ADR-0067 (proposed) · ADR-0060 F1, F4, F5 · ADR-0066 (the lists a budget is set on) · invariants I-6, I-7
--
-- The owner chose on 2026-12-17 (cards, one at a time):
--
--   B1. A budget is set each month on one cost centre and one expense category.
--   B2. The accountant sets it; it counts only once the CFO approves it. A change is a new
--       proposal: the approved figure stays in force until the change is approved.
--   B3. A payment that would go over its budget is shown to the CFO on the request, and is
--       still allowed: a budget never blocks a payment.
--   B4. What is spent against a month's budget is every payment request approved or paid, by
--       the month of its day to pay by.
--
-- As every finance record (ADR-0060): organisation-wide, money in whole halalas, a decision log
-- with the budget as its latest decision states it, nobody approves what they proposed.

-- ---------------------------------------------------------------------------
-- The log and the budget as it stands
-- ---------------------------------------------------------------------------

create table erp.budget_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key.
  decision_id          uuid        primary key,
  seq                  bigint      generated always as identity constraint budget_decision_seq_key unique,
  kind                 text        not null
    constraint budget_decision_kind_is_known
    check (kind in ('budget_proposed', 'budget_approved', 'budget_rejected', 'budget_withdrawn')),
  budget_id            uuid        not null,
  month                date        not null constraint budget_month_is_a_first check (extract(day from month) = 1),
  expense_category_id  uuid        not null constraint budget_decision_category_fkey
                                     references erp.expense_category (expense_category_id) on delete no action,
  cost_centre_id       uuid        not null constraint budget_decision_cost_centre_fkey
                                     references erp.cost_centre (cost_centre_id) on delete no action,
  -- The figure proposed, or the proposal decided.
  amount_minor         bigint      not null constraint budget_amount_is_whole check (amount_minor between 0 and 10000000000000),
  -- THE BUDGET AS IT STANDS after this decision: the figure in force, and the one waiting.
  approved_minor       bigint,
  proposed_minor       bigint,
  reason               text        constraint budget_reason_is_canonical
                                     check (reason is null or (reason = btrim(reason) and length(reason) between 1 and 500)),
  actor_id             uuid        not null constraint budget_decision_actor_is_a_person
                                     references erp.person (person_id) on delete no action,
  decided_at           timestamptz not null,
  recorded_at          timestamptz not null default now(),
  constraint budget_decision_shape check (
    case kind
      when 'budget_proposed' then proposed_minor = amount_minor
      when 'budget_approved' then approved_minor = amount_minor and proposed_minor is null
      when 'budget_rejected' then proposed_minor is null and reason is not null
      else proposed_minor is null
    end),
  constraint budget_decision_about unique (decision_id, budget_id)
);

comment on table erp.budget_decision is
  'Append-only record of every budget decision (FIN-009, ADR-0067): a figure proposed by the accountant, approved or rejected by the CFO, or withdrawn; who, when, why. Each row states the budget as it then stood.';

create index ix_budget_decision_budget on erp.budget_decision (budget_id, seq);

create or replace function erp.budget_log_is_append_only()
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
          hint = 'Record a further decision. A budget is changed by a new proposal the CFO approves.';
end;
$$;

create trigger budget_decision_append_only
  before update or delete or truncate on erp.budget_decision
  for each statement
  execute function erp.budget_log_is_append_only();

create table erp.budget (
  budget_id            uuid        primary key,
  month                date        not null,
  expense_category_id  uuid        not null references erp.expense_category (expense_category_id) on delete no action,
  cost_centre_id       uuid        not null references erp.cost_centre (cost_centre_id) on delete no action,
  -- B2: the figure in force, null until a first approval.
  approved_minor       bigint,
  approved_decision_id uuid        references erp.budget_decision (decision_id),
  -- The figure waiting for the CFO, if any, and who proposed it.
  proposed_minor       bigint,
  proposed_by          uuid        references erp.person (person_id) on delete no action,
  as_of_decision_id    uuid        not null constraint budget_as_of_decision_id_fkey
                                     references erp.budget_decision (decision_id),
  updated_at           timestamptz not null default now(),
  constraint budget_key_once unique (month, expense_category_id, cost_centre_id),
  constraint budget_stamp_is_its_decision foreign key (as_of_decision_id, budget_id)
    references erp.budget_decision (decision_id, budget_id),
  constraint budget_waiting_has_its_proposer check ((proposed_minor is null) = (proposed_by is null)),
  constraint budget_in_force_has_its_approval check ((approved_minor is null) = (approved_decision_id is null))
);

comment on table erp.budget is
  'A month''s budget for one cost centre and expense category (FIN-009, ADR-0067) as its latest decision states it: the figure approved, and a change waiting. Never deleted.';

-- A budget keeps its month, category and cost centre, and is never deleted or truncated,
-- binding the owner too.
create or replace function erp.budget_is_kept()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated', tg_table_name
      using errcode = 'restrict_violation', constraint = 'budget_never_deleted';
  elsif tg_op = 'DELETE' then
    raise exception 'a budget is never deleted: propose another figure'
      using errcode = 'restrict_violation', constraint = 'budget_never_deleted';
  end if;
  if new.budget_id is distinct from old.budget_id or new.month is distinct from old.month
     or new.expense_category_id is distinct from old.expense_category_id
     or new.cost_centre_id is distinct from old.cost_centre_id then
    raise exception 'a budget keeps its month, category and cost centre'
      using errcode = 'restrict_violation', constraint = 'budget_fixed';
  end if;
  return new;
end;
$$;

create trigger budget_is_kept
  before update or delete on erp.budget
  for each row
  execute function erp.budget_is_kept();
create trigger budget_never_truncated
  before truncate on erp.budget
  for each statement
  execute function erp.budget_is_kept();

create or replace function erp.assert_budget_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.budget_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.budget_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'budget_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.budgets() to confirm.';
  end if;
end;
$$;

-- B4: what is spent against a month, category and cost centre — every request approved or paid
-- whose day to pay by falls in that month, but one left out (the request being read).
create or replace function erp.budget_spent(p_month date, p_expense_category_id uuid, p_cost_centre_id uuid,
                                            p_except uuid default null)
returns bigint
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select coalesce(sum(r.amount_minor), 0)::bigint
    from erp.payment_request r
   where r.state in ('approved', 'paid')
     and r.pay_by >= p_month and r.pay_by < (p_month + interval '1 month')::date
     and r.expense_category_id = p_expense_category_id and r.cost_centre_id = p_cost_centre_id
     and r.payment_request_id is distinct from p_except;
$$;

-- ---------------------------------------------------------------------------
-- Proposing (B1, B2)
-- ---------------------------------------------------------------------------

-- A figure proposed by whoever raises payment requests (the accountant), against the decision
-- read: null for a budget not yet set. A new budget names its month, category and cost centre;
-- an existing one keeps them. A proposal waiting is replaced by a new one.
create or replace function erp.propose_budget(
  p_decision_id          uuid,
  p_budget_id            uuid,
  p_month                date,
  p_expense_category_id  uuid,
  p_cost_centre_id       uuid,
  p_amount_minor         bigint,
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
  b        erp.budget;
  v_reason text := nullif(btrim(p_reason), '');
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_budget_decision_is_new(p_decision_id);
  if p_budget_id is null then
    raise exception 'a budget is named by its id'
      using errcode = 'not_null_violation', constraint = 'budget_pkey';
  end if;
  if p_month is null or extract(day from p_month) <> 1 then
    raise exception 'a budget is for a month, named by its first day'
      using errcode = 'check_violation', constraint = 'budget_month_is_a_first';
  end if;
  if p_amount_minor is null or p_amount_minor not between 0 and 10000000000000 then
    raise exception 'a budget is a whole number of halalas, nothing or more'
      using errcode = 'check_violation', constraint = 'budget_amount_is_whole';
  end if;
  if v_reason is not null and length(v_reason) > 500 then
    raise exception 'a reason is at most 500 characters'
      using errcode = 'check_violation', constraint = 'budget_reason_is_canonical';
  end if;

  -- Two first proposals of one month, category and cost centre are one after the other.
  perform pg_advisory_xact_lock(hashtextextended(
    'erp.budget:' || p_month::text || ':' || coalesce(p_expense_category_id::text, '') || ':' || coalesce(p_cost_centre_id::text, ''), 0));
  select x.* into b from erp.budget x where x.budget_id = p_budget_id for update;
  if (b.budget_id is null and p_expected_decision_id is not null)
     or b.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this budget has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'budget_stale';
  end if;
  if b.budget_id is not null and (b.month <> p_month or b.expense_category_id is distinct from p_expense_category_id
                                  or b.cost_centre_id is distinct from p_cost_centre_id) then
    raise exception 'a budget keeps its month, category and cost centre'
      using errcode = 'restrict_violation', constraint = 'budget_fixed';
  end if;
  if b.budget_id is null then
    perform erp.assert_spend_is_named(p_expense_category_id, p_cost_centre_id);
    if exists (select 1 from erp.budget x where x.month = p_month and x.expense_category_id = p_expense_category_id
                 and x.cost_centre_id = p_cost_centre_id) then
      raise exception 'this month already has a budget for that category and cost centre: change it'
        using errcode = 'unique_violation', constraint = 'budget_key_once';
    end if;
  end if;

  insert into erp.budget_decision (
    decision_id, kind, budget_id, month, expense_category_id, cost_centre_id, amount_minor, approved_minor,
    proposed_minor, reason, actor_id, decided_at
  ) values (
    p_decision_id, 'budget_proposed', p_budget_id, p_month, p_expense_category_id, p_cost_centre_id, p_amount_minor,
    b.approved_minor, p_amount_minor, v_reason, p_actor_id, p_decided_at
  );
  if b.budget_id is null then
    insert into erp.budget (budget_id, month, expense_category_id, cost_centre_id, proposed_minor, proposed_by, as_of_decision_id)
    values (p_budget_id, p_month, p_expense_category_id, p_cost_centre_id, p_amount_minor, p_actor_id, p_decision_id);
  else
    update erp.budget
       set proposed_minor = p_amount_minor, proposed_by = p_actor_id, as_of_decision_id = p_decision_id, updated_at = now()
     where budget_id = p_budget_id;
  end if;
end;
$$;

comment on function erp.propose_budget(uuid, uuid, date, uuid, uuid, bigint, uuid, text, uuid, timestamptz) is
  'ADR-0067 B2. A month''s figure proposed for a category and cost centre, against the stamp read. A retry is answered on budget_decision_pkey.';

-- ---------------------------------------------------------------------------
-- Deciding (B2)
-- ---------------------------------------------------------------------------

-- The CFO approves or rejects the proposal waiting, never their own; whoever proposes may
-- withdraw it. Rejecting says why. Against the decision read.
create or replace function erp.decide_budget(
  p_decision_id          uuid,
  p_budget_id            uuid,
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
  b        erp.budget;
  v_reason text := nullif(btrim(p_reason), '');
begin
  if p_kind not in ('budget_approved', 'budget_rejected', 'budget_withdrawn') or p_kind is null then
    raise exception 'a budget is approved, rejected or withdrawn'
      using errcode = 'check_violation', constraint = 'budget_decision_kind_is_known';
  end if;
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests',
                               case when p_kind = 'budget_withdrawn' then 'write' else 'approve' end, null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_budget_decision_is_new(p_decision_id);
  select x.* into b from erp.budget x where x.budget_id = p_budget_id for update;
  if not found then
    raise exception 'no budget %', p_budget_id
      using errcode = 'no_data_found', constraint = 'budget_exists';
  end if;
  if b.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this budget has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'budget_stale';
  end if;
  if b.proposed_minor is null then
    raise exception 'nothing is waiting on this budget'
      using errcode = 'restrict_violation', constraint = 'budget_nothing_waiting';
  end if;
  if p_kind <> 'budget_withdrawn' and b.proposed_by = p_actor_id then
    raise exception 'you proposed this figure: someone else approves it'
      using errcode = 'restrict_violation', constraint = 'budget_self_approval',
            hint = 'To take your own proposal back, withdraw it.';
  end if;
  if p_kind = 'budget_rejected' and v_reason is null then
    raise exception 'rejecting a budget says why'
      using errcode = 'check_violation', constraint = 'budget_reason_is_canonical';
  end if;
  if v_reason is not null and length(v_reason) > 500 then
    raise exception 'a reason is at most 500 characters'
      using errcode = 'check_violation', constraint = 'budget_reason_is_canonical';
  end if;

  insert into erp.budget_decision (
    decision_id, kind, budget_id, month, expense_category_id, cost_centre_id, amount_minor, approved_minor,
    proposed_minor, reason, actor_id, decided_at
  ) values (
    p_decision_id, p_kind, b.budget_id, b.month, b.expense_category_id, b.cost_centre_id, b.proposed_minor,
    case when p_kind = 'budget_approved' then b.proposed_minor else b.approved_minor end, null, v_reason,
    p_actor_id, p_decided_at
  );
  update erp.budget
     set approved_minor = case when p_kind = 'budget_approved' then b.proposed_minor else b.approved_minor end,
         approved_decision_id = case when p_kind = 'budget_approved' then p_decision_id else b.approved_decision_id end,
         proposed_minor = null, proposed_by = null, as_of_decision_id = p_decision_id, updated_at = now()
   where budget_id = b.budget_id;
end;
$$;

comment on function erp.decide_budget(uuid, uuid, text, uuid, text, uuid, timestamptz) is
  'ADR-0067 B2. The proposal waiting approved or rejected by the CFO, never their own, or withdrawn. A retry is answered on budget_decision_pkey.';

-- ---------------------------------------------------------------------------
-- Reading (B3, B4)
-- ---------------------------------------------------------------------------

-- A month: every budget set for it, and every category and cost centre spent on with none, each
-- with what is spent. Read by whoever reads payment requests, organisation-wide.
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

-- One budget whole, with its history.
create or replace function erp.get_budget(p_actor_id uuid, p_budget_id uuid)
returns table (
  budget_id uuid, month date, expense_category_id uuid, expense_category_code text, cost_centre_id uuid,
  cost_centre_code text, approved_minor bigint, proposed_minor bigint, proposed_by uuid, spent_minor bigint,
  as_of_decision_id uuid, history jsonb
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
  if not exists (select 1 from erp.budget b where b.budget_id = p_budget_id) then
    raise exception 'no budget %', p_budget_id
      using errcode = 'no_data_found', constraint = 'budget_exists';
  end if;
  return query
  select b.budget_id, b.month, b.expense_category_id, c.code, b.cost_centre_id, cc.code, b.approved_minor,
         b.proposed_minor, b.proposed_by, erp.budget_spent(b.month, b.expense_category_id, b.cost_centre_id),
         b.as_of_decision_id,
         (select coalesce(jsonb_agg(jsonb_build_object(
                   'decision_id', d.decision_id, 'kind', d.kind, 'amount_minor', d.amount_minor,
                   'approved_minor', d.approved_minor, 'reason', d.reason, 'actor_id', d.actor_id,
                   'decided_at', d.decided_at) order by d.seq), '[]'::jsonb)
            from erp.budget_decision d where d.budget_id = b.budget_id)
    from erp.budget b
    join erp.expense_category c on c.expense_category_id = b.expense_category_id
    join erp.cost_centre cc on cc.cost_centre_id = b.cost_centre_id
   where b.budget_id = p_budget_id;
end;
$$;

-- B3: a request set against its budget — the month of its day to pay by, the figure approved
-- (null where none is), what else is spent, and how far over this request would take it.
create or replace function erp.payment_request_budget(p_actor_id uuid, p_payment_request_id uuid)
returns table (
  month date, budget_id uuid, approved_minor bigint, spent_minor bigint, amount_minor bigint, over_minor bigint
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  r     erp.payment_request;
  v_m   date;
  b     erp.budget;
  v_sp  bigint;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  select x.* into r from erp.payment_request x where x.payment_request_id = p_payment_request_id;
  if not found then
    raise exception 'no payment request %', p_payment_request_id
      using errcode = 'no_data_found', constraint = 'payment_request_exists';
  end if;
  v_m := date_trunc('month', r.pay_by)::date;
  select x.* into b from erp.budget x
   where x.month = v_m and x.expense_category_id = r.expense_category_id and x.cost_centre_id = r.cost_centre_id;
  v_sp := erp.budget_spent(v_m, r.expense_category_id, r.cost_centre_id, r.payment_request_id);
  return query select v_m, b.budget_id, b.approved_minor, v_sp, r.amount_minor,
    case when b.approved_minor is null then null else greatest(0, v_sp + r.amount_minor - b.approved_minor) end;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and row-level security
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.propose_budget(uuid, uuid, date, uuid, uuid, bigint, uuid, text, uuid, timestamptz),
  erp.decide_budget(uuid, uuid, text, uuid, text, uuid, timestamptz),
  erp.budgets(uuid, date),
  erp.get_budget(uuid, uuid),
  erp.payment_request_budget(uuid, uuid)
to erp_app;

do $$
declare
  t text;
begin
  foreach t in array array['budget_decision', 'budget'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;
