/**
 * What the notifications function asks the database: 0021's three runtime routes, one
 * method each.
 *
 * As ./stock-db.ts: every method takes the actor FIRST and as its own argument, never
 * inside an input object. The only caller is ./notifications.ts, which passes
 * `session.personId` there and nothing else (ADR-0025). A person reads, counts and marks
 * only their own notifications: 0021 asks for no other.
 *
 * The producer, the rule of who may open what, and the purge are not here: the runtime
 * cannot call them (ADR-0030 §6).
 */

/** One item a stock notification names, read now through the reader's own access. */
export interface NotificationItem {
  readonly item_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
  readonly base_unit_key: string;
  /** Decimal text: the balance the decision left, in the item's base unit. */
  readonly on_hand: string;
  /** Decimal text: on a stock_low notification only, the minimum it crossed (0022). */
  readonly minimum?: string;
  /** On a lot_due or lot_expired notification only (0030): the lot, its code read now, and its expiry as 'YYYY-MM-DD'. */
  readonly lot_id?: string;
  readonly lot_code?: string;
  readonly expires_on?: string;
}

/** One notification, as erp.list_notifications() returns it. */
export interface Notification {
  readonly notification_id: string;
  /** The page cursor, as decimal text of an int8: a whole number no client can round. */
  readonly seq: string;
  /** 'stock_below_zero', 'stock_low' (0022), 'lot_due' or 'lot_expired' (0030), 'branch_order_…' (0032); each later module adds its own. */
  readonly kind: string;
  /** Null for a message or request notification (0092), which is its people's, wherever they work, for a finance approval (0094), which is the organisation's, and for a calendar one (0096). */
  readonly facility_id: string | null;
  readonly facility_code: string | null;
  /** What it is about, for a stock notification; null for a lot one, whose lot is on its item. */
  readonly stock_decision_id: string | null;
  readonly created_at: string;
  readonly read_at: string | null;
  readonly items: readonly NotificationItem[];
  /** On a branch order notification only (0032): the order's id and number and its two sides, read now; null otherwise. */
  readonly branch_order: NotificationBranchOrder | null;
  /** On a message notification only (0092): its conversation's id and subject, read now; null otherwise. */
  readonly conversation: { readonly conversation_id: string; readonly subject: string } | null;
  /** On a request notification only (0092): its request's id and title, read now; null otherwise. */
  readonly request: { readonly request_id: string; readonly title: string } | null;
  /**
   * On an approval notification only (0094): the record waiting or answered, and the number a
   * person knows it by (the order's, or the invoice's), read now; never an amount. Null otherwise.
   */
  readonly approval: {
    readonly record: 'purchase_order' | 'supplier_invoice' | 'payment_request' | 'payment_change';
    readonly id: string;
    readonly number: string;
  } | null;
  /**
   * On a calendar notification only (0096): its entry's id, title and start, read now, and on an
   * answer the answer given. Null otherwise.
   */
  readonly calendar: {
    readonly entry_id: string;
    readonly title: string;
    readonly all_day: boolean;
    readonly starts_at: string | null;
    readonly first_day: string | null;
    readonly answer: 'accepted' | 'declined' | null;
  } | null;
}

/** The order a branch order notification is about (0032), as erp.list_notifications() reads it now. */
export interface NotificationBranchOrder {
  readonly branch_order_id: string;
  readonly number: string;
  readonly branch_id: string;
  readonly branch_code: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
}

export interface NotificationQuery {
  /** Where the bell is asked; null asks organisation-wide, as every read may. */
  readonly facilityId: string | null;
  /** Decimal text of a seq: the page ends before it. */
  readonly beforeSeq: string | null;
  readonly limit: number;
}

export interface MarkNotificationsRead {
  readonly facilityId: string | null;
  /** 1 to 100 ids, or null for every unread one. Never empty: 0021 refuses that. */
  readonly notificationIds: readonly string[] | null;
}

export interface NotificationsDb {
  listNotifications(actor: string, query: NotificationQuery): Promise<readonly Notification[]>;
  countUnreadNotifications(actor: string, facilityId: string | null): Promise<number>;
  /** How many it marked: none, for ones already read, which is no error. */
  markNotificationsRead(actor: string, input: MarkNotificationsRead): Promise<number>;
}
