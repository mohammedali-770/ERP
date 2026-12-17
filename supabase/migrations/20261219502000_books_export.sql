-- 0320 · The books, step 7 — every line of a period, for the auditor
--
-- Requirements: FIN-001 · FIN-004 · CAP-P02 · PRG-014
-- ADR-0321 (proposed) · ADR-0313 · ADR-0314 · ADR-0317 · the Spicy Meal merge plan, Phase F5
--
-- The Spicy Meal ERP's "export all lines": every line the books hold for a period, in one file,
-- for the auditor or another accounting program, each line naming its entry, what it books and
-- the record it came from. It reads the books as every read does (erp.book_books() first) and
-- changes nothing.
--
--   erp.gl_export_lines(actor, from, to)   read on finance.ledger; a period of two calendar days,
--                                          the second the day after the last, 1 to 366 days
--                                          (0314's assert_gl_period), never defaulted.
--
-- A line carries its entry (its number in the books' order, its day, its kind, the record it came
-- from and what it books), its account (code, names, type), its amount in whole halalas (debit
-- more than nothing, credit less), and where it falls: its facility, branch, supplier and cost
-- centre by code. A journal names its number, a fixed asset its code.

create or replace function erp.gl_export_lines(p_actor_id uuid, p_from date, p_to date)
returns table (
  entry_seq bigint, entry_id uuid, entry_date date, source_kind text, source_id uuid, about text, reverses_kind text,
  reference text, line_no integer, account_code text, account_en text, account_ar text, account_type text,
  amount_minor bigint, facility_code text, branch_code text, supplier_code text, cost_centre_code text
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
#variable_conflict use_column
begin
  perform erp.assert_permitted(p_actor_id, 'finance.ledger', 'read', null);
  perform erp.assert_gl_period(p_from, p_to);
  perform erp.book_books();
  return query
  select e.seq, e.entry_id, e.entry_date, e.source_kind, e.source_id, e.about, e.reverses_kind,
         case
           when e.source_kind = 'journal' then (select j.number from erp.gl_journal j where j.journal_id = e.source_id)
           when e.source_kind in ('fixed_asset', 'fixed_asset_disposed', 'fixed_asset_cancelled')
             then (select x.code from erp.fixed_asset x where x.fixed_asset_id = e.source_id)
           when e.source_kind = 'fixed_asset_depreciation'
             then (select x.code from erp.fixed_asset x where x.fixed_asset_id::text = e.about)
         end,
         l.line_no, a.code, a.name_en, a.name_ar, a.account_type, l.amount_minor,
         f.code, b.code, s.code, c.code
    from erp.gl_line_ledger l
    join erp.gl_entry_ledger e on e.entry_id = l.entry_id
    join erp.gl_account a on a.gl_account_id = l.gl_account_id
    left join erp.facility f on f.facility_id = l.facility_id
    left join erp.facility b on b.facility_id = l.branch_id
    left join erp.supplier s on s.supplier_id = l.supplier_id
    left join erp.cost_centre c on c.cost_centre_id = l.cost_centre_id
   where e.entry_date >= p_from and e.entry_date < p_to
   order by e.entry_date, e.seq, l.line_no;
end;
$$;

comment on function erp.gl_export_lines(uuid, date, date) is
  'Every line of the books in a period, for the auditor (ADR-0321). Read on finance.ledger; changes nothing.';

revoke execute on all functions in schema erp from public;

grant execute on function erp.gl_export_lines(uuid, date, date) to erp_app;
