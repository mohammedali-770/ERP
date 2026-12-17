# Open questions

Decisions the PRD does not settle, surfaced during F0. Each is **cheap now and
expensive later**, which is why they are recorded rather than left to be discovered
during implementation.

These extend the PRD's own twelve open decisions (OPN-001..012), which are tracked
in [`../adr/README.md`](../adr/README.md).

Format: question · who decides · when it gets expensive.

---

## Q-01 — Are receipt numbers per-device or branch-gapless?

**Decides:** Finance · **Expensive after:** first production branch

The design mints human-readable order numbers as per-device sequences, so three
iPads never collide without coordinating. A **gapless per-branch** sequence needs
a branch coordinator and is incompatible with pure iPad-only offline operation.

ZATCA's own gapless requirement is satisfied separately by the per-EGS invoice
counter (ADR-0006), so **this is a finance preference, not a compliance
constraint** — but changing it after branches are live means renumbering history.

---

## Q-02 — What happens when a B2B customer wants a tax invoice during an outage?

**Decides:** Finance and Product Owner · **Expensive after:** F1 UAT

Standard B2B invoices require ZATCA clearance *before* issuance, so they cannot be
issued offline. Simplified B2C invoices report within 24 hours and are fine.

The PRD (PAY-016, PAY-017) reads as though all document types behave alike. They do
not. Someone must decide whether an offline B2B request queues or is refused, and
what the cashier is told to say. This is a customer-facing policy, not an
engineering detail.

Related: ADR-0006, B-02.

---

## Q-03 — Does "void" win over "add" on concurrent order edits?

**Decides:** Operations and Finance · **Expensive after:** F1 build

When two devices edit one order during a partition, the merge rule decides the
bias. **"Void wins" means under-charging rather than charging customers for items
they cancelled.**

Defensible, and the recommended default — but it is a business policy that should
be signed off, not absorbed as an implementation accident.

---

## Q-04 — LAN printers, not Bluetooth?

**Decides:** IT and Operations · **Expensive after:** hardware procurement

A LAN thermal printer is reachable from all three iPads, which is the precondition
for print-job failover between devices. **Bluetooth pairing is effectively
one-to-one and eliminates failover entirely.**

Cheap to decide now. An estate-wide swap later.

---

## Q-05 — Does the acquirer's terminal support query-by-reference?

**Decides:** Finance, during provider selection · **Expensive after:** provider contract

The single most important question in payment provider selection. See B-01 and
ADR-0008. If the answer is no, the operational cost of human attestation must be
priced into the business case before signing, not discovered afterwards.

---

## Q-06 — Is `business_date` set at shift open?

