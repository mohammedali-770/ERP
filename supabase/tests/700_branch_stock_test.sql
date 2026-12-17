-- pgTAP · branch stock, step 1: a branch's closing time, its business day, and stock at a branch
--
-- 0070 (ADR-0080). Q-06, as the owner answered it on 2026-12-16: a branch's business day ends at
-- its closing time. Each rule is proved by colliding with it; cases marked CONTROL are why the
-- suite exists. Refusals are asserted by the CONSTRAINT they name, through pg_temp.refusal().
--
-- ORDER MATTERS, as in 150: every stateful case runs inside pg_temp.refusal() or pg_temp.after(),
-- which roll back whatever they did, and throws_ok bodies name only fresh ids.
--
-- The seed (0076): BR-001 (…0401) closes at 02:00 since 2026-10-01 00:00 UTC; BR-002 (…0402) has
-- no closing time. Its branch workers (…0901 at BR-001, …0903 at BR-002) read and write their own
-- branch's stock; the warehouse manager (…0904) writes every warehouse's and no branch's.
--
-- Fixture ids are …0e70NN and …0e71NN, a range no seed row and no other suite uses.

begin;
select plan(52);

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

create function pg_temp.adjust(p_id text, p_kind text, p_lines jsonb, p_at timestamptz default null,
                               p_actor text default '901', p_facility text default '401', p_override text default null)
returns void language sql as $f$
  -- Since 0072 (W3-B) a waste or a damage at a branch is recorded with a photo, by its own route.
  select case when p_kind in ('waste', 'damage') and erp.stock_right_at(pg_temp.u(p_facility)) = 'inventory.branch_stock'
    then erp.record_branch_waste(pg_temp.u(p_id), pg_temp.u(p_facility), p_kind, p_at, p_lines, 'testing', p_override,
                                 array['image/jpeg'], array['\xffd8ffe0'::bytea], pg_temp.u(p_actor), now())
    else erp.record_stock_adjustment(pg_temp.u(p_id), pg_temp.u(p_facility), p_kind, p_at, p_lines, 'testing',
                                     p_override, pg_temp.u(p_actor), now()) end
$f$;

create function pg_temp.count(p_id text, p_lines jsonb, p_at timestamptz default null,
                              p_actor text default '901', p_facility text default '401')
returns void language sql as $f$
  select erp.record_stock_count(pg_temp.u(p_id), pg_temp.u(p_facility), p_at, p_lines, 'testing', pg_temp.u(p_actor), now())
$f$;

create function pg_temp.closing(p_id text, p_facility text, p_closing text, p_expected text,
                                p_actor text default '900', p_at timestamptz default now())
returns void language sql as $f$
  select erp.set_branch_closing(pg_temp.u(p_id), pg_temp.u(p_facility), p_closing,
                                case when p_expected is null then null else pg_temp.u(p_expected) end,
                                'testing', pg_temp.u(p_actor), p_at)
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

select has_table('erp', 'branch_closing_decision', 'erp.branch_closing_decision exists');
select has_table('erp', 'branch_closing', 'erp.branch_closing exists');

-- ---------------------------------------------------------------------------
-- The rule (Q-06): a day ends at its closing time, which belongs to the day it closes
-- ---------------------------------------------------------------------------

select is(erp.branch_day_for(timestamptz '2026-11-10 01:30+03', 'Asia/Riyadh', time '02:00'), date '2026-11-09',
  'closing at 02:00: half past one belongs to the day before');
select is(erp.branch_day_for(timestamptz '2026-11-10 02:00+03', 'Asia/Riyadh', time '02:00'), date '2026-11-09',
  'and the closing moment itself closes it');
select is(erp.branch_day_for(timestamptz '2026-11-10 02:01+03', 'Asia/Riyadh', time '02:00'), date '2026-11-10',
  'and a minute after opens the next');
select is(erp.branch_day_for(timestamptz '2026-11-10 23:00+03', 'Asia/Riyadh', time '23:00'), date '2026-11-10',
  'closing at 23:00: the closing moment closes the same evening');
select is(erp.branch_day_for(timestamptz '2026-11-10 23:30+03', 'Asia/Riyadh', time '23:00'), date '2026-11-11',
  'and half an hour after belongs to the next day');
select is(erp.branch_day_for(timestamptz '2026-11-10 00:00+03', 'Asia/Riyadh', time '00:00'), date '2026-11-09',
  'closing at midnight: midnight closes the day before');
