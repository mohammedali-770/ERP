-- 0331 · The books, step 14 — the profit plan: a budget for each income, cost and expense account
--
-- Requirements: FIN-001 · FIN-004 · FIN-009 · CAP-P02 · PRG-014
-- ADR-0332 (proposed) · ADR-0313 · ADR-0314 · ADR-0331 · the Spicy Meal merge plan, Phase F · owner answer Q4
--
-- The Spicy Meal ERP's budgets (`glreports.js` budgets() and setBudgets()): for a year, a figure
-- for each month of each income, cost and expense account, for the whole company or for one
-- branch, set by its CFO and read beside what the books hold for the same months.
--
-- These are neither 0059's budgets (per expense category and cost centre, counting payment
-- requests) nor 0309's purchase budgets (per area, counting goods bought). These are the books'
-- own: the profit and loss a year is planned to make, account by account.
--
-- HOW IT IS KEPT
--   erp.gl_budget_decision  one row per account, year and place (a branch, or null for the company)
--                           each time its twelve months are set, against the last decision read
--                           for them. The latest is in force; a month with null has no figure.
--                           Twelve nulls clear it. Nothing else is stored.
--
-- WHAT COUNTS (read when asked, never kept)
--   Each month's lines on the account in the books, income turned round so it reads as more than
--   nothing; for a branch, only the lines naming it, as his.
--
-- WHO
--   Setting asks approve on finance.ledger, which only the CFO and the administrator hold, as his
--   system lets only its CFO. Reading asks read on finance.ledger.

create table erp.gl_budget_decision (
  decision_id          uuid        primary key,
  seq                  bigint      generated always as identity constraint gl_budget_decision_seq_key unique,
  year                 integer     not null constraint gl_budget_year_is_bounded check (year between 2000 and 2100),
  -- null: the whole company.
  branch_id            uuid        constraint gl_budget_branch_exists references erp.facility (facility_id),
  gl_account_id        uuid        not null constraint gl_budget_account_exists references erp.gl_account (gl_account_id),
  -- January to December, halalas; null where a month has no figure.
  months               bigint[]    not null constraint gl_budget_months_shape
                                     check (cardinality(months) = 12 and array_lower(months, 1) = 1
                                            and 0 <= all (array_remove(months, null))
                                            and 1000000000000000 >= all (array_remove(months, null))),
  expected_decision_id uuid,
  reason               text        constraint gl_budget_reason_is_canonical
                                     check (reason is null or (reason = btrim(reason) and length(reason) between 1 and 500)),
  actor_id             uuid        not null constraint gl_budget_actor_is_a_person
                                     references erp.person (person_id) on delete no action,
  decided_at           timestamptz not null,
  recorded_at          timestamptz not null default now()
);

create index gl_budget_decision_by_account on erp.gl_budget_decision (year, gl_account_id, branch_id, seq);

comment on table erp.gl_budget_decision is
  'ADR-0332. A year''s twelve monthly figures for one income, cost or expense account, for the company or one branch, set against the last decision read. The latest is in force. Written once.';

create trigger gl_budget_decision_is_append_only
  before update or delete or truncate on erp.gl_budget_decision
  for each statement execute function erp.gl_account_log_is_append_only();

alter table erp.gl_budget_decision enable row level security;
alter table erp.gl_budget_decision force row level security;

-- The decision in force for one account, year and place, if any.
create or replace function erp.gl_budget_now(p_year integer, p_branch_id uuid, p_gl_account_id uuid)
returns erp.gl_budget_decision
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select d.* from erp.gl_budget_decision d
   where d.year = p_year and d.gl_account_id = p_gl_account_id and d.branch_id is not distinct from p_branch_id
   order by d.seq desc limit 1;
$$;

create or replace function erp.assert_gl_budget_place(p_year integer, p_branch_id uuid)
returns void
language plpgsql
stable
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_year is null or p_year not between 2000 and 2100 then
    raise exception 'a budget is for a year from 2000 to 2100'
      using errcode = 'check_violation', constraint = 'gl_budget_year_is_bounded';
  end if;
  if p_branch_id is not null and not exists (
       select 1 from erp.facility f where f.facility_id = p_branch_id and f.facility_type = 'branch') then
    raise exception 'a budget is the company''s or a branch''s'
      using errcode = 'check_violation', constraint = 'gl_budget_branch_is_a_branch';
  end if;
end;
$$;

