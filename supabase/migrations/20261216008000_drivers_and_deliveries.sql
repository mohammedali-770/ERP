-- 0080 · Drivers and deliveries — who carries a branch order, in what order, and when it was
-- loaded and delivered
--
-- Requirements: INV-014 · INV-016 · IAM-003 · IAM-006 · IAM-P11 · CAP-P02 · CAP-P04 · PRG-014
-- ADR-0005 · ADR-0028 · ADR-0034 · ADR-0090 (proposed) · invariants I-6, I-7, I-8
--
-- Wave 4 of docs/program/feature-gap-plan.md (gaps 53, 54, 55). The warehouse system kept a
-- driver on each order as a column rewritten by hand, had no stop order and no load sheet, and
-- let a driver mark an order delivered from anywhere. Branch orders (0026) already dispatch and
-- receive; this records who carries each one.
--
-- The owner's answers of 2026-12-16 (ADR-0090 §1):
--   W1  THE POSITION IS CHECKED AT THE BRANCH ONLY. A driver's Delivered is accepted only from
--       inside the branch's area (erp.assert_at_facility()), and the position is forgotten when
--       the call returns, as a branch's own receipt is (0026, B5, B6). Loaded is not asked where.
--   W2  A RIGHT OF ITS OWN ASSIGNS. ordering.driver_routes — not dispatch — gives dispatched (or
--       approved) orders to drivers, in stop order, and keeps each driver's usual route.
--   W3  THE DRIVER MARKS LOADED AND DELIVERED; THE BRANCH STILL RECEIVES. Delivered is the
--       driver's arrival, a time for the driver's record; what arrived, short or damaged, is the
--       branch's receipt (0026), as before. Nothing here moves stock.
--   W4  ONE USUAL ROUTE PER DRIVER: the branches in the order the driver visits them. An order
--       assigned without a stop takes its branch's place on that route; the day's stops may be
--       changed freely until loaded.
--
-- A DRIVER is an active person holding ordering.deliveries write organisation-wide, as a
-- technician is (0100): no list of drivers to keep apart from the roles. A driver sees only
-- the stops given to them (IAM-006).
--
-- The module ships HIDDEN, as every module's does.

-- ---------------------------------------------------------------------------
-- A driver's usual route (W4): one decision states the whole route, its stops written once
-- ---------------------------------------------------------------------------

create table erp.driver_route_decision (
  -- UUIDv7, minted by the console (I-1, ADR-0005): the idempotency key.
  decision_id   uuid        primary key,
  seq           bigint      generated always as identity constraint driver_route_decision_seq_key unique,
  driver_id     uuid        not null constraint driver_route_decision_driver_is_a_person
                              references erp.person (person_id) on delete no action,
  -- How many stops the route states: 0 clears it.
  stop_count    integer     not null constraint driver_route_stop_count check (stop_count between 0 and 50),
  note          text        constraint driver_route_note_is_canonical
                              check (note = btrim(note) and length(note) between 1 and 500),
  actor_id      uuid        not null constraint driver_route_decision_actor_is_a_person
                              references erp.person (person_id) on delete no action,
  decided_at    timestamptz not null,
  recorded_at   timestamptz not null default now(),
  constraint driver_route_decision_about unique (decision_id, driver_id)
);

comment on table erp.driver_route_decision is
  'Append-only record of each driver''s usual route (ADR-0090, W4): the whole route, stated at once, by whom and when.';

create index ix_driver_route_decision_driver on erp.driver_route_decision (driver_id, seq);

create table erp.driver_route_stop (
  decision_id   uuid        not null constraint driver_route_stop_of_its_decision
                              references erp.driver_route_decision (decision_id) on delete no action,
  stop_no       integer     not null constraint driver_route_stop_no_is_positive check (stop_no between 1 and 50),
  branch_id     uuid        not null constraint driver_route_stop_branch_exists
                              references erp.facility (facility_id) on delete no action,
  constraint driver_route_stop_pkey primary key (decision_id, stop_no),
  constraint driver_route_stop_once_per_branch unique (decision_id, branch_id)
);

comment on table erp.driver_route_stop is
  'The stops of a usual route (ADR-0090, W4), each branch once, in visiting order. Written once with its decision.';

create table erp.driver_route (
  driver_id          uuid        primary key constraint driver_route_driver_is_a_person
                                   references erp.person (person_id) on delete no action,
  -- I-8: the decision whose stops are the route now.
  as_of_decision_id  uuid        not null constraint driver_route_as_of_decision_id_fkey
                                   references erp.driver_route_decision (decision_id),
  updated_at         timestamptz not null default now(),
  constraint driver_route_stamp_is_its_decision foreign key (as_of_decision_id, driver_id)
    references erp.driver_route_decision (decision_id, driver_id)
);

comment on table erp.driver_route is
  'Each driver''s usual route now (ADR-0090, W4): the decision whose stops are in force. Never deleted; an empty route is a decision of no stops.';

