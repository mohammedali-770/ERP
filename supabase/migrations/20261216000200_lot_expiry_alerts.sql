-- 0030 · Lot expiry alerts — the bell, at a lot's warning period and again at its expiry
--
-- Requirements: INV-012 · SUP-005 · SUP-006 · SUP-007 · MFG-007 · PRG-014
-- ADR-0030 · ADR-0037 (proposed, §7 and its step 1b addendum) · invariants I-7, I-8
--
-- Phase 4, module 14, step 1b. L4 (ADR-0037): staff are told by the bell, at a warning period
-- set per item and again at expiry, told to whoever reads that facility's stock. 0029 built the
-- lots and rang nothing.
--
-- AN EXPIRY ARRIVES WITH THE CALENDAR, NOT WITH A WRITE. Every producer so far (0021, 0022) is
-- a trigger on the balance, fired by the stock decision that crossed a line. Nothing is written
-- when a lot's day comes. So the bell SWEEPS when it is read: the first person to open or count
-- their bell after a lot has crossed its warning period, or its expiry, finds it, and everyone
-- who may read that facility's stock and items is told then, once per lot and stage. The
-- other way, a scheduled job, needs pg_cron on the hosted project, which is owner-approved
-- configuration (CLAUDE.md §4); the owner decided on 2026-12-16 that "on the next click" is enough
-- (ADR-0037 question 4).
-- Nothing here precludes a job later: it would call the same sweep.
--
-- WHAT WAS FOUND IS RECORDED, append-only, in erp.lot_alert_log: the lot, the stage, the
-- facility's day it was found on, the expiry and warning period it was judged by, and what the
-- lot held. That is what "once" is asked against, so a lot found when nobody could be told is
-- still found once, and a person given access later is not told of the past. A notification
-- names its alert, as a stock notification names its decision.
--
-- THE SWEEP NEVER HOLDS A BELL. It runs under a transaction-scoped advisory lock taken with
-- pg_try_advisory_xact_lock(): a second bell read while one sweep is in flight skips its own,
-- and the next read finds whatever is left. A blocking lock would queue every bell in the
-- organisation behind one; inserting without one would make two sweeps wait on each other's
-- rows, and deadlock where their lots came in different orders. db-check proves a read is not
-- held.
--
-- The capability is the bell's (0021) and stock's (0020): nothing new to switch on.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

-- ---------------------------------------------------------------------------
-- What the sweep found (L4, I-7) — append-only
-- ---------------------------------------------------------------------------

-- A lot's own key at its facility, for the alert's: an alert is of a lot at the facility it is
-- told at.
create table erp.lot_alert_log (
  alert_id      bigint      generated always as identity constraint lot_alert_log_pkey primary key,
  -- The stage, named as the notification it rings: due within its warning period, or expired.
  kind          text        not null
    constraint lot_alert_kind_is_known check (kind in ('lot_due', 'lot_expired')),
  lot_id        uuid        not null,
  facility_id   uuid        not null,
  item_id       uuid        not null,
  -- The facility's business day the sweep found it on, and what it judged by: the lot's expiry
  -- and the item's warning period then, or none where the item had no rule.
  business_date date        not null,
  expires_on    date        not null,
  warning_days  integer
    constraint lot_alert_warning_days_is_valid check (warning_days between 0 and 365),
  -- What the lot held when it was found, in the item's base unit. A lot holding nothing is not
  -- news: nobody can send it, use it or write it off.
  on_hand       numeric     not null
    constraint lot_alert_held_something check (on_hand > 0 and on_hand = round(on_hand, 6) and on_hand < 1e12),
  found_at      timestamptz not null default now(),
  -- The stage held on the day it was found, as erp.stock_lots() reads a lot's state: expired
  -- after its expiry day; due from its warning period before, through its expiry day.
  constraint lot_alert_stage_held check (
    case kind
      when 'lot_expired' then expires_on < business_date
      else expires_on >= business_date and expires_on - business_date <= coalesce(warning_days, 0)
    end),
  -- Once per lot and stage: whoever reads the bell next finds nothing left to tell.
  constraint lot_alert_once_per_lot_and_stage unique (lot_id, kind),
  -- The target for a notification's key: an alert at its facility, of its kind.
  constraint lot_alert_is_of unique (alert_id, facility_id, kind),
  constraint lot_alert_is_a_lots foreign key (lot_id, facility_id, item_id)
    references erp.stock_lot (lot_id, facility_id, item_id)
);

comment on table erp.lot_alert_log is
  'Append-only record of each lot found due within its warning period, or expired, once per lot and stage, by the sweep the bell runs when read (INV-012, ADR-0037 §7). What the expiry notifications are asked against.';

