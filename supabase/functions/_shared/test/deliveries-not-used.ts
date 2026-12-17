/**
 * The deliveries routes (0080; ADR-0090), for every other module's test: none may reach them.
 * Kept in a file of its own so a fake Db gains them with one import and one spread.
 */
import type { DeliveriesDb } from '../deliveries-db.ts';
import { notUsed } from './not-used.ts';

export const deliveriesNotUsed = notUsed<DeliveriesDb>('deliveries', {
  driverRoutes: true, deliveryBoard: true, pickingSheet: true, myDeliveries: true, driverPerformance: true,
  setDriverRoute: true, assignDelivery: true, unassignDelivery: true, markDelivery: true,
});