-- ---------------------------------------------------------------------------
-- A delivery: one branch order, carried by one driver (W2, W3)
-- ---------------------------------------------------------------------------

create table erp.delivery_decision (
  decision_id      uuid        primary key,
  seq              bigint      generated always as identity constraint delivery_decision_seq_key unique,
  kind             text        not null
    constraint delivery_decision_kind_is_known
    check (kind in ('delivery_assigned', 'delivery_unassigned', 'delivery_loaded', 'delivery_delivered')),
  branch_order_id  uuid        not null constraint delivery_decision_order_exists
                                 references erp.branch_order (branch_order_id) on delete no action,
  -- The order's two sides, copied, so a reader of the log alone can scope it.
  supplier_id      uuid        not null constraint delivery_decision_supplier_exists
                                 references erp.facility (facility_id) on delete no action,
  branch_id        uuid        not null constraint delivery_decision_branch_exists
                                 references erp.facility (facility_id) on delete no action,
  state            text        not null
    constraint delivery_state_is_known check (state in ('assigned', 'unassigned', 'loaded', 'delivered')),
  -- An assignment's: the driver, the day of the run (a Riyadh calendar day) and the stop.
  driver_id        uuid        constraint delivery_decision_driver_is_a_person
                                 references erp.person (person_id) on delete no action,
  run_date         date,
  stop_no          integer     constraint delivery_stop_no_is_positive check (stop_no between 1 and 999),
  note             text        constraint delivery_note_is_canonical
                                 check (note = btrim(note) and length(note) between 1 and 500),
  actor_id         uuid        not null constraint delivery_decision_actor_is_a_person
                                 references erp.person (person_id) on delete no action,
  decided_at       timestamptz not null,
  recorded_at      timestamptz not null default now(),
  constraint delivery_decision_shape check (
    case kind
      when 'delivery_assigned' then state = 'assigned' and driver_id is not null and run_date is not null
                                    and stop_no is not null
      else driver_id is null and run_date is null and stop_no is null
           and state = case kind when 'delivery_unassigned' then 'unassigned' when 'delivery_loaded' then 'loaded'
                                 else 'delivered' end
    end),
  constraint delivery_decision_two_sides check (branch_id <> supplier_id),
  constraint delivery_decision_about unique (decision_id, branch_order_id),
  constraint delivery_decision_kind_about unique (decision_id, branch_order_id, kind)
);

comment on table erp.delivery_decision is
  'Append-only record of who carries each branch order (ADR-0090): assigned to a driver for a day at a stop, unassigned, loaded and delivered; who and when. The position Delivered was checked against is never kept (W1).';

create index ix_delivery_decision_order on erp.delivery_decision (branch_order_id, seq);

create table erp.delivery (
  branch_order_id      uuid        primary key constraint delivery_order_exists
                                     references erp.branch_order (branch_order_id) on delete no action,
  supplier_id          uuid        not null,
  branch_id            uuid        not null,
  driver_id            uuid        not null constraint delivery_driver_is_a_person
                                     references erp.person (person_id) on delete no action,
  run_date             date        not null,
  stop_no              integer     not null,
  state                text        not null
    constraint delivery_projection_state_is_known check (state in ('assigned', 'unassigned', 'loaded', 'delivered')),
  -- The assignment in force: driver, day and stop.
  assigned_decision_id uuid        not null,
  assigned_kind        text        not null default 'delivery_assigned'
    constraint delivery_assigned_kind check (assigned_kind = 'delivery_assigned'),
  loaded_at            timestamptz,
  delivered_at         timestamptz,
  as_of_decision_id    uuid        not null constraint delivery_as_of_decision_id_fkey
                                     references erp.delivery_decision (decision_id),
  updated_at           timestamptz not null default now(),
  constraint delivery_times_follow_state check (
    (loaded_at is not null) = (state in ('loaded', 'delivered'))
    and (delivered_at is not null) = (state = 'delivered')),
  constraint delivery_stamp_is_its_decision foreign key (as_of_decision_id, branch_order_id)
    references erp.delivery_decision (decision_id, branch_order_id),
  constraint delivery_assigned_by_its_decision foreign key (assigned_decision_id, branch_order_id, assigned_kind)
    references erp.delivery_decision (decision_id, branch_order_id, kind)
);

comment on table erp.delivery is
  'Who carries each branch order now (ADR-0090): the driver, day and stop of its latest assignment, and when it was loaded and delivered. Never deleted.';

create index ix_delivery_run on erp.delivery (driver_id, run_date, stop_no);
create index ix_delivery_supplier on erp.delivery (supplier_id, run_date);

-- ---------------------------------------------------------------------------
-- Guards — bind the owner too
-- ---------------------------------------------------------------------------

create or replace function erp.driver_log_is_append_only()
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
          hint = 'Record a further decision. Who carried an order, and when, is not unmade by deleting the record of it.';
