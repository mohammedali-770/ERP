-- pgTAP · role administration: an administrator makes roles, chooses what each may do, and gives them to people
--
-- 0060 (ADR-0070). Every change to a role is a decision in erp.role_decision, with what it granted
-- or revoked in erp.role_permission_log; erp.role_permission is what the routes ask. The owner's
-- answers: R1 roles, permissions and assigning roles to people; R2 the Administrator role may be
-- given more and never loses its administration; R3 a role is retired once nobody holds it.
-- Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 150 to 320: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- Who: the administrator (…0900), a cashier (…0901). Where: BR-001 (…0401), WH-001 (…0403).
--
-- Fixture ids are …0e60NN, a range no seed row and no other suite uses.

begin;
select plan(45);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

-- A permission list in the shape the routes take: 'cap:action,cap:action'.
create function pg_temp.perms(p text) returns jsonb language sql immutable as $f$
  select coalesce(jsonb_agg(jsonb_build_object('capability_key', split_part(x, ':', 1), 'action', split_part(x, ':', 2))), '[]'::jsonb)
  from unnest(string_to_array(nullif(p, ''), ',')) x
$f$;

create function pg_temp.make(p_id text, p_key text, p_perms text default '', p_actor text default '900') returns void language sql as $f$
  select erp.create_role(pg_temp.u(p_id), p_key, 'Role ' || p_key, 'دور ' || p_key, pg_temp.perms(p_perms),
           'testing', pg_temp.u(p_actor), now())
$f$;

create function pg_temp.change(p_id text, p_key text, p_grant text, p_revoke text, p_actor text default '900') returns void language sql as $f$
  select erp.change_role_permissions(pg_temp.u(p_id), p_key, pg_temp.perms(p_grant), pg_temp.perms(p_revoke),
           'testing', pg_temp.u(p_actor), now())
$f$;

create function pg_temp.give(p_id text, p_person text, p_key text, p_facility text default null) returns void language sql as $f$
  select erp.grant_role(pg_temp.u(p_id), pg_temp.u(p_person), p_key, pg_temp.u(p_facility), 'testing', pg_temp.u('900'), now())
$f$;

create function pg_temp.take(p_id text, p_person text, p_key text, p_facility text default null) returns void language sql as $f$
  select erp.revoke_role(pg_temp.u(p_id), pg_temp.u(p_person), p_key, pg_temp.u(p_facility), 'testing', pg_temp.u('900'), now())
$f$;

-- A role's permissions as text, in order.
create function pg_temp.held(p_key text) returns text language sql stable as $f$
  select coalesce(string_agg(capability_key || ':' || action, ',' order by capability_key collate "C", action collate "C"), '')
  from erp.role_permission where role_key = p_key
$f$;

create function pg_temp.refusal(variadic p_sql text[]) returns text language plpgsql as $f$
declare
  s text;
  v_state text;
  v_constraint text;
begin
  foreach s in array p_sql loop execute s; end loop;
  raise exception 'no refusal' using errcode = 'P0099';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name;
  if v_state = 'P0099' then return 'none'; end if;
  return v_state || ' ' || coalesce(nullif(v_constraint, ''), '-');
end
$f$;

create function pg_temp.after(p_read text, variadic p_sql text[]) returns text language plpgsql as $f$
declare
  s text;
  v_out text;
  v_state text;
  v_constraint text;
begin
  foreach s in array p_sql loop execute s; end loop;
  execute p_read into v_out;
  raise exception 'roll back' using errcode = 'P0099';
exception
  when sqlstate 'P0099' then
    return v_out;
  when others then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name;
    return 'refused ' || v_state || ' ' || coalesce(nullif(v_constraint, ''), '-');
end
$f$;

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select has_table('erp', 'role_decision', 'the role decision log exists');
select has_table('erp', 'role_permission_log', 'the log of what each decision granted or revoked exists');
select ok(has_function_privilege('erp_app', 'erp.create_role(uuid,text,text,text,jsonb,text,uuid,timestamptz)', 'EXECUTE')
          and has_function_privilege('erp_app', 'erp.change_role_permissions(uuid,text,jsonb,jsonb,text,uuid,timestamptz)', 'EXECUTE')
          and has_function_privilege('erp_app', 'erp.list_roles(uuid)', 'EXECUTE')
          and has_function_privilege('erp_app', 'erp.list_people(uuid)', 'EXECUTE'),
  'the runtime may call the routes and the reads');
