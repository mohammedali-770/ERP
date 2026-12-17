/**
 * The staff routes (0321; ADR-0322), for every other module's test: none may reach them.
 * Kept in a file of its own so a fake Db gains them with one import and one spread.
 */
import type { StaffDb } from '../staff-db.ts';
import { notUsed } from './not-used.ts';

export const staffNotUsed = notUsed<StaffDb>('staff', {
  staffList: true, staffHistory: true, staffImports: true, setStaffProfile: true, importStaffProfiles: true,
  schedulingPeople: true, schedulingPlaces: true, schedulingRules: true, schedulingCheck: true,
  setStaffFacts: true, setWorkplaceFacts: true, setSchedulingRules: true,
  staffSchedules: true, staffSchedule: true, staffScheduleChanges: true, loadStaffSchedule: true, setStaffScheduleDay: true,
  setStaffSchedulePerson: true, setStaffScheduleSettings: true, setStaffScheduleStatus: true,
  buildStaffSchedule: true, startStaffSchedule: true,
});
