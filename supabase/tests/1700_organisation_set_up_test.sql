-- pgTAP · organisation set-up: a database built with no seed gets its company, legal entity,
-- brand and operating unit once, from the owner alone (0170, ADR-0130)
--
-- This suite runs on the seeded database, which already holds an organisation, so here the
-- set-up is refused. db:check builds a second database with no seed and proves the set-up
-- itself succeeds there, once ("a database built with no seed is set up once").

begin;
select plan(8);

select has_function('erp', 'set_up_organisation',
  array['text','text','text','text','text','text','text','text','text','text','text','text','text'],
  'erp.set_up_organisation() exists');

select throws_like(
  $$select * from erp.set_up_organisation('FT2', 'A', 'أ', 'FT2-LE', 'A', 'أ', null, 'B2', 'B', 'ب',
                                         'OU2', 'U', 'و')$$,
  '%already set up%',
  'CONTROL: where a company exists, the set-up is refused by name');

select is((select count(*)::int from erp.company), 1, 'and nothing was added');

select ok(not has_function_privilege('erp_app',
  'erp.set_up_organisation(text,text,text,text,text,text,text,text,text,text,text,text,text)', 'execute'),
  'erp_app may not run the set-up');
select ok(not has_function_privilege('erp_edge',
  'erp.set_up_organisation(text,text,text,text,text,text,text,text,text,text,text,text,text)', 'execute'),
  'erp_edge may not run the set-up');
select ok(not has_function_privilege('erp_read',
  'erp.set_up_organisation(text,text,text,text,text,text,text,text,text,text,text,text,text)', 'execute'),
  'erp_read may not run the set-up');
select ok(not has_function_privilege('anon',
  'erp.set_up_organisation(text,text,text,text,text,text,text,text,text,text,text,text,text)', 'execute'),
  'anon may not run the set-up');

-- The existence check comes first, after the lock, so on a set-up database even a malformed
-- call is answered "already set up", whatever its arguments.
select throws_like(
  $$select * from erp.set_up_organisation(null, null, null, null, null, null, 'x', null, null, null,
                                         null, null, null)$$,
  '%already set up%',
  'a malformed set-up is refused too, before any row is touched');

select * from finish();
rollback;
