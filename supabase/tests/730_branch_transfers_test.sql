-- pgTAP · branch stock, step 2c: transfers between branches, confirmed by the receiver
--
-- 0073 (ADR-0080's step 2c addendum). W3-C, as the owner answered it on 2026-12-17: what the
-- receiving branch did not get goes back to the sender's stock. Refusals are asserted by the
-- CONSTRAINT they name, through pg_temp.refusal(). Every stateful case after the setup is rolled
-- back.
--
-- The seed (0076): BR-001 (…0401) closes at 02:00; its worker …0901 reads and writes its stock;
-- …0903 is BR-002's (…0402), which has no closing time until this suite sets one. The warehouse
-- is …0403. Rice is …4225 (kg) and …4226 (bag of 5). Fixture ids are …0e73NN.

begin;
select plan(34);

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

-- A JPEG's first bytes are all 0072 reads of it; a PNG's and a WebP's likewise.
create function pg_temp.send(p_id text, p_qty text default '4', p_to text default '402',
                             p_actor text default '901', p_from text default '401', p_unit text default '4225')
returns void language sql as $f$
  select erp.send_branch_transfer(pg_temp.u(p_id), pg_temp.u(p_from), pg_temp.u(p_to),
                                  jsonb_build_array(pg_temp.l(p_unit, p_qty)), 'testing', pg_temp.u(p_actor), now())
$f$;

create function pg_temp.receive(p_id text, p_transfer text, p_got text default '4',
                                p_actor text default '903', p_at text default '402')
returns void language sql as $f$
  select erp.receive_branch_transfer(pg_temp.u(p_id), pg_temp.u(p_at), pg_temp.u(p_transfer),
                                     jsonb_build_array(jsonb_build_object('line_no', 1, 'received', p_got)),
                                     pg_temp.u(p_actor), now())
$f$;

create function pg_temp.on_hand(p_facility text, p_item text default '0e10') returns text language sql stable as $f$
  select coalesce((select trim_scale(b.on_hand)::text from erp.stock_balance b
                    join erp.item_unit u on u.item_id = b.item_id
                   where b.facility_id = pg_temp.u(p_facility) and u.item_unit_id = pg_temp.u('4225')), '0')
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
-- Setup: rice at BR-001
-- ---------------------------------------------------------------------------

select erp.record_stock_adjustment(pg_temp.u('e7301'), pg_temp.u('401'), 'adjustment', null,
                                   jsonb_build_array(pg_temp.l('4225', '10', 'in')), 'testing', null, pg_temp.u('901'), now());

-- ---------------------------------------------------------------------------
-- Sending
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.send('e7310')$$), '23001 branch_closing_time_unset',
  'a branch with no closing time cannot be sent stock: it could not receive it');

select is((select count(*)::text from erp.branch_transfer_branches(pg_temp.u('901'), pg_temp.u('401'))), '0',
  'a branch is offered no branch to send to that has no closing time');
select erp.set_branch_closing(pg_temp.u('e7302'), pg_temp.u('402'), '23:00', null, 'testing', pg_temp.u('900'), now());
select is((select string_agg(code, ',') from erp.branch_transfer_branches(pg_temp.u('901'), pg_temp.u('401'))), 'BR-002',
  'once it has one, it is offered');

select is(pg_temp.refusal($$select pg_temp.send('e7310', '4', '401')$$), '23514 branch_transfer_to_another_branch',
  'a branch does not send to itself');
select is(pg_temp.refusal($$select pg_temp.send('e7310', '4', '403')$$), '23001 branch_transfer_is_between_branches',
  'a transfer goes to a branch, never a warehouse');
select is(pg_temp.refusal($$select pg_temp.send('e7310', '4', '402', '903')$$), '23001 -',
  'only whoever may write the sender''s branch stock sends from it');
select is(pg_temp.refusal($$select pg_temp.send('e7310', '11')$$), 'none',
  'a branch that sends more than it holds goes below zero with a warning (0311: below zero is recorded with a warning, owner Q4)');
select is(pg_temp.refusal($$select erp.record_stock_adjustment(pg_temp.u('e7310'), pg_temp.u('401'), 'transfer_out', null,
                                    jsonb_build_array(pg_temp.l('4225', '1')), 'testing', null, pg_temp.u('901'), now())$$),
  '23514 stock_decision_kind_is_known', '0020''s route posts no transfer kind');
