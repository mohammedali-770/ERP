/**
 * The maintenance routes (0100 to 0108; ADR-0110 to ADR-0116), for every other module's test: none may reach them.
 * Kept in a file of its own so a fake Db gains them with one import and one spread.
 */
import type { MaintenanceDb } from '../maintenance-db.ts';
import { notUsed } from './not-used.ts';

export const maintenanceNotUsed = notUsed<MaintenanceDb>('maintenance', {
  maintenanceJobs: true, myMaintenanceJobs: true, getMaintenanceJob: true, maintenanceTechnicians: true,
  reportMaintenanceJob: true, assignMaintenanceJob: true, workMaintenanceJob: true, decideMaintenanceJob: true,
  maintenanceSchedules: true, getMaintenanceSchedule: true, setMaintenanceSchedule: true, retireMaintenanceSchedule: true,
  maintenanceLicenses: true, getMaintenanceLicense: true, setMaintenanceLicense: true, retireMaintenanceLicense: true,
  maintenanceAssets: true, getMaintenanceAsset: true, setMaintenanceAsset: true, retireMaintenanceAsset: true,
  maintenanceAssetDrivers: true,
  reportMaintenanceJobAboutAsset: true,
  maintenanceLicenseCopies: true, maintenanceLicenseCopyContent: true, addMaintenanceLicenseCopy: true,
  maintenanceJobParts: true, issueMaintenanceParts: true,
  maintenanceJobBills: true, maintenanceBillCopy: true, maintenanceContractors: true, recordMaintenanceBill: true,
  voidMaintenanceBill: true, maintenanceBillsToInvoice: true, recordSupplierInvoiceForBill: true,
  maintenanceCosts: true,
});
