-- pgTAP · home cards: what is waiting for each person, where they work
--
-- 0037 is module 19: one home, made of cards, each shown only to someone who may open what it
-- counts at the facility worked at, and asked exactly as the page it links to asks (ADR-0040,
-- H1 to H3). Cases marked CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 150 to 260: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- The seed: WH-001 (…0403) supplies BR-001's (…0401) pending order …6402 and BR-002's (…0402)
-- approved order …6403; WH-001 holds one pending and two approved purchase orders, FA-001
-- (…0404) one pending; one item is low at WH-001 and two at FA-001; every lot is of unknown
-- expiry; and of the items with a source, three of WH-001's and one of FA-001's have no pack
-- priced, while OP-GLOVES's source was cleared; five active items have no source at all, OP-GLOVES
-- among them; and no order was placed today.
--
-- Who: the administrator (…0900) and the warehouse manager (…0904), organisation-wide; the
-- accountant (…0907), organisation-wide, who reads the reports and no order; the factory manager
-- (…0908), at FA-001 alone; the branch worker (…0901), at BR-001 alone. Fixture ids are …0e33NN,
-- a range no seed row and no other suite uses.

begin;
select plan(34);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

-- Riyadh's this month, as the console states it.
create function pg_temp.month() returns date language sql stable as $f$
  select date_trunc('month', (now() at time zone 'Asia/Riyadh')::date)::date
$f$;

-- The cards a person is shown, in order, by name.
create function pg_temp.cards(p_person text, p_at text, p_month date default pg_temp.month())
returns text language sql stable as $f$
  select coalesce(string_agg(c.card, ' '), '')
    from erp.home_cards(pg_temp.u(p_person), pg_temp.u(p_at), p_month) c
$f$;

-- One card, as 'total value', or 'absent'.
create function pg_temp.card(p_person text, p_at text, p_card text, p_month date default pg_temp.month())
returns text language sql stable as $f$
  select coalesce((select c.total || ' ' || coalesce(c.value_minor::text, '-')
                     from erp.home_cards(pg_temp.u(p_person), pg_temp.u(p_at), p_month) c
                    where c.card = p_card), 'absent')
$f$;

create function pg_temp.set_state(p_capability text, p_facility text, p_state text, p_decision text)
returns void language sql as $f$
  insert into erp.capability_decision (decision_id, capability_key, facility_id, state, reason, actor_id, actor_type, decided_at)
  values (pg_temp.u(p_decision), p_capability, pg_temp.u(p_facility), p_state, 'testing', pg_temp.u('900'), 'administrator', now());
  insert into erp.capability_state (capability_key, facility_id, state, as_of_decision_id)
  values (p_capability, coalesce(pg_temp.u(p_facility), erp.capability_org_scope()), p_state, pg_temp.u(p_decision))
  on conflict (capability_key, facility_id) do update set state = excluded.state, as_of_decision_id = excluded.as_of_decision_id;
$f$;

-- The rice (…4111) warned 2 days before its expiry.
create function pg_temp.rule() returns void language sql as $f$
  select erp.set_lot_rule(pg_temp.u('e3301'), pg_temp.u('4111'), 2, null, null, 'testing', pg_temp.u('900'), now())
$f$;

-- A bag of rice received at WH-001 on purchase order …5902, expiring p_days from today, stated
-- p_ago days late.
create function pg_temp.receive_rice(p_id text, p_days integer, p_ago integer default 0)
returns void language sql as $f$
  select erp.receive_purchase_order(pg_temp.u(p_id), pg_temp.u('403'), pg_temp.u('5902'),
           case when p_ago = 0 then null else now() - make_interval(days => p_ago) end,
           jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '1',
             'expiry_date', to_char((now() at time zone 'Asia/Riyadh')::date + p_days, 'YYYY-MM-DD'))),
           null, pg_temp.u('904'), now())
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

-- Whatever the statements did is rolled back once the read has been made.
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
-- Structure and privilege
-- ---------------------------------------------------------------------------

select ok(has_function_privilege('erp_app', 'erp.home_cards(uuid, uuid, date)', 'EXECUTE')
      and not has_function_privilege('public', 'erp.home_cards(uuid, uuid, date)', 'EXECUTE'),
  'the runtime calls the home, and PUBLIC does not');
