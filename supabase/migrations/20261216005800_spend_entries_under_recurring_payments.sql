-- 0058 · Payables: no expense category or cost centre is retired under a recurring payment
--
-- Requirements: FIN-009
-- ADR-0066's retirement addendum (proposed) · review of PR #183 (Codex, 2026-12-17)
--
-- 0055's sweep raises a recurring payment's request with the category and cost centre the
-- recurring payment names, as set, without asking whether they are still active (0056). So an
-- entry retired under a live recurring payment went on being named by new spending, which 0056
-- refuses everywhere else. Refusing in the sweep would break the payables reads that run it, and
-- skipping a due payment would lose money owed. So:
--
--   R1. An entry is not retired while an active recurring payment names it
--       (`expense_category_in_recurring_use`, `cost_centre_in_recurring_use`): the accountant
--       changes or retires the recurring payment first.
--   R2. Naming an entry takes its row lock shared, so a payment or a recurring payment set while
--       the entry is being retired waits for the retirement, and is then refused as retired;
--       and a retirement waits for it, then sees the recurring payment it set.

create or replace function erp.assert_spend_is_named(p_expense_category_id uuid, p_cost_centre_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  v_status text;
begin
  select c.status into v_status from erp.expense_category c where c.expense_category_id = p_expense_category_id for share;
  if v_status is null then
    raise exception 'a payment names an expense category'
      using errcode = 'no_data_found', constraint = 'expense_category_exists';
  elsif v_status <> 'active' then
    raise exception 'a retired expense category is named by no new payment'
      using errcode = 'restrict_violation', constraint = 'expense_category_is_active';
  end if;
  v_status := null;
  select c.status into v_status from erp.cost_centre c where c.cost_centre_id = p_cost_centre_id for share;
  if v_status is null then
    raise exception 'a payment names a cost centre'
      using errcode = 'no_data_found', constraint = 'cost_centre_exists';
  elsif v_status <> 'active' then
    raise exception 'a retired cost centre is named by no new payment'
      using errcode = 'restrict_violation', constraint = 'cost_centre_is_active';
  end if;
end;
$$;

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
  -- R1. A recurring payment still raising requests under it would name a retired entry.
  if exists (select 1 from erp.recurring_payment r
              where r.expense_category_id = c.expense_category_id and r.status = 'active') then
    raise exception 'a recurring payment still names this expense category: change or retire it first'
      using errcode = 'restrict_violation', constraint = 'expense_category_in_recurring_use';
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
  -- R1. As a category's.
  if exists (select 1 from erp.recurring_payment r
              where r.cost_centre_id = c.cost_centre_id and r.status = 'active') then
    raise exception 'a recurring payment still names this cost centre: change or retire it first'
      using errcode = 'restrict_violation', constraint = 'cost_centre_in_recurring_use';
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

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.retire_expense_category(uuid, uuid, uuid, text, uuid, timestamptz),
  erp.retire_cost_centre(uuid, uuid, uuid, text, uuid, timestamptz)
to erp_app;
