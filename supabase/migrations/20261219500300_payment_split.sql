-- 0303 · A payment request split across cost centres
--
-- Requirements: FIN-009 · PRC-004
-- ADR-0303 (proposed) · ADR-0061 · ADR-0066 · ADR-0067 · the Spicy Meal merge plan, Phase E
--
-- The Spicy Meal ERP charges a payment to one cost centre or splits it across several, by
-- percentage or by amount, and its reports and budgets count each part where it falls. 0056 gave
-- every payment request one cost centre. This lets whoever raises requests split one, while it
-- waits for approval, so the CFO approves the split with the payment:
--
--   erp.payment_split_decision  append-only: a split set, or cleared back to the request's one
--                               cost centre; who, when, why, against the split read.
--   erp.payment_split_share     a set split's parts, written once: 2 to 30 active cost centres,
--                               each once, each more than nothing, adding up to the request's
--                               amount exactly. A percentage is the console's to turn into
--                               halalas; only amounts are kept, so nothing is rounded twice.
--   payment_request.split_decision_id
--                               the split in force: null for none, as after a clearing.
--
-- budget_spent() (0220's) counts a split request's parts against their own cost centres, and the
-- budgets list names every cost centre a part was charged to. payment_request_budget() adds up
-- each part's budget, so the CFO is warned by how far over the parts together would go.

-- ---------------------------------------------------------------------------
-- The log and its parts
-- ---------------------------------------------------------------------------

create table erp.payment_split_decision (
  decision_id         uuid        primary key,
  seq                 bigint      generated always as identity constraint payment_split_decision_seq_key unique,
  kind                text        not null
    constraint payment_split_decision_kind_is_known check (kind in ('split_set', 'split_cleared')),
  payment_request_id  uuid        not null constraint payment_split_decision_request_exists
                                    references erp.payment_request (payment_request_id) on delete no action,
  reason              text        constraint payment_split_reason_is_canonical
                                    check (reason is null or (reason = btrim(reason) and length(reason) between 1 and 500)),
  actor_id            uuid        not null constraint payment_split_decision_actor_is_a_person
                                    references erp.person (person_id) on delete no action,
  decided_at          timestamptz not null,
  recorded_at         timestamptz not null default now(),
  constraint payment_split_decision_about unique (decision_id, payment_request_id),
  constraint payment_split_decision_of_kind unique (decision_id, kind)
);

comment on table erp.payment_split_decision is
  'Append-only record of every split of a payment request across cost centres (FIN-009, ADR-0303): set, with its parts, or cleared back to the request''s one cost centre; who, when, why.';

create index ix_payment_split_decision_request on erp.payment_split_decision (payment_request_id, seq);

create or replace function erp.payment_split_log_is_append_only()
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
          hint = 'Record a further decision: set the split again, or clear it.';
end;
$$;

create trigger payment_split_decision_append_only
  before update or delete or truncate on erp.payment_split_decision
  for each statement
  execute function erp.payment_split_log_is_append_only();

create table erp.payment_split_share (
  decision_id     uuid    not null,
  kind            text    not null default 'split_set'
    constraint payment_split_share_of_a_set check (kind = 'split_set'),
  line_no         integer not null constraint payment_split_share_line_no check (line_no between 1 and 30),
  cost_centre_id  uuid    not null constraint payment_split_share_cost_centre_exists
                            references erp.cost_centre (cost_centre_id) on delete no action,
  amount_minor    bigint  not null constraint payment_split_share_more_than_nothing check (amount_minor > 0),
  primary key (decision_id, line_no),
  constraint payment_split_share_centre_once unique (decision_id, cost_centre_id),
  constraint payment_split_share_of_its_set foreign key (decision_id, kind)
    references erp.payment_split_decision (decision_id, kind)
);

comment on table erp.payment_split_share is
  'One part of a payment request''s split (ADR-0303): the cost centre that bears it and how much, in whole halalas. Written once with its decision.';

create or replace function erp.payment_split_share_is_kept()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception 'a split''s parts are written once: set the split again'
    using errcode = 'restrict_violation', constraint = 'payment_split_share_written_once';
end;
$$;

create trigger payment_split_share_is_kept
  before update or delete on erp.payment_split_share
  for each row
  execute function erp.payment_split_share_is_kept();
create trigger payment_split_share_never_truncated
  before truncate on erp.payment_split_share
  for each statement
  execute function erp.payment_split_share_is_kept();

alter table erp.payment_request
  add column split_decision_id uuid,
  add constraint payment_request_split_is_its_own foreign key (split_decision_id, payment_request_id)
    references erp.payment_split_decision (decision_id, payment_request_id),
  add column split_kind text generated always as (case when split_decision_id is null then null else 'split_set' end) stored,
  add constraint payment_request_split_is_a_set foreign key (split_decision_id, split_kind)
    references erp.payment_split_decision (decision_id, kind);

-- ---------------------------------------------------------------------------
-- The route
-- ---------------------------------------------------------------------------

create or replace function erp.assert_payment_split_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.payment_split_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.payment_split_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'payment_split_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.payment_request_split() to confirm.';
  end if;
end;
$$;

-- A request split, or cleared with an empty list, by whoever holds write on payment requests,
-- while it waits for approval, against the split read: null where it has none. p_shares is a JSON
-- array of {"cost_centre_id": uuid, "amount_minor": whole number}, in the order shown.
create or replace function erp.set_payment_split(
  p_decision_id          uuid,
  p_payment_request_id   uuid,
  p_shares               jsonb,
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
  r        erp.payment_request;
  v_reason text := nullif(btrim(p_reason), '');
  v_n      integer;
  v_total  numeric := 0;
  v_line   integer := 0;
  s        jsonb;
  v_cc     uuid;
  v_amt    numeric;
  v_status text;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'write', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  perform erp.assert_payment_split_decision_is_new(p_decision_id);

  select x.* into r from erp.payment_request x where x.payment_request_id = p_payment_request_id for update;
  if not found then
    raise exception 'no payment request %', p_payment_request_id
      using errcode = 'no_data_found', constraint = 'payment_request_exists';
  end if;
  if r.split_decision_id is distinct from p_expected_decision_id then
    raise exception 'this payment''s split has changed since it was read: read it again'
      using errcode = 'restrict_violation', constraint = 'payment_split_stale';
  end if;
  if r.state <> 'requested' then
    raise exception 'this payment request is %: only one waiting for approval is split', r.state
      using errcode = 'restrict_violation', constraint = 'payment_split_while_requested';
  end if;
  if p_shares is null or jsonb_typeof(p_shares) <> 'array' then
    raise exception 'a split states its parts, an empty list for none'
      using errcode = 'check_violation', constraint = 'payment_split_parts_are_stated';
  end if;
  if v_reason is not null and length(v_reason) > 500 then
    raise exception 'a reason is at most 500 characters'
      using errcode = 'check_violation', constraint = 'payment_split_reason_is_canonical';
  end if;

  v_n := jsonb_array_length(p_shares);
  if v_n = 0 then
    if r.split_decision_id is null then
      raise exception 'this payment request is not split'
        using errcode = 'restrict_violation', constraint = 'payment_split_nothing_to_clear';
    end if;
    insert into erp.payment_split_decision (decision_id, kind, payment_request_id, reason, actor_id, decided_at)
    values (p_decision_id, 'split_cleared', r.payment_request_id, v_reason, p_actor_id, p_decided_at);
    update erp.payment_request set split_decision_id = null, updated_at = now()
     where payment_request_id = r.payment_request_id;
    return;
  end if;
  if v_n < 2 or v_n > 30 then
    raise exception 'a split has 2 to 30 cost centres'
      using errcode = 'check_violation', constraint = 'payment_split_two_to_thirty';
  end if;

  insert into erp.payment_split_decision (decision_id, kind, payment_request_id, reason, actor_id, decided_at)
  values (p_decision_id, 'split_set', r.payment_request_id, v_reason, p_actor_id, p_decided_at);

  for s in select value from jsonb_array_elements(p_shares) loop
    v_line := v_line + 1;
    if jsonb_typeof(s) <> 'object' or jsonb_typeof(s -> 'cost_centre_id') <> 'string'
       or jsonb_typeof(s -> 'amount_minor') <> 'number' then
      raise exception 'part % names a cost centre and an amount in halalas', v_line
        using errcode = 'check_violation', constraint = 'payment_split_part_is_stated';
    end if;
    begin
      v_cc := (s ->> 'cost_centre_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'part % names a cost centre and an amount in halalas', v_line
        using errcode = 'check_violation', constraint = 'payment_split_part_is_stated';
    end;
    v_amt := (s ->> 'amount_minor')::numeric;
    if v_amt <> trunc(v_amt) or v_amt <= 0 or v_amt > 9007199254740991 then
      raise exception 'part % is a whole number of halalas, more than nothing', v_line
        using errcode = 'check_violation', constraint = 'payment_split_share_more_than_nothing';
    end if;
    select c.status into v_status from erp.cost_centre c where c.cost_centre_id = v_cc;
    if v_status is null then
      raise exception 'no cost centre %', v_cc
        using errcode = 'no_data_found', constraint = 'cost_centre_exists';
    elsif v_status <> 'active' then
      raise exception 'a retired cost centre bears nothing new'
        using errcode = 'restrict_violation', constraint = 'cost_centre_is_active';
    end if;
    if exists (select 1 from erp.payment_split_share x where x.decision_id = p_decision_id and x.cost_centre_id = v_cc) then
      raise exception 'a cost centre is named once in a split'
        using errcode = 'unique_violation', constraint = 'payment_split_share_centre_once';
    end if;
    insert into erp.payment_split_share (decision_id, line_no, cost_centre_id, amount_minor)
    values (p_decision_id, v_line, v_cc, v_amt::bigint);
    v_total := v_total + v_amt;
  end loop;

  if v_total <> r.amount_minor then
    raise exception 'the parts add up to % halalas, and the payment is %', v_total, r.amount_minor
      using errcode = 'check_violation', constraint = 'payment_split_adds_up';
  end if;
  update erp.payment_request set split_decision_id = p_decision_id, updated_at = now()
   where payment_request_id = r.payment_request_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reads
-- ---------------------------------------------------------------------------

-- Where every request's amount falls: its parts where it is split, else its one cost centre.
create or replace function erp.payment_request_slices()
returns table (payment_request_id uuid, cost_centre_id uuid, amount_minor bigint)
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select r.payment_request_id, r.cost_centre_id, r.amount_minor
    from erp.payment_request r where r.split_decision_id is null
  union all
  select r.payment_request_id, s.cost_centre_id, s.amount_minor
    from erp.payment_request r join erp.payment_split_share s on s.decision_id = r.split_decision_id;
$$;

-- A request's split as it stands: its parts, or none; the stamp to set it against.
create or replace function erp.payment_request_split(p_actor_id uuid, p_payment_request_id uuid)
returns table (
  split_decision_id uuid, line_no integer, cost_centre_id uuid, cost_centre_code text, cost_centre_name_en text,
  cost_centre_name_ar text, amount_minor bigint
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  r erp.payment_request;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  select x.* into r from erp.payment_request x where x.payment_request_id = p_payment_request_id;
  if not found then
    raise exception 'no payment request %', p_payment_request_id
      using errcode = 'no_data_found', constraint = 'payment_request_exists';
  end if;
  return query
  select r.split_decision_id, s.line_no, s.cost_centre_id, c.code, c.name_en, c.name_ar, s.amount_minor
    from erp.payment_split_share s
    join erp.cost_centre c on c.cost_centre_id = s.cost_centre_id
   where s.decision_id = r.split_decision_id
   order by s.line_no;
end;
$$;

-- 0220's spent, counting a split request's parts where they fall.
create or replace function erp.budget_spent(p_month date, p_expense_category_id uuid, p_cost_centre_id uuid,
                                            p_except uuid default null)
returns bigint
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select (select coalesce(sum(sl.amount_minor), 0)
            from erp.payment_request r
            join erp.payment_request_slices() sl on sl.payment_request_id = r.payment_request_id
           where r.state in ('approved', 'paid')
             and r.pay_by >= p_month and r.pay_by < (p_month + interval '1 month')::date
             and r.expense_category_id = p_expense_category_id and sl.cost_centre_id = p_cost_centre_id
             and r.payment_request_id is distinct from p_except)
       + (select coalesce(sum(s.amount_minor), 0)
            from erp.petty_cash_spend s
           where s.spent_on >= p_month and s.spent_on < (p_month + interval '1 month')::date
             and s.expense_category_id = p_expense_category_id and s.cost_centre_id = p_cost_centre_id
             and not exists (select 1 from erp.petty_cash_spend_void v where v.spend_id = s.spend_id))::bigint;
$$;

-- 0220's month, listing every cost centre a part of a split request was charged to.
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
  if p_month is null or p_month <> date_trunc('month', p_month)::date then
    raise exception 'a budget''s month is stated by its first day'
      using errcode = 'check_violation', constraint = 'budget_month_is_a_first';
  end if;
  return query
  with keys as (
    select b.expense_category_id as cat, b.cost_centre_id as cc from erp.budget b where b.month = p_month
    union
    select r.expense_category_id, sl.cost_centre_id
      from erp.payment_request r
      join erp.payment_request_slices() sl on sl.payment_request_id = r.payment_request_id
     where r.state in ('approved', 'paid')
       and r.pay_by >= p_month and r.pay_by < (p_month + interval '1 month')::date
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

-- 0059's warning on a request, each part against its own cost centre's budget. Unsplit, as before.
-- Split, the figures are the parts' together: what the budgets hold, what they have spent, and how
-- far over the parts would take them; the budget named only where one part has one.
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
  r      erp.payment_request;
  v_m    date;
  v_ids  uuid[];
  v_app  bigint;
  v_sp   bigint;
  v_over bigint;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  select x.* into r from erp.payment_request x where x.payment_request_id = p_payment_request_id;
  if not found then
    raise exception 'no payment request %', p_payment_request_id
      using errcode = 'no_data_found', constraint = 'payment_request_exists';
  end if;
  v_m := date_trunc('month', r.pay_by)::date;
  select array_agg(b.budget_id) filter (where b.budget_id is not null),
         sum(b.approved_minor),
         sum(erp.budget_spent(v_m, r.expense_category_id, sl.cost_centre_id, r.payment_request_id)),
         sum(case when b.approved_minor is null then null
                  else greatest(0, erp.budget_spent(v_m, r.expense_category_id, sl.cost_centre_id, r.payment_request_id)
                                   + sl.amount_minor - b.approved_minor) end)
    into v_ids, v_app, v_sp, v_over
    from erp.payment_request_slices() sl
    left join erp.budget b on b.month = v_m and b.expense_category_id = r.expense_category_id
                          and b.cost_centre_id = sl.cost_centre_id
   where sl.payment_request_id = r.payment_request_id;
  return query select v_m, case when cardinality(v_ids) = 1 then v_ids[1] end, v_app, v_sp, r.amount_minor, v_over;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and row-level security
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.set_payment_split(uuid, uuid, jsonb, uuid, text, uuid, timestamptz),
  erp.payment_request_split(uuid, uuid)
to erp_app;

do $$
declare
  t text;
begin
  foreach t in array array['payment_split_decision', 'payment_split_share'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;