select ok((select p.prosecdef and p.provolatile = 's' from pg_proc p
            where p.oid = 'erp.home_cards(uuid, uuid, date)'::regprocedure),
  'it runs as its owner and writes nothing (H3)');

-- ---------------------------------------------------------------------------
-- Which cards, for whom, where (H1)
-- ---------------------------------------------------------------------------

select is(pg_temp.cards('904', '403'),
  'branch_orders_pending branch_orders_approved branch_orders_dispatched branch_orders_placed_today purchase_orders_pending '
  'purchase_orders_approved stock_low lots_due lots_expired branch_orders_received items_unorderable',
  'the warehouse manager, at WH-001, is shown every card a warehouse has');
select is(pg_temp.cards('908', '404'),
  'branch_orders_pending branch_orders_approved branch_orders_dispatched branch_orders_placed_today purchase_orders_pending '
  'purchase_orders_approved stock_low lots_due lots_expired production_today branch_orders_received items_unorderable',
  'the factory manager, at FA-001, is shown a factory''s, today''s batches among them');
select is(pg_temp.cards('904', null),
  'branch_orders_pending branch_orders_approved branch_orders_dispatched branch_orders_placed_today '
  'branch_orders_received items_unorderable items_unsupplied',
  'CONTROL: organisation-wide, nothing held at one facility is shown: stock, lots and purchase orders are read at one (ADR-0029 §8)');
select is(pg_temp.cards('907', null), 'branch_orders_received',
  'the accountant, who reads the reports and no order, is shown the month''s receipts alone');
select is(pg_temp.cards('901', '401'), 'branch_orders_pending branch_orders_approved branch_orders_dispatched branch_orders_placed_today',
  'the branch worker, at BR-001, is shown its orders, and never a report (ADR-0035 R3)');
select is(pg_temp.cards('908', '403'), '',
  'CONTROL: the factory manager is not assigned at WH-001, and is shown nothing there — not refused, not told nought');
select is(pg_temp.cards('901', null), '', 'nor is the branch worker organisation-wide');
select is(pg_temp.cards('904', '401'), 'branch_orders_pending branch_orders_approved branch_orders_dispatched branch_orders_placed_today',
  'the warehouse manager acting at a branch is shown what the branch is');
select is(pg_temp.cards('904', '403', null),
  'branch_orders_pending branch_orders_approved branch_orders_dispatched branch_orders_placed_today purchase_orders_pending '
  'purchase_orders_approved stock_low lots_due lots_expired items_unorderable',
  'with no month stated, the month''s receipts are left out, not read from a UTC clock');

-- ---------------------------------------------------------------------------
-- What each counts: what the page it opens lists (H2)
-- ---------------------------------------------------------------------------

select is(pg_temp.card('904', '403', 'branch_orders_pending') || '; ' || pg_temp.card('904', '403', 'branch_orders_approved'),
  (select count(*) || ' ' || coalesce(sum(o.total_minor), 0) from erp.branch_orders(pg_temp.u('904'), pg_temp.u('403'), 'pending') o)
  || '; ' ||
  (select count(*) || ' ' || coalesce(sum(o.total_minor), 0) from erp.branch_orders(pg_temp.u('904'), pg_temp.u('403'), 'approved') o),
  'the orders waiting at WH-001, and those approved, are the list''s, at the price each was placed at');
select is(pg_temp.card('901', '401', 'branch_orders_pending') || '; ' || pg_temp.card('901', '401', 'branch_orders_approved'),
  '1 42000; 0 0', 'CONTROL: at BR-001, BR-002''s approved order is not counted');
select is((select c.oldest_at from erp.home_cards(pg_temp.u('904'), pg_temp.u('403'), null) c where c.card = 'branch_orders_pending'),
  (select min(o.placed_at) from erp.branch_orders(pg_temp.u('904'), pg_temp.u('403'), 'pending') o),
  'and the oldest waiting is the oldest placed');
select is(pg_temp.card('904', '403', 'purchase_orders_pending') || '; ' || pg_temp.card('904', '403', 'purchase_orders_approved'),
  (select count(*) || ' ' || coalesce(sum(o.subtotal_minor), 0) from erp.purchase_orders(pg_temp.u('904'), pg_temp.u('403'), 'pending') o)
  || '; ' ||
  (select count(*) || ' ' || coalesce(sum(o.subtotal_minor), 0) from erp.purchase_orders(pg_temp.u('904'), pg_temp.u('403'), 'approved') o),
  'the purchase orders waiting and still receiving are the list''s, valued before VAT as their limit is compared');
