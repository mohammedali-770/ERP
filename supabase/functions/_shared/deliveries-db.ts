/**
 * What the deliveries function asks the database: 0080's four write routes and five reads, one
 * method each (Wave 4, ADR-0090).
 *
 * As ./maintenance-db.ts: every method takes the actor FIRST and as its own argument, never
 * inside an input object. The only caller is ./deliveries.ts, which passes `session.personId`
 * there and nothing else (ADR-0025). The decision time is not a parameter: the driver passes the
 * database's now().
 *
 * A DAY IS 'YYYY-MM-DD' TEXT, A QUANTITY AND A COUNT ARE DECIMAL TEXT, A MOMENT IS TEXT WITH ITS
 * OFFSET: never a Date, never a float.
 */
import type { Position } from './branch-orders-db.ts';

export type DeliveryState = 'assigned' | 'unassigned' | 'loaded' | 'delivered';

/** A stop of a usual route, in visiting order. */
export interface RouteStop {
  readonly stop_no: number;
  readonly branch_id: string;
  readonly code: string;
  readonly name_en: string;
  readonly name_ar: string;
}

/** A driver with their usual route and its stamp (null for none ever set). */
export interface DriverRouteRow {
  readonly driver_id: string;
  readonly employee_number: string;
  readonly full_name_en: string;
  readonly full_name_ar: string;
  readonly route_decision_id: string | null;
  readonly stops: readonly RouteStop[];
}

/** One order on the dispatcher's board, with who carries it, if anyone. */
export interface DeliveryBoardRow {
  readonly branch_order_id: string;
  readonly number: string;
  readonly order_state: string;
  readonly for_date: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly branch_id: string;
  readonly branch_code: string;
  readonly branch_name_en: string;
  readonly branch_name_ar: string;
  readonly driver_id: string | null;
  readonly driver_name_en: string | null;
  readonly driver_name_ar: string | null;
  readonly run_date: string | null;
  readonly stop_no: number | null;
  readonly delivery_state: DeliveryState | null;
  readonly loaded_at: string | null;
  readonly delivered_at: string | null;
  readonly as_of_decision_id: string | null;
}

/** One pack to pick for a driver's run, totalled. */
export interface PickingLine {
  readonly item_id: string;
  readonly item_code: string;
  readonly item_name_en: string;
  readonly item_name_ar: string;
  readonly item_unit_id: string;
  readonly unit_key: string;
  /** Decimal text. */
  readonly quantity: string;
  /** Decimal text: how many orders it is on. */
  readonly orders: string;
}

/** One stop of the driver's own day, with its order's lines (quantities as text). */
export interface MyDeliveryRow {
  readonly branch_order_id: string;
  readonly number: string;
  readonly order_state: string;
  readonly supplier_id: string;
  readonly supplier_code: string;
  readonly supplier_name_en: string;
  readonly supplier_name_ar: string;
  readonly branch_id: string;
  readonly branch_code: string;
  readonly branch_name_en: string;
  readonly branch_name_ar: string;
  readonly address_en: string | null;
  readonly address_ar: string | null;
  readonly stop_no: number;
  readonly delivery_state: DeliveryState;
  readonly loaded_at: string | null;
  readonly delivered_at: string | null;
  readonly lines: readonly unknown[];
}

/** One driver's figures over a period. Counts are decimal text. */
export interface DriverPerformanceRow {
  readonly driver_id: string;
  readonly full_name_en: string;
  readonly full_name_ar: string;
  readonly stops: string;
  readonly loaded: string;
  readonly delivered: string;
  readonly with_differences: string;
  /** Whole minutes from loaded to delivered, on average; null when nothing was delivered. */
  readonly average_minutes: number | null;
}

export interface SetDriverRoute {
  readonly decisionId: string;
  /** Named in the path. */
  readonly driverId: string;
  /** The stamp the page read: null for a driver who never had a route. */
  readonly expectedDecisionId: string | null;
  /** The branches in visiting order; empty clears the route. */
  readonly branchIds: readonly string[];
  readonly note: string | null;
}

export interface AssignDelivery {
  readonly decisionId: string;
  /** Where the dispatcher acts from: the order's supplier, or null for the organisation. */
  readonly facilityId: string | null;
  /** Named in the path. */
  readonly branchOrderId: string;
  readonly driverId: string;
  /** 'YYYY-MM-DD'. */
  readonly runDate: string;
  /** Null takes the branch's place on the driver's usual route (W4). */
  readonly stopNo: number | null;
  readonly note: string | null;
}

export interface UnassignDelivery {
  readonly decisionId: string;
  readonly facilityId: string | null;
  readonly branchOrderId: string;
  readonly note: string | null;
}

export interface MarkDelivery {
  readonly decisionId: string;
  readonly branchOrderId: string;
  readonly kind: 'delivery_loaded' | 'delivery_delivered';
  /** Delivered only: checked by 0080 at the branch and never kept (W1). Loaded sends none. */
  readonly position: Position | null;
}

export interface DeliveriesDb {
  /** Where the reader keeps routes: NULL organisation-wide, or the supplier they dispatch from (0081). */
  driverRoutes(actor: string, facilityId: string | null): Promise<DriverRouteRow[]>;
  deliveryBoard(actor: string, facilityId: string | null, runDate: string): Promise<DeliveryBoardRow[]>;
  pickingSheet(actor: string, facilityId: string | null, driverId: string, runDate: string): Promise<PickingLine[]>;
  myDeliveries(actor: string, runDate: string): Promise<MyDeliveryRow[]>;
  driverPerformance(actor: string, from: string, to: string): Promise<DriverPerformanceRow[]>;
  setDriverRoute(actor: string, input: SetDriverRoute): Promise<void>;
  assignDelivery(actor: string, input: AssignDelivery): Promise<void>;
  unassignDelivery(actor: string, input: UnassignDelivery): Promise<void>;
  markDelivery(actor: string, input: MarkDelivery): Promise<void>;
}
