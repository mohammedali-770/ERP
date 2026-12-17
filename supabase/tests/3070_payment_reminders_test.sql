-- pgTAP · payment reminders, 7, 3 and 1 days before, on the day and when overdue (0307, ADR-0307)
--
-- What is due is worked out when asked, and each reader marks their own reminders read. Cases
-- marked CONTROL are why the suite exists. Every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back. Fixture ids are …f307N; the invoice INV-001 (…f3091) bills 460000.

begin;
select plan(14);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
$f$;

create function pg_temp.invoice(p_due text default 'null') returns text language sql immutable as $f$
  select replace($s$select erp.receive_purchase_order(pg_temp.u('f3001'), pg_temp.u('403'), pg_temp.u('5903'), null,
                                             '[{"line_no": 1, "quantity": "10"}]'::jsonb, null, pg_temp.u('904'), now());
           select erp.record_supplier_invoice(pg_temp.u('f3002'), pg_temp.u('f3091'), pg_temp.u('5903'), 'INV-001',
                                              pg_temp.today(-5), %DUE%, 60000, 460000,
                                              jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '10',
                                                                                   'price_minor', 40000)),
                                              'testing', pg_temp.u('907'), now())$s$, '%DUE%', p_due)
$f$;

-- A request of p_amount of INV-001, to pay by today + p_days, raised and (unless p_approve is false) approved.
create function pg_temp.request(p_id text, p_request text, p_amount bigint, p_days integer, p_approve boolean default true)
returns text language sql stable as $f$
  select format('select erp.raise_payment_request(pg_temp.u(%L), pg_temp.u(%L), pg_temp.u(''f3091''), %s, %L::date,'
                ' ''testing'', pg_temp.u(''c5621''), pg_temp.u(''c5641''), pg_temp.u(''907''), now())',
                p_id, p_request, p_amount, pg_temp.today(p_days))
      || case when p_approve then format('; select erp.decide_payment_request(pg_temp.u(%L), pg_temp.u(%L), ''request_approved'','
                ' true, ''testing'', pg_temp.u(''950''), now())', p_id || '0', p_request) else '' end
$f$;

create function pg_temp.part(p_part text, p_request text, p_amount bigint) returns text language sql stable as $f$
  select format('select erp.record_payment_part(pg_temp.u(%L), pg_temp.u(%L), %s, pg_temp.today(), ''bank_transfer'', null,'
                ' null, pg_temp.u(''907''), now())', p_part, p_request, p_amount)
$f$;