end;
$$;

create trigger driver_route_decision_append_only
  before update or delete or truncate on erp.driver_route_decision
  for each statement execute function erp.driver_log_is_append_only();
create trigger delivery_decision_append_only
  before update or delete or truncate on erp.delivery_decision
  for each statement execute function erp.driver_log_is_append_only();

-- A route's stops are written once with their decision.
create or replace function erp.driver_route_stop_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception 'a route''s stops are written once: state the route again'
    using errcode = 'restrict_violation', constraint = 'driver_route_stop_is_fixed';
end;
$$;

create trigger driver_route_stop_is_fixed
  before update or delete on erp.driver_route_stop
  for each row execute function erp.driver_route_stop_is_fixed();
create trigger driver_route_stop_never_truncated
  before truncate on erp.driver_route_stop
  for each statement execute function erp.driver_route_stop_is_fixed();

-- A driver's route stays that driver's, and is never deleted.
create or replace function erp.driver_route_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated: a route is cleared, by a decision', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'a driver''s route is never deleted: it is cleared, by a decision'
      using errcode = 'restrict_violation', constraint = 'driver_route_never_deleted';
  end if;
  if new.driver_id is distinct from old.driver_id then
    raise exception 'a route stays its driver''s'
      using errcode = 'restrict_violation', constraint = 'driver_route_fixed';
  end if;
  return new;
end;
$$;

create trigger driver_route_is_fixed
  before update or delete on erp.driver_route
  for each row execute function erp.driver_route_is_fixed();
create trigger driver_route_never_truncated
  before truncate on erp.driver_route
  for each statement execute function erp.driver_route_is_fixed();

-- A delivery stays its order's; its state moves only forward: assigned → assigned (again),
-- unassigned or loaded; unassigned → assigned; loaded → delivered. Driver, day and stop change
-- only by an assignment, and nothing changes once loaded but its delivery.
create or replace function erp.delivery_is_fixed()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception '% is never truncated', tg_table_name
      using errcode = 'restrict_violation';
  elsif tg_op = 'DELETE' then
    raise exception 'a delivery is never deleted: it is unassigned, by a decision'
      using errcode = 'restrict_violation', constraint = 'delivery_never_deleted';
  end if;
  if (new.branch_order_id, new.supplier_id, new.branch_id) is distinct from (old.branch_order_id, old.supplier_id, old.branch_id) then
    raise exception 'a delivery stays its order''s'
      using errcode = 'restrict_violation', constraint = 'delivery_fixed';
  end if;
  if not (
       (old.state = 'assigned' and new.state in ('assigned', 'unassigned', 'loaded'))
    or (old.state = 'unassigned' and new.state = 'assigned')
    or (old.state = 'loaded' and new.state = 'delivered')
    or (new.state = old.state and new.as_of_decision_id = old.as_of_decision_id)) then
    raise exception 'a delivery does not go from % to %', old.state, new.state
      using errcode = 'restrict_violation', constraint = 'delivery_state_moves_forward';
  end if;
  if new.state <> 'assigned'
     and (new.driver_id, new.run_date, new.stop_no, new.assigned_decision_id)
         is distinct from (old.driver_id, old.run_date, old.stop_no, old.assigned_decision_id) then
    raise exception 'a delivery''s driver, day and stop change only by an assignment, before it is loaded'
      using errcode = 'restrict_violation', constraint = 'delivery_run_fixed';
  end if;
  return new;
end;
$$;

create trigger delivery_is_fixed
  before update or delete on erp.delivery
  for each row execute function erp.delivery_is_fixed();
create trigger delivery_never_truncated
  before truncate on erp.delivery
  for each statement execute function erp.delivery_is_fixed();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function erp.assert_driver_route_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.driver_route_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.driver_route_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'driver_route_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.driver_routes() to confirm.';
  end if;
end;
$$;

create or replace function erp.assert_delivery_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.delivery_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.delivery_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'delivery_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.delivery_board() or erp.my_deliveries() to confirm.';
  end if;
end;
$$;

-- A driver: an active person holding ordering.deliveries write organisation-wide.
create or replace function erp.is_driver(p_person_id uuid)
returns boolean
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select p_person_id is not null and erp.permission_granted(p_person_id, 'ordering.deliveries', 'write', null);
$$;

-- Today in Riyadh: a run is for a calendar day, never the server's UTC one.
create or replace function erp.delivery_today()
returns date
language sql
stable
set search_path = pg_catalog, pg_temp
as $$
  select (now() at time zone 'Asia/Riyadh')::date;
$$;

-- The note, canonical or absent.
create or replace function erp.delivery_note(p_note text)
returns text
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
declare
  v text := nullif(btrim(p_note), '');
begin
  if length(v) > 500 then
    raise exception 'a note is at most 500 characters'
      using errcode = 'check_violation', constraint = 'delivery_note_is_canonical';
  end if;
  return v;
