import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Notification } from '../src/api.ts';
import { STRINGS } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import {
  NOTIFICATION_TOPICS, REQUEST_NOTIFICATION_KINDS, choiceBody, choiceRecorded, kindKey, kindVars, openTarget,
} from '../src/notifications.ts';

/**
 * Wave 7, step 3 (ADR-0102): messages and requests on the bell, and each person's choices. The
 * kinds and topics are 0092's, read from the migration, so a drift fails here.
 */

const root = new URL('../../../', import.meta.url);
const MIGRATION = readFileSync(new URL('supabase/migrations/20261216009200_people_on_the_bell.sql', root), 'utf8');
const SCREEN = readFileSync(new URL('apps/console/src/screens/Notifications.tsx', root), 'utf8');

const N = '01936f00-0000-7000-8000-0000000f9201';
const CONV = '01936f00-0000-7000-8000-0000000f9202';
const REQ = '01936f00-0000-7000-8000-0000000f9203';
const D = '01936f00-0000-7000-8000-0000000f9204';
const WAREHOUSE = '01936f00-0000-7000-8000-000000000403';

const note = (over: Partial<Notification>): Notification => ({
  notification_id: N, seq: '1', kind: 'message_received', facility_id: null, facility_code: null, stock_decision_id: null,
  created_at: '2026-12-16T10:00:00.000Z', read_at: null, items: [], branch_order: null, conversation: null, request: null, approval: null, calendar: null, ...over,
});

test('a message or request notification opens where the person is, with no switch', () => {
  const m = note({ conversation: { conversation_id: CONV, subject: 'Freezer' } });
  assert.deepEqual(openTarget(m, WAREHOUSE, []), { kind: 'here', route: { screen: 'conversation', conversationId: CONV } });
  assert.deepEqual(openTarget(m, null, []), { kind: 'here', route: { screen: 'conversation', conversationId: CONV } });
  for (const kind of REQUEST_NOTIFICATION_KINDS) {
    const r = note({ kind, request: { request_id: REQ, title: 'Count' } });
    assert.deepEqual(openTarget(r, WAREHOUSE, []), { kind: 'here', route: { screen: 'request', requestId: REQ } }, kind);
  }
  // One whose record could not be read offers nothing, never a page of nothing.
  assert.deepEqual(openTarget(note({}), WAREHOUSE, []), { kind: 'none', reason: 'unsupported' });
});

test('every kind 0092 adds has words in both languages, filled with what was read now', () => {
  const check = MIGRATION.match(/constraint notification_kind_is_known\s+check \(kind in \(([^)]*)\)\)/)![1]!;
  const kinds = [...check.matchAll(/'(message_received|request_[a-z_]+)'/g)].map((m) => m[1]!);
  assert.ok(kinds.length >= 7);
  for (const kind of new Set(kinds)) {
    const key = kindKey(kind);
    assert.ok(key !== null, kind);
    assert.ok(STRINGS.ar[key!].length > 0, kind);
  }
  const vars = kindVars(note({ conversation: { conversation_id: CONV, subject: 'Freezer' } }));
  assert.deepEqual(vars, { subject: 'Freezer' }, 'no facility code where there is no facility');
});

test('the topics are 0092\'s, and a choice turns its topic the other way against the stamp it read', () => {
  // 0092's five come first, in its order; 0094 adds approvals after them (bell-approvals.test.ts).
  assert.match(MIGRATION, new RegExp(`topic in \\(${NOTIFICATION_TOPICS.slice(0, 5).map((t) => `'${t}'`).join(', ')}\\)`));
  for (const topic of NOTIFICATION_TOPICS) assert.ok(`notif_topic_${topic}` in STRINGS.en, topic);
  assert.deepEqual(choiceBody({ decision_id: D }, null, { topic: 'messages', muted: false, as_of_decision_id: null }),
    { facility_id: null, decision_id: D, topic: 'messages', muted: true, expected_decision_id: null });
  assert.deepEqual(choiceBody({ decision_id: D }, WAREHOUSE, { topic: 'lots', muted: true, as_of_decision_id: N }),
    { facility_id: WAREHOUSE, decision_id: D, topic: 'lots', muted: false, expected_decision_id: N });
  assert.equal(choiceRecorded([{ topic: 'lots', muted: true, as_of_decision_id: D }], D), true);
  assert.equal(choiceRecorded([{ topic: 'lots', muted: true, as_of_decision_id: N }], D), false);
  for (const c of ['notification_choice_is_current', 'notification_choice_unchanged', 'notification_choice_topic_is_known']) {
    for (const lang of ['en', 'ar'] as const) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'x', detail: null, constraint: c, field: null });
      assert.notEqual(m.text, STRINGS[lang].refusal_refused, `${c} (${lang})`);
    }
  }
  assert.doesNotMatch(SCREEN, /setInterval|setTimeout/, 'the bell page asks on no timer');
});
