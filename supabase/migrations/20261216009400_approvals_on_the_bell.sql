-- 0094 · Approvals on the bell — what waits for someone's approval, and the answer
--
-- Requirements: SUP-007 · IAM-006 · PRC-004 · PRG-014
-- ADR-0103 (proposed) · ADR-0102 · ADR-0030 · ADR-0032 · ADR-0060 · ADR-0061 · ADR-0062
--
-- The feature-gap plan's Wave 7, step 3, second part (gap 15): the bell tells whoever may approve
-- that something is waiting, and tells whoever asked what the answer was. Four records wait for
-- an approval today:
--
--   a purchase order raised above its limit (0023: raised 'pending'), at its facility
--   a supplier invoice that differs from its order (0050: recorded 'pending'), organisation-wide
--   a payment request (0051: raised 'requested'), organisation-wide
--   a payment change (0052: asked 'requested'), organisation-wide
--
-- WAITING tells every active person who may approve it where it is decided, never its asker: an
-- order at its facility, finance at the organisation (ADR-0060 F4). A purchase order approved
-- within its limit as it was raised waits for nobody and tells nobody; an invoice that matched its
-- order likewise.
--
-- THE ANSWER (approved or rejected) tells its asker, never the person who decided. A cancellation,
-- a void, a close and a payment marked paid tell nobody: their asker is the one who made them, or
-- nothing waits on them.
--
-- REFERENCES ONLY, never an amount (ADR-0030, SUP-007): a row holds the decision it is about; the
-- order's or the invoice's number is read when the bell is read, and the line is shown only while
-- the person may still read the record where it is read (0023's and 0050-0052's read gates).
--
-- A new topic, `approvals`, which each person may turn off as any other (ADR-0102 §4).
--
-- The seed's purchase orders tell nobody, as every module's seed (0080_purchase_orders.sql holds
-- the producer off for its inserts).

-- ---------------------------------------------------------------------------
-- The notification: what it may now be about
-- ---------------------------------------------------------------------------

alter table erp.notification
  add column purchase_order_decision_id   uuid constraint notification_purchase_order_decision_exists
    references erp.purchase_order_decision (decision_id) on delete no action,
  add column supplier_invoice_decision_id uuid constraint notification_supplier_invoice_decision_exists
    references erp.supplier_invoice_decision (decision_id) on delete no action,
  add column payment_request_decision_id  uuid constraint notification_payment_request_decision_exists
    references erp.payment_request_decision (decision_id) on delete no action,
  add column payment_change_decision_id   uuid constraint notification_payment_change_decision_exists
    references erp.payment_change_decision (decision_id) on delete no action;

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
                  'payment_change_waiting', 'payment_change_approved', 'payment_change_rejected'));

-- Finance is organisation-wide: its kinds name no facility, as a message's and a request's. A
-- purchase order's are told at its facility.
alter table erp.notification drop constraint notification_names_its_facility;
alter table erp.notification add constraint notification_names_its_facility
  check ((kind = 'message_received' or kind like 'request\_%'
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
     and (kind like 'payment\_change\_%') = (payment_change_decision_id is not null));

-- One per person per decision.
alter table erp.notification
  add constraint notification_once_per_person_per_purchase_order_decision
    unique (recipient_id, purchase_order_decision_id),
  add constraint notification_once_per_person_per_supplier_invoice_decision
    unique (recipient_id, supplier_invoice_decision_id),
  add constraint notification_once_per_person_per_payment_request_decision
    unique (recipient_id, payment_request_decision_id),
  add constraint notification_once_per_person_per_payment_change_decision
    unique (recipient_id, payment_change_decision_id);
create index notification_by_purchase_order_decision on erp.notification (purchase_order_decision_id)
  where purchase_order_decision_id is not null;
create index notification_by_supplier_invoice_decision on erp.notification (supplier_invoice_decision_id)
  where supplier_invoice_decision_id is not null;
create index notification_by_payment_request_decision on erp.notification (payment_request_decision_id)
  where payment_request_decision_id is not null;
create index notification_by_payment_change_decision on erp.notification (payment_change_decision_id)
  where payment_change_decision_id is not null;

-- 0092's guard, with the new columns among what never changes.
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
           new.payment_change_decision_id, new.data, new.created_at)
          is distinct from
          (old.notification_id, old.seq, old.kind, old.recipient_id, old.facility_id, old.stock_decision_id,
           old.lot_alert_id, old.branch_order_decision_id, old.conversation_id, old.request_decision_id,
           old.purchase_order_decision_id, old.supplier_invoice_decision_id, old.payment_request_decision_id,
           old.payment_change_decision_id, old.data, old.created_at) then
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
-- Who may approve, and whether one may read
-- ---------------------------------------------------------------------------

