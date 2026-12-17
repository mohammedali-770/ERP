-- pgTAP · a payment request split across cost centres (0303, ADR-0303)
--
-- The Spicy Meal ERP charges a payment to one cost centre or splits it across several. Cases
-- marked CONTROL are why the suite exists. Every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did.
--
-- The seed: RENT (…c5621), CC-HQ (…c5641) and CC-FOH-01 (…0601). pg_temp.invoice() bills
-- INV-001 (…f3091), 460000 halalas.
--
-- Who: the accountant (…0907) raises and splits; the CFO (…0950) approves; the warehouse
-- manager (…0904) holds no finance.
--
-- Fixture ids are …0f30NN, a range no seed row and no other suite uses.

begin;
select plan(18);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
$f$;

create function pg_temp.month() returns date language sql stable as $f$
  select date_trunc('month', pg_temp.today())::date
$f$;

create function pg_temp.propose(p_decision text, p_amount bigint, p_expected text default null, p_actor text default '907',
                                p_budget text default 'f3051', p_month date default null, p_cat text default 'c5621',
                                p_cc text default 'c5641')
returns text language sql stable as $f$
  select format('select erp.propose_budget(pg_temp.u(%L), pg_temp.u(%L), %L::date, pg_temp.u(%L), pg_temp.u(%L), %s,'
                ' pg_temp.u(%L), null, pg_temp.u(%L), now())',
                p_decision, p_budget, coalesce(p_month, pg_temp.month()), p_cat, p_cc, p_amount, p_expected, p_actor)
$f$;

create function pg_temp.decide(p_decision text, p_kind text, p_expected text, p_actor text default '950',
                               p_reason text default null)
returns text language sql stable as $f$
  select format('select erp.decide_budget(pg_temp.u(%L), pg_temp.u(''f3051''), %L, pg_temp.u(%L), %L, pg_temp.u(%L), now())',
                p_decision, p_kind, p_expected, p_reason, p_actor)
$f$;

create function pg_temp.invoice() returns text language sql immutable as $f$
  select $s$select erp.receive_purchase_order(pg_temp.u('f3001'), pg_temp.u('403'), pg_temp.u('5903'), null,
                                             '[{"line_no": 1, "quantity": "10"}]'::jsonb, null, pg_temp.u('904'), now());
           select erp.record_supplier_invoice(pg_temp.u('f3002'), pg_temp.u('f3091'), pg_temp.u('5903'), 'INV-001',
                                              pg_temp.today(), null, 60000, 460000,
                                              jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '10',
                                                                                   'price_minor', 40000)),
                                              'testing', pg_temp.u('907'), now())$s$
$f$;

-- A request of p_amount of INV-001, paid by today, raised and (unless p_approve is false) approved.
create function pg_temp.request(p_id text, p_request text, p_amount bigint, p_approve boolean default true)
returns text language sql stable as $f$
  select format('select erp.raise_payment_request(pg_temp.u(%L), pg_temp.u(%L), pg_temp.u(''f3091''), %s, %L::date,'
                ' ''testing'', pg_temp.u(''c5621''), pg_temp.u(''c5641''), pg_temp.u(''907''), now())',
                p_id, p_request, p_amount, pg_temp.today())
      || case when p_approve then format('; select erp.decide_payment_request(pg_temp.u(%L), pg_temp.u(%L), ''request_approved'','
                ' true, ''testing'', pg_temp.u(''950''), now())', p_id || '0', p_request) else '' end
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


create function pg_temp.split(p_decision text, p_request text, p_shares text, p_expected text default null,
                              p_actor text default '907')
returns text language sql stable as $f$
  select format('select erp.set_payment_split(pg_temp.u(%L), pg_temp.u(%L), %L::jsonb, pg_temp.u(%L), null,'
                ' pg_temp.u(%L), now())', p_decision, p_request, p_shares, p_expected, p_actor)
$f$;

-- HQ and FOH sharing 300000: 200000 and 100000.
create function pg_temp.two(p_hq bigint default 200000, p_foh bigint default 100000) returns text language sql immutable as $f$
  select format('[{"cost_centre_id": "%s", "amount_minor": %s}, {"cost_centre_id": "%s", "amount_minor": %s}]',
                pg_temp.u('c5641'), p_hq, pg_temp.u('601'), p_foh)
$f$;

create function pg_temp.spent(p_cc text) returns text language sql stable as $f$
  select coalesce((select spent_minor::text from erp.budgets(pg_temp.u('950'), pg_temp.month())
                    where expense_category_code = 'RENT' and cost_centre_code = p_cc), 'none')
$f$;

-- ---------------------------------------------------------------------------
-- Set and cleared
-- ---------------------------------------------------------------------------

select is(pg_temp.after(
  $$select string_agg(cost_centre_code || '=' || amount_minor, ' ' order by line_no)
      from erp.payment_request_split(pg_temp.u('950'), pg_temp.u('f3061'))$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, false), pg_temp.split('f3031', 'f3061', pg_temp.two())),
  'CC-HQ=200000 CC-FOH-01=100000', 'the accountant splits a waiting request across two cost centres, in the order given');
