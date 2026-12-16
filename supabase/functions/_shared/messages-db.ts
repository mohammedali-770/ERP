/**
 * What the messages and teams functions ask the database: 0090's routes and reads (ADR-0100).
 *
 * As every module's: the actor is the FIRST argument and its own, never inside an input
 * object, and the only callers are ./messages.ts and ./teams.ts, which pass `session.personId`
 * there and nothing else (ADR-0025). The decision time is not a parameter: the driver passes
 * now(). The reads answer jsonb whole, as 0090 builds it.
 */

type Json = Readonly<Record<string, unknown>>;

export interface CreateTeamInput {
  readonly decisionId: string;
  readonly teamId: string;
  readonly nameEn: string;
  readonly nameAr: string;
}

export interface RenameTeamInput {
  readonly decisionId: string;
  readonly teamId: string;
  readonly nameEn: string;
  readonly nameAr: string;
}

export interface ChangeTeamMemberInput {
  readonly decisionId: string;
  readonly teamId: string;
  readonly personId: string;
  readonly kind: 'member_added' | 'member_removed';
}

export interface RetireTeamInput {
  readonly decisionId: string;
  readonly teamId: string;
}

/** A conversation started: between people (personIds, no team) or to a team (teamId, no people). */
export interface StartConversationInput {
  readonly facilityId: string | null;
  readonly conversationId: string;
  readonly messageId: string;
  readonly kind: 'people' | 'team';
  readonly teamId: string | null;
  readonly personIds: readonly string[] | null;
  readonly subject: string;
  readonly body: string;
}

export interface SendMessageInput {
  readonly facilityId: string | null;
  readonly conversationId: string;
  readonly messageId: string;
  readonly body: string;
}

export interface MarkConversationReadInput {
  readonly facilityId: string | null;
  readonly conversationId: string;
  readonly messageId: string;
}

/** A page: before a seq, decimal text of an int8, or from the newest. */
export interface ConversationsQuery {
  readonly facilityId: string | null;
  readonly before: string | null;
  readonly limit: number;
}

export interface ConversationQuery extends ConversationsQuery {
  readonly conversationId: string;
}

export interface MessagesDb {
  teams(actor: string): Promise<readonly Json[]>;
  getTeam(actor: string, teamId: string): Promise<Json>;
  teamPeople(actor: string): Promise<readonly Json[]>;
  createTeam(actor: string, input: CreateTeamInput): Promise<void>;
  renameTeam(actor: string, input: RenameTeamInput): Promise<void>;
  changeTeamMember(actor: string, input: ChangeTeamMemberInput): Promise<void>;
  retireTeam(actor: string, input: RetireTeamInput): Promise<void>;
  messageRecipients(actor: string, facilityId: string | null): Promise<Json>;
  myConversations(actor: string, query: ConversationsQuery): Promise<Json>;
  getConversation(actor: string, query: ConversationQuery): Promise<Json>;
  startConversation(actor: string, input: StartConversationInput): Promise<void>;
  sendMessage(actor: string, input: SendMessageInput): Promise<void>;
  markConversationRead(actor: string, input: MarkConversationReadInput): Promise<void>;
}
