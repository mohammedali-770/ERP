-- Synthetic organisation. SEC-012: no production data, masked or otherwise.
--
-- Identifiers are fixed UUIDv7-shaped constants, not generated, so `db reset`
-- produces an identical database every time (LAB-005) and a test can assert a
-- specific row rather than "some row".

insert into erp.company (company_id, code, name_en, name_ar) values
  ('01936f00-0000-7000-8000-000000000001', 'FT', 'First Taste (synthetic)', 'الطعم الأول (بيانات تجريبية)');

insert into erp.legal_entity (legal_entity_id, company_id, code, name_en, name_ar, tax_number) values
  ('01936f00-0000-7000-8000-000000000101', '01936f00-0000-7000-8000-000000000001',
   'FT-LE1', 'First Taste Trading (synthetic)', 'شركة الطعم الأول التجارية (بيانات تجريبية)', '300000000000003');

-- Two brands, because a single-brand seed hides every cross-brand bug, as a
-- single-branch seed hides cross-branch ones. The second owns no facility: it exists so
-- brand-private reads (ADR-0012) have something to keep private (0012).
insert into erp.brand (brand_id, legal_entity_id, code, name_en, name_ar) values
  ('01936f00-0000-7000-8000-000000000201', '01936f00-0000-7000-8000-000000000101',
   'SPICY', 'Spicy Meal (synthetic)', 'سبايسي ميل (بيانات تجريبية)'),
  ('01936f00-0000-7000-8000-000000000202', '01936f00-0000-7000-8000-000000000101',
   'SECOND', 'Second Brand (synthetic)', 'العلامة الثانية (بيانات تجريبية)');

insert into erp.operating_unit (operating_unit_id, brand_id, code, name_en, name_ar) values
  ('01936f00-0000-7000-8000-000000000301', '01936f00-0000-7000-8000-000000000201',
   'OU-CENTRAL', 'Central Region (synthetic)', 'المنطقة الوسطى (بيانات تجريبية)');

-- Two branches, because a single-branch seed hides every cross-branch bug.
--
-- Each is recorded in 0019's log first, by nobody (facility_recorded: the seed states a
-- position, as 0003's reference data did), and stamped with that record. BR-001 has an
-- area — a synthetic point in Riyadh and the warehouse's default 150 m — so its workers
-- could order; BR-002 has none, the case whose workers are told to ask for one.
insert into erp.facility_decision (
  decision_id, kind, facility_id, operating_unit_id, facility_type, code, name_en, name_ar,
  address_en, address_ar, tz_name, latitude, longitude, geofence_radius_m, status,
  reason, actor_id, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-000000005601', 'facility_recorded', '01936f00-0000-7000-8000-000000000401',
   '01936f00-0000-7000-8000-000000000301', 'branch', 'BR-001', 'Test Branch One', 'الفرع التجريبي الأول',
   'King Fahd Road, Riyadh (synthetic)', 'طريق الملك فهد، الرياض (تجريبي)', 'Asia/Riyadh', 24.713600, 46.675300, 150, 'open',
   'Synthetic organisation.', null, timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-000000005602', 'facility_recorded', '01936f00-0000-7000-8000-000000000402',
   '01936f00-0000-7000-8000-000000000301', 'branch', 'BR-002', 'Test Branch Two', 'الفرع التجريبي الثاني',
   null, null, 'Asia/Riyadh', null, null, null, 'open',
   'Synthetic organisation.', null, timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00');

insert into erp.facility (
  facility_id, operating_unit_id, facility_type, code, name_en, name_ar, address_en, address_ar,
  latitude, longitude, geofence_radius_m, as_of_decision_id
) values
  ('01936f00-0000-7000-8000-000000000401', '01936f00-0000-7000-8000-000000000301',
   'branch', 'BR-001', 'Test Branch One', 'الفرع التجريبي الأول',
   'King Fahd Road, Riyadh (synthetic)', 'طريق الملك فهد، الرياض (تجريبي)', 24.713600, 46.675300, 150,
   '01936f00-0000-7000-8000-000000005601'),
  ('01936f00-0000-7000-8000-000000000402', '01936f00-0000-7000-8000-000000000301',
   'branch', 'BR-002', 'Test Branch Two', 'الفرع التجريبي الثاني', null, null, null, null, null,
   '01936f00-0000-7000-8000-000000005602');

insert into erp.department (department_id, facility_id, code, name_en, name_ar) values
  ('01936f00-0000-7000-8000-000000000501', '01936f00-0000-7000-8000-000000000401',
   'FOH', 'Front of House', 'الصالة'),
  ('01936f00-0000-7000-8000-000000000502', '01936f00-0000-7000-8000-000000000401',
   'BOH', 'Kitchen', 'المطبخ');

-- Recorded in 0056's log first, by nobody (cost_centre_recorded, as the facilities above), at
-- the facility of its department, and stamped with that record.
insert into erp.cost_centre_decision (
  decision_id, kind, cost_centre_id, facility_id, department_id, code, name_en, name_ar, status, reason, actor_id,
  decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-0000000c5601', 'cost_centre_recorded', '01936f00-0000-7000-8000-000000000601',
   '01936f00-0000-7000-8000-000000000401', '01936f00-0000-7000-8000-000000000501',
   'CC-FOH-01', 'Front of House Costs', 'تكاليف الصالة', 'active', null, null,
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00');

insert into erp.cost_centre (cost_centre_id, department_id, facility_id, code, name_en, name_ar, status,
                             as_of_decision_id) values
  ('01936f00-0000-7000-8000-000000000601', '01936f00-0000-7000-8000-000000000501',
   '01936f00-0000-7000-8000-000000000401', 'CC-FOH-01', 'Front of House Costs', 'تكاليف الصالة', 'active',
   '01936f00-0000-7000-8000-0000000c5601');

-- Every channel PRG-002 names, so channel-specific logic has something to fail on.
insert into erp.sales_channel (sales_channel_id, code, name_en, name_ar) values
  ('01936f00-0000-7000-8000-000000000701', 'POS',        'Point of sale',   'نقطة البيع'),
  ('01936f00-0000-7000-8000-000000000702', 'APP',        'Customer app',    'تطبيق العميل'),
  ('01936f00-0000-7000-8000-000000000703', 'CALL',       'Call centre',     'مركز الاتصال'),
  ('01936f00-0000-7000-8000-000000000704', 'DELIVERY',   'Company delivery','التوصيل الخاص'),
  ('01936f00-0000-7000-8000-000000000705', 'AGGREGATOR', 'Delivery platform','منصة توصيل');

-- Three devices in one branch: the shape that makes device_seq gaps and
-- concurrent-shift conflicts reachable at all.
insert into erp.device (device_id, facility_id, device_type, code, name_en, name_ar) values
  ('01936f00-0000-7000-8000-000000000801', '01936f00-0000-7000-8000-000000000401', 'pos', 'POS-001', 'Till 1', 'الكاشير ١'),
  ('01936f00-0000-7000-8000-000000000802', '01936f00-0000-7000-8000-000000000401', 'pos', 'POS-002', 'Till 2', 'الكاشير ٢'),
  ('01936f00-0000-7000-8000-000000000803', '01936f00-0000-7000-8000-000000000401', 'printer', 'PRN-001', 'Kitchen printer', 'طابعة المطبخ');
