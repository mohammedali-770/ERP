/**
 * The one file that talks to PostgreSQL (ADR-0023, ADR-0025).
 *
 * postgres.js, pinned exactly in ../deno.json and locked in ../deno.lock, connecting as
 * erp_edge: a login role that is erp_app and nothing more (0014). It calls the session
 * routes and each module's routes, and nothing else; each answer is checked by
 * ../_shared before anything else sees it.
 *
 * max: 1 and prepare: false, because a hosted project is reached through Supavisor in
 * transaction mode, where consecutive statements can land on different server
 * connections: a prepared statement made on one would not exist on the next. One
 * connection per function instance, because an instance serves one request at a time
 * often enough that more would only hold server connections idle.
 *
 * Every parameter is cast to the type the route declares. postgres.js sends untyped
 * parameters, and a function call resolves by argument type, so the casts are what make
 * a renamed or retyped route fail loudly here instead of resolving to something else.
 *
 * The decision time is the database's now(), never the caller's clock.
 *
 * JSON goes through sql.json(). postgres.js learns each parameter's type from the server
 * and serializes a jsonb one itself, so a string already JSON-encoded arrives as a JSON
 * string, not as the array it spells: an import was refused "1 to 5000 rows" for a file
 * of two until the integration test found it.
 */
import postgres from 'postgres';
import {
  asSessionAnswer, asSignInAnswer, asSignOutAnswer, asViewerAnswer, UnexpectedAnswer,
  type Db,
} from '../_shared/db.ts';
import type { ImportSummary, Item, ScanMatch } from '../_shared/items-db.ts';
import type { Supplier, SupplierDetail, SupplierImportSummary } from '../_shared/suppliers-db.ts';
import { withMinor, type ItemPrice, type PriceListRow } from '../_shared/transfer-prices-db.ts';
import type { Facility } from '../_shared/facilities-db.ts';
import type { OpeningStockSummary, StockBalance } from '../_shared/stock-db.ts';
import type { Notification } from '../_shared/notifications-db.ts';
import type { StockMinimum } from '../_shared/stock-alerts-db.ts';
import type { PurchaseOrderRow, ReturnableRow, SuggestionRow, SupplierReturnRow } from '../_shared/purchase-orders-db.ts';
import type { OrderCutoff, ParLevel, ReplenishmentSource } from '../_shared/ordering-setup-db.ts';
import type {
  BranchOrderRow, CatalogueRow, DeliveryPhotoContent, DeliveryPhotoRow, QuickFillRow,
} from '../_shared/branch-orders-db.ts';
import type { BranchScoreRow, BranchTotalRow, ItemSummaryRow, ScorecardRow } from '../_shared/branch-order-reports-db.ts';
import type { BatchRow, PlanIngredientRow, PlanRow, RecipeRow, RecipeVersion, RequirementRow, YieldRow } from '../_shared/production-db.ts';
import type { LotRow, LotRuleRow, LotTraceRow } from '../_shared/lots-db.ts';
import type { PreferencesRow } from '../_shared/preferences-db.ts';
import type { ChangeLogRow } from '../_shared/change-log-db.ts';
import type {
  BranchClosing, BranchTransfer, BranchTransferLine, BranchUsageRow, ClosingCountDue, TillDeduction, TransferBranch, WastePhotoRow,
} from '../_shared/branch-stock-db.ts';
import type {
  MaintenanceAssetRow, MaintenanceAssetDriver, MaintenanceBillCopy, MaintenanceBillRow, MaintenanceBillToInvoiceRow, MaintenanceContractor, MaintenanceCostRow, MaintenanceJobPartRow, MaintenanceJobRow, MaintenanceLicenseCopyContent, MaintenanceLicenseCopyRow, MaintenanceLicenseRow, MaintenanceScheduleRow, MaintenanceTechnician,
} from '../_shared/maintenance-db.ts';
import type {
  DeliveryBoardRow, DriverPerformanceRow, DriverRouteRow, MyDeliveryRow, PickingLine,
} from '../_shared/deliveries-db.ts';
import type { CashPurchaseRow, StockDayRow } from '../_shared/cash-purchases-db.ts';
import type {
  TillBranchRow, TillMappingRow, TillProductRow, TillProductSalesRow, TillSalesImportRow, TillSalesImportSummary,
  TillUsageRow,
} from '../_shared/till-sales-db.ts';
import { HOME_CARDS, MANAGEMENT_FIGURES, type HomeCard, type ManagementFigure } from '../_shared/home-db.ts';
import type { RolesAnswer } from '../_shared/roles-db.ts';
import type { CapabilitiesAnswer } from '../_shared/capabilities-db.ts';
import type { CostEntryRow, LossRow, RecipeCostRow, UsageCostRow, ValuationRow, ValueOnRow } from '../_shared/costing-db.ts';
import type {
  OrderToInvoiceRow, SupplierInvoiceCopyContent, SupplierInvoiceCopyRow, SupplierInvoiceRow,
} from '../_shared/supplier-invoices-db.ts';
import type {
  BudgetRow, CostCentreDepartmentRow, CostCentreImportLogRow, PaymentPartResult, PaymentPartRow, CostCentreRow, ExpenseCategoryRow, InvoiceToPayRow, PayablesCalendarLine, PaymentsOverview, PaymentsApprovalsWaiting, PaymentsBreakdownRow, ExpenseAlertRow, PaymentReminderRow, PurchaseBudgetRow, SecondApprovalLimitRow, SecondApprovalRow,
  PaymentChangeRow, PaymentProofContent, PaymentProofRow, PaymentRequestBudget, PaymentSplitRow, PaymentRequestRow, PettyCashBoxRow,
  PettyCashKeeperRow, PettyCashReceiptContent, PettyCashSpendListRow, PettyCashReceiptRow, PettyCashTopUpRow, RecurringPaymentRow, SupplierStatementRow,
} from '../_shared/payment-requests-db.ts';
import { asRefusal } from '../_shared/refusal.ts';
import type { LazywaitDb, PullOutcome } from '../_shared/lazywait-db.ts';
import type { BankImportResult, GlAccountRow, TrialBalanceRow } from '../_shared/books-db.ts';

export interface Connection extends Db {
  end(): Promise<void>;
}

/** A postgres.js connection or transaction: anything that runs a tagged query. */
type Sql = postgres.Sql | postgres.TransactionSql;

/** A refusal the routes raise becomes a Refusal; anything else stays an error. */
async function run<T>(query: () => Promise<T>): Promise<T> {
  try {
    return await query();
  } catch (error) {
    throw asRefusal(error) ?? error;
  }
}

