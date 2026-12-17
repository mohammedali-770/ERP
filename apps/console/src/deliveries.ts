/**
 * The drivers and deliveries screens' logic (Wave 4, ADR-0090), kept out of .tsx so
 * test/deliveries.test.ts can read it.
 *
 * TWO DOORS. "Deliveries" is ordering.driver_routes, the dispatcher's (W2): the day's board of
 * orders going out, given to a driver at a stop; each driver's usual route (W4); a driver's
 * picking sheet; and how each driver did over a period. "My deliveries" is ordering.deliveries,
 * the driver's own: today's stops, Loaded and Delivered (W3).
 *
 * Nothing here decides who may: every rule is 0080's. These only keep the console from offering
 * what 0080 would refuse — the board read and written at a warehouse or factory, or
 * organisation-wide, never at a branch or an office; a usual route set organisation-wide only;
 * Loaded only once the order is sent, Delivered only once loaded.
 *
 * A DAY IS CALENDAR TEXT, Riyadh's, stated with every read: the edge never reads its own clock.
 *
 * A POSITION is read only when Delivered is pressed, checked at the branch and never kept (W1).
 *
 * Requirements: EMP-008 · IAM-006 · IAM-P11 · PRG-014
 */
import type {
  AssignDeliveryInput, DeliveryBoardRow, DeliveryState, DriverRouteRow, MarkDeliveredInput, MarkLoadedInput, MyDeliveryRow,
  Position, SetDriverRouteInput, UnassignDeliveryInput, ViewerFacility,
} from './api.ts';
import { holds, stateOf, type NavItem, type Viewer } from './navigation.ts';

/** The two capabilities (0080). */
export const DRIVER_ROUTES = 'ordering.driver_routes';
export const DELIVERIES = 'ordering.deliveries';

/** 0080's bounds: a usual route's stops (driver_route_decision.stop_count), a day's stop number, a note. */
export const MAX_ROUTE_STOPS = 50;
export const MAX_STOP_NO = 999;
export const MAX_NOTE = 500;

/** 0080's states of a delivery, in its order. */
export const DELIVERY_STATES = ['assigned', 'unassigned', 'loaded', 'delivered'] as const;

// --- rights --------------------------------------------------------------------

export interface DeliveryRights {
  /** Holds read on driver routes (the menu shows "Deliveries"). */
  readonly holdsRoutes: boolean;
  /** Gives orders to drivers and sets usual routes: write, where the capability admits new work. */
  readonly dispatches: boolean;
  /** Holds read on their own deliveries (the menu shows "My deliveries"). */
  readonly holdsDeliveries: boolean;
  /** Marks their own stops loaded and delivered: write, where the capability admits new work. */
  readonly drives: boolean;
}

export const NO_DELIVERY_RIGHTS: DeliveryRights = { holdsRoutes: false, dispatches: false, holdsDeliveries: false, drives: false };

function admits(viewer: Viewer, capability: string): boolean {
  const state = stateOf(viewer, capability);
  return !viewer.preview && (state === 'enabled' || state === 'pilot') && holds(viewer, capability, 'write');
}

/** What the person may do, by the menu entries' own checks. */
export function deliveryRights(viewer: Viewer, entries: { routes: NavItem; mine: NavItem },
                               visible: (i: NavItem, v: Viewer) => boolean): DeliveryRights {
  const holdsRoutes = visible(entries.routes, viewer);
  const holdsDeliveries = visible(entries.mine, viewer);
  return {
    holdsRoutes,
    dispatches: holdsRoutes && admits(viewer, DRIVER_ROUTES),
    holdsDeliveries,
    drives: holdsDeliveries && admits(viewer, DELIVERIES),
  };
}

/**
 * Where the board is read and written from: the warehouse or factory worked at, whose orders go
 * out from it, or organisation-wide. A branch or an office reads no board (0080, as 0026's
 * erp.branch_order_acting_at()).
 */
export type BoardPlace =
  | { readonly kind: 'organisation' }
  | { readonly kind: 'supplier'; readonly facilityId: string }
  | { readonly kind: 'none' };

