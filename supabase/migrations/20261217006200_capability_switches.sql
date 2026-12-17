-- 0172 · Capability switches — the administrator opens and closes modules from the console
--
-- Requirements: CAP-P02 · CAP-P03 · CAP-P04 · CAP-P07 · CAP-P08 · IAM-008
-- ADR-0130 §6 · ADR-0010 (capability registry) · invariants I-1, I-7
--
-- Every module is registered hidden by its migration, and only the synthetic seed opens one. In
-- a database built with no seed, the first release's (ADR-0130), every module stays hidden until
-- someone records a decision. 0010 built that decision, erp.decide_capability(), with the checks
-- the registry needs (an administrator who holds platform.capability_admin write, CAP-P08's
-- protected capabilities, CAP-P07's dependants), but no edge function or screen ever called it:
-- the switch-on of each module was to be a migration naming its pilot facility, and five such migrations were written
-- and held (PRs #48, #53, #58, #63, #68). None could work on the clean start: a migration runs
-- before any facility or administrator exists, so it could name neither.
--
-- THE OWNER'S ANSWER (2026-12-17): the administrator switches each module on, or off, from the
-- console, logged with their name. So this adds the three routes a page needs:
--
--   erp.list_capabilities()       every capability, its state organisation-wide and at each
--                                 facility that has its own, what it depends on, and the open
--                                 facilities a state may be set at;
--   erp.capability_history()      one capability's decisions, newest first, with who took them;
--   erp.set_capability_state()    one decision, through erp.decide_capability(), unchanged.
--
-- WHAT THE ROUTE ADDS to 0010's checks, each a refusal by name:
--   capability_exists             no such capability (P0002);
--   capability_state_is_known     a state outside 0010's five (check_violation);
--   capability_facility_is_open   a facility that does not exist or is closed (P0002 / 23001);
--   capability_stale              the state at that scope moved since the page read it: the form
--                                 states the decision it read, null where none was ever taken;
--   capability_state_unchanged    the state asked is the one in force at that scope;
--   capability_is_protected, capability_is_needed
--                                 0010's own CAP-P08 and CAP-P07 refusals, asked first so they
--                                 carry a name: 0010 raises them with none;
--   capability_needs_its_dependencies
--                                 CAP-P07 the other way round: a module is opened (pilot or
--                                 enabled) only where everything it depends on admits new work,
--                                 so production is not opened where stock is hidden.
-- A retry is answered on capability_decision_pkey, under an advisory lock on the decision id,
-- as every log's assert_*_decision_is_new() does. Two changes at one scope are taken one at a
-- time, under an advisory lock on the capability and scope, so the stamp is read after the lock.
--
-- WHO MAY: platform.capability_admin, read to list and write to change, organisation-wide.
-- 0011 gives both to the administrator alone. The capability is protected (CAP-P08), so this
-- page can never close itself.

-- No `set local search_path` here: migrations are applied outside a transaction block.
-- Every name below is schema-qualified instead.

create or replace function erp.assert_capability_decision_is_new(p_decision_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('erp.capability_decision:' || p_decision_id::text, 0));
  if exists (select 1 from erp.capability_decision d where d.decision_id = p_decision_id) then
    raise exception 'decision % is already recorded', p_decision_id
      using errcode = 'unique_violation', constraint = 'capability_decision_pkey',
            hint = 'A retry of a call that already succeeded. Read erp.capability_history() to confirm.';
  end if;
end;
$$;

revoke all on function erp.assert_capability_decision_is_new(uuid) from public;

-- Every capability, with its state at each scope that has one, and the facilities a state may be
-- set at. `decision_id` is the stamp a change states.
create or replace function erp.list_capabilities(p_actor_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'platform.capability_admin', 'read', null);
  return jsonb_build_object(
    'capabilities', coalesce((
      select jsonb_agg(jsonb_build_object(
               'capability_key', c.capability_key, 'name_en', c.name_en, 'name_ar', c.name_ar,
               'protected', c.protected, 'requirement_refs', to_jsonb(c.requirement_refs),
               'state', erp.capability_state_for(c.capability_key, null),
               'decision_id', (select s.as_of_decision_id from erp.capability_state s
                               where s.capability_key = c.capability_key
                                 and s.facility_id = erp.capability_org_scope()),
               'facilities', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'facility_id', s.facility_id, 'code', f.code, 'name_en', f.name_en, 'name_ar', f.name_ar,
                          'state', s.state, 'decision_id', s.as_of_decision_id)
                        order by f.code collate "C")
                 from erp.capability_state s
                 join erp.facility f on f.facility_id = s.facility_id
                 where s.capability_key = c.capability_key), '[]'::jsonb),
               'depends_on', coalesce((
                 select jsonb_agg(d.depends_on_key order by d.depends_on_key collate "C")
                 from erp.capability_depends_on d where d.capability_key = c.capability_key), '[]'::jsonb),
               'needed_by', coalesce((
                 select jsonb_agg(d.capability_key order by d.capability_key collate "C")
                 from erp.capability_depends_on d where d.depends_on_key = c.capability_key), '[]'::jsonb))
             order by c.capability_key collate "C")
      from erp.capability c), '[]'::jsonb),
    'facilities', coalesce((
      select jsonb_agg(jsonb_build_object(
               'facility_id', f.facility_id, 'code', f.code, 'name_en', f.name_en, 'name_ar', f.name_ar,
               'facility_type', f.facility_type)
             order by f.code collate "C")
      from erp.facility f where f.status = 'open'), '[]'::jsonb));
