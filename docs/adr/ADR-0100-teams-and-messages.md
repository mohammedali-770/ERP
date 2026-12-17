# ADR-0100 — Teams and messages: people write to each other, and to a team, inside the ERP

- **Status:** Proposed. The owner decided who manages teams on 2026-12-16 (T1); step 1's
  database layer was built under it the same day. The owner answered T2 on 2026-12-17: anyone in
  the company, as built
- **Date:** 2026-12-16
- **Requirements:** SUP-007 · IAM-003 · IAM-006 · CAP-P02 · CAP-P04 · PRG-014
- **Related:** ADR-0030 (the bell) · ADR-0043 (person preferences) · ADR-0070 (role
  administration) · [`feature-gap-plan.md`](../program/feature-gap-plan.md) Wave 7, gaps 8 and 20 ·
  `supabase/migrations/20261216009000_teams_and_messages.sql` ·
  `supabase/tests/900_teams_and_messages_test.sql`

## Context

The warehouse had no messages and no teams. A question about an order, a delivery or a count went
by WhatsApp, outside every record, to groups that somebody else administered and that kept every
former employee. The feature-gap plan's Wave 7 brings messages into the ERP: teams (gap 8),
messages to people or a team (gap 20), then requests with one owner and a due date (gaps 11, 21),
the bell for all of it with each person's choices (gaps 10, 15), and a calendar (gap 32).

This ADR is step 1: teams and messages.

## Decision

### 1. A team is a setting, under a permission of its own (T1)

The owner decided on 2026-12-16 that **teams are a permission of their own**, `people.teams`.
Whoever holds its write makes a team, renames it, adds and removes members and retires it. The
migration grants it to the administrator; the roles screen (ADR-0070) gives it to any other role.
It is asked organisation-wide.

A team is named in English and Arabic, 1 to 80 characters each, and no two active teams share a
name in either language (English compared without case). `erp.team_decision` is append-only;
`erp.team` and `erp.team_member` are projections stamped with the latest decision about each row
(I-8). A team is retired, never deleted, and takes no new member and no new message once retired;
a member is removed, never deleted. Only an active person is added.

### 2. Who may write to whom (T2)

Anyone holding write on `people.messages` writes to **any active person, or any active team**,
organisation-wide. The right is asked where the person works, as every right is: a branch worker
holds their role at their branch and writes from it. What they read is not narrowed by where they
are: a conversation belongs to the people in it.

### 3. A conversation and its readers

A conversation has a subject (1 to 120 characters) and opens with its first message.

- **Between people**, it names 1 to 50 other active people, each once, never the sender. Who it
  is between is fixed when it starts; to bring someone else in, start another.
- **To a team**, it names the team and nobody else. Its readers are the team's members **as they
  stand when it is read**, and whoever started it. Someone who joins reads its history; someone who
  leaves no longer reads it. A retired team's conversations stay readable by its members and take
  no new message.

A conversation somebody may not read answers as missing (`conversation_exists`), so its existence
is not disclosed (SUP-007).

### 4. A message is written once

A message is 1 to 4,000 characters, trimmed, and is **never edited or deleted**: a correction is a
second message. Its words are free text kept for good, as every typed reason here is (ADR-0026).
A conversation, who it is between and its messages are each written once, and statement triggers
refuse `UPDATE`, `DELETE` and `TRUNCATE`, binding the owner too.

Each conversation and each message is keyed by an id the console mints (I-1), so a retry is
answered on `conversation_pkey` or `message_pkey`, under an advisory lock on the id, as every route
here is.

### 5. What a person has read

`erp.conversation_read` holds, per person and conversation, the last message they read. It moves
only forward: the route leaves a mark already past the message where it is, so two tabs never move
it back, and a trigger refuses any update that would. Sending a message moves the sender's mark to
it. A conversation's unread messages are those after the mark that someone else sent.

### 6. Routes and reads

| Route | Right |
|---|---|
| `erp.create_team`, `erp.rename_team`, `erp.change_team_member`, `erp.retire_team` | `people.teams` write, organisation-wide |
| `erp.teams`, `erp.get_team` | `people.teams` read, organisation-wide |
| `erp.team_people` (who a team may be given) | `people.teams` write, organisation-wide |
| `erp.start_conversation`, `erp.send_message`, `erp.message_recipients` | `people.messages` write, where the person works |
| `erp.my_conversations`, `erp.get_conversation`, `erp.mark_conversation_read` | `people.messages` read, where the person works |

Pages run newest first and resume by a whole-number `seq` sent as text, as the bell's do (0021).
Both capabilities ship **hidden**.

## Kept out, until the steps that follow

- **The bell.** No message rings it yet. Step 3 brings messages, requests and approvals waiting to
  the bell, with each person's choices, and references only, never amounts.
