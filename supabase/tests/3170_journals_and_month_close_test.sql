-- pgTAP · manual journals and a month closed by accounts (0317, ADR-0317)
--
-- The accountant (…0907) writes; the CFO (…0950) may post; the warehouse manager (…0904) holds
-- no books. Cases marked CONTROL are why the suite exists. Every stateful case runs inside
-- pg_temp.after() or pg_temp.refusal(), which roll back. Fixture ids are …0f318N.

begin;
select plan(18);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
$f$;

create function pg_temp.acc(p_key text) returns uuid language sql stable as $f$
  select gl_account_id from erp.gl_account where sys_key = p_key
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

-- 250 riyals of other expenses paid from head office's cash, written by p_actor on p_day.
create function pg_temp.lines(p_debit bigint default 25000, p_credit bigint default 25000) returns jsonb language sql stable as $f$
  select jsonb_build_array(
    jsonb_build_object('gl_account_id', pg_temp.acc('OTHER_EXPENSE'), 'debit_minor', p_debit),
    jsonb_build_object('gl_account_id', pg_temp.acc('CASH_HQ'), 'credit_minor', p_credit, 'memo', 'from the safe'))
$f$;

create function pg_temp.write(p_id text, p_actor text default '907', p_day date default null, p_lines jsonb default null)
returns text language sql stable as $f$
  select format('select erp.write_gl_journal(pg_temp.u(%L), pg_temp.u(%L), %L::date, ''Office supplies'', %L::jsonb, pg_temp.u(%L), now())',
                p_id || '0', p_id, coalesce(p_day, pg_temp.today()), coalesce(p_lines, pg_temp.lines()), p_actor)
$f$;

create function pg_temp.decide(p_id text, p_kind text, p_actor text default '950', p_reason text default null) returns text language sql immutable as $f$
  select format('select erp.decide_gl_journal(pg_temp.u(%L), pg_temp.u(%L), %L, %L, pg_temp.u(%L), now())',
                p_id || '1', p_id, p_kind, p_reason, p_actor)
$f$;

create function pg_temp.month(p_close boolean, p_month date default null, p_actor text default '907', p_reason text default null)
returns text language sql stable as $f$
  select format('select erp.close_gl_month(gen_random_uuid(), %L::date, %L::boolean, %L, pg_temp.u(%L), now())',
                coalesce(p_month, date_trunc('month', pg_temp.today())::date), p_close, p_reason, p_actor)
$f$;

-- What the books hold for a journal: its lines as KEY:amount, or 'none'.
create function pg_temp.booked(p_id text) returns text language sql volatile as $f$
  select coalesce((select string_agg(a.sys_key || ':' || l.amount_minor, ' ' order by l.line_no)
     from erp.gl_entry_ledger e join erp.gl_line_ledger l on l.entry_id = e.entry_id
     join erp.gl_account a on a.gl_account_id = l.gl_account_id
    where e.source_kind = 'journal' and e.source_id = pg_temp.u(p_id)), 'none')
$f$;

-- ---------------------------------------------------------------------------
-- Journals
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select state || ' ' || number || ' ' || total_minor || ' ' || pg_temp.booked('f3181')
      from erp.gl_journal where journal_id = pg_temp.u('f3181')$$, pg_temp.write('f3181')),
  'written JV-' || to_char(pg_temp.today(), 'YYYY') || '-0001 25000 none',
  'the accountant''s journal waits for the CFO, numbered in its year, and is not in the books yet');
select is(pg_temp.after($$select pg_temp.booked('f3181')$$, pg_temp.write('f3181'), pg_temp.decide('f3181', 'journal_posted')),
  'OTHER_EXPENSE:25000 CASH_HQ:-25000', 'the CFO posts it: it is in the books on its day');
select is(pg_temp.after($$select state || ' ' || pg_temp.booked('f3182') from erp.gl_journal where journal_id = pg_temp.u('f3182')$$,
  pg_temp.write('f3182', '950')),
  'posted OTHER_EXPENSE:25000 CASH_HQ:-25000', 'the CFO''s own journal is posted at once');
select is(pg_temp.after($$select number from erp.gl_journal where journal_id = pg_temp.u('f3182')$$,
  pg_temp.write('f3181'), pg_temp.write('f3182')),
  'JV-' || to_char(pg_temp.today(), 'YYYY') || '-0002', 'the next is numbered after it');
select is(pg_temp.refusal(pg_temp.write('f3181', '907', null, pg_temp.lines(25000, 24999))),
  '23514 gl_journal_balances', 'CONTROL: debits and credits that differ are refused');
