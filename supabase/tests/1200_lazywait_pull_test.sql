-- pgTAP · the Lazywait pull: a brand's day fetched from Lazywait and imported as till sales
--
-- 0120 records who connected Lazywait, how its branches are matched to ours, and every pull; a
-- pull imports through 0031's route as by whoever connected (ADR-0120, L1 to L4). Cases marked
-- CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 1040: every stateful case runs inside pg_temp.after() or pg_temp.refusal().
--
-- Who: the administrator (…0900), who alone connects; the accountant (…0907), who matches
-- branches; the BR-001 cashier (…0901).
-- Where: the seed's brand (…0201); BR-001 (…0401), BR-002 (…0402), WH-001 (…0403).
--
-- Fixture ids are …0ec0NN, a range no seed row and no other suite uses.

begin;
select plan(33);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null when length(p) = 36 then p::uuid
              else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.yesterday() returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date - 1
$f$;

create function pg_temp.connect(p_id text, p_actor text default '900', p_client text default 'lwmcpc_test',
                                p_token text default repeat('A', 64))
returns void language sql as $f$
  select erp.connect_lazywait(pg_temp.u(p_id), pg_temp.u('201'), p_client, p_token, now() + interval '1 hour',
                              pg_temp.u(p_actor), now())
$f$;

create function pg_temp.disconnect(p_id text, p_actor text default '900')
returns void language sql as $f$
  select erp.disconnect_lazywait(pg_temp.u(p_id), pg_temp.u('201'), pg_temp.u(p_actor), now())
$f$;

create function pg_temp.branch(p_id text, p_lw text, p_facility text, p_expected text default null,
                               p_actor text default '907')
returns void language sql as $f$
  select erp.set_lazywait_branch(pg_temp.u(p_id), pg_temp.u('201'), p_lw, ' Branch ' || p_lw || ' ', 'فرع',
                                 pg_temp.u(p_facility), pg_temp.u(p_expected), pg_temp.u(p_actor), now())
$f$;

-- A pull of yesterday under connection p_conn: branches lw-1 and lw-2 read; lw-1 sold two wraps
-- and lw-2 a cola, unless p_items says otherwise.
create function pg_temp.pull(p_id text, p_import text, p_conn text, p_items jsonb default null,
                             p_day date default null)
returns jsonb language sql as $f$
  select erp.pull_lazywait_day(pg_temp.u(p_id), pg_temp.u(p_import), pg_temp.u('201'), pg_temp.u(p_conn),
           coalesce(p_day, pg_temp.yesterday()),
           '[{"lazywait_branch_id": "lw-1", "name_en": "Nasserah"}, {"lazywait_branch_id": "lw-2", "name_en": "Safwa"}]'::jsonb,
           coalesce(p_items,
             '[{"lazywait_branch_id": "lw-1", "code": "SW-01", "name": "Spicy wrap", "quantity": "2", "amount_minor": 4000},
               {"lazywait_branch_id": "lw-2", "code": "COLA", "name": "Cola", "quantity": "1", "amount_minor": 435}]'::jsonb),
           now())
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
-- Connecting (L4)
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select status || ' ' || client_id || ' ' || connected_by_name_en
                            from erp.lazywait_status(pg_temp.u('900')) where brand_id = pg_temp.u('201')$$,
  $$select pg_temp.connect('ec001')$$),
  'connected lwmcpc_test ' || (select full_name_en from erp.person where person_id = pg_temp.u('900')),
  'the administrator connects the brand to Lazywait');
select is(pg_temp.after($$select count(*)::text || ' ' || min(token_sealed) from erp.lazywait_pull_targets()$$,
  $$select pg_temp.connect('ec001')$$),
  '1 ' || repeat('A', 64), 'the pull finds the connection and its sealed tokens');
select is(pg_temp.refusal($$select pg_temp.connect('ec001', p_actor => '907')$$),
  '23001 -', 'CONTROL: the accountant does not connect (L4)');
select is(pg_temp.refusal($$select pg_temp.connect('ec001', p_token => 'not sealed!')$$),
  '23514 lazywait_token_is_sealed', 'tokens reach the database sealed');
select is(pg_temp.refusal($$select pg_temp.connect('ec001', p_client => 'bad client')$$),
  '23514 lazywait_client_id_is_canonical', 'a connection names its client');
select is(pg_temp.refusal($$select pg_temp.connect('ec001')$$, $$select pg_temp.connect('ec001')$$),
  '23505 lazywait_connection_decision_pkey', 'a retry is answered as a retry');
select is(pg_temp.refusal($$select * from erp.lazywait_status(pg_temp.u('907'))$$),
  '23001 -', 'the accountant does not read the connection');
select is(pg_temp.refusal($$set local role erp_read$$, $$select count(*) from erp.lazywait_credential$$),
  '42501 -', 'CONTROL: the reporting role cannot read the tokens');
