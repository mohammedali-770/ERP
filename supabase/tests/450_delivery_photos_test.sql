-- pgTAP · photos on a short or damaged delivery (0045, ADR-0054)
--
-- Cases marked CONTROL are why the suite exists: a photo only of a standing receipt that found
-- something wrong, at most three, an image by its bytes, never changed, kept 90 days, and read
-- only where its order is.
--
-- The seed: BR-002 (…0402) approved order …6403 from WH-001 (…0403), two lines. The warehouse
-- manager (…0904) sends it from WH-001 and receives it organisation-wide, as pgTAP 210 does.
-- The branch worker (…0901) works at BR-001 (…0401), another branch.
--
-- Every stateful case runs inside pg_temp.after() or pg_temp.refusal(), which roll back.
-- Fixture ids are …0e45NN.

begin;
select plan(15);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

-- A tiny JPEG, as far as its first bytes say.
create function pg_temp.jpeg() returns bytea language sql immutable as $f$
  select '\xffd8ffe000104a46494600010100000100010000ffd9'::bytea
$f$;

-- Sent from WH-001 and received with 1 carton of line 1 damaged (or whole).
create function pg_temp.arrive(p_damaged text default '1') returns void language sql as $f$
  select erp.dispatch_branch_order(pg_temp.u('e4501'), pg_temp.u('403'), pg_temp.u('6403'), null, null, pg_temp.u('904'), now());
  select erp.receive_branch_order(pg_temp.u('e4502'), null, pg_temp.u('6403'),
    jsonb_build_array(jsonb_build_object('line_no', 1, 'short_quantity', '0', 'damaged_quantity', p_damaged),
                      jsonb_build_object('line_no', 2, 'short_quantity', '0', 'damaged_quantity', '0')),
    null, null, null, null, pg_temp.u('904'), now());
$f$;

create function pg_temp.add(p_id text, p_type text default 'image/jpeg', p_content bytea default null,
                            p_facility text default null, p_actor text default '904', p_at timestamptz default now())
returns void language sql as $f$
  select erp.add_delivery_photo(pg_temp.u(p_id), pg_temp.u(p_facility), pg_temp.u('6403'), pg_temp.u('e4502'),
                                p_type, coalesce(p_content, pg_temp.jpeg()), pg_temp.u(p_actor), p_at)
$f$;

create function pg_temp.listed(p_actor text default '904', p_facility text default null) returns text language sql as $f$
  select coalesce(string_agg(x.seq || ':' || x.content_type || ':' || x.byte_size || ':' || x.receipt_reversed, ',' order by x.seq), 'none')
    from erp.delivery_photos(pg_temp.u(p_actor), pg_temp.u(p_facility), pg_temp.u('6403')) x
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

select ok(has_function_privilege('erp_app', 'erp.add_delivery_photo(uuid, uuid, uuid, uuid, text, bytea, uuid, timestamptz)', 'execute')
          and has_function_privilege('erp_app', 'erp.delivery_photos(uuid, uuid, uuid)', 'execute')
          and has_function_privilege('erp_app', 'erp.delivery_photo_content(uuid, uuid, uuid)', 'execute')
          and not has_function_privilege('public', 'erp.add_delivery_photo(uuid, uuid, uuid, uuid, text, bytea, uuid, timestamptz)', 'execute')
          and not has_table_privilege('erp_app', 'erp.delivery_photo', 'insert, update, delete, truncate'),
  'the runtime calls the three routes and writes the table only through them');

-- ---------------------------------------------------------------------------
-- Adding
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$ select pg_temp.listed() $$, $$ select pg_temp.arrive() $$, $$ select pg_temp.add('e4510') $$,
                        $$ select pg_temp.add('e4511', 'image/png', '\x89504e470d0a1a0a0000'::bytea) $$),
  '1:image/jpeg:22:false,2:image/png:10:false', 'P1: a damaged delivery takes photos, numbered one after the other');
select is(pg_temp.after($$ select (select (content = pg_temp.jpeg() and sha256 = encode(sha256(pg_temp.jpeg()), 'hex'))::text
                                     from erp.delivery_photo_content(pg_temp.u('904'), pg_temp.u('402'), pg_temp.u('e4510'))) $$,
                        $$ select pg_temp.arrive() $$, $$ select pg_temp.add('e4510') $$),
  'true', 'its bytes come back as sent, read at the branch, with their SHA-256');
