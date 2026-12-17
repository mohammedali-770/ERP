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


/** 0091 (ADR-0101): requests. Kept on this module's Db, as Wave 7's people work is one module. */
export interface RequestsQuery {
  readonly facilityId: string | null;
  readonly closed: boolean;
}

export interface RequestQuery {
  readonly facilityId: string | null;
  readonly requestId: string;
}

interface RequestStep {
  readonly facilityId: string | null;
  readonly decisionId: string;
  readonly requestId: string;
}

export interface RaiseRequestInput extends RequestStep {
  readonly title: string;
  readonly body: string | null;
  readonly ownerId: string;
  readonly dueOn: string;
  readonly aboutScreen: string | null;
  readonly aboutPath: string | null;
}

export interface ReassignRequestInput extends RequestStep {
  readonly ownerId: string;
  readonly reason: string | null;
}

export interface ChangeRequestDueInput extends RequestStep {
  readonly dueOn: string;
}

export interface FinishRequestInput extends RequestStep {
  readonly note: string | null;
}

export interface CloseOrReopenRequestInput extends RequestStep {
  readonly step: 'reopen' | 'cancel';
  readonly reason: string;
}

/** 0095 (ADR-0104): the calendar. Kept on this module's Db, as Wave 7's people work is one module. */
export interface CalendarQuery {
  readonly facilityId: string | null;
  readonly from: string;
  readonly to: string;
}

export interface CalendarEntryQuery {
  readonly facilityId: string | null;
  readonly entryId: string;
}

/** What and when, whole: an all-day entry's two days, or a timed one's two moments with their offsets. */
export interface CalendarWhat {
  readonly title: string;
  readonly notes: string | null;
  readonly place: string | null;
  readonly allDay: boolean;
  readonly startsAt: string | null;
  readonly endsAt: string | null;
  readonly firstDay: string | null;
  readonly lastDay: string | null;
}

interface CalendarStep {
  readonly facilityId: string | null;
  readonly decisionId: string;
  readonly entryId: string;
}

export interface MakeCalendarEntryInput extends CalendarStep, CalendarWhat {
  readonly teamId: string | null;
  /** Company-wide (0231, C1). */
  readonly company: boolean;
  readonly invitees: readonly string[];
}

export interface ChangeCalendarEntryInput extends CalendarStep, CalendarWhat {
  readonly expectedDecisionId: string;
}

export interface InviteToCalendarEntryInput extends CalendarStep {
  readonly step: 'invite' | 'uninvite';
  readonly people: readonly string[];
}

export interface AnswerCalendarInvitationInput extends CalendarStep {
  readonly answer: 'accepted' | 'declined';
}

export interface CancelCalendarEntryInput extends CalendarStep {
  readonly reason: string | null;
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
  myRequests(actor: string, query: RequestsQuery): Promise<Json>;
  getRequest(actor: string, query: RequestQuery): Promise<Json>;
  requestOwners(actor: string, facilityId: string | null): Promise<readonly Json[]>;
  raiseRequest(actor: string, input: RaiseRequestInput): Promise<void>;
  reassignRequest(actor: string, input: ReassignRequestInput): Promise<void>;
  changeRequestDue(actor: string, input: ChangeRequestDueInput): Promise<void>;
  finishRequest(actor: string, input: FinishRequestInput): Promise<void>;
  closeOrReopenRequest(actor: string, input: CloseOrReopenRequestInput): Promise<void>;
  myCalendar(actor: string, query: CalendarQuery): Promise<Json>;
  getCalendarEntry(actor: string, query: CalendarEntryQuery): Promise<Json>;
  calendarPeople(actor: string, facilityId: string | null): Promise<Json>;
  makeCalendarEntry(actor: string, input: MakeCalendarEntryInput): Promise<void>;
  changeCalendarEntry(actor: string, input: ChangeCalendarEntryInput): Promise<void>;
  inviteToCalendarEntry(actor: string, input: InviteToCalendarEntryInput): Promise<void>;
  answerCalendarInvitation(actor: string, input: AnswerCalendarInvitationInput): Promise<void>;
  cancelCalendarEntry(actor: string, input: CancelCalendarEntryInput): Promise<void>;
  /** 0092 (ADR-0102): the actor's own bell choices, every topic, and turning one off or on. */
  notificationChoices(actor: string, facilityId: string | null): Promise<readonly Json[]>;
  setNotificationChoice(actor: string, input: SetNotificationChoiceInput): Promise<void>;
}

/** A topic turned off or on for the actor's own bell, against the choice read: its stamp, or null where none. */
export interface SetNotificationChoiceInput {
  readonly facilityId: string | null;
  readonly decisionId: string;
  readonly topic: string;
  readonly muted: boolean;
  readonly expectedDecisionId: string | null;
}
