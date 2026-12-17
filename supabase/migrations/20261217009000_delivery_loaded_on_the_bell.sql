-- 0190 · An order loaded on the bell — the branch is told when a driver marks its order loaded
--
-- Requirements: SUP-007 · IAM-006 · PRG-014
-- ADR-0090 (proposed) · ADR-0034's bell addendum · ADR-0030 · ADR-0102
--
-- The owner's answer W6 (2026-12-17): when a driver marks a branch order loaded (0080's
-- erp.mark_delivery), whoever may open that order at its branch is told, never the driver who
-- marked it. Nothing is told on delivered: the branch is there, and records the receipt itself
-- (W3). An assignment, an unassignment and a load taken back (0081, W5) tell nobody.
--
--   delivery_loaded   the branch side of the order, at the branch, when it is loaded
--
-- REFERENCES ONLY (ADR-0030, SUP-007): a row holds the delivery decision and the order's id, and
-- names the branch as its facility, as a branch order line does; the order's number and its two
-- sides' codes are read when the bell is read, through the page's `branch_order` column, so the
-- console opens it as it opens any branch order line. No driver's name, and no position, is kept.
-- It is shown by 0032's rule for an order's lines: ordering.branch_orders and inventory.items read
-- at the branch, neither hidden there. Its topic is branch_orders: a branch that turned its
-- orders off is not told of a load either.
--
-- This migration sorts after every migration replacing erp.list_notifications(): 0096 (the
-- calendar) and 0150 (recurring payments, whose outer joins it keeps). It recreates 0150's page,
-- the same in all but the branch order column, which now also names a delivery line's order.
--
-- A LATER MIGRATION REPLACING THE CHECKS OR THE PAGE KEEPS delivery_loaded AND ITS COLUMN.
--
-- The seed gives no order to a driver (0098_drivers.sql), so it tells nobody.

-- ---------------------------------------------------------------------------
-- The notification: what it may now be about
-- ---------------------------------------------------------------------------

alter table erp.notification
  add column delivery_decision_id uuid constraint notification_delivery_decision_exists
    references erp.delivery_decision (decision_id) on delete no action;

-- 0096's kinds, and delivery_loaded. It names its branch, so notification_names_its_facility
-- (0096's) holds it as it stands.
alter table erp.notification drop constraint notification_kind_is_known;
alter table erp.notification add constraint notification_kind_is_known
  check (kind in ('stock_below_zero', 'stock_low', 'lot_due', 'lot_expired',
                  'branch_order_placed', 'branch_order_changed', 'branch_order_approved',
                  'branch_order_rejected', 'branch_order_cancelled', 'branch_order_dispatched',
                  'branch_order_dispatch_reversed', 'branch_order_received', 'branch_order_receipt_reversed',
                  'message_received',
                  'request_given', 'request_handed_on', 'request_due_changed', 'request_done',
                  'request_reopened', 'request_cancelled',
                  'purchase_order_waiting', 'purchase_order_approved', 'purchase_order_rejected',
                  'supplier_invoice_waiting', 'supplier_invoice_approved', 'supplier_invoice_rejected',
                  'payment_request_waiting', 'payment_request_approved', 'payment_request_rejected',
                  'payment_change_waiting', 'payment_change_approved', 'payment_change_rejected',
                  'calendar_invited', 'calendar_changed', 'calendar_cancelled', 'calendar_answered',
                  'delivery_loaded'));

alter table erp.notification drop constraint notification_names_its_source;
alter table erp.notification add constraint notification_names_its_source
  check ((kind in ('stock_below_zero', 'stock_low')) = (stock_decision_id is not null)
     and (kind in ('lot_due', 'lot_expired')) = (lot_alert_id is not null)
     and (kind like 'branch\_order\_%') = (branch_order_decision_id is not null)
     and (kind = 'message_received') = (conversation_id is not null)
     and (kind like 'request\_%') = (request_decision_id is not null)
     and (kind like 'purchase\_order\_%') = (purchase_order_decision_id is not null)
     and (kind like 'supplier\_invoice\_%') = (supplier_invoice_decision_id is not null)
     and (kind like 'payment\_request\_%') = (payment_request_decision_id is not null)
     and (kind like 'payment\_change\_%') = (payment_change_decision_id is not null)
     and (kind like 'calendar\_%') = (calendar_decision_id is not null)
     and (kind = 'delivery_loaded') = (delivery_decision_id is not null));

-- One per person per decision.
alter table erp.notification
  add constraint notification_once_per_person_per_delivery_decision unique (recipient_id, delivery_decision_id);
create index notification_by_delivery_decision on erp.notification (delivery_decision_id)
  where delivery_decision_id is not null;

-- 0096's guard, with the new column among what never changes.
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
           new.lot_alert_id, new.branch_order_decision_id, new.conversation_id, new.request_decision_id,
           new.purchase_order_decision_id, new.supplier_invoice_decision_id, new.payment_request_decision_id,
           new.payment_change_decision_id, new.calendar_decision_id, new.delivery_decision_id, new.data, new.created_at)
          is distinct from
          (old.notification_id, old.seq, old.kind, old.recipient_id, old.facility_id, old.stock_decision_id,
           old.lot_alert_id, old.branch_order_decision_id, old.conversation_id, old.request_decision_id,
           old.purchase_order_decision_id, old.supplier_invoice_decision_id, old.payment_request_decision_id,
           old.payment_change_decision_id, old.calendar_decision_id, old.delivery_decision_id, old.data, old.created_at) then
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