select is(pg_temp.after(
  $$select count(*)::text from erp.payment_request_split(pg_temp.u('950'), pg_temp.u('f3061'))$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, false), pg_temp.split('f3031', 'f3061', pg_temp.two()),
  pg_temp.split('f3032', 'f3061', '[]', 'f3031')),
  '0', 'an empty list clears it back to the request''s one cost centre');
select is(pg_temp.after(
  $$select split_decision_id::text from erp.payment_request where payment_request_id = pg_temp.u('f3061')$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, false), pg_temp.split('f3031', 'f3061', pg_temp.two()),
  pg_temp.split('f3032', 'f3061', '[]', 'f3031'), pg_temp.split('f3033', 'f3061', pg_temp.two(250000, 50000))),
  pg_temp.u('f3033')::text, 'and split again against the clearing''s state, none');

-- ---------------------------------------------------------------------------
-- Refused
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, false),
  pg_temp.split('f3031', 'f3061', pg_temp.two(200000, 99999))),
  '23514 payment_split_adds_up', 'CONTROL: the parts add up to the payment exactly');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, false),
  pg_temp.split('f3031', 'f3061', pg_temp.two(200001, 100000))),
  '23514 payment_split_adds_up', 'not more either');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000),
  pg_temp.split('f3031', 'f3061', pg_temp.two())),
  '23001 payment_split_while_requested', 'CONTROL: an approved request is not split behind the CFO');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, false),
  pg_temp.split('f3031', 'f3061', pg_temp.two(), null, '950')),
  '23001 -', 'the CFO, holding no write, splits nothing');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, false),
  pg_temp.split('f3031', 'f3061', pg_temp.two(), null, '904')),
  '23001 -', 'the warehouse manager holds no finance');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, false),
  pg_temp.split('f3031', 'f3061', pg_temp.two()), pg_temp.split('f3032', 'f3061', pg_temp.two(), null)),
  '23001 payment_split_stale', 'a change states the split it read');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, false),
  pg_temp.split('f3031', 'f3061', format('[{"cost_centre_id": "%s", "amount_minor": 300000}]', pg_temp.u('c5641')))),
  '23514 payment_split_two_to_thirty', 'one cost centre is no split');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, false),
  pg_temp.split('f3031', 'f3061', format('[{"cost_centre_id": "%1$s", "amount_minor": 200000}, {"cost_centre_id": "%1$s", "amount_minor": 100000}]', pg_temp.u('c5641')))),
  '23505 payment_split_share_centre_once', 'a cost centre is named once');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, false),
  pg_temp.split('f3031', 'f3061', pg_temp.two(300000, 0))),
  '23514 payment_split_share_more_than_nothing', 'every part is more than nothing');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, false),
  pg_temp.split('f3031', 'f3061', format('[{"cost_centre_id": "%s", "amount_minor": "200000"}, {"cost_centre_id": "%s", "amount_minor": 100000}]', pg_temp.u('c5641'), pg_temp.u('601')))),
  '23514 payment_split_part_is_stated', 'an amount sent as text is refused, never guessed at');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, false),
  pg_temp.split('f3031', 'f3061', '[]')),
  '23001 payment_split_nothing_to_clear', 'nothing to clear on a request never split');
select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, false),
  pg_temp.split('f3031', 'f3061', pg_temp.two()), pg_temp.split('f3031', 'f3061', pg_temp.two(), 'f3031')),
  '23505 payment_split_decision_pkey', 'a retry is answered on payment_split_decision_pkey');

-- ---------------------------------------------------------------------------
-- Budgets count each part where it falls
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.spent('CC-HQ') || ' ' || pg_temp.spent('CC-FOH-01')$$,
  pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, false), pg_temp.split('f3031', 'f3061', pg_temp.two()),
  format('select erp.decide_payment_request(pg_temp.u(''f30210''), pg_temp.u(''f3061''), ''request_approved'', true, ''testing'', pg_temp.u(''950''), now())')),
  '200000 100000', 'CONTROL: approved, each cost centre spends its own part, never the whole');
select is(pg_temp.after(
  $$select coalesce(approved_minor::text, '-') || ' ' || spent_minor || ' ' || amount_minor || ' ' || coalesce(over_minor::text, '-')
      from erp.payment_request_budget(pg_temp.u('950'), pg_temp.u('f3061'))$$,
  pg_temp.invoice(), pg_temp.propose('f3011', 150000), pg_temp.decide('f3012', 'budget_approved', 'f3011'),
  pg_temp.request('f3021', 'f3061', 300000, false), pg_temp.split('f3031', 'f3061', pg_temp.two())),
  '150000 0 300000 50000', 'the CFO is warned by how far over its parts would go, each against its own budget');

select is(pg_temp.refusal(pg_temp.invoice(), pg_temp.request('f3021', 'f3061', 300000, false),
  pg_temp.split('f3031', 'f3061', pg_temp.two()), $$delete from erp.payment_split_share where decision_id = pg_temp.u('f3031')$$),
  '23001 payment_split_share_written_once', 'CONTROL: a split''s parts are written once, by the owner too');

select * from finish();
rollback;
