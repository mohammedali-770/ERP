/**
 * What the edge layer asks the database, and the answers it accepts.
 *
 * The edge functions reach the ERP only through SECURITY DEFINER routes (ADR-0023), so
 * this interface is a list of routes, not a query builder. The one implementation that
 * talks to PostgreSQL is `../_deno/db.ts`; the tests here use a fake. Nothing in
 * `_shared/` imports a driver, so Node can typecheck and test every line of it.
 *
 * Every answer is checked on the way in. A route that answers a status this file does
 * not know is a migration and an edge out of step, and that is an error, not a
 * response to pass on.
 */
import type { ItemsDb } from './items-db.ts';
import type { SuppliersDb } from './suppliers-db.ts';
import type { TransferPricesDb } from './transfer-prices-db.ts';
import type { FacilitiesDb } from './facilities-db.ts';
import type { StockDb } from './stock-db.ts';
import type { NotificationsDb } from './notifications-db.ts';
import type { StockAlertsDb } from './stock-alerts-db.ts';
import type { PurchaseOrdersDb } from './purchase-orders-db.ts';
import type { OrderingSetupDb } from './ordering-setup-db.ts';
import type { BranchOrdersDb } from './branch-orders-db.ts';
import type { BranchOrderReportsDb } from './branch-order-reports-db.ts';
import type { ProductionDb } from './production-db.ts';
import type { LotsDb } from './lots-db.ts';
import type { PreferencesDb } from './preferences-db.ts';
import type { ChangeLogDb } from './change-log-db.ts';
import type { BranchStockDb } from './branch-stock-db.ts';
import type { MaintenanceDb } from './maintenance-db.ts';
import type { SupplierInvoicesDb } from './supplier-invoices-db.ts';
import type { PaymentRequestsDb } from './payment-requests-db.ts';
import type { CashPurchasesDb } from './cash-purchases-db.ts';
import type { TillSalesDb } from './till-sales-db.ts';
import type { HomeDb } from './home-db.ts';
import type { CostingDb } from './costing-db.ts';
import type { RolesDb } from './roles-db.ts';
import type { CapabilitiesDb } from './capabilities-db.ts';
import type { MessagesDb } from './messages-db.ts';
import type { DeliveriesDb } from './deliveries-db.ts';
import type { BooksDb } from './books-db.ts';
import type { StaffDb } from './staff-db.ts';

/** `erp.sign_in()`: `erp.verify_pin()`'s answer, plus a token on `ok` (0014). */
export type SignInAnswer =
  | { readonly status: 'ok'; readonly person_id: string; readonly token: string; readonly expires_at: string }
  | { readonly status: 'wrong'; readonly attempts_left?: number }
  | { readonly status: 'locked'; readonly locked_until: string }
  | { readonly status: 'disabled' }
  | { readonly status: 'throttled' };

/** `erp.resolve_session()`: who a token names now, or why it names nobody. */
export type SessionAnswer =
  | { readonly status: 'ok'; readonly person_id: string; readonly expires_at: string }
  | { readonly status: SessionRefusal };

export type SessionRefusal = 'invalid' | 'ended' | 'expired' | 'idle' | 'disabled';

/** `erp.sign_out()`. */
export type SignOutAnswer = { readonly status: 'ok' | 'invalid' };

/**
 * `erp.viewer()` (0015): what the console shows one person at one facility. Checked for
 * shape only — the console builds its menu from it, and the database refuses whatever a
 * menu shows regardless (CAP-P04).
 */
export interface ViewerAnswer {
  readonly person: Readonly<Record<string, unknown>>;
  readonly facility_id: string | null;
  readonly org_wide: boolean;
  readonly facilities: readonly unknown[];
  readonly permissions: readonly string[];
  readonly states: Readonly<Record<string, string>>;
  readonly brands: readonly unknown[];
  readonly units: readonly unknown[];
}

export interface SessionDb {
  /** `source`: the keyed hash of the caller's address, 64 hex characters (0171). */
  signIn(employeeNumber: string, pin: string, source: string): Promise<SignInAnswer>;
  resolveSession(token: string): Promise<SessionAnswer>;
  signOut(token: string): Promise<SignOutAnswer>;
  viewer(personId: string, facilityId: string | null): Promise<ViewerAnswer>;
}

/** Every route the edge may call: the session routes, and each module's. */
export type Db = SessionDb & ItemsDb & SuppliersDb & TransferPricesDb & FacilitiesDb & StockDb & NotificationsDb
  & StockAlertsDb & PurchaseOrdersDb & OrderingSetupDb & BranchOrdersDb
  & BranchOrderReportsDb & ProductionDb & LotsDb & TillSalesDb & CashPurchasesDb & HomeDb & CostingDb & PreferencesDb & ChangeLogDb & RolesDb & CapabilitiesDb
  & SupplierInvoicesDb & PaymentRequestsDb & BranchStockDb & MessagesDb & MaintenanceDb & DeliveriesDb & BooksDb & StaffDb;

/** Raised when the database answers something this edge does not understand. */
export class UnexpectedAnswer extends Error {
  constructor(route: string, value: unknown) {
    const status = isRecord(value) ? String(value['status']) : typeof value;
    super(`${route} answered an unknown shape (status: ${status})`);
    this.name = 'UnexpectedAnswer';
  }
}

const SESSION_REFUSALS: ReadonlySet<string> = new Set(['invalid', 'ended', 'expired', 'idle', 'disabled']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

export function asSignInAnswer(value: unknown): SignInAnswer {
  if (isRecord(value)) {
    const { status } = value;
    if (status === 'ok' && isText(value['person_id']) && isText(value['token']) && isText(value['expires_at'])) {
      return { status, person_id: value['person_id'], token: value['token'], expires_at: value['expires_at'] };
    }
    if (status === 'wrong') {
      const left = value['attempts_left'];
      return typeof left === 'number' ? { status, attempts_left: left } : { status };
    }
    if (status === 'locked' && isText(value['locked_until'])) return { status, locked_until: value['locked_until'] };
    if (status === 'disabled') return { status };
    if (status === 'throttled') return { status };
  }
  throw new UnexpectedAnswer('erp.sign_in', value);
}

export function asSessionAnswer(value: unknown): SessionAnswer {
  if (isRecord(value)) {
    const { status } = value;
    if (status === 'ok' && isText(value['person_id']) && isText(value['expires_at'])) {
      return { status, person_id: value['person_id'], expires_at: value['expires_at'] };
    }
    if (typeof status === 'string' && SESSION_REFUSALS.has(status)) return { status: status as SessionRefusal };
  }
  throw new UnexpectedAnswer('erp.resolve_session', value);
}

export function asSignOutAnswer(value: unknown): SignOutAnswer {
  if (isRecord(value) && (value['status'] === 'ok' || value['status'] === 'invalid')) {
    return { status: value['status'] };
  }
  throw new UnexpectedAnswer('erp.sign_out', value);
}

export function asViewerAnswer(value: unknown): ViewerAnswer {
  if (isRecord(value) && isRecord(value['person']) && typeof value['org_wide'] === 'boolean'
      && Array.isArray(value['facilities']) && Array.isArray(value['permissions'])
      && value['permissions'].every((p) => typeof p === 'string') && isRecord(value['states'])
      && Array.isArray(value['brands']) && Array.isArray(value['units'])
      && (value['facility_id'] === null || typeof value['facility_id'] === 'string')) {
    return value as unknown as ViewerAnswer;
  }
  throw new UnexpectedAnswer('erp.viewer', value);
}
