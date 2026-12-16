# ADR-0043 — Person preferences: a person's own language and favourite screens

- **Status:** Proposed. The owner decided P1 and P2 (§1) on 2026-12-16, and the database
  layer, the edge function and the console were built under them the same day
- **Date:** 2026-12-16
- **Requirements:** PRG-014 · IAM-008 · CAP-P04
- **Related:** ADR-0021 · ADR-0025 · invariants I-1, I-7, I-8 ·
  `supabase/migrations/20261216002000_person_preferences.sql` ·
  `supabase/functions/_shared/preferences.ts` · `apps/console/src/preferences.ts`

## Context

The feature-gap plan's Phase 1 asks for favourite screens (gap 3) and a language saved on the
person (gap 4). Until now the console kept its language in the browser's localStorage and kept
no favourites. Staff move between the shared desks of a warehouse, a factory and an office.
A preference kept in one browser meets them in the other language at every other desk.

Recent screens (gap 3) and the Ctrl K screen search (gap 2) need nothing from the database.
They are `apps/console/src/screen-search.ts`, and recent screens stay in the browser, keyed by
the session's person id.

## Decision

### 1. The owner's answers (2026-12-16)

- **P1. Favourites are kept on the person, together with the language**, so they follow the
  person to any computer. Recent screens stay in the browser.
- **P2. Anyone signed in may save their own language and favourites, and nobody else's.**
  There is no capability, and saving asks no permission. `erp.save_my_preference()` is a
  fourth named exception to db-check's `every-runtime-definer-route-is-gated`, beside
  `erp.sign_in()`, `erp.resolve_session()` and `erp.sign_out()`. The other option, a new
  hidden capability given to every role, was turned down: it adds work and no protection.

### 2. What makes the exception safe

- The route acts only for `p_person_id`, which the edge takes from `withSession`, the person
  the caller's token resolved to (ADR-0025). No body, query or path names a person, and a
  Node test (`supabase/functions/_shared/test/preferences.test.ts`) proves that a forged one
  is ignored.
- It writes nothing but that person's row of `erp.person_preference` and the log. It reads
  nothing else and returns nothing.
- What it keeps is a language (`'ar'` or `'en'`) and at most 24 menu ids matching
  `^[a-z][a-z0-9_]{0,63}$`. It keeps no names, record ids or free text. A favourite grants
  nothing: the console shows only favourites the menu would show (CAP-P04).
- A person who is not active saves nothing.

### 3. A preference is a decision

As every setting here, a preference is recorded in an append-only log,
`erp.person_preference_decision`. Each entry holds the preferences as they stand after it.
The projection `erp.person_preference` is stamped with the latest entry (I-8). A retry is
answered 23505 on `person_preference_decision_pkey`. A change that changes nothing (the
language already set, a screen already starred) is refused as `person_preference_unchanged`,
and the console reads the preferences again.

No reason is asked: a preference is not a business record.

### 4. One screen at a time

A favourite is starred or unstarred one screen at a time. The route reads the projection under
its row lock, or an advisory lock on the person for the first one. Two tabs starring two
screens at once therefore keep both. Neither tab sends a whole list it read before the other's
change.

### 5. The console

- The sign-in page opens in the browser's language, as before. Once the person is signed in,
  their saved language wins, and each change of language is saved on them.
- A screen's star sits at the top of the page ("Add to favourites"). Favourites head the menu
  and the Ctrl K search, before recent screens.

## Consequences

- db-check holds `person-preferences-match-their-decisions`. Each person's preferences must
  equal their latest decision, and each decision must follow from the one before it.
  db-check also holds `person-preference-guard-triggers-exist` and a retry probe. pgTAP 300
  covers the route, its refusals and the guards.
- A seventeenth edge function, `preferences`: `GET /preferences`,
  `POST /preferences/language` and `POST /preferences/favourites/{screen_id}`.
- erp_app reads `erp.person_preference` directly, for the invoker read `erp.my_preferences()`,
  as it reads `erp.facility` for `erp.viewer()`. It writes neither table.
