-- pgTAP · Lazywait suppliers: the ERP's suppliers kept in step with Lazywait's supplier list each night
--
-- 0200 links or adds each active Lazywait supplier, retires whichever left Lazywait's list, and
-- reinstates those a sync retired, all as by whoever connected Lazywait (ADR-0140 S1).
-- Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 1200: every stateful case runs inside pg_temp.after() or pg_temp.refusal().
--
-- Who: the administrator (…0900), who connects; the accountant (…0907), who reads suppliers;
-- the cashier …0901, who reads none.
-- What: the seed's suppliers SUP-POULTRY "Al Waha Poultry (synthetic)" and SUP-PACK
-- "Gulf Packaging (synthetic)", "الخليج للتغليف (تجريبي)".
-- Where: the seed's two brands (…0201, …0202).
--
-- Fixture ids are …0f00NN, held for 0200, used by no seed row and no other suite.

begin;
select plan(22);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null when length(p) = 36 then p::uuid
              else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.connect(p_id text, p_brand text default '201') returns void language sql as $f$
  select erp.connect_lazywait(pg_temp.u(p_id), pg_temp.u(p_brand), 'lwmcpc_test', repeat('A', 64),
                              now() + interval '1 hour', pg_temp.u('900'), now())
$f$;

create function pg_temp.sync(p_id text, p_suppliers jsonb, p_conn text default 'f0001', p_brand text default '201')
returns jsonb language sql as $f$
  select erp.sync_lazywait_suppliers(pg_temp.u(p_id), pg_temp.u(p_brand), pg_temp.u(p_conn), p_suppliers, now())
$f$;

-- One Lazywait supplier: id, English and Arabic names, payment terms in days.
create function pg_temp.s(p_id text, p_en text default null, p_ar text default null, p_terms integer default 30)
returns jsonb language sql immutable as $f$
  select jsonb_build_object('lazywait_supplier_id', p_id,
                            'name_en', coalesce(p_en, 'Supplier ' || p_id), 'name_ar', coalesce(p_ar, 'مورد ' || p_id),
                            'payment_terms_days', p_terms)
$f$;

-- The usual first night: three new suppliers.
create function pg_temp.first() returns jsonb language sql as $f$
  select pg_temp.sync('f0011', jsonb_build_array(pg_temp.s('s-1'), pg_temp.s('s-2'), pg_temp.s('s-3')))
$f$;

create function pg_temp.first_again() returns jsonb language sql as $f$
  select pg_temp.sync('f0013', jsonb_build_array(pg_temp.s('s-1'), pg_temp.s('s-2'), pg_temp.s('s-3')))
$f$;

create function pg_temp.lw(p_lw text, p_brand text default '201') returns uuid language sql as $f$
  select supplier_id from erp.lazywait_supplier where brand_id = pg_temp.u(p_brand) and lazywait_supplier_id = p_lw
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

select is(pg_temp.after($$select (s.code ~ '^LW-[0-9A-F]{12}$') || ' ' || s.name_en || ' ' || s.name_ar || ' '
                                 || s.payment_terms_days || ' ' || s.status || ' ' || d.actor_id || ' '
                                 || coalesce(s.contact_person, s.phone, s.email, 'no contact')
                            from erp.supplier s join erp.supplier_decision d on d.decision_id = s.as_of_decision_id
                           where s.supplier_id = pg_temp.lw('s-1')$$,
  $$select pg_temp.connect('f0001')$$,
  $$select pg_temp.sync('f0011', jsonb_build_array(pg_temp.s('s-1', 'Fresh Farms', 'مزارع طازجة', 45)))$$),
  'true Fresh Farms مزارع طازجة 45 active ' || pg_temp.u('900') || ' no contact',
  'a new Lazywait supplier becomes an active ERP supplier with an LW code, as by whoever connected');
select is(pg_temp.after($$select s.payment_terms_days || ' ' || l.outcome || ' ' || l.reason
                            from erp.lazywait_supplier_line_log l join erp.supplier s using (supplier_id)
                           where l.lazywait_supplier_id = 's-1'$$,
  $$select pg_temp.connect('f0001')$$,
  $$select pg_temp.sync('f0011', jsonb_build_array(pg_temp.s('s-1', 'Fresh Farms', null, null)))$$),
  '30 added payment_terms_assumed', 'terms Lazywait did not state are taken as 30, and the line says so');
select is(pg_temp.after($$select name_en || ' ' || name_ar from erp.supplier where supplier_id = pg_temp.lw('s-1')$$,
  $$select pg_temp.connect('f0001')$$,
  $$select pg_temp.sync('f0011', '[{"lazywait_supplier_id": "s-1", "name_ar": "مخبز النور", "name_en": null,
                                     "payment_terms_days": 7}]'::jsonb)$$),
  'مخبز النور مخبز النور', 'one name serves both languages');