- **Messages about a record** ("a job"): step 2's requests carry their own conversation.
- **Messages outside the ERP** (WhatsApp, e-mail, SMS) are Wave 10, each off until the owner
  connects and approves it.
- **How long messages are kept.** Kept for good for now, as every record here is. A purge, if the
  owner wants one, is the owner's, never the runtime's, as the bell's is (ADR-0030, N3).

## Questions for the owner

1. **Who may write to whom (T2).** Answered by the owner on 2026-12-17 (decision card): anyone in
   the company. Anyone with write on messages writes to any active person or any team, wherever
   they work, as built. The alternatives were people who share a facility, or teams only.
2. **Taking a message back.** Built as never: a correction is a second message.

## Consequences

- A team's conversation follows the team, so membership is the one thing that decides who reads
  it, and its history is not lost when people change jobs.
- Nothing about a message is sent anywhere outside the ERP.

## Verification

- **pgTAP 900** — making, renaming, adding, removing and retiring, with each refusal by name;
  starting a conversation and every refusal; who reads what (a member, a non-member, someone who
  joins and someone who leaves, the starter of a team conversation); unread counts; read marks
  moving only forward; messages written once; the hidden capability.
- **db:check** — `teams-match-their-decisions`, `conversations-hold-together`,
  `team-and-message-guard-triggers-exist`; `team_decision` found by name as an append-only log; a
  retry overlapping its original on every write route.

## Addendum — 2026-12-16: the edge (step 1)

Two edge functions serve 0090, every route signed in, the actor always the token's person:

- **`teams`** — `GET /teams` (`erp.teams()`), `GET /teams/people` (`erp.team_people()`), `GET /teams/{team_id}` (`erp.get_team()`),
  `POST /teams` (`erp.create_team()`: `decision_id`, `team_id`, `name_en`, `name_ar`), and
  `POST /teams/{team_id}/rename | add | remove | retire`. The team is the path, and whether a member
  is added or removed is the path too, so no body names a kind. Teams name no facility.
- **`messages`** — `GET /messages` (`erp.my_conversations()`, paged `before` a `seq` sent as text),
  `GET /messages/recipients`, `GET /messages/{conversation_id}`, `POST /messages` (start:
  `conversation_id`, `message_id`, `kind`, and `team_id` for a team or 1 to 50 `person_ids` for
  people, never both; `subject`, `body`), and `POST /messages/{conversation_id}/reply | read`.
  A read is asked at the query's `facility_id`, absent for the organisation; a write **states**
  `facility_id`, `null` for the organisation, so one that lost it is a 400.

A retry is 409 `already_recorded` on `team_decision_pkey`, `conversation_pkey` or `message_pkey`.

## Addendum — 2026-12-16: the console (step 1)

A **People** group in the menu holds **Messages** (`people.messages`, read) and **Teams**
(`people.teams`, read). Their logic is `apps/console/src/messaging.ts`, held by
`apps/console/test/messaging.test.ts`; the screens are `screens/Messages.tsx` and `screens/Teams.tsx`.

- **Messages** lists the person's conversations, newest message first, with how many are unread,
  asked where they work. A new conversation goes to people found by name or number (1 to 50) or
  to a team, with a subject and its first message; its body carries its kind's fields alone, where
  it is written from, and never a sender. Opening a conversation marks read the newest message once
  someone else has written past the mark; it is the person's doing, never a timer, as the bell's
  (0014). A reply is a new message; nothing edits or deletes one. A retired team's conversation
  offers no reply.
- **Teams** lists every team. Organisation-wide, to one holding write, a team is made, renamed, given
  or loses a member, and retired (with a confirmation), one decision at a time; a form whose request
  is out or in doubt holds the others. Adding and removing are two API calls, each its own path.
- Every lost answer is settled by reading the record: a conversation by the list, a message by
  the conversation, a team decision by the team's history. Bounds are 0090's, read from the
  migration in the test, and counted as PostgreSQL counts characters (code points). Every refusal
  0090 raises by name is worded in English and Arabic.

## Addendum — 2026-12-16: review fixes (0093)

Two orderings found in review after 0090 merged, fixed by
`supabase/migrations/20261216009300_messages_and_requests_review_fixes.sql`:

- **A removed member sends nothing.** A reply to a team's conversation now takes the team's share
  lock **before** asking whether its sender may read the conversation. A removal held open under the
  team's lock made a reply ask against the old membership, wait, and be sent by someone no longer
  in the team.
- **Messages in one conversation commit in seq order.** Every message is written under its
  conversation's advisory lock, held to commit. Without it two replies could commit N+1 before N,
  and a reader's mark could pass N before N existed for them, so N was never counted unread.

Both are db:check races with two real sessions (each fails without 0093); pgTAP
`930_messages_and_requests_review_fixes_test.sql` holds the single-session refusal.