end;
$$;

-- ---------------------------------------------------------------------------
-- The write routes (CAP-P04, IAM-006)
-- ---------------------------------------------------------------------------

-- A driver's usual route, stated whole: the branches in visiting order, each once, every one an
-- open branch. An empty list clears it. States the decision the route was read at, NULL for a
-- driver who never had one, so two people setting it at once do not overwrite each other.
create or replace function erp.set_driver_route(
  p_decision_id          uuid,
  p_driver_id            uuid,
  p_expected_decision_id uuid,
  p_branch_ids           jsonb,
  p_note                 text,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  r        erp.driver_route;
  v_ids    uuid[];
  v_count  integer;
  v_bad    uuid;
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.driver_routes', 'write', null);
  perform erp.assert_driver_route_decision_is_new(p_decision_id);

  if not erp.is_driver(p_driver_id) then
    raise exception 'a route is a driver''s: an active person who delivers'
      using errcode = 'restrict_violation', constraint = 'driver_route_is_a_drivers';
  end if;
  if p_branch_ids is null or jsonb_typeof(p_branch_ids) <> 'array' then
    raise exception 'a route is a list of branches, empty to clear it'
      using errcode = 'invalid_parameter_value', constraint = 'driver_route_stops_are_a_list';
  end if;
  if exists (select 1 from jsonb_array_elements(p_branch_ids) e
              where jsonb_typeof(e) <> 'string'
                 or e #>> '{}' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    raise exception 'each stop of a route names a branch by its id'
      using errcode = 'invalid_parameter_value', constraint = 'driver_route_stops_are_a_list';
  end if;
  select coalesce(array_agg((e #>> '{}')::uuid order by i), '{}') into v_ids
    from jsonb_array_elements(p_branch_ids) with ordinality as x(e, i);
  v_count := coalesce(array_length(v_ids, 1), 0);
  if v_count > 50 then
    raise exception 'a route has at most 50 stops'
      using errcode = 'check_violation', constraint = 'driver_route_stop_count';
  end if;
  if (select count(distinct b) from unnest(v_ids) b) <> v_count then
    raise exception 'a route visits each branch once'
      using errcode = 'check_violation', constraint = 'driver_route_stop_once_per_branch';
  end if;
  -- Each an open branch, read under share lock so a closure in flight is waited for.
  select b into v_bad from unnest(v_ids) b
   where not exists (select 1 from erp.facility f
                      where f.facility_id = b and f.facility_type = 'branch' and f.status = 'open' for share)
   limit 1;
  if v_bad is not null then
    raise exception 'no open branch %', v_bad
      using errcode = 'no_data_found', constraint = 'driver_route_stop_is_an_open_branch';
  end if;

  -- The stale check, under the route's lock, or the driver's advisory lock for a first route.
  perform pg_advisory_xact_lock(hashtextextended('erp.driver_route:' || p_driver_id::text, 0));
  select x.* into r from erp.driver_route x where x.driver_id = p_driver_id for update;
  if r.as_of_decision_id is distinct from p_expected_decision_id then
    raise exception 'this driver''s route has changed since it was read'
      using errcode = 'restrict_violation', constraint = 'driver_route_stale',
            hint = 'Reload it and set it again.';
  end if;
  if r.driver_id is not null
     and v_ids = coalesce((select array_agg(s.branch_id order by s.stop_no) from erp.driver_route_stop s
                            where s.decision_id = r.as_of_decision_id), '{}') then
    raise exception 'this driver''s route is already that'
      using errcode = 'restrict_violation', constraint = 'driver_route_unchanged';
  end if;
  if r.driver_id is null and v_count = 0 then
    raise exception 'this driver has no route to clear'
      using errcode = 'restrict_violation', constraint = 'driver_route_unchanged';
  end if;

  insert into erp.driver_route_decision (decision_id, driver_id, stop_count, note, actor_id, decided_at)
  values (p_decision_id, p_driver_id, v_count, erp.delivery_note(p_note), p_actor_id, p_decided_at);
  insert into erp.driver_route_stop (decision_id, stop_no, branch_id)
  select p_decision_id, i::integer, b from unnest(v_ids) with ordinality as x(b, i);
  if r.driver_id is null then
    insert into erp.driver_route (driver_id, as_of_decision_id) values (p_driver_id, p_decision_id);
  else
    update erp.driver_route set as_of_decision_id = p_decision_id, updated_at = now() where driver_id = p_driver_id;
  end if;
end;
$$;

-- A branch order given to a driver for a day, at a stop: by someone with driver_routes write at
-- the order's supplier or for the organisation. The order is approved or dispatched; the
-- delivery is new, assigned or unassigned — once loaded it is the driver's. A stop left NULL
-- takes the branch's place on the driver's usual route (W4). The day is not before today.
create or replace function erp.assign_delivery(
  p_decision_id     uuid,
  p_facility_id     uuid,
  p_branch_order_id uuid,
  p_driver_id       uuid,
  p_run_date        date,
  p_stop_no         integer,
  p_note            text,
  p_actor_id        uuid,
  p_decided_at      timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_at   uuid := erp.branch_order_acting_at(p_facility_id);
  o      erp.branch_order;
  d      erp.delivery;
  v_stop integer := p_stop_no;
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.driver_routes', 'write', v_at);
  perform erp.assert_delivery_decision_is_new(p_decision_id);

  -- The order, shared: a cancellation or a dispatch in flight is waited for, not raced.
  select x.* into o from erp.branch_order x
   where x.branch_order_id = p_branch_order_id and (v_at is null or x.supplier_id = v_at)
     for share;
  if not found then
    raise exception 'no branch order %', p_branch_order_id
      using errcode = 'no_data_found', constraint = 'branch_order_exists';
  end if;
  if o.state not in ('approved', 'dispatched') then
    raise exception 'branch order % is %: only an approved or dispatched order is given to a driver', o.number, o.state
      using errcode = 'restrict_violation', constraint = 'delivery_order_is_going_out';
  end if;
  if not erp.is_driver(p_driver_id) then
    raise exception 'an order is given to a driver: an active person who delivers'
      using errcode = 'restrict_violation', constraint = 'delivery_driver_delivers';
  end if;
  if p_run_date is null or p_run_date < erp.delivery_today() then
    raise exception 'a delivery is for a day, not before today'
      using errcode = 'check_violation', constraint = 'delivery_run_date_is_stated';
  end if;
  if v_stop is null then
    select s.stop_no into v_stop
      from erp.driver_route r join erp.driver_route_stop s on s.decision_id = r.as_of_decision_id
     where r.driver_id = p_driver_id and s.branch_id = o.branch_id;
    if v_stop is null then
      raise exception 'this branch is not on the driver''s usual route: state its stop'
        using errcode = 'check_violation', constraint = 'delivery_stop_is_stated';
    end if;
  elsif v_stop not between 1 and 999 then
    raise exception 'a stop is 1 to 999'
      using errcode = 'check_violation', constraint = 'delivery_stop_no_is_positive';
  end if;

  select x.* into d from erp.delivery x where x.branch_order_id = o.branch_order_id for update;
  if d.state in ('loaded', 'delivered') then
    raise exception 'branch order % is already %: it stays with its driver', o.number, d.state
      using errcode = 'restrict_violation', constraint = 'delivery_is_on_its_way';
  end if;
  if d.state = 'assigned' and (d.driver_id, d.run_date, d.stop_no) = (p_driver_id, p_run_date, v_stop) then
    raise exception 'branch order % is already given to that driver, that day, at that stop', o.number
      using errcode = 'restrict_violation', constraint = 'delivery_assignment_unchanged';
  end if;

  insert into erp.delivery_decision (decision_id, kind, branch_order_id, supplier_id, branch_id, state, driver_id,
                                     run_date, stop_no, note, actor_id, decided_at)
  values (p_decision_id, 'delivery_assigned', o.branch_order_id, o.supplier_id, o.branch_id, 'assigned', p_driver_id,
          p_run_date, v_stop, erp.delivery_note(p_note), p_actor_id, p_decided_at);
  if d.branch_order_id is null then
    insert into erp.delivery (branch_order_id, supplier_id, branch_id, driver_id, run_date, stop_no, state,
                              assigned_decision_id, as_of_decision_id)
    values (o.branch_order_id, o.supplier_id, o.branch_id, p_driver_id, p_run_date, v_stop, 'assigned',
            p_decision_id, p_decision_id);
  else
    update erp.delivery
       set driver_id = p_driver_id, run_date = p_run_date, stop_no = v_stop, state = 'assigned',
           assigned_decision_id = p_decision_id, as_of_decision_id = p_decision_id, updated_at = now()
     where branch_order_id = o.branch_order_id;
  end if;
end;
$$;

-- An assignment taken back before loading, by the same right.
create or replace function erp.unassign_delivery(
  p_decision_id     uuid,
  p_facility_id     uuid,
  p_branch_order_id uuid,
  p_note            text,
  p_actor_id        uuid,
  p_decided_at      timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_at uuid := erp.branch_order_acting_at(p_facility_id);
  d    erp.delivery;
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.driver_routes', 'write', v_at);
  perform erp.assert_delivery_decision_is_new(p_decision_id);
  select x.* into d from erp.delivery x
   where x.branch_order_id = p_branch_order_id and (v_at is null or x.supplier_id = v_at)
     for update;
  if not found then
    raise exception 'no delivery of branch order %', p_branch_order_id
      using errcode = 'no_data_found', constraint = 'delivery_exists';
  end if;
  if d.state <> 'assigned' then
    raise exception 'this delivery is %: only an assigned one is taken back', d.state
      using errcode = 'restrict_violation', constraint = 'delivery_not_assigned';
  end if;

  insert into erp.delivery_decision (decision_id, kind, branch_order_id, supplier_id, branch_id, state, note,
                                     actor_id, decided_at)
  values (p_decision_id, 'delivery_unassigned', d.branch_order_id, d.supplier_id, d.branch_id, 'unassigned',
          erp.delivery_note(p_note), p_actor_id, p_decided_at);
  update erp.delivery set state = 'unassigned', as_of_decision_id = p_decision_id, updated_at = now()
   where branch_order_id = d.branch_order_id;
end;
$$;

-- The driver marks an order loaded — once it has been dispatched, so its stock has left — or
-- delivered, from inside the branch's area (W1): the position is checked and forgotten.
-- Another driver's delivery answers as missing (IAM-006).
create or replace function erp.mark_delivery(
  p_decision_id     uuid,
  p_branch_order_id uuid,
  p_kind            text,
  p_latitude        numeric,
  p_longitude       numeric,
  p_accuracy_m      numeric,
  p_actor_id        uuid,
  p_decided_at      timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  d       erp.delivery;
  o       erp.branch_order;
  v_state text;
begin
  if p_kind is null or p_kind not in ('delivery_loaded', 'delivery_delivered') then
    raise exception 'a driver marks an order loaded or delivered'
      using errcode = 'check_violation', constraint = 'delivery_decision_kind_is_known';
  end if;
  perform erp.assert_permitted(p_actor_id, 'ordering.deliveries', 'write', null);
  perform erp.assert_delivery_decision_is_new(p_decision_id);

  select x.* into d from erp.delivery x where x.branch_order_id = p_branch_order_id for update;
  if not found or d.driver_id is distinct from p_actor_id or d.state = 'unassigned' then
    raise exception 'no delivery of branch order % for you', p_branch_order_id
      using errcode = 'no_data_found', constraint = 'delivery_exists';
  end if;
  select x.* into o from erp.branch_order x where x.branch_order_id = d.branch_order_id for share;

  if p_kind = 'delivery_loaded' then
    if d.state <> 'assigned' then
      raise exception 'branch order % is already %', o.number, d.state
        using errcode = 'restrict_violation', constraint = 'delivery_not_assigned';
    end if;
    if o.state <> 'dispatched' then
      raise exception 'branch order % is %: it is loaded once it has been sent', o.number, o.state
        using errcode = 'restrict_violation', constraint = 'delivery_order_not_dispatched';
    end if;
  else
    if d.state <> 'loaded' then
      raise exception 'branch order % is %: it is delivered once loaded', o.number, d.state
        using errcode = 'restrict_violation', constraint = 'delivery_not_loaded';
    end if;
    if o.state not in ('dispatched', 'received') then
      raise exception 'branch order % is %: its dispatch was taken back', o.number, o.state
        using errcode = 'restrict_violation', constraint = 'delivery_order_not_dispatched';
    end if;
    -- W1. At the branch, and nothing kept.
    perform erp.assert_at_facility(d.branch_id, p_latitude, p_longitude, p_accuracy_m);
  end if;

  v_state := case p_kind when 'delivery_loaded' then 'loaded' else 'delivered' end;
  insert into erp.delivery_decision (decision_id, kind, branch_order_id, supplier_id, branch_id, state, actor_id,
                                     decided_at)
  values (p_decision_id, p_kind, d.branch_order_id, d.supplier_id, d.branch_id, v_state, p_actor_id, p_decided_at);
  update erp.delivery
     set state = v_state,
         loaded_at = case when p_kind = 'delivery_loaded' then p_decided_at else loaded_at end,
         delivered_at = case when p_kind = 'delivery_delivered' then p_decided_at else delivered_at end,
         as_of_decision_id = p_decision_id, updated_at = now()
   where branch_order_id = d.branch_order_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The gated reads (CAP-P02, IAM-006)
-- ---------------------------------------------------------------------------

-- Every driver, with their usual route and its stamp: for whoever keeps routes.
create or replace function erp.driver_routes(p_actor_id uuid)
returns table (
  driver_id uuid, employee_number text, full_name_en text, full_name_ar text, route_decision_id uuid, stops jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.driver_routes', 'read', null);
  return query
  select p.person_id, p.employee_number, p.full_name_en, p.full_name_ar, r.as_of_decision_id,
         coalesce((select jsonb_agg(jsonb_build_object('stop_no', s.stop_no, 'branch_id', f.facility_id,
                                                       'code', f.code, 'name_en', f.name_en, 'name_ar', f.name_ar)
                                    order by s.stop_no)
                     from erp.driver_route_stop s join erp.facility f on f.facility_id = s.branch_id
                    where s.decision_id = r.as_of_decision_id), '[]'::jsonb)
    from erp.person p
    left join erp.driver_route r on r.driver_id = p.person_id
   where erp.is_driver(p.person_id)
   order by p.full_name_en, p.person_id;
end;
$$;

-- What a dispatcher plans from: at a supplier (or every supplier, organisation-wide), every
-- order going out — approved or dispatched — and every order already given to a driver for the
-- day, with who carries it.
create or replace function erp.delivery_board(p_actor_id uuid, p_facility_id uuid, p_run_date date)
returns table (
  branch_order_id uuid, number text, order_state text, for_date date, supplier_id uuid, supplier_code text,
  branch_id uuid, branch_code text, branch_name_en text, branch_name_ar text, driver_id uuid,
  driver_name_en text, driver_name_ar text, run_date date, stop_no integer, delivery_state text,
  loaded_at timestamptz, delivered_at timestamptz, as_of_decision_id uuid
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_at uuid := erp.branch_order_acting_at(p_facility_id);
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.driver_routes', 'read', v_at);
  if p_run_date is null then
    raise exception 'a board is for a day: state it'
      using errcode = 'invalid_parameter_value', constraint = 'delivery_run_date_is_stated';
  end if;
  return query
  select o.branch_order_id, o.number, o.state, o.for_date, o.supplier_id, s.code, o.branch_id, b.code, b.name_en,
         b.name_ar, d.driver_id, p.full_name_en, p.full_name_ar, d.run_date, d.stop_no, d.state, d.loaded_at,
         d.delivered_at, d.as_of_decision_id
    from erp.branch_order o
    join erp.facility s on s.facility_id = o.supplier_id
    join erp.facility b on b.facility_id = o.branch_id
    left join erp.delivery d on d.branch_order_id = o.branch_order_id
    left join erp.person p on p.person_id = d.driver_id and d.state <> 'unassigned'
   where (v_at is null or o.supplier_id = v_at)
     and ((o.state in ('approved', 'dispatched') and (d.state is null or d.state = 'unassigned' or d.run_date >= p_run_date))
          or (d.run_date = p_run_date and d.state <> 'unassigned'))
   order by d.driver_id nulls first, d.run_date, d.stop_no, o.number;
end;
$$;

-- What to pick for a driver's run: every pack on the orders given to them that day, from the
-- facility, totalled, in the order's lines in force. Unassigned orders are not on it.
create or replace function erp.picking_sheet(p_actor_id uuid, p_facility_id uuid, p_driver_id uuid, p_run_date date)
returns table (
  item_id uuid, item_code text, item_name_en text, item_name_ar text, item_unit_id uuid, unit_key text,
  quantity numeric, orders bigint
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
declare
  v_at uuid := erp.branch_order_acting_at(p_facility_id);
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.driver_routes', 'read', v_at);
  if p_run_date is null or p_driver_id is null then
    raise exception 'a picking sheet is a driver''s, for a day'
      using errcode = 'invalid_parameter_value', constraint = 'delivery_run_date_is_stated';
  end if;
  return query
  select i.item_id, i.code::text, i.name_en, i.name_ar, l.item_unit_id, l.unit_key, sum(l.quantity),
         count(distinct o.branch_order_id)
    from erp.delivery d
    join erp.branch_order o on o.branch_order_id = d.branch_order_id
    join erp.branch_order_line l on l.decision_id = o.lines_decision_id
    join erp.item i on i.item_id = l.item_id
   where d.driver_id = p_driver_id and d.run_date = p_run_date and d.state <> 'unassigned'
     and (v_at is null or d.supplier_id = v_at)
     and o.state in ('approved', 'dispatched', 'received')
   group by i.item_id, i.code, i.name_en, i.name_ar, l.item_unit_id, l.unit_key
   order by i.code, l.unit_key;
end;
$$;

-- The driver's own day, and no one else's (IAM-006): each stop in order, with its order's lines.
create or replace function erp.my_deliveries(p_actor_id uuid, p_run_date date)
returns table (
  branch_order_id uuid, number text, order_state text, supplier_id uuid, supplier_code text, supplier_name_en text,
  supplier_name_ar text, branch_id uuid, branch_code text, branch_name_en text, branch_name_ar text,
  address_en text, address_ar text, stop_no integer, delivery_state text, loaded_at timestamptz,
  delivered_at timestamptz, lines jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.deliveries', 'read', null);
  if p_run_date is null then
    raise exception 'a run is for a day: state it'
      using errcode = 'invalid_parameter_value', constraint = 'delivery_run_date_is_stated';
  end if;
  return query
  select o.branch_order_id, o.number, o.state, s.facility_id, s.code, s.name_en, s.name_ar, b.facility_id, b.code,
         b.name_en, b.name_ar, b.address_en, b.address_ar, d.stop_no, d.state, d.loaded_at, d.delivered_at,
         coalesce((select jsonb_agg(jsonb_build_object('line_no', l.line_no, 'item_id', i.item_id, 'item_code', i.code,
                                                       'item_name_en', i.name_en, 'item_name_ar', i.name_ar,
                                                       'item_unit_id', l.item_unit_id, 'unit_key', l.unit_key,
                                                       'quantity', l.quantity::text)
                                    order by l.line_no)
                     from erp.branch_order_line l join erp.item i on i.item_id = l.item_id
                    where l.decision_id = o.lines_decision_id), '[]'::jsonb)
    from erp.delivery d
    join erp.branch_order o on o.branch_order_id = d.branch_order_id
    join erp.facility s on s.facility_id = d.supplier_id
    join erp.facility b on b.facility_id = d.branch_id
   where d.driver_id = p_actor_id and d.run_date = p_run_date and d.state <> 'unassigned'
   order by d.stop_no, o.number;
end;
$$;

-- How each driver did over a period [from, to): stops given, loaded and delivered; how many of
-- the deliveries the branch found something short or damaged on; and the minutes from loaded to
-- delivered, on average. A period is 1 to 366 days.
create or replace function erp.driver_performance(p_actor_id uuid, p_from date, p_to date)
returns table (
  driver_id uuid, full_name_en text, full_name_ar text, stops bigint, loaded bigint, delivered bigint,
  with_differences bigint, average_minutes integer
)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'ordering.driver_routes', 'read', null);
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > 366 then
    raise exception 'a period is 1 to 366 days'
      using errcode = 'invalid_parameter_value', constraint = 'delivery_period';
  end if;
  return query
  select d.driver_id, p.full_name_en, p.full_name_ar,
         count(*),
         count(*) filter (where d.state in ('loaded', 'delivered')),
         count(*) filter (where d.state = 'delivered'),
         count(*) filter (where d.state = 'delivered' and exists (
           select 1 from erp.branch_order_decision r
             join erp.branch_order_receipt_line rl on rl.decision_id = r.decision_id
            where r.branch_order_id = d.branch_order_id and r.kind = 'order_received'
              and not exists (select 1 from erp.branch_order_decision x where x.reverses_decision_id = r.decision_id)
              and (rl.short_quantity > 0 or rl.damaged_quantity > 0))),
         (avg(extract(epoch from d.delivered_at - d.loaded_at) / 60) filter (where d.state = 'delivered'))::integer
    from erp.delivery d
    join erp.branch_order o on o.branch_order_id = d.branch_order_id
    join erp.person p on p.person_id = d.driver_id
   where d.state <> 'unassigned' and d.run_date >= p_from and d.run_date < p_to
     and o.state not in ('cancelled', 'rejected')
   group by d.driver_id, p.full_name_en, p.full_name_ar
   order by p.full_name_en, d.driver_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The capabilities (CAP-P01) — registered here, and hidden — and the two roles
-- ---------------------------------------------------------------------------

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('ordering.driver_routes', 'Driver routes', 'مسارات السائقين',
   array['INV-014', 'IAM-006', 'PRG-014'], false, timestamptz '2026-12-16 00:00:00+00'),
  ('ordering.deliveries', 'Deliveries (drivers)', 'التوصيل (السائقون)',
   array['INV-014', 'IAM-006', 'IAM-P11', 'PRG-014'], false, timestamptz '2026-12-16 00:00:00+00');

-- The dispatcher (W2) keeps routes and gives orders to drivers; the driver sees and marks their
-- own stops. A real database needs both, as much as the administrator.
insert into erp.role (role_key, name_en, name_ar, protected, created_at) values
  ('dispatcher', 'Dispatcher', 'منسق التوصيل', false, timestamptz '2026-12-16 00:00:00+00'),
  ('driver',     'Driver',     'سائق',         false, timestamptz '2026-12-16 00:00:00+00');

insert into erp.role_permission (role_key, capability_key, action) values
  ('administrator', 'ordering.driver_routes', 'read'),
  ('administrator', 'ordering.driver_routes', 'write'),
  ('dispatcher',    'ordering.driver_routes', 'read'),
  ('dispatcher',    'ordering.driver_routes', 'write'),
  ('driver',        'ordering.deliveries',    'read'),
  ('driver',        'ordering.deliveries',    'write');

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.set_driver_route(uuid, uuid, uuid, jsonb, text, uuid, timestamptz),
  erp.assign_delivery(uuid, uuid, uuid, uuid, date, integer, text, uuid, timestamptz),
  erp.unassign_delivery(uuid, uuid, uuid, text, uuid, timestamptz),
  erp.mark_delivery(uuid, uuid, text, numeric, numeric, numeric, uuid, timestamptz),
  erp.driver_routes(uuid),
  erp.delivery_board(uuid, uuid, date),
  erp.picking_sheet(uuid, uuid, uuid, date),
  erp.my_deliveries(uuid, date),
  erp.driver_performance(uuid, date, date)
to erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['driver_route_decision', 'driver_route_stop', 'driver_route', 'delivery_decision',
                           'delivery'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;