select is(pg_temp.refusal($$ select pg_temp.arrive() $$, $$ select pg_temp.add('e4510') $$, $$ select pg_temp.add('e4511') $$,
                          $$ select pg_temp.add('e4512') $$, $$ select pg_temp.add('e4513') $$),
  '23514 delivery_photo_at_most_three', 'CONTROL: a fourth photo is refused');
select is(pg_temp.refusal($$ select pg_temp.arrive('0') $$, $$ select pg_temp.add('e4510') $$),
  '23001 delivery_photo_of_a_problem', 'CONTROL: a delivery that arrived whole takes no photo');
select is(pg_temp.refusal($$ select pg_temp.add('e4510') $$),
  'P0002 delivery_photo_receipt_stands', 'nor does an order not yet received');
select is(pg_temp.refusal($$ select pg_temp.arrive() $$,
                          $$ select erp.reverse_branch_order_receipt(pg_temp.u('e4503'), pg_temp.u('403'), pg_temp.u('6403'), 'testing',
                                                                     null, pg_temp.u('904'), now()) $$,
                          $$ select pg_temp.add('e4510') $$),
  'P0002 delivery_photo_receipt_stands', 'nor a receipt since reversed');
select is(pg_temp.refusal($$ select pg_temp.arrive() $$, $$ select pg_temp.add('e4510', 'image/png') $$)
          || ' / ' || pg_temp.refusal($$ select pg_temp.arrive() $$, $$ select pg_temp.add('e4510', 'image/gif', '\x47494638'::bytea) $$),
  '23514 delivery_photo_is_an_image / 23514 delivery_photo_is_an_image',
  'CONTROL (P3): a JPEG called a PNG, or a GIF, is refused by its bytes');
select is(pg_temp.refusal($$ select pg_temp.arrive() $$,
                          $$ select pg_temp.add('e4510', 'image/jpeg', pg_temp.jpeg() || decode(repeat('00', 1048576), 'hex')) $$),
  '23514 delivery_photo_is_small', 'a photo past 1 MiB is refused');
select is(pg_temp.refusal($$ select pg_temp.arrive() $$, $$ select pg_temp.add('e4510', p_facility => '403') $$),
  '23001 branch_order_acted_at_its_branch', 'P2: the supplier side adds none');
select is(pg_temp.refusal($$ select pg_temp.arrive() $$, $$ select pg_temp.add('e4510') $$, $$ select pg_temp.add('e4510') $$),
  '23505 delivery_photo_pkey', 'a retry is answered on its own id');

-- ---------------------------------------------------------------------------
-- Kept, and read only where the order is
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$ select pg_temp.arrive() $$, $$ select pg_temp.add('e4510') $$,
                          $$ update erp.delivery_photo set content_type = 'image/png' $$)
          || ' / ' || pg_temp.refusal($$ select pg_temp.arrive() $$, $$ select pg_temp.add('e4510') $$,
                                      $$ delete from erp.delivery_photo $$)
          || ' / ' || pg_temp.refusal($$ select pg_temp.arrive() $$, $$ select pg_temp.add('e4510') $$,
                                      $$ truncate erp.delivery_photo $$),
  '23001 delivery_photo_is_fixed / 23001 delivery_photo_is_kept_90_days / 23001 -',
  'CONTROL (P4): never changed, kept 90 days, never truncated, by the owner too');
select is(pg_temp.after($$ select pg_temp.listed() $$, $$ select pg_temp.arrive() $$,
                        $$ select pg_temp.add('e4510', p_at => now() - interval '91 days') $$,
                        $$ delete from erp.delivery_photo where added_at < now() - interval '90 days' $$),
  'none', 'past 90 days the owner deletes it');
select is(pg_temp.refusal($$ select pg_temp.arrive() $$, $$ select pg_temp.add('e4510') $$,
                          $$ select pg_temp.listed('901', '401') $$)
          || ' / ' || pg_temp.refusal($$ select pg_temp.arrive() $$, $$ select pg_temp.add('e4510') $$,
                                      $$ select * from erp.delivery_photo_content(pg_temp.u('901'), pg_temp.u('401'), pg_temp.u('e4510')) $$),
  'P0002 branch_order_exists / P0002 delivery_photo_exists', 'CONTROL: another branch reads neither the list nor a photo');
select is(pg_temp.refusal($$ select * from erp.delivery_photos(pg_temp.u('907'), null, pg_temp.u('6403')) $$),
  '23001 -', 'IAM-006: the accountant, who holds no branch order, reads no photo');

select * from finish();
rollback;
