-- pgTAP · till sales: what each branch sold, imported from its tills, and what it should have used
--
-- 0031 is module 18: an import is a decision with its lines; the import standing for a branch's
-- day is a projection; a till product's mapping is a decision in force from a day; and the reads
-- count each day's standing sales by the mapping in force on it (ADR-0039, S1 to S8). Cases
-- marked CONTROL are why the suite exists.
--
-- 0086's seed: the accountant (…0907) imported …7101 (BR-001 and BR-002 on 30 November, BR-001
-- on 1 December) and …7102 (BR-001 on 1 December again, replacing it), every amount with 15%
-- VAT; SW-01 is mapped to 3 strips and a meal box from 1 November and 4 strips from 1 December,
-- COLA to a can from 1 November and cleared from 1 December, and FRIES never. The seed's reads
-- come first, before this suite imports anything of its own.
--
-- Who: the accountant (…0907) imports, maps and reads; the warehouse manager (…0904) and the
-- branch worker (…0901) hold nothing. The seed names no general manager, whose read is 0035's.
-- Fixture ids are …0e31NN, and every fixture day is a few days ago in Riyadh, after anything the
-- seed holds.

begin;
select plan(55);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

-- A day n days ago in Riyadh, as text.
create function pg_temp.ago(n integer) returns text language sql stable as $f$
  select ((now() at time zone 'Asia/Riyadh')::date - n)::text
$f$;

-- A file's row, as the console sends it.
create function pg_temp.r(p_branch text, p_day text, p_code text, p_qty text, p_amount bigint, p_name text default null)
returns jsonb language sql immutable as $f$
  select jsonb_strip_nulls(jsonb_build_object('branch_id', pg_temp.u(p_branch), 'day', p_day, 'code', p_code,
                                              'name', p_name, 'quantity', p_qty, 'amount_minor', p_amount))
$f$;

create function pg_temp.import(p_id text, p_rows jsonb, p_vat integer default 1500, p_left_out jsonb default '[]',
                               p_actor text default '907')
returns jsonb language sql as $f$
  select erp.import_till_sales(pg_temp.u(p_id), 'test.csv', p_vat, p_rows, p_left_out, null, pg_temp.u(p_actor), now())
$f$;

-- Lines as pairs of (pack, quantity).
create function pg_temp.lines(variadic p text[]) returns jsonb language sql immutable as $f$
  select coalesce(jsonb_agg(jsonb_build_object('item_unit_id', pg_temp.u(p[i]), 'quantity', p[i + 1]) order by i), '[]')
    from generate_series(1, coalesce(array_length(p, 1), 0), 2) i
$f$;

create function pg_temp.product(p_code text) returns uuid language sql immutable as $f$
  select erp.till_product_id(pg_temp.u('201'), p_code)
$f$;

-- The mapping in force for a product on a day, by its decision's last four digits, or 'none'.
create function pg_temp.in_force(p_code text, p_day date) returns text language sql stable as $f$
  select coalesce(right(erp.till_mapping_in_force(pg_temp.product(p_code), p_day)::text, 4), 'none')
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

-- ---------------------------------------------------------------------------
-- The seed, read (S3, S5, S7)
-- ---------------------------------------------------------------------------

-- S5: a sale counts by the mapping in force on its own day.
select is(pg_temp.in_force('SW-01', date '2026-11-30') || ' ' || pg_temp.in_force('SW-01', date '2026-12-01')
          || ' ' || pg_temp.in_force('SW-01', date '2026-10-31'),
          '7301 7302 none', 'S5: a mapping is in force from its day, and the next one from its own');
select is(pg_temp.in_force('COLA', date '2026-11-30') || ' ' || pg_temp.in_force('COLA', date '2026-12-01')
          || ' ' || pg_temp.in_force('FRIES', date '2026-11-30'),
          '7303 none none', 'S5: a mapping cleared from a day counts for nothing from it; one never set, nothing');