select is(pg_temp.refusal($$select erp.send_branch_transfer(pg_temp.u('e7310'), pg_temp.u('401'), pg_temp.u('402'),
            jsonb_build_array(pg_temp.l('4225', '4', 'in') || jsonb_build_object('returns_from', pg_temp.u('e7301'))),
            'testing', pg_temp.u('901'), now())$$), 'none',
  'a line carries on only its conversion and its quantity: a direction or a return is dropped');

select pg_temp.send('e7311');
select is(pg_temp.on_hand('401'), '6', 'what is sent leaves the sender at once');
select is(pg_temp.on_hand('402'), '0', 'and is not at the receiver until received');
select is(pg_temp.refusal($$select pg_temp.send('e7311')$$), '23505 stock_decision_pkey', 'a retried sending is answered as a retry');
select is((select string_agg(direction || ' ' || other_code || ' ' || state || ' ' || line_count, ', ')
             from erp.branch_transfers(pg_temp.u('901'), pg_temp.u('401'))), 'out BR-002 sent 1',
  'the sender lists it as sent out');
select is((select string_agg(direction || ' ' || other_code || ' ' || state, ', ')
             from erp.branch_transfers(pg_temp.u('903'), pg_temp.u('402'))), 'in BR-001 sent',
  'the receiver lists it as on its way in');
select is((select string_agg(sent || '/' || coalesce(received, '-') || '/' || coalesce(returned, '-'), ',')
             from erp.branch_transfer_lines(pg_temp.u('903'), pg_temp.u('402'), pg_temp.u('e7311'))), '4/-/-',
  'its lines say what was sent, and nothing yet of what arrived');
select is(pg_temp.refusal($$select * from erp.branch_transfer_lines(pg_temp.u('904'), pg_temp.u('403'), pg_temp.u('e7311'))$$),
  'P0002 branch_transfer_exists',
  'a facility the transfer is not between reads none of it');
select is(pg_temp.refusal($$select pg_temp.receive('e7320', 'e7311', '4', '901', '401')$$), 'P0002 branch_transfer_exists',
  'the sender does not receive its own transfer');

-- ---------------------------------------------------------------------------
-- Receiving (W3-C)
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select erp.receive_branch_transfer(pg_temp.u('e7320'), pg_temp.u('402'), pg_temp.u('e7311'),
            '[]'::jsonb, pg_temp.u('903'), now())$$), '23514 branch_transfer_lines_are_stated',
  'a receipt states every line sent');
select is(pg_temp.refusal($$select erp.receive_branch_transfer(pg_temp.u('e7320'), pg_temp.u('402'), pg_temp.u('e7311'),
            '[{"line_no": 1, "received": 3}]'::jsonb, pg_temp.u('903'), now())$$), '23514 branch_transfer_lines_are_stated',
  'what arrived is decimal text, never a number');
select is(pg_temp.refusal($$select pg_temp.receive('e7320', 'e7311', '5')$$), '23514 branch_transfer_received_within_sent',
  'no more arrives than was sent');

select is(pg_temp.after($$select pg_temp.on_hand('402') || ' ' || pg_temp.on_hand('401')$$, $$select pg_temp.receive('e7320', 'e7311', '3')$$),
  '3 7', 'what arrived is in at the receiver, and what did not is back at the sender (W3-C)');
select is(pg_temp.after($$select string_agg(sent || '/' || received || '/' || returned, ',') from erp.branch_transfer_lines(pg_temp.u('901'), pg_temp.u('401'), pg_temp.u('e7311'))$$,
                        $$select pg_temp.receive('e7320', 'e7311', '2.5')$$),
  '4/2.5/1.5', 'each line says what was sent, what arrived and what went back');
select is(pg_temp.after($$select (select count(*) from erp.stock_lot_ledger x where x.decision_id = erp.branch_transfer_back_id(pg_temp.u('e7320')) and x.against_lot_entry_id is not null)::text$$,
                        $$select pg_temp.receive('e7320', 'e7311', '3')$$),
  '1', 'what went back went into the lot it was taken from');