create function pg_temp.mark(p_request text, p_stage text, p_actor text default '907') returns text language sql as $f$
  select format('select erp.mark_payment_reminders_read(pg_temp.u(%L), jsonb_build_array(jsonb_build_object('
                '''subject_id'', pg_temp.u(%L)::text, ''stage'', %L)), now())', p_actor, p_request, p_stage)
$f$;

create function pg_temp.reminders(p_actor text default '907') returns text language sql as $f$
  select coalesce(string_agg(format('%s %s %s %s %s', r.subject, r.stage, r.days, r.amount_minor, r.seen),
                             '; ' order by r.due_on, r.subject), 'none')
    from erp.payment_reminders(pg_temp.u(p_actor)) r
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

-- The stages
select is(erp.payment_reminder_stage(pg_temp.today(8), pg_temp.today()) is null, true,
  'eight days off is no reminder yet');
select is(concat_ws(' ', erp.payment_reminder_stage(pg_temp.today(7), pg_temp.today()),
                    erp.payment_reminder_stage(pg_temp.today(4), pg_temp.today()),
                    erp.payment_reminder_stage(pg_temp.today(3), pg_temp.today()),
                    erp.payment_reminder_stage(pg_temp.today(2), pg_temp.today()),
                    erp.payment_reminder_stage(pg_temp.today(1), pg_temp.today()),
                    erp.payment_reminder_stage(pg_temp.today(), pg_temp.today()),
                    erp.payment_reminder_stage(pg_temp.today(-1), pg_temp.today())),
  'd7 d7 d3 d3 d1 d0 overdue', 'the nearest of 7, 3 and 1 days before, the day and overdue');

-- What is due
select is(pg_temp.after($$select pg_temp.reminders()$$,
  pg_temp.invoice(),
  pg_temp.request('f3021', 'f3071', 50000, -2), pg_temp.request('f3022', 'f3072', 50000, 0),
  pg_temp.request('f3023', 'f3073', 50000, 1, false), pg_temp.request('f3024', 'f3074', 50000, 5),
  pg_temp.request('f3025', 'f3075', 50000, 9)),
  'request overdue -2 50000 f; request d0 0 50000 f; request d1 1 50000 f; request d7 5 50000 f',
  'a request waiting or approved reminds at its stage; nine days off does not');
select is(pg_temp.after($$select pg_temp.reminders()$$, pg_temp.invoice('pg_temp.today(3)')),
  'invoice d3 3 460000 f', 'an invoice with nothing requested reminds at its due day');
select is(pg_temp.after($$select pg_temp.reminders()$$,
  pg_temp.invoice('pg_temp.today(30)'), pg_temp.request('f3021', 'f3071', 300000, 2), pg_temp.part('f3051', 'f3071', 100000)),
  'request d3 2 200000 f', 'CONTROL: a request reminds for what is left after its parts');
select is(pg_temp.after($$select pg_temp.reminders()$$,
  pg_temp.invoice('pg_temp.today(30)'), pg_temp.request('f3021', 'f3071', 300000, 2), pg_temp.part('f3051', 'f3071', 300000)),
  'none', 'a request paid in full reminds no more');

-- Marking read
select is(pg_temp.after($$select pg_temp.reminders()$$,
  pg_temp.invoice('pg_temp.today(30)'), pg_temp.request('f3021', 'f3071', 300000, 5), pg_temp.mark('f3071', 'd7')),
  'request d7 5 300000 t', 'a reminder marked read is seen');
select is(pg_temp.after($$select erp.mark_payment_reminders_read(pg_temp.u('907'),
        '[{"subject_id": "01936f00-0000-7000-8000-000000f03071", "stage": "d7"}]'::jsonb, now())$$,
  pg_temp.invoice('pg_temp.today(30)'), pg_temp.request('f3021', 'f3071', 300000, 5), pg_temp.mark('f3071', 'd7')),
  '0', 'marking it again does nothing');
select is(pg_temp.after($$select pg_temp.reminders()$$,
  pg_temp.invoice('pg_temp.today(30)'), pg_temp.request('f3021', 'f3071', 300000, 5), pg_temp.mark('f3071', 'd3')),
  'request d7 5 300000 f', 'CONTROL: a stage not yet reached is not marked');
select is(pg_temp.after($$select pg_temp.reminders()$$,
  pg_temp.invoice('pg_temp.today(30)'), pg_temp.request('f3021', 'f3071', 300000, 2),
  $s$insert into erp.payment_reminder_log values (pg_temp.u('907'), pg_temp.u('f3071'), 'request', 'd7', now())$s$),
  'request d3 2 300000 f', 'CONTROL: a reminder read at 7 days reminds again at 3');
select is(pg_temp.after($$select pg_temp.reminders('950')$$,
  pg_temp.invoice('pg_temp.today(30)'), pg_temp.request('f3021', 'f3071', 300000, 5), pg_temp.mark('f3071', 'd7')),
  'request d7 5 300000 f', 'one person''s marks are their own');

-- Refusals
select is(pg_temp.refusal($$select * from erp.payment_reminders(pg_temp.u('904'))$$),
  '23001 -', 'whoever does not read payment requests is refused');
select is(pg_temp.refusal($$select erp.mark_payment_reminders_read(pg_temp.u('907'), '[]'::jsonb, now())$$,
                          $$select 1$$),
  '22023 payment_reminders_marked', 'nothing to mark is refused, never read as everything');
select is(pg_temp.refusal(
  $s$insert into erp.payment_reminder_log values (pg_temp.u('907'), pg_temp.u('f3071'), 'request', 'd7', now())$s$,
  $s$delete from erp.payment_reminder_log$s$),
  '23001 -', 'a reminder read stays read');

select * from finish();
rollback;