select is(erp.branch_day_for(timestamptz '2026-11-10 00:01+03', 'Asia/Riyadh', time '00:00'), date '2026-11-10',
  'and the calendar is the day otherwise');
select is(erp.branch_day_for(timestamptz '2026-11-09 22:30+00', 'Asia/Riyadh', time '02:00'), date '2026-11-09',
  'read in the branch''s own zone: 22:30 UTC on the 9th is 01:30 on the 10th in Riyadh, still the 9th''s');
select is(erp.branch_day_closes_at(date '2026-11-09', 'Asia/Riyadh', time '02:00'), timestamptz '2026-11-10 02:00+03',
  'the day 9 November closes at 02:00 on the 10th');
select is(erp.branch_day_closes_at(date '2026-11-09', 'Asia/Riyadh', time '23:00'), timestamptz '2026-11-09 23:00+03',
  'and at 23:00 on the 9th when it closes in the evening');

-- ---------------------------------------------------------------------------
-- Setting a closing time
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.closing('e7001', '402', '23:00', null)$$), 'none',
  'the administrator sets BR-002''s first closing time, stating it had none');
select is(pg_temp.after($$select c.closing::text || ' ' || c.as_of_decision_id::text from erp.branch_closing c where c.facility_id = pg_temp.u('402')$$,
                        $$select pg_temp.closing('e7002', '402', '23:30', null)$$),
  '23:30:00 01936f00-0000-7000-8000-0000000e7002', 'and the projection holds it, stamped with its decision');
select is(pg_temp.refusal($$select pg_temp.closing('e7003', '403', '23:00', null)$$),
  '23001 branch_closing_is_a_branchs', 'a warehouse has no closing time: its day is the calendar''s (D3)');
select is(pg_temp.refusal($$select erp.set_branch_closing(pg_temp.u('e7004'), erp.org_scope(), '23:00', null, 'testing', pg_temp.u('900'), now())$$),
  '22023 branch_closing_facility_required', 'the organisation is not a branch');
select is(pg_temp.refusal($$select pg_temp.closing('e7005', '402', '2:00', null)$$),
  '23514 branch_closing_is_valid', 'a closing time is written HH:MM');
select is(pg_temp.refusal($$select pg_temp.closing('e7006', '402', '24:00', null)$$),
  '23514 branch_closing_is_valid', 'and is 00:00 to 23:59');
select is(pg_temp.refusal($$select erp.set_branch_closing(pg_temp.u('e7007'), pg_temp.u('402'), '23:00', null, ' ', pg_temp.u('900'), now())$$),
  '23514 branch_closing_reason_is_stated', 'and states why');
select is(pg_temp.refusal($$select pg_temp.closing('e7008', '401', '03:00', null)$$),
  '23001 branch_closing_stale', 'CONTROL: a change stating "none" where one was set is stale, never read as the first');
select is(pg_temp.refusal($$select pg_temp.closing('e7009', '401', '02:00', 'e7001')$$),
  '23001 branch_closing_stale', 'and one stating a decision not in force is stale too');
select is(pg_temp.refusal($$select pg_temp.closing('e7010', '401', '02:00', '0e7900')$$),
  '23001 branch_closing_unchanged', 'setting the time in force changes nothing, and is refused');
select is(pg_temp.refusal($$select pg_temp.closing('e7011', '401', '01:00', '0e7900', '900', now() + interval '1 day' - (now() at time zone 'Asia/Riyadh')::time::interval + interval '1 hour 30 minutes')$$),
  '23001 branch_closing_moves_the_day',
  'CONTROL: at 01:30 it is the day before by 02:00 and today by 01:00, so the change would move the branch''s day, and is refused');
select is(pg_temp.refusal($$select pg_temp.closing('e7012', '401', '01:00', '0e7900', '900', now() + interval '1 day' - (now() at time zone 'Asia/Riyadh')::time::interval + interval '12 hours')$$),
  'none', 'and made at noon, when both give the same day, it is taken');
select is(pg_temp.refusal($$select pg_temp.closing('e7013', '402', '23:00', null, '901')$$),
  '23001 -', 'a branch worker, writing their branch''s stock, sets no closing time: it is organisation-wide');
select is(pg_temp.refusal($$select pg_temp.closing('e7014', '402', '23:00', null, '907')$$),
  '23001 -', 'nor does the accountant (IAM-003)');
select is(pg_temp.refusal($$select pg_temp.closing('e7015', '402', '23:00', null)$$,
                          $$select pg_temp.closing('e7015', '402', '23:30', '0e7015')$$),
  '23505 branch_closing_decision_pkey', 'a retry is answered on the log''s key, by the route');