-- Every active person who may take a capability's action at a scope, as erp.assert_permitted()
-- would answer: the capability is not hidden there, and the permission is granted.
create or replace function erp.people_permitted(p_capability_key text, p_action text, p_facility_id uuid)
returns setof uuid
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select p.person_id
    from erp.person p
   where p.status = 'active'
     and erp.capability_state_for(p_capability_key, p_facility_id) <> 'hidden'
     and erp.permission_granted(p.person_id, p_capability_key, p_action, p_facility_id);
$$;

-- Whether a person may read every one of the capabilities at a scope, as each route's read gate
-- asks them in turn.
create or replace function erp.may_read_all(p_person_id uuid, p_capability_keys text[], p_facility_id uuid)
returns boolean
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select bool_and(erp.capability_state_for(k, p_facility_id) <> 'hidden'
                  and erp.permission_granted(p_person_id, k, 'read', p_facility_id))
    from unnest(p_capability_keys) k;
$$;

-- ---------------------------------------------------------------------------
-- The producers: plain AFTER INSERT row triggers, no WHEN, on each decision log
-- ---------------------------------------------------------------------------

-- A purchase order raised above its limit waits for whoever may approve orders at its facility;
-- an approval or a rejection tells whoever raised it.
create or replace function erp.notify_purchase_order_decision()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_raiser uuid;
begin
  if new.kind = 'order_raised' and new.state = 'pending' then
    insert into erp.notification (kind, recipient_id, facility_id, purchase_order_decision_id, data)
    select 'purchase_order_waiting', x, new.facility_id, new.decision_id,
           jsonb_build_object('purchase_order_id', new.purchase_order_id)
      from erp.people_permitted('procurement.purchase_orders', 'approve', new.facility_id) x
     where x <> new.actor_id;
  elsif new.kind in ('order_approved', 'order_rejected') then
    select d.actor_id into v_raiser from erp.purchase_order_decision d
     where d.purchase_order_id = new.purchase_order_id and d.kind = 'order_raised';
    if v_raiser is not null and v_raiser <> new.actor_id then
      insert into erp.notification (kind, recipient_id, facility_id, purchase_order_decision_id, data)
      values (case new.kind when 'order_approved' then 'purchase_order_approved' else 'purchase_order_rejected' end,
              v_raiser, new.facility_id, new.decision_id,
              jsonb_build_object('purchase_order_id', new.purchase_order_id));
    end if;
  end if;
  return null;
end;
$$;

create trigger purchase_order_decision_is_notified
  after insert on erp.purchase_order_decision
  for each row
  execute function erp.notify_purchase_order_decision();

