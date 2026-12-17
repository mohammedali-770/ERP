-- 0096 · The calendar on the bell — invitations, changes, cancellations and answers
--
-- Requirements: SUP-007 · IAM-006 · PRG-014
-- ADR-0104 (proposed) · ADR-0102 · ADR-0030
--
-- The feature-gap plan's Wave 7, step 4, on the bell. An entry's decisions tell the other side,
-- never whoever made them (as a request's do, ADR-0102):
--
--   calendar_invited    each person invited, when the entry is made or when they are invited
--   calendar_changed    everyone invited, when its owner changes its words or time
--   calendar_cancelled  everyone invited, when its owner cancels it
--   calendar_answered   its owner, when someone invited accepts or declines
--
-- A team an entry is shared with is not told: its members find it on their calendars, and a team
-- of thirty told of every entry would turn the topic off (ADR-0104, C2 as recommended). Someone
-- taken off is not told either: they can no longer open the entry, so the line would show nothing.
--
-- REFERENCES ONLY (ADR-0030, SUP-007): a row holds the decision it is about and no facility, as a
-- request's; the entry's title and time are read when the bell is read, and the line is shown only
-- while the person may still read the entry and holds people.calendar read where the bell is read.
--
-- A new topic, `calendar`, which each person may turn off as any other (ADR-0102 §4).
--
-- The seed's entry tells nobody, as every module's seed (0093_calendar.sql holds the producer off).

-- ---------------------------------------------------------------------------
-- The notification: what it may now be about
-- ---------------------------------------------------------------------------

alter table erp.notification
  add column calendar_decision_id uuid constraint notification_calendar_decision_exists
    references erp.calendar_decision (decision_id) on delete no action;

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
                  'calendar_invited', 'calendar_changed', 'calendar_cancelled', 'calendar_answered'));

-- The calendar is a person's own: its kinds name no facility, as a message's and a request's.
alter table erp.notification drop constraint notification_names_its_facility;
alter table erp.notification add constraint notification_names_its_facility
  check ((kind = 'message_received' or kind like 'request\_%' or kind like 'calendar\_%'
          or kind like 'supplier\_invoice\_%' or kind like 'payment\_request\_%' or kind like 'payment\_change\_%')
         = (facility_id is null));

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
     and (kind like 'calendar\_%') = (calendar_decision_id is not null));

-- One per person per decision.
alter table erp.notification
  add constraint notification_once_per_person_per_calendar_decision unique (recipient_id, calendar_decision_id);
create index notification_by_calendar_decision on erp.notification (calendar_decision_id)
  where calendar_decision_id is not null;

-- 0094's guard, with the new column among what never changes.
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
           new.payment_change_decision_id, new.calendar_decision_id, new.data, new.created_at)
          is distinct from
          (old.notification_id, old.seq, old.kind, old.recipient_id, old.facility_id, old.stock_decision_id,
           old.lot_alert_id, old.branch_order_decision_id, old.conversation_id, old.request_decision_id,
           old.purchase_order_decision_id, old.supplier_invoice_decision_id, old.payment_request_decision_id,
           old.payment_change_decision_id, old.calendar_decision_id, old.data, old.created_at) then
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
-- The producer
-- ---------------------------------------------------------------------------

create or replace function erp.notify_calendar_decision()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_owner uuid;
begin
  if new.kind in ('made', 'invited') then
    insert into erp.notification (kind, recipient_id, facility_id, calendar_decision_id, data)
    select 'calendar_invited', x, null, new.decision_id, jsonb_build_object('entry_id', new.entry_id)
      from unnest(new.person_ids) x
     where x <> new.actor_id;
  elsif new.kind in ('changed', 'cancelled') then
    insert into erp.notification (kind, recipient_id, facility_id, calendar_decision_id, data)
    select case new.kind when 'changed' then 'calendar_changed' else 'calendar_cancelled' end,
           i.person_id, null, new.decision_id, jsonb_build_object('entry_id', new.entry_id)
      from erp.calendar_invitation i
     where i.entry_id = new.entry_id and i.status = 'invited' and i.person_id <> new.actor_id;
  elsif new.kind = 'answered' then
    select e.owner_id into v_owner from erp.calendar_entry e where e.entry_id = new.entry_id;
    if v_owner is not null and v_owner <> new.actor_id then
      insert into erp.notification (kind, recipient_id, facility_id, calendar_decision_id, data)
      values ('calendar_answered', v_owner, null, new.decision_id, jsonb_build_object('entry_id', new.entry_id));
    end if;
  end if;
  return null;
end;
$$;

-- A row trigger after insert: 0095's routes write the decision before they touch the projection,
-- so a change or a cancellation reads the invitations as they stand, and neither moves them.
create trigger calendar_decision_is_notified
  after insert on erp.calendar_decision
  for each row
  execute function erp.notify_calendar_decision();

