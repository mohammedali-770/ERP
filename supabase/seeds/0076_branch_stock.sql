-- Synthetic branch stock (0070, ADR-0080). SEC-012: no production data.
--
-- Its own file, so the capability, the rights and the closing times of Wave 3 sit together and
-- no other module's seed changes:
--
--   * inventory.branch_stock is registered HIDDEN by 0070; this opens it for the suites only.
--   * a branch worker reads and writes their own branch's stock (their scope, 0015), and still
--     holds no write on inventory.stock: IAM-003's control in 070 stands. The general manager
--     reads. Nobody but the administrator overrides negative stock at a branch.
--   * BR-001 closes at 02:00, after midnight; BR-002 has no closing time, so it holds no stock
--     yet: the control for branch_closing_time_unset in 700.

insert into erp.capability_decision (
  decision_id, capability_key, facility_id, state, reason, actor_id, actor_type, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-00000000c070', 'inventory.branch_stock', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00');

insert into erp.capability_state (capability_key, facility_id, state, as_of_decision_id, updated_at) values
  ('inventory.branch_stock', erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c070', timestamptz '2026-09-20 00:00:00+00');

insert into erp.role_permission (role_key, capability_key, action) values
  ('branch_worker',   'inventory.branch_stock', 'read'),
  ('branch_worker',   'inventory.branch_stock', 'write'),
  ('general_manager', 'inventory.branch_stock', 'read');

insert into erp.branch_closing_decision (
  decision_id, kind, facility_id, closing, effective_at, reason, actor_id, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-0000000e7900', 'closing_set', '01936f00-0000-7000-8000-000000000401',
   time '02:00', timestamptz '2026-10-01 00:00:00+00', 'Synthetic: open until two in the morning.',
   '01936f00-0000-7000-8000-000000000900', timestamptz '2026-10-01 00:00:00+00', timestamptz '2026-10-01 00:00:00+00');

insert into erp.branch_closing (facility_id, closing, as_of_decision_id, updated_at) values
  ('01936f00-0000-7000-8000-000000000401', time '02:00',
   '01936f00-0000-7000-8000-0000000e7900', timestamptz '2026-10-01 00:00:00+00');
