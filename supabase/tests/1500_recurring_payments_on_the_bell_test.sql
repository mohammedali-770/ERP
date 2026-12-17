-- pgTAP · recurring payments on the bell: a request with no invoice is named by its title
--
-- 0150 (ADR-0065, ADR-0103): a payment request a recurring payment raised has no invoice, so
-- 0094's inner invoice join told the CFO of it with no approval line at all. 0150 sorts after
-- 0094 and joins the invoice and the recurring payment outside. Cases marked CONTROL are why the
-- suite exists.
--
-- People, as 550: …0907 the accountant, who reads the bell, and …0950 the CFO. Supplier …5102 is active. Fixture ids
-- are …0e5596 and up, in 550's range, which no other suite uses.

begin;
select plan(3);

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid
$f$;

do $d$ begin
  perform erp.set_recurring_payment(pg_temp.u('e5597'), pg_temp.u('e5596'), pg_temp.u('5102'), 'Shop rent', 500000, 12,
    (now() at time zone 'Asia/Riyadh')::date, null, null, null, pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u('907'),
    now());
  -- The accountant's read sweeps, and raises today's request (yearly, so only today's is within 0323's 60 days).
  perform count(*) from erp.payment_requests(pg_temp.u('907'), null, null, 500);
end $d$;

select is((select count(*)::integer from erp.payment_request where recurring_payment_id = pg_temp.u('e5596')), 1,
  'the read raised today''s request');
-- The CFO rejects it, and whoever raised it (the accountant who set the rent) is told.
do $d$ begin
  perform erp.decide_payment_request(pg_temp.u('e5598'),
    (select r.payment_request_id from erp.payment_request r where r.recurring_payment_id = pg_temp.u('e5596')),
    'request_rejected', true, 'not this month', pg_temp.u('950'), now());
end $d$;
select is((select l.approval ->> 'record' || ' ' || (l.approval ->> 'number')
             from erp.list_notifications(pg_temp.u('907'), null) l
            where l.kind = 'payment_request_rejected'
              and (l.approval ->> 'id')::uuid = (select r.payment_request_id from erp.payment_request r
                                                   where r.recurring_payment_id = pg_temp.u('e5596'))),
  'payment_request Shop rent',
  'CONTROL: a recurring payment''s request is told on the bell, named by its title (0094 alone told it with no line)');
select ok(pg_get_functiondef('erp.list_notifications(uuid, uuid, bigint, integer)'::regprocedure)
            ~ 'left join erp\.recurring_payment rp',
  'the bell''s definition, as the whole migration chain leaves it, keeps the outer joins');

select * from finish();
rollback;
