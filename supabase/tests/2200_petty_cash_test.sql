-- pgTAP · petty cash boxes: one keeper at a facility, a float and a most-per-spend the CFO
-- approves, spends with their receipts, top-ups back to the float, and budgets that count them
--
-- 0220 is the owner's five answers of 2026-12-17 (ADR-0068, P1 to P5). Cases marked CONTROL
-- are why the suite exists.
--
-- ORDER MATTERS, as in 590: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- Who: the accountant (…0907) proposes boxes and raises top-ups; the CFO (…0950) approves; the
-- administrator (…0900) holds both; the branch worker …0901 keeps box PC-BR1 at BR-001 (…0401),
-- where …0902 works too; …0903 works at BR-002 (…0402); the warehouse manager (…0904) holds no
-- petty cash. The seed's RENT (…c5621) and CC-HQ (…c5641) name a spend.
--
-- Fixture ids are …0f20NN, a range no seed row and no other suite uses.

begin;
select plan(38);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
$f$;

-- A box at BR-001 kept by p_keeper, proposed by p_actor against p_expected.
create function pg_temp.propose(p_decision text, p_float bigint default 100000, p_cap bigint default 20000,
                                p_keeper text default '901', p_expected text default null, p_actor text default '907')
returns text language sql stable as $f$
  select format('select erp.propose_petty_cash_box(pg_temp.u(%L), pg_temp.u(''f2051''), pg_temp.u(''401''), ''PC-BR1'','
                ' ''Branch one till drawer'', pg_temp.u(%L), %s, %s, pg_temp.u(%L), null, pg_temp.u(%L), now())',
                p_decision, p_keeper, p_float, p_cap, p_expected, p_actor)
$f$;

create function pg_temp.decide(p_decision text, p_kind text, p_expected text, p_actor text default '950',
                               p_reason text default null)
returns text language sql stable as $f$
  select format('select erp.decide_petty_cash_box(pg_temp.u(%L), pg_temp.u(''f2051''), %L, pg_temp.u(%L), %L,'
                ' pg_temp.u(%L), now())', p_decision, p_kind, p_expected, p_reason, p_actor)
$f$;

create function pg_temp.top_up(p_decision text, p_top_up text, p_actor text default '907')
returns text language sql stable as $f$
  select format('select erp.raise_petty_cash_top_up(pg_temp.u(%L), pg_temp.u(%L), pg_temp.u(''f2051''), pg_temp.u(%L), now())',
                p_decision, p_top_up, p_actor)
$f$;

create function pg_temp.settle(p_decision text, p_top_up text, p_kind text, p_actor text default '950')
returns text language sql stable as $f$
  select format('select erp.decide_petty_cash_top_up(pg_temp.u(%L), pg_temp.u(%L), %L, %s, %s, null, %L, pg_temp.u(%L), now())',
                p_decision, p_top_up, p_kind,
                case when p_kind = 'top_up_handed_over' then quote_literal(pg_temp.today()) || '::date' else 'null' end,
                case when p_kind = 'top_up_handed_over' then '''cash''' else 'null' end,
                case when p_kind = 'top_up_rejected' then 'No.' end, p_actor)
$f$;

-- A box approved, with its first top-up raised, approved and handed over: 1000 riyals in it.
create function pg_temp.funded() returns text[] language sql stable as $f$
  select array[pg_temp.propose('f2001'), pg_temp.decide('f2002', 'box_approved', 'f2001'),
               pg_temp.top_up('f2003', 'f2061'), pg_temp.settle('f2004', 'f2061', 'top_up_approved'),
               pg_temp.settle('f2005', 'f2061', 'top_up_handed_over', '907')]
$f$;

create function pg_temp.spend(p_spend text, p_amount bigint, p_actor text default '901',
                              p_photos text default 'array[''\xffd8ffe000104a464946''::bytea]',
                              p_types text default 'array[''image/jpeg'']')
returns text language sql stable as $f$
  select format('select erp.record_petty_cash_spend(pg_temp.u(%L), pg_temp.u(''f2051''), %s, %L::date, pg_temp.u(''c5621''),'
                ' pg_temp.u(''c5641''), ''Cleaning supplies'', %s, %s, pg_temp.u(%L), now())',
                p_spend, p_amount, pg_temp.today(), p_types, p_photos, p_actor)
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