/** The routes, over any connection or transaction. connect() is the only production caller. */
function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function makeDb(sql: Sql): Db {
  return {
    async signIn(employeeNumber, pin, source) {
      const [row] = await sql`select erp.sign_in(${employeeNumber}::text, ${pin}::text, ${source}::text) as answer`;
      return asSignInAnswer(row?.['answer']);
    },
    async resolveSession(token) {
      const [row] = await sql`select erp.resolve_session(${token}::text) as answer`;
      return asSessionAnswer(row?.['answer']);
    },
    async signOut(token) {
      const [row] = await sql`select erp.sign_out(${token}::text) as answer`;
      return asSignOutAnswer(row?.['answer']);
    },
    async viewer(personId, facilityId) {
      const [row] = await sql`select erp.viewer(${personId}::uuid, ${facilityId}::uuid) as viewer`;
      return asViewerAnswer(row?.['viewer']);
    },

    listItems: (actor, q) => run(async () => (await sql`
      select * from erp.list_items(${actor}::uuid, ${q.facilityId}::uuid, ${q.brandId}::uuid, ${q.status}::text,
                                   ${q.itemKind}::text, ${q.search}::text, ${q.afterCode}::text, ${q.limit}::integer)`
    ) as unknown as Item[]),
    getItem: (actor, facilityId, itemId) => run(async () => {
      const [row] = await sql`select * from erp.get_item(${actor}::uuid, ${facilityId}::uuid, ${itemId}::uuid)`;
      return row as unknown as Item;
    }),
    itemHistory: (actor, facilityId, itemId) => run(async () =>
      [...await sql`select * from erp.item_history(${actor}::uuid, ${facilityId}::uuid, ${itemId}::uuid)`]),
    createItem: (actor, i) => run(async () => {
      await sql`select erp.create_item(
        ${i.decisionId}::uuid, ${i.itemId}::uuid, ${i.baseUnitDecisionId}::uuid, ${i.baseItemUnitId}::uuid,
        ${i.brandId}::uuid, ${i.code}::text, ${i.itemKind}::text, ${i.baseUnitKey}::text,
        ${i.nameEn}::text, ${i.nameAr}::text, ${i.descriptionEn}::text, ${i.descriptionAr}::text,
        ${i.picturePath}::text, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    amendItem: (actor, i) => run(async () => {
      await sql`select erp.amend_item(
        ${i.decisionId}::uuid, ${i.itemId}::uuid, ${i.expectedDecisionId}::uuid,
        ${i.nameEn}::text, ${i.nameAr}::text, ${i.descriptionEn}::text, ${i.descriptionAr}::text,
        ${i.picturePath}::text, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    changeItemStatus: (actor, i) => run(async () => {
      await sql`select erp.change_item_status(
        ${i.decisionId}::uuid, ${i.itemId}::uuid, ${i.expectedDecisionId}::uuid,
        ${i.status}::text, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    addItemUnit: (actor, i) => run(async () => {
      await sql`select erp.add_item_unit(
        ${i.decisionId}::uuid, ${i.itemUnitId}::uuid, ${i.itemId}::uuid, ${i.unitKey}::text,
        ${i.factor}::numeric, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    retireItemUnit: (actor, i) => run(async () => {
      await sql`select erp.retire_item_unit(
        ${i.decisionId}::uuid, ${i.itemUnitId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    importItems: (actor, reason, rows) => run(async () => {
      const [row] = await sql`select erp.import_items(
        ${actor}::uuid, ${reason}::text, now(), ${sql.json(rows as postgres.JSONValue)}::jsonb) as summary`;
      return row?.['summary'] as ImportSummary;
    }),
    // 0300: an item's barcode, and finding an item by what is scanned.
    itemBarcodeHistory: (actor, facilityId, itemId) => run(async () =>
      [...await sql`
        select decision_id, seq::text as seq, kind, barcode, reason, actor_id, decided_at, recorded_at, is_current
          from erp.item_barcode_history(${actor}::uuid, ${facilityId}::uuid, ${itemId}::uuid)`]),
    setItemBarcode: (actor, i) => run(async () => {
      await sql`select erp.set_item_barcode(
        ${i.decisionId}::uuid, ${i.itemId}::uuid, ${i.barcode}::text, ${i.expectedDecisionId}::uuid,
        ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    clearItemBarcode: (actor, i) => run(async () => {
      await sql`select erp.clear_item_barcode(
        ${i.decisionId}::uuid, ${i.itemId}::uuid, ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    findItemByScan: (actor, facilityId, code) => run(async () => {
      const [row] = await sql`select item_id, matched_by
        from erp.find_item_by_scan(${actor}::uuid, ${facilityId}::uuid, ${code}::text)`;
      return row as unknown as ScanMatch;
    }),

    listSuppliers: (actor, q) => run(async () => (await sql`
      select * from erp.list_suppliers(${actor}::uuid, ${q.facilityId}::uuid, ${q.status}::text, ${q.search}::text,
                                       ${q.afterCode}::text, ${q.limit}::integer)`
    ) as unknown as Supplier[]),
    getSupplier: (actor, facilityId, supplierId) => run(async () => {
      const [row] = await sql`select * from erp.get_supplier(${actor}::uuid, ${facilityId}::uuid, ${supplierId}::uuid)`;
      return row as unknown as SupplierDetail;
    }),
    supplierHistory: (actor, facilityId, supplierId) => run(async () =>
      [...await sql`select * from erp.supplier_history(${actor}::uuid, ${facilityId}::uuid, ${supplierId}::uuid)`]),
    itemSuppliers: (actor, facilityId, itemId) => run(async () =>
      [...await sql`select * from erp.item_suppliers(${actor}::uuid, ${facilityId}::uuid, ${itemId}::uuid)`]),
    createSupplier: (actor, i) => run(async () => {
      await sql`select erp.create_supplier(
        ${i.decisionId}::uuid, ${i.supplierId}::uuid, ${i.code}::text, ${i.nameEn}::text, ${i.nameAr}::text,
        ${i.vatNumber}::text, ${i.crNumber}::text, ${i.paymentTermsDays}::integer, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    amendSupplier: (actor, i) => run(async () => {
      await sql`select erp.amend_supplier(
        ${i.decisionId}::uuid, ${i.supplierId}::uuid, ${i.expectedDecisionId}::uuid, ${i.nameEn}::text, ${i.nameAr}::text,
        ${i.vatNumber}::text, ${i.crNumber}::text, ${i.paymentTermsDays}::integer, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    changeSupplierStatus: (actor, i) => run(async () => {
      await sql`select erp.change_supplier_status(
        ${i.decisionId}::uuid, ${i.supplierId}::uuid, ${i.expectedDecisionId}::uuid,
        ${i.status}::text, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    setSupplierContact: (actor, i) => run(async () => {
      await sql`select erp.set_supplier_contact(
        ${i.decisionId}::uuid, ${i.supplierId}::uuid, ${i.expectedDecisionId}::uuid,
        ${i.contactPerson}::text, ${i.phone}::text, ${i.email}::text, ${i.address}::text, ${actor}::uuid, now())`;
    }),
    addSupplierItem: (actor, i) => run(async () => {
      await sql`select erp.add_supplier_item(
        ${i.decisionId}::uuid, ${i.supplierItemId}::uuid, ${i.supplierId}::uuid, ${i.itemUnitId}::uuid,
        ${i.supplierCode}::text, ${i.preferred}::boolean, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    amendSupplierItem: (actor, i) => run(async () => {
      await sql`select erp.amend_supplier_item(
        ${i.decisionId}::uuid, ${i.supplierItemId}::uuid, ${i.expectedDecisionId}::uuid,
        ${i.supplierCode}::text, ${i.preferred}::boolean, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    retireSupplierItem: (actor, i) => run(async () => {
      await sql`select erp.retire_supplier_item(
        ${i.decisionId}::uuid, ${i.supplierItemId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    importSuppliers: (actor, reason, rows) => run(async () => {
      const [row] = await sql`select erp.import_suppliers(
        ${actor}::uuid, ${reason}::text, now(), ${sql.json(rows as postgres.JSONValue)}::jsonb) as summary`;
      return row?.['summary'] as SupplierImportSummary;
    }),

    // An amount comes back from postgres.js as a string (int8), and leaves as a number.
    listTransferPrices: (actor, q) => run(async () => (await sql`
      select * from erp.list_transfer_prices(${actor}::uuid, ${q.facilityId}::uuid, ${q.search}::text,
                                             ${q.afterCode}::text, ${q.limit}::integer)`
    ).map((r) => withMinor<PriceListRow>('erp.list_transfer_prices', r, ['price_minor', 'next_price_minor']))),
    itemTransferPrices: (actor, facilityId, itemId) => run(async () => (await sql`
      select * from erp.item_transfer_prices(${actor}::uuid, ${facilityId}::uuid, ${itemId}::uuid)`
    ).map((r) => withMinor<ItemPrice>('erp.item_transfer_prices', r, ['price_minor']))),
    transferPriceHistory: (actor, facilityId, itemId) => run(async () => (await sql`
      select * from erp.transfer_price_history(${actor}::uuid, ${facilityId}::uuid, ${itemId}::uuid)`
    ).map((r) => withMinor<Record<string, unknown>>('erp.transfer_price_history', r, ['price_minor']))),
    setTransferPrice: (actor, i) => run(async () => {
      await sql`select erp.set_transfer_price(
        ${i.decisionId}::uuid, ${i.priceId}::uuid, ${i.itemUnitId}::uuid, ${i.priceMinor}::bigint, ${i.currency}::text,
        ${i.effectiveFrom}::timestamptz, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    withdrawTransferPrice: (actor, i) => run(async () => {
      await sql`select erp.withdraw_transfer_price(
        ${i.decisionId}::uuid, ${i.priceId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),

    // A coordinate comes back from postgres.js as a string (numeric), and stays one: it
    // leaves as decimal text, as it arrived, and goes in through a numeric cast.
    listFacilities: (actor, q) => run(async () => (await sql`
      select * from erp.list_facilities(${actor}::uuid, ${q.facilityId}::uuid, ${q.status}::text, ${q.search}::text,
                                        ${q.afterCode}::text, ${q.limit}::integer)`
    ) as unknown as Facility[]),
    getFacility: (actor, facilityId, targetId) => run(async () => {
      const [row] = await sql`select * from erp.get_facility(${actor}::uuid, ${facilityId}::uuid, ${targetId}::uuid)`;
      return row as unknown as Facility;
    }),
    facilityHistory: (actor, facilityId, targetId) => run(async () =>
      [...await sql`select * from erp.facility_history(${actor}::uuid, ${facilityId}::uuid, ${targetId}::uuid)`]),
    createFacility: (actor, i) => run(async () => {
      await sql`select erp.create_facility(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.operatingUnitId}::uuid, ${i.facilityType}::text,
        ${i.code}::text, ${i.nameEn}::text, ${i.nameAr}::text, ${i.addressEn}::text, ${i.addressAr}::text,
        ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    amendFacility: (actor, i) => run(async () => {
      await sql`select erp.amend_facility(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.expectedDecisionId}::uuid, ${i.nameEn}::text, ${i.nameAr}::text,
        ${i.addressEn}::text, ${i.addressAr}::text, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    setFacilityArea: (actor, i) => run(async () => {
      await sql`select erp.set_facility_area(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.expectedDecisionId}::uuid,
        ${i.latitude}::numeric, ${i.longitude}::numeric, ${i.radiusM}::integer, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    changeFacilityStatus: (actor, i) => run(async () => {
      await sql`select erp.change_facility_status(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.expectedDecisionId}::uuid,
        ${i.status}::text, ${i.reason}::text, ${actor}::uuid, now())`;
    }),

    // A quantity comes back from postgres.js as a string (numeric), and stays one, as a
    // coordinate does; a seq (int8) comes back as a string too. Inside the routes' jsonb
    // answers 0020 writes quantities and factors as text itself. Lines go through
    // sql.json() for the reason above.
    //
    // A business date is a calendar date at the facility (D3), and postgres.js parses a
    // date as a Date at UTC midnight, which a browser west of Greenwich shows as the day
    // before (found in review). So the columns are named and the date is cast to text:
    // "2026-09-25", as the database holds it.
    stockOnHand: (actor, q) => run(async () => (await sql`
      select * from erp.stock_on_hand(${actor}::uuid, ${q.facilityId}::uuid, ${q.search}::text,
                                      ${q.afterCode}::text, ${q.limit}::integer, ${q.negativeOnly}::boolean)`
    ) as unknown as StockBalance[]),
    stockHistory: (actor, q) => run(async () =>
      [...await sql`
        select decision_id, seq, kind, occurred_at, business_date::text as business_date, quantity_in, quantity_out,
               counted, reason, override_reason, actor_id, decided_at, recorded_at, reverses_decision_id,
               reversed_by_decision_id
          from erp.stock_history(${actor}::uuid, ${q.facilityId}::uuid, ${q.itemId}::uuid,
                                 ${q.beforeSeq}::bigint, ${q.limit}::integer)`]),
    getStockDecision: (actor, facilityId, decisionId) => run(async () => {
      const [row] = await sql`
        select decision_id, seq, kind, facility_id, occurred_at, business_date::text as business_date,
               reverses_decision_id, reversed_by_decision_id, override_reason, reason, actor_id, decided_at,
               recorded_at, entries, counted
          from erp.get_stock_decision(${actor}::uuid, ${facilityId}::uuid, ${decisionId}::uuid)`;
      return row as Record<string, unknown>;
    }),
    recordStockAdjustment: (actor, i) => run(async () => {
      await sql`select erp.record_stock_adjustment(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.kind}::text, ${i.occurredAt}::timestamptz,
        ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb, ${i.reason}::text, ${i.overrideReason}::text,
        ${actor}::uuid, now())`;
    }),
    recordStockCount: (actor, i) => run(async () => {
      await sql`select erp.record_stock_count(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.countedAt}::timestamptz,
        ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    reverseStockDecision: (actor, i) => run(async () => {
      await sql`select erp.reverse_stock_decision(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.targetDecisionId}::uuid, ${i.reason}::text,
        ${i.overrideReason}::text, ${actor}::uuid, now())`;
    }),
    // 0030: one count from a file. Its answer is jsonb, whose three counts (0173's lots) are small integers.
    importOpeningStock: (actor, i) => run(async () => {
      const [row] = await sql`select erp.import_opening_stock(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.countedAt}::timestamptz, ${i.fileName}::text,
        ${i.fileSha256}::text, ${sql.json(i.rows as unknown as postgres.JSONValue)}::jsonb, ${i.reason}::text,
        ${actor}::uuid, now()) as summary`;
      return row?.['summary'] as OpeningStockSummary;
    }),
    // A seq stays text, as stockHistory's; a business date is cast to text, for the reason above.
    openingStockImports: (actor, facilityId) => run(async () =>
      [...await sql`
        select decision_id, seq, occurred_at, business_date::text as business_date, file_name, file_sha256, row_count,
               reason, actor_id, recorded_at
          from erp.opening_stock_imports(${actor}::uuid, ${facilityId}::uuid)`]),

    // A seq (int8) comes back from postgres.js as a string, and stays one: it is the page
    // cursor, and a number would round it past 2^53. The items' balances are text inside
    // 0021's jsonb. A count is an integer and comes back a number. created_at and read_at
    // come back as Dates and reach the console as ISO moments to the millisecond: shown,
    // never sent back, since the cursor is the seq.
    listNotifications: (actor, q) => run(async () => (await sql`
      select notification_id, seq, kind, facility_id, facility_code, stock_decision_id, created_at, read_at, items,
             branch_order, conversation, request, approval, calendar
        from erp.list_notifications(${actor}::uuid, ${q.facilityId}::uuid, ${q.beforeSeq}::bigint, ${q.limit}::integer)`
    ) as unknown as Notification[]),
    countUnreadNotifications: (actor, facilityId) => run(async () => {
      const [row] = await sql`select erp.count_unread_notifications(${actor}::uuid, ${facilityId}::uuid) as unread`;
      return row?.['unread'] as number;
    }),
    markNotificationsRead: (actor, i) => run(async () => {
      const [row] = await sql`select erp.mark_notifications_read(
        ${actor}::uuid, ${i.facilityId}::uuid, ${i.notificationIds as string[] | null}::uuid[]) as marked`;
      return row?.['marked'] as number;
    }),

    // 0022: numerics come back as text from postgres.js, and stay text; the minimum's
    // moments as Dates, which reach the console as ISO moments.
    stockMinimums: (actor, q) => run(async () => (await sql`
      select * from erp.stock_minimums(${actor}::uuid, ${q.facilityId}::uuid, ${q.lowOnly}::boolean,
                                       ${q.afterCode}::text, ${q.limit}::integer)`
    ) as unknown as StockMinimum[]),
    stockMinimumHistory: (actor, q) => run(async () =>
      [...await sql`
        select * from erp.stock_minimum_history(${actor}::uuid, ${q.facilityId}::uuid, ${q.itemId}::uuid,
                                                ${q.beforeSeq}::bigint, ${q.limit}::integer)`]),
    setStockMinimum: (actor, i) => run(async () => {
      await sql`select erp.set_stock_minimum(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.itemUnitId}::uuid, ${i.quantity}::text,
        ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    clearStockMinimum: (actor, i) => run(async () => {
      await sql`select erp.clear_stock_minimum(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.itemId}::uuid, ${i.expectedDecisionId}::uuid,
        ${i.reason}::text, ${actor}::uuid, now())`;
    }),

    // 0023. Amounts are bigints, which postgres.js answers as text: each becomes a number
    // through withMinor(), which refuses anything not a safe integer. Inside the order's
    // JSON they are numbers already, and quantities text (0023).
    purchaseOrders: (actor, q) => run(async () => (await sql`
      select purchase_order_id, seq::text as seq, number, business_date::text as business_date, state, progress,
             supplier_id, supplier_code, supplier_name_en, supplier_name_ar, currency, vat_rate_bp,
             subtotal_minor, vat_minor, total_minor, line_count, raised_by, raised_at, as_of_decision_id
        from erp.purchase_orders(${actor}::uuid, ${q.facilityId}::uuid, ${q.state}::text, ${q.beforeSeq}::bigint,
                                 ${q.limit}::integer)`
    ).map((row) => withMinor<PurchaseOrderRow>('erp.purchase_orders', row, ['subtotal_minor', 'vat_minor', 'total_minor']))),
    getPurchaseOrder: (actor, facilityId, purchaseOrderId) => run(async () => {
      const [row] = await sql`
        select purchase_order_id, number, business_date::text as business_date, state, progress, supplier_id,
               supplier_code, supplier_name_en, supplier_name_ar, supplier_status, currency, vat_rate_bp,
               subtotal_minor, vat_minor, total_minor, raised_by, raised_at, as_of_decision_id, lines, decisions, receipts
          from erp.get_purchase_order(${actor}::uuid, ${facilityId}::uuid, ${purchaseOrderId}::uuid)`;
      return withMinor<Record<string, unknown>>('erp.get_purchase_order', row as Record<string, unknown>,
        ['subtotal_minor', 'vat_minor', 'total_minor']);
    }),
    purchaseLimitHistory: (actor, q) => run(async () => (await sql`
      select decision_id, seq::text as seq, kind, limit_minor, currency, reason, actor_id, decided_at, recorded_at, is_current
        from erp.purchase_limit_history(${actor}::uuid, ${q.facilityId}::uuid, ${q.beforeSeq}::bigint, ${q.limit}::integer)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.purchase_limit_history', row, ['limit_minor']))),
    raisePurchaseOrder: (actor, i) => run(async () => {
      await sql`select erp.raise_purchase_order(
        ${i.decisionId}::uuid, ${i.purchaseOrderId}::uuid, ${i.facilityId}::uuid, ${i.supplierId}::uuid,
        ${i.vatRateBp}::integer, ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    decidePurchaseOrder: (actor, i) => run(async () => {
      await sql`select erp.decide_purchase_order(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.purchaseOrderId}::uuid, ${i.kind}::text, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    receivePurchaseOrder: (actor, i) => run(async () => {
      await sql`select erp.receive_purchase_order(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.purchaseOrderId}::uuid, ${i.receivedAt}::timestamptz,
        ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb, ${i.deliveryNote}::text, ${actor}::uuid, now())`;
    }),
    reversePurchaseReceipt: (actor, i) => run(async () => {
      await sql`select erp.reverse_purchase_receipt(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.receiptDecisionId}::uuid, ${i.reason}::text,
        ${i.overrideReason}::text, ${actor}::uuid, now())`;
    }),
    // 0042: a return names its receipt line by number and its quantity as text; the lines go
    // as one JSON array, as a receipt's do.
    returnToSupplier: (actor, i) => run(async () => {
      await sql`select erp.return_to_supplier(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.receiptDecisionId}::uuid, ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb,
        ${i.reason}::text, ${i.overrideReason}::text, ${actor}::uuid, now())`;
    }),
    supplierReturnable: (actor, facilityId, receiptDecisionId) => run(async () => (await sql`
      select receipt_line_no, item_unit_id, item_id, code, name_en, name_ar, unit_key, factor, received, returned,
             returnable, price_minor, reversed
        from erp.supplier_returnable(${actor}::uuid, ${facilityId}::uuid, ${receiptDecisionId}::uuid)`
    ).map((row) => withMinor<ReturnableRow>('erp.supplier_returnable', row, ['price_minor']))),
    supplierReturns: (actor, q) => run(async () => (await sql`
      select decision_id, business_date::text as business_date, occurred_at, purchase_order_id, order_number,
             receipt_decision_id, supplier_id, supplier_code, supplier_name_en, supplier_name_ar, reason, actor_id,
             reversed, credit_minor, lines
        from erp.supplier_returns(${actor}::uuid, ${q.facilityId}::uuid, ${q.from}::date, ${q.to}::date)`
    ).map((row) => withMinor<SupplierReturnRow>('erp.supplier_returns', row, ['credit_minor']))),
    setPurchaseLimit: (actor, i) => run(async () => {
      await sql`select erp.set_purchase_limit(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.limitMinor}::bigint, ${i.currency}::text,
        ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    clearPurchaseLimit: (actor, i) => run(async () => {
      await sql`select erp.clear_purchase_limit(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.expectedDecisionId}::uuid, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),

    // 0024. A par and its pack's figures are numerics, which postgres.js answers as text
    // and which stay text; a cut-off is 'HH:MM' text already; a seq is cast to text. The
    // moments come back as Dates, which reach the console as ISO moments.
    replenishmentSources: (actor, q) => run(async () => (await sql`
      select * from erp.replenishment_sources(${actor}::uuid, ${q.facilityId}::uuid, ${q.suppliedBy}::uuid,
                                              ${q.afterCode}::text, ${q.limit}::integer)`
    ) as unknown as ReplenishmentSource[]),
    replenishmentSourceHistory: (actor, q) => run(async () =>
      [...await sql`
        select decision_id, seq::text as seq, kind, facility_id, facility_code, reason, actor_id, decided_at, recorded_at,
               is_current
          from erp.replenishment_source_history(${actor}::uuid, ${q.facilityId}::uuid, ${q.itemId}::uuid,
                                                ${q.beforeSeq}::bigint, ${q.limit}::integer)`]),
    orderCutoffs: (actor, q) => run(async () => (await sql`
      select * from erp.order_cutoffs(${actor}::uuid, ${q.facilityId}::uuid, ${q.afterCode}::text, ${q.limit}::integer)`
    ) as unknown as OrderCutoff[]),
    orderCutoffHistory: (actor, q) => run(async () =>
      [...await sql`
        select decision_id, seq::text as seq, kind, cutoff, reason, actor_id, decided_at, recorded_at, is_current
          from erp.order_cutoff_history(${actor}::uuid, ${q.facilityId}::uuid, ${q.beforeSeq}::bigint, ${q.limit}::integer)`]),
    parLevels: (actor, q) => run(async () => (await sql`
      select * from erp.par_levels(${actor}::uuid, ${q.facilityId}::uuid, ${q.branchId}::uuid, ${q.afterCode}::text,
                                   ${q.limit}::integer)`
    ) as unknown as ParLevel[]),
    parLevelHistory: (actor, q) => run(async () =>
      [...await sql`
        select decision_id, seq::text as seq, kind, item_unit_id, unit_key, factor, quantity, par, reason, actor_id,
               decided_at, recorded_at, is_current
          from erp.par_level_history(${actor}::uuid, ${q.facilityId}::uuid, ${q.branchId}::uuid, ${q.itemId}::uuid,
                                     ${q.beforeSeq}::bigint, ${q.limit}::integer)`]),
    setReplenishmentSource: (actor, i) => run(async () => {
      await sql`select erp.set_replenishment_source(
        ${i.decisionId}::uuid, ${i.itemId}::uuid, ${i.suppliedBy}::uuid, ${i.expectedDecisionId}::uuid, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    clearReplenishmentSource: (actor, i) => run(async () => {
      await sql`select erp.clear_replenishment_source(
        ${i.decisionId}::uuid, ${i.itemId}::uuid, ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    // 0070 (ADR-0080). A business day is cast to text, as every date this edge answers.
    branchClosings: (actor, facilityId) => run(async () => (await sql`
      select facility_id, code, name_en, name_ar, status, tz_name, closing, as_of_decision_id, effective_at,
             business_day::text as business_day
        from erp.branch_closings(${actor}::uuid, ${facilityId}::uuid)`
    ) as unknown as BranchClosing[]),
    setBranchClosing: (actor, i) => run(async () => {
      await sql`select erp.set_branch_closing(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.closing}::text, ${i.expectedDecisionId}::uuid, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    closingCountDue: (actor, facilityId) => run(async () => {
      const rows = await sql`
        select business_day::text as business_day, closes_at, open_until, decision_id
          from erp.branch_closing_count_due(${actor}::uuid, ${facilityId}::uuid)`;
      return (rows[0] as unknown as ClosingCountDue | undefined) ?? null;
    }),
    recordClosingCount: (actor, i) => run(async () => {
      await sql`select erp.record_branch_closing_count(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb,
        ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    // 0072. Each photo's bytes cross as hex text, as 0045's do, and are decoded in their order.
    recordBranchWaste: (actor, i) => run(async () => {
      await sql`select erp.record_branch_waste(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.kind}::text, ${i.occurredAt}::timestamptz,
        ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb, ${i.reason}::text, ${i.overrideReason}::text,
        ${i.photos.map((p) => p.contentType)}::text[],
        (select array_agg(decode(x.h, 'hex') order by x.n)
           from unnest(${i.photos.map((p) => toHex(p.content))}::text[]) with ordinality as x(h, n)),
        ${actor}::uuid, now())`;
    }),
    wastePhotos: (actor, facilityId, decisionId) => run(async () => (await sql`
      select seq, content_type, byte_size, sha256, added_at
        from erp.branch_waste_photos(${actor}::uuid, ${facilityId}::uuid, ${decisionId}::uuid)`
    ) as unknown as WastePhotoRow[]),
    wastePhotoContent: (actor, facilityId, decisionId, seq) => run(async () => {
      const [row] = await sql`
        select seq, content_type, encode(content, 'hex') as content_hex, sha256
          from erp.branch_waste_photo_content(${actor}::uuid, ${facilityId}::uuid, ${decisionId}::uuid, ${seq}::integer)`;
      if (row === undefined) throw new UnexpectedAnswer('erp.branch_waste_photo_content', { status: 'no row' });
      return {
        seq: row['seq'] as number, content_type: row['content_type'], sha256: row['sha256'] as string,
        content: fromHex(row['content_hex'] as string),
      };
    }),
    // 0073. A day is cast to text, and quantities are already text.
    branchTransfers: (actor, facilityId) => run(async () => (await sql`
      select transfer_id, direction, other_facility_id, other_code, other_name_en, other_name_ar, state, reason,
             sent_at, sent_on::text as sent_on, line_count, outcome_decision_id, ended_at, cancel_reason
        from erp.branch_transfers(${actor}::uuid, ${facilityId}::uuid)`
    ) as unknown as BranchTransfer[]),
    transferBranches: (actor, facilityId) => run(async () => (await sql`
      select facility_id, code, name_en, name_ar from erp.branch_transfer_branches(${actor}::uuid, ${facilityId}::uuid)`
    ) as unknown as TransferBranch[]),
    branchTransferLines: (actor, facilityId, transferId) => run(async () => (await sql`
      select line_no, item_unit_id, item_id, item_code, item_name_en, item_name_ar, unit_key, sent, received, returned
        from erp.branch_transfer_lines(${actor}::uuid, ${facilityId}::uuid, ${transferId}::uuid)`
    ) as unknown as BranchTransferLine[]),
    sendBranchTransfer: (actor, i) => run(async () => {
      await sql`select erp.send_branch_transfer(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.toFacilityId}::uuid,
        ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    receiveBranchTransfer: (actor, i) => run(async () => {
      await sql`select erp.receive_branch_transfer(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.transferId}::uuid,
        ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb, ${actor}::uuid, now())`;
    }),
    cancelBranchTransfer: (actor, i) => run(async () => {
      await sql`select erp.cancel_branch_transfer(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.transferId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    branchUsage: (actor, p) => run(async () => (await sql`
      select to_char(from_day, 'YYYY-MM-DD') as from_day, to_char(to_day, 'YYYY-MM-DD') as to_day, closing_count_id,
             item_id, code, name_en, name_ar, base_unit_key, opening, received, sent, written_off, adjusted, closing, used,
             sold, unaccounted
        from erp.branch_usage(${actor}::uuid, ${p.facilityId}::uuid, ${p.from}::date, ${p.to}::date)`
    ) as unknown as BranchUsageRow[]),
    tillDeductions: (actor, facilityId) => run(async () => (await sql`
      select facility_id, code, name_en, name_ar, to_char(starts_on, 'YYYY-MM-DD') as starts_on, as_of_decision_id
        from erp.till_deductions(${actor}::uuid, ${facilityId}::uuid)`
    ) as unknown as TillDeduction[]),
    setTillDeduction: (actor, i) => run(async () => {
      await sql`select erp.set_till_deduction(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.startsOn}::date, ${i.expectedDecisionId}::uuid, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    setOrderCutoff: (actor, i) => run(async () => {
      await sql`select erp.set_order_cutoff(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.cutoff}::text, ${i.expectedDecisionId}::uuid, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    clearOrderCutoff: (actor, i) => run(async () => {
      await sql`select erp.clear_order_cutoff(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    setParLevel: (actor, i) => run(async () => {
      await sql`select erp.set_par_level(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.branchId}::uuid, ${i.itemUnitId}::uuid, ${i.quantity}::text,
        ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    clearParLevel: (actor, i) => run(async () => {
      await sql`select erp.clear_par_level(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.branchId}::uuid, ${i.itemId}::uuid, ${i.expectedDecisionId}::uuid,
        ${i.reason}::text, ${actor}::uuid, now())`;
    }),

    // 0026. Totals and prices are bigints, which postgres.js answers as text: each becomes a
    // number through withMinor(). Inside the order's jsonb they are numbers already, and
    // quantities text. Days are cast to text: a date read as a JavaScript Date is UTC
    // midnight, a day early in Riyadh. A position goes as three numerics, from decimal text.
    branchOrders: (actor, q) => run(async () => (await sql`
      select branch_order_id, seq::text as seq, number, business_date::text as business_date, for_date::text as for_date,
             state, branch_id, branch_code, branch_name_en, branch_name_ar, supplier_id, supplier_code, supplier_name_en,
             supplier_name_ar, line_count, total_minor, currency, placed_by, placed_at, as_of_decision_id
        from erp.branch_orders(${actor}::uuid, ${q.facilityId}::uuid, ${q.state}::text, ${q.beforeSeq}::bigint,
                               ${q.limit}::integer)`
    ).map((row) => withMinor<BranchOrderRow>('erp.branch_orders', row, ['total_minor']))),
    getBranchOrder: (actor, facilityId, branchOrderId) => run(async () => {
      const [row] = await sql`
        select branch_order_id, number, business_date::text as business_date, for_date::text as for_date, cutoff_decision_id,
               state, branch_id, branch_code, branch_name_en, branch_name_ar, supplier_id, supplier_code, supplier_name_en,
               supplier_name_ar, total_minor, currency, placed_by, placed_at, lines_decision_id, as_of_decision_id,
               lines, decisions, receipts
          from erp.get_branch_order(${actor}::uuid, ${facilityId}::uuid, ${branchOrderId}::uuid)`;
      return withMinor<Record<string, unknown>>('erp.get_branch_order', row as Record<string, unknown>, ['total_minor']);
    }),
    branchOrderCatalogue: (actor, q) => run(async () => (await sql`
      select item_id, code, item_kind, base_unit_key, name_en, name_ar, item_unit_id, unit_key, factor::text as factor,
             price_minor, par::text as par
        from erp.branch_order_catalogue(${actor}::uuid, ${q.facilityId}::uuid, ${q.branchId}::uuid, ${q.supplierId}::uuid)`
    ).map((row) => withMinor<CatalogueRow>('erp.branch_order_catalogue', row, ['price_minor']))),
    placeBranchOrder: (actor, i) => run(async () => {
      await sql`select erp.place_branch_order(
        ${i.decisionId}::uuid, ${i.branchOrderId}::uuid, ${i.facilityId}::uuid, ${i.branchId}::uuid, ${i.supplierId}::uuid,
        ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb, ${i.note}::text,
        ${i.position?.latitude ?? null}::numeric, ${i.position?.longitude ?? null}::numeric,
        ${i.position?.accuracy_m ?? null}::numeric, ${actor}::uuid, now())`;
    }),
    changeBranchOrder: (actor, i) => run(async () => {
      await sql`select erp.change_branch_order(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.branchOrderId}::uuid, ${i.expectedDecisionId}::uuid,
        ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb, ${i.note}::text,
        ${i.position?.latitude ?? null}::numeric, ${i.position?.longitude ?? null}::numeric,
        ${i.position?.accuracy_m ?? null}::numeric, ${actor}::uuid, now())`;
    }),
    approveBranchOrder: (actor, i) => run(async () => {
      await sql`select erp.approve_branch_order(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.branchOrderId}::uuid, ${i.expectedDecisionId}::uuid,
        ${i.lines === null ? null : sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb, ${i.note}::text,
        ${actor}::uuid, now())`;
    }),
    rejectBranchOrder: (actor, i) => run(async () => {
      await sql`select erp.reject_branch_order(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.branchOrderId}::uuid, ${i.note}::text, ${actor}::uuid, now())`;
    }),
    cancelBranchOrder: (actor, i) => run(async () => {
      await sql`select erp.cancel_branch_order(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.branchOrderId}::uuid, ${i.note}::text,
        ${i.position?.latitude ?? null}::numeric, ${i.position?.longitude ?? null}::numeric,
        ${i.position?.accuracy_m ?? null}::numeric, ${actor}::uuid, now())`;
    }),
    dispatchBranchOrder: (actor, i) => run(async () => {
      await sql`select erp.dispatch_branch_order(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.branchOrderId}::uuid, ${i.note}::text, ${i.overrideReason}::text,
        ${actor}::uuid, now())`;
    }),
    receiveBranchOrder: (actor, i) => run(async () => {
      await sql`select erp.receive_branch_order(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.branchOrderId}::uuid,
        ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb, ${i.note}::text,
        ${i.position?.latitude ?? null}::numeric, ${i.position?.longitude ?? null}::numeric,
        ${i.position?.accuracy_m ?? null}::numeric, ${actor}::uuid, now())`;
    }),
    reverseBranchOrderDispatch: (actor, i) => run(async () => {
      await sql`select erp.reverse_branch_order_dispatch(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.branchOrderId}::uuid, ${i.note}::text, ${i.overrideReason}::text,
        ${actor}::uuid, now())`;
    }),
    reverseBranchOrderReceipt: (actor, i) => run(async () => {
      await sql`select erp.reverse_branch_order_receipt(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.branchOrderId}::uuid, ${i.note}::text, ${i.overrideReason}::text,
        ${actor}::uuid, now())`;
    }),
    // 0045. A photo's bytes cross as hex text both ways, so no driver guesses at a bytea's shape.
    addDeliveryPhoto: (actor, i) => run(async () => {
      await sql`select erp.add_delivery_photo(
        ${i.photoId}::uuid, ${i.facilityId}::uuid, ${i.branchOrderId}::uuid, ${i.receiptDecisionId}::uuid,
        ${i.contentType}::text, decode(${toHex(i.content)}::text, 'hex'), ${actor}::uuid, now())`;
    }),
    deliveryPhotos: (actor, facilityId, branchOrderId) => run(async () => (await sql`
      select photo_id, receipt_decision_id, seq, content_type, byte_size, sha256, added_by, added_at, receipt_reversed
        from erp.delivery_photos(${actor}::uuid, ${facilityId}::uuid, ${branchOrderId}::uuid)`
    ) as unknown as DeliveryPhotoRow[]),
    deliveryPhotoContent: (actor, facilityId, photoId) => run(async () => {
      const [row] = await sql`
        select photo_id, branch_order_id, content_type, encode(content, 'hex') as content_hex, sha256
          from erp.delivery_photo_content(${actor}::uuid, ${facilityId}::uuid, ${photoId}::uuid)`;
      if (row === undefined) throw new UnexpectedAnswer('erp.delivery_photo_content', { status: 'no row' });
      return {
        photo_id: row['photo_id'], branch_order_id: row['branch_order_id'], content_type: row['content_type'],
        sha256: row['sha256'], content: fromHex(row['content_hex'] as string),
      } as DeliveryPhotoContent;
    }),

    // 0027. Values are bigints, which postgres.js answers as text: each becomes a number
    // through withMinor(). Quantities and factors are cast to text, so no float touches them;
    // a period's days go as text cast to date, never through a JavaScript Date.
    branchOrderItemSummary: (actor, q) => run(async () => (await sql`
      select branch_id, branch_code, branch_name_en, branch_name_ar, supplier_id, supplier_code, supplier_name_en,
             supplier_name_ar, item_id, item_code, item_name_en, item_name_ar, base_unit_key, item_unit_id, unit_key,
             factor::text as factor, order_count, received_quantity::text as received_quantity,
             received_base_quantity::text as received_base_quantity, value_minor, currency
        from erp.branch_order_item_summary(${actor}::uuid, ${q.facilityId}::uuid, ${q.from}::date, ${q.to}::date,
                                           ${q.branchId}::uuid)`
    ).map((row) => withMinor<ItemSummaryRow>('erp.branch_order_item_summary', row, ['value_minor']))),
    branchOrderBranchTotals: (actor, q) => run(async () => (await sql`
      select branch_id, branch_code, branch_name_en, branch_name_ar, order_count, line_count, unpriced_line_count,
             value_minor, currency
        from erp.branch_order_branch_totals(${actor}::uuid, ${q.facilityId}::uuid, ${q.from}::date, ${q.to}::date)`
    ).map((row) => withMinor<BranchTotalRow>('erp.branch_order_branch_totals', row, ['value_minor']))),
    // 0077. Counts come as integers; money as bigint halalas through withMinor().
    branchScorecard: (actor, q) => run(async () => (await sql`
      select branch_id, code, name_en, name_ar, status, days_closed, closing_counts, written_off_minor,
             unexplained_minor, shortfall_minor, unpriced_items, currency
        from erp.branch_scorecard(${actor}::uuid, ${q.from}::date, ${q.to}::date)`
    ).map((row) => withMinor<ScorecardRow>('erp.branch_scorecard', row,
      ['written_off_minor', 'unexplained_minor', 'shortfall_minor']))),

    // 0310. Each branch's 100-point score.
    branchScores: (actor, q) => run(async () => (await sql`
      select branch_id, code, name_en, name_ar, status, orders, received_minor, written_off_minor, waste_permille,
             deliveries, deliveries_with_difference, closing_counts, counts_needed, rejected,
             lost_waste, lost_differences, lost_no_count, lost_rejected, score
        from erp.branch_scores(${actor}::uuid, ${q.from}::date, ${q.to}::date)`
    ).map((row) => withMinor<BranchScoreRow>('erp.branch_scores', row, ['received_minor', 'written_off_minor']))),

    // 0028. Quantities and factors come as text already; days are cast to text, so none is
    // read as a JavaScript Date, UTC midnight, a day early in Riyadh. A moment goes as text
    // with its offset, cast to timestamptz, or null for the database's clock. Lines go
    // through sql.json(), as every jsonb parameter here.
    recipes: (actor, facilityId) => run(async () => (await sql`
      select item_id, code, name_en, name_ar, item_kind, base_unit_key, item_status, recipe_id, yield_unit_id, unit_key,
             factor, yield_quantity, yield_base, effective_from, line_count, next_recipe_id, next_effective_from
        from erp.recipes(${actor}::uuid, ${facilityId}::uuid)`
    ) as unknown as RecipeRow[]),
    itemRecipes: (actor, facilityId, itemId) => run(async () => (await sql`
      select recipe_id, yield_unit_id, unit_key, factor, yield_quantity, yield_base, effective_from, status, in_force,
             as_of_decision_id, set_by, set_at, set_reason, set_decision_id, lines
        from erp.item_recipes(${actor}::uuid, ${facilityId}::uuid, ${itemId}::uuid)`
    ) as unknown as RecipeVersion[]),
    productionRequirements: (actor, q) => run(async () => (await sql`
      select recipe_id, line_no, item_id, code, name_en, name_ar, item_kind, base_unit_key, item_unit_id, unit_key,
             factor, expected_base, on_hand
        from erp.production_requirements(${actor}::uuid, ${q.facilityId}::uuid, ${q.itemUnitId}::uuid,
                                         ${q.quantity}::text, ${q.at}::timestamptz)`
    ) as unknown as RequirementRow[]),
    productionBatches: (actor, q) => run(async () => (await sql`
      select batch_id, business_date::text as business_date, produced_at, state, item_id, code, name_en, name_ar,
             base_unit_key, item_unit_id, unit_key, quantity, base_quantity, recipe_id, line_count, recorded_by,
             as_of_decision_id
        from erp.production_batches(${actor}::uuid, ${q.facilityId}::uuid, ${q.from}::date, ${q.to}::date)`
    ) as unknown as BatchRow[]),
    // 0041. Days pass as calendar text; quantities leave as text.
    productionPlan: (actor, facilityId, day) => run(async () => ({
      products: (await sql`
        select item_id, code, name_en, name_ar, item_kind, base_unit_key, ordered, orders, on_hand, to_make, recipe_id
          from erp.production_plan(${actor}::uuid, ${facilityId}::uuid, ${day}::date)`) as unknown as PlanRow[],
      ingredients: (await sql`
        select item_id, code, name_en, name_ar, item_kind, base_unit_key, needed, on_hand, short
          from erp.production_plan_ingredients(${actor}::uuid, ${facilityId}::uuid, ${day}::date)`) as unknown as PlanIngredientRow[],
    })),
    purchaseSuggestions: (actor, facilityId, days) => run(async () => (await sql`
      select item_id, code, name_en, name_ar, base_unit_key, used, days, daily_use, on_hand, on_order, cover_days, suggested,
             supplier_item_id, supplier_id, supplier_code, supplier_name_en, supplier_name_ar, item_unit_id, unit_key, factor,
             suggested_packs
        from erp.purchase_suggestions(${actor}::uuid, ${facilityId}::uuid, ${days}::integer)`
    ) as unknown as SuggestionRow[]),
    branchOrderQuickFill: (actor, q) => run(async () => (await sql`
      select item_unit_id, item_id, code, name_en, name_ar, unit_key, factor, quantity, orders_read
        from erp.branch_order_quick_fill(${actor}::uuid, ${q.facilityId}::uuid, ${q.supplierId}::uuid, ${q.basis}::text,
                                         ${q.forDate}::date)`
    ) as unknown as QuickFillRow[]),
    productionYield: (actor, q) => run(async () => (await sql`
      select batch_id, business_date::text as business_date, produced_at, state, item_id, code, name_en, name_ar,
             base_unit_key, base_quantity, line_count, lines_off, unplanned_lines, worst_line_no, worst_item_code,
             worst_percent, tolerance_percent, flagged
        from erp.production_yield(${actor}::uuid, ${q.facilityId}::uuid, ${q.from}::date, ${q.to}::date)`
    ) as unknown as YieldRow[]),
    getProductionBatch: (actor, facilityId, batchId) => run(async () => {
      const [row] = await sql`
        select batch_id, facility_id, business_date::text as business_date, produced_at, state, item_id, code, name_en,
               name_ar, base_unit_key, item_unit_id, unit_key, factor, quantity, base_quantity, recipe_id,
               recipe_effective_from, recorded_by, as_of_decision_id, lines, decisions
          from erp.get_production_batch(${actor}::uuid, ${facilityId}::uuid, ${batchId}::uuid)`;
      return row as Record<string, unknown>;
    }),
    setRecipe: (actor, i) => run(async () => {
      await sql`select erp.set_recipe(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.recipeId}::uuid, ${i.yieldUnitId}::uuid, ${i.yieldQuantity}::text,
        ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb, ${i.effectiveFrom}::timestamptz, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    withdrawRecipe: (actor, i) => run(async () => {
      await sql`select erp.withdraw_recipe(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.recipeId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    recordProductionBatch: (actor, i) => run(async () => {
      await sql`select erp.record_production_batch(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.batchId}::uuid, ${i.itemUnitId}::uuid, ${i.quantity}::text,
        ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb, ${i.producedAt}::timestamptz, ${i.note}::text,
        ${i.overrideReason}::text, ${actor}::uuid, now())`;
    }),
    reverseProductionBatch: (actor, i) => run(async () => {
      await sql`select erp.reverse_production_batch(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.batchId}::uuid, ${i.note}::text, ${i.overrideReason}::text,
        ${actor}::uuid, now())`;
    }),

    // 0029. Days are cast to text, so no Date ever carries one; quantities are numeric, which
    // postgres.js answers as text; a lot ledger entry's id is an int8, answered as text too.
    stockLots: (actor, q) => run(async () => (await sql`
      select lot_id, code, item_id, item_code, name_en, name_ar, base_unit_key, begun_on::text as begun_on,
             expires_on::text as expires_on, on_hand, expiry_state, days_left, warning_days, begun_kind,
             begun_decision_id, as_of_decision_id, supplier_lot
        from erp.stock_lots(${actor}::uuid, ${q.facilityId}::uuid, ${q.itemId}::uuid, ${q.heldOnly}::boolean)`
    ) as unknown as LotRow[]),
    lotTrace: (actor, facilityId, lotId) => run(async () => (await sql`
      select relation, lot_entry_id::text as lot_entry_id, direction, base_quantity, decision_id, kind, occurred_at,
             business_date::text as business_date, purchase_order_id, branch_order_id, batch_id, other_lot_id,
             other_lot_code
        from erp.lot_trace(${actor}::uuid, ${facilityId}::uuid, ${lotId}::uuid)`
    ) as unknown as LotTraceRow[]),
    lotRules: (actor, facilityId) => run(async () => (await sql`
      select item_id, code, item_kind, name_en, name_ar, item_status, warning_days, shelf_life_days, as_of_decision_id,
             decided_at
        from erp.lot_rules(${actor}::uuid, ${facilityId}::uuid)`
    ) as unknown as LotRuleRow[]),
    lotRuleHistory: (actor, facilityId, itemId) => run(async () =>
      [...await sql`
        select decision_id, seq::text as seq, kind, warning_days, shelf_life_days, reason, actor_id, decided_at,
               recorded_at, is_current
          from erp.lot_rule_history(${actor}::uuid, ${facilityId}::uuid, ${itemId}::uuid)`]),
    setLotRule: (actor, i) => run(async () => {
      await sql`select erp.set_lot_rule(
        ${i.decisionId}::uuid, ${i.itemId}::uuid, ${i.warningDays}::integer, ${i.shelfLifeDays}::integer,
        ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    clearLotRule: (actor, i) => run(async () => {
      await sql`select erp.clear_lot_rule(
        ${i.decisionId}::uuid, ${i.itemId}::uuid, ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    // 0035: the person is the session's, first and alone (ADR-0043).
    myPreferences: (person) => run(async () => {
      const [row] = await sql`select erp.my_preferences(${person}::uuid) as p`;
      return (row as { p: PreferencesRow }).p;
    }),
    saveMyPreference: (person, i) => run(async () => {
      await sql`select erp.save_my_preference(
        ${i.decisionId}::uuid, ${person}::uuid, ${i.kind}::text,
        ${i.kind === 'language_set' ? i.language : null}::text,
        ${i.kind === 'language_set' ? null : i.screenId}::text, now())`;
    }),
    // decided_at is answered twice: as a moment, and as microsecond text in UTC for the next page.
    // The cursor goes back as TEXT, cast in SQL: a parameter the server types timestamptz is
    // serialised by the driver through a JavaScript Date, which keeps milliseconds only, so a
    // page resumed after a row decided at .889762 skipped every row decided at .889 (found by
    // the Deno change-log test).
    changeLog: (actor, q) => run(async () => (await sql`
      select source, decision_id, kind, decided_at,
             to_char(decided_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_at,
             actor_id, record_id, record_code, record_name_en, record_name_ar, facility_id, reason
        from erp.change_log(${actor}::uuid, ${q.facilityId}::uuid, ${q.source}::text, ${q.from}::date, ${q.to}::date,
                            ${q.search}::text, ${q.mineOnly}::boolean, ${q.beforeAt}::text::timestamptz, ${q.beforeId}::uuid,
                            ${q.limit}::integer)`
    ) as unknown as ChangeLogRow[]),

    // 0034. Days are cast to text, so no Date ever carries one; quantities are text already. A
    // total is an int8, which postgres.js answers as text: withMinor() makes it a whole
    // number, refusing one past what JavaScript holds exactly. Lines go through sql.json().
    cashPurchases: (actor, q) => run(async () => (await sql`
      select decision_id, business_date::text as business_date, occurred_at, supplier_id, supplier_code,
             supplier_name_en, supplier_name_ar, slip_number, currency, total_minor, line_count, bought_by,
             reversed_by_decision_id
        from erp.cash_purchases(${actor}::uuid, ${q.facilityId}::uuid, ${q.from}::date, ${q.to}::date)`
    ).map((row) => withMinor<CashPurchaseRow>('erp.cash_purchases', row, ['total_minor']))),
    getCashPurchase: (actor, facilityId, decisionId) => run(async () => {
      const [row] = await sql`
        select decision_id, facility_id, business_date::text as business_date, occurred_at, supplier_id, supplier_code,
               supplier_name_en, supplier_name_ar, slip_number, currency, total_minor, bought_by, recorded_at,
               reversed_by_decision_id, reversed_at, reversal_reason, lines
          from erp.get_cash_purchase(${actor}::uuid, ${facilityId}::uuid, ${decisionId}::uuid)`;
      return withMinor<Record<string, unknown>>('erp.get_cash_purchase', row ?? {}, ['total_minor']);
    }),
    stockDay: (actor, facilityId, day) => run(async () => (await sql`
      select item_id, code, name_en, name_ar, item_kind, base_unit_key, opening, closing, moved
        from erp.stock_day(${actor}::uuid, ${facilityId}::uuid, ${day}::date)`
    ) as unknown as StockDayRow[]),
    recordCashPurchase: (actor, i) => run(async () => {
      await sql`select erp.record_cash_purchase(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.supplierId}::uuid, ${i.boughtAt}::timestamptz,
        ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb, ${i.slipNumber}::text, ${actor}::uuid, now())`;
    }),
    reverseCashPurchase: (actor, i) => run(async () => {
      await sql`select erp.reverse_cash_purchase(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.purchaseDecisionId}::uuid, ${i.reason}::text,
        ${i.overrideReason}::text, ${actor}::uuid, now())`;
    }),
    // 0031. Organisation-wide: no route takes a facility. Amounts are bigints, which
    // postgres.js answers as text: each becomes a number through withMinor(). A seq is cast
    // to text and stays text; days are cast to text, never read as a JavaScript Date; and
    // quantities come as text already. A file's rows go through sql.json(), as every jsonb.
    importTillSales: (actor, i) => run(async () => {
      const [row] = await sql`select erp.import_till_sales(
        ${i.decisionId}::uuid, ${i.fileName}::text, ${i.amountsVatBp}::integer,
        ${sql.json(i.rows as unknown as postgres.JSONValue)}::jsonb,
        ${sql.json(i.leftOut as unknown as postgres.JSONValue)}::jsonb, ${i.note}::text, ${actor}::uuid, now()) as summary`;
      return row?.['summary'] as TillSalesImportSummary;
    }),
    setTillProductMapping: (actor, i) => run(async () => {
      await sql`select erp.set_till_product_mapping(
        ${i.decisionId}::uuid, ${i.tillProductId}::uuid, ${i.effectiveFrom}::date,
        ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    clearTillProductMapping: (actor, i) => run(async () => {
      await sql`select erp.clear_till_product_mapping(
        ${i.decisionId}::uuid, ${i.tillProductId}::uuid, ${i.effectiveFrom}::date, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    tillSalesImports: (actor, q) => run(async () => (await sql`
      select decision_id, seq::text as seq, brand_id, file_name, amounts_vat_bp, first_day::text as first_day,
             last_day::text as last_day, row_count, line_count, day_count, standing_day_count, amount_minor, left_out,
             left_out_row_count, note, actor_id, decided_at, currency
        from erp.till_sales_imports(${actor}::uuid, ${q.decisionId}::uuid, ${q.beforeSeq}::bigint, ${q.limit}::integer)`
    ).map((row) => withMinor<TillSalesImportRow>('erp.till_sales_imports', row, ['amount_minor']))),
    tillProducts: (actor, q) => run(async () => (await sql`
      select till_product_id, brand_id, code, name, first_decision_id, first_seen_at, mapping_decision_id,
             mapping_effective_from::text as mapping_effective_from, mapping_line_count, first_menu_sync_id,
             menu_price_minor, menu_category_name
        from erp.till_products(${actor}::uuid, ${q.on}::date, ${q.unmappedOnly}::boolean, ${q.afterCode}::text,
                               ${q.afterId}::uuid, ${q.limit}::integer)`
    ).map((row) => withMinor<TillProductRow>('erp.till_products', row, ['menu_price_minor']))),
    tillProductMappings: (actor, tillProductId) => run(async () => (await sql`
      select decision_id, seq::text as seq, kind, effective_from::text as effective_from, in_force_today, reason, actor_id,
             decided_at, lines
        from erp.till_product_mappings(${actor}::uuid, ${tillProductId}::uuid)`
    ) as unknown as TillMappingRow[]),
    tillSalesByBranch: (actor, q) => run(async () => (await sql`
      select branch_id, branch_code, branch_name_en, branch_name_ar, day_count, amount_minor, unmapped_amount_minor,
             unmapped_line_count, currency
        from erp.till_sales_by_branch(${actor}::uuid, ${q.from}::date, ${q.to}::date)`
    ).map((row) => withMinor<TillBranchRow>('erp.till_sales_by_branch', row, ['amount_minor', 'unmapped_amount_minor']))),
    tillSalesByProduct: (actor, q) => run(async () => (await sql`
      select till_product_id, code, name, quantity, amount_minor, unmapped_quantity, currency
        from erp.till_sales_by_product(${actor}::uuid, ${q.branchId}::uuid, ${q.from}::date, ${q.to}::date)`
    ).map((row) => withMinor<TillProductSalesRow>('erp.till_sales_by_product', row, ['amount_minor']))),
    tillSalesUsage: (actor, q) => run(async () => (await sql`
      select item_id, code, name_en, name_ar, item_kind, base_unit_key, expected_base_quantity, received_base_quantity,
             difference_base_quantity
        from erp.till_sales_usage(${actor}::uuid, ${q.branchId}::uuid, ${q.from}::date, ${q.to}::date)`
    ) as unknown as TillUsageRow[]),
    // 0037. The cards come back in 0037's order, and one this edge does not know is an
    // error, not a card to pass on: a migration and an edge out of step. Values are bigints,
    // which postgres.js answers as text; withMinor() makes each a number, or keeps null.
    homeCards: (actor, q) => run(async () => (await sql`
      select card, total, oldest_at, value_minor, currency
        from erp.home_cards(${actor}::uuid, ${q.facilityId}::uuid, ${q.month}::date)`
    ).map((row) => {
      if (!(HOME_CARDS as readonly unknown[]).includes(row['card'])) throw new UnexpectedAnswer('erp.home_cards', { status: `card ${String(row['card'])}` });
      return withMinor<HomeCard>('erp.home_cards', row, ['value_minor']);
    })),
    // 0044. Two amounts per figure, int8 through withMinor; the periods are dates, sent as text.
    managementFigures: (actor, day) => run(async () => (await sql`
      select figure, this_minor, last_minor, partial, this_from::text as this_from, this_to::text as this_to,
             last_from::text as last_from, last_to::text as last_to, currency
        from erp.management_figures(${actor}::uuid, ${day}::text::date)`
    ).map((row) => {
      if (!(MANAGEMENT_FIGURES as readonly unknown[]).includes(row['figure'])) {
        throw new UnexpectedAnswer('erp.management_figures', { status: `figure ${String(row['figure'])}` });
      }
      return withMinor<ManagementFigure>('erp.management_figures', row, ['this_minor', 'last_minor']);
    })),
    // 0033. Amounts are int8, which postgres.js answers as text: withMinor makes each a number,
    // or refuses an answer past 2^53. A unit cost and a quantity are numeric, answered as text;
    // a cost entry's id is an int8, kept as text.
    stockValuation: (actor, facilityId) => run(async () => (await sql`
      select facility_id, facility_code, item_id, code, item_kind, base_unit_key, name_en, name_ar, item_status,
             on_hand::text as on_hand, value_minor, unit_cost::text as unit_cost, has_cost, cost_decision_id,
             as_of_cost_entry_id::text as as_of_cost_entry_id, updated_at
        from erp.stock_valuation(${actor}::uuid, ${facilityId}::uuid)`
    ).map((r) => withMinor<ValuationRow>('erp.stock_valuation', r, ['value_minor']))),
    stockCostHistory: (actor, q) => run(async () => (await sql`
      select cost_entry_id::text as cost_entry_id, movement, kind, stock_decision_id, cost_decision_id, occurred_at,
             base_quantity::text as base_quantity, basis, value_minor, adjustment_minor,
             on_hand_after::text as on_hand_after, value_after_minor, unit_cost_after::text as unit_cost_after,
             unit_key, price_minor, reason, actor_id, costed_at
        from erp.stock_cost_history(${actor}::uuid, ${q.facilityId}::uuid, ${q.itemId}::uuid,
                                    ${q.beforeEntryId}::bigint, ${q.limit}::integer)`
    ).map((r) => withMinor<CostEntryRow>('erp.stock_cost_history', r,
      ['value_minor', 'adjustment_minor', 'value_after_minor', 'price_minor']))),
    setStockCost: (actor, i) => run(async () => {
      await sql`select erp.set_stock_cost(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.itemUnitId}::uuid, ${i.priceMinor}::bigint,
        ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    // 0060 (ADR-0070). The reads answer jsonb whole; a permission list goes as jsonb, built by
    // sql.json() from the objects the router built, never from a client's own text.
    // 0172 (ADR-0130 §6): the capability switches. The reads answer jsonb whole.
    listCapabilities: (actor) => run(async () => {
      const [row] = await sql`select erp.list_capabilities(${actor}::uuid) as c`;
      return (row as { c: CapabilitiesAnswer }).c;
    }),
    capabilityHistory: (actor, capabilityKey) => run(async () => {
      const [row] = await sql`select erp.capability_history(${actor}::uuid, ${capabilityKey}::text) as h`;
      return (row as { h: Record<string, unknown>[] }).h;
    }),
    setCapabilityState: (actor, i) => run(async () => {
      await sql`select erp.set_capability_state(
        ${i.decisionId}::uuid, ${i.capabilityKey}::text, ${i.facilityId}::uuid, ${i.state}::text,
        ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    listRoles: (actor) => run(async () => {
      const [row] = await sql`select erp.list_roles(${actor}::uuid) as r`;
      return (row as { r: RolesAnswer }).r;
    }),
    roleHistory: (actor, roleKey) => run(async () => {
      const [row] = await sql`select erp.role_history(${actor}::uuid, ${roleKey}::text) as h`;
      return (row as { h: Record<string, unknown>[] }).h;
    }),
    createRole: (actor, i) => run(async () => {
      await sql`select erp.create_role(
        ${i.decisionId}::uuid, ${i.roleKey}::text, ${i.nameEn}::text, ${i.nameAr}::text,
        ${sql.json(i.permissions as unknown as postgres.JSONValue)}::jsonb, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    renameRole: (actor, i) => run(async () => {
      await sql`select erp.rename_role(
        ${i.decisionId}::uuid, ${i.roleKey}::text, ${i.nameEn}::text, ${i.nameAr}::text, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    changeRolePermissions: (actor, i) => run(async () => {
      await sql`select erp.change_role_permissions(
        ${i.decisionId}::uuid, ${i.roleKey}::text,
        ${sql.json(i.granted as unknown as postgres.JSONValue)}::jsonb,
        ${sql.json(i.revoked as unknown as postgres.JSONValue)}::jsonb, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    retireRole: (actor, i) => run(async () => {
      await sql`select erp.retire_role(${i.decisionId}::uuid, ${i.roleKey}::text, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    listPeople: (actor) => run(async () => {
      const [row] = await sql`select erp.list_people(${actor}::uuid) as p`;
      return (row as { p: Record<string, unknown>[] }).p;
    }),
    grantRole: (actor, i) => run(async () => {
      await sql`select erp.grant_role(
        ${i.decisionId}::uuid, ${i.personId}::uuid, ${i.roleKey}::text, ${i.facilityId}::uuid, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    revokeRole: (actor, i) => run(async () => {
      await sql`select erp.revoke_role(
        ${i.decisionId}::uuid, ${i.personId}::uuid, ${i.roleKey}::text, ${i.facilityId}::uuid, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    // 0090 (ADR-0100). The reads answer jsonb whole; a list of people goes as a uuid array.
    teams: (actor) => run(async () => {
      const [row] = await sql`select erp.teams(${actor}::uuid) as t`;
      return (row as { t: Record<string, unknown>[] }).t;
    }),
    getTeam: (actor, teamId) => run(async () => {
      const [row] = await sql`select erp.get_team(${actor}::uuid, ${teamId}::uuid) as t`;
      return (row as { t: Record<string, unknown> }).t;
    }),
    teamPeople: (actor) => run(async () => {
      const [row] = await sql`select erp.team_people(${actor}::uuid) as p`;
      return (row as { p: Record<string, unknown>[] }).p;
    }),
    createTeam: (actor, i) => run(async () => {
      await sql`select erp.create_team(${i.decisionId}::uuid, ${i.teamId}::uuid, ${i.nameEn}::text, ${i.nameAr}::text,
        ${actor}::uuid, now())`;
    }),
    renameTeam: (actor, i) => run(async () => {
      await sql`select erp.rename_team(${i.decisionId}::uuid, ${i.teamId}::uuid, ${i.nameEn}::text, ${i.nameAr}::text,
        ${actor}::uuid, now())`;
    }),
    changeTeamMember: (actor, i) => run(async () => {
      await sql`select erp.change_team_member(${i.decisionId}::uuid, ${i.teamId}::uuid, ${i.personId}::uuid,
        ${i.kind}::text, ${actor}::uuid, now())`;
    }),
    retireTeam: (actor, i) => run(async () => {
      await sql`select erp.retire_team(${i.decisionId}::uuid, ${i.teamId}::uuid, ${actor}::uuid, now())`;
    }),
    messageRecipients: (actor, facilityId) => run(async () => {
      const [row] = await sql`select erp.message_recipients(${actor}::uuid, ${facilityId}::uuid) as r`;
      return (row as { r: Record<string, unknown> }).r;
    }),
    myConversations: (actor, q) => run(async () => {
      const [row] = await sql`select erp.my_conversations(${actor}::uuid, ${q.facilityId}::uuid, ${q.before}::bigint,
        ${q.limit}::integer) as c`;
      return (row as { c: Record<string, unknown> }).c;
    }),
    getConversation: (actor, q) => run(async () => {
      const [row] = await sql`select erp.get_conversation(${actor}::uuid, ${q.facilityId}::uuid, ${q.conversationId}::uuid,
        ${q.before}::bigint, ${q.limit}::integer) as c`;
      return (row as { c: Record<string, unknown> }).c;
    }),
    startConversation: (actor, i) => run(async () => {
      await sql`select erp.start_conversation(${i.conversationId}::uuid, ${i.messageId}::uuid, ${i.kind}::text,
        ${i.teamId}::uuid, ${i.personIds as string[] | null}::uuid[], ${i.subject}::text,
        ${i.body}::text, ${actor}::uuid, ${i.facilityId}::uuid, now())`;
    }),
    sendMessage: (actor, i) => run(async () => {
      await sql`select erp.send_message(${i.messageId}::uuid, ${i.conversationId}::uuid, ${i.body}::text, ${actor}::uuid,
        ${i.facilityId}::uuid, now())`;
    }),
    markConversationRead: (actor, i) => run(async () => {
      await sql`select erp.mark_conversation_read(${actor}::uuid, ${i.facilityId}::uuid, ${i.conversationId}::uuid,
        ${i.messageId}::uuid)`;
    }),
    // 0091 (ADR-0101). Days pass as calendar text; the request is the path's.
    myRequests: (actor, q) => run(async () => {
      const [row] = await sql`select erp.my_requests(${actor}::uuid, ${q.facilityId}::uuid, ${q.closed}::boolean) as r`;
      return (row as { r: Record<string, unknown> }).r;
    }),
    getRequest: (actor, q) => run(async () => {
      const [row] = await sql`select erp.get_request(${actor}::uuid, ${q.facilityId}::uuid, ${q.requestId}::uuid) as r`;
      return (row as { r: Record<string, unknown> }).r;
    }),
    requestOwners: (actor, facilityId) => run(async () => {
      const [row] = await sql`select erp.request_owners(${actor}::uuid, ${facilityId}::uuid) as p`;
      return (row as { p: Record<string, unknown>[] }).p;
    }),
    raiseRequest: (actor, i) => run(async () => {
      await sql`select erp.raise_request(${i.decisionId}::uuid, ${i.requestId}::uuid, ${i.title}, ${i.body}, ${i.ownerId}::uuid,
        ${i.dueOn}::date, ${i.aboutScreen}, ${i.aboutPath}, ${actor}::uuid, ${i.facilityId}::uuid, now())`;
    }),
    reassignRequest: (actor, i) => run(async () => {
      await sql`select erp.reassign_request(${i.decisionId}::uuid, ${i.requestId}::uuid, ${i.ownerId}::uuid, ${i.reason},
        ${actor}::uuid, ${i.facilityId}::uuid, now())`;
    }),
    changeRequestDue: (actor, i) => run(async () => {
      await sql`select erp.change_request_due(${i.decisionId}::uuid, ${i.requestId}::uuid, ${i.dueOn}::date,
        ${actor}::uuid, ${i.facilityId}::uuid, now())`;
    }),
    finishRequest: (actor, i) => run(async () => {
      await sql`select erp.finish_request(${i.decisionId}::uuid, ${i.requestId}::uuid, ${i.note},
        ${actor}::uuid, ${i.facilityId}::uuid, now())`;
    }),
    closeOrReopenRequest: (actor, i) => run(async () => {
      if (i.step === 'reopen') {
        await sql`select erp.reopen_request(${i.decisionId}::uuid, ${i.requestId}::uuid, ${i.reason},
          ${actor}::uuid, ${i.facilityId}::uuid, now())`;
      } else {
        await sql`select erp.cancel_request(${i.decisionId}::uuid, ${i.requestId}::uuid, ${i.reason},
          ${actor}::uuid, ${i.facilityId}::uuid, now())`;
      }
    }),
    myCalendar: (actor, q) => run(async () => {
      const [row] = await sql`select erp.my_calendar(${actor}::uuid, ${q.facilityId}::uuid, ${q.from}::date, ${q.to}::date) as r`;
      return (row as { r: Record<string, unknown> }).r;
    }),
    getCalendarEntry: (actor, q) => run(async () => {
      const [row] = await sql`select erp.get_calendar_entry(${actor}::uuid, ${q.facilityId}::uuid, ${q.entryId}::uuid) as r`;
      return (row as { r: Record<string, unknown> }).r;
    }),
    calendarPeople: (actor, facilityId) => run(async () => {
      const [row] = await sql`select erp.calendar_people(${actor}::uuid, ${facilityId}::uuid) as r`;
      return (row as { r: Record<string, unknown> }).r;
    }),
    makeCalendarEntry: (actor, i) => run(async () => {
      await sql`select erp.make_calendar_entry(${i.decisionId}::uuid, ${i.entryId}::uuid, ${i.title}::text, ${i.notes}::text,
        ${i.place}::text, ${i.allDay}::boolean, ${i.startsAt}::timestamptz, ${i.endsAt}::timestamptz, ${i.firstDay}::date,
        ${i.lastDay}::date, ${i.teamId}::uuid, ${i.company}::boolean, ${i.invitees as string[]}::uuid[], ${actor}::uuid, ${i.facilityId}::uuid, now())`;
    }),
    changeCalendarEntry: (actor, i) => run(async () => {
      await sql`select erp.change_calendar_entry(${i.decisionId}::uuid, ${i.entryId}::uuid, ${i.expectedDecisionId}::uuid,
        ${i.title}::text, ${i.notes}::text, ${i.place}::text, ${i.allDay}::boolean, ${i.startsAt}::timestamptz,
        ${i.endsAt}::timestamptz, ${i.firstDay}::date, ${i.lastDay}::date, ${actor}::uuid, ${i.facilityId}::uuid, now())`;
    }),
    inviteToCalendarEntry: (actor, i) => run(async () => {
      if (i.step === 'invite') {
        await sql`select erp.invite_to_calendar_entry(${i.decisionId}::uuid, ${i.entryId}::uuid, ${i.people as string[]}::uuid[],
          ${actor}::uuid, ${i.facilityId}::uuid, now())`;
      } else {
        await sql`select erp.uninvite_from_calendar_entry(${i.decisionId}::uuid, ${i.entryId}::uuid, ${i.people as string[]}::uuid[],
          ${actor}::uuid, ${i.facilityId}::uuid, now())`;
      }
    }),
    answerCalendarInvitation: (actor, i) => run(async () => {
      await sql`select erp.answer_calendar_invitation(${i.decisionId}::uuid, ${i.entryId}::uuid, ${i.answer}::text,
        ${actor}::uuid, ${i.facilityId}::uuid, now())`;
    }),
    cancelCalendarEntry: (actor, i) => run(async () => {
      await sql`select erp.cancel_calendar_entry(${i.decisionId}::uuid, ${i.entryId}::uuid, ${i.reason}::text,
        ${actor}::uuid, ${i.facilityId}::uuid, now())`;
    }),
    // 0092: the actor's own bell choices.
    notificationChoices: (actor, facilityId) => run(async () => {
      const [row] = await sql`select erp.notification_choices(${actor}::uuid, ${facilityId}::uuid) as choices`;
      return (row?.['choices'] ?? []) as Record<string, unknown>[];
    }),
    setNotificationChoice: (actor, i) => run(async () => {
      await sql`select erp.set_notification_choice(${i.decisionId}::uuid, ${i.topic}, ${i.muted}::boolean,
        ${i.expectedDecisionId}::uuid, ${actor}::uuid, ${i.facilityId}::uuid, now())`;
    }),
    // 0040. Days pass as calendar text; quantities leave as text, halalas through withMinor.
    stockLosses: (actor, q) => run(async () => (await sql`
      select facility_id, facility_code, item_id, code, name_en, name_ar, base_unit_key, reason, entries,
             base_quantity, value_minor, unpriced_base_quantity
        from erp.stock_losses(${actor}::uuid, ${q.facilityId}::uuid, ${q.from}::date, ${q.to}::date)`
    ).map((r) => withMinor<LossRow>('erp.stock_losses', r, ['value_minor']))),
    stockValueOn: (actor, facilityId, day) => run(async () => (await sql`
      select facility_id, facility_code, item_id, code, item_kind, name_en, name_ar, base_unit_key, on_hand,
             value_minor, has_cost
        from erp.stock_value_on(${actor}::uuid, ${facilityId}::uuid, ${day}::date)`
    ).map((r) => withMinor<ValueOnRow>('erp.stock_value_on', r, ['value_minor']))),
    // 0130. Halalas through withMinor, null kept null; quantities and unit costs leave as text.
    recipeCosts: (actor, facilityId) => run(async () => (await sql`
      select item_id, code, name_en, name_ar, item_kind, base_unit_key, recipe_id, yield_unit_key, yield_quantity,
             yield_base, line_count, lines_without_cost, batch_cost_minor, unit_cost, price_unit_id, price_unit_key,
             price_factor, price_minor, pack_cost_minor, food_cost_percent
        from erp.recipe_costs(${actor}::uuid, ${facilityId}::uuid)`
    ).map((r) => withMinor<RecipeCostRow>('erp.recipe_costs', r, ['batch_cost_minor', 'price_minor', 'pack_cost_minor']))),
    productionUsageCost: (actor, q) => run(async () => (await sql`
      select item_id, code, name_en, name_ar, base_unit_key, batch_count, expected, used, difference, unit_cost,
             expected_value_minor, used_value_minor, difference_value_minor
        from erp.production_usage_cost(${actor}::uuid, ${q.facilityId}::uuid, ${q.from}::date, ${q.to}::date)`
    ).map((r) => withMinor<UsageCostRow>('erp.production_usage_cost', r,
      ['expected_value_minor', 'used_value_minor', 'difference_value_minor']))),
    // 0050. Organisation-wide: no route takes a facility (ADR-0060 F4). Amounts are bigints,
    // which postgres.js answers as text: each becomes a number through withMinor, and the seq
    // goes out as text, the page cursor.
    supplierInvoices: (actor, q) => run(async () => (await sql`
      select supplier_invoice_id, seq::text as seq, number, supplier_id, supplier_code, supplier_name_en, supplier_name_ar,
             purchase_order_id, purchase_order_number, facility_id, invoice_date::text as invoice_date,
             due_date::text as due_date, currency, subtotal_minor, vat_minor, total_minor, differs, state, recorded_by,
             recorded_at, maintenance_contractor_bill_id, maintenance_job_id, maintenance_job_title
        from erp.supplier_invoices(${actor}::uuid, ${q.state}::text, ${q.supplierId}::uuid, ${q.beforeSeq}::bigint,
                                   ${q.limit}::integer)`
    ).map((r) => withMinor<SupplierInvoiceRow>('erp.supplier_invoices', r, ['subtotal_minor', 'vat_minor', 'total_minor']))),
    getSupplierInvoice: (actor, supplierInvoiceId) => run(async () => {
      const [row] = await sql`
        select supplier_invoice_id, number, supplier_id, supplier_code, supplier_name_en, supplier_name_ar,
               purchase_order_id, purchase_order_number, facility_id, invoice_date::text as invoice_date,
               due_date::text as due_date, currency, vat_rate_bp, subtotal_minor, vat_minor, total_minor,
               expected_vat_minor, vat_differs, total_differs, state, recorded_by, recorded_at, as_of_decision_id,
               lines, history, maintenance_contractor_bill_id, maintenance_job_id, maintenance_job_title,
               bill_amount_minor, bill_differs
          from erp.get_supplier_invoice(${actor}::uuid, ${supplierInvoiceId}::uuid)`;
      return withMinor<Record<string, unknown>>('erp.get_supplier_invoice', row ?? {},
        ['subtotal_minor', 'vat_minor', 'total_minor', 'expected_vat_minor', 'bill_amount_minor']);
    }),
    purchaseOrdersToInvoice: (actor, supplierId) => run(async () => (await sql`
      select purchase_order_id, number, facility_id, supplier_id, supplier_code, supplier_name_en, supplier_name_ar,
             state, business_date::text as business_date, vat_rate_bp, total_minor, lines_to_bill
        from erp.purchase_orders_to_invoice(${actor}::uuid, ${supplierId}::uuid)`
    ).map((r) => withMinor<OrderToInvoiceRow>('erp.purchase_orders_to_invoice', r, ['total_minor']))),
    purchaseOrderForInvoice: (actor, purchaseOrderId) => run(async () => {
      const [row] = await sql`
        select purchase_order_id, number, facility_id, state, supplier_id, supplier_code, supplier_name_en,
               supplier_name_ar, payment_terms_days, currency, vat_rate_bp, lines
          from erp.purchase_order_for_invoice(${actor}::uuid, ${purchaseOrderId}::uuid)`;
      return (row ?? {}) as Record<string, unknown>;
    }),
    recordSupplierInvoice: (actor, i) => run(async () => {
      await sql`select erp.record_supplier_invoice(
        ${i.decisionId}::uuid, ${i.supplierInvoiceId}::uuid, ${i.purchaseOrderId}::uuid, ${i.number}::text,
        ${i.invoiceDate}::date, ${i.dueDate}::date, ${i.vatMinor}::bigint, ${i.totalMinor}::bigint,
        ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    decideSupplierInvoice: (actor, i) => run(async () => {
      await sql`select erp.decide_supplier_invoice(
        ${i.decisionId}::uuid, ${i.supplierInvoiceId}::uuid, ${i.kind}::text, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    // 0057 (ADR-0066's documents addendum). Bytes cross as hex, never through a JSON string.
    supplierInvoiceCopies: (actor, supplierInvoiceId) => run(async () => (await sql`
      select copy_id, seq, content_type, byte_size, sha256, added_by, added_at
        from erp.supplier_invoice_copies(${actor}::uuid, ${supplierInvoiceId}::uuid)`
    ) as unknown as SupplierInvoiceCopyRow[]),
    supplierInvoiceCopyContent: (actor, copyId) => run(async () => {
      const [row] = await sql`
        select copy_id, supplier_invoice_id, content_type, encode(content, 'hex') as content_hex, sha256
          from erp.supplier_invoice_copy_content(${actor}::uuid, ${copyId}::uuid)`;
      if (row === undefined) throw new UnexpectedAnswer('erp.supplier_invoice_copy_content', { status: 'no row' });
      return {
        copy_id: row['copy_id'], supplier_invoice_id: row['supplier_invoice_id'], content_type: row['content_type'],
        sha256: row['sha256'], content: fromHex(row['content_hex'] as string),
      } as SupplierInvoiceCopyContent;
    }),
    addSupplierInvoiceCopy: (actor, i) => run(async () => {
      await sql`select erp.add_supplier_invoice_copy(
        ${i.copyId}::uuid, ${i.supplierInvoiceId}::uuid, ${i.contentType}::text,
        decode(${toHex(i.content)}::text, 'hex'), ${actor}::uuid, now())`;
    }),
    // 0051. Organisation-wide, as 0050: no route takes a facility (ADR-0060 F4). Amounts are
    // bigints, answered as numbers through withMinor; days go out as text; the seq as text.
    paymentRequests: (actor, q) => run(async () => (await sql`
      select payment_request_id, seq::text as seq, supplier_invoice_id, invoice_number, recurring_payment_id,
             recurring_title, due_on::text as due_on, supplier_id, supplier_code,
             supplier_name_en, supplier_name_ar, currency, amount_minor, pay_by::text as pay_by, state, requested_by,
             requested_at, paid_on::text as paid_on, expense_category_id, expense_category_code, cost_centre_id,
             cost_centre_code
        from erp.payment_requests(${actor}::uuid, ${q.state}::text, ${q.beforeSeq}::bigint, ${q.limit}::integer)`
    ).map((r) => withMinor<PaymentRequestRow>('erp.payment_requests', r, ['amount_minor']))),
    getPaymentRequest: (actor, paymentRequestId) => run(async () => {
      const [row] = await sql`
        select payment_request_id, supplier_invoice_id, invoice_number, invoice_total_minor,
               invoice_due_date::text as invoice_due_date, recurring_payment_id, recurring_title,
               due_on::text as due_on, supplier_id, supplier_code, supplier_name_en,
               supplier_name_ar, currency, amount_minor, pay_by::text as pay_by, state, requested_by, requested_at,
               as_of_decision_id, possible_repeats, history, expense_category_id, expense_category_code,
               cost_centre_id, cost_centre_code
          from erp.get_payment_request(${actor}::uuid, ${paymentRequestId}::uuid)`;
      return withMinor<Record<string, unknown>>('erp.get_payment_request', row ?? {},
        ['invoice_total_minor', 'amount_minor']);
    }),
    supplierInvoicesToPay: (actor) => run(async () => (await sql`
      select supplier_invoice_id, number, supplier_id, supplier_code, supplier_name_en, supplier_name_ar,
             invoice_date::text as invoice_date, due_date::text as due_date, currency, total_minor, requested_minor,
             left_minor, state, possible_repeats
        from erp.supplier_invoices_to_pay(${actor}::uuid)`
    ).map((r) => withMinor<InvoiceToPayRow>('erp.supplier_invoices_to_pay', r,
      ['total_minor', 'requested_minor', 'left_minor']))),
    raisePaymentRequest: (actor, i) => run(async () => {
      await sql`select erp.raise_payment_request(
        ${i.decisionId}::uuid, ${i.paymentRequestId}::uuid, ${i.supplierInvoiceId}::uuid, ${i.amountMinor}::bigint,
        ${i.payBy}::date, ${i.reason}::text, ${i.expenseCategoryId}::uuid, ${i.costCentreId}::uuid, ${actor}::uuid,
        now())`;
    }),
    decidePaymentRequest: (actor, i) => run(async () => {
      await sql`select erp.decide_payment_request(
        ${i.decisionId}::uuid, ${i.paymentRequestId}::uuid, ${i.kind}::text, ${i.repeatChecked}::boolean, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    // 0305: a part paid, its voiding, and the parts of a request.
    recordPaymentPart: (actor, i) => run(async () => {
      const [r] = await sql`
        select paid_minor, left_minor, state from erp.record_payment_part(
          ${i.partId}::uuid, ${i.paymentRequestId}::uuid, ${i.amountMinor}::bigint, ${i.paidOn}::date, ${i.method}::text,
          ${i.reference}::text, ${i.reason}::text, ${actor}::uuid, now())`;
      return withMinor<PaymentPartResult>('erp.record_payment_part', r!, ['paid_minor', 'left_minor']);
    }),
    voidPaymentPart: (actor, i) => run(async () => {
      await sql`select erp.void_payment_part(${i.partId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    paymentRequestParts: (actor, paymentRequestId) => run(async () => (await sql`
      select part_id, amount_minor, paid_on::text as paid_on, method, reference, reason, actor_id, decided_at, voided,
             void_reason, counts
        from erp.payment_request_parts(${actor}::uuid, ${paymentRequestId}::uuid)`
    ).map((r) => withMinor<PaymentPartRow>('erp.payment_request_parts', r, ['amount_minor']))),
    markPaymentRequestPaid: (actor, i) => run(async () => {
      await sql`select erp.mark_payment_request_paid(
        ${i.decisionId}::uuid, ${i.paymentRequestId}::uuid, ${i.paidOn}::date, ${i.method}::text, ${i.reference}::text,
        ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    // 0052. Payment changes, under the same capability and organisation-wide too.
    paymentChanges: (actor, q) => run(async () => (await sql`
      select payment_change_id, seq::text as seq, change_kind, supplier_invoice_id, invoice_number, supplier_id,
             supplier_code, supplier_name_en, supplier_name_ar, currency, adjustment, amount_minor, payment_request_id,
             state, requested_by, requested_at
        from erp.payment_changes(${actor}::uuid, ${q.state}::text, ${q.supplierInvoiceId}::uuid, ${q.beforeSeq}::bigint,
                                 ${q.limit}::integer)`
    ).map((r) => withMinor<PaymentChangeRow>('erp.payment_changes', r, ['amount_minor']))),
    getPaymentChange: (actor, paymentChangeId) => run(async () => {
      const [row] = await sql`
        select payment_change_id, change_kind, supplier_invoice_id, invoice_number, supplier_id, supplier_code,
               supplier_name_en, supplier_name_ar, currency, invoice_total_minor, invoice_payable_minor,
               invoice_requested_minor, adjustment, amount_minor, payment_request_id, payment_request_amount_minor,
               payment_request_state, state, requested_by, requested_at, as_of_decision_id, history
          from erp.get_payment_change(${actor}::uuid, ${paymentChangeId}::uuid)`;
      return withMinor<Record<string, unknown>>('erp.get_payment_change', row ?? {},
        ['invoice_total_minor', 'invoice_payable_minor', 'invoice_requested_minor', 'amount_minor',
         'payment_request_amount_minor']);
    }),
    requestPaymentChange: (actor, i) => run(async () => {
      const adjustment = i.changeKind === 'invoice_adjustment' ? i : null;
      const reversal = i.changeKind === 'payment_reversal' ? i : null;
      await sql`select erp.request_payment_change(
        ${i.decisionId}::uuid, ${i.paymentChangeId}::uuid, ${i.changeKind}::text,
        ${adjustment?.supplierInvoiceId ?? null}::uuid, ${adjustment?.adjustment ?? null}::text,
        ${adjustment?.amountMinor ?? null}::bigint, ${reversal?.paymentRequestId ?? null}::uuid, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    decidePaymentChange: (actor, i) => run(async () => {
      await sql`select erp.decide_payment_change(
        ${i.decisionId}::uuid, ${i.paymentChangeId}::uuid, ${i.kind}::text, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    // 0054 (ADR-0064). A statement as typed, and its check, read whenever asked. The lines'
    // amounts are numbers inside jsonb, each at most 0054's 2e15, so within a safe integer.
    supplierStatements: (actor, q) => run(async () => (await sql`
      select supplier_statement_id, seq::text as seq, supplier_id, supplier_code, supplier_name_en, supplier_name_ar,
             statement_date::text as statement_date, period_from::text as period_from, period_to::text as period_to,
             currency, closing_balance_minor, line_count, statement_total_minor, recorded_by, recorded_at
        from erp.supplier_statements(${actor}::uuid, ${q.supplierId}::uuid, ${q.beforeSeq}::bigint, ${q.limit}::integer)`
    ).map((r) => withMinor<SupplierStatementRow>('erp.supplier_statements', r,
      ['closing_balance_minor', 'statement_total_minor']))),
    getSupplierStatement: (actor, supplierStatementId) => run(async () => {
      const [row] = await sql`
        select supplier_statement_id, supplier_id, supplier_code, supplier_name_en, supplier_name_ar,
               statement_date::text as statement_date, period_from::text as period_from, period_to::text as period_to,
               currency, closing_balance_minor, statement_total_minor, erp_balance_minor, reason, recorded_by,
               recorded_at, decision_id, lines
          from erp.get_supplier_statement(${actor}::uuid, ${supplierStatementId}::uuid)`;
      return withMinor<Record<string, unknown>>('erp.get_supplier_statement', row ?? {},
        ['closing_balance_minor', 'statement_total_minor', 'erp_balance_minor']);
    }),
    recordSupplierStatement: (actor, i) => run(async () => {
      await sql`select erp.record_supplier_statement(
        ${i.decisionId}::uuid, ${i.supplierStatementId}::uuid, ${i.supplierId}::uuid, ${i.statementDate}::date,
        ${i.periodFrom}::date, ${i.periodTo}::date, ${i.closingBalanceMinor}::bigint,
        ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    // 0055 (ADR-0065). Recurring payments and the payables calendar; each read sweeps what fell
    // due first, in the database. Days go out as text, amounts through withMinor.
    recurringPayments: (actor) => run(async () => (await sql`
      select recurring_payment_id, supplier_id, supplier_code, supplier_name_en, supplier_name_ar, title, currency,
             amount_minor, every_months, starts_on::text as starts_on, next_due::text as next_due,
             ends_on::text as ends_on, status, ended, set_by, as_of_decision_id, last_request_id,
             last_due_on::text as last_due_on, last_request_state, expense_category_id, expense_category_code,
             cost_centre_id, cost_centre_code
        from erp.recurring_payments(${actor}::uuid)`
    ).map((r) => withMinor<RecurringPaymentRow>('erp.recurring_payments', r, ['amount_minor']))),
    getRecurringPayment: (actor, recurringPaymentId) => run(async () => {
      const [row] = await sql`
        select recurring_payment_id, supplier_id, supplier_code, supplier_name_en, supplier_name_ar, title, currency,
               amount_minor, every_months, starts_on::text as starts_on, next_due::text as next_due,
               ends_on::text as ends_on, status, ended, set_by, as_of_decision_id, requests, history,
               expense_category_id, expense_category_code, cost_centre_id, cost_centre_code
          from erp.get_recurring_payment(${actor}::uuid, ${recurringPaymentId}::uuid)`;
      return withMinor<Record<string, unknown>>('erp.get_recurring_payment', row ?? {}, ['amount_minor']);
    }),
    setRecurringPayment: (actor, i) => run(async () => {
      await sql`select erp.set_recurring_payment(
        ${i.decisionId}::uuid, ${i.recurringPaymentId}::uuid, ${i.supplierId}::uuid, ${i.title}::text,
        ${i.amountMinor}::bigint, ${i.everyMonths}::integer, ${i.nextDue}::date, ${i.endsOn}::date,
        ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${i.expenseCategoryId}::uuid, ${i.costCentreId}::uuid,
        ${actor}::uuid, now())`;
    }),
    retireRecurringPayment: (actor, i) => run(async () => {
      await sql`select erp.retire_recurring_payment(
        ${i.decisionId}::uuid, ${i.recurringPaymentId}::uuid, ${i.expectedDecisionId}::uuid, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    payablesCalendar: (actor, from, to) => run(async () => (await sql`
      select due_on::text as due_on, line_kind, supplier_id, supplier_code, supplier_name_en, supplier_name_ar, currency,
             amount_minor, supplier_invoice_id, invoice_number, payment_request_id, request_state, recurring_payment_id,
             recurring_title, overdue
        from erp.payables_calendar(${actor}::uuid, ${from}::date, ${to}::date)`
    ).map((r) => withMinor<PayablesCalendarLine>('erp.payables_calendar', r, ['amount_minor']))),
    // 0306 (ADR-0306). The payments dashboard, a period grouped, and the expense alerts.
    paymentsOverview: (actor) => run(async () => {
      const [r] = await sql`
        select today::text as today, overdue_count, overdue_minor, waiting_count, waiting_minor, due_7_count, due_7_minor,
               due_15_count, due_15_minor, due_30_count, due_30_minor, to_request_count, to_request_minor,
               month_due_minor, month_paid_minor
          from erp.payments_overview(${actor}::uuid)`;
      return withMinor<PaymentsOverview>('erp.payments_overview', r!, ['overdue_minor', 'waiting_minor', 'due_7_minor',
        'due_15_minor', 'due_30_minor', 'to_request_minor', 'month_due_minor', 'month_paid_minor']);
    }),
    // 0350 (ADR-0306's approvals waiting addendum). What else waits for the CFO.
    paymentsApprovalsWaiting: (actor) => run(async () => {
      const [r] = await sql`
        select changes_waiting, budgets_waiting, boxes_waiting, top_ups_waiting, top_ups_waiting_minor, boxes_low
          from erp.payments_approvals_waiting(${actor}::uuid)`;
      return withMinor<PaymentsApprovalsWaiting>('erp.payments_approvals_waiting', r!, ['top_ups_waiting_minor']);
    }),
    paymentsBreakdown: (actor, from, to, by) => run(async () => (await sql`
      select group_id, code, name_en, name_ar, requests, due_minor, paid_minor
        from erp.payments_breakdown(${actor}::uuid, ${from}::date, ${to}::date, ${by})`
    ).map((r) => withMinor<PaymentsBreakdownRow>('erp.payments_breakdown', r, ['due_minor', 'paid_minor']))),
    expenseAlerts: (actor) => run(async () => (await sql`
      select kind, certainty, day::text as day, payment_request_id, supplier_invoice_id, recurring_payment_id, cost_centre_id,
             code, name_en, name_ar, amount_minor, compare_minor, periods, days
        from erp.expense_alerts(${actor}::uuid)`
    ).map((r) => withMinor<ExpenseAlertRow>('erp.expense_alerts', r, ['amount_minor', 'compare_minor']))),
    // 0307 (ADR-0307). Payment reminders and the reader's own marks.
    paymentReminders: (actor) => run(async () => (await sql`
      select subject, subject_id, stage, due_on::text as due_on, days, amount_minor, supplier_id, supplier_code,
             supplier_name_en, supplier_name_ar, invoice_number, recurring_title, request_state, seen
        from erp.payment_reminders(${actor}::uuid)`
    ).map((r) => withMinor<PaymentReminderRow>('erp.payment_reminders', r, ['amount_minor']))),
    markPaymentRemindersRead: (actor, items) => run(async () => {
      const marks = items.map((m) => ({ subject_id: m.subjectId, stage: m.stage }));
      const [r] = await sql`select erp.mark_payment_reminders_read(${actor}::uuid, ${sql.json(marks as postgres.JSONValue)}::jsonb, now()) as marked`;
      return Number(r!.marked);
    }),
    // 0309 (ADR-0309). Purchase budgets: spent, on order and left.
    purchaseBudgets: (actor, month) => run(async () => (await sql`
      select area, decision_id, budget_minor, budget_month::text as budget_month, set_by, set_by_en, set_by_ar,
             set_at::text as set_at, spent_minor, on_order_minor, left_minor
        from erp.purchase_budgets(${actor}::uuid, ${month}::date)`
    ).map((r) => withMinor<PurchaseBudgetRow>('erp.purchase_budgets', r,
      ['budget_minor', 'spent_minor', 'on_order_minor', 'left_minor']))),
    setPurchaseBudget: (actor, i) => run(async () => {
      await sql`select erp.set_purchase_budget(${i.decisionId}::uuid, ${i.month}::date, ${i.area}::text,
        ${i.amountMinor}::bigint, ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    // 0308 (ADR-0308). A second approval for large payments.
    secondApprovalLimit: (actor) => run(async () => {
      const [r] = await sql`
        select decision_id, limit_minor, actor_id, actor_name_en, actor_name_ar, decided_at::text as decided_at
          from erp.payment_second_approval_limit(${actor}::uuid)`;
      return r === undefined ? null : withMinor<SecondApprovalLimitRow>('erp.payment_second_approval_limit', r, ['limit_minor']);
    }),
    setSecondApprovalLimit: (actor, i) => run(async () => {
      await sql`select erp.set_payment_second_approval_limit(
        ${i.decisionId}::uuid, ${i.limitMinor}::bigint, ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    paymentSecondApprovals: (actor, paymentRequestId) => run(async () => (await sql`
      select payment_request_id, state, supplier_id, supplier_code, supplier_name_en, supplier_name_ar, invoice_number,
             amount_minor, pay_by::text as pay_by, limit_minor, total_minor, approved_by, approved_by_name_en,
             approved_by_name_ar, needed_at::text as needed_at, answered_by, answered_by_name_en, answered_by_name_ar,
             answered_at::text as answered_at, reason
        from erp.payment_second_approvals(${actor}::uuid, ${paymentRequestId}::uuid)`
    ).map((r) => withMinor<SecondApprovalRow>('erp.payment_second_approvals', r, ['amount_minor', 'limit_minor', 'total_minor']))),
    decideSecondApproval: (actor, i) => run(async () => {
      await sql`select erp.decide_payment_second_approval(
        ${i.decisionId}::uuid, ${i.paymentRequestId}::uuid, ${i.kind}::text, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    // 0313 (ADR-0313). The chart of accounts: the books' own accounts and those accounts add.
    glAccounts: (actor) => run(async () => (await sql`
      select gl_account_id, code, sys_key, account_type, statement_group, name_en, name_ar, active, as_of_decision_id
        from erp.gl_accounts(${actor}::uuid)`
    ) as unknown as GlAccountRow[]),
    // 0314 (ADR-0314). The trial balance and one account's lines; each read books what is costed first.
    glTrialBalance: (actor, q) => run(async () => (await sql`
      select gl_account_id, code, account_type, statement_group, name_en, name_ar, active,
             opening_minor, debit_minor, credit_minor, closing_minor
        from erp.gl_trial_balance(${actor}::uuid, ${q.from}::date, ${q.to}::date)`
    ).map((row) => withMinor<TrialBalanceRow>('erp.gl_trial_balance', row,
      ['opening_minor', 'debit_minor', 'credit_minor', 'closing_minor']))),
    glAccountLines: (actor, glAccountId, q) => run(async () => (await sql`
      select entry_id, seq::text as seq, entry_date::text as entry_date, source_kind, source_id, about, reverses_kind, line_no,
             amount_minor, facility_id, facility_code, facility_en, facility_ar, branch_id, branch_code, branch_en, branch_ar,
             supplier_id, supplier_code, supplier_en, supplier_ar, cost_centre_id, cost_centre_code, cost_centre_en, cost_centre_ar
        from erp.gl_account_lines(${actor}::uuid, ${glAccountId}::uuid, ${q.from}::date, ${q.to}::date)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.gl_account_lines', row, ['amount_minor']))),
    glAccountHistory: (actor, glAccountId) => run(async () => (await sql`
      select decision_id, kind, code, statement_group, name_en, name_ar, active, reason, actor_id, actor_en, actor_ar,
             decided_at::text as decided_at
        from erp.gl_account_history(${actor}::uuid, ${glAccountId}::uuid)`
    ) as unknown as Record<string, unknown>[]),
    setGlAccount: (actor, i) => run(async () => {
      await sql`select erp.set_gl_account(
        ${i.decisionId}::uuid, ${i.glAccountId}::uuid, ${i.code}::text, ${i.accountType}::text, ${i.statementGroup}::text,
        ${i.nameEn}::text, ${i.nameAr}::text, ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    switchGlAccount: (actor, i) => run(async () => {
      await sql`select erp.switch_gl_account(
        ${i.decisionId}::uuid, ${i.glAccountId}::uuid, ${i.active}::boolean, ${i.expectedDecisionId}::uuid,
        ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    // 0317 (ADR-0317). Journals written by hand and the months closed.
    glJournals: (actor, state) => run(async () => (await sql`
      select journal_id, number, entry_date::text as entry_date, memo, state, total_minor,
             written_by, written_by_en, written_by_ar, written_at::text as written_at,
             reverses_journal_id, reverses_number, reversed_by_journal_id, reversed_by_number,
             as_of_decision_id, decided_by, decided_by_en, decided_by_ar, decided_at::text as decided_at, reason
        from erp.gl_journals(${actor}::uuid, ${state}::text)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.gl_journals', row, ['total_minor']))),
    glJournalLines: (actor, journalId) => run(async () => (await sql`
      select line_no, gl_account_id, code, name_en, name_ar, amount_minor, branch_id, branch_code, branch_en, branch_ar,
             supplier_id, supplier_code, supplier_en, supplier_ar, cost_centre_id, cost_centre_code, cost_centre_en,
             cost_centre_ar, memo
        from erp.gl_journal_lines(${actor}::uuid, ${journalId}::uuid)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.gl_journal_lines', row, ['amount_minor']))),
    writeGlJournal: (actor, i) => run(async () => {
      const [row] = await sql`select erp.write_gl_journal(
        ${i.decisionId}::uuid, ${i.journalId}::uuid, ${i.entryDate}::date, ${i.memo}::text,
        ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb, ${actor}::uuid, now()) as number`;
      return row!.number as string;
    }),
    decideGlJournal: (actor, i) => run(async () => {
      await sql`select erp.decide_gl_journal(
        ${i.decisionId}::uuid, ${i.journalId}::uuid, ${i.kind}::text, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    reverseGlJournal: (actor, i) => run(async () => {
      const [row] = await sql`select erp.reverse_gl_journal(
        ${i.decisionId}::uuid, ${i.journalId}::uuid, ${i.reversalId}::uuid, ${i.entryDate}::date, ${i.reason}::text,
        ${actor}::uuid, now()) as number`;
      return row!.number as string;
    }),
    glPeriods: (actor) => run(async () => (await sql`
      select month::text as month, closed, current, as_of_decision_id, decided_by, decided_by_en, decided_by_ar,
             decided_at::text as decided_at, reason, journals_waiting
        from erp.gl_periods(${actor}::uuid)`
    ) as unknown as Record<string, unknown>[]),
    decideGlPeriod: (actor, i) => run(async () => {
      await sql`select erp.close_gl_month(
        ${i.decisionId}::uuid, ${i.month}::date, ${i.close}::boolean, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    // 0318 (ADR-0319). The fixed asset register, booked when read.
    fixedAssets: (actor) => run(async () => (await sql`
      select fixed_asset_id, code, name, category, facility_id, facility_code, facility_en, facility_ar,
             acquired_on::text as acquired_on, cost_minor, vat_minor, salvage_minor, life_months, funding,
             paid_account_id, supplier_id, supplier_code, supplier_en, supplier_ar, opening_accum_minor,
             maintenance_asset_id, maintenance_asset_code, invoice_no, notes, status, disposed_on::text as disposed_on,
             proceeds_minor, proceeds_account_id, reason, depreciated_minor, months_booked, book_value_minor,
             added_by, as_of_decision_id
        from erp.fixed_assets(${actor}::uuid)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.fixed_assets', row,
      ['cost_minor', 'vat_minor', 'salvage_minor', 'opening_accum_minor', 'proceeds_minor', 'depreciated_minor', 'book_value_minor']))),
    fixedAssetHistory: (actor, id) => run(async () => (await sql`
      select decision_id, kind, name, facility_id, salvage_minor, life_months, disposed_on::text as disposed_on, proceeds_minor,
             reason, actor_id, actor_en, actor_ar, decided_at::text as decided_at
        from erp.fixed_asset_history(${actor}::uuid, ${id}::uuid)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.fixed_asset_history', row, ['salvage_minor', 'proceeds_minor']))),
    addFixedAsset: (actor, i) => run(async () => {
      const [row] = await sql`select erp.add_fixed_asset(
        ${i.decisionId}::uuid, ${i.fixedAssetId}::uuid, ${i.name}::text, ${i.category}::text, ${i.facilityId}::uuid,
        ${i.acquiredOn}::date, ${i.costMinor}::bigint, ${i.vatMinor}::bigint, ${i.salvageMinor}::bigint, ${i.lifeMonths}::integer,
        ${i.funding}::text, ${i.paidAccountId}::uuid, ${i.supplierId}::uuid, ${i.openingAccumMinor}::bigint,
        ${i.maintenanceAssetId}::uuid, ${i.invoiceNo}::text, ${i.notes}::text, ${actor}::uuid, now()) as code`;
      return row!.code as string;
    }),
    changeFixedAsset: (actor, i) => run(async () => {
      await sql`select erp.change_fixed_asset(
        ${i.decisionId}::uuid, ${i.fixedAssetId}::uuid, ${i.name}::text, ${i.facilityId}::uuid, ${i.salvageMinor}::bigint,
        ${i.lifeMonths}::integer, ${i.maintenanceAssetId}::uuid, ${i.invoiceNo}::text, ${i.notes}::text,
        ${i.expectedDecisionId}::uuid, ${actor}::uuid, now())`;
    }),
    disposeFixedAsset: (actor, i) => run(async () => {
      await sql`select erp.dispose_fixed_asset(
        ${i.decisionId}::uuid, ${i.fixedAssetId}::uuid, ${i.disposedOn}::date, ${i.proceedsMinor}::bigint,
        ${i.proceedsAccountId}::uuid, ${i.reason}::text, ${i.expectedDecisionId}::uuid, ${actor}::uuid, now())`;
    }),
    cancelFixedAsset: (actor, i) => run(async () => {
      await sql`select erp.cancel_fixed_asset(
        ${i.decisionId}::uuid, ${i.fixedAssetId}::uuid, ${i.reason}::text, ${i.expectedDecisionId}::uuid, ${actor}::uuid, now())`;
    }),
    // 0320 (ADR-0321). Every line of a period, for the auditor.
    glExportLines: (actor, p) => run(async () => (await sql`
      select entry_seq, entry_id, entry_date::text as entry_date, source_kind, source_id, about, reverses_kind, reference, line_no,
             account_code, account_en, account_ar, account_type, amount_minor, facility_code, branch_code, supplier_code,
             cost_centre_code
        from erp.gl_export_lines(${actor}::uuid, ${p.from}::date, ${p.to}::date)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.gl_export_lines', { ...row, entry_seq: Number(row.entry_seq) }, ['amount_minor']))),
    // 0319 (ADR-0320). The bank statement, imported and matched to the payments made.
    bankLines: (actor, account, p) => run(async () => (await sql`
      select line_id, code, line_date::text as line_date, direction, amount_minor, description, reference, beneficiary,
             balance_minor, import_id, import_row, kept, status, matched_minor, rest_minor, aside_reason, void_reason,
             last_decision_id, booking_id, booked_account_id, booked_account_code, booked_account_en, booked_account_ar,
             booked_rule_id, booked_note
        from erp.bank_lines(${actor}::uuid, ${account}::uuid, ${p.from}::date, ${p.to}::date)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.bank_lines', row,
      ['amount_minor', 'balance_minor', 'matched_minor', 'rest_minor']))),
    bankLineMatches: (actor, id) => run(async () => (await sql`
      select match_id, payment_kind, payment_id, amount_minor, paid_on::text as paid_on, reference, supplier_id, supplier_code,
             supplier_en, supplier_ar, payment_stands, matched_by_en, matched_by_ar, matched_at::text as matched_at, undone, undo_reason
        from erp.bank_line_matches(${actor}::uuid, ${id}::uuid)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.bank_line_matches', row, ['amount_minor']))),
    bankLineSuggestions: (actor, id) => run(async () => (await sql`
      select payment_kind, payment_id, payment_request_id, amount_minor, paid_on::text as paid_on, reference, supplier_id,
             supplier_code, supplier_en, supplier_ar, score, same_amount, days_apart, same_reference, same_name
        from erp.bank_line_suggestions(${actor}::uuid, ${id}::uuid)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.bank_line_suggestions', row, ['amount_minor']))),
    bankReconciliation: (actor, account, month) => run(async () => {
      const [row] = await sql`
        select month::text as month, lines, money_in_minor, money_out_minor, statement_balance_minor, books_balance_minor,
               to_match, to_match_minor, aside_minor, matched_minor, booked_minor, in_to_book
          from erp.bank_reconciliation(${actor}::uuid, ${account}::uuid, ${month}::date)`;
      return row === undefined ? null : withMinor<Record<string, unknown>>('erp.bank_reconciliation', row,
        ['money_in_minor', 'money_out_minor', 'statement_balance_minor', 'books_balance_minor', 'to_match_minor', 'aside_minor',
         'matched_minor', 'booked_minor']);
    }),
    bankImports: (actor) => run(async () => (await sql`
      select import_id, gl_account_id, file_name, rows_total, imported, left_out, kept_reason, actor_en, actor_ar,
             decided_at::text as decided_at
        from erp.bank_imports(${actor}::uuid)`
    ) as unknown as Record<string, unknown>[]),
    importBankStatement: (actor, i) => run(async () => {
      const [row] = await sql`select erp.import_bank_statement(
        ${i.importId}::uuid, ${i.glAccountId}::uuid, ${i.fileName}::text, ${i.fileSha256}::text,
        ${sql.json(i.rows as unknown as postgres.JSONValue)}::jsonb, ${i.keptReason}::text, ${actor}::uuid, now()) as result`;
      return row!.result as BankImportResult;
    }),
    matchBankLine: (actor, i) => run(async () => {
      await sql`select erp.match_bank_line(
        ${i.decisionId}::uuid, ${i.lineId}::uuid, ${i.paymentKind}::text, ${i.paymentId}::uuid, ${actor}::uuid, now())`;
    }),
    undoBankMatch: (actor, i) => run(async () => {
      await sql`select erp.undo_bank_match(${i.decisionId}::uuid, ${i.matchId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    setBankLineAside: (actor, i) => run(async () => {
      await sql`select erp.set_bank_line_aside(
        ${i.decisionId}::uuid, ${i.lineId}::uuid, ${i.aside}::boolean, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    voidBankLine: (actor, i) => run(async () => {
      await sql`select erp.void_bank_line(${i.decisionId}::uuid, ${i.lineId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    // 0327 (ADR-0328). Bank lines booked to an account, and rules that book them next time.
    bankLineBookings: (actor, id) => run(async () => (await sql`
      select booking_id, gl_account_id, account_code, account_en, account_ar, rule_id, rule_contains, note, booked_by_en,
             booked_by_ar, booked_at::text as booked_at, undone, undo_decision_id, undo_reason, undone_by_en, undone_by_ar, undone_at::text as undone_at
        from erp.bank_line_bookings(${actor}::uuid, ${id}::uuid)`
    ) as unknown as Record<string, unknown>[]),
    bankRules: (actor) => run(async () => (await sql`
      select rule_id, contains, direction, gl_account_id, account_code, account_en, account_ar, active, lines_booked, set_by_en,
             set_by_ar, set_at::text as set_at, as_of_decision_id
        from erp.bank_rules(${actor}::uuid)`
    ) as unknown as Record<string, unknown>[]),
    bookBankLine: (actor, i) => run(async () => {
      await sql`select erp.book_bank_line(
        ${i.decisionId}::uuid, ${i.lineId}::uuid, ${i.glAccountId}::uuid, ${i.note}::text, ${actor}::uuid, now())`;
    }),
    unbookBankLine: (actor, i) => run(async () => {
      await sql`select erp.unbook_bank_line(${i.decisionId}::uuid, ${i.bookingId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    setBankRule: (actor, i) => run(async () => {
      await sql`select erp.set_bank_rule(
        ${i.decisionId}::uuid, ${i.ruleId}::uuid, ${i.contains}::text, ${i.direction}::text, ${i.glAccountId}::uuid,
        ${i.active}::boolean, ${i.expectedDecisionId}::uuid, ${actor}::uuid, now())`;
    }),
    // 0328 (ADR-0329). The VAT return recorded as filed and paid.
    vatReturnFigures: (actor, p) => run(async () => {
      const [row] = await sql`
        select output_minor, input_minor, net_minor, entries, vat_return_id
          from erp.vat_return_figures(${actor}::uuid, ${p.from}::date, ${p.to}::date)`;
      return row === undefined ? null : withMinor<Record<string, unknown>>('erp.vat_return_figures', row,
        ['output_minor', 'input_minor', 'net_minor']);
    }),
    vatReturnEntries: (actor, p) => run(async () => (await sql`
      select entry_id, entry_date::text as entry_date, source_kind, about, reverses_kind, side, vat_minor
        from erp.vat_return_entries(${actor}::uuid, ${p.from}::date, ${p.to}::date)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.vat_return_entries', row, ['vat_minor']))),
    vatReturns: (actor) => run(async () => (await sql`
      select vat_return_id, period_from::text as period_from, period_to::text as period_to, output_minor, input_minor, net_minor,
             filed_on::text as filed_on, reference, filed_by_en, filed_by_ar, status, paid_on::text as paid_on, paid_account_code,
             paid_account_en, paid_account_ar, paid_reference, cancel_reason, last_decision_id
        from erp.vat_returns(${actor}::uuid)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.vat_returns', row, ['output_minor', 'input_minor', 'net_minor']))),
    glBranchResults: (actor, p) => run(async () => (await sql`
      select branch_id, branch_code, branch_en, branch_ar, sales_minor, other_income_minor, food_minor, stock_change_minor,
             waste_minor, short_minor, maintenance_minor, depreciation_minor, other_minor
        from erp.gl_branch_results(${actor}::uuid, ${p.from}::date, ${p.to}::date)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.gl_branch_results', row,
      ['sales_minor', 'other_income_minor', 'food_minor', 'stock_change_minor', 'waste_minor', 'short_minor',
       'maintenance_minor', 'depreciation_minor', 'other_minor']))),
    glCashFlow: (actor, p) => run(async () => (await sql`
      select flow_key, amount_minor from erp.gl_cash_flow(${actor}::uuid, ${p.from}::date, ${p.to}::date)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.gl_cash_flow', row, ['amount_minor']))),
    glMonthResults: (actor, p) => run(async () => (await sql`
      select month::text as month, sales_minor, other_income_minor, cost_minor, expenses_minor
        from erp.gl_month_results(${actor}::uuid, ${p.from}::date, ${p.to}::date)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.gl_month_results', row,
      ['sales_minor', 'other_income_minor', 'cost_minor', 'expenses_minor']))),
    glSupplierBalances: (actor, on) => run(async () => (await sql`
      select supplier_id, supplier_code, supplier_en, supplier_ar, net_minor
        from erp.gl_supplier_balances(${actor}::uuid, ${on}::date)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.gl_supplier_balances', row, ['net_minor']))),
    glBudgets: (actor, year, branchId) => run(async () => (await sql`
      select gl_account_id, code, account_type, statement_group, name_en, name_ar, active, decision_id, budget, actual
        from erp.gl_budgets(${actor}::uuid, ${year}::integer, ${branchId}::uuid)`
    ) as Record<string, unknown>[]),
    setGlBudget: (actor, i) => run(async () => {
      await sql`select erp.set_gl_budget(
        ${i.decisionId}::uuid, ${i.year}::integer, ${i.branchId}::uuid, ${i.glAccountId}::uuid,
        ${sql.json(i.months as unknown as postgres.JSONValue)}::jsonb, ${i.expectedDecisionId}::uuid, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    booksCheck: (actor, month) => run(async () => (await sql`
      select check_key, ok, info, item_count, amount_minor, due_on::text as due_on
        from erp.books_check(${actor}::uuid, ${month}::date)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.books_check', row, ['amount_minor']))),
    fileVatReturn: (actor, i) => run(async () => {
      await sql`select erp.file_vat_return(
        ${i.decisionId}::uuid, ${i.vatReturnId}::uuid, ${i.from}::date, ${i.to}::date, ${i.filedOn}::date, ${i.reference}::text,
        ${actor}::uuid, now())`;
    }),
    payVatReturn: (actor, i) => run(async () => {
      await sql`select erp.pay_vat_return(
        ${i.decisionId}::uuid, ${i.vatReturnId}::uuid, ${i.paidOn}::date, ${i.glAccountId}::uuid, ${i.reference}::text,
        ${actor}::uuid, now())`;
    }),
    cancelVatReturn: (actor, i) => run(async () => {
      await sql`select erp.cancel_vat_return(${i.decisionId}::uuid, ${i.vatReturnId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    // 0326 (ADR-0327). Customers who buy on credit: invoices, credit notes, money received.
    customers: (actor, d) => run(async () => (await sql`
      select customer_id, name, vat_number, cr_number, address, credit_days, credit_limit_minor, active, owed_minor,
             overdue_minor, unapplied_minor, open_invoices, as_of_decision_id
        from erp.customers(${actor}::uuid, ${d}::date)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.customers', row,
      ['credit_limit_minor', 'owed_minor', 'overdue_minor', 'unapplied_minor']))),
    customerHistory: (actor, id) => run(async () => (await sql`
      select decision_id, kind, name, vat_number, cr_number, address, credit_days, credit_limit_minor, active, actor_id,
             actor_en, actor_ar, decided_at::text as decided_at
        from erp.customer_history(${actor}::uuid, ${id}::uuid)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.customer_history', row, ['credit_limit_minor']))),
    setCustomer: (actor, i) => run(async () => {
      await sql`select erp.set_customer(
        ${i.decisionId}::uuid, ${i.customerId}::uuid, ${i.name}::text, ${i.vatNumber}::text, ${i.crNumber}::text,
        ${i.address}::text, ${i.creditDays}::integer, ${i.creditLimitMinor}::bigint, ${i.active}::boolean,
        ${i.expectedDecisionId}::uuid, ${actor}::uuid, now())`;
    }),
    customerInvoices: (actor, customer) => run(async () => (await sql`
      select customer_invoice_id, number, kind, credit_of, credit_of_number, einvoice_no, customer_id, customer_name,
             invoice_date::text as invoice_date, due_date::text as due_date, branch_id, branch_code, branch_en, branch_ar,
             gl_account_id, account_code, account_en, account_ar, subtotal_minor, vat_minor, total_minor, credited_minor,
             received_minor, open_minor, notes, status, created_by, created_en, created_ar, created_at::text as created_at,
             cancel_reason, cancelled_at::text as cancelled_at
        from erp.customer_invoices(${actor}::uuid, ${customer}::uuid)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.customer_invoices', row,
      ['subtotal_minor', 'vat_minor', 'total_minor', 'credited_minor', 'received_minor', 'open_minor']))),
    customerInvoiceLines: (actor, id) => run(async () => (await sql`
      select line_no, description, quantity, unit_price_minor, vat_rate_bp, amount_minor, vat_minor
        from erp.customer_invoice_lines(${actor}::uuid, ${id}::uuid)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.customer_invoice_lines', row,
      ['unit_price_minor', 'amount_minor', 'vat_minor']))),
    customerReceipts: (actor, customer) => run(async () => (await sql`
      select customer_receipt_id, number, customer_id, customer_name, receipt_date::text as receipt_date, amount_minor,
             gl_account_id, account_code, account_en, account_ar, reference, notes, status, unapplied_minor, created_by,
             created_en, created_ar, created_at::text as created_at, cancel_reason, cancelled_at::text as cancelled_at
        from erp.customer_receipts(${actor}::uuid, ${customer}::uuid)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.customer_receipts', row, ['amount_minor', 'unapplied_minor']))),
    customerAllocations: (actor, of) => run(async () => (await sql`
      select customer_receipt_id, receipt_number, receipt_date::text as receipt_date, receipt_status, customer_invoice_id,
             invoice_number, invoice_date::text as invoice_date, amount_minor, chosen, allocated_at::text as allocated_at
        from erp.customer_allocations(${actor}::uuid, ${of.invoiceId}::uuid, ${of.receiptId}::uuid)`
    ).map((row) => withMinor<Record<string, unknown>>('erp.customer_allocations', row, ['amount_minor']))),
    recordCustomerInvoice: (actor, i) => run(async () => {
      const [row] = await sql`select erp.record_customer_invoice(
        ${i.invoiceId}::uuid, ${i.customerId}::uuid, ${i.invoiceDate}::date, ${i.dueDate}::date, ${i.branchId}::uuid,
        ${i.glAccountId}::uuid, ${i.einvoiceNo}::text, ${i.notes}::text, ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb,
        ${actor}::uuid, now()) as number`;
      return row!.number as string;
    }),
    recordCustomerCredit: (actor, i) => run(async () => {
      const [row] = await sql`select erp.record_customer_credit(
        ${i.creditId}::uuid, ${i.invoiceId}::uuid, ${i.creditDate}::date, ${i.einvoiceNo}::text, ${i.reason}::text,
        ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb, ${actor}::uuid, now()) as number`;
      return row!.number as string;
    }),
    recordCustomerReceipt: (actor, i) => run(async () => {
      const [row] = await sql`select erp.record_customer_receipt(
        ${i.receiptId}::uuid, ${i.customerId}::uuid, ${i.receiptDate}::date, ${i.amountMinor}::bigint, ${i.glAccountId}::uuid,
        ${i.reference}::text, ${i.notes}::text, ${sql.json(i.allocations as unknown as postgres.JSONValue)}::jsonb,
        ${actor}::uuid, now()) as number`;
      return row!.number as string;
    }),
    cancelCustomerRecord: (actor, i) => run(async () => {
      await sql`select erp.cancel_customer_record(
        ${i.decisionId}::uuid, ${i.invoiceId}::uuid, ${i.receiptId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    // 0321 (ADR-0322). The staff list: details beside each person, and the file import.
    staffList: (actor) => run(async () => await sql`
      select person_id, employee_number, full_name_en, full_name_ar, status, facility_id, facility_code, facility_en, facility_ar,
             job_title, department, workplace, note, last_day::text as last_day, as_of_decision_id
        from erp.staff_list(${actor}::uuid)`),
    staffHistory: (actor, personId) => run(async () => await sql`
      select decision_id, kind, job_title, department, workplace, note, last_day::text as last_day, status, role_key, reason,
             file_name, actor_id, actor_en, actor_ar, decided_at::text as decided_at
        from erp.staff_history(${actor}::uuid, ${personId}::uuid)`),
    staffImports: (actor) => run(async () => await sql`
      select import_id, file_name, rows_read, changed, actor_id, actor_en, actor_ar, decided_at::text as decided_at
        from erp.staff_imports(${actor}::uuid)`),
    setStaffProfile: (actor, i) => run(async () => {
      await sql`select erp.set_staff_profile(
        ${i.decisionId}::uuid, ${i.personId}::uuid, ${i.jobTitle}::text, ${i.department}::text, ${i.workplace}::text,
        ${i.note}::text, ${i.lastDay}::date, ${i.expectedDecisionId}::uuid, ${actor}::uuid, now())`;
    }),
    importStaffProfiles: (actor, i) => run(async () => {
      const [row] = await sql`select changed, unchanged from erp.import_staff_profiles(
        ${i.importId}::uuid, ${i.fileName}::text, ${sql.json(i.rows as unknown as postgres.JSONValue)}::jsonb, ${actor}::uuid, now())`;
      return { changed: Number(row!.changed), unchanged: Number(row!.unchanged) };
    }),
    // 0322 (ADR-0323). Scheduling facts: each person's, each workplace's, the company's rules, the check.
    schedulingPeople: (actor) => run(async () => await sql`
      select person_id, employee_number, full_name_en, full_name_ar, status, home_ref, job_title, scheduling, status_note, roles,
             shifts, daily_hours::text as daily_hours, day_off, cannot_days, relief, preferred, covers, note, checked,
             checked_at::text as checked_at, as_of_decision_id
        from erp.scheduling_people(${actor}::uuid)`),
    schedulingPlaces: (actor) => run(async () => await sql`
      select place_ref, facility_code, label_en, label_ar, is_facility, facility_type, active_staff, shift_pattern,
             to_char(day_start, 'HH24:MI') as day_start, to_char(day_end, 'HH24:MI') as day_end,
             to_char(eve_start, 'HH24:MI') as eve_start, to_char(eve_end, 'HH24:MI') as eve_end,
             hours, needs, busy, support_rank, note, as_of_decision_id
        from erp.scheduling_places(${actor}::uuid)`),
    schedulingRules: (actor) => run(async () => {
      const [row] = await sql`
        select off_per_week, no_off_days, min_rest_hours, max_days_in_row, day_before_off, fair_day, double_shift, kitchen_as_cashier,
               to_char(day_start, 'HH24:MI') as day_start, to_char(day_end, 'HH24:MI') as day_end,
               to_char(eve_start, 'HH24:MI') as eve_start, to_char(eve_end, 'HH24:MI') as eve_end,
               to_char(full_start, 'HH24:MI') as full_start, to_char(full_end, 'HH24:MI') as full_end,
               cover_order, ramadan, other, as_of_decision_id
          from erp.scheduling_rules_now(${actor}::uuid)`;
      return row!;
    }),
    schedulingCheck: (actor) => run(async () => await sql`
      select kind, person_id, employee_number, full_name_en, full_name_ar, place_ref, detail
        from erp.scheduling_facts_check(${actor}::uuid)`),
    setStaffFacts: (actor, personId, i) => run(async () => {
      await sql`select erp.set_staff_facts(${i.decisionId}::uuid, ${personId}::uuid,
        ${sql.json(i.facts as unknown as postgres.JSONValue)}::jsonb, ${i.expectedDecisionId}::uuid, ${actor}::uuid, now())`;
    }),
    setWorkplaceFacts: (actor, placeRef, i) => run(async () => {
      await sql`select erp.set_workplace_facts(${i.decisionId}::uuid, ${placeRef}::text,
        ${sql.json(i.facts as unknown as postgres.JSONValue)}::jsonb, ${i.expectedDecisionId}::uuid, ${actor}::uuid, now())`;
    }),
    setSchedulingRules: (actor, i) => run(async () => {
      await sql`select erp.set_scheduling_rules(${i.decisionId}::uuid,
        ${sql.json(i.facts as unknown as postgres.JSONValue)}::jsonb, ${i.expectedDecisionId}::uuid, ${actor}::uuid, now())`;
    }),
    // 0324 (ADR-0325). Staff schedules, loaded from the plan file and changed a day at a time.
    staffSchedules: (actor, personId) => run(async () => await sql`
      select schedule_id, name, kind, start_on::text as start_on, end_on::text as end_on, version, status, draft, source_file,
             created_by_en, created_by_ar, created_at, people, shifts, as_of_decision_id
        from erp.staff_schedules(${actor}::uuid, ${personId}::uuid)`),
    staffSchedule: (actor, scheduleId) => run(async () => {
      const [row] = await sql`select erp.staff_schedule(${actor}::uuid, ${scheduleId}::uuid) as s`;
      return row!['s'] as Record<string, unknown>;
    }),
    staffScheduleChanges: (actor, scheduleId) => run(async () => await sql`
      select version, kind, from_file, when_text, text, job, person_id, employee_number, day::text as day, before, after, reason,
             actor_en, actor_ar, decided_at
        from erp.staff_schedule_changes(${actor}::uuid, ${scheduleId}::uuid)`),
    loadStaffSchedule: (actor, i) => run(async () => {
      const [row] = await sql`select erp.load_staff_schedule(${i.decisionId}::uuid, ${i.scheduleId}::uuid,
        ${sql.json(i.plan as unknown as postgres.JSONValue)}::jsonb, ${actor}::uuid, now()) as v`;
      return row!['v'] as number;
    }),
    setStaffScheduleDay: (actor, i) => run(async () => {
      const [row] = await sql`select erp.set_staff_schedule_day(${i.decisionId}::uuid, ${i.scheduleId}::uuid, ${i.job}::text,
        ${i.personId}::uuid, ${i.day}::date, ${sql.json(i.shifts as unknown as postgres.JSONValue)}::jsonb, ${i.reason}::text,
        ${i.expectedDecisionId}::uuid, ${actor}::uuid, now()) as v`;
      return row!['v'] as number;
    }),
    setStaffSchedulePerson: (actor, i) => run(async () => {
      const [row] = await sql`select erp.set_staff_schedule_person(${i.decisionId}::uuid, ${i.scheduleId}::uuid, ${i.job}::text,
        ${i.personId}::uuid, ${i.on}::boolean, ${i.expectedDecisionId}::uuid, ${actor}::uuid, now()) as v`;
      return row!['v'] as number;
    }),
    setStaffScheduleSettings: (actor, i) => run(async () => {
      await sql`select erp.set_staff_schedule_settings(${i.decisionId}::uuid, ${i.scheduleId}::uuid,
        ${sql.json(i.settings as unknown as postgres.JSONValue)}::jsonb, ${i.expectedDecisionId}::uuid, ${actor}::uuid, now())`;
    }),
    setStaffScheduleStatus: (actor, i) => run(async () => {
      await sql`select erp.set_staff_schedule_status(${i.decisionId}::uuid, ${i.scheduleId}::uuid, ${i.putAway}::boolean,
        ${i.reason}::text, ${i.expectedDecisionId}::uuid, ${actor}::uuid, now())`;
    }),
    // 0325 (ADR-0326). The schedule builder's draft, and "Start using it".
    buildStaffSchedule: (actor, i) => run(async () => {
      const [row] = await sql`select erp.build_staff_schedule(${i.decisionId}::uuid, ${i.scheduleId}::uuid,
        ${sql.json(i.plan as unknown as postgres.JSONValue)}::jsonb, ${sql.json(i.build as unknown as postgres.JSONValue)}::jsonb,
        ${actor}::uuid, now()) as v`;
      return row!['v'] as number;
    }),
    startStaffSchedule: (actor, i) => run(async () => {
      const [row] = await sql`select erp.start_staff_schedule(${i.decisionId}::uuid, ${i.scheduleId}::uuid,
        ${i.expectedDecisionId}::uuid, ${actor}::uuid, now()) as v`;
      return row!['v'] as number;
    }),
    // 0056 (ADR-0066). The two lists every payment names, kept by the accountant.
    expenseCategories: (actor) => run(async () => (await sql`
      select expense_category_id, code, name_en, name_ar, status, as_of_decision_id
        from erp.expense_categories(${actor}::uuid)`
    ) as unknown as ExpenseCategoryRow[]),
    setExpenseCategory: (actor, i) => run(async () => {
      await sql`select erp.set_expense_category(
        ${i.decisionId}::uuid, ${i.expenseCategoryId}::uuid, ${i.code}::text, ${i.nameEn}::text, ${i.nameAr}::text,
        ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    retireExpenseCategory: (actor, i) => run(async () => {
      await sql`select erp.retire_expense_category(
        ${i.decisionId}::uuid, ${i.id}::uuid, ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    costCentres: (actor) => run(async () => (await sql`
      select cost_centre_id, code, name_en, name_ar, facility_id, facility_code, department_id, department_code,
             status, as_of_decision_id
        from erp.cost_centres(${actor}::uuid)`
    ) as unknown as CostCentreRow[]),
    costCentreDepartments: (actor) => run(async () => (await sql`
      select department_id, facility_id, code, name_en, name_ar
        from erp.cost_centre_departments(${actor}::uuid)`
    ) as unknown as CostCentreDepartmentRow[]),
    setCostCentre: (actor, i) => run(async () => {
      await sql`select erp.set_cost_centre(
        ${i.decisionId}::uuid, ${i.costCentreId}::uuid, ${i.facilityId}::uuid, ${i.departmentId}::uuid, ${i.code}::text,
        ${i.nameEn}::text, ${i.nameAr}::text, ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    retireCostCentre: (actor, i) => run(async () => {
      await sql`select erp.retire_cost_centre(
        ${i.decisionId}::uuid, ${i.id}::uuid, ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    // 0304: the rows cross as JSON, each only its line, codes and names.
    importCostCentres: (actor, i) => run(async () => {
      const [r] = await sql`
        select added, renamed, unchanged from erp.import_cost_centres(
          ${i.importId}::uuid, ${i.fileName}::text, ${sql.json(i.rows as unknown as postgres.JSONValue)}::jsonb,
          ${i.reason}::text, ${actor}::uuid, now())`;
      return { added: Number(r!.added), renamed: Number(r!.renamed), unchanged: Number(r!.unchanged) };
    }),
    costCentreImports: (actor) => run(async () => (await sql`
      select import_id, file_name, rows_read, added, renamed, unchanged, reason, actor_id, decided_at
        from erp.cost_centre_imports(${actor}::uuid)`
    ) as unknown as CostCentreImportLogRow[]),
    // 0057 (ADR-0066's documents addendum). Bytes cross as hex, never through a JSON string.
    paymentProofs: (actor, paymentRequestId) => run(async () => (await sql`
      select copy_id, paid_decision_id, seq, content_type, byte_size, sha256, added_by, added_at, current
        from erp.payment_proofs(${actor}::uuid, ${paymentRequestId}::uuid)`
    ) as unknown as PaymentProofRow[]),
    paymentProofContent: (actor, copyId) => run(async () => {
      const [row] = await sql`
        select copy_id, payment_request_id, content_type, encode(content, 'hex') as content_hex, sha256
          from erp.payment_proof_content(${actor}::uuid, ${copyId}::uuid)`;
      if (row === undefined) throw new UnexpectedAnswer('erp.payment_proof_content', { status: 'no row' });
      return {
        copy_id: row['copy_id'], payment_request_id: row['payment_request_id'], content_type: row['content_type'],
        sha256: row['sha256'], content: fromHex(row['content_hex'] as string),
      } as PaymentProofContent;
    }),
    addPaymentProof: (actor, i) => run(async () => {
      await sql`select erp.add_payment_proof(
        ${i.copyId}::uuid, ${i.paymentRequestId}::uuid, ${i.expectedDecisionId}::uuid, ${i.contentType}::text,
        decode(${toHex(i.content)}::text, 'hex'), ${actor}::uuid, now())`;
    }),
    // 0059 (ADR-0067). Monthly budgets by cost centre and category; amounts through withMinor.
    budgets: (actor, month) => run(async () => (await sql`
      select budget_id, month::text as month, expense_category_id, expense_category_code, expense_category_name_en,
             expense_category_name_ar, cost_centre_id, cost_centre_code, cost_centre_name_en, cost_centre_name_ar,
             approved_minor, proposed_minor, proposed_by, spent_minor, as_of_decision_id
        from erp.budgets(${actor}::uuid, ${month}::date)`
    ).map((r) => withMinor<BudgetRow>('erp.budgets', r, ['approved_minor', 'proposed_minor', 'spent_minor']))),
    getBudget: (actor, budgetId) => run(async () => {
      const [row] = await sql`
        select budget_id, month::text as month, expense_category_id, expense_category_code, cost_centre_id,
               cost_centre_code, approved_minor, proposed_minor, proposed_by, spent_minor, as_of_decision_id, history
          from erp.get_budget(${actor}::uuid, ${budgetId}::uuid)`;
      return withMinor<Record<string, unknown>>('erp.get_budget', row ?? {},
        ['approved_minor', 'proposed_minor', 'spent_minor']);
    }),
    paymentRequestBudget: (actor, paymentRequestId) => run(async () => {
      const [row] = await sql`
        select month::text as month, budget_id, approved_minor, spent_minor, amount_minor, over_minor
          from erp.payment_request_budget(${actor}::uuid, ${paymentRequestId}::uuid)`;
      return withMinor<PaymentRequestBudget>('erp.payment_request_budget', row ?? {},
        ['approved_minor', 'spent_minor', 'amount_minor', 'over_minor']);
    }),
    // 0303 (ADR-0303). A split's parts cross as JSON: halalas are numbers there already.
    paymentRequestSplit: (actor, paymentRequestId) => run(async () => (await sql`
      select split_decision_id, line_no, cost_centre_id, cost_centre_code, cost_centre_name_en, cost_centre_name_ar,
             amount_minor
        from erp.payment_request_split(${actor}::uuid, ${paymentRequestId}::uuid)`
    ).map((r) => withMinor<PaymentSplitRow>('erp.payment_request_split', r, ['amount_minor']))),
    setPaymentSplit: (actor, i) => run(async () => {
      await sql`select erp.set_payment_split(
        ${i.decisionId}::uuid, ${i.paymentRequestId}::uuid, ${sql.json(i.shares as unknown as postgres.JSONValue)}::jsonb,
        ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    proposeBudget: (actor, i) => run(async () => {
      await sql`select erp.propose_budget(
        ${i.decisionId}::uuid, ${i.budgetId}::uuid, ${i.month}::date, ${i.expenseCategoryId}::uuid,
        ${i.costCentreId}::uuid, ${i.amountMinor}::bigint, ${i.expectedDecisionId}::uuid, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    decideBudget: (actor, i) => run(async () => {
      await sql`select erp.decide_budget(
        ${i.decisionId}::uuid, ${i.budgetId}::uuid, ${i.kind}::text, ${i.expectedDecisionId}::uuid, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    // 0220 (ADR-0068). Petty cash: amounts through withMinor; inside the box's jsonb they are
    // numbers already. Receipt photos cross as hex, decoded in their order, as 0072's do.
    pettyCashBoxes: (actor, facilityId) => run(async () => (await sql`
      select box_id, facility_id, facility_code, code, name, keeper_id, keeper_name_en, keeper_name_ar, float_minor,
             cap_minor, balance_minor, proposed_keeper_id, proposed_float_minor, proposed_cap_minor, proposed_by, status,
             standing_top_up_id, standing_top_up_state, standing_top_up_minor, as_of_decision_id
        from erp.petty_cash_boxes(${actor}::uuid, ${facilityId}::uuid)`
    ).map((r) => withMinor<PettyCashBoxRow>('erp.petty_cash_boxes', r, ['float_minor', 'cap_minor', 'balance_minor',
      'proposed_float_minor', 'proposed_cap_minor', 'standing_top_up_minor']))),
    getPettyCashBox: (actor, boxId, from) => run(async () => {
      const [row] = await sql`
        select box_id, facility_id, code, name, keeper_id, keeper_name_en, keeper_name_ar, float_minor, cap_minor,
               balance_minor, proposed_keeper_id, proposed_keeper_name_en, proposed_keeper_name_ar, proposed_float_minor,
               proposed_cap_minor, proposed_by, status, as_of_decision_id, history, spends, top_ups
          from erp.get_petty_cash_box(${actor}::uuid, ${boxId}::uuid, ${from}::date)`;
      if (row === undefined) throw new UnexpectedAnswer('erp.get_petty_cash_box', { status: 'no row' });
      return withMinor<Record<string, unknown>>('erp.get_petty_cash_box', row,
        ['float_minor', 'cap_minor', 'balance_minor', 'proposed_float_minor', 'proposed_cap_minor']);
    }),
    proposePettyCashBox: (actor, i) => run(async () => {
      await sql`select erp.propose_petty_cash_box(
        ${i.decisionId}::uuid, ${i.boxId}::uuid, ${i.boxFacilityId}::uuid, ${i.code}::text, ${i.name}::text,
        ${i.keeperId}::uuid, ${i.floatMinor}::bigint, ${i.capMinor}::bigint, ${i.expectedDecisionId}::uuid,
        ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    decidePettyCashBox: (actor, i) => run(async () => {
      await sql`select erp.decide_petty_cash_box(
        ${i.decisionId}::uuid, ${i.boxId}::uuid, ${i.kind}::text, ${i.expectedDecisionId}::uuid, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    recordPettyCashSpend: (actor, i) => run(async () => {
      await sql`select erp.record_petty_cash_spend(
        ${i.spendId}::uuid, ${i.boxId}::uuid, ${i.amountMinor}::bigint, ${i.spentOn}::date,
        ${i.expenseCategoryId}::uuid, ${i.costCentreId}::uuid, ${i.description}::text,
        ${i.photos.map((p) => p.contentType)}::text[],
        (select array_agg(decode(x.h, 'hex') order by x.n)
           from unnest(${i.photos.map((p) => toHex(p.content))}::text[]) with ordinality as x(h, n)),
        ${actor}::uuid, now())`;
    }),
    voidPettyCashSpend: (actor, i) => run(async () => {
      await sql`select erp.void_petty_cash_spend(${i.spendId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    pettyCashReceipts: (actor, spendId) => run(async () => (await sql`
      select seq, content_type, byte_size, sha256 from erp.petty_cash_receipts(${actor}::uuid, ${spendId}::uuid)`
    ) as unknown as PettyCashReceiptRow[]),
    pettyCashReceiptContent: (actor, spendId, seq) => run(async () => {
      const [row] = await sql`
        select content_type, encode(content, 'hex') as content_hex
          from erp.petty_cash_receipt_content(${actor}::uuid, ${spendId}::uuid, ${seq}::integer)`;
      if (row === undefined) throw new UnexpectedAnswer('erp.petty_cash_receipt_content', { status: 'no row' });
      return { content_type: row['content_type'], content: fromHex(row['content_hex'] as string) } as PettyCashReceiptContent;
    }),
    pettyCashTopUps: (actor) => run(async () => (await sql`
      select top_up_id, box_id, box_code, facility_code, amount_minor, state, requested_by, requested_at, as_of_decision_id
        from erp.petty_cash_top_ups(${actor}::uuid)`
    ).map((r) => withMinor<PettyCashTopUpRow>('erp.petty_cash_top_ups', r, ['amount_minor']))),
    pettyCashKeepers: (actor, facilityId) => run(async () => (await sql`
      select person_id, employee_number, full_name_en, full_name_ar
        from erp.petty_cash_keepers(${actor}::uuid, ${facilityId}::uuid)`
    ) as unknown as PettyCashKeeperRow[]),
    pettyCashSpendLists: (actor, boxId) => run(async () => (await sql`
      select list, id, code, name_en, name_ar from erp.petty_cash_spend_lists(${actor}::uuid, ${boxId}::uuid)`
    ) as unknown as PettyCashSpendListRow[]),
    raisePettyCashTopUp: (actor, i) => run(async () => {
      await sql`select erp.raise_petty_cash_top_up(
        ${i.decisionId}::uuid, ${i.topUpId}::uuid, ${i.boxId}::uuid, ${actor}::uuid, now())`;
    }),
    decidePettyCashTopUp: (actor, i) => run(async () => {
      await sql`select erp.decide_petty_cash_top_up(
        ${i.decisionId}::uuid, ${i.topUpId}::uuid, ${i.kind}::text, ${i.handedOn}::date, ${i.way}::text,
        ${i.reference}::text, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    // 0100 (ADR-0110). The job number and a technician's open jobs go out as text, as every
    // seq; days as text, as every date this edge answers.
    maintenanceJobs: (actor, q) => run(async () => (await sql`
      select maintenance_job_id, job_no::text as job_no, facility_id, facility_code, facility_name_en, facility_name_ar,
             title, category, priority, state, technician_id, technician_name_en, technician_name_ar,
             due_on::text as due_on, overdue, reported_by, reported_at
        from erp.maintenance_jobs(${actor}::uuid, ${q.facilityId}::uuid, ${q.state}::text, ${q.beforeSeq}::bigint,
                                  ${q.limit}::integer)`
    ) as unknown as MaintenanceJobRow[]),
    myMaintenanceJobs: (actor, q) => run(async () => (await sql`
      select maintenance_job_id, job_no::text as job_no, facility_id, facility_code, facility_name_en, facility_name_ar,
             title, category, priority, state, technician_id, technician_name_en, technician_name_ar,
             due_on::text as due_on, overdue, reported_by, reported_at
        from erp.my_maintenance_jobs(${actor}::uuid, ${q.state}::text, ${q.beforeSeq}::bigint, ${q.limit}::integer)`
    ) as unknown as MaintenanceJobRow[]),
    getMaintenanceJob: (actor, maintenanceJobId) => run(async () => {
      const [row] = await sql`
        select maintenance_job_id, job_no::text as job_no, facility_id, facility_code, facility_name_en, facility_name_ar,
               title, description, category, priority, state, technician_id, technician_name_en, technician_name_ar,
               due_on::text as due_on, overdue, done_by, resolution, reported_by, reported_by_name_en,
               reported_by_name_ar, reported_at, as_of_decision_id, history
          from erp.get_maintenance_job(${actor}::uuid, ${maintenanceJobId}::uuid)`;
      return (row ?? {}) as Record<string, unknown>;
    }),
    maintenanceTechnicians: (actor) => run(async () => (await sql`
      select person_id, employee_number, full_name_en, full_name_ar, open_jobs::text as open_jobs
        from erp.maintenance_technicians(${actor}::uuid)`
    ) as unknown as MaintenanceTechnician[]),
    reportMaintenanceJob: (actor, i) => run(async () => {
      await sql`select erp.report_maintenance_job(
        ${i.decisionId}::uuid, ${i.maintenanceJobId}::uuid, ${i.facilityId}::uuid, ${i.title}::text, ${i.description}::text,
        ${i.category}::text, ${i.priority}::text, ${actor}::uuid, now())`;
    }),
    assignMaintenanceJob: (actor, i) => run(async () => {
      await sql`select erp.assign_maintenance_job(
        ${i.decisionId}::uuid, ${i.maintenanceJobId}::uuid, ${i.technicianId}::uuid, ${i.priority}::text, ${i.dueOn}::date,
        ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    workMaintenanceJob: (actor, i) => run(async () => {
      await sql`select erp.work_maintenance_job(
        ${i.decisionId}::uuid, ${i.maintenanceJobId}::uuid, ${i.kind}::text, ${i.resolution}::text, ${actor}::uuid, now())`;
    }),
    decideMaintenanceJob: (actor, i) => run(async () => {
      await sql`select erp.decide_maintenance_job(
        ${i.decisionId}::uuid, ${i.maintenanceJobId}::uuid, ${i.kind}::text, ${i.dueOn}::date, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    // 0102 (ADR-0111). Days as text; a schedule's history as 0102 builds it.
    maintenanceSchedules: (actor, facilityId) => run(async () => (await sql`
      select maintenance_schedule_id, facility_id, facility_code, facility_name_en, facility_name_ar, title, category,
             priority, every_days, lead_days, next_due::text as next_due, status, last_job_id, last_job_state,
             last_raised_for::text as last_raised_for, as_of_decision_id
        from erp.maintenance_schedules(${actor}::uuid, ${facilityId}::uuid)`
    ) as unknown as MaintenanceScheduleRow[]),
    getMaintenanceSchedule: (actor, maintenanceScheduleId) => run(async () => {
      const [row] = await sql`
        select maintenance_schedule_id, facility_id, facility_code, facility_name_en, facility_name_ar, title, description,
               category, priority, every_days, lead_days, next_due::text as next_due, status, set_by, as_of_decision_id,
               history
          from erp.get_maintenance_schedule(${actor}::uuid, ${maintenanceScheduleId}::uuid)`;
      return (row ?? {}) as Record<string, unknown>;
    }),
    setMaintenanceSchedule: (actor, i) => run(async () => {
      await sql`select erp.set_maintenance_schedule(
        ${i.decisionId}::uuid, ${i.maintenanceScheduleId}::uuid, ${i.facilityId}::uuid, ${i.title}::text,
        ${i.description}::text, ${i.category}::text, ${i.priority}::text, ${i.everyDays}::integer, ${i.leadDays}::integer,
        ${i.nextDue}::date, ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    retireMaintenanceSchedule: (actor, i) => run(async () => {
      await sql`select erp.retire_maintenance_schedule(
        ${i.decisionId}::uuid, ${i.maintenanceScheduleId}::uuid, ${i.expectedDecisionId}::uuid, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    // 0103 (ADR-0112). Days as text.
    maintenanceLicenses: (actor, facilityId) => run(async () => (await sql`
      select maintenance_license_id, facility_id, facility_code, facility_name_en, facility_name_ar, license_kind, title,
             license_number, issuer, expires_on::text as expires_on, renew_lead_days, status, expired,
             renewal_raised_for::text as renewal_raised_for, renewal_job_id, renewal_job_state, as_of_decision_id
        from erp.maintenance_licenses(${actor}::uuid, ${facilityId}::uuid)`
    ) as unknown as MaintenanceLicenseRow[]),
    getMaintenanceLicense: (actor, maintenanceLicenseId) => run(async () => {
      const [row] = await sql`
        select maintenance_license_id, facility_id, facility_code, facility_name_en, facility_name_ar, license_kind, title,
               license_number, issuer, issued_on::text as issued_on, expires_on::text as expires_on, renew_lead_days, status,
               expired, set_by, renewal_raised_for::text as renewal_raised_for, renewal_job_id, as_of_decision_id, history
          from erp.get_maintenance_license(${actor}::uuid, ${maintenanceLicenseId}::uuid)`;
      return (row ?? {}) as Record<string, unknown>;
    }),
    setMaintenanceLicense: (actor, i) => run(async () => {
      await sql`select erp.set_maintenance_license(
        ${i.decisionId}::uuid, ${i.maintenanceLicenseId}::uuid, ${i.facilityId}::uuid, ${i.licenseKind}::text, ${i.title}::text,
        ${i.licenseNumber}::text, ${i.issuer}::text, ${i.issuedOn}::date, ${i.expiresOn}::date, ${i.renewLeadDays}::integer,
        ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    retireMaintenanceLicense: (actor, i) => run(async () => {
      await sql`select erp.retire_maintenance_license(
        ${i.decisionId}::uuid, ${i.maintenanceLicenseId}::uuid, ${i.expectedDecisionId}::uuid, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    // 0105 (ADR-0112's scanned copy addendum). Bytes cross as hex, never through a JSON string.
    maintenanceLicenseCopies: (actor, maintenanceLicenseId) => run(async () => (await sql`
      select copy_id, license_decision_id, seq, content_type, byte_size, sha256, added_by, added_at, current
        from erp.maintenance_license_copies(${actor}::uuid, ${maintenanceLicenseId}::uuid)`
    ) as unknown as MaintenanceLicenseCopyRow[]),
    maintenanceLicenseCopyContent: (actor, copyId) => run(async () => {
      const [row] = await sql`
        select copy_id, maintenance_license_id, content_type, encode(content, 'hex') as content_hex, sha256
          from erp.maintenance_license_copy_content(${actor}::uuid, ${copyId}::uuid)`;
      if (row === undefined) throw new UnexpectedAnswer('erp.maintenance_license_copy_content', { status: 'no row' });
      return {
        copy_id: row['copy_id'], maintenance_license_id: row['maintenance_license_id'], content_type: row['content_type'],
        sha256: row['sha256'], content: fromHex(row['content_hex'] as string),
      } as MaintenanceLicenseCopyContent;
    }),
    addMaintenanceLicenseCopy: (actor, i) => run(async () => {
      await sql`select erp.add_maintenance_license_copy(
        ${i.copyId}::uuid, ${i.maintenanceLicenseId}::uuid, ${i.expectedDecisionId}::uuid, ${i.contentType}::text,
        decode(${toHex(i.content)}::text, 'hex'), ${actor}::uuid, now())`;
    }),
    // 0104 (ADR-0113). Days as text.
    maintenanceAssets: (actor, facilityId) => run(async () => (await sql`
      select maintenance_asset_id, facility_id, facility_code, facility_name_en, facility_name_ar, asset_kind, code, name,
             plate_number, make_model, status, driver_id, driver_name_en, driver_name_ar,
             open_jobs, last_job_id, last_job_state, last_reported_at, as_of_decision_id
        from erp.maintenance_assets(${actor}::uuid, ${facilityId}::uuid)`
    ) as unknown as MaintenanceAssetRow[]),
    getMaintenanceAsset: (actor, maintenanceAssetId) => run(async () => {
      const [row] = await sql`
        select maintenance_asset_id, facility_id, facility_code, facility_name_en, facility_name_ar, asset_kind, code, name,
               plate_number, make_model, serial_number, in_service_on::text as in_service_on, status,
               driver_id, driver_name_en, driver_name_ar, as_of_decision_id, history, jobs
          from erp.get_maintenance_asset(${actor}::uuid, ${maintenanceAssetId}::uuid)`;
      return (row ?? {}) as Record<string, unknown>;
    }),
    setMaintenanceAsset: (actor, i) => run(async () => {
      await sql`select erp.set_maintenance_asset(
        ${i.decisionId}::uuid, ${i.maintenanceAssetId}::uuid, ${i.facilityId}::uuid, ${i.assetKind}::text, ${i.code}::text,
        ${i.name}::text, ${i.plateNumber}::text, ${i.makeModel}::text, ${i.serialNumber}::text, ${i.inServiceOn}::date,
        ${i.driverId}::uuid, ${i.expectedDecisionId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    maintenanceAssetDrivers: (actor, facilityId) => run(async () => (await sql`
      select driver_id, employee_number, full_name_en, full_name_ar
        from erp.maintenance_asset_drivers(${actor}::uuid, ${facilityId}::uuid)`
    ) as unknown as MaintenanceAssetDriver[]),
    retireMaintenanceAsset: (actor, i) => run(async () => {
      await sql`select erp.retire_maintenance_asset(
        ${i.decisionId}::uuid, ${i.maintenanceAssetId}::uuid, ${i.expectedDecisionId}::uuid, ${i.reason}::text,
        ${actor}::uuid, now())`;
    }),
    reportMaintenanceJobAboutAsset: (actor, i) => run(async () => {
      await sql`select erp.report_maintenance_job_about_asset(
        ${i.decisionId}::uuid, ${i.maintenanceJobId}::uuid, ${i.facilityId}::uuid, ${i.maintenanceAssetId}::uuid,
        ${i.title}::text, ${i.description}::text, ${i.category}::text, ${i.priority}::text, ${actor}::uuid, now())`;
    }),
    // 0106 (ADR-0114). A quantity as text, a moment as text with its offset.
    maintenanceJobParts: (actor, maintenanceJobId) => run(async () => (await sql`
      select stock_decision_id, line_no, item_id, item_code, item_name_en, item_name_ar, item_unit_id, unit_key, quantity,
             issued_by, issued_at::text as issued_at, reversed
        from erp.maintenance_job_parts(${actor}::uuid, ${maintenanceJobId}::uuid)`
    ) as unknown as MaintenanceJobPartRow[]),
    issueMaintenanceParts: (actor, i) => run(async () => {
      await sql`select erp.issue_maintenance_parts(
        ${i.decisionId}::uuid, ${i.maintenanceJobId}::uuid, ${sql.json(i.lines as unknown as postgres.JSONValue)}::jsonb, ${i.overrideReason}::text,
        ${actor}::uuid, now())`;
    }),
    // 0080 (ADR-0090). A day and a moment as text with its offset; a quantity and a count as text.
    driverRoutes: (actor, facilityId) => run(async () => (await sql`
      select driver_id, employee_number, full_name_en, full_name_ar, route_decision_id, stops
        from erp.driver_routes(${actor}::uuid, ${facilityId}::uuid)`
    ) as unknown as DriverRouteRow[]),
    deliveryBoard: (actor, facilityId, runDate) => run(async () => (await sql`
      select branch_order_id, number, order_state, for_date::text as for_date, supplier_id, supplier_code, branch_id,
             branch_code, branch_name_en, branch_name_ar, driver_id, driver_name_en, driver_name_ar,
             run_date::text as run_date, stop_no, delivery_state, loaded_at::text as loaded_at,
             delivered_at::text as delivered_at, as_of_decision_id
        from erp.delivery_board(${actor}::uuid, ${facilityId}::uuid, ${runDate}::date)`
    ) as unknown as DeliveryBoardRow[]),
    pickingSheet: (actor, facilityId, driverId, runDate) => run(async () => (await sql`
      select item_id, item_code, item_name_en, item_name_ar, item_unit_id, unit_key, quantity::text as quantity,
             orders::text as orders
        from erp.picking_sheet(${actor}::uuid, ${facilityId}::uuid, ${driverId}::uuid, ${runDate}::date)`
    ) as unknown as PickingLine[]),
    myDeliveries: (actor, runDate) => run(async () => (await sql`
      select branch_order_id, number, order_state, supplier_id, supplier_code, supplier_name_en, supplier_name_ar,
             branch_id, branch_code, branch_name_en, branch_name_ar, address_en, address_ar, stop_no, delivery_state,
             loaded_at::text as loaded_at, delivered_at::text as delivered_at, lines
        from erp.my_deliveries(${actor}::uuid, ${runDate}::date)`
    ) as unknown as MyDeliveryRow[]),
    driverPerformance: (actor, from, to) => run(async () => (await sql`
      select driver_id, full_name_en, full_name_ar, stops::text as stops, loaded::text as loaded,
             delivered::text as delivered, with_differences::text as with_differences, average_minutes
        from erp.driver_performance(${actor}::uuid, ${from}::date, ${to}::date)`
    ) as unknown as DriverPerformanceRow[]),
    setDriverRoute: (actor, i) => run(async () => {
      await sql`select erp.set_driver_route(
        ${i.decisionId}::uuid, ${i.driverId}::uuid, ${i.expectedDecisionId}::uuid,
        ${sql.json(i.branchIds as unknown as postgres.JSONValue)}::jsonb, ${i.note}::text, ${actor}::uuid, now())`;
    }),
    assignDelivery: (actor, i) => run(async () => {
      await sql`select erp.assign_delivery(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.branchOrderId}::uuid, ${i.driverId}::uuid, ${i.runDate}::date,
        ${i.stopNo}::integer, ${i.note}::text, ${actor}::uuid, now())`;
    }),
    unassignDelivery: (actor, i) => run(async () => {
      await sql`select erp.unassign_delivery(
        ${i.decisionId}::uuid, ${i.facilityId}::uuid, ${i.branchOrderId}::uuid, ${i.note}::text, ${actor}::uuid, now())`;
    }),
    markDelivery: (actor, i) => run(async () => {
      await sql`select erp.mark_delivery(
        ${i.decisionId}::uuid, ${i.branchOrderId}::uuid, ${i.kind}::text,
        ${i.position?.latitude ?? null}::numeric, ${i.position?.longitude ?? null}::numeric,
        ${i.position?.accuracy_m ?? null}::numeric, ${actor}::uuid, now())`;
    }),
    // 0107 (ADR-0115). Days and moments as text; an amount through withMinor(), a safe integer or refused.
    maintenanceJobBills: (actor, maintenanceJobId) => run(async () => (await sql`
      select bill_id, supplier_id, supplier_code, supplier_name_en, supplier_name_ar, bill_number,
             billed_on::text as billed_on, amount_minor, currency, work_done, copy_type, copy_bytes,
             recorded_by, recorded_at::text as recorded_at, voided, void_reason, voided_by, voided_at::text as voided_at
        from erp.maintenance_job_bills(${actor}::uuid, ${maintenanceJobId}::uuid)`
    ).map((r) => withMinor<MaintenanceBillRow>('erp.maintenance_job_bills', r, ['amount_minor']))),
    maintenanceBillCopy: (actor, billId) => run(async () => {
      const [row] = await sql`
        select bill_id, maintenance_job_id, copy_type, encode(copy_content, 'hex') as content_hex, copy_sha256
          from erp.maintenance_bill_copy(${actor}::uuid, ${billId}::uuid)`;
      return {
        bill_id: row!['bill_id'], maintenance_job_id: row!['maintenance_job_id'], copy_type: row!['copy_type'],
        copy_content: fromHex(row!['content_hex'] as string), copy_sha256: row!['copy_sha256'],
      } as MaintenanceBillCopy;
    }),
    maintenanceContractors: (actor) => run(async () => (await sql`
      select supplier_id, code, name_en, name_ar from erp.maintenance_contractors(${actor}::uuid)`
    ) as unknown as MaintenanceContractor[]),
    recordMaintenanceBill: (actor, i) => run(async () => {
      await sql`select erp.record_maintenance_bill(
        ${i.billId}::uuid, ${i.maintenanceJobId}::uuid, ${i.supplierId}::uuid, ${i.billNumber}::text, ${i.billedOn}::date,
        ${i.amountMinor}::bigint, ${i.workDone}::text, ${i.copyType}::text,
        decode(${i.copyContent === null ? null : toHex(i.copyContent)}::text, 'hex'), ${actor}::uuid, now())`;
    }),
    voidMaintenanceBill: (actor, i) => run(async () => {
      await sql`select erp.void_maintenance_bill(${i.billId}::uuid, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    // 0108 (ADR-0116). Finance's side of a bill: organisation-wide, amounts through withMinor().
    maintenanceBillsToInvoice: (actor) => run(async () => (await sql`
      select bill_id, maintenance_job_id, job_title, facility_id, facility_code, supplier_id, supplier_code,
             supplier_name_en, supplier_name_ar, bill_number, billed_on::text as billed_on, amount_minor, currency,
             work_done, copy_type, recorded_at::text as recorded_at
        from erp.maintenance_bills_to_invoice(${actor}::uuid)`
    ).map((r) => withMinor<MaintenanceBillToInvoiceRow>('erp.maintenance_bills_to_invoice', r, ['amount_minor']))),
    recordSupplierInvoiceForBill: (actor, i) => run(async () => {
      await sql`select erp.record_supplier_invoice_for_bill(
        ${i.decisionId}::uuid, ${i.supplierInvoiceId}::uuid, ${i.billId}::uuid, ${i.dueDate}::date, ${i.vatRateBp}::integer,
        ${i.vatMinor}::bigint, ${i.totalMinor}::bigint, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
    // 0109 (ADR-0117). What maintenance cost in a stated period; amounts through withMinor().
    maintenanceCosts: (actor, p) => run(async () => (await sql`
      select maintenance_job_id, job_no::text as job_no, facility_id, facility_code, title, state,
             maintenance_asset_id, asset_code, asset_name, parts_minor, parts_unpriced, bills_minor, bill_count, total_minor
        from erp.maintenance_costs(${actor}::uuid, ${p.facilityId}::uuid, ${p.from}::date, ${p.to}::date)`
    ).map((r) => withMinor<MaintenanceCostRow>('erp.maintenance_costs', r, ['parts_minor', 'bills_minor', 'total_minor']))),
  };
}

export function connect(url: string): Connection {
  const sql = postgres(url, {
    max: 1,
    prepare: false,
    idle_timeout: 20,
    connect_timeout: 10,
    connection: { application_name: 'erp-edge' },
  });
  return { ...makeDb(sql), end: () => sql.end() };
}

/**
 * 0120's routes (ADR-0120), over any connection or transaction. Apart from makeDb() because
 * only the lazywait function asks them (../_shared/lazywait-db.ts). A sealed token passes as
 * text and is never logged; the branches and items a pull read go through sql.json().
 */
export function makeLazywaitDb(sql: Sql): LazywaitDb {
  return {
    lazywaitStatus: (actor) => run(async () => (await sql`
      select brand_id, brand_name_en, brand_name_ar, status, client_id, connected_by, connected_by_name_en,
             connected_by_name_ar, connected_at, as_of_decision_id
        from erp.lazywait_status(${actor}::uuid)`
    ) as unknown as Awaited<ReturnType<LazywaitDb['lazywaitStatus']>>),
    connectLazywait: (actor, i) => run(async () => {
      await sql`select erp.connect_lazywait(
        ${i.decisionId}::uuid, ${i.brandId}::uuid, ${i.clientId}::text, ${i.tokenSealed}::text,
        ${i.accessExpiresAt}::timestamptz, ${actor}::uuid, now())`;
    }),
    disconnectLazywait: (actor, i) => run(async () => {
      await sql`select erp.disconnect_lazywait(${i.decisionId}::uuid, ${i.brandId}::uuid, ${actor}::uuid, now())`;
    }),
    lazywaitBranches: (actor, brandId) => run(async () => (await sql`
      select lazywait_branch_id, name_en, name_ar, facility_id, facility_code, facility_name_en, facility_name_ar,
             as_of_decision_id, decided_at
        from erp.lazywait_branches(${actor}::uuid, ${brandId}::uuid)`
    ) as unknown as Awaited<ReturnType<LazywaitDb['lazywaitBranches']>>),
    setLazywaitBranch: (actor, i) => run(async () => {
      await sql`select erp.set_lazywait_branch(
        ${i.decisionId}::uuid, ${i.brandId}::uuid, ${i.lazywaitBranchId}::text, ${i.nameEn}::text, ${i.nameAr}::text,
        ${i.facilityId}::uuid, ${i.expectedDecisionId}::uuid, ${actor}::uuid, now())`;
    }),
    lazywaitPulls: (actor, q) => run(async () => (await sql`
      select seq::text as seq, pull_id, sales_day::text as sales_day, outcome, import_decision_id, reason,
             branch_count, left_out_count, actor_id, started_at, recorded_at
        from erp.lazywait_pulls(${actor}::uuid, ${q.brandId}::uuid, ${q.beforeSeq}::bigint, ${q.limit}::integer)`
    ) as unknown as Awaited<ReturnType<LazywaitDb['lazywaitPulls']>>),
    lazywaitPullTargets: () => run(async () => (await sql`
      select brand_id, connection_decision_id, client_id, token_sealed, access_expires_at
        from erp.lazywait_pull_targets()`
    ) as unknown as Awaited<ReturnType<LazywaitDb['lazywaitPullTargets']>>),
    storeLazywaitTokens: (i) => run(async () => {
      await sql`select erp.store_lazywait_tokens(
        ${i.brandId}::uuid, ${i.connectionDecisionId}::uuid, ${i.tokenSealed}::text, ${i.accessExpiresAt}::timestamptz)`;
    }),
    pullLazywaitDay: (i) => run(async () => {
      const [row] = await sql`select erp.pull_lazywait_day(
        ${i.pullId}::uuid, ${i.importDecisionId}::uuid, ${i.brandId}::uuid, ${i.connectionDecisionId}::uuid,
        ${i.salesDay}::date, ${sql.json(i.branches as unknown as postgres.JSONValue)}::jsonb,
        ${sql.json(i.items as unknown as postgres.JSONValue)}::jsonb, now()) as answer`;
      const answer = row?.['answer'] as { outcome?: unknown; import_decision_id?: unknown } | undefined;
      if (answer === undefined || typeof answer.outcome !== 'string') throw new Error('pull_lazywait_day answered nothing');
      return {
        outcome: answer.outcome as PullOutcome,
        import_decision_id: typeof answer.import_decision_id === 'string' ? answer.import_decision_id : null,
      };
    }),
    recordLazywaitPullFailure: (i) => run(async () => {
      await sql`select erp.record_lazywait_pull_failure(
        ${i.pullId}::uuid, ${i.brandId}::uuid, ${i.connectionDecisionId}::uuid, ${i.salesDay}::date, ${i.reason}::text,
        now())`;
    }),
    // 0160's (ADR-0121): the staff list goes through sql.json(), and the answer is read field by field.
    syncLazywaitStaff: (i) => run(async () => {
      const [row] = await sql`select erp.sync_lazywait_staff(
        ${i.syncId}::uuid, ${i.brandId}::uuid, ${i.connectionDecisionId}::uuid,
        ${sql.json(i.staff as unknown as postgres.JSONValue)}::jsonb, now()) as answer`;
      const answer = row?.['answer'] as Record<string, unknown> | undefined;
      if (answer === undefined || (answer['outcome'] !== 'synced' && answer['outcome'] !== 'failed')) {
        throw new Error('sync_lazywait_staff answered nothing');
      }
      if (answer['outcome'] === 'failed') return { outcome: 'failed', reason: 'too_many_leavers' };
      const n = (k: string) => (typeof answer[k] === 'number' ? answer[k] as number : 0);
      return { outcome: 'synced', added: n('added'), linked: n('linked'), switched_off: n('switched_off'),
               switched_on: n('switched_on'), skipped: n('skipped') };
    }),
    recordLazywaitStaffFailure: (i) => run(async () => {
      await sql`select erp.record_lazywait_staff_failure(
        ${i.syncId}::uuid, ${i.brandId}::uuid, ${i.connectionDecisionId}::uuid, ${i.reason}::text, now())`;
    }),
    lazywaitStaffSyncs: (actor, q) => run(async () => (await sql`
      select seq::text as seq, sync_id, outcome, reason, staff_count, added_count, linked_count,
             switched_off_count, switched_on_count, skipped_count, actor_id, started_at, recorded_at
        from erp.lazywait_staff_syncs(${actor}::uuid, ${q.brandId}::uuid, ${q.beforeSeq}::bigint, ${q.limit}::integer)`
    ) as unknown as Awaited<ReturnType<LazywaitDb['lazywaitStaffSyncs']>>),
    lazywaitStaffLines: (actor, syncId) => run(async () => (await sql`
      select line_no, lazywait_employee_id, outcome, reason, person_id, employee_number, full_name_en, full_name_ar
        from erp.lazywait_staff_lines(${actor}::uuid, ${syncId}::uuid)`
    ) as unknown as Awaited<ReturnType<LazywaitDb['lazywaitStaffLines']>>),
    // 0200's (ADR-0140): the same, for suppliers.
    syncLazywaitSuppliers: (i) => run(async () => {
      const [row] = await sql`select erp.sync_lazywait_suppliers(
        ${i.syncId}::uuid, ${i.brandId}::uuid, ${i.connectionDecisionId}::uuid,
        ${sql.json(i.suppliers as unknown as postgres.JSONValue)}::jsonb, now()) as answer`;
      const answer = row?.['answer'] as Record<string, unknown> | undefined;
      if (answer === undefined || (answer['outcome'] !== 'synced' && answer['outcome'] !== 'failed')) {
        throw new Error('sync_lazywait_suppliers answered nothing');
      }
      if (answer['outcome'] === 'failed') return { outcome: 'failed', reason: 'too_many_leavers' };
      const n = (k: string) => (typeof answer[k] === 'number' ? answer[k] as number : 0);
      return { outcome: 'synced', added: n('added'), linked: n('linked'), retired: n('retired'),
               reinstated: n('reinstated'), skipped: n('skipped') };
    }),
    recordLazywaitSupplierFailure: (i) => run(async () => {
      await sql`select erp.record_lazywait_supplier_failure(
        ${i.syncId}::uuid, ${i.brandId}::uuid, ${i.connectionDecisionId}::uuid, ${i.reason}::text, now())`;
    }),
    lazywaitSupplierSyncs: (actor, q) => run(async () => (await sql`
      select seq::text as seq, sync_id, outcome, reason, supplier_count, added_count, linked_count,
             retired_count, reinstated_count, skipped_count, actor_id, started_at, recorded_at
        from erp.lazywait_supplier_syncs(${actor}::uuid, ${q.brandId}::uuid, ${q.beforeSeq}::bigint, ${q.limit}::integer)`
    ) as unknown as Awaited<ReturnType<LazywaitDb['lazywaitSupplierSyncs']>>),
    lazywaitSupplierLines: (actor, syncId) => run(async () => (await sql`
      select line_no, lazywait_supplier_id, outcome, reason, supplier_id, code, name_en, name_ar
        from erp.lazywait_supplier_lines(${actor}::uuid, ${syncId}::uuid)`
    ) as unknown as Awaited<ReturnType<LazywaitDb['lazywaitSupplierLines']>>),
    syncLazywaitRawMaterials: (i) => run(async () => {
      const [row] = await sql`select erp.sync_lazywait_raw_materials(
        ${i.syncId}::uuid, ${i.brandId}::uuid, ${i.connectionDecisionId}::uuid,
        ${sql.json(i.materials as unknown as postgres.JSONValue)}::jsonb, now()) as answer`;
      const answer = row?.['answer'] as Record<string, unknown> | undefined;
      if (answer === undefined || answer['outcome'] !== 'synced') throw new Error('sync_lazywait_raw_materials answered nothing');
      const n = (k: string) => (typeof answer[k] === 'number' ? answer[k] as number : 0);
      return { outcome: 'synced', new: n('new'), changed: n('changed'), gone: n('gone'), back: n('back') };
    }),
    recordLazywaitRawMaterialFailure: (i) => run(async () => {
      await sql`select erp.record_lazywait_raw_material_failure(
        ${i.syncId}::uuid, ${i.brandId}::uuid, ${i.connectionDecisionId}::uuid, ${i.reason}::text, now())`;
    }),
    lazywaitRawMaterialSyncs: (actor, q) => run(async () => (await sql`
      select seq::text as seq, sync_id, outcome, reason, material_count, new_count, changed_count, gone_count,
             back_count, actor_id, started_at, recorded_at
        from erp.lazywait_raw_material_syncs(${actor}::uuid, ${q.brandId}::uuid, ${q.beforeSeq}::bigint, ${q.limit}::integer)`
    ) as unknown as Awaited<ReturnType<LazywaitDb['lazywaitRawMaterialSyncs']>>),
    syncLazywaitMenu: (i) => run(async () => {
      const [row] = await sql`select erp.sync_lazywait_menu(
        ${i.syncId}::uuid, ${i.brandId}::uuid, ${i.connectionDecisionId}::uuid,
        ${sql.json(i.items as unknown as postgres.JSONValue)}::jsonb, ${i.capped}::boolean, now()) as answer`;
      const answer = row?.['answer'] as Record<string, unknown> | undefined;
      if (answer === undefined || answer['outcome'] !== 'synced') throw new Error('sync_lazywait_menu answered nothing');
      const n = (k: string) => (typeof answer[k] === 'number' ? answer[k] as number : 0);
      return { outcome: 'synced', new: n('new'), changed: n('changed'), products_added: n('products_added') };
    }),
    recordLazywaitMenuFailure: (i) => run(async () => {
      await sql`select erp.record_lazywait_menu_failure(
        ${i.syncId}::uuid, ${i.brandId}::uuid, ${i.connectionDecisionId}::uuid, ${i.reason}::text, now())`;
    }),
    lazywaitMenuSyncs: (actor, q) => run(async () => (await sql`
      select seq::text as seq, sync_id, outcome, reason, item_count, capped, new_count, changed_count, products_added,
             actor_id, started_at, recorded_at
        from erp.lazywait_menu_syncs(${actor}::uuid, ${q.brandId}::uuid, ${q.beforeSeq}::bigint, ${q.limit}::integer)`
    ) as unknown as Awaited<ReturnType<LazywaitDb['lazywaitMenuSyncs']>>),
    lazywaitRawMaterials: (actor, brandId) => run(async () => (await sql`
      select lazywait_raw_material_id, name_en, name_ar, unit_name, listed, state, decision_id, item_id, item_code,
             item_name_en, item_name_ar, decided_by, decided_at
        from erp.lazywait_raw_materials(${actor}::uuid, ${brandId}::uuid)`
    ) as unknown as Awaited<ReturnType<LazywaitDb['lazywaitRawMaterials']>>),
    reviewLazywaitRawMaterial: (actor, i) => run(async () => {
      const it = i.item;
      await sql`select erp.review_lazywait_raw_material(
        ${i.decisionId}::uuid, ${i.brandId}::uuid, ${i.lazywaitRawMaterialId}::text, ${i.expectedDecisionId}::uuid,
        ${i.outcome}::text, ${i.itemId}::uuid, ${it?.code ?? null}::text, ${it?.itemKind ?? null}::text,
        ${it?.baseUnitKey ?? null}::text, ${it?.nameEn ?? null}::text, ${it?.nameAr ?? null}::text,
        ${it?.packUnitKey ?? null}::text, ${it?.packFactor ?? null}::numeric, ${i.reason}::text, ${actor}::uuid, now())`;
    }),
  };
}

export interface LazywaitConnection extends LazywaitDb {
  end(): Promise<void>;
}

/** The lazywait function's second connection, for 0120's routes alone. */
export function connectLazywait(url: string): LazywaitConnection {
  const sql = postgres(url, {
    max: 1,
    prepare: false,
    idle_timeout: 20,
    connect_timeout: 10,
    connection: { application_name: 'erp-edge-lazywait' },
  });
  return { ...makeLazywaitDb(sql), end: () => sql.end() };
}
