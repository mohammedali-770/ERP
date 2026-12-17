/**
 * The bell's logic (module 6, step 3), kept out of .tsx so test/notifications.test.ts can
 * read it.
 *
 * THE BELL IS NOT A MENU ENTRY. It sits in the top bar, beside the person's name, and is
 * shown where `platform.notifications` is not hidden and the person holds read on it, as
 * any entry would be (navigation.ts). What rings it is each kind's own rule in the
 * database (ADR-0030, N2), not this check: the accountant has a bell that stock never
 * rings.
 *
 * IT LISTS EVERY FACILITY'S. The routes return the person's notifications from every
 * facility they may still open, whichever one they are working at (ADR-0030 §6). The
 * stock screens read only the facility worked at (stock.ts), so a notification from
 * another facility is opened by switching to it first, and the shell asks before leaving
 * typed lines, as any switch does (leave.ts).
 *
 * IT ASKS, IT IS NOT TOLD, AND ONLY WHEN THE PERSON DOES SOMETHING. No push and no
 * Realtime (N1, ADR-0030 §8). The count is read when the shell opens, when the facility
 * changes, when the person moves to another screen, after they mark something read, and
 * when they come back to the tab. NEVER ON A TIMER: every request a session makes moves
 * its idle clock (0014, erp.resolve_session()), so a bell asking once a minute would keep
 * an unattended console signed in for good, past the 30 minutes idle that should end it
 * (found designing this step; ADR-0030 question 2).
 *
 * A LOW-STOCK NOTIFICATION (0022, module 7) opens as a below-zero one does: the stock
 * decision that took the item across, at the facility it happened at. Its items carry the
 * minimum they crossed, shown beside the balance left.
 *
 * A BRANCH ORDER NOTIFICATION (0032, module 10) tells one side of an order what the other
 * did (ADR-0034 question 4), and opens the order. It is told at its side, the branch or the
 * supplier, and opens there, or organisation-wide, where every order is read (0026); from
 * anywhere else, after switching to its side, as a stock one does. Its words name the order
 * by number and its two sides by code, read when the bell is read.
 *
 * A LOT NOTIFICATION (0030, module 14) tells of a lot within its warning period, or expired,
 * once per lot and stage (ADR-0037 §7). It opens the item's stock card at the facility the lot
 * is at, where its lots are listed, after switching there as a stock one does. Its item carries
 * the lot's code, read when the bell is read, and its expiry.
 *
 * AN ORDER LOADED (0190, Wave 4, the owner's answer W6) tells the branch that a driver has
 * loaded its order. It is told at the branch and opens the order as a branch order line does,
 * named by the same number and codes; it names no driver.
 *
 * A MESSAGE OR REQUEST NOTIFICATION (0092, Wave 7) is its people's, wherever they work: it
 * carries no facility, and opens its conversation or request where the person is, with no
 * switch. Its words name the subject or title, read when the bell is read. Each person turns
 * whole topics off for their own bell (ADR-0102 §4); a topic off is neither listed nor counted.
 *
 * Requirements: SUP-006 · SUP-007 · SUP-P01 · SUP-P02 · SUP-P03 · SUP-P04 · PRG-014
 */
import type { MarkRead, Notification, NotificationChoice, SetNotificationChoiceInput, ViewerFacility } from './api.ts';
import { asKey, t, type Key, type Lang } from './i18n.ts';
import { itemIsVisible, type NavItem, type Viewer } from './navigation.ts';
import type { Route } from './route.ts';

/** The bell's door: 0021's capability, asked as every route of the bell asks it. */
export const BELL: NavItem = {
  id: 'notifications', labelKey: 'notifications', capability: 'platform.notifications', action: 'read',
};

export function bellVisible(viewer: Viewer): boolean {
  return itemIsVisible(BELL, viewer);
}

/** 0021's page and mark limits (notification_page_size). */
export const MAX_MARK = 100;

/** The count on the bell: nothing at none, the number up to 99, then "99+". */
export function badge(unread: number): string {
  if (!Number.isInteger(unread) || unread <= 0) return '';
  return unread > 99 ? '99+' : String(unread);
}

/**
 * What to mark read: the ids named, or every unread one, said. An empty list is never
 * sent, since the edge and 0021 refuse it rather than read it as "all"; a list past 0021's
 * hundred is cut to its first hundred, the newest, which is what the person sees first.
 *
 * The page's "Mark all read" sends the ids it lists, never `all`: `all` would also mark
 * one that arrived after the page was loaded, which the person has not seen (found in
 * review). `all` stays in the client for a later caller that means it.
 */
