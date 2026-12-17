-- pgTAP · branch stock, step 2b: waste and damage at a branch, with a photo
--
-- 0072 (ADR-0080's step 2b addendum). W3-B, as the owner answered it on 2026-12-17: a waste or
-- a damage at a branch is recorded only with one to three photos, in one transaction with the
-- stock it takes out. Refusals are asserted by the CONSTRAINT they name, through
-- pg_temp.refusal(). Every stateful case is rolled back.
--
-- The seed (0076): BR-001 (…0401) closes at 02:00; its worker …0901 reads and writes its stock;
-- …0903 is BR-002's. The warehouse (…0403) and its manager (…0904) are 0020's. Fixture ids are
-- …0e72NN.

begin;
select plan(26);

-- ---------------------------------------------------------------------------
-- Helpers — pgTAP only; db-fixtures never sees them
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

create function pg_temp.l(p_unit text, p_qty text, p_dir text default null) returns jsonb language sql immutable as $f$
  select jsonb_build_object('item_unit_id', pg_temp.u(p_unit), 'quantity', p_qty)
         || case when p_dir is null then '{}'::jsonb else jsonb_build_object('direction', p_dir) end
$f$;

-- A JPEG's first bytes are all 0072 reads of it; a PNG's and a WebP's likewise.
create function pg_temp.jpeg() returns bytea language sql immutable as $f$ select '\xffd8ffe000104a464946'::bytea $f$;
create function pg_temp.png() returns bytea language sql immutable as $f$ select '\x89504e470d0a1a0a0000000d'::bytea $f$;
create function pg_temp.webp() returns bytea language sql immutable as $f$ select '\x52494646240000005745425056503820'::bytea $f$;

create function pg_temp.stock_in(p_id text, p_qty text default '5', p_facility text default '401', p_actor text default '901')
returns void language sql as $f$
  select erp.record_stock_adjustment(pg_temp.u(p_id), pg_temp.u(p_facility), 'adjustment', null,
                                     jsonb_build_array(pg_temp.l('4225', p_qty, 'in')),
                                     'testing', null, pg_temp.u(p_actor), now())
$f$;

create function pg_temp.waste(p_id text, p_kind text default 'waste', p_qty text default '2',
                              p_types text[] default array['image/jpeg'], p_photos bytea[] default null,
                              p_actor text default '901', p_facility text default '401', p_override text default null)
returns void language sql as $f$
  select erp.record_branch_waste(pg_temp.u(p_id), pg_temp.u(p_facility), p_kind, null,
                                 jsonb_build_array(pg_temp.l('4225', p_qty)), 'testing', p_override,
                                 p_types, coalesce(p_photos, array[pg_temp.jpeg()]), pg_temp.u(p_actor), now())
$f$;

-- A waste that may be refused, its refusal swallowed: what is left behind is the question.
create function pg_temp.try_waste(p_id text) returns void language plpgsql as $f$
begin
  perform pg_temp.waste(p_id);
exception when others then null;
end
$f$;

-- What a sequence of statements is refused with — 'SQLSTATE constraint', '-' for none named —
-- or 'none'. Always rolled back. '(native)' marks a refusal PostgreSQL raised itself.
create function pg_temp.refusal(variadic p_sql text[]) returns text language plpgsql as $f$
declare
  s text;
  v_state text;
  v_constraint text;
  v_context text;
begin
  foreach s in array p_sql loop execute s; end loop;
  raise exception 'no refusal' using errcode = 'P0099';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_constraint = constraint_name, v_context = pg_exception_context;
  if v_state = 'P0099' then return 'none'; end if;
  return v_state || ' ' || coalesce(nullif(v_constraint, ''), '-')
         || case when split_part(v_context, E'\n', 1) like '% at RAISE' then '' else ' (native)' end;
end
$f$;

-- What a read answers after a sequence of statements. Always rolled back.
create function pg_temp.after(p_read text, variadic p_sql text[]) returns text language plpgsql as $f$
declare
  s text;
  v_out text;
begin
  foreach s in array p_sql loop execute s; end loop;
  execute p_read into v_out;
  raise exception 'roll back' using errcode = 'P0099';
exception when sqlstate 'P0099' then
  return v_out;
end
$f$;

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select has_table('erp', 'branch_waste_photo', 'erp.branch_waste_photo exists');
select has_function('erp', 'record_branch_waste',
  array['uuid', 'uuid', 'text', 'timestamp with time zone', 'jsonb', 'text', 'text', 'text[]', 'bytea[]', 'uuid', 'timestamp with time zone'],
  'erp.record_branch_waste() exists');

-- ---------------------------------------------------------------------------
-- W1. The photo is required, and the old way in refuses a branch's write-off
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.stock_in('e7201')$$,
                          $$select erp.record_stock_adjustment(pg_temp.u('e7202'), pg_temp.u('401'), 'waste', null,
                              jsonb_build_array(pg_temp.l('4225', '1')), 'testing', null, pg_temp.u('901'), now())$$),
  '23001 branch_waste_needs_a_photo', 'CONTROL: a waste at a branch through 0020''s route is refused by name');