select ok(not has_table_privilege('erp_app', 'erp.role_decision', 'SELECT, INSERT, UPDATE, DELETE')
          and not has_table_privilege('erp_app', 'erp.role_permission_log', 'SELECT, INSERT, UPDATE, DELETE')
          and not has_table_privilege('erp_app', 'erp.role', 'INSERT, UPDATE, DELETE')
          and not has_table_privilege('erp_app', 'erp.role_permission', 'INSERT, UPDATE, DELETE'),
  'the runtime writes no role table directly');
select ok(not has_function_privilege('public', 'erp.create_role(uuid,text,text,text,jsonb,text,uuid,timestamptz)', 'EXECUTE'),
  'PUBLIC may not call the routes');

-- ---------------------------------------------------------------------------
-- Making a role, and what it may do
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$ select r.name_en || '|' || r.status || '|' || pg_temp.held('shift_lead') from erp.role r where r.role_key = 'shift_lead' $$,
    $$ select pg_temp.make('e6001', 'shift_lead', 'inventory.items:read,inventory.stock:write') $$),
  'Role shift_lead|active|inventory.items:read,inventory.stock:write', 'a role is made with the permissions it starts with');

select is(pg_temp.after(
    $$ select string_agg(d.kind || ':' || l.capability_key || ':' || l.action || ':' || l.change, ' ' order by l.capability_key)
         from erp.role_decision d join erp.role_permission_log l using (decision_id) where d.role_key = 'shift_lead' $$,
    $$ select pg_temp.make('e6001', 'shift_lead', 'inventory.items:read,inventory.stock:write') $$),
  'role_created:inventory.items:read:granted role_created:inventory.stock:write:granted',
  'the decision records each permission it granted');

select is(pg_temp.after($$ select pg_temp.held('shift_lead') $$,
    $$ select pg_temp.make('e6001', 'shift_lead', 'inventory.items:read,inventory.stock:write') $$,
    $$ select pg_temp.change('e6002', 'shift_lead', 'inventory.items:write,inventory.stock:read', 'inventory.items:read') $$),
  'inventory.items:write,inventory.stock:read,inventory.stock:write', 'one change grants and revokes several at once');

select is(pg_temp.after($$ select erp.permission_granted(pg_temp.u('901'), 'inventory.items', 'write', pg_temp.u('403'))::text
                           || '/' || erp.permission_granted(pg_temp.u('901'), 'inventory.items', 'write', pg_temp.u('401'))::text $$,
    $$ select pg_temp.make('e6001', 'shift_lead', 'inventory.items:write') $$,
    $$ select pg_temp.give('e6002', '901', 'shift_lead', '403') $$),
  'true/false', 'CONTROL: a role made here grants what it holds, only where it is given (IAM-006)');

select is(pg_temp.after($$ select erp.permission_granted(pg_temp.u('901'), 'inventory.items', 'write', pg_temp.u('403'))::text $$,
    $$ select pg_temp.make('e6001', 'shift_lead', 'inventory.items:write') $$,
    $$ select pg_temp.give('e6002', '901', 'shift_lead', '403') $$,
    $$ select pg_temp.change('e6003', 'shift_lead', '', 'inventory.items:write') $$),
  'false', 'CONTROL: a permission revoked from a role is gone from everyone who holds it');

-- ---------------------------------------------------------------------------
-- Refusals
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$ select pg_temp.make('e6001', 'shift_lead', '', '901') $$),
  '23001 -', 'CONTROL: someone without identity administration makes no role');
select is(pg_temp.refusal($$ select pg_temp.make('e6001', 'shift_lead') $$, $$ select pg_temp.change('e6002', 'shift_lead', 'inventory.items:read', '', '901') $$),
  '23001 -', 'nor changes one');
select is(pg_temp.refusal($$ select pg_temp.make('e6001', 'Shift Lead') $$),
  '23514 role_key_is_well_formed', 'a key is lower case, a letter first');
select is(pg_temp.refusal($$ select pg_temp.make('e6001', 'new') $$),
  '23514 role_key_is_well_formed', 'no role is called new, the console''s creation page');
select is(pg_temp.refusal($$ select pg_temp.make('e6001', 'accountant') $$),
  '23505 role_key_is_taken', 'a key is used once');
select is(pg_temp.refusal($$ select pg_temp.make('e6001', 'shift_lead', 'inventory.nothing:read') $$),
  '23514 role_permission_log_capability_exists', 'a permission is on a registered capability');
select is(pg_temp.refusal($$ select pg_temp.make('e6001', 'shift_lead', 'inventory.items:delete') $$),
  '23514 role_permission_log_action_is_known', 'an action is read, write or approve');
