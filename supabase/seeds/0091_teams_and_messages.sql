-- Synthetic teams and messages (0090, ADR-0100). SEC-012: no production data.
--
-- Its own file, so Wave 7's capabilities, rights and rows sit together and no other module's
-- seed changes:
--
--   * people.teams and people.messages are registered HIDDEN by 0090; this opens them for the
--     suites only.
--   * everyone the seed signs in reads and writes messages; the general manager also reads
--     teams. Only the administrator makes and changes teams (T1).
--   * one team, Warehouse (…0e9910): the administrator and the warehouse manager. Cashier One is
--     not in it, so the suites can tell a member from someone who is not.
--   * one conversation between the warehouse manager and Cashier One (…0e9920), two messages,
--     the second unread by Cashier One.

insert into erp.capability_decision (
  decision_id, capability_key, facility_id, state, reason, actor_id, actor_type, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-0000000e9901', 'people.teams', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000e9902', 'people.messages', null, 'pilot',
   'Synthetic: open to the suites. A real database records no decision, so the module is hidden until UAT.',
   '01936f00-0000-7000-8000-000000000900', 'administrator',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00');

insert into erp.capability_state (capability_key, facility_id, state, as_of_decision_id, updated_at) values
  ('people.teams', erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-0000000e9901', timestamptz '2026-09-20 00:00:00+00'),
  ('people.messages', erp.capability_org_scope(), 'pilot',
   '01936f00-0000-7000-8000-0000000e9902', timestamptz '2026-09-20 00:00:00+00');

insert into erp.role_permission (role_key, capability_key, action) values
  ('branch_worker',     'people.messages', 'read'),
  ('branch_worker',     'people.messages', 'write'),
  ('warehouse_manager', 'people.messages', 'read'),
  ('warehouse_manager', 'people.messages', 'write'),
  ('factory_manager',   'people.messages', 'read'),
  ('factory_manager',   'people.messages', 'write'),
  ('accountant',        'people.messages', 'read'),
  ('accountant',        'people.messages', 'write'),
  ('general_manager',   'people.messages', 'read'),
  ('general_manager',   'people.messages', 'write'),
  ('general_manager',   'people.teams',    'read');

insert into erp.team_decision (decision_id, kind, team_id, person_id, name_en, name_ar, actor_id, decided_at, recorded_at) values
  ('01936f00-0000-7000-8000-0000000e9911', 'team_created', '01936f00-0000-7000-8000-0000000e9910', null,
   'Warehouse', 'المستودع', '01936f00-0000-7000-8000-000000000900',
   timestamptz '2026-10-01 00:00:00+00', timestamptz '2026-10-01 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000e9912', 'member_added', '01936f00-0000-7000-8000-0000000e9910',
   '01936f00-0000-7000-8000-000000000900', null, null, '01936f00-0000-7000-8000-000000000900',
   timestamptz '2026-10-01 00:01:00+00', timestamptz '2026-10-01 00:01:00+00'),
  ('01936f00-0000-7000-8000-0000000e9913', 'member_added', '01936f00-0000-7000-8000-0000000e9910',
   '01936f00-0000-7000-8000-000000000904', null, null, '01936f00-0000-7000-8000-000000000900',
   timestamptz '2026-10-01 00:02:00+00', timestamptz '2026-10-01 00:02:00+00');

insert into erp.team (team_id, name_en, name_ar, status, as_of_decision_id, updated_at) values
  ('01936f00-0000-7000-8000-0000000e9910', 'Warehouse', 'المستودع', 'active',
   '01936f00-0000-7000-8000-0000000e9911', timestamptz '2026-10-01 00:00:00+00');

insert into erp.team_member (team_id, person_id, status, as_of_decision_id, updated_at) values
  ('01936f00-0000-7000-8000-0000000e9910', '01936f00-0000-7000-8000-000000000900', 'member',
   '01936f00-0000-7000-8000-0000000e9912', timestamptz '2026-10-01 00:01:00+00'),
  ('01936f00-0000-7000-8000-0000000e9910', '01936f00-0000-7000-8000-000000000904', 'member',
   '01936f00-0000-7000-8000-0000000e9913', timestamptz '2026-10-01 00:02:00+00');

insert into erp.conversation (conversation_id, kind, team_id, subject, started_by, started_at, recorded_at) values
  ('01936f00-0000-7000-8000-0000000e9920', 'people', null, 'Delivery tomorrow',
   '01936f00-0000-7000-8000-000000000904',
   timestamptz '2026-10-02 06:00:00+00', timestamptz '2026-10-02 06:00:00+00');

insert into erp.conversation_person (conversation_id, person_id) values
  ('01936f00-0000-7000-8000-0000000e9920', '01936f00-0000-7000-8000-000000000904'),
  ('01936f00-0000-7000-8000-0000000e9920', '01936f00-0000-7000-8000-000000000901');

-- The seed tells nobody, as every module's seed: its producer (0092) is held for this insert alone.
alter table erp.message disable trigger message_is_notified;
insert into erp.message (message_id, conversation_id, sender_id, body, sent_at, recorded_at) values
  ('01936f00-0000-7000-8000-0000000e9921', '01936f00-0000-7000-8000-0000000e9920',
   '01936f00-0000-7000-8000-000000000904', 'Synthetic: the order leaves at seven.',
   timestamptz '2026-10-02 06:00:00+00', timestamptz '2026-10-02 06:00:00+00'),
  ('01936f00-0000-7000-8000-0000000e9922', '01936f00-0000-7000-8000-0000000e9920',
   '01936f00-0000-7000-8000-000000000904', 'Synthetic: please be there to receive it.',
   timestamptz '2026-10-02 06:01:00+00', timestamptz '2026-10-02 06:01:00+00');
alter table erp.message enable trigger message_is_notified;

-- The warehouse manager has read what they wrote; Cashier One has read the first message only.
insert into erp.conversation_read (conversation_id, person_id, as_of_message_id, updated_at) values
  ('01936f00-0000-7000-8000-0000000e9920', '01936f00-0000-7000-8000-000000000904',
   '01936f00-0000-7000-8000-0000000e9922', timestamptz '2026-10-02 06:01:00+00'),
  ('01936f00-0000-7000-8000-0000000e9920', '01936f00-0000-7000-8000-000000000901',
   '01936f00-0000-7000-8000-0000000e9921', timestamptz '2026-10-02 06:30:00+00');