select is((select string_agg(b.code || '=' || coalesce(b.closing, '-'), ',' order by b.code) from erp.branch_closings(pg_temp.u('900')) b),
  'BR-001=02:00,BR-002=-', 'the read lists every branch, a closing time or none');
select is((select (b.business_day = erp.branch_day_for(now(), 'Asia/Riyadh', time '02:00'))::text || ' ' || count(*) over () from erp.branch_closings(pg_temp.u('901'), pg_temp.u('401')) b),
  'true 1', 'and a branch worker reads their own branch, with the business day it is in now');

-- ---------------------------------------------------------------------------
-- Stock at a branch
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.adjust('e7020', 'adjustment', jsonb_build_array(pg_temp.l('4225', '5', 'in')))$$), 'none',
  'a branch worker takes stock in at their own branch');
select is(pg_temp.after($$select b.on_hand::text from erp.stock_balance b where b.facility_id = pg_temp.u('401') and b.item_id = pg_temp.u('4111')$$,
                        $$select pg_temp.adjust('e7021', 'adjustment', jsonb_build_array(pg_temp.l('4225', '5', 'in')))$$,
                        $$select pg_temp.adjust('e7022', 'waste', jsonb_build_array(pg_temp.l('4225', '2')))$$),
  '3', 'and writes off waste there, through the one seam');
select is(pg_temp.refusal($$select pg_temp.adjust('e7023', 'waste', jsonb_build_array(pg_temp.l('4225', '1')))$$),
  'none', 'at a branch too, stock goes below zero with a warning (0311: below zero is recorded with a warning, owner Q4)');
select is(pg_temp.refusal($$select pg_temp.adjust('e7024', 'waste', jsonb_build_array(pg_temp.l('4225', '1')), null, '901', '401', 'a delivery not yet recorded')$$),
  '23001 -', 'and a branch worker may not override it');
select is(pg_temp.refusal($$select pg_temp.adjust('e7025', 'waste', jsonb_build_array(pg_temp.l('4225', '1')), null, '900', '401', 'a delivery not yet recorded')$$),
  'none', 'which the administrator may, with a reason, on branch stock''s own approve');
select is(pg_temp.after($$select d.business_date::text from erp.stock_decision d where d.decision_id = pg_temp.u('e7026')$$,
                        $$select pg_temp.count('e7026', jsonb_build_array(pg_temp.l('4225', '4')), timestamptz '2026-11-10 01:30+03')$$),
  '2026-11-09', 'a count stated at 01:30 is dated the day before: BR-001 closes at 02:00');
select is(pg_temp.after($$select d.business_date::text from erp.stock_decision d where d.decision_id = pg_temp.u('e7027')$$,
                        $$select pg_temp.count('e7027', jsonb_build_array(pg_temp.l('4225', '4')), timestamptz '2026-11-10 02:30+03')$$),
  '2026-11-10', 'and one at 02:30 the day it opens');
select is(pg_temp.after($$select d.business_date::text from erp.stock_decision d where d.decision_id = pg_temp.u('e7029')$$,
                        $$select pg_temp.closing('e7028', '401', '01:00', '0e7900', '900', now() + interval '1 day' - (now() at time zone 'Asia/Riyadh')::time::interval + interval '12 hours')$$,
                        $$select pg_temp.count('e7029', jsonb_build_array(pg_temp.l('4225', '4')), timestamptz '2026-11-10 01:30+03')$$),
  '2026-11-09', 'CONTROL: a moment stated late is dated by the closing time in force THEN, not by a later change');
select is(pg_temp.refusal($$select pg_temp.count('e7030', jsonb_build_array(pg_temp.l('4225', '4')), timestamptz '2026-09-30 12:00+03')$$),
  '23001 branch_closing_time_unset', 'and a moment before the branch''s first closing time has no business day');
select is(pg_temp.refusal($$select pg_temp.count('e7031', jsonb_build_array(pg_temp.l('4225', '1')), null, '903', '402')$$),
  '23001 branch_closing_time_unset', 'BR-002, with no closing time, holds no stock: its own worker is refused');
