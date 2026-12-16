/**
 * The messages function: 0090's conversations over HTTP (ADR-0100, T2).
 *
 *   GET   /messages                                erp.my_conversations()
 *   GET   /messages/recipients                     erp.message_recipients()
 *   GET   /messages/{conversation_id}              erp.get_conversation()
 *   POST  /messages                                erp.start_conversation()
 *   POST  /messages/{conversation_id}/reply        erp.send_message()
 *   POST  /messages/{conversation_id}/read         erp.mark_conversation_read()
 *
 * As every module's function:
 *
 *   THE ACTOR is the person the caller's token resolves to, through withSession, passed as its
 *   own argument (ADR-0025). No field of any body or query is read as an actor or a sender.
 *
 *   SHAPE ONLY is checked here (./fields.ts). Who may read a conversation, who may be written
 *   to, a subject's and a message's length and a retired team are 0090's rules, and its
 *   refusals come back through ./refusal.ts.
 *
 *   WHERE THE RIGHT IS ASKED is `facility_id`: in the query of a read, where absent is the
 *   organisation; and STATED in the body of a write, `null` for the organisation, so a write
 *   that lost it is a 400, never read as organisation-wide. What a person reads is not narrowed
 *   by it: a conversation is its people's, wherever they work (ADR-0100 §2).
 *
 *   THE CONVERSATION written in, or marked read, is the path, so no body names another.
 *   Starting one states its kind, and a kind's fields only: a team's `team_id` and no people,
 *   or 1 to 50 `person_ids` and no team. Anything else on the body is dropped.
 *
 *   A PAGE ENDS BEFORE A SEQ, decimal text of an int8, never a moment (0021's finding).
 *
 *   A RETRY is 409 already_recorded on conversation_pkey or message_pkey, each keyed by the id
 *   the console minted; the console confirms it by reading the conversation.
 */
import { endpoint, type Deps, type Reply } from './http.ts';
import type { Session } from './handlers.ts';
import {
  facilityOf, form, Malformed, noSuchRoute, ok, routeOf, shaped, text, UUID, uuid, type Source,
} from './fields.ts';

/** A message's words: the database counts 4,000 characters once trimmed; this bounds the bytes. */
const BODY_MAX = 16_000;
const SUBJECT_MAX = 500;
/** A form holding up to 50 ids and a message. */
const MESSAGE_FORM_LIMIT = 32 * 1024;

function conversationOf(value: string | undefined): string {
  if (value === undefined || !UUID.test(value)) throw new Malformed('conversation_id');
  return value;
}

/** Stated: a facility's id, or null for the organisation. Absent or empty is malformed. */
function statedFacility(source: Source): string | null {
  return source['facility_id'] === null ? null : uuid(source, 'facility_id');
}

function pageLimit(query: Source, fallback: number, max: number): number {
  const limit = query['limit'] === undefined ? fallback : Number(query['limit']);
  if (!Number.isInteger(limit) || limit < 1 || limit > max) throw new Malformed('limit');
  return limit;
}

function beforeSeq(query: Source): string | null {
  const v = query['before'];
  if (v === undefined) return null;
  if (typeof v !== 'string' || !/^[1-9]\d{0,18}$/.test(v) || BigInt(v) > 9223372036854775807n) {
    throw new Malformed('before');
  }
  return v;
}

function personIds(source: Source): string[] {
  const v = source['person_ids'];
  if (!Array.isArray(v) || v.length < 1 || v.length > 50) throw new Malformed('person_ids');
  v.forEach((id: unknown, i: number) => {
    if (typeof id !== 'string' || !UUID.test(id)) throw new Malformed(`person_ids[${i}]`);
  });
  return v as string[];
}

async function dispatch(request: Request, s: Session, deps: Deps): Promise<Reply> {
  const path = routeOf(request, 'messages');
  const actor = s.personId;

  if (request.method === 'GET') {
    const q = Object.fromEntries(new URL(request.url).searchParams);
    const facilityId = facilityOf(request);
    if (path.length === 0) {
      const page = await deps.db.myConversations(actor, { facilityId, before: beforeSeq(q), limit: pageLimit(q, 30, 100) });
      return ok({ ...page });
    }
    if (path.length === 1 && path[0] === 'recipients') {
      return ok({ ...await deps.db.messageRecipients(actor, facilityId) });
    }
    if (path.length === 1) {
      const conversation = await deps.db.getConversation(actor, {
        facilityId, conversationId: conversationOf(path[0]), before: beforeSeq(q), limit: pageLimit(q, 50, 200),
      });
      return ok({ conversation });
    }
    return noSuchRoute;
  }

  // POST. The route is resolved before any field is read, so an unknown path is 404, not 400.
  if (path.length === 0) {
    const b = await form(request, MESSAGE_FORM_LIMIT);
    const kind = b['kind'];
    if (kind !== 'people' && kind !== 'team') throw new Malformed('kind');
    const input = {
      facilityId: statedFacility(b),
      conversationId: uuid(b, 'conversation_id'),
      messageId: uuid(b, 'message_id'),
      kind,
      teamId: kind === 'team' ? uuid(b, 'team_id') : null,
      personIds: kind === 'people' ? personIds(b) : null,
      subject: text(b, 'subject', SUBJECT_MAX),
      body: text(b, 'body', BODY_MAX),
    } as const;
    if (kind === 'team' && b['person_ids'] !== undefined && b['person_ids'] !== null) throw new Malformed('person_ids');
    if (kind === 'people' && b['team_id'] !== undefined && b['team_id'] !== null) throw new Malformed('team_id');
    await deps.db.startConversation(actor, input);
    return ok({ conversation_id: input.conversationId, message_id: input.messageId });
  }
  if (path.length === 2 && (path[1] === 'reply' || path[1] === 'read')) {
    const conversationId = conversationOf(path[0]);
    const b = await form(request, MESSAGE_FORM_LIMIT);
    const facilityId = statedFacility(b);
    const messageId = uuid(b, 'message_id');
    if (path[1] === 'reply') {
      await deps.db.sendMessage(actor, { facilityId, conversationId, messageId, body: text(b, 'body', BODY_MAX) });
    } else {
      await deps.db.markConversationRead(actor, { facilityId, conversationId, messageId });
    }
    return ok({ message_id: messageId });
  }
  return noSuchRoute;
}

/** Every route, signed in. A malformed field is a 400 naming the field, and nothing reaches the database. */
export const messages = endpoint(['GET', 'POST'], shaped(dispatch));
