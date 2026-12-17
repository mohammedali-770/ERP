# Architecture decision records

One file per decision. A decision is recorded here when it is expensive to
reverse, when it constrains later work, or when someone six months from now would
otherwise have to guess why the system is shaped this way.

**Status values**

| Status | Meaning |
|---|---|
| `Proposed` | Written up, not yet decided. Carries a recommendation. |
| `Accepted` | Decided. Binding on implementation. |
| `Superseded by ADR-NNNN` | Replaced. Kept for the record; never deleted. |
| `Rejected` | Considered and declined, with the reasoning kept. |

Most ADRs here are **Proposed**. The PRD requires architecture and hosting
decisions to be approved by executive management after a costed study
(PRG-010, PRG-011), so this repository proposes; it does not decide.

**Coverage of the PRD's open decisions.** Section 10.2 of the PRD lists twelve
open decisions, `OPN-001` to `OPN-012`. Each maps to an ADR below, and
`npm run req:lint` fails if one stops being referenced.

| PRD decision | ADR | Subject |
|---|---|---|
| OPN-001 | [ADR-0002](./ADR-0002-hosting-and-data-residency.md) | Central hosting model and Saudi data residency |
| OPN-002 | [ADR-0009](./ADR-0009-rpo-rto-tiers.md) | Recovery point and recovery time targets |
| OPN-003 | [ADR-0004](./ADR-0004-branch-runtime-and-deployment.md) | iPad-only, Windows POS, or iPad plus controller |
| OPN-004 | [ADR-0008](./ADR-0008-payment-provider-and-terminal.md) | mada terminal integration method and provider |
| OPN-005 | [ADR-0001](./ADR-0001-repository-structure.md) | Repository structure |
| OPN-006 | [ADR-0010](./ADR-0010-lazywait-coexistence.md) | Lazywait data feed into the ERP before 2028 |
| OPN-007 | [ADR-0011](./ADR-0011-historical-migration-scope.md) | Historical migration scope and retention |
| OPN-008 | [ADR-0011](./ADR-0011-historical-migration-scope.md) | Branch cutover sequence from 1 January 2028 |
| OPN-009 | [ADR-0012](./ADR-0012-cross-brand-data-sharing.md) | Cross-brand sharing rules by data type |
| OPN-010 | [ADR-0007](./ADR-0007-kitchen-readiness-workflow.md) | Kitchen station and partial-readiness barcode workflow |
| OPN-011 | [ADR-0013](./ADR-0013-social-connectors.md) | Social-platform connector availability |
| OPN-012 | [ADR-0014](./ADR-0014-employee-app-scope.md) | Employee-app additions beyond confirmed functions |

**Decisions this programme added.** These are not in the PRD's list but are just
as hard to reverse, and were surfaced during F0 architecture work.

