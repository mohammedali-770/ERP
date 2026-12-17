-- pgTAP · a license's scanned copy: optional, a photo or a PDF, up to three per version, kept
--
-- 0105 is the owner's answer Q4 (2026-12-17): a license may keep a scanned copy of its paper, a
-- photo or a PDF, up to three; none is required (ADR-0112's scanned copy addendum). Cases marked
-- CONTROL are why the suite exists.
--
-- ORDER MATTERS, as in 1030: every stateful case runs inside pg_temp.after() or pg_temp.refusal().
--
-- The seed (0091): …ea072, BR-001's civil defence certificate, as set by …ea082.
--
-- Who: the supervisor (…ea001); the BR-001 cashier (…0901); the warehouse manager (…0904); the
-- accountant (…0907).
--
-- Fixture ids are …0ea6NN, a range no seed row and no other suite uses.

begin;
select plan(24);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null when length(p) = 36 then p::uuid
              else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.jpeg() returns bytea language sql immutable as $f$
  select '\xffd8ffe000104a464946000101'::bytea
$f$;

create function pg_temp.pdf() returns bytea language sql immutable as $f$
  select convert_to(E'%PDF-1.7\n%scan\n', 'UTF8')
$f$;

create function pg_temp.add(p_id text, p_expected text default 'ea082', p_type text default 'image/jpeg',
                            p_bytes bytea default null, p_actor text default 'ea001', p_license text default 'ea072')
returns void language sql as $f$
  select erp.add_maintenance_license_copy(pg_temp.u(p_id), pg_temp.u(p_license), pg_temp.u(p_expected), p_type,
                                          coalesce(p_bytes, pg_temp.jpeg()), pg_temp.u(p_actor), now())
$f$;

-- The seeded certificate renewed: a new expiry, against the stamp it read.
create function pg_temp.renew(p_id text, p_expected text default 'ea082') returns void language sql as $f$
  select erp.set_maintenance_license(pg_temp.u(p_id), pg_temp.u('ea072'), pg_temp.u('401'), 'civil_defence',
                                     'Civil defence certificate', 'CD-2', 'Civil Defence', null,
                                     date '2100-06-30', 30, pg_temp.u(p_expected), 'Renewed.', pg_temp.u('ea001'), now())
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

-- ---------------------------------------------------------------------------
-- Adding copies
-- ---------------------------------------------------------------------------

select is((select count(*)::text from erp.maintenance_license_copy), '0', 'a license needs no copy (Q4)');
select is(pg_temp.after($$select string_agg(seq || ' ' || content_type || ' ' || current, ', ' order by seq)
                            from erp.maintenance_license_copies(pg_temp.u('ea001'), pg_temp.u('ea072'))$$,
  $$select pg_temp.add('ea601')$$,
  $$select pg_temp.add('ea602', 'ea082', 'application/pdf', pg_temp.pdf())$$),
  '1 image/jpeg true, 2 application/pdf true', 'the supervisor adds a photo and a PDF, against the stamp read');
select is(pg_temp.after($$select (sha256 = encode(sha256(pg_temp.pdf()), 'hex') and content = pg_temp.pdf())::text
                            from erp.maintenance_license_copy_content(pg_temp.u('ea001'), pg_temp.u('ea602'))$$,
  $$select pg_temp.add('ea602', 'ea082', 'application/pdf', pg_temp.pdf())$$),
  'true', 'a copy is read back whole, with its hash');
select is(pg_temp.refusal($$select pg_temp.add('ea601')$$, $$select pg_temp.add('ea601')$$),
  '23505 maintenance_license_copy_pkey', 'a retry is answered as a retry');
select is(pg_temp.refusal($$select pg_temp.add('ea601', null)$$),
  '23001 maintenance_license_stale', 'a copy states the stamp it read');
select is(pg_temp.refusal($$select pg_temp.add('ea601')$$, $$select pg_temp.add('ea602')$$, $$select pg_temp.add('ea603')$$,
                          $$select pg_temp.add('ea604')$$),
  '23514 maintenance_license_copy_at_most_three', 'CONTROL: at most three copies');

-- ---------------------------------------------------------------------------
-- What a copy is
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.add('ea601', 'ea082', 'image/jpeg', pg_temp.pdf())$$),
  '23514 maintenance_license_copy_is_a_scan', 'CONTROL: a copy is what its bytes say');
select is(pg_temp.refusal($$select pg_temp.add('ea601', 'ea082', 'application/pdf', convert_to('hello', 'UTF8'))$$),
  '23514 maintenance_license_copy_is_a_scan', 'a text file is no PDF');