-- S3 and S2: BR-001's 1 December is …7102's, a wrap more and a refund; amounts without VAT.
select is((select string_agg(r.branch_code || ' ' || r.day_count || ' ' || r.amount_minor || ' ' || r.unmapped_amount_minor
                             || ' ' || r.unmapped_line_count, '; ')
             from erp.till_sales_by_branch(pg_temp.u('907'), date '2026-11-30', date '2026-12-02') r),
          'BR-001 2 189000 22000 3; BR-002 1 45000 5000 1',
          'S3, S5: each day counts the import standing for it, without VAT; unmapped is what had no mapping on its day');
select is((select string_agg(r.code || ' ' || r.quantity || ' ' || r.amount_minor || ' ' || r.unmapped_quantity, '; ')
             from erp.till_sales_by_product(pg_temp.u('907'), pg_temp.u('401'), date '2026-11-30', date '2026-12-02') r),
          'COLA 50 25000 20; FRIES 24 12000 24; SW-01 76 152000 0',
          'a branch''s products: a refund is a sale less than nothing');

-- S7: BR-001's wraps should have used 40 × 3 + 36 × 4 strips; nothing arrived in the seed.
select is((select string_agg(r.code || ' ' || r.expected_base_quantity || ' ' || r.received_base_quantity || ' '
                             || r.difference_base_quantity, '; ')
             from erp.till_sales_usage(pg_temp.u('907'), pg_temp.u('401'), date '2026-11-30', date '2026-12-02') r),
          'FP-COLA-330 30 0 -30; PK-MEAL-BOX-M 76 0 -76; SF-CHK-STRIPS 264 0 -264',
          'S7: what the sales should have used, by each day''s mapping, beside what arrived');

select is((select string_agg(right(r.decision_id::text, 4) || ' ' || r.line_count || ' ' || r.day_count || ' '
                             || r.standing_day_count || ' ' || r.amount_minor || ' ' || r.left_out_row_count, '; ')
             from erp.till_sales_imports(pg_temp.u('907'), null, null, 10) r),
          '7102 3 1 1 81500 0; 7101 7 3 2 232500 3',
          'S3: the earlier file is kept, and stands for the days nothing replaced');
select is((select string_agg(r.code, ' ' order by r.code)
             from erp.till_products(pg_temp.u('907'), date '2026-12-01', true, null, null, 50) r),
          'COLA FRIES', 'the products with no mapping on a day: one cleared, one never mapped');
select is((select string_agg(right(r.decision_id::text, 4) || ' ' || r.kind || ' ' || jsonb_array_length(r.lines), '; ')
             from erp.till_product_mappings(pg_temp.u('907'), pg_temp.product('SW-01')) r),
          '7302 mapping_set 2; 7301 mapping_set 2', 'a product''s mappings, newest day first, with their lines');

-- S8: nobody else reads.
select is(pg_temp.refusal($$select * from erp.till_sales_imports(pg_temp.u('904'), null, null, 10)$$),
          '23001 -', 'S8 CONTROL: the warehouse manager reads no till sales');
select is(pg_temp.refusal($$select * from erp.till_sales_by_branch(pg_temp.u('901'), date '2026-11-30', date '2026-12-02')$$),
          '23001 -', 'S8 CONTROL: a branch worker reads no till sales, not even their own branch''s');
select is(pg_temp.refusal($$select * from erp.till_sales_by_branch(pg_temp.u('907'), date '2026-12-02', date '2026-11-30')$$),
          '22023 till_sales_period', 'a period runs forward');
select is(pg_temp.refusal($$select * from erp.till_sales_by_branch(pg_temp.u('907'), date '2026-01-01', date '2027-01-03')$$),
          '22023 till_sales_period', 'a period is at most 366 days');
select is(pg_temp.refusal($$select * from erp.till_sales_usage(pg_temp.u('907'), pg_temp.u('403'), date '2026-11-30', date '2026-12-02')$$),
          'P0002 facility_exists', 'usage is read for a branch');

