-- Synthetic drivers and deliveries (0080, ADR-0090). SEC-012: no production data.
--
-- Its own file, so Wave 4's capabilities, rights, people and routes sit together and no other
-- module's seed changes. Listed after 0090_freeze_timestamps.sql, so every timestamp here is
-- literal: two builds stay identical without the freeze.
--
--   * ordering.driver_routes and ordering.deliveries are registered HIDDEN by 0080; this opens
--     both for the suites only.
--   * the warehouse manager (organisation-wide) keeps routes and gives orders to drivers, as a
--     dispatcher would; the factory manager does so at the factory.
--   * …e8001 and …e8002 are drivers, organisation-wide. …e8001's usual route is BR-001, then
--     BR-002; …e8002 has none. No order is given to anyone yet.

insert into erp.capability_decision (
  decision_id, capability_key, facility_id, state, reason, actor_id, actor_type, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-0000000e8021', 'ordering.driver_routes', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000e8022', 'ordering.deliveries', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00');

insert into erp.capability_state (capability_key, facility_id, state, as_of_decision_id, updated_at) values
  ('ordering.driver_routes', erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-0000000e8021', timestamptz '2026-09-20 00:00:00+00'),
  ('ordering.deliveries', erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-0000000e8022', timestamptz '2026-09-20 00:00:00+00');

insert into erp.role_permission (role_key, capability_key, action) values
  ('warehouse_manager', 'ordering.driver_routes', 'read'),
  ('warehouse_manager', 'ordering.driver_routes', 'write'),
  ('factory_manager',   'ordering.driver_routes', 'read'),
  ('factory_manager',   'ordering.driver_routes', 'write');

-- ---------------------------------------------------------------------------
-- Two drivers, organisation-wide
-- ---------------------------------------------------------------------------

insert into erp.identity_decision (
  decision_id, kind, subject_person_id, status, role_key, scope_facility_id,
  reason, actor_id, actor_type, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-0000000e8011', 'person_created', '01936f00-0000-7000-8000-0000000e8001',
   'active', null, null, 'Driver.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000e8012', 'role_granted', '01936f00-0000-7000-8000-0000000e8001',
   null, 'driver', null, 'Carries branch orders.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000e8013', 'person_created', '01936f00-0000-7000-8000-0000000e8002',
   'active', null, null, 'Driver.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000e8014', 'role_granted', '01936f00-0000-7000-8000-0000000e8002',
   null, 'driver', null, 'Carries branch orders.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00');

insert into erp.person (
  person_id, employee_number, full_name_en, full_name_ar, person_type, status,
  primary_facility_id, as_of_decision_id, created_at, updated_at
) values
  ('01936f00-0000-7000-8000-0000000e8001', '1200', 'Test Driver One (synthetic)', 'سائق تجريبي ١',
   'employee', 'active', null,
   '01936f00-0000-7000-8000-0000000e8011', timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000e8002', '1201', 'Test Driver Two (synthetic)', 'سائق تجريبي ٢',
   'employee', 'active', null,
   '01936f00-0000-7000-8000-0000000e8013', timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00');

insert into erp.person_role (person_id, role_key, scope_facility_id, as_of_decision_id, updated_at) values
  ('01936f00-0000-7000-8000-0000000e8001', 'driver', erp.org_scope(),
   '01936f00-0000-7000-8000-0000000e8012', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000e8002', 'driver', erp.org_scope(),
   '01936f00-0000-7000-8000-0000000e8014', timestamptz '2026-09-20 00:00:00+00');

-- ---------------------------------------------------------------------------
-- Driver one's usual route: BR-001, then BR-002
-- ---------------------------------------------------------------------------

insert into erp.driver_route_decision (decision_id, driver_id, stop_count, note, actor_id, decided_at, recorded_at)
values ('01936f00-0000-7000-8000-0000000e8031', '01936f00-0000-7000-8000-0000000e8001', 2, null,
        '01936f00-0000-7000-8000-000000000904', timestamptz '2026-10-01 06:00:00+00',
        timestamptz '2026-10-01 06:00:00+00');

insert into erp.driver_route_stop (decision_id, stop_no, branch_id) values
  ('01936f00-0000-7000-8000-0000000e8031', 1, '01936f00-0000-7000-8000-000000000401'),
  ('01936f00-0000-7000-8000-0000000e8031', 2, '01936f00-0000-7000-8000-000000000402');

insert into erp.driver_route (driver_id, as_of_decision_id, updated_at)
values ('01936f00-0000-7000-8000-0000000e8001', '01936f00-0000-7000-8000-0000000e8031',
        timestamptz '2026-10-01 06:00:00+00');