select is(pg_temp.after($$select pg_temp.lw('s-9') || ' ' || name_en from erp.supplier where code = 'SUP-POULTRY'$$,
  $$select pg_temp.connect('f0001')$$,
  $$select pg_temp.sync('f0011', jsonb_build_array(pg_temp.s('s-9', 'al waha poultry (SYNTHETIC)', 'آخر', 90)))$$),
  pg_temp.u('5101') || ' Al Waha Poultry (synthetic)',
  'a supplier already ours by its English name, in any case, is linked, its name untouched');
select is(pg_temp.after($$select code::text from erp.supplier where supplier_id = pg_temp.lw('s-8')$$,
  $$select pg_temp.connect('f0001')$$,
  $$select pg_temp.sync('f0011', jsonb_build_array(pg_temp.s('s-8', 'Another Name', 'الخليج للتغليف (تجريبي)')))$$),
  'SUP-PACK', 'or by its Arabic name');
select is(pg_temp.after($$select string_agg(lazywait_supplier_id || '=' || reason, ' ' order by line_no)
                            from erp.lazywait_supplier_line_log where outcome = 'skipped'$$,
  $$select pg_temp.connect('f0001')$$,
  $$select pg_temp.sync('f0011', '[{"lazywait_supplier_id": "s-a", "name_en": "  ", "name_ar": null,
                                     "payment_terms_days": null}]'::jsonb
                                 || jsonb_build_array(pg_temp.s('s-9', 'Al Waha Poultry (synthetic)'),
                                                      pg_temp.s('s-x', 'AL WAHA POULTRY (synthetic)')))$$),
  's-a=name_missing s-x=name_taken',
  'no name, or a name already linked to another Lazywait supplier, is skipped and listed, never guessed at');

-- ---------------------------------------------------------------------------
-- Leavers, and coming back
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select status from erp.supplier where supplier_id = pg_temp.lw('s-3')$$,
  $$select pg_temp.connect('f0001')$$, $$select pg_temp.first()$$,
  $$select pg_temp.sync('f0012', jsonb_build_array(pg_temp.s('s-1'), pg_temp.s('s-2')))$$),
  'retired', 'a linked supplier no longer on the list is retired');
select is(pg_temp.after($$select status from erp.supplier where supplier_id = pg_temp.lw('s-3')$$,
  $$select pg_temp.connect('f0001')$$, $$select pg_temp.first()$$,
  $$select pg_temp.sync('f0012', jsonb_build_array(pg_temp.s('s-1'), pg_temp.s('s-2')))$$,
  $$select pg_temp.first_again()$$),
  'active', 'back on the list, a supplier the sync retired is reinstated');
select is(pg_temp.after($$select status from erp.supplier where supplier_id = pg_temp.lw('s-3')$$,
  $$select pg_temp.connect('f0001')$$, $$select pg_temp.first()$$,
  $$select erp.change_supplier_status(pg_temp.u('f00d1'), pg_temp.lw('s-3'),
                                      (select as_of_decision_id from erp.supplier where supplier_id = pg_temp.lw('s-3')),
                                      'retired', 'by hand', pg_temp.u('900'), now())$$,
  $$select pg_temp.first_again()$$),
  'retired', 'CONTROL: a supplier retired by hand stays retired');
select is(pg_temp.after($$select string_agg(l.outcome || coalesce('=' || l.reason, ''), ' ' order by l.line_no)
                            from erp.lazywait_supplier_line_log l where l.sync_id = pg_temp.u('f0013')$$,
  $$select pg_temp.connect('f0001')$$, $$select pg_temp.first()$$,
  $$select pg_temp.sync('f0012', jsonb_build_array(pg_temp.s('s-1'), pg_temp.s('s-2')))$$,
  $$select erp.create_supplier(pg_temp.u('f00d2'), pg_temp.u('f00e2'), 'HAND-1', 'Supplier s-3', 'يدوي', null, null,
                               30, 'by hand', pg_temp.u('900'), now())$$,
  $$select pg_temp.first_again()$$),
  'skipped=name_taken', 'a supplier whose name another took meanwhile stays retired, and is listed');
select is(pg_temp.after($$select outcome || ' ' || reason || ' ' || (select count(*) from erp.lazywait_supplier_line_log
                                                                     where sync_id = pg_temp.u('f0012'))
                            from erp.lazywait_supplier_sync_log where sync_id = pg_temp.u('f0012')$$,
  $$select pg_temp.connect('f0001')$$, $$select pg_temp.first()$$,
  $$select pg_temp.sync('f0012', jsonb_build_array(pg_temp.s('s-1')))$$),
  'failed too_many_leavers 0', 'CONTROL: a list that would retire more than half is refused whole and recorded');