select is(pg_temp.refusal($$ select pg_temp.make('e6001', 'shift_lead', 'inventory.items:read,inventory.items:read') $$),
  '23514 role_permission_named_once', 'a permission is named once');
select is(pg_temp.refusal($$ select erp.create_role(pg_temp.u('e6001'), 'shift_lead', ' ', 'دور', '[]'::jsonb, 'testing', pg_temp.u('900'), now()) $$),
  '23514 role_decision_names_are_short', 'a role has both its names');
select is(pg_temp.refusal($$ select erp.create_role(pg_temp.u('e6001'), 'shift_lead', 'Lead', 'دور', '[]'::jsonb, ' ', pg_temp.u('900'), now()) $$),
  '23514 role_decision_reason_is_stated', 'a reason is stated');
select is(pg_temp.refusal($$ select pg_temp.make('e6001', 'shift_lead') $$, $$ select pg_temp.make('e6001', 'other_role') $$),
  '23505 role_decision_pkey', 'a retry is answered as a retry, whatever it now says');
select is(pg_temp.refusal($$ select pg_temp.make('e6001', 'shift_lead', 'inventory.items:read') $$,
                          $$ select pg_temp.change('e6002', 'shift_lead', 'inventory.items:read', '') $$),
  '23001 role_permission_unchanged', 'a permission already held is refused by name, so the form reads the role again');
select is(pg_temp.refusal($$ select pg_temp.make('e6001', 'shift_lead') $$,
                          $$ select pg_temp.change('e6002', 'shift_lead', '', 'inventory.items:read') $$),
  '23001 role_permission_unchanged', 'and so is one revoked that is not held');
select is(pg_temp.refusal($$ select pg_temp.make('e6001', 'shift_lead', 'inventory.items:read') $$,
                          $$ select pg_temp.change('e6002', 'shift_lead', 'inventory.items:write', 'inventory.items:write') $$),
  '23514 role_permission_named_once', 'a permission is not granted and revoked at once');
select is(pg_temp.refusal($$ select pg_temp.make('e6001', 'shift_lead') $$, $$ select pg_temp.change('e6002', 'shift_lead', '', '') $$),
  '23514 role_permissions_are_a_list', 'a change changes something');
select is(pg_temp.refusal($$ select pg_temp.change('e6002', 'no_such_role', 'inventory.items:read', '') $$),
  'P0002 role_exists', 'a role that does not exist is not found');

-- ---------------------------------------------------------------------------
-- The Administrator role (R2)
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$ select (pg_temp.held('administrator') like '%sales.till_sales:approve%')::text $$,
    $$ select pg_temp.change('e6001', 'administrator', 'sales.till_sales:approve', '') $$),
  'true', 'the Administrator role may be given more');
select is(pg_temp.refusal($$ select pg_temp.change('e6001', 'administrator', '', 'platform.identity_admin:write') $$),
  '23001 role_keeps_its_administration', 'CONTROL: and never loses its administration (CAP-P08)');
select is(pg_temp.refusal($$ select erp.retire_role(pg_temp.u('e6001'), 'administrator', 'testing', pg_temp.u('900'), now()) $$),
  '23001 role_keeps_its_administration', 'nor is it retired');
select is(pg_temp.after($$ select (pg_temp.held('administrator') like '%sales.till_sales:approve%')::text $$,
    $$ select pg_temp.change('e6001', 'administrator', 'sales.till_sales:approve', '') $$,
    $$ select pg_temp.change('e6002', 'administrator', '', 'sales.till_sales:approve') $$),
  'false', 'what it was given beyond its administration can be taken back');

-- ---------------------------------------------------------------------------
-- Renaming and retiring (R3)
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$ select name_en || '|' || name_ar from erp.role where role_key = 'shift_lead' $$,
    $$ select pg_temp.make('e6001', 'shift_lead') $$,
    $$ select erp.rename_role(pg_temp.u('e6002'), 'shift_lead', 'Supervisor', 'مشرف', 'testing', pg_temp.u('900'), now()) $$),
  'Supervisor|مشرف', 'a role is renamed, its key kept');
select is(pg_temp.refusal($$ select pg_temp.make('e6001', 'shift_lead') $$,
    $$ select erp.rename_role(pg_temp.u('e6002'), 'shift_lead', 'Role shift_lead', 'دور shift_lead', 'testing', pg_temp.u('900'), now()) $$),
  '23001 role_unchanged', 'a rename that changes nothing is refused by name');
