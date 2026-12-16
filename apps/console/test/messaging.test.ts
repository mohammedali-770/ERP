import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, type Conversation, type Fetch, type Team } from '../src/api.ts';
import { asKey, STRINGS } from '../src/i18n.ts';
import { failureMessage } from '../src/messages.ts';
import {
  BODY_MAX, PEOPLE_MAX, SUBJECT_MAX, TEAM_NAME_MAX, addable, chars, compareSeq, createTeamBody, matchPeople, messageProblem,
  messageRecorded, messageRights, nextBefore, oldestFirst, replyBody, replyOffered, startBody, teamDecisionRecorded, teamNames,
  teamRights, toMarkRead,
} from '../src/messaging.ts';
import { NAVIGATION } from '../src/navigation.ts';
import { formatRoute, navIdOf, parseRoute } from '../src/route.ts';
import { toViewer } from '../src/viewer.ts';

/**
 * Wave 7, step 1 (ADR-0100): teams and messages. The bounds are 0090's, read from the
 * migration, and the routes the edge's, so a drift fails here.
 */

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const MIGRATION = read('supabase/migrations/20261216009000_teams_and_messages.sql');
const EDGE_MESSAGES = read('supabase/functions/_shared/messages.ts');
const SCREENS = read('apps/console/src/screens/Messages.tsx') + read('apps/console/src/screens/Teams.tsx');
const APP = read('apps/console/src/App.tsx');

const ME = '01936f00-0000-7000-8000-000000000904';
const OTHER = '01936f00-0000-7000-8000-000000000901';
const TEAM = '01936f00-0000-7000-8000-0000000e9910';
const CONV = '01936f00-0000-7000-8000-0000000f9001';
const MSG = '01936f00-0000-7000-8000-0000000f9002';
const D = '01936f00-0000-7000-8000-0000000f9003';

const viewerWith = (permissions: string[], preview = false) => ({
  ...toViewer({
    person: { person_id: ME, employee_number: '904', full_name_en: null, full_name_ar: null, primary_facility_id: null, status: 'active' },
    facility_id: null, org_wide: true, facilities: [], brands: [], units: [], permissions,
    states: { 'people.messages': 'pilot', 'people.teams': 'pilot' },
  }),
  preview,
});

const msg = (seq: string, sender: string, id = `01936f00-0000-7000-8000-0000000f90${seq.padStart(2, '0')}`) => ({
  message_id: id, seq, sender_id: sender, sender_name_en: null, sender_name_ar: null, body: 'x', sent_at: '2026-12-16T10:00:00+03:00',
});

const conversation = (over: Partial<Conversation> = {}): Conversation => ({
  conversation_id: CONV, kind: 'people', subject: 'S', started_by: ME, started_at: '2026-12-16T10:00:00+03:00',
  team: null, people: [], read_to: null, messages: [], ...over,
});

function fake() {
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch: Fetch = async (url, init) => {
    sent.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify({ status: 'ok', decision_id: D, message_id: MSG, teams: [] }), { status: 200 });
  };
  return { sent, fetch, api: createApi({ base: 'https://edge.test/functions/v1', fetch, token: () => 'ab'.repeat(32) }) };
}

test('the bounds a person hears before sending are 0090\'s own', () => {
  assert.match(MIGRATION, new RegExp(`length\\(btrim\\(subject\\)\\) between 1 and ${SUBJECT_MAX}\\)`));
  assert.match(MIGRATION, new RegExp(`length\\(btrim\\(body\\)\\) between 1 and ${BODY_MAX}\\)`));
  assert.match(MIGRATION, new RegExp(`length\\(btrim\\(name_en\\)\\) between 1 and ${TEAM_NAME_MAX}\\)`));
  assert.match(MIGRATION, new RegExp(`cardinality\\(v_people\\) > ${PEOPLE_MAX} then`));
  // Counted as PostgreSQL counts: an emoji is one character, not two.
  assert.equal(chars('😀'), 1);
  assert.equal(messageProblem('😀'.repeat(SUBJECT_MAX), 'x'), null);
  assert.equal(messageProblem('a'.repeat(SUBJECT_MAX + 1), 'x'), 'subject');
  assert.equal(messageProblem('   ', 'x'), 'subject');
  assert.equal(messageProblem(null, ' \n '), 'body');
  assert.equal(messageProblem(null, 'b'.repeat(BODY_MAX + 1)), 'body');
  assert.deepEqual(teamNames(' Warehouse ', ' المستودع '), { name_en: 'Warehouse', name_ar: 'المستودع' });
  assert.equal(teamNames('Warehouse', ''), null);
  assert.equal(teamNames('w'.repeat(TEAM_NAME_MAX + 1), 'م'), null);
});

