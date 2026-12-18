-- 0360 · Lazywait staff — the ERP gives an employee number to staff Lazywait gives none
--
-- Requirements: IAM-001 · IAM-008 · IAM-P05 · PRG-014
-- ADR-0121 (employee numbers addendum) · ADR-0120 · invariants I-1, I-8
--
-- 0160 skipped every Lazywait employee whose number was missing or not 1 to 10 digits, and one
-- whose number another Lazywait employee of the brand was already linked by. Lazywait's real
-- staff list (read 2026-12-18) has a number for almost nobody, so a night added nobody. The owner
-- chose (2026-12-18, decision card): THE ERP GIVES THE NEXT FREE NUMBER.
--
-- What changes, and only this:
--   a new Lazywait employee with no usable number is ADDED under the next number free in the
--     range kept for Lazywait, 900001 to 999999: one above the highest in that range already
--     held, by anyone, or 900001. Six digits starting 9, so it reads apart from numbers typed by
--     hand, which run from 1 in the seed and the company's own lists;
--   a number another Lazywait employee of the brand is already linked by is likewise given a
--     fresh one, rather than skipped: Lazywait holds two people under it, and only one is ours;
--   the line says so: outcome 'added' with reason 'employee_number_given', so the night's list
--     on the Lazywait page shows whose number came from the ERP;
--   the range used up is skipped and listed as 'employee_numbers_used_up', never guessed past.
-- What does not: a usable number Lazywait gives is used as it is; a number already an ERP
-- person's and not yet linked still LINKS to that person; a link, once made, keeps its person and
-- so its number for good; nobody given a number holds a role or a PIN; no name, still skipped.
--
-- The number is read under the sync's own locks (the connection's row lock and 0011's protected
-- roles lock), so two syncs never give one number. A person added by hand at the same moment with
-- a number in the range is refused by 0011's unique number and the night fails whole, to run
-- again the next night: the range is the ERP's own, and nobody is expected to type in it.
--
-- No `set local search_path` here: migrations are applied outside a transaction block.

-- ---------------------------------------------------------------------------
-- The line's new reasons
-- ---------------------------------------------------------------------------

alter table erp.lazywait_staff_line_log drop constraint lazywait_staff_line_reason_is_known;
alter table erp.lazywait_staff_line_log add constraint lazywait_staff_line_reason_is_known check (reason in ('employee_number_unreadable', 'employee_number_taken', 'name_missing', 'keeps_a_protected_role', 'employee_number_given', 'employee_numbers_used_up'));

alter table erp.lazywait_staff_line_log drop constraint lazywait_staff_line_shape;
alter table erp.lazywait_staff_line_log add constraint lazywait_staff_line_shape check (
  case outcome
    when 'linked'  then reason is null and person_id is not null and identity_decision_id is null
    when 'skipped' then reason is not null and reason <> 'employee_number_given' and identity_decision_id is null
    when 'added'   then (reason is null or reason = 'employee_number_given')
                        and person_id is not null and identity_decision_id is not null
    else reason is null and person_id is not null and identity_decision_id is not null
  end);

-- ---------------------------------------------------------------------------
-- The next number free in Lazywait's range
-- ---------------------------------------------------------------------------

-- One above the highest number held in 900001 to 999999, or 900001; null once 999999 is held.
-- Granted to nobody: only the sync below asks it, under its locks.
create or replace function erp.next_lazywait_employee_number()
returns text
language sql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
  select case when n > 999999 then null else n::text end
    from (select coalesce(max(p.employee_number::integer), 900000) + 1 as n
            from erp.person p
           where p.employee_number ~ '^9[0-9]{5}$') x;
$$;

comment on function erp.next_lazywait_employee_number() is
  'The next employee number free in the range the ERP keeps for Lazywait staff Lazywait gives no number (900001 to 999999, ADR-0121 employee numbers addendum), or null once it is used up.';

-- ---------------------------------------------------------------------------
-- The sync, as 0160's, giving a number where Lazywait gives none usable
-- ---------------------------------------------------------------------------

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
  v_given    boolean;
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
    v_given := false;
    if v_number is not null and v_number ~ '^[0-9]{1,10}$' then
      select p.person_id into v_person from erp.person p where p.employee_number = v_number;
      if v_person is not null and exists (select 1 from erp.lazywait_employee e
                                           where e.brand_id = p_brand_id and e.person_id = v_person) then
        -- Lazywait gave two employees one number: the second is not that person, so is given one.
        v_person := null;
        v_given := true;
      end if;
    else
      -- No number, or not 1 to 10 digits: the ERP gives the next one free (owner, 2026-12-18).
      v_given := true;
    end if;
    if v_person is null and v_en is null then
      v_reason := 'name_missing';
    elsif v_given then
      v_number := erp.next_lazywait_employee_number();
      if v_number is null then
        v_reason := 'employee_numbers_used_up';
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
      values (p_sync_id, v_line, p_brand_id, r.lw_id, 'added',
              case when v_given then 'employee_number_given' end, v_person, v_decision);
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

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema erp from public;
revoke execute on function erp.next_lazywait_employee_number() from erp_app;

grant execute on function erp.sync_lazywait_staff(uuid, uuid, uuid, jsonb, timestamptz) to erp_app;
