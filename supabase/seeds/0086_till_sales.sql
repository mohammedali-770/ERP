-- Synthetic till sales (0031). SEC-012: no production data, masked or otherwise.
--
-- Two files imported by the accountant (…0907), every amount stated with 15% VAT, and the
-- mappings of their products:
--
--   …7101  2 December 2026, 'sales-2026-11-30.csv': BR-001 and BR-002 on 30 November, and
--          BR-001 on 1 December. "Old Mall", a name the file gave a branch nobody matched, was
--          LEFT OUT with its 3 rows (S6).
--   …7102  3 December 2026, 'sales-br001-2026-12-01.csv': BR-001 on 1 December again, with a
--          wrap more and a refunded portion of fries. It REPLACES …7101's figures for that day,
--          which are kept (S3).
--
-- Three products, created by …7101: SW-01, the spicy wrap; COLA; and FRIES, never mapped. Their
-- ids are erp.till_product_id()'s, as the route mints them.
--
--   …7301  SW-01 from 1 November: 3 strips and a meal box a wrap.
--   …7302  SW-01 from 1 December: 4 strips and a meal box. IN FORCE from then (S5).
--   …7303  COLA from 1 November: a can.
--   …7304  COLA CLEARED from 1 December: sold from a fountain since.
--
-- What each line comes to without VAT is stated / 1.15, rounded half away from zero: 92,000
-- halalas stated is 80,000.
--
-- A seed states a position rather than replaying a history through the routes, as 0088 does.
-- db-check's till-sales-match-their-imports and till-mappings-match-their-decisions prove the
-- position obeys the logs. Fixed identifiers: imports …71NN, mappings …73NN. EVERY TIMESTAMP
-- IS LITERAL, recorded_at included.

insert into erp.till_sales_import_decision (
  decision_id, kind, brand_id, file_name, amounts_vat_bp, first_day, last_day, row_count, left_out, left_out_row_count,
  note, actor_id, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-000000007101', 'sales_imported', '01936f00-0000-7000-8000-000000000201',
   'sales-2026-11-30.csv', 1500, date '2026-11-30', date '2026-12-01', 8,
   '[{"label": "Old Mall", "rows": 3}]'::jsonb, 3, null, '01936f00-0000-7000-8000-000000000907',
   timestamptz '2026-12-02 08:00:00+00', timestamptz '2026-12-02 08:00:00+00'),
  ('01936f00-0000-7000-8000-000000007102', 'sales_imported', '01936f00-0000-7000-8000-000000000201',
   'sales-br001-2026-12-01.csv', 1500, date '2026-12-01', date '2026-12-01', 3,
   '[]'::jsonb, 0, 'Synthetic: the first file missed a late wrap and a refund.', '01936f00-0000-7000-8000-000000000907',
   timestamptz '2026-12-03 08:00:00+00', timestamptz '2026-12-03 08:00:00+00');

insert into erp.till_product (till_product_id, brand_id, code, name, first_decision_id) values
  (erp.till_product_id('01936f00-0000-7000-8000-000000000201', 'SW-01'), '01936f00-0000-7000-8000-000000000201',
   'SW-01', 'Spicy wrap (synthetic)', '01936f00-0000-7000-8000-000000007101'),
  (erp.till_product_id('01936f00-0000-7000-8000-000000000201', 'COLA'), '01936f00-0000-7000-8000-000000000201',
   'COLA', 'Cola 330 (synthetic)', '01936f00-0000-7000-8000-000000007101'),
  (erp.till_product_id('01936f00-0000-7000-8000-000000000201', 'FRIES'), '01936f00-0000-7000-8000-000000000201',
   'FRIES', 'Fries (synthetic)', '01936f00-0000-7000-8000-000000007101');

insert into erp.till_sales_import_day (decision_id, brand_id, branch_id, sale_day) values
  ('01936f00-0000-7000-8000-000000007101', '01936f00-0000-7000-8000-000000000201', '01936f00-0000-7000-8000-000000000401',
   date '2026-11-30'),
  ('01936f00-0000-7000-8000-000000007101', '01936f00-0000-7000-8000-000000000201', '01936f00-0000-7000-8000-000000000401',
   date '2026-12-01'),
  ('01936f00-0000-7000-8000-000000007101', '01936f00-0000-7000-8000-000000000201', '01936f00-0000-7000-8000-000000000402',
   date '2026-11-30'),
  ('01936f00-0000-7000-8000-000000007102', '01936f00-0000-7000-8000-000000000201', '01936f00-0000-7000-8000-000000000401',
   date '2026-12-01');

