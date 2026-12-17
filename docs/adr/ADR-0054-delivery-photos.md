# ADR-0054 — Delivery photos: what arrived short or damaged, kept with its receipt

- **Status:** Proposed. One table, three routes, no capability of its own
- **Date:** 2026-12-16
- **Requirements:** INV-014 · INV-P07 · SEC-004 · SEC-008 · IAM-006 · PRG-014
- **Related:** ADR-0034 · ADR-0030 · ADR-0050 ·
  `supabase/migrations/20261216004500_delivery_photos.sql` (0045) ·
  `supabase/tests/450_delivery_photos_test.sql` · `apps/console/src/delivery-photos.ts`

## Context

Gap 37 of the feature comparison (Wave 2 of `docs/program/feature-gap-plan.md`): the warehouse let
a branch attach photos when it received an order, so a short or damaged delivery could be shown to
the supplier rather than described. Module 10 (ADR-0034) records what was short and damaged on each
receipt line; it keeps no picture. The owner answered on 2026-12-16 that photos are kept 90 days and
then purged by the owner, never automatically, as the bell's notifications are (ADR-0030, N3).

## Decision

1. **P1. A photo belongs to a receipt, not to an order.** `erp.delivery_photo` names its order,
   the receipt decision it shows (`order_received`, bound by a composite key to the decision log),
   its place 1 to 3 on that receipt, its type, its bytes, their SHA-256, who added it and when.
   A reversed receipt keeps its photos, listed as of a receipt since reversed; the receipt made
   again takes its own three.
2. **P2. Only a problem is photographed.** `erp.add_delivery_photo()` takes a photo only for the
   receipt standing on the order, and only where some line was short or damaged
   (`delivery_photo_of_a_problem`). A delivery that arrived whole needs no evidence.
3. **P3. The branch side adds, whoever reads the order sees.** Adding needs write on
   `ordering.branch_orders` at the order's branch, or organisation-wide (0026's branch side,
   `branch_order_acted_at_its_branch`); no position is asked, since the photo is taken after the
   receipt that already proved the phone was there. Listing and opening a photo need read on
   the order where it is read, so the supplier side sees what the branch showed.
4. **P4. Kept 90 days, then purged by the owner.** A photo is never changed; it cannot be deleted
   before 90 days, nor truncated, by the runtime or the owner (`delivery_photo_is_fixed`,
   `delivery_photo_is_kept_90_days`). Nothing deletes one on a schedule: the purge is the owner's
   act, as for notifications.
5. **P5. Small, and what it says it is.** At most 1 MiB, JPEG, PNG or WebP, checked by the first
   bytes as well as the stated type (`delivery_photo_is_small`, `delivery_photo_is_an_image`).
   The console shrinks a photo to 1600 pixels on its longest side and re-encodes it as JPEG before
   sending. Re-encoding also leaves behind what the camera wrote into the file, its place included
   (SEC-008): no position is kept, as ADR-0034 B5 requires of a branch order.
6. **Kept in the database, not a storage bucket.** Three photos of up to 1 MiB per receipt, and only
   for problems, is small; a bytea column keeps a photo under the same append-only guards, grants
   and backups as the receipt it shows, and needs no second credential at the edge. Should volume
   grow, moving the bytes to a private bucket keyed by the same id is a later migration.
   **The owner chose this on 2026-12-17: photos are kept in the database, as built.**
7. **A retry is a retry.** A photo is named by its own id; a second add under it is answered on
   `delivery_photo_pkey`, raised by the route after an advisory lock, which the edge answers as
   already recorded.

## Edge and console

`GET /branch-orders/{id}/photos`, `GET /branch-orders/{id}/photos/{photo_id}` (base64; a photo of
another order is answered as missing) and `POST /branch-orders/{id}/photos` (base64, at most
1 MiB decoded). The order page lists an order's photos where any exist or one may be added, opens
each only when asked, and offers Add a photo only where P2 and P3 allow, three at most. A lost add
is known by its own id.

## Consequences

- A branch can show the supplier what went wrong, and the record holds it for at least 90 days.
- Photos make the database larger; the cap and the problem-only rule bound it.
- The owner's purge after 90 days is a manual act still to be written down as a runbook step.