select is(pg_temp.after($$select string_agg(status, ' ' order by status) from erp.supplier
                           where supplier_id in (pg_temp.lw('s-2'), pg_temp.lw('s-3'))$$,
  $$select pg_temp.connect('f0001')$$, $$select pg_temp.first()$$,
  $$select pg_temp.sync('f0012', jsonb_build_array(pg_temp.s('s-1')))$$),
  'active active', 'CONTROL: nothing is retired by a refused night');
select is(pg_temp.after($$select status from erp.supplier where code = 'SUP-POULTRY'$$,
  $$select pg_temp.connect('f0001')$$, $$select pg_temp.connect('f0002', '202')$$,
  $$select pg_temp.sync('f0011', jsonb_build_array(pg_temp.s('s-9', 'Al Waha Poultry (synthetic)'),
                                                    pg_temp.s('s-1'), pg_temp.s('s-2')))$$,
  $$select pg_temp.sync('f0021', jsonb_build_array(pg_temp.s('b-9', 'Al Waha Poultry (synthetic)')), 'f0002', '202')$$,
  $$select pg_temp.sync('f0012', jsonb_build_array(pg_temp.s('s-1'), pg_temp.s('s-2')))$$),
  'active', 'a supplier another brand still lists is not retired by this brand''s night');

-- ---------------------------------------------------------------------------
-- Reads, refusals, retries
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select supplier_count || ' ' || added_count || ' ' || linked_count || ' ' || skipped_count
                            from erp.lazywait_supplier_syncs(pg_temp.u('907'), pg_temp.u('201'), null, 10)$$,
  $$select pg_temp.connect('f0001')$$,
  $$select pg_temp.sync('f0011', jsonb_build_array(pg_temp.s('s-1'), pg_temp.s('s-9', 'Al Waha Poultry (synthetic)'),
                                                    pg_temp.s('s-z', ' ', ' ')))$$),
  '3 1 1 1', 'whoever reads suppliers reads what each night did');
select is(pg_temp.after($$select string_agg(outcome || ' ' || coalesce(code, '-'), ', ' order by line_no)
                            from erp.lazywait_supplier_lines(pg_temp.u('907'), pg_temp.u('f0011'))$$,
  $$select pg_temp.connect('f0001')$$,
  $$select pg_temp.sync('f0011', jsonb_build_array(pg_temp.s('s-9', 'Al Waha Poultry (synthetic)'),
                                                    pg_temp.s('s-z', ' ', ' ')))$$),
  'linked SUP-POULTRY, skipped -', 'and, line by line, which supplier each step was');
select is(pg_temp.refusal($$select * from erp.lazywait_supplier_syncs(pg_temp.u('901'), pg_temp.u('201'), null, 10)$$),
  '23001 -', 'a cashier does not read supplier syncs');
select is(pg_temp.refusal($$select pg_temp.connect('f0001')$$,
  $$select pg_temp.sync('f0011', '[]'::jsonb)$$, $$select pg_temp.sync('f0011', '[]'::jsonb)$$),
  '23505 lazywait_supplier_sync_log_pkey', 'a retry is answered as a retry');
select is(pg_temp.refusal($$select pg_temp.connect('f0001')$$, $$select pg_temp.sync('f0011', '[]'::jsonb, 'f0099')$$),
  '23001 lazywait_connection_stale', 'a sync runs only under the connection in force');
select is(pg_temp.refusal($$select pg_temp.connect('f0001')$$,
  $$select pg_temp.sync('f0011', jsonb_build_array(pg_temp.s('s 1')))$$),
  '23514 lazywait_suppliers_are_a_list', 'a Lazywait id is checked by its shape');
select is(pg_temp.refusal($$select pg_temp.connect('f0001')$$,
  $$select pg_temp.sync('f0011', '[{"lazywait_supplier_id": "s-1", "name_en": "A", "name_ar": null,
                                     "payment_terms_days": 30.5}]'::jsonb)$$),
  '23514 lazywait_suppliers_are_a_list', 'terms are whole days or null, never rounded');
select is(pg_temp.refusal($$select pg_temp.connect('f0001')$$, $$select pg_temp.first()$$,
  $$delete from erp.lazywait_supplier$$),
  '23001 -', 'CONTROL: a link is kept, even from the owner');
select is(pg_temp.refusal($$select pg_temp.connect('f0001')$$,
  $$select erp.record_lazywait_supplier_failure(pg_temp.u('f0013'), pg_temp.u('201'), pg_temp.u('f0001'), 'oops', now())$$),
  '23514 lazywait_supplier_sync_reason_is_known', 'a failure says why in one of the edge''s words');

select * from finish();
rollback;
