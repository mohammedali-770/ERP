-- Synthetic maintenance (0100, ADR-0110). SEC-012: no production data.
--
-- Its own file, so Wave 8's capabilities, rights, people and jobs sit together and no other
-- module's seed changes. Listed after 0090_freeze_timestamps.sql, so every timestamp here is
-- literal: two builds stay identical without the freeze.
--
--   * maintenance.jobs and maintenance.work are registered HIDDEN by 0100; this opens both for
--     the suites only.
--   * branch workers report problems and read the jobs at their own branch (their scope, 0015);
--     the warehouse manager (organisation-wide) and the factory manager (at the factory) report
--     and read; the general manager reads. Only the maintenance supervisor and the administrator
--     hold approve.
--   * …ea001 is the maintenance supervisor; …ea002 and …ea003 are technicians, organisation-wide.
--   * Two jobs: …ea051 reported at BR-001 by a cashier, waiting; …ea052 at WH-001, given to
--     …ea002 by the supervisor, due 2026-10-05 and so overdue.

insert into erp.capability_decision (
  decision_id, capability_key, facility_id, state, reason, actor_id, actor_type, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-0000000ea021', 'maintenance.jobs', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000ea022', 'maintenance.work', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00');

insert into erp.capability_state (capability_key, facility_id, state, as_of_decision_id, updated_at) values
  ('maintenance.jobs', erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-0000000ea021', timestamptz '2026-09-20 00:00:00+00'),
  ('maintenance.work', erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-0000000ea022', timestamptz '2026-09-20 00:00:00+00');

insert into erp.role_permission (role_key, capability_key, action) values
  ('branch_worker',     'maintenance.jobs', 'read'),
  ('branch_worker',     'maintenance.jobs', 'write'),
  ('warehouse_manager', 'maintenance.jobs', 'read'),
  ('warehouse_manager', 'maintenance.jobs', 'write'),
  ('factory_manager',   'maintenance.jobs', 'read'),
  ('factory_manager',   'maintenance.jobs', 'write'),
  ('general_manager',   'maintenance.jobs', 'read');

-- ---------------------------------------------------------------------------
-- The supervisor and two technicians, organisation-wide
-- ---------------------------------------------------------------------------

insert into erp.identity_decision (
  decision_id, kind, subject_person_id, status, role_key, scope_facility_id,
  reason, actor_id, actor_type, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-0000000ea011', 'person_created', '01936f00-0000-7000-8000-0000000ea001',
   'active', null, null, 'Maintenance supervisor.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000ea012', 'role_granted', '01936f00-0000-7000-8000-0000000ea001',
   null, 'maintenance_supervisor', null, 'Runs maintenance jobs.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000ea013', 'person_created', '01936f00-0000-7000-8000-0000000ea002',
   'active', null, null, 'Technician.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000ea014', 'role_granted', '01936f00-0000-7000-8000-0000000ea002',
   null, 'technician', null, 'Fixes what is reported.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000ea015', 'person_created', '01936f00-0000-7000-8000-0000000ea003',
   'active', null, null, 'Technician.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000ea016', 'role_granted', '01936f00-0000-7000-8000-0000000ea003',
   null, 'technician', null, 'Fixes what is reported.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00');

insert into erp.person (
  person_id, employee_number, full_name_en, full_name_ar, person_type, status,
  primary_facility_id, as_of_decision_id, created_at, updated_at
) values
  ('01936f00-0000-7000-8000-0000000ea001', '1100', 'Test Maintenance Supervisor (synthetic)', 'مشرف صيانة تجريبي',
   'employee', 'active', null,
   '01936f00-0000-7000-8000-0000000ea011', timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000ea002', '1101', 'Test Technician One (synthetic)', 'فني تجريبي ١',
   'employee', 'active', null,
   '01936f00-0000-7000-8000-0000000ea013', timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000ea003', '1102', 'Test Technician Two (synthetic)', 'فني تجريبي ٢',
   'employee', 'active', null,
   '01936f00-0000-7000-8000-0000000ea015', timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00');

insert into erp.person_role (person_id, role_key, scope_facility_id, as_of_decision_id, updated_at) values
  ('01936f00-0000-7000-8000-0000000ea001', 'maintenance_supervisor', erp.org_scope(),
   '01936f00-0000-7000-8000-0000000ea012', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000ea002', 'technician', erp.org_scope(),
   '01936f00-0000-7000-8000-0000000ea014', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000ea003', 'technician', erp.org_scope(),
   '01936f00-0000-7000-8000-0000000ea016', timestamptz '2026-09-20 00:00:00+00');

-- ---------------------------------------------------------------------------
-- Two jobs
-- ---------------------------------------------------------------------------

insert into erp.maintenance_job_decision (
  decision_id, kind, maintenance_job_id, state, facility_id, title, description, category, priority, technician_id,
  due_on, reason, actor_id, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-0000000ea061', 'job_reported', '01936f00-0000-7000-8000-0000000ea051', 'reported',
   '01936f00-0000-7000-8000-000000000401', 'Fryer two does not heat', 'The left fryer stays cold after ten minutes.',
   'equipment', 'high', null, null, null, '01936f00-0000-7000-8000-000000000901',
   timestamptz '2026-10-02 08:00:00+00', timestamptz '2026-10-02 08:00:00+00'),
  ('01936f00-0000-7000-8000-0000000ea062', 'job_reported', '01936f00-0000-7000-8000-0000000ea052', 'reported',
   '01936f00-0000-7000-8000-000000000403', 'Chiller door seal torn', 'The seal of chiller one is torn at the bottom.',
   'refrigeration', 'normal', null, null, null, '01936f00-0000-7000-8000-000000000904',
   timestamptz '2026-10-02 09:00:00+00', timestamptz '2026-10-02 09:00:00+00'),
  ('01936f00-0000-7000-8000-0000000ea063', 'job_assigned', '01936f00-0000-7000-8000-0000000ea052', 'assigned',
   null, null, null, null, 'high', '01936f00-0000-7000-8000-0000000ea002',
   date '2026-10-05', null, '01936f00-0000-7000-8000-0000000ea001',
   timestamptz '2026-10-02 10:00:00+00', timestamptz '2026-10-02 10:00:00+00');

insert into erp.maintenance_job (
  maintenance_job_id, facility_id, title, description, category, reported_by, reported_at, reported_decision_id,
  priority, technician_id, due_on, state, as_of_decision_id, updated_at
) values
  ('01936f00-0000-7000-8000-0000000ea051', '01936f00-0000-7000-8000-000000000401', 'Fryer two does not heat',
   'The left fryer stays cold after ten minutes.', 'equipment', '01936f00-0000-7000-8000-000000000901',
   timestamptz '2026-10-02 08:00:00+00', '01936f00-0000-7000-8000-0000000ea061', 'high', null, null, 'reported',
   '01936f00-0000-7000-8000-0000000ea061', timestamptz '2026-10-02 08:00:00+00'),
  ('01936f00-0000-7000-8000-0000000ea052', '01936f00-0000-7000-8000-000000000403', 'Chiller door seal torn',
   'The seal of chiller one is torn at the bottom.', 'refrigeration', '01936f00-0000-7000-8000-000000000904',
   timestamptz '2026-10-02 09:00:00+00', '01936f00-0000-7000-8000-0000000ea062', 'high',
   '01936f00-0000-7000-8000-0000000ea002', date '2026-10-05', 'assigned',
   '01936f00-0000-7000-8000-0000000ea063', timestamptz '2026-10-02 10:00:00+00');

-- ---------------------------------------------------------------------------
-- A preventive schedule (0102, ADR-0111)
-- ---------------------------------------------------------------------------
--
-- …ea071: the WH-001 chiller serviced every 90 days, raised 7 days ahead, set by the supervisor.
-- Next due on 2099-01-01, so no read raises its job and every suite's job counts stay as they
-- are; pgTAP 1020 moves it to make a sweep raise one.

insert into erp.maintenance_schedule_decision (
  decision_id, kind, maintenance_schedule_id, facility_id, title, description, category, priority, every_days,
  lead_days, next_due, status, set_by, reason, actor_id, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-0000000ea081', 'schedule_set', '01936f00-0000-7000-8000-0000000ea071',
   '01936f00-0000-7000-8000-000000000403', 'Service chiller one', 'Clean the coils and check the door seals.',
   'refrigeration', 'normal', 90, 7, date '2099-01-01', 'active', '01936f00-0000-7000-8000-0000000ea001',
   null, '01936f00-0000-7000-8000-0000000ea001',
   timestamptz '2026-10-02 11:00:00+00', timestamptz '2026-10-02 11:00:00+00');

insert into erp.maintenance_schedule (
  maintenance_schedule_id, facility_id, title, description, category, priority, every_days, lead_days, next_due,
  status, set_by, as_of_decision_id, updated_at
) values
  ('01936f00-0000-7000-8000-0000000ea071', '01936f00-0000-7000-8000-000000000403', 'Service chiller one',
   'Clean the coils and check the door seals.', 'refrigeration', 'normal', 90, 7, date '2099-01-01', 'active',
   '01936f00-0000-7000-8000-0000000ea001', '01936f00-0000-7000-8000-0000000ea081', timestamptz '2026-10-02 11:00:00+00');

-- ---------------------------------------------------------------------------
-- A license (0103, ADR-0112)
-- ---------------------------------------------------------------------------
--
-- …ea072: BR-001's civil defence certificate, renewal raised 30 days ahead, set by the
-- supervisor. It runs out on 2099-06-30, so no read raises its renewal; pgTAP 1030 moves it.

insert into erp.maintenance_license_decision (
  decision_id, kind, maintenance_license_id, facility_id, license_kind, title, license_number, issuer, issued_on,
  expires_on, renew_lead_days, status, set_by, reason, actor_id, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-0000000ea082', 'license_set', '01936f00-0000-7000-8000-0000000ea072',
   '01936f00-0000-7000-8000-000000000401', 'civil_defence', 'Civil defence certificate', 'CD-0001', 'Civil Defence',
   date '2026-07-01', date '2099-06-30', 30, 'active', '01936f00-0000-7000-8000-0000000ea001',
   null, '01936f00-0000-7000-8000-0000000ea001',
   timestamptz '2026-10-02 12:00:00+00', timestamptz '2026-10-02 12:00:00+00');

insert into erp.maintenance_license (
  maintenance_license_id, facility_id, license_kind, title, license_number, issuer, issued_on, expires_on,
  renew_lead_days, status, set_by, as_of_decision_id, updated_at
) values
  ('01936f00-0000-7000-8000-0000000ea072', '01936f00-0000-7000-8000-000000000401', 'civil_defence',
   'Civil defence certificate', 'CD-0001', 'Civil Defence', date '2026-07-01', date '2099-06-30', 30, 'active',
   '01936f00-0000-7000-8000-0000000ea001', '01936f00-0000-7000-8000-0000000ea082', timestamptz '2026-10-02 12:00:00+00');

-- ---------------------------------------------------------------------------
-- A vehicle (0104, ADR-0113)
-- ---------------------------------------------------------------------------
--
-- …ea073: WH-001's delivery van, code VAN-01, registered by the supervisor. No job is about it
-- yet; pgTAP 1040 reports some.

insert into erp.maintenance_asset_decision (
  decision_id, kind, maintenance_asset_id, facility_id, asset_kind, code, name, plate_number, make_model,
  serial_number, in_service_on, status, reason, actor_id, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-0000000ea083', 'asset_set', '01936f00-0000-7000-8000-0000000ea073',
   '01936f00-0000-7000-8000-000000000403', 'vehicle', 'VAN-01', 'Delivery van one', 'ABC 1234', 'Toyota Hiace',
   null, date '2025-03-01', 'active', null, '01936f00-0000-7000-8000-0000000ea001',
   timestamptz '2026-10-02 13:00:00+00', timestamptz '2026-10-02 13:00:00+00');

insert into erp.maintenance_asset (
  maintenance_asset_id, facility_id, asset_kind, code, name, plate_number, make_model, serial_number, in_service_on,
  status, as_of_decision_id, updated_at
) values
  ('01936f00-0000-7000-8000-0000000ea073', '01936f00-0000-7000-8000-000000000403', 'vehicle', 'VAN-01',
   'Delivery van one', 'ABC 1234', 'Toyota Hiace', null, date '2025-03-01', 'active',
   '01936f00-0000-7000-8000-0000000ea083', timestamptz '2026-10-02 13:00:00+00');
