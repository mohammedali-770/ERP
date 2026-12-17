-- 0171 · Sign-in limit — attempts slowed per source address, and a keyed hash of it kept
--
-- Requirements: IAM-008 · SEC-006 · IAM-P02
-- ADR-0130 §1 answer 4 · ADR-0025 · open question Q-24
--
-- Q-24 found that nothing limited how fast anyone could call sign-in: the five-miss lockout is
-- per employee number, so trying many numbers was never slowed, and the log held nothing that
-- could tie a burst of attempts to one caller. The owner accepted that for staging alone. On
-- 2026-12-17 the first release moved real staff onto that project (ADR-0130), and the owner
-- answered Q-24: limit attempts per source address, and record a keyed hash of the address.
--
-- THE SOURCE is the address the sign-in edge function saw, hashed there with HMAC-SHA-256
-- under SIGN_IN_SOURCE_KEY, a secret only the edge holds. The database is handed 32 bytes as
-- 64 hex characters and keeps them; it never sees the address, and without the key nobody can
-- work an address back out of the log. The same address under the same key gives the same
-- hash, which is all the limit and an investigation need.
--
-- THE LIMIT is counted here, not in the edge: edge function instances share no memory, so a
-- count kept there would be one per instance. erp.sign_in() counts the attempts from the same
-- source in the last 15 minutes that did not sign anyone in. From the twentieth, an attempt is
-- answered 'throttled' without its PIN being checked, so a guess made while throttled tells
-- the guesser nothing and moves no person's miss counter. Successful sign-ins do not count, so
-- a branch whose staff share one address is slowed only by its own mistakes. Twenty in fifteen
-- minutes is about 1,900 guesses a day from one address against a million PINs per number.
-- Attempts from one source are taken one at a time, under an advisory lock on the source, so
-- two racing requests cannot both slip under the limit.
--
-- A throttled attempt is still recorded, as IAM-008 asks of every attempt, with no person: it
-- named nobody the database looked up. The log still grows with every call; partitioning it
-- by month was Q-24's other option and was not chosen.
--
-- erp.sign_in(text, text) is replaced by erp.sign_in(text, text, text). The two-argument route
-- is dropped, so no caller can sign in without stating a source and step round the limit.

alter table erp.sign_in_log
  add column source_hash bytea,
  add constraint sign_in_log_source_hash_shape check (source_hash is null or octet_length(source_hash) = 32),
  drop constraint sign_in_log_outcome_check,
  add constraint sign_in_log_outcome_check check (outcome in ('ok', 'wrong', 'locked', 'disabled', 'throttled'));

comment on column erp.sign_in_log.source_hash is
  'HMAC-SHA-256 of the address the sign-in edge function saw, under a key only the edge holds (0171, Q-24). Never the address. Null on attempts before 0171.';

-- Only the attempts the limit counts: those from a source that signed nobody in.
create index ix_sign_in_log_source on erp.sign_in_log (source_hash, attempted_at desc)
  where outcome <> 'ok';

drop function erp.sign_in(text, text);

-- As 0014's, with the source stated and the limit asked first. Ungated, as 0014's was:
-- db-check's every-runtime-definer-route-is-gated names this signature as its exception.
create or replace function erp.sign_in(p_employee_number text, p_pin text, p_source text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  c_limit  constant integer  := 20;
  c_window constant interval := interval '15 minutes';
  v_source  bytea;
  v_answer  jsonb;
  v_status  text;
  v_person  uuid;
  v_token   bytea;
  v_session uuid;
  v_expires timestamptz;
begin
  if p_source is null or p_source !~ '^[0-9a-f]{64}$' then
    raise exception 'a sign-in states its source as 64 lower-case hex characters (0171)'
      using errcode = 'check_violation';
  end if;
  v_source := decode(p_source, 'hex');

  perform pg_advisory_xact_lock(hashtext('erp.sign_in_source'), hashtext(p_source));

  if (select count(*) from erp.sign_in_log l
       where l.source_hash = v_source and l.outcome <> 'ok'
         and l.attempted_at > now() - c_window) >= c_limit then
    insert into erp.sign_in_log (outcome, person_id, session_id, source_hash)
    values ('throttled', null, null, v_source);
    return jsonb_build_object('status', 'throttled');
  end if;

  v_answer := erp.verify_pin(p_employee_number, p_pin);
  v_status := v_answer ->> 'status';

  if v_status = 'ok' then
    v_person  := (v_answer ->> 'person_id')::uuid;
    v_token   := extensions.gen_random_bytes(32);
    v_expires := now() + erp.session_max_age();
    -- The stamps are read in verify_pin()'s transaction, while it holds the credential row it
    -- checked FOR UPDATE, as 0014 explains.
    insert into erp.session (person_id, token_hash, expires_at, person_decision_id, credential_decision_id)
    select v_person, pg_catalog.sha256(v_token), v_expires, p.as_of_decision_id, c.as_of_decision_id
      from erp.person p
      join erp.person_credential c on c.person_id = p.person_id
     where p.person_id = v_person
    returning session_id into v_session;
  elsif p_employee_number ~ '^[0-9]{1,10}$' then
    -- For the log only. The caller's answer is verify_pin()'s, unchanged.
    select p.person_id into v_person
      from erp.person p
     where p.employee_number = p_employee_number and p.person_type = 'employee';
  end if;

  insert into erp.sign_in_log (outcome, person_id, session_id, source_hash)
  values (v_status, v_person, v_session, v_source);

  if v_status = 'ok' then
    return v_answer || jsonb_build_object('token', encode(v_token, 'hex'), 'expires_at', v_expires);
  end if;
  return v_answer;
end;
$$;

comment on function erp.sign_in(text, text, text) is
  'IAM-P01..P05 via erp.verify_pin(), every attempt recorded with a keyed hash of its source (IAM-008, 0171). From the 20th failed attempt from one source in 15 minutes, answers throttled without checking the PIN. On ok, also returns a session token and expires_at.';

revoke execute on function erp.sign_in(text, text, text) from public;
grant execute on function erp.sign_in(text, text, text) to erp_app;
