-- Synthetic branch orders (0026). SEC-012: no production data, masked or otherwise.
--
-- After 0060, whose transfer prices the lines carry, and 0085, whose sources and cut-offs
-- date and route them. Chosen so the states that move no stock already exist; a dispatch and
-- a receipt move WH-001's stock, so they are made through the routes by pgTAP 200 and
-- db-check, never stated here, and 0070's balances stay the sums of its ledger:
--
--   WH-001-BO-20261004-0001  BR-001 → WH-001, 2 cartons of chicken, placed by a BR-001 worker
--                            at 09:00 Riyadh, before WH-001's 14:00 cut-off, so for that day;
--                            REJECTED by the warehouse manager: ordered twice.
--   WH-001-BO-20261005-0001  BR-001 → WH-001, 2 cartons of chicken and a carton of 200 meal
--                            boxes, placed at 08:00 Riyadh: WAITING. BR-001's one waiting
--                            order at WH-001.
--   WH-001-BO-20261005-0002  BR-002 → WH-001, 1 carton of chicken, placed at 15:00 Riyadh —
--                            after the cut-off, so for the 6th; APPROVED by the warehouse
--                            manager raised to 2 cartons, with 50 loose meal boxes added (B7).
--
-- Each line carries the price in force when its order was placed (0060): chicken 190.00 a
-- carton from 15 September, meal boxes 40.00 a carton of 200 and nothing loose.
--
-- A seed states a position rather than replaying a history through the routes, as 0070 does:
-- the routes' recorded_at would be now(), and the log is append-only, so 0090 could not
-- freeze it. db-check's branch-orders-match-their-decisions proves the position obeys the log.
--
-- Fixed identifiers: decisions …63NN, orders …64NN. None contains '0000000e', the db-fixtures
-- pattern. EVERY TIMESTAMP IS LITERAL, recorded_at included.

-- A position is not news: 0032's producer tells the other side of each decision as it is
-- made, and nobody made these. It is held off for this statement alone, so the seed still holds
-- no notification (0090), and is on again before anything else is written.
alter table erp.branch_order_decision disable trigger branch_order_decision_is_notified;

insert into erp.branch_order_decision (
  decision_id, kind, branch_order_id, branch_id, supplier_id, state, number, business_date, day_seq,
  for_date, cutoff_decision_id, placed_at, note, actor_id, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-000000006301', 'order_placed', '01936f00-0000-7000-8000-000000006401',
   '01936f00-0000-7000-8000-000000000401', '01936f00-0000-7000-8000-000000000403', 'pending',
   'WH-001-BO-20261004-0001', date '2026-10-04', 1, date '2026-10-04', '01936f00-0000-7000-8000-000000006211',
   timestamptz '2026-10-04 06:00:00+00', null, '01936f00-0000-7000-8000-000000000902',
   timestamptz '2026-10-04 06:00:00+00', timestamptz '2026-10-04 06:00:00+00'),
  ('01936f00-0000-7000-8000-000000006302', 'order_rejected', '01936f00-0000-7000-8000-000000006401',
   '01936f00-0000-7000-8000-000000000401', '01936f00-0000-7000-8000-000000000403', 'rejected',
   null, null, null, null, null, null, 'Synthetic: ordered twice; the other order stands.',
   '01936f00-0000-7000-8000-000000000904', timestamptz '2026-10-04 07:00:00+00', timestamptz '2026-10-04 07:00:00+00'),
  ('01936f00-0000-7000-8000-000000006303', 'order_placed', '01936f00-0000-7000-8000-000000006402',
   '01936f00-0000-7000-8000-000000000401', '01936f00-0000-7000-8000-000000000403', 'pending',
   'WH-001-BO-20261005-0001', date '2026-10-05', 1, date '2026-10-05', '01936f00-0000-7000-8000-000000006211',
   timestamptz '2026-10-05 05:00:00+00', null, '01936f00-0000-7000-8000-000000000901',
   timestamptz '2026-10-05 05:00:00+00', timestamptz '2026-10-05 05:00:00+00'),
  ('01936f00-0000-7000-8000-000000006304', 'order_placed', '01936f00-0000-7000-8000-000000006403',
   '01936f00-0000-7000-8000-000000000402', '01936f00-0000-7000-8000-000000000403', 'pending',
   'WH-001-BO-20261005-0002', date '2026-10-05', 2, date '2026-10-06', '01936f00-0000-7000-8000-000000006211',
   timestamptz '2026-10-05 12:00:00+00', 'Synthetic: the weekend.', '01936f00-0000-7000-8000-000000000903',
   timestamptz '2026-10-05 12:00:00+00', timestamptz '2026-10-05 12:00:00+00'),
  ('01936f00-0000-7000-8000-000000006305', 'order_approved', '01936f00-0000-7000-8000-000000006403',
   '01936f00-0000-7000-8000-000000000402', '01936f00-0000-7000-8000-000000000403', 'approved',
   null, null, null, null, null, null, 'Synthetic: one carton will not last a weekend; boxes added.',
   '01936f00-0000-7000-8000-000000000904', timestamptz '2026-10-05 13:00:00+00', timestamptz '2026-10-05 13:00:00+00');