select is(pg_temp.refusal(pg_temp.write('f3181', '907', null,
  jsonb_build_array(jsonb_build_object('gl_account_id', pg_temp.acc('CASH_HQ'), 'debit_minor', 100, 'credit_minor', 100),
                    jsonb_build_object('gl_account_id', pg_temp.acc('CASH_HQ'), 'credit_minor', 0)))),
  '23514 gl_journal_line_is_a_debit_or_a_credit', 'a line is a debit or a credit, never both or neither');
select is(pg_temp.refusal(pg_temp.write('f3181', '904')), '23001 -', 'whoever holds no write on the books writes no journal');
select is(pg_temp.refusal(pg_temp.write('f3181'), pg_temp.decide('f3181', 'journal_posted', '907')),
  '23001 -', 'the accountant may not post');
select is(pg_temp.after($$select state || ' ' || reason || ' ' || pg_temp.booked('f3181') from erp.gl_journals(pg_temp.u('907'), null)
      where journal_id = pg_temp.u('f3181')$$,
  pg_temp.write('f3181'), pg_temp.decide('f3181', 'journal_returned', '950', 'Wrong account')),
  'returned Wrong account none', 'a journal returned says why, and books nothing');
select is(pg_temp.refusal(pg_temp.write('f3181'), pg_temp.decide('f3181', 'journal_withdrawn', '950')),
  '23001 gl_journal_withdrawn_by_its_writer', 'only its writer withdraws a journal');
select is(pg_temp.refusal(pg_temp.write('f3181'), pg_temp.decide('f3181', 'journal_posted'), pg_temp.decide('f3181', 'journal_returned', '950', 'x')),
  '23505 gl_journal_decision_pkey', 'a retry of a decision is answered as one');

select is(pg_temp.after($$select pg_temp.booked('f3189') || ' | ' || (select reversed_by_journal_id = pg_temp.u('f3189') from erp.gl_journal
      where journal_id = pg_temp.u('f3181'))$$,
  pg_temp.write('f3181'), pg_temp.decide('f3181', 'journal_posted'),
  $$select erp.reverse_gl_journal(pg_temp.u('f3188'), pg_temp.u('f3181'), pg_temp.u('f3189'), pg_temp.today(), 'Typed twice', pg_temp.u('950'), now())$$),
  'OTHER_EXPENSE:-25000 CASH_HQ:25000 | true', 'CONTROL: a posted journal is reversed by a new one, never changed');
select is(pg_temp.refusal(pg_temp.write('f3181'), pg_temp.decide('f3181', 'journal_posted'),
  $$update erp.gl_journal_line set amount_minor = 1 where journal_id = pg_temp.u('f3181')$$),
  '23001 gl_journal_line_is_written_once', 'CONTROL: a journal''s lines are never changed, even by the owner');

-- ---------------------------------------------------------------------------
-- A month closed
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal(pg_temp.month(true), pg_temp.write('f3181')),
  '23001 gl_month_closed', 'CONTROL: a closed month takes no journal');
select is(pg_temp.refusal(pg_temp.write('f3181'), pg_temp.month(true), pg_temp.decide('f3181', 'journal_posted')),
  '23001 gl_month_closed', 'nor is a journal waiting in it posted');
select is(pg_temp.after($$select pg_temp.booked('f3181')$$, pg_temp.month(true),
  pg_temp.month(false, null, '907', 'A bill came late'), pg_temp.write('f3181'), pg_temp.decide('f3181', 'journal_posted')),
  'OTHER_EXPENSE:25000 CASH_HQ:-25000', 'reopened saying why, it takes them again');
select is(pg_temp.refusal(pg_temp.month(true, (date_trunc('month', pg_temp.today()) + interval '1 month')::date)),
  '23001 gl_period_not_yet', 'a month to come is not closed');
select is(pg_temp.after($$select (select entry_date = (date_trunc('month', pg_temp.today()) + interval '1 month')::date
                                and booked_for = pg_temp.today() from erp.gl_entry_ledger where source_kind = 'stock_cost'
                                and source_id = pg_temp.u('f3187'))::text$$,
  pg_temp.month(true),
  $$select erp.set_stock_cost(pg_temp.u('f3187'), pg_temp.u('403'), pg_temp.u('4225'), 400, null, 'Testing.', pg_temp.u('900'), now())$$,
  'select erp.book_books()'),
  'true', 'what the books book themselves for a closed month goes to the next open day, keeping the day it was for');

select * from finish();
rollback;