select is(pg_temp.after($$select (select count(*) from erp.lazywait_credential)::text || ' '
                                 || (select count(*) from erp.lazywait_pull_targets())::text || ' '
                                 || (select status from erp.lazywait_connection)$$,
  $$select pg_temp.connect('ec001')$$, $$select pg_temp.disconnect('ec002')$$),
  '0 0 disconnected', 'a disconnect removes the tokens, and nothing pulls');
select is(pg_temp.refusal($$select pg_temp.disconnect('ec002')$$),
  '23001 lazywait_is_connected', 'only a connected brand is disconnected');
select is(pg_temp.after($$select token_sealed from erp.lazywait_credential$$,
  $$select pg_temp.connect('ec001')$$,
  $$select erp.store_lazywait_tokens(pg_temp.u('201'), pg_temp.u('ec001'), repeat('B', 64), now() + interval '1 hour')$$),
  repeat('B', 64), 'a refresh replaces the tokens');
select is(pg_temp.refusal($$select pg_temp.connect('ec001')$$, $$select pg_temp.connect('ec002')$$,
  $$select erp.store_lazywait_tokens(pg_temp.u('201'), pg_temp.u('ec001'), repeat('B', 64), now() + interval '1 hour')$$),
  '23001 lazywait_connection_stale', 'CONTROL: tokens for a replaced connection are refused');

-- ---------------------------------------------------------------------------
-- Matching branches (L3)
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select kind || ' ' || f.code from erp.lazywait_branch b
                            join erp.lazywait_branch_decision d on d.decision_id = b.as_of_decision_id
                            join erp.facility f on f.facility_id = b.facility_id where b.lazywait_branch_id = 'lw-1'$$,
  $$select pg_temp.branch('ec011', 'lw-1', '401')$$),
  'matched BR-001', 'the accountant matches a Lazywait branch to ours');
select is(pg_temp.after($$select kind || ' ' || coalesce(b.facility_id::text, '-') || ' ' || b.name_en from erp.lazywait_branch b
                            join erp.lazywait_branch_decision d on d.decision_id = b.as_of_decision_id
                           where b.lazywait_branch_id = 'lw-2'$$,
  $$select pg_temp.branch('ec012', 'lw-2', null)$$),
  'left_out - Branch lw-2', 'or leaves it out on purpose, keeping Lazywait''s name trimmed');
select is(pg_temp.refusal($$select pg_temp.branch('ec011', 'lw-1', '403')$$),
  'P0002 lazywait_branch_is_ours', 'a warehouse is no Lazywait branch');
select is(pg_temp.refusal($$select pg_temp.branch('ec011', 'lw-1', '401')$$, $$select pg_temp.branch('ec012', 'lw-2', '401')$$),
  '23505 ux_lazywait_branch_facility', 'CONTROL: one branch of ours is one Lazywait branch');
select is(pg_temp.refusal($$select pg_temp.branch('ec011', 'lw-1', '401')$$, $$select pg_temp.branch('ec012', 'lw-1', '402')$$),
  '23001 lazywait_branch_stale', 'a change states the decision it read');
select is(pg_temp.after($$select f.code from erp.lazywait_branch b join erp.facility f on f.facility_id = b.facility_id
                           where b.lazywait_branch_id = 'lw-1'$$,
  $$select pg_temp.branch('ec011', 'lw-1', '401')$$, $$select pg_temp.branch('ec012', 'lw-1', '402', 'ec011')$$),
  'BR-002', 'and moves it against that decision');
select is(pg_temp.refusal($$select pg_temp.branch('ec011', 'lw-1', '401', p_actor => '901')$$),
  '23001 -', 'a cashier matches nothing');
select is(pg_temp.refusal($$select pg_temp.branch('ec011', 'lw 1', '401')$$),
  '23514 lazywait_branch_id_is_canonical', 'a Lazywait branch is named by its id');

-- ---------------------------------------------------------------------------
-- Pulling (L1, L2, S6)
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select p.outcome || ' ' || i.amounts_vat_bp || ' ' || (i.actor_id = pg_temp.u('900'))::text
                                 || ' ' || i.row_count || ' ' || i.left_out::text || ' ' || i.file_name
                            from erp.lazywait_pull_log p
                            join erp.till_sales_import_decision i on i.decision_id = p.import_decision_id$$,
  $$select pg_temp.connect('ec001')$$, $$select pg_temp.branch('ec011', 'lw-1', '401')$$,
  $$select pg_temp.pull('ec021', 'ec031', 'ec001')$$),
  'imported 0 true 1 [{"rows": 1, "label": "Safwa (lw-2)"}] Lazywait ' || to_char(pg_temp.yesterday(), 'YYYY-MM-DD'),
  'CONTROL: a pull imports as by whoever connected, net of VAT, leaving out and listing an undecided branch');
