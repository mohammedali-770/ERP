-- pgTAP · branch stock, step 2a: the closing count
--
-- 0071 (ADR-0080's step 2 addendum). W3-A, as the owner answered it on 2026-12-16: a closing
-- count closes the last day the branch closed, automatically, when it is entered within 6 hours
-- after that closing moment; later it is refused. Refusals are asserted by the CONSTRAINT they
-- name, through pg_temp.refusal(). Every stateful case is rolled back.
--
-- The route reads the clock, so the cases that record give BR-002 (…0402, no closing time in the
-- seed) a closing time as the owner, in force for two days, an hour or seven before this run.
-- Its worker is …0903. Fixture ids are …0e71NN.

begin;
select plan(24);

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
  select erp.record_stock_adjustment(pg_temp.u(p_id), pg_temp.u(p_facility), p_kind, p_at, p_lines, 'testing',
                                     p_override, pg_temp.u(p_actor), now())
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

-- BR-002 given, as the owner, a closing time p_hours before this run, in force for two days.
create function pg_temp.closed_ago(p_id text, p_hours int) returns void language sql as $f$
  insert into erp.branch_closing_decision (decision_id, kind, facility_id, closing, effective_at, reason, actor_id, decided_at)
  values (pg_temp.u(p_id), 'closing_set', pg_temp.u('402'),
          date_trunc('minute', (now() - make_interval(hours => p_hours)) at time zone 'Asia/Riyadh')::time(0),
          now() - interval '2 days', 'testing', pg_temp.u('900'), now() - interval '2 days');
  insert into erp.branch_closing (facility_id, closing, as_of_decision_id)
  values (pg_temp.u('402'), date_trunc('minute', (now() - make_interval(hours => p_hours)) at time zone 'Asia/Riyadh')::time(0),
          pg_temp.u(p_id));
$f$;

create function pg_temp.closing_count(p_id text, p_qty text default '3', p_actor text default '903', p_facility text default '402')
returns void language sql as $f$
  select erp.record_branch_closing_count(pg_temp.u(p_id), pg_temp.u(p_facility), jsonb_build_array(pg_temp.l('4225', p_qty)),
                                         'testing', pg_temp.u(p_actor), now())
$f$;

-- The moment the last closing was, an hour before this run, to the minute.
create function pg_temp.hour_ago() returns timestamptz language sql stable as $f$
  select date_trunc('minute', now() - interval '1 hour')
$f$;

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select has_table('erp', 'branch_closing_count_log', 'erp.branch_closing_count_log exists');
select is(erp.branch_closing_count_window(), interval '6 hours', 'a closing count is taken within six hours of closing (W3-A)');

-- ---------------------------------------------------------------------------
-- The last closed day, on BR-001, which closes at 02:00 since 2026-10-01
-- ---------------------------------------------------------------------------

select is((select l.business_day || ' ' || erp.stock_moment(l.closes_at, 'Asia/Riyadh') from erp.branch_last_closed(pg_temp.u('401'), timestamptz '2026-11-10 00:30+03') l),
  '2026-11-08 2026-11-09 02:00:00', 'at half past midnight, before the 02:00 close, the last closed day is the one before yesterday''s');
select is((select l.business_day || ' ' || erp.stock_moment(l.closes_at, 'Asia/Riyadh') from erp.branch_last_closed(pg_temp.u('401'), timestamptz '2026-11-10 02:00+03') l),
  '2026-11-09 2026-11-10 02:00:00', 'at the closing moment itself, the day it closes');
select is((select l.business_day || ' ' || erp.stock_moment(l.closes_at, 'Asia/Riyadh') from erp.branch_last_closed(pg_temp.u('401'), timestamptz '2026-11-10 07:59+03') l),
  '2026-11-09 2026-11-10 02:00:00', 'and the same day until the next close');
select is((select count(*)::text from erp.branch_last_closed(pg_temp.u('401'), timestamptz '2026-10-01 02:30+03')),
  '0', 'a day that closed before the first closing time was in force has no closing');

-- ---------------------------------------------------------------------------
-- The route
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select (d.kind, d.occurred_at = pg_temp.hour_ago(), d.business_date = erp.branch_day_for(pg_temp.hour_ago(), 'Asia/Riyadh', (pg_temp.hour_ago() at time zone 'Asia/Riyadh')::time))::text
                          from erp.stock_decision d where d.decision_id = pg_temp.u('e7102')$$,
                        $$select pg_temp.closed_ago('e7101', 1)$$, $$select pg_temp.closing_count('e7102')$$),
  '(count,t,t)', 'a count entered an hour after closing is a count, dated at the closing moment, in the day it closed');
select is(pg_temp.after($$select (c.closes_at = pg_temp.hour_ago(), c.business_day = d.business_date)::text
                          from erp.branch_closing_count_log c join erp.stock_decision d using (decision_id) where c.decision_id = pg_temp.u('e7104')$$,
                        $$select pg_temp.closed_ago('e7103', 1)$$, $$select pg_temp.closing_count('e7104')$$),
  '(t,t)', 'and the log says which day it closed');
select is(pg_temp.after($$select b.on_hand::text from erp.stock_balance b where b.facility_id = pg_temp.u('402') and b.item_id = (select item_id from erp.item_unit where item_unit_id = pg_temp.u('4225'))$$,
                        $$select pg_temp.closed_ago('e7105', 1)$$,
                        $$select pg_temp.adjust('e7106', 'adjustment', jsonb_build_array(pg_temp.l('4225', '5', 'in')), null, '903', '402')$$,
                        $$select pg_temp.closing_count('e7107', '3')$$),
  '8', 'CONTROL: stock taken in after the close is not counted twice: 3 found at the close, and the 5 after it stand (D3)');
