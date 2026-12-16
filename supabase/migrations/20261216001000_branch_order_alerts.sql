-- 0032 · Branch order alerts — the bell tells each side of a branch order what the other did
--
-- Requirements: INV-008 · SUP-005 · SUP-006 · SUP-007 · IAM-006 · PRG-014
-- ADR-0030 · ADR-0034 (proposed, question 4 and its bell addendum) · invariants I-7, I-8
--
-- Phase 4, module 10, the bell's producers. 0026 kept them out "until the wording is agreed"
-- (ADR-0034 §9); the UAT pack's question D asked who is told, and of what.
--
-- THE OTHER SIDE IS TOLD. An order has two sides (0026): the branch places, changes and
-- receives; the supplier approves, rejects, sends and reverses. Each decision tells the side
-- that did not make it:
--
--   told at the SUPPLIER   order placed, changed, received; cancelled while it waited (only
--                          the branch withdraws a waiting order: its supplier rejects one)
--   told at the BRANCH     order approved, rejected, sent; cancelled once approved (only the
--                          supplier cancels then); a dispatch or a receipt reversed
--
-- So the side is read from the decision's kind, and for a cancellation from the state it
-- ended, which 0026 binds to a side. Someone acting for the organisation is told as the side
-- whose decision they made. The person who made the decision is never told of it.
--
-- WHO, AT THAT SIDE: whoever may open the order there now — 0026's two reads, branch orders
-- and items, capability state and grant alike, as every other kind asks its own (N2). That is
-- the branch's whole staff (B4) at a branch, and at a supplier whoever reads its orders. An
-- organisation-wide reader may read every facility, so is told at every facility, as a stock
-- notification already tells them.
--
-- WHAT A ROW HOLDS: the decision's id, as a stock notification holds its stock decision's, and
-- the order's id. No number, no code, no note: the number and the two sides' codes are read
-- when the bell is read, and the note may name a person (ADR-0030's header).
--
-- THE PRODUCER IS A TRIGGER ON THE DECISION LOG, an ordinary AFTER INSERT row trigger with no
-- WHEN: one decision is one row, written once, so it fires once per decision, in the route's
-- own transaction, and a refused route tells nobody. Not a constraint trigger: SET CONSTRAINTS
-- needs no privilege, and 0021 found one deferred or hurried told the wrong thing.
--
-- The capability is the bell's (0021) and branch orders' (0026): nothing new to switch on.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- The bell — 0021's notification, nine more kinds, about a branch order decision
-- ---------------------------------------------------------------------------

-- Additive (I-10): a column for the new source log, as 0021 says each later module adds.
alter table erp.notification add column branch_order_decision_id uuid
  constraint notification_branch_order_decision_exists
  references erp.branch_order_decision (decision_id) on delete no action;

alter table erp.notification drop constraint notification_kind_is_known;
alter table erp.notification add constraint notification_kind_is_known
  check (kind in ('stock_below_zero', 'stock_low', 'lot_due', 'lot_expired',
                  'branch_order_placed', 'branch_order_changed', 'branch_order_approved',
                  'branch_order_rejected', 'branch_order_cancelled', 'branch_order_dispatched',
                  'branch_order_dispatch_reversed', 'branch_order_received', 'branch_order_receipt_reversed'));
alter table erp.notification drop constraint notification_names_its_source;
alter table erp.notification add constraint notification_names_its_source
  check ((kind in ('stock_below_zero', 'stock_low')) = (stock_decision_id is not null)
     and (kind in ('lot_due', 'lot_expired')) = (lot_alert_id is not null)
     and (kind like 'branch\_order\_%') = (branch_order_decision_id is not null));
-- One per person per decision: 0021's key holds for a stock decision, and a null one is distinct.
alter table erp.notification add constraint notification_once_per_person_per_branch_order_decision
  unique (recipient_id, branch_order_decision_id);
create index notification_by_branch_order_decision on erp.notification (branch_order_decision_id)
  where branch_order_decision_id is not null;

-- 0030's guard, with the new column among what never changes. Otherwise as 0021 wrote it.
create or replace function erp.notification_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'notifications are never truncated: past 90 days they are deleted, one by one'
      using errcode = 'restrict_violation';
  elsif tg_op = 'UPDATE' then
    if old.read_at is not null or new.read_at is null
       or (new.notification_id, new.seq, new.kind, new.recipient_id, new.facility_id, new.stock_decision_id,
           new.lot_alert_id, new.branch_order_decision_id, new.data, new.created_at)
          is distinct from
          (old.notification_id, old.seq, old.kind, old.recipient_id, old.facility_id, old.stock_decision_id,
           old.lot_alert_id, old.branch_order_decision_id, old.data, old.created_at) then
      raise exception 'a notification changes once, from unread to read, and in nothing else'
        using errcode = 'restrict_violation', constraint = 'notification_is_read_once';
    end if;
    return new;
  else
    if old.created_at > now() - interval '90 days' then
      raise exception 'a notification is kept 90 days (ADR-0030, N3)'
        using errcode = 'restrict_violation', constraint = 'notification_is_kept_90_days';
    end if;
    return old;
  end if;
end;
$$;

-- 0030's rule, with the branch order kinds: a branch order notification opens the order, which
-- 0026's reads ask on branch orders and items at the facility; capability state and grant
-- alike. Otherwise as 0030 wrote it.
create or replace function erp.notification_is_open_to(p_person_id uuid, p_kind text, p_facility_id uuid)
returns boolean
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select case
    when p_kind = 'stock_below_zero' then
          erp.capability_state_for('inventory.stock', p_facility_id) <> 'hidden'
      and erp.capability_state_for('inventory.items', p_facility_id) <> 'hidden'
      and erp.permission_granted(p_person_id, 'inventory.stock', 'read', p_facility_id)
      and erp.permission_granted(p_person_id, 'inventory.items', 'read', p_facility_id)
    when p_kind = 'stock_low' then
          erp.capability_state_for('inventory.stock_alerts', p_facility_id) <> 'hidden'
      and erp.capability_state_for('inventory.stock', p_facility_id) <> 'hidden'
      and erp.capability_state_for('inventory.items', p_facility_id) <> 'hidden'
      and erp.permission_granted(p_person_id, 'inventory.stock_alerts', 'read', p_facility_id)
      and erp.permission_granted(p_person_id, 'inventory.stock', 'read', p_facility_id)
      and erp.permission_granted(p_person_id, 'inventory.items', 'read', p_facility_id)
    when p_kind in ('lot_due', 'lot_expired') then
          erp.capability_state_for('inventory.stock', p_facility_id) <> 'hidden'
      and erp.capability_state_for('inventory.items', p_facility_id) <> 'hidden'
      and erp.permission_granted(p_person_id, 'inventory.stock', 'read', p_facility_id)
      and erp.permission_granted(p_person_id, 'inventory.items', 'read', p_facility_id)
    when p_kind in ('branch_order_placed', 'branch_order_changed', 'branch_order_approved',
                    'branch_order_rejected', 'branch_order_cancelled', 'branch_order_dispatched',
                    'branch_order_dispatch_reversed', 'branch_order_received', 'branch_order_receipt_reversed') then
          erp.capability_state_for('ordering.branch_orders', p_facility_id) <> 'hidden'
      and erp.capability_state_for('inventory.items', p_facility_id) <> 'hidden'
      and erp.permission_granted(p_person_id, 'ordering.branch_orders', 'read', p_facility_id)
      and erp.permission_granted(p_person_id, 'inventory.items', 'read', p_facility_id)
    else false
  end;
$$;

-- ---------------------------------------------------------------------------
-- Which side is told (question 4)
-- ---------------------------------------------------------------------------

-- The facility a decision is told at: the side that did not make it. A cancellation is the
-- branch's while the order waited and the supplier's once it was approved (0026's
-- erp.cancel_branch_order()), so it is read from the state the order was in: the decision
-- before it in the log. Granted to nobody; the producer and db-check's rule call it.
create or replace function erp.branch_order_told_at(p_decision erp.branch_order_decision)
returns uuid
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select case
    when p_decision.kind in ('order_placed', 'order_changed', 'order_received') then p_decision.supplier_id
    when p_decision.kind = 'order_cancelled' then
      case (select d.state from erp.branch_order_decision d
             where d.branch_order_id = p_decision.branch_order_id and d.seq < p_decision.seq
             order by d.seq desc limit 1)
        when 'pending' then p_decision.supplier_id
        else p_decision.branch_id
      end
    else p_decision.branch_id
  end
$$;

-- The notification's kind for a decision's: order_placed is branch_order_placed, and
-- dispatch_reversed is branch_order_dispatch_reversed.
create or replace function erp.branch_order_notification_kind(p_decision_kind text)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select case when p_decision_kind like 'order\_%' then 'branch_' || p_decision_kind
              else 'branch_order_' || p_decision_kind end
$$;

-- ---------------------------------------------------------------------------
-- The producer — granted to nobody; the decision log's insert fires it
-- ---------------------------------------------------------------------------

create or replace function erp.notify_branch_order_decision()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_kind text := erp.branch_order_notification_kind(new.kind);
  v_at   uuid := erp.branch_order_told_at(new);
begin
  insert into erp.notification (kind, recipient_id, facility_id, branch_order_decision_id, data)
  select v_kind, p.person_id, v_at, new.decision_id,
         jsonb_build_object('branch_order_id', new.branch_order_id)
    from erp.person p
   where p.status = 'active'
     and p.person_id <> new.actor_id
     and erp.notification_is_open_to(p.person_id, v_kind, v_at)
  on conflict on constraint notification_once_per_person_per_branch_order_decision do nothing;
  return null;
end;
$$;

create trigger branch_order_decision_is_notified
  after insert on erp.branch_order_decision
  for each row
  execute function erp.notify_branch_order_decision();

-- ---------------------------------------------------------------------------
-- The bell's page — 0030's, naming a branch order notification's order
-- ---------------------------------------------------------------------------

-- A new column changes what the function returns, which CREATE OR REPLACE cannot do: it is
-- dropped and made again, and its one grant given again below. `branch_order` is null on every
-- other kind; on a branch order kind it is the order's id and number and its two sides' codes,
-- read now. Otherwise as 0030 wrote it, sweeping first.
drop function erp.list_notifications(uuid, uuid, bigint, integer);

create function erp.list_notifications(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_before_seq  bigint  default null,
  p_limit       integer default 30
)
returns table (
  notification_id uuid, seq bigint, kind text, facility_id uuid, facility_code text, stock_decision_id uuid,
  created_at timestamptz, read_at timestamptz, items jsonb, branch_order jsonb
)
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'platform.notifications', 'read', p_facility_id);
  if p_limit is null or p_limit not between 1 and 100 then
    raise exception 'a page holds 1 to 100 notifications'
      using errcode = 'invalid_parameter_value', constraint = 'notification_page_size';
  end if;
  perform erp.sweep_lot_alerts();

  return query
  select n.notification_id, n.seq, n.kind, n.facility_id, f.code::text, n.stock_decision_id, n.created_at, n.read_at,
         coalesce((
           select jsonb_agg(jsonb_build_object(
                    'item_id', i.item_id, 'code', i.code, 'name_en', i.name_en, 'name_ar', i.name_ar,
                    'base_unit_key', i.base_unit_key, 'on_hand', x.value ->> 'on_hand')
                    || case when x.value ? 'minimum' then jsonb_build_object('minimum', x.value ->> 'minimum')
                            else '{}'::jsonb end
                    || case when x.value ? 'lot_id' then jsonb_build_object(
                              'lot_id', x.value ->> 'lot_id',
                              'lot_code', (select l.code from erp.stock_lot l where l.lot_id = (x.value ->> 'lot_id')::uuid),
                              'expires_on', x.value ->> 'expires_on')
                            else '{}'::jsonb end
                  order by x.ordinality)
             from jsonb_array_elements(n.data -> 'items') with ordinality as x(value, ordinality)
             join erp.item i on i.item_id = (x.value ->> 'item_id')::uuid), '[]'::jsonb),
         (select jsonb_build_object(
                   'branch_order_id', o.branch_order_id, 'number', o.number,
                   'branch_id', o.branch_id, 'branch_code', b.code,
                   'supplier_id', o.supplier_id, 'supplier_code', s.code)
            from erp.branch_order o
            join erp.facility b on b.facility_id = o.branch_id
            join erp.facility s on s.facility_id = o.supplier_id
           where n.branch_order_decision_id is not null
             and o.branch_order_id = (n.data ->> 'branch_order_id')::uuid)
    from erp.notification n
    join erp.facility f on f.facility_id = n.facility_id
   where n.recipient_id = p_actor_id
     and n.created_at > now() - interval '90 days'
     and (p_before_seq is null or n.seq < p_before_seq)
     and erp.notification_is_open_to(p_actor_id, n.kind, n.facility_id)
   order by n.seq desc
   limit p_limit;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

-- The page is 0021's route, made again: its grant, as 0021 gave it. Not the producer, the
-- side or the kind.
grant execute on function erp.list_notifications(uuid, uuid, bigint, integer) to erp_app;
