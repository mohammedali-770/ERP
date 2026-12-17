-- pgTAP · barcodes on items, and finding an item by what is scanned (0300, ADR-0300)
--
-- Who: the seeded administrator …0900, and the accountant …0907, who keeps no item list.
-- What: the frying oil (…4110), the rice (…4111), the old frying oil (…4109, retired), and the
-- second brand's meal box (…4112). Where: organisation-wide, and WH-001 (…0401), brand one.

begin;
select plan(22);

-- Who may ------------------------------------------------------------------------------------

select ok(has_function_privilege('erp_app', 'erp.set_item_barcode(uuid,uuid,text,uuid,text,uuid,timestamptz)', 'EXECUTE')
          and has_function_privilege('erp_app', 'erp.clear_item_barcode(uuid,uuid,uuid,text,uuid,timestamptz)', 'EXECUTE')
          and has_function_privilege('erp_app', 'erp.item_barcode_history(uuid,uuid,uuid)', 'EXECUTE')
          and has_function_privilege('erp_app', 'erp.find_item_by_scan(uuid,uuid,text)', 'EXECUTE'),
  'the runtime calls the four routes');
select ok(not has_table_privilege('erp_app', 'erp.item_barcode', 'SELECT')
          and not has_table_privilege('erp_app', 'erp.item_barcode_decision', 'INSERT'),
  'and touches neither table');
select throws_ok($$select erp.set_item_barcode(gen_random_uuid(), '01936f00-0000-7000-8000-000000004110', '6281000000017',
                   null, 'carton', '01936f00-0000-7000-8000-000000000907', now())$$, '23001', null,
  'the accountant may not set a barcode');

-- Setting (B1) -------------------------------------------------------------------------------

select lives_ok($$select erp.set_item_barcode('00000000-0000-0000-0000-00000f300001', '01936f00-0000-7000-8000-000000004110',
                  '  6281000000017 ', null, 'On the supplier''s carton.', '01936f00-0000-7000-8000-000000000900', now())$$,
  'the administrator gives the frying oil a barcode, stating it never had one');
select is((select barcode::text from erp.item_barcode where item_id = '01936f00-0000-7000-8000-000000004110'), '6281000000017',
  'kept trimmed');
select throws_ok($$select erp.set_item_barcode('00000000-0000-0000-0000-00000f300001', '01936f00-0000-7000-8000-000000004110',
                   '6281000000017', null, 'again', '01936f00-0000-7000-8000-000000000900', now())$$, '23505', null,
  'the same decision again is answered as a retry');
select throws_like($$select erp.set_item_barcode(gen_random_uuid(), '01936f00-0000-7000-8000-000000004110',
                     '6281000000024', null, 'late form', '01936f00-0000-7000-8000-000000000900', now())$$,
  '%has changed since it was read%', 'CONTROL: a form that read no barcode, after one was set, is stale');
select throws_like($$select erp.set_item_barcode(gen_random_uuid(), '01936f00-0000-7000-8000-000000004110',
                     '6281000000017', '00000000-0000-0000-0000-00000f300001', 'same', '01936f00-0000-7000-8000-000000000900', now())$$,
  '%is already%', 'a barcode is not set twice');
select throws_ok($$select erp.set_item_barcode(gen_random_uuid(), '01936f00-0000-7000-8000-000000004111',
                   'AB 12', null, 'x', '01936f00-0000-7000-8000-000000000900', now())$$, '23514', null,
  'a barcode has no spaces');
select throws_ok($$select erp.set_item_barcode(gen_random_uuid(), '01936f00-0000-7000-8000-000000004111',
                   'AB', null, 'x', '01936f00-0000-7000-8000-000000000900', now())$$, '23514', null,
  'and at least three characters');
select throws_ok($$select erp.set_item_barcode(gen_random_uuid(), '01936f00-0000-7000-8000-000000004109',
                   '6281000000031', null, 'x', '01936f00-0000-7000-8000-000000000900', now())$$, '23001', null,
  'a retired item takes no new barcode');

-- One item each (B2) -------------------------------------------------------------------------

select throws_like($$select erp.set_item_barcode(gen_random_uuid(), '01936f00-0000-7000-8000-000000004111',
                     '6281000000017', null, 'x', '01936f00-0000-7000-8000-000000000900', now())$$,
  '%RM-FRYING-OIL already has the barcode%', 'no two items share one barcode');
select throws_like($$select erp.set_item_barcode(gen_random_uuid(), '01936f00-0000-7000-8000-000000004111',
                     'rm-chk-breast', null, 'x', '01936f00-0000-7000-8000-000000000900', now())$$,
  '%is the code of another item%', 'nor is one another item''s code, in any case');

-- Scanning (B3) ------------------------------------------------------------------------------

select is((select matched_by || ' ' || item_id from erp.find_item_by_scan('01936f00-0000-7000-8000-000000000900',
            '01936f00-0000-7000-8000-000000000401', '6281000000017')),
  'barcode 01936f00-0000-7000-8000-000000004110', 'a barcode finds its item');
select is((select matched_by || ' ' || item_id from erp.find_item_by_scan('01936f00-0000-7000-8000-000000000900',
            '01936f00-0000-7000-8000-000000000401', ' rm-rice ')),
  'item_code 01936f00-0000-7000-8000-000000004111', 'an item code finds its item, in any case');
select is((select matched_by || ' ' || item_id from erp.find_item_by_scan('01936f00-0000-7000-8000-000000000900',
            '01936f00-0000-7000-8000-000000000401', 'RM-CHK-BREAST-260926-1')),
  'lot_code 01936f00-0000-7000-8000-000000004101', 'a batch label''s lot code finds its item');
select throws_ok($$select * from erp.find_item_by_scan('01936f00-0000-7000-8000-000000000900',
                   '01936f00-0000-7000-8000-000000000401', 'B2-PKG-MEAL-BOX-M')$$, 'P0002', null,
  'another brand''s item is not found at a facility of this brand');
select is((select item_id from erp.find_item_by_scan('01936f00-0000-7000-8000-000000000900', null, 'B2-PKG-MEAL-BOX-M')),
  '01936f00-0000-7000-8000-000000004112'::uuid, 'and is organisation-wide');
select throws_ok($$select * from erp.find_item_by_scan('01936f00-0000-7000-8000-000000000900', null, '0000000000000')$$,
  'P0002', null, 'nothing found is said by name');

-- Clearing -----------------------------------------------------------------------------------

select lives_ok($$select erp.clear_item_barcode(gen_random_uuid(), '01936f00-0000-7000-8000-000000004110',
                  '00000000-0000-0000-0000-00000f300001', 'Supplier changed.', '01936f00-0000-7000-8000-000000000900', now())$$,
  'the barcode is cleared against the decision that set it');
select lives_ok($$select erp.set_item_barcode(gen_random_uuid(), '01936f00-0000-7000-8000-000000004111',
                  '6281000000017', null, 'Now the rice''s.', '01936f00-0000-7000-8000-000000000900', now())$$,
  'and is free for another item');
select is((select count(*)::int from erp.item_barcode_history('01936f00-0000-7000-8000-000000000900', null,
            '01936f00-0000-7000-8000-000000004110')), 2, 'the frying oil''s history keeps both decisions');

select * from finish();
rollback;
