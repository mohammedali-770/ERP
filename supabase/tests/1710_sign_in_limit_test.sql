-- pgTAP · the sign-in limit: attempts slowed per source, a keyed hash of the source kept
-- (0171, Q-24, ADR-0130 answer 4)
--
-- now() is fixed inside this transaction, so every attempt here falls in one 15-minute window.
-- Who: the BR-001 cashier, employee 1001 (PIN 100001), and 1002, whose PIN is not 000000.
-- Sources are 64-hex values, as the edge's HMAC of an address would be; each case uses its own.

begin;
select plan(13);

create function pg_temp.src(p text) returns text language sql immutable as $f$
  select repeat(p, 32)
$f$;

-- The shape ---------------------------------------------------------------------------------

select has_column('erp', 'sign_in_log', 'source_hash', 'the log keeps a source hash');
select hasnt_function('erp', 'sign_in', array['text', 'text'],
  'CONTROL: the two-argument sign-in is gone, so no caller signs in without a source');
select ok(has_function_privilege('erp_app', 'erp.sign_in(text,text,text)', 'EXECUTE'),
  'the runtime signs in through the three-argument route');

select throws_like($$select erp.sign_in('1001', '100001', 'not-hex')$$, '%64 lower-case hex%',
  'a source that is not 64 hex characters is refused');
select throws_like($$select erp.sign_in('1001', '100001', null)$$, '%64 lower-case hex%',
  'a missing source is refused');

-- What is kept ------------------------------------------------------------------------------

select is(erp.sign_in('1002', '000000', pg_temp.src('1a')) ->> 'status', 'wrong', 'a wrong PIN is answered as before');
select is((select encode(source_hash, 'hex') from erp.sign_in_log
            where attempted_at = now() and outcome = 'wrong' and source_hash = decode(pg_temp.src('1a'), 'hex')),
          pg_temp.src('1a'), 'and its source is kept as stated');

-- The limit ---------------------------------------------------------------------------------

-- Nineteen failures from one source, each a number nobody holds, so no person locks.
select erp.sign_in((8000000000 + g)::text, '000000', pg_temp.src('2b')) from generate_series(1, 19) g;
-- Successes from that source do not count.
select is(erp.sign_in('1001', '100001', pg_temp.src('2b')) ->> 'status', 'ok',
  'after 19 failures the source still signs someone in');
select is(erp.sign_in('8000000020', '000000', pg_temp.src('2b')) ->> 'status', 'wrong',
  'the twentieth failure is still checked');
select is(erp.sign_in('1001', '100001', pg_temp.src('2b')), '{"status": "throttled"}'::jsonb,
  'CONTROL: from the twenty-first attempt, even the right PIN is answered throttled');

-- A throttled guess moves nobody's counter and names nobody.
select erp.sign_in('1002', '000000', pg_temp.src('2b'));
select is((select count(*)::int from erp.sign_in_log
            where attempted_at = now() and outcome = 'throttled' and source_hash = decode(pg_temp.src('2b'), 'hex')
              and person_id is null and session_id is null), 2,
  'both throttled attempts are recorded, with no person and no session');
select is((select failed_attempts from erp.person_credential
            where person_id = '01936f00-0000-7000-8000-000000000902'), 1,
  'a guess while throttled is not checked: 1002 counts only the one wrong PIN tried from 1a');

select is(erp.sign_in('1001', '100001', pg_temp.src('3c')) ->> 'status', 'ok',
  'another source signs the same person in');

select * from finish();
rollback;
