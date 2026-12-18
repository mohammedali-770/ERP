-- pgTAP · Lazywait staff: the ERP's people kept in step with Lazywait's staff list each night
--
-- 0160 links or adds each Lazywait employee, switches off whoever left Lazywait's list, and
-- switches on again those a sync switched off, all as by whoever connected Lazywait (ADR-0121 E1).
-- Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 1200: every stateful case runs inside pg_temp.after() or pg_temp.refusal().
--
-- Who: the administrator (…0900, number 1000), who connects; the accountant (…0907); cashiers
-- …0901 to …0903 (1001 to 1003); the suspended cashier …0905 (1005).
-- Where: the seed's brand (…0201); BR-001 (…0401).
--
-- Fixture ids are …0ec6NN, inside 0120's held range, used by no seed row and no other suite.

begin;
select plan(21);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null when length(p) = 36 then p::uuid
              else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.connect(p_id text) returns void language sql as $f$
  select erp.connect_lazywait(pg_temp.u(p_id), pg_temp.u('201'), 'lwmcpc_test', repeat('A', 64),
                              now() + interval '1 hour', pg_temp.u('900'), now())
$f$;

create function pg_temp.branch() returns void language sql as $f$
  select erp.set_lazywait_branch(pg_temp.u('ec6b1'), pg_temp.u('201'), 'lw-1', 'Nasserah', 'النصيرة',
                                 pg_temp.u('401'), null, pg_temp.u('907'), now())
$f$;

create function pg_temp.sync(p_id text, p_staff jsonb, p_conn text default 'ec601') returns jsonb language sql as $f$
  select erp.sync_lazywait_staff(pg_temp.u(p_id), pg_temp.u('201'), pg_temp.u(p_conn), p_staff, now())
$f$;

-- One Lazywait employee: id, number, English and Arabic names, branch.
create function pg_temp.e(p_id text, p_number text, p_en text default 'Staff', p_ar text default 'موظف',
                          p_branch text default null) returns jsonb language sql immutable as $f$
  select jsonb_build_object('lazywait_employee_id', p_id, 'employee_number', p_number, 'name_en', p_en,
                            'name_ar', p_ar, 'lazywait_branch_id', p_branch)
$f$;

-- The usual first night: the administrator and three cashiers, all already ERP people.
create function pg_temp.first() returns jsonb language sql as $f$
  select pg_temp.sync('ec611', jsonb_build_array(pg_temp.e('e-1000', '1000'), pg_temp.e('e-1001', '1001'),
                                                 pg_temp.e('e-1002', '1002'), pg_temp.e('e-1003', '1003')))
$f$;

create function pg_temp.first_again() returns jsonb language sql as $f$
  select pg_temp.sync('ec613', jsonb_build_array(pg_temp.e('e-1000', '1000'), pg_temp.e('e-1001', '1001'),
                                                 pg_temp.e('e-1002', '1002'), pg_temp.e('e-1003', '1003')))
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
-- Adding and linking
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select p.full_name_en || ' ' || p.full_name_ar || ' ' || p.status || ' '
                                 || p.primary_facility_id || ' ' || d.actor_id
                            from erp.person p join erp.identity_decision d on d.decision_id = p.as_of_decision_id
                           where p.employee_number = '2001'$$,
  $$select pg_temp.connect('ec601')$$, $$select pg_temp.branch()$$,
  $$select pg_temp.sync('ec611', jsonb_build_array(pg_temp.e('e-2001', '2001', 'New Cook', 'طباخ جديد', 'lw-1')))$$),
  'New Cook طباخ جديد active ' || pg_temp.u('401') || ' ' || pg_temp.u('900'),
  'a new Lazywait employee becomes an active ERP person at the matched branch, as by whoever connected');
select is(pg_temp.after($$select count(*)::text from erp.person_role pr join erp.person p using (person_id)
                           where p.employee_number = '2001'$$,
  $$select pg_temp.connect('ec601')$$,
  $$select pg_temp.sync('ec611', jsonb_build_array(pg_temp.e('e-2001', '2001')))$$),
  '0', 'CONTROL: a person added from Lazywait holds no role, so acts on nothing');
select is(pg_temp.after($$select full_name_en || ' ' || full_name_ar || ' ' || coalesce(primary_facility_id::text, 'none')
                            from erp.person where employee_number = '2002'$$,
  $$select pg_temp.connect('ec601')$$,
  $$select pg_temp.sync('ec611', jsonb_build_array(pg_temp.e('e-2002', '2002', null, 'سالم', 'lw-9')))$$),
  'سالم سالم none', 'one name serves both languages; an unmatched branch gives no branch');