select is(pg_temp.after($$select d.business_date = erp.branch_day_for(d.occurred_at, 'Asia/Riyadh', time '23:00') from erp.stock_decision d where d.decision_id = pg_temp.u('e7033')$$,
                        $$select pg_temp.closing('e7032', '402', '23:00', null)$$,
                        $$select pg_temp.adjust('e7033', 'adjustment', jsonb_build_array(pg_temp.l('4225', '1', 'in')), null, '903', '402')$$),
  'true', 'until it is given one, from when it is dated by it');
select is(pg_temp.refusal($$select pg_temp.adjust('e7034', 'adjustment', jsonb_build_array(pg_temp.l('4225', '1', 'in')), null, '901', '402')$$),
  '23001 -', 'CONTROL: a branch worker writes their own branch''s stock, not another''s (IAM-006)');
select is(pg_temp.refusal($$select pg_temp.adjust('e7035', 'adjustment', jsonb_build_array(pg_temp.l('4225', '1', 'in')), null, '904', '401')$$),
  '23001 -', 'and the warehouse manager, writing every warehouse''s stock, writes no branch''s: it is a right of its own');
select is(pg_temp.refusal($$select pg_temp.adjust('e7036', 'adjustment', jsonb_build_array(pg_temp.l('4225', '1', 'in')), null, '903', '403')$$),
  '23001 -', 'nor does a branch worker''s right reach a warehouse');
select is(pg_temp.refusal($$select erp.post_stock(pg_temp.u('e7037'), 'production', pg_temp.u('401'), null,
                              jsonb_build_array(pg_temp.l('4225', '1', 'in')), null, 'testing', null, pg_temp.u('900'), now())$$),
  '23001 stock_kind_not_at_branch', 'a branch records counts, adjustments and write-offs: production is a factory''s');
select is(pg_temp.refusal($$select pg_temp.adjust('e7038', 'adjustment', jsonb_build_array(pg_temp.l('4225', '5', 'in')))$$,
                          $$select erp.reverse_stock_decision(pg_temp.u('e7039'), pg_temp.u('401'), pg_temp.u('e7038'), 'testing', null, pg_temp.u('901'), now())$$),
  'none', 'and reverses its own mistake there');
select is(pg_temp.after($$select count(*)::text from erp.stock_on_hand(pg_temp.u('901'), pg_temp.u('401'))$$,
                        $$select pg_temp.adjust('e7040', 'adjustment', jsonb_build_array(pg_temp.l('4225', '5', 'in')))$$),
  '1', 'and reads what it holds');
select is(pg_temp.refusal($$select erp.decide_capability(pg_temp.u('e7041'), 'inventory.branch_stock', null, 'hidden', 'testing', pg_temp.u('900'), 'administrator', now())$$,
                          $$select pg_temp.adjust('e7042', 'adjustment', jsonb_build_array(pg_temp.l('4225', '1', 'in')))$$),
  '23001 -', 'CONTROL: hidden, branch stock refuses its own workers (CAP-P04), while the warehouse''s stays open');
select is(pg_temp.refusal($$select erp.decide_capability(pg_temp.u('e7043'), 'inventory.branch_stock', null, 'hidden', 'testing', pg_temp.u('900'), 'administrator', now())$$,
                          $$select pg_temp.adjust('e7044', 'adjustment', jsonb_build_array(pg_temp.l('4225', '1', 'in')), null, '904', '403')$$),
  'none', 'as the warehouse manager''s write at WH-001 shows');
select throws_like(
  $$ select erp.decide_capability('01936f00-0000-7000-8000-0000000e7045'::uuid, 'inventory.branch_stock', null, 'hidden', 'testing', '01936f00-0000-7000-8000-000000000900'::uuid, 'administrator', now());
     select erp.set_branch_closing('01936f00-0000-7000-8000-0000000e7046'::uuid, '01936f00-0000-7000-8000-000000000402'::uuid, '23:00', null, 'testing', '01936f00-0000-7000-8000-000000000900'::uuid, now()) $$,
  '%inventory.branch_stock is hidden for this scope and does not admit new work (CAP-P04)%',
  'and a hidden capability sets no closing time, even the administrator''s'
);

-- ---------------------------------------------------------------------------
-- The guards — they bind the owner too
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$delete from erp.branch_closing_decision$$),
  '23001 -', 'the log refuses a delete, even the owner''s');
select is(pg_temp.refusal($$delete from erp.branch_closing$$),
  '23001 branch_closing_never_deleted', 'a closing time is changed, never deleted');
select is(pg_temp.refusal($$update erp.branch_closing set facility_id = pg_temp.u('402')$$),
  '23001 branch_closing_fixed', 'and stays its branch''s');

select * from finish();
rollback;