-- ---------------------------------------------------------------------------
-- The topic: calendar (ADR-0102 §4)
-- ---------------------------------------------------------------------------

create or replace function erp.notification_topics()
returns text[]
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select array['stock', 'lots', 'branch_orders', 'messages', 'requests', 'approvals', 'calendar'];
$$;

create or replace function erp.notification_topic(p_kind text)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select case
    when p_kind in ('stock_below_zero', 'stock_low') then 'stock'
    when p_kind in ('lot_due', 'lot_expired') then 'lots'
    when p_kind like 'branch\_order\_%' then 'branch_orders'
    when p_kind = 'message_received' then 'messages'
    when p_kind like 'request\_%' then 'requests'
    when p_kind like 'purchase\_order\_%' or p_kind like 'supplier\_invoice\_%'
      or p_kind like 'payment\_request\_%' or p_kind like 'payment\_change\_%' then 'approvals'
    when p_kind like 'calendar\_%' then 'calendar'
  end;
$$;

alter table erp.notification_choice_decision drop constraint notification_choice_topic_is_known;
alter table erp.notification_choice_decision add constraint notification_choice_topic_is_known
  check (topic in ('stock', 'lots', 'branch_orders', 'messages', 'requests', 'approvals', 'calendar'));

-- ---------------------------------------------------------------------------
-- Who is shown a notification
-- ---------------------------------------------------------------------------

-- 0094's rule, and for a calendar line whoever may still read its entry, holding people.calendar
-- read where the bell is read, as a request line asks people.requests.
create or replace function erp.notification_is_shown_to(p_person_id uuid, p_facility_id uuid, n erp.notification)
returns boolean
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select not erp.notification_is_muted(p_person_id, n.kind)
     and case
       when n.kind = 'message_received' then
             erp.capability_state_for('people.messages', p_facility_id) <> 'hidden'
         and erp.permission_granted(p_person_id, 'people.messages', 'read', p_facility_id)
         and erp.conversation_is_open_to(p_person_id, n.conversation_id)
       when n.kind like 'request\_%' then
             erp.capability_state_for('people.requests', p_facility_id) <> 'hidden'
         and erp.permission_granted(p_person_id, 'people.requests', 'read', p_facility_id)
         and exists (select 1
                       from erp.request_decision d
                       join erp.request r on r.request_id = d.request_id
                      where d.decision_id = n.request_decision_id
                        and p_person_id in (r.raised_by, r.owner_id))
       when n.kind like 'purchase\_order\_%' then
             n.facility_id is not null
         and erp.may_read_all(p_person_id,
               array['procurement.purchase_orders', 'procurement.suppliers', 'inventory.items'], n.facility_id)
       when n.kind like 'supplier\_invoice\_%' then
             erp.may_read_all(p_person_id,
               array['finance.supplier_invoices', 'procurement.purchase_orders', 'procurement.suppliers',
                     'inventory.items'], null)
       when n.kind like 'payment\_request\_%' or n.kind like 'payment\_change\_%' then
             erp.may_read_all(p_person_id,
               array['finance.payment_requests', 'finance.supplier_invoices', 'procurement.suppliers'], null)
       when n.kind like 'calendar\_%' then
             erp.capability_state_for('people.calendar', p_facility_id) <> 'hidden'
         and erp.permission_granted(p_person_id, 'people.calendar', 'read', p_facility_id)
         and exists (select 1
                       from erp.calendar_decision d
                       join erp.calendar_entry e on e.entry_id = d.entry_id
                      where d.decision_id = n.calendar_decision_id
                        and erp.calendar_entry_is_open_to(p_person_id, e))
       else n.facility_id is not null and erp.notification_is_open_to(p_person_id, n.kind, n.facility_id)
     end;
$$;

-- ---------------------------------------------------------------------------
-- The bell's page — 0094's, with what a calendar line is about
-- ---------------------------------------------------------------------------

-- `calendar` is null on every other kind; on a calendar line it names the entry, its title and
-- when it starts, read now, and on an answer the answer given.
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
           where n.branch_order_decision_id is not null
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
           (select jsonb_build_object('record', 'payment_request', 'id', r.payment_request_id, 'number', i.number)
              from erp.payment_request_decision d
              join erp.payment_request r on r.payment_request_id = d.payment_request_id
              join erp.supplier_invoice i on i.supplier_invoice_id = r.supplier_invoice_id
             where d.decision_id = n.payment_request_decision_id),
           (select jsonb_build_object('record', 'payment_change', 'id', c.payment_change_id, 'number', i.number)
              from erp.payment_change_decision d
              join erp.payment_change c on c.payment_change_id = d.payment_change_id
              left join erp.payment_request r on r.payment_request_id = c.payment_request_id
              join erp.supplier_invoice i on i.supplier_invoice_id = coalesce(c.supplier_invoice_id, r.supplier_invoice_id)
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

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

grant execute on function erp.list_notifications(uuid, uuid, bigint, integer) to erp_app;
