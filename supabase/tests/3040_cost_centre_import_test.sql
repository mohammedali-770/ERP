-- pgTAP · cost centres imported from a file (0304, ADR-0304)
--
-- The Spicy Meal ERP imports its cost centres from the company's own file: new codes added,
-- changed names renamed, the rest left. Cases marked CONTROL are why the suite exists. Every
-- stateful case runs inside pg_temp.after() or pg_temp.refusal(), which roll back.
--
-- The seed: CC-HQ (…c5641, the organisation) and CC-FOH-01 (…0601, BR-001's FOH department).
-- Who: the accountant (…0907) keeps the lists; the CFO (…0950) reads them; the warehouse
-- manager (…0904) holds no finance.
--
-- Fixture ids are …0f304N, a range no seed row and no other suite uses.

begin;
select plan(16);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.import(p_import text, p_rows text, p_actor text default '907', p_file text default 'centres.csv')
returns text language sql stable as $f$
  select format('select erp.import_cost_centres(pg_temp.u(%L), %L, %L::jsonb, null, pg_temp.u(%L), now())',
                p_import, p_file, p_rows, p_actor)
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

-- The refusal's detail: the lines it names.
create function pg_temp.detail(variadic p_sql text[]) returns text language plpgsql as $f$
declare
  s text;
  v_detail text;
begin
  foreach s in array p_sql loop execute s; end loop;
  return 'none';
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  return v_detail;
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

-- A file of three: CC-HQ unchanged, CC-FOH-01 renamed, CC-BOH-01 new at BR-001's kitchen.
create function pg_temp.three() returns text language sql immutable as $f$
  select '[{"line": 2, "code": "CC-HQ", "name_en": "Head office", "name_ar": "المكتب الرئيسي"},
           {"line": 3, "code": "cc-foh-01", "name_en": "Dining room", "name_ar": "الصالة", "facility_code": "BR-001", "department_code": "FOH"},
           {"line": 4, "code": "CC-BOH-01", "name_en": "Kitchen", "name_ar": "المطبخ", "facility_code": "br-001", "department_code": "BOH"}]'
$f$;

-- ---------------------------------------------------------------------------
-- Imported
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select (added, renamed, unchanged)::text from erp.cost_centre_imports(pg_temp.u('950')) limit 1$$,
  pg_temp.import('f3041', pg_temp.three())),
  '(1,1,1)', 'a file adds a new code, renames a changed one and leaves the same one, and the log says so');
select is(pg_temp.after(
  $$select name_en || '/' || facility_id::text || '/' || department_id::text from erp.cost_centre where code = 'CC-BOH-01'$$,
  pg_temp.import('f3041', pg_temp.three())),
  'Kitchen/' || pg_temp.u('401')::text || '/' || pg_temp.u('502')::text,
  'the new cost centre sits at its facility and department, named by their codes in any case');
select is(pg_temp.after(
  $$select name_en || ' ' || (as_of_decision_id = erp.cost_centre_import_decision(pg_temp.u('f3041'), 3))::text
      from erp.cost_centre where code = 'CC-FOH-01'$$,
  pg_temp.import('f3041', pg_temp.three())),
  'Dining room true', 'a rename is 0056''s own decision, its id worked out from the import and the line');
select is(pg_temp.after(
  $$select (as_of_decision_id = pg_temp.u('c5631'))::text from erp.cost_centre where code = 'CC-HQ'$$,
  pg_temp.import('f3041', pg_temp.three())),
  'true', 'CONTROL: a cost centre whose names are the same records no decision');
select is(pg_temp.after(
  $$select reason from erp.cost_centre_decision where decision_id = erp.cost_centre_import_decision(pg_temp.u('f3041'), 4)$$,
  pg_temp.import('f3041', pg_temp.three())),
  'Imported from centres.csv', 'with no reason stated, the decision says which file set it');

-- ---------------------------------------------------------------------------
-- Refused, all or nothing
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal(pg_temp.import('f3041',
  '[{"line": 2, "code": "CC-NEW", "name_en": "New", "name_ar": "جديد"},
    {"line": 3, "code": "CC-HQ", "name_en": "Head office", "name_ar": "المكتب الرئيسي", "facility_code": "BR-001"}]')),
  '23514 cost_centre_import_refused', 'CONTROL: a row that would move a cost centre refuses the whole file');
select is(pg_temp.after(
  $$select count(*)::text from erp.cost_centre where code = 'CC-NEW'$$,
  $q$do $d$ begin perform erp.import_cost_centres(pg_temp.u('f3041'), 'x.csv',
      '[{"line": 2, "code": "CC-NEW", "name_en": "New", "name_ar": "جديد"},
        {"line": 3, "code": "CC-HQ", "name_en": "H", "name_ar": "م", "facility_code": "BR-001"}]'::jsonb,
      null, pg_temp.u('907'), now()); exception when check_violation then null; end $d$$q$),
  '0', 'and nothing of it is saved, not even the good line');
select is(pg_temp.detail(pg_temp.import('f3041',
  '[{"line": 2, "code": "CC-A", "name_en": "A", "name_ar": "أ", "facility_code": "NOPE"},
    {"line": 3, "code": "CC-B", "name_en": "B", "name_ar": "ب", "department_code": "FOH"},
    {"line": 4, "code": "CC-C", "name_en": "C", "name_ar": "ج", "facility_code": "BR-001", "department_code": "BAR"},
    {"line": 5, "code": "CC-A", "name_en": "A", "name_ar": "أ"},
    {"line": 6, "code": "CC-HQ", "name_en": "H", "name_ar": "م", "facility_code": "BR-001"}]')),
  E'line 2: there is no facility NOPE\nline 3: a department is named only with its facility\n'
  'line 4: facility BR-001 has no department BAR\nline 5: cost centre CC-A is listed twice\n'
  'line 6: cost centre CC-HQ keeps its facility and department',
  'every failing line is named at once, by its line in the file');
select is(pg_temp.detail(pg_temp.import('f3041', '[{"line": 7, "code": "bad code!", "name_en": "X", "name_ar": "س"}]')) like 'line 7: %',
  true, '0056''s own refusals are named by their line too');
select is(pg_temp.refusal(
  $$select erp.retire_cost_centre(pg_temp.u('f3049'), pg_temp.u('c5641'), pg_temp.u('c5631'), 'closing', pg_temp.u('907'), now())$$,
  pg_temp.import('f3041', '[{"line": 2, "code": "CC-HQ", "name_en": "HQ", "name_ar": "م"}]')),
  '23514 cost_centre_import_refused', 'a retired cost centre is not brought back by a file');
select is(pg_temp.refusal(pg_temp.import('f3041', '[]')),
  '23514 cost_centre_import_shape', 'an empty file is refused');

-- ---------------------------------------------------------------------------
-- Who, and a retry
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal(pg_temp.import('f3041', pg_temp.three(), '950')),
  '23001 -', 'the CFO, who keeps no lists, imports none');
select is(pg_temp.refusal(pg_temp.import('f3041', pg_temp.three(), '904')),
  '23001 -', 'the warehouse manager imports none');
select is(pg_temp.refusal(pg_temp.import('f3041', pg_temp.three()), pg_temp.import('f3041', pg_temp.three())),
  '23505 cost_centre_import_log_pkey', 'a retry of a recorded import is answered on the log''s key');
select is(pg_temp.refusal($$update erp.cost_centre_import_log set added = 0$$),
  '23001 -', 'the import log refuses an update');
select is(pg_temp.refusal($$select erp.cost_centre_imports(pg_temp.u('904'))$$),
  '23001 -', 'the warehouse manager reads no imports');

select * from finish();
rollback;
