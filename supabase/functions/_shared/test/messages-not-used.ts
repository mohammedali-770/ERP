/** 0090's routes, for every other module's fake: a test that reaches one fails naming it (ADR-0100). */
import type { MessagesDb } from '../messages-db.ts';
import { notUsed } from './not-used.ts';

export const messagesNotUsed = notUsed<MessagesDb>('messages', {
  teams: true, getTeam: true, teamPeople: true, createTeam: true, renameTeam: true, changeTeamMember: true, retireTeam: true,
  messageRecipients: true, myConversations: true, getConversation: true, startConversation: true,
  sendMessage: true, markConversationRead: true,
  myRequests: true, getRequest: true, requestOwners: true, raiseRequest: true, reassignRequest: true,
  changeRequestDue: true, finishRequest: true, closeOrReopenRequest: true,
  myCalendar: true, getCalendarEntry: true, calendarPeople: true, makeCalendarEntry: true, changeCalendarEntry: true,
  inviteToCalendarEntry: true, answerCalendarInvitation: true, cancelCalendarEntry: true,
  notificationChoices: true, setNotificationChoice: true,
});