-- ---------------------------------------------------------------------------
-- An import (S1 to S3, S6)
-- ---------------------------------------------------------------------------

-- S8: only the accountant imports.
select is(pg_temp.refusal($$select pg_temp.import('0e3101', jsonb_build_array(pg_temp.r('401', pg_temp.ago(3), 'SW-01', '1', 2300)), 1500, '[]', '904')$$),
          '23001 -', 'S8 CONTROL: the warehouse manager imports nothing');
select is(pg_temp.refusal($$select pg_temp.import('0e3101', jsonb_build_array(pg_temp.r('401', pg_temp.ago(3), 'SW-01', '1', 2300)), 1500, '[]', '901')$$),
          '23001 -', 'S8 CONTROL: a branch worker imports nothing, not even their own branch''s');

-- Two rows of one product on one day are one line; 'sw-01' is SW-01; NUGGETS is new, named by
-- its first row; a day already imported nowhere is new. 2,415 halalas stated is 2,100 net; 1,001
-- is 870.43, so 870; 23 is 20.
select is(pg_temp.import('0e3101', jsonb_build_array(
            pg_temp.r('401', pg_temp.ago(3), 'SW-01', '1', 2415),
            pg_temp.r('401', pg_temp.ago(3), 'sw-01', '0.5', 1001),
            pg_temp.r('401', pg_temp.ago(3), 'NUGGETS', '2', 23, 'Nuggets (first)'),
            pg_temp.r('402', pg_temp.ago(4), 'NUGGETS', '1', 23, 'Nuggets (second)')),
            1500, '[{"label": "Old Mall", "rows": 2}]') - 'decision_id' - 'first_day' - 'last_day',
          '{"days": 2, "rows": 4, "lines": 3, "new_products": 1, "left_out_rows": 2, "replaced_days": 0}'::jsonb,
          'an import adds its rows up per branch, day and product, and creates a product it has not seen');
select is((select string_agg(l.line_no || ' ' || f.code || ' ' || p.code || ' ' || trim_scale(l.quantity) || ' '
                             || l.stated_amount_minor || ' ' || l.amount_minor, '; ' order by l.line_no)
             from erp.till_sale_line l
             join erp.facility f on f.facility_id = l.branch_id
             join erp.till_product p on p.till_product_id = l.till_product_id
            where l.decision_id = pg_temp.u('0e3101')),
          '1 BR-001 NUGGETS 2 23 20; 2 BR-001 SW-01 1.5 3416 2970; 3 BR-002 NUGGETS 1 23 20',
          'S2: each line keeps what the file said and what it comes to without VAT, rounded once');
select is((select p.name from erp.till_product p where p.till_product_id = pg_temp.product('nuggets')),
          'Nuggets (first)', 'a new product takes the name its first row gave it, and its code compares without case');
select is((select d.left_out from erp.till_sales_import_decision d where d.decision_id = pg_temp.u('0e3101')),
          '[{"label": "Old Mall", "rows": 2}]'::jsonb, 'S6: a branch left out is recorded with its rows');

-- S3: the same day again replaces it; the first import is kept.
select is(pg_temp.import('0e3102', jsonb_build_array(pg_temp.r('401', pg_temp.ago(3), 'SW-01', '2', 4600)), 0)
            ->> 'replaced_days', '1', 'S3: a day imported again is replaced');
select is((select right(s.as_of_decision_id::text, 4) from erp.till_sales_day s
            where s.branch_id = pg_temp.u('401') and s.sale_day = pg_temp.ago(3)::date),
          '3102', 'S3: the day stands on the later import');
select is((select r.standing_day_count || ' ' || r.day_count from erp.till_sales_imports(pg_temp.u('907'), pg_temp.u('0e3101'), null, 1) r),
          '1 2', 'S3: the earlier import is kept, standing for the day nothing replaced');
select is((select count(*)::integer from erp.till_product where lower(code) = 'nuggets'), 1,
          'a product is created once');