select is(pg_temp.card('904', '403', 'stock_low') || '; ' || pg_temp.card('908', '404', 'stock_low'),
  (select count(*) || ' -' from erp.stock_minimums(pg_temp.u('904'), pg_temp.u('403'), true) m)
  || '; ' ||
  (select count(*) || ' -' from erp.stock_minimums(pg_temp.u('908'), pg_temp.u('404'), true) m),
  'what is low is what the stock alerts page lists as low, at each facility');
select is(pg_temp.card('908', '404', 'production_today'),
  (select count(*) || ' -' from erp.production_batches(pg_temp.u('908'), pg_temp.u('404'),
     (now() at time zone 'Asia/Riyadh')::date, (now() at time zone 'Asia/Riyadh')::date + 1) b where b.state = 'recorded'),
  'today''s batches are the batches page''s for today, not reversed');
select is(pg_temp.card('904', '403', 'items_unorderable') || '; ' || pg_temp.card('908', '404', 'items_unorderable')
          || '; ' || pg_temp.card('904', null, 'items_unorderable'),
  '3 -; 1 -; 4 -',
  'CONTROL: an item with a source and no pack priced cannot be ordered; one whose source was cleared is not counted');
select is(pg_temp.card('904', null, 'items_unsupplied'),
  (select count(*) || ' -' from erp.replenishment_sources(pg_temp.u('904'), null, null, null, 500) r
    where r.facility_id is null and r.item_status = 'active'),
  'CONTROL: an item no warehouse or factory supplies is what item sources lists with none, a cleared source among them');

-- ---------------------------------------------------------------------------
-- Orders placed today (ADR-0040 question 3): on the supplier's calendar
-- ---------------------------------------------------------------------------

-- BR-002 orders a carton of chicken (…4203, SAR 190.00) from WH-001, placed for it by the
-- warehouse manager organisation-wide, where no position is asked.
create function pg_temp.place_today() returns void language sql as $f$
  select erp.place_branch_order(pg_temp.u('e3306'), pg_temp.u('e3307'), null, pg_temp.u('402'), pg_temp.u('403'),
           jsonb_build_array(jsonb_build_object('item_unit_id', pg_temp.u('4203'), 'quantity', '1')),
           'testing', null, null, null, pg_temp.u('904'), now())
$f$;

select is(pg_temp.card('904', null, 'branch_orders_placed_today'), '0 0',
  'CONTROL: the seed''s orders were placed on another day, and are not today''s');
select is(pg_temp.after($$select pg_temp.card('904', null, 'branch_orders_placed_today') || '; '
                               || pg_temp.card('904', '403', 'branch_orders_placed_today') || '; '
                               || pg_temp.card('904', '402', 'branch_orders_placed_today') || '; '
                               || pg_temp.card('901', '401', 'branch_orders_placed_today')$$,
                        $$select pg_temp.place_today()$$),
  '1 19000; 1 19000; 1 19000; 0 0',
  'an order placed now is today''s for the organisation, its supplier and its branch, at its price, and not another branch''s');
select is(pg_temp.after($$select pg_temp.card('904', null, 'branch_orders_placed_today') || ' = '
                               || (select count(*) || ' ' || coalesce(sum(o.total_minor), 0)
                                     from erp.branch_orders(pg_temp.u('904'), null, null) o
                                    where (o.placed_at at time zone 'Asia/Riyadh')::date = (now() at time zone 'Asia/Riyadh')::date)$$,
                        $$select pg_temp.place_today()$$),
  '1 19000 = 1 19000', 'and it is what the branch orders list holds as placed today');

-- ---------------------------------------------------------------------------
-- Lots (ADR-0037): held, with an expiry
-- ---------------------------------------------------------------------------

select is(pg_temp.card('904', '403', 'lots_due') || '; ' || pg_temp.card('904', '403', 'lots_expired'), '0 -; 0 -',
  'CONTROL: a lot of unknown expiry is neither due nor expired');
