-- Synthetic role permissions (IAM-003). SEC-012: no production data.
--
-- After 0030 because every row names a capability 0030 seeds. The administrator's
-- permissions on the two protected platform capabilities are not here: 0011 creates
-- those, because a real database needs them as much as this one does.
--
-- Chosen so the interesting combinations exist, not to be a realistic permission
-- model — that is configuration an administrator owns:
--
--   * the accountant holds payroll read AND write, on a payroll capability nobody has
--     opened (0030 records no decision for it). Granted but hidden, so the database
--     must refuse it — the left half of the rule, tested in 070.
--   * a branch worker may read stock and not write it. Open (pilot) but not granted —
--     the right half.
--   * month close is read_only, so the accountant may read its history and may not
--     start new work in it (CAP-P06).

insert into erp.role_permission (role_key, capability_key, action) values
  ('branch_worker',     'inventory.stock',     'read'),

  ('warehouse_manager', 'inventory.stock',     'read'),
  ('warehouse_manager', 'inventory.stock',     'write'),
  ('warehouse_manager', 'factory.production',  'read'),

  ('factory_manager',   'factory.production',  'read'),
  ('factory_manager',   'factory.production',  'write'),
  ('factory_manager',   'inventory.stock',     'read'),
  ('factory_manager',   'inventory.stock',     'write'),
  -- inventory.stock 'approve' (0020) is the override of negative stock (D1, ADR-0029).
  -- Who holds it is the owner's open question 2; until it is answered the seed gives it to
  -- the factory manager alone, which holds it only where assigned. So 0070's factory
  -- manager, scoped to FA-001, overrides there and nowhere else, and the warehouse
  -- manager — organisation-wide, writing stock but not approving — is the control in 150.
  ('factory_manager',   'inventory.stock',     'approve'),

  ('general_manager',   'inventory.stock',     'read'),
  ('general_manager',   'factory.production',  'read'),
  ('general_manager',   'factory.production',  'approve'),
  ('general_manager',   'finance.month_close', 'read'),

  ('accountant',        'finance.month_close', 'read'),
  ('accountant',        'finance.month_close', 'write'),
  ('accountant',        'hr.payroll',          'read'),
  ('accountant',        'hr.payroll',          'write'),

  -- inventory.items (0012). Every role reads the item master; only the administrator
  -- writes it, which 0012 grants in the migration. So the warehouse manager — org-wide,
  -- read only — is the IAM-003 control in 080.
  ('branch_worker',     'inventory.items',     'read'),
  ('warehouse_manager', 'inventory.items',     'read'),
  ('factory_manager',   'inventory.items',     'read'),
  ('general_manager',   'inventory.items',     'read'),
  ('accountant',        'inventory.items',     'read'),

  -- procurement.suppliers (0016). The managers and the accountant read suppliers, as
  -- they did in the warehouse; only the administrator writes, which 0016 grants. A
  -- branch worker holds nothing here: the IAM-003 control in 110.
  ('warehouse_manager', 'procurement.suppliers', 'read'),
  ('factory_manager',   'procurement.suppliers', 'read'),
  ('general_manager',   'procurement.suppliers', 'read'),
  ('accountant',        'procurement.suppliers', 'read'),

  -- inventory.transfer_prices (0018). In the warehouse the accountant set prices beside
  -- the administrator (set_item_unit_price()), and a branch saw the price it was charged.
  -- So the accountant writes, the managers and branch workers read; 0018 grants the
  -- administrator. The warehouse manager — org-wide, read only — is the IAM-003 control.
  ('accountant',        'inventory.transfer_prices', 'read'),
  ('accountant',        'inventory.transfer_prices', 'write'),
  ('branch_worker',     'inventory.transfer_prices', 'read'),
  ('warehouse_manager', 'inventory.transfer_prices', 'read'),
  ('factory_manager',   'inventory.transfer_prices', 'read'),
  ('general_manager',   'inventory.transfer_prices', 'read'),
  -- org.facilities (0019). Branches were the administrator's to edit in the warehouse,
  -- and 0019 gives the administrator write. The managers read where branches are and
  -- what areas they have; a branch worker needs neither, so reads nothing here.
  ('warehouse_manager', 'org.facilities', 'read'),
  ('factory_manager',   'org.facilities', 'read'),
  ('general_manager',   'org.facilities', 'read'),
  -- platform.notifications (0021). Everyone has a bell; 0021 gives the administrator one.
  -- What rings it is each notification's own rule (N2), not this grant: the accountant
  -- holds a bell that stock never rings, for they cannot read stock.
  ('branch_worker',     'platform.notifications', 'read'),
  ('warehouse_manager', 'platform.notifications', 'read'),
  ('factory_manager',   'platform.notifications', 'read'),
  ('general_manager',   'platform.notifications', 'read'),
  ('accountant',        'platform.notifications', 'read'),
  -- inventory.stock_alerts (0022). In the warehouse the administrator set minimums and the
  -- managers watched the low-stock lists. Here the two managers set them where they hold
  -- stock — the factory manager at FA-001 alone, by their scope — and the general manager
  -- reads them; 0022 grants the administrator. A branch worker, who reads stock, holds
  -- nothing here, so is never told stock is low: the control in 170.
  ('warehouse_manager', 'inventory.stock_alerts', 'read'),
  ('warehouse_manager', 'inventory.stock_alerts', 'write'),
  ('factory_manager',   'inventory.stock_alerts', 'read'),
  ('factory_manager',   'inventory.stock_alerts', 'write'),
  ('general_manager',   'inventory.stock_alerts', 'read'),
  -- procurement.purchase_orders and procurement.purchase_limits (0023). As in the warehouse,
  -- the warehouse manager raises and receives orders everywhere, the factory manager at
  -- FA-001 alone, by their scope. The general manager approved there, and holds approve
  -- here; but the test data has no general manager, and adding one would change who every
  -- stock bell rings for, so the accountant approves too (0080). Both read the limits, which
  -- only the administrator sets (0023 grants them). Nobody here both raises and approves, so
  -- self-approval (PRC-004) is the administrator's case in 180. A branch worker holds
  -- nothing here: the IAM-003 control.
  ('warehouse_manager', 'procurement.purchase_orders', 'read'),
  ('warehouse_manager', 'procurement.purchase_orders', 'write'),
  ('factory_manager',   'procurement.purchase_orders', 'read'),
  ('factory_manager',   'procurement.purchase_orders', 'write'),
  ('general_manager',   'procurement.purchase_orders', 'read'),
  ('general_manager',   'procurement.purchase_orders', 'approve'),
  ('general_manager',   'procurement.purchase_limits', 'read'),
  ('accountant',        'procurement.purchase_orders', 'read'),
  ('accountant',        'procurement.purchase_orders', 'approve'),
  ('accountant',        'procurement.purchase_limits', 'read'),
  -- ordering.setup and ordering.par_levels (0024). As in the warehouse (ADR-0033 O5): the
  -- administrator sets sources and cut-offs, which 0024 grants; the managers set pars, each
  -- asked at the facility that supplies the item, so the factory manager — scoped to FA-001 —
  -- sets the factory's items' pars at any branch, and no other item's: the control in 190.
  -- The warehouse manager is organisation-wide here (0015), so sets any item's. A
  -- branch worker reads their own branch's pars and its suppliers' cut-offs, and writes
  -- nothing. The accountant holds nothing here: the IAM-003 control.
  ('branch_worker',     'ordering.setup',      'read'),
  ('branch_worker',     'ordering.par_levels', 'read'),
  ('warehouse_manager', 'ordering.setup',      'read'),
  ('warehouse_manager', 'ordering.par_levels', 'read'),
  ('warehouse_manager', 'ordering.par_levels', 'write'),
  ('factory_manager',   'ordering.setup',      'read'),
  ('factory_manager',   'ordering.par_levels', 'read'),
  ('factory_manager',   'ordering.par_levels', 'write'),
  ('general_manager',   'ordering.setup',      'read'),
  ('general_manager',   'ordering.par_levels', 'read'),
  -- ordering.branch_orders (0026). As in the warehouse (ADR-0034): a branch's workers place,
  -- change, withdraw and receive their branch's orders, each by their scope, and the whole
  -- branch reads them (B4); the managers approve, reject and send what their facility
  -- supplies — the warehouse manager everywhere, being organisation-wide (0015), the factory
  -- manager at FA-001 alone — and send it with their own write on stock there. The general
  -- manager reads. The accountant holds nothing here: the IAM-003 control in 200.
  ('branch_worker',     'ordering.branch_orders', 'read'),
  ('branch_worker',     'ordering.branch_orders', 'write'),
  ('warehouse_manager', 'ordering.branch_orders', 'read'),
  ('warehouse_manager', 'ordering.branch_orders', 'write'),
  ('warehouse_manager', 'ordering.branch_orders', 'approve'),
  ('factory_manager',   'ordering.branch_orders', 'read'),
  ('factory_manager',   'ordering.branch_orders', 'write'),
  ('factory_manager',   'ordering.branch_orders', 'approve'),
  ('general_manager',   'ordering.branch_orders', 'read'),
  -- ordering.branch_order_reports (0027). As in the warehouse (ADR-0035 R3): the accountant
  -- and the general manager read every branch's figures, organisation-wide; the managers read
  -- them too — the warehouse manager everywhere, the factory manager at FA-001 alone, for the
  -- orders it supplied. The branch worker holds nothing here: the R3 control in 210.
  ('accountant',        'ordering.branch_order_reports', 'read'),
  ('general_manager',   'ordering.branch_order_reports', 'read'),
  ('warehouse_manager', 'ordering.branch_order_reports', 'read'),
  ('factory_manager',   'ordering.branch_order_reports', 'read'),
  -- sales.till_sales (0031). As in the warehouse (ADR-0039 S8): the accountant imports the
  -- tills' files and maps their products; the general manager reads. Neither manager, and no
  -- branch worker, holds anything here: the S8 control in 260.
  ('accountant',        'sales.till_sales', 'read'),
  ('accountant',        'sales.till_sales', 'write'),
  ('general_manager',   'sales.till_sales', 'read'),
  -- inventory.costing (0033). As in the warehouse (ADR-0042 C4): the accountant reads and sets
  -- costs, the general manager reads them. Neither manager, and no branch worker, holds
  -- anything here: they see quantities, never what stock is worth — the C4 control in 290.
  ('accountant',        'inventory.costing', 'read'),
  ('accountant',        'inventory.costing', 'write'),
  ('general_manager',   'inventory.costing', 'read'),
  -- procurement.cash_purchases (0034). As in the warehouse's daily sheet (ADR-0041): the
  -- factory manager buys for cash at FA-001 alone, by their scope, with their own write on
  -- stock there; the warehouse manager at the warehouse. The general manager and the
  -- accountant read what was bought and paid. A branch worker holds nothing here: the IAM-003
  -- control in 280.
  ('factory_manager',   'procurement.cash_purchases', 'read'),
  ('factory_manager',   'procurement.cash_purchases', 'write'),
  ('warehouse_manager', 'procurement.cash_purchases', 'read'),
  ('warehouse_manager', 'procurement.cash_purchases', 'write'),
  ('general_manager',   'procurement.cash_purchases', 'read'),
  ('accountant',        'procurement.cash_purchases', 'read'),
  -- finance.supplier_invoices (0050). As in the warehouse: the accountant records invoices and
  -- the general manager decides their differences, until the owner names who approves
  -- (ADR-0060 question 1). The seed has no general manager, so 500 approves as the
  -- administrator, who never decides an invoice they recorded (F5). The managers and branch
  -- workers hold nothing here: the IAM-003 control in 500.
  ('accountant',        'finance.supplier_invoices', 'read'),
  ('accountant',        'finance.supplier_invoices', 'write'),
  ('general_manager',   'finance.supplier_invoices', 'read'),
  ('general_manager',   'finance.supplier_invoices', 'approve'),
  -- finance.payment_requests (0051). The accountant raises a request to pay an invoice and
  -- marks it paid once the money has gone by hand; the CFO alone approves (the owner,
  -- 2026-12-16), and 0051 grants the CFO, as a real database needs it. The general manager
  -- reads. The managers and branch workers hold nothing here: the IAM-003 control in 510.
  ('accountant',        'finance.payment_requests', 'read'),
  ('accountant',        'finance.payment_requests', 'write'),
  ('general_manager',   'finance.payment_requests', 'read'),
  -- finance.petty_cash (0220). A branch worker keeps a box at their branch: reads it and
  -- records its spends. The accountant sets boxes up, tops them up and voids a spend; the
  -- general manager reads; 0220 grants the CFO read. The warehouse manager holds none: the
  -- IAM-003 control in 2200.
  ('branch_worker',     'finance.petty_cash', 'read'),
  ('branch_worker',     'finance.petty_cash', 'write'),
  ('accountant',        'finance.petty_cash', 'read'),
  ('accountant',        'finance.petty_cash', 'write'),
  ('general_manager',   'finance.petty_cash', 'read'),
  -- finance.ledger (0313). The accountant keeps the chart of accounts and, later, writes the
  -- journals; 0313 grants the CFO and the administrator, as a real database needs them.
  ('accountant',        'finance.ledger', 'read'),
  ('accountant',        'finance.ledger', 'write'),
  -- finance.customers (0326). The accountant keeps customers, records invoices, credit notes and
  -- money received; 0326 grants the CFO (who cancels) and the administrator.
  ('accountant',        'finance.customers', 'read'),
  ('accountant',        'finance.customers', 'write');

