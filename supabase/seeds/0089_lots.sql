-- Synthetic lots and a lot rule (0029). SEC-012: no production data, masked or otherwise.
--
-- 0070 states stock without posting it, so no lot began with it. Each balance above zero gets
-- the opening lot ADR-0037 §5 gives stock already held: of unknown expiry, dated the business
-- day of the decision that last moved it, and stamped with that decision. FA-001's chicken is
-- below zero, and has none: the lots hold only the stock above zero.
--
-- One lot rule: chicken strips (SF-CHK-STRIPS), made by 0088's recipe, keep 3 days and are told
-- about a day before. Set by the administrator. A batch of strips — pgTAP 220's, db-check's —
-- needs it, and its lot expires three days after its day. Nothing bought has a rule, so no
-- seeded purchase receipt states an expiry; pgTAP 230 sets one where it needs one.
--
-- A seed states a position rather than replaying a history through the routes, as 0070 does:
-- the routes' recorded_at would be now(), and the logs are append-only, so 0090 could not
-- freeze it. db-check's lot-rules-match-their-decisions and stock-lots-match-their-ledger prove
-- the position obeys the logs.
--
-- Fixed identifiers: the decision …6701, the lots …68NN. None contains '0000000e', the
-- db-fixtures pattern. EVERY TIMESTAMP IS LITERAL, recorded_at included.

insert into erp.lot_rule_decision (
  decision_id, kind, item_id, warning_days, shelf_life_days, reason, actor_id, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-000000006701', 'lot_rule_set', '01936f00-0000-7000-8000-000000004102', 1, 3,
   'Synthetic: strips keep three days chilled.', '01936f00-0000-7000-8000-000000000900',
   timestamptz '2026-10-01 03:00:00+00', timestamptz '2026-10-01 03:00:00+00');

insert into erp.lot_rule (item_id, warning_days, shelf_life_days, as_of_decision_id, updated_at) values
  ('01936f00-0000-7000-8000-000000004102', 1, 3, '01936f00-0000-7000-8000-000000006701', timestamptz '2026-10-01 03:00:00+00');

insert into erp.stock_lot (
  lot_id, facility_id, item_id, code, begun_on, expires_on, begun_by_entry_id, opening_quantity, on_hand,
  as_of_decision_id, created_at, updated_at
) values
  -- WH-001
  ('01936f00-0000-7000-8000-000000006801', '01936f00-0000-7000-8000-000000000403', '01936f00-0000-7000-8000-000000004105',
   'CL-SANITISER-260928-1', date '2026-09-28', null, null, 40, 40, '01936f00-0000-7000-8000-000000005706',
   timestamptz '2026-09-28 09:00:00+00', timestamptz '2026-09-28 09:00:00+00'),
  ('01936f00-0000-7000-8000-000000006802', '01936f00-0000-7000-8000-000000000403', '01936f00-0000-7000-8000-000000004103',
   'FP-COLA-330-260927-1', date '2026-09-27', null, null, 1014, 1014, '01936f00-0000-7000-8000-000000005704',
   timestamptz '2026-09-27 06:10:00+00', timestamptz '2026-09-27 06:10:00+00'),
  ('01936f00-0000-7000-8000-000000006803', '01936f00-0000-7000-8000-000000000403', '01936f00-0000-7000-8000-000000004104',
   'PK-MEAL-BOX-M-260925-1', date '2026-09-25', null, null, 500, 500, '01936f00-0000-7000-8000-000000005701',
   timestamptz '2026-09-25 03:30:00+00', timestamptz '2026-09-25 03:30:00+00'),
  ('01936f00-0000-7000-8000-000000006804', '01936f00-0000-7000-8000-000000000403', '01936f00-0000-7000-8000-000000004101',
   'RM-CHK-BREAST-260926-1', date '2026-09-26', null, null, 121.5, 121.5, '01936f00-0000-7000-8000-000000005703',
   timestamptz '2026-09-26 07:05:00+00', timestamptz '2026-09-26 07:05:00+00'),
  ('01936f00-0000-7000-8000-000000006805', '01936f00-0000-7000-8000-000000000403', '01936f00-0000-7000-8000-000000004110',
   'RM-FRYING-OIL-260925-1', date '2026-09-25', null, null, 108, 108, '01936f00-0000-7000-8000-000000005701',
   timestamptz '2026-09-25 03:30:00+00', timestamptz '2026-09-25 03:30:00+00'),
  ('01936f00-0000-7000-8000-000000006806', '01936f00-0000-7000-8000-000000000403', '01936f00-0000-7000-8000-000000004111',
   'RM-RICE-260925-1', date '2026-09-25', null, null, 100, 100, '01936f00-0000-7000-8000-000000005701',
   timestamptz '2026-09-25 03:30:00+00', timestamptz '2026-09-25 03:30:00+00'),
  -- FA-001: the strips. The chicken is below zero, and has no lot.
  ('01936f00-0000-7000-8000-000000006807', '01936f00-0000-7000-8000-000000000404', '01936f00-0000-7000-8000-000000004102',
   'SF-CHK-STRIPS-260929-1', date '2026-09-29', null, null, 172, 172, '01936f00-0000-7000-8000-000000005707',
   timestamptz '2026-09-29 05:10:00+00', timestamptz '2026-09-29 05:10:00+00');