select is(pg_temp.after($$select (d.as_of_decision_id = pg_temp.u('ec031'))::text || ' ' || l.amount_minor
                            from erp.till_sales_day d
                            join erp.till_sale_line l on l.decision_id = d.as_of_decision_id and l.branch_id = d.branch_id
                                                     and l.sale_day = d.sale_day
                           where d.branch_id = pg_temp.u('401') and d.sale_day = pg_temp.yesterday()$$,
  $$select pg_temp.connect('ec001')$$, $$select pg_temp.branch('ec011', 'lw-1', '401')$$,
  $$select pg_temp.pull('ec021', 'ec031', 'ec001')$$),
  'true 4000', 'BR-001''s day stands on the pull''s import, its amount as Lazywait stated it');
select is(pg_temp.refusal($$select pg_temp.connect('ec001')$$, $$select pg_temp.branch('ec011', 'lw-1', '401')$$,
  $$select pg_temp.pull('ec021', 'ec031', 'ec001')$$, $$select pg_temp.pull('ec022', 'ec032', 'ec001')$$),
  '23505 ux_lazywait_pull_day_once', 'CONTROL: a day is pulled once (L2)');
select is(pg_temp.refusal($$select pg_temp.connect('ec001')$$, $$select pg_temp.branch('ec011', 'lw-1', '401')$$,
  $$select pg_temp.pull('ec021', 'ec031', 'ec001')$$, $$select pg_temp.pull('ec021', 'ec032', 'ec001', p_day => pg_temp.yesterday() - 1)$$),
  '23505 lazywait_pull_log_pkey', 'a retry is answered as a retry');
select is(pg_temp.after($$select (pg_temp.pull('ec021', 'ec031', 'ec001', '[]'::jsonb) ->> 'outcome')$$,
  $$select pg_temp.connect('ec001')$$),
  'nothing_sold', 'a day nothing was sold on is recorded');
select is(pg_temp.after($$select string_agg(outcome, ' ' order by seq) from erp.lazywait_pull_log$$,
  $$select pg_temp.connect('ec001')$$, $$select pg_temp.pull('ec021', 'ec031', 'ec001')$$,
  $$select pg_temp.branch('ec011', 'lw-1', '401')$$, $$select pg_temp.pull('ec022', 'ec032', 'ec001')$$),
  'nothing_matched imported', 'a day with no branch matched imports nothing, and may be pulled again once one is');
select is(pg_temp.refusal($$select pg_temp.connect('ec001')$$, $$select pg_temp.connect('ec002')$$,
  $$select pg_temp.pull('ec021', 'ec031', 'ec001')$$),
  '23001 lazywait_connection_stale', 'CONTROL: a pull under a replaced connection is refused');
select is(pg_temp.refusal($$select pg_temp.connect('ec001')$$,
  $$select pg_temp.pull('ec021', 'ec031', 'ec001', '[{"lazywait_branch_id": "lw-9", "code": "X"}]'::jsonb)$$),
  '23514 lazywait_pull_items_are_a_list', 'an item names a branch the pull listed');
select is(pg_temp.after($$select outcome || ' ' || reason || ' ' || (actor_id = pg_temp.u('900'))::text from erp.lazywait_pull_log$$,
  $$select pg_temp.connect('ec001')$$,
  $$select erp.record_lazywait_pull_failure(pg_temp.u('ec021'), pg_temp.u('201'), pg_temp.u('ec001'),
                                            pg_temp.yesterday(), 'signed_out', now())$$),
  'failed signed_out true', 'a failure is recorded in our words, under the connection');
select is(pg_temp.refusal($$select pg_temp.connect('ec001')$$,
  $$select erp.record_lazywait_pull_failure(pg_temp.u('ec021'), pg_temp.u('201'), pg_temp.u('ec001'),
                                            pg_temp.yesterday(), 'it broke', now())$$),
  '23514 lazywait_pull_reason_is_known', 'a failure says why in one of the edge''s words');
select is(pg_temp.after($$select count(*)::text from erp.lazywait_pulls(pg_temp.u('907'), pg_temp.u('201'), null, 50)$$,
  $$select pg_temp.connect('ec001')$$, $$select pg_temp.pull('ec021', 'ec031', 'ec001', '[]'::jsonb)$$),
  '1', 'the accountant reads the pulls');
select is(pg_temp.refusal($$select * from erp.lazywait_pulls(pg_temp.u('901'), pg_temp.u('201'), null, 50)$$),
  '23001 -', 'a cashier reads none');

-- ---------------------------------------------------------------------------
-- Guards
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.connect('ec001')$$, $$delete from erp.lazywait_connection$$),
  '23001 lazywait_projection_never_deleted', 'a connection is never deleted, even by the owner');

select * from finish();
rollback;