select is(pg_temp.refusal($$select pg_temp.stock_in('e7203')$$,
                          $$select erp.record_stock_adjustment(pg_temp.u('e7204'), pg_temp.u('401'), 'damage', null,
                              jsonb_build_array(pg_temp.l('4225', '1')), 'testing', null, pg_temp.u('901'), now())$$),
  '23001 branch_waste_needs_a_photo', 'and so is a damage');
select is(pg_temp.refusal($$select pg_temp.stock_in('e7205')$$,
                          $$select erp.record_stock_adjustment(pg_temp.u('e7206'), pg_temp.u('401'), 'expiry', null,
                              jsonb_build_array(pg_temp.l('4225', '1')), 'testing', null, pg_temp.u('901'), now())$$),
  'none', 'an expiry needs none, which the answer did not cover');
select is(pg_temp.refusal($$select erp.record_stock_adjustment(pg_temp.u('e7207'), pg_temp.u('403'), 'waste', null,
                              jsonb_build_array(pg_temp.l('4225', '1')), 'testing', null, pg_temp.u('904'), now())$$),
  'none', 'nor a waste at a warehouse');
select is(pg_temp.refusal($$select pg_temp.stock_in('e7208')$$,
                          $$select pg_temp.waste('e7209', 'waste', '2', array[]::text[], array[]::bytea[])$$),
  '23514 branch_waste_has_one_to_three_photos', 'a waste with no photo is refused');
select is(pg_temp.refusal($$select pg_temp.stock_in('e7210')$$,
                          $$select pg_temp.waste('e7211', 'waste', '2', array['image/jpeg','image/jpeg','image/jpeg','image/jpeg'],
                                                 array[pg_temp.jpeg(), pg_temp.jpeg(), pg_temp.jpeg(), pg_temp.jpeg()])$$),
  '23514 branch_waste_has_one_to_three_photos', 'and so is one with four');
select is(pg_temp.refusal($$select pg_temp.stock_in('e7212')$$,
                          $$select pg_temp.waste('e7213', 'waste', '2', array['image/jpeg','image/png'], array[pg_temp.jpeg()])$$),
  '23514 branch_waste_has_one_to_three_photos', 'and one whose types and photos do not pair');

-- ---------------------------------------------------------------------------
-- What it records
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select b.on_hand::text || ' ' || (select string_agg(p.seq || ':' || p.content_type || ':' || p.kind, ',' order by p.seq)
                                   from erp.branch_waste_photo p where p.decision_id = pg_temp.u('e7215'))
                          from erp.stock_balance b where b.facility_id = pg_temp.u('401') and b.item_id = pg_temp.u('4111')$$,
                        $$select pg_temp.stock_in('e7214')$$,
                        $$select pg_temp.waste('e7215', 'waste', '2', array['image/jpeg','image/png','image/webp'],
                                               array[pg_temp.jpeg(), pg_temp.png(), pg_temp.webp()])$$),
  '3 1:image/jpeg:waste,2:image/png:waste,3:image/webp:waste', 'a waste takes its stock out and keeps its three photos, numbered in order');
select is(pg_temp.after($$select (p.sha256 = encode(sha256(pg_temp.jpeg()), 'hex'))::text from erp.branch_waste_photo p where p.decision_id = pg_temp.u('e7217')$$,
                        $$select pg_temp.stock_in('e7216')$$,
                        $$select pg_temp.waste('e7217', 'damage')$$),
  'true', 'a damage keeps its photo, named by its SHA-256');
select is(pg_temp.refusal($$select pg_temp.stock_in('e7218', '1')$$,
                          $$select pg_temp.waste('e7219', 'waste', '2')$$),
  'none', 'a write-off below zero is recorded with a warning, with its photo (0311: below zero is recorded with a warning, owner Q4)');
select is(pg_temp.after($$select count(*)::text from erp.branch_waste_photo p where p.decision_id = pg_temp.u('e7221')$$,
                        $$select pg_temp.stock_in('e7220', '1')$$,
                        $$select pg_temp.try_waste('e7221')$$),
  '1', 'and keeps its photo (0311: below zero is recorded with a warning, owner Q4)');

