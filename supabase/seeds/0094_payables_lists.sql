-- Expense categories and an organisation-wide cost centre (0056, ADR-0066).
--
-- Every payment request names a category and a cost centre (the owner, 2026-12-17), so the seed
-- holds a few of each to pick from: set by the accountant (…0907), who keeps both lists. Synthetic.
-- Decision ids are …0c56NN; times are literal, since a log's recorded_at is not frozen (0090).

insert into erp.expense_category_decision (
  decision_id, kind, expense_category_id, code, name_en, name_ar, status, reason, actor_id, decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-0000000c5611', 'category_set', '01936f00-0000-7000-8000-0000000c5621',
   'RENT', 'Rent', 'الإيجار', 'active', null, '01936f00-0000-7000-8000-000000000907',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000c5612', 'category_set', '01936f00-0000-7000-8000-0000000c5622',
   'UTIL', 'Utilities', 'الخدمات', 'active', null, '01936f00-0000-7000-8000-000000000907',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000c5613', 'category_set', '01936f00-0000-7000-8000-0000000c5623',
   'FOOD', 'Food and packaging', 'المواد الغذائية والتغليف', 'active', null, '01936f00-0000-7000-8000-000000000907',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00'),
  ('01936f00-0000-7000-8000-0000000c5614', 'category_set', '01936f00-0000-7000-8000-0000000c5624',
   'MAINT', 'Maintenance', 'الصيانة', 'active', null, '01936f00-0000-7000-8000-000000000907',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00');

insert into erp.expense_category (expense_category_id, code, name_en, name_ar, status, as_of_decision_id) values
  ('01936f00-0000-7000-8000-0000000c5621', 'RENT', 'Rent', 'الإيجار', 'active', '01936f00-0000-7000-8000-0000000c5611'),
  ('01936f00-0000-7000-8000-0000000c5622', 'UTIL', 'Utilities', 'الخدمات', 'active', '01936f00-0000-7000-8000-0000000c5612'),
  ('01936f00-0000-7000-8000-0000000c5623', 'FOOD', 'Food and packaging', 'المواد الغذائية والتغليف', 'active',
   '01936f00-0000-7000-8000-0000000c5613'),
  ('01936f00-0000-7000-8000-0000000c5624', 'MAINT', 'Maintenance', 'الصيانة', 'active', '01936f00-0000-7000-8000-0000000c5614');

insert into erp.cost_centre_decision (
  decision_id, kind, cost_centre_id, facility_id, department_id, code, name_en, name_ar, status, reason, actor_id,
  decided_at, recorded_at
) values
  ('01936f00-0000-7000-8000-0000000c5631', 'cost_centre_set', '01936f00-0000-7000-8000-0000000c5641', null, null,
   'CC-HQ', 'Head office', 'المكتب الرئيسي', 'active', null, '01936f00-0000-7000-8000-000000000907',
   timestamptz '2026-09-20 00:00:00+00', timestamptz '2026-09-20 00:00:00+00');

insert into erp.cost_centre (cost_centre_id, department_id, facility_id, code, name_en, name_ar, status,
                             as_of_decision_id) values
  ('01936f00-0000-7000-8000-0000000c5641', null, null, 'CC-HQ', 'Head office', 'المكتب الرئيسي', 'active',
   '01936f00-0000-7000-8000-0000000c5631');
