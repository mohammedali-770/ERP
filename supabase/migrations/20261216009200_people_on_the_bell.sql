-- 0092 · People on the bell — messages and requests ring it, and each person chooses what does
--
-- Requirements: SUP-005 · SUP-006 · SUP-007 · IAM-006 · PRG-014
-- ADR-0102 (proposed) · ADR-0030 · ADR-0100 · ADR-0101 · invariants I-7, I-8
--
-- The feature-gap plan's Wave 7, step 3 (gaps 10 and 15), first part: the bell tells a person of
-- a new message and of what happens to a request, and each person chooses which topics ring
-- their bell. Approvals waiting and their answers are the second part (ADR-0102 §6).
--
-- A MESSAGE RINGS ONCE PER CONVERSATION. A new message tells everyone who may read its
-- conversation, never its sender. While a person has an unread message notification for a
-- conversation, another message there adds none: a busy team conversation is one line on the
-- bell, not fifty. Opening the conversation marks it read (0090's mark_conversation_read, made
-- again below), so the bell and the messages page agree.
--
-- A REQUEST TELLS THE OTHER SIDE, NEVER THE ACTOR (ADR-0101, R1 as built):
--   request_given         its new owner: raised for them, or handed on to them
--   request_handed_on     its raiser, when the owner handed it on
--   request_due_changed   the other of raiser and owner, when either moved its day
--   request_done          its raiser, when its owner marked it done
--   request_reopened      its owner, when its raiser reopened it
--   request_cancelled     its owner, when its raiser cancelled it
--
-- REFERENCES ONLY, never amounts or words a person typed (ADR-0030's header, SUP-007). A row
-- holds the conversation or the request decision it is about; the subject, the title and the
-- names are read when the bell is read, and only while the person may still read them.
--
-- NO FACILITY. A conversation and a request are their people's, wherever they work (0090,
-- 0091): these kinds are told with no facility, and open wherever the person is working. Every
-- other kind is still told at its facility, as 0021 required.
--
-- EACH PERSON CHOOSES (ADR-0102 §4): a topic — stock, lots, branch orders, messages, requests —
-- is on until the person turns it off. A topic turned off hides its notifications from the bell,
-- the count and "mark all read" alike; nothing is deleted, so turning it on again shows them. A
-- choice is the person's own, recorded as a decision, and changed only by them.
--
-- The capability is the bell's (0021): nothing new to switch on.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- The bell — 0021's notification, seven more kinds, with no facility
-- ---------------------------------------------------------------------------

-- Additive (I-10): a column for each new source, as 0021 says each later module adds.
alter table erp.notification add column conversation_id uuid
  constraint notification_conversation_exists
  references erp.conversation (conversation_id) on delete no action;
alter table erp.notification add column request_decision_id uuid
  constraint notification_request_decision_exists
  references erp.request_decision (decision_id) on delete no action;

-- A conversation or a request is its people's: told with no facility. Every other kind keeps one.
alter table erp.notification alter column facility_id drop not null;
alter table erp.notification add constraint notification_names_its_facility
  check ((kind = 'message_received' or kind like 'request\_%') = (facility_id is null));

alter table erp.notification drop constraint notification_kind_is_known;
alter table erp.notification add constraint notification_kind_is_known
  check (kind in ('stock_below_zero', 'stock_low', 'lot_due', 'lot_expired',
                  'branch_order_placed', 'branch_order_changed', 'branch_order_approved',
                  'branch_order_rejected', 'branch_order_cancelled', 'branch_order_dispatched',
                  'branch_order_dispatch_reversed', 'branch_order_received', 'branch_order_receipt_reversed',
                  'message_received',
                  'request_given', 'request_handed_on', 'request_due_changed', 'request_done',
                  'request_reopened', 'request_cancelled'));
alter table erp.notification drop constraint notification_names_its_source;
alter table erp.notification add constraint notification_names_its_source
  check ((kind in ('stock_below_zero', 'stock_low')) = (stock_decision_id is not null)
     and (kind in ('lot_due', 'lot_expired')) = (lot_alert_id is not null)
     and (kind like 'branch\_order\_%') = (branch_order_decision_id is not null)
     and (kind = 'message_received') = (conversation_id is not null)
     and (kind like 'request\_%') = (request_decision_id is not null));

-- One unread message notification per person per conversation; a read one leaves room for the next.
create unique index notification_one_unread_per_conversation
  on erp.notification (recipient_id, conversation_id)
  where kind = 'message_received' and read_at is null;