-- ---------------------------------------------------------------------------
-- Who may be told: 0032's rule for an order's lines, delivery_loaded among them
-- ---------------------------------------------------------------------------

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
                    'branch_order_dispatch_reversed', 'branch_order_received', 'branch_order_receipt_reversed',
                    'delivery_loaded') then
          erp.capability_state_for('ordering.branch_orders', p_facility_id) <> 'hidden'
      and erp.capability_state_for('inventory.items', p_facility_id) <> 'hidden'
      and erp.permission_granted(p_person_id, 'ordering.branch_orders', 'read', p_facility_id)
      and erp.permission_granted(p_person_id, 'inventory.items', 'read', p_facility_id)
    else false
  end;
$$;

-- 0096's topics, unchanged; a load is among the branch's orders.
create or replace function erp.notification_topic(p_kind text)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select case
    when p_kind in ('stock_below_zero', 'stock_low') then 'stock'
    when p_kind in ('lot_due', 'lot_expired') then 'lots'
    when p_kind like 'branch\_order\_%' or p_kind = 'delivery_loaded' then 'branch_orders'
    when p_kind = 'message_received' then 'messages'
    when p_kind like 'request\_%' then 'requests'
    when p_kind like 'purchase\_order\_%' or p_kind like 'supplier\_invoice\_%'
      or p_kind like 'payment\_request\_%' or p_kind like 'payment\_change\_%' then 'approvals'
    when p_kind like 'calendar\_%' then 'calendar'
  end;
$$;

-- ---------------------------------------------------------------------------
-- The producer — granted to nobody; the delivery log's insert fires it
-- ---------------------------------------------------------------------------

-- Only a load tells anyone. The order's branch is told, everyone active who may open its orders
-- there, never the driver who marked it (whose own phone already says so).
create or replace function erp.notify_delivery_decision()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if new.kind = 'delivery_loaded' then
    insert into erp.notification (kind, recipient_id, facility_id, delivery_decision_id, data)
    select 'delivery_loaded', p.person_id, new.branch_id, new.decision_id,
           jsonb_build_object('branch_order_id', new.branch_order_id)
      from erp.person p
     where p.status = 'active'
       and p.person_id <> new.actor_id
       and erp.notification_is_open_to(p.person_id, 'delivery_loaded', new.branch_id)
    on conflict on constraint notification_once_per_person_per_delivery_decision do nothing;
  end if;
  return null;
end;
$$;

