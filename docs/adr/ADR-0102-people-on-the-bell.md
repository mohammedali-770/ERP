# ADR-0102 — People on the bell: messages and requests, and each person's choices

- **Status:** Proposed. Step 3's first part built 2026-12-16 as recommended below; the owner
  answered B1 to B3 on 2026-12-17, each as built
- **Date:** 2026-12-16
- **Requirements:** SUP-007 · IAM-006 · CAP-P02 · PRG-014
- **Related:** ADR-0030 (the bell) · ADR-0100 (teams and messages) · ADR-0101 (requests) ·
  [`feature-gap-plan.md`](../program/feature-gap-plan.md) Wave 7, step 3 ·
  `supabase/migrations/20261216009200_people_on_the_bell.sql` ·
  `supabase/tests/920_people_on_the_bell_test.sql`

## Context

Steps 1 and 2 of Wave 7 let people write to each other and ask each other for work, but nothing
told them it had happened: they had to open Messages or Requests to find out. The warehouse rang a
phone for every WhatsApp line. Step 3 brings both to the bell (ADR-0030), and lets each person turn
off what they do not want to hear about. Approvals waiting and their answers follow in step 3's
second part.

## Decision

### 1. A message rings once per conversation while unread

A message tells everyone who may read its conversation (the people it is between, its starter, and
a team's members as they stand), never its sender. While a person already has an unread
`message_received` for that conversation, a newer message adds nothing: the bell says "new messages
in …", not one line per message (a partial unique index, `notification_one_unread_per_conversation`).
Reading the conversation to its newest message marks that notification read too, under the
conversation's lock that every message is written under (0093), so a message written while the
reader reads is waited for and keeps its line (found in review; a db:check race).

### 2. A request rings the other side

Every request decision tells the person on the other side, never its actor:

| Decision | Told |
|---|---|
| raised, or handed on | the new owner (`request_given`) |
| handed on | the raiser (`request_handed_on`), when someone else handed it on |
| due day moved | the other of raiser and owner (`request_due_changed`) |
| done | the raiser (`request_done`) |
| reopened, cancelled | the owner (`request_reopened`, `request_cancelled`) |

A request to oneself tells nobody.

### 3. References only, never what was said

A people notification holds the conversation or the request decision it is about, and nothing else:
no words of a message, no amount. The subject or title is read when the bell is read, and only while
the person may still read the record (`erp.notification_is_shown_to`); someone who leaves a team no
longer sees its conversation's line. Being named is not the right to read: a line is shown only
where the person holds `people.messages` or `people.requests` read at the scope the bell is read
from, as opening the conversation or request asks (found in review). A people notification names no facility, since messages and
requests are the person's own wherever they work (`notification_names_its_facility`), and opens
where the person is.

### 4. Each person's choices

Every kind belongs to one topic: stock, lots, branch orders, messages, requests. All are on by
default. A person may turn a topic off for themselves (`erp.set_notification_choice`, against the
stamp they read, `null` for one never set); a turned-off topic is hidden and not counted, at read
time, so turning it back on shows what is still unread. The choice is a decision
(`erp.notification_choice_decision`, append-only) with a projection (`erp.notification_choice`),
asked under `platform.notifications` read where the person works, and only ever the person's own.

### 5. The seed tells nobody

As every module's seed, the synthetic messages and requests are inserted with their producers off.

## Edge and console

`GET /notifications/choices` reads the person's topics; `POST /notifications/choices` sets one, with
`topic` as text, `muted` as a JSON boolean, `facility_id` stated and `expected_decision_id` stated,
`null` for none; a retry is answered on `notification_choice_decision_pkey`. The bell's rows carry
`conversation` and `request` (`{id, subject|title}`) and may have no facility. The console opens a
message notification at its conversation and a request notification at its request, without
switching facility, and the bell's page lists the topics with a Turn off / Turn on button each,
through the shared write lifecycle. A choice set against a stamp another tab moved is a 409
`stale` (`notification_choice_is_current`), so the page reads the choices again.

## Questions for the owner (asked one at a time)

- **B1.** Should each message ring, or one line per conversation until it is read? Built: one line.
  **Answered 2026-12-17: one line per conversation, as built.**
- **B2.** May a person turn off messages and requests, or only stock alerts? Built: any topic.
  **Answered 2026-12-17: any topic, as built.**
- **B3.** Should the asker be told when a request is handed on by its owner? Built: yes.
  **Answered 2026-12-17: yes, tell the asker, as built.**

## Kept out

- Approvals waiting and their answers (step 3, part 2).
- WhatsApp, e-mail and SMS (Wave 10, each off until the owner connects and approves it).
- Any timer: the bell still asks only on the person's doing (ADR-0030).