-- Numbered as the route numbers them: by branch code, day and product code.
insert into erp.till_sale_line (
  decision_id, line_no, brand_id, branch_id, sale_day, till_product_id, quantity, stated_amount_minor, amount_minor
)
select x.decision_id::uuid, x.line_no, '01936f00-0000-7000-8000-000000000201', x.branch_id::uuid, x.sale_day,
       erp.till_product_id('01936f00-0000-7000-8000-000000000201', x.code), x.quantity, x.stated, x.net
  from (values
    ('01936f00-0000-7000-8000-000000007101', 1, '01936f00-0000-7000-8000-000000000401', date '2026-11-30', 'COLA',  30::numeric, 17250::bigint, 15000::bigint),
    ('01936f00-0000-7000-8000-000000007101', 2, '01936f00-0000-7000-8000-000000000401', date '2026-11-30', 'FRIES', 25,  14375, 12500),
    ('01936f00-0000-7000-8000-000000007101', 3, '01936f00-0000-7000-8000-000000000401', date '2026-11-30', 'SW-01', 40,  92000, 80000),
    ('01936f00-0000-7000-8000-000000007101', 4, '01936f00-0000-7000-8000-000000000401', date '2026-12-01', 'COLA',  20,  11500, 10000),
    ('01936f00-0000-7000-8000-000000007101', 5, '01936f00-0000-7000-8000-000000000401', date '2026-12-01', 'SW-01', 35,  80500, 70000),
    ('01936f00-0000-7000-8000-000000007101', 6, '01936f00-0000-7000-8000-000000000402', date '2026-11-30', 'FRIES', 10,   5750,  5000),
    ('01936f00-0000-7000-8000-000000007101', 7, '01936f00-0000-7000-8000-000000000402', date '2026-11-30', 'SW-01', 20,  46000, 40000),
    ('01936f00-0000-7000-8000-000000007102', 1, '01936f00-0000-7000-8000-000000000401', date '2026-12-01', 'COLA',  20,  11500, 10000),
    ('01936f00-0000-7000-8000-000000007102', 2, '01936f00-0000-7000-8000-000000000401', date '2026-12-01', 'FRIES', -1,   -575,  -500),
    ('01936f00-0000-7000-8000-000000007102', 3, '01936f00-0000-7000-8000-000000000401', date '2026-12-01', 'SW-01', 36,  82800, 72000)
  ) as x(decision_id, line_no, branch_id, sale_day, code, quantity, stated, net);

insert into erp.till_sales_day (branch_id, sale_day, as_of_decision_id, updated_at) values
  ('01936f00-0000-7000-8000-000000000401', date '2026-11-30', '01936f00-0000-7000-8000-000000007101',
   timestamptz '2026-12-02 08:00:00+00'),
  ('01936f00-0000-7000-8000-000000000401', date '2026-12-01', '01936f00-0000-7000-8000-000000007102',
   timestamptz '2026-12-03 08:00:00+00'),
  ('01936f00-0000-7000-8000-000000000402', date '2026-11-30', '01936f00-0000-7000-8000-000000007101',
   timestamptz '2026-12-02 08:00:00+00');

insert into erp.till_mapping_decision (
  decision_id, kind, till_product_id, effective_from, line_count, reason, actor_id, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-000000007301', 'mapping_set',
   erp.till_product_id('01936f00-0000-7000-8000-000000000201', 'SW-01'), date '2026-11-01', 2,
   'Synthetic: the wrap as the branches make it.', '01936f00-0000-7000-8000-000000000907',
   timestamptz '2026-12-02 09:00:00+00', timestamptz '2026-12-02 09:00:00+00'),
  ('01936f00-0000-7000-8000-000000007302', 'mapping_set',
   erp.till_product_id('01936f00-0000-7000-8000-000000000201', 'SW-01'), date '2026-12-01', 2,
   'Synthetic: a fourth strip from December.', '01936f00-0000-7000-8000-000000000907',
   timestamptz '2026-12-02 09:05:00+00', timestamptz '2026-12-02 09:05:00+00'),
  ('01936f00-0000-7000-8000-000000007303', 'mapping_set',
   erp.till_product_id('01936f00-0000-7000-8000-000000000201', 'COLA'), date '2026-11-01', 1,
   'Synthetic: a can a sale.', '01936f00-0000-7000-8000-000000000907',
   timestamptz '2026-12-02 09:10:00+00', timestamptz '2026-12-02 09:10:00+00'),
  ('01936f00-0000-7000-8000-000000007304', 'mapping_cleared',
   erp.till_product_id('01936f00-0000-7000-8000-000000000201', 'COLA'), date '2026-12-01', 0,
   'Synthetic: sold from a fountain since December.', '01936f00-0000-7000-8000-000000000907',
   timestamptz '2026-12-02 09:15:00+00', timestamptz '2026-12-02 09:15:00+00');

insert into erp.till_mapping_line (decision_id, line_no, item_unit_id, item_id, unit_key, factor, quantity, base_quantity) values
  ('01936f00-0000-7000-8000-000000007301', 1, '01936f00-0000-7000-8000-000000004205', '01936f00-0000-7000-8000-000000004102',
   'piece', 1, 3, 3),
  ('01936f00-0000-7000-8000-000000007301', 2, '01936f00-0000-7000-8000-000000004211', '01936f00-0000-7000-8000-000000004104',
   'piece', 1, 1, 1),
  ('01936f00-0000-7000-8000-000000007302', 1, '01936f00-0000-7000-8000-000000004205', '01936f00-0000-7000-8000-000000004102',
   'piece', 1, 4, 4),
  ('01936f00-0000-7000-8000-000000007302', 2, '01936f00-0000-7000-8000-000000004211', '01936f00-0000-7000-8000-000000004104',
   'piece', 1, 1, 1),
  ('01936f00-0000-7000-8000-000000007303', 1, '01936f00-0000-7000-8000-000000004208', '01936f00-0000-7000-8000-000000004103',
   'can', 1, 1, 1);