-- Retries and refusals. Each names the first row at fault by its line in the file.
select is(pg_temp.refusal($$select pg_temp.import('0e3101', jsonb_build_array(pg_temp.r('401', pg_temp.ago(3), 'SW-01', '1', 2300)))$$),
          '23505 till_sales_import_decision_pkey', 'a retry is answered as one');
select is(pg_temp.refusal($$select pg_temp.import('0e3103', jsonb_build_array(pg_temp.r('0e3199', pg_temp.ago(3), 'SW-01', '1', 2300)))$$),
          'P0002 facility_exists', 'S6 CONTROL: a row naming no branch refuses the file, never skipped unseen');
select is(pg_temp.refusal($$select pg_temp.import('0e3103', jsonb_build_array(pg_temp.r('403', pg_temp.ago(3), 'SW-01', '1', 2300)))$$),
          '23001 till_sales_at_a_branch', 'a warehouse has no tills');
select is(pg_temp.refusal($$select pg_temp.import('0e3103', jsonb_build_array(pg_temp.r('401', '2026-02-30', 'SW-01', '1', 2300)))$$),
          '23514 till_sale_day_is_a_date', '30 February is refused, never read as 2 March');
select is(pg_temp.refusal($$select pg_temp.import('0e3103', jsonb_build_array(pg_temp.r('401', '30/11/2026', 'SW-01', '1', 2300)))$$),
          '23514 till_sale_day_is_a_date', 'a day is written YYYY-MM-DD');
select is(pg_temp.refusal($$select pg_temp.import('0e3103', jsonb_build_array(pg_temp.r('401', pg_temp.ago(-2), 'SW-01', '1', 2300)))$$),
          '23514 till_sales_not_in_future', 'a day not yet reached is refused');
select is(pg_temp.refusal($$select pg_temp.import('0e3103', jsonb_build_array(pg_temp.r('401', '2025-01-01', 'SW-01', '1', 2300),
                                                                              pg_temp.r('401', '2026-01-03', 'SW-01', '1', 2300)))$$),
          '23514 till_sales_import_days_are_a_period', 'an import covers at most 366 days');
select is(pg_temp.refusal($$select pg_temp.import('0e3103', jsonb_build_array(pg_temp.r('401', pg_temp.ago(3), 'SW-01', '1', 2300)
                                                                              || '{"quantity": 1}'::jsonb))$$),
          '23514 till_sale_line_quantity_is_exact', 'a quantity sent as a number is refused, never passed through a float');
select is(pg_temp.refusal($$select pg_temp.import('0e3103', jsonb_build_array(pg_temp.r('401', pg_temp.ago(3), 'SW-01', '1', 2300)
                                                                              || '{"amount_minor": "23.00"}'::jsonb))$$),
          '23514 till_sale_line_amount_is_bounded', 'an amount is whole halalas, never text');
select is(pg_temp.refusal($$select pg_temp.import('0e3103', jsonb_build_array(pg_temp.r('401', pg_temp.ago(3), 'SW-01', '1', 2300)
                                                                              || '{"price": 1}'::jsonb))$$),
          '23514 till_sale_row_is_stated', 'a row names nothing else');
select is(pg_temp.refusal($$select pg_temp.import('0e3103', jsonb_build_array(pg_temp.r('401', pg_temp.ago(3), '  ', '1', 2300)))$$),
          '23514 till_product_code_is_canonical', 'a product has a code');
select is(pg_temp.refusal($$select pg_temp.import('0e3103', '[]'::jsonb)$$),
          '23514 till_sales_import_row_count_is_bounded', 'an import holds a row at least');
select is(pg_temp.refusal($$select pg_temp.import('0e3103', jsonb_build_array(pg_temp.r('401', pg_temp.ago(3), 'SW-01', '1', 2300)), 10001)$$),
          '23514 till_sales_import_vat_is_known', 'a VAT rate is 0 to 100%');