alter table erp.branch_order_decision enable trigger branch_order_decision_is_notified;

insert into erp.branch_order (
  branch_order_id, branch_id, supplier_id, number, business_date, day_seq, for_date, cutoff_decision_id,
  placed_by, placed_at, placed_decision_id, state, lines_decision_id, as_of_decision_id, updated_at
) values
  ('01936f00-0000-7000-8000-000000006401', '01936f00-0000-7000-8000-000000000401', '01936f00-0000-7000-8000-000000000403',
   'WH-001-BO-20261004-0001', date '2026-10-04', 1, date '2026-10-04', '01936f00-0000-7000-8000-000000006211',
   '01936f00-0000-7000-8000-000000000902', timestamptz '2026-10-04 06:00:00+00', '01936f00-0000-7000-8000-000000006301',
   'rejected', '01936f00-0000-7000-8000-000000006301', '01936f00-0000-7000-8000-000000006302',
   timestamptz '2026-10-04 07:00:00+00'),
  ('01936f00-0000-7000-8000-000000006402', '01936f00-0000-7000-8000-000000000401', '01936f00-0000-7000-8000-000000000403',
   'WH-001-BO-20261005-0001', date '2026-10-05', 1, date '2026-10-05', '01936f00-0000-7000-8000-000000006211',
   '01936f00-0000-7000-8000-000000000901', timestamptz '2026-10-05 05:00:00+00', '01936f00-0000-7000-8000-000000006303',
   'pending', '01936f00-0000-7000-8000-000000006303', '01936f00-0000-7000-8000-000000006303',
   timestamptz '2026-10-05 05:00:00+00'),
  ('01936f00-0000-7000-8000-000000006403', '01936f00-0000-7000-8000-000000000402', '01936f00-0000-7000-8000-000000000403',
   'WH-001-BO-20261005-0002', date '2026-10-05', 2, date '2026-10-06', '01936f00-0000-7000-8000-000000006211',
   '01936f00-0000-7000-8000-000000000903', timestamptz '2026-10-05 12:00:00+00', '01936f00-0000-7000-8000-000000006304',
   'approved', '01936f00-0000-7000-8000-000000006305', '01936f00-0000-7000-8000-000000006305',
   timestamptz '2026-10-05 13:00:00+00');

-- Chicken (…4101) in cartons of 10 (…4203) at 190.00; meal boxes (…4104) in cartons of 200
-- (…4212) at 40.00 and loose (…4211) at nothing.
insert into erp.branch_order_line (
  decision_id, decision_kind, branch_order_id, line_no, item_unit_id, item_id, unit_key, factor,
  quantity, base_quantity, price_minor, amount_minor
) values
  ('01936f00-0000-7000-8000-000000006301', 'order_placed', '01936f00-0000-7000-8000-000000006401', 1,
   '01936f00-0000-7000-8000-000000004203', '01936f00-0000-7000-8000-000000004101', 'carton', 10, 2, 20, 19000, 38000),
  ('01936f00-0000-7000-8000-000000006303', 'order_placed', '01936f00-0000-7000-8000-000000006402', 1,
   '01936f00-0000-7000-8000-000000004203', '01936f00-0000-7000-8000-000000004101', 'carton', 10, 2, 20, 19000, 38000),
  ('01936f00-0000-7000-8000-000000006303', 'order_placed', '01936f00-0000-7000-8000-000000006402', 2,
   '01936f00-0000-7000-8000-000000004212', '01936f00-0000-7000-8000-000000004104', 'carton', 200, 1, 200, 4000, 4000),
  ('01936f00-0000-7000-8000-000000006304', 'order_placed', '01936f00-0000-7000-8000-000000006403', 1,
   '01936f00-0000-7000-8000-000000004203', '01936f00-0000-7000-8000-000000004101', 'carton', 10, 1, 10, 19000, 19000),
  ('01936f00-0000-7000-8000-000000006305', 'order_approved', '01936f00-0000-7000-8000-000000006403', 1,
   '01936f00-0000-7000-8000-000000004203', '01936f00-0000-7000-8000-000000004101', 'carton', 10, 2, 20, 19000, 38000),
  ('01936f00-0000-7000-8000-000000006305', 'order_approved', '01936f00-0000-7000-8000-000000006403', 2,
   '01936f00-0000-7000-8000-000000004211', '01936f00-0000-7000-8000-000000004104', 'piece', 1, 50, 50, 0, 0);
