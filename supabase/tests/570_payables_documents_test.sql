-- pgTAP · payables documents: an invoice's scanned copy and a payment's proof, photo or PDF,
-- up to three each, kept for good
--
-- 0057 is the owner's answer of 2026-12-17 (card): a supplier invoice keeps its scanned copy, and
-- a payment marked paid keeps its proof (ADR-0066's documents addendum). Cases marked CONTROL are
-- why the suite exists.
--
-- ORDER MATTERS, as in 520: every stateful case runs inside pg_temp.after() or
-- pg_temp.refusal(), which roll back whatever they did, and the suite rolls back at the end.
--
-- The seed, as in 520: pg_temp.invoice() receives ten cartons against …5903 and bills them,
-- matched: INV-001 (…e5791), 460000 halalas.
--
-- Who: the accountant (…0907) records, raises and marks paid; the CFO (…0950) approves and holds
-- no write; the warehouse manager (…0904) holds no finance.
--
-- Fixture ids are …0e57NN, a range no seed row and no other suite uses.

begin;
select plan(26);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function pg_temp.u(p text) returns uuid language sql immutable as $f$
  select case when p is null then null else ('01936f00-0000-7000-8000-' || lpad(p, 12, '0'))::uuid end
$f$;

create function pg_temp.today(p_days integer default 0) returns date language sql stable as $f$
  select (now() at time zone 'Asia/Riyadh')::date + p_days
$f$;

create function pg_temp.jpeg() returns bytea language sql immutable as $f$
  select '\xffd8ffe000104a464946000101'::bytea
$f$;

create function pg_temp.pdf() returns bytea language sql immutable as $f$
  select convert_to(E'%PDF-1.7\n%scan\n', 'UTF8')
$f$;

create function pg_temp.invoice() returns text language sql immutable as $f$
  select $s$select erp.receive_purchase_order(pg_temp.u('e5701'), pg_temp.u('403'), pg_temp.u('5903'), null,
                                             '[{"line_no": 1, "quantity": "10"}]'::jsonb, null, pg_temp.u('904'), now());
           select erp.record_supplier_invoice(pg_temp.u('e5702'), pg_temp.u('e5791'), pg_temp.u('5903'), 'INV-001',
                                              pg_temp.today(), null, 60000, 460000,
                                              jsonb_build_array(jsonb_build_object('line_no', 1, 'quantity', '10',
                                                                                   'price_minor', 40000)),
                                              'testing', pg_temp.u('907'), now())$s$
$f$;

create function pg_temp.copy(p_id text, p_actor text default '907', p_type text default 'image/jpeg',
                             p_bytes bytea default null, p_invoice text default 'e5791')
returns void language sql as $f$
  select erp.add_supplier_invoice_copy(pg_temp.u(p_id), pg_temp.u(p_invoice), p_type,
                                       coalesce(p_bytes, pg_temp.jpeg()), pg_temp.u(p_actor), now())
$f$;

-- A request for 300000 of INV-001, approved by the CFO and marked paid by …e5713.
create function pg_temp.paid_request() returns text language sql immutable as $f$
  select $s$select erp.raise_payment_request(pg_temp.u('e5711'), pg_temp.u('e5761'), pg_temp.u('e5791'), 300000, null,
                                            'testing', pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u('907'), now());
           select erp.decide_payment_request(pg_temp.u('e5712'), pg_temp.u('e5761'), 'request_approved', true,
                                             'testing', pg_temp.u('950'), now());
           select erp.mark_payment_request_paid(pg_temp.u('e5713'), pg_temp.u('e5761'), pg_temp.today(), 'bank_transfer',
                                                'TRX-1', 'paid by hand', pg_temp.u('907'), now())$s$
$f$;

create function pg_temp.proof(p_id text, p_expected text default 'e5713', p_actor text default '907',
                              p_type text default 'application/pdf', p_bytes bytea default null)
returns void language sql as $f$
  select erp.add_payment_proof(pg_temp.u(p_id), pg_temp.u('e5761'), pg_temp.u(p_expected), p_type,
                               coalesce(p_bytes, pg_temp.pdf()), pg_temp.u(p_actor), now())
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

-- ---------------------------------------------------------------------------
-- An invoice's scanned copy (D1, D3)
-- ---------------------------------------------------------------------------

select is(
  pg_temp.after($$select string_agg(seq || ' ' || content_type || ' ' || byte_size || ' ' || (added_by = pg_temp.u('907')), ', ' order by seq)
                    from erp.supplier_invoice_copies(pg_temp.u('907'), pg_temp.u('e5791'))$$,
                pg_temp.invoice(), $$select pg_temp.copy('e5721')$$,
                $$select pg_temp.copy('e5722', '907', 'application/pdf', pg_temp.pdf())$$),
  '1 image/jpeg 13 true, 2 application/pdf 15 true',
  'the accountant adds a photo and a PDF of an invoice; each is numbered and read without its bytes'
);

select is(
  pg_temp.after($$select (content = pg_temp.jpeg())::text || ' ' || (sha256 = encode(sha256(pg_temp.jpeg()), 'hex'))
                    from erp.supplier_invoice_copy_content(pg_temp.u('907'), pg_temp.u('e5721'))$$,
                pg_temp.invoice(), $$select pg_temp.copy('e5721')$$),
  'true true',
  'a copy''s bytes are read only when asked for, with their SHA-256'
);

select is(
  pg_temp.after($$select count(*)::text from erp.supplier_invoice_copies(pg_temp.u('950'), pg_temp.u('e5791'))$$,
                pg_temp.invoice(), $$select pg_temp.copy('e5721')$$),
  '1',
  'the CFO reads the copies of what they approve'
);

select is(
  pg_temp.refusal(pg_temp.invoice(), $$select pg_temp.copy('e5721', '950')$$),
  '23001 -',
  'CONTROL: the CFO, holding no write, adds no copy'
);

select is(
  pg_temp.refusal(pg_temp.invoice(), $$select pg_temp.copy('e5721', '904')$$),
  '23001 -',
  'the warehouse manager adds no copy'
);

select is(
  pg_temp.refusal(pg_temp.invoice(), $$select erp.supplier_invoice_copies(pg_temp.u('904'), pg_temp.u('e5791'))$$),
  '23001 -',
  'the warehouse manager reads none'
);

select is(
  pg_temp.refusal($$select pg_temp.copy('e5721')$$),
  'P0002 supplier_invoice_exists',
  'an invoice that is not there takes no copy'
);

select is(
  pg_temp.refusal(pg_temp.invoice(), $$select pg_temp.copy('e5721')$$, $$select pg_temp.copy('e5722')$$,
                  $$select pg_temp.copy('e5723')$$, $$select pg_temp.copy('e5724')$$),
  '23514 supplier_invoice_copy_at_most_three',
  'CONTROL: a fourth copy is refused'
);

select is(
  pg_temp.refusal(pg_temp.invoice(), $$select pg_temp.copy('e5721', '907', 'image/png')$$),
  '23514 supplier_invoice_copy_is_a_scan',
  'CONTROL: a JPEG sent as a PNG is refused: a copy is what its bytes say'
);

select is(
  pg_temp.refusal(pg_temp.invoice(), $$select pg_temp.copy('e5721', '907', 'text/html', convert_to('<html>', 'UTF8'))$$),
  '23514 supplier_invoice_copy_is_a_scan',
  'a page is no scan'
);

select is(
  pg_temp.refusal(pg_temp.invoice(),
                  $$select pg_temp.copy('e5721', '907', 'application/pdf', convert_to('%PDF-', 'UTF8') || decode(repeat('00', 2097152), 'hex'))$$),
  '23514 supplier_invoice_copy_is_small',
  'a copy past 2 MiB is refused'
);

select is(
  pg_temp.refusal(pg_temp.invoice(),
                  $$select erp.decide_supplier_invoice(pg_temp.u('e5703'), pg_temp.u('e5791'), 'invoice_voided', 'testing', pg_temp.u('907'), now())$$,
                  $$select pg_temp.copy('e5721')$$),
  '23001 supplier_invoice_copy_invoice_stands',
  'a voided invoice takes no copy'
);

select is(
  pg_temp.refusal(pg_temp.invoice(), $$select pg_temp.copy('e5721')$$, $$select pg_temp.copy('e5721')$$),
  '23505 supplier_invoice_copy_pkey',
  'a retry is answered on supplier_invoice_copy_pkey'
);

select is(
  pg_temp.refusal($$select erp.supplier_invoice_copy_content(pg_temp.u('907'), pg_temp.u('e5799'))$$),
  'P0002 supplier_invoice_copy_exists',
  'a copy that is not there is missing'
);

-- ---------------------------------------------------------------------------
-- A payment's proof (D2, D3)
-- ---------------------------------------------------------------------------

select is(
  pg_temp.after($$select string_agg(seq || ' ' || content_type || ' ' || current || ' ' || (paid_decision_id = pg_temp.u('e5713')), ', ' order by seq)
                    from erp.payment_proofs(pg_temp.u('950'), pg_temp.u('e5761'))$$,
                pg_temp.invoice(), pg_temp.paid_request(), $$select pg_temp.proof('e5731')$$,
                $$select pg_temp.proof('e5732', 'e5713', '907', 'image/jpeg', pg_temp.jpeg())$$),
  '1 application/pdf true true, 2 image/jpeg true true',
  'the accountant adds the proof of a payment marked paid, against its stamp; the CFO reads it'
);

select is(
  pg_temp.after($$select (content = pg_temp.pdf())::text from erp.payment_proof_content(pg_temp.u('907'), pg_temp.u('e5731'))$$,
                pg_temp.invoice(), pg_temp.paid_request(), $$select pg_temp.proof('e5731')$$),
  'true',
  'a proof''s bytes are read only when asked for'
);

select is(
  pg_temp.refusal(pg_temp.invoice(),
                  $$select erp.raise_payment_request(pg_temp.u('e5711'), pg_temp.u('e5761'), pg_temp.u('e5791'), 300000, null,
                                                     'testing', pg_temp.u('c5621'), pg_temp.u('c5641'), pg_temp.u('907'), now())$$,
                  $$select pg_temp.proof('e5731', 'e5711')$$),
  '23001 payment_proof_request_is_paid',
  'CONTROL: a request not yet paid takes no proof'
);

select is(
  pg_temp.refusal(pg_temp.invoice(), pg_temp.paid_request(), $$select pg_temp.proof('e5731', 'e5712')$$),
  '23001 payment_proof_stale',
  'CONTROL: a proof stated against an older stamp is refused'
);

select is(
  pg_temp.refusal(pg_temp.invoice(), pg_temp.paid_request(), $$select pg_temp.proof('e5731', 'e5713', '950')$$),
  '23001 -',
  'the CFO, holding no write, adds no proof'
);

select is(
  pg_temp.refusal(pg_temp.invoice(), pg_temp.paid_request(), $$select pg_temp.proof('e5731')$$,
                  $$select pg_temp.proof('e5732')$$, $$select pg_temp.proof('e5733')$$, $$select pg_temp.proof('e5734')$$),
  '23514 payment_proof_at_most_three',
  'a fourth proof of one payment is refused'
);

select is(
  pg_temp.refusal(pg_temp.invoice(), pg_temp.paid_request(), $$select pg_temp.proof('e5731', 'e5713', '907', 'image/webp')$$),
  '23514 payment_proof_is_a_scan',
  'a PDF sent as a WebP is refused'
);

select is(
  pg_temp.refusal(pg_temp.invoice(), pg_temp.paid_request(), $$select pg_temp.proof('e5731')$$, $$select pg_temp.proof('e5731')$$),
  '23505 payment_proof_pkey',
  'a retry is answered on payment_proof_pkey'
);

-- A payment taken back and marked paid again is a new payment: it takes proofs of its own, and
-- the old one's stay, no longer current.
select is(
  pg_temp.after($$select string_agg(seq || ' ' || current, ', ' order by current desc, seq)
                    from erp.payment_proofs(pg_temp.u('907'), pg_temp.u('e5761'))$$,
                pg_temp.invoice(), pg_temp.paid_request(),
                $$select pg_temp.proof('e5731')$$, $$select pg_temp.proof('e5732')$$, $$select pg_temp.proof('e5733')$$,
                $$select erp.request_payment_change(pg_temp.u('e5714'), pg_temp.u('e5781'), 'payment_reversal', null, null, null,
                                                    pg_temp.u('e5761'), 'testing', pg_temp.u('907'), now())$$,
                $$select erp.decide_payment_change(pg_temp.u('e5715'), pg_temp.u('e5781'), 'change_approved', 'testing', pg_temp.u('950'), now())$$,
                $$select erp.mark_payment_request_paid(pg_temp.u('e5716'), pg_temp.u('e5761'), pg_temp.today(), 'cheque',
                                                       'CHQ-9', 'paid again', pg_temp.u('907'), now())$$,
                $$select pg_temp.proof('e5734', 'e5716')$$),
  '1 true, 1 false, 2 false, 3 false',
  'a payment marked paid again takes its own proofs; the old payment''s stay, not current'
);

-- ---------------------------------------------------------------------------
-- Kept for good (D4)
-- ---------------------------------------------------------------------------

select is(
  pg_temp.refusal(pg_temp.invoice(), $$select pg_temp.copy('e5721')$$,
                  $$update erp.supplier_invoice_copy set content_type = 'application/pdf' where copy_id = pg_temp.u('e5721')$$),
  '23001 payables_document_is_fixed',
  'CONTROL: a copy is never changed, by the owner either'
);

select is(
  pg_temp.refusal(pg_temp.invoice(), $$select pg_temp.copy('e5721')$$,
                  $$delete from erp.supplier_invoice_copy where copy_id = pg_temp.u('e5721')$$),
  '23001 payables_document_is_kept',
  'CONTROL: a copy is never deleted'
);

select is(
  pg_temp.refusal(pg_temp.invoice(), pg_temp.paid_request(), $$select pg_temp.proof('e5731')$$,
                  $$delete from erp.payment_proof where copy_id = pg_temp.u('e5731')$$),
  '23001 payables_document_is_kept',
  'a proof is never deleted'
);

select * from finish();
rollback;