select is(pg_temp.refusal($$select pg_temp.import('0e3103', jsonb_build_array(pg_temp.r('401', pg_temp.ago(3), 'SW-01', '1', 2300)), 1500,
                                                  '[{"label": "Old Mall", "rows": 2}, {"label": "old mall", "rows": 1}]')$$),
          '23514 till_sales_import_left_out_is_a_list', 'a branch is left out once');

-- ---------------------------------------------------------------------------
-- Mappings (S5)
-- ---------------------------------------------------------------------------

-- NUGGETS from three days ago, back past its first sale: 6 strips, in a tray of 40, as 0.15.
select erp.set_till_product_mapping(pg_temp.u('0e3111'), pg_temp.product('NUGGETS'), pg_temp.ago(4)::date,
                                    pg_temp.lines('4207', '0.15', '4211', '1'), 'testing', pg_temp.u('907'), now());
select is((select string_agg(r.code || ' ' || r.expected_base_quantity, '; ')
             from erp.till_sales_usage(pg_temp.u('907'), pg_temp.u('402'), pg_temp.ago(4)::date, pg_temp.ago(2)::date) r),
          'PK-MEAL-BOX-M 1; SF-CHK-STRIPS 6',
          'S5, S7: a mapping dated back counts the sales already imported, its pack in the item''s base unit');
select is(pg_temp.refusal($$select erp.set_till_product_mapping(pg_temp.u('0e3112'), pg_temp.product('NUGGETS'), current_date,
                            pg_temp.lines('4227', '1'), 'testing', pg_temp.u('907'), now())$$),
          'P0002 item_unit_exists', 'another brand''s pack answers as a missing one');
select is(pg_temp.refusal($$select erp.set_till_product_mapping(pg_temp.u('0e3112'), pg_temp.product('NUGGETS'), current_date,
                            pg_temp.lines('4214', '1'), 'testing', pg_temp.u('907'), now())$$),
          '23001 item_kind_not_allowed', 'a sale uses no cleaning supply');
select is(pg_temp.refusal($$select erp.set_till_product_mapping(pg_temp.u('0e3112'), pg_temp.product('NUGGETS'), current_date,
                            pg_temp.lines('4205', '1', '4207', '1'), 'testing', pg_temp.u('907'), now())$$),
          '23514 till_mapping_line_item_once', 'one line per item');
select is(pg_temp.refusal($$select erp.set_till_product_mapping(pg_temp.u('0e3112'), pg_temp.product('NUGGETS'), current_date,
                            pg_temp.lines('4205', '0'), 'testing', pg_temp.u('907'), now())$$),
          '23514 till_mapping_line_quantity_is_exact', 'a line uses more than nothing');
select is(pg_temp.refusal($$select erp.set_till_product_mapping(pg_temp.u('0e3112'), pg_temp.product('NUGGETS'), current_date,
                            '[]'::jsonb, 'testing', pg_temp.u('907'), now())$$),
          '23514 till_mapping_lines_are_stated', 'a mapping uses something; a product that uses nothing is cleared');
select is(pg_temp.refusal($$select erp.set_till_product_mapping(pg_temp.u('0e3112'), pg_temp.product('NUGGETS'), current_date + 400,
                            pg_temp.lines('4205', '1'), 'testing', pg_temp.u('907'), now())$$),
          '23514 till_mapping_effective_from_is_a_day', 'a mapping counts from at most a year ahead');
select is(pg_temp.refusal($$select erp.set_till_product_mapping(pg_temp.u('0e3112'), pg_temp.product('NUGGETS'), current_date,
                            pg_temp.lines('4205', '1'), 'testing', pg_temp.u('904'), now())$$),
          '23001 -', 'S8 CONTROL: the warehouse manager maps nothing');
select is(pg_temp.refusal($$select erp.set_till_product_mapping(pg_temp.u('0e3111'), pg_temp.product('NUGGETS'), current_date,
                            pg_temp.lines('4205', '1'), 'testing', pg_temp.u('907'), now())$$),
          '23505 till_mapping_decision_pkey', 'a retried mapping is answered as one');
