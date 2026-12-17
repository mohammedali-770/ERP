# ADR-0066 — Expense categories and cost centres: every payment names what it is spent on

- **Status:** Proposed. Built under ADR-0060's foundation (F1 to F6). Whether every payment names
  both, who keeps each list and where a cost centre sits are the owner's (2026-12-17, on four
  cards)
- **Date:** 2026-12-17
- **Requirements:** FIN-009 · CAP-P02 · CAP-P04 · PRG-014
- **Related:** ADR-0060 · ADR-0061 · ADR-0065 · invariants I-6, I-7, I-8 ·
  `supabase/migrations/20261216005600_expense_categories_and_cost_centres.sql` ·
  [`../program/feature-gap-plan.md`](../program/feature-gap-plan.md) (Wave 5, step 5, gap 47)

## Context

Wave 5's step 5, second part: gap 47, "documents, cost centers, expense categories". This ADR
covers the two lists; the documents (an invoice's scanned copy and a payment's proof) follow as
an addendum. The warehouse wrote a free-text "category" on a payment, so nothing could be added
up by what it paid for or where. `erp.cost_centre` (0003) existed as seeded reference data under
a department, with no decision log and no way to add one.

The owner answered four questions, one card each, on 2026-12-17:

1. **Must every payment name an expense category and a cost centre?** **Yes, every payment
   request** — one raised on an invoice, and each one a recurring payment raises (a recurring
   payment carries its own pair).
2. **Who keeps the list of expense categories?** **The accountant** (write on payment
   requests), with no approval of its own.
3. **Who adds cost centres?** **The accountant, like categories.**
4. **Where does a cost centre sit, given most facilities have no departments?** **A facility,
   department optional** — or the whole organisation.

## Decision

### 1. Two lists, each a record of decisions

`erp.expense_category_decision` (kinds `category_set`, `category_retired`) and
`erp.cost_centre_decision` (`cost_centre_recorded`, `cost_centre_set`, `cost_centre_retired`)
each state the whole entry as it then stood; `erp.expense_category` and `erp.cost_centre` are
their projections, stamped. A code is `^[A-Z0-9][A-Z0-9-]{0,19}$`, read upper-cased and
trimmed, unique in its list; names are 1 to 120 characters in each language. **A code never
changes, nor where a cost centre sits**; a set against the stamp read renames it; a retired one
stays retired; nothing is deleted, binding the owner too.

0003's seeded cost centres become `cost_centre_recorded` decisions with no actor, as facilities
older than their log did (ADR-0028); only such a decision may lack one.

### 2. Where a cost centre sits

`erp.cost_centre` gains `facility_id` (null for the organisation), and its `department_id`
becomes optional. A department may be named only with a facility, and only one of that
facility's: a composite key on `(department_id, facility_id)` holds it, so the database refuses
any other pairing by `cost_centre_department_is_its_facilitys`.

### 3. Every payment names both

`erp.payment_request` and `erp.recurring_payment` gain `expense_category_id` and
`cost_centre_id`, both not null; the raise decision states both (a check holds that only a raise
does). `erp.raise_payment_request()` and `erp.set_recurring_payment()` take them after the
reason, and `erp.assert_spend_is_named()` refuses one that does not exist
(`expense_category_exists`, `cost_centre_exists`) or is retired (`expense_category_is_active`,
`cost_centre_is_active`). A request a recurring payment raises copies its pair. Retiring an
entry leaves every payment that names it as it was.

### 4. Who

Both lists are read with payment requests (read on `finance.payment_requests` and its reads)
and kept with write on it — the accountant; the CFO reads them. No new capability: the lists
are payables', and start hidden with them. All of it is organisation-wide (F4).

## Consequences

- Budgets (gap 46) and the payments dashboard (gap 48) can add spending up by category and
  cost centre without reading free text.
- The seed gives four categories (RENT, UTIL, FOOD, MAINT) and an organisation-wide CC-HQ, so a
  request can be raised on a fresh build.

## Edge addendum (2026-12-17)