**Answered 2026-12-16 by the owner, for branch stock: a branch's business day ends at
the branch's closing time**, so a branch open past midnight keeps one business day until
it closes. Each branch gets a closing time. Recorded in
[`feature-gap-plan.md`](./feature-gap-plan.md) (decision 2); the ADR for branch stock
(wave 3) states the rule exactly: [ADR-0080](../adr/ADR-0080-branch-business-day-and-branch-stock.md),
built 2026-12-16 (migration 0070). A closing time before noon is after midnight; the closing
moment belongs to the day it closes; a moment is dated by the closing time in force then. **A
count entered after closing (W3-A, answered 2026-12-16):** it closes the last day the branch
closed, automatically, if entered within 6 hours of that close, and is refused later (migration
0071, ADR-0080's step 2 addendum). **Waste at a branch (W3-B, answered 2026-12-17):** a waste or a
damage at a branch is recorded only with one to three photos (migration 0072, ADR-0080's step 2b
addendum). **Transfers between branches (W3-C, answered 2026-12-17):** what the receiving branch
does not confirm goes back to the sender's stock (migration 0073, ADR-0080's step 2c addendum). **Branch-order deliveries (W3-D, answered
2026-12-17):** what arrived usable goes into the branch's stock automatically when its receipt is
recorded (migration 0074, ADR-0080's step 3a addendum). **Branch usage (W3-E, answered 2026-12-17):** worked out between closing counts, day by day; days with no closing count join the next counted day (migration 0075, ADR-0080's step 3b addendum). **Till sales below zero (W3-F, answered 2026-12-17):** till sales come off branch stock even below zero; the next closing count corrects it (migration 0076, ADR-0080's step 4 addendum). **Branch scorecard (W3-G, W3-H, W3-I, answered 2026-12-17):** stock figures side by side with no combined score; losses added in riyals at the transfer price; read by management only, all branches side by side, on the branch order reports' right (migration 0077, ADR-0080's step 5 addendum).

**Decides:** Finance · **Expensive after:** first month-end close

A branch closing at 02:00 books those sales to the prior business day. Deriving
the business date from calendar midnight is a classic mistake, and unwinding it
means reinterpreting stored history.

The design assumes shift-open. Confirm it.

**Branch stock waits on this** (2026-10-05). The stock ledger dates warehouse and
factory movements by the calendar (Q-22, below), and refuses any branch until this is
answered, so no branch movement is stamped with a day that could later be wrong
([ADR-0029](../adr/ADR-0029-stock-ledger.md) §8, question 6).

---

## Q-07 — Is one person one customer across brands?

**Decides:** Product Owner, with privacy advice · **Expensive after:** second brand launch

PRG-004 requires per-domain cross-brand sharing rules, and OPN-009 defers them. The
customer-identity question is the sharpest one, because it determines whether a
person's order history and personal data cross a brand boundary — a privacy
question under Saudi personal-data requirements, not only a product one.

Related: ADR-0012.

---

## Q-08 — Where is the warehouse system's database?

**Decides:** IT · **Expensive after:** F3 planning starts

See B-04. A question, not a project — but F3 cannot be scoped without it.

---

## Q-09 — What is the actual payment provider state today?

**Decides:** IT and Finance · **Expensive after:** any payment planning

Reconnaissance found one provider configured in the live database in test mode and
disabled, while the operations console ships administration for a different
provider. **Nothing should be planned on top of that ambiguity.** Confirm which is
real before B-01 is even discussed.

---

## Q-10 — Should the paused Supabase projects be archived?

**Decides:** IT · **Expensive after:** never, but they accumulate risk

Three paused projects and several superseded repositories. Confirm abandonment,
export and checksum the data (ADR-0011 principle 2), then archive — so nobody
reads the wrong system a year from now.

Separately: four backup tables in the WhatsApp inbox project have row-level
security disabled. **Corrected 2026-09-20 — this entry understated it twice.**
They are anon-**writable**, not merely readable: `anon` holds insert, update and
delete as well as select. And dropping them is **not** the cheap remedy — a
read-only survey found they are not redundant copies. `inbox_bible_backup_v3`
differs from live in 6 of 12 rows and `inbox_faq_backup_20260913` in 9 of 23, so
they are the only surviving record of what the AI knew and what customers were
told before 13 September. Now tracked as **B-08**, with what to capture first in
[`../estate/inbox-absorption.md`](../estate/inbox-absorption.md).

**Not acted on** — that project is outside this repository's scope, and any
change there is an owner-approved action.

---

## Q-11 — Is whole-order kitchen readiness acceptable for the branches in scope?

**Decides:** Operations · **Expensive after:** F1 UAT

PRN-009 fixes whole-order readiness for the first workflow and defers station-level
readiness (OPN-010). Multi-station kitchens get no partial visibility in F1.
Operations should confirm that is acceptable **before** UAT rather than during it.

Related: ADR-0007.

---

## Q-13 — Who owns the WhatsApp channel: Yeastar, or the existing inbox?

**Decides:** Product Owner · **Expensive after:** either system is wired to customers

The Yeastar PBX ships its own omnichannel messaging — WhatsApp channels, message
sessions, campaigns, templates. The estate **already runs a separate WhatsApp
inbox** with its own knowledge base, FAQ and guardrails.

Two systems can both claim that channel, and a WhatsApp number can only be
connected to one Business API endpoint at a time. Left undecided, this is
discovered as a collision when somebody tries to connect the second one.

Worth noting the existing inbox is the more capable product for customer service;
the PBX's messaging is more useful if the goal is one agent workspace handling
calls and messages together. That is a product decision, not a technical one.

Related: ADR-0013, ADR-0016.

---

## Q-14 — Is the call identifier stored on orders?

**Decides:** Product Owner · **Expensive after:** the first call-centre order

`CC-007` requires reporting **order conversion** — what share of calls became
orders. That needs the call identifier stored **on the order at the moment it is
created**.

It cannot be reconstructed afterwards. A call and an order that happened at
roughly the same time are not evidence that one caused the other, and no amount of
later analysis recovers the link.

This is the same class as `business_date` (Q-06) and the payment reference
derivation: a single field, free to add now, impossible to backfill. The decision
is simply whether to add it — and the answer should almost certainly be yes, even
if conversion reporting is never built, because the cost of being wrong is
asymmetric.

Related: `CC-007`, ADR-0016.

---

## Q-15 — May a human weigh a customer rating in an employee's evaluation?

**Decides:** HR, with the Product Owner · **Expensive after:** the first rating is collected

`RTG-P11` forbids ratings from **automatically** causing any pay, disciplinary,
scheduling or allocation consequence. It deliberately does not answer the next
question: whether a manager may consider them when writing the `HR-014`
evaluation.

That is HR's answer to give, not engineering's. It changes what must be built:

- **If no** — ratings stay a coaching surface, and the employee view is the whole
  feature.
- **If yes** — a rating becomes part of an employment record, and everything that
  implies follows: retention, disclosure to the employee before it is used, the
  challenge process in `RTG-P10` becoming a formal right rather than a courtesy,
  and almost certainly a Saudi labour-law review.

The same owner sets two values that look like configuration and are policy:

| Value | Why it is not an engineering choice |
|---|---|
| Minimum ratings before a score exists (`RTG-P04`) | It decides who is visible at all. `spikes/rating-statistics/` shows 30 works at a 25% response rate; the business decides what it is willing to act on |
| Window for accepting a rating (`RTG-P02`) | Longer collects more and measures memory rather than service |

**Collecting the data first and deciding afterwards is the failure mode.** Once
ratings exist, the pull toward using them for evaluation is strong and the
decision gets made by whoever builds the report.

Related: `RTG-P10`, `RTG-P11`, `HR-014`, ADR-0017.

---

## Q-18 — Is a lab acceptance scenario evidence, or a promise of evidence?

**Decides:** Product Owner, with whoever owns the F0 exit gate · **Expensive after:** the gate is declared on the current reading

`req-lint`'s `evidence-is-producible` rule flags a requirement whose test
references are **all** non-executable spikes — procedures blocked on B-03. It
found five, and its own comment explains why that matters: such a requirement
"counts toward a satisfied F0 gate while being untested by that gate's own
definition", a requirement "wearing the appearance of a tested one".

The rule inspects only `SPIKE-` references. **41 requirements are evidenced
solely by lab scenarios `T-01`…`T-10`, and 16 more by `T-xx` and `UAT-xx`
together — 57 in total, none of which the rule looks at.** Those scenarios need
the HQ lab: `T-01` opens "Setup. Lab branch, 3 POS devices, all four intake
sources active." That lab does not exist yet either.

**There is a defensible distinction, and it is not written down anywhere.** A
blocked spike was meant to produce evidence *at F0*; a lab acceptance scenario is
meant to produce it *during F1 build and acceptance*. If that is the intent, then
57 requirements resting on `T-xx` is correct and expected, and the rule is scoped
exactly right. If it is not the intent, then 41 requirements are in precisely the
position the rule was written to catch and it cannot see them.

**Either answer is fine. Leaving it implicit is not**, because the gate's whole
value is that it means the same thing to everyone reading it — and today the
difference between "blocked" and "not yet" rests on a prefix.

If the distinction is intended, say so in the rule's comment and in
[`../lab/test-plan.md`](../lab/test-plan.md), so the next person does not have to
re-derive it. If it is not, the rule needs to treat an unbuilt lab the way it
treats an unavailable branch.

Related: B-03, `POS-008`, [`../lab/lab-design.md`](../lab/lab-design.md).

---

## Q-17 — Is anyone supposed to be working the inbox's `needs_human` queue?

**Decides:** Owner, with whoever is accountable for inbox operations · **Expensive after:** it already is — 78 people are waiting

`inbox_contacts.needs_human` flags a conversation the AI could not handle. As of
2026-09-21 it is set on **84 contacts, 78 of whom have never received a human
reply**, and no notification has ever been sent to anyone: `last_notified_at` is
null across all 260 contacts and `inbox_push_subscriptions` is empty. Six of them
have logged a complaint. See [B-09](./blocked.md).

The question is not how to fix it. It is **which thing is broken**, and the two
answers have nothing in common:

- **The channel was wired to a person and failed.** Then this is a bug —
  subscriptions were never registered, or registration silently fails — and it is
  fixable in the existing application.
- **It was built and never staffed.** Then nothing is broken in the code, and the
  remedy is someone whose job this is. No amount of engineering produces that.

**Designing a fix before answering this is the failure mode**, because the
plausible-looking technical fix — make push notifications work — does nothing at
all if there was never anyone at the other end to notify.

### What narrows it

**Someone was in the inbox yesterday.** There are 18 human replies, the most
recent 2026-09-20 12:18, reaching 12 customers. So this is not an access problem
and not "nobody opens it" — that person replied to 12 people while 78 flagged
ones sat untouched. Either the flag is not surfaced in the view they use, or
clearing it is nobody's job.

That makes the question cheaper than it looked. It is **not** "does escalation
work", which would need the application source. It is two things a person can
answer in one conversation:

1. **When you open the inbox, do you see which conversations the AI flagged?**
2. **Whose job is it to clear them?**

Both are put to the Owner in
[`enablement/09-inbox-backlog-triage.md`](./enablement/09-inbox-backlog-triage.md).

`inbox_push_subscriptions` carries a `last_error` column and zero rows — a table
built expecting delivery failures to be recorded. **That hints wiring was
intended, and is not evidence it was finished.** The three things that would
settle the technical half — a `pushManager.subscribe()` call, a configured VAPID
key, an insert into that table — are all in the application source, **which is not
in any repository visible from here.**

It also decides something for the ERP. `CRM-007` and `AI-020` both assume an
escalation path to a human exists and can be measured. If the inbox's never
worked, the ERP should not inherit its shape on the assumption that it did.

Related: B-09, B-08, `CRM-007`, `AI-020`, ADR-0018.

---

## Q-16 — Does the ERP get its own Supabase project now, and at what cost? · **ANSWERED**

**Answered 2026-09-20 by the owner. Recorded in [ADR-0018](../adr/ADR-0018-erp-database-home.md).**

Neither of the four options below. A fifth nobody had written down: **run
Supabase locally in Docker, make this repository the source of truth for the
database, and defer buying a hosted project to roughly 6–8 weeks before a launch
no earlier than June 2027.** Nothing is purchased, nothing is paused, and the
live inbox is untouched.

It also unblocked ADR-0003, which was accepted the same day — deferring the
hosted project removed the last reason to keep it open. The first eight
migrations are in `supabase/migrations/`.

The original question and its options are kept below, because the reasoning is
the useful part.

---

**Decides:** Owner · **Expensive after:** the first migration is written

ADR-0002 already decides the lab platform, and B-05 blocks production only — so
an ERP lab project is authorised. It does not exist, because the account is at
the free-tier ceiling: **two active projects per account across every
organisation it owns**, currently `spicy-meal-ordering` and
`whatsapp-inbox-simple`. A separate organisation does not avoid this; the cap
follows the account, not the organisation.

Deferred on 2026-09-20, deliberately rather than by oversight. **An empty project
would buy a name and nothing else:** `supabase/` carries no migrations because
ADR-0003 is still Proposed, so there is nothing to put in it until that is
decided. Deciding ADR-0003 and provisioning the project belong in the same week.

| Option | Cost |
|---|---|
| Upgrade the organisation to a paid plan | A recurring charge, and the project exists the same day |
| Wait for ADR-0003 | Nothing, and nothing is lost — there is no schema to hold |
| Pause an existing project to free a slot | **Do not.** `whatsapp-inbox-simple` runs the live AI customer-service inbox, and `spicy-meal-ordering` is production. Freeing a slot this way stops a working service to save a subscription |
| Reuse `whatsapp-inbox-simple` as the ERP's database | **Investigated 2026-09-20 and recommended against** — ADR-0018. Not a cost question in the end: every new table in `public` is born writable by the anon key, `pg_trgm` in `public` ties the inbox's answer matching to a schema the ERP must avoid, and one instance means one connection pool and one migration ledger that cannot be repaired |

That last row is written down because the error message a future session will see
says "delete, pause or upgrade", and pausing looks like the free option.

Related: ADR-0002, ADR-0003, B-05, `../lab/lab-design.md`.

---

## Q-19 — Where does the PBX tunnel's availability risk get recorded?

**Decides:** Product Owner · **Expensive after:** an availability commitment is
made for anything call-centre shaped

ADR-0016 concluded that reaching the PBX depends on **Yeastar's RAS cloud tunnel**
(`*.ras.yeastar.com`) rather than on a direct address, and said in as many words
that this "belongs in the integration's risk register and in any availability
commitment".

**There is nowhere to put it.** `docs/program/risk-register.md` is a generated
extract of the PRD's ten key risks, carries a do-not-edit-by-hand header, and is
rebuilt by `npm run prd:extract`. Anything written there by hand is erased on the
next run. The nearest existing entry, `R-10`, is about provider lock-in generally
and does not describe a latency-and-availability dependency on a vendor's cloud
relay sitting between us and a system inside our own building.

So the question is which of these the programme wants:

1. A second, hand-maintained register for risks discovered after the PRD — with
   its own identifier space, the way `proposed.yaml` holds requirements that
   originate outside the PRD.
2. An `annotations`-style overlay merged into the generated register, so one
   document still reads as the whole picture.
3. Accept that ADR consequences are where such risks live, and drop the claim in
   ADR-0016 that a register entry is owed.

Recorded rather than guessed, per the standing instruction: an invented risk
identifier would collide with the next `prd:extract` run, and silently picking
option 3 would quietly retire something an ADR says is owed.

Related: ADR-0016, `R-10`, B-07.

---

## Q-20 — Is a free-tier project in Frankfurt the right home for the financial record?

**Decides:** Executive management, on a legal determination · **Expensive after:**
the warehouse data becomes the ERP's opening balance

Established read-only on 2026-10-01: the warehouse system's live database is
`warehouse-factory-system`, ref `dyhkydedckizhxckryvq`, region **`eu-central-1`**
(Frankfurt), Postgres 17, created 2026-09-27, on the **free plan**.

It already holds the business's stock, moving-average costs, supplier invoices,
supplier payments and month-end closes. ADR-0020 proposes it keeps holding them for
as long as the seam exists. So three facts now apply to the authoritative financial
record of a Saudi business:

1. **It is in Germany.** B-05 and the counsel brief establish that `eu-central-1` is
   the only realistic region and that no live Saudi AWS region is available — but that
   analysis was about *where to put* the ERP. This is about data that is already there.
2. **The free plan has no point-in-time recovery.** B-10's remediation and B-11's
   cascade behaviour both turn on this: there is no undo. A deletion that destroys
   attribution is permanent.
3. **PDPL applies to it now**, not after a migration. `pdpl-assessment.md` was written
   about systems this programme would build.

The question is not which region to choose. It is **whether the record stays on a free
plan with no recovery while it is the authoritative one**, and if not, who pays for
what and when. ADR-0018 defers the ERP's own hosted project to roughly April–May 2027;
nothing defers this, because this project already exists and is already in use.

Recorded rather than guessed: the tier decision has a price and a residency
determination attached, and neither is an engineering call. It is **D-6** in the
decision pack.

Related: B-05, B-10, B-11, ADR-0018, ADR-0020, `../compliance/pdpl-assessment.md`.

---

## Q-21 — What holds the `erp_app` credential? · **ANSWERED**

**Answered 2026-10-02 by the owner: Supabase Edge Functions. Recorded in
[ADR-0023](../adr/ADR-0023-edge-functions-hold-the-erp-credential.md).** The edge layer
connects as a dedicated login role holding `erp_app`'s privileges, turns
`erp.verify_pin()` into sessions, and names the actor on every call. The original
question and its options are kept below, because the reasoning is the useful part.


**Decides:** Executive management, at the PRG-010/011 architecture gate · **Expensive
after:** the first module's data layer is written against an assumed answer

Found 2026-10-02 while building identity (ADR-0022). The ERP's privilege model, by
design and enforced by `db:check`:

- `anon`, `authenticated` and `service_role` hold **no USAGE on `erp`**
  (`api-roles-cannot-reach-erp`), so nothing a browser can hold reaches the schema.
- Only `erp_app` (the runtime) and `erp_read` (reporting) can, and both are
  `nologin` roles.

It follows that **PostgREST cannot be the ERP's API.** PostgREST runs every request as
`anon` or `authenticated`, and neither can reach anything in `erp`. Every request from
the console must therefore pass through something server-side that holds a
connection able to act as `erp_app` — and **nothing in the repository names what that
is.** The consolidation plan's Phase 4 step 2 ("data layer rewritten against the ERP's
privilege model") assumes an answer without stating one.

It matters beyond plumbing. 0011's functions check that the actor a caller *names* is
permitted. They cannot check that the named actor is the person actually connected,
because nothing yet connects as a person. The component that holds `erp_app` is the
one that will turn `erp.verify_pin()`'s answer into a session and vouch for the actor
on every call — so it is where IAM-008's "all sign-in attempts" get recorded, where
IAM-010's revocation lives, and where CAP-P11's read-only preview can finally be
enforced by the database rather than by the screen.

Candidates, none chosen:

| | What it is | Cost |
|---|---|---|
| **Edge functions** holding `erp_app` | The warehouse system already signs workers in through one, so the shape is familiar | Deno, per-function deployment, and a credential in each function's environment |
| **A small API service** in `services/` | One process owning sessions and the `erp_app` connection | A server to run, which ADR-0018 has not costed |
| **PostgREST on a second, `erp`-only role** | Keeps generated endpoints | Undoes the revoke in migration `20260920000200`, which `db:check`'s `api-roles-cannot-reach-erp` enforces: an API role would reach `erp` |

Recorded rather than guessed: it is a hosting and architecture decision with a running
cost, and PRG-010/011 put those with executive management.

Related: ADR-0018, ADR-0022, [`consolidation-plan.md`](./consolidation-plan.md) Phase 4.

---

## Q-22 — What is the business day for warehouse and factory operations? · **ANSWERED for stock movements**

**Answered 2026-10-05 by the owner, for stock movements. Recorded in
[ADR-0029](../adr/ADR-0029-stock-ledger.md) as D3 and proposed as INV-P01.**

A warehouse's or a factory's stock movement belongs to **the calendar date, in the
facility's time zone, of the moment it happened**. A movement entered late states that
moment, and is never dated at or before the item's last count. This decides it for
warehouse and factory stock only:

- **Branches are not covered.** A branch's business day opens with its shift (Q-06), so
  no branch holds a stock record until Q-06 is answered.
- **Orders, purchase orders, batches and the daily sheet** are asked again when their
  modules are built, with this answer as the default to confirm. **Purchase orders took
  it (2026-10-07):** an order's business day, and the day its number counts in, is the
  calendar date at its facility of the moment it is raised, and a receipt is a stock
  movement, dated by D3. ADR-0032's question 4 asks the owner to confirm it.
- **The day a branch order is FOR is not its business day (2026-10-08).** Module 9's
  `erp.order_day()` gives the day an order to a supplying facility is for: the date there,
  plus one at or after its cut-off (ADR-0033 §6). That is the warehouse's `for_date`. The
  order's own business day, and the day its number counts in, are still module 10's to
  ask, with D3's answer — the calendar date at its facility of the moment it is placed —
  as the default.

The original question is kept below.

---

**Decides:** Operations, with Finance · **Expensive after:** the first branch-order or
purchase-order schema in Phase 4 stamps a date

Found 2026-10-02 while mapping the warehouse system into Phase 4. Two rules disagree:

- **The warehouse system uses the Riyadh calendar day for everything.** An order's
  `for_date`, order, PO and batch numbers, the daily factory sheet's day and month
  boundaries all come from `private.riyadh_today()` and `private.riyadh_month()`.
- **The ERP's rule is that a business date is set at shift open**, never derived from
  calendar midnight (`erp.facility.tz_name`'s comment in
  `20260920000300_organisation_hierarchy.sql`, and [Q-06](#q-06--is-business_date-set-at-shift-open)).
  That rule was written for branch tills, where a shift crosses midnight.

A warehouse or factory is not a till. Its day may honestly be the calendar day; or the
factory's night shift may need the shift rule too; or the month close may need one rule
for both. Whichever is chosen, it is stamped into every order, purchase order, batch
and daily sheet, so changing it later means re-dating history.

Recorded rather than guessed. It does not affect Phase 4's first module (items carry
no business date) and must be answered before branch orders and purchasing.

Related: Q-06, `consolidation-plan.md` Phase 4.

---

## Q-23 — What keeps a module hidden until operations sign off its process mapping?

**Decides:** Product Owner, with Operations · **Expensive after:** the first Phase 4
module is promoted past `pilot`

Found 2026-10-02 in the review of Phase 4's first module. MFG-012 asks for warehouse
and factory workflows to be migrated "through approved process mapping rather than
copied without review". `inventory.items` lists MFG-012 in its `requirement_refs`, and
its process mapping (`docs/estate/process-mapping-items-and-units.md`) awaits
operations' sign-off. **Nothing connects the two:**

- Nothing reads `requirement_refs`. CAP-P09, which would refuse promotion until a
  requirement's evidence can be produced, is proposed and not built. Even as specified
  it checks producible evidence, and a sign-off by operations is not evidence of that
  kind.
- `erp.decide_capability()` lets any person holding `platform.capability_admin` promote a
  capability at runtime. "Promoted by a reviewed migration" (ADR-0024) is a convention,
  not a constraint.

Until this is answered, the sign-off is a **manual precondition**: the PR that promotes
a module states who in operations approved its process mapping, and when (consolidation
plan, "Each module, every time", step 6).

Options: keep it manual; record sign-offs as data (who, when, which revision of the
mapping) and have `erp.decide_capability()` refuse `pilot` or `enabled` without one; or
refuse runtime promotion past `pilot`, so only a migration can open a module.

**Found 2026-10-06, drafting module 5's switch-on:** a promotion scoped to one facility
cannot be a plain migration. The decision names the facility by its id, facilities are
made at run time, and a rebuild applies migrations before any facility exists. The
drafted migration (closed PR #48) finds the facility by code when applied, and records nothing (with a
warning) where it is absent. That works, but makes a migration's effect depend on run-time
data. If facility pilots become the norm, a reviewed run-time decision may be the better
instrument (ADR-0029's step 6 addendum).

Module 6's switch-on (2026-10-07, closed PR #53, ADR-0030's step 6 addendum) is a second such migration,
for the bell at the same warehouse, and depends on module 5's being merged first. Two
held migrations that must land in order are the pattern this question warns of. And both held files are dated before migrations merged since (0021, and module 7's 0022),
so when they come back each needs a fresh timestamp, later than every merged migration,
stock's before the bell's, or a hosted project would refuse it as out of order.

Module 7's switch-on (2026-10-07, closed PR #58, ADR-0031's step 6 addendum) is a third, for stock alerts
at the same warehouse, after both: it is dated after 0022, and when the other two come
back with fresh timestamps it needs a later one still. Three held migrations in a fixed
order, each re-dated by hand, strengthen the case for a reviewed run-time decision.
Its review found a sharper reason: where the warehouse does not yet exist, each of the
three warns, records nothing and still counts as applied, so it never runs again. A
hosted project's migrations applied before module 4 has made the warehouse would lose
every held pilot with only a warning (ADR-0031's step 6 addendum).

Module 8's switch-on (2026-10-07, closed PR #63, ADR-0032's step 6 addendum) is a fourth, for purchase
orders and their approval limit at the same warehouse, after stock's: dated after 0023, it
too needs a later timestamp than stock's when that comes back. It makes the warehouse's
existence a precondition of its own, and refuses in words a state already recorded there.
Four held migrations in a fixed order, each re-dated by hand and each lost silently if
applied before the warehouse exists, are the case for a reviewed run-time decision made
plainly.

Module 9's switch-on (2026-10-13, closed PR #68, ADR-0033's step 6 addendum) is a fifth, and the first
organisation-wide: item sources, cut-offs and par levels at `pilot` for the whole
organisation, since 0024 sets a source only organisation-wide, and a pilot at named
facilities could neither set nor read a par organisation-wide. Naming no facility does not
free it from run-time data. A source and a cut-off name a warehouse or factory, so it
records nothing, with a warning, where no open one exists, and every rebuild is such a
place. Recorded during a rebuild, it would collide with the seed's states for the suites,
and its decisions, dated `now()` in an append-only log, would make two builds differ. So
even a promotion that names no facility is lost with only a warning if applied too early.
It refuses in words where items are not open organisation-wide. Dated directly after 0024,
it too takes a fresh timestamp when it comes back, later than every migration merged by
then.

It sharpens this question twice. **Its scope is made by run-time decisions:** opened
organisation-wide, the pilot reaches the administrator, whoever the owner's permission
changes reach besides, and every facility with no decision of its own, so each facility the
owner leaves out takes a decision there first, owner-approved. No reviewed way to record
one exists: it is a further migration naming the facility by code, held like this one,
which this then waits on, or a write to the live database. Even then, no decision at a
warehouse or factory keeps it from being named as an item's source, or pars for the items
it supplies from being set organisation-wide (Q-30). **And it meets
a state of its own kind wherever one was ever recorded organisation-wide.** No route
removes a state, so its worded refusal stands until something changes. A database built
from the seed has the seed's: there the file is applied before the seed makes any
facility, by a rebuild or the first push to a fresh project. Anywhere else the file is
withdrawn. That nothing is recorded in production, a recorded `hidden` included, is a
precondition, checked read-only before merging and again before applying.

Related: MFG-012, CAP-P09, ADR-0024, [`consolidation-plan.md`](./consolidation-plan.md)
Phase 4.

---

## Q-24 — How are sign-in attempts limited, and how long is their record kept?

**Decides:** Product Owner, with IT · **Expensive after:** the first deployment of the
sign-in function (ADR-0025)

Found 2026-10-03 in the review of the edge-layer foundation. `erp.sign_in_log` records
every attempt (IAM-008), is append-only, and refuses DELETE and TRUNCATE to every role,
the owner included. **Nothing limits how fast anyone can add to it:**

- The sign-in function needs no credential to call, as sign-in must. A script calling it
  continuously adds one permanent row per call, including for malformed input, which
  the database records rather than refuses. `verify_pin()` prunes its own
  unknown-number counter after a day; nothing prunes this log, by design.
- The five-miss lockout is per employee number, so trying many numbers is never slowed.
  The log records each attempt but not who made it: it holds no source address or
  device. So it cannot tie a burst of attempts to one caller, and it does not meet
  SEC-006's "device and source" for audit records.

Neither matters while nothing is deployed, which is why the foundation shipped without
them. Both need an answer before the first deployment.

**2026-10-15: the owner accepted** deploying the sign-in function to the staging project,
which holds synthetic data only, before this is answered. Production still waits for it.
The repository is public and `supabase/seeds/0015_identity.sql` holds the synthetic
cashiers' PINs in clear, so anyone can sign in to staging as those cashiers, and anyone
can add to staging's `sign_in_log` as fast as described above; only the next rebuild
clears it. The administrator has no seeded PIN; one set on staging by hand lasts until
the next rebuild (`supabase-deployment.md`, "Staging, as built").

Options, which combine:
- Limit attempts per source address at the edge, before the database is called.
- Record a source (for example, a keyed hash of the address the edge saw) and the
  device, once device enrolment exists.
- Partition the log by month and keep a stated number of months. Dropping a
  partition is a reviewed, owner-approved migration, as history rewriting is.
- Record malformed attempts as a counter rather than one row each.

**Answered 2026-12-17 by the owner** (first release, ADR-0130 §5): limit attempts per
source address at the edge **and** record a keyed hash of that address in the log. Built
as 0171: the sign-in function hashes the first `X-Forwarded-For` address with HMAC-SHA-256
under `SIGN_IN_SOURCE_KEY`, and `erp.sign_in()` records the hash on every attempt and,
after 20 failed attempts from one source in 15 minutes, records `throttled` and checks no
PIN until the window passes. Device and log retention (the other two options) stay open
for later; a malformed attempt is still one row.

Related: IAM-008, SEC-006, IAM-P02, ADR-0025, ADR-0022 §2.

---

## Q-25 — How does a history screen say who made an entry?

**Decides:** Product Owner, with Operations · **Expensive after:** staff are created in
bulk, or the first history screen is switched on

Found 2026-10-06 writing the notifications staff testing pack (ADR-0030's step 5
addendum). Every history screen shows who made an entry: items, suppliers, transfer
prices, facilities, a stock card and a stock decision. It shows the person's name only
when it is the reader's own entry, and otherwise **the first eight characters of the
person's id**, with the whole id only as a tooltip: no route the screens call answers
another person's name. But:

- A person's id is a UUIDv7 (ADR-0005), which begins with its creation time. Its first
  eight characters change only about once a minute, so two people created within the same
  minute show the same code. Every synthetic person in the test data does, and staff
  imported in one batch would.
- So "who did this" cannot be answered from the screen, which an override's reason, a
  reversal or a disputed count may need.

Options:
- Show the id's trailing characters, which are random.
- Show the employee number, read when the screen is drawn: it is not a name, but it
  identifies.
- Show the name to readers with a stated need, under a permission of its own.

Related: SEC-006, ADR-0005, ADR-0025.

---

## Q-26 — Should a write in doubt survive leaving its page?

**Decides:** Product Owner, with Operations · **Expected decision:** before the stock or
purchasing modules are switched on

Found 2026-10-07 in review of the purchase-order screens (ADR-0032's step 5 addendum).
When a write's answer is lost, the console offers Retry, which sends the same request, or
Start over, which reads the record first (ADR-0024's addendum of 2026-10-05). Both live in
the page's own state. Leaving the page — another menu entry, the back button, or a switch
of facility, which reloads the session — unmounts the form, and the request in doubt goes
with it. The leave prompt asks first, but a person who confirms and comes back gets a fresh
form with new ids, and may record the same thing again: a stock movement, a count, a new
purchase order or a receipt. Every full-page form behaves this way today.

Options:
- Keep it as it is: the leave prompt names the risk.
- Keep a request in doubt for the session, by facility, and offer Retry or Start over when
  its page is opened again.
- Refuse to leave a page while a request is in doubt, until Retry or Start over has
  settled it.

Related: INV-002, ADR-0005, ADR-0024, PRC-P01, INV-P04.

---

## Q-27 — Should a search find Arabic typed the way people type it?

**Decides:** Product Owner, with Operations · **Expected decision:** before the first
module is switched on

Found 2026-10-08 writing the ordering-setup staff testing pack (ADR-0033's step 5
addendum). Every search by name matches the Arabic exactly as typed. That covers the
database's lists, through `strpos` in 0012 (items), 0016 (suppliers), 0018 (transfer
prices), 0019 (facilities) and 0020 (stock), and the console's own item finder
(`matchItems`, module 9).

Arabic is often typed without its hamza, with a plain alef, or with «ه» for «ة» and «ي»
for «ى». And a word is often typed with its article, as it is said: «الأرز», not «أرز». So
neither «ارز» nor «الأرز» finds anything where the item is «أرز بسمتي»: checked against the
test data, in the database and in the console. Every staff testing pack asks someone to find an
item, a supplier or a facility by name. A participant who types as they would on a phone
meets "No items match", and the pack records a hesitation that belongs to the search, not
to them.

Options:
- Keep it as it is: staff type the stored spelling, or search by code.
- Fold the common variants on both sides of every search: «أ إ آ» to «ا», «ة» to «ه», «ى» to
  «ي», the short vowels dropped, and a leading article («ال», and «بال», «لل» or «وال»)
  dropped from each word. This must be done in the database's searches and in the console's
  alike.
- Keep a folded search name beside each Arabic name, written whenever the name is.

Related: PRG-014.

---

## Q-28 — Should every page's word on a write be about the latest one?

**Decides:** Product Owner · **Expected decision:** before the first module is switched on

Found 2026-10-08 writing the ordering-setup staff testing pack (ADR-0033's step 5
addendum). After a change, a detail page says "Saved." (or "already saved", or "changed by
someone else") above its forms. On most pages, nothing clears that word until the next
write succeeds:
- **A later attempt refused.** Set again and refused, the page showed the earlier "Saved."
  at its top, and the refusal below it, by the form. A participant reads "Saved." first.
- **Another record of the same kind.** A page opened directly from another page of its
  own kind, by an address typed or pasted, keeps the first one's word: a "Saved." from one
  item showed on the next. Moving through a list leaves the page between, and clears it.

Module 9's pages (item sources, cut-offs and par levels) now clear it when a new write is
sent or a value is refused before sending (write.ts, `PageHooks`), and when another record
opens (each page's own load). The other modules' detail pages keep it in both cases:
items, suppliers, transfer prices, facilities, stock alerts and purchase orders. A stock
decision's page keeps it only for another decision's typed address: its one write, a
reversal, leaves no form behind it, and its links go only to the decision it reverses and
the one that reversed it.

Options:
- Keep it: the word describes the last write that succeeded.
- Clear it everywhere when a new write is sent and when another record opens, as module 9
  now does.

Related: ADR-0024, ADR-0033.

---

## Q-29 — Is ordering setup switched on before branch orders?

**Decides:** Product Owner, with Operations · **Expected decision:** before module 9's
switch-on is merged

Found 2026-10-13 in review of module 9's held switch-on (ADR-0033's step 6 addendum). Item
sources, cut-offs and par levels are settings: until module 10 places orders, nothing acts
on them. A par set now is shown on its own pages and nowhere else, and no order is yet
dated by a cut-off. The pack cannot evidence the day an order is for, which module 10
builds, and none of its ten questions asks when the module is switched on. The draft first
put this to the owner as part of the pack's J, which asks only where and for whom.

Options:
- Before module 10: staff enter sources, cut-offs and pars ahead, and module 10 finds them
  in place. They are entered without being used, and may have changed by the time an
  order reads them.
- With module 10: one switch-on, the settings entered when an order first needs them, and
  module 10's own staff testing exercises them both.

Related: INV-014, INV-P05, INV-P06, INV-P07, ADR-0033.

---

## Q-30 — Can a warehouse or factory left out of a pilot still supply items?

**Decides:** Product Owner, with Operations · **Expected decision:** before module 9's
switch-on is merged

Found 2026-10-13 in the third review of module 9's held switch-on (ADR-0033's step 6
addendum). The switch-on opens item sources, cut-offs and par levels organisation-wide, and
a facility the owner leaves out takes a decision of its own. At a branch, both capabilities
hidden close everything there. At a warehouse or factory, hidden, no cut-off is set there
and no par from there, but item sources are not closed: 0024 sets a source
organisation-wide and asks the capability at no facility, so any open warehouse or factory
of the item's brand can be named, and pars for that item set organisation-wide at every
branch the pilot covers. On a scratch database, with ordering setup hidden at the factory,
the administrator made the factory an item's source. Module 10 would route that item's
orders there.

Options:
- Keep it: the administrator names no facility where `ordering.setup` is hidden as an
  item's source, and the merging PR says so.
- Have the source routes refuse, in words, a facility where `ordering.setup` is hidden: a
  new migration, since 0024 is merged, which the switch-on then waits on. Not one where it
  is read-only: a warehouse or factory kept in par levels takes `ordering.setup` read-only,
  and sets pars only for the items it supplies.

Related: INV-P05, INV-P07, ADR-0033, CAP-P02.

---

## Q-31 — Does First Taste hold a licence for FS Albert Arabic?

**Decides:** Owner · **Expected decision:** before the console is shown to staff outside
the team

Found 2026-12-15 while bringing the console into First Taste's visual identity. The
identity guide names two typefaces: Foda Display for English and FS Albert Arabic for
Arabic. Foda came with a note saying it is free for personal and commercial use, and the
console now carries it. FS Albert Arabic came with a note saying it is not a free font and
may be used only with a prior licence. A font served from a website is distributed to
every visitor, so a print licence may not cover it: web use is usually licensed
separately.

Until this is answered the console sets Arabic in Tajawal (SIL Open Font License, from
`@fontsource/tajawal`), the face the company's own envelope design already uses.

Options:
- The company holds a web licence: the font file is added to `apps/console` with the
  licence recorded beside it, and Tajawal stays as the fallback.
- It holds a print licence only, or none: Tajawal stays, or a web licence is bought.

Related: PRG-014.

---

## Q-12 — Who owns each requirement, really?

**Decides:** Product Owner · **Expensive after:** F0 exit gate

`docs/requirements/annotations.yaml` carries a **seeded** initial assignment of
owners and acceptance tests for all 160 F1/P0 requirements, derived from the PRD's
role table. It satisfies the gate mechanically.

It has not been confirmed by the named owners. Module-level test fallbacks in
particular are a starting point, not a coverage claim. **Confirming these is F0
exit work**, and `npm run req:lint -- --gate f0-exit` is what holds the line.