select is(pg_temp.after($$select pg_temp.card('904', '403', 'lots_due') || '; ' || pg_temp.card('904', '403', 'lots_expired')$$,
                        $$select pg_temp.rule()$$, $$select pg_temp.receive_rice('e3302', 1)$$),
  '1 -; 0 -', 'a lot expiring tomorrow, warned two days before, is due');
select is(pg_temp.after($$select pg_temp.card('904', '403', 'lots_due') || '; ' || pg_temp.card('904', '403', 'lots_expired')$$,
                        $$select pg_temp.rule()$$, $$select pg_temp.receive_rice('e3302', 5)$$),
  '0 -; 0 -', 'and one expiring in five days is not yet');
select is(pg_temp.after($$select pg_temp.card('904', '403', 'lots_due') || '; ' || pg_temp.card('904', '403', 'lots_expired')$$,
                        $$select pg_temp.rule()$$, $$select pg_temp.receive_rice('e3302', -5, 10)$$),
  '0 -; 1 -', 'a lot past its day is expired, and no longer due');

-- ---------------------------------------------------------------------------
-- The month's receipts (ADR-0035): as the report counts them
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
    $$select pg_temp.card('907', null, 'branch_orders_received') || ' | '
             || (select sum(t.order_count) || ' ' || sum(t.value_minor)
                   from erp.branch_order_branch_totals(pg_temp.u('907'), null, pg_temp.month(),
                                                       (pg_temp.month() + interval '1 month')::date) t)
             || ' | ' || pg_temp.card('904', '403', 'branch_orders_dispatched')
             || ' | ' || pg_temp.card('907', null, 'branch_orders_received', (pg_temp.month() - interval '1 month')::date)$$,
    $$select erp.dispatch_branch_order(pg_temp.u('e3303'), pg_temp.u('403'), pg_temp.u('6403'), null, null, pg_temp.u('904'), now())$$,
    $$select erp.receive_branch_order(pg_temp.u('e3304'), null, pg_temp.u('6403'),
        '[{"line_no": 1, "short_quantity": "0", "damaged_quantity": "0"},
          {"line_no": 2, "short_quantity": "0", "damaged_quantity": "0"}]'::jsonb,
        null, null, null, null, pg_temp.u('904'), now())$$),
  '1 38000 | 1 38000 | 0 0 | 0 0',
  'an order received now counts this month as the report counts it, is no longer sent, and is not in last month');
select is(pg_temp.after($$select pg_temp.card('904', '402', 'branch_orders_dispatched')$$,
    $$select erp.dispatch_branch_order(pg_temp.u('e3303'), pg_temp.u('403'), pg_temp.u('6403'), null, null, pg_temp.u('904'), now())$$),
  '1 38000', 'sent and not yet received, it waits at BR-002');

-- ---------------------------------------------------------------------------
-- The capability's state (CAP-P02, CAP-P06)
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.cards('904', '403')$$,
                        $$select pg_temp.set_state('ordering.branch_orders', null, 'hidden', 'e3305')$$),
  'purchase_orders_pending purchase_orders_approved stock_low lots_due lots_expired branch_orders_received items_unorderable',
  'CONTROL: branch orders hidden, their cards are left out and the rest stay');
select is(pg_temp.after($$select pg_temp.cards('904', '403')$$,
                        $$select pg_temp.set_state('inventory.items', null, 'hidden', 'e3305')$$),
  'branch_orders_received',
  'items hidden, every card that lists items is left out: the report reads no item right of its own');
select is(pg_temp.after($$select pg_temp.card('904', '403', 'branch_orders_pending')$$,
                        $$select pg_temp.set_state('ordering.branch_orders', null, 'withdrawn', 'e3305')$$),
  '1 42000', 'withdrawn, its history is still read, as its list is');

-- ---------------------------------------------------------------------------
-- What is refused
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.cards('904', '403', pg_temp.month() + 1)$$), '22023 home_month',
  'a month is stated by its first day, never guessed from another');
select is(pg_temp.refusal($$select pg_temp.cards('904', 'f00000')$$), 'P0002 facility_exists',
  'a facility that does not exist is refused, not answered with no cards');
select is(pg_temp.refusal($$select * from erp.home_cards(null, null, null)$$), '22023 home_actor',
  'and a home is read by someone');

select * from finish();
rollback;
