/**
 * The messages and teams pages' logic, kept out of .tsx so test/messaging.test.ts can read it
 * (Wave 7, step 1; ADR-0100).
 *
 * TEAMS ARE THEIR OWN RIGHT (T1): people.teams, read and changed organisation-wide, as 0090
 * asks every team route with no facility. So a team is changed only while working
 * organisation-wide, and never in a preview.
 *
 * MESSAGES ARE ASKED WHERE THE PERSON WORKS (T2): people.messages at the facility worked at, or
 * the organisation. A branch worker holds their role at their branch and writes from it. What
 * they read is not narrowed by it: a conversation is its people's.
 *
 * A MESSAGE IS WRITTEN ONCE (§4). Nothing here edits or deletes one; a correction is another.
 * A conversation and a message are each keyed by an id minted here, so a lost answer is settled
 * by reading the conversation: the message is in it, or it is not.
 *
 * A PAGE ENDS BEFORE A SEQ, decimal text: never a moment, never a JavaScript number.
 *
 * Requirements: SUP-007 · IAM-003 · CAP-P04 · PRG-014
 */
import type {
  Conversation, ConversationRow, CreateTeamInput, Message, PersonChoice, RenameTeamInput, ReplyInput, StartConversationInput,
  Team,
} from './api.ts';
import type { Lang } from './i18n.ts';
import { NAVIGATION, itemIsVisible, itemIsWritable, type NavItem, type Viewer } from './navigation.ts';

const entry = (id: string): NavItem => NAVIGATION.flatMap((g) => g.items).find((i) => i.id === id)!;
const MESSAGES = entry('messages');
const TEAMS = entry('teams');

/** 0090's bounds, checked here so a person hears them before sending; the database checks them again. */
export const SUBJECT_MAX = 120;
export const BODY_MAX = 4000;
export const PEOPLE_MAX = 50;
export const TEAM_NAME_MAX = 80;

export interface MessageRights {
  /** The list and a conversation are read. */
  readonly sees: boolean;
  /** A conversation is started, and a reply written, here. */
  readonly writes: boolean;
}

export function messageRights(viewer: Viewer): MessageRights {
  return { sees: itemIsVisible(MESSAGES, viewer), writes: itemIsWritable(MESSAGES, viewer) };
}

export interface TeamRights {
  readonly sees: boolean;
  /** Teams are changed organisation-wide only, never in a preview. */
  readonly writes: boolean;
}

export function teamRights(viewer: Viewer, facilityId: string | null): TeamRights {
  return { sees: itemIsVisible(TEAMS, viewer), writes: facilityId === null && itemIsWritable(TEAMS, viewer) };
}

/** A person's name in the reader's language, the other where it is missing, the number last. */
export function personName(lang: Lang, p: { readonly full_name_en: string | null; readonly full_name_ar: string | null;
                                             readonly employee_number?: string }): string {
  const name = lang === 'ar' ? (p.full_name_ar ?? p.full_name_en) : (p.full_name_en ?? p.full_name_ar);
  return name ?? p.employee_number ?? '—';
}

/** The people a search matches: by name in either language or by number, case and spaces ignored. */
export function matchPeople<P extends PersonChoice>(people: readonly P[], search: string): P[] {
  const q = search.trim().toLowerCase();
  if (q === '') return [...people];
  return people.filter((p) => [p.full_name_en, p.full_name_ar, p.employee_number]
    .some((v) => v !== null && v.toLowerCase().includes(q)));
}

/** Characters as PostgreSQL's length() counts them: code points, so an emoji is one, not two. */
export function chars(text: string): number {
  return [...text].length;
}

/** A subject and a message, trimmed and within 0090's bounds, or the reason they are not. */
export function messageProblem(subject: string | null, body: string): 'subject' | 'body' | null {
  if (subject !== null && (chars(subject.trim()) < 1 || chars(subject.trim()) > SUBJECT_MAX)) return 'subject';
  if (chars(body.trim()) < 1 || chars(body.trim()) > BODY_MAX) return 'body';
  return null;
}

