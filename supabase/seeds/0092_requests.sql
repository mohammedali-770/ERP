-- Synthetic requests (0091, ADR-0101). SEC-012: no production data.
--
-- Its own file, so Wave 7's step 2 sits apart from every other module's seed:
--
--   * people.requests is registered HIDDEN by 0091; this opens it for the suites only.
--   * everyone the seed signs in reads and raises requests, as they write messages (0091 seed).
--   * one open request (…0e9940): the warehouse manager asks Cashier One to count the freezer,
--     about the stock list, due 2026-10-05.

insert into erp.capability_decision (
  decision_id, capability_key, facility_id, state, reason, actor_id, actor_type, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-0000000e9930', 'people.requests', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00');

insert into erp.capability_state (capability_key, facility_id, state, as_of_decision_id, updated_at) values
  ('people.requests', erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-0000000e9930', timestamptz '2026-09-20 00:00:00+00');

insert into erp.role_permission (role_key, capability_key, action) values
  ('branch_worker',     'people.requests', 'read'),
  ('branch_worker',     'people.requests', 'write'),
  ('warehouse_manager', 'people.requests', 'read'),
  ('warehouse_manager', 'people.requests', 'write'),
  ('factory_manager',   'people.requests', 'read'),
  ('factory_manager',   'people.requests', 'write'),
  ('accountant',        'people.requests', 'read'),
  ('accountant',        'people.requests', 'write'),
  ('general_manager',   'people.requests', 'read'),
  ('general_manager',   'people.requests', 'write');

-- The seed tells nobody, as every module's seed: its producer (0092) is held for this insert alone.
alter table erp.request_decision disable trigger request_decision_is_notified;
insert into erp.request_decision (decision_id, kind, request_id, owner_id, due_on, facility_id, actor_id, decided_at, recorded_at) values
  ('01936f00-0000-7000-8000-0000000e9941', 'raised', '01936f00-0000-7000-8000-0000000e9940',
   '01936f00-0000-7000-8000-000000000901', date '2026-10-05', null, '01936f00-0000-7000-8000-000000000904',
   timestamptz '2026-10-01 08:00:00+00', timestamptz '2026-10-01 08:00:00+00');
alter table erp.request_decision enable trigger request_decision_is_notified;

insert into erp.request (request_id, title, body, about_screen, about_path, raised_by, raised_at, facility_id,
                         owner_id, due_on, status, as_of_decision_id, updated_at) values
  ('01936f00-0000-7000-8000-0000000e9940', 'Count the freezer (synthetic)', 'Synthetic: please count the freezer before Friday.',
   'stock', '#stock', '01936f00-0000-7000-8000-000000000904', timestamptz '2026-10-01 08:00:00+00', null,
   '01936f00-0000-7000-8000-000000000901', date '2026-10-05', 'open',
   '01936f00-0000-7000-8000-0000000e9941', timestamptz '2026-10-01 08:00:00+00');
