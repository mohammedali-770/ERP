-- pgTAP · the chart of accounts (0313, ADR-0313)
--
-- Who: the accountant …0907 and the CFO …0950 keep it, the administrator …0900 reads it, the
-- warehouse manager …0904 holds nothing. What: his standard chart, and accounts added here.

begin;
select plan(26);

-- The standard chart -------------------------------------------------------------------------

select is((select count(*)::int from erp.gl_account), 52, 'the standard chart is his 52 accounts');
select is((select count(*)::int from erp.gl_account_decision where kind = 'account_standard' and actor_id is null), 52,
  'each recorded by nobody, at the migration');
select is((select string_agg(code, ',' order by code) from erp.gl_account where sys_key in ('AP', 'VAT_INPUT', 'COGS_FOOD', 'WASTE')),
  '1230,2110,5110,5210', 'with the system keys the books will book to');
select is((select count(*)::int from erp.gl_account where account_type in ('asset', 'cost', 'expense')), 35,
  'assets, costs and expenses, debit-normal');

-- Who may ------------------------------------------------------------------------------------

select ok(has_function_privilege('erp_app', 'erp.set_gl_account(uuid,uuid,text,text,text,text,text,uuid,text,uuid,timestamptz)', 'EXECUTE')
          and has_function_privilege('erp_app', 'erp.switch_gl_account(uuid,uuid,boolean,uuid,text,uuid,timestamptz)', 'EXECUTE')
          and has_function_privilege('erp_app', 'erp.gl_accounts(uuid)', 'EXECUTE')
          and has_function_privilege('erp_app', 'erp.gl_account_history(uuid,uuid)', 'EXECUTE'),
  'the runtime calls the four routes');
select ok(not has_table_privilege('erp_app', 'erp.gl_account', 'UPDATE')
          and not has_table_privilege('erp_app', 'erp.gl_account_decision', 'INSERT'),
  'and writes neither table');
select is((select count(*)::int from erp.gl_accounts('01936f00-0000-7000-8000-000000000900')), 52, 'the administrator reads the chart');
select throws_ok($$select * from erp.gl_accounts('01936f00-0000-7000-8000-000000000904')$$, '23001', null,
  'the warehouse manager reads nothing');
select throws_ok($$select erp.set_gl_account(gen_random_uuid(), gen_random_uuid(), '6995', 'expense', 'operating',
                   'Staff meals', 'وجبات الموظفين', null, null, '01936f00-0000-7000-8000-000000000900', now())$$, '23001', null,
  'the administrator keeps nothing');

-- Adding and changing ------------------------------------------------------------------------

select lives_ok($$select erp.set_gl_account('00000000-0000-0000-0000-00000f313001', '00000000-0000-0000-0000-00000f313101',
                  ' 6995 ', 'expense', 'operating', ' Staff meals ', 'وجبات الموظفين', null, null,
                  '01936f00-0000-7000-8000-000000000907', now())$$,
  'the accountant adds an account, stating it never was');
select is((select code || '|' || name_en || '|' || coalesce(sys_key, 'none') || '|' || active::text
             from erp.gl_account where gl_account_id = '00000000-0000-0000-0000-00000f313101'),
  '6995|Staff meals|none|true', 'trimmed, with no system key, and on');
select throws_ok($$select erp.set_gl_account('00000000-0000-0000-0000-00000f313001', '00000000-0000-0000-0000-00000f313101',
                   '6995', 'expense', 'operating', 'Staff meals', 'وجبات الموظفين', null, null,
                   '01936f00-0000-7000-8000-000000000907', now())$$, '23505', null,
  'the same decision again is answered as a retry');
select throws_ok($$select erp.set_gl_account(gen_random_uuid(), gen_random_uuid(), '6995', 'expense', 'operating',
                   'Another', 'آخر', null, null, '01936f00-0000-7000-8000-000000000907', now())$$, '23505', null,
  'a code is one account''s');
