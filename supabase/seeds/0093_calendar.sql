-- Synthetic calendar (0095, ADR-0104). SEC-012: no production data.
--
-- Its own file, so Wave 7's step 4 sits apart from every other module's seed:
--
--   * people.calendar is registered HIDDEN by 0095; this opens it for the suites only.
--   * everyone the seed signs in reads and writes the calendar, as they write messages (0091 seed).
--   * one standing entry (…0e9950): the warehouse manager's stock meeting on 2026-10-06, 09:00 to
--     10:00 Riyadh, with Cashier One invited and not yet answered.

insert into erp.capability_decision (
  decision_id, capability_key, facility_id, state, reason, actor_id, actor_type, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-0000000e9951', 'people.calendar', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00');

insert into erp.capability_state (capability_key, facility_id, state, as_of_decision_id, updated_at) values
  ('people.calendar', erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-0000000e9951', timestamptz '2026-09-20 00:00:00+00');

insert into erp.role_permission (role_key, capability_key, action) values
  ('branch_worker',     'people.calendar', 'read'),
  ('branch_worker',     'people.calendar', 'write'),
  ('warehouse_manager', 'people.calendar', 'read'),
  ('warehouse_manager', 'people.calendar', 'write'),
  ('factory_manager',   'people.calendar', 'read'),
  ('factory_manager',   'people.calendar', 'write'),
  ('accountant',        'people.calendar', 'read'),
  ('accountant',        'people.calendar', 'write'),
  ('general_manager',   'people.calendar', 'read'),
  ('general_manager',   'people.calendar', 'write');

-- 0231's company calendar (C1), open to the suites as the calendar is. Only the administrator,
-- by 0231, holds it; no seed role does.
insert into erp.capability_decision (
  decision_id, capability_key, facility_id, state, reason, actor_id, actor_type, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-0000000e9953', 'people.company_calendar', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00');

insert into erp.capability_state (capability_key, facility_id, state, as_of_decision_id, updated_at) values
  ('people.company_calendar', erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-0000000e9953', timestamptz '2026-09-20 00:00:00+00');

-- The seed tells nobody, as every module's seed: its producer (0096) is held for this insert alone.
alter table erp.calendar_decision disable trigger calendar_decision_is_notified;
insert into erp.calendar_decision (decision_id, kind, entry_id, title, notes, place, all_day, starts_at, ends_at,
                                   person_ids, facility_id, actor_id, decided_at, recorded_at) values
  ('01936f00-0000-7000-8000-0000000e9952', 'made', '01936f00-0000-7000-8000-0000000e9950',
   'Stock meeting (synthetic)', 'Synthetic: the week''s counts.', 'Warehouse office', false,
   timestamptz '2026-10-06 06:00:00+00', timestamptz '2026-10-06 07:00:00+00',
   array['01936f00-0000-7000-8000-000000000901']::uuid[], null, '01936f00-0000-7000-8000-000000000904',
   timestamptz '2026-10-01 08:00:00+00', timestamptz '2026-10-01 08:00:00+00');
alter table erp.calendar_decision enable trigger calendar_decision_is_notified;

insert into erp.calendar_entry (entry_id, owner_id, made_at, facility_id, team_id, title, notes, place, all_day,
                                starts_at, ends_at, status, as_of_decision_id, updated_at) values
  ('01936f00-0000-7000-8000-0000000e9950', '01936f00-0000-7000-8000-000000000904', timestamptz '2026-10-01 08:00:00+00',
   null, null, 'Stock meeting (synthetic)', 'Synthetic: the week''s counts.', 'Warehouse office', false,
   timestamptz '2026-10-06 06:00:00+00', timestamptz '2026-10-06 07:00:00+00', 'active',
   '01936f00-0000-7000-8000-0000000e9952', timestamptz '2026-10-01 08:00:00+00');

insert into erp.calendar_invitation (entry_id, person_id, status, answer, as_of_decision_id, updated_at) values
  ('01936f00-0000-7000-8000-0000000e9950', '01936f00-0000-7000-8000-000000000901', 'invited', 'waiting',
   '01936f00-0000-7000-8000-0000000e9952', timestamptz '2026-10-01 08:00:00+00');