`/payment-requests/categories` and `/payment-requests/cost-centres` list, set and retire (the
retired one named in the path); `/payment-requests/cost-centres/departments` lists the
departments a cost centre may name. A set states `code`, `name_en`, `name_ar`, and
`expected_decision_id` and `reason`, `null` for none; a cost centre states its place as
`cost_centre_facility_id` and `department_id`, `null` for the organisation and for none — never
`facility_id`, which finance still never passes on. A raise and a recurring payment's set state
`expense_category_id` and `cost_centre_id` as uuids; missing is a 400. A retry is answered on
`expense_category_decision_pkey` or `cost_centre_decision_pkey`.

## Console addendum (2026-12-17)

Finance › Payment requests › Expense categories and cost centres (`#payment_requests/lists`)
lists both, and offers add, rename and retire only to whoever raises requests. A code is checked
by 0056's pattern, read from the migration, and a department only of the chosen facility; a
rename keeps code and place. The raise form and the recurring payment form offer active entries
only and send nothing until both are chosen. Every 0056 refusal is worded in both languages
(`apps/console/test/spend-lists.test.ts`).

## Documents addendum (2026-12-17) — an invoice's scanned copy and a payment's proof

Gap 47's second half. The owner chose on 2026-12-17 (card): a supplier invoice keeps its scanned
copy, and a payment marked paid keeps its proof (the transfer slip or the cheque's copy), each a
photo or a PDF, up to three. Migration 0057 (`20261216005700_payables_documents.sql`), modelled
on a license's scanned copy (ADR-0112's addendum):

- **D1.** `erp.supplier_invoice_copy` belongs to the invoice. It is added by whoever records
  invoices (write on `finance.supplier_invoices`, with its reads), one at a time, at most three,
  never to a rejected or voided invoice (`supplier_invoice_copy_invoice_stands`).
- **D2.** `erp.payment_proof` belongs to the payment as marked paid: the request's `request_paid`
  decision, stated by the caller as the stamp it read (`payment_proof_stale`). It is added by
  whoever marks payments paid, only while the request is paid. A payment taken back (0052) and
  paid again is a new payment and takes three of its own; the earlier proofs stay, listed as no
  longer current.
- **D3.** Each is the file its bytes say: JPEG, PNG or WebP by signature, or a PDF; 1 byte to
  2 MiB. The console draws a photo again before sending, as for a license.
- **D4.** Each is a record of money, kept for good: never changed, deleted or truncated, binding
  the owner too (`payables_document_is_kept`, `payables_document_is_fixed`; db:check
  `payables-document-guard-triggers-exist`).
- **D5.** Each is read by whoever reads its invoice or request, organisation-wide (F4), and its
  bytes only when asked for.

Over the edge: `GET`/`POST /supplier-invoices/{id}/copies`, `GET /supplier-invoices/{id}/copies/{copy_id}`,
and the same under `/payment-requests/{id}/proofs`, a proof stating `expected_decision_id`. A body
states `copy_id`, `content_type` and `content_base64` (padded, 1 byte to 2 MiB, up to 3 MB);
a document is read only under its own record. A retry is answered on `supplier_invoice_copy_pkey`
or `payment_proof_pkey`. The console shows both on the invoice page and on a request that is or
was paid, offering the add only where 0057 takes it (`apps/console/test/payables-documents.test.ts`).
pgTAP 570 holds the rules.

## Retirement addendum (2026-12-17) — not under a recurring payment

Found in review of PR #183: 0055's sweep raises a recurring payment's request with the category
and cost centre it names, without asking whether they are still active, so an entry retired
under a live recurring payment kept being named by new spending. Refusing in the sweep would
break the payables reads that run it, and skipping a due payment would lose money owed. Migration
0058 refuses the retirement instead (`expense_category_in_recurring_use`,
`cost_centre_in_recurring_use`): the accountant changes or retires the recurring payment first.
Naming an entry now takes its row lock shared, so a payment set while the entry is being retired
waits and is refused as retired, and a retirement sees a recurring payment set just before it.
pgTAP 560 holds both.