-- One per person per request decision.
alter table erp.notification add constraint notification_once_per_person_per_request_decision
  unique (recipient_id, request_decision_id);
create index notification_by_request_decision on erp.notification (request_decision_id)
  where request_decision_id is not null;

-- 0032's guard, with the new columns among what never changes. Otherwise as 0021 wrote it.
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
           new.data, new.created_at)
          is distinct from
          (old.notification_id, old.seq, old.kind, old.recipient_id, old.facility_id, old.stock_decision_id,
           old.lot_alert_id, old.branch_order_decision_id, old.conversation_id, old.request_decision_id,
           old.data, old.created_at) then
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
-- The producers
-- ---------------------------------------------------------------------------

-- A message tells everyone who may read its conversation now, never its sender, once while
-- unread. A plain AFTER INSERT row trigger with no WHEN: a message is written once (0090), in
-- its route's transaction, so a refused route tells nobody. 0090 writes a new conversation's
-- people before its first message, so they are there to be told.
create or replace function erp.notify_message()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  insert into erp.notification (kind, recipient_id, facility_id, conversation_id, data)
  select 'message_received', r.person_id, null, new.conversation_id,
         jsonb_build_object('message_id', new.message_id)
    from (select cp.person_id from erp.conversation_person cp where cp.conversation_id = new.conversation_id
          union
          select c.started_by from erp.conversation c where c.conversation_id = new.conversation_id
          union
          select tm.person_id
            from erp.conversation c
            join erp.team_member tm on tm.team_id = c.team_id and tm.status = 'member'
           where c.conversation_id = new.conversation_id) r
   where r.person_id <> new.sender_id
  on conflict (recipient_id, conversation_id) where kind = 'message_received' and read_at is null
  do nothing;
  return null;
end;
$$;

create trigger message_is_notified
  after insert on erp.message
  for each row
  execute function erp.notify_message();

-- A request decision tells the other side, never the actor (R1 as built). 0091 records the
-- decision before it moves the request, so here the request is still as it was: its owner before
-- a hand-on. A raising has no request yet: its raiser is the actor.
create or replace function erp.notify_request_decision()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_raiser uuid;
  v_owner  uuid;
begin
  select r.raised_by, r.owner_id into v_raiser, v_owner from erp.request r where r.request_id = new.request_id;
  if new.kind = 'raised' then
    v_raiser := new.actor_id;
    v_owner := new.owner_id;
  end if;

  insert into erp.notification (kind, recipient_id, facility_id, request_decision_id, data)
  select x.kind, x.person_id, null, new.decision_id, jsonb_build_object('request_id', new.request_id)
    from (values
            ('request_given',       case when new.kind in ('raised', 'reassigned') then new.owner_id end),
            ('request_handed_on',   case when new.kind = 'reassigned' and v_raiser <> new.owner_id then v_raiser end),
            ('request_due_changed', case when new.kind = 'due_changed'
                                         then case when new.actor_id = v_raiser then v_owner else v_raiser end end),
            ('request_done',        case when new.kind = 'done' then v_raiser end),
            ('request_reopened',    case when new.kind = 'reopened' then v_owner end),
            ('request_cancelled',   case when new.kind = 'cancelled' then v_owner end)
         ) as x(kind, person_id)
   where x.person_id is not null and x.person_id <> new.actor_id;
  return null;
end;
$$;

create trigger request_decision_is_notified
  after insert on erp.request_decision
  for each row
  execute function erp.notify_request_decision();

-- ---------------------------------------------------------------------------
-- Each person's choices (ADR-0102 §4)
-- ---------------------------------------------------------------------------

-- The topic a kind rings under. A kind added later names its topic here, or rings under none
-- and cannot be turned off.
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
  end;
$$;

create table erp.notification_choice_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key.
  decision_id  uuid        primary key,
  seq          bigint      generated always as identity constraint notification_choice_decision_seq_key unique,
  -- B-11: never nulled. The person the choice is theirs; only they make it.
  person_id    uuid        not null constraint notification_choice_decision_person_exists
                             references erp.person (person_id) on delete no action,
  topic        text        not null
    constraint notification_choice_topic_is_known
      check (topic in ('stock', 'lots', 'branch_orders', 'messages', 'requests')),
  muted        boolean     not null,
  decided_at   timestamptz not null,
  recorded_at  timestamptz not null default now(),
  constraint notification_choice_decision_about unique (decision_id, person_id, topic)
);