export function boardPlace(facilityId: string | null, facility: ViewerFacility | undefined): BoardPlace {
  if (facilityId === null) return { kind: 'organisation' };
  if (facility !== undefined && (facility.facility_type === 'warehouse' || facility.facility_type === 'factory')) {
    return { kind: 'supplier', facilityId };
  }
  return { kind: 'none' };
}

/** The facility a board read or write states: null for the organisation. */
export function boardFacility(place: BoardPlace): string | null {
  return place.kind === 'supplier' ? place.facilityId : null;
}

/** A usual route is set organisation-wide only (0080 asks driver_routes write with no facility). */
export function setsRoutes(rights: DeliveryRights, facilityId: string | null): boolean {
  return rights.dispatches && facilityId === null;
}

// --- the board -------------------------------------------------------------------

/**
 * What a board row offers: give out (or move) before loading; take back while given out; and
 * unload — take back a loaded order, saying why — while the order is still on its way (0081, W5).
 */
export function boardActions(row: Pick<DeliveryBoardRow, 'delivery_state' | 'order_state'>, rights: DeliveryRights,
                             place: BoardPlace): { assign: boolean; unassign: boolean; unload: boolean } {
  const open = rights.dispatches && place.kind !== 'none'
    && (row.order_state === 'approved' || row.order_state === 'dispatched');
  const notLoaded = row.delivery_state === null || row.delivery_state === 'assigned' || row.delivery_state === 'unassigned';
  return {
    assign: open && notLoaded,
    unassign: open && row.delivery_state === 'assigned',
    unload: open && row.delivery_state === 'loaded' && row.order_state === 'dispatched',
  };
}

/** An unloading's reason as typed: stated, trimmed, at most 0080's 500 characters (W5). */
export function unloadReasonOf(raw: string): { ok: true; value: string } | { ok: false } {
  const v = raw.trim();
  return v === '' || [...v].length > MAX_NOTE ? { ok: false } : { ok: true, value: v };
}

/** A stop as typed: empty takes the branch's place on the driver's usual route; else 1 to 999. */
export type StopInput = { readonly ok: true; readonly value: number | null } | { readonly ok: false };

export function stopOf(raw: string): StopInput {
  const s = raw.trim();
  if (s === '') return { ok: true, value: null };
  if (!/^\d{1,3}$/.test(s)) return { ok: false };
  const n = Number(s);
  return n >= 1 && n <= MAX_STOP_NO ? { ok: true, value: n } : { ok: false };
}

const noteOf = (raw: string): string | null => (raw.trim() === '' ? null : raw.trim());

export function assignBody(ids: { decision_id: string }, f: {
  place: BoardPlace; driverId: string; runDate: string; stopNo: number | null; note: string;
}): AssignDeliveryInput {
  return {
    decision_id: ids.decision_id, facility_id: boardFacility(f.place), driver_id: f.driverId, run_date: f.runDate,
    stop_no: f.stopNo, note: noteOf(f.note),
  };
}

export function unassignBody(ids: { decision_id: string }, f: { place: BoardPlace; note: string }): UnassignDeliveryInput {
  return { decision_id: ids.decision_id, facility_id: boardFacility(f.place), note: noteOf(f.note) };
}

/** Whether the board read after a lost write holds it: the order's delivery stands on that decision. */
export function boardHoldsDecision(seen: unknown, branchOrderId: string, decisionId: string): boolean {
  return Array.isArray(seen)
    && (seen as readonly DeliveryBoardRow[]).some((r) => r.branch_order_id === branchOrderId && r.as_of_decision_id === decisionId);
}

/** The board sorted as a dispatcher reads it: by driver (none last), then stop, then branch code. */
export function boardOrder(rows: readonly DeliveryBoardRow[]): DeliveryBoardRow[] {
  const given = (r: DeliveryBoardRow) => r.driver_id !== null && r.delivery_state !== 'unassigned';
  return [...rows].sort((a, b) => {
    if (given(a) !== given(b)) return given(a) ? -1 : 1;
    const byDriver = (a.driver_name_en ?? '').localeCompare(b.driver_name_en ?? '');
    if (byDriver !== 0) return byDriver;
    const byStop = (a.stop_no ?? 0) - (b.stop_no ?? 0);
    return byStop !== 0 ? byStop : a.branch_code.localeCompare(b.branch_code);
  });
}