-- keeper/float/cap in force · waiting float · in the box
create function pg_temp.box() returns text language sql stable as $f$
  select coalesce(right(keeper_id::text, 3), '-') || '/' || coalesce(float_minor::text, '-') || '/'
         || coalesce(cap_minor::text, '-') || ' ' || coalesce(proposed_float_minor::text, '-') || ' ' || balance_minor
         || ' ' || status
    from erp.petty_cash_boxes(pg_temp.u('950'), null) where code = 'PC-BR1'
$f$;

create function pg_temp.spent() returns text language sql stable as $f$
  select coalesce((select spent_minor::text from erp.budgets(pg_temp.u('950'), date_trunc('month', pg_temp.today())::date)
                    where expense_category_code = 'RENT' and cost_centre_code = 'CC-HQ'), 'none')
$f$;

-- ---------------------------------------------------------------------------
-- A box set up (P1, P4, P5)
-- ---------------------------------------------------------------------------

select is(pg_temp.after('select pg_temp.box()', pg_temp.propose('f2001')), '-/-/- 100000 0 active',
  'the accountant proposes a box, its keeper, float and most for one spend; nothing is in force yet');
select is(pg_temp.after('select pg_temp.box()', pg_temp.propose('f2001'), pg_temp.decide('f2002', 'box_approved', 'f2001')),
  '901/100000/20000 - 0 active', 'the CFO approves it: in force, and still empty');
select is(pg_temp.refusal(pg_temp.propose('f2001'), pg_temp.decide('f2002', 'box_approved', 'f2001', '907')),
  '23001 -', 'CONTROL: the accountant holds no approve');
select is(pg_temp.refusal(pg_temp.propose('f2001', 100000, 20000, '901', null, '900'),
  pg_temp.decide('f2002', 'box_approved', 'f2001', '900')),
  '23001 petty_cash_box_self_approval', 'CONTROL: nobody approves what they proposed, the administrator included');
select is(pg_temp.refusal(pg_temp.propose('f2001', 100000, 20000, '903')),
  '23001 petty_cash_box_keeper_may_keep_it', 'CONTROL: a keeper keeps petty cash at the box''s facility');
select is(pg_temp.refusal(pg_temp.propose('f2001', 100000, 200000)),
  '23514 petty_cash_box_cap_within_float', 'the most for one spend is no more than the float');
select is(pg_temp.refusal(pg_temp.propose('f2001'), pg_temp.propose('f2003', 50000, 10000, '901', 'f2099')),
  '23001 petty_cash_box_stale', 'a change states the stamp it read');
select is(pg_temp.refusal(pg_temp.propose('f2001'), pg_temp.decide('f2002', 'box_rejected', 'f2001')),
  '23514 petty_cash_reason_is_stated', 'rejecting says why');
select is(pg_temp.refusal(pg_temp.propose('f2001'), pg_temp.propose('f2001', 100000, 20000, '901', 'f2001')),
  '23505 petty_cash_box_decision_pkey', 'a retry is answered on petty_cash_box_decision_pkey');

-- ---------------------------------------------------------------------------
-- Topped up to the float (P2)
-- ---------------------------------------------------------------------------

select is(pg_temp.after('select pg_temp.box()', variadic pg_temp.funded()), '901/100000/20000 - 100000 active',
  'the first top-up is the whole float, raised, approved and handed over');
select is(pg_temp.refusal(pg_temp.propose('f2001'), pg_temp.decide('f2002', 'box_approved', 'f2001'),
  pg_temp.top_up('f2003', 'f2061'), pg_temp.settle('f2004', 'f2061', 'top_up_approved', '907')),
  '23001 -', 'CONTROL: the accountant does not approve a top-up');
select is(pg_temp.refusal(pg_temp.propose('f2001'), pg_temp.decide('f2002', 'box_approved', 'f2001'),
  pg_temp.top_up('f2003', 'f2061', '900'), pg_temp.settle('f2004', 'f2061', 'top_up_approved', '900')),
  '23001 petty_cash_top_up_self_approval', 'CONTROL: nobody approves the top-up they raised');