-- ---------------------------------------------------------------------------
-- W2. An image, and small
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.stock_in('e7222')$$,
                          $$select pg_temp.waste('e7223', 'waste', '2', array['image/jpeg'], array['\x25504446'::bytea])$$),
  '23514 branch_waste_photo_is_an_image', 'a PDF is no photo');
select is(pg_temp.refusal($$select pg_temp.stock_in('e7224')$$,
                          $$select pg_temp.waste('e7225', 'waste', '2', array['image/png'], array[pg_temp.jpeg()])$$),
  '23514 branch_waste_photo_is_an_image', 'nor a JPEG that says it is a PNG');
select is(pg_temp.refusal($$select pg_temp.stock_in('e7226')$$,
                          $$select pg_temp.waste('e7227', 'waste', '2', array['image/jpeg'],
                                                 array[pg_temp.jpeg() || decode(repeat('00', 1048576), 'hex')])$$),
  '23514 branch_waste_photo_is_small', 'nor anything past 1 MiB');
select is(pg_temp.refusal($$select pg_temp.stock_in('e7228')$$,
                          $$select pg_temp.waste('e7229', 'waste', '2', array['image/jpeg'], array[''::bytea])$$),
  '23514 branch_waste_photo_is_small', 'nor nothing');

-- ---------------------------------------------------------------------------
-- Where, who and when
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select erp.record_branch_waste(pg_temp.u('e7230'), pg_temp.u('403'), 'waste', null,
                              jsonb_build_array(pg_temp.l('4225', '1')), 'testing', null, array['image/jpeg'], array[pg_temp.jpeg()],
                              pg_temp.u('904'), now())$$),
  '23001 branch_waste_is_a_branchs', 'the photo route is a branch''s');
select is(pg_temp.refusal($$select pg_temp.stock_in('e7231')$$,
                          $$select pg_temp.waste('e7232', 'expiry')$$),
  '23514 stock_decision_kind_is_known', 'and records a waste or a damage only');
select is(pg_temp.refusal($$select pg_temp.stock_in('e7233')$$,
                          $$select pg_temp.waste('e7234', 'waste', '2', array['image/jpeg'], null, '903')$$),
  '23001 -', 'another branch''s worker records none here');
select is(pg_temp.refusal($$select pg_temp.stock_in('e7235')$$,
                          $$select pg_temp.waste('e7236')$$,
                          $$select pg_temp.waste('e7236')$$),
  '23505 stock_decision_pkey', 'a retry is answered on the stock log''s key, by the route');

-- ---------------------------------------------------------------------------
-- Reading them
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select string_agg(p.seq || ':' || p.byte_size, ',' order by p.seq)
                          from erp.branch_waste_photos(pg_temp.u('901'), pg_temp.u('401'), pg_temp.u('e7238')) p$$,
                        $$select pg_temp.stock_in('e7237')$$,
                        $$select pg_temp.waste('e7238', 'waste', '2', array['image/jpeg','image/png'], array[pg_temp.jpeg(), pg_temp.png()])$$),
  '1:10,2:12', 'the branch reads a write-off''s photos, without their bytes');
select is(pg_temp.after($$select (c.content = pg_temp.png())::text
                          from erp.branch_waste_photo_content(pg_temp.u('901'), pg_temp.u('401'), pg_temp.u('e7240'), 2) c$$,
                        $$select pg_temp.stock_in('e7239')$$,
                        $$select pg_temp.waste('e7240', 'waste', '2', array['image/jpeg','image/png'], array[pg_temp.jpeg(), pg_temp.png()])$$),
  'true', 'and one photo whole');
select is(pg_temp.refusal($$select pg_temp.stock_in('e7241')$$,
                          $$select pg_temp.waste('e7242')$$,
                          $$select * from erp.branch_waste_photos(pg_temp.u('903'), pg_temp.u('401'), pg_temp.u('e7242'))$$),
  '23001 -', 'another branch''s worker reads none of them');
select is(pg_temp.refusal($$select pg_temp.stock_in('e7243')$$,
                          $$select pg_temp.waste('e7244')$$,
                          $$select * from erp.branch_waste_photo_content(pg_temp.u('900'), pg_temp.u('402'), pg_temp.u('e7244'), 1)$$),
  'P0002 branch_waste_photo_exists', 'and a photo read at another branch answers as missing');

-- ---------------------------------------------------------------------------
-- W3. Kept
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.stock_in('e7245')$$,
                          $$select pg_temp.waste('e7246')$$,
                          $$delete from erp.branch_waste_photo where decision_id = pg_temp.u('e7246')$$),
  '23001 branch_waste_photo_is_kept_90_days', 'a photo is kept 90 days, even from the owner');

select * from finish();
rollback;
