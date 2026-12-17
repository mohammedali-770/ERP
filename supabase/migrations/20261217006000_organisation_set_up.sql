-- 0170 · Organisation set-up — a real database gets its company, legal entity, brand and
--        operating unit
--
-- Requirements: IAM-003 · SEC-012 · CAP-P02
-- ADR-0130 (accepted 2026-12-17) · ADR-0012 · invariant I-8
--
-- Until now only the synthetic seed created an organisation (0010_organisation.sql). A database
-- built from the migrations alone held no company, so it could hold no facility, item or
-- person. The owner chose on 2026-12-17 to run the first release on the staging project,
-- reset once with no seed (ADR-0130 §1, answers 2 and 3), and to start with one brand, Spicy
-- Meal (answer 5). This is how that database gets its organisation.
--
-- ONCE, AND BY THE OWNER ALONE. erp.set_up_organisation() is granted to nobody: PUBLIC's
-- default EXECUTE is revoked below, and erp_app, erp_edge and erp_read are never granted it,
-- so only the owner reaches it, from psql, as erp.bootstrap_administrator() is reached. That
-- keeps the real names and the tax number out of this public repository: they are typed at
-- the owner's prompt, not written here. It refuses wherever a company already exists, the
-- seeded database included, under an advisory lock so two sessions cannot both pass.
--
-- What it makes is the chain every facility hangs from: one company, one legal entity of it,
-- one brand of that, one operating unit of the brand. Facilities are then created through
-- 0019's route, by the administrator, as any facility is. A second brand, or a second unit,
-- is a later change of its own; none is needed by release 1.
--
-- These four tables carry no decision log (0003): they were reference data the seed wrote, and
-- they stay so. The rows are made once, by the owner in a session of their own, and no route
-- changes them; created_at says when.

create or replace function erp.set_up_organisation(
  p_company_code         text,
  p_company_name_en      text,
  p_company_name_ar      text,
  p_legal_entity_code    text,
  p_legal_entity_name_en text,
  p_legal_entity_name_ar text,
  p_tax_number           text,
  p_brand_code           text,
  p_brand_name_en        text,
  p_brand_name_ar        text,
  p_unit_code            text,
  p_unit_name_en         text,
  p_unit_name_ar         text
)
returns table (company_id uuid, legal_entity_id uuid, brand_id uuid, operating_unit_id uuid)
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  v_company uuid := gen_random_uuid();
  v_entity  uuid := gen_random_uuid();
  v_brand   uuid := gen_random_uuid();
  v_unit    uuid := gen_random_uuid();
  v_code    text;
  v_name    text;
begin
  perform pg_advisory_xact_lock(hashtext('erp.set_up_organisation'));

  if exists (select 1 from erp.company) then
    raise exception 'an organisation is already set up; erp.set_up_organisation() runs once, on a database built with no seed (ADR-0130)'
      using errcode = 'restrict_violation';
  end if;

  foreach v_code in array array[p_company_code, p_legal_entity_code, p_brand_code, p_unit_code] loop
    if v_code is null or v_code !~ '^[A-Z][A-Z0-9-]{0,19}$' then
      raise exception 'a code is 1 to 20 capital letters, digits or hyphens, starting with a letter; % is not one', coalesce(quote_literal(v_code), 'null')
        using errcode = 'check_violation';
    end if;
  end loop;

  foreach v_name in array array[p_company_name_en, p_company_name_ar, p_legal_entity_name_en,
                                p_legal_entity_name_ar, p_brand_name_en, p_brand_name_ar,
                                p_unit_name_en, p_unit_name_ar] loop
    if v_name is null or btrim(v_name) = '' or length(v_name) > 200 or v_name <> btrim(v_name) then
      raise exception 'every name is stated in English and Arabic, 1 to 200 characters, with no space at either end'
        using errcode = 'check_violation';
    end if;
  end loop;

  -- A Saudi VAT registration number: fifteen digits, beginning and ending with 3. Null where the
  -- entity has none yet.
  if p_tax_number is not null and p_tax_number !~ '^3[0-9]{13}3$' then
    raise exception 'a tax number is fifteen digits beginning and ending with 3, or null'
      using errcode = 'check_violation';
  end if;

  insert into erp.company (company_id, code, name_en, name_ar)
  values (v_company, p_company_code, p_company_name_en, p_company_name_ar);

  insert into erp.legal_entity (legal_entity_id, company_id, code, name_en, name_ar, tax_number)
  values (v_entity, v_company, p_legal_entity_code, p_legal_entity_name_en, p_legal_entity_name_ar, p_tax_number);

  insert into erp.brand (brand_id, legal_entity_id, code, name_en, name_ar)
  values (v_brand, v_entity, p_brand_code, p_brand_name_en, p_brand_name_ar);

  insert into erp.operating_unit (operating_unit_id, brand_id, code, name_en, name_ar)
  values (v_unit, v_brand, p_unit_code, p_unit_name_en, p_unit_name_ar);

  return query select v_company, v_entity, v_brand, v_unit;
end;
$$;

comment on function erp.set_up_organisation(text, text, text, text, text, text, text, text, text, text, text, text, text) is
  'Once, by the owner, on a database built with no seed: the company, legal entity, brand and operating unit (ADR-0130). Granted to nobody.';

revoke all on function erp.set_up_organisation(text, text, text, text, text, text, text, text, text, text, text, text, text) from public;