select throws_ok($$select erp.set_gl_account(gen_random_uuid(), gen_random_uuid(), '0995', 'expense', 'operating',
                   'Another', 'آخر', null, null, '01936f00-0000-7000-8000-000000000907', now())$$, '23514', null,
  'a code is 3 to 6 digits, not starting with 0');
select throws_ok($$select erp.set_gl_account(gen_random_uuid(), gen_random_uuid(), '6996', 'expense', 'sales',
                   'Another', 'آخر', null, null, '01936f00-0000-7000-8000-000000000907', now())$$, '23514', null,
  'a group belongs to its type');
select throws_ok($$select erp.set_gl_account(gen_random_uuid(), '00000000-0000-0000-0000-00000f313101', '6995', 'expense', 'operating',
                   'Staff meals', 'وجبات', null, null, '01936f00-0000-7000-8000-000000000907', now())$$, '23001', null,
  'CONTROL: a form that read no account, after it was added, is stale');
select throws_ok($$select erp.set_gl_account(gen_random_uuid(), '00000000-0000-0000-0000-00000f313101', '6995', 'cost', 'cost_of_sales',
                   'Staff meals', 'وجبات الموظفين', '00000000-0000-0000-0000-00000f313001', null,
                   '01936f00-0000-7000-8000-000000000907', now())$$, '23001', null,
  'an account keeps its type');
select lives_ok($$select erp.set_gl_account('00000000-0000-0000-0000-00000f313002', '01936f31-3001-7000-8000-000000002110',
                  '2111', 'liability', 'payable', 'Suppliers', 'الموردون', '01936f31-3000-7000-8000-000000002110', 'Shorter name.',
                  '01936f00-0000-7000-8000-000000000950', now())$$,
  'the CFO renames and recodes a system account');
select is((select code || '|' || sys_key from erp.gl_account where gl_account_id = '01936f31-3001-7000-8000-000000002110'),
  '2111|AP', 'which keeps its system key');
select throws_ok($$select erp.set_gl_account(gen_random_uuid(), '01936f31-3001-7000-8000-000000002110', '2111', 'liability', 'tax',
                   'Suppliers', 'الموردون', '00000000-0000-0000-0000-00000f313002', null,
                   '01936f00-0000-7000-8000-000000000950', now())$$, '23001', null,
  'and its group');

-- Switching off ------------------------------------------------------------------------------

select throws_ok($$select erp.switch_gl_account(gen_random_uuid(), '01936f31-3001-7000-8000-000000002110', false,
                   '00000000-0000-0000-0000-00000f313002', 'Not used.', '01936f00-0000-7000-8000-000000000907', now())$$,
  '23001', null, 'an account the books book to is never switched off');
select throws_ok($$select erp.switch_gl_account(gen_random_uuid(), '00000000-0000-0000-0000-00000f313101', false,
                   '00000000-0000-0000-0000-00000f313001', null, '01936f00-0000-7000-8000-000000000907', now())$$,
  '23502', null, 'switching one off says why');
select lives_ok($$select erp.switch_gl_account('00000000-0000-0000-0000-00000f313003', '00000000-0000-0000-0000-00000f313101', false,
                  '00000000-0000-0000-0000-00000f313001', 'Booked to other expenses.', '01936f00-0000-7000-8000-000000000907', now())$$,
  'the accountant switches an account of their own off');
select throws_ok($$select erp.set_gl_account(gen_random_uuid(), '00000000-0000-0000-0000-00000f313101', '6995', 'expense', 'operating',
                   'Meals', 'وجبات', '00000000-0000-0000-0000-00000f313003', null, '01936f00-0000-7000-8000-000000000907', now())$$,
  '23001', null, 'and it is switched on before it is changed');
select is((select string_agg(kind, ',' order by decided_at desc, kind) from erp.gl_account_history(
             '01936f00-0000-7000-8000-000000000950', '00000000-0000-0000-0000-00000f313101')),
  'account_set,account_switched_off', 'its history holds both decisions');
select throws_like($$delete from erp.gl_account where gl_account_id = '00000000-0000-0000-0000-00000f313101'$$,
  '%never deleted%', 'and no account is deleted, by the owner either');

select * from finish();
rollback;