select is(pg_temp.after($$select l.outcome || ' ' || p.full_name_en from erp.lazywait_staff_line_log l
                            join erp.person p using (person_id) where l.lazywait_employee_id = 'e-1001'$$,
  $$select pg_temp.connect('ec601')$$,
  $$select pg_temp.sync('ec611', jsonb_build_array(pg_temp.e('e-1001', '1001', 'Another Name')))$$),
  'linked Test Cashier One (synthetic)', 'an employee number already ours is linked, its name untouched');
select is(pg_temp.after($$select string_agg(l.lazywait_employee_id || '=' || l.outcome || ':' || coalesce(l.reason, '-')
                                   || ':' || coalesce(p.employee_number, '-'), ' ' order by l.line_no)
                            from erp.lazywait_staff_line_log l left join erp.person p using (person_id)$$,
  $$select pg_temp.connect('ec601')$$,
  $$select pg_temp.sync('ec611', jsonb_build_array(pg_temp.e('e-a', 'A12'), pg_temp.e('e-b', null),
                                                    pg_temp.e('e-c', '12345678901'), pg_temp.e('e-d', '2003', null, null),
                                                    pg_temp.e('e-1001', '1001'), pg_temp.e('e-x', '1001')))$$),
  'e-a=added:employee_number_given:900001 e-b=added:employee_number_given:900002 e-c=added:employee_number_given:900003 '
  || 'e-d=skipped:name_missing:- e-1001=linked:-:1001 e-x=added:employee_number_given:900004',
  'no usable number, or one already linked, is given the next in Lazywait''s range (0360); no name is skipped and listed');

-- ---------------------------------------------------------------------------
-- Leavers, and coming back
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select status from erp.person where person_id = pg_temp.u('902')$$,
  $$select pg_temp.connect('ec601')$$, $$select pg_temp.first()$$,
  $$select pg_temp.sync('ec612', jsonb_build_array(pg_temp.e('e-1000', '1000'), pg_temp.e('e-1001', '1001'),
                                                    pg_temp.e('e-1003', '1003')))$$),
  'suspended', 'a linked person no longer on the list is switched off');
select is(pg_temp.after($$select status from erp.person where person_id = pg_temp.u('902')$$,
  $$select pg_temp.connect('ec601')$$, $$select pg_temp.first()$$,
  $$select pg_temp.sync('ec612', jsonb_build_array(pg_temp.e('e-1000', '1000'), pg_temp.e('e-1001', '1001'),
                                                    pg_temp.e('e-1003', '1003')))$$,
  $$select pg_temp.first_again()$$),
  'active', 'back on the list, a person the sync switched off is switched on again');
select is(pg_temp.after($$select status from erp.person where person_id = pg_temp.u('902')$$,
  $$select pg_temp.connect('ec601')$$, $$select pg_temp.first()$$,
  $$select erp.change_person_status(pg_temp.u('ec6d1'), pg_temp.u('902'), 'suspended', 'by hand',
                                    pg_temp.u('900'), now())$$,
  $$select pg_temp.first_again()$$),
  'suspended', 'CONTROL: a person an administrator switched off stays off');
select is(pg_temp.after($$select string_agg(l.outcome || coalesce('=' || l.reason, ''), ' ' order by l.line_no)
                            from erp.lazywait_staff_line_log l where l.sync_id = pg_temp.u('ec612')$$,
  $$select pg_temp.connect('ec601')$$, $$select pg_temp.first()$$,
  $$select pg_temp.sync('ec612', jsonb_build_array(pg_temp.e('e-1001', '1001'), pg_temp.e('e-1002', '1002'),
                                                    pg_temp.e('e-1003', '1003')))$$),
  'skipped=keeps_a_protected_role', 'the last administrator is not switched off, and is listed');
select is(pg_temp.after($$select outcome || ' ' || reason || ' ' || (select count(*) from erp.lazywait_staff_line_log
                                                                     where sync_id = pg_temp.u('ec612'))
                            from erp.lazywait_staff_sync_log where sync_id = pg_temp.u('ec612')$$,
  $$select pg_temp.connect('ec601')$$, $$select pg_temp.first()$$,
  $$select pg_temp.sync('ec612', jsonb_build_array(pg_temp.e('e-1000', '1000')))$$),
  'failed too_many_leavers 0', 'CONTROL: a list that would switch off more than half is refused whole and recorded');
