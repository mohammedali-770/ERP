-- Synthetic recipes (0028). SEC-012: no production data, masked or otherwise.
--
-- One item's history, every state a version can be in. Chicken strips (SF-CHK-STRIPS), made at
-- FA-001 by the tray of 40:
--
--   …6601  from 1 October 2026: 4 kg of chicken breast and 0.5 l of frying oil a tray. Set by
--          the administrator for the organisation. SUPERSEDED by …6602, and still the version a
--          batch made in October was made by (P1).
--   …6602  from 1 November 2026: 4.5 kg of chicken breast, by the kilogram, and 0.5 l of oil.
--          Set ahead, on 20 October, by the factory manager at FA-001. IN FORCE.
--   …6603  from 1 January 2027: 18 kg of chicken breast in cartons of 10 — 1.8 cartons — and
--          2 l of oil for four trays. Set ahead and WITHDRAWN before its moment: a version
--          set ahead is taken back, never one in force.
--
-- No batch is seeded. A batch moves FA-001's stock, so batches are made through the routes by
-- pgTAP 220 and db-check, never stated here, and 0070's balances stay the sums of its ledger.
--
-- A seed states a position rather than replaying a history through the routes, as 0070 and
-- 0087 do: the routes' recorded_at would be now(), and the log is append-only, so 0090 could
-- not freeze it. db-check's recipes-match-their-decisions proves the position obeys the log.
--
-- Fixed identifiers: decisions …65NN, versions …66NN. None contains '0000000e', the
-- db-fixtures pattern. EVERY TIMESTAMP IS LITERAL, recorded_at included.

insert into erp.recipe_decision (
  decision_id, kind, recipe_id, item_id, yield_unit_id, unit_key, factor, yield_quantity, yield_base, effective_from,
  status, facility_id, reason, actor_id, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-000000006501', 'recipe_set', '01936f00-0000-7000-8000-000000006601',
   '01936f00-0000-7000-8000-000000004102', '01936f00-0000-7000-8000-000000004207', 'tray', 40, 1, 40,
   timestamptz '2026-10-01 03:00:00+00', 'active', null, 'Synthetic: the strips as the factory makes them.',
   '01936f00-0000-7000-8000-000000000900', timestamptz '2026-10-01 03:00:00+00', timestamptz '2026-10-01 03:00:00+00'),
  ('01936f00-0000-7000-8000-000000006502', 'recipe_set', '01936f00-0000-7000-8000-000000006602',
   '01936f00-0000-7000-8000-000000004102', '01936f00-0000-7000-8000-000000004207', 'tray', 40, 1, 40,
   timestamptz '2026-11-01 03:00:00+00', 'active', '01936f00-0000-7000-8000-000000000404',
   'Synthetic: thicker strips from November.',
   '01936f00-0000-7000-8000-000000000908', timestamptz '2026-10-20 08:00:00+00', timestamptz '2026-10-20 08:00:00+00'),
  ('01936f00-0000-7000-8000-000000006503', 'recipe_set', '01936f00-0000-7000-8000-000000006603',
   '01936f00-0000-7000-8000-000000004102', '01936f00-0000-7000-8000-000000004207', 'tray', 40, 4, 160,
   timestamptz '2027-01-01 03:00:00+00', 'active', '01936f00-0000-7000-8000-000000000404',
   'Synthetic: a four-tray batch from the new year.',
   '01936f00-0000-7000-8000-000000000908', timestamptz '2026-11-20 08:00:00+00', timestamptz '2026-11-20 08:00:00+00'),
  ('01936f00-0000-7000-8000-000000006504', 'recipe_withdrawn', '01936f00-0000-7000-8000-000000006603',
   '01936f00-0000-7000-8000-000000004102', '01936f00-0000-7000-8000-000000004207', 'tray', 40, 4, 160,
   timestamptz '2027-01-01 03:00:00+00', 'withdrawn', null, 'Synthetic: the new year''s batch size is not decided.',
   '01936f00-0000-7000-8000-000000000900', timestamptz '2026-11-21 08:00:00+00', timestamptz '2026-11-21 08:00:00+00');

insert into erp.recipe (
  recipe_id, item_id, yield_unit_id, unit_key, factor, yield_quantity, yield_base, effective_from, status,
  as_of_decision_id, created_at, updated_at
) values
  ('01936f00-0000-7000-8000-000000006601', '01936f00-0000-7000-8000-000000004102', '01936f00-0000-7000-8000-000000004207',
   'tray', 40, 1, 40, timestamptz '2026-10-01 03:00:00+00', 'active', '01936f00-0000-7000-8000-000000006501',
   timestamptz '2026-10-01 03:00:00+00', timestamptz '2026-10-01 03:00:00+00'),
  ('01936f00-0000-7000-8000-000000006602', '01936f00-0000-7000-8000-000000004102', '01936f00-0000-7000-8000-000000004207',
   'tray', 40, 1, 40, timestamptz '2026-11-01 03:00:00+00', 'active', '01936f00-0000-7000-8000-000000006502',
   timestamptz '2026-10-20 08:00:00+00', timestamptz '2026-10-20 08:00:00+00'),
  ('01936f00-0000-7000-8000-000000006603', '01936f00-0000-7000-8000-000000004102', '01936f00-0000-7000-8000-000000004207',
   'tray', 40, 4, 160, timestamptz '2027-01-01 03:00:00+00', 'withdrawn', '01936f00-0000-7000-8000-000000006504',
   timestamptz '2026-11-20 08:00:00+00', timestamptz '2026-11-21 08:00:00+00');

insert into erp.recipe_line (recipe_id, line_no, item_unit_id, item_id, unit_key, factor, quantity, base_quantity) values
  ('01936f00-0000-7000-8000-000000006601', 1, '01936f00-0000-7000-8000-000000004201', '01936f00-0000-7000-8000-000000004101',
   'kg', 1, 4, 4),
  ('01936f00-0000-7000-8000-000000006601', 2, '01936f00-0000-7000-8000-000000004223', '01936f00-0000-7000-8000-000000004110',
   'l', 1, 0.5, 0.5),
  ('01936f00-0000-7000-8000-000000006602', 1, '01936f00-0000-7000-8000-000000004201', '01936f00-0000-7000-8000-000000004101',
   'kg', 1, 4.5, 4.5),
  ('01936f00-0000-7000-8000-000000006602', 2, '01936f00-0000-7000-8000-000000004223', '01936f00-0000-7000-8000-000000004110',
   'l', 1, 0.5, 0.5),
  ('01936f00-0000-7000-8000-000000006603', 1, '01936f00-0000-7000-8000-000000004203', '01936f00-0000-7000-8000-000000004101',
   'carton', 10, 1.8, 18),
  ('01936f00-0000-7000-8000-000000006603', 2, '01936f00-0000-7000-8000-000000004223', '01936f00-0000-7000-8000-000000004110',
   'l', 1, 2, 2);