select is(pg_temp.refusal($$select pg_temp.closed_ago('e7108', 1)$$, $$select pg_temp.closing_count('e7109')$$,
                          $$select pg_temp.closing_count('e7110')$$),
  '23001 branch_closing_count_taken', 'one closing count per day');
select is(pg_temp.refusal($$select pg_temp.closed_ago('e7111', 7)$$, $$select pg_temp.closing_count('e7112')$$),
  '23001 branch_closing_count_too_late', 'CONTROL: seven hours after closing it is refused, never put in the wrong day');
select is(pg_temp.refusal($$select pg_temp.closed_ago('e7113', 1)$$,
                          $$select erp.record_branch_closing_count(pg_temp.u('e7114'), pg_temp.u('403'), jsonb_build_array(pg_temp.l('4225', '3')), 'testing', pg_temp.u('900'), now())$$),
  '23001 branch_closing_count_is_a_branchs', 'a warehouse records ordinary counts');
select is(pg_temp.refusal($$select pg_temp.closing_count('e7115')$$),
  '23001 branch_closing_time_unset', 'BR-002, with no closing time, has no day to close');
select is(pg_temp.refusal($$select pg_temp.closing('e7116', '402', '23:00', null)$$, $$select pg_temp.closing_count('e7117')$$),
  '23001 branch_closing_time_unset', 'nor one given a closing time only now: the day it last closed had none');
select is(pg_temp.refusal($$select pg_temp.closed_ago('e7118', 1)$$, $$select pg_temp.closing_count('e7119', '3', '901')$$),
  '23001 -', 'CONTROL: another branch''s worker is refused (IAM-006)');
select is(pg_temp.refusal($$select pg_temp.closed_ago('e7120', 1)$$,
                          $$select erp.decide_capability(pg_temp.u('e7121'), 'inventory.branch_stock', null, 'hidden', 'testing', pg_temp.u('900'), 'administrator', now())$$,
                          $$select pg_temp.closing_count('e7122')$$),
  '23001 -', 'hidden, branch stock takes no closing count (CAP-P04)');
select is(pg_temp.refusal($$select pg_temp.closed_ago('e7123', 1)$$, $$select pg_temp.closing_count('e7124')$$, $$select pg_temp.closing_count('e7124')$$),
  '23505 stock_decision_pkey', 'a retry is answered on the stock log''s key, as every stock route''s');

select is(pg_temp.refusal($$select pg_temp.closed_ago('e7132', 1)$$,
                          $$select pg_temp.adjust('e7133', 'adjustment', jsonb_build_array(pg_temp.l('4225', '5', 'in')), pg_temp.hour_ago() + interval '30 seconds', '903', '402')$$,
                          $$select pg_temp.closing_count('e7134')$$),
  'none', 'CONTROL: a movement half a minute after the close does not stop the closing count: its moment is an instant, not a typed minute');
select is(pg_temp.after($$select d.moment_stated::text from erp.stock_decision d where d.decision_id = pg_temp.u('e7136')$$,
                        $$select pg_temp.closed_ago('e7135', 1)$$, $$select pg_temp.closing_count('e7136')$$),
  'false', 'and it is recorded as an instant, so nothing later in that minute is held up');
select is(pg_temp.refusal($$select pg_temp.closed_ago('e7137', 1)$$,
                          $$select pg_temp.adjust('e7138', 'adjustment', jsonb_build_array(pg_temp.l('4225', '5', 'in')), pg_temp.hour_ago() + interval '30 seconds', '903', '402')$$,
                          $$select erp.record_stock_count(pg_temp.u('e7139'), pg_temp.u('402'), pg_temp.hour_ago(), jsonb_build_array(pg_temp.l('4225', '3')), 'testing', pg_temp.u('903'), now())$$),
  '23001 stock_count_moment_taken', 'while an ordinary count typed at that minute is still asked which side it was');

-- ---------------------------------------------------------------------------
-- The read
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select (d.closes_at = pg_temp.hour_ago(), d.open_until = pg_temp.hour_ago() + interval '6 hours', d.decision_id is null)::text
                          from erp.branch_closing_count_due(pg_temp.u('903'), pg_temp.u('402')) d$$,
                        $$select pg_temp.closed_ago('e7125', 1)$$),
  '(t,t,t)', 'the branch reads the day due, when it closed, until when, and that none closed it yet');
select is(pg_temp.after($$select (d.decision_id = pg_temp.u('e7127'))::text from erp.branch_closing_count_due(pg_temp.u('903'), pg_temp.u('402')) d$$,
                        $$select pg_temp.closed_ago('e7126', 1)$$, $$select pg_temp.closing_count('e7127')$$),
  'true', 'and, once counted, which count closed it');

-- ---------------------------------------------------------------------------
-- Guards
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.closed_ago('e7128', 1)$$, $$select pg_temp.closing_count('e7129')$$,
                          $$update erp.branch_closing_count_log set business_day = business_day - 1$$),
  '23001 -', 'a closing count stands: the log is never changed');
select is(pg_temp.refusal($$select pg_temp.closed_ago('e7130', 1)$$, $$select pg_temp.closing_count('e7131')$$,
                          $$delete from erp.branch_closing_count_log$$),
  '23001 -', 'nor deleted');

select * from finish();
rollback;