test('messages are offered where the right is held; teams change organisation-wide only, never in a preview', () => {
  assert.deepEqual(messageRights(viewerWith([])), { sees: false, writes: false });
  assert.deepEqual(messageRights(viewerWith(['people.messages:read'])), { sees: true, writes: false });
  assert.deepEqual(messageRights(viewerWith(['people.messages:read', 'people.messages:write'])), { sees: true, writes: true });
  const admin = viewerWith(['people.teams:read', 'people.teams:write']);
  assert.deepEqual(teamRights(admin, null), { sees: true, writes: true });
  assert.equal(teamRights(admin, '01936f00-0000-7000-8000-000000000401').writes, false);
  assert.equal(teamRights(viewerWith(['people.teams:read', 'people.teams:write'], true), null).writes, false);
  assert.deepEqual(teamRights(viewerWith(['people.teams:read']), null), { sees: true, writes: false });
  // The menu entries ask 0090's capabilities, and App asks the pages' own rights.
  const items = NAVIGATION.flatMap((g) => g.items);
  assert.equal(items.find((i) => i.id === 'messages')?.capability, 'people.messages');
  assert.equal(items.find((i) => i.id === 'teams')?.capability, 'people.teams');
  assert.match(APP, /if \(!messageRights\(ctx\.viewer\)\.sees\)/);
  assert.match(APP, /if \(!teamRights\(ctx\.viewer, ctx\.facilityId\)\.sees\)/);
});

test('a new conversation sends its kind\'s fields alone, where it is written from, and never a sender', () => {
  const ids = { conversation_id: CONV, message_id: MSG };
  const people = startBody(ids, { facilityId: null, to: { kind: 'people', personIds: [OTHER] }, subject: ' Hi ', body: ' There ' });
  assert.deepEqual(people, { facility_id: null, conversation_id: CONV, message_id: MSG, subject: 'Hi', body: 'There', kind: 'people', person_ids: [OTHER] });
  const team = startBody(ids, { facilityId: '01936f00-0000-7000-8000-000000000401', to: { kind: 'team', teamId: TEAM }, subject: 'S', body: 'B' });
  assert.equal(team.kind, 'team');
  assert.equal('person_ids' in team, false);
  assert.equal(team.facility_id, '01936f00-0000-7000-8000-000000000401');
  for (const body of [people, team, replyBody({ message_id: MSG }, null, 'x')]) {
    for (const k of ['sender_id', 'actor_id', 'person_id', 'started_by']) assert.equal(k in body, false, k);
  }
  // The edge's own fields: anything else it would drop.
  for (const field of ['facility_id', 'conversation_id', 'message_id', 'subject', 'body', 'kind', 'person_ids', 'team_id']) {
    assert.match(EDGE_MESSAGES, new RegExp(`'${field}'`), field);
  }
});

test('the conversation is the path, a reply names no other, and a page ends before a seq sent as text', async () => {
  const f = fake();
  await f.api.replyToConversation(CONV, replyBody({ message_id: MSG }, null, ' ok '));
  await f.api.markConversationRead(CONV, { facility_id: null, message_id: MSG });
  await f.api.myConversations('01936f00-0000-7000-8000-000000000401', '12345678901234567890');
  await f.api.getConversation(null, CONV, '42');
  await f.api.removeTeamMember(TEAM, { decision_id: D, person_id: OTHER });
  await f.api.createTeam(createTeamBody({ decision_id: D, team_id: TEAM }, { name_en: 'A', name_ar: 'ب' }));
  assert.deepEqual(f.sent.map((s) => `${s.method} ${s.url.replace('https://edge.test/functions/v1', '')}`), [
    `POST /messages/${CONV}/reply`,
    `POST /messages/${CONV}/read`,
    'GET /messages?facility_id=01936f00-0000-7000-8000-000000000401&before=12345678901234567890',
    `GET /messages/${CONV}?before=42`,
    `POST /teams/${TEAM}/remove`,
    'POST /teams',
  ]);
  assert.deepEqual(f.sent[0]!.body, { facility_id: null, message_id: MSG, body: 'ok' });
  assert.deepEqual(f.sent[4]!.body, { decision_id: D, person_id: OTHER });
});

test('seqs compare as whole numbers, past what a JavaScript number holds', () => {
  assert.equal(compareSeq('9007199254740993', '9007199254740992'), 1);
  assert.equal(compareSeq('10', '9'), 1);
  assert.equal(compareSeq('7', '7'), 0);
  assert.deepEqual(oldestFirst([msg('10', ME), msg('9', OTHER), msg('11', OTHER)]).map((m) => m.seq), ['9', '10', '11']);
  const rows = Array.from({ length: 3 }, (_, i) => ({ last_seq: String(30 - i) })) as never[];
  assert.equal(nextBefore(rows, 3), '28');
  assert.equal(nextBefore(rows, 50), null);
});