// --- a usual route -------------------------------------------------------------------

/** A route being edited: the branches in visiting order. */
export function moveStop(stops: readonly string[], index: number, by: -1 | 1): string[] {
  const to = index + by;
  if (index < 0 || index >= stops.length || to < 0 || to >= stops.length) return [...stops];
  const next = [...stops];
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}

export function removeStop(stops: readonly string[], index: number): string[] {
  return stops.filter((_, i) => i !== index);
}

/** A branch added once, to the end; nothing past 0080's fifty. */
export function addStop(stops: readonly string[], branchId: string): string[] {
  if (branchId === '' || stops.includes(branchId) || stops.length >= MAX_ROUTE_STOPS) return [...stops];
  return [...stops, branchId];
}

/** The branches a route may still take: open branches not on it yet. */
export function branchesToAdd(facilities: readonly ViewerFacility[], stops: readonly string[]): ViewerFacility[] {
  return facilities.filter((f) => f.facility_type === 'branch' && !stops.includes(f.facility_id));
}

/** A route stated whole, against the stamp its row read: null for a driver who never had one. */
export function routeBody(ids: { decision_id: string }, row: Pick<DriverRouteRow, 'route_decision_id'>,
                          stops: readonly string[], note: string): SetDriverRouteInput {
  return { decision_id: ids.decision_id, expected_decision_id: row.route_decision_id, branch_ids: [...stops], note: noteOf(note) };
}

export function routeHoldsDecision(seen: unknown, driverId: string, decisionId: string): boolean {
  return Array.isArray(seen)
    && (seen as readonly DriverRouteRow[]).some((r) => r.driver_id === driverId && r.route_decision_id === decisionId);
}

/** Whether the edited route is the one in force, so Save would change nothing. */
export function sameRoute(row: Pick<DriverRouteRow, 'stops'>, stops: readonly string[]): boolean {
  return row.stops.length === stops.length && row.stops.every((s, i) => s.branch_id === stops[i]);
}

// --- the driver's own stops ---------------------------------------------------------------

export type StopStep = 'loaded' | 'delivered';

/** What one of the driver's stops offers: Loaded once the order is sent, Delivered once loaded. */
export function stopSteps(stop: Pick<MyDeliveryRow, 'delivery_state' | 'order_state'>, rights: DeliveryRights): readonly StopStep[] {
  if (!rights.drives) return [];
  if (stop.delivery_state === 'assigned' && stop.order_state === 'dispatched') return ['loaded'];
  if (stop.delivery_state === 'loaded' && (stop.order_state === 'dispatched' || stop.order_state === 'received')) return ['delivered'];
  return [];
}

export function loadedBody(ids: { decision_id: string }): MarkLoadedInput {
  return { decision_id: ids.decision_id };
}

export function deliveredBody(ids: { decision_id: string }, position: Position | null): MarkDeliveredInput {
  return { decision_id: ids.decision_id, position };
}

/** Whether the stops read after a lost step hold it: the stop has reached that step. */
export function stopsHoldStep(seen: unknown, branchOrderId: string, step: StopStep): boolean {
  if (!Array.isArray(seen)) return false;
  const reached: Record<StopStep, readonly DeliveryState[]> = { loaded: ['loaded', 'delivered'], delivered: ['delivered'] };
  return (seen as readonly MyDeliveryRow[]).some((s) => s.branch_order_id === branchOrderId && reached[step].includes(s.delivery_state));
}

/** The driver's stops in visiting order. */
export function stopOrder(rows: readonly MyDeliveryRow[]): MyDeliveryRow[] {
  return [...rows].sort((a, b) => a.stop_no - b.stop_no || a.branch_code.localeCompare(b.branch_code));
}

// --- performance -------------------------------------------------------------------------

/** Delivered as a whole percent of stops given, in BigInt; null when nothing was given. */
export function deliveredShare(row: { stops: string; delivered: string }): number | null {
  const stops = BigInt(row.stops);
  if (stops === 0n) return null;
  return Number((BigInt(row.delivered) * 100n) / stops);
}