export function markOf(ids: readonly string[] | 'all'): MarkRead | null {
  if (ids === 'all') return { all: true };
  const unique = [...new Set(ids)];
  if (unique.length === 0) return null;
  return { notificationIds: unique.slice(0, MAX_MARK) };
}

/** The unread among a page, newest first, as markOf takes them. */
export function unreadIds(rows: readonly Notification[]): string[] {
  return rows.filter((n) => n.read_at === null).map((n) => n.notification_id);
}

/**
 * Where a notification opens:
 *   - `here`: the decision, at the facility worked at;
 *   - `switch`: the decision, after switching to the facility it happened at, which the
 *     person may work at;
 *   - `none`, `elsewhere`: it happened where the person may not work, and says so;
 *   - `none`, `unsupported`: a kind the console cannot open yet, which offers nothing.
 * The facility is the notification's, never one a URL names: a stock route reads only the
 * facility worked at (route.ts).
 */
export type Target =
  | { readonly kind: 'here'; readonly route: Route }
  | { readonly kind: 'switch'; readonly facility: ViewerFacility; readonly route: Route }
  /** Finance is read organisation-wide only (ADR-0060 F4): its record opens there, asking first. */
  | { readonly kind: 'organisation'; readonly route: Route }
  | { readonly kind: 'none'; readonly reason: 'elsewhere' | 'unsupported' };

export function openTarget(n: Notification, workingAt: string | null, facilities: readonly ViewerFacility[]): Target {
  let route: Route;
  if (STOCK_DECISION_KINDS.has(n.kind) && n.stock_decision_id !== null) {
    route = { screen: 'stock_decision', decisionId: n.stock_decision_id };
  } else if (LOT_KINDS.has(n.kind) && n.items.length > 0) {
    route = { screen: 'stock_item', itemId: n.items[0]!.item_id };
  } else if (n.kind === 'message_received' && n.conversation !== null) {
    return { kind: 'here', route: { screen: 'conversation', conversationId: n.conversation.conversation_id } };
  } else if (REQUEST_KINDS.has(n.kind) && n.request !== null) {
    return { kind: 'here', route: { screen: 'request', requestId: n.request.request_id } };
  } else if (CALENDAR_KINDS.has(n.kind) && n.calendar !== null) {
    return { kind: 'here', route: { screen: 'calendar_entry', entryId: n.calendar.entry_id } };
  } else if (APPROVAL_KINDS.has(n.kind) && n.approval !== null) {
    const a = n.approval;
    if (a.record === 'purchase_order') {
      // An order is read at its facility (0023), as a stock notification is.
      route = { screen: 'purchase_order', purchaseOrderId: a.id };
    } else {
      const finance: Route = a.record === 'supplier_invoice' ? { screen: 'invoice', supplierInvoiceId: a.id }
        : a.record === 'payment_request' ? { screen: 'payment_request', paymentRequestId: a.id }
        : { screen: 'payment_change', paymentChangeId: a.id };
      return workingAt === null ? { kind: 'here', route: finance } : { kind: 'organisation', route: finance };
    }
  } else if (BRANCH_ORDER_KINDS.has(n.kind) && n.branch_order !== null) {
    route = { screen: 'branch_order', branchOrderId: n.branch_order.branch_order_id };
    // 0026 reads every order organisation-wide: nothing to switch to.
    if (workingAt === null) return { kind: 'here', route };
  } else {
    return { kind: 'none', reason: 'unsupported' };
  }
  if (n.facility_id === workingAt) return { kind: 'here', route };
  const facility = facilities.find((f) => f.facility_id === n.facility_id);
  return facility === undefined ? { kind: 'none', reason: 'elsewhere' } : { kind: 'switch', facility, route };
}

/** The kinds about a branch order decision (0032), told at the side that did not make it; each opens its order. */
export const BRANCH_ORDER_NOTIFICATION_KINDS = [
  'branch_order_placed', 'branch_order_changed', 'branch_order_approved', 'branch_order_rejected',
  'branch_order_cancelled', 'branch_order_dispatched', 'branch_order_dispatch_reversed',
  'branch_order_received', 'branch_order_receipt_reversed',
] as const;

/** The kinds about a delivery (0190): a load, told at the branch; it opens the order as a branch order line does. */
export const DELIVERY_NOTIFICATION_KINDS = ['delivery_loaded'] as const;

/** The kinds about a request decision (0092), told to the other side; each opens its request. */
export const REQUEST_NOTIFICATION_KINDS = [
  'request_given', 'request_handed_on', 'request_due_changed', 'request_done', 'request_reopened', 'request_cancelled',
] as const;

/**
 * The kinds about an approval (0094): what waits for whoever may approve it, and the answer told
 * to whoever asked, and a payment marked paid told to its raiser (0230, A2). An order's opens at
 * its facility; finance's organisation-wide.
 */
