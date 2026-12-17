-- Synthetic capability registry. SEC-012: no production data, masked or otherwise.
--
-- Two capabilities here and two protected ones from 0011, covering every state the
-- registry has, because a seed that only exercises the happy one leaves the
-- interesting paths untested: a protected capability that cannot be closed, a
-- dependency edge that blocks a close, a capability that was never built, and one
-- closed to new work whose history is still readable.
--
-- platform.capability_admin USED to be seeded here. It moved to migration 0011 with
-- platform.identity_admin, because a real database needs both before anyone can
-- decide anything, and a seed does not run there. inventory.stock moved the same way
-- when module 5 built it (0020): this file keeps only its decision, as it does for
-- every module's. factory.production moved too when module 13 built it (0028): it is still
-- the capability the dependency fixtures below collide with, and still pilot.
--
-- Every decision below is taken by the seeded administrator, …0900 (0015). They
-- named …0901 until 0011 gave actor_id a referent — and …0901 is a cashier, so the
-- old seed recorded a cashier taking administrative decisions as an administrator.
--
-- Identifiers are fixed constants, not generated, so `db reset` produces an
-- identical database every time (LAB-005).
--
-- EVERY TIMESTAMP IS LITERAL, including recorded_at. erp.capability_decision is
-- append-only, so 0090_freeze_timestamps.sql cannot reach it — the same reason
-- event_log is excluded there, and the reason event_log sets ingested_at explicitly.
-- A default now() here would make two builds differ and fail db:check.

insert into erp.capability (capability_key, name_en, name_ar, requirement_refs, protected, created_at) values
  ('hr.payroll',                'Payroll',                  'الرواتب',
   array['HR-001'],             false, timestamptz '2026-09-20 00:00:00+00'),
  ('finance.month_close',       'Month close',              'إقفال الشهر',
   array['FIN-007'],            false, timestamptz '2026-09-20 00:00:00+00');

-- CAP-P07. Production consumes stock, so stock cannot be closed while production is open:
-- 0028 registers that edge, and it is what the dependency tests collide with.