create index ix_lot_alert_log_facility on erp.lot_alert_log (facility_id, business_date);

create trigger lot_alert_log_append_only
  before update or delete or truncate on erp.lot_alert_log
  for each statement
  execute function erp.lot_log_is_append_only();

-- ---------------------------------------------------------------------------
-- The bell (L4) — 0021's notification, two more kinds, about a lot alert
-- ---------------------------------------------------------------------------

-- Additive (I-10): a column for the new source log, as 0021 says each later module adds, and
-- two kinds that name it. A stock notification names a stock decision and no alert; a lot
-- notification names an alert and no decision.
alter table erp.notification add column lot_alert_id bigint;

alter table erp.notification drop constraint notification_kind_is_known;
alter table erp.notification add constraint notification_kind_is_known
  check (kind in ('stock_below_zero', 'stock_low', 'lot_due', 'lot_expired'));
alter table erp.notification drop constraint notification_names_its_source;
alter table erp.notification add constraint notification_names_its_source
  check ((kind in ('stock_below_zero', 'stock_low')) = (stock_decision_id is not null)
     and (kind in ('lot_due', 'lot_expired')) = (lot_alert_id is not null));
-- At the alert's facility, and of the alert's stage.
alter table erp.notification add constraint notification_at_its_alerts_facility
  foreign key (lot_alert_id, facility_id, kind) references erp.lot_alert_log (alert_id, facility_id, kind);
-- One per person per alert: 0021's key holds for a decision, and a null decision is distinct.
alter table erp.notification add constraint notification_once_per_person_per_alert
  unique (recipient_id, lot_alert_id);
create index notification_by_alert on erp.notification (lot_alert_id, facility_id, kind) where lot_alert_id is not null;

-- 0021's guard, with the new column among what never changes. Otherwise as 0021 wrote it.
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
           new.lot_alert_id, new.data, new.created_at)
          is distinct from
          (old.notification_id, old.seq, old.kind, old.recipient_id, old.facility_id, old.stock_decision_id,
           old.lot_alert_id, old.data, old.created_at) then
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

-- 0022's rule, with the two lot kinds: a lot notification opens the facility's lots, which
-- erp.stock_lots() reads with stock and items there, so it asks those two reads; capability
-- state and grant alike, as for stock below zero.
create or replace function erp.notification_is_open_to(p_person_id uuid, p_kind text, p_facility_id uuid)
returns boolean
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select case p_kind
    when 'stock_below_zero' then
          erp.capability_state_for('inventory.stock', p_facility_id) <> 'hidden'
      and erp.capability_state_for('inventory.items', p_facility_id) <> 'hidden'
      and erp.permission_granted(p_person_id, 'inventory.stock', 'read', p_facility_id)
      and erp.permission_granted(p_person_id, 'inventory.items', 'read', p_facility_id)
    when 'stock_low' then
          erp.capability_state_for('inventory.stock_alerts', p_facility_id) <> 'hidden'
      and erp.capability_state_for('inventory.stock', p_facility_id) <> 'hidden'
      and erp.capability_state_for('inventory.items', p_facility_id) <> 'hidden'
      and erp.permission_granted(p_person_id, 'inventory.stock_alerts', 'read', p_facility_id)
      and erp.permission_granted(p_person_id, 'inventory.stock', 'read', p_facility_id)
      and erp.permission_granted(p_person_id, 'inventory.items', 'read', p_facility_id)
    when 'lot_due' then
          erp.capability_state_for('inventory.stock', p_facility_id) <> 'hidden'
      and erp.capability_state_for('inventory.items', p_facility_id) <> 'hidden'
      and erp.permission_granted(p_person_id, 'inventory.stock', 'read', p_facility_id)
      and erp.permission_granted(p_person_id, 'inventory.items', 'read', p_facility_id)
    when 'lot_expired' then
          erp.capability_state_for('inventory.stock', p_facility_id) <> 'hidden'
      and erp.capability_state_for('inventory.items', p_facility_id) <> 'hidden'
      and erp.permission_granted(p_person_id, 'inventory.stock', 'read', p_facility_id)
      and erp.permission_granted(p_person_id, 'inventory.items', 'read', p_facility_id)
    else false
  end;
$$;

-- ---------------------------------------------------------------------------
-- The sweep (L4) — granted to nobody; the bell's reads call it
-- ---------------------------------------------------------------------------

