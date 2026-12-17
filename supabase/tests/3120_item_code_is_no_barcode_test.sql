-- pgTAP · a new item's code is never another item's barcode (0312, ADR-0300's addendum)
--
-- Who: the seeded administrator …0900. What: an item no other suite gives a barcode (…4105), given
-- one here, and
-- two new packaging items of brand one (…0201).

begin;
select plan(4);

select lives_ok($$select erp.set_item_barcode('00000000-0000-0000-0000-00000f312001', '01936f00-0000-7000-8000-000000004105',
                  'zz-t312-a', null, 'On the carton.', '01936f00-0000-7000-8000-000000000900', now())$$,
  'an item is given the barcode zz-t312-a');

select throws_like($$select erp.create_item('00000000-0000-0000-0000-00000f312002', '00000000-0000-0000-0000-00000f312003',
                   '00000000-0000-0000-0000-00000f312004', '00000000-0000-0000-0000-00000f312005',
                   '01936f00-0000-7000-8000-000000000201', 'ZZ-T312-A', 'packaging', 'piece',
                   'Check ZZ-T312-A (synthetic)', 'فحص ZZ-T312-A (تجريبي)', null, null, null, 'testing',
                   '01936f00-0000-7000-8000-000000000900', now())$$,
  '%is the barcode of%', 'an item is not created with a code that is another item''s barcode, in any case');
select is((select count(*)::int from erp.item where code = 'ZZ-T312-A'), 0, 'and nothing was made');

select lives_ok($$select erp.create_item('00000000-0000-0000-0000-00000f312006', '00000000-0000-0000-0000-00000f312007',
                  '00000000-0000-0000-0000-00000f312008', '00000000-0000-0000-0000-00000f312009',
                  '01936f00-0000-7000-8000-000000000201', 'ZZ-T312-B', 'packaging', 'piece',
                  'Check ZZ-T312-B (synthetic)', 'فحص ZZ-T312-B (تجريبي)', null, null, null, 'testing',
                  '01936f00-0000-7000-8000-000000000900', now())$$,
  'CONTROL: a code no barcode holds is created as before');

select * from finish();
rollback;