-- ---------------------------------------------------------------------------
-- The CFO (0051), organisation-wide. Seeded here rather than in 0015 because 0051 makes the
-- role. …0950 approves payment requests in 510 and the edge's tests.
-- ---------------------------------------------------------------------------

insert into erp.identity_decision (
  decision_id, kind, subject_person_id, status, role_key, scope_facility_id,
  reason, actor_id, actor_type, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-00000000d050', 'person_created', '01936f00-0000-7000-8000-000000000950',
   'active', null, null, 'Chief financial officer.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-00000000d051', 'role_granted', '01936f00-0000-7000-8000-000000000950',
   null, 'cfo', null, 'Approves supplier payments.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00');

insert into erp.person (
  person_id, employee_number, full_name_en, full_name_ar, person_type, status,
  primary_facility_id, as_of_decision_id, created_at, updated_at
) values
  ('01936f00-0000-7000-8000-000000000950', '1050', 'Test CFO (synthetic)', 'مدير مالي تجريبي',
   'employee', 'active', null,
   '01936f00-0000-7000-8000-00000000d050', timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00');

insert into erp.person_role (person_id, role_key, scope_facility_id, as_of_decision_id, updated_at) values
  ('01936f00-0000-7000-8000-000000000950', 'cfo', erp.org_scope(),
   '01936f00-0000-7000-8000-00000000d051', timestamptz '2026-09-20 00:00:00+00');