-- A supplier invoice that differs from its order waits for whoever may approve invoices; an
-- approval or a rejection tells whoever recorded it.
create or replace function erp.notify_supplier_invoice_decision()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_recorder uuid;
begin
  if new.kind = 'invoice_recorded' and new.state = 'pending' then
    insert into erp.notification (kind, recipient_id, facility_id, supplier_invoice_decision_id, data)
    select 'supplier_invoice_waiting', x, null, new.decision_id,
           jsonb_build_object('supplier_invoice_id', new.supplier_invoice_id)
      from erp.people_permitted('finance.supplier_invoices', 'approve', null) x
     where x <> new.actor_id;
  elsif new.kind in ('invoice_approved', 'invoice_rejected') then
    select d.actor_id into v_recorder from erp.supplier_invoice_decision d
     where d.supplier_invoice_id = new.supplier_invoice_id and d.kind = 'invoice_recorded';
    if v_recorder is not null and v_recorder <> new.actor_id then
      insert into erp.notification (kind, recipient_id, facility_id, supplier_invoice_decision_id, data)
      values (case new.kind when 'invoice_approved' then 'supplier_invoice_approved' else 'supplier_invoice_rejected' end,
              v_recorder, null, new.decision_id,
              jsonb_build_object('supplier_invoice_id', new.supplier_invoice_id));
    end if;
  end if;
  return null;
end;
$$;

create trigger supplier_invoice_decision_is_notified
  after insert on erp.supplier_invoice_decision
  for each row
  execute function erp.notify_supplier_invoice_decision();

-- A payment request waits for whoever may approve payment requests; an approval or a rejection
-- tells whoever raised it.
create or replace function erp.notify_payment_request_decision()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_raiser uuid;
begin
  if new.kind = 'request_raised' then
    insert into erp.notification (kind, recipient_id, facility_id, payment_request_decision_id, data)
    select 'payment_request_waiting', x, null, new.decision_id,
           jsonb_build_object('payment_request_id', new.payment_request_id)
      from erp.people_permitted('finance.payment_requests', 'approve', null) x
     where x <> new.actor_id;
  elsif new.kind in ('request_approved', 'request_rejected') then
    select d.actor_id into v_raiser from erp.payment_request_decision d
     where d.payment_request_id = new.payment_request_id and d.kind = 'request_raised';
    if v_raiser is not null and v_raiser <> new.actor_id then
      insert into erp.notification (kind, recipient_id, facility_id, payment_request_decision_id, data)
      values (case new.kind when 'request_approved' then 'payment_request_approved' else 'payment_request_rejected' end,
              v_raiser, null, new.decision_id,
              jsonb_build_object('payment_request_id', new.payment_request_id));
    end if;
  end if;
  return null;
end;
$$;

create trigger payment_request_decision_is_notified
  after insert on erp.payment_request_decision
  for each row
  execute function erp.notify_payment_request_decision();

-- A payment change waits for whoever may approve payment requests (0052 decides it under that
-- right); an approval or a rejection tells whoever asked it.
create or replace function erp.notify_payment_change_decision()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_asker uuid;
begin
  if new.kind = 'change_requested' then
    insert into erp.notification (kind, recipient_id, facility_id, payment_change_decision_id, data)
    select 'payment_change_waiting', x, null, new.decision_id,
           jsonb_build_object('payment_change_id', new.payment_change_id)
      from erp.people_permitted('finance.payment_requests', 'approve', null) x
     where x <> new.actor_id;
  elsif new.kind in ('change_approved', 'change_rejected') then
    select d.actor_id into v_asker from erp.payment_change_decision d
     where d.payment_change_id = new.payment_change_id and d.kind = 'change_requested';
    if v_asker is not null and v_asker <> new.actor_id then
      insert into erp.notification (kind, recipient_id, facility_id, payment_change_decision_id, data)
      values (case new.kind when 'change_approved' then 'payment_change_approved' else 'payment_change_rejected' end,
              v_asker, null, new.decision_id,
              jsonb_build_object('payment_change_id', new.payment_change_id));
    end if;
  end if;
  return null;
end;
$$;

create trigger payment_change_decision_is_notified
  after insert on erp.payment_change_decision
  for each row
  execute function erp.notify_payment_change_decision();

-- ---------------------------------------------------------------------------
-- The topic: approvals (ADR-0102 §4)
-- ---------------------------------------------------------------------------

-- Every topic, in the order the bell's page lists them.
create or replace function erp.notification_topics()
returns text[]
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select array['stock', 'lots', 'branch_orders', 'messages', 'requests', 'approvals'];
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
  end;
$$;