comment on table erp.notification_choice_decision is
  'Append-only record of every topic a person turned off or on for their own bell (ADR-0102).';

create index ix_notification_choice_decision_person on erp.notification_choice_decision (person_id, topic, seq desc);

create or replace function erp.notification_choice_log_is_append_only()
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
          hint = 'Choose again. What was chosen before is not unmade by deleting the record of it.';
end;
$$;

create trigger notification_choice_decision_append_only
  before update or delete or truncate on erp.notification_choice_decision
  for each statement
  execute function erp.notification_choice_log_is_append_only();

-- A person's choice for a topic: the latest decision about it (I-8). No row is "on".
create table erp.notification_choice (
  person_id          uuid        not null constraint notification_choice_person_exists
                                   references erp.person (person_id) on delete no action,
  topic              text        not null,
  muted              boolean     not null,
  as_of_decision_id  uuid        not null constraint notification_choice_stamp_exists
                                   references erp.notification_choice_decision (decision_id) on delete no action,
  updated_at         timestamptz not null default now(),
  constraint notification_choice_pkey primary key (person_id, topic),
  constraint notification_choice_stamp_is_its_own foreign key (as_of_decision_id, person_id, topic)
    references erp.notification_choice_decision (decision_id, person_id, topic) on delete no action
);

comment on table erp.notification_choice is
  'A person''s bell choice for a topic: the latest decision about it (I-8, db-check notification-choices-match-their-decisions). Never deleted.';

-- A choice stays its person's and topic's, and is never deleted or truncated. Binds the owner too.
create or replace function erp.notification_choice_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'erp.notification_choice is never truncated: a topic is turned on again, by a decision'
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'erp.notification_choice is never deleted: a topic is turned on again, by a decision'
      using errcode = 'restrict_violation', constraint = 'notification_choice_never_deleted';
  end if;
  if (new.person_id, new.topic) is distinct from (old.person_id, old.topic) then
    raise exception 'a choice stays its person''s and topic''s'
      using errcode = 'restrict_violation', constraint = 'notification_choice_fixed';
  end if;
  return new;
end;
$$;

create trigger notification_choice_is_fixed
  before update or delete on erp.notification_choice
  for each row execute function erp.notification_choice_is_fixed();
create trigger notification_choice_never_truncated
  before truncate on erp.notification_choice
  for each statement execute function erp.notification_choice_is_fixed();

-- Whether a person turned a kind's topic off.
create or replace function erp.notification_is_muted(p_person_id uuid, p_kind text)
returns boolean
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select coalesce((select c.muted from erp.notification_choice c
                    where c.person_id = p_person_id and c.topic = erp.notification_topic(p_kind)), false);
$$;

-- Turns a topic off or on for the actor's own bell, against the choice they read: its stamp, or
-- null where they never chose. Anyone with a bell chooses for themselves, and for nobody else.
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
  if p_topic is null or p_topic not in ('stock', 'lots', 'branch_orders', 'messages', 'requests') then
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

-- The actor's own choices: every topic, on unless they turned it off, with the stamp to send back.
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
      from unnest(array['stock', 'lots', 'branch_orders', 'messages', 'requests']) with ordinality as t(topic, ord)
      left join erp.notification_choice c on c.person_id = p_actor_id and c.topic = t.topic);
end;
$$;

-- ---------------------------------------------------------------------------
-- Who is shown a notification
-- ---------------------------------------------------------------------------

-- 0032's rule for every kind told at a facility; for a message, whoever may read its
-- conversation now; for a request, its raiser and its owner now. A message or request line is
-- shown only where the person may read messages or requests, at the scope the bell is read from,
-- as get_conversation and get_request ask: being named in a conversation is not the right to read
-- it (found in review). Each only while the person has not turned its topic off.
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
       else n.facility_id is not null and erp.notification_is_open_to(p_person_id, n.kind, n.facility_id)
     end;
$$;

-- ---------------------------------------------------------------------------
-- The bell's page, count and mark — 0032's, through the rule above
-- ---------------------------------------------------------------------------

-- New columns change what the page returns, which CREATE OR REPLACE cannot do: it is dropped and
-- made again, and its one grant given again below. `conversation` is null on every other kind; on
-- a message notification it is its conversation's id and subject, read now. `request` likewise:
-- its id and title. `facility_code` is null where there is no facility. Otherwise as 0032 wrote it.
drop function erp.list_notifications(uuid, uuid, bigint, integer);