export const APPROVAL_NOTIFICATION_KINDS = [
  'purchase_order_waiting', 'purchase_order_approved', 'purchase_order_rejected',
  'supplier_invoice_waiting', 'supplier_invoice_approved', 'supplier_invoice_rejected',
  'payment_request_waiting', 'payment_request_approved', 'payment_request_rejected',
  'payment_change_waiting', 'payment_change_approved', 'payment_change_rejected',
  'payment_request_paid',
] as const;

/**
 * The kinds about a calendar entry (0096): an invitation, a change and a cancellation told to
 * whoever is invited, and an answer told to the owner. Each opens its entry where the person is.
 */
export const CALENDAR_NOTIFICATION_KINDS = [
  'calendar_invited', 'calendar_changed', 'calendar_cancelled', 'calendar_answered',
] as const;

export const NOTIFICATION_KINDS = ['stock_below_zero', 'stock_low', 'lot_due', 'lot_expired', ...BRANCH_ORDER_NOTIFICATION_KINDS,
  'message_received', ...REQUEST_NOTIFICATION_KINDS, ...APPROVAL_NOTIFICATION_KINDS, ...CALENDAR_NOTIFICATION_KINDS,
  ...DELIVERY_NOTIFICATION_KINDS] as const;

const APPROVAL_KINDS: ReadonlySet<string> = new Set(APPROVAL_NOTIFICATION_KINDS);

const CALENDAR_KINDS: ReadonlySet<string> = new Set(CALENDAR_NOTIFICATION_KINDS);

const REQUEST_KINDS: ReadonlySet<string> = new Set(REQUEST_NOTIFICATION_KINDS);

/** The topics in 0096's order (0092's, approvals and the calendar): each person turns any of them off for their own bell. */
export const NOTIFICATION_TOPICS = ['stock', 'lots', 'branch_orders', 'messages', 'requests', 'approvals', 'calendar'] as const;

/** The kinds about a lot's expiry (0030): each names one lot of one item, and opens that item's stock card. */
const LOT_KINDS: ReadonlySet<string> = new Set(['lot_due', 'lot_expired']);

/** The kinds about a stock decision, which open it (0021, 0022): both name one, by notification_names_its_source. */
const STOCK_DECISION_KINDS: ReadonlySet<string> = new Set(['stock_below_zero', 'stock_low']);

const BRANCH_ORDER_KINDS: ReadonlySet<string> = new Set([...BRANCH_ORDER_NOTIFICATION_KINDS, ...DELIVERY_NOTIFICATION_KINDS]);

/**
 * What a kind's words are filled with: the code of the facility it happened at, and on a
 * branch order notification the order's number and its two sides' codes. A branch order
 * notification whose order could not be read keeps its placeholders rather than saying
 * something untrue.
 */
export function kindVars(n: Notification, lang: Lang = 'en'): Record<string, string> {
  const vars: Record<string, string> = n.facility_code === null ? {} : { code: n.facility_code };
  if (n.conversation !== null) vars['subject'] = n.conversation.subject;
  if (n.request !== null) vars['title'] = n.request.title;
  if (n.approval !== null) vars['number'] = n.approval.number;
  if (n.calendar !== null) {
    vars['title'] = n.calendar.title;
    if (n.calendar.answer !== null) vars['answer'] = t(lang, n.calendar.answer === 'accepted' ? 'cal_answer_accepted' : 'cal_answer_declined');
  }
  if (n.branch_order !== null) {
    vars['number'] = n.branch_order.number;
    vars['branch'] = n.branch_order.branch_code;
    vars['supplier'] = n.branch_order.supplier_code;
  }
  return vars;
}

/**
 * The words for a kind, only for a kind the console knows: a kind named like another
 * string's tail (`unread`, `open_at`) must not borrow that string (found in review).
 */
export function kindKey(kind: string): Key | null {
  return (NOTIFICATION_KINDS as readonly string[]).includes(kind) ? asKey(`notif_${kind}`) : null;
}

/** Turning a topic the other way: the choice read is its stamp, null where never chosen; no person. */
export function choiceBody(ids: { decision_id: string }, facilityId: string | null, choice: NotificationChoice): SetNotificationChoiceInput {
  return {
    facility_id: facilityId, decision_id: ids.decision_id, topic: choice.topic, muted: !choice.muted,
    expected_decision_id: choice.as_of_decision_id,
  };
}

/** Whether a lost choice is known to have landed: a topic now stands on it. */
export function choiceRecorded(seen: readonly NotificationChoice[], decisionId: string): boolean {
  return seen.some((c) => c.as_of_decision_id === decisionId);
}