-- Every lot holding something, with an expiry, at every facility, judged by that facility's own
-- day: expired after its expiry day; due when its expiry is no more than its item's warning
-- period away, 0 where the item has no rule, as erp.stock_lots() reads it. A lot not yet
-- recorded at the stage it has reached is recorded, and whoever may open it then is told: the
-- reader included, since nobody acted. A lot first found expired is told expired only: its
-- warning has passed unheard, and telling it now would say it is still in date.
--
-- Organisation-wide, whoever reads: one click anywhere tells every facility's readers, as a
-- crossing told every reader of the facility it happened at. What a reader is SHOWN stays
-- their own (the routes below).
--
-- Answers how many alerts it recorded: none when another sweep is in flight.
create or replace function erp.sweep_lot_alerts()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_alert erp.lot_alert_log;
  v_made  integer := 0;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('erp.lot_alert_sweep', 0)) then
    return 0;
  end if;

  for v_alert in
    insert into erp.lot_alert_log (kind, lot_id, facility_id, item_id, business_date, expires_on, warning_days, on_hand)
    select s.kind, s.lot_id, s.facility_id, s.item_id, s.today, s.expires_on, s.warning_days, s.on_hand
      from (select l.lot_id, l.facility_id, l.item_id, l.expires_on, l.on_hand, r.warning_days, d.today,
                   case when l.expires_on < d.today then 'lot_expired'
                        when l.expires_on - d.today <= coalesce(r.warning_days, 0) then 'lot_due' end as kind
              from erp.stock_lot l
              join erp.facility f on f.facility_id = l.facility_id
              cross join lateral (select (now() at time zone f.tz_name)::date as today) d
              left join erp.lot_rule r on r.item_id = l.item_id
             where l.on_hand > 0 and l.expires_on is not null) s
     where s.kind is not null
       and not exists (select 1 from erp.lot_alert_log a where a.lot_id = s.lot_id and a.kind = s.kind)
     order by s.lot_id, s.kind
    on conflict on constraint lot_alert_once_per_lot_and_stage do nothing
    returning *
  loop
    v_made := v_made + 1;
    insert into erp.notification (kind, recipient_id, facility_id, lot_alert_id, data)
    select v_alert.kind, p.person_id, v_alert.facility_id, v_alert.alert_id,
           jsonb_build_object('items', jsonb_build_array(jsonb_build_object(
             'item_id', v_alert.item_id, 'on_hand', trim_scale(v_alert.on_hand)::text,
             'lot_id', v_alert.lot_id, 'expires_on', to_char(v_alert.expires_on, 'YYYY-MM-DD'))))
      from erp.person p
     where p.status = 'active'
       and erp.notification_is_open_to(p.person_id, v_alert.kind, v_alert.facility_id)
    on conflict on constraint notification_once_per_person_per_alert do nothing;
  end loop;
  return v_made;
end;
$$;

-- ---------------------------------------------------------------------------
-- The bell's routes — 0021's, sweeping first
-- ---------------------------------------------------------------------------

-- Both now write, so neither is STABLE: a STABLE function runs its statements read-only, and
-- the sweep's INSERT would be refused. Each asks its gate first, as before, so a caller the
-- bell refuses sweeps nothing. Marking read does not sweep: it acts on what was shown.

-- 0022's page, sweeping first, and naming a lot notification's lot: its id, its code read now,
-- and its expiry. Keys only a notification that holds them carries: a stock notification reads
-- exactly as before.
create or replace function erp.list_notifications(
  p_actor_id    uuid,
  p_facility_id uuid,
  p_before_seq  bigint  default null,
  p_limit       integer default 30
)
returns table (
  notification_id uuid, seq bigint, kind text, facility_id uuid, facility_code text, stock_decision_id uuid,
  created_at timestamptz, read_at timestamptz, items jsonb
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
             join erp.item i on i.item_id = (x.value ->> 'item_id')::uuid), '[]'::jsonb)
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

-- 0021's count, sweeping first: the badge is what a person sees before they open the bell, so
-- it is where a lot that crossed overnight is found.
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
       and erp.notification_is_open_to(p_actor_id, n.kind, n.facility_id));
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- 0011's finding: every migration that adds a function revokes PUBLIC's EXECUTE.
revoke execute on all functions in schema erp from public;

-- erp_app gets no privilege on the log and keeps exactly 0021's three routes: not the sweep.
-- erp_read keeps 0002's default SELECT on the log, for reporting.

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

-- Policies mirror grants and never widen them (0008's rule): erp_app has no grant here.
alter table erp.lot_alert_log enable row level security;
alter table erp.lot_alert_log force row level security;
create policy erp_read_all on erp.lot_alert_log for select to erp_read using (true);