| ADR | Subject |
|---|---|
| [ADR-0003](./ADR-0003-event-sourced-core.md) | Append-only event log as the system of record |
| [ADR-0005](./ADR-0005-identifiers-and-idempotency.md) | Device-minted identifiers as idempotency keys |
| [ADR-0006](./ADR-0006-zatca-egs-granularity.md) | ZATCA EGS unit granularity and offline invoicing |
| [ADR-0015](./ADR-0015-estate-consolidation.md) | Relationship between the ERP and the existing estate |
| [ADR-0016](./ADR-0016-call-centre-integration.md) | The reachable PBX surface, and designing for a platform that restarts |
| [ADR-0017](./ADR-0017-ratings-and-feedback.md) | What ratings are for, and what they must never automatically do |
| [ADR-0018](./ADR-0018-erp-database-home.md) | Where the ERP's database lives, and why not beside the live inbox |
| [ADR-0019](./ADR-0019-vertical-slice-before-layers.md) | Prove one order end to end before building breadth |
| [ADR-0020](./ADR-0020-consolidation-direction.md) | The warehouse system and the ERP stay in two databases — superseded by ADR-0021 |
| [ADR-0021](./ADR-0021-one-project.md) | One project: the warehouse system is rebuilt into the ERP |
| [ADR-0022](./ADR-0022-identity-and-authentication.md) | Identity is `erp`-native, and the runtime never reads a credential |
| [ADR-0023](./ADR-0023-edge-functions-hold-the-erp-credential.md) | Edge functions hold the ERP's database credential |
| [ADR-0024](./ADR-0024-item-master-and-units.md) | One item master, and conversions that cannot be read two ways |
| [ADR-0025](./ADR-0025-sessions-and-the-edge-layer.md) | Sessions, and an edge layer in which a caller cannot name the actor |
| [ADR-0026](./ADR-0026-suppliers.md) | Suppliers, and what each one sells, named down to the pack |
| [ADR-0027](./ADR-0027-transfer-prices.md) | Transfer prices: what a branch is charged for a pack, from when |
| [ADR-0028](./ADR-0028-facilities-and-branch-areas.md) | Facilities: branches made a master, and the area a branch worker orders from |
| [ADR-0029](./ADR-0029-stock-ledger.md) | Stock: a ledger at each warehouse and factory, posted through one seam |
| [ADR-0030](./ADR-0030-notifications.md) | Notifications: an in-app bell, rung by the records people can open |
| [ADR-0031](./ADR-0031-stock-alerts.md) | Stock alerts: a minimum per item at a facility, and the bell when stock falls to it |
| [ADR-0032](./ADR-0032-purchase-orders.md) | Purchase orders and receipts: one order per receiving facility, approved above a limit by someone else, received through the stock ledger |
| [ADR-0033](./ADR-0033-ordering-setup.md) | Ordering setup: which facility supplies an item, when it stops taking today's orders, and each branch's par |
| [ADR-0034](./ADR-0034-branch-orders.md) | Branch orders: what a branch asks its warehouse or factory for, what is sent, and what arrives |
| [ADR-0035](./ADR-0035-branch-order-reports.md) | Branch order reports: what each branch received, and what it came to |
| [ADR-0036](./ADR-0036-recipes-and-production.md) | Recipes and production: what a factory item is made of, and what a batch made and used |
| [ADR-0038](./ADR-0038-opening-stock-import.md) | Opening stock import: what a warehouse or factory holds on its first day, from a file |
| [ADR-0039](./ADR-0039-till-sales.md) | Till sales: what each branch sold, imported from its tills, and what it should have used |
| [ADR-0040](./ADR-0040-home-cards.md) | Home cards: what is waiting for each person, where they work |
| [ADR-0041](./ADR-0041-cash-purchases-and-the-day.md) | The daily factory sheet: cash purchases, and the day read from the ledger |
| [ADR-0042](./ADR-0042-costing-and-valuation.md) | Costing and valuation: what each item's stock is worth, at its moving average |
| [ADR-0043](./ADR-0043-person-preferences.md) | Person preferences: a person's own language and favourite screens |
| [ADR-0070](./ADR-0070-role-administration.md) | Role administration: roles an administrator makes, and the permissions they carry |
| [ADR-0050](./ADR-0050-losses-and-value-on-a-day.md) | Losses at cost, and stock value on a day |
| [ADR-0051](./ADR-0051-ordering-help.md) | Ordering help: quick fill, suggested purchase orders, the production plan |
| [ADR-0052](./ADR-0052-returns-to-a-supplier.md) | Returns to a supplier, against the receipt the goods came in on |
| [ADR-0053](./ADR-0053-management-figures.md) | The administrator and CFO dashboard: this month against the same days last month |
| [ADR-0054](./ADR-0054-delivery-photos.md) | Delivery photos: what arrived short or damaged, kept with its receipt |
| [ADR-0060](./ADR-0060-finance-foundation-and-supplier-invoices.md) | Finance: one foundation for payables, and supplier invoices checked three ways |
| [ADR-0061](./ADR-0061-payment-requests.md) | Payment requests: the CFO approves, and a payment is marked paid by hand |
| [ADR-0062](./ADR-0062-payment-changes.md) | Payment changes: adjustments and payments taken back, only as the CFO approves |
| [ADR-0063](./ADR-0063-possible-repeated-payments.md) | Possible repeated payments: an invoice like another is approved for payment only once checked |
| [ADR-0064](./ADR-0064-supplier-statement-check.md) | Supplier statement check: a statement typed in, checked line by line against the ERP |
| [ADR-0065](./ADR-0065-recurring-payments-and-payables-calendar.md) | Recurring payments and the payables calendar: rent and the like raise their own requests |
| [ADR-0066](./ADR-0066-expense-categories-and-cost-centres.md) | Expense categories and cost centres: every payment names what it is spent on |
| [ADR-0067](./ADR-0067-monthly-budgets.md) | Monthly budgets by cost centre and expense category: the CFO approves, going over only warns |
| [ADR-0068](./ADR-0068-petty-cash-boxes.md) | Petty cash boxes: one keeper at a facility, a fixed float and a cap the CFO approves, receipts that count against budgets |
| [ADR-0080](./ADR-0080-branch-business-day-and-branch-stock.md) | Branch stock: a branch's business day ends at its closing time |
| [ADR-0090](./ADR-0090-drivers-and-deliveries.md) | Drivers and deliveries: who carries a branch order, in what order, loaded and delivered |
| [ADR-0100](./ADR-0100-teams-and-messages.md) | Teams and messages: people write to each other, and to a team, inside the ERP |
| [ADR-0101](./ADR-0101-requests.md) | Requests: work asked of one person, with a day it is due |
| [ADR-0102](./ADR-0102-people-on-the-bell.md) | People on the bell: messages and requests, and each person's choices |
| [ADR-0103](./ADR-0103-approvals-on-the-bell.md) | Approvals on the bell: what waits for an approval, and the answer |
| [ADR-0104](./ADR-0104-calendar.md) | Calendar: private and shared entries, and invitations a person answers |
| [ADR-0110](./ADR-0110-maintenance-jobs.md) | Maintenance jobs: a problem reported where it is, given to a technician, done and closed |
| [ADR-0111](./ADR-0111-maintenance-schedules.md) | Preventive maintenance schedules: repeating work that raises its job when it falls due |
| [ADR-0112](./ADR-0112-maintenance-licenses.md) | Licenses and documents: what a facility must hold, when it runs out, and its renewal job |
| [ADR-0113](./ADR-0113-maintenance-assets.md) | Vehicles and equipment: a register of what is maintained, and the jobs about each |
| [ADR-0114](./ADR-0114-maintenance-spare-parts.md) | Spare parts: ordinary stock handed over for a maintenance job |
| [ADR-0115](./ADR-0115-maintenance-contractor-bills.md) | Contractor bills: an outside contractor's bill, recorded on the maintenance job |
| [ADR-0116](./ADR-0116-supplier-invoice-on-a-bill.md) | A supplier invoice that stands on a contractor's bill, so the bill is paid as any invoice |
| [ADR-0117](./ADR-0117-maintenance-costs.md) | What maintenance cost, job by job: parts at their stock cost, contractors' bills as billed |
| [ADR-0120](./ADR-0120-lazywait-sales-pull.md) | Till sales pulled from Lazywait each night, through its MCP server |
| [ADR-0121](./ADR-0121-lazywait-staff-sync.md) | Staff kept in step with Lazywait each night, through its MCP server |
| [ADR-0130](./ADR-0130-first-release-on-the-staging-project.md) | The first release runs on the staging project, started once clean and never reset |
| [ADR-0140](./ADR-0140-lazywait-supplier-sync.md) | Suppliers kept in step with Lazywait each night, through its MCP server |
| [ADR-0141](./ADR-0141-lazywait-raw-material-review.md) | Lazywait's raw materials, read each night and confirmed by the item keeper |
| [ADR-0146](./ADR-0146-lazywait-menu-items.md) | Lazywait's menu items, ready for mapping before they first sell |