/** The body a new conversation sends: its kind's fields alone, and where it is written from. No sender. */
export function startBody(ids: { conversation_id: string; message_id: string }, f: {
  facilityId: string | null; to: { kind: 'people'; personIds: readonly string[] } | { kind: 'team'; teamId: string };
  subject: string; body: string;
}): StartConversationInput {
  const common = {
    facility_id: f.facilityId, conversation_id: ids.conversation_id, message_id: ids.message_id,
    subject: f.subject.trim(), body: f.body.trim(),
  };
  return f.to.kind === 'team'
    ? { ...common, kind: 'team', team_id: f.to.teamId }
    : { ...common, kind: 'people', person_ids: [...f.to.personIds] };
}

/** A reply: the message, where it is written from, never a sender or another conversation. */
export function replyBody(ids: { message_id: string }, facilityId: string | null, body: string): ReplyInput {
  return { facility_id: facilityId, message_id: ids.message_id, body: body.trim() };
}

/** Whether a lost message is known to have landed: it is in the conversation read. */
export function messageRecorded(seen: Conversation, messageId: string): boolean {
  return seen.messages.some((m) => m.message_id === messageId);
}

/** A conversation's messages oldest first, for reading top to bottom; the database answers newest first. */
export function oldestFirst(messages: readonly Message[]): Message[] {
  return [...messages].sort((a, b) => compareSeq(a.seq, b.seq));
}

/** Two seqs compared as whole numbers, never as JavaScript numbers or as text. */
export function compareSeq(a: string, b: string): number {
  const x = BigInt(a);
  const y = BigInt(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

/** The newest message someone else sent after the read mark, which opening the page marks read; null when none. */
export function toMarkRead(c: Conversation, me: string): string | null {
  const newest = c.messages.reduce<Message | null>((n, m) => (n === null || compareSeq(m.seq, n.seq) > 0 ? m : n), null);
  if (newest === null) return null;
  if (c.read_to !== null && compareSeq(newest.seq, c.read_to) <= 0) return null;
  return c.messages.some((m) => m.sender_id !== me && (c.read_to === null || compareSeq(m.seq, c.read_to) > 0))
    ? newest.message_id : null;
}

/** Whether a reply may be written: a team's conversation takes none once the team is retired. */
export function replyOffered(rights: MessageRights, c: Conversation): boolean {
  return rights.writes && (c.team === null || c.team.status === 'active');
}

/** The next page of conversations ends before the last one's newest message; none when the page was short. */
export function nextBefore(rows: readonly ConversationRow[], limit: number): string | null {
  return rows.length === limit && rows.length > 0 ? rows[rows.length - 1]!.last_seq : null;
}

/** The names a team is made or renamed with, trimmed and within 0090's bounds, or null. */
export function teamNames(nameEn: string, nameAr: string): { name_en: string; name_ar: string } | null {
  const en = nameEn.trim();
  const ar = nameAr.trim();
  if (chars(en) < 1 || chars(en) > TEAM_NAME_MAX || chars(ar) < 1 || chars(ar) > TEAM_NAME_MAX) return null;
  return { name_en: en, name_ar: ar };
}

export function createTeamBody(ids: { decision_id: string; team_id: string }, names: { name_en: string; name_ar: string }): CreateTeamInput {
  return { decision_id: ids.decision_id, team_id: ids.team_id, ...names };
}

export function renameTeamBody(ids: { decision_id: string }, names: { name_en: string; name_ar: string }): RenameTeamInput {
  return { decision_id: ids.decision_id, ...names };
}

/** Whether a lost team decision is known to have landed: it is in the team's history. */
export function teamDecisionRecorded(seen: Team, decisionId: string): boolean {
  return seen.history.some((d) => d.decision_id === decisionId);
}

/** Who a team may be given: active people not in it already. */
export function addable(people: readonly PersonChoice[], team: Team): PersonChoice[] {
  const inIt = new Set(team.members.map((m) => m.person_id));
  return people.filter((p) => !inIt.has(p.person_id));
}
