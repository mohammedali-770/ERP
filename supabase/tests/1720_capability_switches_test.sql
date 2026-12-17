-- pgTAP · capability switches: the administrator opens and closes modules from the console
-- (0172, ADR-0130 §6)
--
-- Who: the seeded administrator …0900, and the accountant …0907, who holds no capability
-- administration. Where: organisation-wide, and WH-001 (…0401) for the dependency case.

begin;
select plan(16);

-- Who may ------------------------------------------------------------------------------------

select ok(has_function_privilege('erp_app', 'erp.set_capability_state(uuid,text,uuid,text,uuid,text,uuid,timestamptz)', 'EXECUTE')
          and has_function_privilege('erp_app', 'erp.list_capabilities(uuid)', 'EXECUTE')
          and has_function_privilege('erp_app', 'erp.capability_history(uuid,text)', 'EXECUTE'),
  'the runtime calls the three routes');
select throws_ok($$select erp.list_capabilities('01936f00-0000-7000-8000-000000000907')$$, '23001', null,
  'the accountant may not list capabilities');
select throws_ok($$select erp.set_capability_state(gen_random_uuid(), 'hr.payroll', null, 'pilot', null, 'no',
                   '01936f00-0000-7000-8000-000000000907', now())$$, '23001', null,
  'nor switch one on');

-- Reading ------------------------------------------------------------------------------------

select is((select c ->> 'state' from jsonb_array_elements(erp.list_capabilities('01936f00-0000-7000-8000-000000000900') -> 'capabilities') c
            where c ->> 'capability_key' = 'hr.payroll'), 'hidden',
  'a capability with no decision is listed hidden');

-- Switching on -------------------------------------------------------------------------------

select lives_ok($$select erp.set_capability_state('00000000-0000-0000-0000-0000000ee001', 'hr.payroll', null, 'pilot', null,
                  'Pilot for the test.', '01936f00-0000-7000-8000-000000000900', now())$$,
  'the administrator opens a capability that never had a decision, stating none');
select is(erp.capability_state_for('hr.payroll', null), 'pilot', 'and it is open');
select is(erp.capability_history('01936f00-0000-7000-8000-000000000900', 'hr.payroll') -> 0 ->> 'actor_type', 'administrator',
  'its history names an administrator, not the system');
select throws_ok($$select erp.set_capability_state('00000000-0000-0000-0000-0000000ee001', 'hr.payroll', null, 'pilot', null,
                   'Pilot for the test.', '01936f00-0000-7000-8000-000000000900', now())$$, '23505', null,
  'the same decision again is answered as a retry');
select throws_like($$select erp.set_capability_state(gen_random_uuid(), 'hr.payroll', null, 'enabled', null,
                     'Late form.', '01936f00-0000-7000-8000-000000000900', now())$$, '%changed here since it was read%',
  'CONTROL: a form that read no decision, after one was taken, is stale');
select throws_like($$select erp.set_capability_state(gen_random_uuid(), 'hr.payroll', null, 'pilot',
                     '00000000-0000-0000-0000-0000000ee001', 'Again.', '01936f00-0000-7000-8000-000000000900', now())$$,
  '%already pilot here%', 'the state in force is not decided twice');

-- What 0010 and this route refuse ------------------------------------------------------------

select throws_like($$select erp.set_capability_state(gen_random_uuid(), 'platform.capability_admin', null, 'hidden',
                     '00000000-0000-0000-0000-00000000c001', 'Close it.', '01936f00-0000-7000-8000-000000000900', now())$$,
  '%protected%', 'a protected capability is not closed (CAP-P08)');
select throws_like($$select erp.set_capability_state(gen_random_uuid(), 'inventory.stock', null, 'read_only',
                     '01936f00-0000-7000-8000-00000000c002', 'Close it.', '01936f00-0000-7000-8000-000000000900', now())$$,
  '%while factory.production depends on it%', 'stock is not closed while production, which needs it, is open (CAP-P07)');
select throws_ok($$select erp.set_capability_state(gen_random_uuid(), 'no.such', null, 'pilot', null, 'x',
                   '01936f00-0000-7000-8000-000000000900', now())$$, 'P0002', null, 'no such capability');
select throws_ok($$select erp.set_capability_state(gen_random_uuid(), 'hr.payroll', null, 'open',
                   '00000000-0000-0000-0000-0000000ee001', 'x', '01936f00-0000-7000-8000-000000000900', now())$$,
  '23514', null, 'no such state');

-- CAP-P07 the other way round: production at WH-001 is closed, then stock, then production is
-- not opened again there while stock is not.
select erp.set_capability_state('00000000-0000-0000-0000-0000000ee002', 'factory.production',
  '01936f00-0000-7000-8000-000000000401', 'hidden', null, 'Not made here.', '01936f00-0000-7000-8000-000000000900', now());
select erp.set_capability_state('00000000-0000-0000-0000-0000000ee003', 'inventory.stock',
  '01936f00-0000-7000-8000-000000000401', 'hidden', null, 'Not kept here.', '01936f00-0000-7000-8000-000000000900', now());
select throws_like($$select erp.set_capability_state(gen_random_uuid(), 'factory.production',
                     '01936f00-0000-7000-8000-000000000401', 'pilot', '00000000-0000-0000-0000-0000000ee002', 'Back.',
                     '01936f00-0000-7000-8000-000000000900', now())$$,
  '%needs inventory.stock open here first%', 'a capability is not opened where what it needs is closed');
select is((select f ->> 'state'
             from jsonb_array_elements(erp.list_capabilities('01936f00-0000-7000-8000-000000000900') -> 'capabilities') c,
                  jsonb_array_elements(c -> 'facilities') f
            where c ->> 'capability_key' = 'inventory.stock'
              and f ->> 'facility_id' = '01936f00-0000-7000-8000-000000000401'), 'hidden',
  'the list shows the facility''s own state');

select * from finish();
rollback;
