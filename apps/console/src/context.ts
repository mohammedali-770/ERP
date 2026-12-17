/**
 * What every screen is handed: the client, the reader's language, and who is signed in
 * where. Plain TypeScript so the screens' props are typechecked by both projects.
 */
import type { LazywaitRights } from './lazywait.ts';
import type { Api, Failure, ViewerData } from './api.ts';
import type { Lang } from './i18n.ts';
import type { Viewer } from './navigation.ts';
import type { BranchOrderRights, OrderPlace } from './branch-orders.ts';
import type { ReportPlace } from './branch-order-reports.ts';
import type { OrderingRights } from './ordering-setup.ts';
import type { ProductionPlace, ProductionRights } from './production.ts';
import type { TillSalesRights } from './till-sales.ts';
import type { SupplierInvoiceRights } from './supplier-invoices.ts';
import type { PaymentRequestRights } from './payment-requests.ts';
import type { PettyCashRights } from './petty-cash.ts';
import type { MaintenanceRights } from './maintenance.ts';
import type { DeliveryRights } from './deliveries.ts';
import type { CashPurchaseRights } from './cash-purchases.ts';
import type { PurchaseRights } from './purchase-orders.ts';
import type { Route } from './route.ts';

export interface Ctx {
  readonly api: Api;
  readonly lang: Lang;
  /** erp.viewer() for the session's person at `facilityId`. */
  readonly data: ViewerData;
  readonly viewer: Viewer;
  /** Where the person is working; null is the organisation as a whole. */
  readonly facilityId: string | null;
  /** Whether the items screens offer changes here (viewer.ts, itemsWritable). */
  readonly writable: boolean;
  /** Whether the supplier screens offer changes here (viewer.ts, suppliersWritable). */
  readonly suppliersWritable: boolean;
  /** Whether the person may read suppliers here: the item page then shows who sells it. */
  readonly seesSuppliers: boolean;
  /** Whether the transfer-price screens offer changes here (viewer.ts, transferPricesWritable). */
  readonly transferPricesWritable: boolean;
  /** Whether the person may read transfer prices here: the item page then links to its prices. */
  readonly seesTransferPrices: boolean;
  /** Whether the facility screens offer changes here (viewer.ts, facilitiesWritable). */
  readonly facilitiesWritable: boolean;
  /** Whether the person may read facilities here. */
  readonly seesFacilities: boolean;
  /** Whether the stock screens offer changes here: at a warehouse or a factory only (stock.ts, stockWritable). */
  readonly stockWritable: boolean;
  /** Whether the person may let stock go below zero here, with a reason (D1; stock.ts, holdsOverride). */
  readonly stockOverride: boolean;
  /** Whether the person may read stock here: the stock entry asks for read on items too. */
  readonly seesStock: boolean;
  /** Whether the stock-alert screens offer changes here: at a warehouse or a factory only, as stock's (stock.ts, stockWritable). */
  readonly stockAlertsWritable: boolean;
  /** Whether the person may read minimums here: the entry asks for read on stock and items too. */
  readonly seesStockAlerts: boolean;
  /** Whether the person may read stock values here: the entry asks for read on items too (0033). */
  readonly seesCosting: boolean;
  /** Whether a cost may be set here: at a warehouse or factory only, by one who may read the values (costing.ts). */
  readonly costingWritable: boolean;
  /** Whether the person may read orders here: the entry asks for read on suppliers and items too. Organisation-wide, the page asks for a facility. */
  readonly seesPurchaseOrders: boolean;
  /** Whether the person may read approval limits here: their own entry, as 0023's limit read asks limits alone. */
  readonly seesPurchaseLimits: boolean;
  /** What the person may do with orders at the facility worked at, by 0023's gates (purchase-orders.ts, purchaseRights). */
  readonly purchase: PurchaseRights;
  /** What the person may do with sources, cut-offs and pars where they are working, by 0024's gates (ordering-setup.ts, orderingRights). */
  readonly ordering: OrderingRights;
  /** Where branch orders are read and acted on from: a branch, its supplier, or the organisation (branch-orders.ts, orderPlace). */
  readonly orderPlace: OrderPlace;
  /** What the person may do with branch orders there, by 0026's gates (branch-orders.ts, branchOrderRights). */
  readonly branchOrders: BranchOrderRights;
  /** Where branch order reports are read from: a warehouse or factory, or the organisation (branch-order-reports.ts, reportPlace). */
  readonly reportPlace: ReportPlace;
  /**
   * Whether the person holds read on the reports where they work. Read only at a warehouse, a
   * factory or organisation-wide (reportPlace); held at a branch, the page says where.
   */
  readonly holdsBranchOrderReports: boolean;
  /** Where production is read and decided from: a factory, or the organisation (production.ts, productionPlace). */
  readonly productionPlace: ProductionPlace;
  /** What the person may do with recipes and batches there, by 0028's gates (production.ts, productionRights). */
  readonly production: ProductionRights;
  /** What the person may do with till sales, organisation-wide only, by 0031's gates (till-sales.ts, tillSalesRights). */
  readonly tillSales: TillSalesRights;
  /** What the person may do with the Lazywait connection, organisation-wide only, by 0120's gates (lazywait.ts). */
  readonly lazywait: LazywaitRights;
  /** What the person may do with cash purchases, and whether they read the day's sheet, where they work (cash-purchases.ts, 0034). */
  readonly cashPurchases: CashPurchaseRights;
  /** What the person may do with supplier invoices, organisation-wide only, by 0050's gates (supplier-invoices.ts). */
  readonly supplierInvoices: SupplierInvoiceRights;
  /** What the person may do with payment requests, organisation-wide only, by 0051's gates (payment-requests.ts). */
  readonly paymentRequests: PaymentRequestRights;
  /** Petty cash (0220): finance's boxes organisation-wide, a keeper's at the facility worked at. */
  readonly pettyCash: PettyCashRights;
  /** What the person may do with maintenance jobs where they work, and with their own jobs, by 0100's gates (maintenance.ts). */
  readonly maintenance: MaintenanceRights;
  /** What the person may do with drivers' deliveries, and with their own stops, by 0080's gates (deliveries.ts). */
  readonly deliveries: DeliveryRights;
  /** Whether the person has a bell here (notifications.ts, bellVisible). */
  readonly seesBell: boolean;
  /** Reads the bell's unread count again, after the person has marked something read. */
  readonly refreshBell: () => void;
  /** Changes when the person asks for the bell's page afresh: a click on the bell there, or coming back to the tab. */
  readonly bellPage: number;
  /**
   * The console's refresh tick (screens/useRefresh.tsx): moves every 20 seconds while the tab is
   * in front and nobody is typing. A waiting screen adds it to its read's dependencies and reads
   * quietly on it (refresh.ts, quietRead), keeping what it shows until the answer arrives.
   */
  readonly refreshTick: number;
  /**
   * Told by every form's write lifecycle when a write is saved (screens/useWrite.tsx), so a list
   * kept beside a record changed in the panel is drawn afresh when the record closes (peek.ts).
   */
  readonly saved?: () => void;
  /**
   * Switches where the person is working to `facilityId`, then goes to `route`: how a
   * notification from another facility is opened, since a stock route reads only the
   * facility worked at. Asks first when a form holds unsaved lines, as the picker does;
   * false when the person chose to stay.
   */
  readonly workAt: (facilityId: string | null, route: Route) => boolean;
  /** A form with unsaved work registers what makes it dirty; every way out then asks first (leave.ts). Null clears it. */
  readonly setLeaveGuard: (dirty: (() => boolean) | null) => void;
  /**
   * True when a way out that is not a change of hash may go ahead: nothing typed, or the
   * person confirms leaving it. A panel opened inside a screen asks this before closing.
   */
  readonly mayLeave: () => boolean;
  /** Goes to `route`, with a notice shown once on arrival (an `already_recorded` success). */
  readonly navigate: (route: Route, notice?: string) => void;
  /**
   * Every failed call passes through here first. A session that has ended signs the
   * person out; anything else is the screen's to show. Returns true when handled.
   */
  readonly onFailure: (f: Failure) => boolean;
}