end;
$$;

-- One capability's decisions, newest first. A migration's are the system's; the seed's name the
-- seeded administrator.
create or replace function erp.capability_history(p_actor_id uuid, p_capability_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  perform erp.assert_permitted(p_actor_id, 'platform.capability_admin', 'read', null);
  if not exists (select 1 from erp.capability c where c.capability_key = p_capability_key) then
    raise exception 'no capability %', p_capability_key using errcode = 'no_data_found', constraint = 'capability_exists';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'decision_id', d.decision_id, 'facility_id', d.facility_id,
             'facility_code', f.code, 'facility_name_en', f.name_en, 'facility_name_ar', f.name_ar,
             'state', d.state, 'reason', d.reason, 'actor_type', d.actor_type,
             'actor_name_en', a.full_name_en, 'actor_name_ar', a.full_name_ar,
             'decided_at', d.decided_at)
           order by d.recorded_at desc, d.decided_at desc)
    from erp.capability_decision d
    left join erp.facility f on f.facility_id = d.facility_id
    left join erp.person a on a.person_id = d.actor_id
    where d.capability_key = p_capability_key), '[]'::jsonb);
end;
$$;

-- One decision at one scope: a facility, or the organisation when p_facility_id is null. The
-- form states the decision it read at that scope, null where the scope never had one.
create or replace function erp.set_capability_state(
  p_decision_id          uuid,
  p_capability_key       text,
  p_facility_id          uuid,
  p_state                text,
  p_expected_decision_id uuid,
  p_reason               text,
  p_actor_id             uuid,
  p_decided_at           timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_scope   uuid := coalesce(p_facility_id, erp.capability_org_scope());
  v_current uuid;
  v_missing text;
begin
  perform erp.assert_permitted(p_actor_id, 'platform.capability_admin', 'write', null);
  perform erp.assert_capability_decision_is_new(p_decision_id);

  if not exists (select 1 from erp.capability c where c.capability_key = p_capability_key) then
    raise exception 'no capability %', p_capability_key using errcode = 'no_data_found', constraint = 'capability_exists';
  end if;
  if p_state is null or p_state not in ('hidden', 'pilot', 'enabled', 'read_only', 'withdrawn') then
    raise exception 'a capability is hidden, pilot, enabled, read only or withdrawn, not %', coalesce(p_state, 'nothing')
      using errcode = 'check_violation', constraint = 'capability_state_is_known';
  end if;
  if p_facility_id is not null then
    if not exists (select 1 from erp.facility f where f.facility_id = p_facility_id) then
      raise exception 'no facility %', p_facility_id using errcode = 'no_data_found', constraint = 'capability_facility_is_open';
    end if;
    if exists (select 1 from erp.facility f where f.facility_id = p_facility_id and f.status <> 'open') then
      raise exception 'facility % is closed: a capability is set only at an open facility', p_facility_id
        using errcode = 'restrict_violation', constraint = 'capability_facility_is_open';
    end if;
  end if;

  -- One change at a scope at a time; the stamp is read under the lock.
  perform pg_advisory_xact_lock(hashtextextended('erp.capability_state:' || p_capability_key || ':' || v_scope::text, 0));
  select s.as_of_decision_id into v_current
  from erp.capability_state s where s.capability_key = p_capability_key and s.facility_id = v_scope;
  if v_current is distinct from p_expected_decision_id then
    raise exception 'capability % has changed here since it was read', p_capability_key
      using errcode = 'restrict_violation', constraint = 'capability_stale',
            hint = 'Read the capability again, then decide.';
  end if;
  if exists (select 1 from erp.capability_state s
              where s.capability_key = p_capability_key and s.facility_id = v_scope and s.state = p_state)
     or (v_current is null and p_state = 'hidden' and p_facility_id is null) then
    raise exception 'capability % is already % here', p_capability_key, p_state
      using errcode = 'restrict_violation', constraint = 'capability_state_unchanged';
  end if;

  -- CAP-P08 and CAP-P07 as 0010 checks them, asked here first so each refusal carries its name:
  -- 0010 raises both without one, which the edge could only answer as "not permitted".
  if p_state <> 'enabled'
     and exists (select 1 from erp.capability c where c.capability_key = p_capability_key and c.protected) then
    raise exception 'capability % is protected and stays on (CAP-P08)', p_capability_key
      using errcode = 'restrict_violation', constraint = 'capability_is_protected';
  end if;
  if p_state not in ('enabled', 'pilot') then
    select d.capability_key into v_missing
    from erp.capability_depends_on d
    where d.depends_on_key = p_capability_key
      and erp.capability_admits_new_work(d.capability_key, v_scope)
    order by d.capability_key collate "C"
    limit 1;
    if v_missing is not null then
      raise exception 'capability % cannot be set % here while % depends on it and is open (CAP-P07)',
        p_capability_key, p_state, v_missing
        using errcode = 'restrict_violation', constraint = 'capability_is_needed';
    end if;
  end if;

  -- CAP-P07, the other way round: nothing is opened where what it needs is not.
  if p_state in ('pilot', 'enabled') then
    select d.depends_on_key into v_missing
    from erp.capability_depends_on d
    where d.capability_key = p_capability_key
      and not erp.capability_admits_new_work(d.depends_on_key, v_scope)
    order by d.depends_on_key collate "C"
    limit 1;
    if v_missing is not null then
      raise exception 'capability % needs % open here first', p_capability_key, v_missing
        using errcode = 'restrict_violation', constraint = 'capability_needs_its_dependencies';
    end if;
  end if;

  perform erp.decide_capability(p_decision_id, p_capability_key, p_facility_id, p_state, p_reason,
                                p_actor_id, 'administrator', p_decided_at);
end;
$$;

revoke all on function erp.list_capabilities(uuid) from public;
revoke all on function erp.capability_history(uuid, text) from public;
revoke all on function erp.set_capability_state(uuid, text, uuid, text, uuid, text, uuid, timestamptz) from public;

grant execute on function
  erp.list_capabilities(uuid),
  erp.capability_history(uuid, text),
  erp.set_capability_state(uuid, text, uuid, text, uuid, text, uuid, timestamptz)
to erp_app;

comment on function erp.set_capability_state(uuid, text, uuid, text, uuid, text, uuid, timestamptz) is
  'ADR-0130 §6. The console''s one route to a capability decision: stated against the decision read at its scope, opened only where its dependencies are, and recorded by erp.decide_capability() as the administrator''s.';