create function erp.list_notifications(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_before_seq  bigint  default null,
  p_limit       integer default 30
)
returns table (
  notification_id uuid, seq bigint, kind text, facility_id uuid, facility_code text, stock_decision_id uuid,
  created_at timestamptz, read_at timestamptz, items jsonb, branch_order jsonb, conversation jsonb, request jsonb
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
           where d.decision_id = n.request_decision_id)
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

-- 0030's count, sweeping first, through the rule above.
create or replace function erp.count_unread_notifications(p_actor_id uuid, p_facility_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'platform.notifications', 'read', p_facility_id);
  perform erp.sweep_lot_alerts();
  return (
    select count(*)::integer
      from erp.notification n
     where n.recipient_id = p_actor_id
       and n.read_at is null
       and n.created_at > now() - interval '90 days'
       and erp.notification_is_shown_to(p_actor_id, p_facility_id, n));
end;
$$;

-- 0021's mark, through the rule above: a topic turned off is not marked by "all".
create or replace function erp.mark_notifications_read(p_actor_id uuid, p_facility_id uuid, p_notification_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_marked integer;
begin
  perform erp.assert_permitted(p_actor_id, 'platform.notifications', 'read', p_facility_id);
  if p_notification_ids is not null and cardinality(p_notification_ids) not between 1 and 100 then
    raise exception 'mark 1 to 100 notifications, or all of them'
      using errcode = 'invalid_parameter_value', constraint = 'notification_page_size';
  end if;
  update erp.notification n
     set read_at = greatest(now(), n.created_at)
   where n.recipient_id = p_actor_id
     and n.read_at is null
     and n.created_at > now() - interval '90 days'
     and (p_notification_ids is null or n.notification_id = any (p_notification_ids))
     and erp.notification_is_shown_to(p_actor_id, p_facility_id, n);
  get diagnostics v_marked = row_count;
  return v_marked;
end;
$$;

-- 0090's mark, which now also marks read the person's message notification for the
-- conversation: having read it there, the bell has nothing new to say about it.
create or replace function erp.mark_conversation_read(
  p_actor_id        uuid,
  p_facility_id     uuid,
  p_conversation_id uuid,
  p_message_id      uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_seq  bigint;
  v_read bigint;
begin
  perform erp.assert_permitted(p_actor_id, 'people.messages', 'read', p_facility_id);
  if not erp.conversation_is_open_to(p_actor_id, p_conversation_id) then
    raise exception 'no conversation %', p_conversation_id
      using errcode = 'no_data_found', constraint = 'conversation_exists';
  end if;
  -- Under the conversation's lock, which every message is written under (0093): a message being
  -- written now is waited for, so its bell line is never marked read by a reader who has not
  -- seen it (found in review).
  perform pg_advisory_xact_lock(hashtextextended('erp.conversation:' || p_conversation_id::text, 0));
  select m.seq into v_seq from erp.message m
   where m.message_id = p_message_id and m.conversation_id = p_conversation_id;
  if not found then
    raise exception 'no message % in conversation %', p_message_id, p_conversation_id
      using errcode = 'no_data_found', constraint = 'message_exists';
  end if;

  select m.seq into v_read
    from erp.conversation_read r join erp.message m on m.message_id = r.as_of_message_id
   where r.conversation_id = p_conversation_id and r.person_id = p_actor_id
     for update of r;
  if v_read >= v_seq then
    return;
  end if;
  insert into erp.conversation_read (conversation_id, person_id, as_of_message_id)
  values (p_conversation_id, p_actor_id, p_message_id)
  on conflict (conversation_id, person_id) do update
    set as_of_message_id = excluded.as_of_message_id, updated_at = now()
    where (select m.seq from erp.message m where m.message_id = erp.conversation_read.as_of_message_id) < v_seq;
  -- Only when the newest message is read: an older one leaves the bell's line standing.
  if not exists (select 1 from erp.message m where m.conversation_id = p_conversation_id and m.seq > v_seq) then
    update erp.notification n
       set read_at = greatest(now(), n.created_at)
     where n.recipient_id = p_actor_id
       and n.kind = 'message_received'
       and n.conversation_id = p_conversation_id
       and n.read_at is null;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

grant execute on function
  erp.list_notifications(uuid, uuid, bigint, integer),
  erp.set_notification_choice(uuid, text, boolean, uuid, uuid, uuid, timestamptz),
  erp.notification_choices(uuid, uuid)
to erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['notification_choice_decision', 'notification_choice'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;
