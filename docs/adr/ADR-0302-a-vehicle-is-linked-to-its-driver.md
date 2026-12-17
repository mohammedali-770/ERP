# ADR-0302 — A vehicle is linked to its usual driver

- **Status:** Proposed. Built as part of the Spicy Meal merge (Phase E), which the owner approved
  on 2026-12-17. Nothing new to switch on: it goes with maintenance.
- **Date:** 2026-12-17
- **Requirements:** AST-001 · IAM-006 · IAM-008
- **Related:** ADR-0113 (vehicles and equipment) · ADR-0090 (drivers) ·
  `supabase/migrations/20261219500200_vehicle_driver.sql` · `supabase/tests/3020_vehicle_driver_test.sql`

## Context

The Spicy Meal ERP links each vehicle to the driver who drives it. ADR-0113's vehicles kept a plate
number but no driver, so a job about a van could not say whose van it was.

## Decision

1. A vehicle's usual driver is part of the asset as it stands, set on every asset decision like the
   rest of it (`driver_id` on `erp.maintenance_asset_decision` and `erp.maintenance_asset`). It is
   stated on every set, `null` for none, never read from its absence.
2. Only a vehicle has a driver (`maintenance_asset_driver_is_a_vehicles`). The person must be active
   and a driver as ADR-0090 defines one (`erp.is_driver()`), when set
   (`maintenance_asset_driver_is_a_driver`).
3. Retiring a vehicle carries its driver on unchanged.
4. Whom a supervisor may choose is read through `erp.maintenance_asset_drivers()`, under the same
   right that sets assets (`maintenance.jobs` approve at the facility), since a supervisor holds no
   delivery right to read the drivers' list with.
5. A driver who later stops being one stays named on the vehicle: the link is what was decided, and
   the vehicle's next change states it again.
6. Over the edge, `driver_id` is a uuid or `null` and missing is a 400; `GET
   /maintenance/asset-drivers?facility_id=` lists the choices. The console offers the choice only
   for a vehicle and sends `null` for equipment, whatever was chosen before the kind changed.

## Consequences

- `erp.set_maintenance_asset()` gains `p_driver_id`; its old signature is dropped.
- `db:check`'s `maintenance-assets-match-their-decisions` compares the driver too.
- Nothing about deliveries changes: a delivery still names its driver, not a vehicle.
