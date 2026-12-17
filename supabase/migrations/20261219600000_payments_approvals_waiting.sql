-- 0350 · Payables, gap 48 — what else waits for the CFO, beside the payments dashboard
--
-- Requirements: FIN-009 · CAP-P02 · PRG-014
-- ADR-0306 (approvals waiting addendum) · ADR-0062 · ADR-0067 · ADR-0068
--
-- The payments dashboard (0306) counts the payment requests waiting for approval. The CFO also
-- approves payment changes (0052), monthly budgets (0059), petty cash boxes and their top-ups
-- (0220), and none of those is on it. This read counts them, and the approved boxes holding less
-- than a quarter of their float. It keeps nothing, so nothing can drift.
--
-- Whoever reads payment requests reads it, organisation-wide, as 0306's overview. The petty cash
-- figures are given only to whoever also reads petty cash organisation-wide; to anyone else they
-- are null, never 0, so the console leaves them out rather than showing nought.

create or replace function erp.payments_approvals_waiting(p_actor_id uuid)
returns table (
  changes_waiting integer,
  budgets_waiting integer,
  boxes_waiting integer,
  top_ups_waiting integer,
  top_ups_waiting_minor bigint,
  boxes_low integer
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_petty boolean;
begin
  perform erp.assert_permitted(p_actor_id, 'finance.payment_requests', 'read', null);
  perform erp.assert_payment_request_reads(p_actor_id);
  v_petty := erp.permission_granted(p_actor_id, 'finance.petty_cash', 'read', null);
  return query
  select
    (select count(*) from erp.payment_change c where c.state = 'requested')::integer,
    (select count(*) from erp.budget b where b.proposed_minor is not null)::integer,
    case when v_petty then (select count(*) from erp.petty_cash_box x where x.proposed_keeper_id is not null)::integer end,
    case when v_petty then (select count(*) from erp.petty_cash_top_up t where t.state = 'requested')::integer end,
    case when v_petty then (select coalesce(sum(t.amount_minor), 0) from erp.petty_cash_top_up t
                             where t.state = 'requested')::bigint end,
    -- Low: an active box with a float, holding less than a quarter of it.
    case when v_petty then (select count(*) from erp.petty_cash_box x
                             where x.status = 'active' and x.float_minor is not null
                               and erp.petty_cash_balance(x.box_id) * 4 < x.float_minor)::integer end;
end;
$$;

comment on function erp.payments_approvals_waiting(uuid) is
  'ADR-0306''s approvals waiting addendum: payment changes, budgets, petty cash boxes and top-ups waiting for the CFO, and boxes running low. A read that keeps nothing; petty cash figures are null to whoever does not read petty cash organisation-wide.';

revoke execute on function erp.payments_approvals_waiting(uuid) from public;
grant execute on function erp.payments_approvals_waiting(uuid) to erp_app;