test('opening a conversation marks read only what someone else sent after the mark', () => {
  const newest = msg('12', ME);
  assert.equal(toMarkRead(conversation({ messages: [newest, msg('11', OTHER)] }), ME), newest.message_id);
  assert.equal(toMarkRead(conversation({ messages: [msg('12', ME), msg('11', ME)] }), ME), null, 'only my own');
  assert.equal(toMarkRead(conversation({ read_to: '12', messages: [msg('12', OTHER)] }), ME), null, 'already read');
  assert.equal(toMarkRead(conversation({ read_to: '11', messages: [msg('12', OTHER), msg('11', OTHER)] }), ME), msg('12', OTHER).message_id);
  assert.equal(toMarkRead(conversation(), ME), null);
});

test('a lost message or team decision is known by its own id; a retired team takes no reply', () => {
  assert.equal(messageRecorded(conversation({ messages: [msg('1', ME, MSG)] }), MSG), true);
  assert.equal(messageRecorded(conversation({ messages: [msg('1', ME)] }), MSG), false);
  const team: Team = {
    team_id: TEAM, name_en: 'W', name_ar: 'م', status: 'active', as_of_decision_id: D,
    members: [{ person_id: OTHER, employee_number: '901', full_name_en: 'One', full_name_ar: null, person_status: 'active' }],
    history: [{ decision_id: D, kind: 'team_created', person_id: null, name_en: 'W', name_ar: 'م', actor_id: ME, decided_at: '2026-12-16T10:00:00+03:00' }],
  };
  assert.equal(teamDecisionRecorded(team, D), true);
  assert.equal(teamDecisionRecorded(team, MSG), false);
  const writer = messageRights(viewerWith(['people.messages:read', 'people.messages:write']));
  assert.equal(replyOffered(writer, conversation({ team: { team_id: TEAM, name_en: 'W', name_ar: 'م', status: 'active' } })), true);
  assert.equal(replyOffered(writer, conversation({ team: { team_id: TEAM, name_en: 'W', name_ar: 'م', status: 'retired' } })), false);
  assert.equal(replyOffered(messageRights(viewerWith(['people.messages:read'])), conversation()), false);
  const pool = [
    { person_id: OTHER, employee_number: '901', full_name_en: 'Cashier One', full_name_ar: 'كاشير', },
    { person_id: ME, employee_number: '904', full_name_en: 'Store Keeper', full_name_ar: null },
  ];
  assert.deepEqual(addable(pool, team).map((p) => p.person_id), [ME]);
  assert.deepEqual(matchPeople(pool, ' cashier ').map((p) => p.person_id), [OTHER]);
  assert.deepEqual(matchPeople(pool, '904').map((p) => p.person_id), [ME]);
  assert.deepEqual(matchPeople(pool, 'كاش').map((p) => p.person_id), [OTHER]);
});

test('every refusal 0090 raises by name is worded in both languages, and a retry\'s is "already recorded"', () => {
  const raised = new Set([...MIGRATION.matchAll(/constraint = '([a-z_]+)'/g)].map((m) => m[1]!));
  const answered = new Set(['team_decision_pkey', 'conversation_pkey', 'message_pkey', 'team_pkey', 'team_never_deleted',
    'conversation_read_fixed', 'conversation_read_never_deleted', 'conversation_read_moves_forward', 'team_decision_kind_is_known']);
  for (const c of raised) {
    if (answered.has(c)) continue;
    for (const lang of ['en', 'ar'] as const) {
      const m = failureMessage(lang, { ok: false, http: 422, status: 'refused', message: 'x', detail: null, constraint: c, field: null });
      assert.notEqual(m.text, STRINGS[lang].refusal_refused, `${c} (${lang}) has its own words`);
    }
  }
  for (const key of ['messages', 'teams', 'nav_people', 'message_team_retired', 'team_kind_member_removed']) {
    assert.ok(asKey(key), key);
    assert.ok(STRINGS.ar[asKey(key)!].length > 0);
  }
  for (const kind of ['team_created', 'team_renamed', 'member_added', 'member_removed', 'team_retired']) {
    assert.ok(asKey(`team_kind_${kind}`), kind);
    assert.match(MIGRATION, new RegExp(`'${kind}'`));
  }
});

test('the pages have their routes, and no message page asks on a timer', () => {
  for (const r of [{ screen: 'messages' }, { screen: 'message_new' }, { screen: 'conversation', conversationId: CONV },
    { screen: 'teams' }, { screen: 'team', teamId: TEAM }] as const) {
    assert.deepEqual(parseRoute(formatRoute(r)), r);
  }
  assert.equal(navIdOf({ screen: 'conversation', conversationId: CONV }), 'messages');
  assert.equal(navIdOf({ screen: 'team', teamId: TEAM }), 'teams');
  assert.equal(parseRoute('#messages/not-an-id').screen, 'unknown');
  // Every request moves the session's idle clock (0014): a polling page would keep an
  // unattended console signed in.
  assert.doesNotMatch(SCREENS, /setInterval|setTimeout|requestAnimationFrame/);
  // Nothing edits or deletes a message: a correction is another (ADR-0100 §4).
  assert.doesNotMatch(SCREENS, /editMessage|deleteMessage/);
});