select is(pg_temp.refusal($$select pg_temp.add('ea601', 'ea082', 'image/gif', '\x474946383961'::bytea)$$),
  '23514 maintenance_license_copy_is_a_scan', 'a GIF is not a scan this keeps');
select is(pg_temp.refusal($$select pg_temp.add('ea601', 'ea082', 'image/jpeg', ''::bytea)$$),
  '23514 maintenance_license_copy_is_small', 'an empty copy is refused');
select is(pg_temp.refusal($$select pg_temp.add('ea601', 'ea082', 'application/pdf',
                                               pg_temp.pdf() || decode(repeat('00', 2097152), 'hex'))$$),
  '23514 maintenance_license_copy_is_small', 'a copy over 2 MiB is refused');

-- ---------------------------------------------------------------------------
-- Who, and which version
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.add('ea601', 'ea082', 'image/jpeg', null, '901')$$),
  '23001 -', 'the cashier adds no copy');
select is(pg_temp.refusal($$select pg_temp.add('ea601', 'ea082', 'image/jpeg', null, '904')$$),
  '23001 -', 'nor does the warehouse manager, who may not set a license');
select is(pg_temp.refusal($$select pg_temp.add('ea601', 'ea082', 'image/jpeg', null, 'ea001', 'ea651')$$),
  'P0002 maintenance_license_exists', 'a license never recorded is missing');
select is(pg_temp.after($$select string_agg(seq || ' ' || current, ', ' order by current desc, seq)
                            from erp.maintenance_license_copies(pg_temp.u('ea001'), pg_temp.u('ea072'))$$,
  $$select pg_temp.add('ea601')$$, $$select pg_temp.add('ea602')$$, $$select pg_temp.add('ea603')$$,
  $$select pg_temp.renew('ea611')$$,
  $$select pg_temp.add('ea604', 'ea611')$$),
  '1 true, 1 false, 2 false, 3 false', 'CONTROL: a renewal is new paper, taking copies of its own; the old stay with the old');
select is(pg_temp.refusal($$select erp.retire_maintenance_license(pg_temp.u('ea612'), pg_temp.u('ea072'), pg_temp.u('ea082'),
                                                                  'Closed.', pg_temp.u('ea001'), now())$$,
                          $$select pg_temp.add('ea601', 'ea612')$$),
  '23001 maintenance_license_retired_is_final', 'a retired license takes no copy');

-- ---------------------------------------------------------------------------
-- Reading
-- ---------------------------------------------------------------------------

select is(pg_temp.after($$select count(*)::text from erp.maintenance_license_copies(pg_temp.u('901'), pg_temp.u('ea072'))$$,
  $$select pg_temp.add('ea601')$$),
  '1', 'whoever reads jobs at the branch reads its license''s copies');
select is(pg_temp.refusal($$select pg_temp.add('ea601')$$,
                          $$select * from erp.maintenance_license_copies(pg_temp.u('907'), pg_temp.u('ea072'))$$),
  '23001 -', 'the accountant reads no copy list');
select is(pg_temp.refusal($$select pg_temp.add('ea601')$$,
                          $$select * from erp.maintenance_license_copy_content(pg_temp.u('907'), pg_temp.u('ea601'))$$),
  '23001 -', 'CONTROL: nor a copy''s bytes');
select is(pg_temp.refusal($$select * from erp.maintenance_license_copy_content(pg_temp.u('ea001'), pg_temp.u('ea699'))$$),
  'P0002 maintenance_license_copy_exists', 'a copy never added is missing');

-- ---------------------------------------------------------------------------
-- Kept for good
-- ---------------------------------------------------------------------------

select is(pg_temp.refusal($$select pg_temp.add('ea601')$$, $$update erp.maintenance_license_copy set seq = 2$$),
  '23001 maintenance_license_copy_is_fixed', 'a copy is never changed, even by the owner');
select is(pg_temp.refusal($$select pg_temp.add('ea601')$$, $$delete from erp.maintenance_license_copy$$),
  '23001 maintenance_license_copy_is_kept', 'nor deleted');
select is(pg_temp.refusal($$truncate erp.maintenance_license_copy$$),
  '23001 maintenance_license_copy_is_kept', 'nor truncated');
select is(pg_temp.refusal($$select pg_temp.add('ea601', 'ea082', 'image/png', '\x89504e470d0a1a0a0000'::bytea)$$),
  'none', 'a PNG is a scan too');

select * from finish();
rollback;