select is(pg_temp.refusal(pg_temp.propose('f2001'), pg_temp.decide('f2002', 'box_approved', 'f2001'),
  pg_temp.top_up('f2003', 'f2061'), pg_temp.top_up('f2004', 'f2062')),
  '23505 petty_cash_top_up_one_standing', 'one top-up stands at a time');
select is(pg_temp.refusal(variadic pg_temp.funded() || pg_temp.top_up('f2006', 'f2062')),
  '23001 petty_cash_box_is_full', 'a full box has nothing to top up');
select is(pg_temp.refusal(pg_temp.propose('f2001'), pg_temp.decide('f2002', 'box_approved', 'f2001'),
  pg_temp.top_up('f2003', 'f2061'), pg_temp.settle('f2004', 'f2061', 'top_up_handed_over', '907')),
  '23001 petty_cash_top_up_not_in_that_state', 'only an approved top-up is handed over');

-- ---------------------------------------------------------------------------
-- Spends (P3, P5)
-- ---------------------------------------------------------------------------

select is(pg_temp.after('select pg_temp.box()', variadic pg_temp.funded() || pg_temp.spend('f2011', 15000)),
  '901/100000/20000 - 85000 active', 'the keeper spends, and the box holds less');
select is(pg_temp.after($$select amount_minor::text from erp.petty_cash_top_up where top_up_id = pg_temp.u('f2062')$$,
  variadic pg_temp.funded() || pg_temp.spend('f2011', 15000) || pg_temp.spend('f2012', 5000)
    || pg_temp.top_up('f2006', 'f2062')),
  '20000', 'CONTROL: the next top-up is what the receipts spent, back to the float');
select is(pg_temp.refusal(variadic pg_temp.funded() || pg_temp.spend('f2011', 20001)),
  '23001 petty_cash_spend_over_cap', 'CONTROL: no spend is more than the box''s most for one spend');
select is(pg_temp.refusal(pg_temp.propose('f2001'), pg_temp.decide('f2002', 'box_approved', 'f2001'), pg_temp.spend('f2011', 100)),
  '23001 petty_cash_spend_over_balance', 'nothing is spent from an empty box');
select is(pg_temp.refusal(variadic pg_temp.funded() || pg_temp.spend('f2011', 100, '902')),
  '23001 petty_cash_spend_by_its_keeper', 'CONTROL: only the keeper spends, even at the same branch');
select is(pg_temp.refusal(variadic pg_temp.funded() || pg_temp.spend('f2011', 100, '901', 'array[]::bytea[]', 'array[]::text[]')),
  '23514 petty_cash_spend_has_one_to_three_photos', 'CONTROL: a spend is recorded with a photo of its receipt');
select is(pg_temp.refusal(variadic pg_temp.funded() || pg_temp.spend('f2011', 100, '901', 'array[''\x25504446''::bytea]',
  'array[''image/jpeg'']')),
  '23514 petty_cash_receipt_is_a_photo', 'a receipt photo is the image its bytes say');
select is(pg_temp.refusal(variadic pg_temp.funded() || pg_temp.spend('f2011', 100) || pg_temp.spend('f2011', 100)),
  '23505 petty_cash_spend_pkey', 'a retry is answered on petty_cash_spend_pkey');
select is(pg_temp.after('select pg_temp.box()', variadic pg_temp.funded() || pg_temp.spend('f2011', 15000)
  || $$select erp.void_petty_cash_spend(pg_temp.u('f2011'), 'Typed twice.', pg_temp.u('907'), now())$$::text),
  '901/100000/20000 - 100000 active', 'a voided spend is back in the box');

-- ---------------------------------------------------------------------------
-- Budgets count spends (§5)
-- ---------------------------------------------------------------------------

select is(pg_temp.after('select pg_temp.spent()', variadic pg_temp.funded() || pg_temp.spend('f2011', 15000)),
  '15000', 'CONTROL: a spend counts against its category and cost centre in its month');