alter table erp.notification_choice_decision drop constraint notification_choice_topic_is_known;
alter table erp.notification_choice_decision add constraint notification_choice_topic_is_known
  check (topic in ('stock', 'lots', 'branch_orders', 'messages', 'requests', 'approvals'));

-- 0092's route, its topics now read from the list above. Otherwise as 0092 wrote it.
create or replace function erp.set_notification_choice(
  p_decision_id          uuid,
  p_topic                text,
  p_muted                boolean,
  p_expected_decision_id uuid,
  p_actor_id             uuid,
  p_facility_id          uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_current erp.notification_choice;
begin
  perform erp.assert_permitted(p_actor_id, 'platform.notifications', 'read', p_facility_id);
  if p_decision_id is null then
    raise exception 'a decision is named by its id'
      using errcode = 'not_null_violation', constraint = 'notification_choice_decision_pkey';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('erp.notification_choice_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.notification_choice_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'notification_choice_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read the choices to confirm.';
  end if;
  if p_topic is null or not (p_topic = any (erp.notification_topics())) then
    raise exception 'topic % is not known', p_topic
      using errcode = 'check_violation', constraint = 'notification_choice_topic_is_known';
  end if;
  if p_muted is null then
    raise exception 'say whether the topic is turned off'
      using errcode = 'not_null_violation', constraint = 'notification_choice_is_stated';
  end if;
  -- A person's first choice of a topic has no row to lock: the pair's advisory lock serialises it.
  perform pg_advisory_xact_lock(hashtextextended('erp.notification_choice:' || p_actor_id::text || ':' || p_topic, 0));
  select * into v_current from erp.notification_choice c
   where c.person_id = p_actor_id and c.topic = p_topic for update;
  if (v_current.as_of_decision_id) is distinct from p_expected_decision_id then
    raise exception 'the choice changed since it was read'
      using errcode = 'restrict_violation', constraint = 'notification_choice_is_current';
  end if;
  if coalesce(v_current.muted, false) = p_muted then
    raise exception 'that changes nothing: the topic is already so'
      using errcode = 'restrict_violation', constraint = 'notification_choice_unchanged';
  end if;

  insert into erp.notification_choice_decision (decision_id, person_id, topic, muted, decided_at)
  values (p_decision_id, p_actor_id, p_topic, p_muted, p_decided_at);
  insert into erp.notification_choice (person_id, topic, muted, as_of_decision_id)
  values (p_actor_id, p_topic, p_muted, p_decision_id)
  on conflict (person_id, topic) do update
    set muted = excluded.muted, as_of_decision_id = excluded.as_of_decision_id, updated_at = now();
end;
$$;

create or replace function erp.notification_choices(p_actor_id uuid, p_facility_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'platform.notifications', 'read', p_facility_id);
  return (
    select jsonb_agg(jsonb_build_object('topic', t.topic, 'muted', coalesce(c.muted, false),
                                        'as_of_decision_id', c.as_of_decision_id) order by t.ord)
      from unnest(erp.notification_topics()) with ordinality as t(topic, ord)
      left join erp.notification_choice c on c.person_id = p_actor_id and c.topic = t.topic);
end;
$$;

-- ---------------------------------------------------------------------------
-- Who is shown a notification
-- ---------------------------------------------------------------------------

-- 0092's rule, and for an approval line whoever may read its record where it is read: an order
-- at its facility, as 0023's get_purchase_order asks; an invoice, a payment request or a change
-- at the organisation, as 0050's and 0051's read gates ask.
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
       else n.facility_id is not null and erp.notification_is_open_to(p_person_id, n.kind, n.facility_id)
     end;
$$;

-- ---------------------------------------------------------------------------
-- The bell's page — 0092's, with what an approval line is about
-- ---------------------------------------------------------------------------

-- `approval` is null on every other kind; on an approval line it names its record and the
-- number a person knows it by (an order's, or the invoice's), read now. No amount.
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
  approval jsonb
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
             where d.decision_id = n.payment_change_decision_id))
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