select is(pg_temp.refusal($$ select pg_temp.make('e6001', 'shift_lead') $$, $$ select pg_temp.give('e6002', '901', 'shift_lead', '403') $$,
    $$ select erp.retire_role(pg_temp.u('e6003'), 'shift_lead', 'testing', pg_temp.u('900'), now()) $$),
  '23001 role_is_held', 'CONTROL: a role someone holds is not retired');
select is(pg_temp.after($$ select status from erp.role where role_key = 'shift_lead' $$,
    $$ select pg_temp.make('e6001', 'shift_lead') $$, $$ select pg_temp.give('e6002', '901', 'shift_lead', '403') $$,
    $$ select pg_temp.take('e6003', '901', 'shift_lead', '403') $$,
    $$ select erp.retire_role(pg_temp.u('e6004'), 'shift_lead', 'testing', pg_temp.u('900'), now()) $$),
  'retired', 'once nobody holds it, it is retired');
select is(pg_temp.refusal($$ select pg_temp.make('e6001', 'shift_lead') $$,
    $$ select erp.retire_role(pg_temp.u('e6002'), 'shift_lead', 'testing', pg_temp.u('900'), now()) $$,
    $$ select pg_temp.give('e6003', '901', 'shift_lead') $$),
  '23001 role_is_retired', 'a retired role is given to nobody');
select is(pg_temp.refusal($$ select pg_temp.make('e6001', 'shift_lead') $$,
    $$ select erp.retire_role(pg_temp.u('e6002'), 'shift_lead', 'testing', pg_temp.u('900'), now()) $$,
    $$ select pg_temp.change('e6003', 'shift_lead', 'inventory.items:read', '') $$),
  '23001 role_is_retired', 'and nothing more is decided about it');

-- ---------------------------------------------------------------------------
-- Giving roles to people
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$ select pg_temp.give('e6001', '901', 'accountant') $$, $$ select pg_temp.give('e6001', '901', 'accountant') $$),
  '23505 identity_decision_pkey', 'a retried grant is answered as a retry');
select is(pg_temp.refusal($$ select pg_temp.give('e6001', '901', 'accountant') $$, $$ select pg_temp.give('e6002', '901', 'accountant') $$),
  '23001 person_role_unchanged', 'a role already held there is refused by name');
select is(pg_temp.refusal($$ select pg_temp.take('e6001', '901', 'accountant') $$),
  '23001 person_role_unchanged', 'a role not held is not taken');

-- ---------------------------------------------------------------------------
-- The reads
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$ select erp.list_roles(pg_temp.u('901')) $$), '23001 -',
  'CONTROL: someone without identity administration reads no roles');
select is(pg_temp.after(
    $$ select r->>'name_en' || '|' || (r->>'holders') || '|' || jsonb_array_length(r->'permissions')
         from jsonb_array_elements(erp.list_roles(pg_temp.u('900'))->'roles') r where r->>'role_key' = 'shift_lead' $$,
    $$ select pg_temp.make('e6001', 'shift_lead', 'inventory.items:read') $$,
    $$ select pg_temp.give('e6002', '901', 'shift_lead', '403') $$),
  'Role shift_lead|1|1', 'roles are listed with how many hold them and what they may do');
select is(pg_temp.after(
    $$ select string_agg(h->>'kind', ',' order by ord) from jsonb_array_elements(erp.role_history(pg_temp.u('900'), 'shift_lead')) with ordinality as x(h, ord) $$,
    $$ select pg_temp.make('e6001', 'shift_lead', 'inventory.items:read') $$,
    $$ select pg_temp.change('e6002', 'shift_lead', 'inventory.items:write', '') $$),
  'permissions_changed,role_created', 'a role''s history is newest first');
select is(pg_temp.after(
    $$ select string_agg((r->>'role_key') || '@' || coalesce(r->>'facility_id', 'org'), ',')
         from jsonb_array_elements(erp.list_people(pg_temp.u('900'))) p, jsonb_array_elements(p->'roles') r
        where p->>'person_id' = pg_temp.u('901')::text and r->>'role_key' = 'shift_lead' $$,
    $$ select pg_temp.make('e6001', 'shift_lead') $$,
    $$ select pg_temp.give('e6002', '901', 'shift_lead', '403') $$),
  'shift_lead@' || pg_temp.u('403')::text, 'people are listed with the roles they hold and where');

-- ---------------------------------------------------------------------------
-- The record stays
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$ select pg_temp.make('e6001', 'shift_lead') $$, $$ delete from erp.role_decision $$),
  '23001 -', 'the log refuses DELETE, the owner included');
select is(pg_temp.refusal($$ delete from erp.role where role_key = 'accountant' $$),
  '23001 role_never_deleted', 'a role is never deleted');

select * from finish();
rollback;