-- Sets an account's twelve months for a year and place, against the decision read; twelve nulls clear it.
create or replace function erp.set_gl_budget(
  p_decision_id uuid, p_year integer, p_branch_id uuid, p_gl_account_id uuid, p_months jsonb,
  p_expected_decision_id uuid, p_reason text, p_actor_id uuid, p_decided_at timestamptz)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_now    erp.gl_budget_decision;
  v_months bigint[];
  v       jsonb;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'approve', null);
  if p_decision_id is null then
    raise exception 'a decision needs its id' using errcode = 'not_null_violation', constraint = 'gl_budget_decision_pkey';
  end if;
  perform erp.assert_gl_budget_place(p_year, p_branch_id);
  if not exists (select 1 from erp.gl_account a where a.gl_account_id = p_gl_account_id
                  and a.account_type in ('income', 'cost', 'expense')) then
    raise exception 'a budget is set on an income, cost or expense account'
      using errcode = 'check_violation', constraint = 'gl_budget_account_is_pl';
  end if;
  if p_months is null or jsonb_typeof(p_months) <> 'array' or jsonb_array_length(p_months) <> 12 then
    raise exception 'a budget states twelve months' using errcode = 'check_violation', constraint = 'gl_budget_months_shape';
  end if;
  v_months := array[]::bigint[];
  for v in select e from jsonb_array_elements(p_months) e loop
    if jsonb_typeof(v) = 'null' then
      v_months := v_months || null::bigint;
    elsif jsonb_typeof(v) = 'number' and (v #>> '{}') ~ '^[0-9]{1,16}$' and (v #>> '{}')::numeric <= 1000000000000000 then
      v_months := v_months || (v #>> '{}')::bigint;
    else
      raise exception 'a month''s figure is a whole number of halalas, nothing or more, or null'
        using errcode = 'check_violation', constraint = 'gl_budget_months_shape';
    end if;
  end loop;
  if p_reason is not null and (btrim(p_reason) = '' or length(btrim(p_reason)) > 500) then
    raise exception 'a reason is 1 to 500 characters' using errcode = 'check_violation', constraint = 'gl_budget_reason_is_canonical';
  end if;
  -- One account, year and place: every setting waits for the one before it.
  perform pg_advisory_xact_lock(hashtextextended(
    'erp.gl_budget:' || p_year || ':' || p_gl_account_id::text || ':' || coalesce(p_branch_id::text, 'company'), 0));
  if exists (select 1 from erp.gl_budget_decision d where d.decision_id = p_decision_id) then
    raise exception 'this budget was already set' using errcode = 'unique_violation', constraint = 'gl_budget_decision_pkey',
      hint = 'A retry of a call that already succeeded. Read erp.gl_budgets() to confirm.';
  end if;
  v_now := erp.gl_budget_now(p_year, p_branch_id, p_gl_account_id);
  if v_now.decision_id is distinct from p_expected_decision_id then
    raise exception 'the budget changed since it was read' using errcode = 'restrict_violation', constraint = 'gl_budget_stale';
  end if;
  if coalesce(v_now.months, array_fill(null::bigint, array[12])) is not distinct from v_months then
    raise exception 'the budget is already that' using errcode = 'restrict_violation', constraint = 'gl_budget_unchanged';
  end if;
  insert into erp.gl_budget_decision (decision_id, year, branch_id, gl_account_id, months, expected_decision_id, reason, actor_id, decided_at)
  values (p_decision_id, p_year, p_branch_id, p_gl_account_id, v_months, p_expected_decision_id, btrim(p_reason), p_actor_id, p_decided_at);
end;
$$;

comment on function erp.set_gl_budget(uuid, integer, uuid, uuid, jsonb, uuid, text, uuid, timestamptz) is
  'Sets an income, cost or expense account''s twelve months for a year, for the company or a branch, the Spicy Meal ERP''s setBudgets() (ADR-0332). Approve on finance.ledger.';

-- A year's plan for the company or a branch, each account's budget beside the books' actual.
create or replace function erp.gl_budgets(p_actor_id uuid, p_year integer, p_branch_id uuid)
returns table (
  gl_account_id uuid, code text, account_type text, statement_group text, name_en text, name_ar text, active boolean,
  -- The stamp to set against: null where no decision was ever made.
  decision_id uuid,
  -- Twelve JSON numbers or nulls, January first.
  budget jsonb,
  -- Twelve JSON numbers: the books' movement in each month, income turned round.
  actual jsonb
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_from date;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  perform erp.assert_gl_budget_place(p_year, p_branch_id);
  perform erp.book_books();
  v_from := make_date(p_year, 1, 1);
  return query
  with moved as (
    select l.gl_account_id, extract(month from e.entry_date)::integer as m, sum(l.amount_minor) as s
      from erp.gl_line_ledger l join erp.gl_entry_ledger e on e.entry_id = l.entry_id
     where e.entry_date >= v_from and e.entry_date < make_date(p_year + 1, 1, 1)
       and (p_branch_id is null or l.branch_id = p_branch_id)
     group by 1, 2
  ), rows as (
    select a.*, p.decision_id as stamp, p.months,
           (select jsonb_agg(coalesce(case when a.account_type = 'income' then -m.s else m.s end, 0) order by g.m)
              from generate_series(1, 12) g(m) left join moved m on m.gl_account_id = a.gl_account_id and m.m = g.m) as act
      from erp.gl_account a
      join lateral (select (erp.gl_budget_now(p_year, p_branch_id, a.gl_account_id)).*) p on true
     where a.account_type in ('income', 'cost', 'expense')
  )
  select r.gl_account_id, r.code, r.account_type, r.statement_group, r.name_en, r.name_ar, r.active, r.stamp,
         coalesce(to_jsonb(r.months), jsonb_build_array(null, null, null, null, null, null, null, null, null, null, null, null)),
         r.act
    from rows r
   where r.active or r.stamp is not null or exists (select 1 from moved m where m.gl_account_id = r.gl_account_id)
   order by r.code;
end;
$$;

comment on function erp.gl_budgets(uuid, integer, uuid) is
  'A year''s profit plan for the company or a branch, the Spicy Meal ERP''s budgets() (ADR-0332): each income, cost and expense account''s twelve figures beside what the books hold. Read on finance.ledger.';

revoke execute on all functions in schema erp from public;
grant execute on function erp.set_gl_budget(uuid, integer, uuid, uuid, jsonb, uuid, text, uuid, timestamptz) to erp_app;
grant execute on function erp.gl_budgets(uuid, integer, uuid) to erp_app;