select is(pg_temp.after($$select (in_decision_id is not null)::text || ' ' || (back_decision_id is null)::text from erp.branch_transfer_outcome where transfer_id = pg_temp.u('e7311')$$,
                        $$select pg_temp.receive('e7320', 'e7311', '4')$$),
  'true true', 'a whole delivery sends nothing back');
select is(pg_temp.after($$select (in_decision_id is null)::text || ' ' || pg_temp.on_hand('401') || ' ' || pg_temp.on_hand('402') from erp.branch_transfer_outcome where transfer_id = pg_temp.u('e7311')$$,
                        $$select pg_temp.receive('e7320', 'e7311', '0')$$),
  'true 10 0', 'nothing arrived: everything is back at the sender');
select is(pg_temp.refusal($$select pg_temp.receive('e7320', 'e7311', '3')$$, $$select pg_temp.receive('e7320', 'e7311', '3')$$),
  '23505 branch_transfer_outcome_pkey', 'a retried receipt is answered as a retry');
select is(pg_temp.refusal($$select pg_temp.receive('e7320', 'e7311', '3')$$, $$select pg_temp.receive('e7321', 'e7311', '3')$$),
  '23001 branch_transfer_ended', 'a transfer is received once');
select is(pg_temp.refusal($$select pg_temp.receive('e7320', 'e7311', '3')$$,
                          $$select erp.cancel_branch_transfer(pg_temp.u('e7321'), pg_temp.u('401'), pg_temp.u('e7311'), 'testing', pg_temp.u('901'), now())$$),
  '23001 branch_transfer_ended', 'and is never cancelled once received');
select is(pg_temp.refusal($$select pg_temp.receive('e7320', 'e7311', '3')$$,
                          $$select erp.reverse_stock_decision(pg_temp.u('e7321'), pg_temp.u('402'), pg_temp.u('e7320'), 'testing', null, pg_temp.u('903'), now())$$),
  '23001 stock_decision_is_not_reversible', 'a transfer is corrected by a count or an adjustment, never reversed');

-- ---------------------------------------------------------------------------
-- Cancelling, lots and the record
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select pg_temp.on_hand('401') || ' ' || (select state from erp.branch_transfers(pg_temp.u('903'), pg_temp.u('402')))$$,
                        $$select erp.cancel_branch_transfer(pg_temp.u('e7330'), pg_temp.u('401'), pg_temp.u('e7311'), 'testing', pg_temp.u('901'), now())$$),
  '10 cancelled', 'the sender cancels before it is received, and everything goes back');
select is(pg_temp.refusal($$select erp.cancel_branch_transfer(pg_temp.u('e7330'), pg_temp.u('402'), pg_temp.u('e7311'), 'testing', pg_temp.u('903'), now())$$),
  'P0002 branch_transfer_exists', 'the receiver does not cancel it');
select is(pg_temp.after($$select coalesce((select l.expires_on::text from erp.stock_lot l join erp.stock_ledger e on e.entry_id = l.begun_by_entry_id where e.decision_id = pg_temp.u('e7340')), 'none')$$,
                        $$alter table erp.stock_lot disable trigger stock_lot_is_fixed$$,
                        $$update erp.stock_lot set expires_on = current_date + 9 where facility_id = pg_temp.u('401') and on_hand > 0$$,
                        $$alter table erp.stock_lot enable trigger stock_lot_is_fixed$$,
                        $$select pg_temp.send('e7341', '2')$$, $$select pg_temp.receive('e7340', 'e7341', '2')$$),
  (current_date + 9)::text, 'what arrives carries the expiry of what was taken for it');
select is(pg_temp.refusal($$alter table erp.stock_lot disable trigger stock_lot_is_fixed$$,
                          $$update erp.stock_lot set expires_on = current_date - 9 where facility_id = pg_temp.u('401') and on_hand > 0$$,
                          $$alter table erp.stock_lot enable trigger stock_lot_is_fixed$$,
                          $$select pg_temp.send('e7342', '2')$$),
  '23001 stock_lot_only_expired_left', 'nothing expired is sent to another branch (L3)');
select is(pg_temp.refusal($$update erp.branch_transfer set to_facility_id = pg_temp.u('401') where transfer_id = pg_temp.u('e7311')$$),
  '23001 branch_transfer_is_fixed', 'a transfer is written once, binding the owner too');

select * from finish();
rollback;