select is(pg_temp.after($$select status from erp.person where person_id = pg_temp.u('901')$$,
  $$select pg_temp.connect('ec601')$$, $$select pg_temp.first()$$,
  $$select pg_temp.sync('ec612', jsonb_build_array(pg_temp.e('e-1000', '1000')))$$),
  'active', 'CONTROL: nobody is switched off by a refused night');
select is(pg_temp.after($$select status from erp.person where person_id = pg_temp.u('902')$$,
  $$select pg_temp.connect('ec601')$$, $$select pg_temp.first()$$,
  $$select erp.connect_lazywait(pg_temp.u('ec602'), pg_temp.u('202'), 'lwmcpc_test', repeat('A', 64),
                                now() + interval '1 hour', pg_temp.u('900'), now())$$,
  $$select erp.sync_lazywait_staff(pg_temp.u('ec621'), pg_temp.u('202'), pg_temp.u('ec602'),
                                   jsonb_build_array(pg_temp.e('b-1002', '1002')), now())$$,
  $$select pg_temp.sync('ec612', jsonb_build_array(pg_temp.e('e-1000', '1000'), pg_temp.e('e-1001', '1001'),
                                                    pg_temp.e('e-1003', '1003')))$$),
  'active', 'a person who moved to another brand''s list is not switched off by this brand''s night');

-- ---------------------------------------------------------------------------
-- Reads, refusals, retries
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select staff_count || ' ' || added_count || ' ' || linked_count || ' ' || skipped_count
                            from erp.lazywait_staff_syncs(pg_temp.u('900'), pg_temp.u('201'), null, 10)$$,
  $$select pg_temp.connect('ec601')$$,
  $$select pg_temp.sync('ec611', jsonb_build_array(pg_temp.e('e-2001', '2001'), pg_temp.e('e-1001', '1001'),
                                                    pg_temp.e('e-z', 'zz', null, null)))$$),
  '3 1 1 1', 'the administrator reads what each night did');
select is(pg_temp.refusal($$select * from erp.lazywait_staff_syncs(pg_temp.u('907'), pg_temp.u('201'), null, 10)$$),
  '23001 -', 'the accountant does not read staff syncs');
select is(pg_temp.refusal($$select pg_temp.connect('ec601')$$,
  $$select pg_temp.sync('ec611', '[]'::jsonb)$$, $$select pg_temp.sync('ec611', '[]'::jsonb)$$),
  '23505 lazywait_staff_sync_log_pkey', 'a retry is answered as a retry');
select is(pg_temp.refusal($$select pg_temp.connect('ec601')$$, $$select pg_temp.sync('ec611', '[]'::jsonb, 'ec699')$$),
  '23001 lazywait_connection_stale', 'a sync runs only under the connection in force');
select is(pg_temp.refusal($$select pg_temp.connect('ec601')$$,
  $$select pg_temp.sync('ec611', jsonb_build_array(pg_temp.e('e 1', '1')))$$),
  '23514 lazywait_staff_are_a_list', 'a Lazywait id is checked by its shape');
select is(pg_temp.refusal($$select pg_temp.connect('ec601')$$,
  $$select pg_temp.sync('ec611', jsonb_build_array(pg_temp.e('e-1', '1'), pg_temp.e('e-1', '2')))$$),
  '23514 lazywait_staff_are_a_list', 'each Lazywait employee is listed once');
select is(pg_temp.refusal($$select pg_temp.connect('ec601')$$, $$select pg_temp.first()$$,
  $$delete from erp.lazywait_employee$$),
  '23001 -', 'CONTROL: a link is kept, even from the owner');
select is(pg_temp.after($$select outcome || ' ' || reason from erp.lazywait_staff_sync_log where sync_id = pg_temp.u('ec613')$$,
  $$select pg_temp.connect('ec601')$$,
  $$select erp.record_lazywait_staff_failure(pg_temp.u('ec613'), pg_temp.u('201'), pg_temp.u('ec601'), 'signed_out', now())$$),
  'failed signed_out', 'a night that could not read the list is recorded in our words');
select is(pg_temp.refusal($$select pg_temp.connect('ec601')$$,
  $$select erp.record_lazywait_staff_failure(pg_temp.u('ec613'), pg_temp.u('201'), pg_temp.u('ec601'), 'oops', now())$$),
  '23514 lazywait_staff_sync_reason_is_known', 'a failure says why in one of the edge''s words');

select * from finish();
rollback;