select is(pg_temp.after('select pg_temp.spent()', variadic pg_temp.funded() || pg_temp.spend('f2011', 15000)
  || $$select erp.void_petty_cash_spend(pg_temp.u('f2011'), 'Typed twice.', pg_temp.u('907'), now())$$::text),
  'none', 'a voided one does not, and a top-up counts in no budget');

-- ---------------------------------------------------------------------------
-- Who reads, retiring, kept
-- ---------------------------------------------------------------------------

select is((select string_agg(role_key || ':' || action, ',' order by role_key, action) from erp.role_permission
            where capability_key = 'finance.petty_cash' and role_key in ('administrator', 'cfo')),
  'administrator:read,administrator:write,cfo:read',
  'the migration grants the administrator, and the CFO reads every box: it approves through payment requests (510 leaves this out)');
select is(pg_temp.refusal($$select * from erp.petty_cash_boxes(pg_temp.u('904'), null)$$),
  '23001 -', 'CONTROL: the warehouse manager reads no petty cash');
select is(pg_temp.refusal(pg_temp.propose('f2001'),
  $$select * from erp.get_petty_cash_box(pg_temp.u('903'), pg_temp.u('f2051'), current_date - 30)$$),
  'P0002 petty_cash_box_exists', 'another branch''s box answers as missing');
select is(pg_temp.refusal(variadic pg_temp.funded() || pg_temp.decide('f2006', 'box_retired', 'f2002', '907', 'Closing.')),
  '23001 petty_cash_box_not_empty', 'a box is retired only once it is empty');
select is(pg_temp.refusal(variadic pg_temp.funded() || pg_temp.spend('f2011', 100)
  || $$delete from erp.petty_cash_spend where spend_id = pg_temp.u('f2011')$$::text),
  '23001 petty_cash_record_is_kept', 'CONTROL: a spend is never deleted, by the owner either');
select ok((select bool_or(k.person_id = pg_temp.u('901')) from erp.petty_cash_keepers(pg_temp.u('907'), pg_temp.u('401')) k),
  'the accountant is offered the BR-001 cashier as a keeper there');
select is(pg_temp.refusal($$select * from erp.petty_cash_keepers(pg_temp.u('901'), pg_temp.u('401'))$$),
  '23001 -', 'CONTROL: a keeper is not offered the list of keepers');
select is(pg_temp.after($$select string_agg(distinct l.list, ',' order by l.list)
                            from erp.petty_cash_spend_lists(pg_temp.u('901'), pg_temp.u('f2051')) l$$, pg_temp.propose('f2001')),
  'category,cost_centre', 'its keeper reads the categories and cost centres a spend may name');
select is(pg_temp.refusal(pg_temp.propose('f2001'),
  $$select * from erp.petty_cash_spend_lists(pg_temp.u('903'), pg_temp.u('f2051'))$$),
  'P0002 petty_cash_box_exists', 'another branch''s keeper reads none of its lists');

select is(pg_temp.after($$select (proposed_keeper_name_en is not null and keeper_name_en is null)::text
                            from erp.get_petty_cash_box(pg_temp.u('950'), pg_temp.u('f2051'), current_date)$$, pg_temp.propose('f2001')),
  'true', 'whoever approves reads the proposed keeper by name, before anyone keeps the box');
-- CAP-P04: the CFO approves on a read of petty cash, so the state is asked on its own.
select is(pg_temp.refusal(pg_temp.propose('f2001'),
  $$select erp.decide_capability(pg_temp.u('f2091'), 'finance.petty_cash', null, 'read_only', 'testing', pg_temp.u('900'), 'administrator', now())$$,
  pg_temp.decide('f2002', 'box_approved', 'f2001')),
  '23001 -', 'petty cash read only: the CFO approves no box');
select is(pg_temp.refusal(pg_temp.propose('f2001'), pg_temp.decide('f2002', 'box_approved', 'f2001'), pg_temp.top_up('f2003', 'f2061'),
  $$select erp.decide_capability(pg_temp.u('f2091'), 'finance.petty_cash', null, 'read_only', 'testing', pg_temp.u('900'), 'administrator', now())$$,
  pg_temp.settle('f2004', 'f2061', 'top_up_approved')),
  '23001 -', 'petty cash read only: nor a top-up');

select * from finish();
rollback;
