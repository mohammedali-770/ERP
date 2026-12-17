-- 0160 · Lazywait staff — the ERP's people kept in step with Lazywait's staff list each night
--
-- Requirements: IAM-001 · IAM-008 · IAM-009 · IAM-P05 · IAM-P06 · CAP-P08 · PRG-014
-- ADR-0005 · ADR-0120 · ADR-0121 (proposed) · invariants I-1, I-8
--
-- 0120 connects a brand to Lazywait's MCP server and pulls its till sales each night. The owner
-- asked on 2026-12-17 for the most use of that connection before the first release, staff first,
-- and answered (ADR-0121 E1): NIGHTLY AND AUTOMATIC — new staff become ERP people, and leavers are
-- switched off. Nobody added here can sign in: a person signs in only with a PIN and acts only
-- through a role, and both stay an administrator's to give (0011).
--
-- WHAT A NIGHT DOES, for each brand connected (the edge reads Lazywait's whole staff list first,
-- and sends nothing if it could not read it whole):
--   a Lazywait employee not yet linked is LINKED to the ERP person with the same employee number,
--     or ADDED as a new person through 0011's own route, erp.create_person(), at the branch the
--     Lazywait branch is matched to (0120's L3), or at none;
--   a linked person no longer on the list, and linked from no other brand, is SWITCHED OFF
--     (suspended) through 0011's erp.change_person_status(), so 0011's guard still keeps every
--     protected role held. A person is one for the whole organisation: one who moved to another
--     brand's list is that brand's to keep;
--   a person this sync switched off who is on the list again is SWITCHED ON again. A person an
--     administrator switched off stays as the administrator left them.
-- Every step is recorded as by whoever connected Lazywait (0120's L1), so 0011 asks them for write
-- on identity administration, and a right taken away stops the sync.
--
-- What is not done, and why:
--   a name already in the ERP is never rewritten: a person's name is the administrator's;
--   an employee number that is not 1 to 10 digits, or one already the ERP's under another
--     Lazywait employee, or no name at all, is SKIPPED and listed by line, never guessed at;
--   a night that would switch off more than half of the people Lazywait keeps active is refused
--     whole and recorded failed (`too_many_leavers`): a list cut short must not empty the ERP;
--   nothing personal is kept here beyond what erp.person already keeps: the logs hold ids.
--
-- No `set local search_path` here: migrations are applied outside a transaction block.

-- ---------------------------------------------------------------------------
-- The syncs — append-only, one row per brand per night
-- ---------------------------------------------------------------------------

create table erp.lazywait_staff_sync_log (
  -- UUIDv7, minted by the edge for each brand it syncs: the idempotency key.
  sync_id                uuid        primary key,
  seq                    bigint      generated always as identity constraint lazywait_staff_sync_log_seq_key unique,
  brand_id               uuid        not null,
  connection_decision_id uuid        not null,
  outcome                text        not null
    constraint lazywait_staff_sync_outcome_is_known check (outcome in ('synced', 'failed')),
  reason                 text
    constraint lazywait_staff_sync_reason_is_known
    check (reason in ('signed_out', 'lazywait_unreachable', 'lazywait_refused', 'lazywait_answer_unreadable',
                      'too_many_staff', 'too_many_leavers', 'refused_by_identity')),
  -- How many staff Lazywait listed. What came of them is the sync's lines, counted when read.
  staff_count            integer     not null constraint lazywait_staff_sync_count_is_bounded
                                       check (staff_count between 0 and 5000),
  -- The connection's actor: whoever every step is recorded as by (0120's L1).
  actor_id               uuid        not null constraint lazywait_staff_sync_log_actor_is_a_person
                                       references erp.person (person_id) on delete no action,
  started_at             timestamptz not null,
  recorded_at            timestamptz not null default now(),
  constraint lazywait_staff_sync_of_its_connection foreign key (connection_decision_id, brand_id)
    references erp.lazywait_connection_decision (decision_id, brand_id),
  constraint lazywait_staff_sync_shape check (
    case outcome when 'synced' then reason is null else reason is not null end),
  constraint lazywait_staff_sync_of_brand unique (sync_id, brand_id)
);

comment on table erp.lazywait_staff_sync_log is
  'Append-only record of every night''s staff sync from Lazywait (ADR-0121): under which connection and how many staff Lazywait listed, or why it failed, in our words. What it did to whom is erp.lazywait_staff_line_log.';

create index ix_lazywait_staff_sync_log_brand on erp.lazywait_staff_sync_log (brand_id, seq);

-- What each sync did to whom: one line per employee it changed or skipped. Ids only.
create table erp.lazywait_staff_line_log (
  sync_id              uuid        not null,
  line_no              integer     not null check (line_no between 1 and 10000),
  brand_id             uuid        not null,
  lazywait_employee_id text        not null
    constraint lazywait_staff_line_employee_is_canonical check (lazywait_employee_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  outcome              text        not null
    constraint lazywait_staff_line_outcome_is_known
    check (outcome in ('added', 'linked', 'switched_off', 'switched_on', 'skipped')),
  reason               text
    constraint lazywait_staff_line_reason_is_known
    check (reason in ('employee_number_unreadable', 'employee_number_taken', 'name_missing',
                      'keeps_a_protected_role')),
  person_id            uuid        constraint lazywait_staff_line_person_exists
                                     references erp.person (person_id) on delete no action,
  -- The identity decision the step made: 0011's own, on its own log.
  identity_decision_id uuid        constraint lazywait_staff_line_identity_decision_exists
                                     references erp.identity_decision (decision_id) on delete no action,
  recorded_at          timestamptz not null default now(),
  primary key (sync_id, line_no),
  constraint lazywait_staff_line_of_its_sync foreign key (sync_id, brand_id)
    references erp.lazywait_staff_sync_log (sync_id, brand_id),
  constraint lazywait_staff_line_shape check (
    case outcome
      when 'linked'  then reason is null and person_id is not null and identity_decision_id is null
      when 'skipped' then reason is not null and identity_decision_id is null
      else reason is null and person_id is not null and identity_decision_id is not null
    end)
);

comment on table erp.lazywait_staff_line_log is
  'Append-only record of what each staff sync did to whom (ADR-0121): the Lazywait employee, the ERP person and the identity decision it made, or why it skipped them. Ids only: names stay on erp.person.';

create index ix_lazywait_staff_line_person on erp.lazywait_staff_line_log (person_id) where person_id is not null;

-- A Lazywait employee and the ERP person they are, linked once, for good.
create table erp.lazywait_employee (
  brand_id             uuid        not null,
  lazywait_employee_id text        not null
    constraint lazywait_employee_id_is_canonical check (lazywait_employee_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  person_id            uuid        not null constraint lazywait_employee_person_exists
                                     references erp.person (person_id) on delete no action,
  -- I-8: the sync that linked them.
  as_of_sync_id        uuid        not null constraint lazywait_employee_stamp_exists
                                     references erp.lazywait_staff_sync_log (sync_id) on delete no action,
  primary key (brand_id, lazywait_employee_id),
  constraint lazywait_employee_once_per_brand unique (brand_id, person_id),
  constraint lazywait_employee_linked_by_a_sync foreign key (as_of_sync_id, brand_id)
    references erp.lazywait_staff_sync_log (sync_id, brand_id)
);

comment on table erp.lazywait_employee is
  'Which ERP person each Lazywait employee is (ADR-0121), linked by the sync named, once and for good: a person is never deleted (IAM-P06), so neither is the link.';

-- ---------------------------------------------------------------------------
-- Guard triggers — they bind every writer, the owner included
-- ---------------------------------------------------------------------------

create trigger lazywait_staff_sync_log_append_only
  before update or delete or truncate on erp.lazywait_staff_sync_log
  for each statement execute function erp.lazywait_log_is_append_only();
create trigger lazywait_staff_line_log_append_only
  before update or delete or truncate on erp.lazywait_staff_line_log
  for each statement execute function erp.lazywait_log_is_append_only();

create or replace function erp.lazywait_employee_is_kept()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception 'a Lazywait employee''s link to an ERP person is written once and kept (ADR-0121): % denied', tg_op
    using errcode = 'restrict_violation';
end;
$$;

create trigger lazywait_employee_is_kept
  before update or delete on erp.lazywait_employee
  for each row execute function erp.lazywait_employee_is_kept();
create trigger lazywait_employee_never_truncated
  before truncate on erp.lazywait_employee
  for each statement execute function erp.lazywait_employee_is_kept();

-- ---------------------------------------------------------------------------
-- The routes
-- ---------------------------------------------------------------------------

create or replace function erp.assert_lazywait_staff_sync_is_new(p_sync_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (select 1 from erp.lazywait_staff_sync_log s where s.sync_id = p_sync_id) then
    raise exception 'this Lazywait staff sync is already recorded'
      using errcode = 'unique_violation', constraint = 'lazywait_staff_sync_log_pkey';
  end if;
end;
$$;

-- The identity decision a sync's line makes, worked out from the sync and the line, so the same
-- line names the same decision; and the person a Lazywait employee becomes.
create or replace function erp.lazywait_staff_decision_id(p_sync_id uuid, p_line_no integer)
returns uuid
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select md5('erp.lazywait_staff_decision:' || p_sync_id::text || ':' || p_line_no::text)::uuid;
$$;

create or replace function erp.lazywait_person_id(p_brand_id uuid, p_lazywait_employee_id text)
returns uuid
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select md5('erp.lazywait_person:' || p_brand_id::text || ':' || p_lazywait_employee_id)::uuid;
$$;

-- A brand's staff, as Lazywait listed them whole, brought into the ERP as by the connection's
-- actor. p_staff is every current employee Lazywait listed:
--   [{"lazywait_employee_id": text, "employee_number": text | null, "name_en": text | null,
--     "name_ar": text | null, "lazywait_branch_id": text | null}]
-- Answers {"added": n, "linked": n, "switched_off": n, "switched_on": n, "skipped": n}.
create or replace function erp.sync_lazywait_staff(
  p_sync_id                uuid,
  p_brand_id               uuid,
  p_connection_decision_id uuid,
  p_staff                  jsonb,
  p_started_at             timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c          erp.lazywait_connection;
  v_bad      record;
  r          record;
  v_line     integer := 0;
  v_number   text;
  v_en       text;
  v_ar       text;
  v_person   uuid;
  v_decision uuid;
  v_facility uuid;
  v_active   integer;
  v_leaving  integer;
  v_added    integer := 0;
  v_linked   integer := 0;
  v_off      integer := 0;
  v_on       integer := 0;
  v_skipped  integer := 0;
  v_reason   text;
  v_seen     text[];
begin
  c := erp.lock_lazywait_connection(p_brand_id);
  if c.brand_id is null or c.status <> 'connected' or c.as_of_decision_id is distinct from p_connection_decision_id then
    raise exception 'this Lazywait connection has been replaced or ended'
      using errcode = 'restrict_violation', constraint = 'lazywait_connection_stale';
  end if;
  perform erp.assert_permitted(c.connected_by, 'sales.lazywait', 'read', null);
  perform erp.assert_permitted(c.connected_by, 'platform.identity_admin', 'write', null);
  perform erp.assert_lazywait_staff_sync_is_new(p_sync_id);
  -- 0011's own lock: who holds a protected role does not move while this runs.
  perform pg_advisory_xact_lock(hashtext('erp.protected_roles'));

  if p_staff is null or jsonb_typeof(p_staff) <> 'array' or jsonb_array_length(p_staff) > 5000 then
    raise exception 'a staff sync lists Lazywait''s staff, 0 to 5000 of them'
      using errcode = 'check_violation', constraint = 'lazywait_staff_are_a_list';
  end if;
  select x.n into v_bad
    from jsonb_array_elements(p_staff) with ordinality as x(v, n)
   where jsonb_typeof(x.v) <> 'object'
      or coalesce(jsonb_typeof(x.v -> 'lazywait_employee_id'), '') <> 'string'
      or (x.v ->> 'lazywait_employee_id') !~ '^[A-Za-z0-9_-]{1,64}$'
      or coalesce(jsonb_typeof(x.v -> 'employee_number'), 'null') not in ('string', 'null')
      or coalesce(jsonb_typeof(x.v -> 'name_en'), 'null') not in ('string', 'null')
      or coalesce(jsonb_typeof(x.v -> 'name_ar'), 'null') not in ('string', 'null')
      or length(coalesce(x.v ->> 'name_en', '')) > 200
      or length(coalesce(x.v ->> 'name_ar', '')) > 200
      or length(coalesce(x.v ->> 'employee_number', '')) > 64
      or coalesce(jsonb_typeof(x.v -> 'lazywait_branch_id'), 'null') not in ('string', 'null')
      or (x.v ->> 'lazywait_branch_id') !~ '^[A-Za-z0-9_-]{1,64}$'
   order by x.n limit 1;
  if found then
    raise exception 'Lazywait employee %: an id, a number, two names and a branch, each text or null', v_bad.n
      using errcode = 'check_violation', constraint = 'lazywait_staff_are_a_list';
  end if;
  if (select count(distinct x.v ->> 'lazywait_employee_id') from jsonb_array_elements(p_staff) x(v))
     <> jsonb_array_length(p_staff) then
    raise exception 'a staff sync lists each Lazywait employee once'
      using errcode = 'check_violation', constraint = 'lazywait_staff_are_a_list';
  end if;

  select array_agg(x.v ->> 'lazywait_employee_id') into v_seen from jsonb_array_elements(p_staff) x(v);
  v_seen := coalesce(v_seen, array[]::text[]);

  -- A list cut short must not empty the ERP: more than half of the active linked people at once
  -- is refused whole, and recorded so somebody looks.
  select count(*) filter (where p.status = 'active'),
         count(*) filter (where p.status = 'active' and not (e.lazywait_employee_id = any (v_seen)))
    into v_active, v_leaving
    from erp.lazywait_employee e
    join erp.person p on p.person_id = e.person_id
   where e.brand_id = p_brand_id
     and not exists (select 1 from erp.lazywait_employee o where o.person_id = e.person_id and o.brand_id <> p_brand_id);
  if v_leaving > 0 and v_leaving * 2 > v_active then
    insert into erp.lazywait_staff_sync_log (sync_id, brand_id, connection_decision_id, outcome, reason,
                                             staff_count, actor_id, started_at)
    values (p_sync_id, p_brand_id, p_connection_decision_id, 'failed', 'too_many_leavers',
            jsonb_array_length(p_staff), c.connected_by, p_started_at);
    return jsonb_build_object('outcome', 'failed', 'reason', 'too_many_leavers');
  end if;

  -- The sync's own row first: every line and link names it.
  insert into erp.lazywait_staff_sync_log (sync_id, brand_id, connection_decision_id, outcome, reason,
                                           staff_count, actor_id, started_at)
  values (p_sync_id, p_brand_id, p_connection_decision_id, 'synced', null,
          jsonb_array_length(p_staff), c.connected_by, p_started_at);

  -- Those on the list: link or add the new, switch on again those this sync's kind switched off.
  for r in
    select x.n, x.v ->> 'lazywait_employee_id' as lw_id, btrim(x.v ->> 'employee_number') as number,
           nullif(btrim(x.v ->> 'name_en'), '') as name_en, nullif(btrim(x.v ->> 'name_ar'), '') as name_ar,
           x.v ->> 'lazywait_branch_id' as lw_branch, e.person_id as linked
      from jsonb_array_elements(p_staff) with ordinality as x(v, n)
      left join erp.lazywait_employee e
        on e.brand_id = p_brand_id and e.lazywait_employee_id = x.v ->> 'lazywait_employee_id'
     order by x.n
  loop
    if r.linked is not null then
      -- Back on the list: switched on again only if a sync switched them off and nothing since.
      if exists (select 1 from erp.person p
                   join erp.lazywait_staff_line_log l
                     on l.identity_decision_id = p.as_of_decision_id and l.outcome = 'switched_off'
                  where p.person_id = r.linked and p.status = 'suspended') then
        v_line := v_line + 1;
        v_decision := erp.lazywait_staff_decision_id(p_sync_id, v_line);
        perform erp.change_person_status(v_decision, r.linked, 'active',
                                         'Back on Lazywait''s staff list.', c.connected_by, p_started_at);
        insert into erp.lazywait_staff_line_log (sync_id, line_no, brand_id, lazywait_employee_id, outcome,
                                                 reason, person_id, identity_decision_id)
        values (p_sync_id, v_line, p_brand_id, r.lw_id, 'switched_on', null, r.linked, v_decision);
        v_on := v_on + 1;
      end if;
      continue;
    end if;

    v_number := r.number;
    v_en := coalesce(r.name_en, r.name_ar);
    v_ar := coalesce(r.name_ar, r.name_en);
    v_reason := null;
    v_person := null;
    if v_number is null or v_number !~ '^[0-9]{1,10}$' then
      v_reason := 'employee_number_unreadable';
    else
      select p.person_id into v_person from erp.person p where p.employee_number = v_number;
      if v_person is not null and exists (select 1 from erp.lazywait_employee e
                                           where e.brand_id = p_brand_id and e.person_id = v_person) then
        v_reason := 'employee_number_taken';
      elsif v_person is null and v_en is null then
        v_reason := 'name_missing';
      end if;
    end if;

    v_line := v_line + 1;
    if v_reason is not null then
      insert into erp.lazywait_staff_line_log (sync_id, line_no, brand_id, lazywait_employee_id, outcome,
                                               reason, person_id, identity_decision_id)
      values (p_sync_id, v_line, p_brand_id, r.lw_id, 'skipped', v_reason, v_person, null);
      v_skipped := v_skipped + 1;
    elsif v_person is not null then
      -- Already in the ERP under this number: linked as they are, nothing rewritten.
      insert into erp.lazywait_employee (brand_id, lazywait_employee_id, person_id, as_of_sync_id)
      values (p_brand_id, r.lw_id, v_person, p_sync_id);
      insert into erp.lazywait_staff_line_log (sync_id, line_no, brand_id, lazywait_employee_id, outcome,
                                               reason, person_id, identity_decision_id)
      values (p_sync_id, v_line, p_brand_id, r.lw_id, 'linked', null, v_person, null);
      v_linked := v_linked + 1;
    else
      v_person := erp.lazywait_person_id(p_brand_id, r.lw_id);
      v_decision := erp.lazywait_staff_decision_id(p_sync_id, v_line);
      select lb.facility_id into v_facility
        from erp.lazywait_branch lb
       where lb.brand_id = p_brand_id and lb.lazywait_branch_id = r.lw_branch;
      perform erp.create_person(v_decision, v_person, v_number, v_en, v_ar, v_facility,
                                'Added from Lazywait''s staff list.', c.connected_by, p_started_at);
      insert into erp.lazywait_employee (brand_id, lazywait_employee_id, person_id, as_of_sync_id)
      values (p_brand_id, r.lw_id, v_person, p_sync_id);
      insert into erp.lazywait_staff_line_log (sync_id, line_no, brand_id, lazywait_employee_id, outcome,
                                               reason, person_id, identity_decision_id)
      values (p_sync_id, v_line, p_brand_id, r.lw_id, 'added', null, v_person, v_decision);
      v_added := v_added + 1;
      v_facility := null;
    end if;
  end loop;

  -- Those no longer on the list, and on no other brand's: switched off, unless that would leave a
  -- protected role unheld. A person is organisation-wide, so one another brand links is its to keep.
  for r in
    select e.lazywait_employee_id as lw_id, e.person_id
      from erp.lazywait_employee e
      join erp.person p on p.person_id = e.person_id
     where e.brand_id = p_brand_id and p.status = 'active' and not (e.lazywait_employee_id = any (v_seen))
       and not exists (select 1 from erp.lazywait_employee o where o.person_id = e.person_id and o.brand_id <> p_brand_id)
     order by e.lazywait_employee_id collate "C"
  loop
    v_line := v_line + 1;
    v_decision := erp.lazywait_staff_decision_id(p_sync_id, v_line);
    begin
      perform erp.change_person_status(v_decision, r.person_id, 'suspended',
                                       'No longer on Lazywait''s staff list.', c.connected_by, p_started_at);
      insert into erp.lazywait_staff_line_log (sync_id, line_no, brand_id, lazywait_employee_id, outcome,
                                               reason, person_id, identity_decision_id)
      values (p_sync_id, v_line, p_brand_id, r.lw_id, 'switched_off', null, r.person_id, v_decision);
      v_off := v_off + 1;
    exception when restrict_violation then
      -- 0011's CAP-P08: the last active holder of a protected role stays on, and is listed.
      insert into erp.lazywait_staff_line_log (sync_id, line_no, brand_id, lazywait_employee_id, outcome,
                                               reason, person_id, identity_decision_id)
      values (p_sync_id, v_line, p_brand_id, r.lw_id, 'skipped', 'keeps_a_protected_role', r.person_id, null);
      v_skipped := v_skipped + 1;
    end;
  end loop;

  return jsonb_build_object('outcome', 'synced', 'added', v_added, 'linked', v_linked, 'switched_off', v_off,
                            'switched_on', v_on, 'skipped', v_skipped);
end;
$$;

-- A sync that could not finish, recorded in our words, under the connection it ran under.
create or replace function erp.record_lazywait_staff_failure(
  p_sync_id                uuid,
  p_brand_id               uuid,
  p_connection_decision_id uuid,
  p_reason                 text,
  p_started_at             timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c erp.lazywait_connection;
begin
  c := erp.lock_lazywait_connection(p_brand_id);
  if c.brand_id is null or c.as_of_decision_id is distinct from p_connection_decision_id then
    raise exception 'this Lazywait connection has been replaced'
      using errcode = 'restrict_violation', constraint = 'lazywait_connection_stale';
  end if;
  perform erp.assert_permitted(c.connected_by, 'sales.lazywait', 'read', null);
  perform erp.assert_lazywait_staff_sync_is_new(p_sync_id);
  if p_reason is null or p_reason not in ('signed_out', 'lazywait_unreachable', 'lazywait_refused',
                                          'lazywait_answer_unreadable', 'too_many_staff', 'refused_by_identity') then
    raise exception 'a failed staff sync says why, in one of the edge''s words'
      using errcode = 'check_violation', constraint = 'lazywait_staff_sync_reason_is_known';
  end if;
  insert into erp.lazywait_staff_sync_log (sync_id, brand_id, connection_decision_id, outcome, reason,
                                           staff_count, actor_id, started_at)
  values (p_sync_id, p_brand_id, p_connection_decision_id, 'failed', p_reason, 0, c.connected_by, p_started_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- The reads — for whoever administers people
-- ---------------------------------------------------------------------------

-- The syncs of a brand, newest first, paged by seq.
create or replace function erp.lazywait_staff_syncs(p_actor_id uuid, p_brand_id uuid, p_before bigint, p_limit integer)
returns table (seq bigint, sync_id uuid, outcome text, reason text, staff_count integer, added_count integer,
               linked_count integer, switched_off_count integer, switched_on_count integer,
               skipped_count integer, actor_id uuid, started_at timestamptz, recorded_at timestamptz)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'platform.identity_admin', 'read', null);
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'a page is 1 to 200 syncs'
      using errcode = 'check_violation', constraint = 'lazywait_staff_syncs_page_is_bounded';
  end if;
  return query
  select s.seq, s.sync_id, s.outcome, s.reason, s.staff_count,
         (select count(*)::integer from erp.lazywait_staff_line_log l where l.sync_id = s.sync_id and l.outcome = 'added'),
         (select count(*)::integer from erp.lazywait_staff_line_log l where l.sync_id = s.sync_id and l.outcome = 'linked'),
         (select count(*)::integer from erp.lazywait_staff_line_log l where l.sync_id = s.sync_id and l.outcome = 'switched_off'),
         (select count(*)::integer from erp.lazywait_staff_line_log l where l.sync_id = s.sync_id and l.outcome = 'switched_on'),
         (select count(*)::integer from erp.lazywait_staff_line_log l where l.sync_id = s.sync_id and l.outcome = 'skipped'),
         s.actor_id, s.started_at, s.recorded_at
    from erp.lazywait_staff_sync_log s
   where s.brand_id = p_brand_id and (p_before is null or s.seq < p_before)
   order by s.seq desc
   limit p_limit;
end;
$$;

-- What one sync did to whom, with the person's name and number as they stand now.
create or replace function erp.lazywait_staff_lines(p_actor_id uuid, p_sync_id uuid)
returns table (line_no integer, lazywait_employee_id text, outcome text, reason text, person_id uuid,
               employee_number text, full_name_en text, full_name_ar text)
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'platform.identity_admin', 'read', null);
  return query
  select l.line_no, l.lazywait_employee_id, l.outcome, l.reason, l.person_id, p.employee_number,
         p.full_name_en, p.full_name_ar
    from erp.lazywait_staff_line_log l
    left join erp.person p on p.person_id = l.person_id
   where l.sync_id = p_sync_id
   order by l.line_no;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;

grant execute on function
  erp.sync_lazywait_staff(uuid, uuid, uuid, jsonb, timestamptz),
  erp.record_lazywait_staff_failure(uuid, uuid, uuid, text, timestamptz),
  erp.lazywait_staff_syncs(uuid, uuid, bigint, integer),
  erp.lazywait_staff_lines(uuid, uuid)
to erp_app;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['lazywait_staff_sync_log', 'lazywait_staff_line_log', 'lazywait_employee'] loop
    execute format('alter table erp.%I enable row level security', t);
    execute format('alter table erp.%I force row level security', t);
    execute format('create policy erp_read_all on erp.%I for select to erp_read using (true)', t);
  end loop;
end
$$;
