-- pgTAP · Lazywait staff numbers: the ERP gives the next free number to staff Lazywait gives none
--
-- 0360 adds a Lazywait employee with no usable employee number under the next number free in
-- 900001 to 999999 (owner, 2026-12-18; ADR-0121's employee numbers addendum). Cases marked
-- CONTROL are why the suite exists. Every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), and is rolled back.
--
-- Who: the administrator (…0900), who connects. Where: the seed's brand (…0201).
-- Fixture ids are …0f40NN, held for this suite, used by no seed row and no other suite.

begin;
select plan(8);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null when length(p) = 36 then p::uuid
              else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.connect(p_id text) returns void language sql as $f$
  select erp.connect_lazywait(pg_temp.u(p_id), pg_temp.u('201'), 'lwmcpc_test', repeat('A', 64),
                              now() + interval '1 hour', pg_temp.u('900'), now())
$f$;

create function pg_temp.branch() returns void language sql as $f$
  select erp.set_lazywait_branch(pg_temp.u('f40b1'), pg_temp.u('201'), 'lw-1', 'Nasserah', 'النصيرة',
                                 pg_temp.u('401'), null, pg_temp.u('907'), now())
$f$;

create function pg_temp.sync(p_id text, p_staff jsonb, p_conn text default 'f4001') returns jsonb language sql as $f$
  select erp.sync_lazywait_staff(pg_temp.u(p_id), pg_temp.u('201'), pg_temp.u(p_conn), p_staff, now())
$f$;

-- One Lazywait employee: id, number, English and Arabic names, branch.
create function pg_temp.e(p_id text, p_number text, p_en text default 'Staff', p_ar text default 'موظف',
                          p_branch text default null) returns jsonb language sql immutable as $f$
  select jsonb_build_object('lazywait_employee_id', p_id, 'employee_number', p_number, 'name_en', p_en,
                            'name_ar', p_ar, 'lazywait_branch_id', p_branch)
$f$;

create function pg_temp.after(p_read text, variadic p_sql text[]) returns text language plpgsql as $f$
declare
  s text; v_out text; v_state text; v_constraint text;
begin
  foreach s in array p_sql loop execute s; end loop;
  execute p_read into v_out;
  raise exception 'roll back' using errcode = 'P0099';
exception
  when sqlstate 'P0099' then return v_out;
  when others then
    get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name;
    return 'refused ' || v_state || ' ' || coalesce(nullif(v_constraint, ''), '-');
end
$f$;

create function pg_temp.refusal(variadic p_sql text[]) returns text language plpgsql as $f$
declare
  s text; v_state text; v_constraint text;
begin
  foreach s in array p_sql loop execute s; end loop;
  raise exception 'no refusal' using errcode = 'P0099';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name;
  if v_state = 'P0099' then return 'none'; end if;
  return v_state || ' ' || coalesce(nullif(v_constraint, ''), '-');
end
$f$;


-- ---------------------------------------------------------------------------
-- Numbers given
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select string_agg(l.lazywait_employee_id || '=' || p.employee_number || ':' || p.status
                                   || ':' || l.reason || ':' || d.actor_id, ' ' order by l.line_no)
                            from erp.lazywait_staff_line_log l join erp.person p using (person_id)
                            join erp.identity_decision d on d.decision_id = l.identity_decision_id$$,
  $$select pg_temp.connect('f4001')$$,
  $$select pg_temp.sync('f4011', jsonb_build_array(pg_temp.e('e-n1', null), pg_temp.e('e-n2', 'EMP-0001'),
                                                    pg_temp.e('e-n3', null, null, 'سالم')))$$),
  'e-n1=900001:active:employee_number_given:' || pg_temp.u('900')
  || ' e-n2=900002:active:employee_number_given:' || pg_temp.u('900')
  || ' e-n3=900003:active:employee_number_given:' || pg_temp.u('900'),
  'staff with no usable number are added under 900001 on, one after the other, as by whoever connected');

select is(pg_temp.after($$select string_agg(p.employee_number || ':' || l.outcome || ':' || coalesce(l.reason, '-'), ' ')
                            from erp.lazywait_staff_line_log l join erp.person p using (person_id)$$,
  $$select pg_temp.connect('f4001')$$,
  $$select pg_temp.sync('f4011', jsonb_build_array(pg_temp.e('e-n4', '4321')))$$),
  '4321:added:-', 'CONTROL: a usable number Lazywait gives is used as it is, and the line says nothing was given');

select is(pg_temp.after($$select string_agg(p.employee_number, ' ' order by p.employee_number)
                            from erp.lazywait_employee e join erp.person p using (person_id)$$,
  $$select pg_temp.connect('f4001')$$,
  $$select erp.create_person(pg_temp.u('f40d1'), pg_temp.u('f40a1'), '900041', 'Typed', 'مكتوب', null,
                             'typed by hand', pg_temp.u('900'), now())$$,
  $$select pg_temp.sync('f4011', jsonb_build_array(pg_temp.e('e-n5', null)))$$),
  '900042', 'the next number is one above the highest held in the range, whoever holds it');

select is(pg_temp.after($$select count(*)::text || ' ' || min(p.employee_number)
                            from erp.lazywait_employee e join erp.person p using (person_id)$$,
  $$select pg_temp.connect('f4001')$$,
  $$select pg_temp.sync('f4011', jsonb_build_array(pg_temp.e('e-n6', null)))$$,
  $$select pg_temp.sync('f4012', jsonb_build_array(pg_temp.e('e-n6', null)))$$),
  '1 900001', 'CONTROL: a linked employee keeps the number given, night after night, and is not added again');

select is(pg_temp.after($$select l.outcome || ':' || l.reason || ':' || coalesce(l.person_id::text, '-')
                            from erp.lazywait_staff_line_log l where l.lazywait_employee_id = 'e-n7'$$,
  $$select pg_temp.connect('f4001')$$,
  $$select erp.create_person(pg_temp.u('f40d2'), pg_temp.u('f40a2'), '999999', 'Last', 'أخير', null,
                             'typed by hand', pg_temp.u('900'), now())$$,
  $$select pg_temp.sync('f4011', jsonb_build_array(pg_temp.e('e-n7', null)))$$),
  'skipped:employee_numbers_used_up:-', 'CONTROL: the range used up is skipped and listed, never guessed past');

select is(pg_temp.after($$select count(*)::text from erp.person_role pr join erp.person p using (person_id)
                           where p.employee_number = '900001'$$,
  $$select pg_temp.connect('f4001')$$,
  $$select pg_temp.sync('f4011', jsonb_build_array(pg_temp.e('e-n8', null)))$$),
  '0', 'someone given a number holds no role, so acts on nothing');

select ok(not has_function_privilege('erp_app', 'erp.next_lazywait_employee_number()', 'execute'),
  'the runtime cannot ask for a number outside a sync');

select is(pg_temp.refusal(
  $$select pg_temp.connect('f4001')$$,
  $$select pg_temp.sync('f4011', jsonb_build_array(pg_temp.e('e-n9', null)))$$,
  $$update erp.lazywait_staff_line_log set reason = null where sync_id = pg_temp.u('f4011')$$),
  '23001 -', 'a line is still written once');

select * from finish();
rollback;