select is(pg_temp.refusal($$select erp.clear_till_product_mapping(pg_temp.u('0e3113'), pg_temp.product('FRIES'), current_date,
                            'testing', pg_temp.u('907'), now())$$),
          '23001 till_mapping_none_to_clear', 'a product with no mapping on the day has nothing to clear');
select erp.clear_till_product_mapping(pg_temp.u('0e3113'), pg_temp.product('NUGGETS'), pg_temp.ago(3)::date,
                                      'testing', pg_temp.u('907'), now());
select is(pg_temp.in_force('NUGGETS', pg_temp.ago(4)::date) || ' ' || pg_temp.in_force('NUGGETS', pg_temp.ago(3)::date),
          '3111 none', 'S5: the clearing counts from its day, and the mapping before it still counts before');

-- ---------------------------------------------------------------------------
-- The guards — they bind the owner too
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$update erp.till_sale_line set amount_minor = 0 where decision_id = pg_temp.u('7101')$$),
          '23001 till_sale_line_fixed', 'what a file said is written once');
select is(pg_temp.refusal($$delete from erp.till_sales_day where branch_id = pg_temp.u('402')$$),
          '23001 till_sales_day_never_deleted', 'a day''s sales are replaced, never deleted');
select is(pg_temp.refusal($$update erp.till_sales_day set as_of_decision_id = pg_temp.u('7101')
                             where branch_id = pg_temp.u('401') and sale_day = date '2026-12-01'$$),
          '23001 till_sales_day_moves_forward', 'CONTROL: a day never goes back to a file that was replaced');
select is(pg_temp.refusal($$update erp.till_product set name = 'renamed' where code = 'SW-01'$$),
          '23001 till_product_fixed', 'a till product is written once');
select is(pg_temp.refusal($$delete from erp.till_mapping_decision where decision_id = pg_temp.u('7304')$$),
          '23001 -', 'a mapping decision is never deleted');

-- A code is one brand's: the second brand's tills may name COLA too. Recorded here as the owner,
-- since 0010's second brand owns no branch to import from.
insert into erp.till_sales_import_decision (decision_id, kind, brand_id, file_name, amounts_vat_bp, first_day,
                                            last_day, row_count, left_out, left_out_row_count, actor_id, decided_at)
values (pg_temp.u('0e3190'), 'sales_imported', pg_temp.u('202'), 'second.csv', 1500, date '2026-11-30',
        date '2026-11-30', 1, '[]', 0, pg_temp.u('907'), now());
insert into erp.till_product (till_product_id, brand_id, code, name, first_decision_id)
values (erp.till_product_id(pg_temp.u('202'), 'COLA'), pg_temp.u('202'), 'COLA', 'Cola', pg_temp.u('0e3190'));

-- Every product, walked a page of one at a time from each page's last code and id.
create function pg_temp.walk() returns text language plpgsql as $f$
declare
  v_code text; v_id uuid; v_out text[] := '{}'; r record;
begin
  loop
    select * into r from erp.till_products(pg_temp.u('907'), null, false, v_code, v_id, 1);
    exit when not found;
    v_out := v_out || (r.code || '/' || right(r.brand_id::text, 3));
    v_code := r.code; v_id := r.till_product_id;
  end loop;
  return array_to_string(v_out, ' ');
end
$f$;

select is(pg_temp.walk(),
          (select string_agg(r.code || '/' || right(r.brand_id::text, 3), ' ')
             from erp.till_products(pg_temp.u('907'), null, false, null, null, 500) r),
          'CONTROL: pages of one list every product one page lists, two brands'' COLA included');
select is(pg_temp.refusal($$select * from erp.till_products(pg_temp.u('907'), null, false, 'COLA', null, 1)$$),
          '22023 till_products_cursor', 'a page starts after a code and an id together, never a code alone');

select * from finish();
rollback;