-- The decisions. hr.payroll deliberately has NONE: CAP-P02 says a capability with
-- no recorded state resolves to hidden, and the only way to seed that is to record
-- nothing — so this absence is the fixture.
insert into erp.capability_decision (
  decision_id, capability_key, facility_id, state, reason, actor_id, actor_type, decided_at, recorded_at
) values
  -- inventory.stock is registered HIDDEN by migration 0020; this opens it for the suites
  -- only, as c005–c008 do for modules 1 to 4. It was 'enabled' while it was a fixture
  -- standing for a module nobody had built.
  ('01936f00-0000-7000-8000-00000000c002', 'inventory.stock', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-00000000c003', 'factory.production', null, 'pilot',
   'Open to named pilot users only while the daily sheet is verified.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-00000000c004', 'finance.month_close', null, 'read_only',
   'Closed to new work while the payment freeze stands; its history stays readable.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- inventory.items is registered HIDDEN by migration 0012. This opens it for the suites
  -- only: a real database records no decision, so the module stays hidden there until a
  -- migration promotes it after its data layer, screens and staff testing exist.
  ('01936f00-0000-7000-8000-00000000c005', 'inventory.items', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- procurement.suppliers (0016): the same, for module 2.
  ('01936f00-0000-7000-8000-00000000c006', 'procurement.suppliers', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- inventory.transfer_prices (0018): the same, for module 3.
  ('01936f00-0000-7000-8000-00000000c007', 'inventory.transfer_prices', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- org.facilities (0019): the same, for module 4.
  ('01936f00-0000-7000-8000-00000000c008', 'org.facilities', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- platform.notifications (0021): the same, for module 6.
  ('01936f00-0000-7000-8000-00000000c009', 'platform.notifications', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- inventory.stock_alerts (0022): the same, for module 7.
  ('01936f00-0000-7000-8000-00000000c010', 'inventory.stock_alerts', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- procurement.purchase_orders and procurement.purchase_limits (0023): the same, for module 8.
  ('01936f00-0000-7000-8000-00000000c011', 'procurement.purchase_orders', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-00000000c012', 'procurement.purchase_limits', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- ordering.setup and ordering.par_levels (0024): the same, for module 9.
  ('01936f00-0000-7000-8000-00000000c013', 'ordering.setup', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-00000000c014', 'ordering.par_levels', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- ordering.branch_orders (0026): the same, for module 10.
  ('01936f00-0000-7000-8000-00000000c015', 'ordering.branch_orders', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- ordering.branch_order_reports (0027): the same, for module 12.
  ('01936f00-0000-7000-8000-00000000c016', 'ordering.branch_order_reports', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- sales.till_sales (0031): the same, for module 18.
  ('01936f00-0000-7000-8000-00000000c018', 'sales.till_sales', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- sales.lazywait (0120): the same, for the Lazywait pull.
  ('01936f00-0000-7000-8000-00000000c120', 'sales.lazywait', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- procurement.cash_purchases (0034): the same, for module 15.
  ('01936f00-0000-7000-8000-00000000c021', 'procurement.cash_purchases', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- inventory.costing (0033): the same, for module 16.
  ('01936f00-0000-7000-8000-00000000c020', 'inventory.costing', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- finance.supplier_invoices (0050): the same, for module 21. Still hidden in a real
  -- database until Q-20 is settled (CLAUDE.md §6, ADR-0060 F6).
  ('01936f00-0000-7000-8000-00000000c050', 'finance.supplier_invoices', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- finance.payment_requests (0051): the same, and as hidden in a real database (ADR-0061).
  ('01936f00-0000-7000-8000-00000000c051', 'finance.payment_requests', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- finance.petty_cash (0220): the same, and as hidden in a real database (ADR-0068).
  ('01936f00-0000-7000-8000-00000000c052', 'finance.petty_cash', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- finance.payment_second_approval (0308): the same, and as hidden in a real database (ADR-0308).
  ('01936f00-0000-7000-8000-00000000c308', 'finance.payment_second_approval', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- finance.ledger (0313): the same, and as hidden in a real database (ADR-0313).
  ('01936f00-0000-7000-8000-00000000c313', 'finance.ledger', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- hr.staff (0321): the same, and as hidden in a real database (ADR-0322).
  ('01936f00-0000-7000-8000-00000000c321', 'hr.staff', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- hr.scheduling (0322): the same, and as hidden in a real database (ADR-0323).
  ('01936f00-0000-7000-8000-00000000c322', 'hr.scheduling', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  -- finance.customers (0326): the same, and as hidden in a real database (ADR-0327).
  ('01936f00-0000-7000-8000-00000000c326', 'finance.customers', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00');

-- The projection, stamped with the decision each row was computed through (I-8).
-- Written directly here rather than through erp.decide_capability() because a seed
-- states a position; it does not replay a history. The function is what the
-- application uses and what the pgTAP suite exercises.
insert into erp.capability_state (capability_key, facility_id, state, as_of_decision_id, updated_at) values
  ('inventory.stock',           erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c002', timestamptz '2026-09-20 00:00:00+00'),
  ('factory.production',        erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c003', timestamptz '2026-09-20 00:00:00+00'),
  ('finance.month_close',       erp.capability_org_scope(), 'read_only',
   '01936f00-0000-7000-8000-00000000c004', timestamptz '2026-09-20 00:00:00+00'),
  ('inventory.items',           erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c005', timestamptz '2026-09-20 00:00:00+00'),
  ('procurement.suppliers',     erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c006', timestamptz '2026-09-20 00:00:00+00'),
  ('inventory.transfer_prices', erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c007', timestamptz '2026-09-20 00:00:00+00'),
  ('org.facilities',            erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c008', timestamptz '2026-09-20 00:00:00+00'),
  ('platform.notifications',    erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c009', timestamptz '2026-09-20 00:00:00+00'),
  ('inventory.stock_alerts',    erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c010', timestamptz '2026-09-20 00:00:00+00'),
  ('procurement.purchase_orders', erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c011', timestamptz '2026-09-20 00:00:00+00'),
  ('procurement.purchase_limits', erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c012', timestamptz '2026-09-20 00:00:00+00'),
  ('ordering.setup',            erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c013', timestamptz '2026-09-20 00:00:00+00'),
  ('ordering.par_levels',       erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c014', timestamptz '2026-09-20 00:00:00+00'),
  ('ordering.branch_orders',    erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c015', timestamptz '2026-09-20 00:00:00+00'),
  ('ordering.branch_order_reports', erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c016', timestamptz '2026-09-20 00:00:00+00'),
  ('sales.till_sales',          erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c018', timestamptz '2026-09-20 00:00:00+00'),
  ('sales.lazywait',            erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c120', timestamptz '2026-09-20 00:00:00+00'),
  ('inventory.costing',         erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c020', timestamptz '2026-09-20 00:00:00+00'),
  ('procurement.cash_purchases', erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c021', timestamptz '2026-09-20 00:00:00+00'),
  ('finance.supplier_invoices', erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c050', timestamptz '2026-09-20 00:00:00+00'),
  ('finance.payment_requests',  erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c051', timestamptz '2026-09-20 00:00:00+00'),
  ('finance.petty_cash',        erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c052', timestamptz '2026-09-20 00:00:00+00'),
  ('finance.payment_second_approval', erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c308', timestamptz '2026-09-20 00:00:00+00'),
  ('finance.ledger',            erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c313', timestamptz '2026-09-20 00:00:00+00'),
  ('hr.staff',                  erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c321', timestamptz '2026-09-20 00:00:00+00'),
  ('hr.scheduling',             erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c322', timestamptz '2026-09-20 00:00:00+00'),
  ('finance.customers',         erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-00000000c326', timestamptz '2026-09-20 00:00:00+00');