-- A plain row trigger after insert, no WHEN, as every producer (db:check holds it).
create trigger delivery_decision_is_notified
  after insert on erp.delivery_decision
  for each row
  execute function erp.notify_delivery_decision();

-- ---------------------------------------------------------------------------
-- The bell's page — 0150's, naming a delivery line's order in `branch_order`
-- ---------------------------------------------------------------------------

drop function erp.list_notifications(uuid, uuid, bigint, integer);

create function erp.list_notifications(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_before_seq  bigint  default null,
  p_limit       integer default 30
)
returns table (
  notification_id uuid, seq bigint, kind text, facility_id uuid, facility_code text, stock_decision_id uuid,
  created_at timestamptz, read_at timestamptz, items jsonb, branch_order jsonb, conversation jsonb, request jsonb,
  approval jsonb, calendar jsonb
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
           where (n.branch_order_decision_id is not null or n.delivery_decision_id is not null)
             and o.branch_order_id = (n.data ->> 'branch_order_id')::uuid),
         (select jsonb_build_object('conversation_id', c.conversation_id, 'subject', c.subject)
            from erp.conversation c
           where c.conversation_id = n.conversation_id),
         (select jsonb_build_object('request_id', r.request_id, 'title', r.title)
            from erp.request_decision d
            join erp.request r on r.request_id = d.request_id
           where d.decision_id = n.request_decision_id),
         coalesce(
           (select jsonb_build_object('record', 'purchase_order', 'id', o.purchase_order_id, 'number', o.number)
              from erp.purchase_order_decision d
              join erp.purchase_order o on o.purchase_order_id = d.purchase_order_id
             where d.decision_id = n.purchase_order_decision_id),
           (select jsonb_build_object('record', 'supplier_invoice', 'id', i.supplier_invoice_id, 'number', i.number)
              from erp.supplier_invoice_decision d
              join erp.supplier_invoice i on i.supplier_invoice_id = d.supplier_invoice_id
             where d.decision_id = n.supplier_invoice_decision_id),
           (select jsonb_build_object('record', 'payment_request', 'id', r.payment_request_id,
                                      'number', coalesce(i.number, rp.title))
              from erp.payment_request_decision d
              join erp.payment_request r on r.payment_request_id = d.payment_request_id
              left join erp.supplier_invoice i on i.supplier_invoice_id = r.supplier_invoice_id
              left join erp.recurring_payment rp on rp.recurring_payment_id = r.recurring_payment_id
             where d.decision_id = n.payment_request_decision_id),
           (select jsonb_build_object('record', 'payment_change', 'id', c.payment_change_id,
                                      'number', coalesce(i.number, rp.title))
              from erp.payment_change_decision d
              join erp.payment_change c on c.payment_change_id = d.payment_change_id
              left join erp.payment_request r on r.payment_request_id = c.payment_request_id
              left join erp.supplier_invoice i on i.supplier_invoice_id = coalesce(c.supplier_invoice_id, r.supplier_invoice_id)
              left join erp.recurring_payment rp on rp.recurring_payment_id = r.recurring_payment_id
             where d.decision_id = n.payment_change_decision_id)),
         (select jsonb_build_object('entry_id', e.entry_id, 'title', e.title, 'all_day', e.all_day,
                                    'starts_at', e.starts_at, 'first_day', e.first_day, 'answer', d.answer)
            from erp.calendar_decision d
            join erp.calendar_entry e on e.entry_id = d.entry_id
           where d.decision_id = n.calendar_decision_id)
    from erp.notification n
    left join erp.facility f on f.facility_id = n.facility_id
   where n.recipient_id = p_actor_id
     and n.created_at > now() - interval '90 days'
     and (p_before_seq is null or n.seq < p_before_seq)
     and erp.notification_is_shown_to(p_actor_id, p_facility_id, n)
   order by n.seq desc
   limit p_limit;
end;
$$;

revoke execute on function erp.list_notifications(uuid, uuid, bigint, integer) from public;
grant execute on function erp.list_notifications(uuid, uuid, bigint, integer) to erp_app;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;
